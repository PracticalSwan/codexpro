import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { isGeneratedDiscoveryPath, type CodexProConfig } from "../config.js";
import { listFiles, textScanByteLimit } from "../fsOps.js";
import type { PathGuard, Workspace } from "../guard.js";
import { classifyFileRole, classifyLanguage, isEntrypoint, isGeneratedFile } from "./classify.js";
import type { InventoryFile, InventoryResult } from "./types.js";

type GitInventory = { kind: "git"; tracked: string[]; visible: string[] } | { kind: "non_git" | "unavailable" };
function gitVisibleFiles(config: CodexProConfig, workspace: Workspace, maxFiles: number): GitInventory {
  const maxBuffer = Math.max(1_000_000, Math.min(64_000_000, (maxFiles + 1) * 512));
  const run = (args: string[]) => spawnSync(config.gitExecutable ?? "git", args, {
    cwd: workspace.root,
    encoding: "utf8",
    maxBuffer, timeout: 5000, windowsHide: true,
    env: { ...process.env, NO_COLOR: "1" }
  });
  const visible = run(["ls-files", "-t", "-z", "--cached", "--others", "--exclude-standard"]);
  if (visible.error || visible.status !== 0) {
    return { kind: !visible.error && /not a git repository/i.test(String(visible.stderr ?? "")) ? "non_git" : "unavailable" };
  }
  const records = String(visible.stdout ?? "").split(String.fromCharCode(0)).filter(Boolean);
  if (records.some(record => record.length < 3 || record[1] !== " ")) return { kind: "unavailable" };
  return { kind: "git", tracked: records.filter(record => record[0] !== "?").map(record => record.slice(2)), visible: records.map(record => record.slice(2)) };
}

function candidatePriority(filePath: string, tracked: boolean): number {
  const role = classifyFileRole(filePath);
  const generated = isGeneratedFile(filePath) || role === "generated";
  if (generated) return tracked ? 4 : 5;
  if (tracked && ["source", "config", "infrastructure"].includes(role)) return 0;
  if (!tracked && ["source", "config", "infrastructure"].includes(role)) return 1;
  return tracked ? 2 : 3;
}

export async function inventoryWorkspace(config: CodexProConfig, guard: PathGuard, workspace: Workspace): Promise<InventoryResult> {
  const maxFiles = config.analysisLimits.maxInventoryFiles;
  const discovery = gitVisibleFiles(config, workspace, maxFiles);
  const gitFiles = discovery.kind === "git" ? discovery : undefined;
  let gitMarker = false;
  if (discovery.kind === "unavailable") {
    for (let dir = workspace.root; ; dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, ".git"))) { gitMarker = true; break; }
      if (path.dirname(dir) === dir) break;
    }
  }
  const tracked = gitFiles?.tracked ?? [];
  const trackedSet = new Set(tracked);
  const discoveryLimit = Math.min(100_000, maxFiles + Math.min(tracked.length, maxFiles) + 1);
  // In Git workspaces, include tracked files and only non-ignored untracked files.
  // Falling back to the guarded walker keeps non-Git workspaces inspectable.
  let unreadable = false;
  const discovered = gitFiles?.visible ?? (gitMarker ? [] : await listFiles(guard, workspace, { root: ".", includeHidden: true, maxFiles: discoveryLimit, onUnreadableDirectory: () => { unreadable = true; } }));
  const candidates = [...new Set([...tracked, ...discovered])].sort((a, b) => {
    const priority = candidatePriority(a, trackedSet.has(a)) - candidatePriority(b, trackedSet.has(b));
    return priority || a.localeCompare(b);
  });
  const candidateDiscoveryTruncated = gitFiles ? discovered.length > discoveryLimit : discovered.length >= discoveryLimit;
  const files: InventoryFile[] = [];
  let processedCandidates = 0;
  const identityByPath = new Map<string, string>();

  for (const candidate of candidates) {
    if (files.length >= maxFiles) break;
    processedCandidates += 1;
    if (isGeneratedDiscoveryPath(candidate)) continue;
    try {
      const resolved = guard.resolve(workspace, "./" + candidate);
      const stat = await fsp.stat(resolved.absPath, { bigint: true });
      if (!stat.isFile() || stat.size > BigInt(textScanByteLimit(config))) continue;
      await guard.assertTextFile(resolved.absPath, textScanByteLimit(config));
      const language = classifyLanguage(resolved.relPath);
      identityByPath.set(resolved.relPath, JSON.stringify([stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size, stat.nlink].map(String)));
      files.push({
        path: resolved.relPath,
        bytes: Number(stat.size),
        modifiedMs: Number(stat.mtimeNs) / 1_000_000,
        language,
        role: classifyFileRole(resolved.relPath, language),
        generated: isGeneratedFile(resolved.relPath),
        entrypoint: isEntrypoint(resolved.relPath)
      });
    } catch {
      // Blocked, escaping, unreadable, binary, and oversized files are absent by design.
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const truncated = candidateDiscoveryTruncated || processedCandidates < candidates.length || unreadable || discovery.kind === "unavailable";
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([discovery.kind, truncated, files.map(file => [file.path, identityByPath.get(file.path)])]))
    .digest("hex");
  const warnings = [
    ...(discovery.kind === "unavailable" ? [gitMarker ? "Git inventory failed; no filesystem fallback in a known Git worktree." : "Git inventory unavailable; guarded filesystem coverage is partial and ignore rules are not verified."] : []),
    ...(unreadable ? ["One or more directories were unreadable during discovery."] : []),
    ...(candidateDiscoveryTruncated || processedCandidates < candidates.length ? [`Inventory bounded at ${maxFiles} files; tracked source/config/infrastructure candidates are prioritized ahead of untracked and generated artifacts.`]
    : [])
  ];
  return {
    files,
    fingerprint,
    coverage: {
      inventoryFiles: files.length,
      analyzedFiles: 0,
      scannedBytes: 0,
      symbolCount: 0,
      relationshipCount: 0,
      truncated,
      warnings
    }
  };
}
