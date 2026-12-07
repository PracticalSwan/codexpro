// Deterministic local evaluation; pass an exact installed/candidate dist directory.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(await fs.readFile(path.join(dist, '..', 'package.json'), 'utf8'));
const mod = (name) => import(pathToFileURL(path.join(dist, name)).href);
const { loadConfig } = await mod('config.js');
const { WorkspaceManager, PathGuard } = await mod('guard.js');
const { ContextCache } = await mod('contextCache.js');
const { gatherContextV2, readMany } = await mod('contextOps.js');
const { verifyChanges } = await mod('checksOps.js');
const { WorkspaceEventTracker } = await mod('workspaceEvents.js');
const parent = await fs.realpath(os.tmpdir());
const root = await fs.mkdtemp(path.join(parent, 'codexpro-workflow-eval-'));
const rootIdentity = await fs.lstat(root);
assert.equal(path.dirname(await fs.realpath(root)), parent);
const envKeys = Object.keys(process.env).filter(k => k.startsWith('CODEXPRO_') || k === 'CODEX_HOME');
const saved = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
for (const k of envKeys) delete process.env[k];
process.env.CODEX_HOME = path.join(root, 'codex-home');
process.env.CODEXPRO_OPERATION_DIR = path.join(root, 'operations');
process.env.CODEXPRO_CHECKPOINT_DIR = path.join(root, 'checkpoints');
process.env.CODEXPRO_BATCH_DIR = path.join(root, 'batches');
process.env.CODEXPRO_CODEGRAPH = '0';
process.env.CODEXPRO_LSP = '0';
const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  return result.stdout.trim();
};
const bytes = x => Buffer.byteLength(JSON.stringify(x), 'utf8');
const summarize = timings => {
  const s = [...timings].sort((a,b)=>a-b);
  return { n:s.length, medianMs:+((s[Math.floor((s.length-1)/2)]+s[Math.ceil((s.length-1)/2)])/2).toFixed(2), p95Ms:+s[Math.ceil(s.length*.95)-1].toFixed(2) };
};
async function measure(fn, n, warmups) {
  let result;
  for(let i=0;i<warmups;i++) await fn();
  const timings=[];
  for(let i=0;i<n;i++) { const start=performance.now(); result=await fn(); timings.push(performance.now()-start); }
  return { ...summarize(timings), result };
}
async function fixture(count) {
  const cwd=path.join(root,'repo-'+count);
  await fs.mkdir(path.join(cwd,'src'),{recursive:true});
  await fs.mkdir(path.join(cwd,'test'));
  await fs.writeFile(path.join(cwd,'AGENTS.md'),'# Instructions\nKeep the fixture isolated.\n');
  await fs.writeFile(path.join(cwd,'.gitignore'),'generated/\n');
  await fs.mkdir(path.join(cwd,'generated'));
  await fs.writeFile(path.join(cwd,'generated','ignored.ts'),'export const ignored = true;\n');
  await fs.writeFile(path.join(cwd,'src','target.ts'),'export function target() { return 1; }\n');
  await fs.writeFile(path.join(cwd,'test','target.test.ts'),"import { target } from '../src/target.js';\ntarget();\n");
  for(let i=0;i<count;i++) await fs.writeFile(path.join(cwd,'src',`module-${String(i).padStart(5,'0')}.ts`),`export const value${i} = ${i};\n`);
  git(cwd,['init','-q']); git(cwd,['add','.']);
  git(cwd,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','fixture']);
  const config=loadConfig(['--root',cwd,'--allow-root',cwd,'--bash','off','--write','off','--tool-mode','full']);
  const workspace=new WorkspaceManager(config).defaultWorkspace(), guard=new PathGuard(config);
  return { cwd,config,workspace,guard };
}
async function safeRemove(dir) {
  // Only the exact newly allocated tree, no symlinks or changed root identity.
  const current=await fs.lstat(dir);
  assert.equal(current.dev,rootIdentity.dev); assert.equal(current.ino,rootIdentity.ino);
  assert.equal(await fs.realpath(dir),dir);
  const walk=async p=>{for(const entry of await fs.readdir(p,{withFileTypes:true})){const child=path.join(p,entry.name);const st=await fs.lstat(child);assert(!st.isSymbolicLink());if(st.isDirectory()){assert.equal(await fs.realpath(child),child);await walk(child);}else assert(st.isFile());}};
  await walk(dir);
  await fs.rm(dir,{recursive:true,maxRetries:5,retryDelay:50});
  await assert.rejects(fs.lstat(dir), {code:'ENOENT'});
}
try {
  console.log(JSON.stringify({version:manifest.version,platform:process.platform,arch:process.arch,node:process.version,git:git(root,['--version']),cpuCount:os.cpus().length,ramBytes:os.totalmem(),providers:'disabled',measurement:'local direct module; not transport or ChatGPT',seed:'sequential-1'}));
  for(const count of [50,5000]){
    const f=await fixture(count);
    const request={...f, strategy:'task',targetPath:'src/target.ts',maxBytes:6000,targetTokens:250};
    const cache=new ContextCache(8);
    const cold=await measure(()=>gatherContextV2({...request,cache:new ContextCache(8)}),count===50?5:2,0);
    const warm=await measure(()=>gatherContextV2({...request,cache}),count===50?30:5,count===50?5:1);
    const {result,...timings}=warm;
    const read=await measure(()=>readMany({...f,items:[{path:'src/target.ts'},{path:'test/target.test.ts'}],maxTotalBytes:6000}),30,5);
    const {result:readResult,...readTimings}=read;
    const verification=await verifyChanges({...f,changedPaths:['src/target.ts']});
    const eventTracker=new WorkspaceEventTracker(f.config,f.guard,f.workspace,{maxFiles:2});
    const event=await eventTracker.page();
    console.log(JSON.stringify({fixtureModules:count,cold:{n:cold.n,medianMs:cold.medianMs,p95Ms:cold.p95Ms},warm:timings,contextBytes:result.bytes,serializedResultBytes:bytes(result),approxTokens:Math.ceil(bytes(result)/4),cacheHit:result.cache.hit,instructions:result.selectedItems.some(i=>i.kind==='instructions'),target:result.selectedItems.some(i=>i.path==='src/target.ts'),targetBudgetMet:result.bytes<=1000,readMany:readTimings,readManyBytes:bytes(readResult),noCheck:{ok:verification.ok,complete:verification.complete,selected:verification.selectedChecks.length,repair:verification.repair.status},cappedEvents:{truncated:event.truncated},rssBytes:process.memoryUsage().rss}));
  }
} finally {
  for(const k of Object.keys(process.env).filter(k=>k.startsWith('CODEXPRO_')||k==='CODEX_HOME')) delete process.env[k];
  Object.assign(process.env,saved);
  await safeRemove(root);
}
