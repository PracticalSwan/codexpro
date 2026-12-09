import type { CodexProConfig } from "./config.js";
import type { TelemetrySnapshot } from "./telemetry.js";
import { containsPrivateMetadataText } from "./redact.js";
import { buildIdentity } from "./buildIdentity.js";
import { explainCapabilities, type CapabilityExplanation, type CapabilityExplanationInput } from "./capabilityExplain.js";

export interface ConnectionDiagnostics {
  state: "no_requests" | "arrived_not_dispatched" | "dispatch_failed" | "response_failed" | "healthy" | "degraded";
  request_arrivals: number;
  dispatches: number;
  completions: number;
  responses: number;
  dispatch_failures: number;
  response_failures: number;
  auth_failures: number;
  http_failure_reasons: Record<string, number>;
  last_http_failure_reason?: string;
  active_sessions: number;
  last_request_id?: string;
  last_event_at?: string;
}

const HTTP_FAILURE_REASONS = ["auth_failure", "auth_rate_limited", "origin_denied", "host_denied", "missing_session", "invalid_session", "unknown_session", "session_expired", "session_evicted", "capacity_rejected", "malformed_request", "payload_too_large", "transport_interrupted", "protocol_rejected", "internal_error"] as const;

const RUNTIME_TRANSPORT_STATES = new Set(["ready", "unavailable", "unknown"]);

function safeDiagnosticEnum(value: unknown, allowed: Set<string>, fallback: string): string {
  const text = String(value ?? "");
  return allowed.has(text) ? text : fallback;
}

function safeRuntimeGenerationId(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text || text.length > 160 || containsPrivateMetadataText(text)) return null;
  return /^[A-Za-z0-9._:-]+$/.test(text) ? text : null;
}
function count(snapshot: TelemetrySnapshot, key: string): number {
  return snapshot.counters[key] ?? 0;
}

export function connectionDiagnostics(snapshot: TelemetrySnapshot, activeSessions = 0): ConnectionDiagnostics {
  const arrivals = count(snapshot, "stage:request_arrival");
  const dispatches = count(snapshot, "stage:dispatch");
  const completions = count(snapshot, "stage:completion");
  const responses = count(snapshot, "stage:response");
  const dispatchFailures = count(snapshot, "stage:dispatch:error") + count(snapshot, "stage:dispatch:timeout");
  const responseFailures = count(snapshot, "stage:response:error") + count(snapshot, "stage:response:timeout");
  const authFailures = count(snapshot, "event:auth_failure");
  const http_failure_reasons = Object.fromEntries(HTTP_FAILURE_REASONS.map(reason => [reason, count(snapshot, "event:http_" + reason)]));
  const lastHttpFailure = [...snapshot.events].reverse().find(event => event.stage === "response" && event.status === "error" && HTTP_FAILURE_REASONS.some(reason => event.reason === reason));
  const latestArrival = [...snapshot.events].reverse().find((event) => event.stage === "request_arrival");
  const latestResponse = [...snapshot.events].reverse().find((event) => event.stage === "response");
  const latestDispatch = [...snapshot.events].reverse().find((event) => event.stage === "dispatch");
  const latestCompletion = [...snapshot.events].reverse().find((event) => event.stage === "completion");
  const failed = (status: string | undefined) => status === "error" || status === "timeout";
  let state: ConnectionDiagnostics["state"];
  if (!arrivals) state = "no_requests";
  else if (!dispatches) state = "arrived_not_dispatched";
  else if (latestResponse && failed(latestResponse.status)) state = "response_failed";
  else if (latestDispatch && failed(latestDispatch.status) && (!latestCompletion || latestCompletion.sequence < latestDispatch.sequence)) state = "dispatch_failed";
  else if (latestResponse?.status === "ok") state = "healthy";
  else if (dispatchFailures || responseFailures) state = "degraded";
  else state = "healthy";
  return {
    state,
    request_arrivals: arrivals,
    dispatches,
    completions,
    responses,
    dispatch_failures: dispatchFailures,
    response_failures: responseFailures,
    auth_failures: authFailures,
    http_failure_reasons,
    ...(lastHttpFailure?.reason ? { last_http_failure_reason: lastHttpFailure.reason } : {}),
    active_sessions: Math.max(0, Math.floor(activeSessions)),
    ...(latestArrival?.entityId ? { last_request_id: latestArrival.entityId } : {}),
    ...(snapshot.events.at(-1)?.timestamp ? { last_event_at: snapshot.events.at(-1)!.timestamp } : {})
  };
}
export interface ToolSurfaceDiagnostics {
  configured: {
    access_profile: string;
    tool_mode: string;
    bash_mode: string;
    write_mode: string;
    codex_sessions: string;
    connection_test: boolean;
    analysis_enabled: boolean;
    local_service_probe_enabled: boolean;
  };
  registration_observed: boolean;
  expected_tools: string[];
  registered_tools: string[];
  missing_tools: string[];
  unexpected_tools: string[];
  matches_expected: boolean;
  capabilities: Record<string, "available" | "unavailable">;
  capability_explanations: CapabilityExplanation[];
  resilience: { async_routes: number; job_started: number; job_completed: number; job_interrupted: number; batch_continued: number };
  timeout_risks: Array<{ tool: string; recommended_primitive: string; reason: string }>;
}

export function toolSurfaceDiagnostics(
  config: CodexProConfig,
  registeredTools: string[],
  expectedTools: string[] = registeredTools,
  telemetry?: TelemetrySnapshot,
  providerStatuses?: CapabilityExplanationInput["providerStatuses"],
  registrationObserved = true
): ToolSurfaceDiagnostics {
  const expected = [...new Set(expectedTools)].sort();
  const registered = [...new Set(registeredTools)].sort();
  const registeredSet = new Set(registered);
  const expectedSet = new Set(expected);
  const missing = registrationObserved ? expected.filter((name) => !registeredSet.has(name)) : [];
  const unexpected = registered.filter((name) => !expectedSet.has(name));
  const has = (name: string) => registeredSet.has(name);
  const eventCount = (name: string) => telemetry?.counters[`event:${name}`] ?? 0;
  const timeoutRisks: Array<{ tool: string; recommended_primitive: string; reason: string }> = [];
  if (has("verify_changes") && has("start_verification")) timeoutRisks.push({ tool: "verify_changes", recommended_primitive: "start_verification", reason: "composite verification has a durable async alternative" });
  if (has("run_checks") && has("start_checks")) timeoutRisks.push({ tool: "run_checks", recommended_primitive: "start_checks", reason: "multi-check verification has a durable async alternative" });
  return {
    configured: {
      access_profile: config.accessProfile ?? (config.bashMode === "full" ? "legacy-full" : "safe"),
      tool_mode: config.toolMode,
      bash_mode: config.bashMode,
      write_mode: config.writeMode,
      codex_sessions: config.codexSessions,
      connection_test: config.connectionTest,
      analysis_enabled: config.analysisEnabled,
      local_service_probe_enabled: config.localServiceProbeEnabled
    },
    registration_observed: registrationObserved,
    expected_tools: expected,
    registered_tools: registered,
    missing_tools: missing,
    unexpected_tools: unexpected,
    matches_expected: registrationObserved && missing.length === 0 && unexpected.length === 0,
    capabilities: { managed_processes: has("start_workspace_process") ? "available" : "unavailable", structured_jobs: has("job_status") && (has("start_checks") || has("start_verification")) ? "available" : "unavailable", resumable_batches: has("gather_context") && has("inspect_workspace") ? "available" : "unavailable", durable_goals: config.executionBackend === "host" && has("propose_goal") && has("start_goal") ? "available" : "unavailable" },
    capability_explanations: explainCapabilities({ config, registeredTools: registered, providerStatuses, ...(registrationObserved ? {} : { expectedToolsBeforeRegistration: expected }), takesEffect: "current" }),
    resilience: { async_routes: eventCount("async_routed"), job_started: eventCount("job_started"), job_completed: eventCount("job_completed"), job_interrupted: eventCount("job_interrupted"), batch_continued: eventCount("batch_continued") },
    timeout_risks: timeoutRisks
  };
}

export function diagnosticsSnapshot(
  config: CodexProConfig,
  telemetry: TelemetrySnapshot,
  registeredTools: string[],
  expectedTools: string[],
  activeSessions = 0,
  operator: {
    activeStructuredJobs?: number;
    runtimeGenerationId?: string; runtimeTransportState?: string;
    providerStatuses?: CapabilityExplanationInput["providerStatuses"];
    registrationObserved?: boolean;
  } = {}
): Record<string, unknown> {
  return {
    build: buildIdentity(),
    connection: connectionDiagnostics(telemetry, activeSessions),
    operator: {
      active_structured_jobs: Math.max(0, Math.floor(operator.activeStructuredJobs ?? 0)),
      current_runtime: {
        generation_id: safeRuntimeGenerationId(operator.runtimeGenerationId),
        transport: safeDiagnosticEnum(operator.runtimeTransportState, RUNTIME_TRANSPORT_STATES, "unknown")
      }
    },
    tool_surface: toolSurfaceDiagnostics(config, registeredTools, expectedTools, telemetry, operator.providerStatuses, operator.registrationObserved),
    telemetry: {
      counters: telemetry.counters,
      total_events: telemetry.totalEvents,
      recent_events: telemetry.events
    }
  };
}
