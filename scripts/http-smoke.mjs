import { profileIdForRoot } from '../dist/profileStore.js';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
const { HttpRateWindow } = await import('../dist/httpRateLimit.js');
const rateWindow = new HttpRateWindow(2, 2, 1000);
if (rateWindow.consume('a', 0) !== 0 || rateWindow.consume('a', 0) !== 0 ||
    rateWindow.consume('a', 0) !== 1 || rateWindow.consume('b', 0) !== 0 ||
    rateWindow.consume('c', 0) !== 1 || rateWindow.consume('c', 1000) !== 0 ||
    rateWindow.consume('a', 1000) !== 0) {
  throw new Error('bounded rate window failed allowance, saturation or expiry regression');
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : undefined;
      server.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
    server.on('error', reject);
  });
}

function waitForListening(child) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`timeout waiting for HTTP server\n${stderr}`)), 15000);
    timer.unref();
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
      if (stderr.includes('HTTP MCP listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`HTTP server exited before listening: ${code}\n${stderr}`));
    });
  });
}

function waitForExit(child, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`timeout waiting for process exit\n${stderr}`));
    }, timeoutMs);
    timer.unref();
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stderr });
    });
  });
}

async function waitForHealthJson(url, timeoutMs = 15000) {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
      lastError = `${response.status} ${await response.text()}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timeout waiting for ${url}\n${lastError}`);
}

async function expectHttpTokenRequired(name, overrides = {}, options = {}) {
  console.log(`[http smoke] token gate: ${name}`);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `codexpro-http-no-token-${name}-`));
  const port = await getFreePort();
  const env = {
    ...process.env,
    CODEXPRO_ROOT: root,
    CODEXPRO_ALLOWED_ROOTS: root,
    CODEXPRO_HOST: '127.0.0.1',
    CODEXPRO_PORT: String(port),
    CODEXPRO_BASH_MODE: 'safe',
    CODEXPRO_WRITE_MODE: 'handoff',
    ...overrides
  };
  delete env.CODEXPRO_HTTP_TOKEN;
  delete env.CODEBASE_BRIDGE_HTTP_TOKEN;
  if (!options.keepAllowNoToken) delete env.CODEXPRO_ALLOW_NO_HTTP_TOKEN;

  const child = spawn('node', ['dist/http.js'], {
    cwd: path.resolve('.'),
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const result = await waitForExit(child);
  if (result.code === 0) {
    throw new Error(`expected ${name} HTTP server without token to fail closed`);
  }
  if (!result.stderr.includes('CODEXPRO_HTTP_TOKEN is required')) {
    throw new Error(`expected ${name} missing-token failure, got:\n${result.stderr}`);
  }
}

async function expectWeakHttpTokenRejected() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-http-weak-token-'));
  const port = await getFreePort();
  const child = spawn('node', ['dist/http.js'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      CODEXPRO_ROOT: root,
      CODEXPRO_ALLOWED_ROOTS: root,
      CODEXPRO_HOST: '127.0.0.1',
      CODEXPRO_PORT: String(port),
      CODEXPRO_HTTP_TOKEN: 'short-token'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const result = await waitForExit(child);
  if (result.code === 0 || !result.stderr.includes('CODEXPRO_HTTP_TOKEN must be at least 24 bytes')) {
    throw new Error(`expected weak HTTP token startup to fail closed, got:\n${result.stderr}`);
  }
}

async function listTools(url, token) {
  const client = new Client({ name: 'codexpro-http-smoke', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
  });
  try {
    await client.connect(transport);
    const result = await client.listTools();
    return result.tools;
  } finally {
    await client.close();
  }
}

function toolNames(tools) {
  return tools.map((tool) => tool.name);
}

function hasWidgetMeta(tools, name, uri) {
  const tool = tools.find((item) => item.name === name);
  const meta = tool?._meta ?? {};
  return meta.ui?.resourceUri === uri && meta['openai/outputTemplate'] === uri;
}

function hasToolCardStatusMeta(tools, name) {
  const tool = tools.find((item) => item.name === name);
  const meta = tool?._meta ?? {};
  return Boolean(meta['openai/toolInvocation/invoking'] || meta['openai/toolInvocation/invoked']);
}

await expectHttpTokenRequired('loopback-default');
await expectHttpTokenRequired('non-loopback', { CODEXPRO_HOST: '0.0.0.0' });
await expectHttpTokenRequired('non-loopback-allow-no-token', { CODEXPRO_HOST: '0.0.0.0', CODEXPRO_ALLOW_NO_HTTP_TOKEN: '1' }, { keepAllowNoToken: true });
await expectHttpTokenRequired('tunnel-mode', { CODEXPRO_TUNNEL_MODE: '1' });
await expectWeakHttpTokenRejected();

async function withClient(url, fn) {
  const client = new Client({ name: 'codexpro-http-smoke', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url));
  try {
    await client.connect(transport);
    return await fn(client, transport);
  } finally {
    await client.close();
  }
}

async function callTool(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    const text = result.content?.find?.((part) => part.type === 'text')?.text ?? JSON.stringify(result.structuredContent);
    throw new Error(`${name} failed: ${text}`);
  }
  return result;
}

async function expectSessionNotFound(response, label) {
  const body = await response.json();
  if (
    response.status !== 404 ||
    !response.headers.get('content-type')?.includes('application/json') ||
    body.error?.code !== -32001 ||
    body.error?.message !== 'Session not found'
  ) {
    throw new Error(`expected ${label} to return JSON-RPC session-not-found 404, got ${response.status} ${JSON.stringify(body)}`);
  }
}

function postToolsListWithSession(baseUrl, token, sessionId) {
  return fetch(`${baseUrl}/mcp?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-session-id': sessionId
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 404, method: 'tools/list', params: {} })
  });
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-http-smoke-'));
const alternateParent = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-http-alternate-parent-'));
const alternateRoot = path.join(alternateParent, 'descendant-workspace');
await fs.mkdir(alternateRoot);
await fs.writeFile(path.join(alternateRoot, 'selected.txt'), 'http alternate workspace\n', 'utf8');
const profileHome = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-http-profile-home-'));
await fs.mkdir(path.join(root, '.codex', 'skills', 'http-smoke-skill'), { recursive: true });
await fs.writeFile(path.join(root, '.codex', 'skills', 'http-smoke-skill', 'SKILL.md'), [
  '---',
  'name: http-smoke-skill',
  'description: HTTP smoke test skill discovery.',
  '---',
  '',
  '# HTTP Smoke Skill',
  ''
].join('\n'), 'utf8');
await fs.writeFile(path.join(root, 'session-checkpoint.txt'), 'checkpoint initial\n', 'utf8');
for (const args of [
  ['init'],
  ['add', '.codex/skills/http-smoke-skill/SKILL.md', 'session-checkpoint.txt'],
  ['-c', 'user.email=smoke@example.com', '-c', 'user.name=Smoke Test', 'commit', '-m', 'http smoke fixture']
]) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
}
await fs.writeFile(path.join(root, 'session-checkpoint.txt'), 'checkpoint changed\n', 'utf8');
const port = await getFreePort();
const genericPort = await getFreePort();
const token = 'codexpro-http-smoke-token';
const runtimeQuerySecret = 'runtimequerysecret1234567890';
const runtimeAccessSecret = 'runtimeaccesssecret1234567890';
const runtimeCloudflareSecret = 'eyJhbGciOiJIUzI1NiJ9.eyJ0dW5uZWwiOiJodHRwLXNtb2tlIn0.signature1234567890';
const staleCloudflareToken = 'eyJhbGciOiJIUzI1NiJ9.eyJ0dW5uZWwiOiJzdGFsZS1odHRwLXNtb2tlIn0.signature1234567890';
const runtimeId = profileIdForRoot(root);
const realAlternateRoot = await fs.realpath(alternateRoot);
const fakeGraph = path.join(profileHome, 'fake-codegraph.mjs');
await fs.writeFile(fakeGraph, `console.log(JSON.stringify({initialized:true,version:'1.6.7',projectPath:process.argv[3],pendingChanges:{added:0,modified:0,removed:0},index:{state:'complete',reindexRecommended:false}}));`);
await fs.mkdir(path.join(profileHome, 'runtime'), { recursive: true });
await fs.writeFile(path.join(profileHome, 'runtime', `${runtimeId}.json`), JSON.stringify({
  version: 1,
  root,
  endpoint: `https://runtime.example/mcp?token=${runtimeQuerySecret}`,
  localStatusUrl: `http://127.0.0.1:${port}/?codexpro_token=${token}&access_token=${runtimeAccessSecret}`,
  note: `cloudflared tunnel run --token ${runtimeCloudflareSecret}`
}, null, 2), 'utf8');
const child = spawn('node', ['dist/http.js'], {
  cwd: path.resolve('.'),
  env: {
    ...process.env,
    HOST: '0.0.0.0',
    PORT: String(genericPort),
    CODEXPRO_ROOT: root,
    CODEXPRO_ALLOWED_ROOTS: [root, alternateParent].join(path.delimiter),
    CODEXPRO_HOST: '127.0.0.1',
    CODEXPRO_PORT: String(port),
    CODEXPRO_HTTP_TOKEN: token,
    CODEXPRO_BASH_MODE: 'safe',
    CODEXPRO_WRITE_MODE: 'handoff',
    CODEXPRO_TOOL_MODE: 'full',
    CODEXPRO_TOOL_CARDS: '0',
    CODEXPRO_WIDGET_DOMAIN: 'https://widgets.codexpro.test',
    CODEXPRO_ANALYSIS: '1',
    CODEXPRO_CODEGRAPH: '1',
    CODEXPRO_CODEGRAPH_EXECUTABLE: process.execPath,
    CODEXPRO_CODEGRAPH_ARGS: JSON.stringify([fakeGraph]),
    CODEXPRO_LSP: '0',
    CODEXPRO_HOME: profileHome,
    CODEXPRO_OPERATION_DIR: path.join(profileHome, 'operations')
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

try {
  await waitForListening(child);
  const baseUrl = `http://127.0.0.1:${port}`;

  const unauthorized = await fetch(`${baseUrl}/healthz`);
  if (unauthorized.status !== 401) {
    throw new Error(`expected unauthenticated healthz to return 401, got ${unauthorized.status}`);
  }

  const unauthorizedRequestId = unauthorized.headers.get('x-codexpro-request-id');
  if (!unauthorizedRequestId || unauthorizedRequestId.length > 96) {
    throw new Error(`unauthenticated response omitted bounded request correlation id: ${unauthorizedRequestId}`);
  }

  const unauthDiagnostics = await fetch(`${baseUrl}/admin/diagnostics`);
  if (unauthDiagnostics.status !== 401) {
    throw new Error(`expected unauthenticated diagnostics to return 401, got ${unauthDiagnostics.status}`);
  }

  const authorized = await fetch(`${baseUrl}/healthz`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (authorized.status !== 200) {
    throw new Error(`expected authenticated healthz to return 200, got ${authorized.status}`);
  }
  const authorizedJson = await authorized.json();
  if (authorizedJson.authRequired !== true) {
    throw new Error(`expected authenticated healthz to report authRequired=true, got ${JSON.stringify(authorizedJson)}`);
  }
  if (authorizedJson.packageName !== pkg.name || authorizedJson.version !== pkg.version) {
    throw new Error(`healthz omitted installed package identity: ${JSON.stringify(authorizedJson)}`);
  }

  for (const header of [`bearer ${token}`, `Bearer    ${token}`]) {
    const variant = await fetch(`${baseUrl}/healthz`, {
      headers: { Authorization: header }
    });
    if (variant.status !== 200) {
      throw new Error(`expected authorization header variant ${JSON.stringify(header)} to return 200, got ${variant.status}`);
    }
  }

  const queryAuthorized = await fetch(`${baseUrl}/healthz?codexpro_token=${encodeURIComponent(token)}`);
  if (queryAuthorized.status !== 200) {
    throw new Error(`expected URL-token healthz to return 200, got ${queryAuthorized.status}`);
  }

  let throttled;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    throttled = await fetch(`${baseUrl}/healthz?codexpro_token=wrong-token-${attempt}`);
    if (throttled.status === 429) break;
  }
  if (throttled?.status !== 429 || !throttled.headers.get('retry-after')) {
    throw new Error(`expected repeated failed authentication to return 429 with Retry-After, got ${throttled?.status}`);
  }
  const validAfterThrottle = await fetch(`${baseUrl}/healthz`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (validAfterThrottle.status !== 200) {
    throw new Error(`authentication throttling blocked a valid token, got ${validAfterThrottle.status}`);
  }

  const clientCorrelationId = 'http-smoke-client-correlation';
  const correlatedHealth = await fetch(`${baseUrl}/healthz`, {
    headers: { Authorization: `Bearer ${token}`, 'X-CodexPro-Request-Id': clientCorrelationId }
  });
  if (correlatedHealth.status !== 200 || correlatedHealth.headers.get('x-codexpro-request-id') !== clientCorrelationId) {
    throw new Error(`request correlation id was not preserved: ${correlatedHealth.status} ${correlatedHealth.headers.get('x-codexpro-request-id')}`);
  }

  const initialDiagnostics = await fetch(`${baseUrl}/admin/diagnostics?codexpro_token=${encodeURIComponent(token)}`);
  const initialDiagnosticsJson = await initialDiagnostics.json();
  if (initialDiagnosticsJson.tool_surface?.registration_observed !== false || initialDiagnosticsJson.tool_surface?.capability_explanations?.find(c=>c.id==='codegraph')?.state !== 'available') throw new Error('initial diagnostics must distinguish verified CodeGraph readiness from unobserved MCP registration');
  if (initialDiagnostics.status !== 200 || initialDiagnosticsJson.connection?.state !== 'no_requests') {
    throw new Error(`expected initial diagnostics with no MCP requests, got ${initialDiagnostics.status} ${JSON.stringify(initialDiagnosticsJson)}`);
  }
  if (JSON.stringify(initialDiagnosticsJson).includes(token)) {
    throw new Error('admin diagnostics leaked the raw auth token');
  }
  if ((initialDiagnosticsJson.telemetry?.counters?.['event:auth_failure'] ?? 0) < 1) {
    throw new Error(`admin diagnostics omitted auth-failure telemetry: ${JSON.stringify(initialDiagnosticsJson.telemetry)}`);
  }

  if (!Number.isInteger(initialDiagnosticsJson.operator?.active_structured_jobs) || initialDiagnosticsJson.operator.active_structured_jobs < 0) throw new Error('admin diagnostics omitted active structured job count');
  // Validate every MCP method before session lookup or body parsing.
  for (const route of ['/mcp', '/MCP/']) {
    for (const method of ['POST', 'GET', 'DELETE']) {
      for (const origin of ['https://attacker.example', 'null', `${baseUrl}.attacker.example`]) {
        const response = await fetch(`${baseUrl}${route}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, Origin: origin }
        });
        if (response.status !== 403) {
          throw new Error(`expected ${method} ${route} to reject invalid Origin ${origin}, got ${response.status}`);
        }
        await response.text();
      }
    }
  }
  const localOriginProbe = await fetch(`${baseUrl}/mcp`, {
    headers: { Authorization: `Bearer ${token}`, Origin: baseUrl }
  });
  if (localOriginProbe.status !== 400) throw new Error(`expected trusted local Origin to reach session validation, got ${localOriginProbe.status}`);
  await localOriginProbe.text();
  const badAdminJson = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"tunnel":'
  });
  const badAdminBody = await badAdminJson.json();
  if (badAdminJson.status !== 400 || badAdminBody.error?.code !== 'invalid_json') {
    throw new Error(`expected invalid admin JSON to return structured 400, got ${badAdminJson.status} ${JSON.stringify(badAdminBody)}`);
  }

  const badMcpJson = await fetch(`${baseUrl}/mcp?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"jsonrpc":'
  });
  const badMcpBody = await badMcpJson.json();
  if (badMcpJson.status !== 400 || badMcpBody.error?.code !== -32700) {
    throw new Error(`expected invalid MCP JSON to return JSON-RPC parse error, got ${badMcpJson.status} ${JSON.stringify(badMcpBody)}`);
  }

  const hugeMcpJson = await fetch(`${baseUrl}/mcp?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { filler: 'x'.repeat(21 * 1024 * 1024) } })
  });
  const hugeMcpBody = await hugeMcpJson.json();
  if (hugeMcpJson.status !== 413 || hugeMcpBody.error?.code !== -32000) {
    throw new Error(`expected oversized MCP body to return JSON-RPC payload error, got ${hugeMcpJson.status} ${JSON.stringify(hugeMcpBody)}`);
  }

  const favicon = await fetch(`${baseUrl}/favicon.ico`);
  if (favicon.status !== 200 || !favicon.headers.get('content-type')?.includes('image/svg+xml')) {
    throw new Error(`expected unauthenticated favicon to return SVG 200, got ${favicon.status} ${favicon.headers.get('content-type')}`);
  }

  const home = await fetch(`${baseUrl}/?codexpro_token=${encodeURIComponent(token)}`);
  const homeText = await home.text();
  const csp = home.headers.get('content-security-policy') || '';
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  if (!nonce || !csp.includes(`style-src 'nonce-${nonce}'`) ||
      !csp.includes("default-src 'none'") || !csp.includes("frame-ancestors 'none'") ||
      csp.includes("'unsafe-inline'") || !homeText.includes(`<script nonce="${nonce}">`) ||
      !homeText.includes(`<style nonce="${nonce}">`)) {
    throw new Error('onboarding CSP did not protect both inline script and style');
  }
  const setupCsp = await fetch(`${baseUrl}/setup`, {headers:{Authorization:`Bearer ${token}`}});
  if (setupCsp.status !== 200 || !setupCsp.headers.get('content-security-policy') ||
      setupCsp.headers.get('content-security-policy') === csp) {
    throw new Error('setup CSP nonce was missing or reused');
  }
  await setupCsp.text();
  if (home.status !== 200 || !home.headers.get('content-type')?.includes('text/html')) {
    throw new Error(`expected authenticated onboarding page to return HTML 200, got ${home.status}`);
  }
  if (
    home.headers.get('cache-control') !== 'no-store' ||
    home.headers.get('referrer-policy') !== 'no-referrer' ||
    home.headers.get('x-content-type-options') !== 'nosniff'
  ) {
    throw new Error('authenticated onboarding page did not set no-store, no-referrer, and nosniff headers');
  }
  if (!homeText.includes('CodexPro Local Control') || !homeText.includes('CLI controls') || !homeText.includes('Connect ChatGPT') || !homeText.includes('Runtime guardrails') || !homeText.includes('data-diagnostics-output') || !homeText.includes('/admin/diagnostics')) {
    throw new Error('onboarding page did not include expected admin setup copy');
  }
  if (!homeText.includes('Connection profile') || !homeText.includes('data-profile-form')) {
    throw new Error('onboarding page did not include the saved profile editor');
  }
  for (const expected of ['data-view="overview"', 'data-view="profile"', 'data-view="connect"', 'data-view="diagnostics"', 'Effective capabilities', 'Counterfactual Test Lab', 'Offline Contract Lab', 'data-settings-advanced', 'data-tunnel-field', 'data-profile-reset', 'data-profile-dirty', 'data-profile-exists="false"', 'data-save-profile', 'aria-live="polite"', 'updateVisibleTunnelFields', 'captureProfileDefaults', 'commitProfileDefaults', 'beforeunload', 'Save changes for next start', 'Create hook configuration', 'Add a project hook', 'Enable reviewed project hooks', 'Disable project hooks']) {
    if (!homeText.includes(expected)) throw new Error(`onboarding page omitted simplified settings behavior: ${expected}`);
  }
  // The o shortcut opens this page. Keep ordinary settings editable and
  // make reviewed local profile selection discoverable without granting
  // a remotely accessible elevation endpoint.
  for (const expected of ['Edit settings and access profile', 'data-access-profile-choices', 'Current access profile', 'Saved next-launch access profile', 'codexpro settings set --access-profile safe', 'codexpro settings set --access-profile full', 'codexpro settings set --access-profile unrestricted', 'codexpro settings show', 'codexpro settings access', 'Review additional scopes locally']) {
    if (!homeText.includes(expected)) throw new Error(`status page omitted profile settings: ${expected}`);
  }
  if (/name="(?:accessProfile|hostScopeRoots)"/.test(homeText)) throw new Error('remote settings form must not submit access authority');
  if (!homeText.includes('name="tunnel"') || !homeText.includes('name="write"') || !homeText.includes('name="toolMode"')) {
    throw new Error('simplified onboarding lost an essential policy control');
  }
  if (!homeText.includes('history.replaceState') || !homeText.includes('initialUrl.searchParams.delete("codexpro_token")')) {
    throw new Error('onboarding page did not remove query credentials from browser history');
  }
  if (!homeText.includes('Authorization: "Bearer " + connectorToken') || homeText.includes('fetch("/admin/profile" + window.location.search')) {
    throw new Error('onboarding profile save did not reuse the captured token as a Bearer credential');
  }
  for (const fieldName of ['tunnelName', 'ngrokConfig', 'cloudflareConfig', 'cloudflareTokenFile', 'toolCards', 'bashTranscript', 'widgetDomain', 'analysisEnabled', 'artifactExportEnabled', 'goalsEnabled', 'codeGraphEnabled', 'codeGraphExecutable', 'codeGraphArgs', 'lspEnabled', 'lspExecutable', 'lspArgs', 'allowGitPush', 'inheritEnv', 'connectionTest', 'noInstallCloudflared']) {
    if (!homeText.includes(`name="${fieldName}"`)) {
      throw new Error(`onboarding page did not include profile field ${fieldName}`);
    }
  }
  if (homeText.includes("syncCallDeadline") || homeText.includes("Synchronous tool-call deadline")) throw new Error("retired deadline controls are still present");
  if (homeText.includes(token)) {
    throw new Error('onboarding page leaked the raw auth token');
  }
  for (const leaked of [runtimeQuerySecret, runtimeAccessSecret, runtimeCloudflareSecret]) {
    if (homeText.includes(leaked)) throw new Error(`onboarding page leaked runtime secret: ${leaked}`);
  }

  const profileBefore = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`);
  const profileBeforeJson = await profileBefore.json();
  if (profileBeforeJson.capability_explanations?.find(c => c.id === 'codegraph')?.state !== 'available') throw new Error('profile did not report observed CodeGraph readiness');
  if (profileBefore.status !== 200 || profileBeforeJson.exists !== false) {
    throw new Error(`expected empty admin profile response, got ${profileBefore.status} ${JSON.stringify(profileBeforeJson)}`);
  }
  if (JSON.stringify(profileBeforeJson).includes(token)) {
    throw new Error('admin profile GET leaked the raw auth token');
  }
  for (const leaked of [runtimeQuerySecret, runtimeAccessSecret, runtimeCloudflareSecret]) {
    if (JSON.stringify(profileBeforeJson).includes(leaked)) throw new Error(`admin profile GET leaked runtime secret: ${leaked}`);
  }

  const securityHeaders = profileBefore.headers;
  for (const [header, expected] of [
    ['cache-control', 'no-store'],
    ['referrer-policy', 'no-referrer'],
    ['x-content-type-options', 'nosniff'],
    ['x-frame-options', 'DENY'],
    ['permissions-policy', 'camera=(), microphone=(), geolocation=()']
  ]) {
    if (securityHeaders.get(header) !== expected) {
      throw new Error(`missing or wrong ${header} header: ${securityHeaders.get(header)}`);
    }
  }
  if (securityHeaders.get('access-control-allow-origin')) {
    throw new Error('permissive CORS is still enabled on admin responses');
  }

  const crossOriginProfile = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
    body: JSON.stringify({ tunnel: 'none' })
  });
  const crossOriginJson = await crossOriginProfile.json().catch(() => ({}));
  if (crossOriginProfile.status !== 403 || crossOriginJson.error?.code !== 'origin_denied') {
    throw new Error(`cross-origin admin POST was not rejected: ${crossOriginProfile.status} ${JSON.stringify(crossOriginJson)}`);
  }

  // A form-compatible content type must not be treated as an empty profile patch.
  const nonJsonProfile = await fetch(`${baseUrl}/admin/profile`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'text/plain', origin: baseUrl },
    body: '{}'
  });
  if (nonJsonProfile.status !== 415) throw new Error(`admin accepted a non-JSON profile request: ${nonJsonProfile.status}`);
  const profileAfterNonJson = await fetch(`${baseUrl}/admin/profile`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if ((await profileAfterNonJson.json()).exists !== false) throw new Error('non-JSON request created a profile');
  for (const accessProfile of ['full', 'unrestricted']) {
    const denied = await fetch(`${baseUrl}/admin/profile`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: baseUrl },
      body: JSON.stringify({ accessProfile })
    });
    if (denied.status !== 400) throw new Error(`remote profile elevation was accepted: ${accessProfile}`);
  }
  const deniedBash = await fetch(baseUrl + '/admin/profile', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json', origin: baseUrl },
    body: JSON.stringify({ bash: 'full' })
  });
  if (deniedBash.status !== 400) throw new Error('remote Settings enabled Full Bash without reviewed access');
  const afterElevation = await fetch(`${baseUrl}/admin/profile`, { headers: { Authorization: `Bearer ${token}` } });
  if ((await afterElevation.json()).exists !== false) throw new Error('rejected profile selection created saved settings');

  const sameOriginProbe = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: baseUrl },
    body: JSON.stringify({ tunnel: 'nonsense-value' })
  });
  if (sameOriginProbe.status === 403) {
    throw new Error('same-origin admin POST was rejected by the origin guard');
  }

  const invalidProfile = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tunnel: 'ngrok',
      hostname: 'codexpro-http-smoke.ngrok-free.app',
      requireBashSession: true,
      bashSession: ''
    })
  });
  if (invalidProfile.status !== 400) {
    throw new Error(`expected invalid guarded profile to return 400, got ${invalidProfile.status}`);
  }
  await fs.mkdir(path.join(profileHome, 'profiles'), { recursive: true });
  await fs.writeFile(path.join(profileHome, 'profiles', `${runtimeId}.json`), JSON.stringify({
    version: 1,
    root,
    tunnel: 'cloudflare-named',
    hostname: 'stale.example.com',
    cloudflareToken: staleCloudflareToken,
    cloudflareTokenFile: path.join(root, 'stale-cloudflare-token'),
    bashRuntime: 'native-bash',
    bashExecutable: path.join(root, 'saved-bash.exe'),
    gitExecutable: path.join(root, 'saved-git.exe')
  }, null, 2), 'utf8');

  const profileSave = await fetch(`${baseUrl}/admin/profile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      tunnel: 'ngrok',
      hostname: 'https://codexpro-http-smoke.ngrok-free.app/mcp',
      port,
      mode: 'agent',
      bash: 'safe',
      bashTranscript: 'full',
      codexSessions: 'metadata',
      codexDir: path.join(root, '.codex'),
      bashSession: 'http-main',
      requireBashSession: true,
      write: 'workspace',
      toolMode: 'full',
      toolCards: true,
      widgetDomain: 'https://widgets.codexpro.test',
      analysisEnabled: true,
      artifactExportEnabled: true,
      goalsEnabled: true,
      codeGraphEnabled: true,
      codeGraphExecutable: 'codegraph',
      codeGraphArgs: [],
      lspEnabled: false,
      lspExecutable: '',
      lspArgs: [],
      allowGitPush: false,
      inheritEnv: false,
      connectionTest: false,
      ngrokConfig: path.join(root, 'ngrok.yml'),
      cloudflareTokenFile: 'cloudflare-token',
      noInstallCloudflared: true
    })
  });
  const profileSaveJson = await profileSave.json();
  if (profileSaveJson.capability_explanations?.find(c=>c.id==='codegraph')?.state !== 'available') throw new Error('saving next-launch settings must retain current CodeGraph readiness');
  if (profileSave.status !== 200 || profileSaveJson.saved !== true) {
    throw new Error(`expected admin profile save to pass, got ${profileSave.status} ${JSON.stringify(profileSaveJson)}`);
  }
  if (JSON.stringify(profileSaveJson).includes(token)) {
    throw new Error('admin profile save response leaked the raw auth token');
  }
  const savedProfile = JSON.parse(await fs.readFile(profileSaveJson.profile_path, 'utf8'));
  if ('syncCallDeadlineMode' in savedProfile || 'syncCallDeadlineMs' in savedProfile) throw new Error('obsolete deadline keys saved in profile');
  if (
    savedProfile.tunnel !== 'ngrok' ||
    savedProfile.hostname !== 'codexpro-http-smoke.ngrok-free.app' ||
    savedProfile.bashRuntime !== 'native-bash' ||
    savedProfile.bashExecutable !== path.join(root, 'saved-bash.exe') ||
    savedProfile.gitExecutable !== path.join(root, 'saved-git.exe') ||
    savedProfile.bashTranscript !== 'full' ||
    savedProfile.codexSessions !== 'metadata' ||
    savedProfile.bashSession !== 'http-main' ||
    savedProfile.requireBashSession !== true ||
    savedProfile.toolCards !== true ||
    savedProfile.analysisEnabled !== true ||
    savedProfile.artifactExportEnabled !== true ||
    savedProfile.goalsEnabled !== true ||
    savedProfile.codeGraphEnabled !== true ||
    savedProfile.codeGraphExecutable !== 'codegraph' ||
    JSON.stringify(savedProfile.codeGraphArgs) !== '[]' ||
    savedProfile.lspEnabled !== false ||
    JSON.stringify(savedProfile.lspArgs) !== '[]' ||
    savedProfile.allowGitPush !== false ||
    savedProfile.inheritEnv !== false ||
    savedProfile.connectionTest !== false ||
    savedProfile.ngrokConfig !== path.join(root, 'ngrok.yml') ||
    savedProfile.noInstallCloudflared !== true ||
    savedProfile.token !== token
  ) {
    throw new Error(`admin profile save wrote unexpected profile: ${JSON.stringify(savedProfile)}`);
  }
  if (savedProfile.cloudflareToken || savedProfile.cloudflareTokenFile) {
    throw new Error(`admin profile save kept cloudflare token config on ngrok profile: ${JSON.stringify(savedProfile)}`);
  }
  await fs.writeFile(profileSaveJson.profile_path, JSON.stringify({
    ...savedProfile,
    allowedRoots: [realAlternateRoot]
  }, null, 2), 'utf8');

  const staleSave = await fetch(baseUrl + '/admin/profile', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json', 'If-Match': '"' + profileSaveJson.revision + '"' },
    body: JSON.stringify({ toolCards: false })
  });
  if (staleSave.status !== 409 || (await staleSave.json()).error?.code !== 'profile_conflict') {
    throw new Error('stale Settings save did not reject concurrent local changes');
  }
  const currentSaved = JSON.parse(await fs.readFile(profileSaveJson.profile_path, 'utf8'));
  if (JSON.stringify(currentSaved.allowedRoots) !== JSON.stringify([realAlternateRoot]) || !currentSaved.toolCards) throw new Error('conflicting save changed local settings');
  const legacyDeadlineProfile = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tunnel: 'none', syncCallDeadlineMode: 'observe', syncCallDeadlineMinutes: 12 })
  });
  if (legacyDeadlineProfile.status !== 400) {
    throw new Error(`retired deadline inputs must be rejected by strict admin profile validation, received ${legacyDeadlineProfile.status}`);
  }
  const localProfile = await fetch(`${baseUrl}/admin/profile?codexpro_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tunnel: 'none', bashTranscript: 'auto' })
  });
  const localProfileJson = await localProfile.json();
  const localSavedProfile = JSON.parse(await fs.readFile(localProfileJson.profile_path, 'utf8'));
  if (
    localProfile.status !== 200 ||
    localSavedProfile.bashTranscript !== 'auto' ||
    localSavedProfile.hostname ||
    localSavedProfile.ngrokConfig ||
    localSavedProfile.tunnelName ||
    localSavedProfile.cloudflareConfig ||
    localSavedProfile.cloudflareToken ||
    localSavedProfile.cloudflareTokenFile ||
    JSON.stringify(localSavedProfile.allowedRoots) !== JSON.stringify([realAlternateRoot]) ||
    localProfileJson.profile?.hostname ||
    localProfileJson.profile?.ngrokConfig ||
    localProfileJson.profile?.cloudflareToken ||
    localProfileJson.profile?.cloudflareTokenFile ||
    localProfileJson.effective?.hostname ||
    localProfileJson.effective?.ngrokConfig ||
    localProfileJson.effective?.cloudflareToken ||
    localProfileJson.effective?.cloudflareTokenFile
  ) {
    throw new Error(`admin profile local-only save kept stale tunnel config: ${JSON.stringify(localProfileJson)} ${JSON.stringify(localSavedProfile)}`);
  }

  // Opt-in real-browser check, using a locally available Playwright module and
  // Chromium installation. No download or project dependency is required.
  if (process.env.CODEXPRO_SETTINGS_PLAYWRIGHT) {
    const { pathToFileURL } = await import('node:url');
    const assert = (await import('node:assert/strict')).default;
    const { chromium } = await import(pathToFileURL(process.env.CODEXPRO_SETTINGS_PLAYWRIGHT).href);
    const browser = await chromium.launch({ executablePath: process.env.CODEXPRO_SETTINGS_CHROMIUM || undefined, headless: true });
    try {
      const context = await browser.newContext({ viewport: {width: 1280, height: 900} });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const url = new URL(baseUrl);
      url.searchParams.set('codexpro_token', token);
      url.hash = 'profile';
      const open = async p => { await p.goto(url.href); await p.locator('[data-access-choice]').waitFor(); };
      await open(page);
      assert.equal(new URL(page.url()).searchParams.has('codexpro_token'), false);
      const oldRevision = await page.locator('[data-profile-form]').getAttribute('data-profile-revision');
      assert.match(oldRevision, /^[a-f0-9]{64}$/);
      await page.locator('[data-theme-choice]').selectOption('dark');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      await page.locator('[data-theme-choice]').selectOption('light');
      await page.locator('[data-settings-query]').fill('codegraph');
      assert.equal(await page.locator('[data-access-profile-choices]').isVisible(), false);
      assert.equal(await page.locator('[data-settings-advanced]').getAttribute('open'), '');
      await page.locator('[data-settings-query]').fill('');
      await page.locator('[data-access-choice]').selectOption('full');
      await page.locator('[data-scope-paths]').fill('relative-path');
      await page.locator('[data-prepare-access]').click();
      assert.match(await page.locator('[data-access-feedback]').textContent(), /absolute directory/);
      await page.locator('[data-scope-paths]').fill([realAlternateRoot, realAlternateRoot].join('\n'));
      await page.locator('[data-prepare-access]').click();
      assert.match(await page.locator('[data-access-feedback]').textContent(), /duplicate/);
      await page.locator('[data-scope-paths]').fill(realAlternateRoot);
      await page.locator('[data-prepare-access]').click();
      assert.match(await page.locator('[data-access-command]').textContent(), /--access-profile full/);
      assert.equal((await fs.readFile(localProfileJson.profile_path, 'utf8')).includes('"accessProfile"'), false);
      await page.locator('[data-access-choice]').selectOption('unrestricted');
      assert.equal(await page.locator('[data-scope-paths]').inputValue(), '');
      await page.locator('[data-access-choice]').selectOption('full');
      assert.equal(await page.locator('[data-scope-paths]').inputValue(), realAlternateRoot);
      await page.locator('[data-reset-access]').click();
      assert.equal(await page.locator('[data-access-choice]').inputValue(), 'safe');
      const stalePage = await context.newPage();
      await open(stalePage);
      await page.locator('[name="toolCards"]').uncheck();
      assert.match(await page.locator('[data-profile-dirty]').textContent(), /Unsaved/);
      await page.locator('[data-profile-reset]').click();
      assert.equal(await page.locator('[name="toolCards"]').isChecked(), true);
      await page.locator('[name="toolCards"]').uncheck();
      const saved = page.waitForResponse(r => r.url().endsWith('/admin/profile') && r.request().method() === 'POST');
      await page.locator('[data-save-profile]').click();
      const saveResponse = await saved;
      assert.equal(saveResponse.status(), 200);
      assert.deepEqual(saveResponse.request().postDataJSON(), { toolCards: false });
      await page.waitForFunction(() => document.querySelector('[data-profile-status]').textContent.includes('Profile saved'));
      await stalePage.locator('[name="analysisEnabled"]').uncheck();
      const conflict = stalePage.waitForResponse(r => r.url().endsWith('/admin/profile') && r.request().method() === 'POST');
      await stalePage.locator('[data-save-profile]').click();
      assert.equal((await conflict).status(), 409);
      await stalePage.waitForFunction(() => document.querySelector('[data-profile-status]').textContent.includes('changed elsewhere'));
      await stalePage.close();
      await page.locator('[data-refresh-profile]').click();
      await page.locator('[data-access-choice]').waitFor();
      assert.equal(new URL(page.url()).searchParams.has('codexpro_token'), false);
      assert.equal(new URL(page.url()).hash, '#profile');
      assert.equal(await page.locator('[name="toolCards"]').isChecked(), false);
      assert.equal(await page.locator('[name="analysisEnabled"]').isChecked(), true);
      assert.equal(await page.locator('[data-theme-choice]').inputValue(), 'light');
      await page.locator('[name="toolCards"]').check();
      const restored = page.waitForResponse(r => r.url().endsWith('/admin/profile') && r.request().method() === 'POST');
      await page.locator('[data-save-profile]').click();
      assert.equal((await restored).status(), 200);
      await page.waitForFunction(() => document.querySelector('[data-profile-status]').textContent.includes('Profile saved'));
      await page.locator('[href="#overview"]').click();
      assert.equal(await page.locator('#overview').isVisible(), true);
      // Four related runtime controls must form a single aligned row on desktop.
      const runtimeRows = await page.locator('#overview > .status .row').evaluateAll(rows => rows.slice(-4).map(row => ({top:row.getBoundingClientRect().top,width:row.getBoundingClientRect().width})));
      assert.equal(new Set(runtimeRows.map(row=>row.top)).size,1,'desktop access/tool/write/bash cards must share a row');
      assert.ok(Math.max(...runtimeRows.map(row=>row.width))-Math.min(...runtimeRows.map(row=>row.width))<1,'desktop runtime cards must have equal widths');
      await page.locator('[href="#connect"]').click();
      assert.equal(await page.locator('#connect').isVisible(), true);
      await page.locator('[href="#diagnostics"]').click();
      assert.equal(await page.locator('#diagnostics').isVisible(), true);
      await page.locator('.section-tabs [href="#profile"]').click();
      for (const width of [1280, 768, 390, 320]) {
        await page.setViewportSize({width, height: 900});
        for (const view of ['overview', 'profile', 'connect', 'diagnostics']) {
          await page.locator('.section-tabs [href="#'+view+'"]').click();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
          assert.equal(overflow, false, view + ' horizontal overflow at ' + width);
          const shot = await page.screenshot();
          assert.ok(shot.length > 1000);
        }
      }
      assert.deepEqual(errors, []);
      console.log('[settings browser] navigation, search, themes, scoped drafts, save/discard, stale conflict, persistence and responsive screenshots passed');
    } finally { await browser.close(); }
  }

  const queryTools = await listTools(`${baseUrl}/mcp?codexpro_token=${encodeURIComponent(token)}`);
  const queryToolNames = toolNames(queryTools);
  for (const expected of ['server_config', 'effective_policy', 'connection_diagnostics', 'tool_surface_diagnostics', 'local_telemetry', 'operation_status', 'codexpro_self_test', 'codexpro_inventory', 'open_current_workspace', 'open_workspace', 'workspace_snapshot', 'tree', 'search', 'load_skill', 'git_status', 'git_diff', 'show_changes', 'read_handoff', 'wait_for_handoff', 'codex_context', 'handoff_to_agent', 'handoff_to_codex', 'export_pro_context']) {
    if (!queryToolNames.includes(expected)) {
      throw new Error(`URL-token MCP tools/list missing ${expected}; got ${queryToolNames.join(', ')}`);
    }
  }
  for (const hidden of ['write', 'edit']) {
    if (queryToolNames.includes(hidden)) {
      throw new Error(`HTTP handoff mode should not advertise ${hidden}; got ${queryToolNames.join(', ')}`);
    }
  }
  const toolCardUri = 'ui://widget/codexpro-tool-card-v13.html';
  for (const visualTool of queryToolNames) {
    if (hasWidgetMeta(queryTools, visualTool, toolCardUri) || hasToolCardStatusMeta(queryTools, visualTool)) {
      throw new Error(`${visualTool} exposed widget metadata while CODEXPRO_TOOL_CARDS is off`);
    }
  }

  const headerTools = await listTools(`${baseUrl}/mcp`, token);
  const headerToolNames = toolNames(headerTools);
  if (!headerToolNames.includes('server_config')) {
    throw new Error(`bearer MCP tools/list missing server_config; got ${headerToolNames.join(', ')}`);
  }

  const mcpUrl = `${baseUrl}/mcp?codexpro_token=${encodeURIComponent(token)}`;
  const beforeCloseResponse = await fetch(baseUrl + '/admin/diagnostics', { headers: { Authorization: 'Bearer ' + token } });
  const beforeClose = (await beforeCloseResponse.json()).connection;
  if (beforeCloseResponse.status !== 200 || !(beforeClose.response_failures > 0) || !(beforeClose.http_failure_reasons.origin_denied > 0) || !(beforeClose.http_failure_reasons.malformed_request > 0) || !(beforeClose.http_failure_reasons.payload_too_large > 0)) {
    throw new Error('expected deliberately rejected requests to appear in diagnostics');
  }
  await withClient(mcpUrl, async (diagnosticClient) => {
    const connection = await callTool(diagnosticClient, 'connection_diagnostics');
    if (connection.structuredContent.capabilities?.structured_jobs !== 'available') throw new Error(`connection_diagnostics omitted capabilities: ${JSON.stringify(connection.structuredContent)}`);
    if (!['healthy', 'degraded'].includes(connection.structuredContent.state)) {
      throw new Error(`connection_diagnostics did not observe live MCP traffic: ${JSON.stringify(connection.structuredContent)}`);
    }
    const surface = await callTool(diagnosticClient, 'tool_surface_diagnostics');
    if (surface.structuredContent.capability_explanations?.find(c => c.id === 'codegraph')?.state !== 'available') throw new Error('MCP diagnostics did not report observed CodeGraph readiness');
    if ('deadline' in connection.structuredContent || 'deadline' in surface.structuredContent) throw new Error('obsolete deadline exposed by diagnostics');
    if (surface.structuredContent.matches_expected !== true) {
      throw new Error(`tool_surface_diagnostics mismatch: ${JSON.stringify(surface.structuredContent)}`);
    }
    const localTelemetry = await callTool(diagnosticClient, 'local_telemetry');
    if (!(localTelemetry.structuredContent.totalEvents > 0) || JSON.stringify(localTelemetry.structuredContent).includes(token)) {
      throw new Error(`local_telemetry was empty or leaked token: ${JSON.stringify(localTelemetry.structuredContent)}`);
    }
  });
  const liveDiagnostics = await fetch(`${baseUrl}/admin/diagnostics?codexpro_token=${encodeURIComponent(token)}`);
  const liveDiagnosticsJson = await liveDiagnostics.json();
  if (liveDiagnosticsJson.tool_surface?.capability_explanations?.find(c => c.id === 'codegraph')?.state !== 'available') throw new Error('HTTP diagnostics did not report observed CodeGraph readiness');
  if (liveDiagnostics.status !== 200 || liveDiagnosticsJson.connection?.request_arrivals < 1 || liveDiagnosticsJson.tool_surface?.registered_tools?.length < 1) {
    throw new Error(`admin diagnostics did not reflect live MCP activity: ${liveDiagnostics.status} ${JSON.stringify(liveDiagnosticsJson)}`);
  }
  if (JSON.stringify(liveDiagnosticsJson).includes(token)) throw new Error('live admin diagnostics leaked the raw auth token');
  if (liveDiagnosticsJson.connection?.state !== 'healthy' || liveDiagnosticsJson.connection?.response_failures !== beforeClose.response_failures) {
    throw new Error(`normal MCP client close degraded connection diagnostics: ${JSON.stringify(liveDiagnosticsJson.connection)}`);
  }

  await withClient(mcpUrl, async (firstClient) => {
    const opened = await callTool(firstClient, 'open_current_workspace', { include_tree: false });
    const changes = await callTool(firstClient, 'show_changes', {
      workspace_id: opened.structuredContent.workspace_id,
      path: 'session-checkpoint.txt'
    });
    if (!changes.structuredContent.changed || changes.structuredContent.review_checkpoint_hit) {
      throw new Error(`first HTTP session did not receive its workspace changes: ${JSON.stringify(changes.structuredContent)}`);
    }
  });
  await withClient(mcpUrl, async (secondClient) => {
    const opened = await callTool(secondClient, 'open_current_workspace', { include_tree: false });
    const changes = await callTool(secondClient, 'show_changes', {
      workspace_id: opened.structuredContent.workspace_id,
      path: 'session-checkpoint.txt'
    });
    if (!changes.structuredContent.changed || changes.structuredContent.review_checkpoint_hit) {
      throw new Error(`show_changes checkpoint leaked across HTTP sessions: ${JSON.stringify(changes.structuredContent)}`);
    }
  });
  const churnClients = [];
  try {
    for (let index = 0; index < 70; index += 1) {
      const churnClient = new Client({ name: `codexpro-http-churn-${index}`, version: '0.0.0' });
      const churnTransport = new StreamableHTTPClientTransport(new URL(mcpUrl));
      await churnClient.connect(churnTransport);
      await churnClient.listTools();
      churnClients.push(churnClient);
    }
    const oldestChurnClient = await callTool(churnClients[0], 'server_config');
    if (oldestChurnClient.structuredContent.version !== pkg.version) throw new Error('HTTP session churn evicted a still-live client below the supported concurrency envelope');
  } finally {
    for (const churnClient of churnClients) await churnClient.close().catch(() => undefined);
  }
  const unknownSession = '00000000-0000-4000-8000-000000000000';
  await expectSessionNotFound(await postToolsListWithSession(baseUrl, token, unknownSession), 'unknown POST session');
  await expectSessionNotFound(await fetch(`${baseUrl}/mcp?codexpro_token=${encodeURIComponent(token)}`, {
    headers: {
      accept: 'text/event-stream',
      'mcp-session-id': unknownSession
    }
  }), 'unknown GET session');
  await withClient(mcpUrl, async (client, transport) => {
    await client.listTools();
    const staleSession = transport.sessionId;
    if (!staleSession) throw new Error('HTTP MCP client did not receive a session id');
    await transport.terminateSession();
    await expectSessionNotFound(await postToolsListWithSession(baseUrl, token, staleSession), 'stale POST session');
  });

  await withClient(mcpUrl, async (client) => {
    const resources = await client.listResources();
    const toolCard = resources.resources.find((resource) => resource.uri === toolCardUri);
    if (!toolCard) throw new Error(`HTTP MCP resources/list missing ${toolCardUri}`);
    if (toolCard.mimeType !== 'text/html;profile=mcp-app') {
      throw new Error(`unexpected HTTP tool-card mime type: ${toolCard.mimeType}`);
    }
    const legacyToolCardUris = ['ui://widget/codexpro-tool-card-v12.html', 'ui://widget/codexpro-tool-card-v11.html', 'ui://widget/codexpro-tool-card-v10.html', 'ui://widget/codexpro-tool-card-v9.html', 'ui://widget/codexpro-tool-card-v8.html'];
    for (const legacyToolCardUri of legacyToolCardUris) {
      const legacyToolCard = resources.resources.find((resource) => resource.uri === legacyToolCardUri);
      if (!legacyToolCard) throw new Error(`HTTP MCP resources/list missing legacy ${legacyToolCardUri}`);
    }
    const widget = await client.readResource({ uri: toolCardUri });
    const widgetText = widget.contents?.[0]?.text ?? '';
    const widgetMeta = widget.contents?.[0]?._meta ?? {};
    for (const required of ['extractStructuredContent', 'renderWorkspace', 'renderBash', 'details class="fold"', 'ui/notifications/tool-result', 'copy-card-output', 'applyHostTheme', 'Result unavailable', 'Connected workspace', 'Verification completed']) {
      if (!widgetText.includes(required)) throw new Error(`HTTP tool-card widget resource missing ${required}`);
    }
    if (widgetText.includes('Waiting for tool result') || widgetText.includes('codexpro-sheen')) {
      throw new Error('HTTP tool-card widget retained the v9 loading treatment');
    }
    if (!widgetText.includes('renderChangeAnalysis')) {
      throw new Error('HTTP tool-card widget resource did not include expected Apps bridge code');
    }
    if (!widgetMeta.ui?.csp || !widgetMeta['openai/widgetCSP']) {
      throw new Error('HTTP tool-card widget resource did not expose standard and ChatGPT CSP metadata');
    }
    if (widgetMeta.ui?.domain !== 'https://widgets.codexpro.test' || widgetMeta['openai/widgetDomain'] !== 'https://widgets.codexpro.test') {
      throw new Error('HTTP tool-card widget resource did not expose standard and ChatGPT widget domain metadata');
    }
    for (const legacyToolCardUri of legacyToolCardUris) {
      const legacyWidget = await client.readResource({ uri: legacyToolCardUri });
      if (legacyWidget.contents?.[0]?.uri !== legacyToolCardUri) {
        throw new Error('HTTP legacy tool-card widget resource did not preserve requested URI');
      }
      if (!(legacyWidget.contents?.[0]?.text ?? '').includes('Result unavailable')) {
        throw new Error('HTTP legacy tool-card widget resource did not serve current HTML');
      }
    }
  });

  const currentOpened = await withClient(mcpUrl, async (client) => {
    const result = await callTool(client, 'open_current_workspace', { include_tree: false });
    if (result.structuredContent.codexpro_tool !== 'open_current_workspace') {
      throw new Error('HTTP tool result was not tagged for widget rendering');
    }
    if (result.structuredContent.tool_mode !== 'full') {
      throw new Error(`open_current_workspace did not expose tool_mode: ${result.structuredContent.tool_mode}`);
    }
    if (result.structuredContent.skill_inventory?.length) {
      throw new Error('HTTP open_current_workspace discovered skills by default');
    }
    const withSkills = await callTool(client, 'open_current_workspace', {
      include_tree: false,
      include_skills: true
    });
    if (!withSkills.structuredContent.skill_inventory?.some?.((skill) => skill.name === 'http-smoke-skill')) {
      throw new Error('HTTP open_current_workspace did not discover workspace skill inventory when requested');
    }
    return result.structuredContent.workspace_id;
  });

  await withClient(mcpUrl, async (client) => {
    const result = await callTool(client, 'open_workspace', {
      root,
      include_tree: false
    });
    if (result.structuredContent.skill_inventory?.length) {
      throw new Error('HTTP open_workspace discovered skills by default');
    }
    const withSkills = await callTool(client, 'open_workspace', {
      root,
      include_tree: false,
      include_skills: true
    });
    if (!withSkills.structuredContent.skill_inventory?.some?.((skill) => skill.name === 'http-smoke-skill')) {
      throw new Error('HTTP open_workspace did not discover workspace skill inventory when requested');
    }
  });

  await withClient(mcpUrl, async (client) => {
    const inventory = await callTool(client, 'codexpro_inventory', {
      include_global_skills: false,
      include_mcp_servers: false
    });
    if (inventory.structuredContent.codexpro_tool !== 'codexpro_inventory') {
      throw new Error('HTTP inventory result was not tagged for widget rendering');
    }
    const loadedSkill = await callTool(client, 'load_skill', {
      name: 'http-smoke-skill',
      source: 'workspace'
    });
    if (loadedSkill.structuredContent.skill?.name !== 'http-smoke-skill' || !loadedSkill.structuredContent.text?.includes('# HTTP Smoke Skill')) {
      throw new Error('HTTP load_skill did not return bounded SKILL.md content');
    }
  });

  const opened = await withClient(mcpUrl, async (client) => {
    const result = await callTool(client, 'open_workspace', { include_tree: false });
    return result.structuredContent.workspace_id;
  });
  if (opened !== currentOpened) {
    throw new Error(`open_current_workspace returned ${currentOpened}, open_workspace default returned ${opened}`);
  }

  await withClient(mcpUrl, async (firstClient) => {
    const alternate = await callTool(firstClient, 'open_workspace', {
      root: alternateRoot,
      include_tree: false
    });
    const firstSelected = await callTool(firstClient, 'read', { path: 'selected.txt' });
    const firstText = firstSelected.content?.find?.((part) => part.type === 'text')?.text ?? '';
    if (!firstText.includes('http alternate workspace')) {
      throw new Error(`first HTTP session did not retain selected workspace: ${firstText}`);
    }

    await withClient(mcpUrl, async (secondClient) => {
      const secondList = await callTool(secondClient, 'list_workspaces');
      if (
        secondList.structuredContent.selected_workspace_id === alternate.structuredContent.workspace_id
        || secondList.structuredContent.workspaces.some((workspace) => workspace.root === alternateRoot)
      ) {
        throw new Error(`HTTP workspace selection leaked between MCP sessions: ${JSON.stringify(secondList.structuredContent)}`);
      }

      const secondRead = await callTool(secondClient, 'read', {
        workspace_id: alternate.structuredContent.workspace_id,
        path: 'selected.txt'
      });
      const secondText = secondRead.content?.find?.((part) => part.type === 'text')?.text ?? '';
      if (!secondText.includes('http alternate workspace')) {
        throw new Error(`second HTTP session could not resolve the first session workspace id: ${secondText}`);
      }

      const secondListAfterExplicitAccess = await callTool(secondClient, 'list_workspaces');
      if (secondListAfterExplicitAccess.structuredContent.selected_workspace_id === alternate.structuredContent.workspace_id) {
        throw new Error(`explicit cross-session workspace id changed the second session selection: ${JSON.stringify(secondListAfterExplicitAccess.structuredContent)}`);
      }
    });

    const firstList = await callTool(firstClient, 'list_workspaces');
    if (firstList.structuredContent.selected_workspace_id !== alternate.structuredContent.workspace_id) {
      throw new Error(`first HTTP session lost its workspace selection: ${JSON.stringify(firstList.structuredContent)}`);
    }
  });

  await withClient(mcpUrl, async (client) => {
    const list = await callTool(client, 'list_workspaces');
    const ids = list.structuredContent.workspaces.map((workspace) => workspace.id);
    if (!ids.includes(opened)) {
      throw new Error(`session list_workspaces missing configured workspace ${opened}; got ${ids.join(', ')}`);
    }

    const snapshot = await callTool(client, 'workspace_snapshot', { workspace_id: opened, max_depth: 1 });
    if (snapshot.structuredContent.workspace_id !== opened) {
      throw new Error(`workspace_snapshot returned ${snapshot.structuredContent.workspace_id}, expected ${opened}`);
    }

    const tree = await callTool(client, 'tree', { workspace_id: opened, max_depth: 1, max_entries: 10 });
    if (tree.structuredContent.workspace_id !== opened) {
      throw new Error(`tree returned ${tree.structuredContent.workspace_id}, expected ${opened}`);
    }

    const codexContext = await callTool(client, 'codex_context', { workspace_id: opened });
    if (codexContext.structuredContent.workspace_id !== opened) {
      throw new Error(`codex_context returned ${codexContext.structuredContent.workspace_id}, expected ${opened}`);
    }
  });

  try {
    await fs.stat(path.join(root, '.ai-bridge'));
    throw new Error('read-only HTTP smoke path created .ai-bridge unexpectedly');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  await withClient(mcpUrl, async (client) => {
    const exported = await callTool(client, 'export_pro_context', {
      workspace_id: opened,
      max_files: 4,
      max_total_bytes: 80000
    });
    if (exported.structuredContent.path !== '.ai-bridge/pro-context.md') {
      throw new Error(`unexpected pro context path: ${exported.structuredContent.path}`);
    }
  });
  await fs.stat(path.join(root, '.ai-bridge', 'pro-context.md'));
} finally {
  child.kill('SIGTERM');
  await waitForExit(child).catch(() => {});
}

// A separate, owned fixture exercises explicit browser Origins and header-only MCP.
const { createScratch, removeScratch } = await import('../dist/scratchSafety.js');
const headerScratch = await createScratch();
let headerChild;
try {
  const headerPort = await getFreePort();
  headerChild = spawn(process.execPath, ['dist/http.js'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      CODEXPRO_ROOT: headerScratch.root,
      CODEXPRO_ALLOWED_ROOTS: headerScratch.root,
      CODEXPRO_HOME: headerScratch.root,
      CODEXPRO_HOST: '127.0.0.1',
      CODEXPRO_PORT: String(headerPort),
      CODEXPRO_HTTP_TOKEN: token,
      CODEXPRO_MCP_ALLOW_QUERY_TOKEN: '0',
      CODEXPRO_MCP_ALLOWED_ORIGINS: 'https://trusted.example'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitForListening(headerChild);
  const headerBase = `http://127.0.0.1:${headerPort}`;
  for (const method of ['POST', 'GET', 'DELETE']) {
    for (const [route, name] of [['/mcp', 'codexpro_token'], ['/MCP/', 'token']]) {
      const query = new URLSearchParams([[name, token]]);
      const response = await fetch(`${headerBase}${route}?${query}`, { method });
      if (response.status !== 401) throw new Error(`expected header-only rejection for ${method} ${route}, got ${response.status}`);
    }
  }
  for (const origin of ['https://trusted.example', 'https://untrusted.example']) {
    const response = await fetch(`${headerBase}/mcp`, {
      headers: { Origin: origin, Authorization: `Bearer ${token}` }
    });
    const expected = origin === 'https://trusted.example' ? 400 : 403;
    if (response.status !== expected) throw new Error(`unexpected Origin decision: ${response.status}`);
  }
  const headerTools = await listTools(`${headerBase}/mcp`, token);
  if (!headerTools.some(tool => tool.name === 'server_config')) throw new Error('header-only MCP discovery failed');
  const statusQuery = new URLSearchParams([['token', token]]);
  const statusResponse = await fetch(`${headerBase}/healthz?${statusQuery}`);
  if (!statusResponse.ok) throw new Error('local status query authentication regressed');
} finally {
  if (headerChild && headerChild.exitCode === null && headerChild.signalCode === null) {
    const exited = waitForExit(headerChild);
    headerChild.kill('SIGTERM');
    await exited;
  }
  await removeScratch(headerScratch);
}

const disabledRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-http-disabled-tools-'));
const disabledPort = await getFreePort();
const disabledToken = 'codexpro-http-disabled-token';
const disabledChild = spawn('node', ['dist/http.js'], {
  cwd: path.resolve('.'),
  env: {
    ...process.env,
    CODEXPRO_ROOT: disabledRoot,
    CODEXPRO_ALLOWED_ROOTS: disabledRoot,
    CODEXPRO_PORT: String(disabledPort),
    CODEXPRO_HTTP_TOKEN: disabledToken,
    CODEXPRO_BASH_MODE: 'off',
    CODEXPRO_WRITE_MODE: 'off',
    CODEXPRO_TOOL_MODE: 'full'
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
try {
  await waitForListening(disabledChild);
  const disabledBase = `http://127.0.0.1:${disabledPort}`;
  const disabledTools = await listTools(`${disabledBase}/mcp?codexpro_token=${encodeURIComponent(disabledToken)}`);
  const disabledToolNames = toolNames(disabledTools);
  for (const hiddenTool of ['bash', 'write', 'edit']) {
    if (disabledToolNames.includes(hiddenTool)) {
      throw new Error(`HTTP disabled mode should not advertise ${hiddenTool}; got ${disabledToolNames.join(', ')}`);
    }
  }
  await withClient(`${disabledBase}/mcp?codexpro_token=${encodeURIComponent(disabledToken)}`, async (client) => {
    const config = await callTool(client, 'server_config');
    if (config.structuredContent.bashMode !== 'off' || config.structuredContent.writeMode !== 'off') {
      throw new Error(`HTTP disabled mode server_config mismatch: ${JSON.stringify(config.structuredContent)}`);
    }
  });
} finally {
  disabledChild.kill('SIGTERM');
  await waitForExit(disabledChild).catch(() => {});
}

const cliRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-cli-http-smoke-'));
await fs.mkdir(path.join(cliRoot, '.codex'), { recursive: true });
const cliPort = await getFreePort();
const badNoAuth = spawn(process.execPath, [
  'scripts/codexpro.mjs',
  'start',
  '--root',
  cliRoot,
  '--tunnel',
  'none',
  '--no-auth',
  '--host',
  '0.0.0.0',
  '--port',
  String(cliPort)
], {
  cwd: path.resolve('.'),
  env: {
    ...process.env,
    CODEXPRO_HOME: await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-cli-http-bad-home-'))
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
const badNoAuthExit = await waitForExit(badNoAuth);
if (badNoAuthExit.code === 0 || !badNoAuthExit.stderr.includes('--no-auth is only allowed')) {
  throw new Error(`non-loopback --no-auth was not rejected\n${badNoAuthExit.stderr}`);
}
const cliChild = spawn(process.execPath, [
  'scripts/codexpro.mjs',
  'start',
  '--root',
  cliRoot,
  '--tunnel',
  'none',
  '--no-auth',
  '--port',
  String(cliPort),
  '--access-profile',
  'full',
  '--codex-sessions',
  'metadata',
  '--codex-dir',
  '.codex',
  '--tool-cards',
  'on',
  '--bash',
  'full',
  '--tool-mode',
  'full'
], {
  cwd: path.resolve('.'),
  env: {
    ...process.env,
    CODEXPRO_HOME: await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-cli-http-home-'))
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
try {
  const cliHealth = await waitForHealthJson(`http://127.0.0.1:${cliPort}/healthz`);
  if (cliHealth.accessProfile !== 'full') throw new Error('explicit local Full launch not reported by healthz');
  if (process.env.CODEXPRO_SETTINGS_PLAYWRIGHT) {
    const { pathToFileURL } = await import('node:url');
    const assert = (await import('node:assert/strict')).default;
    const { chromium } = await import(pathToFileURL(process.env.CODEXPRO_SETTINGS_PLAYWRIGHT).href);
    const browser = await chromium.launch({ executablePath: process.env.CODEXPRO_SETTINGS_CHROMIUM || undefined, headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${cliPort}/#profile`);
      const navigation = page.waitForNavigation({waitUntil:'domcontentloaded',timeout:5000});
      await page.locator('[data-refresh-profile]').click();
      await navigation;
      await page.locator('[data-access-choice]').waitFor();
      assert.equal(new URL(page.url()).search,'');
      assert.equal(new URL(page.url()).hash,'#profile');
    } finally { await browser.close(); }
  }
  // Tokenless mode must not trust a browser-supplied rebinding Host.
  const { request } = await import('node:http');
  for (const route of ['/healthz', '/mcp', '/admin/profile']) {
    const status = await new Promise((resolve, reject) => {
      const req = request(`http://127.0.0.1:${cliPort}${route}`, {
        headers: { Host: 'untrusted.example' }
      }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end();
    });
    if (status !== 403) throw new Error(`tokenless HTTP accepted an untrusted Host at ${route}: ${status}`);
  }
  const expectedCliCodexDir = await fs.realpath(path.join(cliRoot, '.codex'));
  await withClient(`http://127.0.0.1:${cliPort}/mcp`, async (client) => {
    const config = await callTool(client, 'server_config');
    if (config.structuredContent.toolCards !== true) throw new Error('HTTP card-enabled fixture did not enable cards');
    if (config.structuredContent.accessProfile !== 'full') throw new Error('explicit local Full launch not forwarded to MCP server');
    const tools = (await client.listTools()).tools;
    const bash = tools.find(t => t.name === 'bash');
    const workspace = tools.find(t => t.name === 'open_current_workspace');
    if (!bash || bash._meta?.ui?.resourceUri || bash._meta?.['openai/outputTemplate'] || bash._meta?.['openai/toolInvocation/invoking'] || bash._meta?.['openai/toolInvocation/invoked']) {
      throw new Error('HTTP Bash unexpectedly requested a card');
    }
    if (workspace?._meta?.ui?.resourceUri !== 'ui://widget/codexpro-tool-card-v13.html') throw new Error('HTTP workspace card missing');
    const first = await callTool(client, 'bash', {command:"printf 'http-first'",transcript:'full'});
    const second = await callTool(client, 'bash', {command:"printf 'http-second' >&2; exit 7"});
    if (first.structuredContent.stdout !== 'http-first' || second.structuredContent.stderr !== 'http-second' || second.structuredContent.exitCode !== 7 ||
        !first.content.some(p => p.type === 'text' && p.text.includes('http-first')) || !second.content.some(p => p.type === 'text' && p.text.includes('http-second'))) {
      throw new Error('HTTP Bash transcript evidence missing across sequential calls');
    }
    const actualCliCodexDir = await fs.realpath(config.structuredContent.codexDir);
    const comparableActual = process.platform === 'win32' ? actualCliCodexDir.toLowerCase() : actualCliCodexDir;
    const comparableExpected = process.platform === 'win32' ? expectedCliCodexDir.toLowerCase() : expectedCliCodexDir;
    if (comparableActual !== comparableExpected) {
      throw new Error(`relative --codex-dir resolved to ${config.structuredContent.codexDir}, expected ${expectedCliCodexDir}`);
    }
  });
} finally {
  cliChild.kill('SIGTERM');
  await waitForExit(cliChild).catch(() => {});
}

const connectionTestPort = await getFreePort();
const connectionTestHome = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-connection-test-home-'));
const connectionTestBatchDir = path.join(connectionTestHome, 'batches');
let connectionTestStderr = '';
const connectionTestChild = spawn(process.execPath, [
  'scripts/codexpro.mjs',
  'connection-test',
  '--root',
  cliRoot,
  '--tunnel',
  'none',
  '--no-auth',
  '--no-profile',
  '--port',
  String(connectionTestPort)
], {
  cwd: path.resolve('.'),
  env: {
    ...process.env,
    CODEXPRO_HOME: connectionTestHome,
    CODEXPRO_BATCH_DIR: connectionTestBatchDir
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
connectionTestChild.stderr.on('data', (chunk) => {
  connectionTestStderr += String(chunk);
});
try {
  await waitForHealthJson(`http://127.0.0.1:${connectionTestPort}/healthz`);
  const tools = await listTools(`http://127.0.0.1:${connectionTestPort}/mcp`);
  const names = toolNames(tools);
  for (const expected of ['read', 'tree', 'search', 'load_skill']) {
    if (!names.includes(expected)) throw new Error(`connection-test missing ${expected}; got ${names.join(', ')}`);
  }
  for (const hidden of ['codexpro', 'codexpro_self_test', 'write', 'edit', 'apply_patch', 'bash', 'export_pro_context', 'handoff_to_agent', 'handoff_to_codex']) {
    if (names.includes(hidden)) throw new Error(`connection-test exposed ${hidden}; got ${names.join(', ')}`);
  }
  for (const tool of tools) {
    const annotations = tool.annotations ?? {};
    if (annotations.readOnlyHint !== true || annotations.openWorldHint !== false || annotations.destructiveHint !== false) {
      throw new Error(`connection-test exposed non-read-only annotations for ${tool.name}: ${JSON.stringify(annotations)}`);
    }
  }
  await withClient(`http://127.0.0.1:${connectionTestPort}/mcp`, async (client) => {
    const config = await callTool(client, 'server_config');
    const gathered = await callTool(client, 'gather_context', {target_path:'.',max_bytes:2000});
    if (gathered.structuredContent.complete !== true || gathered.structuredContent.continuation_token !== null || gathered.structuredContent.batch !== undefined) throw new Error('connection-test context persisted continuation metadata');
    if (await fs.stat(connectionTestBatchDir).catch(error => { if (error.code === 'ENOENT') return null; throw error; })) throw new Error('connection-test created a batch state directory');
    if (config.structuredContent.connectionTest !== true || config.structuredContent.toolCards !== false) {
      throw new Error(`unexpected connection-test config: ${JSON.stringify(config.structuredContent)}`);
    }
  });
  const logDeadline = Date.now() + 3000;
  while (!connectionTestStderr.includes('[CodexPro] POST /mcp received') && Date.now() < logDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!connectionTestStderr.includes('[CodexPro] POST /mcp received')) {
    throw new Error(`connection-test did not print request-arrival logs\n${connectionTestStderr}`);
  }
} finally {
  connectionTestChild.kill('SIGTERM');
  await waitForExit(connectionTestChild).catch(() => {});
}

console.log('✓ http smoke test passed');
