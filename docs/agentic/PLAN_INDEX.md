# Plan index

Plans 01–57 are historical implementation records; source and tests determine current behavior. Plans 58–63 define the planned v0.36.0 public adoption baseline. Initial implementation and local verification have begun; see [implementation evidence](../superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md). No v0.36.0 release has qualified. Start with the [canonical master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md).

Verified/released = delivered; frozen = retained scope; retired = removed; superseded = replaced by a later decision.

| ID | Priority | Subsystem | Design / plan | Status |
|---|---|---|---|---|
| 01 | P0 | 0.31 Maintenance Baseline | [design](../superpowers/specs/2026-09-05-maintenance-baseline-design.md) · [plan](../superpowers/plans/2026-09-05-maintenance-baseline.md) | Verified |
| 02 | P0 | Workspace Policy | [design](../superpowers/specs/2026-09-05-workspace-policy-design.md) · [plan](../superpowers/plans/2026-09-05-workspace-policy.md) | Verified |
| 03 | P0 | Operation Journal and Concurrency Core | [design](../superpowers/specs/2026-09-05-operation-core-design.md) · [plan](../superpowers/plans/2026-09-05-operation-core.md) | Verified |
| 04 | P0 | Observability and Diagnostics | [design](../superpowers/specs/2026-09-05-observability-diagnostics-design.md) · [plan](../superpowers/plans/2026-09-05-observability-diagnostics.md) | Verified |
| 05 | P1 | Workspace Processes and Verification | [design](../superpowers/specs/2026-09-05-process-verification-design.md) · [plan](../superpowers/plans/2026-09-05-process-verification.md) | Verified |
| 06 | P1 | Context, Instructions, Events, Task Continuity | [design](../superpowers/specs/2026-09-05-context-continuity-design.md) · [plan](../superpowers/plans/2026-09-05-context-continuity.md) | Verified |
| 07 | P1 | Git and Repository Intelligence | [design](../superpowers/specs/2026-09-05-git-repository-intelligence-design.md) · [plan](../superpowers/plans/2026-09-05-git-repository-intelligence.md) | Verified |
| 08 | P1 | Codex Session Navigation | [design](../superpowers/specs/2026-09-05-codex-session-navigation-design.md) · [plan](../superpowers/plans/2026-09-05-codex-session-navigation.md) | Verified |
| 09 | P2 | Optional Code Intelligence Backends | [design](../superpowers/specs/2026-09-05-code-intelligence-design.md) · [plan](../superpowers/plans/2026-09-05-code-intelligence.md) | Verified |
| 10 | P2 | Archive, Document, Artifact I/O | [design](../superpowers/specs/2026-09-05-artifact-io-design.md) · [plan](../superpowers/plans/2026-09-05-artifact-io.md) | Verified |
| 11 | P3 | Durable Goal Orchestration | [design](../superpowers/specs/2026-09-05-goal-orchestration-design.md) · [plan](../superpowers/plans/2026-09-05-goal-orchestration.md) | Verified |
| 12 | P0 | MCP SDK Maintenance and Compatibility Seam | [design](../superpowers/specs/2026-09-06-mcp-sdk-maintenance-design.md) · [plan](../superpowers/plans/2026-09-06-mcp-sdk-maintenance.md) | Verified |
| 13 | P0 | Granular Tool and Resource Policy | [design](../superpowers/specs/2026-09-06-granular-policy-rules-design.md) · [plan](../superpowers/plans/2026-09-06-granular-policy-rules.md) | Verified |
| 14 | P0 | Trusted Lifecycle Hooks and Project Trust | [design](../superpowers/specs/2026-09-06-trusted-lifecycle-hooks-design.md) · [plan](../superpowers/plans/2026-09-06-trusted-lifecycle-hooks.md) | Verified |
| 15 | P1 | Durable Touched-File Checkpoints | [design](../superpowers/specs/2026-09-06-durable-checkpoints-design.md) · [plan](../superpowers/plans/2026-09-06-durable-checkpoints.md) | Verified |
| 16 | P1 | Budgeted Context Selection v2 | [design](../superpowers/specs/2026-09-06-context-v2-design.md) · [plan](../superpowers/plans/2026-09-06-context-v2.md) | Verified |
| 17 | P1 | Unified Activity and Evidence Ledger | [design](../superpowers/specs/2026-09-06-activity-ledger-design.md) · [plan](../superpowers/plans/2026-09-06-activity-ledger.md) | Verified |
| 18 | — | Interactive MCP approvals beyond the delivered compatibility seam | Historical partial implementation is recorded in Git/project memory; remaining host-dependent scope was removed on 2026-09-22. | Retired |
| 19 | — | MCP Tasks bridge | Speculative host-dependent bridge deliberately removed; existing `proc_*`, `job_*`, `batch_*`, and Goals remain canonical. | Retired |
| 20 | P1 | Structured Verification Repair Metadata | [design](../superpowers/specs/2026-09-06-verification-repair-metadata-design.md) · [plan](../superpowers/plans/2026-09-06-verification-repair-metadata.md) | Verified |
| 21 | P3 | Optional Docker Execution Backend | [design](../superpowers/specs/2026-09-06-docker-execution-backend-design.md) · [plan](../superpowers/plans/2026-09-06-docker-execution-backend.md) | Frozen |
| 22 | P0 | Configurable Synchronous Deadline + Quality Contract | [design](../superpowers/specs/2026-09-08-tool-deadline-resilience-design.md) · [plan](../superpowers/plans/2026-09-08-synchronous-deadline-quality-contract.md) | Superseded by 48 |
| 23 | P0 | Composite Verification Deadline Propagation | [plan](../superpowers/plans/2026-09-08-composite-verification-deadlines.md) | Superseded by 48 |
| 24 | P1 | Durable Structured Job Core | [plan](../superpowers/plans/2026-09-08-durable-job-core.md) | Verified |
| 25 | P1 | Asynchronous Verification Jobs | [plan](../superpowers/plans/2026-09-08-async-verification-jobs.md) | Verified |
| 26 | P0 | Deadline-Aware Execution Routing | [plan](../superpowers/plans/2026-09-08-execution-routing-quality-instructions.md) | Superseded by 48 |
| 27 | P1 | Resumable Non-Process Batches | [plan](../superpowers/plans/2026-09-08-resumable-batch-operations.md) | Verified |
| 28 | P1 | Deadline Observability and Diagnostics | [plan](../superpowers/plans/2026-09-08-deadline-observability-diagnostics.md) | Superseded by 48 |
| 38 | P0 | Runtime Lifecycle and Build Provenance | [design](../superpowers/specs/2026-09-22-runtime-lifecycle-build-provenance-design.md) · [plan](../superpowers/plans/2026-09-22-runtime-lifecycle-build-provenance.md) | Released |
| 39 | P0 | Operator UX and Diagnostics Polish | [design](../superpowers/specs/2026-09-22-operator-ux-diagnostics-design.md) · [plan](../superpowers/plans/2026-09-22-operator-ux-diagnostics.md) | Released |
| 40 | P1 | Context and Code-Intelligence Provider Integration | [design](../superpowers/specs/2026-09-22-context-provider-integration-design.md) · [plan](../superpowers/plans/2026-09-22-context-provider-integration.md) | Released |
| 41 | P1 | Structured Notebook Inspection | [design](../superpowers/specs/2026-09-22-notebook-inspection-design.md) · [plan](../superpowers/plans/2026-09-22-notebook-inspection.md) | Released |
| 42 | P0 | AI-Ready Workspace Briefing v2 | [design](../superpowers/specs/2026-09-22-workspace-briefing-v2-design.md) · [plan](../superpowers/plans/2026-09-22-workspace-briefing-v2.md) | Released |
| 43 | P0/P1 | Verification Failure Context Pack | [design](../superpowers/specs/2026-09-22-verification-failure-context-design.md) · [plan](../superpowers/plans/2026-09-22-verification-failure-context.md) | Released |
| 44 | P1 | Structured Dataset / Table Inspection | [design](../superpowers/specs/2026-09-22-table-inspection-design.md) · [plan](../superpowers/plans/2026-09-22-table-inspection.md) | Released |
| 45 | P1 | Dependency Reality Engine | [design](../superpowers/specs/2026-09-22-dependency-reality-engine-design.md) · [plan](../superpowers/plans/2026-09-22-dependency-reality-engine.md) | Released |
| 46 | P1 | Local Service Observatory | [design](../superpowers/specs/2026-09-22-local-service-observatory-design.md) · [plan](../superpowers/plans/2026-09-22-local-service-observatory.md) | Released |
| 47 | P0 | Local Control Setup/Status Usability | [design](../superpowers/specs/2026-10-15-local-control-usability-design.md) · [plan](../superpowers/plans/2026-10-15-local-control-usability.md) | Released in v0.34.0 |
| 48 | P0 (+ conditional P1) | Deadline feature retirement and focused ChatGPT tool quality | [plan](../superpowers/plans/2026-10-24-codexpro-deadline-retirement-tool-quality.md) | Released v0.34.0 |
| 49 | P0/P1 | Evidence-backed editing, image delivery, recovery, verification and public documentation | [plan](../superpowers/plans/2026-11-17-codexpro-full-reliability-and-evidence.md) | Released v0.34.1 |
| 50 | P1 | Counterfactual Test Lab | [plan](../superpowers/plans/2026-12-06-testing-labs.md) | Released v0.35.0 |
| 51 | P1 | Offline Contract Lab | [plan](../superpowers/plans/2026-12-06-testing-labs.md) | Released v0.35.0 |
| 52 | P1 | Startup auto-update | [plan](../superpowers/plans/2026-12-07-startup-auto-update.md) | Released v0.35.0 |
| 53 | P1 | Unified global and project instructions | [plan](../superpowers/plans/2026-12-07-global-instructions.md) | Released v0.35.0 |
| 54 | P0 | Full Access accident prevention and capability-aware tool usage | [plan](../superpowers/plans/2026-12-07-full-access-safety.md) | Released v0.35.0 |
| 55 | P0 | macOS compatibility and hosted validation | [plan](../superpowers/plans/2026-12-07-macos-compatibility.md) | Released v0.35.0 |
| 56 | P1 | Per-command Bash transcript override | Auto/compact/full in existing Bash schema, CLI and saved settings; focused MCP and settings regressions | Released v0.35.0 |
| 57 | P1 | Terminal transcript and tool-card reliability | v13 data-first Bash, complete-envelope delivery, legacy rendering regressions; no cross-chat transcript state | Released v0.35.1 |
| 58 | P0 | Evaluation before optimization | [master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) | Released v0.36.0; comparative host measurement follow-up |
| 59 | P0/P1 | Context and workspace truth | [master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) | Released v0.36.0; live context contracts verified |
| 60 | P0/P1 | Verification truth and continuation | [master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) | Released v0.36.0; source/SDK and representative live verification checked |
| 61 | P1 (P0 gate) | Reproduction-driven safety/reliability and operator evidence | [master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) | Released v0.36.0; operator live image/reconnection checks verified |
| 62 | P0 | Public installation, onboarding and support | [master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) | Released v0.36.0; independent onboarding follow-up |
| 63 | P0 | Release qualification and adoption gate | [master plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) | Released stable v0.36.0; independent adoption follow-up |
| 64 | P0 | Safety-layer and hook management maintenance | [plan](../superpowers/plans/2026-12-08-safety-hooks-maintenance.md) | Released stable v0.36.1 (GitHub Latest since 2026-12-09); local, hosted, provenance, global install and live Windows qualification passed; temporary rollback artifacts cleaned |
| 65 | P0 | Access profile contract, local selection and compatibility | [v0.37.0 plan](../superpowers/plans/2026-12-10-access-modes-v0370.md#plan-65-p0-profile-contract-migration-and-operator-ux) | v0.37.0 launch-only qualified; v0.37.1 local preference/status-page increment passed Windows release:check and migration; GUI-first local project editor and ordinary settings UX implemented; Windows browser/relaunch and final cumulative release:check/migration passed; hosted and live/release gates pending |
| 66 | P0 | Native filesystem scope and workspace resource ceilings | [v0.37.0 plan](../superpowers/plans/2026-12-10-access-modes-v0370.md#plan-66-p0-native-filesystem-scope-and-policy-limits) | Supported native scope implemented and exercised; resource ceilings and worker continuity verified locally; hosted qualification pending |
| 67 | P0 | Advisory execution and risk-based authorization | [v0.37.0 plan](../superpowers/plans/2026-12-10-access-modes-v0370.md#plan-67-p0-advisory-execution-and-risk-based-authorization) | Supported bounded advisories and execution continuity verified over stdio/HTTP; independent elevated authority deferred, actual host presentation pending |
| 68 | P0 | Integration, documentation and release qualification | [v0.37.0 plan](../superpowers/plans/2026-12-10-access-modes-v0370.md#plan-68-p0-integration-documentation-and-release-qualification) | Supported scope local/hosted CI and signed prerelease artifact verification passed; global install, operator startup, live connector and stable promotion pending |

Plan 48 supersedes deadline-specific Plans 22/23/26/28; jobs and batches from 24/25/27 remain supported. For future direction see [Architecture roadmap](ARCHITECTURE_ROADMAP.md).
