import { captureSourceIdentity, evaluateVerificationFreshness, type VerificationSourceEvidence } from "./sourceEvidence.js";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/server";
import { mcpRuntimeCapabilities, registerToolCompat } from "./mcpCompat.js";
import { executionBackendStatus } from "./execution/index.js";
import { projectTrustStatus } from "./projectTrust.js";
import { CheckpointStore } from "./checkpoints/store.js";
import { createMutationCheckpoint, finalizeMutationCheckpoint, restoreCheckpoint } from "./checkpoints/ops.js";
import { runHooks } from "./hooks/runner.js";
import { z } from "zod";
import type { BashTranscriptMode, CodexProConfig } from "./config.js";
import { CODEXPRO_PACKAGE_NAME, CODEXPRO_VERSION } from "./packageIdentity.js";
import { buildIdentity } from "./buildIdentity.js";
import { classifyExecutionHint, executionHintPublic } from "./executionGuidance.js";
import { WorkspaceManager, PathGuard, CodexProError, type Workspace, type WorkspaceRegistry } from "./guard.js";
import { repoTree, readTextFile, writeTextFile, editTextFile, ensureAiBridge, withFileWriteLocks } from "./fsOps.js";
import { viewWorkspaceImage } from "./imageOps.js";
import { importAttachmentFile } from "./importOps.js";
import { searchWorkspace, searchBackendInfo } from "./searchOps.js";
import { probeBashToolchain, resolveBashRuntime, runBash, assertBashSession, MAX_BASH_COMMAND_UTF16 } from "./bashOps.js";
import { gitDiff, gitDiffStats as readGitDiffStats, gitDiffStatus, gitLog, gitRuntimeInfo, gitStatus, gitHistory, gitShow, gitBlame } from "./gitOps.js";
import { readAiBridgeContext, readCodexContext, workspaceSummary } from "./workspaceOps.js";
import { buildProContext, exportProContext } from "./proContext.js";
import { codexproInventory, loadSkill } from "./capabilitiesOps.js";
import { listCodexSessions, readCodexSession, searchCodexSession, readCodexSessionAround } from "./codexSessions.js";
import { TOOL_CARD_LEGACY_URIS, TOOL_CARD_MIME_TYPE, TOOL_CARD_URI, toolCardWidgetHtml } from "./toolCardWidget.js";
import { introducedSecretFindings, redactSensitiveText, redactStructured } from "./redact.js";
import { inspectWorkspace, inspectWorkspaceResumable, invalidateWorkspaceAnalysis, reviewWorkspaceChanges } from "./analysis/index.js";
import { WorkspacePolicyRegistry, toolRulesForPolicy } from "./policyOps.js";
import { evaluatePolicyRules, policyResourcesForTool } from "./policyRules.js";
import { OperationStore } from "./operations/store.js";
import { OperationManager } from "./operations/manager.js";
import { prepareChangeSet, applyChangeSet, revertOperation, getPreparedChangeSet, workspaceForRevertOperation } from "./operations/changesets.js";
import { TelemetryRegistry } from "./telemetry.js";
import { ActivityStore } from "./activity/store.js";
import { ActivityRegistry } from "./activity/registry.js";
import type { ActivityKind, ActivityStatus } from "./activity/types.js";
import { connectionDiagnostics, toolSurfaceDiagnostics } from "./diagnosticsOps.js";
import { WorkspaceProcessManager } from "./processOps.js";
import { discoverTrustedChecks, runChecks, verifyChanges } from "./checksOps.js";
import { readMany, searchMany, gatherContextV2, prepareSubtaskContext, type ContextRequestV2 } from "./contextOps.js";
import { gatherContextResumable } from "./contextBatch.js";
import { instructionsForPath } from "./instructionOps.js";
import { WorkspaceEventTracker } from "./workspaceEvents.js";
import { CodexProRuntimeState } from "./runtimeState.js";
import { TaskStateStore, captureTaskIdentity, assessTaskFreshness } from "./taskStateOps.js";
import { findFiles, resolveCommand } from "./searchBackends.js";
import { resolveAnalysisProviders } from "./analysis/providers.js";
import { syncCodeGraph } from "./analysis/codegraphProvider.js";
import { buildPackageGraph } from "./packageGraph.js";
import { preflightChanges } from "./preflightOps.js";
import { gitStage, gitCommit, gitPush } from "./gitWriteOps.js";
import { inspectArchive, extractArchive } from "./archiveOps.js";
import { readDocument } from "./documentOps.js";
import { readNotebook } from "./notebookOps.js";
import { inspectTable } from "./tableOps.js";
import { challengeTests, challengeRequestShape } from "./challengeTests.js";
import { simulateContract, contractRequestShape } from "./contractLab.js";
import { inspectDependency } from "./dependencyOps.js";
import { probeLocalService } from "./localServiceProbe.js";
import { explainCapabilities } from "./capabilityExplain.js";
import { composeWorkspaceBriefing } from "./workspaceBriefing.js";
import { exportWorkspaceFile } from "./exportOps.js";
import { GoalStore } from "./goals/store.js";
import { JobStore, publicJobRecord } from "./jobs/store.js";
import { BatchStore } from "./batches/store.js";
import { publicBatchRecord } from "./batches/types.js";
import { cancelJob, reconcileJob, resumeJob } from "./jobs/runner.js";
import { registerVerificationJobProducer, startChecksJob, startVerificationJob } from "./jobs/verification.js";
import { proposeGoal, approveGoal, startGoal, pauseGoal, resumeGoal, cancelGoal } from "./goals/runner.js";
import { reviewGoal, projectGoal } from "./goals/projection.js";
import { goalPlatformStatus } from "./goals/isolation.js";
import type { GoalRecord } from "./goals/types.js";

const STRUCTURED_STRING_MAX_CHARS = 30_000;

function errorText(error: unknown): string {
  if (error instanceof Error) return redactSensitiveText(`${error.name}: ${error.message}`);
  return redactSensitiveText(String(error));
}

function textResult(text: string, structuredContent: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): any {
  return {
    content: [{ type: "text", text: redactSensitiveText(text) }],
    structuredContent: redactStructured(structuredContent),
    _meta: meta
  };
}

// Declare the four changed success contracts explicitly. Protocol-level errors use
// the existing isError envelope; per-item errors are part of the success schema.
const evidenceCount = z.number().int().nonnegative();
const evidenceKind = z.enum(["instructions", "target", "related", "test", "git"]);
const evidenceTags = { codexpro_tool: z.string(), codexpro_title: z.string(), workspace_id: z.string(), result_format: z.literal("compact").optional() };
const readManyOutput = z.object({
  ...evidenceTags,
  items: z.array(z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), path: z.string(), text: z.string(), startLine: evidenceCount, endLine: evidenceCount, totalLines: evidenceCount, bytes: evidenceCount, sha256: z.string(), truncated: z.boolean(), requestedRangeComplete: z.boolean() }).strict(),
    z.object({ ok: z.literal(false), path: z.string(), error: z.string() }).strict()
  ])),
  totalBytes: evidenceCount, truncated: z.boolean(), complete: z.boolean()
}).strict();
const searchManyOutput = z.object({
  ...evidenceTags,
  items: z.array(z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), query: z.string(), text: z.string().optional(), matches: z.array(z.object({path: z.string(), line: evidenceCount, text: z.string()}).strict()), truncated: z.boolean(), used: z.enum(["ripgrep", "node"]) }).strict(),
    z.object({ ok: z.literal(false), query: z.string(), error: z.string() }).strict()
  ])),
  totalBytes: evidenceCount, totalResults: evidenceCount, truncated: z.boolean(), complete: z.boolean()
}).strict();
const contextOutput = {
  ...evidenceTags, targetPath: z.string(), strategy: z.enum(["task", "symbol", "change"]),
  sections: z.array(z.object({ kind: z.union([evidenceKind, z.literal("commits")]), source: z.string(), text: z.string() }).strict()),
  selectedItems: z.array(z.object({ path: z.string(), kind: evidenceKind, score: z.number(), reasons: z.array(z.string()), bytes: evidenceCount, sha256: z.string().optional() }).strict()),
  text: z.string().optional(), bytes: evidenceCount, truncated: z.boolean(), omittedCandidates: evidenceCount,
  effectiveMaxBytes: evidenceCount, deliveredTextBytes: evidenceCount, instructionsComplete: z.boolean(),
  requiredInstructionSources: z.array(z.string()), partialSections: z.array(z.string()), estimatedTokens: evidenceCount, targetTokens: z.number().int().nonnegative().optional(),
  cache: z.object({ hit: z.boolean(), key: z.string(), fingerprint: z.string() }).strict(), warnings: z.array(z.string()).optional()
};
const gatherContextOutput = z.object({
  ...contextOutput, complete: z.boolean(), continuation_token: z.string().nullable(),
  batch: z.object({ schemaVersion: z.literal(1), id: z.string(), workspaceId: z.string(), kind: z.literal("gather_context"), requestFingerprint: z.string(), sourceFingerprint: z.string(), cursor: evidenceCount, completedUnits: evidenceCount, state: z.enum(["active", "completed", "stale", "canceled"]), createdAt: z.string(), updatedAt: z.string() }).strict().optional()
}).strict();
const subtaskContextOutput = z.object({ ...contextOutput, bundleType: z.literal("subtask_context") }).strict();

// Opt-in compact evidence. Legacy clients retain complete text and structured bodies.
function contextToolResult(title: string, result: Record<string, any>, format: "legacy" | "compact" | undefined, legacyText: string): any {
  if (format !== "compact") return textResult(legacyText, result);
  const { text: _duplicatedText, ...canonical } = result;
  if (Array.isArray(canonical.items) && title === "Search Many") {
    canonical.items = canonical.items.map((item: Record<string, unknown>) => {
      const { text: _duplicate, ...evidence } = item;
      return evidence;
    });
  }
  const summary = [
    "# " + title,
    "Canonical evidence is in structuredContent; use legacy format if your client does not expose it.",
    "Coverage: " + (result.truncated || result.complete === false ? "partial" : "complete for requested scope"),
    ...(result.instructionsComplete === false ? ["Instructions incomplete: call instructions_for_path before editing. Required: " + (result.requiredInstructionSources ?? []).join(", ")] : []),
    ...(result.partialSections?.length ? ["Partial sections: " + result.partialSections.length + "; use focused read for omitted evidence."] : []),
    ...(result.items?.some((item: any) => !item.ok) ? ["Failed items: " + result.items.filter((item: any) => !item.ok).length + "; inspect per-item errors."] : []),
    ...(result.continuation_token ? ["Continuation available; reconcile source before resuming."] : [])
  ].join(String.fromCharCode(10));
  return textResult(summary, { ...canonical, result_format: "compact" });
}

function countTextLines(value: string | undefined): number {
  if (!value) return 0;
  return value.split(/\r?\n/).filter((line) => line.length > 0).length;
}

function effectiveBashTranscript(mode: BashTranscriptMode, result: Awaited<ReturnType<typeof runBash>>): "compact" | "full" {
  if (mode !== "auto") return mode;
  return result.exitCode === 0 && !result.signal && result.terminationReason === "normal" ? "compact" : "full";
}

function bashTextResult(mode: "compact" | "full", result: Awaited<ReturnType<typeof runBash>>): string {
  const advisoryText = result.safetyAdvisories?.length ? `\nSafety advisories (not an authorization grant): ${result.safetyAdvisories.map(finding => finding.category).join(", ")}. See structured findings.` : "";
  if (mode === "full") {
    return `# Bash\n\n\`\`\`bash\n$ ${result.command}\n\`\`\`\n\nCWD: ${result.cwd}\nExit: ${result.exitCode}${result.signal ? ` (${result.signal})` : ""}\nDuration: ${result.durationMs} ms\nTermination: ${result.terminationReason}${result.truncated ? " (output truncated)" : ""}${advisoryText}\n\n## stdout\n\n\`\`\`text\n${result.stdout || ""}\n\`\`\`\n\n## stderr\n\n\`\`\`text\n${result.stderr || ""}\n\`\`\``;
  }

  const stdoutLines = countTextLines(result.stdout);
  const stderrLines = countTextLines(result.stderr);
  return [
    "# Bash",
    "",
    `\`${result.command}\``,
    "",
    `CWD: ${result.cwd}`,
    `Exit: ${result.exitCode}${result.signal ? ` (${result.signal})` : ""}`,
    `Duration: ${result.durationMs} ms`,
    `Termination: ${result.terminationReason}${result.truncated ? " (output truncated)" : ""}`,
    ...(advisoryText ? [advisoryText.trim()] : []),
    `Output: stdout ${stdoutLines} line${stdoutLines === 1 ? "" : "s"}, stderr ${stderrLines} line${stderrLines === 1 ? "" : "s"}.`,
    "",
    "Raw stdout/stderr are available in the structured tool result. Inspect this result rather than rerunning. For future commands, set transcript: full to include detailed output in chat."
  ].join("\n");
}

function errorResult(error: unknown): any {
  return {
    isError: true,
    content: [{ type: "text", text: errorText(error) }],
    structuredContent: { error: errorText(error) }
  };
}

function validateToolArgs(name: string, options: Record<string, unknown>, args: unknown): any {
  const inputSchema = options.inputSchema;
  if (!inputSchema || typeof inputSchema !== "object" || Array.isArray(inputSchema)) return args ?? {};
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, value] of Object.entries(inputSchema)) {
    if (value && typeof (value as { safeParse?: unknown }).safeParse === "function") {
      shape[key] = value as z.ZodTypeAny;
    }
  }
  if (!Object.keys(shape).length) return {};
  const parsed = z.object(shape).safeParse(args ?? {});
  if (parsed.success) return parsed.data;
  const details = parsed.error.issues
    .map((issue) => `${issue.path.length ? issue.path.join(".") : "arguments"}: ${issue.message}`)
    .join("; ");
  throw new CodexProError(`Invalid arguments for ${name}: ${details}`);
}

function tagToolResult(result: any, name: string, options: Record<string, unknown>): any {
  if (!result || typeof result !== "object") return result;
  const structured = result.structuredContent;
  const base =
    structured && typeof structured === "object" && !Array.isArray(structured)
      ? structured
      : {};
  const tagged = {
    codexpro_tool: name,
    codexpro_title: options.title ?? name,
    ...base
  };
  // Presentation metadata must not change model-visible evidence.
  result.structuredContent = tagged;
  return result;
}

function toolCardMeta(): Record<string, unknown> {
  return {
    ui: { resourceUri: TOOL_CARD_URI },
    "openai/outputTemplate": TOOL_CARD_URI
  };
}

const TOOL_CARD_RENDER_TOOL_NAMES = new Set<string>([
  "open_current_workspace",
  "open_workspace",
  "workspace_snapshot",
  "inspect_workspace",
  "show_changes",
  "git_status",
  "handoff_to_agent",
  "handoff_to_codex",
  // Bash stays data-first: frequent rich results can remount the host iframe
  // and obscure earlier terminal transcripts. Retain ordinary MCP text/structured evidence.
  "codexpro_self_test",
  "connection_diagnostics",
  "tool_surface_diagnostics",
  "run_checks",
  "verify_changes",
  "start_checks",
  "start_verification",
  "job_status",
  "operation_status",
  "preflight_changes",
  "challenge_tests",
  "simulate_contract"
]);

const OPTIONAL_TOOL_CARD_META = [
  "ui",
  "openai/outputTemplate",
  "openai/toolInvocation/invoking",
  "openai/toolInvocation/invoked"
] as const;

function usesToolCard(config: CodexProConfig, name: string): boolean {
  return config.toolCards && TOOL_CARD_RENDER_TOOL_NAMES.has(name);
}

function descriptorOptionsForConfig(config: CodexProConfig, name: string, options: Record<string, unknown>): Record<string, unknown> {
  if (usesToolCard(config, name)) {
    const title = String(options.title ?? name);
    return {
      ...options,
      _meta: {
        "openai/toolInvocation/invoking": title + "...",
        "openai/toolInvocation/invoked": title + " ready",
        ...((options._meta as Record<string, unknown> | undefined) ?? {}),
        ...toolCardMeta()
      }
    };
  }
  const meta = { ...((options._meta as Record<string, unknown> | undefined) ?? {}) };
  for (const key of OPTIONAL_TOOL_CARD_META) delete meta[key];
  return { ...options, _meta: meta };
}

function toolCallLoggingEnabled(): boolean {
  return process.env.CODEXPRO_LOG_TOOL_CALLS === "1" || process.env.CODEXPRO_LOG_REQUESTS === "1";
}

function logToolCall(name: string, status: "ok" | "error", started: number): void {
  if (!toolCallLoggingEnabled()) return;
  console.error(`[CodexProTool] ${name} ${status} ${Date.now() - started}ms`);
}

function registerToolCardResource(server: McpServer, config: CodexProConfig): void {
  if (config.connectionTest) return;
  const s = server as any;
  if (typeof s.registerResource !== "function") {
    throw new Error("Unsupported MCP SDK: CodexPro widgets require registerResource.");
  }

  const registerUri = (uri: string, name: string): void => {
    s.registerResource(
      name,
      uri,
      {
        title: "CodexPro Tool Card",
        description: "Compact visual renderer for CodexPro workspace orientation, source changes, and handoffs.",
        mimeType: TOOL_CARD_MIME_TYPE
      },
      async () => ({
        contents: [
          {
            uri,
            mimeType: TOOL_CARD_MIME_TYPE,
            text: toolCardWidgetHtml,
            _meta: {
              ui: {
                prefersBorder: true,
                permissions: { clipboardWrite: {} },
                domain: config.widgetDomain,
                csp: {
                  connectDomains: [],
                  resourceDomains: []
                }
              },
              "openai/widgetDescription": "Renders CodexPro workspace orientation, diagnostics, changes, verification and handoff plans as compact developer cards with bounded previews. Routine Bash calls return ordinary MCP transcripts.",
              "openai/widgetPrefersBorder": true,
              "openai/widgetDomain": config.widgetDomain,
              "openai/widgetCSP": {
                connect_domains: [],
                resource_domains: []
              }
            }
          }
        ]
      })
    );
  };

  registerUri(TOOL_CARD_URI, "codexpro-tool-card");
  for (const legacyUri of TOOL_CARD_LEGACY_URIS) {
    registerUri(legacyUri, `codexpro-tool-card-${legacyUri.match(/v\d+/)?.[0] ?? "legacy"}`);
  }
}

type CodexToolHandler = (args: any) => Promise<any> | any;

const SUPERTOOL_NAME = "codexpro";
const SUPERTOOL_ACTION_ALIASES: Record<string, string> = {
  actions: "list_actions",
  config: "server_config",
  self_test: "codexpro_self_test",
  inventory: "codexpro_inventory",
  open: "open_current_workspace",
  snapshot: "workspace_snapshot",
  changes: "show_changes",
  handoff_poll: "wait_for_handoff",
  pro_export: "export_pro_context",
  agent_handoff: "handoff_to_agent",
  codex_handoff: "handoff_to_codex"
};

const registeredToolHandlersByServer = new WeakMap<object, Map<string, CodexToolHandler>>();
const workspaceToolPolicyByServer = new WeakMap<object, (name: string, args: any) => void>();
const telemetryByServer = new WeakMap<object, TelemetryRegistry>();
const resilienceStateByServer = new WeakMap<object, Map<string, string>>();
interface ToolLifecycle {
  before(name: string, args: Record<string, any>): Promise<void>;
  after(name: string, args: Record<string, any>, result?: any, error?: unknown): Promise<void>;
}
const toolLifecycleByServer = new WeakMap<object, ToolLifecycle>();

function rememberRegisteredToolHandler(server: McpServer, name: string, handler: CodexToolHandler): void {
  const key = server as object;
  const handlers = registeredToolHandlersByServer.get(key) ?? new Map<string, CodexToolHandler>();
  if (!registeredToolHandlersByServer.has(key)) registeredToolHandlersByServer.set(key, handlers);
  handlers.set(name, handler);
}

function registeredToolHandler(server: McpServer, name: string): CodexToolHandler | undefined {
  return registeredToolHandlersByServer.get(server as object)?.get(name);
}

function normalizeSupertoolAction(value: unknown): string {
  const raw = String(value ?? "list_actions").trim();
  const normalized = raw.toLowerCase().replace(/[\s-]+/g, "_");
  return SUPERTOOL_ACTION_ALIASES[normalized] ?? normalized;
}


function isContextPath(config: CodexProConfig, relPath: string): boolean {
  const normalized = relPath.split(path.sep).join("/").replace(/^\.\//, "");
  const contextDir = config.contextDir.replace(/^\.\//, "").replace(/\/$/, "");
  return normalized === contextDir || normalized.startsWith(`${contextDir}/`);
}

function assertWriteToolAllowed(config: CodexProConfig, relPath: string): void {
  if (config.writeMode === "workspace") return;
  if (config.writeMode === "handoff" && isContextPath(config, relPath)) return;
  if (config.writeMode === "handoff") {
    throw new CodexProError(
      `Source writes are disabled because CODEXPRO_WRITE_MODE=handoff. ` +
        `Use handoff_to_agent or handoff_to_codex, or write/edit/apply_patch only inside ${config.contextDir}/.`
    );
  }
  throw new CodexProError("write/edit/apply_patch tools are disabled because CODEXPRO_WRITE_MODE=off. handoff_to_agent and handoff_to_codex are still available for planning.");
}

function recordResilienceTelemetry(server: McpServer, name: string, args: any, result: any): void {
  const telemetry = telemetryByServer.get(server as object);
  if (!telemetry) return;
  const structured = result?.structuredContent;
  if (!structured || typeof structured !== "object" || Array.isArray(structured)) return;
  if (structured.execution_hint?.class === "async_preferred" || structured.routing?.recommendedExecution === "async") telemetry.record({ stage: "resilience", status: "ok", event: "async_routed", tool: name, reason: "deterministic execution guidance prefers a durable async primitive" });
  const batch = structured.batch;
  if (typeof args?.continuation_token === "string" && batch && typeof batch === "object") telemetry.record({ stage: "resilience", status: "ok", event: "batch_continued", tool: name, entityId: String(batch.id ?? args.continuation_token), reason: "foreground batch continuation advanced" });
  const job = structured.job;
  const jobId = typeof structured.job_id === "string" ? structured.job_id : (job && typeof job === "object" && typeof job.id === "string" ? job.id : undefined);
  const jobState = job && typeof job === "object" && typeof job.state === "string" ? job.state : undefined;
  if (!jobId || !jobState) return;
  const states = resilienceStateByServer.get(server as object) ?? new Map<string, string>();
  if (!resilienceStateByServer.has(server as object)) resilienceStateByServer.set(server as object, states);
  const previous = states.get(jobId);
  if ((name === "start_checks" || name === "start_verification") && !previous) telemetry.record({ stage: "resilience", status: "ok", event: "job_started", tool: name, entityId: jobId, reason: "registered structured verification job started" });
  if (jobState !== previous) {
    if (jobState === "completed") telemetry.record({ stage: "resilience", status: "ok", event: "job_completed", tool: name, entityId: jobId, reason: "structured job reached completed state" });
    if (jobState === "interrupted") telemetry.record({ stage: "resilience", status: "degraded", event: "job_interrupted", tool: name, entityId: jobId, reason: "structured job reached interrupted state" });
    states.set(jobId, jobState);
  }
}

function registerWrappedToolCompat(
  config: CodexProConfig,
  server: McpServer,
  name: string,
  options: Record<string, unknown>,
  handler: (args: any) => Promise<any> | any
): void {
  const wrapped = async (args: any) => {
    const started = Date.now();
    const telemetry = telemetryByServer.get(server as object);
    telemetry?.record({ stage: "request_arrival", status: "ok", tool: name, backend: "mcp_tool" });
    telemetry?.record({ stage: "dispatch", status: "ok", tool: name, backend: "mcp_tool" });
    try {
      const result = tagToolResult(await handler(args ?? {}), name, options);
      const status = result?.isError ? "error" : "ok";
      telemetry?.record({
        stage: "completion",
        status,
        tool: name,
        durationMs: Date.now() - started,
        resultBytes: Buffer.byteLength(JSON.stringify(result ?? {}), "utf8")
      });
      logToolCall(name, status, started);
      return result;
    } catch (error) {
      telemetry?.record({
        stage: "completion",
        status: "error",
        tool: name,
        durationMs: Date.now() - started,
        errorBoundary: error instanceof Error ? error.message : String(error)
      });
      const result = tagToolResult(errorResult(error), name, options);
      logToolCall(name, "error", started);
      return result;
    }
  };
  registerToolCompat(server, name, options, wrapped);
}

const MINIMAL_TOOL_NAMES = [
  SUPERTOOL_NAME,
  "server_config",
  "effective_policy",
  "connection_diagnostics",
  "tool_surface_diagnostics",
  "local_telemetry",
  "activity_log",
  "operation_status",
  "project_trust_status",
  "codexpro_self_test",
  "open_current_workspace",
  "open_workspace",
  "read",
  "write",
  "edit",
  "prepare_change_set",
  "apply_change_set",
  "revert_operation",
  "restore_checkpoint",
  "apply_patch",
  "import_file",
  "extract_archive",
  "export_file",
  "bash",
  "run_checks",
  "verify_changes",
  "show_changes"
] as const;

const STANDARD_TOOL_NAMES = [
  ...MINIMAL_TOOL_NAMES,
  "start_workspace_process",
  "workspace_process_status",
  "read_workspace_process_output",
  "stop_workspace_process",
  "start_checks",
  "start_verification",
  "job_status",
  "list_jobs",
  "read_job_output",
  "cancel_job",
  "resume_job",
  "inspect_workspace",
  "tree",
  "search",
  "find_files",
  "code_intelligence_status",
  "inspect_archive",
  "read_document",
  "read_notebook",
  "inspect_table",
  "inspect_dependency",
  "read_many",
  "search_many",
  "gather_context",
  "prepare_subtask_context",
  "instructions_for_path",
  "workspace_events",
  "save_task_snapshot",
  "load_task_snapshot",
  "load_skill",
  "view_image",
  "read_handoff",
  "wait_for_handoff",
  "export_pro_context",
  "handoff_to_agent"
] as const;

const FULL_TOOL_NAMES = [
  SUPERTOOL_NAME,
  "server_config",
  "effective_policy",
  "connection_diagnostics",
  "tool_surface_diagnostics",
  "local_telemetry",
  "activity_log",
  "operation_status",
  "project_trust_status",
  "codexpro_self_test",
  "codexpro_inventory",
  "load_skill",
  "list_workspaces",
  "open_current_workspace",
  "open_workspace",
  "workspace_snapshot",
  "inspect_workspace",
  "tree",
  "search",
  "find_files",
  "code_intelligence_status",
  "inspect_archive",
  "read_document",
  "read_notebook",
  "inspect_table",
  "inspect_dependency",
  "probe_local_service",
  "scratch_artifact",
  "challenge_tests",
  "simulate_contract",
  "read_many",
  "search_many",
  "gather_context",
  "prepare_subtask_context",
  "instructions_for_path",
  "workspace_events",
  "save_task_snapshot",
  "load_task_snapshot",
  "read",
  "view_image",
  "write",
  "edit",
  "prepare_change_set",
  "apply_change_set",
  "revert_operation",
  "restore_checkpoint",
  "apply_patch",
  "import_file",
  "extract_archive",
  "export_file",
  "bash",
  "run_checks",
  "verify_changes",
  "start_checks",
  "start_verification",
  "start_workspace_process",
  "workspace_process_status",
  "read_workspace_process_output",
  "stop_workspace_process",
  "job_status",
  "list_jobs",
  "read_job_output",
  "cancel_job",
  "resume_job",
  "goal_status",
  "list_goals",
  "propose_goal",
  "approve_goal",
  "start_goal",
  "pause_goal",
  "resume_goal",
  "cancel_goal",
  "review_goal",
  "project_goal",
  "codegraph_sync",
  "git_history",
  "git_show",
  "git_blame",
  "package_graph",
  "change_impact",
  "preflight_changes",
  "git_stage",
  "git_commit",
  "git_push",
  "git_status",
  "git_diff",
  "show_changes",
  "read_handoff",
  "wait_for_handoff",
  "codex_context",
  "export_pro_context",
  "handoff_to_agent",
  "handoff_to_codex"
] as const;

const CONNECTION_TEST_HIDDEN_TOOLS = new Set<string>([
  SUPERTOOL_NAME,
  "codexpro_self_test",
  "write",
  "edit",
  "prepare_change_set",
  "apply_change_set",
  "revert_operation",
  "restore_checkpoint",
  "apply_patch",
  "import_file",
  "extract_archive",
  "export_file",
  "bash",
  "run_checks",
  "verify_changes",
  "start_checks",
  "start_verification",
  "start_workspace_process",
  "workspace_process_status",
  "read_workspace_process_output",
  "stop_workspace_process",
  "cancel_job",
  "resume_job",
  "codegraph_sync",
  "git_stage",
  "git_commit",
  "git_push",
  "save_task_snapshot",
  "export_pro_context",
  "handoff_to_agent",
  "handoff_to_codex"
]);

const BASH_DEPENDENT_TOOL_NAMES = new Set<string>([
  "bash",
  "run_checks",
  "verify_changes",
  "start_checks",
  "start_verification",
  "start_workspace_process",
  "workspace_process_status",
  "read_workspace_process_output",
  "stop_workspace_process",
  "resume_job"
]);

const HOST_ONLY_EXECUTION_TOOLS = new Set<string>(["start_checks", "start_verification", "resume_job", "start_goal", "resume_goal"]);

const GOAL_TOOL_NAMES = new Set<string>([
  "goal_status", "list_goals", "propose_goal", "approve_goal", "start_goal",
  "pause_goal", "resume_goal", "cancel_goal", "review_goal", "project_goal"
]);

function codexSessionToolNames(config: CodexProConfig): string[] {
  if (config.codexSessions === "off") return [];
  return config.codexSessions === "read"
    ? ["codex_sessions", "read_codex_session", "search_codex_session", "read_codex_session_around"]
    : ["codex_sessions"];
}

export function toolNamesForMode(config: CodexProConfig): string[] {
  const names: string[] =
    config.toolMode === "full"
      ? [...FULL_TOOL_NAMES]
      : config.toolMode === "minimal"
        ? [...MINIMAL_TOOL_NAMES]
        : [...STANDARD_TOOL_NAMES];
  if (config.bashMode === "off") {
    for (const bashTool of BASH_DEPENDENT_TOOL_NAMES) {
      const toolIndex = names.indexOf(bashTool);
      if (toolIndex !== -1) names.splice(toolIndex, 1);
    }
  }
  if (config.executionBackend !== "host") {
    for (const name of HOST_ONLY_EXECUTION_TOOLS) { const index = names.indexOf(name); if (index !== -1) names.splice(index, 1); }
  }
  if (config.writeMode !== "workspace") {
    for (const writeTool of ["write", "edit", "prepare_change_set", "apply_change_set", "revert_operation", "restore_checkpoint", "apply_patch", "import_file", "extract_archive", "git_stage", "git_commit", "git_push"]) {
      const toolIndex = names.indexOf(writeTool);
      if (toolIndex !== -1) names.splice(toolIndex, 1);
    }
  }
  if (!config.allowGitPush) { const pushIndex = names.indexOf("git_push"); if (pushIndex !== -1) names.splice(pushIndex, 1); }
  if (!config.codeGraphEnabled || config.writeMode !== "workspace") { const syncIndex = names.indexOf("codegraph_sync"); if (syncIndex !== -1) names.splice(syncIndex, 1); }
  if (!config.artifactExportEnabled) { const exportIndex = names.indexOf("export_file"); if (exportIndex !== -1) names.splice(exportIndex, 1); }
  if (!config.localServiceProbeEnabled) { const probeIndex = names.indexOf("probe_local_service"); if (probeIndex !== -1) names.splice(probeIndex, 1); }
  if (!testingLabAvailable(config)) { const index = names.indexOf("challenge_tests"); if (index !== -1) names.splice(index, 1); }
  if (!scratchAvailable(config)) { const index = names.indexOf("scratch_artifact"); if (index !== -1) names.splice(index, 1); }
  const goalsAvailable = config.goalsEnabled && config.writeMode === "workspace" && config.bashMode !== "off" && !config.connectionTest && goalPlatformStatus(config.goalDir).available;
  if (!goalsAvailable) {
    for (const goalTool of GOAL_TOOL_NAMES) { const goalIndex = names.indexOf(goalTool); if (goalIndex !== -1) names.splice(goalIndex, 1); }
  }
  if (config.writeMode === "handoff" && !names.includes("handoff_to_agent")) names.push("handoff_to_agent");
  if (!config.analysisEnabled) {
    const analysisIndex = names.indexOf("inspect_workspace");
    if (analysisIndex !== -1) names.splice(analysisIndex, 1);
  }
  if (config.connectionTest) {
    for (const hiddenTool of CONNECTION_TEST_HIDDEN_TOOLS) {
      const toolIndex = names.indexOf(hiddenTool);
      if (toolIndex !== -1) names.splice(toolIndex, 1);
    }
  }
  for (const name of codexSessionToolNames(config)) {
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

const MINIMAL_TOOLS = new Set<string>(MINIMAL_TOOL_NAMES);
const STANDARD_TOOLS = new Set<string>(STANDARD_TOOL_NAMES);
const registeredToolNamesByServer = new WeakMap<object, string[]>();

function rememberRegisteredTool(server: McpServer, name: string): void {
  const key = server as object;
  const names = registeredToolNamesByServer.get(key) ?? [];
  if (!registeredToolNamesByServer.has(key)) registeredToolNamesByServer.set(key, names);
  if (!names.includes(name)) names.push(name);
}

export function registeredToolNames(server: McpServer): string[] {
  return [...(registeredToolNamesByServer.get(server as object) ?? [])];
}

function testingLabAvailable(config: CodexProConfig): boolean {
  return config.toolMode === "full" && config.writeMode === "workspace" && config.bashMode !== "off" && !config.connectionTest && config.executionBackend === "host";
}

function scratchAvailable(config: CodexProConfig): boolean {
  return testingLabAvailable(config) && config.bashMode === "full";
}

function shouldRegisterTool(config: CodexProConfig, name: string): boolean {
  if (name === "scratch_artifact") return scratchAvailable(config);
  if (name === "challenge_tests") return testingLabAvailable(config);
  if (name === "simulate_contract") return config.toolMode === "full";
  if (config.connectionTest && CONNECTION_TEST_HIDDEN_TOOLS.has(name)) return false;
  if (BASH_DEPENDENT_TOOL_NAMES.has(name) && config.bashMode === "off") return false;
  if (HOST_ONLY_EXECUTION_TOOLS.has(name) && config.executionBackend !== "host") return false;
  if (["write", "edit", "prepare_change_set", "apply_change_set", "revert_operation", "restore_checkpoint", "apply_patch", "import_file", "extract_archive", "git_stage", "git_commit", "git_push"].includes(name) && config.writeMode !== "workspace") return false;
  if (name === "git_push" && !config.allowGitPush) return false;
  if (name === "codegraph_sync" && (!config.codeGraphEnabled || config.writeMode !== "workspace")) return false;
  if (name === "export_file" && !config.artifactExportEnabled) return false;
  if (name === "probe_local_service" && (!config.localServiceProbeEnabled || config.toolMode !== "full")) return false;
  if (GOAL_TOOL_NAMES.has(name)) {
    if (!config.goalsEnabled || config.writeMode !== "workspace" || config.bashMode === "off" || config.connectionTest) return false;
    if (!goalPlatformStatus(config.goalDir).available) return false;
  }
  if (name === "codex_sessions") return config.codexSessions !== "off";
  if (["read_codex_session", "search_codex_session", "read_codex_session_around"].includes(name)) return config.codexSessions === "read";
  if (name === "inspect_workspace" && !config.analysisEnabled) return false;
  if (name === "handoff_to_agent" && config.writeMode === "handoff") return true;
  if (config.toolMode === "full") return true;
  if (config.toolMode === "minimal") return MINIMAL_TOOLS.has(name);
  return STANDARD_TOOLS.has(name);
}

function registerCodexTool(
  config: CodexProConfig,
  server: McpServer,
  name: string,
  options: Record<string, unknown>,
  handler: CodexToolHandler
): void {
  if (!shouldRegisterTool(config, name)) return;
  const validatedHandler: CodexToolHandler = async (args) => {
    const validatedArgs = validateToolArgs(name, options, args);
    workspaceToolPolicyByServer.get(server as object)?.(name, validatedArgs);
    const lifecycle = toolLifecycleByServer.get(server as object);
    await lifecycle?.before(name, validatedArgs);
    try {
      const result = await handler(validatedArgs);
      await lifecycle?.after(name, validatedArgs, result);
      return result;
    } catch (error) {
      await lifecycle?.after(name, validatedArgs, undefined, error);
      throw error;
    }
  };
  registerWrappedToolCompat(config, server, name, descriptorOptionsForConfig(config, name, options), validatedHandler);
  rememberRegisteredTool(server, name);
  rememberRegisteredToolHandler(server, name, validatedHandler);
}

export function serverInstructions(config: CodexProConfig): string {
  const available = new Set(toolNamesForMode(config));
  const has = (...names: string[]) => names.every(name => available.has(name));
  const editInstruction =
    config.connectionTest
      ? "4. Connection test mode is read-only. Write, patch, export, and handoff-writing tools are unavailable."
      : config.writeMode === "workspace"
      ? "4. Edit source files with write/edit/apply_patch. After edits, call show_changes once for git status, diff stats, and review diff."
      : config.writeMode === "handoff"
        ? "4. Source writes are disabled and generic write/edit/apply_patch tools are unavailable. Use handoff_to_agent/handoff_to_codex for plans."
        : "4. Write/edit/apply_patch tools are disabled. Do not attempt direct file writes; use handoff or context export workflows instead.";
  const bashInstruction =
    config.bashMode === "off"
      ? "5. Bash is disabled and the bash tool is unavailable. Do not attempt shell commands."
      : config.bashMode === "full"
        ? "5. Full Bash access is enabled for this explicitly trusted local workspace. The safe-Bash allowlist does not apply, but Full Access accident guards reject selected destructive commands. Use shell commands needed for the user's request, including project scripts, Git operations, and local developer CLIs, while respecting user, project, and platform safety/authorization boundaries. Prefer dedicated CodexPro tools when they provide the same operation more precisely."
        : "5. Bash is in safe mode. Use it only for meaningful allowlisted verification commands such as npm test, npm run build, lint, typecheck, or an existing project script.";
  const routingInstruction = [has("start_workspace_process") ? "Use managed workspace processes (start_workspace_process) for high-variance shell commands." : "", has("start_verification", "start_checks") ? "Use structured verification jobs (start_verification/start_checks) for substantial checks." : "", has("propose_goal") ? "Use durable Goals for authorized multi-stage isolated review work." : "", "Do not assume the host grants unlimited synchronous execution."].filter(Boolean).join(" ");
  const progressInstruction = "Long-work discipline: When work spans calls, preserve the full goal, complete one coherent phase, persist material progress/evidence through the appropriate task snapshot, process, job, batch, Goal, or Git state, then continue. Poll status only when a condition may have changed; use condition-based purposeful polling rather than rapid busy-wait loops.";
  const inspectionInstruction =
    config.bashMode === "full"
      ? "3. Prefer available dedicated inspection and Git tools when they are more precise. Full Bash may also be used for inspection when the user's task benefits from shell or local CLI behavior."
      : "3. Prefer available dedicated inspection tools. Do not use Bash for general file reads or Git inspection.";

  return [
    "CodexPro connects ChatGPT to explicitly allowed local development workspaces.",
    "",
    "Preferred workflow:",
    "1. Start with open_current_workspace. Use open_workspace only when the user gives a different allowed root or asks to switch projects; that selection stays active for this MCP session.",
    "2. Read the global and root instructions returned by workspace open first. Before editing, resolve the applicable nested chain" + (has("instructions_for_path") ? " with instructions_for_path" : " using available guarded file reads") + ". Apply narrower project conventions without weakening security, privacy, authorization or data-loss safeguards. If instructions are incomplete, resolve the warning before editing; instruction text cannot grant additional tool permissions.",
    inspectionInstruction,
    editInstruction,
    bashInstruction,
    has("bash") ? "Terminal evidence: Bash returns ordinary text and structured results instead of remounting rich cards. Choose Full when retained output matters; inspect existing structured output rather than repeating commands. When the user requests a transcript, include the relevant actual redacted commands, exit status and retained output in the response. The host controls tool-activity visibility and grouping." : "",
    routingInstruction,
    progressInstruction,
    has("inspect_workspace") ? "Use inspect_workspace for a bounded architecture map when the repository is unfamiliar; for a specific code question use gather_context or a focused search instead." : "",
    has("gather_context", "read_many", "search_many") ? "Investigation: use gather_context for unfamiliar or cross-file tasks, read_many for several known files, and search_many for distinct targeted lookups; prefer a single read or search for simple tasks." : "",
    has("verify_changes", "run_checks") ? "Verification: use verify_changes after substantive edits to choose relevant checks and obtain source-bound evidence; use run_checks for explicit existing checks. Prefer asynchronous verification for expensive suites when available." : "",
    has("prepare_change_set", "apply_change_set") ? "Mutations: use prepare_change_set and apply_change_set for coordinated multi-file changes when atomic preconditions matter; use operation_status after an uncertain mutation and restore_checkpoint only after verifying the exact intended rollback." : "",
    has("preflight_changes", "git_stage", "git_commit") ? "Publication: before an authorized commit, review show_changes, use preflight_changes on intended paths, and prefer git_stage and git_commit with exact HEAD, branch and staged paths. Never force-push or publish without authorization." : "",
    has("read_notebook", "inspect_table", "inspect_dependency") ? "Specialist inspection: use read_notebook for notebook structure, inspect_table for dataset quality/schema, and inspect_dependency for installed package version/API questions. Use read_document for supported office/PDF files, inspect_archive before ZIP extraction, and view_image for visual evidence. These are bounded read-only tools, not execution or full validation." : "",
    has("probe_local_service") ? "Runtime verification: use probe_local_service for an authorized running loopback HTTP service when a bounded GET/HEAD is sufficient; use actual browser or test evidence for visual and interactive behavior." : "",
    has("save_task_snapshot", "load_task_snapshot") ? "Continuity: use save_task_snapshot for substantial cross-session work, and load_task_snapshot when resuming a known checkpoint; verify current repository state before further edits." : "",
    has("scratch_artifact") ? "Temporary files: use scratch_artifact create for disposable task files; preview and remove only that issued artifact ID after work and child processes finish. Never bypass a blocked cleanup or use raw recursive deletion." : "",
    has("connection_diagnostics", "tool_surface_diagnostics") ? "Diagnostics: use connection_diagnostics for transport failures and tool_surface_diagnostics when a capability is absent; do not repeatedly probe a healthy connection." : "",
    testingLabAvailable(config) ? "Testing: after ordinary checks pass, use challenge_tests discovery for substantial correctness-critical changes, regression fixes, or uncertain test coverage. Run one to four meaningful replacements only in trusted dependency-ready disposable tests; report survived or inconclusive results honestly. Skip trivial/docs-only changes or unavailable compatible checks." : "",
    has("simulate_contract") ? "API testing: use simulate_contract for changes to API clients, structured AI outputs, response validation, or error/retry handling when a supported local schema exists. Exercise returned fixtures with actual assertions; fixture generation alone is not verification." : "",
    "6. Keep tool calls minimal. Prefer targeted inspection plus show_changes instead of repeated broad inspection calls.",
    config.codexSessions !== "off"
      ? `7. Codex session history access is enabled in ${config.codexSessions} mode. Use it only when the user asks for local Codex session history.`
      : "",
    config.requireBashSession && config.bashSessionId
      ? `8. Bash session guard is enabled. Every bash call must include session_id="${config.bashSessionId}".`
      : config.bashSessionId
        ? `8. Bash session label for this server is "${config.bashSessionId}".`
        : "",
    "",
    `Current modes: tool=${config.toolMode}, bash=${config.bashMode}, write=${config.writeMode}.`
  ].filter(Boolean).join("\n");
}

function limitInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function parseBool(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (value === undefined || value === null) return fallback;
  return ["1", "true", "yes", "y"].includes(String(value).toLowerCase());
}

function diffBlock(diff: string): string {
  return `\n\n\`\`\`diff\n${diff}\n\`\`\``;
}

function diffStats(diff: string): { additions: number; deletions: number; changed: boolean } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions, changed: Boolean(diff.trim()) };
}

function reviewCheckpointKey(workspace: Workspace, options: { path?: string; staged: boolean }): string {
  return `${workspace.id}\0${options.path ?? ""}\0${options.staged ? "staged" : "unstaged"}`;
}

function reviewFingerprint(status: string, diff: string): string {
  return createHash("sha256").update(status).update("\0").update(diff).digest("hex");
}

type UntrackedReviewState = {
  fingerprint: string;
  diff: string;
  additions: number;
  reviewedFiles: number;
  truncated: boolean;
};

function syntheticDiffPath(prefix: "a" | "b", relPath: string): string {
  const value = `${prefix}/${relPath.replaceAll("\\", "/")}`;
  return /^[A-Za-z0-9._/@+-]+$/.test(value) ? value : JSON.stringify(value);
}

function syntheticUntrackedDiff(relPath: string, text: string): { diff: string; additions: number } {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const trailingNewline = normalized.endsWith("\n");
  const lines = normalized.length ? normalized.split("\n") : [];
  if (trailingNewline) lines.pop();
  const aPath = syntheticDiffPath("a", relPath);
  const bPath = syntheticDiffPath("b", relPath);
  const header = [`diff --git ${aPath} ${bPath}`, "new file mode 100644", "--- /dev/null", `+++ ${bPath}`];
  if (!lines.length) return { diff: header.join("\n"), additions: 0 };
  const body = lines.map((line) => `+${line}`).join("\n");
  const noNewline = trailingNewline ? "" : "\n\\ No newline at end of file";
  return { diff: `${header.join("\n")}\n@@ -0,0 +1,${lines.length} @@\n${body}${noNewline}`, additions: lines.length };
}

async function untrackedReviewState(config: CodexProConfig, guard: PathGuard, workspace: Workspace, changedFiles: string[], diffBudgetBytes: number): Promise<UntrackedReviewState> {
  const hash = createHash("sha256");
  const roots = changedFiles.map((line) => line.match(/^\?\?\s+(.+)$/)?.[1]).filter((value): value is string => Boolean(value)).map(decodeGitQuotedPath);
  const maxEntries = Math.max(1, Math.min(config.maxOperationFiles, 512));
  const maxPerRoot = Math.max(1, Math.floor(maxEntries / Math.max(1, roots.length)));
  const fingerprintByteBudget = Math.max(0, Math.min(config.maxReadBytes, config.maxOperationBytes));
  let fingerprintBytes = 0;
  let visited = 0;
  let reviewedFiles = 0;
  let additions = 0;
  let usedDiffBytes = 0;
  let truncated = false;
  const diffParts: string[] = [];

  const visit = async (relPath: string, rootCounter: { count: number }): Promise<void> => {
    if (visited >= maxEntries || rootCounter.count >= maxPerRoot) { truncated = true; return; }
    visited += 1;
    rootCounter.count += 1;
    hash.update(relPath).update("\0");
    try {
      const resolved = guard.resolve(workspace, relPath);
      const stat = await fsp.lstat(resolved.absPath);
      const kind = stat.isDirectory() ? "dir" : stat.isFile() ? "file" : stat.isSymbolicLink() ? "symlink" : "other";
      hash.update(kind).update("\0").update(String(stat.size)).update("\0").update(String(stat.mtimeMs)).update("\0");
      if (stat.isSymbolicLink()) {
        hash.update(await fsp.readlink(resolved.absPath)).update("\0");
        return;
      }
      if (stat.isDirectory()) {
        const entries = (await fsp.readdir(resolved.absPath, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (visited >= maxEntries || rootCounter.count >= maxPerRoot) { truncated = true; break; }
          const childRel = path.posix.join(relPath.replace(/\/+$/, ""), entry.name);
          await visit(childRel, rootCounter);
        }
        return;
      }
      if (!stat.isFile()) return;
      reviewedFiles += 1;
      let bytes: Buffer | undefined;
      if (stat.size <= config.maxReadBytes && (fingerprintBytes + stat.size <= fingerprintByteBudget || diffBudgetBytes > usedDiffBytes)) {
        bytes = await fsp.readFile(resolved.absPath);
      }
      if (bytes && fingerprintBytes + bytes.length <= fingerprintByteBudget) {
        hash.update(bytes);
        fingerprintBytes += bytes.length;
      }
      if (!bytes || bytes.includes(0) || diffBudgetBytes <= usedDiffBytes) return;
      const currentText = redactSensitiveText(bytes.toString("utf8"));
      const synthetic = syntheticUntrackedDiff(relPath, currentText);
      const candidateBytes = Buffer.byteLength(synthetic.diff, "utf8") + (diffParts.length ? 1 : 0);
      if (usedDiffBytes + candidateBytes > diffBudgetBytes) { truncated = true; return; }
      diffParts.push(synthetic.diff);
      usedDiffBytes += candidateBytes;
      additions += synthetic.additions;
    } catch (error) {
      hash.update(errorText(error));
    } finally {
      hash.update("\0");
    }
  };

  for (const root of roots) await visit(root, { count: 0 });
  if (truncated) hash.update("truncated");
  return { fingerprint: hash.digest("hex"), diff: diffParts.join("\n"), additions, reviewedFiles, truncated };
}

function normalizeGitOutput(output: string): string {
  return output.trim() === "(no output)" ? "" : output;
}

function decodeGitQuotedPath(pathText: string): string {
  const input = pathText.startsWith('"') && pathText.endsWith('"') ? pathText.slice(1, -1) : pathText;
  let decoded = "";
  let escapedBytes: number[] = [];
  const flushEscapedBytes = () => {
    if (!escapedBytes.length) return;
    decoded += Buffer.from(escapedBytes).toString("utf8");
    escapedBytes = [];
  };
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (char !== "\\") {
      flushEscapedBytes();
      decoded += char;
      continue;
    }
    i += 1;
    const escaped = input[i];
    if (escaped === undefined) throw new CodexProError(`Invalid quoted Git path: ${pathText}`);
    if (/[0-7]/.test(escaped)) {
      let octal = escaped;
      for (let j = 0; j < 2 && i + 1 < input.length && /[0-7]/.test(input[i + 1]); j += 1) {
        i += 1;
        octal += input[i];
      }
      escapedBytes.push(Number.parseInt(octal, 8));
    } else {
      flushEscapedBytes();
      decoded += ({ a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" } as Record<string, string>)[escaped] ?? escaped;
    }
  }
  flushEscapedBytes();
  return decoded;
}

function stripPatchPathComponents(filePath: string, stripComponents: number): string {
  if (path.isAbsolute(filePath) || path.win32.isAbsolute(filePath)) return filePath;
  let stripped = filePath;
  for (let i = 0; i < stripComponents; i += 1) {
    const slash = stripped.indexOf("/");
    if (slash < 0) return stripped;
    stripped = stripped.slice(slash + 1);
  }
  return stripped;
}

function normalizePatchPath(rawPath: string, stripComponents = 1): string | undefined {
  const raw = rawPath.trim().split("\t")[0]?.trim();
  if (!raw || raw === "/dev/null") return undefined;
  const unquoted = raw.startsWith('"') && raw.endsWith('"') ? decodeGitQuotedPath(raw.slice(1, -1)) : raw;
  return stripPatchPathComponents(unquoted, stripComponents);
}

function patchHasSymlinkMode(patch: string): boolean {
  return patch.split(/\r?\n/).some((line) => /^(?:new|old|deleted) file mode 120000\s*$/.test(line) || /^new mode 120000\s*$/.test(line) || /^old mode 120000\s*$/.test(line));
}

function patchTouchedPaths(patch: string): string[] {
  const paths = new Set<string>();
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      const normalized = normalizePatchPath(line.slice(4));
      if (normalized) paths.add(normalized);
    } else if (line.startsWith("rename from ") || line.startsWith("rename to ") || line.startsWith("copy from ") || line.startsWith("copy to ")) {
      const normalized = normalizePatchPath(line.replace(/^(?:rename|copy) (?:from|to) /, ""), 0);
      if (normalized) paths.add(normalized);
    }
  }
  return [...paths];
}

function gitApplyWorkspaceContext(workspace: Workspace, maxOutputBytes: number): { cwd: string; directoryArgs: string[] } {
  const options = {
    cwd: workspace.root,
    encoding: "utf8" as const,
    maxBuffer: maxOutputBytes,
    env: { ...process.env, NO_COLOR: "1" }
  };
  const topLevel = spawnSync("git", ["rev-parse", "--show-toplevel"], options);
  const prefixResult = spawnSync("git", ["rev-parse", "--show-prefix"], options);
  if (topLevel.error || topLevel.status !== 0 || prefixResult.error || prefixResult.status !== 0) {
    return { cwd: workspace.root, directoryArgs: [] };
  }
  const cwd = topLevel.stdout.trim();
  const prefix = prefixResult.stdout.trim().replace(/\/+$/, "");
  if (!cwd || prefix.startsWith("../") || path.posix.isAbsolute(prefix)) {
    return { cwd: workspace.root, directoryArgs: [] };
  }
  return { cwd, directoryArgs: prefix ? [`--directory=${prefix}`] : [] };
}

function gitApplyWasSkipped(result: ReturnType<typeof spawnSync>): boolean {
  return /(?:^|[\r\n])Skipped patch ['"]/i.test(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

async function applyWorkspacePatch(
  config: CodexProConfig,
  guard: PathGuard,
  workspace: Workspace,
  patch: string
): Promise<{ paths: string[]; stdout: string; stderr: string; diff: string; additions: number; deletions: number; changed: boolean }> {
  if (!patch.trim()) throw new CodexProError("patch is required.");
  if (Buffer.byteLength(patch, "utf8") > config.maxWriteBytes) {
    throw new CodexProError(`Patch is too large. Limit: ${config.maxWriteBytes} bytes.`);
  }
  const addedLines = patch.split(/\r?\n/).filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
  const patchSecret = introducedSecretFindings("", addedLines.join("\n"))[0];
  if (patchSecret) throw new CodexProError(`Secret-looking content is blocked: ${patchSecret.category} found in added patch lines; apply_patch blocked without revealing values.`);
  if (patchHasSymlinkMode(patch)) {
    throw new CodexProError("Symlink patches are blocked from apply_patch.");
  }

  const paths = patchTouchedPaths(patch);
  if (!paths.length) throw new CodexProError("Patch must include at least one file path.");
  const absPaths: string[] = [];
  for (const touchedPath of paths) {
    absPaths.push(guard.resolve(workspace, touchedPath, { forWrite: true }).absPath);
    assertWriteToolAllowed(config, touchedPath);
  }

  return withFileWriteLocks(absPaths, () => {
    for (const touchedPath of paths) {
      guard.resolve(workspace, touchedPath, { forWrite: true });
      assertWriteToolAllowed(config, touchedPath);
    }

    const gitApply = gitApplyWorkspaceContext(workspace, config.maxOutputBytes);
    const check = spawnSync("git", ["apply", "--check", "--verbose", "--whitespace=nowarn", ...gitApply.directoryArgs], {
      cwd: gitApply.cwd,
      input: patch,
      encoding: "utf8",
      maxBuffer: config.maxOutputBytes,
      env: { ...process.env, NO_COLOR: "1" }
    });
    if (check.error || check.status !== 0 || gitApplyWasSkipped(check)) {
      throw new CodexProError(
        redactSensitiveText(
          check.stderr?.trim() || check.stdout?.trim() || check.error?.message || "git apply --check failed or skipped a workspace path"
        )
      );
    }

    const applied = spawnSync("git", ["apply", "--verbose", "--whitespace=nowarn", ...gitApply.directoryArgs], {
      cwd: gitApply.cwd,
      input: patch,
      encoding: "utf8",
      maxBuffer: config.maxOutputBytes,
      env: { ...process.env, NO_COLOR: "1" }
    });
    if (applied.error || applied.status !== 0 || gitApplyWasSkipped(applied)) {
      throw new CodexProError(
        redactSensitiveText(applied.stderr?.trim() || applied.stdout?.trim() || applied.error?.message || "git apply failed or skipped a workspace path")
      );
    }

    const diff = redactSensitiveText(patch.trimEnd());
    const stats = diffStats(diff);
    return {
      paths,
      stdout: redactSensitiveText(applied.stdout?.trim() || ""),
      stderr: redactSensitiveText(applied.stderr?.trim() || ""),
      diff,
      additions: stats.additions,
      deletions: stats.deletions,
      changed: true
    };
  });
}

function looksLikeGitError(output: string): boolean {
  const trimmed = output.trim();
  const lower = trimmed.toLowerCase();
  return (
    trimmed.startsWith("fatal:") ||
    trimmed.startsWith("error:") ||
    trimmed.startsWith("git unavailable or failed:") ||
    trimmed.startsWith("git exited with status") ||
    trimmed.startsWith("usage: git ") ||
    lower.includes("not a git repository")
  );
}

function previewText(value: string, maxLines = 40, maxChars = 12_000): string {
  const lines = value.replace(/\r\n/g, "\n").split("\n").slice(0, maxLines).join("\n");
  return lines.length > maxChars ? `${lines.slice(0, maxChars)}\n...[preview truncated]` : lines;
}

function changedStatusLines(status: string): string[] {
  return status
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line !== "(no output)" && !line.startsWith("##"));
}

function changedPathsFromStatus(lines: string[]): string[] {
  const paths: string[] = [];
  for (const line of lines) {
    let raw: string;
    if (line.startsWith("?? ")) raw = line.slice(3).trim();
    else if (line.includes("\t")) raw = line.split("\t").pop()?.trim() ?? "";
    else if (/^.{2}\s/.test(line)) raw = line.slice(3).trim();
    else continue;
    if (raw.includes(" -> ")) raw = raw.split(" -> ").pop() ?? raw;
    const decoded = decodeGitQuotedPath(raw);
    if (decoded && !paths.includes(decoded)) paths.push(decoded);
  }
  return paths;
}

function jsonlEvent(event: string, data: Record<string, unknown>): string {
  return JSON.stringify({ ts: new Date().toISOString(), event, ...data }) + "\n";
}

function cleanOneLine(value: unknown, fallback: string, maxLength = 120): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, maxLength);
}

function normalizeAgentId(value: unknown): string {
  const agent = cleanOneLine(value, "custom", 64).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(agent)) {
    throw new CodexProError("agent must use only lowercase letters, numbers, dots, underscores, or hyphens.");
  }
  return agent;
}

function displayAgentName(agent: string, agentName?: unknown): string {
  const explicit = cleanOneLine(agentName, "", 80);
  if (explicit) return explicit;
  if (agent === "codex") return "Codex";
  if (agent === "opencode") return "OpenCode";
  if (agent === "pi") return "Pi";
  return agent;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function agentCommandHint(agent: string, planPath: string, model?: string): string {
  const modelArg = model ? ` --model ${shellQuote(model)}` : " --model '<provider/model>'";
  const quotedPlanPath = shellQuote(planPath);
  if (agent === "opencode") return `opencode run${modelArg} "$(cat ${quotedPlanPath})"`;
  if (agent === "pi") return `pi run${modelArg} "$(cat ${quotedPlanPath})"`;
  if (agent === "codex") return `Read ${planPath} and execute it in small, reviewable steps.`;
  return `Run your local implementation agent manually with ${planPath} as the task input.`;
}

async function readRawTextFileBounded(config: CodexProConfig, guard: PathGuard, workspace: Workspace, filePath: string): Promise<string> {
  const resolved = guard.resolve(workspace, filePath);
  await guard.assertTextFile(resolved.absPath, config.maxReadBytes);
  return fsp.readFile(resolved.absPath, "utf8");
}

function buildAgentPlanBody(options: {
  title: string;
  plan: string;
  workspace: Workspace;
  agent: string;
  agentName: string;
  model?: string;
  statusPath: string;
  diffPath: string;
  executionLogPath: string;
}): string {
  const modelLine = options.model ? `Model: ${options.model}\n` : "";
  return `# ${options.title}

Updated: ${new Date().toISOString()}
Workspace: ${options.workspace.root}
Target agent: ${options.agentName} (${options.agent})
${modelLine}
## Plan

${options.plan.trim()}

## Implementation contract

- Work from this plan in small, reviewable steps.
- Keep edits scoped to the requested task and existing project conventions.
- Run focused verification before handing work back.
- Update ${options.statusPath} with files touched, checks run, results, blockers, and review notes.
- Save the final review diff to ${options.diffPath} when practical.
`;
}

async function writeAgentHandoff(
  config: CodexProConfig,
  guard: PathGuard,
  workspace: Workspace,
  options: {
    agent: string;
    agentName?: string;
    model?: string;
    title: string;
    plan: string;
    append: boolean;
    eventName: string;
  }
): Promise<{
  agent: string;
  agentName: string;
  model?: string;
  title: string;
  planPath: string;
  statusPath: string;
  diffPath: string;
  logPath: string;
  executionLogPath: string;
  prompt: string;
  writeResult: Awaited<ReturnType<typeof writeTextFile>>;
}> {
  await ensureAiBridge(config, guard, workspace);
  const agent = normalizeAgentId(options.agent);
  const agentName = displayAgentName(agent, options.agentName);
  const model = options.model ? cleanOneLine(options.model, "", 120) : undefined;
  const plan = String(options.plan ?? "").trim();
  if (!plan) throw new CodexProError("plan must not be empty.");
  const planPath = `${config.contextDir}/current-plan.md`;
  const statusPath = `${config.contextDir}/agent-status.md`;
  const legacyCodexStatusPath = `${config.contextDir}/codex-status.md`;
  const diffPath = `${config.contextDir}/implementation-diff.patch`;
  const logPath = `${config.contextDir}/session-log.jsonl`;
  const executionLogPath = `${config.contextDir}/execution-log.jsonl`;
  const body = buildAgentPlanBody({
    title: options.title,
    plan,
    workspace,
    agent,
    agentName,
    model,
    statusPath,
    diffPath,
    executionLogPath
  });

  let content = body;
  if (options.append) {
    const raw = await readRawTextFileBounded(config, guard, workspace, planPath);
    content = `${raw.trimEnd()}\n\n---\n\n${body}`;
  }

  const writeResult = await writeTextFile(config, guard, workspace, planPath, content, { createDirs: true, overwrite: true });
  const event = {
    agent,
    agent_name: agentName,
    model,
    title: options.title,
    plan_path: planPath,
    status_path: statusPath,
    diff_path: diffPath
  };
  const logResolved = guard.resolve(workspace, logPath, { forWrite: true });
  const executionLogResolved = guard.resolve(workspace, executionLogPath, { forWrite: true });
  await fsp.appendFile(logResolved.absPath, jsonlEvent(options.eventName, event), "utf8");
  await fsp.appendFile(executionLogResolved.absPath, jsonlEvent(options.eventName, event), "utf8");

  const promptLines = [
    `Read ${planPath} and execute it in small, reviewable steps.`,
    `After each meaningful change, update ${statusPath} with files touched, checks run, results, blockers, and the next review focus.`,
    `Before review, write the final diff to ${diffPath} when practical.`,
    agentCommandHint(agent, planPath, model)
  ];
  if (agent === "codex") {
    promptLines.splice(2, 0, `For legacy Codex handoffs, mirror key status notes to ${legacyCodexStatusPath} if your workflow expects that file.`);
  }
  const prompt = promptLines.join("\n");

  return {
    agent,
    agentName,
    model,
    title: options.title,
    planPath,
    statusPath,
    diffPath,
    logPath,
    executionLogPath,
    prompt,
    writeResult
  };
}

const READ_ONLY_ANNOTATIONS = { readOnlyHint: true, openWorldHint: false, destructiveHint: false };
const SESSION_READ_ANNOTATIONS = { readOnlyHint: true, openWorldHint: false, destructiveHint: false, idempotentHint: false };
const LOCAL_WRITE_ANNOTATIONS = { readOnlyHint: false, openWorldHint: false, destructiveHint: true, idempotentHint: false };
const BASH_ANNOTATIONS = { readOnlyHint: false, openWorldHint: true, destructiveHint: true, idempotentHint: false };
const HANDOFF_WRITE_ANNOTATIONS = { readOnlyHint: false, openWorldHint: false, destructiveHint: false, idempotentHint: false };

function publicGoalRecord(record: GoalRecord): Record<string, unknown> {
  return {
    id: record.id,
    workspace_id: record.workspaceId,
    title: record.title,
    ...(record.summary ? { summary: record.summary } : {}),
    state: record.state,
    control: record.control,
    fingerprint: record.fingerprint,
    max_workers: record.maxWorkers,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
    source_head: record.sourceHead ?? null,
    source_fingerprint: record.sourceFingerprint ?? null,
    source_dirty_paths: record.sourceDirtyPaths ?? [],
    isolation_active: Boolean(record.isolation && fs.existsSync(record.isolation.root)),
    review_fingerprint: record.reviewFingerprint ?? null,
    reviewed_patch_sha256: record.reviewedPatchSha256 ?? null,
    reviewed_paths: record.reviewedPaths ?? [],
    projection_operation_id: record.projectionOperationId ?? null,
    error: record.error ?? null,
    tasks: record.tasks.map((task) => ({
      id: task.id, title: task.title, kind: task.kind, depends_on: task.dependsOn,
      state: task.state, operation_id: task.operationId ?? null, verification: task.verification ?? null
    }))
  };
}

export function createCodexProServer(
  globalConfig: CodexProConfig,
  options: {
    workspaceRegistry?: WorkspaceRegistry;
    policyRegistry?: WorkspacePolicyRegistry;
    telemetryRegistry?: TelemetryRegistry;
    activityRegistry?: ActivityRegistry;
    activeSessionCount?: () => number;
    runtimeState?: CodexProRuntimeState;
  } = {}
): McpServer {
  const policyRegistry = options.policyRegistry ?? new WorkspacePolicyRegistry(globalConfig);
  const config = policyRegistry.effectiveConfig(globalConfig.defaultRoot);
  const configForWorkspace = (workspace: Workspace): CodexProConfig => policyRegistry.effectiveConfig(workspace.root);
  const workspaces = new WorkspaceManager(config, options.workspaceRegistry, (workspace) => policyRegistry.ensure(workspace.root));
  const reviewCheckpoints = new Map<string, string>();
  const guard = new PathGuard(config, configForWorkspace);
  const telemetry = options.telemetryRegistry ?? new TelemetryRegistry({ maxEvents: 128 });
  const activity = options.activityRegistry ?? new ActivityRegistry(new ActivityStore({
    baseDir: config.activityDir, maxRecords: config.maxActivityRecords, maxBytes: config.maxActivityBytes
  }));
  const runtimeState = options.runtimeState ?? new CodexProRuntimeState();
  const ownsRuntimeState = !options.runtimeState;
  const operationManagers = new Map<string, OperationManager>();
  const invalidateWorkspaceDerivedState = (workspaceId: string): void => {
    invalidateWorkspaceAnalysis(workspaceId);
    runtimeState.invalidateContext(workspaceId);
  };
  const checkpointStore = new CheckpointStore({
    baseDir: config.checkpointDir,
    maxCheckpoints: config.maxOperationReceipts,
    maxBytes: config.maxOperationBytes
  });
  const operationManagerFor = (workspace: Workspace): OperationManager => {
    const existing = operationManagers.get(workspace.id);
    if (existing) return existing;
    const manager = new OperationManager(new OperationStore({ baseDir: configForWorkspace(workspace).operationDir, maxReceipts: configForWorkspace(workspace).maxOperationReceipts }), workspace.id);
    operationManagers.set(workspace.id, manager);
    return manager;
  };

  const checkpointedMutation = async <T>(workspace: Workspace, paths: string[], task: () => Promise<T>): Promise<{ result: T; checkpointId: string }> => {
    const workspaceConfig = configForWorkspace(workspace);
    const resolved = [...new Set(paths)].map((filePath) => guard.resolve(workspace, filePath, { forWrite: true }));
    return withFileWriteLocks(resolved.map((item) => item.absPath), async () => {
      const checkpoint = await createMutationCheckpoint({
        config: workspaceConfig, guard, workspace, store: checkpointStore, paths: resolved.map((item) => item.relPath)
      });
      const result = await task();
      await finalizeMutationCheckpoint({
        config: workspaceConfig, guard, workspace, store: checkpointStore, checkpointId: checkpoint.id
      });
      return { result, checkpointId: checkpoint.id };
    });
  };
  const workspaceEventTrackerFor = (workspace: Workspace): WorkspaceEventTracker =>
    runtimeState.eventTrackerFor(
      workspace.id,
      () => new WorkspaceEventTracker(configForWorkspace(workspace), guard, workspace, { currentConfig: () => configForWorkspace(workspace) })
    );
  const taskStores = new Map<string, TaskStateStore>();
  const taskStoreFor = (workspace: Workspace): TaskStateStore => {
    const existing = taskStores.get(workspace.id);
    if (existing) return existing;
    const workspaceConfig = configForWorkspace(workspace);
    const store = new TaskStateStore({ baseDir: path.join(workspaceConfig.operationDir, "tasks", workspace.id), maxSnapshots: workspaceConfig.maxOperationReceipts });
    taskStores.set(workspace.id, store);
    return store;
  };
  const jobStore = new JobStore({ baseDir: config.jobDir, maxJobs: config.maxOperationReceipts, maxOutputBytes: config.maxOperationBytes, maxReadBytes: config.maxProcessReadBytes });
  const batchStore = new BatchStore(config.batchDir, Math.max(config.maxOperationBytes, 64 * 1024), config.maxOperationReceipts);
  registerVerificationJobProducer();
  const goalStores = new Map<string, GoalStore>();
  const goalStoreFor = (workspace: Workspace): GoalStore => {
    const existing = goalStores.get(workspace.id);
    if (existing) return existing;
    const workspaceConfig = configForWorkspace(workspace);
    const store = new GoalStore({ baseDir: path.join(workspaceConfig.goalDir, workspace.id), maxGoals: workspaceConfig.maxGoals });
    goalStores.set(workspace.id, store);
    return store;
  };
  const processManagerFor = (workspace: Workspace): WorkspaceProcessManager =>
    runtimeState.processManagerFor(
      workspace.id,
      () => new WorkspaceProcessManager({
        config: configForWorkspace(workspace),
        guard,
        workspace,
        operationManager: operationManagerFor(workspace)
      })
    );
  const server = new McpServer({ name: "CodexPro", version: CODEXPRO_VERSION }, { instructions: serverInstructions(config) });
  const originalServerClose = server.close.bind(server);
  let serverClosing = false;
  (server as any).close = async () => {
    if (serverClosing) return;
    serverClosing = true;
    if (ownsRuntimeState) await runtimeState.close();
    await originalServerClose();
  };
  const lowLevelServer = (server as any).server;
  const previousServerOnClose = lowLevelServer.onclose;
  lowLevelServer.onclose = () => {
    previousServerOnClose?.();
    if (ownsRuntimeState) void runtimeState.close();
  };
  telemetryByServer.set(server as object, telemetry);
  const assertWorkspaceToolPolicy = (workspace: Workspace, action: string, actionArgs: Record<string, any>, explicitResources?: string[]): void => {
    const effective = configForWorkspace(workspace);
    if (!shouldRegisterTool(effective, action)) {
      throw new CodexProError(`Tool ${action} is disabled by the effective policy for this workspace.`);
    }
    const rules = toolRulesForPolicy(policyRegistry.ensure(workspace.root).policy);
    if (!rules.length) return;
    const resources = explicitResources ?? policyResourcesForTool(action, actionArgs);
    const decision = evaluatePolicyRules(rules, action, resources);
    if (decision.effect === "deny") {
      throw new CodexProError(`Tool ${action} is denied by workspace policy for resource ${decision.resource}.`);
    }
  };
  workspaceToolPolicyByServer.set(server as object, (name, args) => {
    let action = name;
    let actionArgs: Record<string, any> = args ?? {};
    if (name === SUPERTOOL_NAME) {
      action = normalizeSupertoolAction(args?.action);
      if (action === "list_actions" || action === "help") return;
      actionArgs = args?.args && typeof args.args === "object" && !Array.isArray(args.args) ? args.args : {};
    }
    if (action === "open_workspace") return;
    const workspace = workspaces.getWorkspace(typeof actionArgs?.workspace_id === "string" ? actionArgs.workspace_id : undefined);
    if (name === SUPERTOOL_NAME && !shouldRegisterTool(configForWorkspace(workspace), action)) return;
    assertWorkspaceToolPolicy(workspace, action, actionArgs);
  });
  const authorizeCheck = (workspace: Workspace) => (check: { source: string; command: string }) => {
    assertWorkspaceToolPolicy(workspace, "read", { path: check.source });
    assertWorkspaceToolPolicy(workspace, "bash", { command: check.command });
  };
  const authorizeGoalTasks = async (workspace: Workspace, tasks: GoalRecord["tasks"]) => {
    const checks = await discoverTrustedChecks(configForWorkspace(workspace), guard, workspace);
    for (const task of tasks) {
      if (task.kind === "command") assertWorkspaceToolPolicy(workspace, "bash", { command: task.command });
      else {
        const check = checks.find(item => item.id === task.checkId);
        if (!check) throw new CodexProError("Goal check is no longer discoverable.");
        authorizeCheck(workspace)(check);
      }
    }
  };
  const hookSessionStarted = new Set<string>();
  // Persist only fixed categories, never exception messages, arguments, or private paths.
  const activityFailureSummary = (error: unknown): string => {
    if (error instanceof Error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return "tool call failed: file not found";
      if (code === "EACCES" || code === "EPERM") return "tool call failed: access denied";
      if (error instanceof CodexProError) {
        const message = error.message;
        if (message.startsWith("Image is too large")) return "tool call failed: image exceeds size limit";
        if (message.startsWith("Unsupported image format")) return "tool call failed: unsupported image format";
        if (message.startsWith("Unknown process id:")) return "tool call failed: process unavailable";
        if (message.startsWith("Secret-looking content is blocked:")) return "tool call failed: introduced sensitive content blocked";
        if (message.startsWith("Path is blocked by safety rules:") || message.startsWith("Path escapes workspace root:") || message.startsWith("Path resolves outside workspace root")) return "tool call failed: path blocked";
        if (message.startsWith("old_text was not found") || message.startsWith("old_text matched") || message.startsWith("Expected ") && message.includes(" replacements")) return "tool call failed: edit precondition mismatch";
        if (message.startsWith("Change set is stale:") || message.startsWith("Change set precondition is stale")) return "tool call failed: stale change set";
        if (message.startsWith("Process output cursor")) return "tool call failed: invalid output cursor";
      }
    }
    return "tool call failed";
  };
  const activityInputFor = (workspace: Workspace, name: string, args: Record<string, any>, result: any, error?: unknown) => {
    const structured = result?.structuredContent && typeof result.structuredContent === "object" ? result.structuredContent : {};
    const operationId = structured?.operation?.id ?? structured?.operation_id;
    const checkId = structured?.check_id ?? structured?.check?.id ?? args?.check_id;
    const processId = structured?.process_id ?? structured?.process?.id ?? args?.process_id;
    const jobId = structured?.job_id ?? structured?.job?.id ?? args?.job_id;
    const goalId = structured?.goal_id ?? structured?.goal?.id ?? args?.goal_id;
    const rawPaths = Array.isArray(structured?.paths) ? structured.paths : typeof structured?.path === "string" ? [structured.path] : [];
    let kind: ActivityKind = "tool";
    if (goalId || name.includes("goal")) kind = "goal";
    else if (jobId || name.includes("job")) kind = "job";
    else if (processId || name.includes("process")) kind = "process";
    else if (checkId || name.includes("check") || name === "verify_changes") kind = "check";
    else if (operationId) kind = "operation";
    else if (name.startsWith("git_")) kind = "git";
    const status: ActivityStatus = error || result?.isError ? "error" : "ok";
    const verificationStatus = structured?.repair?.status;
    const summary = status === "error"
      ? activityFailureSummary(error)
        : kind === "check" && verificationStatus === "not_run"
          ? "verification not run"
          : kind === "check" && structured?.complete === false
            ? "verification incomplete; required checks remain pending"
            : kind === "check" && structured?.ok === false
              ? "verification completed with failures"
              : kind === "check" && structured?.ok === true
                ? "verification passed"
                : "tool call completed";
    const action = name;
    return { workspaceId: workspace.id, kind, action, status,
      ...(operationId ? { operationId: String(operationId) } : {}),
      ...(checkId ? { checkId: String(checkId) } : {}),
      ...(processId ? { processId: String(processId) } : {}),
      ...(jobId ? { jobId: String(jobId) } : {}),
      ...(goalId ? { goalId: String(goalId) } : {}),
      ...(rawPaths.length ? { relativePaths: rawPaths.map(String) } : {}),
      summary
    };
  };
  const runWorkspaceHooks = async (workspace: Workspace, event: "session_start" | "before_tool" | "after_tool" | "task_end", input: Record<string, unknown>) => {
    try {
      return await runHooks(event, {
        root: workspace.root,
        trustDir: config.projectTrustDir,
        timeoutMs: config.hookTimeoutMs,
        maxOutputBytes: config.hookMaxOutputBytes,
        input
      });
    } catch (error) {
      telemetry.record({ stage: "completion", status: "error", backend: "project_hook", errorBoundary: error instanceof Error ? error.message : String(error) });
      return [];
    }
  };
  toolLifecycleByServer.set(server as object, {
    async before(name, args) {
      if (name === SUPERTOOL_NAME || name === "open_workspace" || name === "project_trust_status") return;
      const workspace = workspaces.getWorkspace(typeof args?.workspace_id === "string" ? args.workspace_id : undefined);
      if (!hookSessionStarted.has(workspace.id)) {
        const sessionResults = await runWorkspaceHooks(workspace, "session_start", { tool: name });
        if (!sessionResults.some((item) => item.status === "skipped")) hookSessionStarted.add(workspace.id);
      }
      const results = await runWorkspaceHooks(workspace, "before_tool", { tool: name, argumentKeys: Object.keys(args ?? {}).slice(0, 32) });
      if (results.some((item) => item.status === "blocked")) throw new CodexProError(`Project before_tool hook blocked ${name}.`);
    },
    async after(name, args, result, error) {
      if (name === SUPERTOOL_NAME || name === "open_workspace" || name === "project_trust_status") return;
      const workspace = workspaces.getWorkspace(typeof args?.workspace_id === "string" ? args.workspace_id : undefined);
      if (name !== "activity_log") {
        await activity.appendBestEffort(activityInputFor(workspace, name, args, result, error));
      }
      await runWorkspaceHooks(workspace, "after_tool", { tool: name, status: error ? "error" : "ok" });
      if (!error && ["review_goal", "handoff_to_agent", "handoff_to_codex"].includes(name)) {
        await runWorkspaceHooks(workspace, "task_end", { tool: name, status: "ok" });
      }
    }
  });

  registeredToolNamesByServer.set(server as object, []);
  registerToolCardResource(server, config);

  registerCodexTool(
    config,
    server,
    SUPERTOOL_NAME,
    {
      title: "CodexPro Supertool",
      description:
        "Stable mixed-capability wrapper for advanced ChatGPT connector setups. Pass action plus args to call an already-registered CodexPro tool without changing the visible schema; it cannot call tools disabled by the current mode. Because the selected action determines whether a call is read-only, local-mutating, or open-world, this wrapper intentionally omits static safety annotations; prefer explicit tools when precise per-action annotations matter.",
      inputSchema: {
        action: z.string().optional().describe("Action or registered tool name. Use list_actions to see what this server mode allows."),
        args: z.record(z.string(), z.any()).optional().describe("Arguments for the selected action. Same shape as the wrapped CodexPro tool.")
      },
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Running CodexPro supertool action...",
        "openai/toolInvocation/invoked": "CodexPro supertool action complete"
      }
    },
    async (args) => {
      const action = normalizeSupertoolAction(args.action);
      const names = registeredToolNames(server).filter((name) => name !== SUPERTOOL_NAME);
      if (action === "list_actions" || action === "help") {
        const text = [
          "# CodexPro Supertool",
          "",
          "Use `codexpro` only when a stable wrapper is useful for ChatGPT connector caching or custom workflows. The explicit tools remain the preferred default because they give clearer descriptions and validation.",
          "",
          "## Available actions",
          "",
          names.length ? names.map((name) => `- ${name}`).join("\n") : "- none",
          "",
          "## Usage",
          "",
          "```json",
          JSON.stringify({ action: "search", args: { workspace_id: "ws_...", query: "needle", path: "src" } }, null, 2),
          "```"
        ].join("\n");
        return textResult(text, {
          actions: names,
          action_count: names.length,
          aliases: SUPERTOOL_ACTION_ALIASES,
          tool_mode: config.toolMode,
          bash_mode: config.bashMode,
          write_mode: config.writeMode
        });
      }

      if (action === SUPERTOOL_NAME) {
        throw new CodexProError("codexpro cannot call itself. Use action=list_actions to inspect available wrapped actions.");
      }

      const handler = registeredToolHandler(server, action);
      if (!handler) {
        throw new CodexProError(
          `CodexPro action is not available in the current mode: ${action}. ` +
            "Call codexpro with action=list_actions, or restart CodexPro with a broader tool mode if that action should be exposed."
        );
      }

      const childArgs =
        args.args && typeof args.args === "object" && !Array.isArray(args.args)
          ? args.args
          : {};
      let result: any;
      try {
        result = await handler(childArgs);
      } catch (error) {
        result = errorResult(error);
      }
      if (result && typeof result === "object") {
        const structured = result.structuredContent;
        result.structuredContent = {
          codexpro_tool: action,
          codexpro_title: action,
          codexpro_super_action: action,
          wrapped_tool: action,
          ...(structured && typeof structured === "object" && !Array.isArray(structured) ? structured : {})
        };
      }
      return result;
    }
  );

  registerCodexTool(
    config,
    server,
    "server_config",
    {
      title: "Server Config",
      description: "Show CodexPro server configuration, safety modes, limits, and blocked paths. Does not reveal auth tokens.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Reading CodexPro server config...",
        "openai/toolInvocation/invoked": "CodexPro server config ready"
      }
    },
    async () => {
      const execution = executionBackendStatus(config);
      const bashRuntime = execution.kind === "docker"
        ? { available: execution.available, executable: execution.available ? "/bin/sh" : null, runtime: "docker" as const, source: "docker" as const, ...(execution.detail ? { error: execution.detail } : {}) }
        : resolveBashRuntime(config);
      const gitRuntime = gitRuntimeInfo(config);
      const searchBackend = searchBackendInfo(config);
      const goalPlatform = goalPlatformStatus(config.goalDir);
      const safeConfig = {
        packageName: CODEXPRO_PACKAGE_NAME,
        version: CODEXPRO_VERSION,
        build: buildIdentity(),
        defaultRoot: config.defaultRoot,
        allowedRoots: config.allowedRoots,
        host: config.host,
        port: config.port,
        widgetDomain: config.widgetDomain,
        authEnabled: Boolean(config.authToken),
        accessProfile: config.accessProfile ?? (config.bashMode === "full" ? "legacy-full" : "safe"),
        bashMode: config.bashMode,
        bashRuntime,
        fullAccessSafety: { enabled: config.bashMode === "full", directCommands: true, arbitrarySubprocessContainment: false, scratchArtifacts: scratchAvailable(config) },
        gitRuntime,
        searchBackend,
        mcp: mcpRuntimeCapabilities(),
        executionBackend: config.executionBackend,
        execution,
        goalExecutionBackend: "host",
        projectHooks: { timeoutMs: config.hookTimeoutMs, maxOutputBytes: config.hookMaxOutputBytes },
        checkpoints: { enabled: config.writeMode === "workspace", maxCheckpoints: config.maxOperationReceipts, maxBytes: config.maxOperationBytes },
        bashTranscript: config.bashTranscript,
        bashSessionId: config.bashSessionId ?? null,
        requireBashSession: config.requireBashSession,
        codexSessions: config.codexSessions,
        codexDir: config.codexDir,
        writeMode: config.writeMode,
        toolMode: config.toolMode,
        toolCards: config.toolCards,
        connectionTest: config.connectionTest,
        allowGitPush: config.allowGitPush,
        codeGraphEnabled: config.codeGraphEnabled,
        codeGraphConfigured: Boolean(config.codeGraphExecutable || resolveCommand("codegraph")),
        lspEnabled: config.lspEnabled,
        lspConfigured: Boolean(config.lspExecutable),
        artifactExportEnabled: config.artifactExportEnabled,
        localServiceProbeEnabled: config.localServiceProbeEnabled,
        goalsEnabled: config.goalsEnabled,
        goalPlatform,
        maxGoals: config.maxGoals,
        maxGoalTasks: config.maxGoalTasks,
        maxGoalWorkers: config.maxGoalWorkers,
        analysisEnabled: config.analysisEnabled,
        analysisLimits: config.analysisLimits,
        inheritEnv: config.inheritEnv,
        contextDir: config.contextDir,
        maxReadBytes: config.maxReadBytes,
        maxWriteBytes: config.maxWriteBytes,
        maxImportBytes: config.maxImportBytes,
        maxOutputBytes: config.maxOutputBytes,
        maxBashObservedOutputBytes: config.maxBashObservedOutputBytes,
        maxBashTimeoutMs: config.maxBashTimeoutMs,
        maxWorkspaceProcesses: config.maxWorkspaceProcesses,
        maxProcessOutputBytes: config.maxProcessOutputBytes,
        maxProcessReadBytes: config.maxProcessReadBytes,
        maxCheckOutputBytes: config.maxCheckOutputBytes,
        maxSearchResults: config.maxSearchResults,
        maxHttpSessions: config.maxHttpSessions,
        httpSessionTtlMs: config.httpSessionTtlMs,
        maxOperationBytes: config.maxOperationBytes,
        maxOperationFiles: config.maxOperationFiles,
        maxOperationDurationMs: config.maxOperationDurationMs,
        maxOperationReceipts: config.maxOperationReceipts,
        blockedGlobs: config.blockedGlobs,
        registeredTools: registeredToolNames(server),
        registeredToolCount: registeredToolNames(server).length
      };
      return textResult(`# CodexPro Server Config\n\n${JSON.stringify(safeConfig, null, 2)}`, safeConfig);
    }
  );

  registerCodexTool(
    config,
    server,
    "project_trust_status",
    {
      title: "Project Trust Status",
      description: "Report whether this workspace's exact .codexpro-hooks.json fingerprint is trusted. Read-only; trust can only be changed with the local codexpro trust CLI.",
      inputSchema: { workspace_id: z.string().optional() },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const status = await projectTrustStatus(workspace.root, undefined, config.projectTrustDir);
      const summary = { hook_file: ".codexpro-hooks.json", ...status };
      return textResult(`# Project Trust Status\n\n${JSON.stringify(summary, null, 2)}`, summary);
    }
  );

  registerCodexTool(
    config,
    server,
    "effective_policy",
    {
      title: "Effective Workspace Policy",
      description: "Show the configured and effective per-workspace safety policy without revealing workspace paths, tokens, or secret-bearing configuration.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const summary = policyRegistry.describe(workspace.root);
      return textResult(`# Effective Workspace Policy\n\n${JSON.stringify(summary, null, 2)}`, summary);
    }
  );

  registerCodexTool(
    config,
    server,
    "operation_status",
    {
      title: "Operation Status",
      description: "Read a durable bounded receipt for a mutation in the selected workspace.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        operation_id: z.string().regex(/^op_[A-Za-z0-9-]{1,80}$/).describe("Operation id returned by a mutation receipt.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const receipt = await operationManagerFor(workspace).status(args.operation_id);
      if (!receipt) return textResult(`Operation not found: ${args.operation_id}`, { found: false, operation_id: args.operation_id });
      return textResult(`# Operation Status\n\n${JSON.stringify(receipt, null, 2)}`, { found: true, operation: receipt });
    }
  );

  registerCodexTool(config, server, "job_status", {
    title: "Job Status",
    description: "Return current persisted state for one CodexPro structured job. Reconciles terminal/dead-worker truth without waiting for job completion.",
    inputSchema: { workspace_id: z.string().optional(), job_id: z.string().regex(/^job_[A-Za-z0-9-]{1,80}$/) },
    annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    await jobStore.requireForWorkspace(args.job_id, workspace);
    const record = await reconcileJob(jobStore, args.job_id);
    const job = publicJobRecord(record);
    const evidence = record.result?.source_evidence as VerificationSourceEvidence | undefined;
    const sourceCurrent = evidence ? evaluateVerificationFreshness(evidence, captureSourceIdentity(workspace.root, configForWorkspace(workspace).gitExecutable)) : null;
    return textResult(`# Job Status\n\n${JSON.stringify(job, null, 2)}`, { workspace_id: workspace.id, job_id: record.id, job, verification_source_current: sourceCurrent });
  });

  registerCodexTool(config, server, "list_jobs", {
    title: "List Jobs",
    description: "List bounded persisted CodexPro structured jobs for the selected workspace. Does not wait for workers.",
    inputSchema: { workspace_id: z.string().optional() },
    annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const jobs = (await jobStore.list(workspace.id)).map(publicJobRecord);
    return textResult(`# Jobs\n\n${JSON.stringify(jobs, null, 2)}`, { workspace_id: workspace.id, jobs, count: jobs.length });
  });

  registerCodexTool(config, server, "read_job_output", {
    title: "Read Job Output",
    description: "Read a bounded redacted byte range from a CodexPro structured job output log using an opaque byte cursor.",
    inputSchema: { workspace_id: z.string().optional(), job_id: z.string().regex(/^job_[A-Za-z0-9-]{1,80}$/), cursor: z.number().int().min(0).optional(), max_bytes: z.number().int().min(1).max(config.maxProcessReadBytes).optional() },
    annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const record = await jobStore.requireForWorkspace(args.job_id, workspace);
    const output = await jobStore.readOutput(record.id, args.cursor ?? 0, args.max_bytes ?? config.maxProcessReadBytes);
    return textResult(`# Job Output\n\n${output.text}`, { workspace_id: workspace.id, job_id: record.id, state: record.state, ...output });
  });

  registerCodexTool(config, server, "cancel_job", {
    title: "Cancel Job",
    description: "Cancel one CodexPro structured job. A running worker is signaled only after PID, OS start identity, and worker nonce attestation all match.",
    inputSchema: { workspace_id: z.string().optional(), job_id: z.string().regex(/^job_[A-Za-z0-9-]{1,80}$/) },
    annotations: LOCAL_WRITE_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    await jobStore.requireForWorkspace(args.job_id, workspace);
    const record = await cancelJob(jobStore, args.job_id);
    const job = publicJobRecord(record);
    return textResult(`# Cancel Job\n\nState: ${record.state}`, { workspace_id: workspace.id, job_id: record.id, job });
  });

  registerCodexTool(config, server, "resume_job", {
    title: "Resume Job",
    description: "Resume an interrupted/paused CodexPro structured job only when its registered producer declares durable resume support. No arbitrary command input is accepted.",
    inputSchema: { workspace_id: z.string().optional(), job_id: z.string().regex(/^job_[A-Za-z0-9-]{1,80}$/), session_id: z.string().optional() },
    annotations: BASH_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const workspaceConfig = configForWorkspace(workspace);
    assertBashSession(workspaceConfig, args.session_id);
    await jobStore.requireForWorkspace(args.job_id, workspace);
    const savedPayload = await jobStore.readPayload(args.job_id);
    if (Array.isArray(savedPayload.selectedChecks)) {
      for (const check of savedPayload.selectedChecks) {
        if (!check || typeof check.source !== "string" || typeof check.command !== "string") throw new CodexProError("Invalid saved verification check.");
        authorizeCheck(workspace)(check);
      }
    }
    const record = await resumeJob(workspaceConfig, jobStore, workspace, args.job_id, {}, policyRegistry.ensure(workspace.root).sha256);
    const job = publicJobRecord(record);
    return textResult(`# Resume Job\n\nState: ${record.state}`, { workspace_id: workspace.id, job_id: record.id, job });
  });

  registerCodexTool(config, server, "read_many", {
    title: "Read Many", outputSchema: readManyOutput, description: "Read multiple guarded text files with isolated per-item failures and one aggregate byte budget.",
    inputSchema: { workspace_id: z.string().optional(), items: z.array(z.object({ path: z.string(), start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional() })).min(1).max(64), max_total_bytes: z.number().int().min(1).optional(), result_format: z.enum(["legacy", "compact"]).optional() },
    annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id); const workspaceConfig = configForWorkspace(workspace);
    const result = await readMany({ config: workspaceConfig, guard, workspace, items: args.items.map((item: any) => ({ path: item.path, startLine: item.start_line, endLine: item.end_line })), maxTotalBytes: args.max_total_bytes });
    return contextToolResult("Read Many", { workspace_id: workspace.id, ...result }, args.result_format, `# Read Many\n\n${JSON.stringify(result, null, 2)}`);
  });

  registerCodexTool(config, server, "search_many", {
    title: "Search Many", outputSchema: searchManyOutput, description: "Run multiple guarded lexical searches with isolated failures and aggregate result/byte budgets.",
    inputSchema: { workspace_id: z.string().optional(), items: z.array(z.object({ query: z.string().min(1), root: z.string().optional(), regex: z.boolean().optional(), glob: z.string().optional() })).min(1).max(32), max_total_results: z.number().int().min(1).optional(), max_total_bytes: z.number().int().min(1).optional(), result_format: z.enum(["legacy", "compact"]).optional() },
    annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id); const workspaceConfig = configForWorkspace(workspace);
    const result = await searchMany({ config: workspaceConfig, guard, workspace, items: args.items, maxTotalResults: args.max_total_results, maxTotalBytes: args.max_total_bytes });
    return contextToolResult("Search Many", { workspace_id: workspace.id, ...result }, args.result_format, `# Search Many\n\n${JSON.stringify(result, null, 2)}`);
  });

  registerCodexTool(config, server, "instructions_for_path", {
    title: "Instructions For Path", description: "Resolve global user guidance first, then the root-to-nearest applicable AGENTS-style project chain for one guarded workspace path.",
    inputSchema: { workspace_id: z.string().optional(), path: z.string().describe("Workspace-relative target path.") }, annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id); const result = await instructionsForPath(configForWorkspace(workspace), guard, workspace, args.path);
    return textResult(`# Instructions For Path\n\n${result.text}`, { workspace_id: workspace.id, ...result });
  });

  const contextBaseInputSchema = {
    workspace_id: z.string().optional(), target_path: z.string().optional(), target_symbol: z.string().max(256).optional(),
    changed_paths: z.array(z.string()).max(config.maxOperationFiles).optional(),
    strategy: z.enum(["task", "symbol", "change"]).optional(), include_tests: z.boolean().optional(),
    include_recent_changes: z.boolean().optional(), max_bytes: z.number().int().min(1000).optional(),
    target_tokens: z.number().int().min(1).max(2_000_000).optional(), result_format: z.enum(["legacy", "compact"]).optional()
  };
  const contextInputSchema = { ...contextBaseInputSchema, continuation_token: z.string().regex(/^batch_[A-Za-z0-9-]{1,80}$/).optional() };
  registerCodexTool(config, server, "gather_context", {
    title: "Gather Context", outputSchema: gatherContextOutput, description: "Gather byte-bounded task/symbol/change context with ranked reasons, optional tests/recent Git evidence, token estimate, and bounded runtime caching. May persist bounded internal continuation metadata. Legacy results default; compact requires structured-content support.",
    inputSchema: config.connectionTest ? contextBaseInputSchema : contextInputSchema, annotations: config.connectionTest ? READ_ONLY_ANNOTATIONS : HANDOFF_WRITE_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const request: ContextRequestV2 = { config: configForWorkspace(workspace), guard, workspace, cache: runtimeState.contextCacheFor(workspace.id), policyDocumentSha: policyRegistry.ensure(workspace.root).sha256, strategy: args.strategy, targetPath: args.target_path, targetSymbol: args.target_symbol, changedPaths: args.changed_paths, includeTests: args.include_tests, includeRecentChanges: args.include_recent_changes, maxBytes: args.max_bytes, targetTokens: args.target_tokens };
    if (config.connectionTest) {
      const result = await gatherContextV2(request);
      return contextToolResult("Gather Context", { workspace_id: workspace.id, ...result, complete: true, continuation_token: null }, args.result_format, "# Gather Context" + String.fromCharCode(10, 10) + result.text);
    }
    const result = await gatherContextResumable({ ...request, store: batchStore, continuationToken: args.continuation_token });
    const { batch, continuationToken, ...publicResult } = result;
    return contextToolResult("Gather Context", { workspace_id: workspace.id, ...publicResult, continuation_token: continuationToken ?? null, ...(batch ? { batch: publicBatchRecord(batch) } : {}) }, args.result_format, "# Gather Context" + String.fromCharCode(10, 10) + result.text);
  });

  registerCodexTool(config, server, "prepare_subtask_context", {
    title: "Prepare Subtask Context", outputSchema: subtaskContextOutput, description: "Return the same bounded ranked context as a read-only data bundle for a host-created subtask. Does not launch a model, process, or remote request.",
    inputSchema: contextBaseInputSchema, annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const result = await prepareSubtaskContext({ config: configForWorkspace(workspace), guard, workspace, policyDocumentSha: policyRegistry.ensure(workspace.root).sha256, cache: runtimeState.contextCacheFor(workspace.id), strategy: args.strategy, targetPath: args.target_path, targetSymbol: args.target_symbol, changedPaths: args.changed_paths, includeTests: args.include_tests, includeRecentChanges: args.include_recent_changes, maxBytes: args.max_bytes, targetTokens: args.target_tokens });
    return contextToolResult("Subtask Context", { workspace_id: workspace.id, ...result }, args.result_format, "# Subtask Context" + String.fromCharCode(10, 10) + result.text);
  });

  registerCodexTool(config, server, "workspace_events", {
    title: "Workspace Events", description: "Return a bounded create/edit/delete/rename delta since a prior opaque in-memory workspace cursor. Blocked paths never enter snapshots.",
    inputSchema: { workspace_id: z.string().optional(), cursor: z.string().optional() }, annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id); const result = await workspaceEventTrackerFor(workspace).page(args.cursor, { config: configForWorkspace(workspace), guard, policyDocumentSha: policyRegistry.ensure(workspace.root).sha256 });
    runtimeState.invalidateContext(workspace.id);
    return textResult(`# Workspace Events\n\n${JSON.stringify(result, null, 2)}`, { workspace_id: workspace.id, ...result });
  });

  registerCodexTool(config, server, "save_task_snapshot", {
    title: "Save Task Snapshot", description: "Persist a strict bounded task checkpoint containing goal, inspected files, verification, decisions, and remaining work only. Hidden reasoning and arbitrary fields are rejected.",
    inputSchema: { workspace_id: z.string().optional(), goal: z.string().min(1).max(1000), files_inspected: z.array(z.string()).max(128), verification: z.array(z.string()).max(128), decisions: z.array(z.string()).max(128), remaining_work: z.array(z.string()).max(128) }, annotations: HANDOFF_WRITE_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const execution = await operationManagerFor(workspace).execute({ kind: "task_snapshot" }, async () => taskStoreFor(workspace).save({ goal: args.goal, filesInspected: args.files_inspected, verification: args.verification, decisions: args.decisions, remainingWork: args.remaining_work }, await captureTaskIdentity(configForWorkspace(workspace), guard, workspace, args.files_inspected, policyRegistry.ensure(workspace.root).sha256)), () => ({ items: 1, note: "task_snapshot_saved" }));
    if (!execution.result) return textResult("Task snapshot operation replayed.", { operation: execution.receipt, replayed: true });
    return textResult(`# Task Snapshot Saved\n\n${execution.result.id}`, { workspace_id: workspace.id, snapshot: execution.result, operation: execution.receipt });
  });

  registerCodexTool(config, server, "load_task_snapshot", {
    title: "Load Task Snapshot", description: "Load one strict durable task checkpoint by id.",
    inputSchema: { workspace_id: z.string().optional(), task_id: z.string().regex(/^task_[A-Za-z0-9-]{1,80}$/) }, annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id); const snapshot = await taskStoreFor(workspace).load(args.task_id);
    return textResult(snapshot ? `# Task Snapshot\n\n${JSON.stringify(snapshot, null, 2)}` : `Task snapshot not found: ${args.task_id}`, { workspace_id: workspace.id, found: Boolean(snapshot), snapshot, source_freshness: snapshot ? await assessTaskFreshness(snapshot, configForWorkspace(workspace), guard, workspace, policyRegistry.ensure(workspace.root).sha256) : "unknown" });
  });

  registerCodexTool(
    config,
    server,
    "start_workspace_process",
    {
      title: "Start Workspace Process",
      description: "Start one workspace-owned long-running process through the current Bash safety/session policy. Returns an opaque process id and operation receipt id; OS PIDs are never exposed.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        command: z.string().min(1).max(MAX_BASH_COMMAND_UTF16).describe("Command to launch under the effective Bash policy. Long native Windows Bash commands use framed stdin."),
        cwd: z.string().optional().describe("Working directory relative to the workspace. Default: ."),
        session_id: z.string().optional().describe("Matching Bash session id when the server requires one.")
      },
      annotations: BASH_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const executionHint = executionHintPublic(classifyExecutionHint({ category: "shell", highVariance: true }));
      const processRecord = await processManagerFor(workspace).start({
        command: String(args.command ?? ""),
        cwd: args.cwd,
        sessionId: args.session_id
      }, workspaceConfig, guard);
      return textResult(
        `# Workspace Process Started\n\nProcess: ${processRecord.id}\nState: ${processRecord.state}\nCWD: ${processRecord.cwd}\nOperation: ${processRecord.operationId}${processRecord.safetyAdvisories?.length ? `\nSafety advisories (not an authorization grant): ${processRecord.safetyAdvisories.map(finding => finding.category).join(", ")}.` : ""}`,
        { workspace_id: workspace.id, process: processRecord, execution_hint: executionHint }
      );
    }
  );

  registerCodexTool(
    config,
    server,
    "workspace_process_status",
    {
      title: "Workspace Process Status",
      description: "Read status for a process launched by this CodexPro server. Only opaque CodexPro process ids are accepted.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        process_id: z.string().regex(/^proc_[A-Za-z0-9-]{1,80}$/).describe("Opaque process id returned by start_workspace_process.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const processRecord = processManagerFor(workspace).status(args.process_id);
      return textResult(`# Workspace Process Status\n\n${JSON.stringify(processRecord, null, 2)}`, { workspace_id: workspace.id, process: processRecord });
    }
  );

  registerCodexTool(
    config,
    server,
    "read_workspace_process_output",
    {
      title: "Read Workspace Process Output",
      description: "Read one bounded stdout/stderr page from a workspace-owned process using an absolute output cursor.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        process_id: z.string().regex(/^proc_[A-Za-z0-9-]{1,80}$/).describe("Opaque process id returned by start_workspace_process."),
        cursor: z.number().int().min(0).optional().describe("Absolute byte cursor from a previous page. Omit for the oldest retained output."),
        max_bytes: z.number().int().min(1).max(config.maxProcessReadBytes).optional().describe(`Maximum returned output bytes. Max: ${config.maxProcessReadBytes}.`)
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const page = processManagerFor(workspace).readOutput(args.process_id, { cursor: args.cursor, maxBytes: args.max_bytes }, configForWorkspace(workspace));
      const text = [
        "# Workspace Process Output", "", `Process: ${page.processId}`, `Cursor: ${page.cursor} -> ${page.nextCursor}`,
        `Has more: ${page.hasMore}`, `Dropped before cursor: ${page.droppedBytes}`, "", "## stdout", "", page.stdout || "(empty)", "", "## stderr", "", page.stderr || "(empty)"
      ].join("\n");
      return textResult(text, { workspace_id: workspace.id, ...page });
    }
  );

  registerCodexTool(
    config,
    server,
    "stop_workspace_process",
    {
      title: "Stop Workspace Process",
      description: "Stop only a process previously launched and owned by this CodexPro server. Arbitrary OS PIDs are not accepted.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        process_id: z.string().regex(/^proc_[A-Za-z0-9-]{1,80}$/).describe("Opaque process id returned by start_workspace_process.")
      },
      annotations: BASH_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const processRecord = await processManagerFor(workspace).stop(args.process_id);
      return textResult(`# Workspace Process Stopped\n\n${JSON.stringify(processRecord, null, 2)}`, { workspace_id: workspace.id, process: processRecord });
    }
  );

  registerCodexTool(
    config,
    server,
    "run_checks",
    {
      title: "Run Trusted Checks",
      description: "List trusted existing project verification checks when check_ids is omitted, or run only the selected discovered check ids. Caller-supplied shell commands are not accepted.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        check_ids: z.array(z.string().regex(/^check_[a-f0-9]{16}$/)).min(1).max(16).optional().describe("Trusted check ids returned by a previous run_checks discovery call."),
        timeout_ms: z.number().int().min(1000).max(config.maxBashTimeoutMs).optional().describe(`Per-check timeout. Max: ${config.maxBashTimeoutMs} ms.`),
        session_id: z.string().optional().describe("Matching Bash session id when the server requires one.")
      },
      annotations: BASH_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      if (!args.check_ids?.length) {
        const checks = await discoverTrustedChecks(workspaceConfig, guard, workspace);
        return textResult(`# Trusted Checks\n\n${JSON.stringify(checks, null, 2)}`, { workspace_id: workspace.id, checks, executed: false });
      }
      const execution = await operationManagerFor(workspace).execute(
        { kind: "run_checks" },
        () => runChecks({
          config: workspaceConfig,
          guard,
          workspace,
          checkIds: args.check_ids,
          authorize: authorizeCheck(workspace),
          timeoutMs: args.timeout_ms,
          sessionId: args.session_id
        }),
        (value) => ({
          items: value.results.length,
          durationMs: value.results.reduce((total, result) => total + result.durationMs, 0),
          note: !value.complete ? "checks_incomplete" : value.ok ? "checks_passed" : "checks_failed"
        })
      );
      if (!execution.result) return textResult("# Run Checks\n\nOperation replayed; checks were not repeated.", { operation: execution.receipt, replayed: true });
      const result = execution.result;
      return textResult(
        result.complete
          ? `# Run Checks\n\nSelected: ${result.selectedChecks.length}\nPassed: ${result.ok}\nOperation: ${execution.receipt.id}`
          : `# Run Checks\n\nVerification incomplete: required check results are missing or inconsistent.\nCompleted: ${result.results.length}\nRemaining: ${result.remainingCheckIds.join(", ")}\nOperation: ${execution.receipt.id}`,
        { workspace_id: workspace.id, ...result, operation: execution.receipt }
      );
    }
  );

  registerCodexTool(
    config,
    server,
    "verify_changes",
    {
      title: "Verify Changes",
      description: "Analyze changed workspace paths, select at most the smallest relevant trusted verification checks, and optionally run them. Returns additive bounded repair evidence without autonomous retries. No arbitrary command input is accepted.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace."),
        changed_paths: z.array(z.string()).min(1).max(128).describe("Workspace-relative changed paths to analyze."),
        run: z.boolean().optional().describe("Run the selected checks. Default: true."),
        timeout_ms: z.number().int().min(1000).max(config.maxBashTimeoutMs).optional().describe(`Per-check timeout. Max: ${config.maxBashTimeoutMs} ms.`),
        session_id: z.string().optional().describe("Matching Bash session id when the server requires one.")
      },
      annotations: BASH_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const shouldRun = args.run !== false;
      const task = () => verifyChanges({
        config: workspaceConfig,
        guard,
        workspace,
        changedPaths: args.changed_paths,
        run: shouldRun,
        authorize: authorizeCheck(workspace),
        timeoutMs: args.timeout_ms,
        sessionId: args.session_id
      });
      if (!shouldRun) {
        const result = await task();
        return textResult(
          `# Verify Changes\n\nSelected checks: ${result.selectedChecks.map((check) => check.id).join(", ") || "none"}\nExecuted: false`,
          { workspace_id: workspace.id, ...result, executed: false }
        );
      }
      const execution = await operationManagerFor(workspace).execute(
        { kind: "verify_changes" },
        task,
        (value) => ({
          items: value.results.length,
          durationMs: value.results.reduce((total, result) => total + result.durationMs, 0),
          note: "verification_" + value.status
        })
      );
      if (!execution.result) return textResult("# Verify Changes\n\nOperation replayed; verification was not repeated.", { operation: execution.receipt, replayed: true });
      const result = execution.result;
      return textResult(
        result.complete
          ? `# Verify Changes\n\nSelected: ${result.selectedChecks.length}\nResult: ${result.ok}\nOperation: ${execution.receipt.id}`
          : `# Verify Changes\n\nVerification incomplete: required check results are missing or inconsistent.\nCompleted: ${result.results.length}\nRemaining: ${result.remainingCheckIds.join(", ")}\nOperation: ${execution.receipt.id}`,
        { workspace_id: workspace.id, ...result, executed: result.results.length > 0, operation: execution.receipt }
      );
    }
  );

  registerCodexTool(config, server, "start_checks", {
    title: "Start Checks",
    description: "Start selected trusted checks as one durable verification job and return immediately. No arbitrary command input is accepted.",
    inputSchema: { workspace_id: z.string().optional(), check_ids: z.array(z.string().regex(/^check_[a-f0-9]{16}$/)).min(1).max(16), timeout_ms: z.number().int().min(1000).max(config.maxBashTimeoutMs).optional(), session_id: z.string().optional() },
    annotations: BASH_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const workspaceConfig = configForWorkspace(workspace);
    assertBashSession(workspaceConfig, args.session_id);
    const record = await startChecksJob({ config: workspaceConfig, guard, workspace, store: jobStore, checkIds: args.check_ids, timeoutMs: args.timeout_ms, authorize: authorizeCheck(workspace), policyDocumentSha: policyRegistry.ensure(workspace.root).sha256 });
    const payload = await jobStore.readPayload(record.id);
    const selected = Array.isArray(payload.selectedChecks) ? payload.selectedChecks.map((check: any) => check?.id).filter(Boolean) : [];
    const job = publicJobRecord(record);
    return textResult(`# Start Checks\n\nJob: ${record.id}\nState: ${record.state}\nSelected checks: ${selected.join(", ") || "none"}\nUse job_status/read_job_output; this call does not wait for verification completion.`, { workspace_id: workspace.id, job_id: record.id, selected_check_ids: selected, job });
  });

  registerCodexTool(config, server, "start_verification", {
    title: "Start Verification",
    description: "Analyze changed paths, select the same trusted checks as verify_changes, start them as a durable job, and return immediately.",
    inputSchema: { workspace_id: z.string().optional(), changed_paths: z.array(z.string()).min(1).max(128), timeout_ms: z.number().int().min(1000).max(config.maxBashTimeoutMs).optional(), session_id: z.string().optional() },
    annotations: BASH_ANNOTATIONS
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    const workspaceConfig = configForWorkspace(workspace);
    assertBashSession(workspaceConfig, args.session_id);
    const record = await startVerificationJob({ config: workspaceConfig, guard, workspace, store: jobStore, changedPaths: args.changed_paths, timeoutMs: args.timeout_ms, authorize: authorizeCheck(workspace), policyDocumentSha: policyRegistry.ensure(workspace.root).sha256 });
    const payload = await jobStore.readPayload(record.id);
    const selected = Array.isArray(payload.selectedChecks) ? payload.selectedChecks.map((check: any) => check?.id).filter(Boolean) : [];
    const job = publicJobRecord(record);
    return textResult(`# Start Verification\n\nJob: ${record.id}\nState: ${record.state}\nSelected checks: ${selected.join(", ") || "none"}\nUse job_status/read_job_output; this call does not wait for verification completion.`, { workspace_id: workspace.id, job_id: record.id, selected_check_ids: selected, job });
  });

  registerCodexTool(
    config,
    server,
    "connection_diagnostics",
    {
      title: "Connection Diagnostics",
      description: "Show bounded local MCP request/dispatch/response health without prompts, file contents, tokens, or raw command output.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS
    },
    async () => {
      const snapshot = telemetry.snapshot();
      const result = connectionDiagnostics(snapshot, options.activeSessionCount?.() ?? 0);
      const resilience = toolSurfaceDiagnostics(config, registeredToolNames(server), toolNamesForMode(config), snapshot);
      const combined = { ...result, capabilities: resilience.capabilities, resilience: resilience.resilience };
      return textResult(`# Connection Diagnostics\n\n${JSON.stringify(combined, null, 2)}`, combined);
    }
  );

  registerCodexTool(
    config,
    server,
    "tool_surface_diagnostics",
    {
      title: "Tool Surface Diagnostics",
      description: "Compare effective workspace configuration with expected and actually registered CodexPro tools.",
      inputSchema: { workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the selected workspace.") },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const effective = configForWorkspace(workspace);
      let providerStatuses: Awaited<ReturnType<typeof resolveAnalysisProviders>> = [];
      if (effective.analysisEnabled) {
        // A diagnostic must not probe a provider through a workspace-denied status route.
        let mayProbe = false;
        try { assertWorkspaceToolPolicy(workspace, "code_intelligence_status", {}); mayProbe = true; } catch { /* readiness remains unverified */ }
        if (mayProbe) providerStatuses = await resolveAnalysisProviders(effective, workspace);
      }
      const result = toolSurfaceDiagnostics(effective, registeredToolNames(server), toolNamesForMode(effective), telemetry.snapshot(), providerStatuses);
      return textResult(`# Tool Surface Diagnostics\n\n${JSON.stringify(result, null, 2)}`, { ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "activity_log",
    {
      title: "Activity Log",
      description: "Read the bounded sanitized CodexPro activity/evidence ledger for one already-authorized workspace.",
      inputSchema: {
        workspace_id: z.string().optional(),
        after_sequence: z.number().int().min(0).optional(),
        kinds: z.array(z.enum(["tool", "operation", "check", "process", "goal", "git"])).max(6).optional(),
        statuses: z.array(z.enum(["started", "ok", "error", "cancelled"])).max(4).optional(),
        limit: z.number().int().min(1).max(500).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const page = await activity.read({ workspaceId: workspace.id, afterSequence: args.after_sequence, kinds: args.kinds, statuses: args.statuses, limit: args.limit });
      return textResult(`# Activity Log\n\n${JSON.stringify(page, null, 2)}`, { workspace_id: workspace.id, ...page });
    }
  );

  registerCodexTool(
    config,
    server,
    "local_telemetry",
    {
      title: "Local Telemetry",
      description: "Show bounded in-memory CodexPro counters and sanitized recent diagnostic events. Telemetry does not record prompts or file contents.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS
    },
    async () => {
      const result = telemetry.snapshot();
      return textResult(`# Local Telemetry\n\n${JSON.stringify(result, null, 2)}`, { ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "codexpro_self_test",
    {
      title: "CodexPro Self Test",
      description:
        "Run one controlled, local-only CodexPro diagnostic. It checks modes, expected tools, workspace access, skills, git, Bash policy, and selected-only Pro context. The default is read-only; the optional .ai-bridge write/edit probe requires write_probe=true.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        write_probe: z.boolean().optional().describe("Create/edit only .ai-bridge/codexpro-self-test.md when explicitly requested. Default: false."),
        bash_probe: z.boolean().optional().describe("Check bash policy with safe local commands only. Default: true."),
        pro_context_probe: z.boolean().optional().describe("Build a selected-only Pro context bundle in memory without writing pro-context.md. Default: true."),
        include_global_skills: z.boolean().optional().describe("Include user/plugin skill discovery in the inventory check. Default: true."),
        max_skills: z.number().int().min(1).max(120).optional().describe("Maximum skills to inspect during the inventory check. Default: 40.")
      },
      annotations: HANDOFF_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Running CodexPro self-test...",
        "openai/toolInvocation/invoked": "CodexPro self-test complete"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const started = Date.now();
      type SelfTestStatus = "pass" | "warn" | "fail" | "skipped" | "info" | "degraded";
      const checks: Array<{ name: string; status: SelfTestStatus; detail: string }> = [];
      const filesTouched: string[] = [];
      const probePath = `${workspaceConfig.contextDir}/codexpro-self-test.md`;
      const executionStatus = executionBackendStatus(workspaceConfig);
      const bashRuntime = executionStatus.kind === "docker"
        ? { available: executionStatus.available, executable: executionStatus.available ? "/bin/sh" : null, runtime: "docker" as const, source: "docker" as const, ...(executionStatus.detail ? { error: executionStatus.detail } : {}) }
        : resolveBashRuntime(workspaceConfig);
      const gitRuntime = gitRuntimeInfo();
      const searchBackend = searchBackendInfo(workspaceConfig);
      let bashToolchain: ReturnType<typeof probeBashToolchain> | undefined;

      const check = (name: string, status: SelfTestStatus, detail: string) => {
        checks.push({ name, status, detail: cleanOneLine(detail, detail, 260) });
      };
      const securityPosture =
        workspaceConfig.bashMode === "full" || workspaceConfig.writeMode === "workspace" ? "elevated" : "standard";

      check("workspace", "pass", workspace.root);
      check("tool mode", "pass", `${workspaceConfig.toolMode}; expected tools: ${toolNamesForMode(workspaceConfig).length}`);
      check(
        "write mode",
        "pass",
        workspaceConfig.writeMode === "workspace" ? "workspace (elevated-risk local writes enabled)" : workspaceConfig.writeMode
      );
      check(
        "bash mode",
        "pass",
        workspaceConfig.bashMode === "full" ? "full (elevated-risk trusted-repo mode)" : workspaceConfig.bashMode
      );
      check(
        "bash runtime",
        workspaceConfig.bashMode === "off"
          ? "skipped"
          : !bashRuntime.available
            ? "fail"
            : bashRuntime.runtime === "wsl"
              ? "info"
              : "pass",
        bashRuntime.available
          ? `${bashRuntime.runtime} via ${bashRuntime.source}: ${bashRuntime.executable}`
          : bashRuntime.error || "bash unavailable"
      );
      check(
        "git runtime",
        gitRuntime.available ? "pass" : "warn",
        gitRuntime.available
          ? `${gitRuntime.version || "unknown version"} via ${gitRuntime.executable || "PATH"}`
          : gitRuntime.error || "git unavailable"
      );
      check(
        "search backend",
        searchBackend.backend === "ripgrep" ? "pass" : "info",
        searchBackend.backend === "ripgrep"
          ? `${searchBackend.ripgrepVersion || "ripgrep"} via ${searchBackend.ripgrepPath || "PATH"}`
          : searchBackend.reason
      );
      check(
        "http auth",
        "pass",
        config.authToken
          ? "token configured"
          : config.requireHttpToken
            ? "token required when serving HTTP"
            : "token auth explicitly disabled"
      );
      const expectedTools = toolNamesForMode(workspaceConfig).sort();
      const actualTools = registeredToolNames(server).sort();
      const missingTools = expectedTools.filter((name) => !actualTools.includes(name));
      const extraTools = actualTools.filter((name) => !expectedTools.includes(name));
      check(
        "registered tool set",
        missingTools.length ? "fail" : extraTools.length ? "info" : "pass",
        missingTools.length || extraTools.length
          ? `missing: ${missingTools.join(", ") || "none"}; extra registered but policy-guarded: ${extraTools.join(", ") || "none"}`
          : `${actualTools.length} tools registered for ${workspaceConfig.toolMode} mode`
      );

      try {
        const inventory = await codexproInventory(configForWorkspace(workspace), workspace, {
          includeGlobalSkills: parseBool(args.include_global_skills, true),
          includeMcpServers: true,
          maxSkills: limitInt(args.max_skills, 40, 1, 120)
        });
        check("inventory", "pass", `${inventory.skills.length} skills inspected, ${inventory.mcpServers.length} MCP server names visible`);
      } catch (error) {
        check("inventory", "fail", errorText(error));
      }

      try {
        const status = gitStatus(configForWorkspace(workspace), workspace);
        const gitFailed = looksLikeGitError(status);
        const changed = gitFailed ? 0 : changedStatusLines(status).length;
        check("git status", gitFailed ? "warn" : "pass", gitFailed ? status : `${changed} changed entries`);
      } catch (error) {
        check("git status", "fail", errorText(error));
      }

      let probeWasWritten = false;
      let probeOriginal: Buffer | undefined;
      let probeOriginalMode: number | undefined;
      let probeDirExisted = true;
      let probeAbsPath: string | undefined;

      if (parseBool(args.write_probe, false)) {
        if (workspaceConfig.writeMode === "off") {
          check("write/edit probe", "skipped", "skipped because CODEXPRO_WRITE_MODE=off");
        } else {
          try {
            assertWriteToolAllowed(workspaceConfig, probePath);
            const resolvedProbe = guard.resolve(workspace, probePath, { forWrite: true });
            probeAbsPath = resolvedProbe.absPath;
            try {
              const originalStat = await fsp.stat(probeAbsPath);
              if (!originalStat.isFile()) throw new CodexProError(`${probePath} exists but is not a regular file.`);
              probeOriginal = await fsp.readFile(probeAbsPath);
              probeOriginalMode = originalStat.mode;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            }
            try {
              await fsp.stat(path.dirname(probeAbsPath));
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
              probeDirExisted = false;
            }

            const content = [
              "# CodexPro Self Test",
              "",
              `Updated: ${new Date().toISOString()}`,
              `Workspace: ${workspace.root}`,
              "marker: before",
              ""
            ].join("\n");
            await writeTextFile(configForWorkspace(workspace), guard, workspace, probePath, content, { createDirs: true, overwrite: true });
            probeWasWritten = true;
            await editTextFile(configForWorkspace(workspace), guard, workspace, probePath, "marker: before", "marker: after", { expectedReplacements: 1 });
            const readBack = await readTextFile(configForWorkspace(workspace), guard, workspace, probePath, { maxBytes: 20_000 });
            if (!readBack.text.includes("marker: after")) throw new CodexProError("self-test edit marker was not found after edit.");
            const scopedStatus = gitStatus(configForWorkspace(workspace), workspace, guard, probePath);
            const scopedFiles = changedStatusLines(scopedStatus);
            filesTouched.push(probePath);
            check(
              "write/edit probe",
              scopedFiles.length && scopedFiles.every((line) => line.includes(probePath)) ? "pass" : "warn",
              scopedFiles.length ? `path-scoped status: ${scopedFiles.join(", ")}` : "path-scoped status clean after write/edit"
            );
          } catch (error) {
            check("write/edit probe", "fail", errorText(error));
          }
        }
      } else {
        check("write/edit probe", "skipped", "skipped unless write_probe=true is explicitly requested");
      }

      if (parseBool(args.pro_context_probe, true)) {
        try {
          let selectedPath = probeWasWritten ? probePath : undefined;
          if (!selectedPath) {
            for (const candidate of ["AGENTS.md", "README.md", "package.json", "pyproject.toml", "Cargo.toml", "go.mod"]) {
              try {
                await readTextFile(configForWorkspace(workspace), guard, workspace, candidate, { maxBytes: 4_000 });
                selectedPath = candidate;
                break;
              } catch {
                // Keep searching for a small existing text file; an empty selection is still a valid probe.
              }
            }
          }
          const context = await buildProContext(configForWorkspace(workspace), guard, workspace, {
            title: "CodexPro Self Test Context",
            selectedPaths: selectedPath ? [selectedPath] : [],
            includeImportantFiles: false,
            includeChangedFiles: false,
            includeDiff: false,
            includeAiBridge: false,
            maxFiles: 4,
            maxTotalBytes: 80_000
          });
          const exactOnly = selectedPath
            ? context.filesIncluded.length === 1 && context.filesIncluded[0] === selectedPath
            : context.filesIncluded.length === 0;
          check(
            "selected-only pro context",
            exactOnly ? "pass" : "fail",
            exactOnly
              ? selectedPath
                ? `included only ${selectedPath}`
                : "built an empty selected-only context without requiring a write probe"
              : `included ${context.filesIncluded.join(", ") || "no files"}`
          );
        } catch (error) {
          check("selected-only pro context", "fail", errorText(error));
        }
      } else {
        check("selected-only pro context", "skipped", "skipped by request");
      }

      if (probeWasWritten && probeAbsPath) {
        try {
          if (probeOriginal !== undefined) {
            await fsp.writeFile(probeAbsPath, probeOriginal);
            if (probeOriginalMode !== undefined) await fsp.chmod(probeAbsPath, probeOriginalMode);
            check("write/edit cleanup", "pass", `restored pre-existing ${probePath}`);
          } else {
            await fsp.unlink(probeAbsPath);
            if (!probeDirExisted) {
              try {
                await fsp.rmdir(path.dirname(probeAbsPath));
              } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== "ENOENT" && code !== "ENOTEMPTY") throw error;
              }
            }
            check("write/edit cleanup", "pass", `removed transient ${probePath}`);
          }
        } catch (error) {
          check("write/edit cleanup", "fail", errorText(error));
        }
      }

      if (parseBool(args.bash_probe, true)) {
        try {
          if (workspaceConfig.bashMode === "off") {
            check("bash policy", "skipped", "bash disabled");
          } else {
            if (executionStatus.kind === "docker") {
              check(
                "bash toolchain",
                executionStatus.available ? "pass" : "fail",
                executionStatus.available ? "Docker backend available; container tool versions are image-defined" : executionStatus.detail || "Docker backend unavailable"
              );
              check("git toolchain alignment", "skipped", "Docker container toolchain is image-defined; dedicated host Git remains separate");
            } else {
              bashToolchain = probeBashToolchain(workspaceConfig, workspace);
              const toolSummary = (["node", "npm", "npx", "git", "rg"] as const)
                .map((name) => {
                  const tool = bashToolchain?.tools[name];
                  return `${name}=${tool?.version || tool?.path || "unavailable"}`;
                })
                .join("; ");
              const inconsistentNodeToolchain = !bashToolchain.tools.node.path && Boolean(bashToolchain.tools.npm.path || bashToolchain.tools.npx.path);
              check("bash toolchain", inconsistentNodeToolchain ? "warn" : "pass", `${bashToolchain.cwd || "cwd unavailable"}; ${toolSummary}`);
              const shellGit = bashToolchain.tools.git;
              if (gitRuntime.available) {
                const aligned = Boolean(shellGit.version && gitRuntime.version && shellGit.version === gitRuntime.version);
                check("git toolchain alignment", aligned ? "pass" : "warn", `dedicated=${gitRuntime.version || "unavailable"} (${gitRuntime.executable || "PATH"}); shell=${shellGit.version || "unavailable"} (${shellGit.path || "unavailable"})`);
              }
            }
            const bashProbeOptions = { timeoutMs: 10_000, sessionId: workspaceConfig.bashSessionId };
            const pwd = await runBash(configForWorkspace(workspace), guard, workspace, "pwd", bashProbeOptions);
            if (workspaceConfig.bashMode === "safe") {
              try {
                await runBash(configForWorkspace(workspace), guard, workspace, "ls $HOME", bashProbeOptions);
                check("bash policy", "fail", "safe bash allowed environment expansion unexpectedly");
              } catch {
                check("bash policy", pwd.exitCode === 0 ? "pass" : "warn", "safe bash allowed pwd and blocked environment expansion");
              }
            } else {
              check("bash policy", pwd.exitCode === 0 ? "pass" : "fail", "full bash active; narrow Full Access accident guard enabled; arbitrary scripts remain trusted local execution");
            }
          }
        } catch (error) {
          check("bash policy", "fail", errorText(error));
        }
      } else {
        check("bash policy", "skipped", "skipped by request");
      }

      check(
        "terms boundary",
        "pass",
        "local workspace bridge only; does not provide models, proxy model access, bypass quotas, or execute remote/local agents from MCP"
      );

      const failed = checks.filter((item) => item.status === "fail").length;
      const warned = checks.filter((item) => item.status === "warn").length;
      const degraded = checks.filter((item) => item.status === "degraded").length;
      const skipped = checks.filter((item) => item.status === "skipped").length;
      const info = checks.filter((item) => item.status === "info").length;
      const passed = checks.filter((item) => item.status === "pass").length;
      const status = failed ? "fail" : warned ? "warn" : "pass";
      const text = [
        "# CodexPro Self Test",
        "",
        `Status: ${status}`,
        `Health: ${status}`,
        `Security posture: ${securityPosture}`,
        `Workspace: ${workspace.root}`,
        `Mode: tools=${workspaceConfig.toolMode}, write=${workspaceConfig.writeMode}, bash=${workspaceConfig.bashMode}${workspaceConfig.bashSessionId ? `, bash_session=${workspaceConfig.bashSessionId}${workspaceConfig.requireBashSession ? " required" : ""}` : ""}`,
        `Expected tools: ${expectedTools.length}`,
        `Registered tools: ${actualTools.length}`,
        `Duration: ${Date.now() - started} ms`,
        "",
        "## Checks",
        "",
        ...checks.map((item) => `- ${item.status.toUpperCase()} ${item.name}: ${item.detail}`),
        "",
        "## Terms Boundary",
        "",
        "CodexPro exposes local repo tools to the ChatGPT session the user controls. It does not provide models, proxy model access, resell access, modify quotas, bypass limits, or run local implementation agents through remote MCP tools."
      ].join("\n");

      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        status,
        health: status,
        security_posture: securityPosture,
        passed,
        warned,
        degraded,
        skipped,
        info,
        failed,
        duration_ms: Date.now() - started,
        expected_tools: expectedTools,
        expected_tool_count: expectedTools.length,
        registered_tools: actualTools,
        registered_tool_count: actualTools.length,
        bash_mode: config.bashMode,
        bash_runtime: bashRuntime,
        bash_toolchain: bashToolchain ?? null,
        git_runtime: gitRuntime,
        search_backend: searchBackend,
        bash_session_id: config.bashSessionId ?? null,
        require_bash_session: config.requireBashSession,
        write_mode: config.writeMode,
        tool_mode: config.toolMode,
        files_touched: filesTouched,
        checks,
        terms_boundary: {
          local_workspace_bridge: true,
          provides_models: false,
          proxies_model_access: false,
          bypasses_quotas: false,
          remote_agent_execution: false
        }
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "codexpro_inventory",
    {
      title: "CodexPro Inventory",
      description:
        "List CodexPro modes plus discovered skill names and configured MCP server names. Use this early when planning needs local agent capabilities.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        include_global_skills: z.boolean().optional().describe("Include user and plugin skill folders. Default: true."),
        include_mcp_servers: z.boolean().optional().describe("Include configured MCP server names from safe config files. Default: true."),
        max_skills: z.number().int().min(1).max(500).optional().describe("Maximum skills to list. Default: 120.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Reading CodexPro inventory...",
        "openai/toolInvocation/invoked": "CodexPro inventory ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const inventory = await codexproInventory(workspaceConfig, workspace, {
        includeGlobalSkills: parseBool(args.include_global_skills, true),
        includeMcpServers: parseBool(args.include_mcp_servers, true),
        maxSkills: limitInt(args.max_skills, 120, 1, 500)
      });
      return textResult(inventory.text, {
        package_name: CODEXPRO_PACKAGE_NAME,
        version: CODEXPRO_VERSION,
        workspace_id: workspace.id,
        root: workspace.root,
        bash_mode: workspaceConfig.bashMode,
        write_mode: workspaceConfig.writeMode,
        tool_mode: workspaceConfig.toolMode,
        skills: inventory.skills,
        skill_count: inventory.skills.length,
        mcp_servers: inventory.mcpServers,
        mcp_server_count: inventory.mcpServers.length,
        widget_uri: TOOL_CARD_URI
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "load_skill",
    {
      title: "Load Skill",
      description:
        "Load the bounded SKILL.md body for a discovered workspace, user, or plugin skill by name. Does not accept arbitrary paths; use after open_current_workspace/open_workspace shows skill_inventory.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        name: z.string().describe("Exact skill name from skill_inventory or codexpro_inventory."),
        source: z.enum(["workspace", "user", "plugin", "other"]).optional().describe("Optional source override. Without it, the highest-precedence skill is loaded."),
        path: z.string().optional().describe("Optional exact sanitized path override for diagnostics or an explicitly selected suppressed duplicate."),
        include_global_skills: z.boolean().optional().describe("Also scan installed user/plugin skills. Default: auto when source/path is not workspace."),
        max_skills: z.number().int().min(1).max(500).optional().describe("Maximum skills to scan while resolving the requested skill. Default: 500."),
        max_bytes: z.number().int().min(1000).max(100000).optional().describe("Maximum bytes to return from SKILL.md. Default: 40000.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Loading skill instructions...",
        "openai/toolInvocation/invoked": "Skill instructions loaded"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const requestedPath = typeof args.path === "string" ? args.path : undefined;
      const includeGlobalDefault =
        args.source === undefined ||
        (args.source !== undefined && args.source !== "workspace") ||
        Boolean(requestedPath && !requestedPath.startsWith("$WORKSPACE/"));
      const loaded = await loadSkill(workspace, {
        name: String(args.name ?? ""),
        source: args.source,
        path: requestedPath,
        includeGlobal: parseBool(args.include_global_skills, includeGlobalDefault),
        maxSkills: limitInt(args.max_skills, 500, 1, 500),
        maxBytes: limitInt(args.max_bytes, 40_000, 1_000, 100_000)
      });
      const truncated = loaded.truncated ? "\n\n[truncated: increase max_bytes if more context is required]" : "";
      const text = `# Load Skill\n\nName: ${loaded.skill.name}\nSource: ${loaded.skill.source}\nPath: ${loaded.skill.path}\nBytes: ${loaded.bytes}/${loaded.totalBytes}\n\n\`\`\`markdown\n${loaded.text}${truncated}\n\`\`\``;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        skill: loaded.skill,
        bytes: loaded.bytes,
        total_bytes: loaded.totalBytes,
        truncated: loaded.truncated,
        text: loaded.text
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "list_workspaces",
    {
      title: "List Workspaces",
      description: "List workspaces opened in this MCP session and identify the currently selected workspace.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Listing CodexPro workspaces...",
        "openai/toolInvocation/invoked": "CodexPro workspaces listed"
      }
    },
    async () => {
      const selectedWorkspaceId = workspaces.currentWorkspaceId();
      const current = workspaces.listWorkspaces();
      const text = current
        .map((workspace) => `- ${workspace.id} â€” ${workspace.root}${workspace.id === selectedWorkspaceId ? " (selected)" : ""} (opened ${workspace.openedAt})`)
        .join("\n");
      return textResult(text, {
        workspaces: current,
        count: current.length,
        selected_workspace_id: selectedWorkspaceId
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "open_current_workspace",
    {
      title: "Open Current Workspace",
      description:
        "Open and select the configured default workspace for this MCP session. Use this to return to the launch workspace after switching roots.",
      inputSchema: {
        include_tree: z.boolean().optional().describe("Include a compact file tree. Default: false for speed."),
        max_depth: z.number().int().min(1).max(8).optional().describe("Tree depth when include_tree=true. Default: 2."),
        include_skills: z.boolean().optional().describe("Discover skills by name/description. Default: false for speed."),
        include_global_skills: z.boolean().optional().describe("Also scan installed user/plugin skills when include_skills=true. Default: false.")
      },
      annotations: SESSION_READ_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Opening current CodexPro workspace...",
        "openai/toolInvocation/invoked": "Current CodexPro workspace opened"
      }
    },
    async (args) => {
      const workspace = workspaces.selectDefaultWorkspace();
      const workspaceConfig = configForWorkspace(workspace);
      const summary = await workspaceSummary(workspaceConfig, guard, workspace, {
        includeTree: parseBool(args.include_tree, false),
        maxDepth: limitInt(args.max_depth, 2, 1, 8),
        includeSkills: parseBool(args.include_skills, false),
        includeGlobalSkills: parseBool(args.include_global_skills, false),
        bootstrapContext: false
      });
      return textResult(summary.text, {
        workspace_id: summary.workspaceId,
        selected_workspace_id: summary.workspaceId,
        selection_scope: "mcp_session",
        cross_session_guidance: "Pass workspace_id explicitly after HTTP/ChatGPT MCP session turnover.",
        root: summary.root,
        agents_loaded: summary.agentsLoaded,
        agents_path: summary.agentsPath,
        global_agents_loaded: Boolean(summary.instructions.globalSource),
        global_agents_source: summary.instructions.globalSource,
        instruction_sources: summary.instructions.sources,
        instructions_complete: summary.instructions.complete,
        instruction_warnings: summary.instructions.warnings,
        instructions_text: summary.instructions.text,
        skills: summary.skills,
        skill_inventory: summary.skillInventory,
        skill_counts: summary.skillCounts,
        tree: summary.tree,
        git_status: summary.gitStatus,
        bash_mode: workspaceConfig.bashMode,
        write_mode: workspaceConfig.writeMode,
        tool_mode: workspaceConfig.toolMode
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "open_workspace",
    {
      title: "Open Workspace",
      description:
        "Open and select an allowed local project for this MCP session. Later calls in the same MCP session may omit workspace_id; across new HTTP/ChatGPT MCP sessions, pass the returned workspace_id explicitly or call open_workspace again.",
      inputSchema: {
        root: z.string().optional().describe("Project directory to open. Omit to use CODEXPRO_ROOT/current working directory. Supports ~/ paths."),
        path: z.string().optional().describe("Alias for root. Useful for clients that naturally send path instead of root."),
        include_tree: z.boolean().optional().describe("Include a compact file tree. Default: true."),
        max_depth: z.number().int().min(1).max(8).optional().describe("Tree depth. Default: 3."),
        max_files: z.number().int().min(1).max(3000).optional().describe("Alias for maximum tree entries. Default: 500."),
        include_skills: z.boolean().optional().describe("Discover skills by name/description. Default: false for speed."),
        include_global_skills: z.boolean().optional().describe("Also scan installed user/plugin skills when include_skills=true. Default: false."),
        bootstrap_context: z.boolean().optional().describe("Deprecated and ignored. Use handoff_to_agent to create .ai-bridge files.")
      },
      annotations: SESSION_READ_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Opening CodexPro workspace...",
        "openai/toolInvocation/invoked": "CodexPro workspace opened"
      }
    },
    async (args) => {
      if (args.root && args.path && args.root !== args.path) {
        throw new CodexProError("open_workspace accepts either root or path. If both are provided, they must match.");
      }
      const workspace = workspaces.openWorkspace(args.root ?? args.path);
      const workspaceConfig = configForWorkspace(workspace);
      const summary = await workspaceSummary(workspaceConfig, guard, workspace, {
        includeTree: args.include_tree !== false,
        maxDepth: limitInt(args.max_depth, 3, 1, 8),
        maxEntries: limitInt(args.max_files, 500, 1, 3000),
        includeSkills: parseBool(args.include_skills, false),
        includeGlobalSkills: parseBool(args.include_global_skills, false),
        bootstrapContext: false
      });
      return textResult(summary.text, {
        workspace_id: summary.workspaceId,
        selected_workspace_id: summary.workspaceId,
        selection_scope: "mcp_session",
        cross_session_guidance: "Pass workspace_id explicitly after HTTP/ChatGPT MCP session turnover.",
        root: summary.root,
        agents_loaded: summary.agentsLoaded,
        agents_path: summary.agentsPath,
        global_agents_loaded: Boolean(summary.instructions.globalSource),
        global_agents_source: summary.instructions.globalSource,
        instruction_sources: summary.instructions.sources,
        instructions_complete: summary.instructions.complete,
        instruction_warnings: summary.instructions.warnings,
        instructions_text: summary.instructions.text,
        skills: summary.skills,
        skill_inventory: summary.skillInventory,
        skill_counts: summary.skillCounts,
        tree: summary.tree,
        git_status: summary.gitStatus,
        bash_mode: workspaceConfig.bashMode,
        write_mode: workspaceConfig.writeMode,
        tool_mode: workspaceConfig.toolMode
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "workspace_snapshot",
    {
      title: "Workspace Snapshot",
      description: "Return git status, recent commits, .ai-bridge context, and a compact tree for an opened workspace.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        max_depth: z.number().int().min(1).max(8).optional().describe("Tree depth. Default: 3."),
        max_files: z.number().int().min(1).max(3000).optional().describe("Alias for maximum tree entries. Default: 500."),
        include_recovery: z.boolean().optional().describe("Include bounded read-only recent operation/job outcomes and ambiguous receipts. Default: false."),
        include_skills: z.boolean().optional().describe("Discover repo-local skills. Default: false for speed."),
        include_global_skills: z.boolean().optional().describe("Also scan home-level skill folders when include_skills=true. Default: false.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Collecting workspace snapshot...",
        "openai/toolInvocation/invoked": "Workspace snapshot ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const summary = await workspaceSummary(workspaceConfig, guard, workspace, {
        includeTree: true,
        maxDepth: limitInt(args.max_depth, 3, 1, 8),
        maxEntries: limitInt(args.max_files, 500, 1, 3000),
        includeSkills: parseBool(args.include_skills, false),
        includeGlobalSkills: parseBool(args.include_global_skills, false)
      });
      const ai = await readAiBridgeContext(configForWorkspace(workspace), guard, workspace);
      const instructionSources = summary.instructions;
      const analysis = workspaceConfig.analysisEnabled
        ? await inspectWorkspace(workspaceConfig, guard, workspace).catch(() => null)
        : null;
      const checks = await discoverTrustedChecks(workspaceConfig, guard, workspace).catch(() => []);
      const providerStatuses = workspaceConfig.analysisEnabled
        ? await resolveAnalysisProviders(workspaceConfig, workspace).catch(() => [])
        : [];
      const jobs = await jobStore.list(workspace.id).catch(() => []);
      const batches = await batchStore.list(workspace.id).catch(() => []);
      const goals = workspaceConfig.goalsEnabled ? await goalStoreFor(workspace).list(workspace.id).catch(() => []) : [];
      const processes = processManagerFor(workspace).list();
      const recentOperations = args.include_recovery === true
        ? await new OperationStore({ baseDir: workspaceConfig.operationDir, maxReceipts: workspaceConfig.maxOperationReceipts }).list(workspace.id).catch(() => [])
        : [];
      const recovery = args.include_recovery === true ? {
        recent_operations: recentOperations.slice(0, 12).map((op) => ({ id: op.id, kind: op.kind, state: op.state, updated_at: op.updatedAt })),
        recent_jobs: jobs.slice(0, 12).map((job) => ({ id: job.id, state: job.state, updated_at: job.updatedAt })),
        active_processes: processes.filter(process => process.state === "running").slice(0, 12).map(process => ({ id: process.id, state: process.state, started_at: process.startedAt, operation_id: process.operationId })),
        recent_batches: batches.slice(0, 12).map(batch => ({ id: batch.id, state: batch.state, updated_at: batch.updatedAt })),
        recent_goals: goals.slice(0, 12).map(goal => ({ id: goal.id, state: goal.state, updated_at: goal.updatedAt })),
        needs_reconciliation: recentOperations.filter((op) => op.state === "started").slice(0, 12).map((op) => op.id),
        warning: "Started receipts have an unknown outcome after reconnection. Use operation_status and inspect Git/files before retrying. Nothing was replayed. Managed references do not enumerate external agents."
      } : undefined;
      const activeStates = new Set(["queued", "running", "paused", "waiting", "active", "approved", "awaiting_review", "awaiting_projection"]);
      const activeWork = {
        processes: processes.filter((process) => process.state === "running").length,
        jobs: jobs.filter((job) => activeStates.has(job.state)).length,
        batches: batches.filter((batch) => activeStates.has(batch.state)).length,
        goals: goals.filter((goal) => activeStates.has(goal.state)).length,
        failed: jobs.filter((job) => job.state === "failed").length + batches.filter((batch) => batch.state === "stale").length,
        interrupted: jobs.filter((job) => job.state === "interrupted").length
      };
      const briefing = composeWorkspaceBriefing({
        workspace: { id: workspace.id, pathLabel: workspace.id },
        gitStatus: summary.gitStatus,
        recentCommits: summary.recentCommits,
        instructions: instructionSources.sources.map((source) => ({ path: source, scope: source.startsWith("global:") ? "global" : "." })),
        project: analysis ? { languages: analysis.languages, projectTypes: analysis.projectTypes, entrypoints: analysis.entrypoints } : undefined,
        checks: checks.map((check) => ({ id: check.id, label: check.command })),
        activeWork,
        capabilities: explainCapabilities({ config: workspaceConfig, registeredTools: toolNamesForMode(workspaceConfig), providerStatuses })
      });
      const text = `${summary.text}\n\n## AI handoff context\n\n${ai.text}`;
      const aiContextTruncated = ai.text.length > STRUCTURED_STRING_MAX_CHARS;
      const aiContextText = aiContextTruncated
        ? `${ai.text.slice(0, STRUCTURED_STRING_MAX_CHARS)}\n...[AI context truncated in structured output]`
        : ai.text;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        agents_loaded: summary.agentsLoaded,
        agents_path: summary.agentsPath,
        global_agents_loaded: Boolean(summary.instructions.globalSource),
        global_agents_source: summary.instructions.globalSource,
        instruction_sources: summary.instructions.sources,
        instructions_complete: summary.instructions.complete,
        instruction_warnings: summary.instructions.warnings,
        instructions_text: summary.instructions.text,
        skills: summary.skills,
        skill_inventory: summary.skillInventory,
        skill_counts: summary.skillCounts,
        tree: summary.tree,
        git_status: summary.gitStatus,
        recent_commits: summary.recentCommits,
        ai_context_files: ai.files,
        ai_context: { files: ai.files, text: aiContextText, truncated: aiContextTruncated },
        bash_mode: workspaceConfig.bashMode,
        write_mode: workspaceConfig.writeMode,
        tool_mode: workspaceConfig.toolMode,
        briefing,
        ...(recovery ? { recovery } : {})
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "inspect_workspace",
    {
      title: "Inspect Workspace",
      description: "Build a bounded repository map with languages, project types, entrypoints, areas, symbols, relationships, and coverage warnings.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().optional().describe("Optional workspace-relative area to emphasize. Default: entire workspace."),
        max_files: z.number().int().min(1).max(100000).optional().describe("Maximum returned file records. Default: 300."),
        include_symbols: z.boolean().optional().describe("Include symbols in structured output. Default: true."),
        include_relationships: z.boolean().optional().describe("Include relationships in structured output. Default: true."),
        max_symbols: z.number().int().min(1).max(100000).optional().describe("Maximum returned symbols. Analysis remains bounded by server config."),
        max_relationships: z.number().int().min(1).max(250000).optional().describe("Maximum returned relationships. Analysis remains bounded by server config."),
        continuation_token: z.string().regex(/^batch_[A-Za-z0-9-]{1,80}$/).optional().describe("Opaque continuation token from an incomplete inspect_workspace call; repeat the same request arguments.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Inspecting workspace analysis...",
        "openai/toolInvocation/invoked": "Workspace analysis ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      if (args.path) guard.resolve(workspace, args.path);
      const workspaceConfig = configForWorkspace(workspace);
      const inspectRequestFingerprint = createHash("sha256").update(JSON.stringify({ path: args.path ?? ".", max_files: args.max_files ?? null, include_symbols: args.include_symbols ?? null, include_relationships: args.include_relationships ?? null, max_symbols: args.max_symbols ?? null, max_relationships: args.max_relationships ?? null, limits: workspaceConfig.analysisLimits })).digest("hex");
      const inspection = await inspectWorkspaceResumable({ config: workspaceConfig, guard, workspace, store: batchStore, continuationToken: args.continuation_token, requestFingerprint: inspectRequestFingerprint });
      const result = inspection.analysis;
      const prefix = typeof args.path === "string" && args.path.trim()
        ? guard.resolve(workspace, args.path).relPath.replace(/^\.\/?$/, "")
        : "";
      const inScope = (filePath: string) => !prefix || filePath === prefix || filePath.startsWith(`${prefix}/`);
      const areaInScope = (areaPath: string) => !prefix || areaPath === "." || inScope(areaPath) || prefix.startsWith(`${areaPath}/`);
      const cardWorkspaceAnalysis = usesToolCard(config, "inspect_workspace");
      const fileLimit = cardWorkspaceAnalysis ? 120 : limitInt(args.max_files, 300, 1, config.analysisLimits.maxInventoryFiles);
      const symbolLimit = cardWorkspaceAnalysis ? 80 : limitInt(args.max_symbols, 500, 1, config.analysisLimits.maxSymbols);
      const relationshipLimit = cardWorkspaceAnalysis ? 120 : limitInt(args.max_relationships, 800, 1, config.analysisLimits.maxRelationships);
      const scopedFiles = result.files.filter((file) => inScope(file.path));
      const scopedSymbols = result.symbols.filter((symbol) => inScope(symbol.path));
      const scopedRelationships = result.relationships.filter((relationship) => inScope(relationship.from) || inScope(relationship.to));
      const files = scopedFiles.slice(0, fileLimit);
      const symbols = args.include_symbols === false
        ? []
        : scopedSymbols.slice(0, symbolLimit);
      const relationships = args.include_relationships === false
        ? []
        : scopedRelationships.slice(0, relationshipLimit);
      const outputLimited = files.length < scopedFiles.length ||
        (args.include_symbols !== false && symbols.length < scopedSymbols.length) ||
        (args.include_relationships !== false && relationships.length < scopedRelationships.length);
      const outputWarnings = [
        ...result.warnings,
        ...(outputLimited ? ["Structured output was limited. Use path or max_* arguments to request a narrower or larger result."] : [])
      ];
      const text = [
        "# Workspace Analysis",
        "",
        `Workspace: ${workspace.root}`,
        `Projects: ${result.projectTypes.join(", ") || "unknown"}`,
        `Languages: ${result.languages.join(", ") || "unknown"}`,
        `Entrypoints: ${result.entrypoints.filter(inScope).join(", ") || "none detected"}`,
        `Coverage: ${result.coverage.analyzedFiles}/${result.coverage.inventoryFiles} files analyzed, ${result.coverage.symbolCount} symbols, ${result.coverage.relationshipCount} relationships${result.coverage.truncated ? " (partial)" : ""}`,
        `Returned: ${files.length} files, ${symbols.length} symbols, ${relationships.length} relationships`,
        ...(outputWarnings.length ? ["", "## Warnings", "", ...outputWarnings.map((warning) => `- ${warning}`)] : [])
      ].join("\n");
      return textResult(text, {
        schema_version: 1,
        workspace_id: workspace.id,
        root: workspace.root,
        path: args.path ?? ".",
        languages: result.languages,
        project_types: result.projectTypes,
        entrypoints: result.entrypoints.filter(inScope),
        important_files: result.importantFiles.filter(inScope),
        areas: result.areas.filter((area) => areaInScope(area.path)),
        files,
        symbols,
        relationships,
        coverage: result.coverage,
        warnings: outputWarnings,
        output_limited: outputLimited,
        returned: { files: files.length, symbols: symbols.length, relationships: relationships.length },
        cache: result.cache,
        complete: inspection.complete,
        continuation_token: inspection.continuationToken ?? null,
        ...(inspection.batch ? { batch: publicBatchRecord(inspection.batch) } : {})
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "tree",
    {
      title: "File Tree",
      description: "List files and directories inside the workspace, excluding blocked paths.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().optional().describe("Directory relative to workspace root. Default: ."),
        max_depth: z.number().int().min(1).max(12).optional().describe("Maximum depth. Default: 4."),
        include_hidden: z.boolean().optional().describe("Include dotfiles/dotfolders that are not blocked. Default: false."),
        max_entries: z.number().int().min(1).max(3000).optional().describe("Maximum entries. Default: 800.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Listing workspace files...",
        "openai/toolInvocation/invoked": "Workspace files listed"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await repoTree(configForWorkspace(workspace), guard, workspace, {
        path: args.path ?? ".",
        maxDepth: limitInt(args.max_depth, 4, 1, 12),
        includeHidden: parseBool(args.include_hidden, false),
        maxEntries: limitInt(args.max_entries, 800, 1, 3000)
      });
      return textResult(result.text, { workspace_id: workspace.id, root: workspace.root, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "search",
    {
      title: "Search Files",
      description: "Use this for targeted verification or code lookup. Prefer one specific final search instead of repeated broad verification searches.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        query: z.string().describe("Text or regex to search for."),
        regex: z.boolean().optional().describe("Treat query as a regular expression. Uses ripgrep syntax when available, otherwise JavaScript regex syntax. Default: false."),
        path: z.string().optional().describe("Directory or file relative to workspace root. Default: ."),
        glob: z.string().optional().describe("Optional glob, for example src/**/*.ts."),
        include_hidden: z.boolean().optional().describe("Include hidden files that are not blocked. Default: false."),
        max_results: z.number().int().min(1).max(2000).optional().describe("Maximum results. Default from config."),
        intent: z.enum(["auto", "text", "symbol", "references", "impact"]).optional().describe("Optional structured search intent. Omit for legacy lexical behavior."),
        symbol: z.string().optional().describe("Optional symbol query. Uses repository analysis and overrides query text."),
        include_tests: z.boolean().optional().describe("Include related tests in structured results. Default: false.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Searching workspace...",
        "openai/toolInvocation/invoked": "Workspace search complete"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await searchWorkspace(configForWorkspace(workspace), guard, workspace, {
        query: args.query,
        regex: parseBool(args.regex, false),
        root: args.path ?? ".",
        glob: args.glob,
        includeHidden: parseBool(args.include_hidden, false),
        maxResults: limitInt(args.max_results, config.maxSearchResults, 1, config.maxSearchResults),
        intent: args.intent,
        symbol: args.symbol,
        includeTests: args.include_tests === undefined ? undefined : parseBool(args.include_tests, false)
      });
      const structured: Record<string, unknown> = {
        workspace_id: workspace.id,
        root: workspace.root,
        matches: result.matches,
        truncated: result.truncated,
        used: result.used
      };
      if (result.analysis) structured.analysis = result.analysis;
      return textResult(result.text, structured);
    }
  );

  registerCodexTool(
    config,
    server,
    "read",
    {
      title: "Read File",
      description: "Read a specific text file with line numbers. Avoid rereading files after write/edit/apply_patch unless exact final content is needed.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().describe("File path relative to workspace root."),
        start_line: z.number().int().min(1).optional().describe("First line to read. Default: 1."),
        end_line: z.number().int().min(1).optional().describe("Last line to read. Default: end of file."),
        max_bytes: z.number().int().min(1000).max(2000000).optional().describe("Maximum file bytes. Capped by server config.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Reading file...",
        "openai/toolInvocation/invoked": "File read"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await readTextFile(configForWorkspace(workspace), guard, workspace, args.path, {
        startLine: args.start_line,
        endLine: args.end_line,
        maxBytes: args.max_bytes
      });
      const text = `# Read File\n\nPath: ${result.path}\nLines: ${result.startLine}-${result.endLine} of ${result.totalLines}\nBytes: ${result.bytes}\nSHA-256: ${result.sha256}\n\n\`\`\`text\n${result.text}\n\`\`\``;
      return textResult(text, { workspace_id: workspace.id, root: workspace.root, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "view_image",
    {
      title: "View Image",
      description: "Inspect a PNG, JPEG, GIF, or WebP image from the active workspace. Returns native MCP image content plus dimensions and SHA-256.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().describe("Image path relative to workspace root."),
        max_bytes: z.number().int().min(4096).max(6000000).optional().describe("Maximum image bytes. Default: 1–2 MB depending on read limit; explicitly request up to 6 MB for screenshots.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await viewWorkspaceImage(configForWorkspace(workspace), guard, workspace, args.path, args.max_bytes);
      const dimensions = result.width && result.height ? `${result.width}x${result.height}` : "unknown";
      return {
        content: [
          {
            type: "text",
            text: `Image: ${result.path}\nType: ${result.mimeType}\nDimensions: ${dimensions}\nBytes: ${result.bytes}\nSHA-256: ${result.sha256}`
          },
          { type: "image", data: result.data, mimeType: result.mimeType }
        ],
        structuredContent: redactStructured({
          workspace_id: workspace.id,
          root: workspace.root,
          path: result.path,
          mime_type: result.mimeType,
          width: result.width ?? null,
          height: result.height ?? null,
          bytes: result.bytes,
          sha256: result.sha256
        })
      };
    }
  );

  registerCodexTool(
    config,
    server,
    "prepare_change_set",
    {
      title: "Prepare Change Set",
      description: "Prepare an atomic multi-file text change set with SHA-256 preconditions. No files are changed until apply_change_set succeeds.",
      inputSchema: {
        workspace_id: z.string().optional(),
        idempotency_key: z.string().min(1).max(256).optional(),
        changes: z.array(z.object({
          path: z.string(),
          content: z.string(),
          expected_sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional()
        })).min(1).max(config.maxOperationFiles)
      },
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const prepared = await prepareChangeSet({
        operationManager: operationManagerFor(workspace), config: workspaceConfig, guard, workspace,
        idempotencyKey: args.idempotency_key,
        changes: args.changes.map((change: any) => ({ path: change.path, content: change.content, expectedSha256: change.expected_sha256 }))
      });
      return textResult(`# Prepared Change Set\n\nID: ${prepared.id}\nFiles: ${prepared.paths.length}\nBytes: ${prepared.totalBytes}`, { change_set: prepared });
    }
  );

  registerCodexTool(
    config,
    server,
    "apply_change_set",
    {
      title: "Apply Change Set",
      description: "Atomically apply a prepared change set after rechecking every SHA-256 precondition.",
      inputSchema: { workspace_id: z.string().optional(), change_set_id: z.string().regex(/^cs_[A-Za-z0-9-]{1,80}$/) },
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const prepared = getPreparedChangeSet(args.change_set_id);
      if (!prepared) throw new CodexProError(`Unknown or expired change set id: ${args.change_set_id}`);
      if (prepared.workspaceId !== workspace.id) throw new CodexProError("Change set belongs to a different workspace.");
      assertWorkspaceToolPolicy(workspace, "apply_change_set", args, prepared.paths);
      let receipt;
      let checkpointId: string | undefined;
      if (prepared.state === "prepared") {
        const checkpointed = await checkpointedMutation(workspace, prepared.paths, () => applyChangeSet(args.change_set_id));
        receipt = checkpointed.result;
        checkpointId = checkpointed.checkpointId;
      } else {
        receipt = await applyChangeSet(args.change_set_id);
      }
      if (receipt.state === "completed") invalidateWorkspaceDerivedState(workspace.id);
      return textResult(`# Apply Change Set\n\nOperation: ${receipt.id}\nState: ${receipt.state}${checkpointId ? `\nCheckpoint: ${checkpointId}` : ""}`, { operation: receipt, change_set: getPreparedChangeSet(args.change_set_id), ...(checkpointId ? { checkpoint_id: checkpointId } : {}) });
    }
  );

  registerCodexTool(
    config,
    server,
    "revert_operation",
    {
      title: "Revert Operation",
      description: "Safely revert an applied transactional change set only when affected files still match the recorded post-operation hashes.",
      inputSchema: { workspace_id: z.string().optional(), operation_id: z.string().regex(/^op_[A-Za-z0-9-]{1,80}$/) },
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceId = workspaceForRevertOperation(args.operation_id);
      if (workspaceId && workspaceId !== workspace.id) throw new CodexProError("Operation belongs to a different workspace.");
      const receipt = await revertOperation(args.operation_id);
      invalidateWorkspaceDerivedState(workspace.id);
      return textResult(`# Revert Operation\n\nOperation: ${receipt.id}\nState: ${receipt.state}`, { operation: receipt, reverted_operation_id: args.operation_id });
    }
  );

  registerCodexTool(
    config,
    server,
    "restore_checkpoint",
    {
      title: "Restore Checkpoint",
      description: "Restore files touched by one finalized CodexPro checkpoint only when every current file still matches the recorded post-mutation state.",
      inputSchema: {
        workspace_id: z.string().optional(),
        checkpoint_id: z.string().regex(/^chk_[A-Za-z0-9-]{1,80}$/)
      },
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const checkpoint = await checkpointStore.get(workspace.id, args.checkpoint_id);
      if (!checkpoint) throw new CodexProError(`Unknown checkpoint id: ${args.checkpoint_id}`);
      assertWorkspaceToolPolicy(workspace, "restore_checkpoint", args, checkpoint.entries.map((entry) => entry.path));
      const receipt = await restoreCheckpoint({
        config: configForWorkspace(workspace),
        guard,
        workspace,
        store: checkpointStore,
        operationManager: operationManagerFor(workspace),
        checkpointId: args.checkpoint_id
      });
      invalidateWorkspaceDerivedState(workspace.id);
      return textResult(
        `# Restore Checkpoint\n\nCheckpoint: ${args.checkpoint_id}\nOperation: ${receipt.id}\nState: ${receipt.state}`,
        { checkpoint_id: args.checkpoint_id, operation: receipt, paths: checkpoint.entries.map((entry) => entry.path) }
      );
    }
  );

  registerCodexTool(
    config,
    server,
    "write",
    {
      title: "Write File",
      description: "Create or overwrite a meaningful text file inside the workspace. New files use an atomic rename; existing files retain their inode and metadata. Returns a unified diff; pass the SHA from read when overwriting shared files.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().describe("File path relative to workspace root."),
        content: z.string().describe("Complete file contents to write."),
        create_dirs: z.boolean().optional().describe("Create parent directories if missing. Default: true."),
        overwrite: z.boolean().optional().describe("Allow overwriting existing files. Default: true."),
        expected_sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional().describe("Optional SHA-256 from read. Fails instead of overwriting if another session changed the file."),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing durable operation instead of repeating the mutation."),
      },
      annotations: LOCAL_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Writing file...",
        "openai/toolInvocation/invoked": "File written"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const resolved = guard.resolve(workspace, args.path, { forWrite: true });
      assertWriteToolAllowed(configForWorkspace(workspace), resolved.relPath);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "write", idempotencyKey: args.idempotency_key },
        () => checkpointedMutation(workspace, [resolved.relPath], () => writeTextFile(configForWorkspace(workspace), guard, workspace, args.path, String(args.content ?? ""), {
          createDirs: args.create_dirs !== false, overwrite: args.overwrite !== false, expectedSha256: args.expected_sha256
        })),
        (value) => ({ paths: [value.result.path], bytes: value.result.bytes, additions: value.result.diff.additions, deletions: value.result.diff.deletions, afterHashes: { [value.result.path]: value.result.sha256 }, note: `checkpoint ${value.checkpointId}` })
      );
      if (execution.replayed || !execution.result) return textResult("# Write File\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; mutation not repeated.", { operation: execution.receipt, replayed: true });
      const { result, checkpointId } = execution.result;
      if (result.diff.changed) invalidateWorkspaceDerivedState(workspace.id);
      const text = `# Write File\n\nPath: ${result.path}\nExisted before: ${result.existed}\nBytes: ${result.bytes}\nSHA-256: ${result.sha256}\nDiff stats: +${result.diff.additions} -${result.diff.deletions}${diffBlock(result.diff.diff)}`;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: result.path,
        existed: result.existed,
        bytes: result.bytes,
        sha256: result.sha256,
        additions: result.diff.additions,
        deletions: result.diff.deletions,
        diff: result.diff.diff,
        checkpoint_id: checkpointId,
        operation: execution.receipt
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "edit",
    {
      title: "Edit File",
      description: "Apply a targeted exact text replacement while retaining the existing file inode and metadata. Returns a unified diff; pass the SHA from read to reject stale multi-session edits.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().describe("File path relative to workspace root."),
        old_text: z.string().describe("Exact text to replace. Must match once unless replace_all=true."),
        new_text: z.string().describe("Replacement text."),
        replace_all: z.boolean().optional().describe("Replace all occurrences. Default: false."),
        expected_replacements: z.number().int().min(1).optional().describe("Fail if actual replacement count differs."),
        expected_sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional().describe("Optional SHA-256 from read. Fails if another session changed the file."),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing durable operation instead of repeating the mutation."),
      },
      annotations: LOCAL_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Editing file...",
        "openai/toolInvocation/invoked": "File edited"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const resolved = guard.resolve(workspace, args.path, { forWrite: true });
      assertWriteToolAllowed(configForWorkspace(workspace), resolved.relPath);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "edit", idempotencyKey: args.idempotency_key },
        () => checkpointedMutation(workspace, [resolved.relPath], () => editTextFile(configForWorkspace(workspace), guard, workspace, args.path, String(args.old_text ?? ""), String(args.new_text ?? ""), {
          replaceAll: parseBool(args.replace_all, false), expectedReplacements: args.expected_replacements, expectedSha256: args.expected_sha256
        })),
        (value) => ({ paths: [value.result.path], bytes: value.result.bytes, additions: value.result.diff.additions, deletions: value.result.diff.deletions, afterHashes: { [value.result.path]: value.result.sha256 }, note: `checkpoint ${value.checkpointId}` })
      );
      if (execution.replayed || !execution.result) return textResult("# Edit File\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; mutation not repeated.", { operation: execution.receipt, replayed: true });
      const { result, checkpointId } = execution.result;
      if (result.diff.changed) invalidateWorkspaceDerivedState(workspace.id);
      const text = `# Edit File\n\nPath: ${result.path}\nReplacements: ${result.replacements}\nBytes: ${result.bytes}\nSHA-256: ${result.sha256}\nDiff stats: +${result.diff.additions} -${result.diff.deletions}${diffBlock(result.diff.diff)}`;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: result.path,
        replacements: result.replacements,
        bytes: result.bytes,
        sha256: result.sha256,
        additions: result.diff.additions,
        deletions: result.diff.deletions,
        diff: result.diff.diff,
        checkpoint_id: checkpointId,
        operation: execution.receipt
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "apply_patch",
    {
      title: "Apply Patch",
      description:
        "Apply one unified diff patch inside the workspace. Paths are validated before applying. Prefer edit for tiny replacements and apply_patch for multi-file diffs.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        patch: z.string().describe("Unified diff patch to apply. File paths must stay inside the workspace and avoid blocked paths."),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing durable operation instead of repeating the mutation."),
      },
      annotations: LOCAL_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Applying patch...",
        "openai/toolInvocation/invoked": "Patch applied"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const patchText = String(args.patch ?? "");
      const touchedPaths = patchTouchedPaths(patchText);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "apply_patch", idempotencyKey: args.idempotency_key },
        () => touchedPaths.length
          ? checkpointedMutation(workspace, touchedPaths, () => applyWorkspacePatch(configForWorkspace(workspace), guard, workspace, patchText))
          : applyWorkspacePatch(configForWorkspace(workspace), guard, workspace, patchText).then((result) => ({ result, checkpointId: "" })),
        (value) => ({ paths: value.result.paths, additions: value.result.additions, deletions: value.result.deletions, note: value.checkpointId ? `checkpoint ${value.checkpointId}` : undefined })
      );
      if (execution.replayed || !execution.result) return textResult("# Apply Patch\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; mutation not repeated.", { operation: execution.receipt, replayed: true });
      const { result, checkpointId } = execution.result;
      if (result.changed) invalidateWorkspaceDerivedState(workspace.id);
      const text = [
        "# Apply Patch",
        "",
        `Paths: ${result.paths.join(", ")}`,
        `Diff stats: +${result.additions} -${result.deletions}`,
        result.stderr ? `stderr: ${result.stderr}` : "",
        result.diff ? diffBlock(result.diff) : "No diff output."
      ].filter(Boolean).join("\n");
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        paths: result.paths,
        stdout: result.stdout,
        stderr: result.stderr,
        additions: result.additions,
        deletions: result.deletions,
        changed: result.changed,
        diff: result.diff,
        ...(checkpointId ? { checkpoint_id: checkpointId } : {}),
        operation: execution.receipt
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "import_file",
    {
      title: "Import Attachment File",
      description:
        "Import a ChatGPT Apps SDK attachment into the workspace. Accepts only a platform file object with download_url and file_id. Not a general URL downloader. Overwrite is off by default.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        file: z
          .object({
            download_url: z.string().describe("Temporary HTTPS download URL provided by ChatGPT."),
            file_id: z.string().describe("ChatGPT file id for this attachment."),
            mime_type: z.string().optional().describe("Optional MIME type declared by ChatGPT."),
            file_name: z.string().optional().describe("Optional original file name declared by ChatGPT.")
          })
          .describe("ChatGPT Apps SDK file reference from openai/fileParams."),
        destination: z.string().describe("Destination path relative to the workspace root."),
        overwrite: z.boolean().optional().describe("Replace an existing destination file. Default: false."),
        expected_sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional().describe("Optional SHA-256 of the attachment bytes. Import fails on mismatch."),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing durable operation instead of repeating the mutation."),
      },
      annotations: LOCAL_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/fileParams": ["file"],
        "openai/toolInvocation/invoking": "Importing attachment...",
        "openai/toolInvocation/invoked": "Attachment imported"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const resolved = guard.resolve(workspace, args.destination, { forWrite: true });
      assertWriteToolAllowed(configForWorkspace(workspace), resolved.relPath);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "import_file", idempotencyKey: args.idempotency_key },
        () => importAttachmentFile(configForWorkspace(workspace), guard, workspace, {
          file: args.file, destination: String(args.destination ?? ""), overwrite: args.overwrite === true, expectedSha256: args.expected_sha256
        }),
        (value) => ({ paths: [value.path], bytes: value.bytes, afterHashes: { [value.path]: value.sha256 } })
      );
      if (execution.replayed || !execution.result) return textResult("# Import File\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; mutation not repeated.", { operation: execution.receipt, replayed: true });
      const result = execution.result;
      invalidateWorkspaceDerivedState(workspace.id);
      const text = [
        "# Import File",
        "",
        `Path: ${result.path}`,
        `Bytes: ${result.bytes}`,
        `SHA-256: ${result.sha256}`,
        `Declared MIME: ${result.declared_mime_type ?? "unknown"}`,
        `Detected MIME: ${result.detected_mime_type ?? "unknown"}`,
        `MIME status: ${result.mime_type_status}`,
        `Verified: ${result.verified}`,
        `Overwritten: ${result.overwritten}`
      ].join("\n");
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: result.path,
        bytes: result.bytes,
        declared_mime_type: result.declared_mime_type,
        detected_mime_type: result.detected_mime_type,
        mime_type_status: result.mime_type_status,
        sha256: result.sha256,
        verified: result.verified,
        file_id: result.file_id,
        file_name: result.file_name,
        overwritten: result.overwritten,
        operation: execution.receipt
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "goal_status",
    {
      title: "Goal Status",
      description: "Read one durable Goal without exposing its private worktree path or persisted runtime snapshot.",
      inputSchema: { workspace_id: z.string().optional(), goal_id: z.string().describe("Goal id returned by propose_goal.") },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const record = await goalStoreFor(workspace).require(String(args.goal_id ?? ""));
      const result = publicGoalRecord(record);
      return textResult(`# Goal Status\n\n${JSON.stringify(result, null, 2)}`, result);
    }
  );

  registerCodexTool(
    config,
    server,
    "list_goals",
    {
      title: "List Goals",
      description: "List bounded durable Goals for the selected workspace. Private Goal storage/worktree paths are omitted.",
      inputSchema: { workspace_id: z.string().optional() },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const goals = (await goalStoreFor(workspace).list(workspace.id)).map(publicGoalRecord);
      return textResult(`# Goals\n\n${goals.length ? goals.map((goal) => `${goal.id} â€” ${goal.state} â€” ${goal.title}`).join("\n") : "No Goals."}`, { workspace_id: workspace.id, goals, count: goals.length });
    }
  );

  const goalTaskSchema = z.object({
    id: z.string().min(1).max(64), title: z.string().min(1).max(160), kind: z.enum(["command", "check"]),
    command: z.string().max(2000).optional(), check_id: z.string().max(128).optional(), depends_on: z.array(z.string().min(1).max(64)).max(64).optional()
  });

  registerCodexTool(
    config,
    server,
    "propose_goal",
    {
      title: "Propose Goal",
      description: "Persist a bounded multi-step Goal proposal. This does not execute tasks; approval and start are separate explicit operations.",
      inputSchema: {
        workspace_id: z.string().optional(), title: z.string().min(1).max(160), summary: z.string().max(1000).optional(),
        max_workers: z.number().int().min(1).max(8).optional(), tasks: z.array(goalTaskSchema).min(1).max(256)
      },
      annotations: HANDOFF_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const record = await proposeGoal(goalStoreFor(workspace), {
        workspace, title: args.title, summary: args.summary, maxWorkers: args.max_workers,
        tasks: args.tasks.map((task: any) => ({ id: task.id, title: task.title, kind: task.kind, command: task.command, checkId: task.check_id, dependsOn: task.depends_on ?? [] }))
      }, { maxTasks: workspaceConfig.maxGoalTasks, maxWorkers: workspaceConfig.maxGoalWorkers });
      const result = publicGoalRecord(record);
      const executionHint = executionHintPublic(classifyExecutionHint({ category: "multi_stage", hasDependencyGraph: record.tasks.length > 1 || record.tasks.some((task) => task.dependsOn.length > 0), requiresReviewProjection: true }));
      return textResult(`# Goal Proposed\n\nID: ${record.id}\nFingerprint: ${record.fingerprint}\nTasks: ${record.tasks.length}\n\nApprove this exact fingerprint before execution.`, { ...result, execution_hint: executionHint });
    }
  );

  registerCodexTool(
    config,
    server,
    "approve_goal",
    {
      title: "Approve Goal",
      description: "Approve the exact immutable Goal proposal fingerprint. Approval still does not start execution.",
      inputSchema: { workspace_id: z.string().optional(), goal_id: z.string(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/i) },
      annotations: HANDOFF_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const record = await approveGoal(goalStoreFor(workspace), String(args.goal_id), String(args.fingerprint));
      return textResult(`# Goal Approved\n\n${record.id} is approved but not started.`, publicGoalRecord(record));
    }
  );

  registerCodexTool(
    config,
    server,
    "start_goal",
    {
      title: "Start Goal",
      description: "Start an approved Goal in a detached Git worktree. The detached worker may survive this MCP session and stops at the review boundary.",
      inputSchema: { workspace_id: z.string().optional(), goal_id: z.string(), session_id: z.string().optional().describe("Required when this CodexPro profile uses a Bash session guard.") },
      annotations: BASH_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      assertBashSession(workspaceConfig, args.session_id);
      const store = goalStoreFor(workspace);
      await authorizeGoalTasks(workspace, (await store.require(String(args.goal_id))).tasks);
      const record = await startGoal(workspaceConfig, store, workspace, String(args.goal_id), policyRegistry.ensure(workspace.root).sha256);
      return textResult(`# Goal Started\n\n${record.id} is running in isolated execution. Source projection is not automatic.`, publicGoalRecord(record));
    }
  );

  for (const [name, title, action] of [
    ["pause_goal", "Pause Goal", pauseGoal], ["resume_goal", "Resume Goal", resumeGoal], ["cancel_goal", "Cancel Goal", cancelGoal]
  ] as const) {
    registerCodexTool(
      config, server, name,
      { title, description: `${title} by updating durable scheduler control state. This does not project changes into the source workspace.`, inputSchema: { workspace_id: z.string().optional(), goal_id: z.string(), ...(name === "resume_goal" ? { session_id: z.string().optional() } : {}) }, annotations: LOCAL_WRITE_ANNOTATIONS },
      async (args) => {
        const workspace = workspaces.getWorkspace(args.workspace_id);
        if (name === "resume_goal") {
          assertBashSession(configForWorkspace(workspace), args.session_id);
          await authorizeGoalTasks(workspace, (await goalStoreFor(workspace).require(String(args.goal_id))).tasks);
        }
        const record = name === "resume_goal"
          ? await resumeGoal(goalStoreFor(workspace), String(args.goal_id), configForWorkspace(workspace), workspace, policyRegistry.ensure(workspace.root).sha256)
          : await (name === "pause_goal" ? pauseGoal : cancelGoal)(goalStoreFor(workspace), String(args.goal_id));
        return textResult(`# ${title}\n\nState: ${record.state}`, publicGoalRecord(record));
      }
    );
  }

  registerCodexTool(
    config,
    server,
    "review_goal",
    {
      title: "Review Goal",
      description: "Review isolated Goal changes, run safety preflight, and pin a patch fingerprint. Does not alter the source workspace.",
      inputSchema: { workspace_id: z.string().optional(), goal_id: z.string() },
      annotations: HANDOFF_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await reviewGoal(configForWorkspace(workspace), guard, goalStoreFor(workspace), workspace, String(args.goal_id));
      const publicRecord = publicGoalRecord(result.record);
      const preview = previewText(result.patch, 120, 30_000);
      return textResult(`# Goal Review\n\nPaths: ${result.paths.join(", ") || "none"}\nPatch SHA-256: ${result.patchSha256}\nReview fingerprint: ${result.reviewFingerprint}\n\n\`\`\`diff\n${preview}\n\`\`\``, { ...publicRecord, paths: result.paths, patch_sha256: result.patchSha256, review_fingerprint: result.reviewFingerprint, preflight: result.preflight });
    }
  );

  registerCodexTool(
    config,
    server,
    "project_goal",
    {
      title: "Project Goal Result",
      description: "Explicitly project the exact reviewed isolated patch into the unchanged source workspace. Requires source HEAD/fingerprint, review fingerprint, and authorize=true. Never commits or pushes.",
      inputSchema: {
        workspace_id: z.string().optional(), goal_id: z.string(), expected_source_head: z.string().regex(/^[a-f0-9]{40,64}$/i),
        expected_source_fingerprint: z.string().regex(/^[a-f0-9]{64}$/i), review_fingerprint: z.string().regex(/^[a-f0-9]{64}$/i), authorize: z.literal(true)
      },
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const record = await projectGoal({
        config: configForWorkspace(workspace), guard, store: goalStoreFor(workspace), workspace, operationManager: operationManagerFor(workspace),
        id: String(args.goal_id), expectedSourceHead: String(args.expected_source_head), expectedSourceFingerprint: String(args.expected_source_fingerprint),
        reviewFingerprint: String(args.review_fingerprint), authorize: args.authorize === true
      });
      invalidateWorkspaceDerivedState(workspace.id);
      return textResult(`# Goal Projected\n\n${record.id} projected through operation ${record.projectionOperationId}. No commit or push was performed.`, publicGoalRecord(record));
    }
  );

  registerCodexTool(
    config,
    server,
    "inspect_archive",
    {
      title: "Inspect Archive",
      description: "Inspect a bounded ZIP archive manifest without extracting it. Rejects unsafe members, ZIP64, encryption, unsupported compression, and configured size/ratio limits.",
      inputSchema: {
        workspace_id: z.string().optional(),
        path: z.string().describe("ZIP archive path relative to the workspace root.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await inspectArchive(configForWorkspace(workspace), guard, workspace, String(args.path ?? ""));
      return textResult(`# Archive Manifest\n\n${result.entries.map((entry) => `${entry.directory ? "dir" : "file"} ${entry.name} (${entry.expandedBytes} bytes)`).join("\n") || "Empty archive."}`, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "read_document",
    {
      title: "Read Document",
      description: "Read bounded text and metadata from PDF, DOCX, PPTX, or XLSX without executing macros, embedded code, or external applications.",
      inputSchema: {
        workspace_id: z.string().optional(),
        path: z.string().describe("Document path relative to the workspace root."),
        max_output_bytes: z.number().int().min(1000).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await readDocument(configForWorkspace(workspace), guard, workspace, { path: String(args.path ?? ""), maxOutputBytes: args.max_output_bytes });
      return textResult(`# Document\n\nFormat: ${result.format}\nSections: ${result.sections}\nBytes: ${result.bytes}\n\n${result.text}`, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "read_notebook",
    {
      title: "Read Notebook",
      description: "Read bounded structured metadata, cells, and output summaries from a Jupyter notebook without executing it.",
      inputSchema: {
        workspace_id: z.string().optional(),
        path: z.string().describe("Jupyter notebook path relative to the workspace root."),
        cell_indices: z.array(z.number().int().min(0)).max(100).optional(),
        start_cell: z.number().int().min(0).optional(),
        end_cell: z.number().int().min(0).optional(),
        include_outputs: z.boolean().optional(),
        max_output_bytes: z.number().int().min(1000).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await readNotebook(configForWorkspace(workspace), guard, workspace, {
        path: String(args.path ?? ""),
        cellIndices: args.cell_indices,
        startCell: args.start_cell,
        endCell: args.end_cell,
        includeOutputs: args.include_outputs,
        maxOutputBytes: args.max_output_bytes
      });
      return textResult(`# Notebook\n\nPath: ${result.path}\nCells: ${result.cellCount} (code ${result.codeCells}, markdown ${result.markdownCells}, raw ${result.rawCells})\nSelected: ${result.selectedCells.length}\n\n${result.selectedCells.map((cell) => `## Cell ${cell.index} (${cell.cellType})\n${cell.source}`).join("\n\n")}`, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "inspect_table",
    {
      title: "Inspect Table",
      description: "Inspect a bounded CSV, TSV, JSONL, or NDJSON dataset for schema, primitive types, quality counts, numeric summaries, and deterministic samples without mutation.",
      inputSchema: {
        workspace_id: z.string().optional(),
        path: z.string().describe("CSV, TSV, JSONL, or NDJSON path relative to the workspace root."),
        max_rows: z.number().int().min(1).max(100000).optional(),
        max_output_bytes: z.number().int().min(1000).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await inspectTable(configForWorkspace(workspace), guard, workspace, { path: String(args.path ?? ""), maxRows: args.max_rows, maxOutputBytes: args.max_output_bytes });
      return textResult(`# Table inspection\n\nPath: ${result.path}\nFormat: ${result.format}\nRows scanned: ${result.rowsScanned}${result.totalRows !== undefined ? `\nTotal rows: ${result.totalRows}` : ""}\nMalformed rows: ${result.malformedRows}\n\nColumns: ${result.columns.map((column) => `${column.name} (${column.type})`).join(", ") || "none"}`, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "inspect_dependency",
    {
      title: "Inspect Dependency",
      description: "Inspect the exact workspace-local installed Node dependency selected by a direct package declaration, without executing or browsing arbitrary node_modules paths.",
      inputSchema: {
        workspace_id: z.string().optional(),
        package_name: z.string().min(1).max(214),
        package_path: z.string().optional().describe("Owning workspace package directory or package.json; defaults to the workspace root."),
        symbol: z.string().max(160).optional(),
        include_readme: z.boolean().optional(),
        max_matches: z.number().int().min(1).max(32).optional(),
        max_output_bytes: z.number().int().min(1000).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await inspectDependency(configForWorkspace(workspace), guard, workspace, {
        packageName: String(args.package_name ?? ""),
        packagePath: args.package_path,
        symbol: args.symbol,
        includeReadme: args.include_readme,
        maxMatches: args.max_matches,
        maxOutputBytes: args.max_output_bytes
      });
      return textResult(`# Dependency inspection\n\nPackage: ${result.packageName}\nKind: ${result.kind}\nInstalled version: ${result.installedVersion ?? "not resolved"}\nEntry point: ${result.resolvedEntrypoint ?? "unknown"}\nTypes: ${result.typesEntrypoint ?? "unknown"}\nWarnings: ${result.warnings.length || "none"}`, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(config, server, "scratch_artifact", {
    title: "Owned Scratch Artifact",
    description: "Allocate a unique task-owned temporary directory, preview its bounded inventory, or remove only a live server-issued artifact ID after associated processes stop. No arbitrary paths or retrospective registration. Identity and links are checked before enumerated bottom-up deletion; failures retain evidence. Requires Full host Bash and workspace writes.",
    inputSchema: { workspace_id: z.string().optional(), action: z.enum(["create", "preview", "remove"]), artifact_id: z.string().regex(/^scratch_[a-f0-9-]{36}$/).optional() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  }, async (args) => {
    const workspace = workspaces.getWorkspace(args.workspace_id);
    if (args.action === "create" && args.artifact_id) throw new CodexProError("Create does not accept an existing artifact id.");
    if (args.action !== "create" && !args.artifact_id) throw new CodexProError("A server-issued artifact id is required.");
    if (args.action === "preview") {
      const result = await runtimeState.scratch.use(workspace.id, args.artifact_id!, false);
      return textResult("# Scratch preview\n\n" + JSON.stringify(result), result);
    }
    const executed = await operationManagerFor(workspace).execute<{ id: string; path?: string; entries?: number; removed?: boolean; files?: number }>({ kind: "scratch_" + args.action },
      () => args.action === "create" ? runtimeState.scratch.create(workspace.id) : runtimeState.scratch.use(workspace.id, args.artifact_id!, true),
      result => ({ note: "Scratch artifact " + result.id + " " + args.action + " completed" }));
    return textResult("# Owned scratch artifact\n\n" + JSON.stringify(executed.result), { ...executed.result, operation: executed.receipt });
  });

  registerCodexTool(
    config,
    server,
    "challenge_tests",
    {
      title: "Counterfactual Test Lab",
      description: "Assess regression-test strength after a passing baseline for critical logic, bug fixes or coverage gaps. Challenge existing tests with 1–4 explicit source replacements in fresh disposable Git snapshots. Call without arguments to discover eligible test checks; then supply one check_id, mutations and confirm=true. Requires Full, workspace-write and host Bash modes. No dependency install, no source edits; trusted project tests run on the host, not in an OS sandbox. Reports detected, survived, invalid, inconclusive or not_run.",
      inputSchema: { workspace_id: z.string().optional(), ...challengeRequestShape },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const effective = configForWorkspace(workspace);
      const result = await challengeTests(effective, guard, workspace, args, (action, resource) => {
        assertWorkspaceToolPolicy(workspace, action, action === "bash" ? { command: resource } : { path: resource });
      });
      const summary = result.mode === "discover" ? "Select one eligible test check and 1–4 source replacements.\n" + ((result.checks ?? []).map(c => c.id + " — " + c.command).join("\n") || "No eligible checks found.") :
        "Baseline: " + (result.baseline?.status ?? "unknown") + "\n" + (result.mutations ?? []).map(m => m.path + ": " + m.status + " — " + m.reason).join("\n");
      return textResult("# Counterfactual Test Lab\n\n" + summary + "\n\n" + result.note, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "simulate_contract",
    {
      title: "Offline Contract Lab",
      description: "Use when implementing or debugging API clients, structured AI output, validation and retry/error paths. Generate seeded, bounded synthetic response fixtures from a workspace JSON Schema or an explicit OpenAPI 3.1 JSON response. Returns success, boundary, empty, malformed, 429 and 503 cases without network calls or file writes. Unsupported constraints/references fail explicitly; see Testing Labs guide.",
      inputSchema: { workspace_id: z.string().optional(), ...contractRequestShape },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      assertWorkspaceToolPolicy(workspace, "read", { path: args.path });
      const result = await simulateContract(configForWorkspace(workspace), guard, workspace, args);
      return textResult("# Offline Contract Lab\n\n" + result.scenarios.map(s => s.name + ": HTTP " + s.status + " — " + s.expected).join("\n") + "\n\n" + result.note, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "probe_local_service",
    {
      title: "Probe Local Service",
      description: "Observe one explicitly requested loopback HTTP GET or HEAD response. Full mode and CODEXPRO_LOCAL_SERVICE_PROBE=1 are required; redirects, credentials, proxies, and arbitrary hosts are rejected.",
      inputSchema: {
        workspace_id: z.string().optional(),
        url: z.string().min(1).max(2048),
        method: z.enum(["GET", "HEAD"]).optional(),
        timeout_ms: z.number().int().min(250).max(10000).optional(),
        max_body_bytes: z.number().int().min(1000).max(256000).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await probeLocalService({ url: String(args.url ?? ""), method: args.method, timeoutMs: args.timeout_ms, maxBodyBytes: args.max_body_bytes });
      return textResult(`# Local service probe\n\n${result.method} ${result.url}\nStatus: ${result.status} ${result.statusText}\nElapsed: ${result.elapsedMs} ms\nOwnership: ${result.workspaceOwnership}\n\n${result.body?.preview ?? "No text body returned."}`, { workspace_id: workspace.id, ...result });
    }
  );

  registerCodexTool(
    config,
    server,
    "extract_archive",
    {
      title: "Extract Archive",
      description: "Transactionally extract a validated ZIP archive into a new workspace directory. The destination must not already exist.",
      inputSchema: {
        workspace_id: z.string().optional(),
        path: z.string().describe("ZIP archive path relative to the workspace root."),
        destination: z.string().describe("New destination directory relative to the workspace root."),
        idempotency_key: z.string().min(1).max(256).optional()
      },
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const destination = guard.resolve(workspace, String(args.destination ?? ""), { forWrite: true });
      assertWriteToolAllowed(workspaceConfig, destination.relPath);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "extract_archive", idempotencyKey: args.idempotency_key },
        () => extractArchive(workspaceConfig, guard, workspace, { archivePath: String(args.path ?? ""), destination: destination.relPath }),
        (value) => ({ paths: [value.path], bytes: value.expandedBytes, items: value.entries })
      );
      if (execution.replayed || !execution.result) return textResult(`# Extract Archive\n\nOperation ${execution.receipt.id} already ${execution.receipt.state}; extraction not repeated.`, { operation: execution.receipt, replayed: true });
      invalidateWorkspaceDerivedState(workspace.id);
      return textResult(`# Extract Archive\n\nDestination: ${execution.result.path}\nEntries: ${execution.result.entries}\nExpanded bytes: ${execution.result.expandedBytes}`, { workspace_id: workspace.id, ...execution.result, operation: execution.receipt });
    }
  );

  registerCodexTool(
    config,
    server,
    "export_file",
    {
      title: "Export Workspace File",
      description: "Return one bounded workspace file as an embedded MCP resource. Hidden unless CODEXPRO_ARTIFACT_EXPORT=1 is explicitly enabled.",
      inputSchema: { workspace_id: z.string().optional(), path: z.string().describe("File path relative to the workspace root.") },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await exportWorkspaceFile(configForWorkspace(workspace), guard, workspace, { path: String(args.path ?? "") });
      return {
        content: [{ type: "resource", resource: { uri: result.uri, mimeType: result.mimeType, blob: result.blob } }],
        structuredContent: { workspace_id: workspace.id, uri: result.uri, name: result.name, mime_type: result.mimeType, bytes: result.bytes, sha256: result.sha256 }
      };
    }
  );

  registerCodexTool(
    config,
    server,
    "bash",
    {
      title: "Bash",
      description:
        config.bashMode === "full"
          ? "Full Bash access is enabled for this explicitly trusted local workspace. Run shell commands needed to fulfill the user's request, including project scripts, Git operations, and local developer CLIs. The safe-Bash allowlist does not apply in full mode; selected destructive direct commands are blocked by Full Access accident guards. Prefer dedicated CodexPro tools when they provide the same operation more precisely, and continue to respect user, project, and platform safety/authorization boundaries."
          : "Run one allowlisted verification command in the workspace, such as tests, build, lint, typecheck, or a project script. Do not use for git status/diff or file inspection; use show_changes, tree, search, and read instead. Do not chain commands with &&, pipes, redirects, or shell file readers.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        command: z.string().min(1).max(MAX_BASH_COMMAND_UTF16).describe("Command to run. Long native Windows Bash commands use framed stdin; the full command is checked before execution."),
        transcript: z.enum(["auto", "compact", "full"]).optional().describe("Per-command output presentation override, without changing the workspace default: auto expands failed or abnormally terminated commands; compact always summarizes; full includes retained stdout/stderr. Omit to use the configured default (auto by default). Choose full when successful command output itself is diagnostic evidence; inspect existing structured output before repeating a command."),
        session_id: z.string().optional().describe(config.requireBashSession && config.bashSessionId ? `Required bash session id for this server: ${config.bashSessionId}.` : "Optional bash session id. If configured on the server, a provided value must match it."),
        cwd: z.string().optional().describe("Working directory relative to workspace root. Default: ."),
        timeout_ms: z
          .number()
          .int()
          .min(1000)
          .max(config.maxBashTimeoutMs)
          .optional()
          .describe(`Timeout in milliseconds. Default: 30000. Max: ${config.maxBashTimeoutMs}.`),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing durable operation instead of repeating the mutation."),
      },
      annotations: BASH_ANNOTATIONS
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const workspaceConfig = configForWorkspace(workspace);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "bash", idempotencyKey: args.idempotency_key },
        () => runBash(workspaceConfig, guard, workspace, String(args.command ?? ""), { cwd: args.cwd, timeoutMs: args.timeout_ms, sessionId: args.session_id }),
        (value) => ({ durationMs: value.durationMs, exitCode: value.exitCode })
      );
      if (execution.replayed || !execution.result) return textResult("# Bash\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; command not repeated.", { operation: execution.receipt, replayed: true });
      const result = execution.result;
      const transcriptMode: BashTranscriptMode = args.transcript ?? workspaceConfig.bashTranscript;
      const effectiveTranscript = effectiveBashTranscript(transcriptMode, result);
      const text = bashTextResult(effectiveTranscript, result);
      return textResult(text, { workspace_id: workspace.id, root: workspace.root, ...result, transcript_mode: transcriptMode, transcript_effective: effectiveTranscript, bash_session_id: result.bashSessionId ?? null, operation: execution.receipt });
    }
  );

  registerCodexTool(config, server, "find_files", {
    title:"Find Files",description:"Fuzzy-search guarded workspace file paths with a built-in bounded fallback; optional external fast finders are never required.",
    inputSchema:{workspace_id:z.string().optional(),query:z.string().min(1).max(1000),root:z.string().optional(),max_results:z.number().int().min(1).max(config.maxSearchResults).optional()},annotations:READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const result=await findFiles(configForWorkspace(workspace),guard,workspace,{query:args.query,root:args.root,maxResults:args.max_results});return textResult(`# Find Files\n\n${result.matches.map(m=>`${m.path} (${Math.round(m.score)})`).join("\n")||"No matching files."}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "code_intelligence_status", {
    title:"Code Intelligence Status",description:"Show built-in analysis and optional CodeGraph/LSP availability without installing or starting unavailable tools.",
    inputSchema:{workspace_id:z.string().optional()},annotations:READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const workspaceConfig=configForWorkspace(workspace);const providers=await resolveAnalysisProviders(workspaceConfig,workspace);const result={built_in_analysis:workspaceConfig.analysisEnabled,file_finders:{node:true,fff:Boolean(resolveCommand("fff")),ffgrep:Boolean(resolveCommand("ffgrep"))},providers};return textResult(`# Code Intelligence Status\n\n${JSON.stringify(result,null,2)}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "codegraph_sync", {
    title:"CodeGraph Sync",description:"Explicitly sync an already installed and enabled CodeGraph index. Never installs or initializes CodeGraph.",
    inputSchema:{workspace_id:z.string().optional(),idempotency_key:z.string().min(1).max(256).optional()},annotations:LOCAL_WRITE_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const execution=await operationManagerFor(workspace).execute({kind:"codegraph_sync",idempotencyKey:args.idempotency_key},()=>syncCodeGraph(configForWorkspace(workspace),workspace),()=>({note:"CodeGraph index synced"}));return textResult(`# CodeGraph Sync\n\nOperation ${execution.receipt.id} ${execution.receipt.state}.`,{workspace_id:workspace.id,operation:execution.receipt,replayed:execution.replayed,...(execution.result??{})});});

  registerCodexTool(config, server, "git_history", {
    title: "Git History", description: "Read bounded structured commit history, optionally scoped to one guarded workspace path.",
    inputSchema: { workspace_id: z.string().optional(), path: z.string().optional(), max_count: z.number().int().min(1).max(100).optional() }, annotations: READ_ONLY_ANNOTATIONS
  }, async (args) => { const workspace=workspaces.getWorkspace(args.workspace_id); const result=gitHistory(configForWorkspace(workspace),guard,workspace,{path:args.path,maxCount:args.max_count}); return textResult(`# Git History\n\n${result.commits.map(c=>`${c.shortSha} ${c.subject}`).join("\n")||"(no commits)"}`,{workspace_id:workspace.id,...result}); });

  registerCodexTool(config, server, "git_show", {
    title: "Git Show", description: "Read one bounded Git revision, optionally scoped to one guarded path.",
    inputSchema: { workspace_id:z.string().optional(), revision:z.string().optional(), path:z.string().optional() }, annotations: READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id); const result=gitShow(configForWorkspace(workspace),guard,workspace,{revision:args.revision,path:args.path}); return textResult(`# Git Show\n\n${result.text}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "git_blame", {
    title:"Git Blame", description:"Read bounded structured blame lines for one guarded workspace file.",
    inputSchema:{workspace_id:z.string().optional(),path:z.string().min(1),revision:z.string().optional(),max_lines:z.number().int().min(1).max(2000).optional()},annotations:READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const result=gitBlame(configForWorkspace(workspace),guard,workspace,{path:args.path,revision:args.revision,maxLines:args.max_lines});return textResult(`# Git Blame\n\n${result.lines.map(l=>`${l.line} ${l.commit.slice(0,10)} ${l.author}: ${l.text}`).join("\n")}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "package_graph", {
    title:"Package Graph",description:"Discover bounded npm/Python/Cargo/Go package topology without executing package managers.",inputSchema:{workspace_id:z.string().optional()},annotations:READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const result=await buildPackageGraph(configForWorkspace(workspace),guard,workspace);return textResult(`# Package Graph\n\n${result.packages.map(p=>`${p.name} (${p.ecosystem}) ${p.path}`).join("\n")||"No package manifests found."}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "change_impact", {
    title:"Change Impact",description:"Analyze guarded changed paths, related tests, risks, package dependents, and trusted verification recommendations.",inputSchema:{workspace_id:z.string().optional(),changed_paths:z.array(z.string()).min(1).max(config.maxOperationFiles)},annotations:READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const result=await reviewWorkspaceChanges(configForWorkspace(workspace),guard,workspace,{changedPaths:args.changed_paths});return textResult(`# Change Impact\n\n${JSON.stringify(result,null,2)}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "preflight_changes", {
    title:"Pre-commit Safety Scan",description:"Scan only explicitly listed guarded files for blocked paths, secret-like additions, conflict markers, binary content, and size limits.",inputSchema:{workspace_id:z.string().optional(),paths:z.array(z.string()).min(1).max(config.maxOperationFiles),max_file_bytes:z.number().int().min(1024).optional()},annotations:READ_ONLY_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const result=await preflightChanges(configForWorkspace(workspace),guard,workspace,{paths:args.paths,maxFileBytes:args.max_file_bytes});return textResult(`# Preflight Changes\n\n${result.ok?"PASS":"ISSUES FOUND"}\n${[...result.issues, ...result.notices].map(i => `${i.path}${i.line ? ":" + i.line : ""}: ${i.kind}${i.category ? "/" + i.category : ""} - ${i.detail}${i.baseline ? " [" + i.baseline + "]" : ""}`).join("\n")}`,{workspace_id:workspace.id,...result});});

  registerCodexTool(config, server, "git_stage", {
    title:"Git Stage",description:"Stage only explicit guarded workspace paths when the current HEAD matches the caller's expected HEAD.",inputSchema:{workspace_id:z.string().optional(),paths:z.array(z.string()).min(1).max(config.maxOperationFiles),expected_head:z.string().regex(/^[a-f0-9]{40,64}$/i),idempotency_key:z.string().min(1).max(256).optional()},annotations:LOCAL_WRITE_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const execution=await gitStage(configForWorkspace(workspace),guard,workspace,operationManagerFor(workspace),{paths:args.paths,expectedHead:args.expected_head,idempotencyKey:args.idempotency_key});return textResult(`# Git Stage\n\nOperation ${execution.receipt.id} ${execution.receipt.state}.`,{workspace_id:workspace.id,operation:execution.receipt,replayed:execution.replayed,...(execution.result??{})});});

  registerCodexTool(config, server, "git_commit", {
    title:"Git Commit",description:"Commit only when HEAD, branch, and the complete staged path set exactly match caller expectations.",inputSchema:{workspace_id:z.string().optional(),message:z.string().min(1).max(300),expected_head:z.string().regex(/^[a-f0-9]{40,64}$/i),expected_branch:z.string().min(1).max(200),expected_staged_paths:z.array(z.string()).min(1).max(config.maxOperationFiles),idempotency_key:z.string().min(1).max(256).optional()},annotations:LOCAL_WRITE_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);for(const candidate of args.expected_staged_paths) guard.resolve(workspace,candidate);const execution=await gitCommit(configForWorkspace(workspace),guard,workspace,operationManagerFor(workspace),{message:args.message,expectedHead:args.expected_head,expectedBranch:args.expected_branch,expectedStagedPaths:args.expected_staged_paths,idempotencyKey:args.idempotency_key});return textResult(`# Git Commit\n\nOperation ${execution.receipt.id} ${execution.receipt.state}.`,{workspace_id:workspace.id,operation:execution.receipt,replayed:execution.replayed,...(execution.result??{})});});

  registerCodexTool(config, server, "git_push", {
    title:"Git Push",description:"Push the checked-out branch without force only when push is explicitly enabled and expected HEAD/branch still match.",inputSchema:{workspace_id:z.string().optional(),remote:z.string().min(1).max(200),branch:z.string().min(1).max(200),expected_head:z.string().regex(/^[a-f0-9]{40,64}$/i),expected_branch:z.string().min(1).max(200),idempotency_key:z.string().min(1).max(256).optional()},annotations:BASH_ANNOTATIONS
  }, async(args)=>{const workspace=workspaces.getWorkspace(args.workspace_id);const execution=await gitPush(configForWorkspace(workspace),guard,workspace,operationManagerFor(workspace),{remote:args.remote,branch:args.branch,expectedHead:args.expected_head,expectedBranch:args.expected_branch,idempotencyKey:args.idempotency_key});return textResult(`# Git Push\n\nOperation ${execution.receipt.id} ${execution.receipt.state}.`,{workspace_id:workspace.id,operation:execution.receipt,replayed:execution.replayed,...(execution.result??{})});});

  registerCodexTool(
    config,
    server,
    "git_status",
    {
      title: "Git Status",
      description: "Show git branch and changed files for the workspace.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().optional().describe("Optional file path relative to workspace root.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Reading git status...",
        "openai/toolInvocation/invoked": "Git status ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const scopedPath = typeof args.path === "string" ? args.path : undefined;
      const status = gitStatus(configForWorkspace(workspace), workspace, guard, scopedPath);
      const statusError = looksLikeGitError(status) ? status : "";
      const changedFiles = statusError ? [] : changedStatusLines(status);
      return textResult(status, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: args.path ?? "workspace status",
        status,
        status_error: statusError || undefined,
        changed_files: changedFiles,
        changed: !statusError && changedFiles.length > 0
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "git_diff",
    {
      title: "Git Diff",
      description: "Show current unstaged or staged git diff, optionally scoped to a file.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().optional().describe("Optional file path relative to workspace root."),
        staged: z.boolean().optional().describe("Show staged diff. Default: false."),
        include_diff: z.boolean().optional().describe("Include the raw unified diff in the response. Default: true. Set false for stats-only checks.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Reading git diff...",
        "openai/toolInvocation/invoked": "Git diff ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const staged = parseBool(args.staged, false);
      const includeDiff = parseBool(args.include_diff, true);
      let rawDiff = "";
      let diffError = "";
      let stats: { additions: number; deletions: number; changed: boolean };
      if (includeDiff) {
        rawDiff = normalizeGitOutput(gitDiff(configForWorkspace(workspace), guard, workspace, args.path, staged));
        diffError = rawDiff && looksLikeGitError(rawDiff) ? rawDiff : "";
        stats = diffError ? { additions: 0, deletions: 0, changed: false } : diffStats(rawDiff);
      } else {
        const statsOnly = readGitDiffStats(configForWorkspace(workspace), guard, workspace, args.path, staged);
        diffError = statsOnly.error ?? "";
        stats = { additions: statsOnly.additions, deletions: statsOnly.deletions, changed: statsOnly.changed };
      }
      const text = diffError
        ? diffError
        : includeDiff
        ? rawDiff
        : [
            "# Git Diff",
            "",
            `Workspace: ${workspace.root}`,
            `Path: ${args.path ?? "workspace diff"}`,
            `Staged: ${staged}`,
            `Diff stats: +${stats.additions} -${stats.deletions}`,
            "",
            "Raw diff omitted by include_diff=false."
          ].join("\n");
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: args.path ?? "workspace diff",
        staged,
        include_diff: includeDiff,
        diff_error: diffError || undefined,
        additions: stats.additions,
        deletions: stats.deletions,
        changed: !diffError && stats.changed,
        diff: diffError || (includeDiff ? rawDiff : "")
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "show_changes",
    {
      title: "Show Changes",
      description: "Summarize the current workspace changes in one review-oriented result with git status, diff stats, and optional diff. Use this instead of bash git status, bash git diff, git_status, or git_diff when reviewing work.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        path: z.string().optional().describe("Optional file path relative to workspace root."),
        staged: z.boolean().optional().describe("Show staged diff. Default: false."),
        include_diff: z.boolean().optional().describe("Include the unified diff. Default: true."),
        since: z.enum(["last_shown", "workspace"]).optional().describe("Use last_shown to suppress unchanged repeated reviews. Default: last_shown."),
        mark_reviewed: z.boolean().optional().describe("Update the last-shown review checkpoint after this call. Default: true.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Summarizing workspace changes...",
        "openai/toolInvocation/invoked": "Workspace changes summarized"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const scopedPath = typeof args.path === "string" ? args.path : undefined;
      const staged = parseBool(args.staged, false);
      const normalizedScopedPath = scopedPath?.trim() ? guard.resolve(workspace, scopedPath).relPath : undefined;
      const status = normalizeGitOutput(gitDiffStatus(configForWorkspace(workspace), guard, workspace, normalizedScopedPath, staged));
      const includeDiff = parseBool(args.include_diff, true);
      const rawDiff = normalizeGitOutput(gitDiff(configForWorkspace(workspace), guard, workspace, normalizedScopedPath, staged));
      const statusError = looksLikeGitError(status) ? status : "";
      const diffError = rawDiff && looksLikeGitError(rawDiff) ? rawDiff : "";
      const trackedDiff = diffError ? "" : rawDiff;
      const changedFiles = statusError ? [] : changedStatusLines(status);
      const untrackedDiffBudget = includeDiff ? Math.max(0, config.maxOutputBytes - Buffer.byteLength(trackedDiff, "utf8")) : 0;
      const untracked = statusError || staged
        ? { fingerprint: "", diff: "", additions: 0, reviewedFiles: 0, truncated: false }
        : await untrackedReviewState(configForWorkspace(workspace), guard, workspace, changedFiles, untrackedDiffBudget);
      const diff = [trackedDiff, untracked.diff].filter(Boolean).join("\n");
      const trackedStats = diffStats(trackedDiff);
      const stats = { additions: trackedStats.additions + untracked.additions, deletions: trackedStats.deletions, changed: trackedStats.changed || untracked.reviewedFiles > 0 };
      const since = args.since === "workspace" ? "workspace" : "last_shown";
      const markReviewed = parseBool(args.mark_reviewed, true);
      const checkpointKey = reviewCheckpointKey(workspace, { path: normalizedScopedPath, staged });
      const fingerprint = reviewFingerprint(status, `${trackedDiff}\0${untracked.fingerprint}`);
      const checkpointHit = includeDiff && since === "last_shown" && reviewCheckpoints.get(checkpointKey) === fingerprint;
      const checkpointWritten = markReviewed && includeDiff;
      if (checkpointWritten) reviewCheckpoints.set(checkpointKey, fingerprint);
      const responseDiff = checkpointHit ? "" : includeDiff ? diff : "";
      const responseStats = checkpointHit ? { additions: 0, deletions: 0, changed: false } : stats;
      const changedPaths = statusError ? [] : changedPathsFromStatus(changedFiles);
      let analysis: Record<string, unknown> | undefined;
      if (config.analysisEnabled && changedPaths.length && !checkpointHit) {
        try {
          const impact = await reviewWorkspaceChanges(configForWorkspace(workspace), guard, workspace, { changedPaths });
          analysis = {
            schema_version: impact.schemaVersion,
            changed_paths: impact.changedPaths,
            affected_areas: impact.affectedAreas,
            dependent_files: impact.dependentFiles,
            related_tests: impact.relatedTests,
            risk_signals: impact.riskSignals,
            recommended_commands: impact.recommendedCommands,
            coverage: impact.coverage,
            warnings: impact.warnings,
            cache: impact.cache
          };
        } catch (error) {
          analysis = {
            schema_version: 1,
            changed_paths: changedPaths,
            affected_areas: [],
            dependent_files: [],
            related_tests: [],
            risk_signals: [],
            recommended_commands: [],
            warnings: [`Change analysis unavailable: ${errorText(error)}`]
          };
        }
      }
      const currentChanged = !statusError && (changedFiles.length > 0 || stats.changed);
      const changedText = statusError
        ? `- Git status unavailable: ${statusError}`
        : changedFiles.length
          ? `${checkpointHit ? "- Current Git status is unchanged since last shown review.\n" : ""}${changedFiles.map((line) => `- ${line}`).join("\n")}`
          : "- No changed files.";
      const diffText = checkpointHit
        ? "\n\nNo new diff since last shown review."
        : includeDiff
        ? diffError
          ? `\n\nGit diff unavailable: ${diffError}`
          : diff
          ? diffBlock(diff)
            : "\n\nNo diff output."
        : "\n\nDiff omitted by request.";
      const analysisText = analysis
        ? `\n\n## Analysis\n\nAffected areas: ${(analysis.affected_areas as string[]).join(", ") || "none"}\nRisks: ${((analysis.risk_signals as Array<{ label?: string }>) ?? []).map((risk) => risk.label).filter(Boolean).join(", ") || "none"}\nRelated tests: ${((analysis.related_tests as Array<{ path?: string }>) ?? []).map((file) => file.path).filter(Boolean).join(", ") || "none"}`
        : "";
      const text = `# Show Changes\n\nWorkspace: ${workspace.root}\n\n## Changed\n\n${changedText}\n\n## Diff stats\n\n+${responseStats.additions} -${responseStats.deletions}${diffText}${analysisText}`;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: args.path ?? "workspace changes",
        status,
        status_error: statusError || undefined,
        diff_error: diffError || undefined,
        changed_files: changedFiles,
        staged,
        include_diff: includeDiff,
        additions: responseStats.additions,
        deletions: responseStats.deletions,
        changed: currentChanged,
        review_has_new_diff: !checkpointHit && currentChanged,
        diff: responseDiff,
        review_since: since,
        review_marked: checkpointWritten,
        review_checkpoint_hit: checkpointHit,
        review_checkpoint_scope: "mcp_session",
        untracked_review_files: untracked.reviewedFiles,
        untracked_review_truncated: untracked.truncated,
        ...(analysis ? { analysis } : {})
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "read_handoff",
    {
      title: "Read Handoff",
      description: "Read the shared .ai-bridge planning files used for ChatGPT-to-agent coordination.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Reading agent handoff context...",
        "openai/toolInvocation/invoked": "Agent handoff context ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const context = await readAiBridgeContext(configForWorkspace(workspace), guard, workspace);
      return textResult(context.text, {
        workspace_id: workspace.id,
        root: workspace.root,
        files: context.files,
        file_count: context.files.length,
        preview: previewText(context.text)
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "wait_for_handoff",
    {
      title: "Wait For Handoff",
      description:
        "Read-only long-poll of the local handoff run state so ChatGPT can stay the planner/reviewer while a local executor runs. Reads .ai-bridge/handoff-run-state.json and returns the run status plus status/diff/log/test excerpts. It never starts processes or runs shell commands; it only observes local handoff state written by execute-handoff/watch-handoff/loop-handoff.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        plan_hash: z.string().optional().describe("Expected current-plan.md hash. If set, only a terminal run with this plan_hash counts as completed."),
        since_iteration: z.number().int().min(0).optional().describe("Only treat a run with iteration greater than this as the awaited completion."),
        max_wait_seconds: z.number().int().min(1).max(60).optional().describe("Maximum seconds to long-poll before returning the current state. Default: 20."),
        poll_ms: z.number().int().min(250).max(5000).optional().describe("Poll interval in milliseconds. Default: 1000."),
        include_diff: z.boolean().optional().describe("Include the implementation diff excerpt when completed. Default: true."),
        include_log_excerpt: z.boolean().optional().describe("Include the tail of execution-log.jsonl when completed. Default: true."),
        include_tests: z.boolean().optional().describe("Include the loop-tests.txt excerpt when completed. Default: true.")
      },
      annotations: { ...READ_ONLY_ANNOTATIONS, idempotentHint: false },
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Waiting for local handoff result...",
        "openai/toolInvocation/invoked": "Local handoff state ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const maxWaitSeconds = limitInt(args.max_wait_seconds, 20, 1, 60);
      const pollMs = limitInt(args.poll_ms, 1000, 250, 5000);
      const includeDiff = parseBool(args.include_diff, true);
      const includeLog = parseBool(args.include_log_excerpt, true);
      const includeTests = parseBool(args.include_tests, true);
      const expectedPlanHash =
        typeof args.plan_hash === "string" && args.plan_hash.trim() ? args.plan_hash.trim() : undefined;
      const sinceIteration =
        Number.isFinite(Number(args.since_iteration)) && args.since_iteration !== undefined
          ? Math.floor(Number(args.since_iteration))
          : undefined;

      const stateRel = `${config.contextDir}/handoff-run-state.json`;
      const contextPrefix = `${config.contextDir.replace(/\/+$/, "")}/`;
      const terminalStates = new Set(["completed", "failed", "timed_out", "interrupted", "orphaned"]);
      const processAlive = (pid: unknown): boolean | undefined => {
        if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
        try {
          process.kill(pid, 0);
          return true;
        } catch (error: any) {
          return error?.code === "ESRCH" ? false : true;
        }
      };
      const effectiveState = (state: Record<string, any> | undefined): string | undefined => {
        if (!state) return undefined;
        if (state.state === "running" || state.state === "interrupting") {
          const parentAlive = processAlive(state.pid);
          const childAlive = processAlive(state.child_pid);
          if (parentAlive === false && childAlive !== true) return "orphaned";
        }
        return typeof state.state === "string" ? state.state : undefined;
      };

      const readState = async (): Promise<Record<string, any> | undefined> => {
        try {
          const raw = await readRawTextFileBounded(configForWorkspace(workspace), guard, workspace, stateRel);
          const parsed = JSON.parse(raw);
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : undefined;
        } catch {
          return undefined;
        }
      };

      const isAwaited = (state: Record<string, any> | undefined): boolean =>
        Boolean(
          state &&
            terminalStates.has(effectiveState(state) ?? "") &&
            (!expectedPlanHash || state.plan_hash === expectedPlanHash) &&
            (sinceIteration === undefined || (typeof state.iteration === "number" && state.iteration > sinceIteration))
        );

      const deadline = Date.now() + maxWaitSeconds * 1000;
      let state = await readState();
      while (Date.now() < deadline && !isAwaited(state)) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
        state = await readState();
      }

      const awaitedTerminal = isAwaited(state);
      const resolvedState = effectiveState(state);
      const inFlightState = state?.state === "running" || state?.state === "interrupting";
      const recordedPidAlive = inFlightState ? processAlive(state?.pid) : undefined;
      const recordedChildPidAlive = inFlightState ? processAlive(state?.child_pid) : undefined;
      const awaitedCompleted = awaitedTerminal && resolvedState === "completed";
      const planHashMismatch = Boolean(expectedPlanHash && state && state.plan_hash !== expectedPlanHash);
      const reportedState = awaitedTerminal
        ? String(resolvedState)
        : state
          ? state.state === "running" || planHashMismatch || sinceIteration !== undefined
            ? "running"
            : String(state.state)
          : "unknown";

      const excerpt = async (rel: string, maxChars: number, tailLines?: number): Promise<string | undefined> => {
        try {
          const raw = await readRawTextFileBounded(configForWorkspace(workspace), guard, workspace, rel);
          const body = tailLines
            ? raw.split(/\r?\n/).filter(Boolean).slice(-tailLines).join("\n")
            : raw;
          const trimmed = body.length > maxChars ? `${body.slice(0, maxChars)}\n...[excerpt truncated]` : body;
          return redactSensitiveText(trimmed);
        } catch {
          return undefined;
        }
      };
      const bridgeArtifact = (value: unknown, fallback: string): string => {
        const raw = typeof value === "string" && value.trim() ? value.trim() : fallback;
        const normalized = path.posix.normalize(raw.split(path.sep).join("/")).replace(/^\.\//, "");
        return normalized.startsWith(contextPrefix) ? normalized : fallback;
      };

      const structured: Record<string, unknown> = {
        workspace_id: workspace.id,
        root: workspace.root,
        state: reportedState,
        awaited_completed: awaitedCompleted,
        awaited_terminal: awaitedTerminal,
        succeeded: awaitedCompleted,
        reconcile_required: resolvedState === "orphaned" || Boolean(state?.reconcile_required),
        state_file: stateRel,
        ...(state ? { run_state: state.state } : {}),
        ...(resolvedState && resolvedState !== state?.state ? { effective_run_state: resolvedState } : {}),
        ...(typeof state?.iteration === "number" ? { iteration: state.iteration } : {}),
        ...(state?.plan_hash ? { plan_hash: state.plan_hash } : {}),
        ...(expectedPlanHash ? { expected_plan_hash: expectedPlanHash, plan_hash_mismatch: planHashMismatch } : {}),
        ...(state && "exit_code" in state ? { exit_code: state.exit_code } : {}),
        ...(state && "timed_out" in state ? { timed_out: state.timed_out } : {}),
        ...(typeof state?.pid === "number" ? { pid: state.pid } : {}),
        ...(typeof state?.child_pid === "number" ? { child_pid: state.child_pid } : {}),
        ...(recordedPidAlive !== undefined ? { recorded_pid_alive: recordedPidAlive } : {}),
        ...(recordedChildPidAlive !== undefined ? { recorded_child_pid_alive: recordedChildPidAlive } : {}),
        ...(state?.interrupted_signal ? { interrupted_signal: state.interrupted_signal } : {}),
        ...(state?.interrupted_at ? { interrupted_at: state.interrupted_at } : {}),
        ...(state?.execution_outcome ? { execution_outcome: state.execution_outcome } : {}),
        ...(state?.remote_mutations ? { remote_mutations: state.remote_mutations } : {}),
        ...(state?.started_at ? { started_at: state.started_at } : {}),
        ...(state?.finished_at ? { finished_at: state.finished_at } : {}),
        ...(state?.executor ? { executor: state.executor } : {}),
        ...(state?.model ? { model: state.model } : {}),
        ...(awaitedTerminal ? {} : { next_poll_after_seconds: Math.max(1, Math.ceil(pollMs / 1000)) })
      };

      if (awaitedTerminal) {
        if (typeof state?.status_file === "string") {
          const statusFile = bridgeArtifact(state.status_file, `${config.contextDir}/agent-status.md`);
          structured.status_file = statusFile;
          const status = await excerpt(statusFile, 6_000);
          if (status) structured.status_excerpt = status;
        }
        if (includeDiff) {
          if (typeof state?.diff_file === "string") {
            const diffFile = bridgeArtifact(state.diff_file, `${config.contextDir}/implementation-diff.patch`);
            structured.diff_file = diffFile;
            const diff = await excerpt(diffFile, 12_000);
            if (diff) structured.diff_excerpt = diff;
          }
        }
        if (includeLog) {
          if (typeof state?.log_file === "string") {
            const logFile = bridgeArtifact(state.log_file, `${config.contextDir}/execution-log.jsonl`);
            structured.log_file = logFile;
            const log = await excerpt(logFile, 6_000, 20);
            if (log) structured.log_excerpt = log;
          }
        }
        if (includeTests) {
          if (typeof state?.tests_file === "string") {
            const testsFile = bridgeArtifact(state.tests_file, `${config.contextDir}/loop-tests.txt`);
            const tests = await excerpt(testsFile, 4_000);
            if (tests) {
              structured.tests_file = testsFile;
              structured.tests_excerpt = tests;
            }
          }
        }
      }

      const summary = !state
        ? `No handoff run state found at ${stateRel}. Start a run with handoff_to_agent + local execute-handoff/watch-handoff, then call wait_for_handoff again.`
        : awaitedTerminal && resolvedState === "orphaned"
          ? `Handoff run state is stale: recorded executor PID ${state.pid ?? "unknown"} no longer exists. The execution outcome may be ambiguous; reconcile Git and target state before retry.`
          : awaitedTerminal && resolvedState === "interrupted"
            ? `Handoff run was interrupted by ${state.interrupted_signal ?? "a parent signal"}. Reconcile Git and target state before retrying any material side effect.`
            : awaitedTerminal
              ? `Handoff run ${resolvedState} (iteration ${state.iteration ?? 1}, exit ${state.exit_code ?? "null"}).`
              : planHashMismatch
                ? `Executor has not completed the expected plan yet (last known run plan_hash=${state.plan_hash ?? "unknown"}). Still waiting.`
                : `Handoff run is ${state.state}. Re-poll after ~${Math.max(1, Math.ceil(pollMs / 1000))}s.`;

      const lines = [
        "# Wait For Handoff",
        "",
        summary,
        "",
        `State file: ${stateRel}`,
        ...(state?.plan_hash ? [`Plan hash: ${state.plan_hash}`] : []),
        ...(awaitedTerminal && structured.status_excerpt ? ["", "## Status", "", `\`\`\`text\n${structured.status_excerpt}\n\`\`\``] : []),
        ...(awaitedTerminal && structured.diff_excerpt ? ["", "## Diff", "", `\`\`\`diff\n${structured.diff_excerpt}\n\`\`\``] : []),
        ...(awaitedTerminal && structured.tests_excerpt ? ["", "## Tests", "", `\`\`\`text\n${structured.tests_excerpt}\n\`\`\``] : []),
        ...(awaitedTerminal && structured.log_excerpt ? ["", "## Log tail", "", `\`\`\`text\n${structured.log_excerpt}\n\`\`\``] : [])
      ];
      return textResult(lines.join("\n"), structured);
    }
  );

  registerCodexTool(
    config,
    server,
    "codex_context",
    {
      title: "Codex Context",
      description:
        "Load Codex-style workspace context in one call: AGENTS instructions for a target path, .ai-bridge handoff files, and optional git status/diff.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        target_path: z.string().optional().describe("Workspace-relative file or directory whose AGENTS instruction chain should be loaded. Default: ."),
        include_ai_bridge: z.boolean().optional().describe("Include .ai-bridge plan, agent status, diff, decisions, questions, and execution log. Default: true."),
        include_git: z.boolean().optional().describe("Include git status. Default: true."),
        include_diff: z.boolean().optional().describe("Include full git diff. Default: false for speed/noise."),
        max_agent_bytes: z.number().int().min(1000).max(200000).optional().describe("Maximum combined instruction bytes (capped at 80000). Default: 80000.")
      },
      annotations: READ_ONLY_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Loading Codex context...",
        "openai/toolInvocation/invoked": "Codex context ready"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const context = await readCodexContext(configForWorkspace(workspace), guard, workspace, {
        targetPath: args.target_path,
        includeAiBridge: args.include_ai_bridge,
        includeGit: args.include_git,
        includeDiff: parseBool(args.include_diff, false),
        maxAgentBytes: args.max_agent_bytes
      });
      return textResult(context.text, {
        workspace_id: context.workspaceId,
        root: context.root,
        target_path: context.targetPath,
        agents_files: context.agentsFiles,
        global_agents_source: context.instructions.globalSource,
        instruction_sources: context.instructions.sources,
        instructions_complete: context.instructions.complete,
        instruction_warnings: context.instructions.warnings,
        instructions_text: context.instructions.text,
        ai_context_files: context.aiContextFiles,
        included_git_status: context.gitStatus !== undefined,
        included_git_diff: context.gitDiff !== undefined,
        preview: previewText(context.text)
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "export_pro_context",
    {
      title: "Export Pro Context",
      description:
        "Create .ai-bridge/pro-context.md with repo tree, git state, selected files, and handoff context for high-context ChatGPT planning without live MCP tool calls.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        title: z.string().optional().describe("Markdown title for the context bundle."),
        selected_paths: z.array(z.string()).optional().describe("Specific workspace-relative files to include."),
        extra_globs: z.array(z.string()).optional().describe("Additional workspace-relative glob patterns to include, for example src/**/*.ts."),
        include_important_files: z.boolean().optional().describe("Auto-include important root config/docs such as AGENTS.md, README.md, and package.json. Default: true."),
        include_changed_files: z.boolean().optional().describe("Auto-include currently changed files from git status. Default: true."),
        include_diff: z.boolean().optional().describe("Include the current git diff. Default: true."),
        include_ai_bridge: z.boolean().optional().describe("Include existing .ai-bridge planning files. Default: true."),
        max_depth: z.number().int().min(1).max(6).optional().describe("Repository tree depth. Default: 3."),
        max_files: z.number().int().min(1).max(80).optional().describe("Maximum file contents to include. Default: 24."),
        max_file_bytes: z.number().int().min(1000).max(250000).optional().describe("Maximum bytes per included file. Default: 60000."),
        max_total_bytes: z.number().int().min(20000).max(2000000).optional().describe("Maximum bytes in the generated bundle.")
      },
      annotations: HANDOFF_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Exporting Pro context...",
        "openai/toolInvocation/invoked": "Pro context exported"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const result = await exportProContext(configForWorkspace(workspace), guard, workspace, {
        title: args.title,
        selectedPaths: args.selected_paths,
        extraGlobs: args.extra_globs,
        includeImportantFiles: args.include_important_files,
        includeChangedFiles: args.include_changed_files,
        includeDiff: args.include_diff,
        includeAiBridge: args.include_ai_bridge,
        maxDepth: args.max_depth,
        maxFiles: args.max_files,
        maxFileBytes: args.max_file_bytes,
        maxTotalBytes: args.max_total_bytes
      });
      const text = `# Export Pro Context\n\nWrote ${result.path}.\nBytes: ${result.bytes}\nFiles included: ${result.filesIncluded.length}\nFiles skipped: ${result.filesSkipped.length}\nTruncated: ${result.truncated}\n\nPaste ${result.path} into a high-context planning model when MCP tools are unavailable, then save the returned plan with codexpro pro-apply.`;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        path: result.path,
        bytes: result.bytes,
        files_included: result.filesIncluded,
        files_skipped: result.filesSkipped,
        truncated: result.truncated
      });
    }
  );

  if (config.codexSessions !== "off") {
    registerCodexTool(
      config,
      server,
      "codex_sessions",
      {
        title: "Codex Sessions",
        description:
          "Opt-in, read-only local Codex session history browser. Lists metadata from the user's configured Codex session JSONL files without reading full transcripts.",
        inputSchema: {
          max_sessions: z.number().int().min(1).max(200).optional().describe("Maximum sessions to return. Default: 30."),
          query: z.string().optional().describe("Optional case-insensitive search over session id, title, cwd, and source path.")
        },
        annotations: READ_ONLY_ANNOTATIONS,
        _meta: {
          ...toolCardMeta(),
          "openai/toolInvocation/invoking": "Listing local Codex sessions...",
          "openai/toolInvocation/invoked": "Codex sessions ready"
        }
      },
      async (args) => {
        const result = await listCodexSessions(config, {
          maxSessions: args.max_sessions,
          query: args.query
        });
        const rows = result.sessions.length
          ? result.sessions.map((session) => `- ${session.session_id}  ${session.title || "(untitled)"}${session.project_dir ? `  cwd=${session.project_dir}` : ""}`).join("\n")
          : "- No Codex sessions found.";
        const text = `# Codex Sessions\n\nCodex dir: ${result.codex_dir}\nMode: ${config.codexSessions}\nTotal matched: ${result.total_found}\n\n${rows}`;
        return textResult(text, {
          codex_dir: result.codex_dir,
          roots: result.roots,
          sessions: result.sessions,
          total_found: result.total_found,
          codex_sessions_mode: config.codexSessions
        });
      }
    );

    if (config.codexSessions === "read") {
      registerCodexTool(
        config,
        server,
        "read_codex_session",
        {
          title: "Read Codex Session",
          description:
            "Opt-in, read-only local Codex transcript reader. Requires --codex-sessions read. It selects the newest page by default, returns that page chronologically, and reads the file in blocks instead of loading the full JSONL. Memory use still scales with the largest individual JSONL record scanned.",
          inputSchema: {
            session_id: z.string().optional().describe("Codex session id from codex_sessions."),
            source_path: z.string().optional().describe("Source path from codex_sessions. Must be inside the configured Codex session roots."),
            direction: z.enum(["head", "tail"]).optional().describe("Page direction. tail selects the newest page and is the default; head reads from the start. Messages inside each page are returned chronologically."),
            cursor: z.number().int().min(0).optional().describe("Opaque byte cursor returned as next_cursor or resume_cursor by a previous page. Reuse it only with the same session and direction. Omit for the newest tail page or the first head page."),
            max_messages: z.number().int().min(1).max(400).optional().describe("Maximum transcript messages. Default: 80."),
            max_total_bytes: z.number().int().min(4000).max(400000).optional().describe("Maximum returned transcript content bytes. Default: 80000."),
            exclude_tool_outputs: z.boolean().optional().describe("Exclude function_call_output messages. Default: false."),
            max_tool_output_bytes: z.number().int().min(0).max(400000).optional().describe("Maximum bytes retained per tool output before it is truncated. Default: 20000.")
          },
          annotations: READ_ONLY_ANNOTATIONS,
          _meta: {
            ...toolCardMeta(),
            "openai/toolInvocation/invoking": "Reading local Codex session...",
            "openai/toolInvocation/invoked": "Codex session read"
          }
        },
        async (args) => {
          const result = await readCodexSession(config, {
            sessionId: args.session_id,
            sourcePath: args.source_path,
            direction: args.direction,
            cursor: args.cursor,
            maxMessages: args.max_messages,
            maxTotalBytes: args.max_total_bytes,
            excludeToolOutputs: args.exclude_tool_outputs,
            maxToolOutputBytes: args.max_tool_output_bytes
          });
          return textResult(result.text, {
            session: result.session,
            messages: result.messages,
            message_count: result.messages.length,
            truncated: result.truncated,
            direction: result.direction,
            cursor: result.cursor,
            resume_cursor: result.resume_cursor,
            next_cursor: result.next_cursor ?? null,
            has_more: result.has_more,
            source_size_bytes: result.source_size_bytes,
            observation: result.observation,
            codex_sessions_mode: config.codexSessions
          });
        }
      );
    }
  }

  registerCodexTool(
    config,
    server,
    "handoff_to_agent",
    {
      title: "Handoff To Agent",
      description:
        "Write .ai-bridge/current-plan.md for Codex, OpenCode, Pi, or another local implementation agent. This only creates handoff files; it does not execute local agent commands.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        agent: z.string().optional().describe("Target agent id, for example codex, opencode, pi, or custom. Default: custom."),
        agent_name: z.string().optional().describe("Human-readable agent name for custom agents."),
        model: z.string().optional().describe("Optional model identifier to include in the handoff plan."),
        title: z.string().optional().describe("Short task title."),
        plan: z.string().describe("Detailed implementation plan for the local agent."),
        append: z.boolean().optional().describe("Append to existing current-plan.md instead of overwriting. Default: false."),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing operation instead of rewriting handoff files.")
      },
      annotations: HANDOFF_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Writing agent handoff plan...",
        "openai/toolInvocation/invoked": "Agent handoff plan written"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "handoff_to_agent", idempotencyKey: args.idempotency_key },
        () => writeAgentHandoff(configForWorkspace(workspace), guard, workspace, {
          agent: args.agent ?? "custom", agentName: args.agent_name, model: args.model,
          title: cleanOneLine(args.title, "Agent implementation plan"), plan: String(args.plan ?? ""),
          append: parseBool(args.append, false), eventName: "handoff_to_agent"
        }),
        (value) => ({ paths: [value.planPath, value.statusPath, value.diffPath, value.executionLogPath], additions: value.writeResult.diff.additions, deletions: value.writeResult.diff.deletions })
      );
      if (execution.replayed || !execution.result) return textResult("# Handoff To Agent\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; handoff not repeated.", { operation: execution.receipt, replayed: true });
      const result = execution.result;

      const text = `# Handoff To Agent

Agent: ${result.agentName} (${result.agent})
${result.model ? `Model: ${result.model}\n` : ""}Wrote ${result.planPath}.
Status path: ${result.statusPath}
Diff path: ${result.diffPath}
Execution log: ${result.executionLogPath}
Diff stats: +${result.writeResult.diff.additions} -${result.writeResult.diff.deletions}

Agent prompt:

\`\`\`text
${result.prompt}
\`\`\`${diffBlock(result.writeResult.diff.diff)}`;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        agent: result.agent,
        agent_name: result.agentName,
        model: result.model,
        plan_path: result.planPath,
        status_path: result.statusPath,
        diff_path: result.diffPath,
        log_path: result.logPath,
        execution_log_path: result.executionLogPath,
        additions: result.writeResult.diff.additions,
        deletions: result.writeResult.diff.deletions,
        diff: result.writeResult.diff.diff,
        operation: execution.receipt
      });
    }
  );

  registerCodexTool(
    config,
    server,
    "handoff_to_codex",
    {
      title: "Handoff To Codex",
      description: "Compatibility wrapper for handoff_to_agent with agent=codex.",
      inputSchema: {
        workspace_id: z.string().optional().describe("Workspace id from open_workspace. Omit to use the workspace selected for this MCP session."),
        title: z.string().optional().describe("Short task title."),
        plan: z.string().describe("Detailed implementation plan for Codex."),
        append: z.boolean().optional().describe("Append to existing current-plan.md instead of overwriting. Default: false."),
        idempotency_key: z.string().min(1).max(256).optional().describe("Optional retry key. Reusing it returns the existing operation instead of rewriting handoff files.")
      },
      annotations: HANDOFF_WRITE_ANNOTATIONS,
      _meta: {
        ...toolCardMeta(),
        "openai/toolInvocation/invoking": "Writing Codex handoff plan...",
        "openai/toolInvocation/invoked": "Codex handoff plan written"
      }
    },
    async (args) => {
      const workspace = workspaces.getWorkspace(args.workspace_id);
      const execution = await operationManagerFor(workspace).execute(
        { kind: "handoff_to_codex", idempotencyKey: args.idempotency_key },
        () => writeAgentHandoff(configForWorkspace(workspace), guard, workspace, {
          agent: "codex", title: cleanOneLine(args.title, "Codex implementation plan"), plan: String(args.plan ?? ""),
          append: parseBool(args.append, false), eventName: "handoff_to_codex"
        }),
        (value) => ({ paths: [value.planPath, value.statusPath, value.diffPath, value.executionLogPath], additions: value.writeResult.diff.additions, deletions: value.writeResult.diff.deletions })
      );
      if (execution.replayed || !execution.result) return textResult("# Handoff To Codex\n\nOperation " + execution.receipt.id + " already " + execution.receipt.state + "; handoff not repeated.", { operation: execution.receipt, replayed: true });
      const result = execution.result;
      const text = `# Handoff To Codex

Wrote ${result.planPath}.
Status path: ${result.statusPath}
Diff path: ${result.diffPath}
Diff stats: +${result.writeResult.diff.additions} -${result.writeResult.diff.deletions}

Codex prompt:

\`\`\`text
${result.prompt}
\`\`\`${diffBlock(result.writeResult.diff.diff)}`;
      return textResult(text, {
        workspace_id: workspace.id,
        root: workspace.root,
        agent: result.agent,
        agent_name: result.agentName,
        plan_path: result.planPath,
        status_path: result.statusPath,
        diff_path: result.diffPath,
        log_path: result.logPath,
        execution_log_path: result.executionLogPath,
        additions: result.writeResult.diff.additions,
        deletions: result.writeResult.diff.deletions,
        diff: result.writeResult.diff.diff,
        operation: execution.receipt
      });
    }
  );


  registerCodexTool(config, server, "search_codex_session", {
    title:"Search Codex Session",description:"Stream-search an opted-in local Codex transcript and return bounded snippets with stable byte anchors for read-around.",
    inputSchema:{session_id:z.string().optional(),source_path:z.string().optional(),query:z.string().min(1).max(2000),role:z.string().optional(),tool:z.string().optional(),after:z.number().optional(),before:z.number().optional(),max_results:z.number().int().min(1).max(200).optional(),max_snippet_bytes:z.number().int().min(32).max(4000).optional(),include_tool_outputs:z.boolean().optional()},annotations:SESSION_READ_ANNOTATIONS
  }, async(args)=>{const result=await searchCodexSession(config,{sessionId:args.session_id,sourcePath:args.source_path,query:args.query,role:args.role,tool:args.tool,after:args.after,before:args.before,maxResults:args.max_results,maxSnippetBytes:args.max_snippet_bytes,includeToolOutputs:args.include_tool_outputs});return textResult(`# Codex Session Search\n\n${result.matches.map(m=>`${m.anchor} ${m.role}${m.tool?`/${m.tool}`:""}: ${m.snippet}`).join("\n")||"No matches."}`,{...result});});

  registerCodexTool(config, server, "read_codex_session_around", {
    title:"Read Codex Session Around",description:"Read a bounded message window around a byte anchor returned by search_codex_session.",
    inputSchema:{session_id:z.string().optional(),source_path:z.string().optional(),anchor:z.number().int().min(0),before_messages:z.number().int().min(0).max(100).optional(),after_messages:z.number().int().min(1).max(120).optional(),max_total_bytes:z.number().int().min(4000).max(400000).optional(),exclude_tool_outputs:z.boolean().optional(),max_tool_output_bytes:z.number().int().min(0).max(400000).optional()},annotations:SESSION_READ_ANNOTATIONS
  }, async(args)=>{const result=await readCodexSessionAround(config,{sessionId:args.session_id,sourcePath:args.source_path,anchor:args.anchor,beforeMessages:args.before_messages,afterMessages:args.after_messages,maxTotalBytes:args.max_total_bytes,excludeToolOutputs:args.exclude_tool_outputs,maxToolOutputBytes:args.max_tool_output_bytes});return textResult(result.text,{session:result.session,messages:result.messages,truncated:result.truncated,anchor:result.cursor,source_size_bytes:result.source_size_bytes});});

  return server;
}
