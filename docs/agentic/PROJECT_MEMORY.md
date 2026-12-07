# Project memory

## Identity

- CodexPro Full: independent fork of `rebel0789/codexpro`.
- Canonical repository: `PracticalSwan/codexpro`, branch `main`.
- Package: `codexpro-full`; executable: `codexpro`.
- Public distribution: [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases).
- Website: [GitHub Pages](https://practicalswan.github.io/codexpro/).

## Last verified release baseline

On 2026-12-07, [v0.35.3](https://github.com/PracticalSwan/codexpro/releases/tag/v0.35.3) was published as the latest stable GitHub Release and independently verified at `3a7d5c4087f7120a85b6bf92e6e29704a2d7ff7c`.

- Archive: `codexpro-full-0.35.3.tgz`, 2,829,455 bytes; SHA-256 `cdc2dea15f9d45714ccedff25a069baf264bea1c5d08b48136d75b6db463b085`. The downloaded archive, GitHub asset digest and published checksum sidecar agreed.
- [Cross-platform CI](https://github.com/PracticalSwan/codexpro/actions/runs/47816376451) passed on Windows, Ubuntu 24.04, macOS ARM and macOS Intel; [Pages](https://github.com/PracticalSwan/codexpro/actions/runs/47816374326) and independent [Release](https://github.com/PracticalSwan/codexpro/actions/runs/47817299468) passed at the tagged revision.
- Independently verified the GitHub provenance attestation against the exact repository, signer workflow, tag ref and source revision, excluding self-hosted runners. Installed the public URL into an isolated consumer; all three CLI entrypoints returned 0.35.3, release metadata matched and ancestor manifests were unchanged. Both live language pages referenced the correct archive.
- With explicit stop/install approval, inspected 12 saved profiles and the complete six-process owned runtime tree, stopped it using the guarded CLI, verified port release and process exit, installed the checksum-verified artifact in the global npm environment and matched ten critical file hashes to the archive. All three installed entrypoints and release metadata passed; 18 protected profile/hook/trust/secret/preference files were unchanged. The runtime was left stopped. This is dated evidence, not a live-state assertion; the operator must start it manually before live health can be assessed.
- No npm-registry publication was performed. Native ChatGPT activity retention remains host-controlled. Bash returns bounded structured output; no cross-chat transcript store is required.

Previous verified baseline: [v0.35.2](https://github.com/PracticalSwan/codexpro/releases/tag/v0.35.2), revision `904b170e48ed37256aa940389a504efbf7c5f9b9`, archive SHA-256 `dca4646391db9be281c4be04a8a37249d69604811dd68631a1d8573c32d74b51`. Earlier release evidence remains in Git history.

## Maintenance

### v0.35.3 release hardening (2026-12-07)

Implemented MCP Origin and tokenless Host validation, optional header-only MCP auth preserving existing defaults, bounded HTTP rate windows, JSON-only admin profile mutation, CSP nonces, complete updater build-identity revalidation, canonical change-set/file identity checks, duplicate-target rejection, Windows alias guards, owned archive staging/cleanup, and pinned CI Actions with least-privilege verification separated from artifact publication and attestation. No additional MCP tools or package dependencies were introduced.

The first hosted candidate (`dd20c75dd66606595e89a2adaecdc81251349b5b`) exposed a POSIX hardlink-edit regression. The corrected candidate preserves verified same-directory aliases under an inode-based shared lock while rejecting blocked, external, unaccounted-for and transactional hardlinks. Existing compatibility tests were retained and targeted concurrency/containment regressions added. Final local `npm ci && npm run release:check && git diff --check` passed in 5m 20s, with zero npm audit vulnerabilities, stress, pack and isolated consumer checks. CodeGraph synchronized and 49 local documentation links passed. A Chromium probe passed CSP execution, credential-history removal, authenticated diagnostics, Settings navigation and 390px mobile rendering.

Focused Windows guarded-edit benchmark (30 measurements per version/size, alternating runs): 4 KiB median 3.46 -> 4.52 ms, p95 4.19 -> 5.68 ms; 256 KiB median 146.04 -> 137.79 ms, p95 189.72 -> 192.63 ms. These are local synthetic operations, not comprehensive end-to-end performance evidence. External filesystem race analysis remains outstanding; the post-user-start verification is recorded below. Scratch cleanup passed for completed browser, benchmark and consumer/install verification; one aborted initial browser fixture was retained because its ownership receipt was lost. Do not bypass cleanup guards or retry ambiguous operations blindly.

### v0.35.3 post-start verification and v0.36.0 planning (2026-12-07)

After the operator manually refreshed the runtime, live server configuration matched released revision `3a7d5c4087f7120a85b6bf92e6e29704a2d7ff7c`; 97/97 expected tools registered, connection healthy, read-only self-test 15 passed, zero failed, one mutation probe skipped, one optional-provider informational result. Node search fallback operational, CodeGraph current, ripgrep unavailable, LSP disabled. No service restart or configuration change performed by the agent. This completes the post-user-start verification within that scope, not exhaustive live mutation testing.

Plans through 57 remain historical. Plans 58–63 have a source-qualified implementation; measured results, four-platform CI and pending live adoption gates are recorded in [implementation evidence](../superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md). Canonical plans: [v0.36.0 master implementation plan](../superpowers/plans/2026-12-07-public-adoption-baseline.md) and [public adoption qualification specification](../superpowers/specs/2026-12-07-public-adoption-qualification.md). Future explicit implementation requests begin with these documents and fresh baseline reconciliation; use the [Plan index](PLAN_INDEX.md) and [Architecture roadmap](ARCHITECTURE_ROADMAP.md). Do not treat proposed improvements, benchmarks, qualification gates or tester targets as completed. No public-readiness claim until the applicable gates pass.

The current next step is user-controlled manual startup of the installed v0.36.0 qualification pre-release, followed by fresh connector and adoption qualification. Do not start or restart the runtime on the operator’s behalf. Never mark v0.36.0 fully adopted based on CI alone. Recover actual Git, release, CI, profile and runtime state before maintenance. Do not treat dated observations as live evidence. Keep transient logs and personal machine details outside public documents. Preserve earlier release evidence in Git history and [CHANGELOG.md](../../CHANGELOG.md).

### v0.36.0 qualification pre-release and authorized installation (2026-12-07 UTC)

The exact release source is cb4e8e73a3b84c8d5396653e540d0411839f09d6. [v0.36.0](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.0) is a non-latest qualification pre-release, not a recommended public baseline. Archive: codexpro-full-0.36.0.tgz, 2,863,377 bytes; SHA-256 bdfe2bb7702d98aacaa68a4fc559c2a42737ab56d794f2b21ea59eb3a165bd8f. Exact tagged source, independent release workflow, asset digest, sidecar and signed GitHub provenance were verified. The legacy latest endpoint remains v0.35.3; immutable old updaters must not receive the Node22-only package. Local release check passed; [four-platform CI](https://github.com/PracticalSwan/codexpro/actions/runs/47874230167), [Pages](https://github.com/PracticalSwan/codexpro/actions/runs/47874227341) and [Release](https://github.com/PracticalSwan/codexpro/actions/runs/47880384373) passed. Isolated public-URL installation and all three CLI versions passed without changing ancestor manifests.

With explicit operator approval, verified the exact active launcher/server/tunnel tree, stopped it using the guarded CLI and confirmed listener release and process exit. Installed the verified archive globally in the existing Windows x64 Node 22.19.0/npm 10.9.3 environment without changing Node or unrelated global package manifests. All three CLI entrypoints and Windows command shims reported 0.36.0, all 340 packaged file hashes matched the signed archive, and 22 protected state entries (including 12 profiles, credential, trust, hook and preference state) matched before/after, with file ACLs unchanged. Confirmed zero installed CodexPro server/launcher processes; the runtime was deliberately left stopped. Verified rollback archive retained until post-start qualification. No agent restart, npm registry publication, directory submission or independent recruitment. These are dated observations. See [implementation evidence](../superpowers/plans/2026-12-07-public-adoption-implementation-evidence.md) for remaining live gates and measurements.
