#!/usr/bin/env node
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CLOUDFLARED_VERSION,
  cloudflaredReleaseAsset,
  cloudflaredReleaseUrl,
  readCloudflaredAssetResponse,
  verifyCloudflaredAsset
} from './cloudflared-release.mjs';
import { resolveOpenAiRuntimeKey, runOpenAiKeyCommand } from './openai-key-store.mjs';
import { autoUpdateEnabled, runAutoUpdate } from './auto-update.mjs';
import { readSettingsJson, updateSettingsJson, SettingsConflictError } from './settings-storage.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNTRACKED_FILE_HASH_BYTES = 64 * 1024;
const UNTRACKED_SYMLINK_TARGET_BYTES = 512;
// Independent finite tunnel transport TTL, not an MCP call deadline.
const OPENAI_TUNNEL_CONNECTION_MAX_TTL = "65m";
const DEFAULT_OPENAI_TUNNEL_HEARTBEAT_MS = 30_000;
const OPENAI_TUNNEL_HEARTBEAT_FAILURE_THRESHOLD = 3;
const OPENAI_TUNNEL_RECOVERY_MAX_BACKOFF_MS = 30_000;

function packageVersion() {
  return JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')).version;
}

function buildIdentity() {
  const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  const candidates = [path.join(projectRoot, 'dist', 'build-metadata.json'), path.join(projectRoot, 'build-metadata.json')];
  for (const candidate of candidates) {
    try {
      const metadata = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      const revision = /^[0-9a-f]{7,64}$/i.test(String(metadata?.revision ?? '')) ? String(metadata.revision) : null;
      const channel = revision && ['release', 'main', 'source'].includes(metadata?.channel) ? metadata.channel : 'unknown';
      return { packageName: packageJson.name, version: packageJson.version, revision, channel };
    } catch {}
  }
  return { packageName: packageJson.name, version: packageJson.version, revision: null, channel: 'unknown' };
}

function displayVersion(identity = buildIdentity()) {
  return identity.revision && ['main', 'source'].includes(identity.channel)
    ? `${identity.version}+${identity.channel}.${identity.revision.slice(0, 12)}`
    : identity.version;
}

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function usage() {
  const version = packageVersion();
  const isRelease = buildIdentity().channel === "release";
  console.log(`CodexPro Full launcher

${isRelease ? "Install this tagged build after its matching GitHub Release is published:" : "Install this candidate only after its matching GitHub Release is published:"}
  npm install -g --engine-strict=true --force=false https://github.com/PracticalSwan/codexpro/releases/download/v${version}/codexpro-full-${version}.tgz

Release list: https://github.com/PracticalSwan/codexpro/releases

Usage:
  codexpro setup
  codexpro start
  codexpro start --root /path/to/repo
  codexpro start --tunnel openai --openai-tunnel-id tunnel_...
  codexpro settings
  codexpro settings user-default --local-service-probe on|off
  codexpro settings user-default --auto-update on|off
  codexpro profiles list|show
  codexpro status [--root /path/to/repo] [--json]
  codexpro stop [--root /path/to/repo] [--json]
  codexpro doctor
  codexpro connection-test --root /path/to/repo
  codexpro inspect --root /path/to/repo [--json]
  codexpro review --root /path/to/repo [--staged] [--path src/file.ts] [--json]
  codexpro labs              Discover offline contract and counterfactual test workflows
  codexpro execute-handoff --agent opencode --model provider/model
  codexpro watch-handoff --agent opencode --model provider/model
  codexpro loop-handoff --agent opencode --model provider/model --review-command "node ./reviewer.js --status {{status_file}} --diff {{diff_file}} --plan-file {{plan_file}}"
  codexpro --root /path/to/repo
  codexpro ngrok --hostname your-domain.ngrok-free.dev
  codexpro openai --openai-tunnel-id tunnel_...
  codexpro openai-key save
  codexpro trust status --root /path/to/repo
  codexpro trust hooks --root /path/to/repo
  codexpro hooks staged-commit status|enable|disable
  codexpro hooks project status|init|add|enable|disable --root /path/to/repo
  codexpro tailscale --hostname your-device.your-tailnet.ts.net
  codexpro stable --hostname codexpro.example.com --tunnel-name codexpro
  codexpro pro-bundle --root /path/to/repo --copy
  codexpro pro-apply --root /path/to/repo --file plan.md
  codexpro install-cloudflared
  npm run connect -- --root /path/to/repo
  node scripts/codexpro.mjs --root /path/to/repo --tunnel cloudflare

Options:
  --root <dir>              Workspace root. Default: current directory.
  --from-root <dir>         Copy saved settings from another workspace with settings use.
  --project <dir>           Additional allowed project. settings set saves it. Can be repeated.
  --clear-projects          Remove saved additional projects with settings set.
  --allow-root <dir>        Additional allowed root for this launch. Can be repeated.
  --allow-home              Allow opening any workspace under your home directory.
  --mode <agent|handoff|pro>
                             Default: agent.
                             agent = ChatGPT can read, write/edit/apply_patch files, search, and run safe bash.
                             handoff = ChatGPT writes .ai-bridge plans for a local implementation agent.
                             pro = export context for models that cannot call MCP tools.
  --agent                   Shortcut for --mode agent.
  --handoff                 Shortcut for --mode handoff.
  --pro-planning            Shortcut for --mode pro.
  --host <host>             Local bind host. Default: 127.0.0.1.
  --port <port>             Local port. Default: 8787.
  --bash <off|safe|full>    Bash mode. Default: safe.
  --no-bash                 Shortcut for --bash off.
  --bash-transcript <auto|compact|full>
                             Default Bash transcript: auto (compact success, detailed failure).
                             Each MCP Bash call can override with transcript; output remains bounded.
  --bash-runtime <auto|native-bash|wsl>
                             Windows Bash runtime. auto prefers Git for Windows and never silently uses WSL.
  --bash-executable <path>  Explicit bash.exe/wsl.exe path for the selected runtime.
  --git-executable <path>   Explicit Git executable; otherwise native Git follows Git for Windows Bash when available.
  --full-bash-transcript    Shortcut for --bash-transcript full.
  --bash-session <id>       Local bash session label exposed to ChatGPT.
  --require-bash-session    Require bash calls to include matching session_id.
  --codex-sessions <off|metadata|read>
                             Opt in to read local ~/.codex session history.
                             metadata lists ids/titles/cwd; read allows bounded transcript reads.
  --codex-dir <dir>          Codex config/session directory. Default: ~/.codex.
  --access-profile <safe|full|unrestricted>  Local selection; settings set saves a reviewed preference, start overrides once.
  --write <off|handoff|workspace>
                             Write mode. Default: workspace in agent mode, handoff otherwise.
                             handoff = no generic write/edit/apply_patch tools; handoff tools write bounded .ai-bridge files.
  --tool-mode <minimal|standard|full>
                             Tool surface exposed to ChatGPT. Default: standard.
                             minimal = config/self-test plus open/read/write/edit/apply_patch/bash/show_changes.
                             full = expose every compatibility and advanced tool.
  --widget-domain <origin>   Dedicated HTTPS origin for ChatGPT widget iframes.
                             Required for app submission. Default: https://practicalswan.github.io.
  --tool-cards <on|off>      ChatGPT tool cards for selected results. Default: on.
  --auto-update <on|off>     Skip startup updates for this launch with off. Default: user preference (on).
  --analysis <on|off>        Enable built-in repository analysis. Default: on.
  --artifact-export <on|off> Enable export_file. Default: off unless saved.
  --local-service-probe <on|off>
                             Enable the default-off Full-mode loopback GET/HEAD probe.
  --goals <on|off>           Enable Durable Goal tools. Default: off unless saved.
  --codegraph <on|off>       Enable optional CodeGraph integration. Default: off unless saved.
  --lsp <on|off>             Enable configured LSP integration. Default: off.
  --allow-git-push <on|off>  Expose guarded git_push. Default: off.
  --inherit-env <on|off>     Allow unrestricted parent env inheritance. Default: off.
  --tunnel <openai|none|cloudflare|cloudflare-named|ngrok|tailscale>
                             Connect ChatGPT to local MCP. Default: openai.
                             openai = OpenAI Secure MCP Tunnel using the official tunnel-client.
                             cloudflare = quick tunnel with a new URL each restart.
                             cloudflare-named = stable hostname using a named tunnel.
                             ngrok = stable ngrok dev-domain endpoint using --hostname/--url.
                             tailscale = Tailscale Funnel using --hostname/--url.
  --stable                  Shortcut for --tunnel cloudflare-named.
  --hostname <host>          Stable public hostname for cloudflare-named, ngrok, or tailscale.
  --url <url>                Alias for --hostname in stable URL modes.
  --tunnel-name <name>       Existing Cloudflare named tunnel to run.
  --cloudflare-token <token> Cloudflare Tunnel token for this launch only; not saved by settings set.
  --cloudflare-token-file <path>
                             File containing a Cloudflare Tunnel token.
  --cloudflare-config <path> cloudflared YAML config for a named tunnel.
  --token <token>           Bearer token for HTTP MCP. Auto-generated for tunnels.
  --token-file <path>       Read the HTTP MCP bearer token from a mode-0600 file.
  --cloudflared <path>      cloudflared executable. Default: PATH, then ~/.codexpro/bin.
  --ngrok <path>            ngrok executable. Default: PATH.
  --ngrok-config <path>     Optional ngrok config file path.
  --tailscale <path>        tailscale executable. Default: PATH.
  --openai-tunnel-id <id>   OpenAI tunnel id (tunnel_<32 lowercase hex>); env CONTROL_PLANE_TUNNEL_ID.
  --tunnel-client <path>    Official OpenAI tunnel-client executable; env TUNNEL_CLIENT_BIN.
  --no-profile              Do not load a saved ~/.codexpro workspace profile.
  --save-config             Save setup choices for this workspace when using setup.
  --no-save-config          Do not save setup choices when using setup.
  --yes                     Confirm settings delete/reset without prompting.
  --install-cloudflared     Install/reinstall cloudflared into ~/.codexpro/bin.
  --no-install-cloudflared  Do not auto-install cloudflared when missing.
  --copy-url                Copy the ChatGPT Server URL to clipboard. Default for public HTTPS URLs.
  --no-copy-url             Do not copy the Server URL.
  --open-chatgpt            Open ChatGPT connector settings after the URL is ready.
  --headless                Run without prompts, clipboard, browser opening, or the control panel.
  --no-auth                 Disable bearer-token auth. Only allowed with --tunnel none.
  --log-requests            Print redacted HTTP request and tool-call logs from the local MCP server.
  connection-test           Start a read-only connector with request logging and no bash or tool cards.
  --print-env               Print the environment used to launch the server.
  --version, -v             Print the CodexPro version.
  --help                    Show this message.

Execute handoff options:
  codexpro execute-handoff --agent opencode --model provider/model
  codexpro execute-handoff --agent pi --model provider/model
  codexpro execute-handoff --agent custom --command "my-agent --task-file {{plan_file}}"
  --agent <opencode|pi|codex|custom>
                             Local implementation agent adapter.
  --model <provider/model>  Optional model name passed to the adapter.
  --command <template>      Custom command template. Supports {{model}}, {{plan_file}}, {{plan_text}}, {{root}}.
  --dry-run                 Print the command that would run without executing it.
  --timeout-ms <ms>         Execution timeout. Default: 600000.
  --max-output-bytes <n>    Max stdout/stderr excerpt bytes per stream. Default: 120000.
  --allow-remote-mutations Allow standard Git/GitHub remote mutations inside the local executor. Default: blocked.
  --context-dir <dir>       Handoff directory. Default: .ai-bridge.
  --yes                     Run without interactive confirmation.

Watch handoff options:
  codexpro watch-handoff --agent opencode --model provider/model
  codexpro watch-handoff --agent pi --model provider/model
  codexpro watch-handoff --agent custom --command "my-agent --task-file {{plan_file}}"
  --once                    Exit after checking/running one new plan.
  --poll-interval-ms <ms>   Poll interval. Default: 2000.
  --debounce-ms <ms>        Wait for plan file stability. Default: 500.
  --state-file <path>       Watch state file. Default: .ai-bridge/watch-handoff-state.json.
  --yes                     Start automatic local execution without startup confirmation.

Loop handoff options:
  codexpro loop-handoff --agent opencode --model provider/model --review-command "reviewer --status {{status_file}} --diff {{diff_file}} --plan-file {{plan_file}}"
  --review-command <template>
                             Local reviewer/orchestrator command. It should print CODEXPRO_REVIEW=PASS or CODEXPRO_REVIEW=FAIL.
                             On FAIL it must update .ai-bridge/current-plan.md before the next iteration.
  --max-iters <n>           Maximum execute/review iterations. Default: 3.
  --run-tests <template>    Optional local verification command before review.
  --allow-implicit-review-verdict
                             Infer PASS/FAIL from reviewer exit code and plan changes when no CODEXPRO_REVIEW line is printed.
  --allow-review-pass-on-failure
                             Let explicit reviewer PASS override a failed executor or failed test command.
  --require-clean-git-start Refuse to start unless git status is clean.
  --stop-if-no-files-changed
                             Stop if an executor iteration produces no git diff.
  --stop-if-same-diff       Stop if an executor iteration repeats the previous diff.
  --require-human-confirmation
                             Ask before running a reviewer-generated follow-up plan.
  --dry-run                 Print executor/reviewer/test commands without executing them.
  --yes                     Start the local loop without startup confirmation.

Default agent mode:
  codexpro start --root /path/to/repo

Guided setup:
  codexpro setup

Workspace settings:
  codexpro settings
  codexpro settings show
  codexpro settings access         Guided local access-profile and directory-scope selection
  codexpro settings list
  codexpro settings set --tunnel ngrok --hostname your-domain.ngrok-free.dev
  codexpro settings set --project /path/to/another/repo
  codexpro settings user-default --local-service-probe on|off
  codexpro settings user-default --auto-update on|off
  codexpro settings set --clear-projects
  codexpro settings use
  codexpro settings delete --yes

Preflight diagnostics:
  codexpro doctor

Ngrok stable URL mode:
  codexpro ngrok --root /path/to/repo --hostname your-domain.ngrok-free.dev

Tailscale Funnel mode:
  codexpro tailscale --root /path/to/repo --hostname your-device.your-tailnet.ts.net

Planning-only handoff mode:
  codexpro start --root /path/to/repo --mode handoff

Execute a local handoff after ChatGPT writes .ai-bridge/current-plan.md:
  codexpro execute-handoff --agent opencode --model provider/model
  codexpro execute-handoff --agent pi --model provider/model
  codexpro execute-handoff --agent custom --command "node ./agent.js --task-file {{plan_file}}" --yes

Watch for new handoff plans and execute them locally:
  codexpro watch-handoff --agent opencode --model provider/model --yes
  codexpro watch-handoff --agent custom --command "node ./agent.js --task-file {{plan_file}}" --yes

Run a bounded local execute/review loop:
  codexpro loop-handoff --agent opencode --model provider/model --review-command "node ./reviewer.js --status {{status_file}} --diff {{diff_file}} --plan-file {{plan_file}}" --max-iters 3 --yes

Stable URL mode after one-time Cloudflare tunnel setup:
  codexpro stable --root /path/to/repo --hostname codexpro.example.com --tunnel-name codexpro
`);
}

const colorEnabled = process.stdout.isTTY && !process.env.NO_COLOR;
const ansi = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m'
};

function paint(style, text) {
  if (!colorEnabled) return text;
  return `${ansi[style] ?? ''}${text}${ansi.reset}`;
}

function termWidth(max = 78) {
  return Math.max(56, Math.min(max, process.stdout.columns || max));
}

function divider(label = '') {
  const width = termWidth();
  if (!label) return paint('dim', '-'.repeat(width));
  const text = ` ${label} `;
  return paint('dim', `${text}${'-'.repeat(Math.max(0, width - text.length))}`);
}

function printBox(title, lines) {
  const width = termWidth();
  const inner = width - 4;
  console.log(divider(title));
  for (const line of lines) {
    const chunks = wrapLine(line, inner);
    for (const chunk of chunks) console.log(`| ${chunk.padEnd(inner)} |`);
  }
  console.log(divider());
}

function wrapLine(text, width) {
  if (text.length <= width) return [text];
  const words = text.split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (`${current} ${word}`.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function labelValue(label, value) {
  return `${label.padEnd(12)} ${value}`;
}

function statusLine(status, detail = '') {
  const marker = status === 'ok' ? paint('green', 'OK') : status === 'warn' ? paint('yellow', 'WARN') : paint('cyan', '..');
  console.log(`${marker} ${detail}`);
}

function profileSummary(profile) {
  if (!profile?.tunnel) return '';
  if (profile.tunnel === 'openai' && profile.openaiTunnelId) return `Saved OpenAI tunnel: ${profile.openaiTunnelId}`;
  if (profile.tunnel === 'ngrok' && profile.hostname) return `Saved ngrok URL: ${profile.hostname}`;
  if (profile.tunnel === 'cloudflare-named' && profile.hostname) return `Saved Cloudflare URL: ${profile.hostname}`;
  if (profile.tunnel === 'tailscale' && profile.hostname) return `Saved Tailscale Funnel URL: ${profile.hostname}`;
  if (profile.tunnel === 'cloudflare') return 'Saved Cloudflare quick-tunnel setup';
  if (profile.tunnel === 'none') return 'Saved local-only setup';
  return '';
}

function profileOneLine(profile, index = 0) {
  const prefix = index ? `${index}. ` : '';
  const tunnel = profile.tunnel ?? 'openai';
  const host = profile.tunnel === 'openai' && profile.openaiTunnelId
    ? ` -> ${profile.openaiTunnelId}`
    : profile.hostname ? ` -> ${profile.hostname}` : '';
  const port = profile.port ? ` :${profile.port}` : '';
  return `${prefix}${profile.root}  ${tunnel}${host}${port}`;
}

function printSavedProfileHint(profile) {
  const summary = profileSummary(profile);
  if (!summary) return;
  printBox('Saved setup found', [
    summary,
    'From this folder, future launches only need: codexpro start',
    'Use codexpro setup when you want to change the port, mode, tool mode, tunnel, hostname, or token.'
  ]);
}

function parseArgs(argv) {
  const out = { allowRoots: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (!raw.startsWith('--')) continue;
    const option = raw.slice(2);
    const eq = option.indexOf('=');
    const key = eq >= 0 ? option.slice(0, eq) : option;
    if (key.startsWith('sync-call-deadline')) throw new Error('Synchronous tool-call deadline options were removed in 0.34.0. Remove this flag; use explicit operation timeouts and durable jobs.');
    const inlineValue = eq >= 0 ? option.slice(eq + 1) : undefined;
    if (key === 'help') out.help = true;
    else if (key === 'allow-home') {
      if (inlineValue !== undefined || (argv[i+1] && !argv[i+1].startsWith('--'))) throw new Error('--allow-home is a flag; omit it to disable.');
      out.allowHome = true;
    }
    else if (key === 'no-auth') out.noAuth = true;
    else if (key === 'no-bash') out.bash = 'off';
    else if (key === 'compact-bash-transcript') out.bashTranscript = 'compact';
    else if (key === 'full-bash-transcript') out.bashTranscript = 'full';
    else if (key === 'codex-sessions-read') out.codexSessions = 'read';
    else if (key === 'require-bash-session') out.requireBashSession = true;
    else if (key === 'copy-url') out.copyUrl = true;
    else if (key === 'no-copy-url') out.noCopyUrl = true;
    else if (key === 'dry-run') out.dryRun = true;
    else if (key === 'json') out.json = true;
    else if (key === 'current') out.current = true;
    else if (key === 'verbose') out.verbose = true;
    else if (key === 'staged') out.staged = true;
    else if (key === 'once') out.once = true;
    else if (key === 'confirm') out.confirm = true;
    else if (key === 'no-confirm') out.noConfirm = true;
    else if (key === 'require-clean-git-start') out.requireCleanGitStart = true;
    else if (key === 'stop-if-no-files-changed') out.stopIfNoFilesChanged = true;
    else if (key === 'stop-if-same-diff') out.stopIfSameDiff = true;
    else if (key === 'require-human-confirmation') out.requireHumanConfirmation = true;
    else if (key === 'allow-remote-mutations') out.allowRemoteMutations = true;
    else if (key === 'allow-implicit-review-verdict') out.allowImplicitReviewVerdict = true;
    else if (key === 'allow-review-pass-on-failure') out.allowReviewPassOnFailure = true;
    else if (key === 'open-chatgpt') out.openChatgpt = true;
    else if (key === 'headless') out.headless = true;
    else if (key === 'no-profile') out.noProfile = true;
    else if (key === 'clear-projects') out.clearProjects = true;
    else if (key === 'save-config') out.saveConfig = true;
    else if (key === 'no-save-config') out.noSaveConfig = true;
    else if (key === 'yes' || key === 'force') out.yes = true;
    else if (key === 'stable') out.tunnel = 'cloudflare-named';
    else if (key === 'install-cloudflared') out.installCloudflared = true;
    else if (key === 'no-install-cloudflared') out.noInstallCloudflared = true;
    else if (key === 'agent') {
      const next = argv[i + 1];
      if (inlineValue !== undefined || (next && !next.startsWith('--'))) {
        out.agent = inlineValue ?? next;
        if (inlineValue === undefined) i += 1;
      } else {
        out.mode = 'agent';
      }
    }
    else if (key === 'handoff') out.mode = 'handoff';
    else if (key === 'pro-planning' || key === 'pro') out.mode = 'pro';
    else if (key === 'log-requests') out.logRequests = true;
    else if (key === 'print-env') out.printEnv = true;
    else {
      const next = argv[i + 1];
      const value = inlineValue ?? next;
      if (value === undefined || (inlineValue === undefined && value.startsWith('--'))) throw new Error(`Missing value for --${key}`);
      if (inlineValue === undefined) i += 1;
      if (key === 'allow-root' || key === 'project') out.allowRoots.push(value);
      else {
        const aliases = { analysis: 'analysisEnabled', 'artifact-export': 'artifactExportEnabled', 'local-service-probe': 'localServiceProbeEnabled', goals: 'goalsEnabled', codegraph: 'codeGraphEnabled', lsp: 'lspEnabled', 'allow-git-push': 'allowGitPush', 'inherit-env': 'inheritEnv' };
        const field = aliases[key] ?? key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (['savedAccessProfile','savedHostScopeRoots'].includes(field)) throw new Error('Internal access preference fields are not CLI options.');
        out[field] = value;
      }
    }
  }
  return out;
}

function expandHome(input) {
  if (!input || input === '~') return os.homedir();
  if (input.startsWith('~/')) return path.join(os.homedir(), input.slice(2));
  return input;
}

function analysisChangedPaths(status) {
  if (!status || status === '(no output)') return [];
  const paths = [];
  for (const rawLine of String(status).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^(fatal:|error:|git unavailable)/i.test(line)) continue;
    let filePath = '';
    if (line.startsWith('?? ')) filePath = line.slice(3).trim();
    else if (line.includes('\t')) filePath = line.split('\t').pop()?.trim() ?? '';
    else if (/^.{2}\s/.test(line)) filePath = line.slice(3).trim();
    if (filePath.includes(' -> ')) filePath = filePath.split(' -> ').pop() ?? filePath;
    if (filePath.startsWith('"') && filePath.endsWith('"')) {
      try { filePath = JSON.parse(filePath); } catch { filePath = filePath.slice(1, -1); }
    }
    if (filePath && !paths.includes(filePath)) paths.push(filePath);
  }
  return paths;
}

function assertGitStatusAvailable(status) {
  const value = String(status || '').trim();
  if (/^(fatal:|error:|git unavailable or failed:|git exited with status|usage: git )/i.test(value) || /not a git repository/i.test(value)) {
    throw new Error(`Unable to read Git changes: ${value}`);
  }
}

function printWorkspaceInspection(result, json) {
  const payload = {
    schema_version: result.schemaVersion,
    workspace_id: result.workspaceId,
    root: result.root,
    languages: result.languages,
    project_types: result.projectTypes,
    entrypoints: result.entrypoints,
    important_files: result.importantFiles,
    areas: result.areas,
    files: result.files,
    symbols: result.symbols,
    relationships: result.relationships,
    coverage: result.coverage,
    warnings: result.warnings,
    cache: result.cache
  };
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log([
    'CodexPro Repository Analysis',
    '',
    `Workspace: ${result.root}`,
    `Projects: ${result.projectTypes.join(', ') || 'unknown'}`,
    `Languages: ${result.languages.join(', ') || 'unknown'}`,
    `Entrypoints: ${result.entrypoints.join(', ') || 'none detected'}`,
    `Important areas: ${result.areas.slice(0, 8).map((area) => `${area.path} (${area.files})`).join(', ') || 'none'}`,
    `Coverage: ${result.coverage.analyzedFiles}/${result.coverage.inventoryFiles} files, ${result.coverage.symbolCount} symbols, ${result.coverage.relationshipCount} relationships${result.coverage.truncated ? ' (partial)' : ''}`,
    ...(result.warnings.length ? ['', 'Warnings:', ...result.warnings.map((warning) => `- ${warning}`)] : [])
  ].join('\n'));
}

function printChangeReview(result, json) {
  const payload = {
    schema_version: result.schemaVersion,
    changed_files: result.changedPaths,
    affected_areas: result.affectedAreas,
    dependent_files: result.dependentFiles,
    related_tests: result.relatedTests,
    risk_signals: result.riskSignals,
    recommended_commands: result.recommendedCommands,
    coverage: result.coverage,
    warnings: result.warnings,
    cache: result.cache
  };
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log([
    'CodexPro Change Review',
    '',
    `Changed files: ${result.changedPaths.join(', ') || 'none'}`,
    `Affected areas: ${result.affectedAreas.join(', ') || 'none'}`,
    `Risk: ${result.riskSignals.map((risk) => risk.label).join(', ') || 'none detected'}`,
    `Related tests: ${result.relatedTests.map((file) => file.path).join(', ') || 'none detected'}`,
    `Recommended verification: ${result.recommendedCommands.map((item) => item.command).join(', ') || 'none detected'}`,
    `Coverage: ${result.coverage.analyzedFiles}/${result.coverage.inventoryFiles} files${result.coverage.truncated ? ' (partial)' : ''}`,
    ...(result.warnings.length ? ['', 'Warnings:', ...result.warnings.map((warning) => `- ${warning}`)] : [])
  ].join('\n'));
}

async function runAnalysisCli(command, argv) {
  const args = parseArgs(argv);
  const root = realDir(args.root ?? process.cwd());
  const [{ loadConfig }, { PathGuard, WorkspaceManager }, analysis, git] = await Promise.all([
    import(pathToFileURL(path.join(projectRoot, 'dist', 'config.js')).href),
    import(pathToFileURL(path.join(projectRoot, 'dist', 'guard.js')).href),
    import(pathToFileURL(path.join(projectRoot, 'dist', 'analysis', 'index.js')).href),
    import(pathToFileURL(path.join(projectRoot, 'dist', 'gitOps.js')).href)
  ]);
  const config = loadConfig(['--root', root, '--bash', 'off', '--write', 'off']);
  const guard = new PathGuard(config);
  const workspace = new WorkspaceManager(config).defaultWorkspace();
  if (args.path) guard.resolve(workspace, args.path);
  if (command === 'inspect') {
    printWorkspaceInspection(await analysis.inspectWorkspace(config, guard, workspace), Boolean(args.json));
    return;
  }
  const status = git.gitDiffStatus(config, guard, workspace, args.path, Boolean(args.staged));
  assertGitStatusAvailable(status);
  const changedPaths = analysisChangedPaths(status);
  const review = await analysis.reviewWorkspaceChanges(config, guard, workspace, { changedPaths });
  printChangeReview(review, Boolean(args.json));
}

function realDir(input) {
  const resolved = path.resolve(expandHome(input));
  if (!fs.existsSync(resolved)) throw new Error(`Directory does not exist: ${resolved}`);
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) throw new Error(`Not a directory: ${resolved}`);
  return fs.realpathSync.native(resolved);
}

function configuredProjectRoots(root, args = {}, profile = {}) {
  const saved = args.clearProjects
    ? []
    : Array.isArray(profile.allowedRoots)
      ? profile.allowedRoots
      : [];
  const requested = Array.isArray(args.allowRoots) ? args.allowRoots : [];
  const verifiedSaved = saved.map(dir => {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Invalid saved project root. Review local settings.');
    const real = realDir(dir);
    if (path.relative(path.resolve(dir), real) !== '') throw new Error('Saved project root identity changed. Review local settings: ' + dir);
    return real;
  });
  return [...new Set([...verifiedSaved, ...requested.map(realDir)])].filter(projectRoot => projectRoot !== root);
}

function resolveCodexDir(root, input) {
  if (!input) return '';
  const expanded = expandHome(input);
  return path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(root, expanded);
}

function resolveConfigPath(root, input) {
  if (!input) return '';
  const expanded = expandHome(String(input));
  return path.isAbsolute(expanded) || path.win32.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(root, expanded);
}

function effectiveWriteMode(mode, requested) {
  const value = requested || (mode === 'agent' ? 'workspace' : 'handoff');
  if (!['off', 'handoff', 'workspace'].includes(value)) {
    throw new Error('--write must be off, handoff, or workspace');
  }
  if (mode === 'agent') return value;
  return value === 'off' ? 'off' : 'handoff';
}

function writeOption(args, profile, mode) {
  return effectiveWriteMode(mode, optionValue(args, profile, 'write', ['CODEXPRO_WRITE_MODE'], mode === 'agent' ? 'workspace' : 'handoff'));
}

function validateChoice(flag, value, allowed) {
  if (allowed.includes(value)) return value;
  throw new Error(`--${flag} must be ${allowed.slice(0, -1).join(', ')}, or ${allowed.at(-1)}`);
}

function optionalChoice(flag, value, allowed) {
  if (!value) return '';
  return validateChoice(flag, value, allowed);
}

function optionalWriteOption(args, profile, mode) {
  const requested = optionValue(args, profile, 'write', ['CODEXPRO_WRITE_MODE'], '');
  return requested ? effectiveWriteMode(mode, requested) : '';
}

function commandExists(command) {
  const result = spawnSync(process.platform === 'win32' ? 'where' : 'command', process.platform === 'win32' ? [command] : ['-v', command], {
    shell: process.platform !== 'win32',
    stdio: 'ignore'
  });
  return result.status === 0;
}

function commandPaths(command) {
  if (process.platform === 'win32') {
    const result = spawnSync('where', [command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (result.status !== 0) return [];
    return String(result.stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  }
  const result = spawnSync('command', ['-v', command], { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'ignore'] });
  if (result.status !== 0) return [];
  return String(result.stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function isPathLike(command) {
  return command.includes('/') || command.includes('\\') || command.startsWith('.');
}

function resolveExecutablePath(command) {
  const expanded = expandHome(command);
  return path.resolve(expanded);
}

function isWindowsBatchFile(command) {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
}

function isWindowsCommandCandidate(command) {
  return process.platform === 'win32' && /\.(cmd|bat|exe)$/i.test(command);
}

function resolveCodexCommand() {
  const explicit = String(process.env.CODEXPRO_CODEX_BIN ?? '').trim();
  if (explicit) {
    if (isPathLike(explicit)) return resolveExecutablePath(explicit);
    const candidates = commandPaths(explicit);
    if (process.platform !== 'win32') return candidates[0] || explicit;
    return candidates.find(isWindowsCommandCandidate) || explicit;
  }
  if (process.platform !== 'win32') return 'codex';
  return commandPaths('codex').find(isWindowsCommandCandidate) || 'codex';
}

function resolveAgentCommand(command) {
  if (process.platform !== 'win32' || isPathLike(command)) return command;
  return commandPaths(command).find(isWindowsCommandCandidate) || command;
}

function executableFileExists(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function commandAvailable(command) {
  if (isPathLike(command)) return executableFileExists(resolveExecutablePath(command));
  return commandExists(command);
}

function commandAvailableFromRoot(command, root) {
  if (!isPathLike(command)) return commandExists(command);
  const expanded = expandHome(command);
  const resolved = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(root, expanded);
  return executableFileExists(resolved);
}

function handoffRemoteMutationEnvironment(args) {
  const env = { ...process.env, NO_COLOR: '1' };
  if (args.allowRemoteMutations) {
    env.CODEXPRO_REMOTE_MUTATIONS = 'allow';
    return { env, mode: 'allowed', cleanup: () => {} };
  }

  const guardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codexpro-handoff-remote-guard-'));
  const gitCommand = commandPaths('git')[0] || 'git';
  const message = 'CodexPro blocked remote Git/GitHub mutation for this handoff. Re-run with --allow-remote-mutations only when that side effect is explicitly authorized.';
  const gitGuardSource = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
const argv = process.argv.slice(2);
let index = 0;
const optionsWithValues = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env']);
while (index < argv.length && argv[index].startsWith('-')) {
  const option = argv[index];
  index += optionsWithValues.has(option) && !option.includes('=') ? 2 : 1;
}
const command = argv[index] || '';
const next = argv[index + 1] || '';
const blocked = command === 'push' || command === 'send-pack' ||
  ((command === 'lfs' || command === 'subtree') && next === 'push');
if (blocked) {
  console.error(${JSON.stringify(message)});
  process.exit(126);
}
const result = spawnSync(${JSON.stringify(gitCommand)}, argv, { stdio: 'inherit', shell: false });
if (result.error) {
  console.error(result.error.message);
  process.exit(127);
}
process.exit(result.status ?? 1);
`;
  const ghGuardSource = `#!/usr/bin/env node
console.error(${JSON.stringify(message)});
process.exit(126);
`;
  const gitGuardPath = path.join(guardDir, process.platform === 'win32' ? 'git-guard.mjs' : 'git');
  const ghGuardPath = path.join(guardDir, process.platform === 'win32' ? 'gh-guard.mjs' : 'gh');
  fs.writeFileSync(gitGuardPath, gitGuardSource, { mode: 0o700 });
  fs.writeFileSync(ghGuardPath, ghGuardSource, { mode: 0o700 });
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(guardDir, 'git.cmd'), `@"${process.execPath}" "${gitGuardPath}" %*\r\n`, { mode: 0o700 });
    fs.writeFileSync(path.join(guardDir, 'gh.cmd'), `@"${process.execPath}" "${ghGuardPath}" %*\r\n`, { mode: 0o700 });
  }
  fs.mkdirSync(path.join(guardDir, 'gh-config'), { recursive: true, mode: 0o700 });

  const inheritedPath = process.env.PATH ?? process.env.Path ?? '';
  env.PATH = `${guardDir}${path.delimiter}${inheritedPath}`;
  if (process.platform === 'win32') env.Path = env.PATH;
  env.CODEXPRO_REMOTE_MUTATIONS = 'blocked_standard_cli';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GCM_INTERACTIVE = 'Never';
  env.GH_CONFIG_DIR = path.join(guardDir, 'gh-config');
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[key];

  return {
    env,
    mode: 'blocked_standard_cli',
    cleanup: () => fs.rmSync(guardDir, { recursive: true, force: true })
  };
}

function codexProHome() {
  const customHome = process.env.CODEXPRO_HOME;
  return customHome ? path.resolve(expandHome(customHome)) : path.join(os.homedir(), '.codexpro');
}

function runtimeProcessAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
}

function processStartIdentity(pid) {
  const numericPid = Number(pid);
  if (!Number.isInteger(numericPid) || numericPid <= 0) return null;
  if (process.platform === 'win32') {
    const command = `$p=Get-Process -Id ${numericPid} -ErrorAction Stop; $p.StartTime.ToUniversalTime().Ticks`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    const value = String(result.stdout || '').trim();
    return result.status === 0 && /^\d+$/.test(value) ? `win:${value}` : null;
  }
  const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(numericPid)], { encoding: 'utf8', timeout: 3000, windowsHide: true });
  const value = String(result.stdout || '').trim();
  return result.status === 0 && value ? `${process.platform}:${value}` : null;
}

let activeOpenAiTunnelLeasePath = '';

function openAiTunnelLeasePath(tunnelId) {
  return path.join(runtimeDir(), 'openai-tunnels', `${tunnelId}.json`);
}

function releaseOpenAiTunnelLease() {
  const filePath = activeOpenAiTunnelLeasePath;
  activeOpenAiTunnelLeasePath = '';
  if (!filePath) return;
  try {
    const lease = readJsonFile(filePath);
    if (Number(lease?.pid) === process.pid) fs.rmSync(filePath, { force: true });
  } catch {}
}

function acquireOpenAiTunnelLease(tunnelId, root, port) {
  const filePath = openAiTunnelLeasePath(tunnelId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const payload = {
    version: 1,
    tunnelId,
    pid: process.pid,
    pidStartKey: processStartIdentity(process.pid),
    root,
    port: String(port),
    createdAt: new Date().toISOString()
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(filePath, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}
`, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      try { fs.chmodSync(filePath, 0o600); } catch {}
      activeOpenAiTunnelLeasePath = filePath;
      return filePath;
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
      let existing;
      try {
        existing = readJsonFile(filePath);
      } catch {
        const ageMs = (() => { try { return Date.now() - fs.statSync(filePath).mtimeMs; } catch { return 0; } })();
        if (ageMs > 30_000) { fs.rmSync(filePath, { force: true }); continue; }
        throw new Error(`OpenAI tunnel ${tunnelId} lease is currently being acquired by another CodexPro launcher. Retry after that launch finishes.`);
      }
      const existingPid = Number(existing?.pid);
      const ownerRoot = typeof existing?.root === 'string' && existing.root ? existing.root : '';
      const existingAlive = runtimeProcessAlive(existingPid);
      const livePidStartKey = existingAlive ? processStartIdentity(existingPid) : null;
      let matchingRuntime = false;
      if (ownerRoot && existingAlive) {
        try {
          const runtime = readJsonFile(runtimeStatusPathForRoot(ownerRoot));
          const runtimeIdentityMatches = typeof runtime?.pidStartKey !== 'string' ||
            !livePidStartKey || livePidStartKey === runtime.pidStartKey;
          matchingRuntime = Number(runtime?.pid) === existingPid &&
            runtimeIdentityMatches &&
            runtime?.tunnel === 'openai' && runtime?.endpoint === tunnelId;
        } catch {}
      }
      const createdMs = Date.parse(String(existing?.createdAt ?? ''));
      const leaseIdentityMatches = typeof existing?.pidStartKey !== 'string' ||
        !livePidStartKey || livePidStartKey === existing.pidStartKey;
      const recentlyAcquired = existingAlive && leaseIdentityMatches && Number.isFinite(createdMs) && Date.now() - createdMs < 300_000;
      if (matchingRuntime || recentlyAcquired) {
        const ownerLabel = ownerRoot || 'another workspace';
        const ownerPort = existing?.port ? ` on local port ${existing.port}` : '';
        throw new Error(`OpenAI tunnel ${tunnelId} is already active in CodexPro launcher PID ${existingPid} for ${ownerLabel}${ownerPort}. One OpenAI tunnel ID can serve only one local CodexPro runtime at a time. Use that runtime with additional allowed roots, or create a separate OpenAI tunnel ID for another simultaneous runtime.`);
      }
      fs.rmSync(filePath, { force: true });
    }
  }
  throw new Error(`Could not acquire the OpenAI tunnel lease for ${tunnelId}. Retry after the other CodexPro launcher exits.`);
}

function userProbePreference() {
  try {
    return readSettingsJson(path.join(codexProHome(), 'user-preferences.json'))?.localServiceProbeEnabled === true;
  } catch {
    return false; // An invalid preference file must never enable an opt-in capability.
  }
}

function userDefaultProfile() {
  return userProbePreference() ? { localServiceProbeEnabled: true } : {};
}

function saveUserPreference(field, enabled) {
  const home = codexProHome();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const filePath = path.join(home, 'user-preferences.json');
  updateSettingsJson(filePath, existing => ({ ...existing, [field]: enabled }));
}

function profileDir() {
  return path.join(codexProHome(), 'profiles');
}

function profileIdForRoot(root) {
  return createHash('sha256').update(root).digest('hex').slice(0, 24);
}

function profilePathForRoot(root) {
  return path.join(profileDir(), `${profileIdForRoot(root)}.json`);
}

function runtimeDir() {
  return path.join(codexProHome(), 'runtime');
}

function runtimeStatusPathForRoot(root) {
  return path.join(runtimeDir(), `${profileIdForRoot(root)}.json`);
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return {};
    throw error;
  }
}

function loadWorkspaceProfile(root) {
  const inherited = userDefaultProfile();
  const profilePath = profilePathForRoot(root);
  const profile = readSettingsJson(profilePath);
  if (!profile) return inherited;
  if (profile.root && profile.root !== root) throw new Error('Saved settings workspace identity mismatch. Review local settings.');
  if (profile.accessProfile !== undefined) {
    validateChoice('saved access-profile', profile.accessProfile, ['safe', 'full', 'unrestricted']);
    if (profile.root !== root) throw new Error('Saved access preference requires an exact workspace identity.');
  }
  if (profile.allowedRoots !== undefined && (!Array.isArray(profile.allowedRoots) || profile.allowedRoots.some(scope=>typeof scope !== 'string' || !path.isAbsolute(scope)))) throw new Error('Invalid saved project roots. Review local settings.');
  if (profile.hostScopeRoots !== undefined && (!Array.isArray(profile.hostScopeRoots) || profile.hostScopeRoots.some(scope=>typeof scope !== 'string' || !path.isAbsolute(scope)))) throw new Error('Invalid saved host scope roots. Review local settings.');
  return { ...inherited, ...profile, profilePath };
}

function listWorkspaceProfiles() {
  const dir = profileDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      const profilePath = path.join(dir, name);
      const profile = readSettingsJson(profilePath);
      if (!profile || typeof profile !== 'object' || Array.isArray(profile) || !profile.root) return null;
      return { ...profile, profilePath };
    })
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function deleteWorkspaceProfile(root, expected = loadWorkspaceProfile(root)) {
  const filePath = profilePathForRoot(root);
  let removed = false;
  updateSettingsJson(filePath, current => {
    if (JSON.stringify(loadWorkspaceProfile(root)) !== JSON.stringify(expected)) throw new SettingsConflictError();
    if (!current) return undefined;
    removed = true;
    return null;
  });
  return removed;
}

function saveWorkspaceProfile(root, profile, expected = loadWorkspaceProfile(root)) {
  const filePath = profilePathForRoot(root);
  updateSettingsJson(filePath, () => {
    const existing = loadWorkspaceProfile(root);
    if (JSON.stringify(existing) !== JSON.stringify(expected)) throw new SettingsConflictError();
    return {
      ...userDefaultProfile(),
      ...(existing.accessProfile ? { accessProfile: existing.accessProfile } : {}),
      ...(existing.hostScopeRoots !== undefined ? { hostScopeRoots: existing.hostScopeRoots } : {}),
      ...profile,
      version: 1, root, updatedAt: new Date().toISOString()
    };
  });
  return filePath;
}

function saveRuntimeConnection(root, details, options = {}) {
  const filePath = runtimeStatusPathForRoot(root);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const payload = {
    version: 1,
    root,
    pid: process.pid,
    pidStartKey: processStartIdentity(process.pid),
    runtimePid: options.runtimePid ?? null,
    runtimePidStartKey: options.runtimePid ? processStartIdentity(options.runtimePid) : null,
    updatedAt: new Date().toISOString(),
    endpoint: details.endpoint,
    localBase: options.localBase ?? '',
    localStatusUrl: details.localStatusUrl ? details.localStatusUrl.replace(/codexpro_token=[^&]+/, 'codexpro_token=<redacted>') : '',
    tunnel: options.tunnel ?? '',
    mode: options.mode ?? '',
    accessProfile: options.accessProfile ?? (options.bash === 'full' ? 'legacy-full' : 'safe'),
    bash: options.bash ?? '',
    bashTranscript: options.bashTranscript ?? '',
    codexSessions: options.codexSessions ?? '',
    bashSession: options.bashSession ?? '',
    requireBashSession: Boolean(options.requireBashSession),
    write: options.write ?? '',
    toolMode: options.toolMode ?? '',
    toolCards: Boolean(options.toolCards),
    runtimeGenerationId: options.runtimeGenerationId ?? '',
    transportState: options.transportState ?? 'ready',
    analysisEnabled: Boolean(options.analysisEnabled),
    artifactExportEnabled: Boolean(options.artifactExportEnabled),
    localServiceProbeEnabled: Boolean(options.localServiceProbeEnabled),
    goalsEnabled: Boolean(options.goalsEnabled),
    codeGraphEnabled: Boolean(options.codeGraphEnabled),
    lspEnabled: Boolean(options.lspEnabled),
    allowGitPush: Boolean(options.allowGitPush),
    inheritEnv: Boolean(options.inheritEnv),
    openAiHealthRoot: ownedOpenAiHealthRoot(options.openAiHealthRoot)
  };
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
  return filePath;
}

function updateRuntimeTransportState(root, runtimeGenerationId, transportState) {
  if (!['ready', 'unavailable', 'unknown'].includes(transportState)) return false;
  try {
    const filePath = runtimeStatusPathForRoot(root);
    const runtime = readJsonFile(filePath);
    if (runtime?.pid !== process.pid || runtime?.runtimeGenerationId !== runtimeGenerationId) return false;
    const payload = { ...runtime, updatedAt: new Date().toISOString(), transportState };
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    try { fs.chmodSync(filePath, 0o600); } catch {}
    return true;
  } catch {
    return false;
  }
}

function updateRuntimeOpenAiHealthRoot(root, runtimeGenerationId, healthRoot) {
  const ownedRoot = ownedOpenAiHealthRoot(healthRoot);
  if (!ownedRoot) return false;
  try {
    const filePath = runtimeStatusPathForRoot(root);
    const runtime = readJsonFile(filePath);
    if (runtime?.pid !== process.pid || runtime?.runtimeGenerationId !== runtimeGenerationId) return false;
    const payload = { ...runtime, updatedAt: new Date().toISOString(), openAiHealthRoot: ownedRoot };
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    try { fs.chmodSync(filePath, 0o600); } catch {}
    return true;
  } catch {
    return false;
  }
}

function clearRuntimeConnection(root) {
  try {
    const filePath = runtimeStatusPathForRoot(root);
    const runtime = readJsonFile(filePath);
    if (runtime?.pid === process.pid) fs.rmSync(filePath, { force: true });
  } catch {}
}

function canonicalRoot(root) {
  try { return fs.realpathSync.native(root); } catch { return path.resolve(root); }
}

function ownedOpenAiHealthRoot(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const resolved = path.resolve(value);
  const tempRoot = path.resolve(os.tmpdir());
  const parent = path.dirname(resolved);
  const sameTempRoot = process.platform === 'win32' ? parent.toLowerCase() === tempRoot.toLowerCase() : parent === tempRoot;
  if (!sameTempRoot) return '';
  if (!path.basename(resolved).startsWith('codexpro-openai-tunnel-')) return '';
  try {
    const stat = fs.lstatSync(resolved);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return '';
  } catch (error) {
    if (error?.code !== 'ENOENT') return '';
  }
  return resolved;
}

function removeOwnedOpenAiHealthRoot(value) {
  const ownedRoot = ownedOpenAiHealthRoot(value);
  if (!ownedRoot) return false;
  try {
    fs.rmSync(ownedRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    return true;
  } catch {
    return false;
  }
}

function runtimeStatusForRoot(root) {
  const selectedRoot = canonicalRoot(root);
  const filePath = runtimeStatusPathForRoot(selectedRoot);
  const base = {
    state: 'stopped',
    root: selectedRoot,
    launcher_pid: null,
    runtime_pid: null,
    transport: 'unknown',
    tunnel: '',
    local_port: null,
    port_release: 'unknown',
    generation_id: null,
    access_profile: null,
    package_version: packageVersion(),
    build_revision: buildIdentity().revision,
    build_channel: buildIdentity().channel,
    reason: ''
  };
  if (!fs.existsSync(filePath)) return base;
  let runtime;
  try { runtime = readJsonFile(filePath); }
  catch { return { ...base, state: 'stale', reason: 'runtime record is malformed' }; }
  if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime)) return { ...base, state: 'stale', reason: 'runtime record is malformed' };
  if (runtime.root && canonicalRoot(runtime.root) !== selectedRoot) return { ...base, state: 'stale', reason: 'runtime record belongs to another workspace' };
  const launcherPid = Number(runtime.pid);
  const runtimePid = runtime.runtimePid === null || runtime.runtimePid === undefined ? null : Number(runtime.runtimePid);
  const launcherAlive = runtimeProcessAlive(launcherPid);
  const runtimeAlive = runtimePid ? runtimeProcessAlive(runtimePid) : true;
  const launcherIdentity = runtime.pidStartKey ? processStartIdentity(launcherPid) : null;
  const runtimeIdentity = runtimePid && runtime.runtimePidStartKey ? processStartIdentity(runtimePid) : null;
  const identityMismatch = Boolean(runtime.pidStartKey && (!launcherIdentity || launcherIdentity !== runtime.pidStartKey));
  const runtimeIdentityMismatch = Boolean(runtime.runtimePidStartKey && (!runtimeIdentity || runtimeIdentity !== runtime.runtimePidStartKey));
  const transport = ['ready', 'unavailable', 'unknown'].includes(runtime.transportState) ? runtime.transportState : 'unknown';
  let state = 'running';
  let reason = '';
  if (!Number.isInteger(launcherPid) || launcherPid <= 0 || !launcherAlive) { state = 'stale'; reason = 'recorded launcher is not alive'; }
  else if (identityMismatch || runtimeIdentityMismatch) { state = 'stale'; reason = 'recorded process identity no longer matches'; }
  else if (!runtimeAlive) { state = 'degraded'; reason = 'launcher is alive but the recorded MCP server is not'; }
  else if (transport !== 'ready') { state = 'degraded'; reason = transport === 'unavailable' ? 'transport is unavailable' : 'transport readiness is unknown'; }
  else if (!runtime.pidStartKey) { state = 'degraded'; reason = 'legacy runtime record has no start identity'; }
  return {
    ...base,
    state,
    launcher_pid: Number.isInteger(launcherPid) && launcherPid > 0 ? launcherPid : null,
    runtime_pid: Number.isInteger(runtimePid) && runtimePid > 0 ? runtimePid : null,
    transport,
    tunnel: typeof runtime.tunnel === 'string' ? runtime.tunnel : '',
    local_port: (() => { try { return new URL(String(runtime.localBase || '')).port ? Number(new URL(String(runtime.localBase)).port) : null; } catch { return null; } })(),
    generation_id: typeof runtime.runtimeGenerationId === 'string' && /^[A-Za-z0-9._:-]{1,160}$/.test(runtime.runtimeGenerationId) ? runtime.runtimeGenerationId : null,
    access_profile: state === 'running' ? (['safe','full','unrestricted','legacy-full'].includes(runtime.accessProfile) ? runtime.accessProfile : runtime.bash === 'full' ? 'legacy-full' : ['safe','off'].includes(runtime.bash) ? 'safe' : null) : null,
    reason
  };
}

function printRuntimeStatus(status, json = false) {
  if (json) {
    const { root: _root, ...publicStatus } = status;
    console.log(JSON.stringify(publicStatus, null, 2));
    return;
  }
  printBox('CodexPro runtime status', [
    labelValue('State', status.state),
    labelValue('Package', `${status.package_version}${status.build_channel !== 'unknown' ? ` (${status.build_channel})` : ''}`),
    labelValue('Revision', status.build_revision || 'unknown'),
    labelValue('Workspace', status.root),
    labelValue('Launcher PID', status.launcher_pid ?? 'none'),
    labelValue('Runtime PID', status.runtime_pid ?? 'none'),
    labelValue('Access profile', status.access_profile ?? 'unknown'),
    labelValue('Transport', status.transport),
    labelValue('Tunnel', status.tunnel || 'none'),
    labelValue('Local port', status.local_port ?? 'unknown'),
    ...(status.port_release && status.port_release !== 'unknown' ? [labelValue('Port after stop', status.port_release)] : []),
    ...(status.reason ? [labelValue('Reason', status.reason)] : [])
  ]);
}

async function runStatus(argv) {
  const args = parseArgs(argv);
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  printRuntimeStatus(runtimeStatusForRoot(root), Boolean(args.json));
}

function waitForRecordedProcessExit(pid, timeoutMs = 3000) {
  const started = Date.now();
  while (runtimeProcessAlive(pid) && Date.now() - started < timeoutMs) {
    const wait = spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 50)'], { stdio: 'ignore', windowsHide: true, timeout: 200 });
    if (wait.error) break;
  }
  return !runtimeProcessAlive(pid);
}

function runtimePortTarget(localBase) {
  try {
    const url = new URL(String(localBase || ''));
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!url.port || !['localhost', '127.0.0.1', '::1'].includes(host)) return null;
    return { host: host === 'localhost' ? '127.0.0.1' : host, port: Number(url.port), family: host.includes(':') ? 6 : 4 };
  } catch { return null; }
}

function probeRuntimePort(target) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({ host: target.host, port: target.port, family: target.family });
    const finish = (state) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(state);
    };
    socket.once('connect', () => finish('occupied'));
    socket.once('error', (error) => finish(error?.code === 'ECONNREFUSED' ? 'released' : 'unknown'));
    socket.setTimeout(500, () => finish('unknown'));
  });
}

async function waitForRuntimePortRelease(localBase, timeoutMs = 3000) {
  const target = runtimePortTarget(localBase);
  if (!target) return 'unknown';
  const deadline = Date.now() + timeoutMs;
  let last = 'unknown';
  while (Date.now() < deadline) {
    last = await probeRuntimePort(target);
    if (last === 'released' || last === 'occupied') return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return last;
}

async function runStop(argv) {
  const args = parseArgs(argv);
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const filePath = runtimeStatusPathForRoot(root);
  let runtime;
  try { runtime = readJsonFile(filePath); } catch { throw new Error('Refusing to stop: runtime record is malformed.'); }
  const status = runtimeStatusForRoot(root);
  if (!['running', 'degraded'].includes(status.state)) throw new Error(`Refusing to stop: ${status.state} runtime cannot be proven owned (${status.reason || 'no active owned runtime'}).`);
  const launcherPid = Number(runtime?.pid);
  if (!runtime?.pidStartKey || processStartIdentity(launcherPid) !== runtime.pidStartKey) throw new Error('Refusing to stop: launcher process identity could not be verified.');
  const runtimePid = runtime.runtimePid ? Number(runtime.runtimePid) : null;
  if (runtimePid && runtimeProcessAlive(runtimePid) && (!runtime.runtimePidStartKey || processStartIdentity(runtimePid) !== runtime.runtimePidStartKey)) throw new Error('Refusing to stop: server process identity could not be verified.');
  try { process.kill(launcherPid, 'SIGTERM'); } catch (error) { if (error?.code !== 'ESRCH') throw new Error(`Graceful runtime stop failed: ${error.message}`); }
  let stopped = waitForRecordedProcessExit(launcherPid);
  if (!stopped && process.platform === 'win32') {
    const result = spawnSync('taskkill.exe', ['/PID', String(launcherPid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    if (result.status !== 0 && runtimeProcessAlive(launcherPid)) throw new Error('Refusing to stop: exact owned process tree did not terminate.');
    stopped = waitForRecordedProcessExit(launcherPid, 3000);
  }
  // On Windows the launcher may exit before its owned MCP server finishes teardown.
  // Wait boundedly for that child; never signal a PID whose ownership may have changed.
  if (!stopped || (runtimePid && !waitForRecordedProcessExit(runtimePid, 5000))) throw new Error('Refusing to clean runtime state: an owned process is still alive.');
  if (runtime.tunnel === 'openai' && runtime.openAiHealthRoot) {
    const healthRoot = ownedOpenAiHealthRoot(runtime.openAiHealthRoot);
    if (!healthRoot) statusLine('warn', 'Skipped invalid OpenAI tunnel health scratch path from runtime state.');
    else if (!removeOwnedOpenAiHealthRoot(healthRoot)) statusLine('warn', 'Could not remove the owned OpenAI tunnel health scratch directory after stop.');
  }
  const portRelease = await waitForRuntimePortRelease(runtime.localBase);
  const current = readJsonFile(filePath);
  if (Number(current?.pid) === launcherPid && current?.pidStartKey === runtime.pidStartKey) fs.rmSync(filePath, { force: true });
  if (runtime.tunnel === 'openai' && typeof runtime.endpoint === 'string') {
    const leasePath = openAiTunnelLeasePath(runtime.endpoint);
    try {
      const lease = readJsonFile(leasePath);
      if (Number(lease?.pid) === launcherPid && canonicalRoot(lease?.root || '') === canonicalRoot(root)) fs.rmSync(leasePath, { force: true });
    } catch {}
  }
  printRuntimeStatus({ ...status, state: 'stopped', launcher_pid: null, runtime_pid: null, port_release: portRelease, reason: portRelease === 'occupied' ? 'owned runtime stopped; local port remains occupied by another process' : portRelease === 'released' ? 'owned runtime stopped; local port released' : 'owned runtime stopped; local port release could not be verified' }, Boolean(args.json));
}

function sanitizedProfile(profile) {
  if (!profile || !Object.keys(profile).length) return {};
  const { token, cloudflareToken, ...rest } = profile;
  return {
    ...rest,
    ...(token ? { token: '<saved>' } : {}),
    ...(cloudflareToken ? { cloudflareToken: '<saved>' } : {})
  };
}

function reusableProfilePayload(profile, overrides = {}, destination = {}) {
  const {
    version,
    root,
    updatedAt,
    profilePath,
    allowedRoots,
    accessProfile: _accessProfile,
    hostScopeRoots: _hostScopeRoots,
    syncCallDeadlineMode: _obsoleteMode,
    syncCallDeadlineMs: _obsoleteMs,
    ...rest
  } = profile || {};
  // Do not turn a reviewed workspace preference into a legacy Full Bash grant.
  if (_accessProfile !== undefined && rest.bash === 'full') {
    delete rest.bash;
    if (destination.bash !== undefined) rest.bash = destination.bash;
  }
  return {
    ...rest,
    ...overrides,
    ...(destination.allowedRoots?.length ? { allowedRoots: destination.allowedRoots } : {})
  };
}

function optionValue(args, profile, field, envNames = [], fallback = undefined) {
  if (args[field] !== undefined) return args[field];
  for (const envName of envNames) {
    if (process.env[envName] !== undefined && process.env[envName] !== '') return process.env[envName];
  }
  if (profile?.[field] !== undefined && profile[field] !== '') return profile[field];
  return fallback;
}

function boolFromValue(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'y', 'on'].includes(String(value).toLowerCase());
}

function optionBool(args, profile, field, envNames = [], fallback = false) {
  if (args[field] !== undefined) return boolFromValue(args[field], fallback);
  for (const envName of envNames) {
    if (process.env[envName] !== undefined && process.env[envName] !== '') return boolFromValue(process.env[envName], fallback);
  }
  if (profile?.[field] !== undefined && profile[field] !== '') return boolFromValue(profile[field], fallback);
  return fallback;
}

function jsonArgsEnv(value) {
  if (Array.isArray(value)) return JSON.stringify(value.map(String));
  const raw = String(value ?? '').trim();
  if (!raw) return '[]';
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return JSON.stringify(parsed.map(String));
  } catch {}
  return JSON.stringify(raw.split(/\s+/));
}

function hasToolCardsInput(args, profile = {}) {
  return args.toolCards !== undefined || profile.toolCards !== undefined || (process.env.CODEXPRO_TOOL_CARDS !== undefined && process.env.CODEXPRO_TOOL_CARDS !== '');
}

function toolCardsProfileEntry(args, profile = {}) {
  const hasInput = hasToolCardsInput(args, profile);
  return hasInput ? { toolCards: optionBool(args, profile, 'toolCards', ['CODEXPRO_TOOL_CARDS'], true) } : {};
}

function toolCardsCliArgs(args, profile = {}) {
  if (!hasToolCardsInput(args, profile)) return [];
  return ['--tool-cards', optionBool(args, profile, 'toolCards', ['CODEXPRO_TOOL_CARDS'], true) ? 'on' : 'off'];
}

function capabilityProfileEntries(args, profile = {}) {
  const specs = [
    ['analysisEnabled', ['CODEXPRO_ANALYSIS'], true],
    ['artifactExportEnabled', ['CODEXPRO_ARTIFACT_EXPORT'], false],
    ['localServiceProbeEnabled', ['CODEXPRO_LOCAL_SERVICE_PROBE'], false],
    ['goalsEnabled', ['CODEXPRO_GOALS'], false],
    ['codeGraphEnabled', ['CODEXPRO_CODEGRAPH'], false],
    ['lspEnabled', ['CODEXPRO_LSP'], false],
    ['allowGitPush', ['CODEXPRO_ALLOW_GIT_PUSH'], false],
    ['inheritEnv', ['CODEXPRO_INHERIT_ENV'], false]
  ];
  const result = {};
  for (const [field, envNames, fallback] of specs) {
    const hasInput = args[field] !== undefined || profile[field] !== undefined || envNames.some((name) => process.env[name] !== undefined && process.env[name] !== '');
    if (hasInput) result[field] = optionBool(args, profile, field, envNames, fallback);
  }
  return result;
}

function validateBashSession(value) {
  if (!value) return '';
  const trimmed = String(value).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(trimmed)) {
    throw new Error('--bash-session must be 1-64 characters using letters, numbers, dot, underscore, or dash, and must start with a letter or number.');
  }
  return trimmed;
}

function bashSessionOptions(args, profile = {}) {
  const bashSession = validateBashSession(optionValue(args, profile, 'bashSession', ['CODEXPRO_BASH_SESSION_ID'], ''));
  const requireBashSession = optionBool(args, profile, 'requireBashSession', ['CODEXPRO_REQUIRE_BASH_SESSION'], false);
  if (requireBashSession && !bashSession) {
    throw new Error('--require-bash-session requires --bash-session <id>.');
  }
  return { bashSession, requireBashSession };
}

function bashTranscriptOption(args, profile = {}) {
  const value = optionValue(args, profile, 'bashTranscript', ['CODEXPRO_BASH_TRANSCRIPT'], 'auto');
  if (value === 'auto' || value === 'compact' || value === 'full') return value;
  throw new Error('--bash-transcript must be auto, compact, or full.');
}

function bashRuntimeOption(args, profile = {}) {
  const value = optionValue(args, profile, 'bashRuntime', ['CODEXPRO_BASH_RUNTIME'], 'auto');
  if (value === 'auto' || value === 'native-bash' || value === 'wsl') return value;
  throw new Error('--bash-runtime must be auto, native-bash, or wsl.');
}

function bashExecutableOption(args, profile = {}) {
  return String(optionValue(args, profile, 'bashExecutable', ['CODEXPRO_BASH_EXECUTABLE'], '') || '').trim();
}

function gitExecutableOption(args, profile = {}) {
  return String(optionValue(args, profile, 'gitExecutable', ['CODEXPRO_GIT_EXECUTABLE'], '') || '').trim();
}

function codexSessionsOption(args, profile = {}) {
  const value = optionValue(args, profile, 'codexSessions', ['CODEXPRO_CODEX_SESSIONS'], 'off');
  if (value === 'off' || value === 'metadata' || value === 'read') return value;
  throw new Error('--codex-sessions must be off, metadata, or read.');
}

function stableToken(existing = '') {
  return existing || randomBytes(24).toString('hex');
}

function cloudflaredBinName() {
  return process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
}

function localCloudflaredPath() {
  return path.join(codexProHome(), 'bin', cloudflaredBinName());
}

function findFileByName(root, fileName) {
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isFile() && entry.name === fileName) return fullPath;
    if (entry.isDirectory()) {
      const found = findFileByName(fullPath, fileName);
      if (found) return found;
    }
  }
  return '';
}

async function downloadFile(url, destination, asset) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'codexpro-launcher' }
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`);
  }
  const buffer = await readCloudflaredAssetResponse(response, asset);
  verifyCloudflaredAsset(asset, buffer);
  fs.writeFileSync(destination, buffer, { mode: 0o755 });
}

function verifyCloudflared(binaryPath) {
  const result = spawnSyncPortable(binaryPath, ['--version'], {
    stdio: 'ignore',
    timeout: 15000
  });
  if (result.status !== 0) {
    throw new Error(`Downloaded cloudflared, but ${binaryPath} --version failed.`);
  }
}

async function installCloudflaredLocal() {
  const asset = cloudflaredReleaseAsset();
  const installPath = localCloudflaredPath();
  const binDir = path.dirname(installPath);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codexpro-cloudflared-'));
  const url = cloudflaredReleaseUrl(asset);

  fs.mkdirSync(binDir, { recursive: true, mode: 0o700 });
  console.error(`[codexpro] Installing cloudflared locally: ${installPath}`);
  console.error(`[codexpro] Downloading verified Cloudflare release ${CLOUDFLARED_VERSION}: ${asset.file}`);

  try {
    if (asset.archive) {
      const archivePath = path.join(tmpRoot, asset.file);
      const extractDir = path.join(tmpRoot, 'extract');
      fs.mkdirSync(extractDir, { recursive: true });
      await downloadFile(url, archivePath, asset);
      const tar = spawnSync('tar', ['-xzf', archivePath, '-C', extractDir], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false
      });
      if (tar.status !== 0) {
        throw new Error(`Failed to extract ${asset.file}: ${tar.stderr || tar.stdout || `exit ${tar.status}`}`);
      }
      const extracted = findFileByName(extractDir, 'cloudflared');
      if (!extracted) throw new Error(`Could not find cloudflared inside ${asset.file}`);
      fs.copyFileSync(extracted, installPath);
    } else {
      const tmpBinary = path.join(tmpRoot, cloudflaredBinName());
      await downloadFile(url, tmpBinary, asset);
      fs.copyFileSync(tmpBinary, installPath);
    }

    if (process.platform !== 'win32') fs.chmodSync(installPath, 0o755);
    verifyCloudflared(installPath);
    console.error('[codexpro] cloudflared installed successfully.');
    return installPath;
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function resolveCloudflared(args) {
  const explicit = args.cloudflared ?? process.env.CLOUDFLARED_BIN ?? '';
  if (explicit) {
    const resolved = isPathLike(explicit) ? resolveExecutablePath(explicit) : explicit;
    if (commandAvailable(resolved)) {
      verifyCloudflared(resolved);
      return resolved;
    }
    throw new Error(`cloudflared was not found at ${explicit}. Remove --cloudflared, install it, or pass a valid path.`);
  }

  if (!args.installCloudflared && commandExists('cloudflared')) {
    try {
      verifyCloudflared('cloudflared');
      return 'cloudflared';
    } catch (error) {
      console.error(`[codexpro] cloudflared in PATH failed --version; trying local install. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const localPath = localCloudflaredPath();
  if (!args.installCloudflared && executableFileExists(localPath)) {
    try {
      verifyCloudflared(localPath);
      return localPath;
    } catch (error) {
      if (args.noInstallCloudflared) return localPath;
      console.error(`[codexpro] Existing ${localPath} failed --version; reinstalling. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (args.noInstallCloudflared) return '';
  return installCloudflaredLocal();
}

function verifyNgrok(binaryPath) {
  const result = spawnSyncPortable(binaryPath, ['version'], {
    stdio: 'ignore',
    timeout: 15000
  });
  if (result.status !== 0) {
    throw new Error(`ngrok was found, but ${binaryPath} version failed. Run ngrok version to inspect it.`);
  }
}

function resolveNgrok(args) {
  const explicit = args.ngrok ?? process.env.NGROK_BIN ?? '';
  if (explicit) {
    const resolved = isPathLike(explicit) ? resolveExecutablePath(explicit) : explicit;
    if (commandAvailable(resolved)) {
      verifyNgrok(resolved);
      return resolved;
    }
    throw new Error(`ngrok was not found at ${explicit}. Install ngrok, add it to PATH, or pass --ngrok <path>.`);
  }

  if (commandExists('ngrok')) {
    verifyNgrok('ngrok');
    return 'ngrok';
  }

  throw new Error('ngrok was not found on PATH. Install it with Homebrew, winget, apt, or from https://ngrok.com/download, then run ngrok config add-authtoken <token>.');
}

function verifyTailscale(binaryPath) {
  const result = spawnSyncPortable(binaryPath, ['version'], {
    stdio: 'ignore',
    timeout: 15000
  });
  if (result.status !== 0) {
    throw new Error(`tailscale was found, but ${binaryPath} version failed. Run tailscale version to inspect it.`);
  }
}

function resolveTailscale(args) {
  const explicit = args.tailscale ?? process.env.TAILSCALE_BIN ?? '';
  if (explicit) {
    const resolved = isPathLike(explicit) ? resolveExecutablePath(explicit) : explicit;
    if (commandAvailable(resolved)) {
      verifyTailscale(resolved);
      return resolved;
    }
    throw new Error(`tailscale was not found at ${explicit}. Install Tailscale, add it to PATH, or pass --tailscale <path>.`);
  }

  if (commandExists('tailscale')) {
    verifyTailscale('tailscale');
    return 'tailscale';
  }

  throw new Error('tailscale was not found on PATH. Install Tailscale and enable Funnel, then run codexpro tailscale --hostname your-device.your-tailnet.ts.net.');
}

const OPENAI_TUNNEL_ID_RE = /^tunnel_[0-9a-f]{32}$/;

function validateOpenAiTunnelId(value) {
  const tunnelId = String(value ?? '').trim();
  if (!OPENAI_TUNNEL_ID_RE.test(tunnelId)) {
    throw new Error('--openai-tunnel-id must match tunnel_<32 lowercase hexadecimal characters>.');
  }
  return tunnelId;
}

function verifyTunnelClient(binaryPath) {
  const result = spawnSyncPortable(binaryPath, ['--version'], {
    stdio: 'ignore',
    timeout: 15000
  });
  if (result.status !== 0) {
    throw new Error(`OpenAI tunnel-client was found, but ${binaryPath} --version failed.`);
  }
}

function tunnelClientCandidates() {
  const candidates = ['tunnel-client'];
  candidates.push(path.join(codexProHome(), 'bin', process.platform === 'win32' ? 'tunnel-client.exe' : 'tunnel-client'));
  return candidates;
}

function resolveTunnelClient(args = {}) {
  const explicit = args.tunnelClient ?? process.env.TUNNEL_CLIENT_BIN ?? '';
  const candidates = explicit ? [explicit] : tunnelClientCandidates();
  for (const candidate of candidates) {
    const resolved = isPathLike(candidate) ? resolveExecutablePath(candidate) : candidate;
    if (!commandAvailable(resolved)) continue;
    verifyTunnelClient(resolved);
    return resolved;
  }
  const requested = explicit ? ` at ${explicit}` : '';
  throw new Error(`OpenAI tunnel-client was not found${requested}. Install the official OpenAI tunnel-client, add it to PATH, or pass --tunnel-client <path>.`);
}

function openAiRuntimeKeySource(env = process.env) {
  return resolveOpenAiRuntimeKey(codexProHome(), env);
}


function ngrokConfigPath(root, args, profile = {}) {
  const fallbackConfig = profile.tunnel === 'openai' ? profile.ngrokFallbackConfig ?? '' : '';
  const configPath = optionValue(args, profile, 'ngrokConfig', ['NGROK_CONFIG', 'CODEXPRO_NGROK_CONFIG'], fallbackConfig);
  return resolveConfigPath(root, configPath);
}

function runHelperScript(scriptName, args) {
  const scriptPath = path.join(projectRoot, 'scripts', scriptName);
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: projectRoot,
    env: { ...process.env, CODEXPRO_CALLER_CWD: process.cwd() },
    stdio: 'inherit'
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(url, token, timeoutMs = 15000) {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (res.ok) return await res.json();
      lastError = `${res.status} ${await res.text()}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}. Last error: ${lastError}`);
}

function portInUseHelp(host, port) {
  return [
    `Local port ${port} is already in use on ${host}.`,
    '',
    'If you want two repositories running at the same time, each one needs its own local port.',
    '',
    'Example:',
    '  repo A: codexpro setup  -> port 8787 -> hostname A',
    '  repo B: codexpro setup  -> port 8788 -> hostname B',
    '',
    'For quick tunnels you can also start the second repo with:',
    '  codexpro start --port 8788',
    '',
    'Stable public hostnames also cannot be shared by two running repositories at once.'
  ].join('\n');
}

function normalizePort(port) {
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || numericPort <= 0 || numericPort > 65535) {
    throw new Error(`Invalid port: ${port}`);
  }
  return String(numericPort);
}

async function assertPortAvailable(host, port) {
  const numericPort = Number(normalizePort(port));
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EADDRINUSE') {
        reject(new Error(portInUseHelp(host, port)));
        return;
      }
      reject(error);
    });
    server.once('listening', () => {
      server.close(() => resolve());
    });
    server.listen(numericPort, host);
  });
}

const spawnedChildren = new Set();

function spawnLogged(name, command, args, options = {}) {
  const { verbose = false, ...spawnOptions } = options;
  const invocation = processInvocation(command, args);
  const child = spawn(invocation.command, invocation.args, {
    ...spawnOptions,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsVerbatimArguments: invocation.windowsVerbatimArguments
  });
  child.codexproKillTree = Boolean(invocation.killTree);
  const logLines = [];
  const record = (stream, chunk) => {
    const text = redactForLog(String(chunk));
    logLines.push(...text.split(/\r?\n/).filter(Boolean).map((line) => `[${name}] ${line}`));
    while (logLines.length > 120) logLines.shift();
    if (verbose) stream.write(`[${name}] ${text}`);
  };
  child.codexproLogTail = () => logLines.join('\n');
  spawnedChildren.add(child);
  child.stdout.on('data', (chunk) => record(process.stdout, chunk));
  child.stderr.on('data', (chunk) => record(process.stderr, chunk));
  child.on('exit', (code, signal) => {
    spawnedChildren.delete(child);
    if (verbose) console.error(`[${name}] exited code=${code} signal=${signal}`);
  });
  return child;
}

function waitForCloudflareUrl(child, timeoutMs = 45000) {
  const re = /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/g;
  let buffer = '';
  const isQuickTunnelUrl = (value) => {
    try {
      return new URL(value).hostname !== 'api.trycloudflare.com';
    } catch {
      return false;
    }
  };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for cloudflared public URL.')), timeoutMs);
    timer.unref();
    const onData = (chunk) => {
      const text = String(chunk);
      buffer += text;
      const match = buffer.match(re);
      const tunnelUrl = match?.find(isQuickTunnelUrl);
      if (tunnelUrl) {
        clearTimeout(timer);
        resolve(tunnelUrl);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`cloudflared exited before a URL was found, code=${code}`));
    });
  });
}

function waitForTunnelStartup(child, label, timeoutMs = 1000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      child.off('exit', onExit);
      child.off('error', onError);
    };
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const outputTail = () => {
      const tail = typeof child.codexproLogTail === 'function' ? child.codexproLogTail() : '';
      return tail ? `\n\nRecent ${label} output:\n${tail}` : '';
    };
    const onExit = (code, signal) => {
      settle(reject, new Error(`${label} exited before startup completed, code=${code} signal=${signal}${outputTail()}`));
    };
    const onError = (error) => {
      settle(reject, new Error(`${label} failed before startup completed: ${error instanceof Error ? error.message : String(error)}${outputTail()}`));
    };
    timer = setTimeout(() => settle(resolve), timeoutMs);
    timer.unref();
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

async function waitForOpenAiTunnelReady(healthUrlFile, child, timeoutMs = 30000) {
  const started = Date.now();
  let lastError = 'health URL file not written yet';
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const tail = typeof child.codexproLogTail === 'function' ? child.codexproLogTail() : '';
      throw new Error(`OpenAI tunnel-client exited before it became ready, code=${child.exitCode} signal=${child.signalCode}${tail ? `\n\nRecent tunnel-client output:\n${tail}` : ''}`);
    }
    try {
      const healthBase = fs.readFileSync(healthUrlFile, 'utf8').trim().replace(/\/+$/, '');
      if (healthBase) {
        const parsed = new URL(healthBase);
        if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
          throw new Error(`tunnel-client health URL must be loopback HTTP, got ${healthBase}`);
        }
        const response = await fetch(`${healthBase}/readyz`);
        if (response.ok) return { healthBase, uiUrl: `${healthBase}/ui` };
        lastError = `/readyz returned HTTP ${response.status}`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(100);
  }
  const tail = typeof child.codexproLogTail === 'function' ? child.codexproLogTail() : '';
  throw new Error(`Timed out waiting for OpenAI tunnel-client /readyz: ${lastError}${tail ? `\n\nRecent tunnel-client output:\n${tail}` : ''}`);
}


function openAiTunnelHeartbeatMs() {
  const raw = Number(process.env.CODEXPRO_OPENAI_TUNNEL_HEARTBEAT_MS ?? DEFAULT_OPENAI_TUNNEL_HEARTBEAT_MS);
  if (!Number.isFinite(raw) || raw < 50) return DEFAULT_OPENAI_TUNNEL_HEARTBEAT_MS;
  return Math.min(Math.floor(raw), 300_000);
}

async function probeOpenAiTunnelReady(healthBase, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    const response = await fetch(`${healthBase}/readyz`, { signal: controller.signal });
    if (!response.ok) throw new Error(`/readyz returned HTTP ${response.status}`);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForOpenAiTunnelFailure(child, healthBase, shouldStop) {
  const heartbeatMs = openAiTunnelHeartbeatMs();
  const exitPromise = waitForProcessExit(child).then(({ code, signal }) => ({ type: 'exit', code, signal }));
  let failures = 0;
  while (!shouldStop()) {
    const event = await Promise.race([
      exitPromise,
      sleep(heartbeatMs).then(() => ({ type: 'heartbeat' }))
    ]);
    if (event.type === 'exit') return event;
    try {
      await probeOpenAiTunnelReady(healthBase);
      failures = 0;
    } catch (error) {
      failures += 1;
      if (failures >= OPENAI_TUNNEL_HEARTBEAT_FAILURE_THRESHOLD) {
        return { type: 'heartbeat', error: error instanceof Error ? error.message : String(error) };
      }
    }
  }
  return { type: 'stopped' };
}

async function superviseOpenAiTunnel(initialTunnel, startTunnel, setTransportState, shouldStop) {
  let current = initialTunnel;
  let backoffMs = 1000;
  while (!shouldStop()) {
    const failure = await waitForOpenAiTunnelFailure(current.child, current.healthBase, shouldStop);
    if (failure.type === 'stopped' || shouldStop()) return;
    const reason = failure.type === 'exit'
      ? `process exited code=${failure.code ?? 'null'} signal=${failure.signal ?? 'null'}`
      : `heartbeat failed: ${failure.error}`;
    setTransportState('unavailable');
    statusLine('warn', `OpenAI tunnel unhealthy (${reason}); restarting tunnel-client only`);
    if (current.child.exitCode === null && current.child.signalCode === null) {
      const exited = waitForProcessExit(current.child);
      killProcess(current.child);
      await Promise.race([exited, sleep(5000)]);
    }
    current.cleanupHealth();
    while (!shouldStop()) {
      await sleep(backoffMs);
      if (shouldStop()) return;
      try {
        current = await startTunnel();
        setTransportState('ready');
        statusLine('ok', `OpenAI tunnel-client recovered at ${current.healthBase}/readyz`);
        backoffMs = 1000;
        break;
      } catch (error) {
        statusLine('warn', `OpenAI tunnel recovery failed: ${error instanceof Error ? error.message : String(error)}; retrying`);
        backoffMs = Math.min(backoffMs * 2, OPENAI_TUNNEL_RECOVERY_MAX_BACKOFF_MS);
      }
    }
  }
}

function outboundProxyFromEnv(env = process.env) {
  return env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || env.HTTP_PROXY || env.http_proxy || '';
}

function requestQuickTunnelViaCurl(proxyUrl) {
  const args = ['--silent', '--show-error', '--fail', '--max-time', '30'];
  if (proxyUrl) args.push('--proxy', proxyUrl);
  args.push('-X', 'POST', 'https://api.trycloudflare.com/tunnel');
  const curlCommand = process.platform === 'win32'
    ? commandPaths('curl').find(isWindowsCommandCandidate) || 'curl'
    : 'curl';
  const result = spawnSyncPortable(curlCommand, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (result.status !== 0) {
    throw new Error(redactForLog(`Failed to request Cloudflare quick tunnel via curl: ${result.stderr || result.stdout || `exit ${result.status}`}`));
  }

  let body;
  try {
    body = JSON.parse(result.stdout);
  } catch {
    throw new Error('Cloudflare quick tunnel API returned invalid JSON.');
  }

  const tunnel = body?.result;
  if (!body?.success || !tunnel?.id || !tunnel?.hostname || !tunnel?.account_tag || !tunnel?.secret) {
    const errors = Array.isArray(body?.errors) && body.errors.length ? ` ${JSON.stringify(body.errors)}` : '';
    throw new Error(redactForLog(`Cloudflare quick tunnel API did not return usable tunnel credentials.${errors}`));
  }

  return {
    id: String(tunnel.id),
    hostname: normalizePublicHostname(tunnel.hostname),
    accountTag: String(tunnel.account_tag),
    secret: String(tunnel.secret)
  };
}

function writeQuickTunnelCredentials(tunnel) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codexpro-cloudflare-quick-'));
  const credentialsPath = path.join(tmpRoot, 'credentials.json');
  fs.writeFileSync(credentialsPath, JSON.stringify({
    AccountTag: tunnel.accountTag,
    TunnelSecret: tunnel.secret,
    TunnelID: tunnel.id
  }, null, 2), { mode: 0o600 });
  return { tmpRoot, credentialsPath };
}

function killProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (child.codexproKillTree && child.pid) {
    const result = spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true
    });
    if (!result.error && result.status === 0) return;
  }
  try { child.kill('SIGTERM'); } catch {}
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL'); } catch {}
    }
  }, 1500).unref();
}

function cleanupChildren() {
  for (const child of spawnedChildren) killProcess(child);
  releaseOpenAiTunnelLease();
}

function endpointWithToken(endpoint, token) {
  if (!token) return endpoint;
  const url = new URL(endpoint);
  url.searchParams.set('codexpro_token', token);
  return url.toString();
}

function normalizePublicHostname(value) {
  const raw = String(value ?? '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
  if (url.protocol !== 'https:') throw new Error('hostname must use https when a scheme is provided.');
  if (url.search || url.hash) throw new Error('hostname must not include query strings or fragments.');
  if (url.pathname !== '/' && url.pathname !== '/mcp') throw new Error('hostname must be a host, URL root, or /mcp URL.');
  return url.host;
}

function publicBaseFromHostname(hostname) {
  return `https://${normalizePublicHostname(hostname)}`;
}

function tailscaleFunnelHttpsPort(publicBase) {
  const port = new URL(publicBase).port || '443';
  if (!['443', '8443', '10000'].includes(port)) {
    throw new Error('Tailscale Funnel HTTPS port must be 443, 8443, or 10000.');
  }
  return port;
}

function readTokenFile(filePath) {
  const resolved = path.resolve(expandHome(filePath));
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error(`Token path is not a regular file: ${resolved}`);
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new Error(`Token file permissions are too broad: ${resolved}. Run chmod 600 ${resolved}.`);
  }
  const token = fs.readFileSync(resolved, 'utf8').trim();
  if (!token) throw new Error(`Token file is empty: ${resolved}`);
  return token;
}

function normalizeMode(args) {
  const mode = args.mode ?? process.env.CODEXPRO_MODE ?? 'agent';
  if (!['agent', 'handoff', 'pro'].includes(mode)) {
    throw new Error('--mode must be agent, handoff, or pro');
  }
  return mode;
}

function copyToClipboard(text) {
  const attempts = [];
  if (process.platform === 'darwin') attempts.push(['pbcopy', []]);
  else if (process.platform === 'win32') attempts.push(['cmd', ['/c', 'clip']]);
  else {
    attempts.push(['wl-copy', []]);
    attempts.push(['xclip', ['-selection', 'clipboard']]);
    attempts.push(['xsel', ['--clipboard', '--input']]);
  }

  for (const [command, args] of attempts) {
    const exists = command === 'cmd' || commandExists(command);
    if (!exists) continue;
    const result = spawnSync(command, args, {
      input: text,
      encoding: 'utf8',
      stdio: ['pipe', 'ignore', 'ignore'],
      shell: false
    });
    if (result.status === 0) return { ok: true, command };
  }
  return { ok: false, command: '' };
}

function openUrl(url) {
  const command =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  const [bin, args] = command;
  if (bin !== 'cmd' && !commandExists(bin)) return false;
  const result = spawnSync(bin, args, { stdio: 'ignore', shell: false });
  return result.status === 0;
}

function waitForProcessExit(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}

async function waitForPublicHealth(publicBase, token, tunnelChild, tunnelLabel = 'tunnel') {
  const health = waitForHealth(`${publicBase}/healthz`, token, 60000);
  const exit = waitForProcessExit(tunnelChild).then(({ code, signal }) => {
    throw new Error(`${tunnelLabel} exited before ${publicBase}/healthz was reachable, code=${code} signal=${signal}`);
  });
  return Promise.race([health, exit]);
}

function isSubpath(child, parent) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function contextDirFromArgs(args) {
  return args.contextDir ?? process.env.CODEXPRO_CONTEXT_DIR ?? '.ai-bridge';
}

function resolveWorkspaceFile(root, relativePath) {
  const absPath = path.resolve(root, relativePath);
  if (!isSubpath(absPath, root)) {
    throw new Error(`Path escapes workspace root: ${relativePath}`);
  }
  const relative = path.relative(root, absPath);
  let current = root;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error(`Symlink paths are not allowed for local handoff files: ${relativePath}`);
      }
    } catch (error) {
      if (error && typeof error === 'object' && error.code === 'ENOENT') break;
      throw error;
    }
  }
  return absPath;
}

function readTextFileBounded(filePath, maxBytes) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error(`Not a file: ${filePath}`);
  if (stat.size > maxBytes) throw new Error(`File is too large (${stat.size} bytes). Limit: ${maxBytes} bytes.`);
  const sample = fs.readFileSync(filePath, { encoding: null });
  if (sample.includes(0)) throw new Error(`Refusing to read binary file: ${filePath}`);
  return sample.toString('utf8');
}

function numberOption(value, fallback, min, max) {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function handoffMaxReadBytes() {
  return numberOption(process.env.CODEXPRO_MAX_READ_BYTES, 180_000, 4_000, 2_000_000);
}

function shellCommandPreview(parts) {
  return parts.map((part) => {
    const text = String(part);
    if (/^[A-Za-z0-9_./:@=+-]+$/.test(text)) return text;
    return `'${text.replace(/'/g, "'\\''")}'`;
  }).join(' ');
}

function redactForLog(value) {
  return String(value)
    .replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_SECRET]')
    .replace(/\b(?:sk-ant-[A-Za-z0-9_-]{10,}|gh[opsru]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9_-]{20,})\b/g, '[REDACTED_SECRET]')
    .replace(/\b(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED_SECRET]')
    .replace(/([?&](?:codexpro_token|token|access_token|auth_token|api[_-]?key)=)[^&\s"'`<>]{8,}/gi, '$1[REDACTED_SECRET]')
    .replace(/(["']?[A-Za-z0-9_]{0,64}(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PRIVATE[_-]?KEY)[A-Za-z0-9_]{0,64}["']?\s*:\s*)(?:"[^"\r\n]{12,512}"|'[^'\r\n]{12,512}'|`[^`\r\n]{12,512}`|[A-Za-z0-9_./+=-]{20,512})/gi, '$1[REDACTED_SECRET]')
    .replace(/\b[A-Za-z0-9_]{0,64}(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PRIVATE[_-]?KEY)[A-Za-z0-9_]{0,64}\s*=\s*(?:"[^"\r\n]{12,512}"|'[^'\r\n]{12,512}'|`[^`\r\n]{12,512}`|[A-Za-z0-9_./+=-]{20,512})/gi, (match) => {
      const index = match.indexOf('=');
      return index < 0 ? '[REDACTED_SECRET]' : `${match.slice(0, index).trimEnd()}= [REDACTED_SECRET]`;
    });
}

function redactEnvObject(env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    out[key] = /(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PRIVATE[_-]?KEY)/i.test(key)
      ? '<redacted>'
      : redactForLog(String(value));
  }
  return out;
}

function trimBytes(value, maxBytes) {
  const redacted = redactForLog(value);
  const buffer = Buffer.from(redacted, 'utf8');
  if (buffer.byteLength <= maxBytes) return { text: redacted, truncated: false };
  return {
    text: `${buffer.subarray(0, maxBytes).toString('utf8')}\n...[output truncated to ${maxBytes} bytes]`,
    truncated: true
  };
}

function splitCommandTemplate(input) {
  const tokens = [];
  let current = '';
  let quote = '';
  let tokenStarted = false;
  const text = String(input);
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '\\') {
      const next = text[i + 1];
      tokenStarted = true;
      if (next && (next === quote || next === '\\' || (!quote && /\s|["']/.test(next)))) {
        current += next;
        i += 1;
      } else {
        current += char;
      }
      continue;
    }
    if (quote) {
      if (char === quote) quote = '';
      else {
        tokenStarted = true;
        current += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      tokenStarted = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (tokenStarted) {
        tokens.push(current);
        current = '';
        tokenStarted = false;
      }
      continue;
    }
    tokenStarted = true;
    current += char;
  }
  if (quote) throw new Error('Custom command has an unterminated quote.');
  if (tokenStarted) tokens.push(current);
  return tokens;
}

function applyCommandTemplate(value, replacements) {
  return String(value).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, key) => replacements[key] ?? '');
}

function buildExecutorCommand(args, root, planPath, planText) {
  const agent = String(args.agent ?? 'opencode').trim().toLowerCase();
  const model = String(args.model ?? process.env.CODEXPRO_AGENT_MODEL ?? '').trim();
  const replacements = {
    model,
    plan_file: planPath,
    plan_text: planText,
    root
  };

  if (args.command) {
    const template = String(args.command);
    if (!/\{\{\s*(plan_file|plan_text)\s*\}\}/.test(template)) {
      throw new Error('Custom --command must include {{plan_file}} or {{plan_text}} so the agent receives the handoff.');
    }
    const parts = splitCommandTemplate(template).map((part) => applyCommandTemplate(part, replacements));
    const displayParts = splitCommandTemplate(template).map((part) => applyCommandTemplate(part, { ...replacements, plan_text: '<plan_text>' }));
    if (!parts.length) throw new Error('Custom --command is empty.');
    const command = resolveAgentCommand(parts[0]);
    if (isWindowsBatchFile(command) && /\{\{\s*plan_text\s*\}\}/.test(template)) {
      throw new Error('Windows .cmd/.bat adapters must use {{plan_file}} instead of {{plan_text}}.');
    }
    return { agent, model, command, args: parts.slice(1), displayArgs: displayParts.slice(1), custom: true };
  }

  const relativePlanPath = path.relative(root, planPath) || planPath;
  const planPrompt = `Read the handoff plan at ${relativePlanPath} and execute it in this workspace.`;
  if (agent === 'opencode') {
    return {
      agent,
      model,
      command: resolveAgentCommand('opencode'),
      args: ['run', ...(model ? ['--model', model] : []), planPrompt],
      displayArgs: ['run', ...(model ? ['--model', model] : []), `<read ${relativePlanPath}>`],
      custom: false
    };
  }
  if (agent === 'pi') {
    return {
      agent,
      model,
      command: resolveAgentCommand('pi'),
      args: [...(model ? ['--model', model] : []), '-p', planPrompt],
      displayArgs: [...(model ? ['--model', model] : []), '-p', `<read ${relativePlanPath}>`],
      custom: false
    };
  }
  if (agent === 'codex') {
    const codexLastMessagePath = path.join(path.dirname(planPath), 'codex-last-message.md');
    const codexPrompt = [
      `Read the handoff plan at ${relativePlanPath} and execute it in this workspace.`,
      'Keep changes scoped to that plan.',
      'Do not modify .ai-bridge/current-plan.md.',
      'When finished, summarize changed files and verification.'
    ].join(' ');
    return {
      agent,
      model,
      command: resolveCodexCommand(),
      args: [
        'exec',
        '--ephemeral',
        '--sandbox',
        'workspace-write',
        '-c',
        'approval_policy="never"',
        '--output-last-message',
        codexLastMessagePath,
        ...(model ? ['--model', model] : []),
        codexPrompt
      ],
      displayArgs: [
        'exec',
        '--ephemeral',
        '--sandbox',
        'workspace-write',
        '-c',
        'approval_policy="never"',
        '--output-last-message',
        path.relative(root, codexLastMessagePath),
        ...(model ? ['--model', model] : []),
        `<read ${relativePlanPath}>`
      ],
      custom: false
    };
  }
  if (agent === 'custom') {
    throw new Error('Custom agent execution requires --command.');
  }
  throw new Error(`Unsupported --agent ${agent}. Use opencode, pi, codex, or custom with --command.`);
}

function executorCommandPreview(commandInfo) {
  return shellCommandPreview([commandInfo.command, ...(commandInfo.displayArgs ?? commandInfo.args)]);
}

function quoteWindowsCmdArg(value) {
  const text = String(value).replace(/\r?\n/g, ' ').replace(/%/g, '%%');
  if (!text) return '""';
  return `"${text.replace(/"/g, '""')}"`;
}

function processInvocation(command, args) {
  if (!isWindowsBatchFile(command)) return { command, args };
  const commandLine = `"${[quoteWindowsCmdArg(command), ...args.map(quoteWindowsCmdArg)].join(' ')}"`;
  return {
    command: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/q', '/v:off', '/s', '/c', commandLine],
    windowsVerbatimArguments: true,
    killTree: true
  };
}

function spawnSyncPortable(command, args, options = {}) {
  const invocation = processInvocation(command, args);
  return spawnSync(invocation.command, invocation.args, {
    ...options,
    shell: false,
    windowsVerbatimArguments: invocation.windowsVerbatimArguments
  });
}

const PROCESS_CLOSE_GRACE_MS = 1000;
const PROCESS_TIMEOUT_SETTLEMENT_MS = 4000;

function runProcessCaptured(command, args, options) {
  const timeoutMs = options.timeoutMs;
  const maxOutputBytes = options.maxOutputBytes;
  const retainedOutputBytes = maxOutputBytes + 1;
  const started = Date.now();
  return new Promise((resolve) => {
    const invocation = processInvocation(command, args);
    const child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env: options.env ?? { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments
    });
    child.codexproKillTree = process.platform === 'win32' || Boolean(invocation.killTree);
    if (typeof options.onSpawn === 'function') options.onSpawn(child);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let closeGraceTimer = null;
    let timeoutSettlementTimer = null;
    const appendBounded = (current, chunk) => {
      if (Buffer.byteLength(current, 'utf8') > retainedOutputBytes) return current;
      const next = current + String(chunk);
      const buffer = Buffer.from(next, 'utf8');
      return buffer.byteLength > retainedOutputBytes
        ? buffer.subarray(0, retainedOutputBytes).toString('utf8')
        : next;
    };
    const finish = (exitCode, signal, completionSource, spawnError = false, spawnErrorMessage = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (closeGraceTimer) clearTimeout(closeGraceTimer);
      if (timeoutSettlementTimer) clearTimeout(timeoutSettlementTimer);
      if (completionSource !== 'close') {
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
      }
      const out = trimBytes(stdout, maxOutputBytes);
      const timeoutMessage = timedOut ? `\n[codexpro] Command timed out after ${timeoutMs} ms.` : '';
      const errorText = spawnErrorMessage || `${stderr}${timeoutMessage}`;
      const err = trimBytes(errorText, maxOutputBytes);
      resolve({
        exitCode,
        signal,
        durationMs: Date.now() - started,
        timedOut,
        stdout: spawnError ? '' : out.text,
        stderr: err.text,
        truncated: out.truncated || err.truncated,
        spawnError,
        completionSource
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killProcess(child);
      timeoutSettlementTimer = setTimeout(() => {
        finish(child.exitCode, child.signalCode, 'timeout-fallback');
      }, PROCESS_TIMEOUT_SETTLEMENT_MS);
      timeoutSettlementTimer.unref();
    }, timeoutMs);
    timer.unref();

    child.stdout.on('data', (chunk) => {
      stdout = appendBounded(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = appendBounded(stderr, chunk);
    });
    child.once('error', (error) => {
      finish(127, null, 'spawn-error', true, error instanceof Error ? error.message : String(error));
    });
    child.once('exit', (exitCode, signal) => {
      closeGraceTimer = setTimeout(() => {
        finish(exitCode, signal, 'exit-fallback');
      }, PROCESS_CLOSE_GRACE_MS);
      closeGraceTimer.unref();
    });
    child.once('close', (exitCode, signal) => {
      finish(exitCode, signal, 'close');
    });
  });
}

function readGitDiff(root, maxBytes) {
  const result = spawnSync('git', ['diff', '--no-ext-diff', '--'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: Math.max(maxBytes * 2, 1_000_000),
    shell: false
  });
  if (result.status !== 0) {
    const reason = result.stderr || result.stdout || `git diff exited ${result.status}`;
    return `# git diff unavailable\n\n${redactForLog(reason).trim()}\n`;
  }
  const diff = result.stdout || '';
  if (!diff.trim()) return '';
  return trimBytes(diff, maxBytes).text;
}

function readGitStatus(root, maxBytes) {
  const result = spawnSync('git', ['status', '--short'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: Math.max(maxBytes * 2, 1_000_000),
    shell: false
  });
  if (result.status !== 0) {
    const reason = result.stderr || result.stdout || `git status exited ${result.status}`;
    return `# git status unavailable\n\n${redactForLog(reason).trim()}\n`;
  }
  const status = result.stdout || '';
  return status.trim() ? trimBytes(status, maxBytes).text : '';
}

function codeBlock(label, value) {
  return `## ${label}\n\n\`\`\`text\n${String(value || '').replace(/```/g, '`\\`\\`') || '(empty)'}\n\`\`\`\n`;
}

function writeExecutionOutputs(root, contextDir, commandInfo, result, diffText, gitStatusText) {
  const bridgeDir = resolveWorkspaceFile(root, contextDir);
  fs.mkdirSync(bridgeDir, { recursive: true, mode: 0o700 });
  const statusPath = resolveWorkspaceFile(root, path.join(contextDir, 'agent-status.md'));
  const diffPath = resolveWorkspaceFile(root, path.join(contextDir, 'implementation-diff.patch'));
  const logPath = resolveWorkspaceFile(root, path.join(contextDir, 'execution-log.jsonl'));
  const commandText = executorCommandPreview(commandInfo);
  const status = [
    '# Agent Execution Status',
    '',
    `Updated: ${new Date().toISOString()}`,
    `Agent: ${commandInfo.agent}`,
    commandInfo.model ? `Model: ${commandInfo.model}` : '',
    `Command: ${commandText}`,
    `Exit code: ${result.exitCode ?? 'null'}`,
    result.signal ? `Signal: ${result.signal}` : '',
    `Timed out: ${result.timedOut ? 'yes' : 'no'}`,
    `Completion: ${result.completionSource}`,
    `Duration: ${result.durationMs} ms`,
    `Diff path: ${path.posix.join(contextDir, 'implementation-diff.patch')}`,
    `Execution log: ${path.posix.join(contextDir, 'execution-log.jsonl')}`,
    '',
    codeBlock('Git status excerpt', gitStatusText),
    '',
    codeBlock('Stdout excerpt', result.stdout),
    codeBlock('Stderr excerpt', result.stderr)
  ].filter(Boolean).join('\n');
  fs.writeFileSync(statusPath, status, { mode: 0o600 });
  fs.writeFileSync(diffPath, diffText || '', { mode: 0o600 });
  const logEvent = {
    ts: new Date().toISOString(),
    event: 'execute_handoff',
    agent: commandInfo.agent,
    model: commandInfo.model || undefined,
    command: commandText,
    exit_code: result.exitCode,
    signal: result.signal,
    timed_out: result.timedOut,
    completion_source: result.completionSource,
    duration_ms: result.durationMs,
    stdout_excerpt: result.stdout,
    stderr_excerpt: result.stderr,
    git_status_excerpt: gitStatusText || undefined,
    diff_path: path.posix.join(contextDir, 'implementation-diff.patch'),
    status_path: path.posix.join(contextDir, 'agent-status.md')
  };
  fs.appendFileSync(logPath, `${JSON.stringify(logEvent)}\n`, { mode: 0o600 });
  return { statusPath, diffPath, logPath };
}

async function confirmLocalExecution(args, root, commandInfo) {
  if (args.yes) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Use --yes to execute a local handoff in non-interactive shells, or use --dry-run to preview.');
  }
  printBox('Confirm local execution', [
    labelValue('Workspace', root),
    labelValue('Agent', commandInfo.agent),
    ...(commandInfo.model ? [labelValue('Model', commandInfo.model)] : []),
    labelValue('Command', executorCommandPreview(commandInfo)),
    'This runs a local process in the workspace. CodexPro will collect status, logs, and git diff into .ai-bridge.'
  ]);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await ask(rl, 'Run this local agent now?', 'no');
    return ['y', 'yes'].includes(answer.trim().toLowerCase());
  } finally {
    rl.close();
  }
}

function loadHandoffExecution(args) {
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const contextDir = contextDirFromArgs(args);
  const bridgeDir = resolveWorkspaceFile(root, contextDir);
  const planPath = resolveWorkspaceFile(root, path.join(contextDir, 'current-plan.md'));
  const maxReadBytes = handoffMaxReadBytes();
  const maxOutputBytes = numberOption(args.maxOutputBytes ?? process.env.CODEXPRO_MAX_OUTPUT_BYTES, 120_000, 4_000, 2_000_000);
  const timeoutMs = numberOption(args.timeoutMs ?? args.timeout, 600_000, 1_000, 24 * 60 * 60_000);
  if (!fs.existsSync(planPath)) {
    throw new Error(`No handoff plan found at ${path.relative(root, planPath)}. Ask ChatGPT to call handoff_to_agent first.`);
  }
  const planText = readTextFileBounded(planPath, maxReadBytes);
  const commandInfo = buildExecutorCommand(args, root, planPath, planText);
  const commandText = executorCommandPreview(commandInfo);
  return {
    root,
    contextDir,
    bridgeDir,
    planPath,
    planText,
    commandInfo,
    commandText,
    maxOutputBytes,
    timeoutMs
  };
}

function printHandoffDryRun(request, title = 'CodexPro execute-handoff dry run') {
  printBox(title, [
    labelValue('Workspace', request.root),
    labelValue('Plan', path.relative(request.root, request.planPath)),
    labelValue('Agent', request.commandInfo.agent),
    ...(request.commandInfo.model ? [labelValue('Model', request.commandInfo.model)] : []),
    labelValue('Command', request.commandText),
    'No command was executed and no .ai-bridge result files were changed.'
  ]);
}

async function executeHandoffRequest(request, args, options = {}) {
  const confirmed = options.skipConfirmation ? true : await confirmLocalExecution(args, request.root, request.commandInfo);
  if (!confirmed) {
    statusLine('warn', 'Execution cancelled.');
    return { cancelled: true, result: null, outputs: null };
  }

  if (!commandAvailableFromRoot(request.commandInfo.command, request.root)) {
    throw new Error(`${request.commandInfo.command} was not found. Install it, add it to PATH, pass an absolute path, or use --command.`);
  }

  const iteration = Number.isFinite(options.iteration) ? options.iteration : 1;
  const runPlanHash = planHash(request.planText);
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const mutationGuard = handoffRemoteMutationEnvironment(args);
  let activeChild = null;
  let interruptedSignal = null;

  const baseRunState = () => ({
    iteration,
    started_at: startedAt,
    plan_hash: runPlanHash,
    executor: request.commandInfo.agent,
    model: request.commandInfo.model || undefined,
    pid: process.pid,
    child_pid: activeChild?.pid ?? null,
    remote_mutations: mutationGuard.mode
  });

  const markInterrupted = (signal) => {
    if (interruptedSignal) return;
    interruptedSignal = signal;
    try {
      writeHandoffRunState(request.root, request.contextDir, {
        state: 'interrupting',
        ...baseRunState(),
        interrupted_at: new Date().toISOString(),
        finished_at: null,
        exit_code: null,
        timed_out: false,
        interrupted_signal: signal,
        duration_ms: Date.now() - startedMs,
        reconcile_required: true,
        execution_outcome: 'unknown'
      });
    } catch {}
    if (activeChild) killProcess(activeChild);
  };
  const onSigint = () => markInterrupted('SIGINT');
  const onSigterm = () => markInterrupted('SIGTERM');

  writeHandoffRunState(request.root, request.contextDir, {
    state: 'running',
    ...baseRunState(),
    finished_at: null,
    reconcile_required: false
  });
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

  try {
    statusLine('wait', `Running ${request.commandInfo.agent}: ${request.commandText}`);
    const result = await runProcessCaptured(request.commandInfo.command, request.commandInfo.args, {
      cwd: request.root,
      timeoutMs: request.timeoutMs,
      maxOutputBytes: request.maxOutputBytes,
      env: mutationGuard.env,
      onSpawn: (child) => {
        activeChild = child;
        writeHandoffRunState(request.root, request.contextDir, {
          state: 'running',
          ...baseRunState(),
          finished_at: null,
          reconcile_required: false
        });
      }
    });
    const diffText = readGitDiffExcludingContext(request.root, request.contextDir, request.maxOutputBytes);
    const gitStatusText = readGitStatus(request.root, request.maxOutputBytes);
    const outputs = writeExecutionOutputs(request.root, request.contextDir, request.commandInfo, result, diffText, gitStatusText);

    const runState = interruptedSignal
      ? 'interrupted'
      : result.timedOut
        ? 'timed_out'
        : (result.exitCode === 0 ? 'completed' : 'failed');
    const testsAbsPath = path.join(request.bridgeDir, 'loop-tests.txt');
    writeHandoffRunState(request.root, request.contextDir, {
      state: runState,
      ...baseRunState(),
      finished_at: new Date().toISOString(),
      exit_code: result.timedOut || interruptedSignal ? null : (result.exitCode ?? null),
      timed_out: Boolean(result.timedOut),
      completion_source: result.completionSource,
      duration_ms: result.durationMs,
      ...(interruptedSignal ? { interrupted_signal: interruptedSignal } : {}),
      execution_outcome: runState === 'completed' ? 'completed' : 'unknown',
      reconcile_required: runState !== 'completed',
      status_file: path.posix.join(request.contextDir, 'agent-status.md'),
      diff_file: path.posix.join(request.contextDir, 'implementation-diff.patch'),
      log_file: path.posix.join(request.contextDir, 'execution-log.jsonl'),
      ...(fs.existsSync(testsAbsPath) ? { tests_file: path.posix.join(request.contextDir, 'loop-tests.txt') } : {})
    });
    statusLine(result.exitCode === 0 && !interruptedSignal ? 'ok' : 'warn', `Agent exited with code ${result.exitCode ?? 'null'}${result.signal ? ` signal=${result.signal}` : ''}${interruptedSignal ? ` parent_signal=${interruptedSignal}` : ''}`);
    console.log(`Status: ${path.relative(request.root, outputs.statusPath)}`);
    console.log(`Diff:   ${path.relative(request.root, outputs.diffPath)}`);
    console.log(`Log:    ${path.relative(request.root, outputs.logPath)}`);
    return { cancelled: false, result, outputs, interruptedSignal };
  } catch (error) {
    writeHandoffRunState(request.root, request.contextDir, {
      state: interruptedSignal ? 'interrupted' : 'failed',
      ...baseRunState(),
      finished_at: new Date().toISOString(),
      exit_code: null,
      timed_out: false,
      duration_ms: Date.now() - startedMs,
      ...(interruptedSignal ? { interrupted_signal: interruptedSignal } : {}),
      reconcile_required: true,
      execution_outcome: 'unknown'
    });
    throw error;
  } finally {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    mutationGuard.cleanup();
  }
}

async function runExecuteHandoff(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    usage();
    return;
  }
  const request = loadHandoffExecution(args);

  if (args.dryRun) {
    printHandoffDryRun(request);
    return;
  }

  const execution = await executeHandoffRequest(request, args);
  if (execution.interruptedSignal === 'SIGINT') process.exitCode = 130;
  else if (execution.interruptedSignal === 'SIGTERM') process.exitCode = 143;
  else if (execution.result && execution.result.exitCode !== 0) process.exitCode = execution.result.exitCode ?? 1;
}

function planHash(planText) {
  return createHash('sha256').update(planText).digest('hex');
}

function isScaffoldedHandoffPlan(planText) {
  return String(planText).trim() === '# Current Plan\n\nNo plan written yet.';
}

function readWatchState(statePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeWatchState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function handoffRunStatePath(root, contextDir) {
  return resolveWorkspaceFile(root, path.posix.join(contextDir, 'handoff-run-state.json'));
}

// Machine-readable lifecycle state for an in-flight or completed handoff run.
// ChatGPT-side tooling (the read-only wait_for_handoff MCP tool) polls this file
// instead of inferring run state from markdown/log artifacts.
function writeHandoffRunState(root, contextDir, state) {
  const statePath = handoffRunStatePath(root, contextDir);
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  const payload = { version: 1, updated_at: new Date().toISOString(), ...state };
  fs.writeFileSync(statePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
}

function appendBridgeLog(root, contextDir, event) {
  const bridgeDir = resolveWorkspaceFile(root, contextDir);
  fs.mkdirSync(bridgeDir, { recursive: true, mode: 0o700 });
  const logPath = path.join(bridgeDir, 'execution-log.jsonl');
  fs.appendFileSync(logPath, `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`, { mode: 0o600 });
}

async function waitForStablePlan(planPath, debounceMs) {
  try {
    const before = fs.statSync(planPath);
    await sleep(debounceMs);
    const after = fs.statSync(planPath);
    return before.isFile() && after.isFile() && before.size === after.size && before.mtimeMs === after.mtimeMs;
  } catch {
    return false;
  }
}

async function confirmWatchHandoff(args, root) {
  if (args.yes || args.noConfirm) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Use --yes to start watch-handoff in non-interactive shells.');
  }
  printBox('Confirm handoff watcher', [
    labelValue('Workspace', root),
    labelValue('Agent', args.agent ?? 'opencode'),
    ...(args.model ? [labelValue('Model', args.model)] : []),
    'This starts a local-only watcher. Each new .ai-bridge/current-plan.md hash runs through the configured local agent.',
    'ChatGPT only writes the handoff plan; this terminal-owned process performs execution.'
  ]);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await ask(rl, 'Start automatic local handoff execution?', 'no');
    return ['y', 'yes'].includes(answer.trim().toLowerCase());
  } finally {
    rl.close();
  }
}

async function runWatchHandoff(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    usage();
    return;
  }
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const contextDir = contextDirFromArgs(args);
  const bridgeDir = resolveWorkspaceFile(root, contextDir);
  const planPath = path.join(bridgeDir, 'current-plan.md');
  const statePath = resolveWorkspaceFile(root, args.stateFile ?? path.posix.join(contextDir, 'watch-handoff-state.json'));
  const pollIntervalMs = numberOption(args.pollIntervalMs ?? args.pollInterval, 2000, 250, 60_000);
  const debounceMs = numberOption(args.debounceMs, 500, 0, 30_000);
  let state = readWatchState(statePath);
  let lastDryRunHash = state.lastPlanHash ?? '';
  let lastSkippedHash = '';
  let stopped = false;

  if (!args.dryRun) {
    const approved = await confirmWatchHandoff(args, root);
    if (!approved) {
      statusLine('warn', 'Watcher cancelled.');
      return;
    }
  }

  printBox('CodexPro watch-handoff', [
    labelValue('Workspace', root),
    labelValue('Plan', path.relative(root, planPath)),
    labelValue('State', path.relative(root, statePath)),
    labelValue('Agent', args.agent ?? 'opencode'),
    ...(args.model ? [labelValue('Model', args.model)] : []),
    labelValue('Poll', `${pollIntervalMs} ms`),
    labelValue('Debounce', `${debounceMs} ms`),
    args.once ? 'Mode: check once and exit.' : 'Mode: watching until Ctrl+C.'
  ]);

  const stop = () => {
    stopped = true;
    statusLine('warn', 'Stopping handoff watcher...');
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  while (!stopped) {
    if (!fs.existsSync(planPath)) {
      if (args.once) throw new Error(`No handoff plan found at ${path.relative(root, planPath)}.`);
      await sleep(pollIntervalMs);
      continue;
    }

    const stable = await waitForStablePlan(planPath, debounceMs);
    if (!stable) {
      if (args.once) throw new Error(`Handoff plan did not become stable at ${path.relative(root, planPath)}.`);
      await sleep(pollIntervalMs);
      continue;
    }

    const request = loadHandoffExecution({ ...args, root, contextDir });
    const currentHash = planHash(request.planText);
    if (isScaffoldedHandoffPlan(request.planText)) {
      if (lastSkippedHash !== currentHash) statusLine('wait', 'Ignoring scaffolded empty handoff plan.');
      lastSkippedHash = currentHash;
      if (args.once) return;
      await sleep(pollIntervalMs);
      continue;
    }
    if (state.lastPlanHash === currentHash || lastDryRunHash === currentHash) {
      statusLine(args.once ? 'ok' : 'wait', `No new handoff plan: ${currentHash.slice(0, 12)}`);
      if (args.once) return;
      await sleep(pollIntervalMs);
      continue;
    }

    if (args.dryRun) {
      printHandoffDryRun(request, 'CodexPro watch-handoff dry run');
      lastDryRunHash = currentHash;
      if (args.once) return;
      await sleep(pollIntervalMs);
      continue;
    }

    appendBridgeLog(root, contextDir, {
      event: 'watch_handoff_started',
      plan_hash: currentHash,
      agent: request.commandInfo.agent,
      model: request.commandInfo.model || undefined,
      plan_path: path.posix.join(contextDir, 'current-plan.md')
    });

    const execution = await executeHandoffRequest(request, { ...args, yes: true }, { skipConfirmation: true });
    const exitCode = execution.result?.exitCode ?? null;
    state = {
      lastPlanHash: currentHash,
      lastRanAt: new Date().toISOString(),
      agent: request.commandInfo.agent,
      model: request.commandInfo.model || undefined,
      exitCode,
      planPath: path.posix.join(contextDir, 'current-plan.md')
    };
    writeWatchState(statePath, state);
    appendBridgeLog(root, contextDir, {
      event: 'watch_handoff_finished',
      plan_hash: currentHash,
      agent: request.commandInfo.agent,
      model: request.commandInfo.model || undefined,
      exit_code: exitCode,
      status_path: path.posix.join(contextDir, 'agent-status.md'),
      diff_path: path.posix.join(contextDir, 'implementation-diff.patch')
    });

    if (args.once) {
      if (execution.result && execution.result.exitCode !== 0) process.exitCode = execution.result.exitCode ?? 1;
      return;
    }

    await sleep(pollIntervalMs);
  }
}

function loopArtifactPaths(root, contextDir) {
  const bridgeDir = resolveWorkspaceFile(root, contextDir);
  return {
    bridgeDir,
    planPath: path.join(bridgeDir, 'current-plan.md'),
    statusPath: path.join(bridgeDir, 'agent-status.md'),
    diffPath: path.join(bridgeDir, 'implementation-diff.patch'),
    logPath: path.join(bridgeDir, 'execution-log.jsonl'),
    testsPath: path.join(bridgeDir, 'loop-tests.txt'),
    reviewPath: path.join(bridgeDir, 'loop-review.md'),
    statePath: path.join(bridgeDir, 'loop-handoff-state.json')
  };
}

function buildTemplateCommand(template, replacements, displayReplacements, label) {
  const parts = splitCommandTemplate(template).map((part) => applyCommandTemplate(part, replacements));
  const displayParts = splitCommandTemplate(template).map((part) => applyCommandTemplate(part, displayReplacements ?? replacements));
  if (!parts.length) throw new Error(`${label} command is empty.`);
  return {
    command: parts[0],
    args: parts.slice(1),
    displayArgs: displayParts.slice(1),
    displayCommand: shellCommandPreview([displayParts[0], ...displayParts.slice(1)])
  };
}

function loopTemplateReplacements(root, contextDir, iteration, paths) {
  return {
    root,
    context_dir: resolveWorkspaceFile(root, contextDir),
    iteration: String(iteration),
    plan_file: paths.planPath,
    status_file: paths.statusPath,
    diff_file: paths.diffPath,
    log_file: paths.logPath,
    tests_file: paths.testsPath,
    review_file: paths.reviewPath,
    state_file: paths.statePath
  };
}

function buildReviewerCommand(args, root, contextDir, iteration, paths) {
  const template = String(args.reviewCommand ?? '').trim();
  if (!template) throw new Error('loop-handoff requires --review-command <template>.');
  const replacements = loopTemplateReplacements(root, contextDir, iteration, paths);
  return buildTemplateCommand(template, replacements, replacements, 'Review');
}

function buildTestCommand(args, root, contextDir, iteration, paths) {
  const template = String(args.runTests ?? '').trim();
  if (!template) return null;
  const replacements = loopTemplateReplacements(root, contextDir, iteration, paths);
  return buildTemplateCommand(template, replacements, replacements, 'Test');
}

function commandDisplay(commandInfo) {
  return shellCommandPreview([commandInfo.command, ...(commandInfo.displayArgs ?? commandInfo.args)]);
}

function gitStatusPorcelain(root, maxBytes = 1_000_000) {
  return runGitText(root, ['status', '--porcelain=v1', '--untracked-files=all', '--', '.'], maxBytes);
}

function normalizedContextDir(contextDir) {
  return String(contextDir || '.ai-bridge').replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '');
}

function normalizeStatusPath(value) {
  return String(value || '').replace(/^"|"$/g, '').replace(/\\"/g, '"');
}

function toPosixPath(value) {
  return String(value || '').replace(/\\/g, '/');
}

function statusLinePaths(line) {
  const value = String(line || '').slice(3).trim();
  const renameIndex = value.indexOf(' -> ');
  if (renameIndex < 0) return [normalizeStatusPath(value)];
  return [
    normalizeStatusPath(value.slice(0, renameIndex)),
    normalizeStatusPath(value.slice(renameIndex + 4))
  ];
}

function gitWorkspacePrefix(root) {
  const topLevel = runGitText(root, ['rev-parse', '--show-toplevel'], 100_000).trim();
  return toPosixPath(path.relative(topLevel, root)).replace(/\/+$/, '');
}

function workspacePathFromGitPath(filePath, workspacePrefix) {
  const normalized = toPosixPath(filePath).replace(/^\.?\//, '');
  const prefix = toPosixPath(workspacePrefix).replace(/\/+$/, '');
  if (!prefix) return normalized;
  if (normalized === prefix) return '';
  if (normalized.startsWith(`${prefix}/`)) return normalized.slice(prefix.length + 1);
  return null;
}

function statusLineWorkspacePaths(line, workspacePrefix) {
  return statusLinePaths(line)
    .map((filePath) => workspacePathFromGitPath(filePath, workspacePrefix))
    .filter((filePath) => filePath !== null && filePath !== '');
}

function workspaceStatusLine(line, workspacePaths) {
  return `${String(line || '').slice(0, 3)}${workspacePaths.join(' -> ')}`;
}

function isContextStatusLine(line, contextDir, workspacePrefix = '') {
  const context = normalizedContextDir(contextDir);
  const paths = statusLineWorkspacePaths(line, workspacePrefix);
  return paths.length > 0 && paths.every((filePath) => filePath === context || filePath.startsWith(`${context}/`));
}

function assertCleanGitStart(root, contextDir) {
  const status = gitStatusPorcelain(root);
  const workspacePrefix = gitWorkspacePrefix(root);
  const nonContextStatus = status.split(/\r?\n/).map((line) => {
    if (!line.trim()) return '';
    const paths = statusLineWorkspacePaths(line, workspacePrefix);
    if (!paths.length || paths.every(contextPathPredicate(contextDir))) return '';
    return workspaceStatusLine(line, paths);
  }).filter(Boolean).join('\n');
  if (nonContextStatus.trim()) {
    throw new Error(`--require-clean-git-start refused to start because the workspace has non-handoff changes:\n${nonContextStatus}`);
  }
}

function runGitText(root, args, maxBytes) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: Math.max(maxBytes * 2, 1_000_000),
    shell: false
  });
  if (result.status !== 0) {
    const reason = result.stderr || result.stdout || `git ${args.join(' ')} exited ${result.status}`;
    throw new Error(redactForLog(reason).trim());
  }
  return result.stdout || '';
}

function singleLineSummary(value) {
  return String(value).replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

function fileSha256(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(64 * 1024);
  try {
    for (;;) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function boundedFileFingerprint(filePath, stat) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(64 * 1024);
  let remaining = Math.min(stat.size, UNTRACKED_FILE_HASH_BYTES);
  try {
    while (remaining > 0) {
      const bytesRead = fs.readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      remaining -= bytesRead;
    }
  } finally {
    fs.closeSync(fd);
  }
  const hashLabel = stat.size > UNTRACKED_FILE_HASH_BYTES ? `sha256_first_${UNTRACKED_FILE_HASH_BYTES}` : 'sha256';
  const truncated = stat.size > UNTRACKED_FILE_HASH_BYTES ? ', fingerprint_truncated=true' : '';
  return `${stat.size} bytes, ${hashLabel}=${hash.digest('hex')}${truncated}`;
}

function untrackedEntrySummary(root, relPath) {
  const absPath = path.resolve(root, relPath);
  try {
    const stat = fs.lstatSync(absPath);
    if (stat.isSymbolicLink()) {
      const target = singleLineSummary(trimBytes(fs.readlinkSync(absPath), UNTRACKED_SYMLINK_TARGET_BYTES).text);
      return `- ${relPath} (symlink, target=${target})`;
    }
    if (!stat.isFile()) return `- ${relPath} (${stat.isDirectory() ? 'directory' : 'non-file'})`;
    return `- ${relPath} (${boundedFileFingerprint(absPath, stat)})`;
  } catch (error) {
    return `- ${relPath} (unavailable: ${singleLineSummary(redactForLog(error instanceof Error ? error.message : String(error)))})`;
  }
}

function untrackedFilesSummary(root, contextDir, maxBytes) {
  const context = normalizedContextDir(contextDir);
  const output = runGitText(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.'], 1_000_000);
  const entries = output.split('\0').filter(Boolean).filter((relPath) => relPath !== context && !relPath.startsWith(`${context}/`));
  if (!entries.length) return '';
  const lines = [];
  let usedBytes = 0;
  let omitted = 0;
  const budget = Math.max(1_024, maxBytes);
  for (const relPath of entries.sort()) {
    const line = untrackedEntrySummary(root, relPath);
    const lineBytes = Buffer.byteLength(`${line}\n`, 'utf8');
    if (usedBytes + lineBytes > budget) {
      omitted += 1;
      continue;
    }
    lines.push(line);
    usedBytes += lineBytes;
  }
  if (omitted) lines.push(`- ... ${omitted} untracked entries omitted after ${budget} bytes`);
  return `${lines.join('\n')}\n`;
}

function contextPathPredicate(contextDir) {
  const context = normalizedContextDir(contextDir);
  return (filePath) => filePath === context || filePath.startsWith(`${context}/`);
}

function pathStateForFingerprint(root, relPath, options = {}) {
  const absPath = path.resolve(root, relPath);
  try {
    const stat = fs.lstatSync(absPath);
    const type = stat.isSymbolicLink()
      ? 'symlink'
      : stat.isFile()
        ? 'file'
        : stat.isDirectory()
          ? 'directory'
          : 'non-file';
    const parts = [
      `type=${type}`,
      `mode=${stat.mode}`,
      `size=${stat.size}`
    ];
    if (stat.isSymbolicLink()) parts.push(`target=${singleLineSummary(fs.readlinkSync(absPath))}`);
    if (stat.isFile()) {
      parts.push(options.fullFileHash ? `sha256=${fileSha256(absPath)}` : boundedFileFingerprint(absPath, stat));
    }
    return parts.join(';');
  } catch (error) {
    return `unavailable:${singleLineSummary(redactForLog(error instanceof Error ? error.message : String(error)))}`;
  }
}

function changeFingerprintExcludingContext(root, contextDir) {
  const context = normalizedContextDir(contextDir);
  const isContextPath = contextPathPredicate(contextDir);
  const workspacePrefix = gitWorkspacePrefix(root);
  const status = gitStatusPorcelain(root, 25_000_000);
  const stagedRaw = runGitText(root, ['diff', '--cached', '--raw', '-z', '--no-ext-diff', '--', '.', `:(exclude)${context}`], 25_000_000);
  const hash = createHash('sha256');
  hash.update(`staged-raw\0${stagedRaw}\0`);
  for (const line of status.split(/\r?\n/).filter(Boolean).sort()) {
    const paths = statusLineWorkspacePaths(line, workspacePrefix);
    if (!paths.length) continue;
    if (paths.length && paths.every(isContextPath)) continue;
    hash.update(`status\0${workspaceStatusLine(line, paths)}\0`);
    const fullFileHash = !line.startsWith('?? ');
    for (const filePath of paths) {
      hash.update(`path\0${filePath}\0${pathStateForFingerprint(root, filePath, { fullFileHash })}\0`);
    }
  }
  return hash.digest('hex');
}

function readGitDiffExcludingContext(root, contextDir, maxBytes) {
  const context = normalizedContextDir(contextDir);
  try {
    const staged = runGitText(root, ['diff', '--cached', '--no-ext-diff', '--', '.', `:(exclude)${context}`], maxBytes);
    const unstaged = runGitText(root, ['diff', '--no-ext-diff', '--', '.', `:(exclude)${context}`], maxBytes);
    const untracked = untrackedFilesSummary(root, contextDir, maxBytes);
    const sections = [];
    if (staged.trim()) sections.push(`# Staged diff\n\n${staged}`);
    if (unstaged.trim()) sections.push(`# Unstaged diff\n\n${unstaged}`);
    if (untracked.trim()) sections.push(`# Untracked files\n\n${untracked}`);
    if (!sections.length) return '';
    return trimBytes(sections.join('\n\n'), maxBytes).text;
  } catch (error) {
    return `# git changes unavailable\n\n${error instanceof Error ? error.message : String(error)}\n`;
  }
}

function writeLoopTestOutput(paths, result, commandText) {
  fs.mkdirSync(paths.bridgeDir, { recursive: true, mode: 0o700 });
  const content = [
    '# Loop Test Output',
    '',
    `Updated: ${new Date().toISOString()}`,
    `Command: ${commandText}`,
    `Exit code: ${result.exitCode ?? 'null'}`,
    result.signal ? `Signal: ${result.signal}` : '',
    `Timed out: ${result.timedOut ? 'yes' : 'no'}`,
    `Duration: ${result.durationMs} ms`,
    '',
    codeBlock('Stdout excerpt', result.stdout),
    codeBlock('Stderr excerpt', result.stderr)
  ].filter(Boolean).join('\n');
  fs.writeFileSync(paths.testsPath, content, { mode: 0o600 });
}

function explicitReviewVerdict(text) {
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const assignment = line.match(/^CODEXPRO_REVIEW\s*=\s*(PASS|FAIL)\b/i);
    if (assignment) return assignment[1].toUpperCase();
  }
  return '';
}

function writeLoopReviewOutput(paths, result, commandText, verdict, nextPlanChanged) {
  fs.mkdirSync(paths.bridgeDir, { recursive: true, mode: 0o700 });
  const content = [
    '# Loop Review',
    '',
    `Updated: ${new Date().toISOString()}`,
    `Command: ${commandText}`,
    `Verdict: ${verdict || 'unknown'}`,
    `Next plan changed: ${nextPlanChanged ? 'yes' : 'no'}`,
    `Exit code: ${result.exitCode ?? 'null'}`,
    result.signal ? `Signal: ${result.signal}` : '',
    `Timed out: ${result.timedOut ? 'yes' : 'no'}`,
    `Duration: ${result.durationMs} ms`,
    '',
    codeBlock('Stdout excerpt', result.stdout),
    codeBlock('Stderr excerpt', result.stderr)
  ].filter(Boolean).join('\n');
  fs.writeFileSync(paths.reviewPath, content, { mode: 0o600 });
}

async function runLoopCommand(commandInfo, root, timeoutMs, maxOutputBytes, label) {
  if (!commandAvailableFromRoot(commandInfo.command, root)) {
    throw new Error(`${label} command was not found: ${commandInfo.command}`);
  }
  statusLine('wait', `Running ${label.toLowerCase()}: ${commandDisplay(commandInfo)}`);
  return runProcessCaptured(commandInfo.command, commandInfo.args, {
    cwd: root,
    timeoutMs,
    maxOutputBytes
  });
}

function assertLoopCommandAvailable(commandInfo, root, label) {
  if (!commandAvailableFromRoot(commandInfo.command, root)) {
    throw new Error(`${label} command was not found before starting loop-handoff: ${commandInfo.command}`);
  }
}

function preflightLoopCommands(request, reviewCommand, testCommand) {
  assertLoopCommandAvailable(request.commandInfo, request.root, 'Executor');
  assertLoopCommandAvailable(reviewCommand, request.root, 'Review');
  if (testCommand) assertLoopCommandAvailable(testCommand, request.root, 'Test');
}

async function confirmLoopHandoff(args, root) {
  if (args.yes || args.noConfirm || args.dryRun) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Use --yes to start loop-handoff in non-interactive shells, or use --dry-run to preview.');
  }
  printBox('Confirm handoff loop', [
    labelValue('Workspace', root),
    labelValue('Agent', args.agent ?? 'opencode'),
    ...(args.model ? [labelValue('Model', args.model)] : []),
    labelValue('Max iters', args.maxIters ?? '3'),
    labelValue('Reviewer', args.reviewCommand ?? ''),
    'This runs local executor and reviewer commands in a bounded loop. It does not automate ChatGPT or any browser session.'
  ]);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await ask(rl, 'Start local execute/review loop?', 'no');
    return ['y', 'yes'].includes(answer.trim().toLowerCase());
  } finally {
    rl.close();
  }
}

async function confirmLoopIteration(args, root, iteration, planPath) {
  if (!args.requireHumanConfirmation) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('--require-human-confirmation needs an interactive terminal before running follow-up plans.');
  }
  printBox('Confirm follow-up plan', [
    labelValue('Workspace', root),
    labelValue('Iteration', String(iteration)),
    labelValue('Plan', path.relative(root, planPath)),
    'The reviewer wrote or kept a follow-up plan. Review it before continuing.'
  ]);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await ask(rl, 'Run the next local executor iteration?', 'no');
    return ['y', 'yes'].includes(answer.trim().toLowerCase());
  } finally {
    rl.close();
  }
}

function printLoopDryRun(request, reviewCommand, testCommand, maxIters) {
  printBox('CodexPro loop-handoff dry run', [
    labelValue('Workspace', request.root),
    labelValue('Plan', path.relative(request.root, request.planPath)),
    labelValue('Agent', request.commandInfo.agent),
    ...(request.commandInfo.model ? [labelValue('Model', request.commandInfo.model)] : []),
    labelValue('Max iters', String(maxIters)),
    labelValue('Executor', request.commandText),
    ...(testCommand ? [labelValue('Tests', commandDisplay(testCommand))] : []),
    labelValue('Reviewer', commandDisplay(reviewCommand)),
    'No command was executed and no .ai-bridge result files were changed.'
  ]);
}

function writeLoopState(paths, state) {
  fs.mkdirSync(paths.bridgeDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

async function runLoopHandoff(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    usage();
    return;
  }

  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const contextDir = contextDirFromArgs(args);
  const paths = loopArtifactPaths(root, contextDir);
  const maxIters = numberOption(args.maxIters ?? args.maxIterations, 3, 1, 25);
  const maxReadBytes = handoffMaxReadBytes();
  const maxOutputBytes = numberOption(args.maxOutputBytes ?? process.env.CODEXPRO_MAX_OUTPUT_BYTES, 120_000, 4_000, 2_000_000);
  const reviewTimeoutMs = numberOption(args.reviewTimeoutMs, 600_000, 1_000, 24 * 60 * 60_000);
  const testTimeoutMs = numberOption(args.testTimeoutMs, 600_000, 1_000, 24 * 60 * 60_000);

  if (args.requireCleanGitStart) assertCleanGitStart(root, contextDir);

  let request = loadHandoffExecution({ ...args, root, contextDir });
  const reviewCommand = buildReviewerCommand(args, root, contextDir, 1, paths);
  const testCommand = buildTestCommand(args, root, contextDir, 1, paths);

  if (args.dryRun) {
    printLoopDryRun(request, reviewCommand, testCommand, maxIters);
    return;
  }

  preflightLoopCommands(request, reviewCommand, testCommand);

  const approved = await confirmLoopHandoff(args, root);
  if (!approved) {
    statusLine('warn', 'Loop cancelled.');
    return;
  }

  printBox('CodexPro loop-handoff', [
    labelValue('Workspace', root),
    labelValue('Plan', path.relative(root, paths.planPath)),
    labelValue('Agent', request.commandInfo.agent),
    ...(request.commandInfo.model ? [labelValue('Model', request.commandInfo.model)] : []),
    labelValue('Max iters', String(maxIters)),
    labelValue('Reviewer', commandDisplay(reviewCommand)),
    ...(testCommand ? [labelValue('Tests', commandDisplay(testCommand))] : []),
    'Mode: local execute/review loop. No ChatGPT or browser session is automated.'
  ]);

  let previousChangeFingerprint = '';
  let finalVerdict = 'FAIL';
  let stopReason = 'max_iters';

  for (let iteration = 1; iteration <= maxIters; iteration += 1) {
    if (iteration > 1) {
      const continueLoop = await confirmLoopIteration(args, root, iteration, paths.planPath);
      if (!continueLoop) {
        stopReason = 'human_cancelled';
        break;
      }
    }

    request = loadHandoffExecution({ ...args, root, contextDir });
    const currentPlanHash = planHash(request.planText);
    if (isScaffoldedHandoffPlan(request.planText)) {
      stopReason = 'scaffolded_plan';
      statusLine('warn', 'Stopping because current-plan.md is still the empty scaffold.');
      break;
    }

    appendBridgeLog(root, contextDir, {
      event: 'loop_handoff_iteration_started',
      iteration,
      plan_hash: currentPlanHash,
      agent: request.commandInfo.agent,
      model: request.commandInfo.model || undefined
    });

    const beforeExecutionFingerprint = changeFingerprintExcludingContext(root, contextDir);
    const execution = await executeHandoffRequest(request, { ...args, yes: true }, { skipConfirmation: true, iteration });
    const diffText = readGitDiffExcludingContext(root, contextDir, maxOutputBytes);
    fs.writeFileSync(paths.diffPath, diffText || '', { mode: 0o600 });
    const currentChangeFingerprint = changeFingerprintExcludingContext(root, contextDir);
    const changedThisIteration = currentChangeFingerprint !== beforeExecutionFingerprint;

    if (args.stopIfNoFilesChanged && !changedThisIteration) {
      finalVerdict = 'FAIL';
      stopReason = 'no_files_changed';
      statusLine('warn', 'Stopping because the executor produced no new git changes.');
      break;
    }
    if (args.stopIfSameDiff && previousChangeFingerprint && currentChangeFingerprint === previousChangeFingerprint) {
      finalVerdict = 'FAIL';
      stopReason = 'same_diff';
      statusLine('warn', 'Stopping because the executor repeated the previous diff.');
      break;
    }
    previousChangeFingerprint = currentChangeFingerprint;

    const iterationTestCommand = buildTestCommand(args, root, contextDir, iteration, paths);
    let testResult = null;
    if (iterationTestCommand) {
      testResult = await runLoopCommand(iterationTestCommand, root, testTimeoutMs, maxOutputBytes, 'Test');
      writeLoopTestOutput(paths, testResult, commandDisplay(iterationTestCommand));
      statusLine(testResult.exitCode === 0 ? 'ok' : 'warn', `Tests exited with code ${testResult.exitCode ?? 'null'}${testResult.signal ? ` signal=${testResult.signal}` : ''}`);
    }

    const iterationReviewCommand = buildReviewerCommand(args, root, contextDir, iteration, paths);
    const beforeReviewPlanExists = fs.existsSync(paths.planPath);
    const beforeReviewPlan = beforeReviewPlanExists ? readTextFileBounded(paths.planPath, maxReadBytes) : '';
    const reviewResult = await runLoopCommand(iterationReviewCommand, root, reviewTimeoutMs, maxOutputBytes, 'Review');
    const afterReviewPlanExists = fs.existsSync(paths.planPath);
    const afterReviewPlan = afterReviewPlanExists ? readTextFileBounded(paths.planPath, maxReadBytes) : '';
    const planDeletedByReview = beforeReviewPlanExists && !afterReviewPlanExists;
    const nextPlanChanged = planDeletedByReview || (afterReviewPlanExists && planHash(afterReviewPlan) !== planHash(beforeReviewPlan));
    const hasUsableFollowupPlan = afterReviewPlanExists && afterReviewPlan.trim() && !isScaffoldedHandoffPlan(afterReviewPlan);
    let verdict = explicitReviewVerdict(`${reviewResult.stdout}\n${reviewResult.stderr}`);
    if (!verdict && args.allowImplicitReviewVerdict && nextPlanChanged && reviewResult.exitCode === 0) verdict = 'FAIL';
    if (!verdict && args.allowImplicitReviewVerdict && afterReviewPlanExists && reviewResult.exitCode === 0 && execution.result?.exitCode === 0 && (!testResult || testResult.exitCode === 0)) verdict = 'PASS';
    writeLoopReviewOutput(paths, reviewResult, commandDisplay(iterationReviewCommand), verdict, nextPlanChanged);
    let acceptedVerdict = verdict;
    let rejectedPassReason = '';
    if (verdict === 'PASS' && reviewResult.exitCode !== 0) {
      acceptedVerdict = 'FAIL';
      rejectedPassReason = 'reviewer_failed';
    } else if (verdict === 'PASS' && !args.allowReviewPassOnFailure && execution.result?.exitCode !== 0) {
      acceptedVerdict = 'FAIL';
      rejectedPassReason = 'executor_failed';
    } else if (verdict === 'PASS' && !args.allowReviewPassOnFailure && testResult && testResult.exitCode !== 0) {
      acceptedVerdict = 'FAIL';
      rejectedPassReason = 'tests_failed';
    }

    appendBridgeLog(root, contextDir, {
      event: 'loop_handoff_iteration_finished',
      iteration,
      plan_hash: currentPlanHash,
      agent: request.commandInfo.agent,
      model: request.commandInfo.model || undefined,
      executor_exit_code: execution.result?.exitCode ?? null,
      test_exit_code: testResult?.exitCode ?? null,
      reviewer_exit_code: reviewResult.exitCode,
      reviewer_verdict: verdict,
      verdict: acceptedVerdict,
      rejected_pass_reason: rejectedPassReason || undefined,
      next_plan_changed: nextPlanChanged,
      followup_plan_exists: afterReviewPlanExists,
      has_usable_followup_plan: Boolean(hasUsableFollowupPlan),
      changed_this_iteration: changedThisIteration,
      status_path: path.posix.join(contextDir, 'agent-status.md'),
      diff_path: path.posix.join(contextDir, 'implementation-diff.patch'),
      tests_path: iterationTestCommand ? path.posix.join(contextDir, 'loop-tests.txt') : undefined,
      review_path: path.posix.join(contextDir, 'loop-review.md')
    });
    writeLoopState(paths, {
      updatedAt: new Date().toISOString(),
      iteration,
      maxIters,
      reviewerVerdict: verdict,
      verdict: acceptedVerdict,
      rejectedPassReason: rejectedPassReason || undefined,
      planHash: currentPlanHash,
      nextPlanChanged,
      followupPlanExists: afterReviewPlanExists,
      hasUsableFollowupPlan: Boolean(hasUsableFollowupPlan),
      changedThisIteration,
      executorExitCode: execution.result?.exitCode ?? null,
      reviewerExitCode: reviewResult.exitCode
    });

    if (acceptedVerdict === 'PASS') {
      finalVerdict = 'PASS';
      stopReason = 'pass';
      statusLine('ok', `Reviewer passed on iteration ${iteration}.`);
      break;
    }

    if (rejectedPassReason) {
      if (rejectedPassReason === 'reviewer_failed') {
        finalVerdict = 'FAIL';
        stopReason = 'reviewer_error';
        statusLine('warn', `Reviewer returned PASS, but reviewer process exited with code ${reviewResult.exitCode ?? 'null'}.`);
        break;
      }
      if (rejectedPassReason === 'executor_failed') {
        finalVerdict = 'FAIL';
        stopReason = 'executor_failed';
        statusLine('warn', `Reviewer returned PASS, but executor exited with code ${execution.result?.exitCode ?? 'null'}.`);
        break;
      }
      finalVerdict = 'FAIL';
      stopReason = 'tests_failed';
      statusLine('warn', `Reviewer returned PASS, but tests exited with code ${testResult?.exitCode ?? 'null'}.`);
      break;
    }

    if (acceptedVerdict !== 'FAIL') {
      finalVerdict = 'FAIL';
      stopReason = reviewResult.exitCode === 0 ? 'unknown_verdict' : 'reviewer_error';
      statusLine('warn', `Stopping because reviewer did not return a usable verdict. Exit code: ${reviewResult.exitCode ?? 'null'}`);
      break;
    }

    if (reviewResult.exitCode !== 0) {
      finalVerdict = 'FAIL';
      stopReason = 'reviewer_error';
      statusLine('warn', `Stopping because reviewer exited with code ${reviewResult.exitCode ?? 'null'}.`);
      break;
    }

    if (!nextPlanChanged || !hasUsableFollowupPlan) {
      finalVerdict = 'FAIL';
      stopReason = 'no_followup_plan';
      statusLine('warn', 'Reviewer returned FAIL but did not update current-plan.md.');
      break;
    }

    statusLine('wait', `Reviewer requested another iteration (${iteration}/${maxIters}).`);
  }

  appendBridgeLog(root, contextDir, {
    event: 'loop_handoff_finished',
    verdict: finalVerdict,
    stop_reason: stopReason
  });
  statusLine(finalVerdict === 'PASS' ? 'ok' : 'warn', `Loop finished: ${finalVerdict} (${stopReason}).`);
  console.log(`Status: ${path.relative(root, paths.statusPath)}`);
  console.log(`Diff:   ${path.relative(root, paths.diffPath)}`);
  console.log(`Review: ${path.relative(root, paths.reviewPath)}`);
  console.log(`Log:    ${path.relative(root, paths.logPath)}`);
  if (finalVerdict !== 'PASS') process.exitCode = 1;
}

function createConnectorDetails(endpoint, token, localBase = '') {
  const serverUrl = endpointWithToken(endpoint, token);
  return {
    endpoint,
    token,
    serverUrl,
    localStatusUrl: localBase ? endpointWithToken(`${localBase}/`, token) : '',
    chatgptSettingsUrl: 'https://chatgpt.com/#settings/Connectors'
  };
}

function printCreateAppFields(details) {
  console.log('Create App fields:');
  console.log('');
  console.log('  Name: CodexPro');
  console.log('  Description: Local coding workspace bridge for ChatGPT.');
  if (details.connectionType === 'tunnel') {
    console.log('  Connection: Tunnel');
    console.log(`  Tunnel ID: ${details.tunnelId}`);
    console.log('  Authentication: handled by OpenAI Secure MCP Tunnel');
    return;
  }
  console.log('  Connection: Server URL');
  console.log(`  Server URL: ${details.serverUrl}`);
  console.log('  Authentication: No Authentication / None');
  console.log('');
  if (details.token) {
    console.log('If your ChatGPT UI supports custom headers instead, you can use:');
    console.log('');
    console.log(`  Authorization: Bearer ${details.token}`);
  } else {
    console.log('Authorization: disabled');
  }
}

function printOpenAiTunnelBlock(tunnelId, token, options = {}) {
  const localBase = options.localBase ?? '';
  const details = {
    endpoint: tunnelId,
    token: '',
    serverUrl: '',
    localStatusUrl: localBase ? endpointWithToken(`${localBase}/`, token) : '',
    chatgptSettingsUrl: 'https://chatgpt.com/#settings/Connectors',
    connectionType: 'tunnel',
    tunnelId,
    tunnelHealthUrl: options.tunnelHealthUrl ?? '',
    tunnelUiUrl: options.tunnelUiUrl ?? ''
  };
  const opened = !options.headless && options.openChatgpt ? openUrl(details.chatgptSettingsUrl) : false;
  const mode = options.mode ?? 'agent';
  const modeTitle = mode === 'agent' ? 'Agent' : mode === 'handoff' ? 'Handoff' : 'Pro planning';
  console.log('');
  console.log(paint('bold', 'CodexPro ready'));
  if (options.root) console.log(`  Workspace  ${options.root}`);
  console.log(`  Mode       ${modeTitle}  tools=${options.toolMode ?? 'standard'}  write=${options.write ?? 'workspace'}  bash=${options.bash ?? 'safe'}`);
  console.log('  Connector  OpenAI Secure MCP Tunnel');
  console.log(`  Tunnel ID  ${tunnelId}`);
  if (details.tunnelHealthUrl) console.log(`  Tunnel     ready at ${details.tunnelHealthUrl}`);
  if (details.tunnelUiUrl) console.log(`  Tunnel UI  ${details.tunnelUiUrl}`);
  console.log(`  Local MCP  ${localBase}/mcp (bearer protected)`);
  if (options.openChatgpt && !options.headless) {
    statusLine(opened ? 'ok' : 'warn', opened ? 'Opened ChatGPT connector settings' : 'Could not open ChatGPT automatically');
  }
  console.log('');
  if (options.headless) {
    console.log(`CODEXPRO_READY_TUNNEL ${tunnelId}`);
  } else {
    console.log('Next: open ChatGPT Settings -> Connectors, choose Connection: Tunnel, then select or paste the Tunnel ID above.');
    console.log('Keys: Enter open | c copy tunnel ID | o status | p fields | h help | q quit');
  }
  return { ...details, copied: { ok: false, command: '' }, opened, mode, toolMode: options.toolMode ?? 'standard' };
}

function printConnectorBlock(endpoint, token, options = {}) {
  const details = createConnectorDetails(endpoint, token, options.localBase ?? '');
  const { serverUrl } = details;
  const publicHttps = serverUrl.startsWith('https://');
  const shouldCopy = !options.headless && (options.copyUrl === true || (options.copyUrl !== false && publicHttps));
  const copied = shouldCopy ? copyToClipboard(serverUrl) : { ok: false, command: '' };
  const opened = !options.headless && options.openChatgpt ? openUrl(details.chatgptSettingsUrl) : false;

  const mode = options.mode ?? 'agent';
  const modeTitle = mode === 'agent' ? 'Agent' : mode === 'handoff' ? 'Handoff' : 'Pro planning';
  console.log('');
  console.log(paint('bold', 'CodexPro ready'));
  if (options.root) console.log(`  Workspace  ${options.root}`);
  console.log(`  Mode       ${modeTitle}  tools=${options.toolMode ?? 'standard'}  write=${options.write ?? 'workspace'}  bash=${options.bash ?? 'safe'}`);
  console.log(`  Transcript bash=${options.bashTranscript ?? 'auto'}`);
  if (options.codexSessions && options.codexSessions !== 'off') console.log(`  Codex      sessions=${options.codexSessions}`);
  if (options.bashSession) console.log(`  Bash       session=${options.bashSession}${options.requireBashSession ? ' required' : ''}`);
  console.log(`  Connector  ${publicHttps ? 'public HTTPS' : 'local HTTP'}`);
  if (copied.ok) {
    console.log(`  URL        copied with ${copied.command}`);
    console.log(`  Server URL ${serverUrl}`);
  } else if (shouldCopy) {
    console.log('  URL        copy failed; copy manually:');
    console.log(serverUrl);
  } else if (options.copyUrl === false && publicHttps) {
    console.log('  URL        not copied; press c to copy or u to show');
  } else if (!publicHttps) {
    console.log('  URL        local HTTP only');
    console.log(serverUrl);
  }
  if (options.openChatgpt && !options.headless) {
    statusLine(opened ? 'ok' : 'warn', opened ? 'Opened ChatGPT connector settings' : 'Could not open ChatGPT automatically');
  }
  console.log('');
  if (options.connectionTest) {
    console.log(paint('bold', 'Connection test'));
    console.log('  1. In ChatGPT, open Settings -> Plugins and create a development plugin.');
    console.log('  2. Paste the Server URL above and choose Authentication: No Authentication.');
    console.log('  3. Watch this terminal for: [CodexPro] POST /mcp received');
    console.log('');
    console.log('  No POST /mcp     ChatGPT or the tunnel did not reach CodexPro.');
    console.log('  POST /mcp -> 401 The full Server URL, including codexpro_token, was not used.');
    console.log('  POST /mcp -> 2xx The MCP connection reached CodexPro successfully.');
    console.log('');
  }
  if (options.headless) {
    console.log(`CODEXPRO_READY ${serverUrl}`);
  } else {
    console.log('Next: press Enter to open ChatGPT, paste the copied Server URL, choose Authentication: None.');
    console.log('Keys: Enter open | c copy | o status | h help | q quit');
  }
  return { ...details, copied, opened, mode, toolMode: options.toolMode ?? 'standard' };
}

function printControlHelp() {
  console.log('');
  console.log('Controls');
  console.log('  Enter  open ChatGPT connector settings in your browser');
  console.log('  c      copy connector value (Tunnel ID or Server URL)');
  console.log('  u      print connector value only');
  console.log('  o      open local setup/status page');
  console.log('  p      print Create App fields');
  console.log('  m      print mode help');
  console.log('  h      show controls');
  console.log('  q      stop CodexPro');
  console.log('');
}

function printModeHelp() {
  console.log('');
  console.log('Modes');
  console.log('  codexpro start                 agent mode: read/write/edit/apply_patch/search/bash');
  console.log('  codexpro start --no-bash       agent mode without ChatGPT-triggered shell commands');
  console.log('  codexpro start --bash-session main --require-bash-session');
  console.log('  codexpro start --mode handoff  planning-only .ai-bridge handoff');
  console.log('  codexpro start --mode pro      export context for models without MCP tools');
  console.log('  codexpro start --tool-mode minimal   expose only the tight coding loop');
  console.log('  codexpro start --tool-mode full      expose every advanced compatibility tool');
  console.log('');
}

function printStableUrlHelp() {
  console.log('');
  console.log('Stable URL setup');
  console.log('');
  console.log('Quick tunnels change every restart. ChatGPT apps should use a stable URL.');
  console.log('');
  console.log('One-time Cloudflare setup with your domain:');
  console.log('  codexpro install-cloudflared');
  console.log('  ~/.codexpro/bin/cloudflared tunnel login');
  console.log('  ~/.codexpro/bin/cloudflared tunnel create codexpro');
  console.log('  ~/.codexpro/bin/cloudflared tunnel route dns codexpro codexpro.example.com');
  console.log('');
  console.log('Daily start:');
  console.log('  codexpro stable --hostname codexpro.example.com --tunnel-name codexpro --token keep-this-stable-token');
  console.log('');
  console.log('Ngrok alternative with a reserved domain:');
  console.log('  ngrok config add-authtoken <your-ngrok-token>');
  console.log('  codexpro ngrok --hostname your-domain.ngrok-free.dev --token keep-this-stable-token');
  console.log('');
  console.log('Tailscale Funnel alternative:');
  console.log('  tailscale funnel 8787');
  console.log('  codexpro tailscale --hostname your-device.your-tailnet.ts.net --token keep-this-stable-token');
  console.log('');
}

function compareMajorVersion(version, minimumMajor) {
  const major = Number(String(version).split('.')[0]);
  return Number.isFinite(major) && major >= minimumMajor;
}

function browserOpenCommand() {
  if (process.platform === 'darwin') return commandExists('open') ? 'open' : '';
  if (process.platform === 'win32') return 'cmd start';
  return commandExists('xdg-open') ? 'xdg-open' : '';
}

function clipboardCommand() {
  if (process.platform === 'darwin') return commandExists('pbcopy') ? 'pbcopy' : '';
  if (process.platform === 'win32') return 'clip';
  for (const command of ['wl-copy', 'xclip', 'xsel']) {
    if (commandExists(command)) return command;
  }
  return '';
}

function localOrPathCommand(command, localPath) {
  if (command && commandAvailable(command)) return command;
  if (localPath && executableFileExists(localPath)) return localPath;
  return '';
}

function doctorLine(status, label, detail = '') {
  const marker = status === 'ok' ? paint('green', 'OK') : status === 'warn' ? paint('yellow', 'WARN') : paint('red', 'FAIL');
  console.log(`${marker} ${label.padEnd(18)} ${detail}`);
}

async function runDoctor(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    usage();
    return;
  }

  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const profile = args.noProfile ? {} : loadWorkspaceProfile(root);
  const identity = buildIdentity();
  const effectiveArgs = { ...profile, ...args };
  const tunnel = optionValue(args, profile, 'tunnel', ['CODEXPRO_TUNNEL'], 'openai');
  const host = optionValue(args, profile, 'host', ['CODEXPRO_HOST'], '127.0.0.1');
  const port = String(optionValue(args, profile, 'port', ['CODEXPRO_PORT'], '8787'));
  const mode = optionValue(args, profile, 'mode', ['CODEXPRO_MODE'], 'agent');
  const bash = optionValue(args, profile, 'bash', ['CODEXPRO_BASH_MODE'], 'safe');
  const rawWrite = optionValue(args, profile, 'write', ['CODEXPRO_WRITE_MODE'], mode === 'agent' ? 'workspace' : 'handoff');
  let write = String(rawWrite);
  let writeError = '';
  try {
    write = effectiveWriteMode(mode, rawWrite);
  } catch (error) {
    writeError = error instanceof Error ? error.message : String(error);
  }
  const toolMode = optionValue(args, profile, 'toolMode', ['CODEXPRO_TOOL_MODE'], 'standard');
  const stableHostname = args.hostname
    ?? args.url
    ?? process.env.CODEXPRO_PUBLIC_HOSTNAME
    ?? process.env.CODEXPRO_HOSTNAME
    ?? process.env.NGROK_DOMAIN
    ?? (tunnel === 'ngrok' && profile.tunnel === 'openai' ? profile.ngrokFallbackHostname : profile.hostname)
    ?? '';
  const httpPath = path.join(projectRoot, 'dist', 'http.js');
  const serverPath = path.join(projectRoot, 'dist', 'server.js');
  const cloudflaredPath = localOrPathCommand(
    effectiveArgs.cloudflared ?? process.env.CLOUDFLARED_BIN ?? 'cloudflared',
    localCloudflaredPath()
  );
  const ngrokPath = localOrPathCommand(effectiveArgs.ngrok ?? process.env.NGROK_BIN ?? 'ngrok', '');
  const tailscalePath = localOrPathCommand(effectiveArgs.tailscale ?? process.env.TAILSCALE_BIN ?? 'tailscale', '');
  const clipboard = clipboardCommand();
  const browser = browserOpenCommand();
  let openaiTunnelId = '';
  let openaiTunnelIdError = '';
  let tunnelClientPath = '';
  let tunnelClientError = '';
  if (tunnel === 'openai') {
    try {
      openaiTunnelId = validateOpenAiTunnelId(optionValue(args, profile, 'openaiTunnelId', ['CONTROL_PLANE_TUNNEL_ID'], ''));
    } catch (error) {
      openaiTunnelIdError = error instanceof Error ? error.message : String(error);
    }
    try {
      tunnelClientPath = resolveTunnelClient({ tunnelClient: optionValue(args, profile, 'tunnelClient', ['TUNNEL_CLIENT_BIN'], '') });
    } catch (error) {
      tunnelClientError = error instanceof Error ? error.message : String(error);
    }
  }
  const checks = [];

  function record(status, label, detail) {
    checks.push(status);
    doctorLine(status, label, detail);
  }

  console.log('');
  printBox('CodexPro doctor', [
    labelValue('Workspace', root),
    labelValue('Mode', `${mode}  tools=${toolMode}  write=${write}  bash=${bash}`),
    labelValue('Tunnel', tunnel),
    labelValue('Package', `${identity.packageName} ${identity.version}`),
    labelValue('Build', `${identity.revision || 'unknown'} / ${identity.channel}`),
    ...(stableHostname ? [labelValue('Hostname', stableHostname)] : []),
    ...(profile.profilePath ? [labelValue('Profile', profile.profilePath)] : [])
  ]);

  record(compareMajorVersion(process.versions.node, 22) ? 'ok' : 'fail', 'Node', `v${process.versions.node} (requires >=22)`);
  record(fs.existsSync(httpPath) && fs.existsSync(serverPath) ? 'ok' : 'fail', 'Build artifacts', fs.existsSync(httpPath) ? 'dist ready' : 'missing dist/http.js; run npm install && npm run build');
  record(fs.existsSync(path.join(projectRoot, 'package.json')) ? 'ok' : 'fail', 'Package root', projectRoot);
  record(identity.version !== 'unknown' ? 'ok' : 'warn', 'Build provenance', `${identity.revision || 'revision unknown'} (${identity.channel})`);
  record(profile.profilePath ? 'ok' : 'warn', 'Saved profile', profile.profilePath ? profileSummary(profile) || profile.profilePath : 'none for this workspace');
  record(['agent', 'handoff', 'pro'].includes(mode) ? 'ok' : 'fail', 'Mode', ['agent', 'handoff', 'pro'].includes(mode) ? mode : '--mode must be agent, handoff, or pro');
  record(['off', 'safe', 'full'].includes(bash) ? 'ok' : 'fail', 'Bash mode', ['off', 'safe', 'full'].includes(bash) ? bash : '--bash must be off, safe, or full');
  record(!writeError && ['off', 'handoff', 'workspace'].includes(write) ? 'ok' : 'fail', 'Write mode', writeError || write);
  record(['minimal', 'standard', 'full'].includes(toolMode) ? 'ok' : 'fail', 'Tool mode', ['minimal', 'standard', 'full'].includes(toolMode) ? toolMode : '--tool-mode must be minimal, standard, or full');
  record(clipboard ? 'ok' : 'warn', 'Clipboard', clipboard || 'not found; URL will be printed for manual copy');
  record(browser ? 'ok' : 'warn', 'Browser open', browser || 'not found; open ChatGPT manually');

  let existingRuntimeOnPort = false;
  try {
    await assertPortAvailable(host, port);
    record('ok', 'Local port', `${host}:${port} available`);
  } catch (error) {
    const portOccupied = error instanceof Error && error.message === portInUseHelp(host, port);
    const active = portOccupied ? runtimeStatusForRoot(root) : null;
    if (active?.state === 'running' && active.runtime_pid && active.local_port === Number(port)) {
      existingRuntimeOnPort = true;
      record('warn', 'Local port', `${host}:${port} is occupied while this workspace has a recorded running CodexPro runtime (PID ${active.runtime_pid}). Do not launch a second instance; verify ownership with codexpro status.`);
    } else {
      record('fail', 'Local port', error instanceof Error ? error.message.split('\n')[0] : String(error));
    }
  }

  if (tunnel === 'openai') {
    record(openaiTunnelId && !openaiTunnelIdError ? 'ok' : 'fail', 'OpenAI tunnel ID', openaiTunnelId || openaiTunnelIdError);
    record(tunnelClientPath && !tunnelClientError ? 'ok' : 'fail', 'tunnel-client', tunnelClientPath || tunnelClientError);
    const runtimeKeySource = openAiRuntimeKeySource();
    record(runtimeKeySource.reference ? 'ok' : 'fail', 'OpenAI runtime key', runtimeKeySource.reference ? runtimeKeySource.description : runtimeKeySource.description + '; use a restricted key with Tunnels Read + Use');
  } else if (tunnel === 'none') {
    record('ok', 'Tunnel', 'local-only mode');
  } else if (tunnel === 'cloudflare') {
    record(cloudflaredPath ? 'ok' : 'warn', 'cloudflared', cloudflaredPath || 'missing now; codexpro start can auto-install unless --no-install-cloudflared is used');
  } else if (tunnel === 'cloudflare-named') {
    record(stableHostname ? 'ok' : 'fail', 'Hostname', stableHostname || 'required for Cloudflare stable mode');
    record(cloudflaredPath ? 'ok' : 'warn', 'cloudflared', cloudflaredPath || 'missing now; run codexpro install-cloudflared or pass --cloudflared');
    record(
      optionValue(args, profile, 'tunnelName', ['CLOUDFLARE_TUNNEL_NAME', 'CODEXPRO_TUNNEL_NAME'], '') ||
        optionValue(args, profile, 'cloudflareTokenFile', ['CLOUDFLARE_TUNNEL_TOKEN_FILE', 'CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN_FILE'], '') ||
        optionValue(args, profile, 'cloudflareConfig', ['CLOUDFLARE_TUNNEL_CONFIG', 'CODEXPRO_CLOUDFLARE_CONFIG'], '') ||
        optionValue(args, profile, 'cloudflareToken', ['CLOUDFLARE_TUNNEL_TOKEN', 'CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN'], '')
        ? 'ok'
        : 'fail',
      'Cloudflare setup',
      'needs tunnel name, config, token file, or tunnel token'
    );
  } else if (tunnel === 'ngrok') {
    record(stableHostname ? 'ok' : 'fail', 'Hostname', stableHostname || 'required for ngrok mode');
    record(ngrokPath ? 'ok' : 'fail', 'ngrok', ngrokPath || 'not found on PATH; install ngrok and run ngrok config add-authtoken <token>');
  } else if (tunnel === 'tailscale') {
    record(stableHostname ? 'ok' : 'fail', 'Hostname', stableHostname || 'required for Tailscale Funnel mode');
    record(tailscalePath ? 'ok' : 'fail', 'tailscale', tailscalePath || 'not found on PATH; install Tailscale and enable Funnel');
  } else {
    record('fail', 'Tunnel', `unknown tunnel mode: ${tunnel}`);
  }

  const failures = checks.filter((status) => status === 'fail').length;
  const warnings = checks.filter((status) => status === 'warn').length;
  console.log('');
  if (failures) {
    statusLine('warn', `${failures} blocker${failures === 1 ? '' : 's'} and ${warnings} warning${warnings === 1 ? '' : 's'} found.`);
    process.exitCode = 1;
    return;
  }
  statusLine('ok', existingRuntimeOnPort
    ? `Existing runtime detected; do not launch another instance. ${warnings} warning${warnings === 1 ? '' : 's'}.`
    : warnings ? `Ready with ${warnings} warning${warnings === 1 ? '' : 's'}.` : 'Ready.');
}

function normalizeSetupChoice(value, allowed, fallback) {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return fallback;
  const match = allowed.find((item) => item === normalized || item.startsWith(normalized));
  return match ?? fallback;
}

async function ask(rl, question, fallback = '') {
  const suffix = fallback ? ` ${paint('dim', `[${fallback}]`)}` : '';
  const hint = fallback ? `${paint('dim', '> Enter to proceed with default')}\n` : '';
  const answer = await rl.question(`${paint('cyan', '?')} ${question}${suffix}\n${hint}> `);
  return answer.trim() || fallback;
}

function tunnelChoiceFromProfile(profile, fallback = 'openai') {
  if (profile?.tunnel === 'openai') return 'openai';
  if (profile?.tunnel === 'ngrok') return 'ngrok';
  if (profile?.tunnel === 'cloudflare-named') return 'stable';
  if (profile?.tunnel === 'tailscale') return 'tailscale';
  if (profile?.tunnel === 'none') return 'local';
  if (profile?.tunnel === 'cloudflare') return 'cloudflare';
  return fallback;
}

function tunnelModeFromChoice(choice) {
  if (choice === 'openai') return 'openai';
  if (choice === 'quick' || choice === 'cloudflare') return 'cloudflare';
  if (choice === 'stable') return 'cloudflare-named';
  if (choice === 'tailscale') return 'tailscale';
  if (choice === 'local') return 'none';
  return choice;
}

function hasExplicitTunnelInput(args) {
  return Boolean(
    args.tunnel ||
    args.noProfile ||
    process.env.CODEXPRO_TUNNEL
  );
}

async function collectTunnelPreference(rl, defaults, profile, options = {}) {
  const defaultTunnel = options.defaultTunnel ?? tunnelChoiceFromProfile(profile, 'openai');
  const tunnelAnswer = await ask(rl, 'Tunnel: openai, ngrok, cloudflare, tailscale, stable, or local?', defaultTunnel);
  const tunnelChoice = normalizeSetupChoice(tunnelAnswer, ['openai', 'cloudflare', 'quick', 'ngrok', 'tailscale', 'stable', 'local'], defaultTunnel);
  const tunnel = tunnelModeFromChoice(tunnelChoice);
  let hostname = '';
  let tunnelName = '';
  let ngrokConfig = '';
  let cloudflareConfig = '';
  let cloudflareTokenFile = '';
  let openaiTunnelId = '';
  let tunnelClient = '';

  if (tunnel === 'openai') {
    openaiTunnelId = validateOpenAiTunnelId(await ask(rl, 'OpenAI tunnel ID', optionValue(defaults, profile, 'openaiTunnelId', ['CONTROL_PLANE_TUNNEL_ID'], '')));
    tunnelClient = optionValue(defaults, profile, 'tunnelClient', ['TUNNEL_CLIENT_BIN'], '');
  } else if (tunnel === 'ngrok') {
    hostname = await ask(
      rl,
      'Ngrok domain or URL, without /mcp',
      optionValue(defaults, profile, 'hostname', ['CODEXPRO_PUBLIC_HOSTNAME', 'CODEXPRO_HOSTNAME', 'NGROK_DOMAIN'], profile.tunnel === 'openai' ? profile.ngrokFallbackHostname ?? '' : '')
    );
    if (!hostname) throw new Error('Ngrok setup needs your reserved domain, for example name.ngrok-free.dev.');
    hostname = normalizePublicHostname(hostname);
    ngrokConfig = optionValue(defaults, profile, 'ngrokConfig', ['NGROK_CONFIG', 'CODEXPRO_NGROK_CONFIG'], profile.tunnel === 'openai' ? profile.ngrokFallbackConfig ?? '' : '');
  } else if (tunnel === 'cloudflare-named') {
    hostname = await ask(
      rl,
      'Stable Cloudflare hostname, without /mcp',
      optionValue(defaults, profile, 'hostname', ['CODEXPRO_PUBLIC_HOSTNAME', 'CODEXPRO_HOSTNAME'], '')
    );
    if (!hostname) throw new Error('Stable public URL setup needs a real hostname, for example codexpro.yourdomain.com.');
    hostname = normalizePublicHostname(hostname);
    tunnelName = await ask(rl, 'Cloudflare tunnel name', optionValue(defaults, profile, 'tunnelName', ['CODEXPRO_TUNNEL_NAME', 'CLOUDFLARE_TUNNEL_NAME'], 'codexpro'));
    cloudflareConfig = optionValue(defaults, profile, 'cloudflareConfig', ['CODEXPRO_CLOUDFLARE_CONFIG', 'CLOUDFLARE_TUNNEL_CONFIG'], '');
    cloudflareTokenFile = optionValue(defaults, profile, 'cloudflareTokenFile', ['CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN_FILE', 'CLOUDFLARE_TUNNEL_TOKEN_FILE'], '');
  } else if (tunnel === 'tailscale') {
    hostname = await ask(
      rl,
      'Tailscale Funnel hostname, without /mcp',
      optionValue(defaults, profile, 'hostname', ['CODEXPRO_PUBLIC_HOSTNAME', 'CODEXPRO_HOSTNAME', 'TAILSCALE_FUNNEL_HOSTNAME'], '')
    );
    if (!hostname) throw new Error('Tailscale setup needs your Funnel hostname, for example machine.tailnet.ts.net.');
    hostname = normalizePublicHostname(hostname);
  }

  return {
    tunnel,
    hostname,
    tunnelName,
    ngrokConfig,
    cloudflareConfig,
    cloudflareTokenFile,
    openaiTunnelId,
    tunnelClient
  };
}

function applyTunnelPreferenceToArgs(args, preference) {
  args.tunnel = preference.tunnel;
  if (preference.hostname) args.hostname = preference.hostname;
  if (preference.tunnelName) args.tunnelName = preference.tunnelName;
  if (preference.ngrokConfig) args.ngrokConfig = preference.ngrokConfig;
  if (preference.cloudflareConfig) args.cloudflareConfig = preference.cloudflareConfig;
  if (preference.cloudflareTokenFile) args.cloudflareTokenFile = preference.cloudflareTokenFile;
  if (preference.openaiTunnelId) args.openaiTunnelId = preference.openaiTunnelId;
  if (preference.tunnelClient) args.tunnelClient = preference.tunnelClient;
}

function profileFromPreference(root, args, profile, preference) {
  const mode = optionValue(args, profile, 'mode', ['CODEXPRO_MODE'], 'agent');
  const port = String(optionValue(args, profile, 'port', ['CODEXPRO_PORT'], '8787'));
  const bash = optionValue(args, profile, 'bash', ['CODEXPRO_BASH_MODE'], '');
  const bashTranscript = bashTranscriptOption(args, profile);
  const bashRuntime = bashRuntimeOption(args, profile);
  const bashExecutable = bashExecutableOption(args, profile);
  const gitExecutable = gitExecutableOption(args, profile);
  const codexSessions = codexSessionsOption(args, profile);
  const codexDir = optionValue(args, profile, 'codexDir', ['CODEXPRO_CODEX_DIR'], '');
  const { bashSession, requireBashSession } = bashSessionOptions(args, profile);
  const write = optionalWriteOption(args, profile, mode);
  const toolMode = optionValue(args, profile, 'toolMode', ['CODEXPRO_TOOL_MODE'], '');
  const widgetDomain = optionValue(args, profile, 'widgetDomain', ['CODEXPRO_WIDGET_DOMAIN'], '');
  const existingToken = optionValue(args, profile, 'token', ['CODEXPRO_HTTP_TOKEN', 'CODEBASE_BRIDGE_HTTP_TOKEN'], '');
  const token = preference.tunnel === 'none' ? existingToken : stableToken(existingToken);
  const allowedRoots = configuredProjectRoots(root, args, profile);
  return {
    port,
    mode,
    tunnel: preference.tunnel,
    ...(preference.hostname ? { hostname: preference.hostname } : {}),
    ...(preference.tunnelName ? { tunnelName: preference.tunnelName } : {}),
    ...(preference.ngrokConfig ? { ngrokConfig: preference.ngrokConfig } : {}),
    ...(preference.cloudflareConfig ? { cloudflareConfig: preference.cloudflareConfig } : {}),
    ...(preference.cloudflareTokenFile ? { cloudflareTokenFile: preference.cloudflareTokenFile } : {}),
    ...(preference.openaiTunnelId ? { openaiTunnelId: preference.openaiTunnelId } : {}),
    ...(preference.tunnelClient ? { tunnelClient: preference.tunnelClient } : {}),
    ...(preference.tunnel === 'openai' && (profile.tunnel === 'ngrok' ? profile.hostname : profile.ngrokFallbackHostname)
      ? { ngrokFallbackHostname: profile.tunnel === 'ngrok' ? profile.hostname : profile.ngrokFallbackHostname }
      : {}),
    ...(preference.tunnel === 'openai' && (profile.tunnel === 'ngrok' ? profile.ngrokConfig : profile.ngrokFallbackConfig)
      ? { ngrokFallbackConfig: profile.tunnel === 'ngrok' ? profile.ngrokConfig : profile.ngrokFallbackConfig }
      : {}),
    ...(token ? { token } : {}),
    ...(bash ? { bash } : {}),
    ...(bashTranscript !== 'auto' ? { bashTranscript } : {}),
    ...(bashRuntime !== 'auto' ? { bashRuntime } : {}),
    ...(bashExecutable ? { bashExecutable } : {}),
    ...(gitExecutable ? { gitExecutable } : {}),
    ...(codexSessions !== 'off' ? { codexSessions } : {}),
    ...(codexDir ? { codexDir } : {}),
    ...(bashSession ? { bashSession } : {}),
    ...(requireBashSession ? { requireBashSession: true } : {}),
    ...(write ? { write } : {}),
    ...(toolMode ? { toolMode } : {}),
    ...(widgetDomain ? { widgetDomain } : {}),
    ...toolCardsProfileEntry(args, profile),
    ...capabilityProfileEntries(args, profile),
    ...(allowedRoots.length ? { allowedRoots } : {}),
    ...(args.noInstallCloudflared ? { noInstallCloudflared: true } : {}),
    root
  };
}

async function maybeConfigureFirstRun(root, args, profile) {
  if (profile.profilePath || args.headless || !process.stdin.isTTY || !process.stdout.isTTY || process.env.CI || hasExplicitTunnelInput(args)) {
    return profile;
  }
  const expectedProfile = args.noProfile ? loadWorkspaceProfile(root) : profile;

  const reusableProfiles = listWorkspaceProfiles().filter((item) => item.root !== root);
  if (reusableProfiles.length) {
    const shown = reusableProfiles.slice(0, 9);
    printBox('Saved setups', [
      'No saved settings exist for this workspace, but CodexPro found saved setups from other workspaces.',
      ...shown.map((item, index) => profileOneLine(item, index + 1)),
      'Use a number to reuse one here, or type new to choose a fresh tunnel.'
    ]);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await ask(rl, 'Use saved setup number, or new?', shown.length === 1 ? '1' : 'new');
      const normalized = answer.trim().toLowerCase();
      const selectedIndex = Number(normalized);
      if (Number.isInteger(selectedIndex) && selectedIndex >= 1 && selectedIndex <= shown.length) {
        const selected = shown[selectedIndex - 1];
        const payload = reusableProfilePayload(selected, {
          port: String(optionValue(args, selected, 'port', ['CODEXPRO_PORT'], selected.port ?? '8787')),
          mode: optionValue(args, selected, 'mode', ['CODEXPRO_MODE'], selected.mode ?? 'agent')
        }, expectedProfile);
        const savedPath = saveWorkspaceProfile(root, payload, expectedProfile);
        statusLine('ok', `Saved workspace settings from ${selected.root}: ${savedPath}`);
        return loadWorkspaceProfile(root);
      }
    } finally {
      rl.close();
    }
  }

  printBox('First run setup', [
    'No saved tunnel preference exists for this workspace.',
    'Choose once now. CodexPro will reuse this choice on future codexpro start runs until you change or delete it with codexpro settings.'
  ]);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const preference = await collectTunnelPreference(rl, args, profile, { defaultTunnel: 'openai' });
    applyTunnelPreferenceToArgs(args, preference);
    const saveAnswer = await ask(rl, 'Save this as the default for this workspace?', 'yes');
    if (!['n', 'no'].includes(saveAnswer.trim().toLowerCase())) {
      const savedPath = saveWorkspaceProfile(root, profileFromPreference(root, args, profile, preference), expectedProfile);
      statusLine('ok', `Saved workspace settings: ${savedPath}`);
      return loadWorkspaceProfile(root);
    }
    return profileFromPreference(root, args, profile, preference);
  } finally {
    rl.close();
  }
}

function commandPreview(args) {
  return shellCommandPreview(['codexpro', ...args]);
}

async function runSetupWizard(argv) {
  if (!process.stdin.isTTY) {
    throw new Error('codexpro setup needs an interactive terminal. Use codexpro start --root /path/to/repo for non-interactive scripts.');
  }
  const defaults = parseArgs(argv);
  const defaultRoot = path.resolve(expandHome(defaults.root ?? process.env.CODEXPRO_ROOT ?? process.cwd()));

  printBox('CodexPro setup', [
    'This wizard prepares a ChatGPT connector for the folder you choose.',
    'Press Enter to accept defaults. Stable tunnel choices are saved per workspace under ~/.codexpro.'
  ]);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const rootInput = await ask(rl, 'Where is your project located?', defaultRoot);
    const root = realDir(rootInput);
    const expectedProfile = loadWorkspaceProfile(root);
    const profile = defaults.noProfile ? {} : expectedProfile;
    if (profile.profilePath) {
      statusLine('ok', `Loaded saved profile: ${profile.profilePath}`);
      printSavedProfileHint(profile);
    }

    const savedTunnel = optionValue(defaults, profile, 'tunnel', ['CODEXPRO_TUNNEL'], 'openai');
    const defaultTunnel = savedTunnel === 'openai'
      ? 'openai'
      : savedTunnel === 'cloudflare-named'
      ? 'stable'
      : savedTunnel === 'ngrok'
        ? 'ngrok'
        : savedTunnel === 'tailscale'
          ? 'tailscale'
          : savedTunnel === 'none'
            ? 'local'
            : savedTunnel === 'cloudflare'
              ? 'quick'
              : 'openai';
    const defaultPort = String(optionValue(defaults, profile, 'port', ['CODEXPRO_PORT'], '8787'));
    const defaultMode = normalizeSetupChoice(optionValue(defaults, profile, 'mode', ['CODEXPRO_MODE'], 'agent'), ['agent', 'handoff', 'pro'], 'agent');

    const port = normalizePort(await ask(rl, 'Which local port should CodexPro use?', defaultPort));
    const modeAnswer = await ask(rl, 'Mode: agent, handoff, or pro?', defaultMode);
    const mode = normalizeSetupChoice(modeAnswer, ['agent', 'handoff', 'pro'], defaultMode);

    printBox('ChatGPT connection', [
      'OpenAI Secure MCP Tunnel is the recommended default and does not expose a public inbound MCP URL.',
      'openai = use OpenAI Secure MCP Tunnel with a Platform tunnel ID.',
      'quick  = CodexPro creates a Cloudflare quick tunnel for demos and local work.',
      'stable = use your own domain with a Cloudflare named tunnel so the ChatGPT app URL does not change.',
      'ngrok  = use your ngrok free dev domain, for example https://name.ngrok-free.dev.',
      'tailscale = use Tailscale Funnel, for example https://device.tailnet.ts.net.',
      'local  = no tunnel, only useful for local MCP clients that can reach 127.0.0.1.'
    ]);

    const tunnelAnswer = await ask(rl, 'Connection: openai, ngrok, quick, stable, tailscale, or local?', defaultTunnel);
    const tunnelChoice = normalizeSetupChoice(tunnelAnswer, ['openai', 'ngrok', 'quick', 'stable', 'tailscale', 'local'], defaultTunnel);
    const args = ['start', '--root', root, '--port', port, '--mode', mode];
    const bash = optionValue(defaults, profile, 'bash', ['CODEXPRO_BASH_MODE'], '');
    const bashTranscript = bashTranscriptOption(defaults, profile);
    const codexSessions = codexSessionsOption(defaults, profile);
    const codexDir = optionValue(defaults, profile, 'codexDir', ['CODEXPRO_CODEX_DIR'], '');
    const write = optionalWriteOption(defaults, profile, mode);
    const toolMode = optionalChoice('tool-mode', optionValue(defaults, profile, 'toolMode', ['CODEXPRO_TOOL_MODE'], ''), ['minimal', 'standard', 'full']);
    const widgetDomain = optionValue(defaults, profile, 'widgetDomain', ['CODEXPRO_WIDGET_DOMAIN'], '');
    const toolCardsEntry = toolCardsProfileEntry(defaults, profile);
    if (bash) args.push('--bash', bash);
    if (bashTranscript !== 'auto') args.push('--bash-transcript', bashTranscript);
    if (codexSessions !== 'off') args.push('--codex-sessions', codexSessions);
    if (codexDir) args.push('--codex-dir', codexDir);
    const { bashSession, requireBashSession } = bashSessionOptions(defaults, profile);
    if (bashSession) args.push('--bash-session', bashSession);
    if (requireBashSession) args.push('--require-bash-session');
    if (write) args.push('--write', write);
    if (toolMode) args.push('--tool-mode', toolMode);
    if (widgetDomain) args.push('--widget-domain', widgetDomain);
    args.push(...toolCardsCliArgs(defaults, profile));
    if (defaults.noInstallCloudflared) args.push('--no-install-cloudflared');
    if (defaults.openChatgpt) args.push('--open-chatgpt');
    if (defaults.noCopyUrl) args.push('--no-copy-url');

    let profileTunnel = 'openai';
    let profileHostname = '';
    let profileTunnelName = '';
    let profileNgrokConfig = '';
    let profileCloudflareConfig = '';
    let profileCloudflareTokenFile = '';
    let profileOpenAiTunnelId = '';
    let profileTunnelClient = '';
    let profileToken = optionValue(defaults, profile, 'token', ['CODEXPRO_HTTP_TOKEN', 'CODEBASE_BRIDGE_HTTP_TOKEN'], '');

    if (tunnelChoice === 'openai') {
      profileTunnel = 'openai';
      profileOpenAiTunnelId = validateOpenAiTunnelId(await ask(rl, 'OpenAI tunnel ID', optionValue(defaults, profile, 'openaiTunnelId', ['CONTROL_PLANE_TUNNEL_ID'], '')));
      profileTunnelClient = optionValue(defaults, profile, 'tunnelClient', ['TUNNEL_CLIENT_BIN'], '');
      args.push('--tunnel', 'openai', '--openai-tunnel-id', profileOpenAiTunnelId);
      if (profileTunnelClient) args.push('--tunnel-client', profileTunnelClient);
    } else if (tunnelChoice === 'local') {
      profileTunnel = 'none';
      args.push('--tunnel', 'none');
    } else if (tunnelChoice === 'stable') {
      profileTunnel = 'cloudflare-named';
      let hostname = await ask(
        rl,
        'Stable Cloudflare hostname, without /mcp',
        optionValue(defaults, profile, 'hostname', ['CODEXPRO_PUBLIC_HOSTNAME', 'CODEXPRO_HOSTNAME'], '')
      );
      if (!hostname) throw new Error('Stable public URL setup needs a real hostname, for example codexpro.yourdomain.com.');
      hostname = normalizePublicHostname(hostname);
      profileHostname = hostname;
      const tunnelName = await ask(rl, 'Cloudflare tunnel name', optionValue(defaults, profile, 'tunnelName', ['CODEXPRO_TUNNEL_NAME', 'CLOUDFLARE_TUNNEL_NAME'], 'codexpro'));
      profileTunnelName = tunnelName;
      args.push('--tunnel', 'cloudflare-named', '--hostname', hostname, '--tunnel-name', tunnelName);
      profileCloudflareConfig = optionValue(defaults, profile, 'cloudflareConfig', ['CODEXPRO_CLOUDFLARE_CONFIG', 'CLOUDFLARE_TUNNEL_CONFIG'], '');
      profileCloudflareTokenFile = optionValue(defaults, profile, 'cloudflareTokenFile', ['CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN_FILE', 'CLOUDFLARE_TUNNEL_TOKEN_FILE'], '');
      if (profileCloudflareConfig) args.push('--cloudflare-config', profileCloudflareConfig);
      if (profileCloudflareTokenFile) args.push('--cloudflare-token-file', profileCloudflareTokenFile);
    } else if (tunnelChoice === 'ngrok') {
      profileTunnel = 'ngrok';
      let hostname = await ask(
        rl,
        'Ngrok domain or URL, without /mcp',
        optionValue(defaults, profile, 'hostname', ['CODEXPRO_PUBLIC_HOSTNAME', 'CODEXPRO_HOSTNAME', 'NGROK_DOMAIN'], '')
      );
      if (!hostname) throw new Error('Ngrok setup needs your reserved domain, for example name.ngrok-free.dev.');
      hostname = normalizePublicHostname(hostname);
      profileHostname = hostname;
      args.push('--tunnel', 'ngrok', '--hostname', hostname);
      const ngrokConfig = optionValue(defaults, profile, 'ngrokConfig', ['NGROK_CONFIG', 'CODEXPRO_NGROK_CONFIG'], '');
      if (ngrokConfig) {
        profileNgrokConfig = ngrokConfig;
        args.push('--ngrok-config', ngrokConfig);
      }
    } else if (tunnelChoice === 'tailscale') {
      profileTunnel = 'tailscale';
      let hostname = await ask(
        rl,
        'Tailscale Funnel hostname, without /mcp',
        optionValue(defaults, profile, 'hostname', ['CODEXPRO_PUBLIC_HOSTNAME', 'CODEXPRO_HOSTNAME', 'TAILSCALE_FUNNEL_HOSTNAME'], '')
      );
      if (!hostname) throw new Error('Tailscale setup needs your Funnel hostname, for example machine.tailnet.ts.net.');
      hostname = normalizePublicHostname(hostname);
      profileHostname = hostname;
      args.push('--tunnel', 'tailscale', '--hostname', hostname);
    } else {
      profileTunnel = 'cloudflare';
      args.push('--tunnel', 'cloudflare');
    }

    if (profileTunnel !== 'none') {
      profileToken = await ask(rl, 'CodexPro auth token for this workspace', stableToken(profileToken));
      if (profileToken) args.push('--token', profileToken);
    }

    const saveDefault = defaults.noSaveConfig ? 'no' : 'yes';
    const saveAnswer = await ask(rl, 'Save this setup for future runs from this workspace?', saveDefault);
    const shouldSave = !['n', 'no'].includes(saveAnswer.trim().toLowerCase());
    if (shouldSave) {
      const allowedRoots = configuredProjectRoots(root, defaults, profile);
      const savedPath = saveWorkspaceProfile(root, {
        port,
        mode,
        tunnel: profileTunnel,
        ...(profileHostname ? { hostname: profileHostname } : {}),
        ...(profileTunnelName ? { tunnelName: profileTunnelName } : {}),
        ...(profileNgrokConfig ? { ngrokConfig: profileNgrokConfig } : {}),
        ...(profileCloudflareConfig ? { cloudflareConfig: profileCloudflareConfig } : {}),
        ...(profileCloudflareTokenFile ? { cloudflareTokenFile: profileCloudflareTokenFile } : {}),
        ...(profileOpenAiTunnelId ? { openaiTunnelId: profileOpenAiTunnelId } : {}),
        ...(profileTunnelClient ? { tunnelClient: profileTunnelClient } : {}),
        ...(profile.tunnel === 'ngrok' && profile.hostname ? { ngrokFallbackHostname: profile.hostname } : profile.ngrokFallbackHostname ? { ngrokFallbackHostname: profile.ngrokFallbackHostname } : {}),
        ...(profile.tunnel === 'ngrok' && profile.ngrokConfig ? { ngrokFallbackConfig: profile.ngrokConfig } : profile.ngrokFallbackConfig ? { ngrokFallbackConfig: profile.ngrokFallbackConfig } : {}),
        ...(profileToken ? { token: profileToken } : {}),
        ...(bash ? { bash } : {}),
        ...(bashTranscript !== 'auto' ? { bashTranscript } : {}),
        ...(codexSessions !== 'off' ? { codexSessions } : {}),
        ...(codexDir ? { codexDir } : {}),
        ...(bashSession ? { bashSession } : {}),
        ...(requireBashSession ? { requireBashSession: true } : {}),
        ...(write ? { write } : {}),
        ...(toolMode ? { toolMode } : {}),
        ...(widgetDomain ? { widgetDomain } : {}),
        ...toolCardsEntry,
        ...capabilityProfileEntries(defaults, profile),
        ...(allowedRoots.length ? { allowedRoots } : {}),
        ...(defaults.noInstallCloudflared ? { noInstallCloudflared: true } : {})
      }, expectedProfile);
      statusLine('ok', `Saved workspace profile: ${savedPath}`);
    }

    const startAnswer = await ask(rl, 'Start CodexPro now?', 'yes');
    const shouldStart = !['n', 'no'].includes(startAnswer.trim().toLowerCase());
    console.log('');
    console.log(paint('bold', 'Command'));
    console.log(`  ${commandPreview(args)}`);
    console.log('');
    if (!shouldStart) {
      console.log('Setup complete. Run the command above when you are ready.');
      return null;
    }
    return args;
  } finally {
    rl.close();
  }
}

function printProfile(root, profile) {
  const bash = optionValue({}, profile, 'bash', ['CODEXPRO_BASH_MODE'], 'safe');
  const nextAccessProfile = profile.accessProfile ?? (bash === 'full' ? 'legacy-full' : ['safe', 'off'].includes(bash) ? 'safe' : 'invalid Bash setting');
  const accessRows = [labelValue('Next-launch access profile', nextAccessProfile), 'Set a persistent preference locally with settings set --access-profile safe|full|unrestricted; start flags override once.'];
  if (!profile.profilePath) {
    printBox('CodexPro settings', [
      labelValue('Workspace', root),
      'No saved settings for this workspace.',
      ...accessRows,
      'Run codexpro settings set or codexpro setup to save a tunnel preference.'
    ]);
    return;
  }
  const safe = sanitizedProfile(profile);
  printBox('CodexPro settings', [
    labelValue('Workspace', root),
    labelValue('Profile', profile.profilePath),
    ...accessRows,
    ...(safe.accessProfile === 'unrestricted' ? [labelValue('Saved host scopes', [root,...(safe.hostScopeRoots ?? [])].join(', '))] : []),
    labelValue('Tunnel', safe.tunnel ?? 'openai'),
    ...(safe.openaiTunnelId ? [labelValue('OpenAI tunnel ID', safe.openaiTunnelId)] : []),
    ...(safe.tunnelClient ? [labelValue('Tunnel client', safe.tunnelClient)] : []),
    ...(safe.ngrokFallbackHostname ? [labelValue('ngrok fallback', safe.ngrokFallbackHostname)] : []),
    ...(safe.hostname ? [labelValue('Hostname', safe.hostname)] : []),
    ...(safe.tunnelName ? [labelValue('Tunnel name', safe.tunnelName)] : []),
    ...(safe.ngrokConfig ? [labelValue('Ngrok config', safe.ngrokConfig)] : []),
    ...(safe.cloudflareConfig ? [labelValue('Cloudflare cfg', safe.cloudflareConfig)] : []),
    ...(safe.cloudflareTokenFile ? [labelValue('CF token file', safe.cloudflareTokenFile)] : []),
    ...(safe.port ? [labelValue('Port', safe.port)] : []),
    ...(safe.mode ? [labelValue('Mode', safe.mode)] : []),
    ...(safe.bash ? [labelValue('Bash', safe.bash)] : []),
    ...(safe.write ? [labelValue('Write', safe.write)] : []),
    ...(safe.toolMode ? [labelValue('Tool mode', safe.toolMode)] : []),
    ...(safe.toolCards !== undefined ? [labelValue('Tool cards', safe.toolCards ? 'on' : 'off')] : []),
    labelValue('Analysis', safe.analysisEnabled === undefined ? 'on' : safe.analysisEnabled ? 'on' : 'off'),
    labelValue('Artifact export', safe.artifactExportEnabled ? 'on' : 'off'),
    labelValue('Local service probe', safe.localServiceProbeEnabled ? 'on (Full mode)' : 'off'),
    labelValue('Durable Goals', safe.goalsEnabled ? 'on' : 'off'),
    labelValue('CodeGraph', safe.codeGraphEnabled ? 'on' : 'off'),
    labelValue('LSP', safe.lspEnabled ? 'on' : 'off'),
    labelValue('Git push', safe.allowGitPush ? 'on' : 'off'),
    labelValue('Environment inheritance', safe.inheritEnv ? 'on' : 'off'),
    labelValue('Bash transcript', safe.bashTranscript ?? 'auto'),
    labelValue('Bash runtime', safe.bashRuntime ?? 'auto'),
    ...(safe.bashExecutable ? [labelValue('Bash executable', safe.bashExecutable)] : []),
    ...(safe.gitExecutable ? [labelValue('Git executable', safe.gitExecutable)] : []),
    labelValue('Codex sessions', safe.codexSessions ?? 'off'),
    ...(safe.codexDir ? [labelValue('Codex dir', safe.codexDir)] : []),
    ...(safe.bashSession ? [labelValue('Bash session', `${safe.bashSession}${safe.requireBashSession ? ' required' : ''}`)] : []),
    ...(safe.widgetDomain ? [labelValue('Widget origin', safe.widgetDomain)] : []),
    ...(Array.isArray(safe.allowedRoots) && safe.allowedRoots.length
      ? [labelValue('Projects', safe.allowedRoots.join(', '))]
      : []),
    ...(safe.noInstallCloudflared ? [labelValue('cloudflared', 'manual install only')] : []),
    ...(safe.token ? [labelValue('Token', safe.token)] : []),
    ...(safe.cloudflareToken ? [labelValue('Cloudflare token', safe.cloudflareToken)] : [])
  ]);
}

function printProfileList(profiles = listWorkspaceProfiles()) {
  if (!profiles.length) {
    printBox('CodexPro saved setups', [
      'No saved workspace settings found.',
      'Run codexpro setup or codexpro settings set to create one.'
    ]);
    return;
  }
  printBox('CodexPro saved setups', profiles.slice(0, 50).map((profile, index) => profileOneLine(profile, index + 1)));
}

function printProfilesJson(profiles) {
  console.log(JSON.stringify(profiles.map((profile) => sanitizedProfile(profile)), null, 2));
}

function runProfiles(argv) {
  const action = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'list';
  const args = parseArgs(action === 'list' ? argv : argv.slice(1));
  const profiles = listWorkspaceProfiles();
  if (action === 'list' || action === 'ls') {
    if (args.json) {
      printProfilesJson(profiles);
      return;
    }
    printProfileList(profiles);
    return;
  }
  if (action === 'show') {
    const root = realDir(args.current ? (process.env.CODEXPRO_ROOT ?? process.cwd()) : (args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd()));
    const profile = loadWorkspaceProfile(root);
    if (args.json) {
      console.log(JSON.stringify(sanitizedProfile(profile), null, 2));
      return;
    }
    printProfile(root, profile);
    return;
  }
  throw new Error(`Unknown profiles action: ${action}`);
}

async function saveSettingsFromArgs(root, args, profile, accessPreference, expectedProfile = profile) {
  if (args.cloudflareToken !== undefined) {
    throw new Error('codexpro settings set does not save raw --cloudflare-token. Save it to a local file and use --cloudflare-token-file <path>; start still accepts --cloudflare-token for a single launch.');
  }
  const tunnel = optionValue(args, profile, 'tunnel', ['CODEXPRO_TUNNEL'], profile.tunnel ?? 'openai');
  if (!['openai', 'none', 'cloudflare', 'cloudflare-named', 'ngrok', 'tailscale'].includes(tunnel)) {
    throw new Error('--tunnel must be openai, none, cloudflare, cloudflare-named, ngrok, or tailscale');
  }
  const needsHostname = tunnel === 'ngrok' || tunnel === 'cloudflare-named' || tunnel === 'tailscale';
  const profileHostname = tunnel === 'ngrok' && profile.tunnel === 'openai'
    ? profile.ngrokFallbackHostname ?? profile.hostname ?? ''
    : profile.hostname ?? '';
  const rawHostname = needsHostname ? (args.hostname ?? args.url ?? profileHostname) : '';
  const hostname = needsHostname ? normalizePublicHostname(rawHostname) : String(rawHostname ?? '').trim();
  if (needsHostname && !hostname) {
    throw new Error('--hostname is required for ngrok, cloudflare-named, and tailscale settings.');
  }
  const mode = optionValue(args, profile, 'mode', ['CODEXPRO_MODE'], profile.mode ?? 'agent');
  if (!['agent', 'handoff', 'pro'].includes(mode)) {
    throw new Error('--mode must be agent, handoff, or pro');
  }
  const toolMode = optionalChoice('tool-mode', optionValue(args, profile, 'toolMode', ['CODEXPRO_TOOL_MODE'], profile.toolMode ?? ''), ['minimal', 'standard', 'full']);
  const widgetDomain = optionValue(args, profile, 'widgetDomain', ['CODEXPRO_WIDGET_DOMAIN'], profile.widgetDomain ?? '');
  const port = normalizePort(optionValue(args, profile, 'port', ['CODEXPRO_PORT'], profile.port ?? '8787'));
  const bashTranscript = bashTranscriptOption(args, profile);
  const bashRuntime = bashRuntimeOption(args, profile);
  const bashExecutable = bashExecutableOption(args, profile);
  const gitExecutable = gitExecutableOption(args, profile);
  const codexSessions = codexSessionsOption(args, profile);
  const codexDir = optionValue(args, profile, 'codexDir', ['CODEXPRO_CODEX_DIR'], profile.codexDir ?? '');
  const { bashSession, requireBashSession } = bashSessionOptions(args, profile);
  const write = writeOption(args, profile, mode);
  const bash = optionalChoice('bash', optionValue(args, profile, 'bash', ['CODEXPRO_BASH_MODE'], profile.bash ?? ''), ['off', 'safe', 'full']);
  const tunnelName = tunnel === 'cloudflare-named' ? (args.tunnelName ?? profile.tunnelName ?? '') : '';
  const openaiTunnelId = tunnel === 'openai'
    ? validateOpenAiTunnelId(optionValue(args, profile, 'openaiTunnelId', ['CONTROL_PLANE_TUNNEL_ID'], ''))
    : '';
  const tunnelClient = tunnel === 'openai'
    ? resolveTunnelClient({ tunnelClient: optionValue(args, profile, 'tunnelClient', ['TUNNEL_CLIENT_BIN'], '') })
    : '';
  const ngrokConfig = tunnel === 'ngrok'
    ? resolveConfigPath(root, optionValue(args, profile, 'ngrokConfig', ['NGROK_CONFIG', 'CODEXPRO_NGROK_CONFIG'], profile.tunnel === 'openai' ? profile.ngrokFallbackConfig ?? '' : ''))
    : '';
  const cloudflareConfig = tunnel === 'cloudflare-named'
    ? resolveConfigPath(root, optionValue(args, profile, 'cloudflareConfig', ['CODEXPRO_CLOUDFLARE_CONFIG', 'CLOUDFLARE_TUNNEL_CONFIG'], ''))
    : '';
  const cloudflareTokenFile = tunnel === 'cloudflare-named'
    ? resolveConfigPath(root, optionValue(args, profile, 'cloudflareTokenFile', ['CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN_FILE', 'CLOUDFLARE_TUNNEL_TOKEN_FILE'], ''))
    : '';
  const token = tunnel === 'none'
    ? optionValue(args, profile, 'token', ['CODEXPRO_HTTP_TOKEN', 'CODEBASE_BRIDGE_HTTP_TOKEN'], profile.token ?? '')
    : stableToken(optionValue(args, profile, 'token', ['CODEXPRO_HTTP_TOKEN', 'CODEBASE_BRIDGE_HTTP_TOKEN'], profile.token ?? ''));
  const allowedRoots = configuredProjectRoots(root, accessPreference?.accessProfile === 'unrestricted' ? {...args,allowRoots:[],clearProjects:false} : args, expectedProfile);
  const ngrokFallbackHostname = tunnel === 'openai'
    ? (profile.tunnel === 'ngrok' ? profile.hostname : profile.ngrokFallbackHostname) ?? ''
    : profile.ngrokFallbackHostname ?? '';
  const ngrokFallbackConfig = tunnel === 'openai'
    ? (profile.tunnel === 'ngrok' ? profile.ngrokConfig : profile.ngrokFallbackConfig) ?? ''
    : profile.ngrokFallbackConfig ?? '';
  const savedPath = saveWorkspaceProfile(root, {
    ...(accessPreference ?? {}),
    port,
    mode,
    tunnel,
    ...(hostname ? { hostname } : {}),
    ...(tunnelName ? { tunnelName } : {}),
    ...(ngrokConfig ? { ngrokConfig } : {}),
    ...(cloudflareConfig ? { cloudflareConfig } : {}),
    ...(cloudflareTokenFile ? { cloudflareTokenFile } : {}),
    ...(openaiTunnelId ? { openaiTunnelId } : {}),
    ...(tunnelClient ? { tunnelClient } : {}),
    ...(ngrokFallbackHostname ? { ngrokFallbackHostname } : {}),
    ...(ngrokFallbackConfig ? { ngrokFallbackConfig } : {}),
    ...(token ? { token } : {}),
    ...(bash ? { bash } : {}),
    ...(bashTranscript !== 'auto' ? { bashTranscript } : {}),
    ...(bashRuntime !== 'auto' ? { bashRuntime } : {}),
    ...(bashExecutable ? { bashExecutable } : {}),
    ...(gitExecutable ? { gitExecutable } : {}),
    ...(codexSessions !== 'off' ? { codexSessions } : {}),
    ...(codexDir ? { codexDir } : {}),
    ...(bashSession ? { bashSession } : {}),
    ...(requireBashSession ? { requireBashSession: true } : {}),
    ...(mode !== 'agent' || args.write !== undefined || profile.write ? { write } : {}),
    ...(toolMode ? { toolMode } : {}),
    ...(widgetDomain ? { widgetDomain } : {}),
    ...toolCardsProfileEntry(args, profile),
    ...capabilityProfileEntries(args, profile),
    ...(allowedRoots.length ? { allowedRoots } : {}),
    ...(args.noInstallCloudflared ?? profile.noInstallCloudflared ? { noInstallCloudflared: true } : {})
  }, expectedProfile);
  statusLine('ok', `Saved workspace settings: ${savedPath}`);
  printProfile(root, loadWorkspaceProfile(root));
}

async function chooseReusableProfile(rl, currentRoot, profiles = listWorkspaceProfiles()) {
  const reusable = profiles.filter((item) => item.root !== currentRoot);
  if (!reusable.length) return null;
  printProfileList(reusable);
  const answer = await ask(rl, 'Use saved setup number?', reusable.length === 1 ? '1' : '');
  const selectedIndex = Number(answer.trim());
  if (!Number.isInteger(selectedIndex) || selectedIndex < 1 || selectedIndex > reusable.length) {
    throw new Error('Invalid saved setup number.');
  }
  return reusable[selectedIndex - 1];
}

async function runTrust(argv) {
  const action = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
  const args = parseArgs(action === 'status' && (!argv[0] || argv[0].startsWith('--')) ? argv : argv.slice(1));
  if (args.help) {
    console.log('Usage: codexpro trust status|hooks --root /path/to/repo');
    return;
  }
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const trustModule = await import(pathToFileURL(path.join(projectRoot, 'dist', 'projectTrust.js')).href);
  const trustDir = process.env.CODEXPRO_TRUST_DIR || undefined;
  if (action === 'status') {
    const status = await trustModule.projectTrustStatus(root, undefined, trustDir);
    printBox('CodexPro project trust', [
      labelValue('Workspace', root),
      labelValue('Hook file', status.hookPresent ? '.codexpro-hooks.json' : 'not present'),
      labelValue('Trusted', status.trusted ? 'yes' : 'no'),
      ...(status.changed ? [labelValue('State', 'hook file changed; trust is stale')] : [])
    ]);
    return;
  }
  if (action === 'hooks') {
    const status = await trustModule.trustProjectHooks(root, trustDir);
    statusLine('ok', `Trusted .codexpro-hooks.json for ${root} at its current SHA-256 fingerprint.`);
    if (!status.trusted) throw new Error('Project hook trust was not persisted.');
    return;
  }
  throw new Error(`Unknown trust action: ${action}`);
}

async function runProjectHooksCommand(argv) {
  const action = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
  const args = parseArgs(argv.slice(action === argv[0] ? 1 : 0));
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const trustDir = process.env.CODEXPRO_TRUST_DIR || undefined;
  const store = await import(pathToFileURL(path.join(projectRoot, 'dist', 'hooks', 'store.js')).href);
  const trust = await import(pathToFileURL(path.join(projectRoot, 'dist', 'projectTrust.js')).href);
  if (args.help) {
    console.log('Usage: codexpro hooks project status|init|add|enable|disable --root <workspace>');
    console.log('add: --event <event> --exec <executable> --args-json <JSON-array> [--timeout-ms <ms>]');
    console.log('enable: --sha256 <reviewed fingerprint> or interactive confirmation');
    return;
  }
  if (action === 'disable') {
    await trust.revokeProjectHooks(root, trustDir);
    statusLine('ok', 'Project hook trust revoked; configuration retained.');
    return;
  }
  if (action === 'init') {
    await store.createProjectHookFile(root);
    statusLine('ok', 'Created .codexpro-hooks.json without granting trust.');
    return;
  }
  if (action === 'add') {
    let event = args.event, executable = args.exec, rawArgs = args.argsJson, timeout = args.timeoutMs;
    if (!event || !executable) {
      if (!process.stdin.isTTY) throw new Error('Non-interactive hook addition requires --event and --exec.');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        event = event || await ask(rl, 'Hook event (session_start, before_tool, after_tool, task_end)?', 'before_tool');
        executable = executable || await ask(rl, 'Executable (no shell interpolation)?');
        rawArgs = rawArgs ?? await ask(rl, 'Arguments as a JSON array?', '[]');
        timeout = timeout ?? await ask(rl, 'Timeout in milliseconds?', '5000');
      } finally { rl.close(); }
    }
    let hookArgs;
    try { hookArgs = JSON.parse(rawArgs ?? '[]'); } catch { throw new Error('Hook arguments must be a JSON array of strings.'); }
    if (!Array.isArray(hookArgs) || !hookArgs.every(value => typeof value === 'string')) throw new Error('Hook arguments must be a JSON array of strings.');
    const result = await store.addProjectHook(root, event, { command: executable, args: hookArgs, ...(timeout !== undefined ? { timeoutMs: Number(timeout) } : {}) });
    console.log('Hook configuration saved, not trusted. Review the exact configuration before enabling. SHA-256: ' + result.sha256);
    return;
  }
  const loaded = await store.readHookConfig(root);
  const status = await trust.projectTrustStatus(root, loaded?.bytes, trustDir);
  if (action === 'status' || action === 'list') {
    console.log(JSON.stringify({ ...status, config: loaded?.config ?? null }, null, 2));
    return;
  }
  if (action !== 'enable') throw new Error('Unknown project hook action.');
  if (!loaded) throw new Error('Create or add a hook first.');
  let expected = args.sha256;
  if (!expected) {
    if (!process.stdin.isTTY) throw new Error('Non-interactive enablement requires the reviewed --sha256 fingerprint.');
    console.log(JSON.stringify(loaded.config, null, 2));
    console.log('These executables run with your local account privileges. Review their scripts and arguments.');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { if ((await ask(rl, 'Enable this exact configuration? (yes/no)', 'no')).toLowerCase() !== 'yes') return; }
    finally { rl.close(); }
    expected = loaded.sha256;
  }
  const enabled = await trust.trustProjectHooks(root, trustDir, expected);
  if (!enabled.trusted) throw new Error('Hook configuration changed; trust not active.');
  statusLine('ok', 'Enabled exact reviewed project hook fingerprint.');
}

async function runGlobalHooksCommand(argv) {
  if (argv[0] === 'project') return runProjectHooksCommand(argv.slice(1));
  const feature = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
  const action = feature === 'staged-commit' ? (argv[1] ?? 'status') : feature;
  if (argv.includes('--help') || argv.includes('-h') || feature === 'help') {
    console.log('Usage: codexpro hooks status | codexpro hooks staged-commit status|enable|disable | codexpro hooks project status|init|add|enable|disable');
    return;
  }
  if (feature !== 'status' && feature !== 'staged-commit') throw new Error(`Unknown global hook: ${feature}`);
  if (!['status', 'enable', 'disable'].includes(action)) throw new Error(`Unknown staged-commit hook action: ${action}`);
  const hooks = await import(pathToFileURL(path.join(projectRoot, 'dist', 'hooks', 'globalSettings.js')).href);
  if (action === 'enable') hooks.saveGlobalHookSettings({ stagedCommitSafety: true });
  if (action === 'disable') hooks.saveGlobalHookSettings({ stagedCommitSafety: false });
  const settings = hooks.readGlobalHookSettings();
  printBox('CodexPro global hooks', [
    labelValue('Staged-commit safety', settings.stagedCommitSafety ? 'enabled' : 'disabled'),
    labelValue('Scope', 'all CodexPro workspaces for this user'),
    labelValue('Other global hooks', 'none')
  ]);
}

async function runSettings(argv) {
  const action = argv[0] && !argv[0].startsWith('--') ? argv[0] : '';
  const args = parseArgs(action ? argv.slice(1) : argv);
  if (args.accessProfile !== undefined && action !== 'set') throw new Error('--access-profile requires settings set or start.');
  if (args.help) {
    usage();
    return;
  }
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  const profile = args.noProfile ? userDefaultProfile() : loadWorkspaceProfile(root);

  if (action === 'access') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Access settings require a local interactive terminal.');
    printProfile(root, profile);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const next = ['set', '--root', root];
    try {
      const selection = (await ask(rl, 'Access profile: safe, full, unrestricted, or cancel?', 'cancel')).toLowerCase();
      if (selection === 'cancel') return;
      const selected = validateChoice('access-profile', selection, ['safe','full','unrestricted']);
      next.push('--access-profile', selected);
      if (selected !== 'safe') {
        const scopeMode = (await ask(rl, 'Additional directory scopes: keep or replace?', 'keep')).toLowerCase();
        if (!['keep','replace'].includes(scopeMode)) throw new Error('Choose keep or replace.');
        if (scopeMode === 'replace') next.push('--clear-projects');
        console.log(selected === 'full'
          ? 'Enter exact project directories. A blank answer finishes the list.'
          : 'Enter explicitly authorized host directories. A blank answer finishes the list; no other directories are added automatically.');
        for (let i = 0; i < 32; i++) {
          const input = await ask(rl, 'Additional absolute directory (blank to finish)');
          if (!input) break;
          const expanded = expandHome(input);
          if (!path.isAbsolute(expanded)) throw new Error('Use an absolute directory path.');
          next.push('--allow-root', realDir(expanded));
          if (i === 31) throw new Error('Too many directory entries. Review and use fewer scopes.');
        }
      }
    } finally { rl.close(); }
    await runSettings(next);
    return;
  }

  if (action === 'user-default') {
    if (args.autoUpdate !== undefined && !['on','off'].includes(args.autoUpdate)) throw new Error('--auto-update must be on or off.');
    if (args.localServiceProbeEnabled !== undefined) {
      saveUserPreference('localServiceProbeEnabled', boolFromValue(args.localServiceProbeEnabled, false));
      statusLine('ok', `Local service probe user preference: ${userProbePreference() ? 'on' : 'off'}`);
    }
    if (args.autoUpdate !== undefined) {
      saveUserPreference('autoUpdateEnabled', args.autoUpdate === 'on');
      statusLine('ok', `Auto-update user preference: ${autoUpdateEnabled(codexProHome()) ? 'on' : 'off'}`);
    }
    if (args.localServiceProbeEnabled === undefined && args.autoUpdate === undefined) {
      console.log(JSON.stringify({ localServiceProbeEnabled: userProbePreference(), autoUpdateEnabled: autoUpdateEnabled(codexProHome()) }));
    }
    return;
  }

  if (action === 'list' || action === 'ls') {
    printProfileList();
    return;
  }

  if (action === 'show' || (!action && !process.stdin.isTTY)) {
    printProfile(root, profile);
    return;
  }

  if (action === 'delete' || action === 'reset' || action === 'remove') {
    if (!profile.profilePath) {
      statusLine('warn', 'No saved settings exist for this workspace.');
      return;
    }
    if (!args.yes && process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answer = await ask(rl, `Delete saved settings for ${root}?`, 'no');
        if (!['y', 'yes'].includes(answer.trim().toLowerCase())) {
          statusLine('warn', 'Settings delete cancelled.');
          return;
        }
      } finally {
        rl.close();
      }
    } else if (!args.yes) {
      throw new Error('Use codexpro settings delete --yes in non-interactive shells.');
    }
    deleteWorkspaceProfile(root, profile);
    statusLine('ok', 'Deleted saved settings for this workspace.');
    return;
  }

  if (action === 'set') {
    const persisted = args.noProfile ? loadWorkspaceProfile(root) : profile;
    let accessPreference;
    const scopeChange = args.allowRoots.length > 0 || args.allowHome;
    const selectedPreference = args.accessProfile ?? (scopeChange && ['full','unrestricted'].includes(persisted.accessProfile) ? persisted.accessProfile : undefined);
    if (selectedPreference !== undefined) {
      const selected = validateChoice('access-profile', selectedPreference, ['safe','full','unrestricted']);
      const previousScopes = selected === 'unrestricted' && persisted.accessProfile === 'unrestricted' && !args.clearProjects ? (persisted.hostScopeRoots ?? []) : [];
      const hostScopeRoots = selected === 'unrestricted' ? [...new Set([...previousScopes.map(scope=>{if(realDir(scope)!==scope)throw new Error('Saved host scope identity changed; review local settings.');return scope;}), ...args.allowRoots.map(realDir), ...(args.allowHome ? [realDir(os.homedir())] : [])])].filter(dir=>dir!==root) : [];
      const reviewedRoots = selected === 'full' ? configuredProjectRoots(root,args,persisted) : hostScopeRoots;
      if (selected !== 'safe') {
        if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Expanded profile persistence requires a local interactive terminal.');
        printBox('Save local access preference', [labelValue('Workspace',root),labelValue('Access profile',selected),...(reviewedRoots.length?[labelValue(selected === 'full' ? 'Projects' : 'Host scopes',reviewedRoots.join(', '))]:[]),'This selection persists for future manual launches. Existing operation safeguards remain active.']);
        const rl = createInterface({input:process.stdin,output:process.stdout});
        try { if ((await ask(rl,'Save this exact preference? (yes/no)','no')).trim().toLowerCase() !== 'yes') return; } finally { rl.close(); }
      }
      accessPreference = { accessProfile: selected, hostScopeRoots };
      if (selected === 'safe') {
        if (args.bash === 'full') throw new Error('Safe access profile cannot use Full Bash.');
        if (args.bash === undefined) args.bash = profile.bash === 'off' ? 'off' : 'safe';
      }
    } else if (persisted.accessProfile === 'unrestricted' && args.clearProjects) {
      accessPreference = { accessProfile: 'unrestricted', hostScopeRoots: [] };
    }
    await saveSettingsFromArgs(root, args, profile, accessPreference, persisted);
    return;
  }

  if (action === 'use' || action === 'copy') {
    const fromRoot = args.fromRoot ? realDir(args.fromRoot) : '';
    let source = fromRoot ? loadWorkspaceProfile(fromRoot) : null;
    if (fromRoot && !source.profilePath) {
      throw new Error(`No saved settings found for --from-root ${fromRoot}`);
    }
    if (!source) {
      if (!process.stdin.isTTY) throw new Error('Use --from-root in non-interactive shells.');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        source = await chooseReusableProfile(rl, root);
      } finally {
        rl.close();
      }
    }
    if (!source) {
      statusLine('warn', 'No reusable saved settings found.');
      return;
    }
    const expectedProfile = args.noProfile ? loadWorkspaceProfile(root) : profile;
    const savedPath = saveWorkspaceProfile(root, reusableProfilePayload(source, {}, expectedProfile), expectedProfile);
    statusLine('ok', `Saved workspace settings from ${source.root}: ${savedPath}`);
    printProfile(root, loadWorkspaceProfile(root));
    return;
  }

  if (action && !['change', 'edit'].includes(action)) {
    throw new Error(`Unknown settings action: ${action}`);
  }

  if (!process.stdin.isTTY) {
    printProfile(root, profile);
    return;
  }

  printProfile(root, profile);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const selected = await ask(rl, 'Action: set, use, delete, show, list, or exit?', profile.profilePath ? 'show' : 'set');
    const normalized = normalizeSetupChoice(selected, ['set', 'use', 'delete', 'show', 'list', 'exit'], profile.profilePath ? 'show' : 'set');
    if (normalized === 'exit') return;
    if (normalized === 'list') {
      printProfileList();
      return;
    }
    if (normalized === 'show') {
      printProfile(root, profile);
      return;
    }
    if (normalized === 'use') {
      const source = await chooseReusableProfile(rl, root);
      if (!source) {
        statusLine('warn', 'No reusable saved settings found.');
        return;
      }
      const expectedProfile = args.noProfile ? loadWorkspaceProfile(root) : profile;
      const savedPath = saveWorkspaceProfile(root, reusableProfilePayload(source, {}, expectedProfile), expectedProfile);
      statusLine('ok', `Saved workspace settings from ${source.root}: ${savedPath}`);
      printProfile(root, loadWorkspaceProfile(root));
      return;
    }
    if (normalized === 'delete') {
      if (!profile.profilePath) {
        statusLine('warn', 'No saved settings exist for this workspace.');
        return;
      }
      const answer = await ask(rl, `Delete saved settings for ${root}?`, 'no');
      if (!['y', 'yes'].includes(answer.trim().toLowerCase())) {
        statusLine('warn', 'Settings delete cancelled.');
        return;
      }
      deleteWorkspaceProfile(root, profile);
      statusLine('ok', 'Deleted saved settings for this workspace.');
      return;
    }

    const preference = await collectTunnelPreference(rl, args, profile);
    const payload = profileFromPreference(root, args, profile, preference);
    const savedPath = saveWorkspaceProfile(root, payload, args.noProfile ? loadWorkspaceProfile(root) : profile);
    statusLine('ok', `Saved workspace settings: ${savedPath}`);
    printProfile(root, loadWorkspaceProfile(root));
  } finally {
    rl.close();
  }
}

function writeControlPrompt() {
  process.stdout.write('codexpro> ');
}

function runControlPanel(details, cleanup = cleanupChildren, root) {
  let localSettings;
  let openingSettings = false;
  process.once('exit', () => localSettings?.close());
  if (!process.stdin.isTTY) {
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    return new Promise(() => {
      process.stdin.on('data', (input) => {
        const normalized = String(input).trim().toLowerCase();
        if (normalized === 'q') {
          cleanup();
          process.exit(0);
        }
      });
    });
  }

  writeControlPrompt();

  process.stdin.setEncoding('utf8');
  if (typeof process.stdin.setRawMode === 'function') process.stdin.setRawMode(true);
  process.stdin.resume();

  return new Promise(() => {
    process.stdin.on('data', (key) => {
      if (key === '\u0003') {
        console.log('\nStopping CodexPro...');
        cleanup();
        process.exit(130);
      }
      const normalized = key.toLowerCase();
      if (key === '\r' || key === '\n') {
        const opened = openUrl(details.chatgptSettingsUrl);
        console.log(opened
          ? details.connectionType === 'tunnel'
            ? '\nOpened ChatGPT connector settings. Choose Connection: Tunnel and use the displayed Tunnel ID.'
            : '\nOpened ChatGPT connector settings. The Server URL is already copied; paste it into Server URL.'
          : '\nCould not open ChatGPT automatically.');
        writeControlPrompt();
      } else if (normalized === 'c') {
        const value = details.connectionType === 'tunnel' ? details.tunnelId : details.serverUrl;
        const copied = copyToClipboard(value);
        const label = details.connectionType === 'tunnel' ? 'Tunnel ID' : 'Server URL';
        console.log(copied.ok ? `\n${label} copied with ${copied.command}.` : '\nCould not copy automatically.');
        writeControlPrompt();
      } else if (normalized === 'u') {
        console.log(`\n${details.connectionType === 'tunnel' ? details.tunnelId : details.serverUrl}`);
        writeControlPrompt();
      } else if (normalized === 'o') {
        if (!details.localStatusUrl) {
          console.log('\nNo local status page URL is available for this run.');
        } else {
          if (openingSettings) return;
          openingSettings = true;
          void (async () => {
            try {
              localSettings?.close();
              localSettings = undefined;
              const { startLocalProjectSettings } = await import('./local-project-settings.mjs');
              localSettings = await startLocalProjectSettings(root, details.runningAccess);
              const localUrl = new URL(localSettings.url);
              const statusUrl = new URL(details.localStatusUrl);
              statusUrl.hash = 'local-settings=' + localUrl.port + '.' + localUrl.hash.slice(1);
              const opened = openUrl(statusUrl.href);
              console.log(opened ? '\nOpened local CodexPro setup/status page. Manage projects in Settings.' : '\nCould not open the browser. Press o to try again.');
            } catch (error) {
              console.log('\nLocal settings unavailable: ' + error.message);
              openUrl(details.localStatusUrl);
            } finally { openingSettings = false; writeControlPrompt(); }
          })();
          return;

        }
        writeControlPrompt();
      } else if (normalized === 'p') {
        console.log('');
        printCreateAppFields(details);
        console.log('');
        writeControlPrompt();
      } else if (normalized === 'm') {
        printModeHelp();
        console.log('');
        writeControlPrompt();
      } else if (normalized === 'h' || normalized === '?') {
        printControlHelp();
        writeControlPrompt();
      } else if (normalized === 'q') {
        console.log('\nStopping CodexPro...');
        cleanup();
        process.exit(0);
      }
    });
  });
}

function waitForUnexpectedRuntimeExit(server, cleanup = cleanupChildren, label = 'CodexPro HTTP runtime') {
  return new Promise((_, reject) => {
    const fail = (code, signal, error) => {
      cleanup();
      const detail = error
        ? error instanceof Error ? error.message : String(error)
        : `code=${code ?? 'null'} signal=${signal ?? 'null'}`;
      reject(new Error(`${label} exited unexpectedly (${detail}).`));
    };
    if (server.exitCode !== null || server.signalCode !== null) {
      fail(server.exitCode, server.signalCode);
      return;
    }
    server.once('error', (error) => fail(null, null, error));
    server.once('exit', (code, signal) => fail(code, signal));
  });
}

function holdRuntime(server, details, cleanup, headless, root, runningAccess) {
  return headless ? waitForUnexpectedRuntimeExit(server, cleanup) : runControlPanel({...details, runningAccess}, cleanup, root);
}

async function main() {
  let argv = process.argv.slice(2);
  let connectionTest = false;
  if (argv[0] === '--version' || argv[0] === '-v' || argv[0] === 'version') {
    const identity = buildIdentity();
    if (argv.includes('--verbose')) {
      console.log(`Package: ${identity.packageName}`);
      console.log(`Version: ${identity.version}`);
      console.log(`Build revision: ${identity.revision || 'unknown'}`);
      console.log(`Build channel: ${identity.channel}`);
    } else console.log(identity.version);
    return;
  }
  let subcommand = argv[0];
  if (subcommand === 'status') {
    await runStatus(argv.slice(1));
    return;
  }
  if (subcommand === 'profiles') {
    runProfiles(argv.slice(1));
    return;
  }
  if (subcommand === 'stop') {
    await runStop(argv.slice(1));
    return;
  }
  if (subcommand === 'labs') {
    const { runLabsCli, labsHelp } = await import('./labs-cli.mjs');
    const action = argv[1];
    if (!action || action === 'help' || action === '--help' || argv.includes('--help')) { labsHelp(); return; }
    const args = parseArgs(argv.slice(2));
    const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
    const profile = loadWorkspaceProfile(root);
    const mode = optionValue({}, profile, 'mode', ['CODEXPRO_MODE'], 'agent');
    const bash = optionValue({}, profile, 'bash', ['CODEXPRO_BASH_MODE'], 'safe');
    const write = writeOption({}, profile, mode);
    const tools = optionValue({}, profile, 'toolMode', ['CODEXPRO_TOOL_MODE'], 'full');
    const runtime = bashRuntimeOption({}, profile);
    const bashExecutable = bashExecutableOption({}, profile);
    const gitExecutable = gitExecutableOption({}, profile);
    const { bashSession, requireBashSession } = bashSessionOptions({}, profile);
    const configArgs = ['--root', root, '--allow-root', root, '--bash', bash, '--write', write, '--tool-mode', tools, '--bash-runtime', runtime];
    if (bashExecutable) configArgs.push('--bash-executable', bashExecutable);
    if (gitExecutable) configArgs.push('--git-executable', gitExecutable);
    if (bashSession) configArgs.push('--bash-session', bashSession);
    if (requireBashSession) configArgs.push('--require-bash-session');
    await runLabsCli(action, args, configArgs);
    return;
  }
  if (subcommand === 'inspect' || subcommand === 'review') {
    await runAnalysisCli(subcommand, argv.slice(1));
    return;
  }
  if (subcommand === 'stable-help') {
    printStableUrlHelp();
    return;
  }
  if (subcommand === 'setup' || subcommand === 'onboard') {
    if (argv.includes('--help') || argv[1] === 'help') {
      usage();
      return;
    }
    const setupArgs = await runSetupWizard(argv.slice(1));
    if (!setupArgs) return;
    argv = setupArgs;
    subcommand = argv[0];
  }
  if (subcommand === 'openai-key') {
    await runOpenAiKeyCommand({ homeDir: codexProHome(), argv: argv.slice(1) });
    return;
  }
  if (subcommand === 'trust') {
    await runTrust(argv.slice(1));
    return;
  }
  if (subcommand === 'hooks') {
    await runGlobalHooksCommand(argv.slice(1));
    return;
  }
  if (subcommand === 'settings' || subcommand === 'config') {
    await runSettings(argv.slice(1));
    return;
  }
  if (subcommand === 'execute-handoff' || subcommand === 'execute' || subcommand === 'run-handoff') {
    await runExecuteHandoff(argv.slice(1));
    return;
  }
  if (subcommand === 'watch-handoff' || subcommand === 'watch') {
    await runWatchHandoff(argv.slice(1));
    return;
  }
  if (subcommand === 'loop-handoff' || subcommand === 'loop') {
    await runLoopHandoff(argv.slice(1));
    return;
  }
  if (subcommand === 'pro-bundle' || subcommand === 'bundle') {
    runHelperScript('pro-bundle.mjs', argv.slice(1));
  }
  if (subcommand === 'pro-apply' || subcommand === 'apply') {
    runHelperScript('pro-apply.mjs', argv.slice(1));
  }
  if (subcommand === 'install-cloudflared') {
    const installArgs = parseArgs(argv.slice(1));
    if (installArgs.help) {
      usage();
      return;
    }
    const installedCloudflared = await installCloudflaredLocal();
    console.log(`cloudflared ready: ${installedCloudflared}`);
    return;
  }
  if (subcommand === 'doctor') {
    await runDoctor(argv.slice(1));
    return;
  }
  if (argv[0] === 'openai') {
    argv.shift();
    argv.unshift('--tunnel', 'openai');
  }
  if (argv[0] === 'stable') {
    argv.shift();
    argv.unshift('--tunnel', 'cloudflare-named');
  }
  if (argv[0] === 'ngrok') {
    argv.shift();
    argv.unshift('--tunnel', 'ngrok');
  }
  if (argv[0] === 'tailscale') {
    argv.shift();
    argv.unshift('--tunnel', 'tailscale');
  }
  if (argv[0] === 'connection-test') {
    connectionTest = true;
    argv.shift();
  }
  if (argv[0] === 'start' || argv[0] === 'connect') argv.shift();
  if (argv[0] === '--version' || argv[0] === '-v' || argv[0] === 'version') {
    const identity = buildIdentity();
    if (argv.includes('--verbose')) {
      console.log(`Package: ${identity.packageName}`);
      console.log(`Version: ${identity.version}`);
      console.log(`Build revision: ${identity.revision || 'unknown'}`);
      console.log(`Build channel: ${identity.channel}`);
    } else console.log(identity.version);
    return;
  }
  if (argv[0] === 'help') argv[0] = '--help';
  const args = parseArgs(argv);
  const headless = Boolean(args.headless);
  const explicitAccessProfile = args.accessProfile === undefined ? undefined : validateChoice('access-profile', args.accessProfile, ['safe', 'full', 'unrestricted']);
  let accessProfile = explicitAccessProfile;
  if (['full','unrestricted'].includes(accessProfile) && connectionTest) throw new Error('Connection tests must not select an expanded access profile.');
  if (connectionTest) {
    args.mode = 'agent';
    args.toolMode = 'standard';
    args.write = 'off';
    args.bash = 'off';
    args.toolCards = 'off';
    args.logRequests = true;
  }
  if (args.help) {
    usage();
    return;
  }

  if (accessProfile === 'unrestricted') {
    if (typeof args.root !== 'string' || !args.root.trim()) throw new Error('Unrestricted requires an explicit local --root.');
    if (args.noAuth) throw new Error('Unrestricted requires HTTP authentication.');
    if (args.allowRoots.some(value => !value.trim())) throw new Error('--allow-root requires an explicit directory.');
    if (args.saveConfig) throw new Error('Unrestricted start is a launch-only override; use local settings set --access-profile unrestricted to save a reviewed preference.');
    args.noSaveConfig = true;
  }
  const root = realDir(args.root ?? process.env.CODEXPRO_ROOT ?? process.cwd());
  let profile = args.noProfile ? userDefaultProfile() : loadWorkspaceProfile(root);
  // Unrestricted's broad scope must never enter the first-run profile save path.
  if (accessProfile !== 'unrestricted') profile = await maybeConfigureFirstRun(root, args, profile);
  accessProfile = explicitAccessProfile ?? (connectionTest ? undefined : profile.accessProfile);
  if (accessProfile === 'unrestricted' && args.noAuth) throw new Error('Unrestricted requires HTTP authentication.');
  if (!connectionTest && optionBool(args, profile, 'connectionTest', ['CODEXPRO_CONNECTION_TEST'], false)) {
    connectionTest = true;
    args.mode = 'agent';
    args.toolMode = 'standard';
    args.write = 'off';
    args.bash = 'off';
    args.toolCards = 'off';
    args.logRequests = true;
  }
  if (connectionTest && explicitAccessProfile === undefined) accessProfile = undefined;
  if (args.autoUpdate !== undefined && !['on','off'].includes(args.autoUpdate)) throw new Error('--auto-update must be on or off.');
  // A saved global opt-out always wins. Connection tests never initiate updates.
  const update = await runAutoUpdate({ packageRoot: projectRoot, userHome: codexProHome(),
    enabled: !connectionTest && args.autoUpdate !== 'off' && autoUpdateEnabled(codexProHome()) });
  if (update.state === 'locked') throw new Error('A CodexPro update lock is present. Do not start another runtime until the update has settled.');
  if (update.state === 'failed') throw new Error(update.reason + ' Inspect the installed package before starting.');
  if (update.state === 'updated') {
    statusLine('ok', `CodexPro updated to ${update.version}. Run codexpro start again to use the new release.`);
    return;
  }
  if (update.state === 'unavailable') statusLine('warn', 'Auto-update unavailable; continuing with the current installation.');
  if (update.state === 'deferred') statusLine('warn', 'Auto-update deferred; a runtime is active or update safety could not be established.');
  const effectiveArgs = { ...profile, ...args };
  if (profile.profilePath && !args.noProfile) {
    statusLine('ok', `Using saved profile: ${profile.profilePath}`);
    const summary = profileSummary(profile);
    if (summary) statusLine('ok', `${summary}. Future launches from this folder only need: codexpro start`);
  }

  const tunnel = optionValue(args, profile, 'tunnel', ['CODEXPRO_TUNNEL'], 'openai');
  if (!['openai', 'none', 'cloudflare', 'cloudflare-named', 'ngrok', 'tailscale'].includes(tunnel)) {
    throw new Error('--tunnel must be openai, none, cloudflare, cloudflare-named, ngrok, or tailscale');
  }
  const stableHostname = args.hostname
    ?? args.url
    ?? process.env.CODEXPRO_PUBLIC_HOSTNAME
    ?? process.env.CODEXPRO_HOSTNAME
    ?? process.env.NGROK_DOMAIN
    ?? (tunnel === 'ngrok' && profile.tunnel === 'openai' ? profile.ngrokFallbackHostname : profile.hostname)
    ?? '';
  if (tunnel === 'cloudflare-named' && !stableHostname) {
    printStableUrlHelp();
    throw new Error('--hostname is required with stable URL mode.');
  }
  if (tunnel === 'ngrok' && !stableHostname) {
    throw new Error('--hostname is required with ngrok tunnel mode. Example: codexpro ngrok --hostname your-domain.ngrok-free.dev');
  }
  if (tunnel === 'tailscale' && !stableHostname) {
    throw new Error('--hostname is required with Tailscale Funnel mode. Example: codexpro tailscale --hostname your-device.your-tailnet.ts.net');
  }
  const openaiTunnelId = tunnel === 'openai'
    ? validateOpenAiTunnelId(optionValue(args, profile, 'openaiTunnelId', ['CONTROL_PLANE_TUNNEL_ID'], ''))
    : '';
  const tunnelClientPath = tunnel === 'openai'
    ? resolveTunnelClient({ tunnelClient: optionValue(args, profile, 'tunnelClient', ['TUNNEL_CLIENT_BIN'], '') })
    : '';
  const openaiRuntimeKey = tunnel === 'openai' ? openAiRuntimeKeySource() : { reference: '', description: '' };
  if (tunnel === 'openai' && !openaiRuntimeKey.reference) {
    throw new Error('OpenAI Secure MCP Tunnel needs a runtime API key. ' + openaiRuntimeKey.description + '. Run codexpro openai-key save for secure persistence, or set CONTROL_PLANE_API_KEY/OPENAI_API_KEY for this launch.');
  }
  const mode = optionValue(args, profile, 'mode', ['CODEXPRO_MODE'], 'agent');
  if (!['agent', 'handoff', 'pro'].includes(mode)) {
    throw new Error('--mode must be agent, handoff, or pro');
  }

  const allowRoots = accessProfile === 'unrestricted'
    ? [...new Set([root, ...(explicitAccessProfile === undefined && !args.clearProjects ? (profile.hostScopeRoots ?? []).map(scope=>{if(realDir(scope)!==scope)throw new Error('Saved host scope identity changed; review local settings.');return scope;}) : []), ...args.allowRoots.map(realDir), ...(args.allowHome ? [realDir(os.homedir())] : [])])]
    : [root, ...configuredProjectRoots(root, args, profile)];
  const host = optionValue(args, profile, 'host', ['CODEXPRO_HOST'], '127.0.0.1');
  if (args.noAuth && (tunnel !== 'none' || !isLoopbackHost(host))) {
    throw new Error('--no-auth is only allowed with --tunnel none on a loopback host.');
  }
  const port = String(optionValue(args, profile, 'port', ['CODEXPRO_PORT'], '8787'));
  let bash = optionValue(args, profile, 'bash', ['CODEXPRO_BASH_MODE'], ['full','unrestricted'].includes(accessProfile) ? 'full' : 'safe');
  if (accessProfile === 'safe' && args.bash === undefined && bash === 'full') bash = 'safe';
  if (accessProfile === 'safe' && bash === 'full') throw new Error('--access-profile safe cannot use full Bash; choose safe or off.');
  if (['full','unrestricted'].includes(accessProfile) && connectionTest) throw new Error('Connection tests must not select an expanded access profile.');
  const bashTranscript = bashTranscriptOption(args, profile);
  const bashRuntime = bashRuntimeOption(args, profile);
  const bashExecutable = bashExecutableOption(args, profile);
  const gitExecutable = gitExecutableOption(args, profile);
  const codexSessions = codexSessionsOption(args, profile);
  const codexDir = resolveCodexDir(root, optionValue(args, profile, 'codexDir', ['CODEXPRO_CODEX_DIR'], ''));
  const { bashSession, requireBashSession } = bashSessionOptions(args, profile);
  const write = writeOption(args, profile, mode);
  const toolMode = optionValue(args, profile, 'toolMode', ['CODEXPRO_TOOL_MODE'], 'standard');
  const widgetDomain = optionValue(args, profile, 'widgetDomain', ['CODEXPRO_WIDGET_DOMAIN'], 'https://practicalswan.github.io');
  const toolCards = optionBool(args, profile, 'toolCards', ['CODEXPRO_TOOL_CARDS'], true);
  const analysisEnabled = optionBool(args, profile, 'analysisEnabled', ['CODEXPRO_ANALYSIS'], true);
  const artifactExportEnabled = optionBool(args, profile, 'artifactExportEnabled', ['CODEXPRO_ARTIFACT_EXPORT'], false);
  const localServiceProbeEnabled = optionBool(args, profile, 'localServiceProbeEnabled', ['CODEXPRO_LOCAL_SERVICE_PROBE'], false);
  const goalsEnabled = optionBool(args, profile, 'goalsEnabled', ['CODEXPRO_GOALS'], false);
  const codeGraphEnabled = optionBool(args, profile, 'codeGraphEnabled', ['CODEXPRO_CODEGRAPH'], false);
  const codeGraphExecutable = String(optionValue(args, profile, 'codeGraphExecutable', ['CODEXPRO_CODEGRAPH_EXECUTABLE'], '') ?? '').trim();
  const codeGraphArgs = jsonArgsEnv(optionValue(args, profile, 'codeGraphArgs', ['CODEXPRO_CODEGRAPH_ARGS'], []));
  const lspEnabled = optionBool(args, profile, 'lspEnabled', ['CODEXPRO_LSP'], false);
  const lspExecutable = String(optionValue(args, profile, 'lspExecutable', ['CODEXPRO_LSP_EXECUTABLE'], '') ?? '').trim();
  const lspArgs = jsonArgsEnv(optionValue(args, profile, 'lspArgs', ['CODEXPRO_LSP_ARGS'], []));
  const allowGitPush = optionBool(args, profile, 'allowGitPush', ['CODEXPRO_ALLOW_GIT_PUSH'], false);
  const inheritEnv = optionBool(args, profile, 'inheritEnv', ['CODEXPRO_INHERIT_ENV'], false);
  validateChoice('bash', bash, ['off', 'safe', 'full']);
  validateChoice('write', write, ['off', 'handoff', 'workspace']);
  validateChoice('tool-mode', toolMode, ['minimal', 'standard', 'full']);

  if (args.token && args.tokenFile) throw new Error('Use either --token or --token-file, not both.');
  let token = args.noAuth
    ? ''
    : args.tokenFile
      ? readTokenFile(args.tokenFile)
      : optionValue(args, profile, 'token', ['CODEXPRO_HTTP_TOKEN', 'CODEBASE_BRIDGE_HTTP_TOKEN'], '');
  if (!token && !args.noAuth) token = stableToken();

  const serverEnv = {
    ...process.env,
    CODEXPRO_ROOT: root,
    CODEXPRO_ALLOWED_ROOTS: '',
    CODEXPRO_ALLOWED_ROOTS_JSON: JSON.stringify(allowRoots),
    CODEXPRO_HOST: host,
    CODEXPRO_PORT: port,
    CODEXPRO_BASH_MODE: bash,
    CODEXPRO_BASH_TRANSCRIPT: bashTranscript,
    CODEXPRO_BASH_RUNTIME: bashRuntime,
    CODEXPRO_BASH_EXECUTABLE: bashExecutable,
    CODEXPRO_GIT_EXECUTABLE: gitExecutable,
    CODEXPRO_BASH_SESSION_ID: bashSession,
    CODEXPRO_REQUIRE_BASH_SESSION: requireBashSession ? '1' : '0',
    CODEXPRO_CODEX_SESSIONS: codexSessions,
    CODEXPRO_WRITE_MODE: write,
    CODEXPRO_TOOL_MODE: toolMode,
    CODEXPRO_WIDGET_DOMAIN: widgetDomain,
    CODEXPRO_TOOL_CARDS: toolCards ? '1' : '0',
    CODEXPRO_CONNECTION_TEST: connectionTest ? '1' : '0',
    CODEXPRO_ANALYSIS: analysisEnabled ? '1' : '0',
    CODEXPRO_ARTIFACT_EXPORT: artifactExportEnabled ? '1' : '0',
    CODEXPRO_LOCAL_SERVICE_PROBE: localServiceProbeEnabled ? '1' : '0',
    CODEXPRO_GOALS: goalsEnabled ? '1' : '0',
    CODEXPRO_CODEGRAPH: codeGraphEnabled ? '1' : '0',
    CODEXPRO_CODEGRAPH_ARGS: codeGraphArgs,
    CODEXPRO_LSP: lspEnabled ? '1' : '0',
    CODEXPRO_LSP_ARGS: lspArgs,
    CODEXPRO_ALLOW_GIT_PUSH: allowGitPush ? '1' : '0',
    CODEXPRO_INHERIT_ENV: inheritEnv ? '1' : '0',
    CODEXPRO_MODE: mode,
    CODEXPRO_TUNNEL: tunnel,
    CODEXPRO_TUNNEL_MODE: tunnel === 'none' ? '0' : '1',
    CODEXPRO_ALLOW_NO_HTTP_TOKEN: args.noAuth ? '1' : '0'
  };
  if (codexDir) serverEnv.CODEXPRO_CODEX_DIR = codexDir;
  if (codeGraphExecutable) serverEnv.CODEXPRO_CODEGRAPH_EXECUTABLE = codeGraphExecutable;
  else delete serverEnv.CODEXPRO_CODEGRAPH_EXECUTABLE;
  if (lspExecutable) serverEnv.CODEXPRO_LSP_EXECUTABLE = lspExecutable;
  else delete serverEnv.CODEXPRO_LSP_EXECUTABLE;
  if (args.logRequests || process.env.CODEXPRO_LOG_REQUESTS === '1') serverEnv.CODEXPRO_LOG_REQUESTS = '1';
  if (args.allowHome) serverEnv.CODEXPRO_ALLOW_HOME = '1';
  if (token) serverEnv.CODEXPRO_HTTP_TOKEN = token;
  else delete serverEnv.CODEXPRO_HTTP_TOKEN;

  if (args.printEnv) {
    console.log(JSON.stringify(redactEnvObject(serverEnv), null, 2));
  }

  const httpPath = path.join(projectRoot, 'dist', 'http.js');
  if (!fs.existsSync(httpPath)) {
    throw new Error(`Missing ${httpPath}. Run npm install && npm run build first.`);
  }

  await assertPortAvailable(host, port);
  if (tunnel === 'openai') acquireOpenAiTunnelLease(openaiTunnelId, root, port);

  printBox('CodexPro start', [
    labelValue('Workspace', root),
    ...(allowRoots.length > 1 ? [labelValue(accessProfile === 'unrestricted' ? 'Authorized host scopes' : 'Projects', allowRoots.slice(1).join(', '))] : []),
    labelValue('Access profile', accessProfile ?? (bash === 'full' ? 'legacy-full' : 'safe')),
    ...(accessProfile === 'unrestricted' ? ['Host scopes are explicitly selected or locally saved; protected state, workspace policies and independent operation gates remain enforced. Shell execution is not an OS sandbox.'] : []),
    labelValue('Mode', `${mode}  tools=${toolMode}  write=${write}  bash=${bash}`),
    labelValue('Bash transcript', bashTranscript),
    labelValue('Bash runtime', `${bashRuntime}${bashExecutable ? ` (${bashExecutable})` : ''}`),
    labelValue('Codex sessions', codexSessions),
    ...(bashSession ? [labelValue('Bash session', `${bashSession}${requireBashSession ? ' required' : ''}`)] : []),
    labelValue('Local URL', `http://${host}:${port}/mcp`),
    labelValue(
      'Tunnel',
      tunnel === 'openai'
        ? `OpenAI Secure MCP Tunnel ${openaiTunnelId}`
        : tunnel === 'cloudflare'
          ? 'Cloudflare quick tunnel'
        : tunnel === 'cloudflare-named'
          ? `Cloudflare named tunnel for ${stableHostname}`
          : tunnel === 'ngrok'
            ? `ngrok endpoint for ${stableHostname}`
            : tunnel === 'tailscale'
              ? `Tailscale Funnel endpoint for ${stableHostname}`
              : 'none'
    )
  ]);

  const verboseLogs = Boolean(args.logRequests || process.env.CODEXPRO_LOG_REQUESTS === '1');
  statusLine('wait', 'Starting local MCP server');
  const server = spawnLogged('codexpro', process.execPath, [httpPath, ...(accessProfile ? ['--access-profile', accessProfile] : []), ...(accessProfile === 'unrestricted' ? ['--root',root,...allowRoots.filter(dir=>dir!==root).flatMap(dir=>['--allow-root',dir])] : [])], { cwd: projectRoot, env: serverEnv, verbose: verboseLogs });
  let cloudflared;
  let cleanupTunnelCredentials = () => {};
  const cleanup = () => {
    cleanupTunnelCredentials();
    cleanupChildren();
    clearRuntimeConnection(root);
  };
  process.on('SIGINT', () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });

  const localBase = `http://${host}:${port}`;
  const runningAccess = await waitForHealth(`${localBase}/healthz`, token);
  statusLine('ok', `Local MCP ready at ${localBase}/mcp`);
  const runtimeOptions = {
    localBase,
    tunnel,
    runtimeGenerationId: randomBytes(16).toString('hex'),
    transportState: 'ready',
    mode,
    accessProfile: accessProfile ?? (bash === 'full' ? 'legacy-full' : 'safe'),
    toolMode,
    write,
    bash,
    bashTranscript,
    codexSessions,
    bashSession,
    requireBashSession,
    toolCards,
    connectionTest,
    analysisEnabled,
    artifactExportEnabled,
    localServiceProbeEnabled,
    goalsEnabled,
    codeGraphEnabled,
    lspEnabled,
    allowGitPush,
    inheritEnv,
    runtimePid: server.pid ?? null
  };

  if (tunnel === 'none') {
    if (effectiveArgs.installCloudflared) {
      const installedCloudflared = await resolveCloudflared(effectiveArgs);
      if (installedCloudflared) console.log(`cloudflared ready: ${installedCloudflared}`);
    }
    const details = printConnectorBlock(`${localBase}/mcp`, token, {
      localBase,
      headless,
      copyUrl: args.copyUrl ? true : args.noCopyUrl ? false : undefined,
      openChatgpt: Boolean(args.openChatgpt),
      mode,
      toolMode,
      root,
      write,
      bash,
      bashTranscript,
      codexSessions,
      bashSession,
      requireBashSession,
      connectionTest
    });
    saveRuntimeConnection(root, details, runtimeOptions);
    await holdRuntime(server, details, cleanup, headless, root, runningAccess);
    return;
  }

  if (tunnel === 'openai') {
    let openAiSupervisorStopping = false;
    let activeTunnelCleanup = () => {};
    const startOpenAiTunnel = async () => {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codexpro-openai-tunnel-'));
      const healthUrlFile = path.join(tmpRoot, 'health.url');
      let cleaned = false;
      const cleanupHealth = () => {
        if (cleaned) return;
        cleaned = true;
        removeOwnedOpenAiHealthRoot(tmpRoot);
      };
      const tunnelArgs = [
        'run',
        '--control-plane.tunnel-id', openaiTunnelId,
        '--control-plane.api-key', openaiRuntimeKey.reference,
        '--mcp.server-url', `channel=main,url=${localBase}/mcp`,
        '--mcp.extra-headers', 'Authorization: env:CODEXPRO_TUNNEL_MCP_AUTH_HEADER',
        '--mcp.discovery-extra-headers', 'Authorization: env:CODEXPRO_TUNNEL_MCP_AUTH_HEADER',
        '--mcp.connection-max-ttl', OPENAI_TUNNEL_CONNECTION_MAX_TTL,
        '--health.listen-addr', '127.0.0.1:0',
        '--health.url-file', healthUrlFile
      ];
      const tunnelEnv = { ...process.env, CODEXPRO_TUNNEL_MCP_AUTH_HEADER: `Bearer ${token}` };
      delete tunnelEnv.CODEXPRO_HTTP_TOKEN;
      delete tunnelEnv.CODEBASE_BRIDGE_HTTP_TOKEN;
      const tunnelChild = spawnLogged('tunnel-client', tunnelClientPath, tunnelArgs, { cwd: root, env: tunnelEnv, verbose: verboseLogs });
      tunnelChild.once('exit', cleanupHealth);
      tunnelChild.once('error', cleanupHealth);
      try {
        const ready = await waitForOpenAiTunnelReady(healthUrlFile, tunnelChild);
        return { child: tunnelChild, healthBase: ready.healthBase, uiUrl: ready.uiUrl, healthRoot: tmpRoot, cleanupHealth };
      } catch (error) {
        if (tunnelChild.exitCode === null && tunnelChild.signalCode === null) killProcess(tunnelChild);
        cleanupHealth();
        throw error;
      }
    };

    statusLine('wait', `Starting OpenAI Secure MCP Tunnel ${openaiTunnelId}`);
    let tunnelReady;
    try {
      tunnelReady = await startOpenAiTunnel();
    } catch (error) {
      const hint = [
        '',
        'OpenAI Secure MCP Tunnel needs one-time Platform setup:',
        '  1. Create a tunnel scoped to the ChatGPT workspace in OpenAI Platform -> Tunnels.',
        '  2. Create a restricted runtime API key with Tunnels Read + Use.',
        '  3. Run codexpro openai-key save once, or set CONTROL_PLANE_API_KEY for this launch.',
        '  4. Rerun codexpro start with the same tunnel ID.',
        '',
        'Persisted keys live only in the protected per-user secret file, never in workspace profiles.'
      ].join('\n');
      throw new Error(`${error instanceof Error ? error.message : String(error)}${hint}`);
    }
    cloudflared = tunnelReady.child;
    activeTunnelCleanup = tunnelReady.cleanupHealth;
    runtimeOptions.openAiHealthRoot = tunnelReady.healthRoot;
    cleanupTunnelCredentials = () => {
      openAiSupervisorStopping = true;
      activeTunnelCleanup();
    };
    statusLine('ok', `OpenAI tunnel-client ready at ${tunnelReady.healthBase}/readyz`);
    const details = printOpenAiTunnelBlock(openaiTunnelId, token, {
      localBase,
      tunnelHealthUrl: `${tunnelReady.healthBase}/readyz`,
      tunnelUiUrl: tunnelReady.uiUrl,
      headless,
      openChatgpt: Boolean(args.openChatgpt),
      mode,
      toolMode,
      root,
      write,
      bash,
      bashTranscript,
      codexSessions,
      bashSession,
      requireBashSession
    });
    saveRuntimeConnection(root, details, runtimeOptions);
    const supervisor = superviseOpenAiTunnel(
      tunnelReady,
      async () => {
        const recovered = await startOpenAiTunnel();
        cloudflared = recovered.child;
        activeTunnelCleanup = recovered.cleanupHealth;
        updateRuntimeOpenAiHealthRoot(root, runtimeOptions.runtimeGenerationId, recovered.healthRoot);
        return recovered;
      },
      (state) => updateRuntimeTransportState(root, runtimeOptions.runtimeGenerationId, state),
      () => openAiSupervisorStopping
    );
    await Promise.race([
      holdRuntime(server, details, cleanup, headless, root, runningAccess),
      supervisor
    ]);
    return;
  }

  if (tunnel === 'ngrok') {
    const ngrokPath = resolveNgrok(effectiveArgs);
    const publicBase = publicBaseFromHostname(stableHostname);
    const ngrokArgs = ['http', localBase, '--url', publicBase];
    const configPath = ngrokConfigPath(root, args, profile);
    if (configPath) ngrokArgs.push('--config', configPath);
    statusLine('wait', `Opening ngrok endpoint for ${publicBase}`);
    cloudflared = spawnLogged('ngrok', ngrokPath, ngrokArgs, { cwd: root, env: process.env, verbose: verboseLogs });
    try {
      await waitForPublicHealth(publicBase, token, cloudflared, 'ngrok');
    } catch (error) {
      const tail = typeof cloudflared.codexproLogTail === 'function' ? cloudflared.codexproLogTail() : '';
      const hint = [
        '',
        'Ngrok stable domains need one-time setup before this can succeed:',
        '',
        '  ngrok config add-authtoken <your-ngrok-token>',
        '  find your free ngrok dev domain in the ngrok dashboard',
        '  codexpro ngrok --hostname your-domain.ngrok-free.dev --token keep-this-stable-token',
        '',
        'If the domain is already in use, stop the other ngrok process or choose another reserved domain.'
      ].join('\n');
      throw new Error(`${error instanceof Error ? error.message : String(error)}${tail ? `\n\nRecent ngrok output:\n${tail}` : ''}${hint}`);
    }
    const details = printConnectorBlock(`${publicBase}/mcp`, token, {
      localBase,
      headless,
      copyUrl: args.noCopyUrl ? false : true,
      openChatgpt: Boolean(args.openChatgpt),
      mode,
      toolMode,
      root,
      write,
      bash,
      bashTranscript,
      codexSessions,
      bashSession,
      requireBashSession,
      connectionTest
    });
    saveRuntimeConnection(root, details, runtimeOptions);
    await holdRuntime(server, details, cleanup, headless, root, runningAccess);
    return;
  }

  if (tunnel === 'tailscale') {
    const tailscalePath = resolveTailscale(effectiveArgs);
    const publicBase = publicBaseFromHostname(stableHostname);
    const httpsPort = tailscaleFunnelHttpsPort(publicBase);
    const tailscaleArgs = ['funnel'];
    if (httpsPort !== '443') tailscaleArgs.push(`--https=${httpsPort}`);
    tailscaleArgs.push(localBase);
    statusLine('wait', `Opening Tailscale Funnel for ${publicBase}`);
    cloudflared = spawnLogged('tailscale', tailscalePath, tailscaleArgs, { cwd: root, env: process.env, verbose: verboseLogs });
    try {
      await waitForPublicHealth(publicBase, token, cloudflared, 'Tailscale Funnel');
    } catch (error) {
      const tail = typeof cloudflared.codexproLogTail === 'function' ? cloudflared.codexproLogTail() : '';
      const hint = [
        '',
        'Tailscale Funnel needs one-time setup before this can succeed:',
        '',
        '  install and log in to Tailscale',
        '  enable MagicDNS, HTTPS certificates, and Funnel for this tailnet',
        '  codexpro tailscale --hostname your-device.your-tailnet.ts.net --token keep-this-stable-token',
        '',
        'Funnel exposes this connector publicly. Keep the CodexPro token enabled.'
      ].join('\n');
      throw new Error(`${error instanceof Error ? error.message : String(error)}${tail ? `\n\nRecent tailscale output:\n${tail}` : ''}${hint}`);
    }
    const details = printConnectorBlock(`${publicBase}/mcp`, token, {
      localBase,
      headless,
      copyUrl: args.noCopyUrl ? false : true,
      openChatgpt: Boolean(args.openChatgpt),
      mode,
      toolMode,
      root,
      write,
      bash,
      bashTranscript,
      codexSessions,
      bashSession,
      requireBashSession,
      connectionTest
    });
    saveRuntimeConnection(root, details, runtimeOptions);
    await holdRuntime(server, details, cleanup, headless, root, runningAccess);
    return;
  }

  const cloudflaredPath = await resolveCloudflared(effectiveArgs);
  if (!cloudflaredPath) {
    console.error('\ncloudflared was not found. The local MCP server is still running.');
    console.error('Install Cloudflare Tunnel, rerun without --no-install-cloudflared, or run with --tunnel none for local clients.');
    console.error('Downloads: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/');
    const details = printConnectorBlock(`${localBase}/mcp`, token, {
      localBase,
      headless,
      copyUrl: args.copyUrl ? true : false,
      openChatgpt: Boolean(args.openChatgpt),
      mode,
      toolMode,
      root,
      write,
      bash,
      bashTranscript,
      codexSessions,
      bashSession,
      requireBashSession,
      connectionTest
    });
    saveRuntimeConnection(root, details, runtimeOptions);
    await holdRuntime(server, details, cleanup, headless, root, runningAccess);
    return;
  }

  if (tunnel === 'cloudflare') {
    statusLine('wait', 'Opening Cloudflare quick tunnel');
    const proxyUrl = outboundProxyFromEnv(process.env);
    let publicBase = '';
    if (proxyUrl) {
      const quickTunnel = requestQuickTunnelViaCurl(proxyUrl);
      const { tmpRoot, credentialsPath } = writeQuickTunnelCredentials(quickTunnel);
      const removeCredentials = () => fs.rmSync(tmpRoot, { recursive: true, force: true });
      cleanupTunnelCredentials = removeCredentials;
      try {
        cloudflared = spawnLogged('cloudflared', cloudflaredPath, ['tunnel', '--url', localBase, '--credentials-file', credentialsPath, 'run', quickTunnel.id], { cwd: root, env: process.env, verbose: verboseLogs });
      } catch (error) {
        removeCredentials();
        throw error;
      }
      cloudflared.once('exit', removeCredentials);
      cloudflared.once('error', removeCredentials);
      await waitForTunnelStartup(cloudflared, 'cloudflared');
      publicBase = `https://${quickTunnel.hostname}`;
    } else {
      cloudflared = spawnLogged('cloudflared', cloudflaredPath, ['tunnel', '--url', localBase], { cwd: root, env: process.env, verbose: verboseLogs });
      publicBase = await waitForCloudflareUrl(cloudflared);
    }
    const details = printConnectorBlock(`${publicBase}/mcp`, token, {
      localBase,
      headless,
      copyUrl: args.noCopyUrl ? false : true,
      openChatgpt: Boolean(args.openChatgpt),
      mode,
      toolMode,
      root,
      write,
      bash,
      bashTranscript,
      codexSessions,
      bashSession,
      requireBashSession,
      connectionTest
    });
    saveRuntimeConnection(root, details, runtimeOptions);
    await holdRuntime(server, details, cleanup, headless, root, runningAccess);
    return;
  }

  const publicBase = publicBaseFromHostname(stableHostname);
  const tunnelName = optionValue(args, profile, 'tunnelName', ['CLOUDFLARE_TUNNEL_NAME', 'CODEXPRO_TUNNEL_NAME'], '');
  const cloudflareConfig = resolveConfigPath(root, optionValue(args, profile, 'cloudflareConfig', ['CLOUDFLARE_TUNNEL_CONFIG', 'CODEXPRO_CLOUDFLARE_CONFIG'], ''));
  const cloudflareTokenFile = resolveConfigPath(root, optionValue(args, profile, 'cloudflareTokenFile', ['CLOUDFLARE_TUNNEL_TOKEN_FILE', 'CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN_FILE'], ''));
  const cloudflareToken = optionValue(args, profile, 'cloudflareToken', ['CLOUDFLARE_TUNNEL_TOKEN', 'CODEXPRO_CLOUDFLARE_TUNNEL_TOKEN'], '');

  const cloudflaredArgs = ['tunnel'];
  if (cloudflareConfig) {
    cloudflaredArgs.push('--config', cloudflareConfig, 'run');
    if (tunnelName) cloudflaredArgs.push(tunnelName);
  } else {
    cloudflaredArgs.push('run', '--url', localBase);
    if (cloudflareTokenFile) {
      cloudflaredArgs.push('--token-file', cloudflareTokenFile);
    } else if (cloudflareToken) {
      // Passed to cloudflared through the child environment below.
    } else {
      if (!tunnelName) {
        throw new Error('--tunnel-name, --cloudflare-token, --cloudflare-token-file, or --cloudflare-config is required with --tunnel cloudflare-named.');
      }
      cloudflaredArgs.push(tunnelName);
    }
  }

  statusLine('wait', `Starting Cloudflare named tunnel for ${publicBase}`);
  const cloudflaredEnv = cloudflareToken && !cloudflareTokenFile
    ? { ...process.env, TUNNEL_TOKEN: cloudflareToken }
    : process.env;
  cloudflared = spawnLogged('cloudflared', cloudflaredPath, cloudflaredArgs, { cwd: root, env: cloudflaredEnv, verbose: verboseLogs });
  try {
    await waitForPublicHealth(publicBase, token, cloudflared);
  } catch (error) {
    const tail = typeof cloudflared.codexproLogTail === 'function' ? cloudflared.codexproLogTail() : '';
    const hint = [
      '',
      'Named Cloudflare tunnels need one-time setup before this can succeed:',
      '',
      '  cloudflared tunnel login',
      '  cloudflared tunnel create <tunnel-name>',
      '  cloudflared tunnel route dns <tunnel-name> <hostname>',
      '',
      'Or create a remotely managed tunnel in the Cloudflare dashboard and pass:',
      '',
      '  --cloudflare-token-file ~/.codexpro/cloudflare-tunnel-token',
      '',
      'Quick tunnels do not support a permanent hostname. Use --tunnel cloudflare only for demos.'
    ].join('\n');
    throw new Error(`${error instanceof Error ? error.message : String(error)}${tail ? `\n\nRecent cloudflared output:\n${tail}` : ''}${hint}`);
  }
  const details = printConnectorBlock(`${publicBase}/mcp`, token, {
    localBase,
    headless,
    copyUrl: args.noCopyUrl ? false : true,
    openChatgpt: Boolean(args.openChatgpt),
    mode,
    toolMode,
    root,
    write,
    bash,
    bashTranscript,
    codexSessions,
    bashSession,
    requireBashSession,
    connectionTest
  });
  saveRuntimeConnection(root, details, runtimeOptions);
  await holdRuntime(server, details, cleanup, headless, root, runningAccess);
}

main().catch((error) => {
  cleanupChildren();
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  if (process.env.CODEXPRO_DEBUG === '1' && error instanceof Error && error.stack) {
    console.error(error.stack);
  }
  process.exit(1);
});
