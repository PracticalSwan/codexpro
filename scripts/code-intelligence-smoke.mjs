import assert from "node:assert/strict";
import fs from "node:fs/promises"; import os from "node:os"; import path from "node:path";
import { loadConfig } from "../dist/config.js"; import { PathGuard } from "../dist/guard.js";
import { findFiles } from "../dist/searchBackends.js"; import { CodeGraphProvider, syncCodeGraph } from "../dist/analysis/codegraphProvider.js"; import { LspProvider } from "../dist/analysis/lspProvider.js"; import { searchOptionalAnalysisProviders } from "../dist/analysis/providers.js"; import { gatherContext } from "../dist/contextOps.js";
const rootRaw=await fs.mkdtemp(path.join(os.tmpdir(),"codexpro-code-intel-")); const root=await fs.realpath(rootRaw); const marker=path.join(root,"lsp-exited.txt");
await fs.mkdir(path.join(root,"src"),{recursive:true}); await fs.writeFile(path.join(root,"src","authServer.ts"),'export const authServer = 1;\n'); await fs.writeFile(path.join(root,"src","consumer.ts"),'import { authServer } from "./authServer";\nconsole.log(authServer);\n');
const fakeCg=path.join(root,"fake-codegraph.mjs"); await fs.writeFile(fakeCg,`const a=process.argv.slice(2); const root=${JSON.stringify(root)}; if(a[0]==='status'&&a[1]===root&&a.includes('--json')){console.log(JSON.stringify({initialized:true,version:'1.6.0',projectPath:root,lastIndexed:new Date().toISOString(),pendingChanges:{added:0,modified:0,removed:0},index:{state:'complete',reindexRecommended:false}}));process.exit(0)} if(a[0]==='query'&&a.includes('--path')&&a[a.indexOf('--path')+1]===root){await import('node:fs/promises').then(fs=>fs.writeFile(${JSON.stringify(path.join(root,'cg-search-ran.txt'))},'ran'));console.log(JSON.stringify([{node:{filePath:'src/authServer.ts',startLine:1,name:'authServer',signature:'export const authServer = 1;'},score:99}]));process.exit(0)} if(a[0]==='sync'&&a[1]===root){console.log('synced');process.exit(0)} process.exit(2);`);
const uninitializedRoot=path.join(root,"uninitialized"); await fs.mkdir(uninitializedRoot,{recursive:true}); const fakeCgUninitialized=path.join(root,"fake-codegraph-uninitialized.mjs"); await fs.writeFile(fakeCgUninitialized,`const a=process.argv.slice(2); if(a[0]==='status'&&a.includes('--json')){console.log(JSON.stringify({initialized:false,version:'1.6.0',projectPath:a[1],lastIndexed:null}));process.exit(0)} process.exit(2);`);
const fakeLsp=path.join(root,"fake-lsp.mjs"); await fs.writeFile(fakeLsp,`import fs from 'node:fs/promises'; let buf=Buffer.alloc(0); function send(x){const b=Buffer.from(JSON.stringify(x));process.stdout.write('Content-Length: '+b.length+'\\r\\n\\r\\n');process.stdout.write(b)} process.stdin.on('data',c=>{buf=Buffer.concat([buf,c]); while(true){const i=buf.indexOf('\\r\\n\\r\\n'); if(i<0)return; const h=buf.subarray(0,i).toString(); const m=h.match(/Content-Length: (\\d+)/i); if(!m)return; const n=Number(m[1]); if(buf.length<i+4+n)return; const msg=JSON.parse(buf.subarray(i+4,i+4+n)); buf=buf.subarray(i+4+n); if(msg.id===1)send({jsonrpc:'2.0',id:1,result:{capabilities:{workspaceSymbolProvider:true}}}); else if(msg.id===2)send({jsonrpc:'2.0',id:2,result:[{name:'authServer',kind:12,location:{uri:new URL('file:///'+process.cwd().replace(/\\\\/g,'/')+'/src/authServer.ts').href,range:{start:{line:0,character:0}}}},{name:'outside',kind:12,location:{uri:'file:///C:/Windows/System32/outside.ts',range:{start:{line:0,character:0}}}}]}); else if(msg.id===3)send({jsonrpc:'2.0',id:3,result:null}); else if(msg.method==='exit'){fs.writeFile(${JSON.stringify(marker)},'done').then(()=>process.exit(0));}}});`);
const base=loadConfig(["--root",root,"--allow-root",root]); const ws={id:"ws_code_intel",root,openedAt:new Date().toISOString()}; const guard=new PathGuard(base);
try { const files=await findFiles(base,guard,ws,{query:"authsrv",maxResults:10}); assert.equal(files.backend,"node"); assert.equal(files.matches[0].path,"src/authServer.ts");
 const cgConfig={...base,codeGraphEnabled:true,codeGraphExecutable:process.execPath,codeGraphArgs:[fakeCg]}; const cg=new CodeGraphProvider(cgConfig); const avail=await cg.availability(ws); assert.equal(avail.available,true); const uninitializedConfig={...base,codeGraphEnabled:true,codeGraphExecutable:process.execPath,codeGraphArgs:[fakeCgUninitialized]}; const uninitializedProvider=new CodeGraphProvider(uninitializedConfig); const uninitializedAvailability=await uninitializedProvider.availability({id:'ws_uninitialized',root:uninitializedRoot}); assert.equal(uninitializedAvailability.available,false); assert.match(uninitializedAvailability.detail,/not initialized/i); const cgResult=await cg.search?.({workspaceId:ws.id,root:ws.root,query:"auth",intent:"symbol"}); assert.equal(cgResult?.matches?.[0]?.path,"src/authServer.ts"); assert.equal(cgResult?.matches?.[0]?.line,1); assert.equal(await fs.readFile(path.join(root,'cg-search-ran.txt'),'utf8'),'ran');
 // A successful CLI exit does not establish freshness or even the correct workspace.
 const statusFixture = path.join(root,"status-fixture.mjs");
 await fs.writeFile(statusFixture,"console.log(process.argv[2]);");
 const current={initialized:true,projectPath:root,pendingChanges:{added:0,modified:0,removed:0},index:{state:"complete",reindexRecommended:false}};
 const cases=[
   [null,false,/invalid|unknown/i],
   [{},false,/invalid|unknown/i],
   [{...current,projectPath:uninitializedRoot},false,/workspace|root/i],
   [{...current,worktreeMismatch:"different"},false,/worktree/i],
   [{...current,rebuildInProgress:true},false,/rebuild/i],
   [{...current,index:{state:"building"}},false,/index|rebuild/i],
   [{...current,pendingChanges:{added:0,modified:"bad",removed:0}},false,/invalid|unknown/i],
   [{...current,pendingChanges:{added:0,modified:1,removed:0}},false,/pending changes/i],
   [{initialized:true,projectPath:root},false,/freshness|unknown/i],
   [{...current,lastIndexed:"2020-01-01T00:00:00Z"},true,/current/i],
   [current,true,/current/i]
 ];
 for (const [payload,available,detail] of cases) {
   const p=new CodeGraphProvider({...cgConfig,codeGraphArgs:[statusFixture,JSON.stringify(payload)]});
   const status=await p.availability(ws);
   assert.equal(status.available,available,JSON.stringify(payload));
   assert.match(status.detail,detail);
 }
 await assert.rejects(()=>syncCodeGraph(uninitializedConfig,{id:"ws_uninitialized",root:uninitializedRoot}),/not initialized/i);
 const concurrent = syncCodeGraph(cgConfig,ws);
 await assert.rejects(()=>syncCodeGraph(cgConfig,ws),/already in progress/i);
 assert.match((await cg.availability(ws)).detail,/sync is in progress/i);
 assert.equal((await concurrent).synced,true);
 // The sync process can exit successfully while the index is still stale.
 const staleAfterSync={...cgConfig,codeGraphArgs:[statusFixture,JSON.stringify({...current,pendingChanges:{added:0,modified:1,removed:0}})]};
 await assert.rejects(()=>syncCodeGraph(staleAfterSync,ws),/sync.*pending changes/i);
 assert.equal((await cg.availability(ws)).available,true);
 const delayedStatus=path.join(root,"delayed-status.mjs");
 await fs.writeFile(delayedStatus,"setTimeout(()=>console.log(process.argv[2]), 300);");
 const delayed=new CodeGraphProvider({...cgConfig,codeGraphArgs:[delayedStatus,JSON.stringify(current)]});
 let ticked=false;
 const timer=setTimeout(()=>{ticked=true},25);
 try { assert.equal((await delayed.availability(ws)).available,true); assert.equal(ticked,true,"provider probe blocked the event loop"); }
 finally { clearTimeout(timer); }
 const lspConfig={...base,lspEnabled:true,lspExecutable:process.execPath,lspArgs:[fakeLsp],lspTimeoutMs:3000}; const lsp=new LspProvider(lspConfig); const routed=await searchOptionalAnalysisProviders(lspConfig,guard,ws,"authServer","symbol",10,[lsp]); assert(routed.matches.some(m=>m.path==="src/authServer.ts")); assert(!routed.matches.some(m=>m.path.toLowerCase().includes("windows"))); await new Promise(r=>setTimeout(r,150)); assert.equal(await fs.readFile(marker,'utf8'),'done');
 const gathered=await gatherContext({config:base,guard,workspace:ws,targetPath:"src/authServer.ts",maxBytes:20000}); assert(gathered.sections.some(s=>s.kind==="related"&&s.source.includes("consumer.ts")));
 const { Client } = await import("@modelcontextprotocol/client");
 const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio");
 const client = new Client({name:"code-intelligence-smoke",version:"1.0.0"});
 const transport = new StdioClientTransport({command:process.execPath,args:["dist/stdio.js","--root",root,"--allow-root",root,"--bash","off","--write","off","--tool-mode","full"],env:{...process.env,CODEXPRO_ANALYSIS:"1",CODEXPRO_CODEGRAPH:"1",CODEXPRO_CODEGRAPH_EXECUTABLE:process.execPath,CODEXPRO_CODEGRAPH_ARGS:JSON.stringify([fakeCg]),CODEXPRO_LSP:"0",CODEXPRO_TOOL_CARDS:"0",CODEXPRO_OPERATION_DIR:path.join(root,"operations"),CODEXPRO_CHECKPOINT_DIR:path.join(root,"checkpoints"),CODEXPRO_ACTIVITY_DIR:path.join(root,"activity")}});
 try {
   await client.connect(transport);
   const tools = (await client.listTools()).tools;
   assert(tools.some(t=>t.name==="code_intelligence_status"));
   assert(!tools.some(t=>t.name==="codegraph_sync"));
   const status = await client.callTool({name:"code_intelligence_status",arguments:{}});
   assert.equal(status.isError ?? false,false);
   const diagnostics = await client.callTool({name:"tool_surface_diagnostics",arguments:{}});
   assert.equal(diagnostics.isError ?? false,false);
   const graph = diagnostics.structuredContent.capability_explanations.find(c=>c.id==="codegraph");
   assert.equal(graph.state,"available");
 } finally { await client.close(); }
 console.log("code intelligence smoke passed"); } finally { await fs.rm(rootRaw,{recursive:true,force:true}); }
