// Isolated HTTP lifecycle fixture. Pass an installed http.js path for baseline reproduction.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), "codexpro-session-test-"));
const identity = await fs.lstat(root);
const workspace = path.join(root, "workspace");
await fs.mkdir(workspace);
const port = await new Promise((resolve, reject) => {
  const s=net.createServer(); s.on("error",reject);
  s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(e=>e?reject(e):resolve(p));});
});
const credential = randomBytes(32).toString("hex");
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^CODEXPRO_|^CODEXBASE_BRIDGE_|^CODEX_HOME$/i.test(k)));
Object.assign(env,{CODEXPRO_ROOT:workspace,CODEXPRO_HOST:"127.0.0.1",CODEXPRO_PORT:String(port),
  CODEXPRO_HTTP_TOKEN:credential,CODEXPRO_MCP_ALLOW_QUERY_TOKEN:"0",CODEXPRO_MAX_HTTP_SESSIONS:"1",
  CODEXPRO_HTTP_SESSION_TTL_MS:"60000",CODEXPRO_BASH_MODE:"full",CODEXPRO_WRITE_MODE:"workspace",
  CODEXPRO_TOOL_MODE:"full",CODEXPRO_CODEX_SESSIONS:"off",CODEX_HOME:path.join(root,"codex"),
  CODEXPRO_CODEX_DIR:path.join(root,"codex")});
for(const dir of ["OPERATION","CHECKPOINT","ACTIVITY","TRUST","JOB","GOAL","BATCH"]) env["CODEXPRO_"+dir+"_DIR"]=path.join(root,dir.toLowerCase());
const entry=path.resolve(process.argv[2]||"dist/http.js");
const child=spawn(process.execPath,[entry],{cwd:workspace,env,stdio:["ignore","pipe","pipe"],windowsHide:true});
let stderr="";
child.stderr.on("data",c=>{stderr=(stderr+String(c)).slice(-8000);});
child.stdout.resume();
const exit=once(child,"exit");
const url="http://127.0.0.1:"+port;
const headers={Authorization:"Bearer "+credential,Accept:"application/json, text/event-stream","Content-Type":"application/json"};
const post=(body,session,extra={})=>fetch(url+"/mcp",{method:"POST",headers:{...headers,...(session?{"Mcp-Session-Id":session}:{}),...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
const init=()=>post({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"session-capacity-fixture",version:"1.0"}}});
const list=session=>post({jsonrpc:"2.0",id:2,method:"tools/list",params:{}},session);
const diagnostics=async()=>{const r=await fetch(url+"/admin/diagnostics",{headers});assert.equal(r.status,200);return (await r.json()).connection;};
let client;
try{
  for(let i=0;i<150&&!stderr.includes("HTTP MCP listening");i++){if(child.exitCode!==null)throw Error("fixture server exited");await delay(100);}
  assert(stderr.includes("HTTP MCP listening"),"fixture server not ready");
  const missing=await list();assert.equal(missing.status,400);await missing.text();
  const unknown=await list(randomUUID());assert.equal(unknown.status,404);await unknown.text();
  const wrongOrigin=await post({jsonrpc:"2.0",method:"tools/list"},undefined,{Origin:"https://not-authorized.invalid"});assert.equal(wrongOrigin.status,403);await wrongOrigin.text();
  const unauthorized=await post({jsonrpc:"2.0",method:"tools/list"},undefined,{Authorization:"Bearer invalid"});assert.equal(unauthorized.status,401);await unauthorized.text();
  const transport=new StreamableHTTPClientTransport(new URL(url+"/mcp"),{requestInit:{headers:{Authorization:"Bearer "+credential}}});
  client=new Client({name:"active-request-fixture",version:"1.0"});
  await client.connect(transport);
  const id=transport.sessionId;assert(id);
  // Verify both native image bytes and explicit compact evidence over actual HTTP MCP.
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQaLoDAAJcAYcx120PAAAAAElFTkSuQmCC", "base64");
  await fs.writeFile(path.join(workspace, "pixel.png"), pixel);
  const viewed = await client.callTool({name:"view_image",arguments:{path:"pixel.png"}});
  const native = viewed.content.find(item=>item.type==="image");
  assert.equal(native?.mimeType,"image/png");
  assert.deepEqual(Buffer.from(native.data,"base64"),pixel);
  const fixture = "synthetic payload ".repeat(300);
  await fs.writeFile(path.join(workspace,"payload.txt"),fixture);
  const args = {items:[{path:"payload.txt"}],max_total_bytes:20000};
  const legacy = await client.callTool({name:"read_many",arguments:args});
  const compact = await client.callTool({name:"read_many",arguments:{...args,result_format:"compact"}});
  assert.deepEqual(compact.structuredContent.items,legacy.structuredContent.items);
  assert(Buffer.byteLength(JSON.stringify(compact)) < Buffer.byteLength(JSON.stringify(legacy)) * 0.75);

  const active=client.callTool({name:"bash",arguments:{command:"node -e \"require('node:fs').writeFileSync('active.marker','ready'); setTimeout(()=>console.log('finished'),3500)\""}});
  active.catch(()=>{});
  for(let i=0;i<100;i++){if(await fs.stat(path.join(workspace,"active.marker")).catch(()=>null))break;await delay(50);}
  assert(await fs.stat(path.join(workspace,"active.marker")).catch(()=>null),"active request marker missing");
  const rejected=await Promise.all([init(),init(),init()]);
  for (const response of rejected) {
    await response.text();
    assert.equal(response.status,503,"capacity must reject rather than evict an active request");
  }
  const done=await active;assert.equal(done.isError,undefined);assert.match(JSON.stringify(done.structuredContent),/finished/);
  // Abrupt response loss must be recorded without silently retrying the mutation.
  const controller = new AbortController();
  const disconnected = fetch(url+"/mcp", {
    method:"POST", headers:{...headers,"Mcp-Session-Id":id,"MCP-Protocol-Version":"2025-03-26"},
    body:JSON.stringify({jsonrpc:"2.0",id:91,method:"tools/call",params:{name:"bash",arguments:{command:"node -e \"require('node:fs').appendFileSync('disconnect.marker','started;'); setTimeout(()=>require('node:fs').appendFileSync('disconnect.marker','finished;'),1500)\""}}}),
    signal:controller.signal
  }).then(response=>response.text()).catch(()=>null);
  for(let i=0;i<100;i++){if(await fs.stat(path.join(workspace,"disconnect.marker")).catch(()=>null))break;await delay(50);}
  assert(await fs.stat(path.join(workspace,"disconnect.marker")).catch(()=>null),"disconnect mutation marker missing");
  controller.abort();
  await disconnected;
  let disconnectedEvidence;
  for(let i=0;i<100;i++){
    disconnectedEvidence=await diagnostics();
    if(disconnectedEvidence.http_failure_reasons?.transport_interrupted>=1)break;
    await delay(50);
  }
  assert(disconnectedEvidence.http_failure_reasons?.transport_interrupted>=1,"aborted POST must have a sanitized interruption reason");
  for(let i=0;i<100;i++){
    if((await fs.readFile(path.join(workspace,"disconnect.marker"),"utf8"))==="started;finished;")break;
    await delay(50);
  }
  assert.equal(await fs.readFile(path.join(workspace,"disconnect.marker"),"utf8"),"started;finished;","lost response did not cause duplicate execution");
  let next;
  for(let i=0;i<100;i++){
    next=await init();
    if(next.status===200)break;
    assert.equal(next.status,503);await next.text();await delay(50);
  }
  assert.equal(next.status,200);const nextId=next.headers.get("mcp-session-id");assert(nextId);await next.text();
  const evicted=await list(id);assert.equal(evicted.status,404);await evicted.text();
  const malformed=await list("invalid-session");assert.equal(malformed.status,400);await malformed.text();
  const evidence=await diagnostics();
  assert.equal(evidence.response_failures>=7,true);
  for(const reason of ["missing_session","unknown_session","origin_denied","auth_failure","capacity_rejected","session_evicted","invalid_session"]) assert(evidence.http_failure_reasons?.[reason]>=1,"missing reason: "+reason);
  assert.equal(evidence.last_http_failure_reason,"invalid_session");
  const good=await list(nextId);assert.equal(good.status,200);await good.text();
  assert.equal((await diagnostics()).state,"healthy");
  if(process.argv.includes("--expiry")){
    await delay(61_100);
    const expired=await list(nextId);assert.equal(expired.status,404);await expired.text();
    assert((await diagnostics()).http_failure_reasons?.session_expired>=1);
    const reconnect=await init();assert.equal(reconnect.status,200);await reconnect.text();
  }
  console.log("HTTP active-capacity, protocol rejection, diagnostics and reinitialization passed"+(process.argv.includes("--expiry")?", including idle expiry":""));
} finally {
  await client?.close().catch(()=>{});
  if(child.exitCode===null)child.kill("SIGTERM");
  await Promise.race([exit,delay(8000)]);
  if(child.exitCode===null&&child.signalCode===null){child.kill("SIGKILL");await exit;}
  const st=await fs.lstat(root);assert.equal(st.ino,identity.ino);assert.equal(st.dev,identity.dev);assert.equal(await fs.realpath(root),root);
  async function validate(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){const p=path.join(dir,e.name);const st=await fs.lstat(p);assert(!st.isSymbolicLink());if(st.isDirectory()){assert.equal(await fs.realpath(p),p);await validate(p);}else assert(st.isFile());}}
  await validate(root);await fs.rm(root,{recursive:true,maxRetries:10,retryDelay:100});
}
