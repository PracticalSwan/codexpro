# Public launch checklist

**Maintainer reference.** Use this checklist to qualify releases and connectors, not for everyday installation or routine documentation changes. For user setup, see [Getting started](GETTING_STARTED.md). Preserve dated evidence and reconcile fresh evidence for each release.

## v0.37.1 — signed qualification prerelease

The new source candidate remembers explicitly reviewed local profile selections for manual restarts and exposes current/saved profiles, scopes and local access controls in the `o` status page. The status-page increment separately passed the cumulative Windows release gate. The GUI-first increment now includes searchable settings, appearance selection, conflict-safe partial browser edits and a locally authenticated project/access editor with persistent additional project roots, reviewed Bash/Git executable settings and separately saved global preferences. Focused Windows browser and relaunch tests and final cumulative Windows release:check with browser tests, legacy migration and diff check passed. The subsequent long native Bash transport and shared Settings storage hardening passed focused Windows regression and real Python documentation-update tests; its combined cumulative Windows release:check (71 smoke commands, both Chromium suites, stress, zero vulnerabilities, isolated package install, legacy migration and diff check) also passed; exact evidence is in the canonical plan. The Settings resilience follow-up also passed a fresh cumulative Windows release:check, both Chromium suites, legacy migration and diff check (71 smoke commands, stress, zero vulnerabilities, isolated installation). A subsequent maintenance pass corrected real Windows snapshot-read sharing contention, stale Chromium folder responses and Full Bash transfer on explicit-profile reuse. Fresh clean-install cumulative qualification, browser suites, legacy migration and diff check exited 0 (495.947 s; durable receipt). Hosted exact-revision CI, signed artifact verification and stopped global installation now pass. Operator-started live qualification and stable promotion remain outstanding. Focused Windows Settings/Bash/HTTP regressions and the full versioned Windows release:check and legacy-upgrade gate passed (70 smoke commands, stress, audit and isolated archive installation). Follow the access modes plan for final hosted, signed artifact and live verification; do not treat v0.37.0 release evidence as qualification of this increment. Stable download links remain unchanged.

Final release record: [four-platform CI](https://github.com/PracticalSwan/codexpro/actions/runs/48592359051/attempts/3), [independent Release](https://github.com/PracticalSwan/codexpro/actions/runs/48608415689), [v0.37.1 signed prerelease](https://github.com/PracticalSwan/codexpro/releases/tag/v0.37.1) and installed-file/protected-state verification passed. See the canonical plan for checksums and lifecycle evidence. v0.36.1 remains Latest until the user-started runtime passes live qualification.

## v0.37.0 — historical three-profile qualification

The implemented profile contract and outstanding release gates are tracked in the [access modes plan](docs/superpowers/plans/2026-12-10-access-modes-v0370.md). Unrestricted expands explicitly authorized native host-directory scope; it does not disable the shared shell guard or workspace access policy. The [v0.37.0 prerelease](https://github.com/PracticalSwan/codexpro/releases/tag/v0.37.0) at `5a1539025bdb617c6e36814a6b7bbd16cb44822d` passed four-platform CI, signed artifact provenance and exact public-URL isolated installation. The signed v0.37.0 prerelease was not installed; v0.37.1 supersedes it for qualification. v0.36.1 remains GitHub Latest. See the plan for artifact and lifecycle evidence; historical checks below do not qualify the new increment.

## v0.36.1 stable maintenance release — engineering qualification passed

| Area | Verified result |
| --- | --- |
| Distribution | [v0.36.1](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.1), promoted stable on December 8, 2026 UTC; designated GitHub Latest on December 9 |
| Package | Exact tag, signed provenance, archive and sidecar verified; isolated and global installs passed |
| Live connection | Windows Full Tunnel: 97/97 tools, self-test 16 passed, 0 failed, 1 optional write probe skipped |
| Safety | Native image delivery, managed-process and blocked-path checks, hook/trust regressions passed |
| Runtime floor | Node.js 22+ required; old updater migration warning documented |

See [Plan 64 evidence](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/plans/2026-12-08-safety-hooks-maintenance.md) for the exact release, verification and promotion history. Intermittent missing-session responses remain unresolved. Independent adoption and broader live-environment validation are still deferred.

## v0.36.0 stable release — engineering qualification passed

[v0.36.0](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.0) was the public-adoption qualification baseline, promoted stable on December 7, 2026 UTC. Its exact archive and provenance remain unchanged. The former legacy Latest policy is historical and was superseded on December 9.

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
