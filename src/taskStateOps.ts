import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import type { CodexProConfig } from "./config.js";
import { PathGuard, type Workspace } from "./guard.js";
import { captureSourceIdentity, captureBranchIdentity, type SourceIdentity } from "./sourceEvidence.js";
import { readTextFile } from "./fsOps.js";
import { hasSecretValue, redactSensitiveText } from "./redact.js";

export interface TaskSnapshotInput {
  goal: string;
  filesInspected: string[];
  verification: string[];
  decisions: string[];
  remainingWork: string[];
}
export interface TaskSnapshotIdentity {
  workspaceId: string;
  branch_sha256: string | null;
  source: SourceIdentity;
  policy_sha256: string;
  policyFingerprintVersion?: 2;
  files: { path: string; sha256: string }[];
  filesComplete: boolean;
}
export interface TaskSnapshot extends TaskSnapshotInput { schemaVersion: 1; id: string; createdAt: string; updatedAt: string; identity?: TaskSnapshotIdentity; }
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// Canonicalize all effective configuration fields and the effective policy document
// identity, including v2 tool rules. Do not hash credential values into persisted evidence.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([key,item]) => [key,canonical(item)]));
  return value;
}
export function taskPolicyFingerprint(config: CodexProConfig, policyDocumentSha?: string): string {
  const { authToken, bashSessionId, ...effective } = config;
  return digest(JSON.stringify(canonical({ version: 2, effective, authenticationConfigured: Boolean(authToken), bashSessionConfigured: Boolean(bashSessionId), policyDocumentSha: policyDocumentSha ?? null })));
}

// Captured by the server, never accepted as a caller-supplied proof.
export async function captureTaskIdentity(config: CodexProConfig, guard: PathGuard, workspace: Workspace, inspected: string[], policyDocumentSha?: string): Promise<TaskSnapshotIdentity> {
  const files: TaskSnapshotIdentity["files"] = [];
  let filesComplete = inspected.length <= 128;
  for (const file of [...new Set(inspected)].slice(0, 128)) {
    try {
      const read = await readTextFile(config, guard, workspace, file);
      files.push({ path: read.path, sha256: read.sha256 });
    } catch { filesComplete = false; }
  }
  return {
    workspaceId: workspace.id,
    branch_sha256: captureBranchIdentity(workspace.root, config.gitExecutable),
    source: captureSourceIdentity(workspace.root, config.gitExecutable),
    policy_sha256: taskPolicyFingerprint(config, policyDocumentSha),
    policyFingerprintVersion: 2,
    files, filesComplete
  };
}

export async function assessTaskFreshness(snapshot: TaskSnapshot, config: CodexProConfig, guard: PathGuard, workspace: Workspace, policyDocumentSha?: string): Promise<"fresh" | "stale" | "unknown"> {
  const previous = snapshot.identity;
  if (!previous) return "unknown";
  if (previous.workspaceId !== workspace.id) return "stale";
  const current = await captureTaskIdentity(config, guard, workspace, previous.files.map(file => file.path), policyDocumentSha);
  if (previous.policyFingerprintVersion === 2 && previous.policy_sha256 !== current.policy_sha256) return "stale";
  if (previous.branch_sha256 && current.branch_sha256 && previous.branch_sha256 !== current.branch_sha256) return "stale";
  for (const key of ["head_sha", "working_tree_sha256"] as const) {
    if (previous.source[key] && current.source[key] && previous.source[key] !== current.source[key]) return "stale";
  }
  for (const file of previous.files) {
    const now = current.files.find(item => item.path === file.path);
    if (!now || now.sha256 !== file.sha256) return "stale";
  }
  return previous.policyFingerprintVersion === 2 && previous.filesComplete && current.filesComplete && previous.source.complete && current.source.complete && previous.branch_sha256 && current.branch_sha256 ? "fresh" : "unknown";
}

const ALLOWED_KEYS = new Set(["goal","filesInspected","verification","decisions","remainingWork"]);
function cleanLine(value: unknown, max = 500): string { return redactSensitiveText(String(value ?? "")).replace(/[\r\n\0]+/g," ").trim().slice(0,max); }
function cleanList(value: unknown): string[] { return Array.isArray(value) ? value.slice(0,128).map((item) => cleanLine(item,1000)).filter(Boolean) : []; }

export class TaskStateStore {
  constructor(private readonly options: { baseDir: string; maxSnapshots?: number }) {}

  async save(input: TaskSnapshotInput, identity?: TaskSnapshotIdentity): Promise<TaskSnapshot> {
    for (const key of Object.keys(input as any)) if (!ALLOWED_KEYS.has(key)) throw new Error(`Unknown task snapshot field: ${key}`);
    const clean: TaskSnapshotInput = {
      goal: cleanLine(input.goal, 1000), filesInspected: cleanList(input.filesInspected), verification: cleanList(input.verification),
      decisions: cleanList(input.decisions), remainingWork: cleanList(input.remainingWork)
    };
    if (!clean.goal) throw new Error("Task snapshot goal is required.");
    if (hasSecretValue(JSON.stringify(clean))) throw new Error("Secret-looking task snapshot content is not allowed.");
    const now = new Date().toISOString();
    const snapshot: TaskSnapshot = { schemaVersion: 1, id: `task_${randomUUID()}`, createdAt: now, updatedAt: now, ...clean, ...(identity ? { identity } : {}) };
    await fsp.mkdir(this.options.baseDir, { recursive: true, mode: 0o700 });
    await fsp.writeFile(path.join(this.options.baseDir, `${snapshot.id}.json`), JSON.stringify(snapshot, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" });
    await this.prune();
    return snapshot;
  }

  async load(id: string): Promise<TaskSnapshot | null> {
    if (!/^task_[A-Za-z0-9-]{1,80}$/.test(id)) throw new Error(`Invalid task snapshot id: ${id}`);
    try {
      const file = path.join(this.options.baseDir, id + ".json");
      const stat = await fsp.lstat(file);
      if (!stat.isFile() || stat.size > 1_000_000) throw new Error("Invalid task snapshot file.");
      const value = JSON.parse(await fsp.readFile(file, "utf8")) as TaskSnapshot;
      if (value.schemaVersion !== 1 || value.id !== id || typeof value.goal !== "string" || ![value.filesInspected, value.verification, value.decisions, value.remainingWork].every(Array.isArray)) throw new Error("Invalid task snapshot schema or identity.");
      if (value.identity && (!value.identity.source || !Array.isArray(value.identity.files) || value.identity.files.length > 128 || !value.identity.files.every(file => typeof file.path === "string" && /^[a-f0-9]{64}$/.test(file.sha256)))) throw new Error("Invalid task source identity.");
      return value;
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  }

  private async prune(): Promise<void> {
    const max = Math.max(1, Math.min(this.options.maxSnapshots ?? 128, 2048));
    const entries = (await fsp.readdir(this.options.baseDir, { withFileTypes: true })).filter((e) => e.isFile() && /^task_.*\.json$/.test(e.name));
    if (entries.length <= max) return;
    const stats = await Promise.all(entries.map(async (entry) => ({ entry, stat: await fsp.stat(path.join(this.options.baseDir, entry.name)) })));
    stats.sort((a,b) => a.stat.mtimeMs - b.stat.mtimeMs);
    for (const item of stats.slice(0, stats.length-max)) await fsp.unlink(path.join(this.options.baseDir, item.entry.name));
  }
}