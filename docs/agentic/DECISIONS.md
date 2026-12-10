# CodexPro Architecture Decisions

## D-001 — Preserve the local trust boundary
**Decision:** New features remain inside explicitly allowed local workspaces and existing mode gates. CodexPro does not become a model proxy, quota/approval bypass, cloud code store, or unrestricted remote shell.
**Why:** This is the product's core safety and positioning contract.
**Revisit only if:** the product itself is intentionally re-scoped by maintainers with a new security model.

## D-002 — Operation journal before broader autonomy
**Decision:** Durable operation receipts, idempotency, budgets, and shared concurrency precede process management, guarded Git writes, and Goal orchestration.
**Why:** Response loss and duplicate mutation are foundational correctness risks.

## D-003 — One mutation/concurrency core
**Decision:** File, Git, process, and Goal mutations use one operation/lease subsystem rather than independent locks and journals.
**Why:** Cross-tool races cannot be solved reliably by per-tool locks.

## D-004 — External intelligence stays optional
**Decision:** CodeGraph and language servers are user-installed adapters with safe built-in fallbacks. CodexPro does not silently install them.
**Why:** Keep installation predictable and avoid mandatory native/daemon dependencies.

## D-005 — Dedicated tools before generic Bash
**Decision:** Common Git history, verification, process, and repository-intelligence operations get structured dedicated tools; Bash remains available according to configured mode for cases that genuinely require shell behavior.
**Why:** Structured tools are easier to bound, diagnose, test, and reason about.

## D-006 — Windows is first-class
**Decision:** New process, path, Git, journal, and Goal behavior must have explicit Windows semantics and tests before Windows capability is advertised.
**Why:** Existing maintenance history shows platform mismatches create real correctness/security failures.

## D-007 — Durable memory contains facts, not hidden reasoning
**Decision:** Project/task memory may store goals, decisions, evidence, hashes, files, status, and remaining work, but never model chain-of-thought, raw secrets, or unrestricted transcript/source dumps.
**Why:** Continuity should improve without creating a new sensitive-data sink.

## D-008 — CodexPro remains a harness, not a model router
**Decision:** Research-driven improvements deepen local policy, context, verification, recovery, evidence, and protocol interoperability. CodexPro does not add model-provider routing, account pooling, or its own autonomous LLM loop.
**Why:** The host model already owns semantic reasoning; duplicating that role would expand scope and weaken the product boundary.

## D-009 — MCP modernization is staged behind one compatibility seam
**Decision:** Keep MCP compatibility isolated from new host interaction features; verify client behavior before enabling additional protocol capabilities.
**Why:** Protocol/package upgrades and behavior changes should not be coupled into one high-risk migration.

## D-010 — Fine-grained project policy remains tightening-only
**Decision:** Per-action/resource rules may deny or narrow calls but cannot re-enable capabilities disabled by the profile/global configuration. Interactive `ask` is deferred until a verified MCP approval interaction exists.
**Why:** Repository-owned configuration must never self-escalate authority.

## D-011 — Executable hooks require external project trust
**Decision:** Lifecycle hooks use a minimal event set and cannot run solely because hook configuration exists in a repository. Trust/fingerprints live outside the repository; changed executable hook configuration invalidates prior trust. Plan 64 adds local create/add/review/enable/revoke commands and Settings copy shortcuts, not remote executable-trust writes. A reviewed hook-file fingerprint does not attest the contents of referenced scripts. The accident guard stays a lightweight static check, not a shell interpreter or sandbox.
**Why:** Opening or pulling an untrusted repository must not grant repository-controlled code execution.

## D-012 — Durable rollback snapshots only CodexPro-touched files
**Decision:** Checkpoints persist bounded preimages for allowed files CodexPro intends to mutate, guarded by before/after hashes. Do not shadow-copy entire repositories by default. Reuse bounded checkpoints and owned scratch instead of ad hoc candidate or backup directories; retain only necessary rollback material or unresolved evidence.
**Why:** Full-repository snapshots increase secret/privacy/storage risk and can overwrite unrelated user work.

## D-013 — Improve context selection inside the existing analysis seam
**Decision:** Context v2 extends `gather_context`/analysis ranking with explicit strategies, budgets, reasons, and incremental caching rather than adding a new mandatory repository-index subsystem.
**Why:** The repository already has dependency ranking and optional CodeGraph/LSP seams; deeper selection gives more value with less architecture.

## D-014 — Evidence aggregation and repair guidance stay non-semantic
**Decision:** The activity ledger and verification repair contract aggregate deterministic bounded evidence only. They do not store hidden reasoning, generate patches, or autonomously retry repairs.
**Why:** Users need auditability and actionable feedback without creating another model/state machine inside the harness.

## D-015 — New MCP interaction/task features are client-capability gated
**Decision:** Multi-round approvals and MCP Tasks are advertised only when the official stable interface and connected ChatGPT client demonstrate support. Existing `proc_*`, `goal_*`, and approval fingerprints remain canonical fallbacks/internal state.
**Why:** CodexPro must not break older clients or duplicate existing durable schedulers to chase evolving protocol features.

## D-016 — Docker is an optional execution adapter, never the default
**Decision:** Host execution remains the default. Docker, if implemented, uses a pre-existing local image, no network/privileged/extra mounts, no automatic install/pull, and may remain unavailable for Goals when safe worktree semantics cannot be proven.
**Why:** Container isolation can improve reproducibility, but only if it does not create a larger credential/mount/orchestration surface than the problem it solves.

## D-017 — Batch roadmap execution preserves subsystem gates
**Decision:** When the user explicitly authorizes multiple roadmap plans in one run, use one isolated cumulative integration worktree/branch but keep each subsystem's spec, RED/GREEN work, review, verification, status evidence, and milestone commit distinct. Merge/push/global reinstall only after the final cumulative gate.
**Why:** A continuous run should reduce coordination overhead without sacrificing auditability, rollback points, dependency clarity, or the ability to identify the exact milestone that introduced a regression.

## D-018 — CodexPro runtime lifecycle is user-controlled
**Decision:** Agents may not stop a running CodexPro runtime without explicit user approval for that stop and may never start or restart CodexPro. If stopping is approved, stop only the required CodexPro-owned process tree and leave it stopped. If global reinstall requires an unapproved stop, defer the reinstall instead of disrupting the live runtime.
**Why:** A running CodexPro instance is an active user-owned control channel. Automatically terminating or recreating it can sever the session, alter tunnel state, and create side effects outside the source-code change being implemented.

## D-019 — Configurable synchronous deadline (superseded)
Replaced by D-040. Preserve quality and resumable progress rather than optimizing to guessed host closure windows.

## D-020 — Long work uses distinct existing/durable execution roles
**Decision:** Long shell commands remain owned by `proc_*`; structured long operations may use a bounded persistent `job_*` substrate; expensive in-process scans may use `batch_*` cursors; multi-stage isolated engineering remains owned by Durable Goals. The `job_*` substrate is restricted to registered structured producers and is not another generic command runner or workflow DSL.
**Why:** Separating execution roles keeps ownership, cancellation, persistence, policy, and recovery understandable while solving the tool-window problem without duplicating proven process/Goal machinery.

## D-031 — Future roadmap is consolidation-first
**Decision:** After the 2026-09-22 feature-density review, CodexPro Full deepens existing tools/modules before adding new public tools, stores, state machines, or integration platforms. A new top-level subsystem requires a repeated evidence-backed gap from real use and a clear reason existing seams cannot solve it.
**Why:** The current product already has broad execution, persistence, policy, context, Git, diagnostics, and resumable-work capability. Additional parallel abstractions now increase regression surface faster than they increase practical value.

## D-032 — Retire unfinished interactive MCP approval and Tasks bridges
**Decision:** Keep the delivered MCP SDK v2 compatibility seam and verified legacy protocol behavior, but retire the unfinished interactive-approval extension and MCP Tasks bridge as active implementation work. Treat future MCP interaction/task capabilities as research-only until stable connected-client support gives a concrete benefit over current policy fingerprints, `proc_*`, `job_*`, `batch_*`, and Goals.
**Why:** Host-dependent protocol emulation would duplicate mature internal primitives and create a high-maintenance compatibility matrix without a current user-facing payoff.

## D-033 — Freeze optional Docker at proven scope
**Decision:** Retain the verified Windows Stage A Docker adapter for one-shot Bash/workspace processes as optional functionality. Goals remain host-only; Linux-host validation and Goal-Docker expansion are not active roadmap work.
**Why:** The existing safe detached-worktree mount gate already showed that expanding container coverage can require broader mounts/metadata authority. Completeness alone does not justify that complexity or trust-surface growth.

## D-035 — Consolidation roadmap (delivered)
**Decision:** The delivered consolidation sequence covered runtime lifecycle/build provenance, operator UX/diagnostics polish, context-provider integration, read-only notebook inspection, workspace briefing, verification failure context, read-only table inspection, installed-dependency reality, and opt-in loopback service observation. These features reuse existing runtime records, admin/profile state, analysis providers, guarded readers, verification evidence, workspace snapshot seams, package manifests/graph, and bounded local transport primitives.
**Why:** They address concrete operational and AI-evidence gaps while avoiding new schedulers, model loops, browser platforms, debugger stacks, notebook execution infrastructure, package crawlers, or general network clients.

## D-036 — Dependency reality gets a narrow package-derived read exception
**Decision:** Plan 45 may inspect a directly declared installed Node dependency through a dedicated package-name/manifest-derived resolver even though generic PathGuard policy blocks `node_modules`. The exception must verify declaration, canonical package identity, package name, and containment inside the allowed workspace; it must not change generic blocked globs, execute package code, resolve global modules, or expose arbitrary dependency paths.
**Why:** Exact installed dependency evidence materially reduces API/version hallucination, but globally opening `node_modules` would expand every read/search/context surface and weaken an established safety/noise boundary.

## D-037 — Local runtime observation is explicit loopback sensing, not network automation
**Decision:** Plan 46 is a default-off Full-mode capability limited to one explicit loopback HTTP GET/HEAD request per call, with no credentials, cookies, custom headers, proxying, redirects, browser execution, persistence, crawling, or arbitrary network targets. The tool reports target workspace ownership as unknown rather than inferring it.
**Why:** Direct runtime evidence can close a major source-vs-behavior gap with a very small interface, but a generic HTTP/browser/monitoring client would create a much larger SSRF, credential, privacy, and maintenance surface.

## D-038 — Runtime provenance and structured readers stay bounded seams
**Decision:** Build provenance is generated at packaging time and surfaced as read-only identity; runtime status/stop uses recorded launcher/server PID start identities and exact-tree ownership, with no start/restart operation. Notebook, table, dependency, briefing, and verification evidence reuse PathGuard, existing policy/tool-mode registration, bounded readers, and redaction. The dependency exception is package-name/manifest-derived and the local-service exception is opt-in loopback-only.
**Why:** The Plans 38–46 gaps are evidence and operator gaps, not reasons to create another scheduler, store, context engine, browser/network platform, or lifecycle controller. Keeping each capability behind a small existing seam makes the sequence independently reviewable and preserves fail-closed defaults.

## D-039 — Local Service Probe user preferences never change the packaged default
**Decision:** Keep the probe package-default-off. Users may explicitly store a per-OS-account opt-in under their own CodexPro home so future workspace profiles inherit it; explicit workspace off and launch overrides remain possible. Existing profiles of other accounts are not migrated. This preference does not change the Full-mode, loopback, GET/HEAD, no-credentials, and no-redirect restrictions.
**Why:** A user's preferred development workflow should persist without silently enabling HTTP observation for every installation or exposing unrelated accounts.


## D-040 — Remove per-call deadlines, retain operational safety bounds (Plan 48)
**Decision:** Remove operator-configurable MCP synchronous-call deadline modes, budgets, probes and duration-threshold routing. Retain per-operation process/network/cleanup timeouts, cancellation, policy checks and existing durable primitives.
**Why:** The old budget coupled an unverified host timing assumption to verification, batches, operator profiles and model tool selection.
**Compatibility:** Legacy deadline options and environment variables give actionable retirement errors. Legacy saved profile deadline fields do not affect runtime and are omitted on subsequent saves; archives remain historical evidence.
**Revisit only if:** A new interoperable negotiated host timing contract exists and is independently verified.

## D-041 — Evidence-first public adoption baseline (Plans 58–63; delivered)
**Decision:** Use the [v0.36.0 master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) and [qualification specification](../superpowers/specs/2026-12-07-public-adoption-qualification.md) as the bounded next implementation scope. Retain the existing 97-tool Full-profile surface, existing stores, execution modes and optional providers. Do not claim improved performance or independent adoption without reproducible evidence. Public recommendation is distinct from artifact release and platform directory approval; unresolved critical failures block readiness.
**Why:** The released architecture already covers core developer workflows. Actual deficiencies concern context cost, evidence correctness, continuity, specific safety risks and independent setup, not another tool suite.
**Compatibility:** Preserve legacy tool contracts by default; any additive compact result format or identity field must have consumer compatibility tests. Unknown, stale, incomplete and not-run evidence must not imply success. Future runtime/dependency changes need implementation authorization; publication, user-owned process changes and tester recruitment retain separate authority boundaries.

## D-042 — Qualified stable releases use GitHub Latest; Node.js 22+ required
**Decision (2026-12-09):** The operator explicitly retired the historical v0.35.3 Latest pin. Publish verified tags as qualification pre-releases without making them Latest, then promote the same authorized, live-qualified artifact to Latest without changing its tag or assets. Node.js 22 or newer is required; recommend maintained LTS releases.
**Compatibility:** Keep strict engine checks and isolated migration refusal coverage. The pre-engine-check updater in older immutable releases can still choose an incompatible package; document manual migration before launching it on unsupported Node. Node.js 20 in CI is only a negative compatibility fixture. Do not restore the version-specific Latest pin. See [release workflow](DEVELOPMENT_WORKFLOW.md#full-release-workflow).

## D-043 — v0.37.0 access profiles (implementation in progress)
**Decision (2026-12-10 ICT):** Adopt the operator-approved [access modes plan](../superpowers/plans/2026-12-10-access-modes-v0370.md), not a separate package. Safe remains restricted. Full targets broad in-root native filesystem access and advisory command findings; routine authorized work continues without repeated approval, while necessary dangerous operations lacking explicit authority require the operator. Following the operator's explicit renewed implementation request, support Unrestricted as a distinct launch-only host-directory scope profile: require explicit root arguments, permit canonical descendant project selection, retain authentication, protected paths, policy boundaries, independent capability gates and workspace `limits`/`analysisLimits`. This is a bounded implementation of the original third-profile direction, not unchecked host shell or repository access-policy removal.
**Why:** Reduce routine false positives and access friction without conflating a mode choice with user authorization. Existing host shell execution is not an OS sandbox; native filesystem scope and shell side effects differ.
**Compatibility and gate:** Preserve existing profile authority until deliberate local selection, authentication, OS permissions, protected state, write/tool/capability gates, hook trust, receipts, integrity, ownership, publication authorization and resource limits. No remote self-escalation, automatic denial bypass or new unverified approval protocol. The local candidate implements launch-only Safe/Full/Unrestricted selection and legacy compatibility; current released behavior is unchanged. Unrestricted broadens native directory selection only within explicitly launched host scopes. Persistent elevated selection, unchecked shell and removing governing workspace access restrictions remain unavailable because current same-user host execution cannot prove an independent protected-operation boundary. Use the explicit local launch flag and supported reviewed operations, or genuine OS isolation/manual operator execution where necessary. Do not introduce an approval-looking flag, Settings override or unclassified remote shell to substitute for that boundary. Feasibility and release still require the explicit Plan 65–68 gates.

**v0.37.1 follow-up:** Allow a reviewed local per-workspace preference to persist across manual launches, without transferring it to copied workspaces or granting authority through remote Settings. Keep one-off overrides, legacy behavior, protected state, authentication, scoped operation gates and workspace restrictions. The launcher-initiated GUI uses a separate ephemeral loopback listener and independent operator credential; it reviews canonical directory and executable selections and saves global preferences separately. Shared HTTP Settings cannot invoke its authority-grant endpoints. Cooperating CLI, ordinary HTTP and local GUI Settings writers share exclusive per-file lock and atomic replacement logic; expected snapshots prevent stale reviewed saves. No automatic uncertain lock takeover. Reuse of explicitly reviewed expanded profiles cannot synthesize a legacy Full Bash grant in the destination; preserve its project roots and existing Bash choice for this case. The local directory browser ignores obsolete navigation responses. Native Windows long Bash source is delivered as a bounded, checked UTF-8 frame through stdin; the original source remains subject to the same safety inspection and the common 100,000 UTF-16 unit ceiling. Do not use transport changes to weaken inspection or expand nested native argv limits. Do not represent the local session or terminal prompt as an OS sandbox or independent approval broker against arbitrary same-user execution; no bypass of consequential-operation safeguards.
