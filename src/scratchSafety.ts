import fs from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { CodexProError } from "./guard.js";

type Identity = { dev: bigint; ino: bigint; birth: bigint; directory: boolean; size: bigint; modified: bigint; changed: bigint };
type Entry = { absolute: string; identity: Identity };
export type ScratchReceipt = Readonly<{ id: string; root: string; parent: string; identity: Identity; parentIdentity: Identity }>;
const MAX_ENTRIES = 20000;
const MAX_MS = 20000;
const equalPath = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
const fail = (reason: string): never => { throw new CodexProError("Scratch safety: " + reason + "; retained artifact for reviewed recovery."); };
function identity(stat: BigIntStats): Identity {
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || (!stat.isDirectory() && stat.nlink !== 1n)) fail("link or unsupported filesystem entry");
  if (stat.ino === 0n) fail("unavailable filesystem identity");
  return { dev: stat.dev, ino: stat.ino, birth: stat.birthtimeNs, directory: stat.isDirectory(), size: stat.size, modified: stat.mtimeNs, changed: stat.ctimeNs };
}
function same(a: Identity, b: Identity) { return a.dev === b.dev && a.ino === b.ino && a.birth === b.birth && a.directory === b.directory &&
    (a.directory || (a.size === b.size && a.modified === b.modified && a.changed === b.changed)); }
async function inspect(absolute: string): Promise<Identity> {
  const info = identity(await fs.lstat(absolute, { bigint: true }));
  if (!equalPath(await fs.realpath(absolute), absolute)) fail("noncanonical or linked path");
  return info;
}
async function assertIdentity(absolute: string, expected: Identity) {
  if (!same(await inspect(absolute), expected)) fail("filesystem identity changed");
}
export async function assertReceipt(receipt: ScratchReceipt) {
  if (!path.isAbsolute(receipt.root) || !equalPath(path.dirname(receipt.root), receipt.parent) || !path.basename(receipt.root).startsWith("codexpro-scratch-")) fail("invalid scratch containment");
  await assertIdentity(receipt.parent, receipt.parentIdentity);
  await assertIdentity(receipt.root, receipt.identity);
}
export async function createScratch(parentPath = os.tmpdir()): Promise<ScratchReceipt> {
  const parent = await fs.realpath(parentPath);
  const parentIdentity = await inspect(parent);
  if (!parentIdentity.directory) fail("temporary parent is not a directory");
  const root = await fs.mkdtemp(path.join(parent, "codexpro-scratch-"));
  const rootIdentity = await inspect(root);
  if (!rootIdentity.directory || rootIdentity.dev !== parentIdentity.dev) fail("unexpected scratch device");
  const receipt = Object.freeze({ id: "scratch_" + randomUUID(), root, parent, identity: Object.freeze(rootIdentity), parentIdentity: Object.freeze(parentIdentity) });
  await assertReceipt(receipt);
  return receipt;
}
async function inventory(receipt: ScratchReceipt): Promise<Entry[]> {
  await assertReceipt(receipt);
  const deadline = Date.now() + MAX_MS;
  const found: Entry[] = [], pending = [receipt.root];
  while (pending.length) {
    if (Date.now() > deadline || found.length + pending.length > MAX_ENTRIES) fail("inventory limit exceeded");
    const absolute = pending.pop()!;
    const entry = await inspect(absolute);
    if (entry.dev !== receipt.identity.dev) fail("filesystem boundary crossed");
    found.push({ absolute, identity: entry });
    if (entry.directory) {
      const dir = await fs.opendir(absolute);
      for await (const child of dir) {
        if (found.length + pending.length >= MAX_ENTRIES || Date.now() > deadline) fail("inventory limit exceeded");
        pending.push(path.join(absolute, child.name));
      }
    }
  }
  return found.reverse();
}
export async function previewScratch(receipt: ScratchReceipt) {
  const entries = await inventory(receipt);
  return { entries: entries.length, files: entries.filter(e => !e.identity.directory).length };
}
export async function removeScratch(receipt: ScratchReceipt) {
  const entries = await inventory(receipt);
  const indexed = new Map(entries.map(entry => [entry.absolute, entry.identity]));
  const deadline = Date.now() + MAX_MS;
  // Confirm all identities before any deletion, then recheck each ancestor and
  // exact entry immediately before unlink/rmdir. Never recursively delete.
  for (const entry of entries) await assertIdentity(entry.absolute, entry.identity);
  for (const entry of entries) {
    for (let attempt = 0; ; attempt++) {
      if (Date.now() > deadline) fail("cleanup time limit exceeded");
      await assertReceipt(receipt);
      for (let ancestor = path.dirname(entry.absolute); !equalPath(ancestor, receipt.parent); ancestor = path.dirname(ancestor)) {
        const expected = indexed.get(ancestor);
        if (!expected) fail("unexpected ancestor");
        await assertIdentity(ancestor, expected!);
      }
      await assertIdentity(entry.absolute, entry.identity);
      try {
        if (entry.identity.directory) await fs.rmdir(entry.absolute); else await fs.unlink(entry.absolute);
        break;
      } catch (error) {
        if (process.platform !== "win32" || attempt >= 7 || !["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
  }
  try { await fs.lstat(receipt.root); fail("scratch root still exists"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  await assertIdentity(receipt.parent, receipt.parentIdentity);
  return { removed: true, entries: entries.length };
}

// Authority is a live server-issued receipt, not an arbitrary supplied path.
// A restart deliberately leaves existing artifacts for reviewed recovery.
export class ScratchRegistry {
  private readonly entries = new Map<string, { workspace: string; receipt: ScratchReceipt; busy: boolean }>();
  private allocating = 0;
  async create(workspace: string) {
    if (this.entries.size + this.allocating >= 32) fail("too many active scratch artifacts");
    this.allocating++;
    try {
      const receipt = await createScratch();
      this.entries.set(receipt.id, { workspace, receipt, busy: false });
      return { id: receipt.id, path: receipt.root };
    } finally { this.allocating--; }
  }
  async use(workspace: string, id: string, remove: boolean) {
    const entry = this.entries.get(id);
    if (!entry || entry.workspace !== workspace || entry.busy) throw new CodexProError("Unknown, unavailable or busy scratch artifact.");
    entry.busy = true;
    try {
      if (!remove) return { id, ...await previewScratch(entry.receipt) };
      const result = await removeScratch(entry.receipt);
      this.entries.delete(id);
      return { id, ...result };
    } finally { entry.busy = false; }
  }
}
