import assert from 'node:assert/strict';
import { loadConfig } from '../dist/config.js';
import { createScratch, removeScratch } from '../dist/scratchSafety.js';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const scratch = await createScratch();
const env = {...process.env, CODEXPRO_HOME:scratch.root, CODEXPRO_BASH_TRANSCRIPT:'', CODEXPRO_TOOL_CARDS:'1'};
const success = "printf 'fixture-success'";
const failure = "printf 'fixture-stdout'; printf 'fixture-stderr' >&2; exit 7";
async function test(defaultMode, testCases) {
  const args = ['dist/stdio.js','--root',scratch.root,'--allow-root',scratch.root,'--tool-mode','full','--bash','full','--write','workspace'];
  if(defaultMode) args.push('--bash-transcript',defaultMode);
  const client = new Client({name:'bash-transcript-smoke',version:'1'});
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args,env}));
    const config = (await client.callTool({name:'server_config',arguments:{}})).structuredContent;
    assert.equal(config.bashTranscript,defaultMode ?? 'auto');
    const bash = (await client.listTools()).tools.find(t=>t.name==='bash');
    assert.deepEqual(bash.inputSchema.properties.transcript.enum,['auto','compact','full']);
    // Terminal calls are data-first even when rich tool cards are enabled.
    assert.equal(config.toolCards,true);
    assert.equal(bash._meta?.ui?.resourceUri,undefined);
    assert.equal(bash._meta?.['openai/outputTemplate'],undefined);
    assert.equal(bash._meta?.['openai/toolInvocation/invoking'],undefined);
    assert.equal(bash._meta?.['openai/toolInvocation/invoked'],undefined);
    for (const [command, override, effective, code] of testCases) {
      const result = await client.callTool({name:'bash',arguments:{command,...(override?{transcript:override}:{})}});
      assert.notEqual(result.isError,true,JSON.stringify(result.structuredContent));
      const data = result.structuredContent;
      const text = result.content[0].text;
      assert.equal(data.exitCode,code);
      assert.equal(data.transcript_mode,override ?? defaultMode ?? 'auto');
      assert.equal(data.transcript_effective,effective);
      assert.match(data.stdout,/fixture-/);
      assert.equal(text.includes('## stdout'),effective==='full',text);
      if(effective==='full') {
        assert.ok(text.includes(data.stdout));
        if(code!==0) assert.ok(text.includes(data.stderr));
      } else assert.match(text,/structured tool result/);
    }
    if (!defaultMode) {
      if (process.platform === 'win32' && config.bashRuntime?.runtime === 'native-bash') {
        // Native-to-MSYS argv can silently discard the tail of a long script.
        // A syntactically valid truncated prefix can still exit successfully.
        const prefix = "printf 'fixture-prefix\\n'; #";
        const suffix = "\nprintf 'fixture-suffix\\n'";
        const commandOfLength = length => prefix + 'x'.repeat(length - prefix.length - suffix.length) + suffix;
        const boundary = await client.callTool({name:'bash',arguments:{command:commandOfLength(8000)}});
        assert.notEqual(boundary.isError,true);
        assert.equal(boundary.structuredContent.exitCode,0);
        assert.equal(boundary.structuredContent.stdout.replace(/\r\n/g,'\n'),'fixture-prefix\nfixture-suffix\n');
        const oversized = await client.callTool({name:'bash',arguments:{command:commandOfLength(9000)}});
        const managed = await client.callTool({name:'start_workspace_process',arguments:{command:commandOfLength(8001)}});
        for (const rejected of [oversized, managed]) {
          assert.equal(rejected.isError,true,'oversized native Windows Bash must be rejected before execution');
          assert.match(rejected.content[0].text,/8000|8,000/);
        }
      }
      const interrupted = await client.callTool({name:'bash',arguments:{command:"printf 'fixture-timeout'; sleep 5",timeout_ms:1000}});
      assert.notEqual(interrupted.isError,true);
      assert.equal(interrupted.structuredContent.terminationReason,'timeout');
      assert.equal(interrupted.structuredContent.transcript_effective,'full');
      assert.match(interrupted.content[0].text,/Termination: timeout/);
      const first = await client.callTool({name:'bash',arguments:{command:success,idempotency_key:'fixture-replay'}});
      const replay = await client.callTool({name:'bash',arguments:{command:success,idempotency_key:'fixture-replay',transcript:'full'}});
      assert.equal(replay.structuredContent.replayed,true);
      assert.equal(replay.structuredContent.operation.id,first.structuredContent.operation.id);
      assert.match(replay.content[0].text,/command not repeated/);
    }
    const invalid = await client.callTool({name:'bash',arguments:{command:success,transcript:'invalid'}});
    assert.equal(invalid.isError,true);
    const after = (await client.callTool({name:'server_config',arguments:{}})).structuredContent;
    assert.equal(after.bashTranscript,defaultMode ?? 'auto');
  } finally { await client.close(); }
}
try {
  await test(undefined,[[success,undefined,'compact',0],[failure,undefined,'full',7],[success,'full','full',0],[failure,'compact','compact',7],[success,'auto','compact',0]]);
  await test('compact',[[failure,undefined,'compact',7],[failure,'auto','full',7],[success,'full','full',0]]);
  await test('full',[[success,undefined,'full',0],[success,'auto','compact',0],[failure,'compact','compact',7]]);
  assert.equal(loadConfig(['--root',scratch.root,'--bash-transcript','auto']).bashTranscript,'auto');
  console.log('bash transcript MCP smoke passed');
} finally { await removeScratch(scratch); }
