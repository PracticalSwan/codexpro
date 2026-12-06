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

assert.match(serverInstructions(config), /verify_changes.*run_checks/i);
assert.match(serverInstructions(config), /inspect_dependency/);
assert.match(serverInstructions(config), /read_notebook/);
assert.match(serverInstructions(config), /preflight_changes/);
assert.doesNotMatch(serverInstructions({...config,toolMode:'minimal'}), /inspect_dependency|read_notebook|preflight_changes|simulate_contract/);
assert.doesNotMatch(serverInstructions({...config,bashMode:'off'}), /use verify_changes|use run_checks/);
console.log('full safety and tool guidance smoke passed');
