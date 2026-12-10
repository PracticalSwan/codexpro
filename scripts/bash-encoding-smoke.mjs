import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import { PathGuard } from '../dist/guard.js';
import { bashInvocationArgs, prepareBashInvocation, MAX_BASH_COMMAND_UTF16, decodeBashOutput, resolveBashRuntime, runBash, makeRestrictedBashEnv } from '../dist/bashOps.js';

// Both one-shot and managed host processes use this launcher argument builder.
const native = { runtime: 'native-bash', executable: 'bash.exe' };
const wsl = { runtime: 'wsl', executable: 'wsl.exe' };
const unix = { runtime: 'unix-bash', executable: '/bin/bash' };
const atLimit = '中'.repeat(8000);
assert.deepEqual(bashInvocationArgs(native, atLimit), ['-lc', atLimit]);
assert.throws(() => bashInvocationArgs(native, atLimit + '中'), /8,000 UTF-16/);
assert.throws(() => bashInvocationArgs(native, '😀'.repeat(4001)), /8,000 UTF-16/);
assert.deepEqual(bashInvocationArgs(wsl, 'printf ok'), ['--exec', 'bash', '-lc', 'printf ok']);
assert.deepEqual(bashInvocationArgs(unix, atLimit + '中'), ['-lc', atLimit + '中']);

assert.equal(prepareBashInvocation(native, 'printf short').transport, 'argv');
assert.equal(prepareBashInvocation(native, atLimit).transport, 'framed-stdin');
assert.equal(prepareBashInvocation(native, '😀'.repeat(4001)).transport, 'framed-stdin');
assert.equal(prepareBashInvocation(native, '\\"'.repeat(3000)).transport, 'framed-stdin');
assert.equal(prepareBashInvocation(native, 'x'.repeat(MAX_BASH_COMMAND_UTF16)).input.length, MAX_BASH_COMMAND_UTF16 + 1);
assert.throws(() => prepareBashInvocation(native, 'x'.repeat(MAX_BASH_COMMAND_UTF16 + 1)), /100,000 UTF-16/);
assert.throws(() => prepareBashInvocation(native, 'x'+String.fromCharCode(0)), /NUL or malformed Unicode/);
assert.throws(() => prepareBashInvocation(native, String.fromCharCode(0xd800)), /NUL or malformed Unicode/);

function mustNotDetect() {
  throw new Error('encoding detection must not run');
}

const zh = '\u4e2d\u6587\u7f16\u7801\u68c0\u6d4b\u91cd\u590d\u5185\u5bb9';
const ascii = Buffer.from('plain ASCII output');
const utf8Text = `UTF-8 ${zh}`;
const utf8 = Buffer.from(utf8Text);
assert.equal(decodeBashOutput(ascii, 'win32', false, mustNotDetect), 'plain ASCII output');
assert.equal(decodeBashOutput(utf8, 'win32', false, mustNotDetect), utf8Text);

const gb18030Text = `Windows GB18030 ${zh}`.repeat(8);
const gb18030 = iconv.encode(gb18030Text, 'gb18030');
assert.equal(decodeBashOutput(gb18030, 'win32'), gb18030Text, 'real chardet GB18030 decode failed');
const gbkText = `Windows GBK ${zh}`.repeat(8);
const gbk = iconv.encode(gbkText, 'gbk');
assert.equal(decodeBashOutput(gbk, 'win32'), gbkText, 'real chardet GBK decode failed');

const utf16Text = `Windows UTF-16 output ${zh}`;
const utf16le = iconv.encode(utf16Text, 'utf16le');
assert.equal(decodeBashOutput(utf16le, 'win32'), utf16Text, 'UTF-16LE NUL-pattern decode failed');
const utf16leBom = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16le]);
assert.equal(decodeBashOutput(utf16leBom, 'win32'), utf16Text, 'UTF-16LE BOM decode failed');
const utf16be = iconv.encode(utf16Text, 'utf16-be');
assert.equal(decodeBashOutput(utf16be, 'win32'), utf16Text, 'UTF-16BE NUL-pattern decode failed');

const legacy = Buffer.from([0x80]);
assert.equal(
  decodeBashOutput(legacy, 'win32', false, () => [{ name: 'windows-1252', confidence: 80 }]),
  '\u20ac',
  'high-confidence supported encoding was not accepted'
);
assert.equal(
  decodeBashOutput(legacy, 'win32', false, () => [{ name: 'windows-1252', confidence: 79 }]),
  legacy.toString('utf8'),
  'low-confidence encoding did not fall back to UTF-8'
);
assert.equal(
  decodeBashOutput(legacy, 'win32', false, () => [{ name: 'not-a-real-encoding', confidence: 100 }]),
  legacy.toString('utf8'),
  'unsupported encoding did not fall back to UTF-8'
);
assert.equal(decodeBashOutput(legacy, 'win32', false, () => []), legacy.toString('utf8'), 'empty detection did not fall back');
assert.equal(
  decodeBashOutput(legacy, 'win32', false, () => { throw new Error('detector failure'); }),
  legacy.toString('utf8'),
  'detector failure did not fall back'
);
assert.equal(decodeBashOutput(legacy, 'linux', false, mustNotDetect), legacy.toString('utf8'), 'non-Windows invoked detection');
assert.equal(decodeBashOutput(Buffer.alloc(0), 'win32', false, mustNotDetect), '', 'empty output invoked detection');
assert.equal(
  decodeBashOutput(Buffer.concat([Buffer.from('split '), Buffer.from(zh)]), 'win32', false, mustNotDetect),
  `split ${zh}`,
  'combined multi-byte chunks were not decoded as UTF-8'
);
assert.equal(
  decodeBashOutput(Buffer.concat([Buffer.from('prefix '), Buffer.from([0xe4, 0xb8])]), 'win32', true, mustNotDetect),
  'prefix ',
  'truncated UTF-8 tail produced a replacement character instead of dropping only the incomplete code point'
);
assert.equal(
  decodeBashOutput(Buffer.concat([Buffer.from('prefix '), Buffer.from([0xe4, 0xb8])]), 'linux', true, mustNotDetect),
  'prefix ',
  'non-Windows truncated UTF-8 tail produced a replacement character'
);

if (process.platform === 'win32') {
  const wslPath = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'wsl.exe');
  if (existsSync(wslPath)) {
    const explicitWsl = resolveBashRuntime({ bashRuntime: 'wsl', bashExecutable: wslPath });
    assert.equal(explicitWsl.available, true, `explicit WSL runtime was unavailable: ${JSON.stringify(explicitWsl)}`);
    assert.equal(explicitWsl.runtime, 'wsl');
    const rejectedAutoWsl = resolveBashRuntime({ bashRuntime: 'auto', bashExecutable: wslPath });
    assert.equal(rejectedAutoWsl.available, false, 'auto silently accepted a WSL launcher');
    assert.match(rejectedAutoWsl.error || '', /WSL launcher/i);
  }

  const rootRaw = await mkdtemp(path.join(os.tmpdir(), 'codexpro-bash-encoding-'));
  const root = await realpath(rootRaw);
  try {
    // Native Windows driver and tool discovery needs the standard installation
    // directories even when arbitrary parent environment variables are filtered.
    const platformKeys = ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'ProgramData', 'CommonProgramFiles', 'CommonProgramW6432', 'CommonProgramFiles(x86)', 'TEMP', 'TMP'];
    const synthetic = Object.fromEntries(platformKeys.map(key => [key.toUpperCase(), root]));
    const restricted = makeRestrictedBashEnv({ inheritEnv: false }, { ...synthetic, EXAMPLE_UNAPPROVED_VARIABLE: 'fixture' });
    for (const key of platformKeys) assert.equal(restricted[key], root, 'Missing validated Windows environment directory: ' + key);
    assert.equal(restricted.EXAMPLE_UNAPPROVED_VARIABLE, undefined);
    const invalid = makeRestrictedBashEnv({ inheritEnv: false }, { ProgramFiles: 'relative', ProgramW6432: path.join(root,'missing') });
    assert.equal(invalid.ProgramFiles, undefined);
    assert.equal(invalid.ProgramW6432, undefined);
    const config = { bashMode: 'full', maxBashTimeoutMs: 10_000, maxOutputBytes: 100_000, maxBashObservedOutputBytes: 1_000_000, inheritEnv: true, blockedGlobs: [] };
    const workspace = { id: 'encoding-smoke', root, openedAt: new Date().toISOString() };
    const stdoutText = `GBK stdout ${zh}`.repeat(8);
    const stderrText = `UTF-16LE stderr ${zh}`;
    const gbkPayload = iconv.encode(stdoutText, 'gbk').toString('base64');
    const utf16Payload = iconv.encode(stderrText, 'utf16le').toString('base64');
    const childScript = [
      `process.stdout.write(Buffer.from(${JSON.stringify(gbkPayload)}, 'base64'));`,
      `process.stderr.write(Buffer.from(${JSON.stringify(utf16Payload)}, 'base64'));`
    ].join('');
    const result = await runBash(config, new PathGuard(config), workspace, `${JSON.stringify(process.execPath)} -e ${JSON.stringify(childScript)}`);
    assert.equal(result.stdout, stdoutText, `Windows stdout decoding failed: ${JSON.stringify(result)}`);
    assert.equal(result.stderr, stderrText, `Windows stderr decoding failed: ${JSON.stringify(result)}`);
    const longConfig = {...config, inheritEnv: false};
    const longGuard = new PathGuard(longConfig);
    const payload = '中文😀"\\'.repeat(5000);
    const longScript = [
      "printf 'prefix\\n'",
      "cat <<'CODEXPRO_FIXTURE'",
      payload,
      "CODEXPRO_FIXTURE",
      "if read -r unused; then exit 98; fi",
      "printf 'suffix\\n'",
      "exit 23"
    ].join('\n');
    const longResult = await runBash(longConfig, longGuard, workspace, longScript);
    assert.equal(longResult.exitCode, 23, longResult.stderr);
    assert.equal(longResult.stdout.replace(/\r\n/g,'\n'), 'prefix\n'+payload+'\nsuffix\n');
    assert.equal(longResult.truncated,false);
    assert.equal(longResult.commandTransport,'framed-stdin');
    const runtime=resolveBashRuntime(longConfig);
    const invocation=prepareBashInvocation(runtime,longScript);
    const frame=invocation.input;
    // A missing delimiter or a shorter payload with a delimiter must fail
    // before even the harmless prefix is evaluated.
    for(const bad of [frame.subarray(0,frame.length-1),Buffer.concat([frame.subarray(0,100),Buffer.from([0])])]){
      const failed=spawnSync(runtime.executable,invocation.args,{cwd:root,env:makeRestrictedBashEnv(longConfig),input:bad,encoding:'utf8',timeout:10000,windowsHide:true});
      assert.equal(failed.status,125,failed.stderr);
      assert.equal(failed.stdout,'');
      assert.match(failed.stderr,/incomplete command frame|command frame length mismatch/);
    }
    console.log('Long native Bash Unicode/heredoc, EOF and exit-code regression passed');
    // Hardware qualification is opt-in, so ordinary hosted runners need no GPU.
    if (process.env.CODEXPRO_GPU_SMOKE === '1') {
      const gpuConfig = { ...config, inheritEnv: false };
      const probe = await runBash(gpuConfig, new PathGuard(gpuConfig), workspace, 'nvidia-smi -L');
      assert.equal(probe.exitCode, 0, probe.stdout + probe.stderr);
      assert.match(probe.stdout, /GPU 0:/);
      console.log('Restricted host Bash NVML probe passed: ' + probe.stdout.split(' (UUID:')[0].trim());
    }
  } finally {
    await rm(rootRaw, { recursive: true, force: true });
  }
}

console.log('bash encoding smoke passed');
