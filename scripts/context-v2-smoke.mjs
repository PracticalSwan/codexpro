import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { loadConfig } from '../dist/config.js';
import { WorkspaceManager, PathGuard } from '../dist/guard.js';
import { ContextCache } from '../dist/contextCache.js';
import { gatherContextV2, prepareSubtaskContext } from '../dist/contextOps.js';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-context-v2-'));
process.env.CODEX_HOME = path.join(root, "isolated-codex-home");
await fs.mkdir(path.join(root, 'src'), { recursive: true });
await fs.mkdir(path.join(root, 'test'), { recursive: true });
await fs.writeFile(path.join(root, 'AGENTS.md'), '# Instructions\n\nKeep changes focused.\n');
await fs.writeFile(path.join(root, 'src', 'a.ts'), 'export function alpha() { return 1; }\n');
await fs.writeFile(path.join(root, 'src', 'b.ts'), "import { alpha } from './a.js';\nexport const beta = alpha();\n");
await fs.writeFile(path.join(root, 'test', 'a.test.ts'), "import { alpha } from '../src/a.js';\nalpha();\n");
await fs.writeFile(path.join(root, 'test', 'regression.test.ts'), "import { alpha } from '../src/a.js';\nalpha();\n");
spawnSync('git', ['init'], { cwd: root, encoding: 'utf8' });
const config = { ...loadConfig(['--root', root, '--allow-root', root, '--bash', 'off', '--write', 'workspace', '--tool-mode', 'full']), analysisEnabled: true };
const workspace = new WorkspaceManager(config).defaultWorkspace();
const guard = new PathGuard(config);
const cache = new ContextCache(8);
const first = await gatherContextV2({ config, guard, workspace, cache, strategy: 'task', targetPath: 'src/a.ts', includeTests: true, maxBytes: 6000, targetTokens: 1200 });
assert.equal(first.strategy, 'task');
assert.ok(first.bytes <= 6000, `byte budget exceeded: ${first.bytes}`);
assert.ok(first.estimatedTokens <= Math.ceil(first.bytes / 4) + 1);
assert.equal(first.cache.hit, false);
assert.ok(first.selectedItems.some((item) => item.kind === 'instructions'));
assert.ok(first.selectedItems.some((item) => item.kind === 'target' && item.path === 'src/a.ts'));
assert.ok(first.selectedItems.some((item) => item.kind === 'test' && item.path === 'test/a.test.ts'));
assert.ok(first.selectedItems.every((item) => item.reasons.length > 0 && Number.isFinite(item.score)));

const missingGit = { ...config, gitExecutable: path.join(root, 'missing-git-executable') };
const { inventoryWorkspace } = await import('../dist/analysis/inventory.js');
const unavailable = await inventoryWorkspace(missingGit, new PathGuard(missingGit), workspace);
assert.equal(unavailable.coverage.truncated, true);
assert.equal(unavailable.files.length, 0);
assert(unavailable.coverage.warnings.some(warning => warning.includes('known Git worktree')));
const cached = await gatherContextV2({ config, guard, workspace, cache, strategy: 'task', targetPath: 'src/a.ts', includeTests: true, maxBytes: 6000, targetTokens: 1200 });
assert.equal(cached.cache.hit, true);
const changedPolicy = await gatherContextV2({ config: {...config, allowGitPush: !config.allowGitPush}, guard, workspace, cache, strategy: 'task', targetPath: 'src/a.ts', includeTests: true, maxBytes: 6000, targetTokens: 1200 });
assert.equal(changedPolicy.cache.hit, false);
const changedRules = await gatherContextV2({ config, guard, workspace, cache, policyDocumentSha: 'a'.repeat(64), strategy: 'task', targetPath: 'src/a.ts', includeTests: true, maxBytes: 6000, targetTokens: 1200 });
assert.equal(changedRules.cache.hit, false);
const tiny = await gatherContextV2({ config, guard, workspace, cache, targetPath: 'src/a.ts', maxBytes: 6000, targetTokens: 8 });
assert.ok(tiny.bytes <= 32);
assert.equal(tiny.effectiveMaxBytes, 32);
assert.equal(tiny.instructionsComplete, false);
assert.equal(tiny.truncated, true);
assert.ok(tiny.requiredInstructionSources.includes('AGENTS.md'));
assert.equal(tiny.deliveredTextBytes, Buffer.byteLength(tiny.text));
const symbol = await gatherContextV2({ config, guard, workspace, cache, strategy: 'symbol', targetSymbol: 'alpha', targetPath: 'src/a.ts', maxBytes: 6000 });
assert.equal(symbol.strategy, 'symbol');
assert.ok(symbol.selectedItems.some((item) => item.path === 'src/a.ts' && item.reasons.some((reason) => /symbol/i.test(reason))));
const changed = await gatherContextV2({ config, guard, workspace, cache, strategy: 'change', changedPaths: ['src/a.ts'], includeTests: true, includeRecentChanges: true, maxBytes: 6000 });
assert.equal(changed.strategy, 'change');
assert.ok(changed.selectedItems.some((item) => item.path === 'test/a.test.ts'));
assert.ok(changed.selectedItems.some((item) => item.path === 'test/regression.test.ts'), 'change strategy must include a direct dependent test even when its filename does not match the source stem');
assert.ok(changed.sections.some((section) => section.kind === 'git'));

const subtask = await prepareSubtaskContext({ config, guard, workspace, cache, strategy: 'task', targetPath: 'src/a.ts', maxBytes: 3000 });
assert.equal(subtask.bundleType, 'subtask_context');
assert.ok(subtask.bytes <= 3000);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/stdio.js', '--root', root, '--bash', 'off', '--write', 'workspace', '--tool-mode', 'full'],
  env: { ...process.env, CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1', CODEXPRO_OPERATION_DIR: path.join(root, '.ops'), CODEXPRO_CHECKPOINT_DIR: path.join(root, '.checkpoints') }
});
const client = new Client({ name: 'context-v2-smoke', version: '0.1.0' });
await client.connect(transport);
const contextTools = (await client.listTools()).tools;
for (const name of ['read_many','search_many','gather_context','prepare_subtask_context']) {
  const descriptor = contextTools.find(tool=>tool.name===name);
  assert.equal(descriptor.outputSchema?.type,'object', name+' must declare a structured success schema');
  assert.equal(descriptor.outputSchema.properties.codexpro_tool.type,'string');
}
assert.equal(contextTools.find(tool=>tool.name==='gather_context').annotations.readOnlyHint,false);
const rejected = await client.callTool({name:'gather_context',arguments:{target_path:'../outside.txt'}});
assert.equal(rejected.isError,true);
assert.equal(typeof rejected.structuredContent.error,'string');
const mixed = await client.callTool({name:'read_many',arguments:{items:[{path:'src/a.ts'},{path:'absent.txt'}]}});
assert.equal(mixed.structuredContent.items[0].ok,true);
assert.equal(mixed.structuredContent.items[1].ok,false);
assert.equal(mixed.structuredContent.complete,false);

const publicFirst = await client.callTool({ name: 'gather_context', arguments: { target_path: 'src/a.ts', strategy: 'task', max_bytes: 6000 } });
assert.equal(publicFirst.structuredContent.cache.hit, false);
assert.equal(publicFirst.structuredContent.complete, true);
assert.equal(publicFirst.structuredContent.continuation_token, null);
const publicCached = await client.callTool({ name: 'gather_context', arguments: { target_path: 'src/a.ts', strategy: 'task', max_bytes: 6000 } });
assert.equal(publicCached.structuredContent.cache.hit, true);
assert.equal(publicCached.structuredContent.complete, true);
assert.equal(publicCached.structuredContent.continuation_token, null);
const publicTiny = await client.callTool({ name: 'gather_context', arguments: { target_path: 'src/a.ts', target_tokens: 8 } });
assert.equal(publicTiny.structuredContent.effectiveMaxBytes, 32);
assert.equal(publicTiny.structuredContent.instructionsComplete, false);
assert.ok(publicTiny.structuredContent.bytes <= 32);
assert.equal(publicTiny.structuredContent.truncated, true);
const write = await client.callTool({ name: 'write', arguments: { path: 'src/new.ts', content: 'export const fresh = true;\n' } });
assert.equal(write.isError, undefined);
const afterWrite = await client.callTool({ name: 'gather_context', arguments: { target_path: 'src/a.ts', strategy: 'task', max_bytes: 6000 } });
assert.equal(afterWrite.structuredContent.cache.hit, false, 'CodexPro mutation must invalidate context cache');
const publicSubtask = await client.callTool({ name: 'prepare_subtask_context', arguments: { target_path: 'src/a.ts', max_bytes: 3000 } });
assert.equal(publicSubtask.structuredContent.bundleType, 'subtask_context');
assert.ok(publicSubtask.structuredContent.bytes <= 3000);
const publicInspect = await client.callTool({ name: 'inspect_workspace', arguments: { max_files: 10 } });
assert.equal(publicInspect.structuredContent.complete, true);
assert.equal(publicInspect.structuredContent.continuation_token, null);
// Same evidence in both formats; only explicit compact calls omit duplicates.
const fixtureText = Array.from({length: 80}, (_, i) => 'export const marker' + i + ' = "synthetic-context-marker ' + 'x'.repeat(100) + '";').join(String.fromCharCode(10));
await fs.writeFile(path.join(root, 'src', 'payload.ts'), fixtureText);
const comparisons = [
  ['read_many', {items:[{path:'src/payload.ts'}],max_total_bytes:30000}],
  ['search_many', {items:[{query:'synthetic-context-marker',root:'src'}],max_total_bytes:60000,max_total_results:100}],
  ['gather_context', {target_path:'src/payload.ts',max_bytes:30000}],
  ['prepare_subtask_context', {target_path:'src/payload.ts',max_bytes:30000}]
];
for (const [name,args] of comparisons) {
  const legacy = await client.callTool({name,arguments:args});
  const compact = await client.callTool({name,arguments:{...args,result_format:'compact'}});
  assert(!legacy.isError && !compact.isError, name);
  const l = legacy.structuredContent, c = compact.structuredContent;
  assert.equal(c.result_format,'compact');
  assert.equal(c.truncated,l.truncated);
  if (l.sections) {
    assert.deepEqual(c.sections,l.sections);
    assert.deepEqual(c.selectedItems,l.selectedItems);
    assert.equal(c.instructionsComplete,l.instructionsComplete);
    assert.equal(c.text,undefined);
  } else if (name==='search_many') {
    assert.deepEqual(c.items.map(item=>item.matches),l.items.map(item=>item.matches));
    assert(c.items.every(item=>item.text===undefined));
  } else assert.deepEqual(c.items,l.items);
  assert.match(compact.content[0].text,/structuredContent/);
  const legacyBytes=Buffer.byteLength(JSON.stringify(legacy));
  const compactBytes=Buffer.byteLength(JSON.stringify(compact));
  assert(compactBytes < legacyBytes * 0.75, name + ' must reduce result envelope by >=25%');
  console.log(JSON.stringify({tool:name,legacyBytes,compactBytes,reductionPercent:+((1-compactBytes/legacyBytes)*100).toFixed(1)}));
}
const compactTiny = await client.callTool({name:'gather_context',arguments:{target_path:'src/a.ts',target_tokens:8,result_format:'compact'}});
assert.equal(compactTiny.structuredContent.instructionsComplete,false);
assert.match(compactTiny.content[0].text,/instructions_for_path/);
await client.close();
console.log('context v2 smoke passed');
