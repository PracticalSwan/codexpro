# Architecture roadmap

## Direction

The foundation and consolidation plans are complete or dispositioned in [Plan index](PLAN_INDEX.md). The [v0.36.0 Public Adoption Baseline](../superpowers/plans/2026-12-07-public-adoption-baseline.md) (Plans 58–63) is released stable after source implementation, local and four-platform CI, signed artifact verification, operator-authorized installation and live Windows Full Tunnel qualification. [Implementation evidence](../superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md) records verified behavior and non-blocking follow-up validation. [Plan 64](../superpowers/plans/2026-12-08-safety-hooks-maintenance.md) is released stable as v0.36.1 after cumulative safety/hook regression, artifact and live Windows qualification. Preserve the existing tool surface and architecture. Prioritize confirmed defects, security, measured performance and user feedback for maintenance. The operator has approved a bounded next feature direction for v0.37.0: [access modes](../superpowers/plans/2026-12-10-access-modes-v0370.md) (Plans 65–68), under candidate qualification. Support explicit launch-only Safe, Full and Unrestricted host-directory scope plus legacy compatibility; retain policy/operation boundaries and defer unchecked execution and persistent elevated authority. Preserve one package/tool architecture, protected state and resource ceilings; no automatic authority elevation or release before the qualification gates pass.

The [safety and hook maintenance plan](../superpowers/plans/2026-12-08-safety-hooks-maintenance.md) extends the existing accident guard, effective policy, guarded file/cleanup checks and local hook lifecycle without expanding the MCP authorization surface. Keep unreleased maintenance separate from the installed stable baseline until required release gates pass. Cross-harness safety comparisons must be evidence-driven: port relevant verified behavior into the existing TypeScript classifier, policy and ownership seams, not platform-specific interpreters, hook trust or persistent cleanup infrastructure.

## Design constraints

- Extend existing modules, schemas and providers before adding public tools or persistent stores.
- Reuse context gathering, processes, jobs, batches, Goals, verification, operation receipts and the authenticated admin surface.
- Keep semantic reasoning in the MCP host; CodexPro supplies bounded evidence, policy and execution.
- Require explicit justification for new dependencies, capabilities or state machines.
- Preserve Windows, Linux and macOS compatibility; verify actual platform-specific behavior before advertising it.
- Keep optional Docker at verified Windows host-process scope. Goals remain host-only.
- Reconsider retired interactive approvals or MCP Tasks only with verified interoperable client support and a concrete benefit.

Model routing, account pooling, autonomous LLM loops, browser/remote-desktop control, generic network crawling, notebook execution, arbitrary unbounded dependency scans and automatic publication remain outside scope. Explicit ordinary dependency/build-file access within approved scope is part of the proposed v0.37.0 plan, not current shipped behavior.

See [Decisions](DECISIONS.md) for rationale and [Context map](CONTEXT_MAP.md) for implementation seams.
