import { TelemetryRegistry } from '../dist/telemetry.js';
import { connectionDiagnostics, diagnosticsSnapshot, toolSurfaceDiagnostics } from '../dist/diagnosticsOps.js';
import { loadConfig } from '../dist/config.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

function assert(condition, message) { if (!condition) throw new Error(message); }

const telemetry = new TelemetryRegistry({ maxEvents: 3, maxCounters: 16 });
let connection = connectionDiagnostics(telemetry.snapshot(), 0);
assert(connection.state === 'no_requests', `expected no_requests, got ${connection.state}`);
telemetry.record({ stage: 'request_arrival', status: 'ok' });
connection = connectionDiagnostics(telemetry.snapshot(), 0);
assert(connection.state === 'arrived_not_dispatched', `expected arrived_not_dispatched, got ${connection.state}`);
telemetry.record({ stage: 'dispatch', status: 'error', tool: 'read' });
connection = connectionDiagnostics(telemetry.snapshot(), 0);
assert(connection.state === 'dispatch_failed', `expected dispatch_failed, got ${connection.state}`);
telemetry.record({ stage: 'dispatch', status: 'ok', tool: 'read' });
telemetry.record({ stage: 'completion', status: 'ok', tool: 'read', durationMs: 12, resultBytes: 40 });
telemetry.record({ stage: 'response', status: 'error' });
connection = connectionDiagnostics(telemetry.snapshot(), 1);
assert(connection.state === 'response_failed', `expected response_failed, got ${connection.state}`);
telemetry.record({ stage: 'request_arrival', status: 'ok' });
telemetry.record({ stage: 'dispatch', status: 'ok', tool: 'read' });
telemetry.record({ stage: 'completion', status: 'ok', tool: 'read', durationMs: 4, resultBytes: 20 });
telemetry.record({ stage: 'response', status: 'ok' });
connection = connectionDiagnostics(telemetry.snapshot(), 1);
assert(connection.state === 'healthy', `expected recovered healthy state after a successful response, got ${connection.state}`);
assert(connection.response_failures === 1, `historical response failure counter should remain visible, got ${connection.response_failures}`);
assert(telemetry.snapshot().events.length === 3, 'telemetry detail records were not bounded');

const secret = 'sk-diagnostics-secret-marker-123456789';
telemetry.record({ stage: 'completion', status: 'error', tool: 'bash', errorBoundary: `Authorization: Bearer ${secret}` });
const serialized = JSON.stringify(telemetry.snapshot());
assert(!serialized.includes(secret), 'telemetry retained a token');
assert(!serialized.includes('Authorization: Bearer'), 'telemetry retained credential-bearing text');
telemetry.record({ stage: 'completion', status: 'error', tool: 'read', errorBoundary: 'failed at C:\\Users\\private-user\\secret.txt' });
assert(!JSON.stringify(telemetry.snapshot()).includes('private-user'), 'telemetry retained an absolute path');
for (let i = 0; i < 100; i += 1) telemetry.record({ stage: 'backend', status: 'ok', backend: `backend-${i}` });
assert(Object.keys(telemetry.snapshot().counters).length <= telemetry.maxCounters, 'telemetry counters were not bounded');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codexpro-diagnostics-'));
const config = loadConfig(['--root', root, '--allow-root', root, '--tool-mode', 'full', '--write', 'workspace', '--bash', 'safe']);
const surface = toolSurfaceDiagnostics(config, ['read', 'write', 'unexpected_tool'], ['read', 'write', 'bash']);
assert(surface.missing_tools.includes('bash'), 'tool diagnostics did not identify missing expected tool');
assert(surface.unexpected_tools.includes('unexpected_tool'), 'tool diagnostics did not identify unexpected registered tool');
assert(surface.configured.tool_mode === 'full' && surface.configured.write_mode === 'workspace', 'tool diagnostics omitted configured modes');
const providerConfig = { ...config, analysisEnabled: true, codeGraphEnabled: true };
const providerTools = ['code_intelligence_status'];
const graphReady = [{ id: 'codegraph', available: true, detail: 'CodeGraph index is available and current.' }];
const graphUnavailable = [{ id: 'codegraph', available: false, detail: 'CodeGraph index is stale.' }];
assert(toolSurfaceDiagnostics(providerConfig, providerTools, providerTools, undefined, graphReady).capability_explanations.find(item => item.id === 'codegraph')?.state === 'available', 'diagnostics omitted observed provider readiness');
assert(toolSurfaceDiagnostics(providerConfig, providerTools, providerTools, undefined, graphUnavailable).capability_explanations.find(item => item.id === 'codegraph')?.state === 'unavailable', 'diagnostics hid provider failure');
assert(toolSurfaceDiagnostics(providerConfig, providerTools, providerTools).capability_explanations.find(item => item.id === 'codegraph')?.state === 'degraded', 'unobserved readiness must not be reported as available');
const graphSnapshot = diagnosticsSnapshot(providerConfig, telemetry.snapshot(), providerTools, providerTools, 0, { providerStatuses: graphReady });
assert(graphSnapshot.tool_surface.capability_explanations.find(item => item.id === 'codegraph')?.state === 'available', 'HTTP diagnostics dropped provider readiness');
const surfaceText = JSON.stringify(surface);
assert(!surfaceText.includes(root), 'tool diagnostics leaked absolute workspace path');

const runtimeDiag = diagnosticsSnapshot(
  config, telemetry.snapshot(), ['read'], ['read'], 2,
  {
    activeStructuredJobs: 1,
    runtimeGenerationId: 'runtime-test-generation',
    runtimeTransportState: 'ready'
  }
);
assert(runtimeDiag.operator?.current_runtime?.generation_id === 'runtime-test-generation', 'diagnostics omitted current runtime generation');
assert(runtimeDiag.operator?.active_structured_jobs === 1, 'diagnostics omitted active structured job count');
assert(runtimeDiag.operator?.current_runtime?.transport === 'ready');
assert(!('deadline' in surface));

console.log('✓ diagnostics smoke test passed');
