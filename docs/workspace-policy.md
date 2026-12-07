# Workspace policy - CodexPro Full

CodexPro can load an optional `.codexpro-policy.json` from the root of each opened workspace. The file is local project policy: it can make the active global/profile configuration more restrictive, but it cannot grant new access or authority.

## Format

Schema `"version": 1` remains fully supported. Schema `"version": 2` adds ordered `toolRules` while preserving all version 1 fields. Supported fields are `blockedGlobs`, `importantFiles`, `recommendedVerification`, tighter `bashMode`, `writeMode`, `toolMode`, `codexSessions`, `analysisEnabled`, `allowGitPush`, `codeGraphEnabled`, `lspEnabled`, `artifactExportEnabled`, `goalsEnabled`, `limits`, and `analysisLimits`. Resource ceilings under `limits` include read/write/search/process/check/operation/archive/document/export limits plus `maxGoals`, `maxGoalTasks`, and `maxGoalWorkers`. Unknown fields are rejected.

```json
{
  "version": 1,
  "blockedGlobs": ["private/**"],
  "importantFiles": ["AGENTS.md", "package.json"],
  "recommendedVerification": ["npm run build", "npm run smoke"],
  "bashMode": "safe",
  "writeMode": "handoff",
  "limits": {
    "maxReadBytes": 120000,
    "maxBashTimeoutMs": 120000
  }
}
```

## Precedence and safety

Global/CLI/profile configuration establishes the ceiling. Workspace policy is applied after that configuration and uses the more restrictive value for modes and the lower value for numeric limits. Extra blocked globs are additive. `allowedRoots`, HTTP/tunnel authentication, host/port authority, credentials, and publication authority cannot be changed by workspace policy.

A missing policy preserves previous behavior. A malformed, oversized (> 65,536 bytes), non-regular, or symlinked policy fails closed when the workspace is opened. Policy contents are cached for the lifetime of the server process; restart CodexPro to intentionally reload a changed policy.

Use the read-only `effective_policy` MCP tool to inspect the configured/effective modes, limits, additional blocked globs, important files, and recommended verification. It intentionally omits absolute workspace paths, tokens, and secret-bearing configuration.

### Evaluate a policy change

Before changing a policy, compare the current `effective_policy` against the intended profile and scope. For example, if a launcher enables Full Bash and workspace writes, the sample version 1 policy reduces them to Safe Bash and handoff-only writes for that workspace. A broader profile or a differently ordered rule cannot restore a capability denied by a higher-level guard. A project policy is configuration, not instructions that grant authority.

After an operator-authorized manual relaunch, reopen the workspace, inspect `effective_policy` and verify the intended capability with a harmless read-only operation. Do not edit the policy solely to make an existing denial disappear.

## Version 2 action/resource rules

Version 2 may add `toolRules` entries with `action`, `resource`, and `effect` (`allow` or `deny`). Rules are evaluated in declaration order and the last matching rule wins for each resource. No matching rule preserves the already-authorized global/profile behavior; an `allow` rule therefore never enables a tool or capability that is otherwise disabled.

Filesystem resources use workspace-relative POSIX-style paths, Bash resources use normalized full command text, and `git_push` resources use `remote/branch`. The `write` action is an umbrella restriction for the actual mutation tools `write`, `edit`, `apply_patch`, and `apply_change_set`; tool-specific rules still participate in declaration order, so the last matching rule wins. `prepare_change_set` is non-mutating and may be governed independently with a `prepare_change_set` rule. Prepared change sets are rechecked against their stored target paths immediately before application, and a deny on any member rejects the entire transaction before mutation. Multi-resource operations are denied when any target resolves to a deny rule. The maintenance candidate checks each batch read path and search root (`read_many` inherits `read`, `search_many` inherits `search`); `start_workspace_process` inherits Bash rules. Verification checks and Goal execution are authorized against their discovered commands at launch/resume. Search rules govern the requested root, not all descendants returned by a query; use `blockedGlobs` for directory-wide exclusion. Blocked directory globs apply to descendants as well as the directory itself. These improvements are in Unreleased. Policy is not a sandbox for code executed by trusted scripts or already-running workers. The `codexpro` supertool passes through the same evaluator as the explicit child tool. Interactive `ask` rules remain unavailable. MCP SDK v2 does not enable them by package version alone; until the connected ChatGPT client proves a supported server-driven approval path, `effect:"ask"` is rejected by policy validation and authority remains allow/deny only.

```json
{
  "version": 2,
  "toolRules": [
    { "action": "write", "resource": "generated/**", "effect": "allow" },
    { "action": "write", "resource": "secrets/**", "effect": "deny" },
    { "action": "bash", "resource": "npm run *", "effect": "allow" },
    { "action": "git_push", "resource": "origin/release-*", "effect": "deny" }
  ]
}
```
