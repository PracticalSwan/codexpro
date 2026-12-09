// Node20 is used only for this migration regression, not as a supported runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runAutoUpdate, selectNewestRelease } from './auto-update.mjs';

const legacyCommit='3a7d5c4087f7120a85b6bf92e6e29704a2d7ff7c';
const git=(args)=>{
  const result=spawnSync('git',args,{encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,result.stderr);
  return result.stdout;
};
assert.equal(git(['rev-parse','v0.35.3^{commit}']).trim(),legacyCommit);
const legacy=await import('data:text/javascript;base64,'+Buffer.from(git(['show',legacyCommit+':scripts/auto-update.mjs'])).toString('base64'));
const makeRelease=version=>{
  const file='codexpro-full-'+version+'.tgz';
  const url='https://github.com/PracticalSwan/codexpro/releases/download/v'+version+'/'+file;
  return {tag_name:'v'+version,draft:false,prerelease:false,assets:[{name:file,browser_download_url:url},{name:file+'.sha256',browser_download_url:url+'.sha256'}]};
};
const old=makeRelease('0.35.3'),next=makeRelease('0.36.0');
assert.equal(legacy.selectRelease(old,'0.35.3'),null);
assert.equal(legacy.selectRelease(next,'0.35.3').version,'0.36.0','old updater cannot enforce the new engine floor');
assert.equal(selectNewestRelease([old,next],'0.35.3').version,'0.36.0','new updater discovers non-latest stable releases');
assert.equal(selectNewestRelease([old,{...next,prerelease:true}],'0.35.3'),null,'qualification preview is not auto-installed');
const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'codexpro-legacy-upgrade-'));
const identity=fs.lstatSync(root);
const prefix=path.join(root,'prefix'),home=path.join(root,'home'),fixture=path.join(root,'package');
for(const dir of [prefix,home,fixture])fs.mkdirSync(dir);
const oldEnv=process.env.npm_config_prefix,oldOffline=process.env.npm_config_offline;
process.env.npm_config_prefix=prefix;process.env.npm_config_offline='true';
const npmCli=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
function npm(args,success=true){
  const win=process.platform==='win32';
  const result=spawnSync(win?process.execPath:'npm',win?[npmCli,...args]:args,{cwd:root,env:{...process.env,npm_config_audit:'false',npm_config_fund:'false'},encoding:'utf8',timeout:30000,windowsHide:true});
  assert.equal(Boolean(result.error),false,result.error?.message);
  if(success)assert.equal(result.status,0,result.stderr);
  return result;
}
try{
  const globalRoot=npm(['root','-g']).stdout.trim();
  assert.equal(path.resolve(globalRoot),path.resolve(prefix,...(process.platform==='win32'?['node_modules']:['lib','node_modules'])));
  const packageRoot=path.join(globalRoot,'codexpro-full');
  fs.mkdirSync(path.join(fixture,'dist'));
  const pack=(version,engine)=>{
    fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({name:'codexpro-full',version,engines:{node:engine},files:['dist']}));
    fs.writeFileSync(path.join(fixture,'dist','build-metadata.json'),JSON.stringify({packageName:'codexpro-full',version,channel:'release',revision:legacyCommit}));
    return path.join(root,JSON.parse(npm(['pack','--ignore-scripts','--json','--pack-destination',root,fixture]).stdout)[0].filename);
  };
  const oldArchive=pack('0.35.3','>=20');
  const nodeMajor=Number(process.versions.node.split('.')[0]);
  const targetEngine=nodeMajor===20?'>=22':'>=999';
  const nextArchive=pack('0.36.0',targetEngine);
  npm(['install','-g','--ignore-scripts',oldArchive]);
  const oldManifest=fs.readFileSync(path.join(packageRoot,'package.json'));
  let calls=0;
  const legacyResult=await legacy.runAutoUpdate({packageRoot,userHome:home,enabled:true,deps:{busy:()=>false,read:async url=>{calls++;assert(url.endsWith('/releases/latest'));return Buffer.from(JSON.stringify(old));},install:()=>assert.fail('legacy updater must not reinstall its current version')}});
  assert.equal(legacyResult.state,'current');assert.equal(calls,1);
  const bytes=fs.readFileSync(nextArchive);
  const file=path.basename(nextArchive),url=next.assets[0].browser_download_url;
  const sidecar=Buffer.from(createHash('sha256').update(bytes).digest('hex')+'  '+file);
  const incompatible=await runAutoUpdate({packageRoot,userHome:home,enabled:true,deps:{busy:()=>false,read:async u=>u===url?bytes:u===url+'.sha256'?sidecar:Buffer.from(JSON.stringify([next,old]))}});
  assert.equal(incompatible.state,'unavailable',JSON.stringify(incompatible));
  assert.deepEqual(fs.readFileSync(path.join(packageRoot,'package.json')),oldManifest);
  assert.equal(fs.existsSync(path.join(globalRoot,'.codexpro-full-update.lock')),false);
  const workflow=fs.readFileSync('.github/workflows/release.yml','utf8');
  assert.match(workflow,/--latest=false/);
  assert.match(workflow,/gh release create "\$GITHUB_REF_NAME" --prerelease/);
  assert.match(workflow,/--verify-tag/);
  assert.match(workflow,/--json isPrerelease --jq '\.isPrerelease'\)" = true/);
  const publishStep=workflow.split('      - name: Create GitHub release')[1];
  assert(publishStep,'release creation step must exist');
  assert.doesNotMatch(publishStep,/\bv\d+\.\d+\.\d+\b/,'qualification workflow must not pin historical versions');
  assert.doesNotMatch(workflow,/releases\/latest/,'candidate creation must not require a fixed Latest endpoint');
  console.log('Engine-aware migration refusal and version-independent qualification staging passed; actual Node '+process.versions.node+', incompatible fixture '+targetEngine);
}finally{
  if(oldEnv===undefined)delete process.env.npm_config_prefix;else process.env.npm_config_prefix=oldEnv;
  if(oldOffline===undefined)delete process.env.npm_config_offline;else process.env.npm_config_offline=oldOffline;
  const st=fs.lstatSync(root);assert.equal(st.dev,identity.dev);assert.equal(st.ino,identity.ino);assert.equal(fs.realpathSync.native(root),root);
  // The isolated npm prefix legitimately contains package-generated command symlinks on POSIX;
  // validate links as owned entries without following them outside the exact fixture.
  const walk=dir=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name),s=fs.lstatSync(p);if(s.isSymbolicLink()){const resolved=path.resolve(dir,fs.readlinkSync(p));const rel=path.relative(root,resolved);assert(rel && rel!=='..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel));}else if(s.isDirectory()){assert.equal(fs.realpathSync.native(p),p);walk(p);}else assert(s.isFile());}};
  walk(root);fs.rmSync(root,{recursive:true,maxRetries:8,retryDelay:100});assert(!fs.existsSync(root));
}
