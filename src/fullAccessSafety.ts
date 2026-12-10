import { CodexProError } from "./guard.js";

// Bounded static accident prevention, not an interpreter or OS sandbox.
export const MAX_BASH_COMMAND_UTF16 = 100_000;
type Dialect = "sh" | "ps" | "cmd";
type Word = { text: string; dynamic: boolean; quoted: boolean };
type HereDoc = { delimiter: string; quoted: boolean; stripTabs: boolean; shell: boolean };

const advisoryReasons = {
  compound_command: "Compound shell structure was inspected. Static checks cannot establish every subprocess effect.",
  shell_wrapper: "A shell or command wrapper was inspected. Its runtime behavior remains subject to the existing authorization boundary.",
  dynamic_arguments: "Runtime argument expansion was detected. Static inspection does not prove the expanded values.",
  custom_script: "Script or interpreter execution can have effects not represented by the command text.",
  system_utility: "A system utility was detected. Existing OS permissions and operation authorization still apply."
} as const;
type AdvisoryCategory = keyof typeof advisoryReasons;
export interface SafetyAdvisory {
  category: AdvisoryCategory;
  severity: "advisory";
  reason: string;
  requiresAdditionalAuthorization: false;
}
const removal = new Set(["rm", "rmdir", "unlink", "del", "erase", "rd", "ri", "remove-item", "clear-item", "clear-content", "clc"]);
const shells = new Set(["bash", "sh", "zsh", "dash", "ksh", "powershell", "pwsh", "cmd"]);
const prefixes = new Set(["then", "do", "else", "elif", "if", "while", "until", "!"]);
const reservedVariables = /^(?:(?:global|script|local|private):)?(?:home|pid|pshome|psversiontable|pwd|host|error|args|input|matches|psitem|_|executioncontext|myinvocation|lastexitcode|pscommandpath|psscriptroot|null|true|false)$/i;
const variableMutators = new Set(["set-variable", "new-variable", "clear-variable", "remove-variable", "sv", "nv", "clv", "rv"]);
function inspectVariableMutation(argv: Word[]): void {
  let target: Word | undefined;
  for (let i = 0; i < argv.length; i++) {
    const match = /^-na(?:m(?:e)?)?(?::(.*))?$/i.exec(argv[i].text);
    if (match) {
      target = match[1] === undefined ? argv[i + 1] : { ...argv[i], text: match[1] };
      break;
    }
  }
  target ??= argv[0]?.text.startsWith("-") ? undefined : argv[0];
  if (!target || target.dynamic || !target.text || /[*?\[\]]/.test(target.text)) deny("unresolved PowerShell variable mutation target");
  if (target.text.split(",").some(name => reservedVariables.test(name.trim()))) deny("reserved PowerShell variable mutation");
}
function inspectDestructiveUtility(exe: string, args: string[]): void {
  const options = args.slice(0, args.indexOf("--") === -1 ? args.length : args.indexOf("--"));
  if (exe === "rsync" && options.some(arg => /^--(?:delete(?:-|=|$)|remove-source-files(?:=|$))/.test(arg))) {
    deny("destructive synchronization");
  }
  if (exe === "robocopy" && args.some(arg => /^\/(?:mir|purge|mov|move)$/i.test(arg))) deny("destructive synchronization or move");
  if (["format", "format-volume", "diskpart", "clear-disk", "remove-partition", "initialize-disk", "clear-recyclebin", "wipefs", "blkdiscard"].includes(exe) ||
      /^mkfs(?:\.[\w-]+)?$/.test(exe) ||
      (["vssadmin", "wbadmin", "cipher"].includes(exe) && args.some(arg => /^(?:delete|clean|wipe)$|^\/w:/i.test(arg)))) {
    deny("potentially destructive storage operation");
  }
}
function deny(reason: string): never {
  throw new CodexProError("Full Access safety: " + reason + ". Use a guarded exact-file mutation or an ownership-validated cleanup/reviewed maintenance procedure.");
}
function executable(value: string): string {
  return value.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, "");
}
function ansiEscape(input: string, i: number): [string, number] {
  const c = input[i] ?? "";
  const simple: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
  if (Object.hasOwn(simple, c)) return [simple[c], i];
  const octal = /^[0-7]$/.test(c);
  const digits = c === "x" ? /^[0-9a-fA-F]{1,2}/ : c === "u" ? /^[0-9a-fA-F]{1,4}/ : c === "U" ? /^[0-9a-fA-F]{1,8}/ : octal ? /^[0-7]{1,3}/ : null;
  if (digits) {
    const start = octal ? i : i + 1;
    const match = input.slice(start, start + 8).match(digits);
    if (match) {
      let code = Number.parseInt(match[0], octal ? 8 : 16);
      if (octal || c === "x") code &= 255;
      if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) deny("ambiguous ANSI-C escape");
      return [String.fromCodePoint(code), start + match[0].length - 1];
    }
  }
  if (c === "c") {
    const next = input[i + 1];
    if (!next || !(next.charCodeAt(0) & 31)) deny("ambiguous ANSI-C control escape");
    return [String.fromCharCode(next.charCodeAt(0) & 31), i + 1];
  }
  return ["\\" + c, i];
}

function inspectGit(words: Word[]): void {
  const args = words.map(word => word.text);
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"].includes(args[i])) i++;
    i++;
  }
  if (words[i]?.dynamic) deny("dynamic Git subcommand");
  const sub = args[i], rest = args.slice(i + 1);
  const optionEnd = rest.indexOf("--");
  const options: string[] = [];
  const operands = new Set(["-e", "--exclude", "--source", "-s", "--pathspec-from-file", "--expire", "--expire-unreachable"]);
  for (let j = 0; j < (optionEnd === -1 ? rest.length : optionEnd); j++) {
    const value = rest[j];
    options.push(value);
    if (operands.has(value)) j++;
  }
  const has = (...values: string[]) => options.some(v => values.includes(v));
  const short = (letter: string) => options.some(v => /^-[^-]+$/.test(v) && v.slice(1).includes(letter));
  const force = () => options.some(v => /^--force(?:-|=|$)/.test(v)) || short("f");
  if (["reset", "rebase", "filter-branch", "filter-repo"].includes(sub ?? "")) deny("history or working-tree rewriting Git operation");
  if (sub === "clean" && !has("--dry-run", "-n") && !short("n")) deny("destructive Git clean");
  if (sub === "push" && (force() || rest.some(v => /^[+:]/.test(v)) || has("--delete", "--mirror", "-d"))) deny("force or deletion Git push");
  if (sub === "branch" && (short("D") || force())) deny("forced Git branch mutation");
  if (sub === "commit" && has("--amend")) deny("Git commit history rewrite");
  if ((sub === "checkout" || sub === "switch") && (force() || (optionEnd !== -1 || has("--discard-changes", "-B", "-C", ".")))) deny("destructive Git checkout or switch");
  if (sub === "restore" && ((!has("--staged") && !short("S")) || has("--worktree") || short("W"))) deny("working-tree Git restore");
  if (sub === "rm" && !has("--cached", "--dry-run", "-n") && !short("n")) deny("working-tree Git removal");
  if (sub === "stash" && rest.some(v => ["clear", "drop", "pop"].includes(v))) deny("Git stash discard or pop");
  if (sub === "worktree" && rest.some(v => ["remove", "prune"].includes(v)) && !has("--dry-run", "-n") && !short("n")) deny("Git worktree removal");
  if (sub === "reflog" && rest.some(v => ["expire", "delete", "drop"].includes(v)) && !has("--dry-run", "-n") && !short("n")) deny("Git reflog removal");
  if (sub === "tag" && (force() || short("d") || has("--delete"))) deny("forced or deletion Git tag mutation");
}

function inspectWords(findings: Set<AdvisoryCategory>, words: Word[], depth: number, dialect: Dialect, heredocs: HereDoc[], invoked = false): void {
  if (!words.length) return;
  if (depth > 12) deny("nested command limit exceeded");
  let i = 0;
  const skipOptions = (operands: Set<string>) => {
    while (i < words.length && words[i].text.startsWith("-")) {
      const option = words[i++].text;
      if (option === "--") break;
      if (operands.has(option)) i++;
    }
  };
  while (i < words.length) {
    const token = words[i];
    const exe = executable(token.text);
    if (dialect === "sh" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token.text)) { i++; continue; }
    if (dialect === "ps" && /^\$[\w:]+(?:\[[^\]]*\])?$/.test(token.text) && /^(?:[+*/%-]?=|\+\+|--)$/.test(words[i + 1]?.text ?? "")) {
      if (reservedVariables.test(token.text.slice(1))) deny("reserved PowerShell variable assignment");
      return;
    }
    if (prefixes.has(exe) || (dialect === "cmd" && exe === "call")) { i++; continue; }
    if (exe === "command" && ["-v", "-V"].includes(words[i + 1]?.text)) return;
    if (exe === "env" && words.slice(i + 1).some(w => /^(?:-S|--split-string)(?:$|=|[^-])/.test(w.text))) deny("opaque env split-string wrapper");
    if (["command", "exec", "builtin", "nohup", "time", "env", "sudo", "timeout", "nice", "xargs", "busybox"].includes(exe)) {
      findings.add("shell_wrapper");
      if (exe === "sudo") findings.add("system_utility");
      i++;
      skipOptions(new Set(exe === "env" ? ["-u", "--unset", "-C", "--chdir"] :
        exe === "sudo" ? ["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-r", "-t", "--user", "--group", "--chdir"] :
        exe === "xargs" ? ["-I", "-i", "-L", "-l", "-n", "-P", "-s", "-d", "-E", "-e", "-a", "--replace", "--max-lines", "--max-args", "--max-procs", "--max-chars", "--delimiter", "--eof", "--arg-file"] :
        exe === "timeout" ? ["-s", "--signal", "-k", "--kill-after"] : exe === "nice" ? ["-n", "--adjustment"] : exe === "exec" ? ["-a"] : []));
      if (exe === "timeout") i++;
      continue;
    }
    break;
  }
  if (i >= words.length) return;
  const head = words[i], exe = executable(head.text), argv = words.slice(i + 1), args = argv.map(w => w.text);
  if (head.dynamic && dialect === "ps" && !invoked && head.text.startsWith("$")) {
    const assignment = /^\$([\w:]+)(?:[+*/%-]?=|\+\+|--)/.exec(head.text);
    if (assignment && reservedVariables.test(assignment[1])) deny("reserved PowerShell variable assignment");
    return; // PowerShell variable expressions do not invoke a command without a call operator.
  }
  if (head.dynamic) deny("dynamic command position");
  if (argv.some(word => word.dynamic)) findings.add("dynamic_arguments");
  if (/^(?:node|nodejs|python(?:[23](?:\.\d+)?)?|py|ruby|perl|deno|bun|tsx)$/.test(exe) ||
      (["npm", "pnpm", "yarn", "bun"].includes(exe) && ["run", "run-script", "test", "exec", "dlx"].includes(args[0]))) findings.add("custom_script");
  if (["systemctl", "service", "sc", "net", "reg", "get-service", "get-process", "tasklist", "taskkill", "wsl"].includes(exe)) findings.add("system_utility");
  if (removal.has(exe)) deny("raw removal command");
  if (dialect === "ps" && !head.quoted && /^\[(?:system\.)?io\.(?:file|directory)\]::delete$/i.test(head.text)) deny("direct PowerShell filesystem deletion");
  if (exe === "wsl" && ["-e", "--exec"].includes(args[0])) {
    if (argv.length < 2) deny("missing WSL command payload");
    inspectWords(findings, argv.slice(1), depth + 1, "sh", []);
  }
  inspectDestructiveUtility(exe, args);
  if (dialect === "ps" && variableMutators.has(exe)) inspectVariableMutation(argv);
  if (exe === "git") inspectGit(argv);
  if (exe === "find") {
    for (let j = 0; j < args.length; j++) {
      if (args[j] === "-delete") deny("raw find deletion");
      if (["-exec", "-execdir", "-ok", "-okdir"].includes(args[j])) {
        let end = j + 1;
        while (end < args.length && ![";", "+"].includes(args[end])) end++;
        inspectWords(findings, argv.slice(j + 1, end), depth + 1, dialect, []);
        j = end;
      }
    }
  }
  if (exe === "eval" || (dialect === "ps" && ["invoke-expression", "iex"].includes(exe))) {
    if (argv.some(w => w.dynamic)) deny("dynamic shell evaluation");
    inspect(findings, args.join(" "), depth + 1, dialect);
  }
  if (shells.has(exe)) {
    findings.add("shell_wrapper");
    const ps = exe === "powershell" || exe === "pwsh", cmd = exe === "cmd";
    if (ps && args.some(a => {
      const option = a.toLowerCase().split(":")[0];
      return option === "-ec" || (option.length >= 2 && "-encodedcommand".startsWith(option));
    })) deny("opaque encoded PowerShell command");
    const payload = args.findIndex(a => ps ? /^-(?:c|com|comm|comma|comman|command|commandwithargs)$/i.test(a) : cmd ? /^\/\/?[ck]$/i.test(a) : /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
    if (payload >= 0) {
      if (payload + 1 >= args.length) deny("missing shell command payload");
      const selected = ps || cmd ? argv.slice(payload + 1) : argv.slice(payload + 1, payload + 2);
      if (selected.some(w => w.dynamic)) deny("dynamic shell payload");
      inspect(findings, selected.map(w => w.text).join(" "), depth + 1, ps ? "ps" : cmd ? "cmd" : "sh");
    } else if (!ps && !cmd) {
      findings.add("custom_script");
      for (const h of heredocs) h.shell = true;
    }
  }
}

function inspect(findings: Set<AdvisoryCategory>, input: string, depth = 0, dialect: Dialect = "sh", expansionOnly = false): void {
  if (depth > 12 || input.length > MAX_BASH_COMMAND_UTF16 || input.includes("\0")) deny("uninspectable nested shell command");
  let words: Word[] = [], text = "", dynamic = false, quoted = false, started = false;
  let quote = expansionOnly ? '"' : "", redirection = "", segmentDocs: HereDoc[] = [], pendingDocs: HereDoc[] = [], invoked = false;
  const flush = () => {
    if (!started) return;
    if (redirection === "<<" || redirection === "<<-") {
      const doc = { delimiter: text, quoted, stripTabs: redirection === "<<-", shell: false };
      segmentDocs.push(doc); pendingDocs.push(doc);
    } else if (!redirection && !expansionOnly) words.push({ text, dynamic, quoted });
    redirection = ""; text = ""; dynamic = false; quoted = false; started = false;
  };
  const end = () => {
    flush();
    if (redirection) deny("missing redirection target");
    if (!expansionOnly) inspectWords(findings, words, depth, dialect, segmentDocs, invoked);
    invoked = false;
    words = []; segmentDocs = [];
  };
  function substitution(start: number): number {
    let level = 1, q = "";
    const stack: string[] = [];
    for (let j = start; j < input.length; j++) {
      const c = input[j];
      if (c === "\\" && q !== "'") { j++; continue; }
      if (q === "'") { if (c === "'") q = ""; continue; }
      if (c === "$" && input[j + 1] === "(") { stack.push(q); q = ""; level++; j++; continue; }
      if (q) { if (c === q) q = ""; continue; }
      if (c === "'" || c === '"') { q = c; continue; }
      if (c === "(") { stack.push(""); level++; }
      if (c === ")") {
        if (--level === 0) return j;
        q = stack.pop() ?? "";
      }
      if (level > 12) deny("nested command limit exceeded");
    }
    return deny("unterminated command substitution");
  }
  for (let i = 0; i < input.length; i++) {
    const c = input[i], next = input[i + 1] ?? "";
    if (quote === "'" && dialect !== "cmd") {
      if (dialect === "ps" && c === "'" && next === "'") { text += "'"; i++; }
      else if (c === "'") quote = ""; else text += c;
      continue;
    }
    if (dialect === "sh" && c === "\\" && (!quote || /[\\$\x60\n]/.test(next) || (!expansionOnly && next === '"'))) {
      if (next === "\n") { i++; continue; }
      if (!next) deny("unterminated shell escape");
      text += next; started = true; quoted ||= !quote; i++; continue;
    }
    if ((dialect === "ps" && c.charCodeAt(0) === 96) || (dialect === "cmd" && c === "^" && !quote)) {
      if (!next) deny("unterminated shell escape");
      if (next !== "\n") { text += next; started = true; } i++; continue;
    }
    if (dialect === "sh" && !quote && c === "$" && next === "'") {
      started = true; quoted = true; i += 2;
      for (; i < input.length && input[i] !== "'"; i++) {
        if (input[i] === "\\") { const decoded = ansiEscape(input, i + 1); text += decoded[0]; i = decoded[1]; }
        else text += input[i];
      }
      if (i === input.length) deny("unterminated ANSI-C quotation");
      continue;
    }
    if ((dialect === "sh" || dialect === "ps") && c === "$" && next === "(") {
      const close = substitution(i + 2);
      inspect(findings, input.slice(i + 2, close), depth + 1, dialect);
      dynamic = true; started = true; i = close; continue;
    }
    if (dialect === "sh" && c.charCodeAt(0) === 96) {
      let close = i + 1;
      for (; close < input.length && input[close].charCodeAt(0) !== 96; close++) if (input[close] === "\\") close++;
      if (close >= input.length) deny("unterminated command substitution");
      inspect(findings, input.slice(i + 1, close), depth + 1, "sh");
      dynamic = true; started = true; i = close; continue;
    }
    if ((c === "$" && dialect !== "cmd") || ((c === "%" || c === "!") && dialect === "cmd")) dynamic = true;
    if (quote) {
      if (c === quote && !expansionOnly) quote = ""; else text += c;
      continue;
    }
    if (c === '"' || (c === "'" && dialect !== "cmd")) { quote = c; quoted = true; started = true; continue; }
    if (dialect === "sh" && c === "#" && !started) { while (i + 1 < input.length && input[i + 1] !== "\n") i++; continue; }
    if ((c === "<" || c === ">") && dialect === "sh") {
      if (next === "(") {
        const close = substitution(i + 2);
        inspect(findings, input.slice(i + 2, close), depth + 1, dialect);
        dynamic = true; started = true; i = close; continue;
      }
      if (started && /^\d+$/.test(text) && !quoted) { text = ""; started = false; } else flush();
      redirection = c;
      if (next === c) { redirection += next; i++; }
      if (redirection === "<<" && input[i + 1] === "-") { redirection += "-"; i++; }
      else if (redirection === "<<" && input[i + 1] === "<") { redirection += "<"; i++; }
      else if (input[i + 1] === "&" || input[i + 1] === "|" || (c === "<" && input[i + 1] === ">")) redirection += input[++i];
      continue;
    }
    const brace = (c === "{" || c === "}") && !started && (!next || /[\s;]/.test(next));
    if (";&|()\n\r".includes(c) || brace) {
      if (dialect === "ps" && invoked && c === "(" && !started && words.length === 0) deny("dynamic PowerShell invocation");
      if (";&|()".includes(c) || brace) findings.add("compound_command");
      end();
      if (dialect === "ps" && c === "&") invoked = true;
      if (c === "\n" && pendingDocs.length) {
        for (const doc of pendingDocs) {
          const start = i + 1;
          let cursor = start, found = false;
          while (cursor <= input.length) {
            const newline = input.indexOf("\n", cursor);
            const last = newline < 0 ? input.length : newline;
            const line = input.slice(cursor, last).replace(/\r$/, "");
            if ((doc.stripTabs ? line.replace(/^\t+/, "") : line) === doc.delimiter) {
              const body = input.slice(start, cursor);
              if (doc.shell) inspect(findings, body, depth + 1, "sh");
              else if (!doc.quoted && /[$\x60]/.test(body)) inspect(findings, body, depth + 1, "sh", true);
              i = last; found = true; break;
            }
            if (newline < 0) break;
            cursor = newline + 1;
          }
          if (!found) deny("unterminated here-document");
        }
        pendingDocs = [];
      }
      continue;
    }
    if (/\s/.test(c)) { flush(); continue; }
    text += c; started = true;
  }
  if (quote && !expansionOnly) deny("unterminated shell quotation");
  end();
  if (pendingDocs.length) deny("unterminated here-document");
}

export function assertFullAccessSafety(command: string): SafetyAdvisory[] {
  const findings = new Set<AdvisoryCategory>();
  // Any hard denial still throws before advisory results can be returned.
  inspect(findings, command);
  return [...findings].map(category => ({category, severity: "advisory", reason: advisoryReasons[category], requiresAdditionalAuthorization: false}));
}
