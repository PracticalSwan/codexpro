import { CodexProError } from "./guard.js";

// A deliberately narrow accident guard, not a shell interpreter or OS sandbox.
// Inspect direct command words and explicit shell payloads; ordinary scripts
// still execute with the account's privileges. Do not echo denied commands.
const removal = new Set(["rm", "rmdir", "unlink", "del", "erase", "rd", "ri", "remove-item", "clear-item"]);
const wrappers = new Set(["command", "exec", "env", "sudo", "time", "builtin", "then", "do", "else", "elif", "if", "!", "nohup", "xargs"]);
function deny(reason: string): never {
  throw new CodexProError("Full Access safety: " + reason + ". Use a guarded exact-file mutation or an ownership-validated cleanup/reviewed maintenance procedure.");
}
function executable(value: string): string {
  return value.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, "");
}

// Preserve quoted argument boundaries; do not interpret text arguments as commands.
// Shell syntax beyond this small lexical subset is not claimed as containment.
function segments(input: string): string[][] {
  const result: string[][] = [];
  let words: string[] = [], word = "", quote = "", started = false;
  const flush = () => { if (started) words.push(word); word = ""; started = false; };
  const end = () => { flush(); if (words.length) result.push(words); words = []; };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (c === quote) { quote = ""; continue; }
      if (c === "\\" && quote === '"' && /["\\$]/.test(input[i + 1] ?? "")) { word += input[++i]; continue; }
      word += c; continue;
    }
    if (c === "'" || c === '"') { quote = c; started = true; continue; }
    if (c === "\\" && input[i + 1] === "\n") { i++; continue; }
    if (c === "\\" && /[\s'"\\;&|()]/.test(input[i + 1] ?? "")) { word += input[++i]; started = true; continue; }
    if (";&|()\n\r".includes(c)) { end(); continue; }
    if (/\s/.test(c)) { flush(); continue; }
    if (c === "#" && !started) { while (i + 1 < input.length && input[i + 1] !== "\n") i++; continue; }
    word += c; started = true;
  }
  if (quote) deny("unterminated shell quotation");
  end(); return result;
}

function inspectGit(args: string[]): void {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"].includes(args[i])) i++;
    i++;
  }
  const sub = args[i], rest = args.slice(i + 1);
  const has = (...values: string[]) => rest.some(v => values.includes(v));
  const short = (letter: string) => rest.some(v => /^-[^-]+$/.test(v) && v.slice(1).includes(letter));
  if (["reset", "rebase", "filter-branch", "filter-repo"].includes(sub ?? "")) deny("history or working-tree rewriting Git operation");
  if (sub === "clean" && !has("--dry-run", "-n") && !short("n")) deny("destructive Git clean");
  if (sub === "push" && (rest.some(v => /^--force(?:-|=|$)/.test(v) || /^[+:]/.test(v)) || short("f") || has("--delete", "--mirror", "-d"))) deny("force or deletion Git push");
  if (sub === "branch" && (short("D") || has("--force", "-f"))) deny("forced Git branch mutation");
  if (sub === "commit" && has("--amend")) deny("Git commit history rewrite");
  if ((sub === "checkout" || sub === "switch") && (short("f") || has("--force", "--discard-changes", "--", "-B", "-C"))) deny("destructive Git checkout or switch");
  if (sub === "restore" && ((!has("--staged") && !short("S")) || has("--worktree") || short("W"))) deny("working-tree Git restore");
}

function inspect(input: string, depth = 0, powerShell = false): void {
  if (depth > 4 || input.includes("\0")) deny("uninspectable nested shell command");
  if (powerShell && /(?:^|[;\r\n])\s*\$(?:global:|script:|local:)?(?:home|pid|pshome|psversiontable|pwd|host|error|args|input|matches|psitem|_)\s*(?:[+*/%-]?=|\+\+|--)/i.test(input)) deny("reserved PowerShell variable assignment");
  for (const words of segments(input)) {
    if (executable(words[0] ?? "") === "command" && ["-v", "-V"].includes(words[1])) continue;
    let i = 0;
    while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || wrappers.has(executable(words[i])) || (i > 0 && words[i].startsWith("-")))) i++;
    if (i === words.length) continue;
    const exe = executable(words[i]), args = words.slice(i + 1);
    if (removal.has(exe)) deny("raw removal command");
    if (exe === "find" && args.some((a, index) => a === "-delete" || (["-exec", "-execdir", "-ok", "-okdir"].includes(a) && removal.has(executable(args[index + 1] ?? ""))))) deny("raw find deletion");
    if (exe === "git") inspectGit(args);
    if (["bash", "sh", "zsh", "dash", "ksh", "powershell", "pwsh", "cmd"].includes(exe)) {
      const ps = exe === "powershell" || exe === "pwsh";
      if (ps && args.some(a => /^-(?:encodedcommand|enc|ec|e)$/i.test(a))) deny("opaque encoded PowerShell command");
      const payload = args.findIndex(a => ps ? /^-(?:command|c)$/i.test(a) : exe === "cmd" ? /^\/[ck]$/i.test(a) : /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
      if (payload >= 0) {
        if (payload + 1 >= args.length) deny("missing shell command payload");
        inspect(ps || exe === "cmd" ? args.slice(payload + 1).join(" ") : args[payload + 1], depth + 1, ps);
      }
    }
  }
}

export function assertFullAccessSafety(command: string): void {
  inspect(command);
}
