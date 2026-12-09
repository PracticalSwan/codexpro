import assert from "node:assert/strict";
import fs from "node:fs/promises"; import path from "node:path"; import { spawnSync } from "node:child_process";
import { createScratch, removeScratch } from "../dist/scratchSafety.js";
import { loadConfig } from "../dist/config.js"; import { PathGuard } from "../dist/guard.js"; import { OperationStore } from "../dist/operations/store.js"; import { OperationManager } from "../dist/operations/manager.js"; import { gitStage, gitCommit, gitPush } from "../dist/gitWriteOps.js";
const scratch=await createScratch(); const root=scratch.root; const op=path.join(root,".ops"); const run=(a)=>spawnSync("git",a,{cwd:root,encoding:"utf8"});
try {
 run(["init"]); run(["config","user.email","t@example.com"]); run(["config","user.name","T"]); await fs.writeFile(path.join(root,"a.txt"),"a\n"); run(["add","a.txt"]); run(["commit","-m","initial"]);
const head=run(["rev-parse","HEAD"]).stdout.trim(); const branch=run(["branch","--show-current"]).stdout.trim(); const config={...loadConfig(["--root",root,"--allow-root",root]),allowGitPush:false}; const ws={id:"ws_git_write",root,openedAt:new Date().toISOString()}; const guard=new PathGuard(config); const ops=new OperationManager(new OperationStore({baseDir:op,maxReceipts:32}),ws.id);
 await fs.writeFile(path.join(root,"a.txt"),"b\n"); await fs.writeFile(path.join(root,"other.txt"),"other\n");
 await assert.rejects(()=>gitStage(config,guard,ws,ops,{paths:[],expectedHead:head}),/explicit paths/i);
 const staged=await gitStage(config,guard,ws,ops,{paths:["a.txt"],expectedHead:head}); assert.deepEqual(staged.result?.stagedPaths,["a.txt"]);
 const bad=await gitStage(config,guard,ws,ops,{paths:["other.txt"],expectedHead:"0".repeat(40)}).catch(e=>e); assert.match(String(bad),/HEAD/i);
 const commit=await gitCommit(config,guard,ws,ops,{message:"change a",expectedHead:head,expectedBranch:branch,expectedStagedPaths:["a.txt"]}); assert(commit.result?.commit); assert.deepEqual(commit.result?.stagedPaths,["a.txt"]);
 await assert.rejects(()=>gitPush(config,guard,ws,ops,{remote:"origin",branch,expectedHead:commit.result.commit,expectedBranch:branch}),/disabled|opt-in/i);
 // Full staging must not recursively add protected descendants.
 const full={...loadConfig(["--root",root,"--access-profile","full","--write","workspace"]),operationDir:op,allowGitPush:false};
 const fullGuard=new PathGuard(full);
 const nextHead=commit.result.commit;
 await fs.mkdir(path.join(root,"dist"));
 await fs.writeFile(path.join(root,"dist/ordinary.txt"),"ordinary fixture");
 await fs.writeFile(path.join(root,"dist/.env"),"synthetic protected fixture");
 await assert.rejects(()=>gitStage(full,fullGuard,ws,ops,{paths:["dist"],expectedHead:nextHead}),/explicit.*file|directory/i);
 assert.equal(run(["diff","--cached","--name-only"]).stdout.trim(),"");
 const subRoot=path.join(root,"dist");
 const subConfig=loadConfig(["--root",subRoot,"--access-profile","full","--write","workspace"]);
 await assert.rejects(()=>gitStage(subConfig,new PathGuard(subConfig),{...ws,root:subRoot},ops,{paths:["ordinary.txt"],expectedHead:nextHead}),/exact.*repository root/i);
 await fs.writeFile(path.join(root,"dist/literal[1].txt"),"literal fixture");
 await fs.writeFile(path.join(root,"dist/literal1.txt"),"unrelated fixture");
 const ordinary=await gitStage(full,fullGuard,ws,ops,{paths:["dist/ordinary.txt","dist/literal[1].txt"],expectedHead:nextHead});
 assert.deepEqual(ordinary.result.stagedPaths.sort(),["dist/literal[1].txt","dist/ordinary.txt"]);
 const fullCommit=await gitCommit(full,fullGuard,ws,ops,{message:"ordinary fixture",expectedHead:nextHead,expectedBranch:branch,expectedStagedPaths:["dist/literal[1].txt","dist/ordinary.txt"]});
 assert(fullCommit.result?.commit);
 const approvedHead=fullCommit.result.commit;
 assert.equal(run(["rev-parse","HEAD"]).stdout.trim(),approvedHead);
 // Emulate pre-existing staged changes in the owned fixture.
 assert.equal(run(["add","--","dist/.env"]).status,0);
 await assert.rejects(()=>gitCommit(full,fullGuard,ws,ops,{message:"blocked fixture",expectedHead:approvedHead,expectedBranch:branch,expectedStagedPaths:["dist/.env"]}),/protected|blocked/i);
 assert.equal(run(["rev-parse","HEAD"]).stdout.trim(),approvedHead);
 console.log("git write smoke passed");
} finally { await removeScratch(scratch); }
