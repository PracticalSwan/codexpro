import { createHash } from "node:crypto";
import type { CodexProConfig } from "./config.js";
import type { PathGuard, Workspace } from "./guard.js";
import { readTextFile } from "./fsOps.js";
import { searchWorkspace } from "./searchOps.js";
import { gitRecentCommits, gitStatus } from "./gitOps.js";
import { instructionsForPath } from "./instructionOps.js";
import { redactSensitiveText } from "./redact.js";
import { inspectWorkspace } from "./analysis/index.js";
import { rankContextWithDependencies } from "./analysis/rank.js";
import { ContextCache } from "./contextCache.js";
import { rankContextCandidates, type ContextStrategy, type ContextItemKind } from "./contextRanking.js";
import { contextEvidenceFromProviders } from "./analysis/providers.js";
import { taskPolicyFingerprint } from "./taskStateOps.js";

function utf8Prefix(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;
  let bytes = 0, end = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char, "utf8");
    if (bytes + size > maxBytes) break;
    bytes += size; end += char.length;
  }
  return value.slice(0, end);
}

// targetTokens is an approximate evidence-body byte ceiling, not an exact tokenizer.
export function contextByteBudget(config: CodexProConfig, maxBytes?: number, targetTokens?: number): number {
  const hard = Math.max(1, Math.min(Math.max(1000, maxBytes ?? config.maxReadBytes), config.maxReadBytes * 4));
  return targetTokens === undefined ? hard : Math.min(hard, Math.max(1, Math.floor(targetTokens)) * 4);
}

export async function cachedContextMatches(config: CodexProConfig, guard: PathGuard, workspace: Workspace, cached: GatheredContextV2): Promise<boolean> {
  // Metadata alone is not proof of selected source identity.
  for (const item of cached.selectedItems) {
    if (item.kind === "instructions" || item.kind === "git") continue;
    if (!item.sha256) return false;
    try {
      const current = await readTextFile(config, guard, workspace, item.path);
      if (current.sha256 !== item.sha256) return false;
    } catch { return false; }
  }
  return true;
}

export async function readMany(request: {
  config: CodexProConfig; guard: PathGuard; workspace: Workspace;
  items: Array<{ path: string; startLine?: number; endLine?: number }>;
  maxTotalBytes?: number;
}) {
  const maxTotalBytes = Math.max(1, Math.min(request.maxTotalBytes ?? request.config.maxReadBytes, request.config.maxReadBytes * 4));
  let remaining = maxTotalBytes;
  let truncated = request.items.length > 64;
  const items: any[] = [];
  for (const item of request.items.slice(0, 64)) {
    if (remaining <= 0) { truncated = true; items.push({ ok: false, path: item.path, error: "aggregate byte budget exhausted" }); continue; }
    try {
      const read = await readTextFile(request.config, request.guard, request.workspace, item.path, { startLine: item.startLine, endLine: item.endLine, maxBytes: request.config.maxReadBytes });
      // Keep only whole numbered lines; never claim undelivered line ranges.
      const redacted = redactSensitiveText(read.text);
      let text = utf8Prefix(redacted, remaining);
      if (text.length < redacted.length) {
        const last = text.lastIndexOf("\n");
        text = last < 0 ? "" : text.slice(0, last);
      }
      if (!text && read.text) {
        truncated = true;
        items.push({ ok: false, path: item.path, error: "aggregate byte budget cannot fit the next source line" });
        continue;
      }
      remaining -= Buffer.byteLength(text, "utf8");
      const partial = text !== redacted;
      const endLine = partial ? read.startLine + text.split("\n").length - 1 : read.endLine;
      truncated ||= partial;
      items.push({ ok: true, ...read, text, endLine, truncated: read.truncated || partial, requestedRangeComplete: !partial });
    } catch (error) {
      items.push({ ok: false, path: item.path, error: redactSensitiveText(error instanceof Error ? error.message : String(error)).slice(0, 480) });
    }
  }
  return { items, totalBytes: maxTotalBytes - remaining, truncated, complete: !truncated && items.length === request.items.length && items.every(item => item.ok) };
}
export async function searchMany(request: {
  config: CodexProConfig; guard: PathGuard; workspace: Workspace;
  items: Array<{ query: string; root?: string; regex?: boolean; glob?: string }>;
  maxTotalResults?: number; maxTotalBytes?: number;
}) {
  const resultBudget = Math.max(1, Math.min(request.maxTotalResults ?? request.config.maxSearchResults, request.config.maxSearchResults * 4));
  const byteBudget = Math.max(1, Math.min(request.maxTotalBytes ?? request.config.maxOutputBytes, request.config.maxOutputBytes * 4));
  let resultsLeft = resultBudget, bytesLeft = byteBudget, totalResults = 0;
  let truncated = request.items.length > 32;
  const items: any[] = [];
  for (const item of request.items.slice(0, 32)) {
    if (resultsLeft <= 0 || bytesLeft <= 0) { truncated = true; items.push({ ok: false, query: item.query, error: "aggregate search budget exhausted" }); continue; }
    try {
      const result = await searchWorkspace(request.config, request.guard, request.workspace, {
        query: item.query, root: item.root, regex: item.regex, glob: item.glob,
        maxResults: Math.min(resultsLeft, request.config.maxSearchResults), includeHidden: false
      });
      const matches: typeof result.matches = [];
      const lines: string[] = [];
      // Canonical matches and legacy display contain exactly the same evidence.
      for (const match of result.matches.slice(0, resultsLeft)) {
        const line = match.path + ":" + match.line + ": " + match.text;
        const size = Buffer.byteLength(JSON.stringify(match), "utf8") + Buffer.byteLength(line, "utf8") + (lines.length ? 1 : 0);
        if (size > bytesLeft) break;
        matches.push(match);
        lines.push(line);
        bytesLeft -= size;
      }
      const partial = result.truncated || matches.length < result.matches.length;
      const text = lines.length ? lines.join(String.fromCharCode(10)) : utf8Prefix(partial ? "No complete match fits; narrow the search or increase the budget." : "No matches.", bytesLeft);
      if (!lines.length) bytesLeft -= Buffer.byteLength(text, "utf8");
      resultsLeft -= matches.length;
      totalResults += matches.length;
      truncated ||= partial;
      items.push({ ok: true, query: item.query, text, matches, truncated: partial, used: result.used });
    } catch (error) {
      items.push({ ok: false, query: item.query, error: redactSensitiveText(error instanceof Error ? error.message : String(error)).slice(0, 480) });
    }
  }
  return { items, totalResults, totalBytes: byteBudget - bytesLeft, truncated, complete: !truncated && items.length === request.items.length && items.every(item => item.ok) };
}

export interface GatheredContextSection { kind: ContextItemKind | "commits"; source: string; text: string; }
export interface RankedContextItem { path: string; kind: ContextItemKind; score: number; reasons: string[]; bytes: number; sha256?: string; }
export interface GatheredContextV2 {
  targetPath: string;
  strategy: ContextStrategy;
  sections: GatheredContextSection[];
  selectedItems: RankedContextItem[];
  text: string;
  bytes: number;
  truncated: boolean;
  omittedCandidates: number;
  effectiveMaxBytes: number;
  deliveredTextBytes: number;
  instructionsComplete: boolean;
  requiredInstructionSources: string[];
  partialSections: string[];
  estimatedTokens: number;
  targetTokens?: number;
  cache: { hit: boolean; key: string; fingerprint: string };
  warnings?: string[];
}

export interface ContextRequestV2 {
  config: CodexProConfig; guard: PathGuard; workspace: Workspace; cache?: ContextCache<GatheredContextV2>;
  strategy?: ContextStrategy; targetPath?: string; targetSymbol?: string; changedPaths?: string[];
  includeTests?: boolean; includeRecentChanges?: boolean; maxBytes?: number; targetTokens?: number;
  policyDocumentSha?: string;
}

function requestKey(request: ContextRequestV2, targetPath: string, changedPaths: string[]): string {
  const normalized = JSON.stringify({
    strategy: request.strategy ?? "task", targetPath, targetSymbol: request.targetSymbol ?? "",
    changedPaths: [...changedPaths].sort(), includeTests: request.includeTests !== false,
    includeRecentChanges: request.includeRecentChanges !== false,
    maxBytes: request.maxBytes ?? null, targetTokens: request.targetTokens ?? null
  });
  return createHash("sha256").update(normalized).digest("hex").slice(0, 24);
}

export async function gatherContextV2(request: ContextRequestV2): Promise<GatheredContextV2> {
  const strategy = request.strategy ?? "task";
  const maxBytes = contextByteBudget(request.config, request.maxBytes, request.targetTokens);
  const targetPath = request.targetPath ? request.guard.resolve(request.workspace, request.targetPath).relPath : (request.changedPaths?.[0] ? request.guard.resolve(request.workspace, request.changedPaths[0]).relPath : ".");
  const changedPaths = [...new Set((request.changedPaths ?? []).map((item) => request.guard.resolve(request.workspace, item).relPath))];
  const analysis = await inspectWorkspace(request.config, request.guard, request.workspace);
  const providerEvidence = strategy === "symbol" && request.targetSymbol
    ? await contextEvidenceFromProviders(request.config, request.guard, request.workspace, request.targetSymbol, Math.min(32, request.config.maxSearchResults))
    : { matches: [], warnings: [], providers: [] };
  const status = gitStatus(request.config, request.workspace);
  const commits = gitRecentCommits(request.config, request.workspace, request.includeRecentChanges === false ? 1 : 5);
  const providerFingerprint = createHash("sha256").update(providerEvidence.providers.join(",")).update("\0").update(providerEvidence.warnings.join("\0")).update(JSON.stringify(providerEvidence.matches)).digest("hex").slice(0, 16);
  const instructions = await instructionsForPath(request.config, request.guard, request.workspace, targetPath);
  const fingerprint = createHash("sha256").update(instructions.fingerprint).update("\0").update(analysis.fingerprint).update("\0").update(status).update("\0").update(commits[0]?.sha ?? "no-head").update("\0").update(providerFingerprint).update("\0").update(JSON.stringify([request.workspace.id, taskPolicyFingerprint(request.config, request.policyDocumentSha)])).digest("hex");
  const key = requestKey(request, targetPath, changedPaths);
  const cached = request.cache?.get(key, fingerprint);
  if (cached && await cachedContextMatches(request.config, request.guard, request.workspace, cached)) return { ...cached, cache: { hit: true, key, fingerprint } };

  let remaining = maxBytes;
  const sections: GatheredContextSection[] = [];
  const selectedItems: RankedContextItem[] = [];
  const partialSections = new Set<string>();
  const add = (kind: GatheredContextSection["kind"], source: string, text: string, item?: Omit<RankedContextItem, "bytes">) => {
    if (!text) return false;
    if (remaining <= 0) { partialSections.add(source); return false; }
    const redacted = redactSensitiveText(text);
    const bounded = utf8Prefix(redacted, remaining);
    if (bounded.length < redacted.length) partialSections.add(source);
    const bytes = Buffer.byteLength(bounded, "utf8");
    if (!bytes) return false;
    remaining -= bytes;
    sections.push({ kind, source: source.slice(0, 512), text: bounded });
    if (item) selectedItems.push({ ...item, reasons: item.reasons.slice(0, 6).map((reason) => reason.slice(0, 160)), score: Math.max(0, Math.min(1000, item.score)), bytes });
    return true;
  };

  add("instructions", instructions.sources.join(", ") || "none", instructions.text, { path: instructions.sources[0] ?? "AGENTS.md", kind: "instructions", score: 1000, reasons: ["applicable global and project instructions"] });
  try {
    const read = await readTextFile(request.config, request.guard, request.workspace, targetPath, { maxBytes: request.config.maxReadBytes });
    const reasons = strategy === "symbol" && request.targetSymbol ? [`explicit target for symbol ${request.targetSymbol}`] : strategy === "change" ? ["explicit changed target"] : ["explicit requested target"];
    add("target", read.path, read.text, { path: read.path, kind: "target", score: 980, reasons, sha256: read.sha256 });
    if (read.truncated) partialSections.add(targetPath);
  } catch { if (targetPath !== ".") partialSections.add(targetPath); }

  if (request.includeRecentChanges !== false) {
    add("git", "git status", status, { path: "git:status", kind: "git", score: strategy === "change" ? 850 : 350, reasons: ["current Git change state"] });
    add("commits", "recent commits", commits.map((commit) => `${commit.shortSha} ${commit.subject}`).join("\n"));
  }
  const candidates = rankContextCandidates({ analysis, strategy, targetPath, targetSymbol: request.targetSymbol, changedPaths, includeTests: request.includeTests });
  const candidatePaths = new Set(candidates.map((candidate) => candidate.path));
  for (const match of providerEvidence.matches) {
    if (match.path === targetPath) continue;
    const providerReason = `${match.source} structural ${match.group} evidence`;
    if (candidatePaths.has(match.path)) {
      const existing = candidates.find((candidate) => candidate.path === match.path);
      if (existing) {
        existing.score = Math.max(existing.score, Math.min(780, Math.max(1, match.score)));
        existing.reasons = [...new Set([...existing.reasons, providerReason])].slice(0, 6);
      }
      continue;
    }
    candidatePaths.add(match.path);
    candidates.push({ path: match.path, kind: match.group === "tests" ? "test" : "related", score: Math.min(780, Math.max(1, match.score)), reasons: [providerReason] });
  }
  candidates.sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));
  let omittedCandidates = 0;
  for (const candidate of candidates) {
    if (remaining <= 0) { omittedCandidates += 1; continue; }
    try {
      const read = await readTextFile(request.config, request.guard, request.workspace, candidate.path);
      const redacted = redactSensitiveText(read.text);
      const bounded = utf8Prefix(redacted, Math.min(remaining, Math.max(1000, Math.floor(maxBytes / 5))));
      if (!add(candidate.kind, candidate.path, bounded, { ...candidate, sha256: read.sha256 })) omittedCandidates += 1;
      if (read.truncated || bounded !== redacted) partialSections.add(candidate.path);
    } catch { omittedCandidates += 1; }
  }
  const bytes = maxBytes - remaining;
  const text = sections.map((section) => `## ${section.kind}: ${section.source}\n${section.text}`).join("\n\n");
  const instructionsComplete = instructions.complete && Buffer.byteLength(redactSensitiveText(instructions.text), "utf8") <= maxBytes;
  const result: GatheredContextV2 = {
    targetPath, strategy, sections, selectedItems,
    text,
    bytes, truncated: remaining <= 0 || omittedCandidates > 0 || partialSections.size > 0 || !instructionsComplete || analysis.coverage.truncated, omittedCandidates,
    effectiveMaxBytes: maxBytes, deliveredTextBytes: Buffer.byteLength(text, "utf8"), instructionsComplete,
    requiredInstructionSources: instructionsComplete ? [] : instructions.sources, partialSections: [...partialSections],
    estimatedTokens: Math.ceil(bytes / 4), ...(request.targetTokens ? { targetTokens: Math.max(1, Math.floor(request.targetTokens)) } : {}),
    cache: { hit: false, key, fingerprint },
    ...((providerEvidence.warnings.length || !instructions.complete || Buffer.byteLength(instructions.text, "utf8") > maxBytes) ? { warnings: [...providerEvidence.warnings, ...instructions.warnings, ...(Buffer.byteLength(instructions.text, "utf8") > maxBytes ? ["Instruction context truncated; use instructions_for_path before edits."] : [])] } : {})
  };
  request.cache?.set(key, fingerprint, result);
  return result;
}

export async function prepareSubtaskContext(request: ContextRequestV2): Promise<GatheredContextV2 & { bundleType: "subtask_context" }> {
  const result = await gatherContextV2(request);
  return { ...result, bundleType: "subtask_context" };
}

export async function gatherContext(request: { config: CodexProConfig; guard: PathGuard; workspace: Workspace; targetPath?: string; maxBytes?: number }) {
  return gatherContextV2({ ...request, strategy: "task" });
}
