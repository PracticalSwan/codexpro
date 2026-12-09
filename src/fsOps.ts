import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { minimatch } from "minimatch";
import { isGeneratedDiscoveryPath, type CodexProConfig } from "./config.js";
import type { Workspace } from "./guard.js";
import { CodexProError, displayPath, normalizeRelPath, PathGuard } from "./guard.js";
import { introducedSecretFindings, redactSensitiveText } from "./redact.js";
import { withResourceLease } from "./operations/locks.js";

export interface TreeOptions {
  path?: string;
  maxDepth: number;
  includeHidden: boolean;
  maxEntries: number;
}

export interface TreeResult {
  text: string;
  entries: number;
  truncated: boolean;
}

export interface ReadFileResult {
  path: string;
  text: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  bytes: number;
  sha256: string;
  truncated: boolean;
}

export interface DiffResult {
  diff: string;
  additions: number;
  deletions: number;
  changed: boolean;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function normalizeLockKey(absPath: string): string {
  const normalized = path.normalize(absPath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export async function canonicalWriteKey(absPath: string): Promise<string> {
  try {
    const real = await fsp.realpath(absPath);
    const info = await fsp.stat(real, { bigint: true });
    if (info.isFile() && info.nlink > 1n && info.ino !== 0n) {
      return `hardlink:${info.dev}:${info.ino}:${info.birthtimeNs}`;
    }
    return normalizeLockKey(real);
  } catch {}
  let current = path.dirname(absPath);
  const suffix = [path.basename(absPath)];
  while (path.dirname(current) !== current) {
    try { return normalizeLockKey(path.join(await fsp.realpath(current), ...suffix)); }
    catch { suffix.unshift(path.basename(current)); current = path.dirname(current); }
  }
  return normalizeLockKey(path.resolve(absPath));
}

export async function withFileWriteLocks<T>(absPaths: string[], task: () => Promise<T> | T): Promise<T> {
  const keys = await Promise.all([...new Set(absPaths)].map(canonicalWriteKey));
  return withResourceLease(keys.map((key) => `file:${key}`), task);
}

async function writeText(absPath: string, content: string, existingText?: string, relPath = path.basename(absPath), verifyTarget?: () => void): Promise<void> {
  if (existingText !== undefined) {
    const initial = await fsp.lstat(absPath, { bigint: true });
    if (!initial.isFile() || initial.ino === 0n) throw new CodexProError("Unverified write target: " + relPath);
    const handle = await fsp.open(absPath, "r+");
    const sameIdentity = (stat: fs.BigIntStats) => stat.isFile() && stat.dev === initial.dev &&
      stat.ino === initial.ino && stat.birthtimeNs === initial.birthtimeNs && stat.nlink === initial.nlink &&
      stat.size === initial.size && stat.mtimeNs === initial.mtimeNs && stat.ctimeNs === initial.ctimeNs;
    try {
      if (!sameIdentity(await handle.stat({ bigint: true }))) throw new CodexProError("Write target changed during open: " + relPath);
      const currentText = await handle.readFile("utf8");
      if (currentText !== existingText) {
        throw new CodexProError(`File changed during write: ${relPath}. Read the file again before writing.`);
      }
      const buffer = Buffer.from(content, "utf8");
      verifyTarget?.();
      if (!sameIdentity(await fsp.lstat(absPath, { bigint: true })) || !sameIdentity(await handle.stat({ bigint: true })))
        throw new CodexProError("Write target changed before mutation: " + relPath);
      await handle.truncate(0);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, offset);
        if (bytesWritten === 0) {
          throw new CodexProError(`Write made no progress: ${relPath}.`);
        }
        offset += bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    return;
  }

  const parent = await fsp.realpath(path.dirname(absPath));
  const parentIdentity = await fsp.lstat(parent, { bigint: true });
  const basename = path.basename(absPath);
  const tempPath = path.join(parent, "." + basename + ".codexpro-" + process.pid + "-" + randomBytes(6).toString("hex") + ".tmp");
  const destination = path.join(parent, basename);
  let handle: fsp.FileHandle | undefined;
  let owned: fs.BigIntStats | undefined;
  let published = false;
  const sameIdentity = (left: fs.BigIntStats, right: fs.BigIntStats) =>
    left.dev === right.dev && left.ino !== 0n && left.ino === right.ino && left.birthtimeNs === right.birthtimeNs;
  const verifyParent = async () => {
    const current = await fsp.lstat(parent, { bigint: true });
    if (!current.isDirectory() || !sameIdentity(parentIdentity, current) || await fsp.realpath(path.dirname(absPath)) !== parent || await fsp.realpath(parent) !== parent)
      throw new CodexProError("Write parent changed during file creation: " + relPath);
  };
  const verifyStage = async (links: bigint) => {
    await verifyParent();
    const current = await fsp.lstat(tempPath, { bigint: true });
    if (!owned || !current.isFile() || !sameIdentity(owned, current) || current.nlink !== links || await fsp.realpath(tempPath) !== tempPath)
      throw new CodexProError("Staged file identity changed; refusing publication or cleanup: " + relPath);
  };
  try {
    verifyTarget?.();
    await verifyParent();
    handle = await fsp.open(tempPath, "wx", 0o666);
    owned = await handle.stat({ bigint: true });
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    verifyTarget?.();
    await verifyStage(1n);
    // A same-directory hard link is atomic and fails if the destination
    // was created by another process. Never fall back to overwrite rename.
    await fsp.link(tempPath, destination);
    published = true;
    const publishedIdentity = await fsp.lstat(destination, { bigint: true });
    if (!owned || !publishedIdentity.isFile() || !sameIdentity(owned, publishedIdentity) || await fsp.realpath(destination) !== destination)
      throw new CodexProError('Published file identity changed: ' + relPath);
    await verifyStage(2n);
    await fsp.unlink(tempPath);
    owned = undefined;
  } catch (error) {
    try { await handle?.close(); } catch {}
    if (owned) {
      try {
        await verifyStage(published ? 2n : 1n);
        await fsp.unlink(tempPath);
      } catch {
        throw new CodexProError((published ? "File was published, but owned staging cleanup could not be verified" : "File creation failed; owned staging cleanup could not be verified") + ": " + relPath + ". Reconcile actual state before retrying.");
      }
    }
    if (published) throw new CodexProError("File was published; reconcile actual state before retrying: " + relPath);
    throw error;
  }
}

function assertExpectedSha(expectedSha256: string | undefined, actualText: string, relPath: string): void {
  if (!expectedSha256) return;
  const actualSha256 = sha256(actualText);
  if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new CodexProError(
      `File changed since it was read: ${relPath}. Expected SHA-256 ${expectedSha256}, found ${actualSha256}. Read the file again before writing.`
    );
  }
}

// ponytail: bounded scan window covers normal source files over the read cap; add a separate knob only if real repos need larger files.
export function textScanByteLimit(config: CodexProConfig): number {
  return Math.min(2_000_000, config.maxReadBytes * 4);
}

function splitLines(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split("\n");
}

function withLineNumbers(lines: string[], startLine: number): string {
  const width = String(startLine + lines.length - 1).length;
  return lines.map((line, idx) => `${String(startLine + idx).padStart(width, " ")} | ${line}`).join("\n");
}

export function makeUnifiedDiff(oldText: string, newText: string, relPath: string, maxChars = 60_000): DiffResult {
  if (oldText === newText) {
    return { diff: `No changes in ${relPath}.`, additions: 0, deletions: 0, changed: false };
  }

  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const coreOldStart = prefix;
  const coreOldEnd = oldLines.length - suffix;
  const coreNewStart = prefix;
  const coreNewEnd = newLines.length - suffix;
  const context = 3;
  const oldStart = Math.max(0, coreOldStart - context);
  const oldEnd = Math.min(oldLines.length, coreOldEnd + context);
  const newStart = Math.max(0, coreNewStart - context);
  const newEnd = Math.min(newLines.length, coreNewEnd + context);

  const additions = Math.max(0, coreNewEnd - coreNewStart);
  const deletions = Math.max(0, coreOldEnd - coreOldStart);

  const out: string[] = [`--- a/${relPath}`, `+++ b/${relPath}`, `@@ -${oldStart + 1},${oldEnd - oldStart} +${newStart + 1},${newEnd - newStart} @@`];

  for (let i = oldStart; i < coreOldStart; i += 1) out.push(` ${oldLines[i]}`);
  for (let i = coreOldStart; i < coreOldEnd; i += 1) out.push(`-${oldLines[i]}`);
  for (let i = coreNewStart; i < coreNewEnd; i += 1) out.push(`+${newLines[i]}`);
  for (let i = coreOldEnd; i < oldEnd; i += 1) out.push(` ${oldLines[i]}`);

  let diff = out.join("\n");
  if (diff.length > maxChars) {
    diff = diff.slice(0, maxChars) + `\n...[diff truncated to ${maxChars} chars]`;
  }
  return { diff: redactSensitiveText(diff), additions, deletions, changed: true };
}

function isHiddenName(name: string): boolean {
  return name.startsWith(".") && name !== "." && name !== "..";
}

export async function repoTree(config: CodexProConfig, guard: PathGuard, workspace: Workspace, options: TreeOptions): Promise<TreeResult> {
  const target = guard.resolve(workspace, options.path ?? ".");
  const stat = await fsp.stat(target.absPath);
  if (!stat.isDirectory()) {
    throw new CodexProError(`Not a directory: ${target.relPath}`);
  }

  const lines: string[] = [target.relPath === "." ? "." : `${target.relPath}/`];
  let entries = 0;
  let truncated = false;

  async function walk(absDir: string, relDir: string, depth: number, prefix: string): Promise<void> {
    if (depth >= options.maxDepth || truncated) return;
    let dirents = await fsp.readdir(absDir, { withFileTypes: true });
    dirents = dirents
      .filter((entry) => options.includeHidden || !isHiddenName(entry.name))
      .filter((entry) => { const rel = normalizeRelPath(path.join(relDir, entry.name)); return !guard.isBlockedRelativePath(rel, workspace) && !isGeneratedDiscoveryPath(rel, target.relPath); })
      .sort((a, b) => {
        if (a.isDirectory() && !b.isDirectory()) return -1;
        if (!a.isDirectory() && b.isDirectory()) return 1;
        return a.name.localeCompare(b.name);
      });

    for (let i = 0; i < dirents.length; i += 1) {
      if (entries >= options.maxEntries) {
        truncated = true;
        return;
      }
      const entry = dirents[i];
      const isLast = i === dirents.length - 1;
      const branch = isLast ? "└── " : "├── ";
      const childPrefix = prefix + (isLast ? "    " : "│   ");
      const childAbs = path.join(absDir, entry.name);
      const childRel = normalizeRelPath(path.join(relDir, entry.name));
      const displayName = entry.isDirectory() ? `${entry.name}/` : entry.name;
      lines.push(`${prefix}${branch}${displayName}`);
      entries += 1;
      if (entry.isDirectory()) {
        await walk(childAbs, childRel, depth + 1, childPrefix);
      }
      if (truncated) return;
    }
  }

  await walk(target.absPath, target.relPath === "." ? "" : target.relPath, 0, "");
  if (truncated) lines.push(`...[tree truncated after ${entries} entries]`);
  return { text: lines.join("\n"), entries, truncated };
}

export async function listFiles(
  guard: PathGuard,
  workspace: Workspace,
  options: { root?: string; glob?: string; includeHidden?: boolean; maxFiles: number; onUnreadableDirectory?: () => void }
): Promise<string[]> {
  const target = guard.resolve(workspace, options.root ?? ".");
  const stat = await fsp.stat(target.absPath);
  const files: string[] = [];

  async function addFile(absFile: string): Promise<void> {
    const rel = displayPath(absFile, workspace.root);
    if (guard.isBlockedRelativePath(rel, workspace) || isGeneratedDiscoveryPath(rel, target.relPath)) return;
    if (!options.includeHidden && rel.split("/").some(isHiddenName)) return;
    if (options.glob && !minimatch(rel, options.glob, { dot: true })) return;
    files.push(rel);
  }

  async function walk(absDir: string): Promise<void> {
    if (files.length >= options.maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch {
      options.onUnreadableDirectory?.();
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= options.maxFiles) return;
      const abs = path.join(absDir, entry.name);
      const rel = displayPath(abs, workspace.root);
      if (guard.isBlockedRelativePath(rel, workspace) || isGeneratedDiscoveryPath(rel, target.relPath)) continue;
      if (!options.includeHidden && rel.split("/").some(isHiddenName)) continue;
      if (entry.isDirectory()) await walk(abs);
      else if (entry.isFile()) await addFile(abs);
    }
  }

  if (stat.isFile()) await addFile(target.absPath);
  else await walk(target.absPath);
  return files;
}

export async function readTextFile(
  config: CodexProConfig,
  guard: PathGuard,
  workspace: Workspace,
  filePath: string,
  options: { startLine?: number; endLine?: number; maxBytes?: number } = {}
): Promise<ReadFileResult> {
  const resolved = guard.resolve(workspace, filePath);
  const maxBytes = Math.min(options.maxBytes ?? config.maxReadBytes, config.maxReadBytes);
  const hasRange = options.startLine !== undefined || options.endLine !== undefined;
  await guard.assertTextFile(resolved.absPath, hasRange ? textScanByteLimit(config) : maxBytes);
  const buffer = await fsp.readFile(resolved.absPath);
  const text = buffer.toString("utf8");
  const allLines = splitLines(text);
  const totalLines = allLines.length;
  const startLine = Math.max(1, Math.floor(options.startLine ?? 1));
  const endLine = Math.min(totalLines, Math.floor(options.endLine ?? totalLines));
  if (endLine < startLine) {
    throw new CodexProError(`end_line (${endLine}) must be >= start_line (${startLine}).`);
  }
  const selected = allLines.slice(startLine - 1, endLine);
  const numbered = withLineNumbers(selected, startLine);
  if (hasRange && Buffer.byteLength(numbered, "utf8") > maxBytes) {
    throw new CodexProError(`Selected line range is too large. Limit: ${maxBytes} bytes.`);
  }
  const truncated = startLine > 1 || endLine < totalLines;
  return {
    path: resolved.relPath,
    text: numbered,
    startLine,
    endLine,
    totalLines,
    bytes: buffer.byteLength,
    sha256: sha256(text),
    truncated
  };
}

export async function writeTextFile(
  config: CodexProConfig,
  guard: PathGuard,
  workspace: Workspace,
  filePath: string,
  content: string,
  options: { createDirs?: boolean; overwrite?: boolean; expectedSha256?: string } = {}
): Promise<{ path: string; bytes: number; sha256: string; existed: boolean; diff: DiffResult }> {
  const resolved = guard.resolve(workspace, filePath, { forWrite: true });
  const contentBytes = Buffer.byteLength(content, "utf8");
  if (contentBytes > config.maxWriteBytes) {
    throw new CodexProError(`Write content is too large (${contentBytes} bytes). Limit: ${config.maxWriteBytes} bytes.`);
  }
  return withFileWriteLocks([resolved.absPath], async () => {
    guard.resolve(workspace, filePath, { forWrite: true });
    let oldText = "";
    let existed = false;
    try {
      await guard.assertTextFile(resolved.absPath, Math.max(config.maxWriteBytes, config.maxReadBytes));
      oldText = await fsp.readFile(resolved.absPath, "utf8");
      existed = true;
    } catch (error) {
      if (error instanceof CodexProError && error.message.startsWith("Not a file")) throw error;
      if (fs.existsSync(resolved.absPath)) throw error;
    }

    if (existed && options.overwrite === false) {
      throw new CodexProError(`File already exists and overwrite=false: ${resolved.relPath}`);
    }
    if (options.expectedSha256 && !existed) {
      throw new CodexProError(`File does not exist, so expected_sha256 cannot be verified: ${resolved.relPath}`);
    }
    if (existed) assertExpectedSha(options.expectedSha256, oldText, resolved.relPath);
    const newSecret = introducedSecretFindings(oldText, content)[0];
    if (newSecret) throw new CodexProError(`Secret-looking content is blocked: ${newSecret.category} introduced at ${resolved.relPath}:${newSecret.line}; write blocked. No secret value is exposed.`);
    if (options.createDirs) {
      await fsp.mkdir(path.dirname(resolved.absPath), { recursive: true });
    }

    const diff = makeUnifiedDiff(oldText, content, resolved.relPath);
    guard.resolve(workspace, filePath, { forWrite: true });
    await writeText(resolved.absPath, content, existed ? oldText : undefined, resolved.relPath, () => { guard.resolve(workspace, filePath, { forWrite: true }); });
    return { path: resolved.relPath, bytes: contentBytes, sha256: sha256(content), existed, diff };
  });
}

export async function editTextFile(
  config: CodexProConfig,
  guard: PathGuard,
  workspace: Workspace,
  filePath: string,
  oldText: string,
  newText: string,
  options: { replaceAll?: boolean; expectedReplacements?: number; expectedSha256?: string } = {}
): Promise<{ path: string; replacements: number; bytes: number; sha256: string; diff: DiffResult }> {
  if (!oldText) throw new CodexProError("old_text must not be empty.");
  const resolved = guard.resolve(workspace, filePath, { forWrite: true });
  return withFileWriteLocks([resolved.absPath], async () => {
    guard.resolve(workspace, filePath, { forWrite: true });
    await guard.assertTextFile(resolved.absPath, Math.max(config.maxWriteBytes, config.maxReadBytes));
    const before = await fsp.readFile(resolved.absPath, "utf8");
    assertExpectedSha(options.expectedSha256, before, resolved.relPath);
    const occurrences = before.split(oldText).length - 1;
    if (occurrences === 0) {
      throw new CodexProError(`old_text was not found in ${resolved.relPath}. Read the file and retry with an exact snippet.`);
    }

    let replacements: number;
    let after: string;
    if (options.replaceAll) {
      after = before.split(oldText).join(newText);
      replacements = occurrences;
    } else {
      if (occurrences !== 1) {
        throw new CodexProError(`old_text matched ${occurrences} times. Provide a more specific old_text or set replace_all=true.`);
      }
      after = before.replace(oldText, () => newText);
      replacements = 1;
    }

    if (typeof options.expectedReplacements === "number" && replacements !== options.expectedReplacements) {
      throw new CodexProError(`Expected ${options.expectedReplacements} replacements but would perform ${replacements}.`);
    }

    const afterBytes = Buffer.byteLength(after, "utf8");
    if (afterBytes > config.maxWriteBytes) {
      throw new CodexProError(`Edited file would be too large (${afterBytes} bytes). Limit: ${config.maxWriteBytes} bytes.`);
    }
    const newSecret = introducedSecretFindings(before, after)[0];
    if (newSecret) throw new CodexProError(`Secret-looking content is blocked: ${newSecret.category} introduced at ${resolved.relPath}:${newSecret.line}; edit blocked. No secret value is exposed.`);

    const diff = makeUnifiedDiff(before, after, resolved.relPath);
    guard.resolve(workspace, filePath, { forWrite: true });
    await writeText(resolved.absPath, after, before, resolved.relPath, () => { guard.resolve(workspace, filePath, { forWrite: true }); });
    return { path: resolved.relPath, replacements, bytes: afterBytes, sha256: sha256(after), diff };
  });
}

export async function ensureAiBridge(config: CodexProConfig, guard: PathGuard, workspace: Workspace): Promise<string[]> {
  const files: Record<string, string> = {
    "README.md": `# AI Bridge\n\nShared planning context for ChatGPT, other planning models, Codex, OpenCode, Pi, or another local implementation agent.\n\n- current-plan.md: plan produced by ChatGPT or another planning model for the implementation agent.\n- agent-status.md: generic implementation notes, touched files, test results, blockers, and review notes.\n- implementation-diff.patch: final review diff from the implementation agent when practical.\n- codex-status.md: legacy Codex-specific status file, kept for existing workflows.\n- decisions.md: architectural decisions that should remain stable.\n- open-questions.md: unresolved questions.\n- execution-log.jsonl: append-only generic agent handoff and execution events.\n- handoff-run-state.json: machine-readable run lifecycle (running/interrupting/completed/failed/timed_out/interrupted) written by execute-handoff/watch-handoff/loop-handoff and polled by the read-only wait_for_handoff tool; interrupting remains non-terminal until the child exits, and a stale in-flight receipt whose recorded parent and child PIDs are both gone is surfaced as orphaned and requires reconciliation before retry.\n- session-log.jsonl: append-only legacy session events.\n`,
    "current-plan.md": "# Current Plan\n\nNo plan written yet.\n",
    "agent-status.md": "# Agent Status\n\nNo implementation agent status written yet.\n",
    "implementation-diff.patch": "",
    "codex-status.md": "# Codex Status\n\nNo Codex status written yet.\n",
    "decisions.md": "# Decisions\n\n",
    "open-questions.md": "# Open Questions\n\n",
    "execution-log.jsonl": "",
    "session-log.jsonl": ""
  };
  const created: string[] = [];
  for (const [name, content] of Object.entries(files)) {
    const rel = `${config.contextDir}/${name}`;
    const resolved = guard.resolve(workspace, rel, { forWrite: true });
    if (!fs.existsSync(resolved.absPath)) {
      await fsp.mkdir(path.dirname(resolved.absPath), { recursive: true });
      try {
        await writeText(resolved.absPath, content, undefined, rel, () => { guard.resolve(workspace, rel, { forWrite: true }); });
        created.push(rel);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  }
  return created;
}
