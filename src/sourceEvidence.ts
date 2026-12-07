import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

export interface SourceIdentity {
  head_sha: string | null;
  working_tree_sha256: string | null;
  complete: boolean;
  coverage_warning?: string;
}

export interface VerificationSourceEvidence {
  before: SourceIdentity;
  after: SourceIdentity;
  changed_during_run: boolean | null;
  current_matches: boolean | null;
  warning?: string;
}

function git(root: string, args: string[], executable = "git"): Buffer | null {
  const result = spawnSync(executable, args, { cwd: root, windowsHide: true, timeout: 5_000, maxBuffer: 4_000_000 });
  return result.status === 0 && !result.error ? result.stdout : null;
}

/** Content itself never enters responses or a persistent evidence store. */
export function captureSourceIdentity(root: string, executable = "git"): SourceIdentity {
  const head = git(root, ["rev-parse", "--verify", "HEAD"], executable);
  const status = git(root, ["status", "--porcelain=v1", "--branch", "-z", "--untracked-files=all", "--ignore-submodules=none"], executable);
  const staged = git(root, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--binary", "HEAD", "--"], executable);
  const unstaged = git(root, ["diff", "--no-ext-diff", "--no-textconv", "--binary", "--"], executable);
  const flags = git(root, ["ls-files", "-v", "--stage", "-z"], executable);
  if (!head || status === null || staged === null || unstaged === null || flags === null) return { head_sha: null, working_tree_sha256: null, complete: false, coverage_warning: "Git source identity unavailable." };
  const headSha = head.toString("ascii").trim();
  if (!/^[a-f0-9]{40}$/i.test(headSha)) return { head_sha: null, working_tree_sha256: null, complete: false };
  // Distinguish staged and worktree evidence and hash original bytes.
  const digest = createHash("sha256");
  for (const part of [head, status, staged, unstaged, flags]) {
    digest.update(String(part.length)).update(":").update(part);
  }
  const untracked = status.toString("utf8").split(String.fromCharCode(0)).some(entry => entry.startsWith("?? "));
  const hiddenChanges = flags.toString("utf8").split(String.fromCharCode(0)).some(entry => /^[a-zS] /.test(entry));
  // A superproject digest cannot attest submodule working-tree bytes. In particular
  // repeated edits inside an already-dirty submodule may leave its diff unchanged.
  const submodules = flags.toString("utf8").split(String.fromCharCode(0)).some(entry => /^[A-Za-z?] 160000 /.test(entry));
  const warning = submodules ? "Git submodule working-tree contents are not attested; source evidence is incomplete." : untracked ? "Untracked file contents are not hashed; evidence is incomplete." : hiddenChanges ? "Assume-unchanged or skip-worktree entries prevent complete Git source evidence." : undefined;
  return { head_sha: headSha, working_tree_sha256: digest.digest("hex"), complete: !warning, ...(warning ? { coverage_warning: warning } : {}) };
}

export function captureBranchIdentity(root: string, executable = "git"): string | null {
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"], executable);
  return branch === null ? null : createHash("sha256").update(branch).digest("hex");
}

export function compareSourceIdentity(before: SourceIdentity, after: SourceIdentity): VerificationSourceEvidence {
  if (!before.head_sha || !after.head_sha || !before.working_tree_sha256 || !after.working_tree_sha256) {
    return { before, after, changed_during_run: null, current_matches: null, warning: "Source identity unavailable; verification provenance unknown." };
  }
  const same = before.head_sha === after.head_sha && before.working_tree_sha256 === after.working_tree_sha256;
  const complete = before.complete && after.complete;
  return {
    before, after,
    changed_during_run: !same ? true : complete ? false : null,
    current_matches: complete ? same : null,
    ...(!complete ? { warning: after.coverage_warning ?? before.coverage_warning ?? "Source evidence is incomplete." }
      : !same ? { warning: "Source changed during verification; passing tests are stale for the current source." } : {})
  };
}

export function evaluateVerificationFreshness(evidence: VerificationSourceEvidence, current: SourceIdentity): boolean | null {
  if (!evidence.after.complete || !current.complete || evidence.changed_during_run !== false) return null;
  return evidence.after.head_sha === current.head_sha && evidence.after.working_tree_sha256 === current.working_tree_sha256;
}
