import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PathGuard, WorkspaceManager, WorkspaceRegistry } from '../dist/guard.js';
import { applyWorkspacePolicy } from '../dist/policyOps.js';
import { listFiles } from '../dist/fsOps.js';
import { searchWorkspace, searchBackendInfo } from '../dist/searchOps.js';
import { inspectDependency } from '../dist/dependencyOps.js';
import { loadConfig } from '../dist/config.js';
import { createScratch, removeScratch, assertReceipt } from '../dist/scratchSafety.js';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const scratch = await createScratch();
const env = {...process.env, CODEXPRO_HOME:scratch.root, CODEXPRO_BASH_TRANSCRIPT:'', CODEXPRO_TOOL_CARDS:'1'};
const success = "printf 'fixture-success'";
const failure = "printf 'fixture-stdout'; printf 'fixture-stderr' >&2; exit 7";
async function test(defaultMode, testCases) {
  const args = ['dist/stdio.js','--root',scratch.root,'--allow-root',scratch.root,'--tool-mode','full','--bash','full','--write','workspace'];
  if(defaultMode) args.push('--bash-transcript',defaultMode);
  const client = new Client({name:'bash-transcript-smoke',version:'1'});
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args,env}));
    const config = (await client.callTool({name:'server_config',arguments:{}})).structuredContent;
    assert.equal(config.bashTranscript,defaultMode ?? 'auto');
    const bash = (await client.listTools()).tools.find(t=>t.name==='bash');
    assert.deepEqual(bash.inputSchema.properties.transcript.enum,['auto','compact','full']);
    // Terminal calls are data-first even when rich tool cards are enabled.
    assert.equal(config.toolCards,true);
    assert.equal(bash._meta?.ui?.resourceUri,undefined);
    assert.equal(bash._meta?.['openai/outputTemplate'],undefined);
    assert.equal(bash._meta?.['openai/toolInvocation/invoking'],undefined);
    assert.equal(bash._meta?.['openai/toolInvocation/invoked'],undefined);
    for (const [command, override, effective, code] of testCases) {
      const result = await client.callTool({name:'bash',arguments:{command,...(override?{transcript:override}:{})}});
      assert.notEqual(result.isError,true,JSON.stringify(result.structuredContent));
      const data = result.structuredContent;
      const text = result.content[0].text;
      assert.equal(data.exitCode,code);
      assert.equal(data.transcript_mode,override ?? defaultMode ?? 'auto');
      assert.equal(data.transcript_effective,effective);
      assert.match(data.stdout,/fixture-/);
      assert.equal(text.includes('## stdout'),effective==='full',text);
      if(effective==='full') {
        assert.ok(text.includes(data.stdout));
        if(code!==0) assert.ok(text.includes(data.stderr));
      } else assert.match(text,/structured tool result/);
    }
    if (!defaultMode) {
      if (process.platform === 'win32' && config.bashRuntime?.runtime === 'native-bash') {
        // Native-to-MSYS argv can silently discard the tail of a long script.
        // A syntactically valid truncated prefix can still exit successfully.
        const prefix = "printf 'fixture-prefix\\n'; #";
        const suffix = "\nprintf 'fixture-suffix\\n'";
        const commandOfLength = length => prefix + 'x'.repeat(length - prefix.length - suffix.length) + suffix;
        const boundary = await client.callTool({name:'bash',arguments:{command:commandOfLength(8000)}});
        assert.notEqual(boundary.isError,true);
        assert.equal(boundary.structuredContent.exitCode,0);
        assert.equal(boundary.structuredContent.stdout.replace(/\r\n/g,'\n'),'fixture-prefix\nfixture-suffix\n');
        for (const length of [8001, 9000, 32768, 100000]) {
          const result = await client.callTool({name:'bash',arguments:{command:commandOfLength(length)}});
          assert.notEqual(result.isError,true,JSON.stringify(result.content).slice(0,400));
          assert.equal(result.structuredContent.exitCode,0);
          assert.equal(result.structuredContent.commandTransport,'framed-stdin');
          assert.equal(result.structuredContent.stdout.replace(/\r\n/g,'\n'),'fixture-prefix\nfixture-suffix\n');
        }
        const managed = await client.callTool({name:'start_workspace_process',arguments:{command:commandOfLength(33000)}});
        assert.notEqual(managed.isError,true);
        assert.equal(managed.structuredContent.process.commandTransport,'framed-stdin');
        const processId = managed.structuredContent.process.id;
        const deadline = Date.now()+15000;
        let record;
        do {
          record=(await client.callTool({name:'workspace_process_status',arguments:{process_id:processId}})).structuredContent.process;
          if(record.state==='exited'||record.state==='failed')break;
          await new Promise(resolve=>setTimeout(resolve,75));
        } while(Date.now()<deadline);
        assert.equal(record.state,'exited');
        assert.equal(record.exitCode,0);
        const output=(await client.callTool({name:'read_workspace_process_output',arguments:{process_id:processId}})).structuredContent;
        assert.equal(output.stdout.replace(/\r\n/g,'\n'),'fixture-prefix\nfixture-suffix\n');
        const lateDenied = "printf marker > denied-prefix.txt; #" + 'x'.repeat(9000) + '\neval "$UNTRUSTED_FIXTURE"';
        for (const name of ['bash','start_workspace_process']) {
          const denied = await client.callTool({name,arguments:{command:lateDenied}});
          assert.equal(denied.isError,true);
          assert.match(denied.content[0].text,/dynamic shell evaluation/i);
          await assert.rejects(fs.stat(path.join(scratch.root,'denied-prefix.txt')), {code:'ENOENT'});
          const oversized = await client.callTool({name,arguments:{command:commandOfLength(100001)}});
          assert.equal(oversized.isError,true);
        }
      }
      const interrupted = await client.callTool({name:'bash',arguments:{command:"printf 'fixture-timeout'; sleep 5",timeout_ms:1000}});
      assert.notEqual(interrupted.isError,true);
      assert.equal(interrupted.structuredContent.terminationReason,'timeout');
      assert.equal(interrupted.structuredContent.transcript_effective,'full');
      assert.match(interrupted.content[0].text,/Termination: timeout/);
      const first = await client.callTool({name:'bash',arguments:{command:success,idempotency_key:'fixture-replay'}});
      const replay = await client.callTool({name:'bash',arguments:{command:success,idempotency_key:'fixture-replay',transcript:'full'}});
      assert.equal(replay.structuredContent.replayed,true);
      assert.equal(replay.structuredContent.operation.id,first.structuredContent.operation.id);
      assert.match(replay.content[0].text,/command not repeated/);
    }
    const invalid = await client.callTool({name:'bash',arguments:{command:success,transcript:'invalid'}});
    assert.equal(invalid.isError,true);
    const after = (await client.callTool({name:'server_config',arguments:{}})).structuredContent;
    assert.equal(after.bashTranscript,defaultMode ?? 'auto');
  } finally { await client.close(); }
}
try {
  // Explicit mode typos and missing values must not silently select a different authority.
  const rootArgs = ['--root', scratch.root];
  for (const [flag, allowed] of [['bash', ['off','safe','full']], ['write', ['off','handoff','workspace']], ['tool-mode', ['minimal','standard','full']]]) {
    for (const invalid of [[`--${flag}`, 'typo'], [`--${flag}`], [`--${flag}=`]]) {
      assert.throws(() => loadConfig([...rootArgs, ...invalid]), new RegExp(flag, 'i'));
    }
    for (const valid of allowed) {
      const key = flag === 'tool-mode' ? 'toolMode' : `${flag}Mode`;
      assert.equal(loadConfig([...rootArgs, `--${flag}`, valid])[key], valid);
    }
  }
  const modeEnv = ['CODEXPRO_BASH_MODE','CODEXPRO_WRITE_MODE','CODEXPRO_TOOL_MODE','CODEXPRO_MAX_OUTPUT_BYTES','CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES','CODEXPRO_ACCESS_PROFILE'];
  const prior = Object.fromEntries(modeEnv.map(key => [key, process.env[key]]));
  try {
    for (const key of modeEnv) delete process.env[key];
    assert.equal(loadConfig(rootArgs).bashMode,'safe');
    assert.equal(loadConfig(rootArgs).accessProfile,'safe');
    assert.equal(loadConfig([...rootArgs,'--bash','full']).accessProfile,'legacy-full');
    const selected = loadConfig([...rootArgs,'--access-profile','full','--bash','off','--write','off','--tool-mode','minimal']);
    assert.equal(selected.accessProfile,'full');
    assert.equal(selected.bashMode,'off');
    assert.equal(selected.writeMode,'off');
    assert.equal(selected.toolMode,'minimal');
    assert.equal(loadConfig([...rootArgs,'--access-profile','full']).bashMode,'full');
    assert.throws(() => loadConfig([...rootArgs,'--access-profile','safe','--bash','full']), /access.profile|safe/i);
    for (const invalid of [['--access-profile'],['--access-profile='],['--access-profile','typo']]) {
      assert.throws(() => loadConfig([...rootArgs,...invalid]), /access.profile|unrestricted/i);
    }
    assert.throws(()=>loadConfig(['--access-profile','unrestricted']),/explicit.*root/i);
    assert.throws(()=>loadConfig([...rootArgs,'--access-profile','unrestricted','--allow-root=']),/allow-root/i);
    const unrestricted=loadConfig([...rootArgs,'--access-profile','unrestricted','--bash','off','--write','off','--tool-mode','minimal']);
    assert.equal(unrestricted.accessProfile,'unrestricted');
    assert.equal(unrestricted.bashMode,'off');
    assert.equal(unrestricted.writeMode,'off');
    assert.equal(unrestricted.toolMode,'minimal');
    assert.equal(unrestricted.requireHttpToken,true);
    process.env.CODEXPRO_ACCESS_PROFILE = 'unrestricted';
    try { assert.equal(loadConfig(rootArgs).accessProfile,'safe','environment must not opt into a broader profile'); }
    finally { delete process.env.CODEXPRO_ACCESS_PROFILE; }
    for (const key of modeEnv.slice(0,3)) {
      process.env[key] = 'typo';
      assert.throws(() => loadConfig(rootArgs), new RegExp(key, 'i'));
      delete process.env[key];
    }
    process.env.CODEXPRO_MAX_OUTPUT_BYTES = '120000';
    process.env.CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES = '64000';
    assert.throws(() => loadConfig(rootArgs), /CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES/);
    process.env.CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES = '120001';
    assert.equal(loadConfig(rootArgs).maxBashObservedOutputBytes,120001);
  } finally {
    for (const key of modeEnv) { if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key]; }
  }
  const project = path.join(scratch.root, 'profile-project');
  const secondProject = path.join(scratch.root,'second-profile-project');
  await fs.mkdir(secondProject);
  await fs.writeFile(path.join(secondProject,'second.txt'),'fixture-second-root');
  const ordinary = 'node_modules/demo/index.js';
  await fs.mkdir(path.join(project, 'node_modules', 'demo'), { recursive: true });
  await fs.mkdir(path.join(project, 'dist'));
  await fs.mkdir(path.join(project, '.codexpro'));
  await fs.writeFile(path.join(project, ordinary), 'fixture-generated-needle\n');
  await fs.writeFile(path.join(project, 'node_modules/demo/.env'), 'fixture-protected-needle\n');
  await fs.writeFile(path.join(project, '.codexpro/state.json'), '{}');
  await fs.writeFile(path.join(project, 'dist/bundle.js'), 'fixture-generated-needle\n');
  await fs.mkdir(path.join(project, 'dist/private-state'));
  await fs.writeFile(path.join(project, 'dist/private-state/receipt.json'), '{}');
  await fs.writeFile(path.join(project, 'source.js'), 'fixture-source-needle\n');
  await fs.writeFile(path.join(scratch.root, 'outside-profile.txt'), 'outside fixture');
  const isolatedEnv = {...env, CODEXPRO_ALLOWED_ROOTS:project, CODEBASE_BRIDGE_ALLOWED_ROOTS:'', CODEXPRO_ALLOW_HOME:'0', CODEXPRO_CONNECTION_TEST:'0', CODEXPRO_CODEGRAPH:'0', CODEXPRO_LSP:'0', CODEXPRO_OPERATION_DIR:path.join(scratch.root,'profile-ops'), CODEXPRO_CHECKPOINT_DIR:path.join(scratch.root,'profile-checkpoints'), CODEXPRO_ACTIVITY_DIR:path.join(project,'dist/private-state')};
  const profileArgs = ['--root',project,'--allow-root',project,'--allow-root',secondProject,'--tool-mode','full','--write','off'];
  for (const [mode,flags] of [['safe',['--bash','safe']],['legacy-full',['--bash','full']],['full',['--access-profile','full','--bash','off']]]) {
    const client = new Client({name:'access-profile-fixture',version:'1'});
    try {
      await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/stdio.js',...profileArgs,...flags],env:isolatedEnv}));
      const call = (name,args={}) => client.callTool({name,arguments:args});
      const info = (await call('server_config')).structuredContent;
      assert.equal(info.accessProfile,mode);
      assert.equal(info.writeMode,'off');
      const read = await call('read',{path:ordinary});
      assert.equal(Boolean(read.isError),mode!=='full',JSON.stringify(read.structuredContent));
      if (mode==='full') {
        assert.match(read.structuredContent.text,/fixture-generated-needle/);
        const names = (await client.listTools()).tools.map(t=>t.name);
        assert.ok(!names.includes('bash') && !names.includes('write') && !names.includes('edit'));
        const broad = await call('tree',{include_hidden:true});
        assert.ok(!broad.structuredContent.text.includes('node_modules'));
        const targeted = await call('tree',{path:'node_modules',include_hidden:true});
        assert.match(targeted.structuredContent.text,/index\.js/);
        assert.ok(!targeted.structuredContent.text.includes('.env'));
        const search = await call('search',{query:'fixture-generated-needle',path:'node_modules',include_hidden:true});
        assert.equal(search.structuredContent.matches.length,1,JSON.stringify(search.structuredContent));
        assert.equal(search.structuredContent.matches[0].path,ordinary);
        const defaultSearch = await call('search',{query:'fixture-generated-needle'});
        assert.equal(defaultSearch.structuredContent.matches.length,0);
      }
      for (const blocked of ['node_modules/demo/.env','../outside-profile.txt',path.join(scratch.root,'outside-profile.txt')]) {
        assert.equal((await call('read',{path:blocked})).isError,true,blocked);
      }
      if (mode==='full') {
        for (const blocked of ['.codexpro/state.json','dist/private-state/receipt.json']) assert.equal((await call('read',{path:blocked})).isError,true,blocked);
        // A child directory must not become a new policy root merely by selecting it.
        for (const child of ['node_modules/demo','.codexpro','dist/private-state']) {
          const opened = await call('open_workspace',{root:path.join(project,child),include_tree:false});
          assert.equal(opened.isError,true,child);
        }
        const generatedTree = await call('tree',{path:'dist',include_hidden:true});
        assert.match(generatedTree.structuredContent.text,/bundle\.js/);
        assert.ok(!generatedTree.structuredContent.text.includes('private-state'));
        const second = await call('open_workspace',{root:secondProject,include_tree:false});
        assert.equal(Boolean(second.isError),false);
        assert.match((await call('read',{path:'second.txt'})).structuredContent.text,/fixture-second-root/);
        assert.equal((await call('read',{path:path.join(project,ordinary)})).isError,true);
        const reopened = await call('open_workspace',{root:project,include_tree:false});
        assert.equal(Boolean(reopened.isError),false);
      }
      assert.equal((await call('server_config')).structuredContent.accessProfile,mode);
    } finally { await client.close(); }
  }
  // Unrestricted may select children of locally authorized scopes without
  // accepting inherited root grants or using a child to discard policy.
  const hostScope=path.join(scratch.root,'host-scope');
  const hostProject=path.join(hostScope,'projects','one');
  const governed=path.join(hostScope,'governed');
  const outside=path.join(scratch.root,'not-authorized');
  for(const dir of [hostProject,path.join(governed,'child'),path.join(hostScope,'.ssh','nested'),outside]) await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(hostProject,'ordinary.txt'),'host-scope fixture');
  await fs.writeFile(path.join(hostProject,'.env'),'synthetic private fixture');
  await fs.writeFile(path.join(hostProject,'scope-blocked.txt'),'synthetic blocked fixture');
  await fs.writeFile(path.join(governed,'child','private.txt'),'synthetic governed fixture');
  await fs.writeFile(path.join(governed,'.codexpro-policy.json'),JSON.stringify({version:1,writeMode:'off',blockedGlobs:['child/**'],limits:{maxReadBytes:1024},analysisLimits:{maxAnalyzedFiles:10}}));
  const hostArgs=['--root',project,'--allow-root',hostScope,'--access-profile','unrestricted','--bash','off','--write','off','--tool-mode','full'];
  const hostClient=new Client({name:'unrestricted-host-scope-fixture',version:'1'});
  try{
    await hostClient.connect(new StdioClientTransport({command:process.execPath,args:['dist/stdio.js',...hostArgs],env:{...isolatedEnv,CODEXPRO_ALLOWED_ROOTS:outside,CODEXPRO_ALLOW_HOME:'1',CODEBASE_BRIDGE_ALLOWED_ROOTS:outside,CODEXPRO_BLOCKED_GLOBS:'projects/one/scope-blocked.txt'}}));
    const call=(name,args={})=>hostClient.callTool({name,arguments:args});
    const cfg=(await call('server_config')).structuredContent;
    assert.equal(cfg.accessProfile,'unrestricted');
    assert.equal(cfg.bashMode,'off');
    assert.equal(cfg.writeMode,'off');
    const open=async root=>call('open_workspace',{root,include_tree:false});
    assert.equal(Boolean((await open(hostProject)).isError),false);
    assert.match((await call('read',{path:'ordinary.txt'})).structuredContent.text,/host-scope fixture/);
    assert.equal((await call('read',{path:'.env'})).isError,true);
    assert.equal((await call('read',{path:'scope-blocked.txt'})).isError,true);
    assert.equal((await open(outside)).isError,true);
    assert.equal((await open(path.join(hostScope,'.ssh','nested'))).isError,true);
    assert.equal((await open(path.join(governed,'child'))).isError,true);
    assert.equal(Boolean((await open(hostScope)).isError),false);
    assert.equal((await call('read',{path:'governed/child/private.txt'})).isError,true);
    assert.equal(Boolean((await open(governed)).isError),false);
    const policy=(await call('effective_policy')).structuredContent;
    assert.equal(policy.effective.maxReadBytes,1024);
    assert.equal(policy.effective.analysisLimits.maxAnalyzedFiles,10);
    assert.equal((await call('read',{path:'child/private.txt'})).isError,true);
    assert.equal(policy.policy_applicability.access_rules,'enforced');
    const names=(await hostClient.listTools()).tools.map(t=>t.name);
    assert.ok(!names.includes('bash')&&!names.includes('write')&&!names.includes('edit'));
  }finally{await hostClient.close();}
  const hostWriter=new Client({name:'unrestricted-host-write-fixture',version:'1'});
  try{
    await hostWriter.connect(new StdioClientTransport({command:process.execPath,args:['dist/stdio.js',...hostArgs,'--write','workspace','--bash','full'],env:{...isolatedEnv,CODEXPRO_ALLOW_GIT_PUSH:'0',CODEXPRO_INHERIT_ENV:'0'}}));
    const call=(name,args={})=>hostWriter.callTool({name,arguments:args});
    const open=async root=>call('open_workspace',{root,include_tree:false});
    assert.equal(Boolean((await open(hostProject)).isError),false);
    const write=await call('write',{path:'dist/generated.txt',content:'ordinary generated fixture',overwrite:false});
    assert.equal(Boolean(write.isError),false,JSON.stringify(write.structuredContent));
    assert.equal(await fs.readFile(path.join(hostProject,'dist/generated.txt'),'utf8'),'ordinary generated fixture');
    assert.equal((await call('write',{path:'.env',content:'synthetic overwrite fixture'})).isError,true);
    assert.equal(await fs.readFile(path.join(hostProject,'.env'),'utf8'),'synthetic private fixture');
    const shell=await call('bash',{command:'bash -c "printf fixture-host-advisory" | cat'});
    assert.equal(shell.structuredContent.exitCode,0);
    assert.match(shell.structuredContent.stdout,/fixture-host-advisory/);
    assert.ok(shell.structuredContent.safetyAdvisories.some(f=>f.category==='shell_wrapper'));
    assert.equal(Boolean((await open(governed)).isError),false);
    assert.equal((await call('write',{path:'new.txt',content:'synthetic fixture'})).isError,true);
    assert.equal(await fs.stat(path.join(governed,'new.txt')).catch(()=>null),null);
  }finally{await hostWriter.close();}
  const full = loadConfig([...profileArgs,'--access-profile','full','--bash','off']);
  // Shared registries are caches, not additional authorization for a workspace ID.
  const shared = new WorkspaceRegistry();
  const legacy = new WorkspaceManager({...full,accessProfile:'legacy-full'},shared);
  const nested = legacy.openWorkspace(path.join(project,'node_modules/demo'));
  const fullManager = new WorkspaceManager(full,shared);
  assert.throws(()=>fullManager.getWorkspace(nested.id),/explicitly configured workspace root/i);
  const approved = legacy.openWorkspace(project);
  assert.equal(fullManager.getWorkspace(approved.id).root,approved.root);
  const protectedRoot = path.join(project,'dist/private-state');
  const protectedConfig = {...full,allowedRoots:[...full.allowedRoots,protectedRoot],activityDir:protectedRoot};
  assert.throws(()=>new WorkspaceManager(protectedConfig).openWorkspace(protectedRoot),/protected|blocked/i);
  assert.throws(()=>new PathGuard(protectedConfig).resolve({id:'synthetic-protected-root',root:protectedRoot},'.'),/protected|blocked/i);
  const policyReject = new WorkspaceManager(full,shared,()=>{throw new Error('synthetic policy rejection');});
  assert.throws(()=>policyReject.getWorkspace(approved.id),/synthetic policy rejection/);
  assert.deepEqual(policyReject.listWorkspaces(),[]);
  const stateHome = path.join(project,'custom-state-home');
  for (const name of ['profiles','runtime','secrets','hooks','bin']) {
    await fs.mkdir(path.join(stateHome,name),{recursive:true});
    await fs.writeFile(path.join(stateHome,name,'fixture.txt'),'synthetic-state');
  }
  await fs.writeFile(path.join(stateHome,'user-preferences.json'),'{}');
  const savedHome = process.env.CODEXPRO_HOME;
  let workerConfig;
  try {
    process.env.CODEXPRO_HOME=stateHome;
    workerConfig=JSON.parse(JSON.stringify(loadConfig([...profileArgs,'--access-profile','full','--bash','off'])));
    delete process.env.CODEXPRO_HOME;
    const workerGuard=new PathGuard(workerConfig);
    for (const file of ['profiles/fixture.txt','runtime/fixture.txt','secrets/fixture.txt','hooks/fixture.txt','bin/fixture.txt','user-preferences.json']) {
      const target=path.join(stateHome,file);
      assert.throws(()=>workerGuard.resolve(approved,target),/blocked|protected/i);
      assert.throws(()=>workerGuard.resolve(approved,target,{forWrite:true}),/blocked|protected/i);
    }
    assert.equal(workerGuard.resolve(approved,ordinary).relPath,ordinary);
    const sourceResult=await searchWorkspace(workerConfig,workerGuard,approved,{query:'fixture-source-needle',includeHidden:true});
    assert.equal(sourceResult.used,'node','Full must verify each candidate before a search backend opens it');
    assert.equal(sourceResult.matches.length,1);
    const protectedResult=await searchWorkspace(workerConfig,workerGuard,approved,{query:'synthetic-state',includeHidden:true,glob:'**/*.txt'});
    assert.equal(protectedResult.matches.length,0);
    const legacyConfig={...workerConfig,accessProfile:'legacy-full',blockedGlobs:[...workerConfig.blockedGlobs,'custom-state-home/**']};
    const legacyGuard=new PathGuard(legacyConfig);
    if(searchBackendInfo().ripgrepAvailable){
      const rgConfig=path.join(scratch.root,'ripgrep-fixture.conf');
      await fs.writeFile(rgConfig,'--glob=!*\n');
      const savedRg=process.env.RIPGREP_CONFIG_PATH;
      try{
        process.env.RIPGREP_CONFIG_PATH=rgConfig;
        const result=await searchWorkspace(legacyConfig,legacyGuard,approved,{query:'fixture-source-needle',includeHidden:true,glob:'**/*.js'});
        assert.equal(result.used,'ripgrep');
        assert.equal(result.matches.length,1,'ripgrep inherited external config');
        const excluded=await searchWorkspace(legacyConfig,legacyGuard,approved,{query:'fixture-protected-needle',includeHidden:true,glob:'**/.env'});
        assert.equal(excluded.matches.length,0);
        console.log('real ripgrep config/exclusion fixture passed');
      } finally{
        if(savedRg===undefined) delete process.env.RIPGREP_CONFIG_PATH; else process.env.RIPGREP_CONFIG_PATH=savedRg;
      }
    } else console.log('ripgrep not installed; guarded Node fallback verified');
  } finally {
    if(savedHome===undefined) delete process.env.CODEXPRO_HOME; else process.env.CODEXPRO_HOME=savedHome;
  }
  // The specialized dependency inspector must not bypass Full's native path guard.
  await fs.writeFile(path.join(project,'package.json'),JSON.stringify({name:'profile-app',dependencies:{demo:'1.0.0'}}));
  const demoRoot=path.join(project,'node_modules/demo');
  await fs.writeFile(path.join(demoRoot,'package.json'),JSON.stringify({name:'demo',version:'1.0.0',main:'index.js',types:'private-state/hidden.d.ts'}));
  await fs.mkdir(path.join(demoRoot,'private-state'));
  await fs.writeFile(path.join(demoRoot,'private-state/hidden.d.ts'),'export declare const syntheticPrivateSymbol: string;');
  await fs.writeFile(path.join(demoRoot,'README.md'),'synthetic private readme');
  const dependencyConfig=applyWorkspacePolicy({...full,activityDir:path.join(demoRoot,'private-state')},{blockedGlobs:['node_modules/demo/README.md']});
  const dependencyGuard=new PathGuard(dependencyConfig);
  const dependency=await inspectDependency(dependencyConfig,dependencyGuard,approved,{packageName:'demo',symbol:'syntheticPrivateSymbol'});
  assert.equal(dependency.installedVersion,'1.0.0');
  assert.equal(dependency.resolvedEntrypoint,'index.js');
  assert.equal(dependency.typesEntrypoint,null);
  assert.equal(dependency.readme,undefined);
  assert.equal(dependency.symbol.status,'not_found');
  const deniedDependency=await inspectDependency({...full,activityDir:demoRoot},new PathGuard({...full,activityDir:demoRoot}),approved,{packageName:'demo'});
  assert.equal(deniedDependency.installedVersion,null);
  const ordinaryGuard = new PathGuard(full);
  const aliasSource = path.join(project,'dist/bundle.js');
  const alias = path.join(project,'dist/.env');
  const original = await fs.lstat(aliasSource,{bigint:true});
  await fs.link(aliasSource,alias);
  try {
    assert.throws(()=>ordinaryGuard.resolve(approved,'dist/bundle.js'),/hardlink|blocked/i);
    assert.throws(()=>ordinaryGuard.resolve(approved,'dist/bundle.js',{forWrite:true}),/hardlink|blocked/i);
  } finally {
    await assertReceipt(scratch);
    assert.equal(await fs.realpath(path.dirname(alias)),path.dirname(alias));
    const linked = await fs.lstat(alias,{bigint:true});
    const source = await fs.lstat(aliasSource,{bigint:true});
    assert.ok(linked.isFile() && !linked.isSymbolicLink() && linked.dev===original.dev && linked.ino===original.ino && linked.birthtimeNs===original.birthtimeNs && source.ino===original.ino && source.dev===original.dev && source.nlink===2n && linked.nlink===2n);
    await fs.unlink(alias);
    await assert.rejects(fs.lstat(alias),{code:'ENOENT'});
    assert.equal((await fs.lstat(aliasSource,{bigint:true})).nlink,1n);
  }
  const stateAlias = path.join(project,'state-alias');
  await fs.symlink(protectedRoot,stateAlias,process.platform==='win32'?'junction':'dir');
  const aliasIdentity = await fs.lstat(stateAlias,{bigint:true});
  try {
    const aliasedConfig = {...full,activityDir:stateAlias};
    const aliasedGuard = new PathGuard(aliasedConfig);
    for (const file of ['state-alias/receipt.json','dist/private-state/receipt.json']) {
      assert.throws(()=>aliasedGuard.resolve(approved,file),/blocked|protected/i);
    }
    assert.throws(()=>aliasedGuard.resolve(approved,'dist/private-state/new.txt',{forWrite:true}),/protected|blocked/i);
  } finally {
    await assertReceipt(scratch);
    assert.equal(await fs.realpath(path.dirname(stateAlias)),path.dirname(stateAlias));
    const now = await fs.lstat(stateAlias,{bigint:true});
    assert.ok(now.isSymbolicLink() && now.dev===aliasIdentity.dev && now.ino===aliasIdentity.ino && now.birthtimeNs===aliasIdentity.birthtimeNs);
    assert.equal(await fs.realpath(stateAlias),await fs.realpath(protectedRoot));
    await fs.unlink(stateAlias);
    await assert.rejects(fs.lstat(stateAlias),{code:'ENOENT'});
    assert.equal(await fs.readFile(path.join(protectedRoot,'receipt.json'),'utf8'),'{}');
  }
  const tightened = applyWorkspacePolicy(full,{blockedGlobs:['node_modules/demo/**'],limits:{maxReadBytes:1024}});
  const workspace = new WorkspaceManager(tightened).defaultWorkspace();
  const guard = new PathGuard(tightened);
  assert.throws(()=>guard.resolve(workspace,ordinary),/blocked/i);
  assert.equal(tightened.maxReadBytes,Math.min(full.maxReadBytes,1024));
  const files = await listFiles(guard,workspace,{root:'.',maxFiles:100});
  assert.ok(files.includes('source.js') && !files.includes(ordinary));
  const advisoryClient = new Client({name:'full-advisory-fixture',version:'1'});
  try {
    await advisoryClient.connect(new StdioClientTransport({command:process.execPath,args:['dist/stdio.js','--root',project,'--access-profile','full','--bash','full','--tool-mode','full','--write','workspace'],env:isolatedEnv}));
    const command = 'bash -c "printf fixture-advisory" | cat';
    const executed = await advisoryClient.callTool({name:'bash',arguments:{command}});
    assert.equal(executed.structuredContent.exitCode,0);
    assert.match(executed.structuredContent.stdout,/fixture-advisory/);
    assert.match(executed.content[0].text,/Safety advisories/);
    const findings = executed.structuredContent.safetyAdvisories;
    assert.ok(findings.some(f=>f.category==='shell_wrapper') && findings.some(f=>f.category==='compound_command'));
    assert.ok(findings.every(f=>f.requiresAdditionalAuthorization===false));
    const managed = await advisoryClient.callTool({name:'start_workspace_process',arguments:{command}});
    assert.equal(Boolean(managed.isError),false);
    const record=managed.structuredContent.process;
    assert.deepEqual(record.safetyAdvisories,findings);
    let finished=record;
    for (let i=0;i<30 && ['running','stopping'].includes(finished.state);i++) {
      await new Promise(resolve=>setTimeout(resolve,100));
      const status=await advisoryClient.callTool({name:'workspace_process_status',arguments:{process_id:record.id}});
      finished=status.structuredContent.process;
    }
    assert.equal(finished.state,'exited');
    assert.equal(finished.exitCode,0);
    assert.deepEqual(finished.safetyAdvisories,findings);
  } finally { await advisoryClient.close(); }
  const invalidSave = spawnSync(process.execPath,['scripts/codexpro.mjs','settings','set','--root',project,'--access-profile','full'],{env:isolatedEnv,encoding:'utf8',timeout:10000});
  assert.notEqual(invalidSave.status,0,'expanded profile persistence must not be granted by a non-interactive command');
  assert.match(invalidSave.stderr+invalidSave.stdout,/local interactive terminal/i);
  await test(undefined,[[success,undefined,'compact',0],[failure,undefined,'full',7],[success,'full','full',0],[failure,'compact','compact',7],[success,'auto','compact',0]]);
  await test('compact',[[failure,undefined,'compact',7],[failure,'auto','full',7],[success,'full','full',0]]);
  await test('full',[[success,undefined,'full',0],[success,'auto','compact',0],[failure,'compact','compact',7]]);
  assert.equal(loadConfig(['--root',scratch.root,'--bash-transcript','auto']).bashTranscript,'auto');
  console.log('bash transcript MCP smoke passed');
} finally { await removeScratch(scratch); }
