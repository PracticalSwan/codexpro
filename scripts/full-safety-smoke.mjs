import assert from 'node:assert/strict';
import { assertBashCommandAllowed } from '../dist/bashOps.js';
import { loadConfig } from '../dist/config.js';
import { serverInstructions } from '../dist/server.js';

const config = loadConfig(['--root', process.cwd(), '--bash', 'full', '--write', 'workspace', '--tool-mode', 'full']);
for (const command of [
  'rm -rf /', 'rm -r "$HOME"', 'echo ready && /bin/rm -rf .',
  'command rm -rf build', 'rmdir project', 'git reset --hard', 'git reset --soft HEAD~1',
  'git clean -fdx', 'git push --force-with-lease origin main',
  'git -C repo branch -D main', 'git push origin +main:main',
  'powershell.exe -NoProfile -Command "Remove-Item -Recurse -Force C:/fixture"',
  'pwsh -Command \'$HOME = "fixture"\'', 'cmd.exe /c rd /s /q fixture'
]) assert.throws(() => assertBashCommandAllowed(config, command), /Full Access safety/i, command);

for (const command of [
  'git status --short', 'git clean -ndx', 'git restore --staged file',
  'npm run build && npm test', 'node -e "console.log(1)"',
  'printf "%s" "rm -rf fixture"', 'git diff --check',
  'git grep -n "git reset --hard"', 'git push origin main',
  'powershell.exe -NoProfile -Command "Write-Output hello"'
]) assert.doesNotThrow(() => assertBashCommandAllowed(config, command), command);

// Explicit Full reports bounded advisory findings without relaxing any rejection.
const explicitFull = loadConfig(['--root',process.cwd(),'--access-profile','full','--bash','full','--write','workspace']);
assert.deepEqual(assertBashCommandAllowed(explicitFull,'git status --short'),[]);
const allowedComplex = assertBashCommandAllowed(explicitFull,'bash -c "printf fixture" | cat');
assert.ok(allowedComplex.some(f=>f.category==='shell_wrapper'));
assert.ok(allowedComplex.some(f=>f.category==='compound_command'));
assert.ok(allowedComplex.every(f=>f.severity==='advisory' && f.requiresAdditionalAuthorization===false));
assert.ok(allowedComplex.every(f=>!f.reason.includes('fixture')));
assert.deepEqual(assertBashCommandAllowed(config,'bash -c "printf fixture" | cat'),[]);
assert.throws(()=>assertBashCommandAllowed(explicitFull,'bash -c "rm -rf fixture"'),/Full Access safety/i);
assert.throws(()=>assertBashCommandAllowed({...explicitFull,bashMode:'off'},'printf fixture'),/disabled/i);
assert.throws(()=>assertBashCommandAllowed({...explicitFull,bashMode:'safe'},'bash -c "printf fixture" | cat'),/safe/i);

// Classifier inputs only: no destructive command is executed.
const guardCases = [
  [
    "ANSI-C hex",
    "$'\\x72\\x6d' fixture",
    true
  ],
  [
    "ANSI-C octal",
    "$'\\162\\155' fixture",
    true
  ],
  [
    "ANSI-C Unicode",
    "$'\\u0072\\U0000006d' fixture",
    true
  ],
  [
    "escaped command word",
    "r\\m fixture",
    true
  ],
  [
    "concatenated quotes",
    "r'm' fixture",
    true
  ],
  [
    "quoted data",
    "printf '%s' '$() rm fixture'",
    false
  ],
  [
    "ANSI-C data",
    "printf '%s' $'\\x72\\x6d'",
    false
  ],
  [
    "nested substitution",
    "printf \"%s\" \"$(rm fixture)\"",
    true
  ],
  [
    "nested second level",
    "printf \"%s\" \"$(printf \"%s\" \"$(rm fixture)\")\"",
    true
  ],
  [
    "backticks",
    "printf \"%s\" `rm fixture`",
    true
  ],
  [
    "ordinary substitution",
    "printf \"%s\" \"$(git rev-parse HEAD)\"",
    false
  ],
  [
    "leading redirection",
    ">fixture.log rm fixture",
    true
  ],
  [
    "control block",
    "{ rm fixture; }",
    true
  ],
  [
    "wrapper operand",
    "env -u EXAMPLE rm fixture",
    true
  ],
  [
    "wrapper duration",
    "timeout 1 rm fixture",
    true
  ],
  [
    "find wrapped command",
    "find . -exec command rm {} \\;",
    true
  ],
  [
    "xargs operand",
    "xargs -I ITEM rm ITEM",
    true
  ],
  [
    "xargs ordinary",
    "printf '%s' data | xargs -n 1 echo",
    false
  ],
  [
    "static nested shell",
    "bash -lc \"r'm' fixture\"",
    true
  ],
  [
    "nested ordinary",
    "bash -lc 'git status --short'",
    false
  ],
  [
    "dynamic evaluation",
    "eval \"$payload\"",
    true
  ],
  [
    "dynamic shell payload",
    "bash -c \"$payload\"",
    true
  ],
  [
    "literal eval",
    "eval 'printf hello'",
    false
  ],
  [
    "dynamic command",
    "\"$program\" fixture",
    true
  ],
  [
    "ordinary assignment",
    "output=\"$(git rev-parse HEAD)\"; printf \"%s\" \"$output\"",
    false
  ],
  [
    "PowerShell call operator",
    "pwsh -Command '& \"Remove-Item\" fixture'",
    true
  ],
  [
    "PowerShell escaped command",
    "pwsh -Command 'Rem`ove-Item fixture'",
    true
  ],
  [
    "PowerShell encoded abbreviation",
    "pwsh -en Zg==",
    true
  ],
  [
    "PowerShell dynamic invocation",
    "pwsh -Command 'Invoke-Expression $payload'",
    true
  ],
  [
    "PowerShell reserved assignment",
    "pwsh -Command 'if ($true) { $HOME = \"fixture\" }'",
    true
  ],
  [
    "PowerShell ordinary assignment",
    "pwsh -Command '$value = \"fixture\"; Write-Output $value'",
    false
  ],
  [
    "cmd caret",
    "cmd.exe /c 'r^d fixture'",
    true
  ],
  [
    "cmd call",
    "cmd.exe /c 'call del fixture'",
    true
  ],
  [
    "Git index-only removal",
    "git rm --cached file.txt",
    false
  ],
  [
    "Git file removal",
    "git rm file.txt",
    true
  ],
  [
    "Git stash discard",
    "git stash clear",
    true
  ],
  [
    "Git worktree force",
    "git worktree remove --force fixture",
    true
  ],
  [
    "quoted Git evidence",
    "git grep -n \"git stash clear\"",
    false
  ],
  [
    "quoted heredoc",
    "python - <<'PY'\nrm fixture\nPY",
    false
  ],
  [
    "unquoted heredoc substitution",
    "cat <<EOF\n$(rm fixture)\nEOF",
    true
  ],
  [
    "nested shell stdin",
    "bash <<'SH'\nrm fixture\nSH",
    true
  ],
  [
    "regular Python heredoc",
    "python - <<'PY'\nprint('hello')\nPY",
    false
  ],
  [
    "quoted code data",
    "node -e \"console.log('rm fixture')\"",
    false
  ]
];
// Parity with the installed native and ZCode direct-command accident guards.
guardCases.push(
  ['destructive synchronization', 'rsync --delete source/ destination/', true],
  ['destructive Windows synchronization', 'robocopy source destination /MIR', true],
  ['ordinary synchronization', 'rsync -av source/ destination/', false],
  ['ordinary Windows copy', 'robocopy source destination /E', false],
  ['storage formatting', 'mkfs.ext4 fixture-device', true],
  ['storage management', 'diskpart', true],
  ['nested storage operation', "pwsh -Command 'Clear-Disk -Number 99'", true],
  ['reserved variable cmdlet', "pwsh -Command 'Set-Variable -Name HOME -Value fixture'", true],
  ['ordinary variable cmdlet', "pwsh -Command 'Set-Variable -Name scratchLabel -Value fixture'", false],
  ['literal data describing flags', "printf '%s' 'robocopy source destination /MIR'", false],
  ['automatic PowerShell variable', "pwsh -Command 'Set-Variable -Name LASTEXITCODE -Value 1'", true],
  ['automatic variable text as data', "pwsh -Command 'Set-Variable -Name fixture -Value LASTEXITCODE'", false],
  ['Git Bash CMD option', "cmd.exe //c 'rd fixture'", true],
  ['Git Bash CMD ordinary command', "cmd.exe //c 'echo fixture'", false],
  ['abbreviated PowerShell command', "powershell -com 'Remove-Item fixture'", true],
  ['abbreviated PowerShell ordinary command', "powershell -com 'Write-Output fixture'", false],
  ['busybox applet', 'busybox rm fixture', true],
  ['busybox ordinary applet', 'busybox echo fixture', false],
  ['explicit WSL command', "wsl -e sh -c 'rm fixture'", true],
  ['explicit WSL ordinary command', "wsl --exec sh -c 'printf fixture'", false],
  ['static PowerShell file deletion', "pwsh -Command '[IO.File]::Delete(\"fixture\")'", true],
  ['static PowerShell method text as data', "pwsh -Command 'Write-Output \"[IO.File]::Delete\"'", false]
);
const misses = [];
for (const [label, command, denied] of guardCases) {
  let blocked = false;
  try { assertBashCommandAllowed(config, command); }
  catch (error) { assert.match(String(error), /Full Access safety/i, label); blocked = true; }
  if (blocked !== denied) misses.push({ label, expectedDenied: denied, actualDenied: blocked });
}
try { assertBashCommandAllowed({...config,bashMode:'safe'}, 'git branch -D fixture'); misses.push({label:'Safe Bash destructive branch',expectedDenied:true,actualDenied:false}); }
catch (error) { assert.match(String(error), /safety|safe/i); }
assert.deepEqual(misses, [], 'guard classifier regressions');

assert.match(serverInstructions(config), /verify_changes.*run_checks/i);
assert.match(serverInstructions(config), /inspect_dependency/);
assert.match(serverInstructions(config), /read_notebook/);
assert.match(serverInstructions(config), /preflight_changes/);
assert.doesNotMatch(serverInstructions({...config,toolMode:'minimal'}), /inspect_dependency|read_notebook|preflight_changes|simulate_contract/);
assert.doesNotMatch(serverInstructions({...config,bashMode:'off'}), /use verify_changes|use run_checks/);
console.log('full safety and tool guidance smoke passed');
