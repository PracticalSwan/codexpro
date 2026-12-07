# Architecture roadmap

## Direction

The foundation and consolidation plans are complete or dispositioned in [Plan index](PLAN_INDEX.md). The current release-qualification scope is [v0.36.0 Public Adoption Baseline](../superpowers/plans/2026-12-07-public-adoption-baseline.md) (Plans 58–63), with source implementation, local and four-platform CI, attested pre-release publication, operator-authorized installation and live Windows Full Tunnel qualification completed; [qualification remains open](../superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md). Measure the verified v0.35.3 baseline, improve existing context/verification/continuity contracts, reproduce targeted reliability risks, qualify installation and supported client onboarding, and gate the public recommendation on measured evidence. Preserve the existing tool surface and architecture. Feature expansion freezes after qualification; unresolved optional opportunities require fresh evidence.

## Design constraints

- Extend existing modules, schemas and providers before adding public tools or persistent stores.
- Reuse context gathering, processes, jobs, batches, Goals, verification, operation receipts and the authenticated admin surface.
- Keep semantic reasoning in the MCP host; CodexPro supplies bounded evidence, policy and execution.
- Require explicit justification for new dependencies, capabilities or state machines.
- Preserve Windows, Linux and macOS compatibility; verify actual platform-specific behavior before advertising it.
- Keep optional Docker at verified Windows host-process scope. Goals remain host-only.
- Reconsider retired interactive approvals or MCP Tasks only with verified interoperable client support and a concrete benefit.

Model routing, account pooling, autonomous LLM loops, browser/remote-desktop control, generic network crawling, notebook execution, arbitrary dependency browsing and automatic publication remain outside scope.

See [Decisions](DECISIONS.md) for rationale and [Context map](CONTEXT_MAP.md) for implementation seams.
