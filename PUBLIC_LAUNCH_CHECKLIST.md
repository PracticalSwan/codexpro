# Public launch checklist

Use for release and connector launch readiness, not routine documentation edits. Preserve dated evidence and reconcile fresh evidence for future releases.

## v0.36.1 stable maintenance release — engineering qualification passed

[Plan 64](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/plans/2026-12-08-safety-hooks-maintenance.md) records the exact v0.36.1 implementation and cumulative local, hosted, signed provenance, isolated and global installation, and operator-started live qualification. Stable promotion verified on 2026-12-08 UTC; [v0.36.1](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.1) is non-draft and non-prerelease, with unchanged tag and artifacts. The operator authorized removal of the legacy Latest pin on 2026-12-09; v0.36.1 is now GitHub Latest and Node.js 22+ is mandatory. Migration instructions explicitly warn about older immutable updaters. Live Windows Full Tunnel: 97/97 tools, self-test 16 passed/0 failed/1 optional write probe skipped; native image delivery and safety/managed-process/blocked-path checks passed, existing hook trust unchanged. Isolated safety and hook regressions passed. Connection healthy; missing-session responses remain an unresolved transport observation. Deferred independent adoption and broader environment validation below remain unverified.

## v0.36.0 stable release — engineering qualification passed

The operator authorized stable promotion on 2026-12-07 UTC (2026-12-08 ICT). The [release](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.0) is published, non-draft and non-prerelease. At that dated promotion GitHub latest was pinned to v0.35.3; this historical policy was superseded on 2026-12-09. The exact tagged archive and signed provenance remain unchanged.

See the [master plan](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/plans/2026-12-07-public-adoption-baseline.md), [qualification specification](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/specs/2026-12-07-public-adoption-qualification.md) and [implementation evidence](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md) for measured results, original qualification checkpoints and limitations.

## Package, integrity and engineering gates

- [x] Complete the [release workflow](https://github.com/PracticalSwan/codexpro/blob/main/docs/agentic/DEVELOPMENT_WORKFLOW.md#full-release-workflow) for the exact tagged commit, including local release gate, hosted four-platform CI, independent tag release and Pages.
- [x] Verify public archive, SHA-256 sidecar, signed provenance, public-URL isolated installation and all CLI entrypoints. Exclude credentials, profiles, private URLs, runtime state and unrelated artifacts.
- [x] Historical v0.36.0 qualification preserved legacy Latest routing and verified the engine-aware migration refusal regression. Since 2026-12-09 the legacy pin is retired by operator authorization; Node.js 22+ is mandatory. Keep engine-strict refusal coverage, version-independent pre-release staging and explicit legacy migration guidance.
- [x] Verify controlled failures, troubleshooting, port/runtime conflicts, update opt-out and integrity, manual lifecycle, uninstall/reinstall, and preservation of protected state within tested operator/isolated Windows and CI scope.
- [x] Reconcile released, installed and running identity, permissions, expected tools and concurrent work. Measure reproducible small/large workspace baseline and candidate behavior; record bounded live sample and limitations.
- [x] Verify context coverage, policy/source identity, truncation, optional-provider fallback, no-check/stale/partial verification truth, snapshot continuity, process/event continuity and lost-response recovery in regression tests and representative live calls.
- [x] Reproduce and address confirmed transport-capacity and concurrent-write defects; preserve blocked paths, process ownership, exact mutation boundaries and no-clobber behavior.
- [x] Plan 61(e): verify rejection reasons, active-request protection, expiry/capacity/disconnect and reinitialization in the exact-package isolated HTTP lifecycle. Actual operator connector remains healthy; intermittent missing-session and transport responses occurred, with historical root cause unresolved.
- [x] Plan 61(d): verify actual authorized native image visibility and appropriate refusals in eligible ChatGPT Full Tunnel; prior denial did not reproduce.
- [x] Refresh the operator connector; verify 97/97 tools, self-test, actual image delivery, context contracts, bounded read/search/edit/check/rollback and receipt recovery.
- [x] Verify manual startup from saved project and protected global installation. No agent-driven runtime restart.
- [x] Review tested prerequisites, eligibility, support boundaries, privacy and no-secret issue reporting; align English/Chinese installation guidance with the stable release.

## Deferred validation — non-blocking for this release

The operator explicitly accepted deferral of the following non-critical work. These are not passed checks and must not be represented as such.

- Independent first-time onboarding (target 3–5 eligible testers if separately authorized and available); actual independent tester count is zero. Fresh setup, permissions, credential separation, first task and recovery on other eligible accounts remain unverified.
- Clean real-world Linux/macOS setups beyond the hosted package matrix, other runtime/shell combinations, fresh eligible host connection with CSP, and live alternative transport/provider trials. Windows Full Tunnel is live-qualified; other documented combinations are best-effort.
- Broader comparative end-to-end host performance, provider-enabled measurements, concurrency and long-duration recovery evidence. No general speed claim or universal fault-free claim.
- GitHub private vulnerability reporting remains disabled. Use a private reporting channel; do not disclose vulnerability details in public issues.

Critical correctness, security, compatibility, installation, connection, integrity or authorization failures still block release. Do not weaken safeguards or claim independent qualification without evidence. No npm registry or OpenAI directory publication is implied. Recheck the live site, release metadata, artifact identity and runtime before declaring publication complete.
