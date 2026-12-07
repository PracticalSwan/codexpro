# Project memory

## Identity

- CodexPro Full: independent fork of `rebel0789/codexpro`.
- Canonical repository: `PracticalSwan/codexpro`, branch `main`.
- Package: `codexpro-full`; executable: `codexpro`.
- Public distribution: [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases).
- Website: [GitHub Pages](https://practicalswan.github.io/codexpro/).

## Last verified release baseline

On 2026-12-07, [v0.35.2](https://github.com/PracticalSwan/codexpro/releases/tag/v0.35.2) was published and verified at `904b170e48ed37256aa940389a504efbf7c5f9b9`.

- Archive SHA-256: `dca4646391db9be281c4be04a8a37249d69604811dd68631a1d8573c32d74b51`.
- [Cross-platform CI](https://github.com/PracticalSwan/codexpro/actions/runs/47789131748), [Release](https://github.com/PracticalSwan/codexpro/actions/runs/47790235792) and [Pages](https://github.com/PracticalSwan/codexpro/actions/runs/47789130423) passed.
- Public archive checksum, isolated installation, all three CLI entrypoints and installed Bash regressions passed. Required public guides are present; internal planning docs are excluded. Do not infer the global installation or live runtime from this record.
- Native ChatGPT activity retention remains host-controlled. Bash returns bounded structured output; no cross-chat transcript store is required.

## Maintenance

### v0.35.3 work in progress (2026-12-07)

Started from clean main at `6ad10c2086457a1f1cb8484c0878e57b8766e836`, with v0.35.2 still installed and running. The live tool surface matched its 97 expected tools. Reproduced and corrected untrusted MCP Origin handling, tokenless Host acceptance, and updater revalidation based only on source revision. Added opt-in header-only MCP authentication without removing legacy query-token compatibility or local status authentication. Added regression coverage; the HTTP, HTTP-state, tunnel, MCP compatibility and updater smoke tests passed, including an isolated real npm replacement. Safety, scratch, operation, checkpoint, policy, code-intelligence and release-guard smoke tests also passed. npm audit reported zero vulnerabilities.

Pinned both repository workflows to verified Action commits, disabled persistent checkout credentials, split release verification from publication, and added archive checksum transfer validation and attestation generation. YAML and static permission/pin checks passed; hosted workflow execution and verification of a published attestation are still pending. No repository settings, release, installed package or live runtime were changed.

2026-12-07 continuation: added canonical target/file identity checks for change-set application and rollback, duplicate-target rejection, Windows path and hardlink guards, ownership-validated archive staging/cleanup, bounded HTTP rate windows, JSON-only profile updates and per-response CSP nonces. Focused regression suites passed. The first full release gate exposed a Windows blocked-path error-message compatibility regression; corrected and reran `npm run release:check && git diff --check` on Windows, exit 0 (4m 55s), including stress, zero npm audit vulnerabilities, package creation and isolated package installation. Clean npm ci and CodeGraph synchronization passed. After explicit publication/install authorization, prepared the 0.35.3 versioned candidate and reran `npm ci && npm run release:check && git diff --check` on Windows: exit 0 (5m 9s), with zero npm audit vulnerabilities and isolated 0.35.3 package verification. Checked 49 local documentation links and aligned both language installation instructions. Public and installed v0.35.2 remain unchanged at this checkpoint. Remaining gates: exact-candidate hosted Windows/Linux/macOS CI and Pages checks, released archive/checksum/attestation and installation verification. The first hosted candidate, `dd20c75dd66606595e89a2adaecdc81251349b5b`, passed Pages but failed the existing hardlink identity regression on Ubuntu and both macOS architectures. Corrected the blanket refusal to preserve verified same-directory aliases under a shared identity lock, with rejection of blocked, unaccounted-for and transactional hardlinks. Added a cross-platform Windows-confirmed sibling-alias concurrency and containment regression; the original POSIX inode/permissions regression remains intact. A real isolated Chromium probe passed CSP execution, credential removal, authenticated diagnostics, Settings navigation, mobile overflow and clean teardown. Representative before/after performance measurements and exhaustive external filesystem-race analysis remain outstanding. Do not tag until the corrected exact candidate passes all hosted gates.

The earlier Actions dispatch HTTP 422 cleared without permission changes. Require successful exact-candidate hosted checks before tagging. Preserve any running user-owned runtime until an explicitly authorized stop; verify installed and active build identities separately.

Plans through 57 are delivered, frozen, retired or superseded as recorded in [Plan index](PLAN_INDEX.md). Future work is evidence-led, not automatic feature expansion. See [Architecture roadmap](ARCHITECTURE_ROADMAP.md).

Recover actual Git, release, CI, profile and runtime state before maintenance. Do not treat dated observations as live evidence. Keep transient logs and personal machine details outside public documents. Preserve earlier release evidence in Git history and [CHANGELOG.md](../../CHANGELOG.md).
