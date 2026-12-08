import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../dist/config.js';
import { PathGuard, WorkspaceManager } from '../dist/guard.js';
import { readMany, searchMany, gatherContext } from '../dist/contextOps.js';
import { instructionsForPath } from '../dist/instructionOps.js';
import { WorkspaceEventTracker } from '../dist/workspaceEvents.js';
import { TaskStateStore, captureTaskIdentity, assessTaskFreshness } from '../dist/taskStateOps.js';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-context-continuity-'));
process.env.CODEX_HOME = path.join(root, "isolated-codex-home");
const taskDir = path.join(root, '.task-state');
const keys = ['CODEXPRO_ROOT','CODEXPRO_ALLOWED_ROOTS','CODEXPRO_ALLOW_NO_HTTP_TOKEN','CODEXPRO_OPERATION_DIR'];
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
process.env.CODEXPRO_ROOT = root;
process.env.CODEXPRO_ALLOWED_ROOTS = root;
process.env.CODEXPRO_ALLOW_NO_HTTP_TOKEN = '1';
process.env.CODEXPRO_OPERATION_DIR = path.join(root, '.ops');
await fs.mkdir(path.join(root, 'src', 'feature'), { recursive: true });
await fs.writeFile(path.join(root, 'AGENTS.md'), '# Root Rules\nroot instruction\n');
await fs.writeFile(path.join(root, 'src', 'AGENTS.md'), '# Src Rules\nsrc instruction\n');
await fs.writeFile(path.join(root, 'src', 'feature', 'a.ts'), 'export const alpha = 1;\nneedle alpha\n');
await fs.writeFile(path.join(root, 'src', 'feature', 'b.ts'), 'export const beta = 2;\nneedle beta\n');const config = loadConfig([]);
const workspaces = new WorkspaceManager(config);
const workspace = workspaces.selectDefaultWorkspace();
const guard = new PathGuard(config);

try {
  const reads = await readMany({
    config, guard, workspace,
    items: [{ path: 'src/feature/a.ts' }, { path: 'missing.ts' }, { path: 'src/feature/b.ts' }],
    maxTotalBytes: 6000
  });
  assert.equal(reads.items.length, 3);
  assert.equal(reads.items.filter((item) => item.ok).length, 2);
  assert.equal(reads.items.filter((item) => !item.ok).length, 1);
  assert(Buffer.byteLength(JSON.stringify(reads), 'utf8') < 9000);

  const range = await readMany({ config, guard, workspace, items: [{ path: 'src/feature/a.ts', startLine: 2, endLine: 2 }], maxTotalBytes: 200 });
  assert.equal(range.complete, true);
  assert.equal(range.items[0].requestedRangeComplete, true);
  assert.equal(range.items[0].truncated, true);
  const exact = await readMany({ config, guard, workspace, items: [{ path: 'src/feature/a.ts', startLine: 2, endLine: 2 }], maxTotalBytes: Buffer.byteLength(range.items[0].text) });
  assert.equal(exact.complete, true);
  assert.equal(exact.truncated, false);
  await fs.writeFile(path.join(root, 'unicode.txt'), 'first line' + String.fromCharCode(10) + 'é漢字'.repeat(50));
  const bounded = await readMany({ config, guard, workspace, items: [{ path: 'unicode.txt' }], maxTotalBytes: 20 });
  assert.equal(bounded.complete, false);
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.items[0].endLine, 1);
  assert.equal(bounded.items[0].requestedRangeComplete, false);
  assert(!bounded.items[0].text.includes('é'));
  const searches = await searchMany({
    config, guard, workspace,
    items: [{ query: 'needle', root: 'src' }, { query: 'alpha', root: 'missing-dir' }],
    maxTotalResults: 8,
    maxTotalBytes: 6000
  });
  assert.equal(searches.items.length, 2);
  assert.equal(searches.items[0].ok, true);
  assert.equal(searches.items[1].ok, false);
  assert(searches.totalResults <= 8);

  const instructions = await instructionsForPath(config, guard, workspace, 'src/feature/a.ts');
  assert.deepEqual(instructions.sources, ['AGENTS.md', 'src/AGENTS.md']);
  assert(instructions.text.includes('root instruction') && instructions.text.includes('src instruction'));

  const context = await gatherContext({ config, guard, workspace, targetPath: 'src/feature/a.ts', maxBytes: 12000 });
  assert(context.sections.length >= 2);
  assert(Buffer.byteLength(context.text, 'utf8') <= 12000);
  assert.equal(context.sections[0].kind, 'instructions');
  assert.equal(reads.complete, false);
  assert.equal(searches.complete, false);
  const capped = new WorkspaceEventTracker(config, guard, workspace, { maxFiles: 1 });
  const capFirst = await capped.page();
  assert.equal(capFirst.truncated, true);
  assert.equal(capFirst.coverage.inventoryComplete, false);
  assert.equal(capFirst.rebaselineRequired, true);
  const capNext = await capped.page(capFirst.cursor);
  assert.equal(capNext.truncated, true);
  assert.equal(capNext.events.some(e => e.kind === 'delete' || e.kind === 'rename'), false);
  const events = new WorkspaceEventTracker(config, guard, workspace, { maxFiles: 100 });
  const baseline = await events.page();
  assert.equal(baseline.events.length, 0);
  await fs.rename(path.join(root, 'src', 'feature', 'b.ts'), path.join(root, 'src', 'feature', 'renamed.ts'));
  await fs.writeFile(path.join(root, 'src', 'feature', 'a.ts'), 'export const alpha = 3;\nneedle alpha\n');
  await fs.writeFile(path.join(root, 'src', 'feature', 'new.ts'), 'new file\n');
  await fs.mkdir(path.join(root, '.codexpro-live-validation'), { recursive: true });
  await fs.writeFile(path.join(root, '.codexpro-live-validation', 'event-test.txt'), 'hidden but allowed\n');
  await fs.mkdir(path.join(root, '.git'), { recursive: true });
  await fs.writeFile(path.join(root, '.git', 'blocked-event.txt'), 'must stay hidden\n');
  const changed = await events.page(baseline.cursor);
  assert(changed.events.some((event) => event.kind === 'rename' && event.path === 'src/feature/renamed.ts'), JSON.stringify({ baseline, changed, identity: String((await fs.stat(path.join(root,'src','feature','renamed.ts'),{bigint:true})).ino), numericIdentitySafe: Number.isSafeInteger((await fs.stat(path.join(root,'src','feature','renamed.ts'))).ino) }));
  assert(changed.events.some((event) => event.kind === 'edit' && event.path === 'src/feature/a.ts'));
  assert(changed.events.some((event) => event.kind === 'create' && event.path === 'src/feature/new.ts'));
  assert(changed.events.some((event) => event.kind === 'create' && event.path === '.codexpro-live-validation/event-test.txt'));
  assert(!changed.events.some((event) => event.path.includes('.git')));

  for (const name of ['duplicate-a.txt','duplicate-b.txt','duplicate-unchanged.txt']) await fs.writeFile(path.join(root,name),'identical content');
  const duplicatesBefore = await events.page();
  await fs.rename(path.join(root,'duplicate-a.txt'),path.join(root,'duplicate-c.txt'));
  await fs.rename(path.join(root,'duplicate-b.txt'),path.join(root,'duplicate-d.txt'));
  const duplicatesAfter = await events.page(duplicatesBefore.cursor);
  assert.equal(duplicatesAfter.events.filter(e=>e.kind==='rename' && e.path.startsWith('duplicate-')).length,0);
  assert.equal(duplicatesAfter.events.filter(e=>e.kind==='delete' && e.path.startsWith('duplicate-')).length,2);
  assert.equal(duplicatesAfter.events.filter(e=>e.kind==='create' && e.path.startsWith('duplicate-')).length,2);
  await fs.writeFile(path.join(root,'unique-old.txt'),'unique independent content');
  const independentBefore = await events.page();
  await fs.writeFile(path.join(root,'unique-new.txt'),'unique independent content');
  await fs.unlink(path.join(root,'unique-old.txt'));
  const independentAfter = await events.page(independentBefore.cursor);
  assert(independentAfter.events.some(e=>e.kind==='delete' && e.path==='unique-old.txt'));
  assert(independentAfter.events.some(e=>e.kind==='create' && e.path==='unique-new.txt'));
  assert(!independentAfter.events.some(e=>e.kind==='rename' && e.path==='unique-new.txt'));
  // NTFS file IDs can exceed Number.MAX_SAFE_INTEGER. Exercise the complete
  // event snapshot and rename path with deterministic exact 64-bit identities,
  // independently of whether this particular temp allocation reuses an MFT slot.
  const wideOld = path.join(workspace.root, 'wide-identity-old.txt');
  const wideNew = path.join(workspace.root, 'wide-identity-new.txt');
  await fs.writeFile(wideOld, 'unique wide identity content', { flag: 'wx' });
  const realStat = fs.stat, realOpen = fs.open;
  const exactWideInode = (1n << 56n) + 17n;
  const isWideFixture = file => [wideOld, wideNew].includes(path.resolve(String(file)));
  const preserveWideIdentity = stats => {
    stats.ino = typeof stats.ino === 'bigint' ? exactWideInode : Number(exactWideInode);
    return stats;
  };
  try {
    fs.stat = async (file, ...args) => {
      const result = await realStat(file, ...args);
      return isWideFixture(file) ? preserveWideIdentity(result) : result;
    };
    fs.open = async (file, ...args) => {
      const handle = await realOpen(file, ...args);
      if (isWideFixture(file)) {
        const statHandle = handle.stat.bind(handle);
        handle.stat = async (...options) => preserveWideIdentity(await statHandle(...options));
      }
      return handle;
    };
    const wideTracker = new WorkspaceEventTracker(config, guard, workspace, { maxFiles: 100 });
    const wideBefore = await wideTracker.page();
    assert.equal(wideBefore.coverage.inventoryComplete, true);
    await fs.rename(wideOld, wideNew);
    const wideAfter = await wideTracker.page(wideBefore.cursor);
    assert.equal(wideAfter.coverage.inventoryComplete, true);
    assert(wideAfter.events.some(event => event.kind === 'rename' && event.fromPath === 'wide-identity-old.txt' && event.path === 'wide-identity-new.txt'), JSON.stringify(wideAfter));
    assert(!wideAfter.events.some(event => event.kind === 'delete' && event.path === 'wide-identity-old.txt'));
    assert(!wideAfter.events.some(event => event.kind === 'create' && event.path === 'wide-identity-new.txt'));
  } finally {
    fs.stat = realStat;
    fs.open = realOpen;
  }
  let eventConfig = config;
  const dynamicGuard = new PathGuard(config, () => eventConfig);
  const scopedEvents = new WorkspaceEventTracker(config, dynamicGuard, workspace, { maxFiles: 100, currentConfig: () => eventConfig });
  const scopedBefore = await scopedEvents.page();
  eventConfig = { ...config, blockedGlobs: [...config.blockedGlobs, 'src/**'] };
  const scopedAfter = await scopedEvents.page(scopedBefore.cursor);
  assert.equal(scopedAfter.rebaselineRequired,true);
  assert.equal(scopedAfter.events.length,0,'policy tightening must not disclose previously visible paths');
  const store = new TaskStateStore({ baseDir: taskDir, maxSnapshots: 16 });
  const savedTask = await store.save({
    goal: 'Complete bounded context work',
    filesInspected: ['src/feature/a.ts'],
    verification: ['context smoke pending'],
    decisions: ['keep state bounded'],
    remainingWork: ['run broad smoke']
  });
  assert.match(savedTask.id, /^task_/);
  const loaded = await store.load(savedTask.id);
  assert.equal(loaded?.goal, 'Complete bounded context work');
  assert.equal(await assessTaskFreshness(loaded, config, guard, workspace), 'unknown');
  const identity = await captureTaskIdentity(config, guard, workspace, ['src/feature/a.ts', '.git/blocked-event.txt']);
  assert.equal(identity.filesComplete, false);
  assert.deepEqual(identity.files.map(file => file.path), ['src/feature/a.ts']);
  const captured = await store.save({ goal: 'Source-bound task', filesInspected: ['src/feature/a.ts'], verification: [], decisions: [], remainingWork: [] }, identity);
  const capturedLoaded = await store.load(captured.id);
  assert.equal(await assessTaskFreshness(capturedLoaded, config, guard, workspace), 'unknown');
  for (const changedConfig of [
    {...config, allowGitPush: !config.allowGitPush},
    {...config, localServiceProbeEnabled: !config.localServiceProbeEnabled},
    {...config, codexSessions: config.codexSessions === 'off' ? 'read' : 'off'},
    {...config, goalsEnabled: !config.goalsEnabled},
    {...config, maxOutputBytes: config.maxOutputBytes - 1},
    {...config, analysisLimits:{...config.analysisLimits,maxSymbols:config.analysisLimits.maxSymbols-1}}
  ]) assert.equal(await assessTaskFreshness(capturedLoaded,changedConfig,new PathGuard(changedConfig),workspace),'stale');
  const rulesIdentity = await captureTaskIdentity(config,guard,workspace,['src/feature/a.ts'],'a'.repeat(64));
  const rulesSnapshot = await store.save({goal:'Policy-bound snapshot',filesInspected:['src/feature/a.ts'],verification:[],decisions:[],remainingWork:[]},rulesIdentity);
  assert.equal(await assessTaskFreshness(rulesSnapshot,config,guard,workspace,'b'.repeat(64)),'stale');
  const {taskPolicyFingerprint} = await import('../dist/taskStateOps.js');
  assert.equal(taskPolicyFingerprint(config),taskPolicyFingerprint(Object.fromEntries(Object.entries(config).reverse())));
  const legacyIdentity={...capturedLoaded,identity:{...capturedLoaded.identity,policyFingerprintVersion:undefined}};
  assert.equal(await assessTaskFreshness(legacyIdentity,config,guard,workspace),'unknown');
  const restricted = { ...config, blockedGlobs: [...config.blockedGlobs, 'src/**'] };
  assert.equal(await assessTaskFreshness(capturedLoaded, restricted, new PathGuard(restricted), workspace), 'stale');
  await fs.writeFile(path.join(root, 'src', 'feature', 'a.ts'), 'changed after checkpoint');
  assert.equal(await assessTaskFreshness(capturedLoaded, config, guard, workspace), 'stale');
  assert.equal(await assessTaskFreshness(capturedLoaded, config, guard, { ...workspace, id: 'ws_other' }), 'stale');

  await assert.rejects(
    () => store.save({ goal: 'bad', filesInspected: [], verification: [], decisions: [], remainingWork: [], chainOfThought: 'secret reasoning' }),
    /unknown|chain|field/i
  );

  console.log('context continuity smoke passed');
} finally {
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
  await fs.rm(root, { recursive: true, force: true });
}
