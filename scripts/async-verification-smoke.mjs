import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createScratch, removeScratch } from '../dist/scratchSafety.js';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadConfig } from '../dist/config.js';
import { PathGuard, WorkspaceManager } from '../dist/guard.js';
import { discoverTrustedChecks, verifyChanges } from '../dist/checksOps.js';
import { JobStore } from '../dist/jobs/store.js';
import { reconcileJob, resumeJob, signalJobProcessTree, processStartIdentity } from '../dist/jobs/runner.js';
import { registerVerificationJobProducer, startChecksJob, startVerificationJob } from '../dist/jobs/verification.js';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const receipt = await createScratch();
const root = path.join(receipt.root, 'workspace');
const stateDir = path.join(receipt.root, 'state');
await fs.mkdir(root);
await fs.mkdir(stateDir);
const saved = { ...process.env };
process.env.CODEXPRO_ROOT = root;
process.env.CODEXPRO_ALLOWED_ROOTS = root;
process.env.CODEXPRO_BASH_MODE = 'safe';
process.env.CODEXPRO_ALLOW_NO_HTTP_TOKEN = '1';
process.env.CODEXPRO_HOME = path.join(stateDir, 'home');
process.env.CODEXPRO_TRUST_DIR = path.join(stateDir, 'trust');
await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node test.cjs', build: 'node build.cjs' } }, null, 2));
await fs.writeFile(path.join(root, 'test.cjs'), `const fs = require('node:fs');
function complete() {
  const p = 'test-count.txt';
  const n = Number(fs.existsSync(p) ? fs.readFileSync(p,'utf8') : 0) + 1;
  fs.writeFileSync(p,String(n));
  console.log('1 passed');
}
const label = fs.existsSync('verification-gate.txt') ? fs.readFileSync('verification-gate.txt','utf8') : '';
if (label) {
  if (!['direct','mcp'].includes(label)) throw Error('invalid fixture gate');
  fs.writeFileSync('gate-'+label+'.started','1');
  const deadline = Date.now() + 20000;
  const timer = setInterval(() => {
    if (fs.existsSync('gate-'+label+'.released')) {
      clearInterval(timer);
      fs.writeFileSync('gate-'+label+'.finished','1');
      complete();
    } else if (Date.now() >= deadline) {
      clearInterval(timer);
      console.error('fixture gate was not released');
      process.exitCode = 1;
    }
  }, 25);
} else complete();
`);
await fs.writeFile(path.join(root, 'build.cjs'), "const fs=require('fs');fs.writeFileSync('build-started.txt',String(process.pid));console.log('build start');const deadline=Date.now()+24000;const timer=setInterval(()=>{if(fs.existsSync('build-released.txt')){clearInterval(timer);}else if(Date.now()>=deadline){clearInterval(timer);process.exitCode=1;}},25);\n");
await fs.writeFile(path.join(root, 'src.ts'), 'export const x = 1;\n');
const config = loadConfig([]);
const manager = new WorkspaceManager(config);
const workspace = manager.selectDefaultWorkspace();
const guard = new PathGuard(config);
const store = new JobStore({ baseDir: stateDir });
const unregister = registerVerificationJobProducer();

async function waitPidGone(pid, label = 'worker') {
  if (!pid) return;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return; throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`${label} pid still alive: ${pid}`);
}

// A Windows taskkill receipt and a dead worker PID do not establish that
// its npm/shell/check descendants have released their working directory.
function windowsDescendants(pid) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | Select-Object ProcessId,ParentProcessId)"
  ], { encoding: 'utf8', timeout: 10000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  const rows = JSON.parse(result.stdout);
  assert(Array.isArray(rows), 'Windows process inventory unavailable');
  const found = new Set([pid]);
  assert(rows.some(row => row.ProcessId === pid), 'owned worker missing from process inventory');
  let changed;
  do {
    changed = false;
    for (const row of rows) {
      if (row.ProcessId > 0 && found.has(row.ParentProcessId) && !found.has(row.ProcessId)) {
        found.add(row.ProcessId);
        changed = true;
      }
    }
  } while (changed);
  return [...found];
}

async function connectClient(client, transport) {
  try { await client.connect(transport); }
  catch (error) {
    const pid = transport.pid;
    if (pid) observedWorkers.add(pid);
    await client.close();
    await waitPidGone(pid, 'MCP server');
    throw error;
  }
  const pid = transport.pid;
  assert(Number.isInteger(pid) && pid > 0, 'MCP server PID unavailable');
  observedWorkers.add(pid);
  return async () => {
    await client.close();
    await waitPidGone(pid, 'MCP server');
  };
}

async function settle(id, attempts = 200) {
  let record = await store.require(id);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    record = await reconcileJob(store, id);
    if (['completed','failed','canceled'].includes(record.state)) return record;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const terminal = await store.readTerminal(id);
  const owner = await store.readOwner(id).catch(() => null);
  const output = await store.readOutput(id, 0, 4096).catch(() => ({ text: "" }));
  throw new Error(`job did not settle: ${id}; record=${JSON.stringify(record)}; terminal=${JSON.stringify(terminal)}; owner=${JSON.stringify(owner)}; output=${output.text}`);
}

// Establish nonblocking behavior causally: the selected test cannot finish
// until the caller has received and inspected the start response. A fixed 2s
// wall-clock assertion confuses safe OS identity attestation with waiting for
// execution, especially on loaded Windows hosts.
const observedWorkers = new Set();
async function withinMcpDeadline(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label + ' exceeded the 15s MCP deadline')), 15000);
    })]);
  } finally { clearTimeout(timer); }
}
async function gatedStart(label, launch) {
  await fs.writeFile(path.join(root, 'verification-gate.txt'), label);
  const t0 = performance.now();
  try {
    const record = await launch();
    const elapsedMs = Math.round(performance.now() - t0);
    const persisted = await store.require(record.id);
    if (persisted.worker?.pid) observedWorkers.add(persisted.worker.pid);
    console.log('[async verification] start response', JSON.stringify({ label, elapsedMs, state: record.state }));
    assert(elapsedMs < 15000, label + ' start exceeded the 15s tool budget');
    assert.equal(record.state, 'running', label + ' start did not return a running job');
    const deadline = Date.now() + 10000;
    let entered = false;
    while (Date.now() < deadline) {
      entered = await fs.access(path.join(root, 'gate-'+label+'.started')).then(()=>true,()=>false);
      if (entered) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert(entered, label + ' selected check did not reach the fixture gate');
    await assert.rejects(fs.access(path.join(root,'gate-'+label+'.finished')), { code: 'ENOENT' });
    assert.equal(await store.readTerminal(record.id), null, label + ' completed before the caller released the gate');
    return record;
  } finally {
    await fs.writeFile(path.join(root, 'gate-'+label+'.released'), '1');
  }
}

try {
  const docker = {...config,executionBackend:'docker',dockerExecutable:'codexpro-does-not-exist',dockerImage:'local/test:latest'};
  const dockerGuard = new PathGuard(docker);
  const dockerCheck = (await discoverTrustedChecks(docker,dockerGuard,workspace)).find(check=>check.command==='npm test');
  assert(dockerCheck);
  // A write trap ensures the red test cannot launch a host worker.
  const noJobCreation = {create:async()=>{throw new Error('unexpected job creation');}};
  await assert.rejects(()=>startChecksJob({config:docker,guard:dockerGuard,workspace,store:noJobCreation,checkIds:[dockerCheck.id]}),/host.only|Docker.*not supported/i);
  await assert.rejects(()=>startVerificationJob({config:docker,guard:dockerGuard,workspace,store:noJobCreation,changedPaths:['src.ts']}),/host.only|Docker.*not supported/i);
  await assert.rejects(()=>resumeJob(docker,{requireForWorkspace:async()=>{throw new Error('unexpected job lookup');}},workspace,'job_fixture'),/host.only|Docker.*not supported/i);
  const sync = await verifyChanges({ config, guard, workspace, changedPaths: ['src.ts'], run: true });
  assert.equal(sync.complete, true);
  assert(sync.selectedChecks.some(check => check.command === 'npm test'), 'fixture gate check must be selected');
  const started = await gatedStart('direct', () => startVerificationJob({ config, guard, workspace, store, changedPaths: ['src.ts'] }));
  const terminal = await settle(started.id);
  await waitPidGone(started.worker?.pid);
  assert.equal(terminal.state, 'completed');
  assert.deepEqual(terminal.result?.selectedChecks, sync.selectedChecks);
  assert.equal(terminal.result?.ok, sync.ok);
  assert.deepEqual(terminal.result?.repair, sync.repair);
  await fs.rm(path.join(root, 'test-count.txt'), { force: true });
  const discovered = await discoverTrustedChecks(config, guard, workspace);
  const testCheck = discovered.find((check) => check.command === 'npm test');
  const buildCheck = discovered.find((check) => check.command === 'npm run build');
  assert(testCheck && buildCheck, 'two-check fixture was not discovered');
  const policySha = 'a'.repeat(64);
  const resumable = await startChecksJob({ config, guard, workspace, store, checkIds: [testCheck.id, buildCheck.id], policyDocumentSha:policySha });
  if (resumable.worker?.pid) observedWorkers.add(resumable.worker.pid);
  let sawSecondStart = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    sawSecondStart = await fs.access(path.join(root, 'build-started.txt')).then(() => true).catch(() => false);
    if (sawSecondStart) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert(sawSecondStart, 'second check did not start');
  const checkpoint = await store.require(resumable.id);
  assert.equal(checkpoint.state, 'running');
  assert.equal(checkpoint.result?.complete, false);
  assert.equal(checkpoint.result?.results?.length, 1, 'first check was not persisted before second check started');
  assert.equal(checkpoint.result.results[0].check.id, testCheck.id);
  assert.equal(checkpoint.progress.completed, 1);
  assert(checkpoint.worker?.pid, 'resumable job worker missing');
  assert.equal(processStartIdentity(checkpoint.worker.pid), checkpoint.worker.startKey, 'disposable worker identity changed');
  const interruptedTree = process.platform === 'win32' ? windowsDescendants(checkpoint.worker.pid) : [checkpoint.worker.pid];
  if (process.platform === 'win32') {
    const buildPid = Number(await fs.readFile(path.join(root, 'build-started.txt'), 'utf8'));
    assert(Number.isInteger(buildPid) && buildPid > 0 && buildPid !== process.pid);
    assert(processStartIdentity(buildPid), 'gated build fixture exited before interruption');
    // MSYS/native process ancestry may be incomplete; observe the known fixture
    // independently. Never signal a PID inferred from this marker.
    const inTree = interruptedTree.includes(buildPid);
    if (!inTree) interruptedTree.push(buildPid);
    console.log('[async verification] build fixture observed in Windows tree:', inTree);
  }
  for (const pid of interruptedTree) observedWorkers.add(pid);
  assert.equal(processStartIdentity(checkpoint.worker.pid), checkpoint.worker.startKey, 'disposable worker identity changed before signal');
  assert(signalJobProcessTree(checkpoint.worker.pid), 'failed to stop disposable verification worker');
  await fs.writeFile(path.join(root, 'build-released.txt'), '1');
  await Promise.all(interruptedTree.map(pid => waitPidGone(pid, 'interrupted job tree')));
  console.log('[async verification] interrupted job tree exited', interruptedTree.length);
  const interrupted = await reconcileJob(store, resumable.id);
  assert.equal(interrupted.state, 'interrupted');
  await fs.writeFile(path.join(root, 'build.cjs'), "console.log('build ok');\n");
  const noSpawn = {spawnWorker:()=>{throw new Error('unexpected worker spawn');}};
  for (const [candidate,sha] of [
    [{...config, maxReadBytes:1024},policySha],
    [{...config, accessProfile:'full'},policySha],
    [config,'b'.repeat(64)]
  ]) {
    await assert.rejects(()=>resumeJob(candidate,store,workspace,resumable.id,noSpawn,sha),/policy|authorization/i);
    assert.equal((await store.require(resumable.id)).state,'interrupted');
  }
  const resumed = await resumeJob(config, store, workspace, resumable.id,{},policySha);
  if (resumed.worker?.pid) observedWorkers.add(resumed.worker.pid);
  assert.equal(resumed.state, 'running');
  const resumedDone = await settle(resumable.id);
  await waitPidGone(resumed.worker?.pid);
  assert.equal(resumedDone.state, 'completed');
  assert.equal(resumedDone.result?.results?.length, 2);
  assert.equal(await fs.readFile(path.join(root, 'test-count.txt'), 'utf8'), '1', 'resume reran an already completed check');
  assert.match((await store.readOutput(resumable.id, 0, 4096)).text, /passed/);

  const makeClient = async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: ['dist/stdio.js', '--root', root, '--allow-root', root, '--bash', 'safe', '--tool-mode', 'standard'], env: { ...process.env, CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1', CODEXPRO_JOB_DIR: stateDir, CODEXPRO_OPERATION_DIR: path.join(stateDir, 'mcp-ops'), CODEXPRO_ACTIVITY_DIR: path.join(stateDir, 'mcp-activity') } });
    const client = new Client({ name: 'async-verification-mcp-smoke', version: '0.1.0' });
    const close = await connectClient(client, transport);
    return { client, close };
  };
  let mcpJobId;
  let mcpSync;
  const { client: firstClient, close: closeFirstClient } = await makeClient();
  try {
    const tools = await firstClient.listTools();
    assert(tools.tools.some((tool) => tool.name === 'start_verification'));
    assert(tools.tools.some((tool) => tool.name === 'start_checks'));
    assert(!tools.tools.some((tool) => tool.name === 'job_start'));
    mcpSync = await firstClient.callTool({ name: 'verify_changes', arguments: { changed_paths: ['src.ts'], run: true } });
    await gatedStart('mcp', async () => {
      const asyncStart = await withinMcpDeadline(firstClient.callTool({ name: 'start_verification', arguments: { changed_paths: ['src.ts'] } }), 'start_verification');
      assert(!asyncStart.isError, JSON.stringify(asyncStart));
      mcpJobId = asyncStart.structuredContent.job_id;
      assert.match(mcpJobId, /^job_/);
      assert.equal(asyncStart.structuredContent.job.id, mcpJobId);
      return asyncStart.structuredContent.job;
    });
  } finally { await closeFirstClient(); }
  const { client: secondClient, close: closeSecondClient } = await makeClient();
  try {
    let status;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      status = await secondClient.callTool({ name: 'job_status', arguments: { job_id: mcpJobId } });
      if (['completed','failed','canceled'].includes(status.structuredContent.job.state)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(status.structuredContent.job.state, 'completed');
    const asyncResult = status.structuredContent.job.result;
    const syncResult = mcpSync.structuredContent;
    assert.deepEqual(asyncResult.selectedChecks, syncResult.selectedChecks);
    assert.equal(asyncResult.ok, syncResult.ok);
    assert.deepEqual(asyncResult.repair, syncResult.repair);
  } finally { await closeSecondClient(); }

  const minimalTransport = new StdioClientTransport({ command: process.execPath, args: ['dist/stdio.js', '--root', root, '--allow-root', root, '--bash', 'safe', '--tool-mode', 'minimal'], env: { ...process.env, CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1', CODEXPRO_JOB_DIR: stateDir } });
  const minimalClient = new Client({ name: 'async-verification-minimal-smoke', version: '0.1.0' });
  const closeMinimalClient = await connectClient(minimalClient, minimalTransport);
  try {
    const minimalTools = await minimalClient.listTools();
    assert(!minimalTools.tools.some((tool) => tool.name === 'start_verification'), 'minimal mode exposed async start without job polling controls');
    assert(!minimalTools.tools.some((tool) => tool.name === 'start_checks'), 'minimal mode exposed async start without job polling controls');
  } finally { await closeMinimalClient(); }

  const sessionTransport = new StdioClientTransport({ command: process.execPath, args: ['dist/stdio.js', '--root', root, '--allow-root', root, '--bash', 'safe', '--tool-mode', 'standard', '--bash-session', 'session-ok', '--require-bash-session'], env: { ...process.env, CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1', CODEXPRO_JOB_DIR: stateDir } });
  const sessionClient = new Client({ name: 'async-verification-session-smoke', version: '0.1.0' });
  const closeSessionClient = await connectClient(sessionClient, sessionTransport);
  try {
    const denied = await sessionClient.callTool({ name: 'resume_job', arguments: { job_id: 'job_deadbeef' } });
    assert.equal(denied.isError, true, 'resume_job bypassed required Bash session');
    assert.match(denied.content?.find((part) => part.type === 'text')?.text ?? '', /session/i);
  } finally { await closeSessionClient(); }

  assert.equal(resumedDone.result?.routing?.asyncToolName, 'start_checks');
} finally {
  unregister();
  process.env = saved;
  // Release gates even on assertion failure; do not remove a live worker's
  // state. Scratch cleanup retains the fixture if teardown cannot be proven.
  for (const label of ['direct','mcp']) await fs.writeFile(path.join(root,'gate-'+label+'.released'),'1');
  await fs.writeFile(path.join(root, 'build-released.txt'), '1');
  for (const record of await store.list()) {
    if (record.worker?.pid) observedWorkers.add(record.worker.pid);
    if (record.state === 'running') await settle(record.id);
    else assert.notEqual(record.state, 'queued', 'queued worker fixture retained for reviewed recovery');
  }
  await Promise.all([...observedWorkers].map(pid => waitPidGone(pid, 'observed fixture process')));
  console.log('[async verification] observed fixture processes exited', observedWorkers.size);
  await removeScratch(receipt);
  console.log('[async verification] owned scratch removed');
}
console.log('async verification smoke passed');
