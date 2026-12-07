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

Focused Windows guarded-edit benchmark (30 measurements per version/size, alternating runs): 4 KiB median 3.46 -> 4.52 ms, p95 4.19 -> 5.68 ms; 256 KiB median 146.04 -> 137.79 ms, p95 189.72 -> 192.63 ms. These are local synthetic operations, not comprehensive end-to-end performance evidence. External filesystem race analysis and post-user-start live runtime/tunnel verification remain outstanding. Scratch cleanup passed for completed browser, benchmark and consumer/install verification; one aborted initial browser fixture was retained because its ownership receipt was lost. Do not bypass cleanup guards or retry ambiguous operations blindly.

Plans through 57 are delivered, frozen, retired or superseded as recorded in [Plan index](PLAN_INDEX.md). Future work is evidence-led, not automatic feature expansion. See [Architecture roadmap](ARCHITECTURE_ROADMAP.md).

Recover actual Git, release, CI, profile and runtime state before maintenance. Do not treat dated observations as live evidence. Keep transient logs and personal machine details outside public documents. Preserve earlier release evidence in Git history and [CHANGELOG.md](../../CHANGELOG.md).
