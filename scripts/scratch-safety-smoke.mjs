import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createScratch, previewScratch, removeScratch, ScratchRegistry } from '../dist/scratchSafety.js';

const registry = new ScratchRegistry();
const artifact = await registry.create('workspace-a');
await fs.mkdir(path.join(artifact.path, 'nested'));
await fs.writeFile(path.join(artifact.path, 'nested', 'file.txt'), 'owned fixture', { flag: 'wx' });
await assert.rejects(registry.use('workspace-b', artifact.id, true), /Unknown, unavailable/);
assert.equal((await registry.use('workspace-a', artifact.id, false)).files, 1);
assert.equal((await registry.use('workspace-a', artifact.id, true)).removed, true);
await assert.rejects(fs.lstat(artifact.path), { code: 'ENOENT' });
await assert.rejects(registry.use('workspace-a', artifact.id, true), /Unknown, unavailable/);

const outer = await createScratch();
const protectedFixture = await createScratch();
const marker = path.join(protectedFixture.root, 'marker.txt');
await fs.writeFile(marker, 'keep', { flag: 'wx' });
const local = path.join(outer.root, 'local.txt');
await fs.writeFile(local, 'keep until validated', { flag: 'wx' });
const link = path.join(outer.root, 'linked-directory');
let linkCreated = false;
try {
  await fs.symlink(protectedFixture.root, link, process.platform === 'win32' ? 'junction' : 'dir');
  linkCreated = true;
  await assert.rejects(removeScratch(outer), /Scratch safety/);
  assert.equal(await fs.readFile(local, 'utf8'), 'keep until validated');
  assert.equal(await fs.readFile(marker, 'utf8'), 'keep');
} finally {
  if (linkCreated) {
    const info = await fs.lstat(link);
    assert(info.isSymbolicLink());
    await fs.unlink(link);
  }
  await removeScratch(outer);
  await removeScratch(protectedFixture);
}
await assert.rejects(fs.lstat(outer.root), { code: 'ENOENT' });
await assert.rejects(fs.lstat(protectedFixture.root), { code: 'ENOENT' });

const changed = await createScratch();
const moved = changed.root + '-moved';
await fs.rename(changed.root, moved);
let replacement;
try {
  await fs.mkdir(changed.root);
  replacement = await fs.lstat(changed.root, { bigint: true });
  await assert.rejects(previewScratch(changed), /identity changed/);
  await assert.rejects(removeScratch(changed), /identity changed/);
  assert((await fs.lstat(changed.root)).isDirectory());
} finally {
  if (replacement) {
    const now = await fs.lstat(changed.root, { bigint: true });
    assert(now.isDirectory() && !now.isSymbolicLink() && now.dev === replacement.dev && now.ino === replacement.ino && now.birthtimeNs === replacement.birthtimeNs);
    await fs.rmdir(changed.root);
  }
  await fs.rename(moved, changed.root);
  await removeScratch(changed);
}
console.log('owned scratch safety smoke passed');
