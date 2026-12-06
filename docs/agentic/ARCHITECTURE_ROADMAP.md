# Architecture roadmap

## Direction

The foundation and consolidation plans are complete or dispositioned in [Plan index](PLAN_INDEX.md). Prioritize reliability, usability, correctness and simplification based on observed project use. No additional feature batch is implied.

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
