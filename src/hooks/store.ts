import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { HookConfig, HookCommand, HookEvent } from "./types.js";
import { loadConfig } from "../config.js";
import { PathGuard, WorkspaceManager, sameRegularFileSnapshot } from "../guard.js";
import { writeTextFile } from "../fsOps.js";

export const PROJECT_HOOK_FILE = ".codexpro-hooks.json";
export const MAX_HOOK_CONFIG_BYTES = 65_536;

const oneLine = z.string().trim().min(1).max(4096).refine((value) => !/[\0\r\n]/.test(value), "must be one line without NUL bytes");
const commandSchema = z.object({
  command: oneLine,
  args: z.array(z.string().max(4096).refine(value => !value.includes("\0"), "must not contain NUL bytes")).max(64).default([]),
  timeoutMs: z.number().int().min(100).max(30_000).optional()
}).strict();
const list = z.array(commandSchema).max(16).optional();
const schema = z.object({
  version: z.literal(1),
  hooks: z.object({
    session_start: list,
    before_tool: list,
    after_tool: list,
    task_end: list
  }).strict()
}).strict();

export interface LoadedHookConfig { path: string; bytes: Buffer; sha256: string; config: HookConfig; }

export async function readHookConfig(root: string): Promise<LoadedHookConfig | null> {
  const canonicalRoot = await fsp.realpath(root);
  const hookPath = path.join(canonicalRoot, PROJECT_HOOK_FILE);
  let stat: fs.BigIntStats;
  try { stat = await fsp.lstat(hookPath, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`${PROJECT_HOOK_FILE} must be a regular non-symlink file.`);
  if (stat.size > BigInt(MAX_HOOK_CONFIG_BYTES)) throw new Error(`${PROJECT_HOOK_FILE} exceeds ${MAX_HOOK_CONFIG_BYTES} bytes.`);
  const handle = await fsp.open(hookPath, "r");
  let bytes: Buffer;
  try {
    const opened = await handle.stat({ bigint: true });
    if (!sameRegularFileSnapshot(stat, opened) || opened.size > BigInt(MAX_HOOK_CONFIG_BYTES))
      throw new Error("Hook configuration changed during open.");
    const buffer = Buffer.alloc(MAX_HOOK_CONFIG_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const part = await handle.read(buffer, total, buffer.length - total, total);
      if (!part.bytesRead) break;
      total += part.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const final = await fsp.lstat(hookPath, { bigint: true });
    if (!sameRegularFileSnapshot(opened, after) || !sameRegularFileSnapshot(opened, final) || BigInt(total) !== opened.size)
      throw new Error("Hook configuration changed during read.");
    if (total > MAX_HOOK_CONFIG_BYTES) throw new Error("Hook configuration exceeds size limit.");
    bytes = buffer.subarray(0, total);
  } finally { await handle.close(); }
  let raw: unknown;
  try { raw = JSON.parse(bytes.toString("utf8")); } catch { throw new Error(`${PROJECT_HOOK_FILE} is not valid JSON.`); }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid ${PROJECT_HOOK_FILE}: ${parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return { path: hookPath, bytes, sha256: createHash("sha256").update(bytes).digest("hex"), config: parsed.data };
}

// Local operator CLI only. Editing configuration never grants trust.
export async function createProjectHookFile(root: string): Promise<LoadedHookConfig> {
  return saveProjectHooks(root, { version: 1, hooks: {} }, null);
}
export async function addProjectHook(root: string, event: HookEvent, command: HookCommand): Promise<LoadedHookConfig> {
  if (!["session_start", "before_tool", "after_tool", "task_end"].includes(event)) throw new Error("Unknown hook event.");
  const previous = await readHookConfig(root);
  const hooks = previous?.config.hooks ?? {};
  return saveProjectHooks(root, { version: 1, hooks: { ...hooks, [event]: [...(hooks[event] ?? []), command] } }, previous?.sha256 ?? null);
}
async function saveProjectHooks(root: string, candidate: HookConfig, expectedSha: string | null): Promise<LoadedHookConfig> {
  const value = schema.parse(candidate);
  const content = JSON.stringify(value, null, 2) + "\n";
  if (Buffer.byteLength(content) > MAX_HOOK_CONFIG_BYTES) throw new Error("Hook configuration exceeds size limit.");
  const config = loadConfig(["--root", root, "--allow-root", root, "--write", "workspace", "--bash", "off"]);
  const workspace = new WorkspaceManager(config).defaultWorkspace();
  await writeTextFile(config, new PathGuard(config), workspace, PROJECT_HOOK_FILE, content,
    { overwrite: expectedSha !== null, ...(expectedSha ? { expectedSha256: expectedSha } : {}) });
  const loaded = await readHookConfig(workspace.root);
  if (!loaded || loaded.sha256 !== createHash("sha256").update(content).digest("hex")) throw new Error("Hook configuration changed after save; review before retrying.");
  return loaded;
}
