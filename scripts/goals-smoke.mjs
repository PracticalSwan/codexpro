import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createScratch, removeScratch } from "../dist/scratchSafety.js";
import path from "node:path";
import { GoalStore } from "../dist/goals/store.js";
import { proposeGoal, approveGoal, createGoalTaskExecutor, resumeGoal, startGoal } from "../dist/goals/runner.js";
import { taskPolicyFingerprint } from "../dist/taskStateOps.js";
import { loadConfig } from "../dist/config.js";
import { PathGuard } from "../dist/guard.js";
import { discoverTrustedChecks } from "../dist/checksOps.js";
import { OperationManager } from "../dist/operations/manager.js";
import { OperationStore } from "../dist/operations/store.js";
import { GoalScheduler } from "../dist/goals/scheduler.js";

const scratch = await createScratch();
const base = scratch.root;
const store = new GoalStore({ baseDir: base, maxGoals: 32 });
const workspace = { id: "ws_goal_smoke", root: base, openedAt: new Date().toISOString() };
try {
  const proposed = await proposeGoal(store, {
    workspace,
    title: "Build safely",
    summary: "deterministic smoke goal",
    maxWorkers: 2,
    tasks: [
      { id: "a", title: "first", kind: "command", command: "node -e \"process.exit(0)\"", dependsOn: [] },
      { id: "b", title: "second", kind: "command", command: "node -e \"process.exit(0)\"", dependsOn: ["a"] },
      { id: "c", title: "third", kind: "command", command: "node -e \"process.exit(0)\"", dependsOn: ["a"] }
    ]
  });
  assert.equal(proposed.state, "proposed");
  await assert.rejects(() => approveGoal(store, proposed.id, "bad"), /fingerprint/i);
  const approved = await approveGoal(store, proposed.id, proposed.fingerprint);
  assert.equal(approved.state, "approved");

  let active = 0; let maxActive = 0; const order = [];
  const scheduler = new GoalScheduler(store, async (goal, task) => {
    active += 1; maxActive = Math.max(maxActive, active); order.push(`start:${task.id}`);
    await new Promise((resolve) => setTimeout(resolve, task.id === "a" ? 30 : 10));
    active -= 1; order.push(`end:${task.id}`);
    return { ok: true, summary: `${task.id} ok` };
  }, { maxWorkers: 2 });
  const completed = await scheduler.runUntilBoundary(approved.id);
  assert.equal(completed.state, "awaiting_review");
  assert(maxActive <= 2);
  assert(order.indexOf("end:a") < order.indexOf("start:b"));
  assert(order.indexOf("end:a") < order.indexOf("start:c"));
  assert(completed.tasks.every((task) => task.state === "succeeded"));

  await assert.rejects(() => proposeGoal(store, {
    workspace, title: "cycle", tasks: [
      { id: "x", title: "x", kind: "command", command: "echo x", dependsOn: ["y"] },
      { id: "y", title: "y", kind: "command", command: "echo y", dependsOn: ["x"] }
    ]
  }), /cycle/i);
  await assert.rejects(() => proposeGoal(store, {
    workspace, title: "secret", tasks: [{ id: "s", title: "s", kind: "command", command: "OPENAI_API_KEY=sk-realSecretValue123456789", dependsOn: [] }]
  }), /secret/i);
  // Completed receipts mean the operation returned, not that its verification passed.
  const replayRoot = path.join(base, "replay-workspace");
  await fs.mkdir(replayRoot);
  await fs.writeFile(path.join(replayRoot,"package.json"),JSON.stringify({scripts:{test:"node -e \"process.exit(7)\""}}));
  const replayConfig = {...loadConfig(["--root",replayRoot,"--bash","full","--write","workspace"]),operationDir:path.join(base,"replay-operations")};
  const replayGoal = {...approved,isolation:{root:replayRoot,createdAt:new Date().toISOString(),sourceHead:"fixture"}};
  const execute = createGoalTaskExecutor(replayConfig,store,replayGoal);
  const command = {id:"failed-command",kind:"command",command:"exit 7",state:"pending",title:"failure",dependsOn:[]};
  const failed = await execute(replayGoal,command);
  const repeated = await execute(replayGoal,command);
  assert.equal(failed.ok,false);
  assert.equal(repeated.ok,false,"failed command receipt must not replay as success");
  assert.equal(repeated.operationId,failed.operationId);
  assert.equal(repeated.exitCode,7);
  const successful = {...command,id:"successful-command",command:"printf replay-fixture"};
  const success = await execute(replayGoal,successful);
  assert.equal(success.ok,true);
  const successReplay = await execute(replayGoal,successful);
  assert.equal(successReplay.ok,true);
  assert.equal(successReplay.operationId,success.operationId);
  const checks = await discoverTrustedChecks(replayConfig,new PathGuard(replayConfig),{id:replayGoal.id,root:replayRoot});
  const discovered = checks.find(c=>c.command==="npm test"||c.command==="npm run test");
  assert(discovered,"fixture test check missing");
  const check = {id:"failed-check",kind:"check",checkId:discovered.id,state:"pending",title:"check failure",dependsOn:[]};
  const firstCheck = await execute(replayGoal,check);
  const repeatedCheck = await execute(replayGoal,check);
  assert.equal(firstCheck.ok,false);
  assert.equal(repeatedCheck.ok,false,"failed check receipt must not replay as success");
  assert.equal(repeatedCheck.operationId,firstCheck.operationId);
  const ops = new OperationManager(new OperationStore({baseDir:replayConfig.operationDir}),replayGoal.id);
  const legacy = await ops.start({kind:"goal_task_command",idempotencyKey:replayGoal.id+":legacy"});
  await ops.complete(legacy.id,{exitCode:0,durationMs:1});
  const oldReplay = await execute(replayGoal,{...command,id:"legacy"});
  assert.equal(oldReplay.ok,false,"legacy receipt without termination evidence cannot prove success");
  const dockerGoal=await proposeGoal(store,{workspace,title:"Host-only Goal",tasks:[{id:"one",title:"one",kind:"command",command:"printf fixture",dependsOn:[]}]});
  await approveGoal(store,dockerGoal.id,dockerGoal.fingerprint);
  await assert.rejects(()=>startGoal({...replayConfig,executionBackend:"docker"},store,workspace,dockerGoal.id),/host.only|Docker.*not supported/i);
  assert.equal((await store.require(dockerGoal.id)).state,"approved");
  assert.equal((await store.require(dockerGoal.id)).isolation,undefined);
  const policySha = "a".repeat(64);
  const paused = await proposeGoal(store,{workspace,title:"Policy continuity",tasks:[{id:"one",title:"one",kind:"command",command:"printf fixture",dependsOn:[]}]});
  const releaseOwner = await store.acquireScheduler(paused.id);
  try {
    await store.update(paused.id,r=>({...r,state:"paused",control:"pause"}));
    await assert.rejects(()=>resumeGoal(store,paused.id,replayConfig,workspace,policySha),/policy|authorization/i);
    assert.equal((await store.require(paused.id)).state,"paused");
    await store.update(paused.id,r=>({...r,policyFingerprint:taskPolicyFingerprint(replayConfig,policySha)}));
    for(const [config,ws,sha] of [
      [{...replayConfig,maxReadBytes:1024},workspace,policySha],
      [{...replayConfig,accessProfile:"full"},workspace,policySha],
      [replayConfig,workspace,"b".repeat(64)],
      [replayConfig,{...workspace,id:"ws_other"},policySha]
    ]) {
      await assert.rejects(()=>resumeGoal(store,paused.id,config,ws,sha),/policy|authorization|workspace/i);
      assert.equal((await store.require(paused.id)).state,"paused");
    }
    const resumed=await resumeGoal(store,paused.id,replayConfig,workspace,policySha);
    assert.equal(resumed.state,"running");
  } finally {
    await releaseOwner();
  }
  const racing=await proposeGoal(store,{workspace,title:"Claim boundary",tasks:[{id:"one",title:"one",kind:"command",command:"printf fixture",dependsOn:[]}]});
  await approveGoal(store,racing.id,racing.fingerprint);
  let updates=0, executions=0;
  const raceStore={
    acquireScheduler:store.acquireScheduler.bind(store),
    require:store.require.bind(store),
    update:async(id,mutate)=>{
      // Cancel under the actual record lock after readiness is read, before claim.
      if(++updates===2) await store.update(id,r=>({...r,control:"cancel",state:"canceled"}));
      return store.update(id,mutate);
    }
  };
  const canceled=await new GoalScheduler(raceStore,async()=>{executions++;return {ok:true,summary:"fixture"};}).runUntilBoundary(racing.id);
  assert.equal(canceled.state,"canceled");
  assert.equal(executions,0,"scheduler executed a task that never acquired its running claim");
  console.log("goals smoke passed");
} finally {
  await removeScratch(scratch);
}
