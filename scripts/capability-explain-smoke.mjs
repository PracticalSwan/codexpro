import assert from 'node:assert/strict';
import { loadConfig } from '../dist/config.js';
import { explainCapabilities } from '../dist/capabilityExplain.js';

const config = loadConfig(['--tool-mode', 'full', '--write', 'off', '--bash', 'off']);
const capabilities = explainCapabilities({
  config: { ...config, analysisEnabled: true, codeGraphEnabled: true, lspEnabled: true, localServiceProbeEnabled: false },
  registeredTools: ['job_status', 'start_checks', 'inspect_workspace', 'codegraph_sync', 'code_intelligence_status'],
  providerStatuses: [{ id: 'codegraph', available: false, detail: 'fixture unavailable' }, { id: 'lsp', available: true }]
});
assert.equal(capabilities.find((item) => item.id === 'workspace_write')?.state, 'disabled');
assert.equal(capabilities.find((item) => item.id === 'codegraph')?.state, 'unavailable');
assert.equal(capabilities.find((item) => item.id === 'lsp')?.state, 'available');
const readOnlyGraph = explainCapabilities({ config: { ...config, codeGraphEnabled: true }, registeredTools: ['code_intelligence_status'], providerStatuses: [{ id: 'codegraph', available: true, detail: 'CodeGraph index is available and current.' }] });
assert.equal(readOnlyGraph.find((item) => item.id === 'codegraph')?.state, 'available');
const noStatusTool = explainCapabilities({ config: { ...config, codeGraphEnabled: true }, registeredTools: ['codegraph_sync'], providerStatuses: [{ id: 'codegraph', available: true }] });
assert.equal(noStatusTool.find((item) => item.id === 'codegraph')?.state, 'unavailable');
const unknown = explainCapabilities({ config: { ...config, codeGraphEnabled: true }, registeredTools: ['code_intelligence_status'] });
assert.equal(unknown.find((item) => item.id === 'codegraph')?.state, 'degraded');
const availableExport = explainCapabilities({ config: { ...config, artifactExportEnabled: true }, registeredTools: ['export_file'] });
assert.equal(availableExport.find((item) => item.id === 'artifact_export')?.state, 'available');
const absentExport = explainCapabilities({ config: { ...config, artifactExportEnabled: true }, registeredTools: [] });
assert.equal(absentExport.find((item) => item.id === 'artifact_export')?.state, 'unavailable');
const disabledExport = explainCapabilities({ config: { ...config, artifactExportEnabled: false }, registeredTools: ['export_file'] });
assert.equal(disabledExport.find((item) => item.id === 'artifact_export')?.state, 'disabled');
const docker = {...config,executionBackend:'docker',goalsEnabled:true,bashMode:'full',writeMode:'workspace'};
const dockerCaps=explainCapabilities({config:docker,registeredTools:['job_status','start_workspace_process','propose_goal','goal_status']});
assert.equal(dockerCaps.find(item=>item.id==='structured_jobs')?.state,'unavailable');
assert.equal(dockerCaps.find(item=>item.id==='durable_goals')?.state,'unavailable');
assert.match(dockerCaps.find(item=>item.id==='durable_goals')?.reason,/host.only/i);
const managedOnly=explainCapabilities({config,registeredTools:['job_status','start_workspace_process']});
assert.equal(managedOnly.find(item=>item.id==='structured_jobs')?.state,'unavailable');
console.log('capability explanation smoke passed');
