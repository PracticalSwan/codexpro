import { createHash } from "node:crypto";
import type { CodexProConfig } from "./config.js";
import type { PathGuard, Workspace } from "./guard.js";
import { readTextFile } from "./fsOps.js";
import { gitRecentCommits, gitStatus } from "./gitOps.js";
import { instructionsForPath } from "./instructionOps.js";
import { redactSensitiveText } from "./redact.js";
import { inspectWorkspace } from "./analysis/index.js";
import { rankContextCandidates, type ContextItemKind, type ContextStrategy } from "./contextRanking.js";
import { contextEvidenceFromProviders } from "./analysis/providers.js";
import { BatchStore } from "./batches/store.js";
import type { BatchRecord } from "./batches/types.js";
import { contextByteBudget, cachedContextMatches, type GatheredContextSection, type GatheredContextV2, type RankedContextItem } from "./contextOps.js";
import type { ContextCache } from "./contextCache.js";
import { taskPolicyFingerprint } from "./taskStateOps.js";

interface StoredUnit {
  kind: GatheredContextSection["kind"];
  source: string;
  path?: string;
  bytes: number;
  item?: RankedContextItem;
}

interface ContextBatchPrivate {
  phase: "instructions" | "target" | "candidates" | "git" | "commits" | "done";
  candidateCursor: number;
  remainingBytes: number;
  omittedCandidates: number;
  units: StoredUnit[];
  partialSections: string[];
}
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

function requestFingerprint(input: {
  strategy: ContextStrategy; targetPath: string; targetSymbol?: string; changedPaths: string[];
  includeTests: boolean; includeRecentChanges: boolean; maxBytes: number; targetTokens?: number;
}): string {
  return createHash("sha256").update(JSON.stringify({ ...input, contractVersion: 2, changedPaths: [...input.changedPaths].sort() })).digest("hex");
}

function sectionFrom(unit: StoredUnit, text: string): GatheredContextSection {
  return { kind: unit.kind, source: unit.source, text: utf8Prefix(redactSensitiveText(text), unit.bytes) };
}

function addUnit(state: ContextBatchPrivate, unit: Omit<StoredUnit, "bytes">, text: string): StoredUnit | undefined {
  if (!text) return undefined;
  const redacted = redactSensitiveText(text);
  const bounded = utf8Prefix(redacted, state.remainingBytes);
  if (bounded.length < redacted.length) state.partialSections.push(unit.source);
  const bytes = Buffer.byteLength(bounded, "utf8");
  if (!bytes) return undefined;
  const stored: StoredUnit = { ...unit, ...(unit.item ? { item: { ...unit.item, bytes } } : {}), bytes };
  state.units.push(stored);
  state.remainingBytes -= bytes;
  return stored;
}
async function rebuildSections(input: {
  config: CodexProConfig; guard: PathGuard; workspace: Workspace; targetPath: string;
  units: StoredUnit[]; status: string; commitsText: string; instructions: Awaited<ReturnType<typeof instructionsForPath>>;
}): Promise<GatheredContextSection[]> {
  const sections: GatheredContextSection[] = [];
  for (const unit of input.units) {
    try {
      if (unit.kind === "instructions") {
        sections.push(sectionFrom(unit, input.instructions.text));
      } else if (unit.kind === "git") sections.push(sectionFrom(unit, input.status));
      else if (unit.kind === "commits") sections.push(sectionFrom(unit, input.commitsText));
      else if (unit.path) {
        const read = await readTextFile(input.config, input.guard, input.workspace, unit.path, { maxBytes: input.config.maxReadBytes });
        if (read.sha256 !== unit.item?.sha256) throw new Error("Source hash changed.");
        sections.push(sectionFrom(unit, read.text));
      }
    } catch {
      throw new Error(`Batch source changed or became unreadable while rebuilding ${unit.source}. Start a fresh gather_context batch.`);
    }
  }
  return sections;
}

export async function gatherContextResumable(input: {
  config: CodexProConfig; guard: PathGuard; workspace: Workspace; store: BatchStore;
  continuationToken?: string; strategy?: ContextStrategy; targetPath?: string;
  targetSymbol?: string; changedPaths?: string[]; includeTests?: boolean; includeRecentChanges?: boolean;
  maxBytes?: number; targetTokens?: number; policyDocumentSha?: string;
  cache?: ContextCache<GatheredContextV2>;
}): Promise<GatheredContextV2 & { complete: boolean; continuationToken?: string; batch?: BatchRecord }> {
  const strategy = input.strategy ?? "task";
  const maxBytes = contextByteBudget(input.config, input.maxBytes, input.targetTokens);
  const targetPath = input.targetPath ? input.guard.resolve(input.workspace, input.targetPath).relPath : (input.changedPaths?.[0] ? input.guard.resolve(input.workspace, input.changedPaths[0]).relPath : ".");
  const changedPaths = [...new Set((input.changedPaths ?? []).map((item) => input.guard.resolve(input.workspace, item).relPath))];
  const analysis = await inspectWorkspace(input.config, input.guard, input.workspace);
  const providerEvidence = strategy === "symbol" && input.targetSymbol
    ? await contextEvidenceFromProviders(input.config, input.guard, input.workspace, input.targetSymbol, Math.min(32, input.config.maxSearchResults))
    : { matches: [], warnings: [], providers: [] };
  const status = gitStatus(input.config, input.workspace);
  const commits = gitRecentCommits(input.config, input.workspace, input.includeRecentChanges === false ? 1 : 5);
  const commitsText = commits.map((commit) => `${commit.shortSha} ${commit.subject}`).join("\n");
  const providerFingerprint = createHash("sha256").update(providerEvidence.providers.join(",")).update("\0").update(providerEvidence.warnings.join("\0")).update(JSON.stringify(providerEvidence.matches)).digest("hex").slice(0, 16);
  const instructions = await instructionsForPath(input.config, input.guard, input.workspace, targetPath);
  const sourceFingerprint = createHash("sha256").update(instructions.fingerprint).update("\0").update(analysis.fingerprint).update("\0").update(status).update("\0").update(commits[0]?.sha ?? "no-head").update("\0").update(providerFingerprint).update(JSON.stringify([input.workspace.id, taskPolicyFingerprint(input.config, input.policyDocumentSha)])).digest("hex");
  const requestHash = requestFingerprint({ strategy, targetPath, targetSymbol: input.targetSymbol, changedPaths, includeTests: input.includeTests !== false, includeRecentChanges: input.includeRecentChanges !== false, maxBytes, targetTokens: input.targetTokens });
  const cacheKey = requestHash.slice(0, 24);
  if (!input.continuationToken) {
    const cached = input.cache?.get(cacheKey, sourceFingerprint);
    if (cached && await cachedContextMatches(input.config, input.guard, input.workspace, cached)) return { ...cached, cache: { hit: true, key: cacheKey, fingerprint: sourceFingerprint }, complete: true };
  }
  const candidates = rankContextCandidates({ analysis, strategy, targetPath, targetSymbol: input.targetSymbol, changedPaths, includeTests: input.includeTests });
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
  let batch: BatchRecord;
  let state: ContextBatchPrivate;
  if (input.continuationToken) {
    batch = await input.store.validateContinuation(input.continuationToken, input.workspace, requestHash, sourceFingerprint);
    if (batch.kind !== "gather_context") throw new Error("Batch kind does not match gather_context.");
    state = await input.store.readPrivate<ContextBatchPrivate>(batch.id);
  } else {
    batch = await input.store.create({ workspace: input.workspace, kind: "gather_context", requestFingerprint: requestHash, sourceFingerprint });
    state = { phase: "instructions", candidateCursor: 0, remainingBytes: maxBytes, omittedCandidates: 0, units: [], partialSections: [] };
    await input.store.savePrivate(batch.id, state);
  }
  const checkpoint = async () => {
    await input.store.savePrivate(batch.id, state);
    batch = await input.store.update(batch.id, (record) => { record.cursor = state.candidateCursor; record.completedUnits += 1; return record; });
  };

  while (state.phase !== "done") {
    if (state.phase === "instructions") {
      const item = { path: instructions.sources[0] ?? "AGENTS.md", kind: "instructions" as const, score: 1000, reasons: ["applicable global and project instructions"], bytes: 0 };
      addUnit(state, { kind: "instructions", source: instructions.sources.join(", ") || "none", item }, instructions.text);
      state.phase = "target";
      await checkpoint();
      continue;
    }
    if (state.phase === "target") {
      try {
        const read = await readTextFile(input.config, input.guard, input.workspace, targetPath, { maxBytes: input.config.maxReadBytes });
        const reasons = strategy === "symbol" && input.targetSymbol ? [`explicit target for symbol ${input.targetSymbol}`] : strategy === "change" ? ["explicit changed target"] : ["explicit requested target"];
        const item = { path: read.path, kind: "target" as const, score: 980, reasons, bytes: 0, sha256: read.sha256 };
        addUnit(state, { kind: "target", source: read.path, path: read.path, item }, read.text);
        if (read.truncated) state.partialSections.push(targetPath);
      } catch { if (targetPath !== ".") state.partialSections.push(targetPath); }
      state.phase = "git";
      await checkpoint();
      continue;
    }
    if (state.phase === "candidates") {
      if (state.candidateCursor >= candidates.length) { state.phase = "done"; continue; }
      if (state.remainingBytes <= 0) {
        state.omittedCandidates += candidates.length - state.candidateCursor;
        state.candidateCursor = candidates.length;
        state.phase = "done";
        await checkpoint();
        continue;
      }
      const candidate = candidates[state.candidateCursor];
      try {
        const read = await readTextFile(input.config, input.guard, input.workspace, candidate.path);
        const redacted = redactSensitiveText(read.text);
        const bounded = utf8Prefix(redacted, Math.min(state.remainingBytes, Math.max(1000, Math.floor(maxBytes / 5))));
        const item = { ...candidate, bytes: 0, sha256: read.sha256 } as RankedContextItem;
        if (!addUnit(state, { kind: candidate.kind, source: candidate.path, path: candidate.path, item }, bounded)) state.omittedCandidates += 1;
        if (read.truncated || bounded !== redacted) state.partialSections.push(candidate.path);
      } catch { state.omittedCandidates += 1; }
      state.candidateCursor += 1;
      if (state.candidateCursor >= candidates.length) state.phase = "done";
      await checkpoint();
      continue;
    }
    if (state.phase === "git") {
      if (input.includeRecentChanges !== false) {
        const item = { path: "git:status", kind: "git" as const, score: strategy === "change" ? 850 : 350, reasons: ["current Git change state"], bytes: 0 };
        addUnit(state, { kind: "git", source: "git status", item }, status);
      }
      state.phase = "commits";
      await checkpoint();
      continue;
    }
    if (state.phase === "commits") {
      if (input.includeRecentChanges !== false) addUnit(state, { kind: "commits", source: "recent commits" }, commitsText);
      state.phase = "candidates";
      await checkpoint();
    }
  }
  const complete = state.phase === "done";
  if (complete && batch.state !== "completed") batch = await input.store.markState(batch.id, "completed");
  const sections = await rebuildSections({ config: input.config, guard: input.guard, workspace: input.workspace, targetPath, units: state.units, status, commitsText, instructions });
  const selectedItems = state.units.flatMap((unit) => unit.item ? [unit.item] : []);
  const bytes = maxBytes - state.remainingBytes;
  const text = sections.map((section) => `## ${section.kind}: ${section.source}\n${section.text}`).join("\n\n");
  const instructionsComplete = instructions.complete && Buffer.byteLength(redactSensitiveText(instructions.text), "utf8") <= maxBytes;
  const result: GatheredContextV2 = {
    targetPath, strategy, sections, selectedItems,
    text,
    bytes,
    truncated: state.remainingBytes <= 0 || state.omittedCandidates > 0 || !complete || state.partialSections.length > 0 || !instructionsComplete || analysis.coverage.truncated,
    omittedCandidates: state.omittedCandidates,
    effectiveMaxBytes: maxBytes, deliveredTextBytes: Buffer.byteLength(text, "utf8"), instructionsComplete,
    requiredInstructionSources: instructionsComplete ? [] : instructions.sources, partialSections: [...new Set(state.partialSections)],
    estimatedTokens: Math.ceil(bytes / 4),
    ...(input.targetTokens ? { targetTokens: Math.max(1, Math.floor(input.targetTokens)) } : {}),
    cache: { hit: false, key: cacheKey, fingerprint: sourceFingerprint },
    ...((providerEvidence.warnings.length || !instructions.complete || Buffer.byteLength(instructions.text, "utf8") > maxBytes) ? { warnings: [...providerEvidence.warnings, ...instructions.warnings, ...(Buffer.byteLength(instructions.text, "utf8") > maxBytes ? ["Instruction context truncated; use instructions_for_path before edits."] : [])] } : {})
  };
  if (complete) input.cache?.set(cacheKey, sourceFingerprint, result);
  return { ...result, complete, ...(complete ? {} : { continuationToken: batch.id }), batch };
}
