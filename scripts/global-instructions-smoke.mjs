import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../dist/config.js';
import { WorkspaceManager,PathGuard } from '../dist/guard.js';
import { instructionsForPath } from '../dist/instructionOps.js';
import { workspaceSummary,readCodexContext } from '../dist/workspaceOps.js';
import { gatherContextV2 } from '../dist/contextOps.js';
import { ContextCache } from '../dist/contextCache.js';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
// Runner temp directories may use Windows short names or macOS /var aliases.
// Canonicalize the newly created fixture, not arbitrary configured Codex homes.
const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'codexpro-global-instructions-')));
const home=path.join(base,'home'),root=path.join(base,'repo');
const prev=process.env.CODEX_HOME;
process.env.CODEX_HOME=home;
try {
 await fs.mkdir(home);await fs.mkdir(path.join(root,'src.v2'),{recursive:true});
 await fs.writeFile(path.join(home,'AGENTS.md'),'GLOBAL_ONLY_MARKER\n');
 await fs.writeFile(path.join(home,'auth.json'),'NEVER_READ_THIS_FILE');
 await fs.writeFile(path.join(root,'AGENTS.md'),'ROOT_ONLY_MARKER\n');
 await fs.writeFile(path.join(root,'src.v2','AGENTS.md'),'NESTED_ONLY_MARKER\n');
 await fs.writeFile(path.join(root,'src.v2','Makefile'),'all:\n');
 const config=loadConfig(['--root',root,'--allow-root',root,'--bash','off','--write','off','--tool-mode','full']);
 const workspace=new WorkspaceManager(config).defaultWorkspace(),guard=new PathGuard(config);
 const resolve=p=>instructionsForPath(config,guard,workspace,p);
 let result=await resolve('src.v2/Makefile');
 assert.deepEqual(result.sources,['global:AGENTS.md','AGENTS.md','src.v2/AGENTS.md'],JSON.stringify(result.warnings));
 assert(result.text.indexOf('GLOBAL_ONLY_MARKER')<result.text.indexOf('ROOT_ONLY_MARKER'));
 assert(result.text.indexOf('ROOT_ONLY_MARKER')<result.text.indexOf('NESTED_ONLY_MARKER'));
 assert(!result.text.includes('NEVER_READ_THIS_FILE'));
 assert.deepEqual((await resolve('src.v2')).sources,result.sources);
 assert.deepEqual((await resolve('src.v2/newfile')).sources,result.sources);
 await fs.writeFile(path.join(home,'AGENTS.override.md'),'GLOBAL_OVERRIDE\n');
 await fs.writeFile(path.join(root,'AGENTS.override.md'),'ROOT_OVERRIDE\n');
 result=await resolve('src.v2/Makefile');
 assert.deepEqual(result.sources,['global:AGENTS.override.md','AGENTS.override.md','src.v2/AGENTS.md']);
 assert(!result.text.includes('GLOBAL_ONLY_MARKER')&&!result.text.includes('ROOT_ONLY_MARKER'));
 await fs.writeFile(path.join(home,'AGENTS.override.md'),'  \n');
 await fs.writeFile(path.join(root,'AGENTS.override.md'),'  \n');
 const summary=await workspaceSummary(config,guard,workspace,{includeTree:false});
 assert(summary.text.includes('GLOBAL_ONLY_MARKER')&&summary.text.includes('ROOT_ONLY_MARKER'));
 assert(!summary.text.includes('NESTED_ONLY_MARKER'));
 const ctx=await readCodexContext(config,guard,workspace,{targetPath:'src.v2/Makefile',includeAiBridge:false,includeGit:false});
 assert(ctx.text.includes('GLOBAL_ONLY_MARKER')&&ctx.text.includes('NESTED_ONLY_MARKER'));
 assert.deepEqual(ctx.agentsFiles,['AGENTS.md','src.v2/AGENTS.md']);
 const cache=new ContextCache(8);
 const opts={config,guard,workspace,cache,targetPath:'src.v2/Makefile',maxBytes:10000};
 assert.equal((await gatherContextV2(opts)).cache.hit,false);
 assert.equal((await gatherContextV2(opts)).cache.hit,true);
 await fs.writeFile(path.join(home,'AGENTS.md'),'GLOBAL_CHANGED_MARKER\n');
 const changed=await gatherContextV2(opts);
 assert.equal(changed.cache.hit,false);assert(changed.text.includes('GLOBAL_CHANGED_MARKER'));
 await fs.writeFile(path.join(home,'AGENTS.md'),'x'.repeat(90000));
 const tooLarge=await resolve('.');
 assert.equal(tooLarge.complete,false);assert(tooLarge.warnings.length);
 assert(!tooLarge.text.includes('x'.repeat(1000)));
 await fs.writeFile(path.join(home,'AGENTS.md'),'GLOBAL_CHANGED_MARKER\n');
 // Global-only workspace and empty/missing instructions.
 const only=path.join(base,'only');await fs.mkdir(only);
 const onlyConfig=loadConfig(['--root',only,'--allow-root',only,'--bash','off','--write','off','--tool-mode','full']);
 const onlyWorkspace=new WorkspaceManager(onlyConfig).defaultWorkspace(),onlyGuard=new PathGuard(onlyConfig);
 assert.deepEqual((await instructionsForPath(onlyConfig,onlyGuard,onlyWorkspace,'.')).sources,['global:AGENTS.md']);
 await fs.writeFile(path.join(home,'AGENTS.md'),'  \n');
 assert.deepEqual((await instructionsForPath(onlyConfig,onlyGuard,onlyWorkspace,'.')).sources,[]);
 // Construct a synthetic credential at runtime rather than committing a token-shaped literal.
 const syntheticToken=['sk','proj','1234567890'.repeat(4)].join('-');
 await fs.writeFile(path.join(home,'AGENTS.md'),'GLOBAL_CHANGED_MARKER\n'+['api','key'].join('_')+'='+syntheticToken+'\n');
 const redacted=await resolve('.');
 assert(!redacted.text.includes(syntheticToken));
 assert(redacted.text.includes('[REDACTED_SECRET]'));
 await fs.writeFile(path.join(home,'AGENTS.md'),'GLOBAL_CHANGED_MARKER\n');
 // A directory junction is supported on Windows without elevated symlink privilege.
 const external=path.join(base,'external');await fs.mkdir(external);await fs.writeFile(path.join(external,'AGENTS.md'),'OUTSIDE_MARKER');
 await fs.symlink(external,path.join(root,'outside'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(()=>resolve('outside'));
 const transport=new StdioClientTransport({command:process.execPath,args:['dist/stdio.js','--root',root,'--bash','off','--write','off','--tool-mode','full'],env:{...process.env,CODEX_HOME:home,CODEXPRO_HOME:path.join(base,'state'),CODEXPRO_ALLOW_NO_HTTP_TOKEN:'1'}});
 const client=new Client({name:'global-instructions-smoke',version:'1'});
 await client.connect(transport);
 try{
   const opened=await client.callTool({name:'open_current_workspace',arguments:{include_tree:false}});
   assert.equal(opened.structuredContent.global_agents_loaded,true);
   assert(opened.content[0].text.includes('GLOBAL_CHANGED_MARKER')&&opened.content[0].text.includes('ROOT_ONLY_MARKER'));
   assert.deepEqual(opened.structuredContent.instruction_sources,['global:AGENTS.md','AGENTS.md']);
   const explicitlyOpened=await client.callTool({name:'open_workspace',arguments:{root,include_tree:false}});
   assert.deepEqual(explicitlyOpened.structuredContent.instruction_sources,opened.structuredContent.instruction_sources);
   const snapshot=await client.callTool({name:'workspace_snapshot',arguments:{}});
   assert(snapshot.structuredContent.global_agents_loaded);
   assert.deepEqual(snapshot.structuredContent.instruction_sources,opened.structuredContent.instruction_sources);
   const codex=await client.callTool({name:'codex_context',arguments:{target_path:'src.v2/Makefile',include_ai_bridge:false,include_git:false}});
   assert.deepEqual(codex.structuredContent.instruction_sources,['global:AGENTS.md','AGENTS.md','src.v2/AGENTS.md']);
   assert(codex.content[0].text.includes('GLOBAL_CHANGED_MARKER'));
   const subtask=await client.callTool({name:'prepare_subtask_context',arguments:{target_path:'src.v2/Makefile',max_bytes:10000}});
   assert(subtask.content[0].text.includes('GLOBAL_CHANGED_MARKER'));

   const nested=await client.callTool({name:'instructions_for_path',arguments:{path:'src.v2/Makefile'}});
   assert(nested.content[0].text.includes('NESTED_ONLY_MARKER'));
   const first=await client.callTool({name:'gather_context',arguments:{target_path:'src.v2/Makefile',max_bytes:10000}});
   assert.equal(first.structuredContent.cache.hit,false);
   assert.equal((await client.callTool({name:'gather_context',arguments:{target_path:'src.v2/Makefile',max_bytes:10000}})).structuredContent.cache.hit,true);
   await fs.writeFile(path.join(home,'AGENTS.md'),'MCP_REFRESH_MARKER\n');
   const fresh=await client.callTool({name:'gather_context',arguments:{target_path:'src.v2/Makefile',max_bytes:10000}});
   assert.equal(fresh.structuredContent.cache.hit,false);
   assert(fresh.content[0].text.includes('MCP_REFRESH_MARKER'));
   const escaped=await client.callTool({name:'read',arguments:{path:path.join(home,'auth.json')}});
   assert.equal(escaped.isError,true);
 }finally{await client.close();}
 console.log('global instructions smoke passed');
}finally{
 if(prev===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=prev;
 // Fixture root created by this test; remove only the junction itself before owned-root cleanup.
 const junction=path.join(root,'outside');
 try{const st=await fs.lstat(junction);if(st.isSymbolicLink())await fs.unlink(junction);}catch(e){if(e.code!=='ENOENT')throw e;}
 await fs.rm(base,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
