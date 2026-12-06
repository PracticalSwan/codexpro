# CodexPro Full — Agent Instructions

Applies to this repository and all descendants.

## Work and authority
- Read `docs/agentic/PROJECT_MEMORY.md`, `DEVELOPMENT_WORKFLOW.md`, `PLAN_INDEX.md` (same directory) and the relevant plan before changes. Confirm workspace/Git root, local and remote state, running runtime and unrelated changes. Use CodeGraph when available; verify with source and runtime evidence.
- Complete user-authorized work end to end. For maintenance, investigate real usage, upstream and CI, fix justified defects, simplify where useful, and preserve existing behavior. Planning-only requests must not implement or publish runtime changes.
- For authorized implementation or maintenance, automatically perform safe scoped cleanup, update tests, changelog, docs, project memory/roadmap, website (both languages), CLI/help and README where affected; build, verify, commit intended changes, push `origin/main`, verify hosted CI/Pages, and install the exact verified build globally. No redundant confirmation for these scoped actions. For multi-plan work verify each feature and integrate once.
- A full release request also authorizes versioning, release gates, matching tag, GitHub Release/assets/checksums and public installation verification. Publish to npm only with independently verified existing authorization. Keep candidate and public stable versions distinct.
- Use authorized Remote Desktop Commander, CodexPro Full Tunnel, GitHub and ordinary project tools as appropriate. **Never invoke or delegate to Codex CLI.** No force-push, history rewrite, unrelated commits, credential disclosure, or unapproved destructive operation.

## Product and engineering boundaries
- CodexPro is a local MCP bridge for explicitly allowed workspaces, not a model router, quota proxy, remote desktop, browser controller, autonomous agent loop or cloud source store. Prefer small deep modules, existing infrastructure and dependencies, deterministic behavior, clear errors, and minimal tool surface.
- Preserve PathGuard, authentication, redaction, workspace policy, trusted hooks, source identity, process ownership, bounded output, timeout and cleanup contracts. No new global MCP deadline, scheduler, generic network proxy, hidden polling, or new execution engine. Optional Docker remains at verified Windows host-process scope; Goals are host-only. Retired Tasks/approval/browser/Telegram features stay retired.
- Dependency inspection is a dedicated bounded seam: never weaken generic `node_modules` blocking. Local HTTP observation is opt-in Full-mode loopback GET/HEAD only, no credentials, redirects or arbitrary hosts. Testing Labs use explicit trusted checks, disposable snapshots and offline fixtures; never silently install dependencies or modify original source.
- Protect user work, profiles, preferences, credentials, tunnel leases, unrelated processes, worktrees, and secrets. Keep public docs concise, helpful and truthful; no personal machine paths or private runtime data. README explains value, quick start, modes and practical use; full feature inventories and changelogs belong in their own docs.

## Verify and clean
- Prefer capability-aware specialist workflows where materially useful. For substantial correctness-critical changes, discover eligible Counterfactual Test Lab checks after a passing baseline; for API validation/error handling use the Offline Contract Lab when a supported local schema exists. Do not force irrelevant tool calls. Use `scratch_artifact` for task-owned temporary files when available; never bypass guard denials. Report limitations and actual evidence.
- Follow the relevant plan: reproduce first, focused red/green checks, build, full smoke for shared behavior, stress for concurrency/lifecycle/release risk, audit and isolated package-install checks for dependency/release work. Docs-only changes need diff/link/reference review, not runtime suites. Preserve cross-platform and exact-owner Windows safeguards from the development workflow.
- Clean only confirmed task-owned scratch files, completed test fixtures and redundant merged task branches; use bounded retries and surface cleanup failures. Do not delete pre-existing user files or worktrees by pattern alone.
- Stage only reviewed intended paths; check staged diff for secrets/private data, verify local/remote HEAD and report exact test results, skipped coverage, limitations and blockers. Update durable facts rather than recording every transient event.

## Runtime lifecycle — sole routine approval gate
- Before any global install or runtime replacement, inspect all saved profiles, exact owned OS processes, port and tunnel state. A workspace-scoped stopped status is insufficient.
- If a user-owned CodexPro tunnel is running, **ask for specific stop authorization unless already explicitly granted for that exact runtime and operation**. Complete safe source, docs, build, verification and push first. Then stop only the verified owned runtime, confirm port/process release, install the exact verified package, verify build identity and protected settings, and leave it stopped.
- Never start or restart a user-owned CodexPro service automatically. The operator starts it manually; isolated test-owned fixtures may start only for bounded verification and must clean up.
- If stop authorization is missing, defer only the global installation; continue all safe work. Other safety, privacy, evidence and external-publication boundaries still apply.
