import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_ANALYSIS_LIMITS, type AnalysisLimits } from "./analysis/types.js";
export type BashMode = "off" | "safe" | "full";
// Legacy Full keeps its existing scope until the operator explicitly selects a new profile.
export type AccessProfile = "safe" | "full" | "unrestricted" | "legacy-full";
export function hasExpandedNativeAccess(profile?: AccessProfile): boolean { return profile === "full" || profile === "unrestricted"; }
export const WORKSPACE_POLICY_FILE = ".codexpro-policy.json";
export type BashTranscriptMode = "auto" | "compact" | "full";
export type BashRuntimePreference = "auto" | "native-bash" | "wsl";
export type CodexSessionsMode = "off" | "metadata" | "read";
export type WriteMode = "off" | "handoff" | "workspace";
export type ToolMode = "minimal" | "standard" | "full";
export const MIN_HTTP_TOKEN_BYTES = 24;

export interface CodexProConfig {
  defaultRoot: string;
  allowedRoots: string[];
  host: string;
  port: number;
  widgetDomain: string;
  authToken?: string;
  requireHttpToken: boolean;
  accessProfile: AccessProfile;
  bashMode: BashMode;
  bashRuntime: BashRuntimePreference;
  bashExecutable?: string;
  gitExecutable?: string;
  executionBackend: "host" | "docker";
  dockerExecutable: string;
  dockerImage?: string;
  dockerMemoryMb: number;
  dockerCpus: number;
  dockerPidsLimit: number;
  bashTranscript: BashTranscriptMode;
  bashSessionId?: string;
  requireBashSession: boolean;
  codexSessions: CodexSessionsMode;
  codexDir: string;
  stateHome: string;
  writeMode: WriteMode;
  toolMode: ToolMode;
  exposeAbsolutePaths: boolean;
  inheritEnv: boolean;
  maxReadBytes: number;
  maxWriteBytes: number;
  maxOutputBytes: number;
  maxBashObservedOutputBytes: number;
  maxBashTimeoutMs: number;
  maxWorkspaceProcesses: number;
  maxProcessOutputBytes: number;
  maxProcessReadBytes: number;
  maxCheckOutputBytes: number;
  maxImportBytes: number;
  maxSearchResults: number;
  maxHttpSessions: number;
  httpSessionTtlMs: number;
  maxOperationBytes: number;
  maxOperationFiles: number;
  maxOperationDurationMs: number;
  maxOperationReceipts: number;
  operationDir: string;
  checkpointDir: string;
  activityDir: string;
  maxActivityRecords: number;
  maxActivityBytes: number;
  projectTrustDir: string;
  hookTimeoutMs: number;
  hookMaxOutputBytes: number;
  blockedGlobs: string[];
  contextDir: string;
  toolCards: boolean;
  connectionTest: boolean;
  allowGitPush: boolean;
  codeGraphEnabled: boolean;
  codeGraphExecutable?: string;
  codeGraphArgs: string[];
  codeGraphMaxStaleMs: number;
  lspEnabled: boolean;
  lspExecutable?: string;
  lspArgs: string[];
  lspTimeoutMs: number;
  maxArchiveCompressedBytes: number;
  maxArchiveEntries: number;
  maxArchiveExpandedBytes: number;
  maxArchiveCompressionRatio: number;
  maxDocumentBytes: number;
  maxDocumentOutputBytes: number;
  artifactExportEnabled: boolean;
  localServiceProbeEnabled: boolean;
  maxExportBytes: number;
  goalsEnabled: boolean;
  goalDir: string;
  jobDir: string;
  batchDir: string;
  maxGoals: number;
  maxGoalTasks: number;
  maxGoalWorkers: number;
  analysisEnabled: boolean;
  analysisLimits: AnalysisLimits;
}

export const GENERATED_DISCOVERY_NAMES = ["node_modules", "dist", "build", ".next", "coverage", ".cache"] as const;
export const GENERATED_DISCOVERY_GLOBS = GENERATED_DISCOVERY_NAMES.flatMap(name => [name, `${name}/**`, `**/${name}/**`]);
const GENERATED_DISCOVERY_SET = new Set(GENERATED_DISCOVERY_GLOBS);

// Discovery defaults are not permission checks. A deliberate Full launch may inspect ordinary generated files.
export function isGeneratedDiscoveryPath(relPath: string, scanRoot = "."): boolean {
  const relative = path.posix.relative(scanRoot.replaceAll("\\", "/"), relPath.replaceAll("\\", "/"));
  const names = process.platform === "win32" ? relative.toLowerCase().split("/") : relative.split("/");
  return names.some(name => (GENERATED_DISCOVERY_NAMES as readonly string[]).includes(name));
}

const DEFAULT_BLOCKED_GLOBS = [
  ".git",
  ".git/**",
  "**/.git/**",
  "node_modules",
  "node_modules/**",
  "**/node_modules/**",
  ".env",
  ".env/**",
  ".env.*",
  ".env.*/**",
  "**/.env",
  "**/.env/**",
  "**/.env.*",
  "**/.env.*/**",
  "**/*.pem",
  "**/*.key",
  "**/id_rsa",
  "**/id_rsa.*",
  "**/id_ed25519",
  "**/id_ed25519.*",
  "**/.ssh/**",
  "dist",
  "dist/**",
  "**/dist/**",
  "build",
  "build/**",
  "**/build/**",
  ".next",
  ".next/**",
  "**/.next/**",
  "coverage",
  "coverage/**",
  "**/coverage/**",
  ".cache",
  ".cache/**",
  "**/.cache/**"
];

function parseArgs(argv: string[]): Record<string, string | string[] | boolean> {
  const out: Record<string, string | string[] | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (!raw.startsWith("--")) continue;
    const withoutPrefix = raw.slice(2);
    const eqIndex = withoutPrefix.indexOf("=");
    let key: string;
    let value: string | boolean;
    if (eqIndex >= 0) {
      key = withoutPrefix.slice(0, eqIndex);
      value = withoutPrefix.slice(eqIndex + 1);
    } else {
      key = withoutPrefix;
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        value = next;
        i += 1;
      } else {
        value = true;
      }
    }

    if (key.startsWith("sync-call-deadline")) throw new Error("Synchronous tool-call deadlines were removed in 0.34.0; remove the obsolete argument.");
    if (key === "allow-root") {
      if (typeof value !== "string" || !value.trim()) throw new Error("--allow-root requires an explicit directory.");
      const prev = out[key];
      if (Array.isArray(prev)) prev.push(String(value));
      else if (prev) out[key] = [String(prev), String(value)];
      else out[key] = [String(value)];
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function expandHome(input: string): string {
  if (!input || input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

function splitList(value: string | undefined, delimiter: string = path.delimiter): string[] {
  if (!value) return [];
  return value
    .split(delimiter)
    .map((part) => part.trim())
    .filter(Boolean);
}

function splitRoots(value: string | undefined): string[] {
  return splitList(value, path.delimiter);
}

// The launcher passes a lossless array; retain the legacy delimited input for direct servers.
function exactEnvRoots(json: string | undefined, legacy: string | undefined): string[] {
  if (json === undefined) return splitRoots(legacy);
  let values: unknown;
  try { values = JSON.parse(json); } catch { throw new Error("Invalid CODEXPRO_ALLOWED_ROOTS_JSON: expected an array of absolute directories."); }
  if (!Array.isArray(values) || values.some(value => typeof value !== "string" || !path.isAbsolute(value))) {
    throw new Error("Invalid CODEXPRO_ALLOWED_ROOTS_JSON: expected an array of absolute directories.");
  }
  return values;
}

function toRealDir(input: string): string {
  const expanded = expandHome(input);
  const resolved = path.resolve(expanded);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Directory does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Not a directory: ${resolved}`);
  }
  return fs.realpathSync.native(resolved);
}

function numberFrom(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function modeArgument(args: Record<string, string | string[] | boolean>, flag: string, envName: string): string | undefined {
  const value = args[flag];
  if (value !== undefined) {
    if (typeof value !== "string" || !value) throw new Error(`--${flag} requires a mode value.`);
    return value;
  }
  return process.env[envName] || undefined;
}

function bashModeFrom(value: string | undefined): BashMode {
  if (value === undefined) return "safe";
  if (value === "off" || value === "safe" || value === "full") return value;
  throw new Error("--bash / CODEXPRO_BASH_MODE must be off, safe, or full.");
}

function bashRuntimeFrom(value: string | undefined): BashRuntimePreference {
  if (value === "auto" || value === "native-bash" || value === "wsl") return value;
  return "auto";
}

function bashExecutableFrom(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const expanded = expandHome(raw);
  if (!path.isAbsolute(expanded) && !path.win32.isAbsolute(expanded)) {
    throw new Error("CODEXPRO_BASH_EXECUTABLE must be an absolute path to a Bash executable.");
  }
  const resolved = path.resolve(expanded);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`CODEXPRO_BASH_EXECUTABLE does not point to a file: ${resolved}`);
  }
  return fs.realpathSync.native(resolved);
}

function gitExecutableFrom(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const expanded = expandHome(raw);
  if (!path.isAbsolute(expanded) && !path.win32.isAbsolute(expanded)) {
    throw new Error("CODEXPRO_GIT_EXECUTABLE must be an absolute path to a Git executable.");
  }
  const resolved = path.resolve(expanded);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error(`CODEXPRO_GIT_EXECUTABLE does not point to a file: ${resolved}`);
  return fs.realpathSync.native(resolved);
}

function executionBackendFrom(value: string | undefined): "host" | "docker" {
  if (value === "docker") return "docker";
  return "host";
}

function dockerExecutableFrom(value: string | undefined): string {
  const raw = value?.trim() || "docker";
  if (raw.length > 1000 || /[\0\r\n]/.test(raw)) throw new Error("CODEXPRO_DOCKER_EXECUTABLE must be one line.");
  if (!/[\\/]/.test(raw)) {
    if (!/^[A-Za-z0-9._-]+$/.test(raw)) throw new Error("CODEXPRO_DOCKER_EXECUTABLE must be a command name or absolute file path.");
    return raw;
  }
  const expanded = expandHome(raw);
  if (!path.isAbsolute(expanded) && !path.win32.isAbsolute(expanded)) throw new Error("CODEXPRO_DOCKER_EXECUTABLE path must be absolute.");
  const resolved = path.resolve(expanded);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error(`CODEXPRO_DOCKER_EXECUTABLE does not point to a file: ${resolved}`);
  return fs.realpathSync.native(resolved);
}

function dockerImageFrom(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,499}$/.test(raw)) {
    throw new Error("CODEXPRO_DOCKER_IMAGE must be a single local image reference and cannot begin with an option prefix.");
  }
  return raw;
}

function decimalFrom(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}
function bashTranscriptFrom(value: string | undefined): BashTranscriptMode {
  if (value === "auto" || value === "compact" || value === "full") return value;
  return "auto";
}

function codexSessionsFrom(value: string | undefined): CodexSessionsMode {
  if (value === "metadata" || value === "read") return value;
  if (value === "1" || value === "true" || value === "yes" || value === "on") return "metadata";
  return "off";
}

function bashSessionIdFrom(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(trimmed)) {
    throw new Error("CODEXPRO_BASH_SESSION_ID must be 1-64 characters using letters, numbers, dot, underscore, or dash, and must start with a letter or number.");
  }
  return trimmed;
}

function writeModeFrom(value: string | undefined): WriteMode {
  if (value === undefined) return "workspace";
  if (value === "off" || value === "handoff" || value === "workspace") return value;
  throw new Error("--write / CODEXPRO_WRITE_MODE must be off, handoff, or workspace.");
}

function toolModeFrom(value: string | undefined): ToolMode {
  if (value === undefined) return "standard";
  if (value === "minimal" || value === "standard" || value === "full") return value;
  throw new Error("--tool-mode / CODEXPRO_TOOL_MODE must be minimal, standard, or full.");
}

function widgetDomainFrom(value: string | undefined): string {
  const raw = value?.trim() || "https://practicalswan.github.io";
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`CODEXPRO_WIDGET_DOMAIN must be a valid origin URL, got: ${raw}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error("CODEXPRO_WIDGET_DOMAIN must use https.");
  }
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("CODEXPRO_WIDGET_DOMAIN must be an origin only, for example https://widgets.example.com.");
  }
  return parsed.origin;
}

function contextDirFrom(value: string | undefined): string {
  const raw = (value?.trim() || ".ai-bridge").replaceAll("\\", "/");
  if (path.isAbsolute(raw) || path.win32.isAbsolute(raw)) {
    throw new Error("CODEXPRO_CONTEXT_DIR must be a workspace-relative hidden directory, for example .ai-bridge.");
  }

  const normalized = path.posix.normalize(raw);
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw new Error("CODEXPRO_CONTEXT_DIR must stay inside the workspace.");
  }

  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("CODEXPRO_CONTEXT_DIR must be a simple relative directory path.");
  }
  if (!parts[0].startsWith(".")) {
    throw new Error("CODEXPRO_CONTEXT_DIR must start with a hidden directory such as .ai-bridge.");
  }

  const blocked = new Set([".git", ".ssh", ".gnupg", ".cache", "node_modules", "src", "dist", "build", ".next", "coverage"]);
  if (parts.some((part) => blocked.has(part))) {
    throw new Error("CODEXPRO_CONTEXT_DIR cannot point at source, dependency, build, cache, or credential directories.");
  }
  return normalized;
}

function boolFrom(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "y", "on"].includes(value.toLowerCase());
}

function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function jsonStringArrayFrom(value: string | undefined, label: string): string[] {
  if (!value?.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new Error(`${label} must be a JSON array of strings.`); }
  if (!Array.isArray(parsed) || parsed.length > 32 || parsed.some((item) => typeof item !== "string" || item.length > 1000 || /[\0\r\n]/.test(item))) {
    throw new Error(`${label} must be a JSON array of up to 32 one-line strings.`);
  }
  return parsed as string[];
}

function optionalCommand(value: string | undefined, label: string): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  if (raw.length > 1000 || /[\0\r\n]/.test(raw)) throw new Error(`${label} must be one line.`);
  return expandHome(raw);
}

export function loadConfig(argv = process.argv.slice(2)): CodexProConfig {
  const args = parseArgs(argv);
  if (process.env.CODEXPRO_SYNC_CALL_DEADLINE_MODE !== undefined || process.env.CODEXPRO_SYNC_CALL_DEADLINE_MS !== undefined) {
    throw new Error("CODEXPRO_SYNC_CALL_DEADLINE_* was removed in 0.34.0; unset those variables. Per-operation safety timeouts remain available.");
  }

  const selectedProfile = args["access-profile"];
  if (selectedProfile !== undefined && selectedProfile !== "safe" && selectedProfile !== "full" && selectedProfile !== "unrestricted") {
    throw new Error("--access-profile must be safe, full or unrestricted.");
  }
  const rootFromArgs = typeof args.root === "string" ? args.root : undefined;
  if (selectedProfile === "unrestricted" && !rootFromArgs?.trim()) {
    throw new Error("Unrestricted requires an explicit local --root; additional host directories require --allow-root or --allow-home at launch.");
  }
  const root = rootFromArgs ?? process.env.CODEXPRO_ROOT ?? process.env.CODEBASE_BRIDGE_REPO_ROOT ?? process.cwd();
  const defaultRoot = toRealDir(root);

  const allowRootArgs = Array.isArray(args["allow-root"])
    ? args["allow-root"]
    : typeof args["allow-root"] === "string"
      ? [args["allow-root"]]
      : [];
  const envAllowedRoots = selectedProfile === "unrestricted" ? [] : [
    ...exactEnvRoots(process.env.CODEXPRO_ALLOWED_ROOTS_JSON, process.env.CODEXPRO_ALLOWED_ROOTS),
    ...splitRoots(process.env.CODEBASE_BRIDGE_ALLOWED_ROOTS)
  ];

  const allowHome = args["allow-home"] === true || (selectedProfile !== "unrestricted" && process.env.CODEXPRO_ALLOW_HOME === "1");
  const requestedAllowed = [defaultRoot, ...allowRootArgs, ...(selectedProfile === "unrestricted" ? [] : envAllowedRoots), ...(allowHome ? [os.homedir()] : [])];
  const allowedRoots = [...new Set(requestedAllowed.map(toRealDir))];

  const portArg = typeof args.port === "string" ? args.port : undefined;
  const hostArg = typeof args.host === "string" ? args.host : undefined;
  const bashArg = modeArgument(args, "bash", "CODEXPRO_BASH_MODE");
  const bashMode = bashModeFrom(bashArg ?? (hasExpandedNativeAccess(selectedProfile) ? "full" : undefined));
  if (selectedProfile === "safe" && bashMode === "full") throw new Error("--access-profile safe cannot use full Bash; choose safe or off.");
  const accessProfile: AccessProfile = selectedProfile ?? (bashMode === "full" ? "legacy-full" : "safe");
  if (hasExpandedNativeAccess(accessProfile) && boolFrom(process.env.CODEXPRO_CONNECTION_TEST, false)) throw new Error("Connection tests must not select an expanded access profile.");
  const bashRuntimeArg = typeof args["bash-runtime"] === "string" ? args["bash-runtime"] : undefined;
  const bashExecutableArg = typeof args["bash-executable"] === "string" ? args["bash-executable"] : undefined;
  const gitExecutableArg = typeof args["git-executable"] === "string" ? args["git-executable"] : undefined;
  const bashTranscriptArg = typeof args["bash-transcript"] === "string" ? args["bash-transcript"] : undefined;
  const bashSessionArg = typeof args["bash-session"] === "string" ? args["bash-session"] : undefined;
  const codexSessionsArg = typeof args["codex-sessions"] === "string" ? args["codex-sessions"] : undefined;
  const codexDirArg = typeof args["codex-dir"] === "string" ? args["codex-dir"] : undefined;
  const requireBashSessionArg =
    args["require-bash-session"] === true
      ? "true"
      : typeof args["require-bash-session"] === "string"
        ? args["require-bash-session"]
        : undefined;
  const writeArg = modeArgument(args, "write", "CODEXPRO_WRITE_MODE");
  const toolModeArg = modeArgument(args, "tool-mode", "CODEXPRO_TOOL_MODE");
  const widgetDomainArg = typeof args["widget-domain"] === "string" ? args["widget-domain"] : undefined;
  const toolCardsArg =
    args["tool-cards"] === true
      ? "true"
      : typeof args["tool-cards"] === "string"
        ? args["tool-cards"]
        : undefined;
  const localServiceProbeArg = args["local-service-probe"] === true ? "true" : typeof args["local-service-probe"] === "string" ? args["local-service-probe"] : undefined;
  const extraBlockedGlobs = splitList(process.env.CODEXPRO_BLOCKED_GLOBS, ",");
  const host = hostArg ?? process.env.CODEXPRO_HOST ?? process.env.HOST ?? "127.0.0.1";
  const authToken = process.env.CODEXPRO_HTTP_TOKEN ?? process.env.CODEBASE_BRIDGE_HTTP_TOKEN;
  if (authToken && Buffer.byteLength(authToken, "utf8") < MIN_HTTP_TOKEN_BYTES) {
    throw new Error(
      `CODEXPRO_HTTP_TOKEN must be at least ${MIN_HTTP_TOKEN_BYTES} bytes. ` +
      "Use `codexpro start` to generate a strong token."
    );
  }
  const allowNoToken = accessProfile !== "unrestricted" && boolFrom(process.env.CODEXPRO_ALLOW_NO_HTTP_TOKEN, false) && isLoopbackHost(host);
  const requireHttpToken =
    accessProfile === "unrestricted" ||
    (!authToken && !allowNoToken) ||
    boolFrom(process.env.CODEXPRO_REQUIRE_HTTP_TOKEN, false) ||
    boolFrom(process.env.CODEXPRO_TUNNEL_MODE, false) ||
    (!isLoopbackHost(host) && !allowNoToken);
  const bashSessionId = bashSessionIdFrom(bashSessionArg ?? process.env.CODEXPRO_BASH_SESSION_ID);
  const requireBashSession = boolFrom(requireBashSessionArg ?? process.env.CODEXPRO_REQUIRE_BASH_SESSION, false);
  if (requireBashSession && !bashSessionId) {
    throw new Error("CODEXPRO_REQUIRE_BASH_SESSION requires CODEXPRO_BASH_SESSION_ID or --bash-session.");
  }
  const executionBackend = executionBackendFrom(process.env.CODEXPRO_EXECUTION_BACKEND);
  const dockerImage = dockerImageFrom(process.env.CODEXPRO_DOCKER_IMAGE);
  if (executionBackend === "docker" && !dockerImage) {
    throw new Error("CODEXPRO_EXECUTION_BACKEND=docker requires CODEXPRO_DOCKER_IMAGE for an already-local image.");
  }
  const maxReadBytes = numberFrom(process.env.CODEXPRO_MAX_READ_BYTES, 180_000, 4_000, 2_000_000);
  const maxOutputBytes = numberFrom(process.env.CODEXPRO_MAX_OUTPUT_BYTES, 120_000, 4_000, 2_000_000);
  const maxBashObservedOutputBytes = numberFrom(process.env.CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES, 16_000_000, 64_000, 500_000_000);
  if (maxBashObservedOutputBytes <= maxOutputBytes) throw new Error("CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES must exceed CODEXPRO_MAX_OUTPUT_BYTES without raising either ceiling.");
  return {
    defaultRoot,
    allowedRoots,
    host,
    port: numberFrom(portArg ?? process.env.CODEXPRO_PORT ?? process.env.PORT, 8787, 1, 65535),
    widgetDomain: widgetDomainFrom(widgetDomainArg ?? process.env.CODEXPRO_WIDGET_DOMAIN),
    authToken,
    requireHttpToken,
    accessProfile,
    bashMode,
    bashRuntime: bashRuntimeFrom(bashRuntimeArg ?? process.env.CODEXPRO_BASH_RUNTIME),
    bashExecutable: bashExecutableFrom(bashExecutableArg ?? process.env.CODEXPRO_BASH_EXECUTABLE),
    gitExecutable: gitExecutableFrom(gitExecutableArg ?? process.env.CODEXPRO_GIT_EXECUTABLE),
    executionBackend,
    dockerExecutable: dockerExecutableFrom(process.env.CODEXPRO_DOCKER_EXECUTABLE),
    dockerImage,
    dockerMemoryMb: numberFrom(process.env.CODEXPRO_DOCKER_MEMORY_MB, 512, 64, 32_768),
    dockerCpus: decimalFrom(process.env.CODEXPRO_DOCKER_CPUS, 1, 0.1, 32),
    dockerPidsLimit: numberFrom(process.env.CODEXPRO_DOCKER_PIDS_LIMIT, 256, 16, 4_096),
    bashTranscript: bashTranscriptFrom(bashTranscriptArg ?? process.env.CODEXPRO_BASH_TRANSCRIPT),
    bashSessionId,
    requireBashSession,
    codexSessions: codexSessionsFrom(codexSessionsArg ?? process.env.CODEXPRO_CODEX_SESSIONS),
    codexDir: expandHome(codexDirArg || process.env.CODEXPRO_CODEX_DIR || path.join(os.homedir(), ".codex")),
    stateHome: path.resolve(expandHome(process.env.CODEXPRO_HOME || path.join(os.homedir(), ".codexpro"))),
    writeMode: writeModeFrom(writeArg),
    toolMode: toolModeFrom(toolModeArg),
    exposeAbsolutePaths: boolFrom(process.env.CODEXPRO_EXPOSE_ABSOLUTE_PATHS, false),
    inheritEnv: process.env.CODEXPRO_INHERIT_ENV === "1",
    maxReadBytes,
    maxWriteBytes: numberFrom(process.env.CODEXPRO_MAX_WRITE_BYTES, 1_000_000, 1_000, 10_000_000),
    maxOutputBytes,
    maxBashObservedOutputBytes,
    // Default hard cap is 10 minutes. Operators can raise up to 15 minutes.
    maxBashTimeoutMs: numberFrom(process.env.CODEXPRO_MAX_BASH_TIMEOUT_MS, 600_000, 1_000, 900_000),
    maxWorkspaceProcesses: numberFrom(process.env.CODEXPRO_MAX_WORKSPACE_PROCESSES, 8, 1, 64),
    maxProcessOutputBytes: numberFrom(process.env.CODEXPRO_MAX_PROCESS_OUTPUT_BYTES, 2_000_000, 64_000, 64_000_000),
    maxProcessReadBytes: numberFrom(process.env.CODEXPRO_MAX_PROCESS_READ_BYTES, 120_000, 4_000, 2_000_000),
    maxCheckOutputBytes: numberFrom(process.env.CODEXPRO_MAX_CHECK_OUTPUT_BYTES, maxOutputBytes, 4_000, 2_000_000),
    maxImportBytes: numberFrom(process.env.CODEXPRO_MAX_IMPORT_BYTES, 5_000_000, 1_000, 50_000_000),
    maxSearchResults: numberFrom(process.env.CODEXPRO_MAX_SEARCH_RESULTS, 200, 5, 2_000),
    maxHttpSessions: numberFrom(process.env.CODEXPRO_MAX_HTTP_SESSIONS, 128, 1, 512),
    httpSessionTtlMs: numberFrom(process.env.CODEXPRO_HTTP_SESSION_TTL_MS, 30 * 60_000, 60_000, 24 * 60 * 60_000),
    maxOperationBytes: numberFrom(process.env.CODEXPRO_MAX_OPERATION_BYTES, 20_000_000, 1_000, 200_000_000),
    maxOperationFiles: numberFrom(process.env.CODEXPRO_MAX_OPERATION_FILES, 128, 1, 2_048),
    maxOperationDurationMs: numberFrom(process.env.CODEXPRO_MAX_OPERATION_DURATION_MS, 600_000, 1_000, 900_000),
    maxOperationReceipts: numberFrom(process.env.CODEXPRO_MAX_OPERATION_RECEIPTS, 256, 8, 2_048),
    operationDir: expandHome(process.env.CODEXPRO_OPERATION_DIR || path.join(os.homedir(), ".codexpro", "operations")),
    checkpointDir: expandHome(process.env.CODEXPRO_CHECKPOINT_DIR || path.join(os.homedir(), ".codexpro", "checkpoints")),
    activityDir: expandHome(process.env.CODEXPRO_ACTIVITY_DIR || path.join(os.homedir(), ".codexpro", "activity")),
    maxActivityRecords: numberFrom(process.env.CODEXPRO_MAX_ACTIVITY_RECORDS, 2000, 16, 20_000),
    maxActivityBytes: numberFrom(process.env.CODEXPRO_MAX_ACTIVITY_BYTES, 2_000_000, 4096, 50_000_000),
    projectTrustDir: expandHome(process.env.CODEXPRO_TRUST_DIR || path.join(os.homedir(), ".codexpro", "trust")),
    hookTimeoutMs: numberFrom(process.env.CODEXPRO_HOOK_TIMEOUT_MS, 5_000, 100, 30_000),
    hookMaxOutputBytes: numberFrom(process.env.CODEXPRO_HOOK_MAX_OUTPUT_BYTES, 64_000, 1_024, 1_000_000),
    blockedGlobs: [...(hasExpandedNativeAccess(accessProfile) ? DEFAULT_BLOCKED_GLOBS.filter(glob => !GENERATED_DISCOVERY_SET.has(glob)) : DEFAULT_BLOCKED_GLOBS),
      // Full may expose generated directories, not known credential or runtime state locations inside them.
      ...(hasExpandedNativeAccess(accessProfile) ? [".codexpro", ".codegraph", ".ssh", ".aws", ".gnupg", ".kube", ".npmrc", ".netrc", ".pypirc", "**/*.pfx", "**/*.p12"] : []), ...extraBlockedGlobs],
    contextDir: contextDirFrom(process.env.CODEXPRO_CONTEXT_DIR),
    toolCards: !boolFrom(process.env.CODEXPRO_CONNECTION_TEST, false) && boolFrom(toolCardsArg ?? process.env.CODEXPRO_TOOL_CARDS, true),
    connectionTest: boolFrom(process.env.CODEXPRO_CONNECTION_TEST, false),
    allowGitPush: boolFrom(process.env.CODEXPRO_ALLOW_GIT_PUSH, false),
    codeGraphEnabled: boolFrom(process.env.CODEXPRO_CODEGRAPH, false),
    codeGraphExecutable: optionalCommand(process.env.CODEXPRO_CODEGRAPH_EXECUTABLE, "CODEXPRO_CODEGRAPH_EXECUTABLE"),
    codeGraphArgs: jsonStringArrayFrom(process.env.CODEXPRO_CODEGRAPH_ARGS, "CODEXPRO_CODEGRAPH_ARGS"),
    codeGraphMaxStaleMs: numberFrom(process.env.CODEXPRO_CODEGRAPH_MAX_STALE_MS, 15 * 60_000, 1_000, 7 * 24 * 60 * 60_000),
    lspEnabled: boolFrom(process.env.CODEXPRO_LSP, false),
    lspExecutable: optionalCommand(process.env.CODEXPRO_LSP_EXECUTABLE, "CODEXPRO_LSP_EXECUTABLE"),
    lspArgs: jsonStringArrayFrom(process.env.CODEXPRO_LSP_ARGS, "CODEXPRO_LSP_ARGS"),
    lspTimeoutMs: numberFrom(process.env.CODEXPRO_LSP_TIMEOUT_MS, 5_000, 500, 60_000),
    maxArchiveCompressedBytes: numberFrom(process.env.CODEXPRO_MAX_ARCHIVE_COMPRESSED_BYTES, 50_000_000, 64_000, 500_000_000),
    maxArchiveEntries: numberFrom(process.env.CODEXPRO_MAX_ARCHIVE_ENTRIES, 1_024, 1, 10_000),
    maxArchiveExpandedBytes: numberFrom(process.env.CODEXPRO_MAX_ARCHIVE_EXPANDED_BYTES, 100_000_000, 64_000, 1_000_000_000),
    maxArchiveCompressionRatio: numberFrom(process.env.CODEXPRO_MAX_ARCHIVE_COMPRESSION_RATIO, 100, 1, 10_000),
    maxDocumentBytes: numberFrom(process.env.CODEXPRO_MAX_DOCUMENT_BYTES, 20_000_000, 4_000, 200_000_000),
    maxDocumentOutputBytes: numberFrom(process.env.CODEXPRO_MAX_DOCUMENT_OUTPUT_BYTES, maxReadBytes, 1_000, 2_000_000),
    artifactExportEnabled: boolFrom(process.env.CODEXPRO_ARTIFACT_EXPORT, false),
    localServiceProbeEnabled: boolFrom(localServiceProbeArg ?? process.env.CODEXPRO_LOCAL_SERVICE_PROBE, false),
    maxExportBytes: numberFrom(process.env.CODEXPRO_MAX_EXPORT_BYTES, 5_000_000, 1_000, 50_000_000),
    goalsEnabled: boolFrom(process.env.CODEXPRO_GOALS, false),
    goalDir: expandHome(process.env.CODEXPRO_GOAL_DIR || path.join(os.homedir(), ".codexpro", "goals")),
    jobDir: expandHome(process.env.CODEXPRO_JOB_DIR || path.join(os.homedir(), ".codexpro", "jobs")),
    batchDir: expandHome(process.env.CODEXPRO_BATCH_DIR || path.join(os.homedir(), ".codexpro", "batches")),
    maxGoals: numberFrom(process.env.CODEXPRO_MAX_GOALS, 128, 1, 1024),
    maxGoalTasks: numberFrom(process.env.CODEXPRO_MAX_GOAL_TASKS, 64, 1, 256),
    maxGoalWorkers: numberFrom(process.env.CODEXPRO_MAX_GOAL_WORKERS, 4, 1, 8),
    analysisEnabled: boolFrom(process.env.CODEXPRO_ANALYSIS, true),
    analysisLimits: {
      maxInventoryFiles: numberFrom(process.env.CODEXPRO_ANALYSIS_MAX_INVENTORY_FILES, DEFAULT_ANALYSIS_LIMITS.maxInventoryFiles, 100, 100_000),
      maxAnalyzedFiles: numberFrom(process.env.CODEXPRO_ANALYSIS_MAX_ANALYZED_FILES, DEFAULT_ANALYSIS_LIMITS.maxAnalyzedFiles, 10, 50_000),
      maxScannedBytes: numberFrom(process.env.CODEXPRO_ANALYSIS_MAX_SCANNED_BYTES, DEFAULT_ANALYSIS_LIMITS.maxScannedBytes, 1_000_000, 512 * 1024 * 1024),
      maxSymbols: numberFrom(process.env.CODEXPRO_ANALYSIS_MAX_SYMBOLS, DEFAULT_ANALYSIS_LIMITS.maxSymbols, 100, 1_000_000),
      maxRelationships: numberFrom(process.env.CODEXPRO_ANALYSIS_MAX_RELATIONSHIPS, DEFAULT_ANALYSIS_LIMITS.maxRelationships, 100, 2_000_000)
    },
  };
}
