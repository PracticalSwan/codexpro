import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { z } from "zod";
import type { CodexProConfig } from "./config.js";
import { CodexProError, PathGuard, type Workspace } from "./guard.js";
import { discoverTrustedChecks, selectTrustedChecks, type TrustedCheck } from "./checksOps.js";
import { runBash, makeRestrictedBashEnv } from "./bashOps.js";
import { gitRuntimeInfo } from "./gitOps.js";
import { parseTestOutput } from "./testResultOps.js";
import { hasSecretValue, introducedSecretFindings } from "./redact.js";
import type { SourceIdentity, VerificationSourceEvidence } from "./sourceEvidence.js";

export interface TestMutation { path: string; old_text: string; new_text: string; }
export interface ChallengeRequest { check_id?: string; confirm?: boolean; mutations?: TestMutation[]; timeout_ms?: number; session_id?: string; }
export const challengeRequestShape = {
  check_id: z.string().max(80).optional(),
  confirm: z.boolean().optional().describe("Explicitly authorize executing the selected trusted project test in disposable copies."),
  mutations: z.array(z.object({ path: z.string().min(1).max(512), old_text: z.string().min(1).max(16000), new_text: z.string().max(16000) })).min(1).max(4).optional(),
  timeout_ms: z.number().int().min(1000).max(30000).optional().describe("Per test run; default 10 seconds."),
  session_id: z.string().optional()
};
type PolicyCheck = (action: string, resource: string) => void;
type RunEvidence = { exit_code: number | null; duration_ms: number; passed: number; failed: number; skipped: number; termination: string; truncated: boolean; assertion_failure: boolean; invalid_execution: boolean };
const active = new Set<string>();
const MAX_FILES = 4000;
const MAX_FILE = 4_000_000;
const MAX_TOTAL = 64_000_000;
const MAX_VISITED_ENTRIES = 20_000;
const MAX_INVENTORY_MS = 20_000;
const testCommand = /(?:^|\s)(?:test(?::[\w-]+)?|pytest)(?:\s|$)/i;
function fail(message: string): never { throw new CodexProError("Counterfactual Test Lab: " + message); }
function comparable(value: string): string { const resolved = path.resolve(value); return process.platform === "win32" ? resolved.toLowerCase() : resolved; }
function safeRelative(value: string): string {
  const normalized = value.replace(/\\/g, "/");
  if (!normalized || path.posix.isAbsolute(normalized) || path.win32.isAbsolute(value) || normalized.includes(":") || normalized.split("/").some(p => !p || p === "." || p === "..")) fail("use a normalized workspace-relative source path.");
  return normalized;
}
function sourcePath(value: string): string {
  const rel = safeRelative(value);
  if (!/\.(?:[cm]?[jt]sx?|py|go|rs|java|cs|swift|rb|php|c|cpp|h|hpp)$/i.test(rel) ||
      /(?:^|\/)(?:tests?|__tests__|specs?|fixtures?|\.ai-bridge|\.github)(?:\/|$)|(?:^|[._-])(?:test|spec|config|setup|conftest)(?:[._-]|$)/i.test(rel)) {
    fail("mutations must target source code, not test, fixture, script or configuration files.");
  }
  return rel;
}
function git(config: CodexProConfig, workspace: Workspace, args: string[], input?: string, allowNoMatches = false): string {
  const runtime = gitRuntimeInfo(config);
  if (!runtime.available) fail("Git is required for a bounded source snapshot.");
  const r = spawnSync(runtime.executable ?? "git", args, { cwd: workspace.root, encoding: "utf8", windowsHide: true, timeout: 5000, maxBuffer: 2_000_000, input, env: makeRestrictedBashEnv({ ...config, inheritEnv: false }) });
  if (r.error || (r.status !== 0 && !(allowNoMatches && r.status === 1))) fail("Git inventory failed or exceeded its bounds.");
  return String(r.stdout ?? "");
}
function excluded(guard: PathGuard, workspace: Workspace, rel: string): boolean {
  return guard.isBlockedRelativePath(rel, workspace) ||
    /(?:^|\/)(?:\.ai-bridge|\.ssh|\.aws|\.git|node_modules|\.venv|venv|\.npmrc|\.netrc|\.pypirc|\.gitconfig)(?:\/|$)/i.test(rel);
}
function splitGitPaths(output: string): string[] {
  return output.split("\0").filter(Boolean).map(safeRelative);
}

// Git for Windows can descend an untracked directory junction when enumerating
// --others. Enumerate tracked entries from the index, then prune a guarded
// breadth-first filesystem walk using Git's own ignore rules. No external
// junction or symlink is traversed, including nested repository boundaries.
async function snapshotInventory(config: CodexProConfig, guard: PathGuard, workspace: Workspace) {
  const tracked = new Set(splitGitPaths(git(config, workspace, ["ls-files", "-z", "--cached"])));
  if (tracked.size > MAX_FILES) fail("repository inventory exceeds 4000 files; use a smaller repository.");
  const candidates = new Set(tracked);
  let omitted = 0, visited = 0;
  const deadline = Date.now() + MAX_INVENTORY_MS;
  let directories = [""];
  while (directories.length) {
    const entries: { rel: string; directory: boolean }[] = [];
    for (const dir of directories) {
      if (Date.now() > deadline) fail("safe repository inventory exceeded its time limit.");
      let absolute = workspace.root;
      if (dir) {
        absolute = guard.resolve(workspace, dir).absPath;
        const stat = await fsp.lstat(absolute);
        if (!stat.isDirectory() || stat.isSymbolicLink() || comparable(await fsp.realpath(absolute)) !== comparable(absolute)) {
          omitted++;
          continue;
        }
      }
      const children = await fsp.readdir(absolute, { withFileTypes: true });
      visited += children.length;
      if (visited > MAX_VISITED_ENTRIES) fail("safe repository inventory exceeded its entry limit; use a smaller repository.");
      // An independent repository or submodule is not part of this untracked tree.
      if (dir && children.some(child => child.name === ".git")) { omitted++; continue; }
      for (const child of children) {
        const rel = safeRelative(dir ? dir + "/" + child.name : child.name);
        if (child.name === ".git") continue;
        if (excluded(guard, workspace, rel)) { if (!tracked.has(rel)) omitted++; continue; }
        // A tracked directory is a gitlink or a replaced tracked file. Do not descend.
        if (child.isDirectory() && tracked.has(rel)) continue;
        if (child.isSymbolicLink() || (!child.isFile() && !child.isDirectory())) {
          if (!tracked.has(rel)) omitted++;
          continue;
        }
        if (child.isDirectory()) {
          try {
            const resolved = guard.resolve(workspace, rel);
            if (comparable(await fsp.realpath(resolved.absPath)) !== comparable(resolved.absPath)) {
              if (!tracked.has(rel)) omitted++;
              continue;
            }
          } catch { if (!tracked.has(rel)) omitted++; continue; }
        }
        entries.push({ rel, directory: child.isDirectory() });
      }
    }
    // --no-index keeps ignore decisions independent of tracked membership.
    // The tracked set above still includes force-tracked ignored files.
    const ignored = new Set<string>();
    for (let i = 0; i < entries.length; i += 512) {
      if (Date.now() > deadline) fail("safe repository inventory exceeded its time limit.");
      const batch = entries.slice(i, i + 512);
      const input = batch.map(entry => entry.rel + (entry.directory ? "/" : "") + "\0").join("");
      for (const value of git(config, workspace, ["check-ignore", "--no-index", "-z", "--stdin"], input, true).split("\0").filter(Boolean)) {
        ignored.add(value.replace(/\/$/, ""));
      }
    }
    directories = [];
    for (const entry of entries) {
      if (ignored.has(entry.rel)) continue;
      if (entry.directory) directories.push(entry.rel);
      else candidates.add(entry.rel);
      if (candidates.size > MAX_FILES) fail("repository inventory exceeds 4000 files; use a smaller repository.");
    }
  }
  if (candidates.size > MAX_FILES) fail("repository inventory exceeds 4000 files; use a smaller repository.");
  return { candidates: [...candidates].sort(), omitted };
}
async function boundedRead(file: string, max: number): Promise<Buffer | undefined> {
  const handle = await fsp.open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) return undefined;
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) fail("a source file changed while copying; retry after edits settle.");
    return buffer.subarray(0, offset);
  } finally { await handle.close(); }
}
async function snapshot(config: CodexProConfig, guard: PathGuard, workspace: Workspace, dest: string | undefined, policy: PolicyCheck) {
  const top = git(config, workspace, ["rev-parse", "--show-toplevel"]).trim();
  if (comparable(await fsp.realpath(top)) !== comparable(await fsp.realpath(workspace.root))) fail("open the Git repository root, not a nested workspace.");
  const head = git(config, workspace, ["rev-parse", "--verify", "--quiet", "HEAD"], undefined, true).trim();
  const inventory = await snapshotInventory(config, guard, workspace);
  const candidates = inventory.candidates;
  const files = new Set<string>();
  const digest = createHash("sha256");
  let bytes = 0, omitted = inventory.omitted;
  for (const candidate of candidates) {
    const rel = safeRelative(candidate);
    if (excluded(guard, workspace, rel)) { omitted++; continue; }
    let resolved: ReturnType<PathGuard["resolve"]>;
    try { resolved = guard.resolve(workspace, rel); policy("read", rel); }
    catch { omitted++; continue; }
    let stat;
    try { stat = await fsp.lstat(resolved.absPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { omitted++; continue; } throw error; }
    if (!stat.isFile() || stat.isSymbolicLink() || comparable(await fsp.realpath(resolved.absPath)) !== comparable(resolved.absPath)) { omitted++; continue; }
    const data = await boundedRead(resolved.absPath, Math.min(MAX_FILE, config.maxReadBytes, MAX_TOTAL - bytes));
    if (!data) {
      if (stat.size > MAX_TOTAL - bytes) fail("snapshot exceeds the 64 MB total byte limit.");
      omitted++; continue;
    }
    if (hasSecretValue(data.toString("utf8"))) { omitted++; continue; }
    if (dest) {
      const target = path.join(dest, ...rel.split("/"));
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, data, { flag: "wx", mode: stat.mode & 0o777 });
    }
    bytes += data.length;
    files.add(rel);
    digest.update(rel).update("\0").update(String(stat.mode & 0o777)).update("\0").update(createHash("sha256").update(data).digest()).update("\0");
  }
  const sha256 = digest.digest("hex");
  const identity: SourceIdentity = { head_sha: /^[a-f0-9]{40}$/i.test(head) ? head : null, working_tree_sha256: sha256, complete: omitted === 0 && Boolean(head) };
  return { files, bytes, omitted, sha256, identity };
}
function compareSnapshots(before: SourceIdentity, after: SourceIdentity): VerificationSourceEvidence {
  const same = before.head_sha === after.head_sha && before.working_tree_sha256 === after.working_tree_sha256;
  const complete = before.complete && after.complete;
  return { before, after, changed_during_run: !same, current_matches: complete ? same : null,
    ...(!same ? { warning: "Eligible source changed during the experiment; results may be stale." }
      : !complete ? { warning: "Eligible snapshot contents are unchanged; omitted paths or missing Git HEAD are not covered." } : {}) };
}
function classify(result: Awaited<ReturnType<typeof runBash>>, check: TrustedCheck): RunEvidence {
  const parsed = parseTestOutput(check.framework, result.stdout, result.stderr, 16_000);
  const text = result.stdout + "\n" + result.stderr;
  return {
    exit_code: result.exitCode, duration_ms: result.durationMs,
    passed: parsed.passed, failed: parsed.failed, skipped: parsed.skipped,
    termination: result.terminationReason, truncated: result.truncated || parsed.truncated,
    assertion_failure: /\b(?:AssertionError|ERR_ASSERTION|assertion failed|assertionerror)\b|(?:^|\n)E\s+assert\b/im.test(text),
    invalid_execution: /\b(?:SyntaxError|IndentationError|ModuleNotFoundError|ImportError|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|command not found|cannot find module|could not compile|compilation failed|no tests ran|no tests found/i.test(text)
  };
}
function completed(evidence: RunEvidence): boolean { return evidence.termination === "normal" && !evidence.truncated && !evidence.invalid_execution; }
function sameTests(before: RunEvidence, after: RunEvidence): boolean {
  return before.passed + before.failed + before.skipped === after.passed + after.failed + after.skipped && before.skipped === after.skipped;
}
async function remove(root: string): Promise<void> { await fsp.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); }

export async function challengeTests(config: CodexProConfig, guard: PathGuard, workspace: Workspace, request: ChallengeRequest, policy: PolicyCheck) {
  if (config.toolMode !== "full" || config.writeMode !== "workspace" || config.bashMode === "off" || config.connectionTest || config.executionBackend !== "host") fail("requires Full mode, workspace writes and host Bash access.");
  // Discovery must not inspect a manifest denied by the workspace's read rules.
  for (const manifest of ["package.json", "go.mod", "Cargo.toml", "Package.swift", "pyproject.toml", "pom.xml"]) {
    let exists = false;
    try { exists = (await fsp.stat(guard.resolve(workspace, manifest).absPath)).isFile(); } catch {}
    if (exists) policy("read", manifest);
  }
  const checks = (await discoverTrustedChecks(config, guard, workspace)).filter(check => {
    if (!testCommand.test(check.command)) return false;
    try { policy("read", check.source); policy("bash", check.command); return true; } catch { return false; }
  });
  if (!request.check_id && !request.mutations?.length) return { mode: "discover", checks, note: "Choose a discovered check, supply 1–4 exact source replacements, and set confirm=true to execute trusted project tests in disposable copies." };
  if (request.confirm !== true) fail("explicit confirm=true is required to execute project tests.");
  if (!request.check_id || !request.mutations?.length || request.mutations.length > 4) fail("choose one discovered test check and 1–4 mutations.");
  const check = selectTrustedChecks(checks, [request.check_id])[0];
  policy("read", check.source);
  policy("bash", check.command);
  const mutations = request.mutations.map(m => {
    const rel = sourcePath(m.path);
    guard.resolve(workspace, rel);
    policy("read", rel);
    policy("edit", rel);
    if (!m.old_text || m.old_text.length > 16_000 || m.new_text.length > 16_000 || hasSecretValue(m.new_text)) fail("provide bounded exact text without introduced credentials.");
    return { ...m, path: rel };
  });
  const key = comparable(workspace.root);
  if (active.has(key) || active.size >= 2) fail("another experiment is running; retry after it completes.");
  active.add(key);
  let scratch: string | undefined;
  try {
    scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "codexpro-test-lab-"));
    scratch = await fsp.realpath(scratch);
    const base = path.join(scratch, "source");
    await fsp.mkdir(base);
    const copied = await snapshot(config, guard, workspace, base, policy);
    const copiedSource = compareSnapshots(copied.identity, (await snapshot(config, guard, workspace, undefined, policy)).identity);
    if (copiedSource.changed_during_run === true) fail("source changed while the snapshot was being created; retry after edits settle.");
    if (!copied.files.has(check.source)) fail("the selected check manifest was not included in the safe snapshot.");
    if (mutations.some(m => !copied.files.has(m.path))) fail("a mutation target was absent, blocked, linked, oversized or excluded from the snapshot.");
    const timeoutMs = Math.max(1000, Math.min(request.timeout_ms ?? 10_000, 30_000, config.maxBashTimeoutMs));
    async function run(label: string, mutation?: { path: string; content: string }) {
      const runRoot = path.join(scratch!, label);
      await fsp.cp(base, runRoot, { recursive: true, errorOnExist: true, force: false });
      try {
        if (mutation) await fsp.writeFile(path.join(runRoot, ...mutation.path.split("/")), mutation.content, "utf8");
        const isolated = { id: workspace.id, root: runRoot, openedAt: workspace.openedAt };
        const isolatedConfig = { ...config, defaultRoot: runRoot, allowedRoots: [runRoot], inheritEnv: false };
        const isolatedGuard = new PathGuard(isolatedConfig);
        const isolatedChecks = await discoverTrustedChecks(isolatedConfig, isolatedGuard, isolated);
        if (!isolatedChecks.some(c => c.id === check.id && c.command === check.command)) fail("test command differs in the disposable snapshot.");
        return classify(await runBash(isolatedConfig, isolatedGuard, isolated, check.command, { timeoutMs, sessionId: request.session_id }), check);
      } finally { await remove(runRoot); }
    }
    const baselineEvidence = await run("baseline");
    const baselinePassed = completed(baselineEvidence) && baselineEvidence.exit_code === 0 && baselineEvidence.passed > 0 && baselineEvidence.failed === 0;
    const baseline = { status: baselinePassed ? "passed" : "inconclusive", ...baselineEvidence };
    const results: Array<{ path: string; line?: number; status: string; reason: string; evidence?: RunEvidence }> = [];
    for (let i = 0; i < mutations.length; i++) {
      const mutation = mutations[i];
      if (!baselinePassed) { results.push({ path: mutation.path, status: "not_run", reason: "A passing, recognized baseline is required." }); continue; }
      const bytes = await boundedRead(path.join(base, ...mutation.path.split("/")), MAX_FILE);
      if (!bytes) { results.push({ path: mutation.path, status: "invalid", reason: "Source exceeds the mutation limit." }); continue; }
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
      catch { results.push({ path: mutation.path, status: "invalid", reason: "Mutation requires UTF-8 source." }); continue; }
      const offset = text.indexOf(mutation.old_text);
      if (offset < 0 || text.indexOf(mutation.old_text, offset + 1) >= 0 || mutation.old_text === mutation.new_text || text.includes("\0")) {
        results.push({ path: mutation.path, status: "invalid", reason: "Old text must match exactly once and differ from new text." }); continue;
      }
      const modified = text.slice(0, offset) + mutation.new_text + text.slice(offset + mutation.old_text.length);
      if (introducedSecretFindings(text, modified).length || Buffer.byteLength(modified) > Math.min(MAX_FILE, config.maxWriteBytes)) {
        results.push({ path: mutation.path, status: "invalid", reason: "Replacement exceeds safety limits or introduces credentials." }); continue;
      }
      const line = text.slice(0, offset).split("\n").length;
      const evidence = await run("variant-" + i, { path: mutation.path, content: modified });
      let status = "inconclusive", reason = "The test result did not establish a comparable assertion outcome.";
      if (evidence.invalid_execution) { status = "invalid"; reason = "Syntax, dependency, compilation or test-discovery failure."; }
      else if (completed(evidence) && sameTests(baselineEvidence, evidence)) {
        if (evidence.exit_code === 0 && evidence.failed === 0 && evidence.passed > 0) { status = "survived"; reason = "Comparable tests passed despite the replacement; inspect for equivalent behavior or a coverage gap."; }
        else if (evidence.exit_code !== 0 && evidence.failed > 0 && evidence.assertion_failure) { status = "detected"; reason = "Comparable test execution reported an assertion failure."; }
      }
      results.push({ path: mutation.path, line, status, reason, evidence });
    }
    return {
      mode: "experiment", check: { id: check.id, command: check.command }, baseline, mutations: results,
      snapshot: { files: copied.files.size, bytes: copied.bytes, omitted: copied.omitted, sha256: copied.sha256 },
      source_evidence: compareSnapshots(copied.identity, (await snapshot(config, guard, workspace, undefined, policy)).identity),
      note: "Results are evidence for selected tests, not proof of correctness. Host execution is not an OS sandbox; no dependencies were installed or shared."
    };
  } finally {
    try { if (scratch) await remove(scratch); } finally { active.delete(key); }
  }
}
