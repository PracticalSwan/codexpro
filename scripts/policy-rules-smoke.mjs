import assert from 'node:assert/strict';
import { evaluatePolicyRules, normalizePolicyResource, policyResourcesForTool } from '../dist/policyRules.js';

const rules = [
  { action: '*', resource: '*', effect: 'allow' },
  { action: 'write', resource: 'secrets/**', effect: 'deny' },
  { action: 'write', resource: 'secrets/public.txt', effect: 'allow' }
];

assert.equal(evaluatePolicyRules(rules, 'write', ['secrets/key.txt']).effect, 'deny');
assert.equal(evaluatePolicyRules(rules, 'write', ['secrets/public.txt']).effect, 'allow');
assert.equal(evaluatePolicyRules(rules, 'write', ['src/a.ts', 'secrets/key.txt']).effect, 'deny');
assert.equal(evaluatePolicyRules(rules, 'edit', ['secrets/key.txt']).effect, 'deny');
assert.equal(evaluatePolicyRules(rules, 'apply_patch', ['secrets/key.txt']).effect, 'deny');
assert.equal(evaluatePolicyRules(rules, 'prepare_change_set', ['secrets/key.txt']).effect, 'allow');
assert.equal(evaluatePolicyRules(rules, 'apply_change_set', ['secrets/key.txt']).effect, 'deny');
assert.equal(evaluatePolicyRules([], 'write', ['src/a.ts']).effect, 'allow');
assert.equal(normalizePolicyResource('path', '.\\src\\a.ts'), 'src/a.ts');
assert.equal(normalizePolicyResource('bash', ' npm   test  '), 'npm test');
assert.equal(normalizePolicyResource('git', 'origin/main'), 'origin/main');
assert.deepEqual(policyResourcesForTool('prepare_change_set', { changes: [{ path: 'a.txt' }, { path: 'b.txt' }] }), ['a.txt', 'b.txt']);
assert.deepEqual(policyResourcesForTool('git_push', { remote: 'origin', branch: 'main' }), ['origin/main']);
assert.deepEqual(policyResourcesForTool('read_many', {items:[{path:'public.txt'},{path:'private/marker.txt'}]}), ['public.txt','private/marker.txt']);
assert.deepEqual(policyResourcesForTool('search_many', {items:[{query:'sample',root:'private'},{query:'other'}]}), ['private','.']);
assert.deepEqual(policyResourcesForTool('search', {path:'private',query:'sample'}), ['private']);
assert.deepEqual(policyResourcesForTool('instructions_for_path', {path:'private/marker.txt'}), ['private/marker.txt']);
const {PathGuard} = await import('../dist/guard.js');
const {loadConfig} = await import('../dist/config.js');
const config = loadConfig(['--root',process.cwd()]);
const guard = new PathGuard({...config,blockedGlobs:[...config.blockedGlobs,'private','nested/blocked']});
assert.equal(guard.isBlockedRelativePath('public/private/sub/marker.txt'),true,'bare directory rule protects descendants');
assert.equal(guard.isBlockedRelativePath('nested/blocked/marker.txt'),true,'specific directory rule protects descendants');
assert.equal(guard.isBlockedRelativePath('public/private-other/marker.txt'),false,'component boundary');
assert.equal(guard.isBlockedRelativePath('nested/blocked-other/marker.txt'),false,'component boundary');
assert.equal(evaluatePolicyRules([{action:'tree',resource:'*',effect:'deny'}],'tree',policyResourcesForTool('tree',{})).effect,'deny');
assert.equal(evaluatePolicyRules([{action:'search',resource:'*',effect:'deny'}],'search_many',policyResourcesForTool('search_many',{items:[{query:'fixture'}]})).effect,'deny');
console.log('policy rules smoke passed');
