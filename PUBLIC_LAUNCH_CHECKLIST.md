# Public launch checklist

Use for release and connector launch readiness, not routine documentation edits.

## Package

- [x] Complete the [release workflow](https://github.com/PracticalSwan/codexpro/blob/main/docs/agentic/DEVELOPMENT_WORKFLOW.md#full-release-workflow).
- [x] Verify the public archive, checksum, isolated installation and CLI entrypoints.
- [x] Exclude credentials, profiles, private URLs, runtime state and unrelated artifacts.
- [ ] Confirm installation instructions and English/Chinese documentation match the release. Do not claim npm publication unless independently verified.

## Connector

- [ ] Test a fresh OpenAI Tunnel connection with CSP enabled, then sustained connection and recovery.
- [ ] Verify each advertised HTTP fallback and local-only mode separately.
- [x] Refresh actions after schema/widget metadata changes; verify actual rendering in the observed Full Tunnel.
- [x] Test read/search, authorized edits, blocked paths/commands, verification and representative failures in a disposable fixture.
- [ ] Verify cross-call process/event continuity, bounded Git output and Goal fingerprint rejection when those surfaces change.
- [ ] Confirm keys are absent from profiles, argv, logs and screenshots; default Safe Bash and scoped roots remain intact.

## Onboarding

- [ ] From a clean installation, verify setup saves the non-secret tunnel ID and client path; the runtime key stays separate.
- [ ] Verify launch instructions show workspace, mode, connection strategy and how to stop. OpenAI mode must not claim a public Server URL.
- [x] Verify manual startup from the saved project.
- [ ] Confirm public site navigation and links.

Do not describe CodexPro as an approved public ChatGPT app unless the applicable app review has actually succeeded.

## v0.36.0 public preview release — engineering qualification passed

Follow the [master plan](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/plans/2026-12-07-public-adoption-baseline.md) and [qualification specification](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/specs/2026-12-07-public-adoption-qualification.md). Check each applicable gate against the exact candidate; retain evidence and explain unverified paths. Release authorization remains separate. See [implementation evidence](https://github.com/PracticalSwan/codexpro/blob/main/docs/superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md) for completed source/SDK checks and outstanding live gates. The versioned candidate is not a recommended public baseline until qualified.

- [x] Reconcile the released, installed and running baseline, effective permissions, expected tools and concurrent work before implementation.
- [ ] Capture reproducible small/large workspace and workflow baseline/candidate measurements; report medians, tail latency, output bytes, scenario correctness, environment and limitations. No reduction in required evidence, containment or authorization checks.
- [x] Verify context coverage, identity, truncation, optional-provider fallback, no-check/stale/partial verification truth, snapshot continuity and lost-response recovery in the released regression suite and observed live workflow; preserve existing tool and consumer compatibility.
- [x] Reproduce and address justified transport-capacity and concurrent-write risks; run affected safety regressions and preserve blocked paths, process ownership and exact mutation boundaries.
- [x] Plan 61(e): verify accurate HTTP rejection reasons, active-request protection, session expiry/capacity/disconnect and supported reinitialization; verify the actual connector and distinguish incident hypotheses from reproduced causes. Exact package isolated lifecycle passed; actual refreshed connector healthy with intermittent missing-session/transport rejections still observed.
- [x] Plan 61(d): investigate the reported failure-image denial and fix confirmed CodexPro delivery faults. Verify actual native image visibility of authorized recognizable failure screenshots in eligible ChatGPT Full Tunnel, not metadata alone; preserve legitimate access denials and bounded image limits. Unresolved authorized image delivery failure blocks public adoption qualification.
- [x] Protect pre-engine-check v0.35.3 updaters from the Node22-only release: preserve the compatible legacy latest endpoint, verify non-latest publication before and after release, and test actual Node20 migration refusal in isolation. Node20 remains unsupported for new installations.
- [ ] Qualify maintained Node LTS versions and clean package install on Windows x64, Linux x64, Intel macOS and Apple Silicon macOS. Record actual OS/arch, runtime, shell, Git and optional-provider evidence, not CI alone.
- [ ] Independently follow the documented first-use sequence with narrow allowed roots, safe default modes, credential separation and explicit authority for a bounded edit/check; verify the live ChatGPT connection on eligible supported accounts and each advertised fallback.
- [x] Verify controlled failures, troubleshooting, port/runtime conflicts, update opt-out and integrity, manual lifecycle, uninstall/reinstall, and preservation of profiles, preferences, trust and credentials within the tested operator/isolated Windows and CI scope.
- [ ] Review accurate prerequisites, eligibility, known limitations, English/Chinese docs, site navigation, privacy, support/issue templates and no-secret reporting instructions.
- [ ] Record independent human onboarding outcomes (target 3–5 eligible testers if available), consent and assistance level without private data. If independent validation is unavailable, use only the qualified preview label; do not claim independent readiness.
- [x] Verify exact-candidate cross-platform CI, Pages, release workflow, checksum, signed provenance, isolated public-URL install and CLI/build identity under separately authorized publication.
- [ ] Resolve critical correctness, security and compatibility failures before readiness; clearly distinguish untested/unavailable paths, provisional preview and independently qualified public recommendation.

**2026-12-07 UTC checkpoint:** [v0.36.0](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.0) is an attested non-latest qualification pre-release. CI and isolated package-install tests passed on all four matrix platforms; the Windows operator installation passed, including guarded stop, package-file equality and protected-state preservation. At that installation checkpoint the runtime was left stopped pending manual launch. The broader platform/first-use/lifecycle and independent onboarding boxes remain open because automated package checks are not equivalent to human onboarding or an actual refreshed ChatGPT connection. Do not promote the preview or change the legacy latest endpoint based on package checks alone.

**Post-start checkpoint (2026-12-07 UTC):** The operator manually started and refreshed the released v0.36.0 Full Tunnel on Windows. Live discovery, 97/97 tools, self-test, both native image cases, compact context equivalence, bounded create/edit/check/rollback and receipt recovery passed. Actual missing-session rejection counts stabilized after refresh; connection remained healthy, without new dispatch/auth/transport failures during the observed calls. See the implementation evidence for scope and residual limitations. The original incident cause was not established. Independent onboarding, broader environment/lifecycle and end-to-end host timing gates are not satisfied by this operator trial; keep the qualification pre-release and legacy latest pin.

**Final public preview disposition (2026-12-07 UTC):** Exact signed artifact and four-platform package CI remain verified. Additional Windows Node24 isolated install/rollback/upgrade/uninstall/reinstall and exact-package HTTP lifecycle passed. Bounded live timing showed equivalent evidence and no general compact-format speed advantage; later diagnostics still recorded intermittent missing-session and transport interruption responses while the connector recovered. The engineering release is a qualified public preview, not a generally recommended stable baseline. Independent tester count: zero. Other real-world platform setups and live alternative providers remain unqualified. Private vulnerability reporting is not enabled; public issue templates warn against sensitive disclosures. See the implementation evidence for scope and remaining gates.
