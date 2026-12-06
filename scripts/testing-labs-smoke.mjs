import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/client';
import { loadConfig } from '../dist/config.js';
import { toolNamesForMode, serverInstructions } from '../dist/server.js';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-testing-labs-'));
const root = path.join(base, 'repo');
const home = path.join(base, 'home');
await fs.mkdir(root);
await fs.mkdir(home);
const put = (name, data) => fs.writeFile(path.join(root, name), data);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const original = 'export function boundary(n) { return n >= 2; }\nexport function untested(n) { return n + 1; }\n';
await put('logic.mjs', original);
const testSource = "import { test } from 'node:test'; import assert from 'node:assert/strict'; import { boundary } from './logic.mjs'; test('boundary', () => assert.equal(boundary(2), true));";
await put('logic.test.mjs', testSource);
await put('package.json', JSON.stringify({ type:'module', scripts:{ test:'node --test logic.test.mjs' } }));
const schema = { type:'object', properties:{ score:{type:'integer',minimum:1,maximum:5}, state:{enum:['ok','pending']}, steps:{type:'array',items:{type:'string',minLength:2,maxLength:8},minItems:1,maxItems:2} }, required:['score','state','steps'], additionalProperties:false };
await put('schema.json', JSON.stringify(schema));
await put('unsupported.json', JSON.stringify({type:'string',pattern:'^[A-Z]+$'}));
await put('local-ref.json', JSON.stringify({$defs:{score:{type:'number',minimum:0,maximum:1}},type:'object',properties:{score:{$ref:'#/$defs/score'}},required:['score']}));
await put('remote-ref.json', JSON.stringify({$ref:'https://example.invalid/schema.json'}));
await put('root-ref.json', JSON.stringify({$ref:'#/$defs/score',$defs:{score:{type:'integer',minimum:2,maximum:4}}}));
await put('cycle.json', JSON.stringify({$ref:'#/$defs/cycle',$defs:{cycle:{$ref:'#/$defs/cycle'}}}));
await put('private.json', JSON.stringify({const:'fixture@example.invalid'}));
await put('openapi.json', JSON.stringify({openapi:'3.1.0',paths:{'/feedback':{post:{responses:{'200':{content:{'application/json':{schema}}}}}}}}));
git('init','-q'); git('config','user.name','Fixture'); git('config','user.email','fixture@example.invalid'); git('add','.'); git('commit','-qm','fixture');
const transport = new StdioClientTransport({command:process.execPath,args:['dist/stdio.js','--root',root,'--allow-root',root,'--tool-mode','full','--bash','full','--write','workspace'],env:{...process.env,CODEXPRO_HOME:home,CODEXPRO_ALLOW_NO_HTTP_TOKEN:'1'}});
const client = new Client({name:'testing-labs-smoke',version:'1'});
try {
  await client.connect(transport);
  const names = (await client.listTools()).tools.map(t=>t.name);
  assert.ok(names.includes('challenge_tests'), 'Counterfactual Test Lab must be registered');
  assert.ok(names.includes('simulate_contract'), 'Offline Contract Lab must be registered');
  const modeConfig = loadConfig(['--root',root,'--tool-mode','full','--bash','full','--write','workspace']);
  for (const config of [{...modeConfig,toolMode:'standard'},{...modeConfig,writeMode:'off'},{...modeConfig,bashMode:'off'},{...modeConfig,connectionTest:true},{...modeConfig,executionBackend:'docker'}]) assert.ok(!toolNamesForMode(config).includes('challenge_tests'));
  assert.ok(!toolNamesForMode({...modeConfig,toolMode:'standard'}).includes('simulate_contract'));
  assert.match(serverInstructions(modeConfig), /challenge_tests.*regression/i);
  assert.match(serverInstructions(modeConfig), /simulate_contract.*API/i);
  assert.doesNotMatch(serverInstructions({...modeConfig,toolMode:'standard'}), /challenge_tests|simulate_contract/);
  assert.doesNotMatch(serverInstructions({...modeConfig,writeMode:'off'}), /challenge_tests/);
  const ws = (await client.callTool({name:'open_current_workspace',arguments:{}})).structuredContent.workspace_id;
  const call = (name,args) => client.callTool({name,arguments:{workspace_id:ws,...args}});
  assert.ok(names.includes('scratch_artifact'));
  assert.ok(!toolNamesForMode({...modeConfig,bashMode:'safe'}).includes('scratch_artifact'));
  const allocated = await call('scratch_artifact',{action:'create'});
  assert.notEqual(allocated.isError,true,JSON.stringify(allocated.structuredContent));
  const artifact = allocated.structuredContent;
  try {
    await fs.writeFile(path.join(artifact.path,'fixture.txt'),'owned fixture',{flag:'wx'});
    const preview = await call('scratch_artifact',{action:'preview',artifact_id:artifact.id});
    assert.equal(preview.structuredContent.files,1);
    assert.equal((await call('scratch_artifact',{action:'remove',artifact_id:'scratch_00000000-0000-0000-0000-000000000000'})).isError,true);
    const removed = await call('scratch_artifact',{action:'remove',artifact_id:artifact.id});
    assert.equal(removed.structuredContent.removed,true);
    await assert.rejects(fs.lstat(artifact.path),{code:'ENOENT'});
  } finally {
    try {
      await fs.lstat(artifact.path);
      const cleanup = await call('scratch_artifact',{action:'remove',artifact_id:artifact.id});
      assert.equal(cleanup.structuredContent.removed,true);
    } catch(error) { if(error.code!=='ENOENT') throw error; }
  }
  const available = await call('challenge_tests',{});
  assert.notEqual(available.isError,true);
  const check = available.structuredContent.checks.find(c=>c.command==='npm test');
  assert.ok(check);
  const experiment = await call('challenge_tests',{check_id:check.id,confirm:true,mutations:[
    {path:'logic.mjs',old_text:'n >= 2',new_text:'n > 2'},
    {path:'logic.mjs',old_text:'n + 1',new_text:'n + 2'},
    {path:'logic.mjs',old_text:'not present',new_text:'false'},
    {path:'logic.mjs',old_text:'n >= 2',new_text:')'}
  ]});
  assert.notEqual(experiment.isError,true,JSON.stringify(experiment.structuredContent));
  assert.equal(experiment.structuredContent.baseline.status,'passed',JSON.stringify(experiment.structuredContent.baseline));
  assert.deepEqual(experiment.structuredContent.mutations.map(m=>m.status),['detected','survived','invalid','invalid']);
  assert.equal(await fs.readFile(path.join(root,'logic.mjs'),'utf8'),original);
  assert.equal(git('status','--porcelain').trim(),'');
  // A Windows junction (or POSIX directory symlink) must never be traversed.
  // Preserve Git ignored-file semantics and explicitly tracked ignored files.
  const outside = path.join(base, 'outside');
  const link = path.join(root, 'external-link');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'outside-a.txt'), 'not workspace source');
  await fs.writeFile(path.join(outside, 'outside-b.txt'), 'not workspace source');
  await fs.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  await put('.gitignore', 'ignored-dir/\nignored-tracked.txt\n');
  await fs.mkdir(path.join(root, 'ignored-dir'));
  await put('ignored-dir/ignored.txt','not in the snapshot');
  await put('ignored-tracked.txt','explicitly tracked');
  git('add','-f','ignored-tracked.txt');
  await put('untracked.txt','eligible untracked file');
  try {
    const guarded = await call('challenge_tests',{check_id:check.id,confirm:true,mutations:[{path:'logic.mjs',old_text:'n >= 2',new_text:'n > 2'}]});
    assert.notEqual(guarded.isError,true,JSON.stringify(guarded.structuredContent));
    assert.equal(guarded.structuredContent.baseline.status,'passed');
    assert.equal(guarded.structuredContent.mutations[0].status,'detected');
    assert.equal(guarded.structuredContent.snapshot.files,experiment.structuredContent.snapshot.files+3);
    assert.equal(guarded.structuredContent.snapshot.omitted,1);
    assert.equal(guarded.structuredContent.source_evidence.changed_during_run,false);
    assert.equal(guarded.structuredContent.source_evidence.current_matches,null);
    assert.match(guarded.structuredContent.source_evidence.warning,/omitted paths/);
    assert.equal(await fs.readFile(path.join(outside,'outside-a.txt'),'utf8'),'not workspace source');
  } finally {
    await fs.unlink(link);
    git('reset','-q','HEAD','--','ignored-tracked.txt');
    await fs.rm(path.join(root,'ignored-dir'),{recursive:true});
    for(const name of ['.gitignore','ignored-tracked.txt','untracked.txt']) await fs.rm(path.join(root,name));
  }
  await put('logic.test.mjs',testSource.replace('boundary(2), true','boundary(2), false'));
  const badBaseline = await call('challenge_tests',{check_id:check.id,confirm:true,mutations:[{path:'logic.mjs',old_text:'n >= 2',new_text:'n > 2'}]});
  assert.equal(badBaseline.structuredContent.baseline.status,'inconclusive');
  assert.equal(badBaseline.structuredContent.mutations[0].status,'not_run');
  await put('logic.test.mjs',testSource);
  const denied = await call('challenge_tests',{check_id:check.id,confirm:true,mutations:[{path:'logic.test.mjs',old_text:'true',new_text:'false'}]});
  assert.equal(denied.isError,true);
  const noConsent = await call('challenge_tests',{check_id:check.id,mutations:[{path:'logic.mjs',old_text:'n >= 2',new_text:'n > 2'}]});
  assert.equal(noConsent.isError,true);
  const a = await call('simulate_contract',{path:'schema.json',seed:17});
  const b = await call('simulate_contract',{path:'schema.json',seed:17});
  assert.notEqual(a.isError,true,JSON.stringify(a.structuredContent));
  assert.deepEqual(a.structuredContent.scenarios,b.structuredContent.scenarios);
  const valid = a.structuredContent.scenarios.find(s=>s.name==='success').body;
  assert.ok(Number.isInteger(valid.score)&&valid.score>=1&&valid.score<=5);
  assert.ok(['ok','pending'].includes(valid.state));
  assert.ok(valid.steps.length>=1&&valid.steps.every(s=>s.length>=2&&s.length<=8));
  assert.equal(a.structuredContent.scenarios.find(s=>s.name==='rate_limit').status,429);
  assert.throws(()=>JSON.parse(a.structuredContent.scenarios.find(s=>s.name==='malformed').raw_body));
  const api = await call('simulate_contract',{path:'openapi.json',operation:{path:'/feedback',method:'post',status:'200'},seed:17});
  assert.notEqual(api.isError,true);
  assert.deepEqual(api.structuredContent.scenarios,a.structuredContent.scenarios);
  const ref = await call('simulate_contract',{path:'local-ref.json',seed:17});
  assert.notEqual(ref.isError,true,JSON.stringify(ref.structuredContent));
  const score = ref.structuredContent.scenarios.find(s=>s.name==='success').body.score;
  assert.ok(score>=0&&score<=1);
  assert.equal((await call('simulate_contract',{path:'remote-ref.json'})).isError,true);
  const rootRef = await call('simulate_contract',{path:'root-ref.json'});
  assert.notEqual(rootRef.isError,true,JSON.stringify(rootRef.structuredContent));
  assert.equal(rootRef.structuredContent.scenarios.find(s=>s.name==='boundary_min').body,2);
  assert.equal((await call('simulate_contract',{path:'cycle.json'})).isError,true);
  assert.equal((await call('simulate_contract',{path:'private.json'})).isError,true);
  assert.equal((await call('simulate_contract',{path:'unsupported.json'})).isError,true);
  assert.equal((await call('simulate_contract',{path:'.env'})).isError,true);
  assert.equal((await call('simulate_contract',{path:path.join(root,'schema.json')})).isError,true);
  await put('.codexpro-policy.json', JSON.stringify({version:2,toolRules:[{action:'read',resource:'schema.json',effect:'deny'},{action:'write',resource:'logic.mjs',effect:'deny'}]}));
  // Workspace policies are snapshotted when a server opens a workspace; use a fresh fixture server.
  const policyClient = new Client({name:'testing-labs-policy-smoke',version:'1'});
  const policyTransport = new StdioClientTransport({command:process.execPath,args:['dist/stdio.js','--root',root,'--allow-root',root,'--tool-mode','full','--bash','full','--write','workspace'],env:{...process.env,CODEXPRO_HOME:home,CODEXPRO_ALLOW_NO_HTTP_TOKEN:'1'}});
  try {
    await policyClient.connect(policyTransport);
    const policyWs = (await policyClient.callTool({name:'open_current_workspace',arguments:{}})).structuredContent.workspace_id;
    const policyCall = (name,args) => policyClient.callTool({name,arguments:{workspace_id:policyWs,...args}});
    assert.equal((await policyCall('simulate_contract',{path:'schema.json'})).isError,true);
    assert.equal((await policyCall('challenge_tests',{check_id:check.id,confirm:true,mutations:[{path:'logic.mjs',old_text:'n >= 2',new_text:'n > 2'}]})).isError,true);
  } finally { await policyClient.close(); }
  await fs.rm(path.join(root,'.codexpro-policy.json'));
  const cli = (...args) => spawnSync(process.execPath,['scripts/codexpro.mjs','labs',...args,'--root',root],{encoding:'utf8',timeout:45000,env:{...process.env,CODEXPRO_HOME:home,CODEXPRO_TOOL_MODE:'full',CODEXPRO_BASH_MODE:'full',CODEXPRO_WRITE_MODE:'workspace'}});
  const cliContract = cli('contract','--path','schema.json','--seed','17');
  assert.equal(cliContract.status,0,cliContract.stderr);
  assert.deepEqual(JSON.parse(cliContract.stdout).scenarios,a.structuredContent.scenarios);
  const cliChecks = cli('challenge','--json');
  assert.equal(cliChecks.status,0,cliChecks.stderr);
  assert.ok(JSON.parse(cliChecks.stdout).checks.some(c=>c.id===check.id));
  await put('mutations.json',JSON.stringify([{path:'logic.mjs',old_text:'n >= 2',new_text:'n > 2'}]));
  assert.notEqual(cli('challenge','--check-id',check.id,'--mutations-file','mutations.json').status,0);
  const cliExperiment = cli('challenge','--check-id',check.id,'--mutations-file','mutations.json','--confirm','--json');
  assert.equal(cliExperiment.status,0,cliExperiment.stderr);
  assert.equal(JSON.parse(cliExperiment.stdout).mutations[0].status,'detected');
  await fs.rm(path.join(root,'mutations.json'));
  assert.equal(git('status','--porcelain').trim(),'');
  console.log('testing labs MCP smoke passed');
} finally {
  try { await client.close(); } finally { await fs.rm(base,{recursive:true,force:true,maxRetries:8,retryDelay:100}); }
}
