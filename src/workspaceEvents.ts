import fsp from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import type { CodexProConfig } from "./config.js";
import type { PathGuard, Workspace } from "./guard.js";
import { listFiles } from "./fsOps.js";
import { captureBranchIdentity } from "./sourceEvidence.js";
import { taskPolicyFingerprint } from "./taskStateOps.js";

export type WorkspaceEventKind = "create" | "edit" | "delete" | "rename";
export interface WorkspaceEvent { kind: WorkspaceEventKind; path: string; fromPath?: string; }
export interface WorkspaceEventPage { cursor: string; events: WorkspaceEvent[]; truncated: boolean; coverage: { scannedFiles: number; inventoryComplete: boolean; metadataOnlyFiles: number; skippedFiles: number }; rebaselineRequired: boolean; }
interface FileStamp { path: string; size: number; mtimeMs: number; signature: string; metadataOnly: boolean; fileIdentity: string | null; }
interface EventSnapshot { scopeFingerprint: string; files: Map<string, FileStamp>; inventoryComplete: boolean; metadataOnlyFiles: number; skippedFiles: number; }

export class WorkspaceEventTracker {
  private readonly snapshots = new Map<string, EventSnapshot>();
  private readonly order: string[] = [];
  private readonly maxFiles: number;
  private readonly currentConfig: () => CodexProConfig;
  constructor(private readonly config: CodexProConfig, private readonly guard: PathGuard, private readonly workspace: Workspace, options: { maxFiles?: number; currentConfig?: () => CodexProConfig } = {}) {
    this.maxFiles = Math.max(1, Math.min(options.maxFiles ?? 2000, 20_000));
    this.currentConfig = options.currentConfig ?? (() => config);
  }

  async page(cursor?: string, scope?: { config: CodexProConfig; guard: PathGuard; policyDocumentSha?: string }): Promise<WorkspaceEventPage> {
    // The tracker is shared across HTTP sessions; use the calling session's
    // effective guard, never a previous session's cached policy.
    const guard = scope?.guard ?? this.guard;
    const config = scope ? () => scope.config : this.currentConfig;
    const current = await this.snapshot(guard, config, scope?.policyDocumentSha);
    let events: WorkspaceEvent[] = [];
    let incomplete = !current.inventoryComplete || current.metadataOnlyFiles > 0;
    if (cursor) {
      const previous = this.snapshots.get(cursor);
      if (!previous) throw new Error(`Unknown or expired workspace event cursor: ${cursor}`);
      incomplete ||= !previous.inventoryComplete || previous.metadataOnlyFiles > 0;
      if (previous.scopeFingerprint !== current.scopeFingerprint) incomplete = true;
      else events = this.diff(previous.files, current.files, previous.inventoryComplete && current.inventoryComplete);
      const visible = events.filter(event => !guard.isBlockedRelativePath(event.path, this.workspace) && (!event.fromPath || !guard.isBlockedRelativePath(event.fromPath, this.workspace)));
      incomplete ||= visible.length !== events.length;
      events = visible;
    }
    const next = `evt_${randomUUID()}`;
    this.snapshots.set(next, current);
    this.order.push(next);
    while (this.order.length > 16) this.snapshots.delete(this.order.shift()!);
    return { cursor: next, events: events.slice(0, 512), truncated: incomplete || events.length > 512, coverage: { scannedFiles: current.files.size, inventoryComplete: current.inventoryComplete, metadataOnlyFiles: current.metadataOnlyFiles, skippedFiles: current.skippedFiles }, rebaselineRequired: incomplete || events.length > 512 };
  }

  private scopeFingerprint(config: CodexProConfig, policyDocumentSha?: string): string {
    return createHash("sha256").update(JSON.stringify([this.workspace.id, taskPolicyFingerprint(config, policyDocumentSha), captureBranchIdentity(this.workspace.root, config.gitExecutable)])).digest("hex");
  }

  private async snapshot(guard: PathGuard, currentConfig: () => CodexProConfig, policyDocumentSha?: string): Promise<EventSnapshot> {
    const scopeFingerprint = this.scopeFingerprint(currentConfig(), policyDocumentSha);
    let unreadable = false, skippedFiles = 0, metadataOnlyFiles = 0;
    const files = await listFiles(guard, this.workspace, { includeHidden: true, maxFiles: this.maxFiles + 1, onUnreadableDirectory: () => { unreadable = true; } });
    const out = new Map<string, FileStamp>();
    for (const rel of files.slice(0, this.maxFiles)) {
      try {
        const resolved = guard.resolve(this.workspace, rel);
        const stat = await fsp.stat(resolved.absPath);
        if (!stat.isFile()) throw new Error("File changed during event scan.");
        const metadataOnly = stat.size > 1_000_000;
        let sample: Buffer;
        if (metadataOnly) sample = Buffer.from(String(stat.size) + ":" + stat.mtimeMs);
        else {
          const handle = await fsp.open(resolved.absPath, "r");
          try {
            const opened = await handle.stat();
            if (!opened.isFile() || opened.size !== stat.size || opened.ino !== stat.ino || opened.dev !== stat.dev) throw new Error("File changed during event scan.");
            const buffer = Buffer.alloc(opened.size + 1);
            let offset = 0;
            while (offset < buffer.length) {
              const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
              if (!bytesRead) break;
              offset += bytesRead;
            }
            const after = await handle.stat();
            if (offset !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) throw new Error("File changed during event scan.");
            sample = buffer.subarray(0, offset);
          } finally { await handle.close(); }
        }
        const current = await fsp.stat(guard.resolve(this.workspace, rel).absPath);
        if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size || current.mtimeMs !== stat.mtimeMs || current.ctimeMs !== stat.ctimeMs) throw new Error("File changed during event scan.");
        const signature = createHash("sha256").update(sample).digest("hex");
        const fileIdentity = Number.isSafeInteger(stat.ino) && stat.ino > 0 && stat.nlink === 1 ? String(stat.dev) + ":" + String(stat.ino) : null;
        out.set(rel, { path: rel, size: stat.size, mtimeMs: stat.mtimeMs, signature, metadataOnly, fileIdentity });
        if (metadataOnly) metadataOnlyFiles++;
      } catch { skippedFiles++; }
    }
    return { scopeFingerprint, files: out, inventoryComplete: !unreadable && files.length <= this.maxFiles && skippedFiles === 0 && scopeFingerprint === this.scopeFingerprint(currentConfig(), policyDocumentSha), metadataOnlyFiles, skippedFiles };
  }

  private diff(previous: Map<string, FileStamp>, current: Map<string, FileStamp>, inventoryComplete: boolean): WorkspaceEvent[] {
    const events: WorkspaceEvent[] = [];
    const deleted = inventoryComplete ? [...previous.values()].filter((old) => !current.has(old.path)) : [];
    const created = inventoryComplete ? [...current.values()].filter((now) => !previous.has(now.path)) : [];
    const usedCreated = new Set<string>();
    const groupBySignature = (files: Iterable<FileStamp>) => {
      const groups = new Map<string, FileStamp[]>();
      for (const file of files) {
        if (file.metadataOnly) continue;
        const group = groups.get(file.signature);
        if (group) group.push(file);
        else groups.set(file.signature, [file]);
      }
      return groups;
    };
    const oldGroups = groupBySignature(previous.values());
    const newGroups = groupBySignature(current.values());
    for (const old of deleted) {
      const oldGroup = oldGroups.get(old.signature);
      const newGroup = newGroups.get(old.signature);
      const candidate = !old.metadataOnly && oldGroup?.length === 1 && newGroup?.length === 1 ? newGroup[0] : undefined;
      const renamed = candidate && old.fileIdentity && old.fileIdentity === candidate.fileIdentity && !previous.has(candidate.path) ? candidate : undefined;
      if (renamed) { usedCreated.add(renamed.path); events.push({ kind: "rename", path: renamed.path, fromPath: old.path }); }
      else events.push({ kind: "delete", path: old.path });
    }
    for (const now of created) if (!usedCreated.has(now.path)) events.push({ kind: "create", path: now.path });
    for (const [rel, now] of current) {
      const old = previous.get(rel);
      if (old && old.signature !== now.signature) events.push({ kind: "edit", path: rel });
    }
    return events.sort((a,b) => a.path.localeCompare(b.path));
  }
}
