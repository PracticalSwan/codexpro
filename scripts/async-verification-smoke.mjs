import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createScratch, removeScratch } from '../dist/scratchSafety.js';
import path from 'node:path';
import { loadConfig } from '../dist/config.js';
import { PathGuard, WorkspaceManager } from '../dist/guard.js';
import { discoverTrustedChecks, verifyChanges } from '../dist/checksOps.js';
import { JobStore } from '../dist/jobs/store.js';
import { reconcileJob, resumeJob, signalJobProcessTree } from '../dist/jobs/runner.js';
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
await fs.writeFile(path.join(root, 'build.cjs'), "const fs=require('fs');fs.writeFileSync('build-started.txt','1');console.log('build start');setTimeout(()=>{},10000);\n");
await fs.writeFile(path.join(root, 'src.ts'), 'export const x = 1;\n');
const config = loadConfig([]);
const manager = new WorkspaceManager(config);
const workspace = manager.selectDefaultWorkspace();
const guard = new PathGuard(config);
const store = new JobStore({ baseDir: stateDir });
const unregister = registerVerificationJobProducer();

async function waitPidGone(pid, attempts = 100) {
  if (!pid) return;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`worker pid still alive: ${pid}`);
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
  const resumable = await startChecksJob({ config, guard, workspace, store, checkIds: [testCheck.id, buildCheck.id] });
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
  assert(signalJobProcessTree(checkpoint.worker.pid), 'failed to stop disposable verification worker');
  await new Promise((resolve) => setTimeout(resolve, 150));
  const interrupted = await reconcileJob(store, resumable.id);
  assert.equal(interrupted.state, 'interrupted');
  await fs.writeFile(path.join(root, 'build.cjs'), "console.log('build ok');\n");
  const resumed = await resumeJob(config, store, workspace, resumable.id);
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
    await client.connect(transport);
    return client;
  };
  let mcpJobId;
  let mcpSync;
  const firstClient = await makeClient();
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
  } finally { await firstClient.close(); }
  const secondClient = await makeClient();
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
  } finally { await secondClient.close(); }

  const minimalTransport = new StdioClientTransport({ command: process.execPath, args: ['dist/stdio.js', '--root', root, '--allow-root', root, '--bash', 'safe', '--tool-mode', 'minimal'], env: { ...process.env, CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1', CODEXPRO_JOB_DIR: stateDir } });
  const minimalClient = new Client({ name: 'async-verification-minimal-smoke', version: '0.1.0' });
  await minimalClient.connect(minimalTransport);
  try {
    const minimalTools = await minimalClient.listTools();
    assert(!minimalTools.tools.some((tool) => tool.name === 'start_verification'), 'minimal mode exposed async start without job polling controls');
    assert(!minimalTools.tools.some((tool) => tool.name === 'start_checks'), 'minimal mode exposed async start without job polling controls');
  } finally { await minimalClient.close(); }

  const sessionTransport = new StdioClientTransport({ command: process.execPath, args: ['dist/stdio.js', '--root', root, '--allow-root', root, '--bash', 'safe', '--tool-mode', 'standard', '--bash-session', 'session-ok', '--require-bash-session'], env: { ...process.env, CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1', CODEXPRO_JOB_DIR: stateDir } });
  const sessionClient = new Client({ name: 'async-verification-session-smoke', version: '0.1.0' });
  await sessionClient.connect(sessionTransport);
  try {
    const denied = await sessionClient.callTool({ name: 'resume_job', arguments: { job_id: 'job_deadbeef' } });
    assert.equal(denied.isError, true, 'resume_job bypassed required Bash session');
    assert.match(denied.content?.find((part) => part.type === 'text')?.text ?? '', /session/i);
  } finally { await sessionClient.close(); }

  assert.equal(resumedDone.result?.routing?.asyncToolName, 'start_checks');
  console.log('async verification smoke passed');
} finally {
  unregister();
  process.env = saved;
  // Release gates even on assertion failure; do not remove a live worker's
  // state. Scratch cleanup retains the fixture if teardown cannot be proven.
  for (const label of ['direct','mcp']) await fs.writeFile(path.join(root,'gate-'+label+'.released'),'1');
  for (const record of await store.list()) {
    if (record.worker?.pid) observedWorkers.add(record.worker.pid);
    if (record.state === 'running') await settle(record.id);
    else assert.notEqual(record.state, 'queued', 'queued worker fixture retained for reviewed recovery');
  }
  for (const worker of observedWorkers) await waitPidGone(worker);
  await removeScratch(receipt);
}
