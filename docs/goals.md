# Durable Goals

Durable Goals are an opt-in feature for deterministic multi-step local execution. They are disabled by default and require full tool mode, workspace write mode, Bash access, Git, and a platform-capable Goal storage location.

## Enable Goals

Enable through saved settings or the runtime environment:

```bash
codexpro settings set --goals on --tool-mode full
```

Or use:

```text
CODEXPRO_GOALS=1
```

### Optional resource bounds

```text
CODEXPRO_GOAL_DIR=~/.codexpro/goals
CODEXPRO_MAX_GOALS=128
CODEXPRO_MAX_GOAL_TASKS=64
CODEXPRO_MAX_GOAL_WORKERS=4
```

A workspace policy can disable Goals or lower these ceilings; it cannot enable or broaden them.

## When to use Goals

Use a Durable Goal for substantial multi-stage engineering with dependencies plus an isolation/review/projection boundary. A single long shell command belongs in `proc_*`; a long trusted verification suite belongs in `job_*`. Choosing a durable execution primitive changes transport/lifecycle only and never authorizes automatic commit, push, deploy, or publication.

## Lifecycle

1. `propose_goal` persists a bounded DAG and returns its SHA-256 proposal fingerprint.
2. `approve_goal` requires that exact fingerprint but does not execute anything.
3. `start_goal` snapshots source HEAD/working-state evidence and creates a detached Git worktree.
4. A detached local worker runs only dependency-ready approved tasks with bounded concurrency. It may survive the initiating MCP connection.
5. Successful execution stops at `awaiting_review`.
6. `review_goal` validates the isolated patch, runs preflight checks, and pins a review fingerprint.
7. `project_goal` requires the original source HEAD/fingerprint, exact review fingerprint, and `authorize=true`.

Pause, resume, and cancel update durable scheduler control state. Recovery never repeats a task left indeterminately `running`; it fails closed instead.

In the v0.37.0 development candidate, detached Goal execution requires the host backend. Resume rechecks the original effective policy/configuration fingerprint and workspace identity. Changed or missing evidence preserves the paused Goal; review its existing evidence and create a new approved Goal for the changed policy. Pause/cancel prevent tasks not yet claimed by the scheduler from starting; they are not a guarantee of immediate termination of a previously claimed task. An ambiguous operation receipt cannot prove successful verification or projection.

### Example proposal and approval

For an authorized, trusted Git project with existing test scripts, propose a bounded DAG such as the following. These arguments create a durable proposal only; they do not start any commands:

```json
{
  "title":"Verify project changes",
  "summary":"Run the existing type and unit checks in isolation",
  "max_workers":1,
  "tasks":[
    {"id":"types","title":"Type check","kind":"command","command":"npm run typecheck"},
    {"id":"tests","title":"Unit tests","kind":"command","command":"npm test","depends_on":["types"]}
  ]
}
```

Inspect the manifest first; use only commands that actually exist and are authorized under the workspace policy. A `check` task instead references a discovered `check_id`. Task identifiers and dependencies must be valid and acyclic.

Retain the returned Goal ID and proposal fingerprint. `approve_goal` accepts `goal_id` and the exact `fingerprint`; `start_goal` accepts the approved Goal ID and any configured session label. Inspect `goal_status` rather than waiting on the initiating client call. For a goal with reviewed source changes, `project_goal` requires `goal_id`, `expected_source_head`, `expected_source_fingerprint`, `review_fingerprint` and explicit `authorize:true`. Use values returned by the actual run/review, never invented hashes. If source changes during the Goal, reconcile the work and review again instead of bypassing the projection gate. A successful verification-only Goal need not project any patch.

## Safety boundaries

Goal execution never commits, pushes, merges, publishes, deploys, or uploads automatically. Projection applies only the reviewed patch to an unchanged source working state and refuses overlap with files that were already dirty when execution began.
The private Goal store records bounded task metadata, state, hashes, verification summaries, and operation IDs. It does not persist task stdout/stderr, prompts, authentication tokens, unrestricted source snapshots, or hidden model reasoning.

Detached worker runtime snapshots explicitly remove HTTP auth, Git push authority, artifact export, CodeGraph/LSP activation, and Codex session access. Goal task mutations still pass through the existing Bash/check policy, operation journal, resource budgets, and workspace guards.

The private worktree path is not returned through Goal MCP responses.

## Platform behavior

Goal tools are advertised only when CodexPro can resolve Git and find a writable existing ancestor for Goal storage. Windows is tested with detached Git worktrees and cross-process PID locks; unavailable platforms fail closed by hiding the Goal tools.

Goal execution currently requires the selected workspace root to be the Git repository root. Nested project roots inside a larger repository are rejected rather than silently executing against a wider source tree.
