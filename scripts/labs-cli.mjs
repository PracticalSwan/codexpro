import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../dist/config.js';
import { PathGuard, WorkspaceManager } from '../dist/guard.js';
import { WorkspacePolicyRegistry, toolRulesForPolicy } from '../dist/policyOps.js';
import { evaluatePolicyRules, policyResourcesForTool } from '../dist/policyRules.js';
import { challengeTests, challengeRequestShape } from '../dist/challengeTests.js';
import { simulateContract, contractRequestShape } from '../dist/contractLab.js';

export function labsHelp() {
  console.log([
    'CodexPro Testing Labs',
    '',
    'Challenge tests: prove whether selected tests notice a deliberate code change.',
    '  codexpro labs challenge --root .',
    '  codexpro labs challenge --check-id check_... --mutations-file mutations.json --confirm',
    '  Add --timeout-ms 15000 or --json if needed.',
    '  mutations.json: [{"path":"src/logic.js","old_text":"n >= 2","new_text":"n > 2"}]',
    '',
    'Offline contracts: generate repeatable JSON and HTTP error fixtures.',
    '  codexpro labs contract --path schema.json --seed 42',
    '  codexpro labs contract --path openapi.json --operation-path /feedback --method post --status 200',
    '',
    'These local commands do not start a tunnel or change settings. Saved modes and workspace policy apply.',
    'Challenge requires Full, workspace-write and host Bash access. Contract requires Full mode.',
    'Experiments run trusted project tests in disposable copies; dependencies are not installed or shared.',
    'Guide: https://github.com/PracticalSwan/codexpro/blob/main/docs/testing-labs.md'
  ].join('\n'));
}

async function readManifest(guard, workspace, config, file) {
  const resolved = guard.resolve(workspace, file);
  const canonical = await fs.realpath(resolved.absPath);
  const compare = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
  if (compare(canonical) !== compare(resolved.absPath)) throw new Error('Linked mutation manifests are not supported.');
  const handle = await fs.open(resolved.absPath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > Math.min(config.maxReadBytes, 65536)) throw new Error('Mutation manifest exceeds the file size limit.');
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('Mutation manifest changed during read.');
    try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(buffer.subarray(0, offset))); }
    catch { throw new Error('Mutation manifest must be a UTF-8 JSON array.'); }
  } finally { await handle.close(); }
}
function parseRequest(shape, request) {
  const result = z.object(shape).safeParse(request);
  if (!result.success) throw new Error('Invalid lab arguments: ' + result.error.issues.map(issue => issue.path.join('.') || 'request').join(', ') + '. Run codexpro labs --help.');
  return result.data;
}

export async function runLabsCli(action, args, configArgs) {
  if (!['challenge','contract'].includes(action)) throw new Error('Choose challenge or contract. Run codexpro labs --help.');
  const keys = new Set(['root','allowRoots','json',...(action === 'challenge' ? ['checkId','mutationsFile','confirm','timeoutMs','sessionId'] : ['path','seed','operationPath','method','status'])]);
  if (Object.keys(args).some(key => !keys.has(key)) || args.allowRoots?.length) throw new Error('Unsupported lab option. Run codexpro labs --help.');
  const initial = loadConfig(configArgs);
  const registry = new WorkspacePolicyRegistry(initial);
  const workspace = new WorkspaceManager(initial).defaultWorkspace();
  const config = registry.effectiveConfig(workspace.root);
  if (config.toolMode !== 'full') throw new Error('Testing Labs require Full mode. Check codexpro settings and workspace policy.');
  const guard = new PathGuard(config);
  const rules = toolRulesForPolicy(registry.ensure(workspace.root).policy);
  const checkPolicy = (name, input) => {
    if (evaluatePolicyRules(rules, name, policyResourcesForTool(name, input)).effect === 'deny') throw new Error('Lab action denied by workspace policy.');
  };
  if (action === 'contract') {
    const operation = args.operationPath || args.method || args.status ? {path:args.operationPath,method:args.method,status:args.status} : undefined;
    const request = parseRequest(contractRequestShape,{path:args.path,seed:args.seed === undefined ? undefined : Number(args.seed),operation});
    checkPolicy('simulate_contract',request);
    checkPolicy('read',{path:request.path});
    const result = await simulateContract(config,guard,workspace,request);
    console.log(JSON.stringify(result,null,2));
    return;
  }
  let mutations;
  if (args.mutationsFile) {
    if (args.confirm !== true || !args.checkId) throw new Error('Provide --check-id and --confirm before reading a mutation manifest.');
    checkPolicy('read',{path:args.mutationsFile});
    mutations = await readManifest(guard,workspace,config,args.mutationsFile);
  }
  const request = parseRequest(challengeRequestShape,{check_id:args.checkId,confirm:args.confirm,mutations,timeout_ms:args.timeoutMs === undefined ? undefined : Number(args.timeoutMs),session_id:args.sessionId});
  checkPolicy('challenge_tests',request);
  const result = await challengeTests(config,guard,workspace,request,(name,resource) => checkPolicy(name,name === 'bash' ? {command:resource} : {path:resource}));
  if (args.json) console.log(JSON.stringify(result,null,2));
  else if (result.mode === 'discover') {
    console.log('Eligible tests:\n' + (result.checks.map(c=>c.id+'  '+c.command).join('\n') || 'None found.') + '\n\n' + result.note);
  } else {
    console.log('Baseline: ' + result.baseline.status + '\n' + result.mutations.map(m=>m.path + ': ' + m.status + ' - ' + m.reason).join('\n') + '\n\n' + result.note);
  }
  if (result.mode === 'experiment' && result.baseline.status !== 'passed') process.exitCode = 2;
}
