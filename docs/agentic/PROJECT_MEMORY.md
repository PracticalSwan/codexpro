# Project memory

## Identity

- CodexPro Full: independent fork of `rebel0789/codexpro`.
- Canonical repository: `PracticalSwan/codexpro`, branch `main`.
- Package: `codexpro-full`; executable: `codexpro`.
- Public distribution: [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases).
- Website: [GitHub Pages](https://practicalswan.github.io/codexpro/).

## Last verified release baseline

On 2026-12-07, [v0.35.1](https://github.com/PracticalSwan/codexpro/releases/tag/v0.35.1) was verified at `c5a90dabfa0afee9b54fb3ddda760e55abb0c522`.

- Archive SHA-256: `090f70356dadf9f12e5d73f676b5af71fff00b637b4cd88f1a01e1f86ea43fb5`.
- [CI](https://github.com/PracticalSwan/codexpro/actions/runs/47711727751), [Release](https://github.com/PracticalSwan/codexpro/actions/runs/47711995328) and [Pages](https://github.com/PracticalSwan/codexpro/actions/runs/47711726633) passed.
- Isolated package installation and MCP smoke verification passed. The previously installed candidate contained the same runtime source; do not infer present installation from this record.
- Native ChatGPT activity retention remains host-controlled. Bash returns bounded structured output; no cross-chat transcript store is required.

## Maintenance

Pending patch: native Windows Bash length guard, shared WSL invocation, accurate regex fallback guidance and packaged public reference guides. Local release checks passed for the 0.35.2 candidate; release metadata was restored to the available stable version after GitHub rejected CI dispatch (HTTP 422: Actions disabled, despite enabled repository permissions). Do not tag until hosted checks pass for the exact candidate. The running 0.35.1 main build at `00ef6da` passed live Bash boundary tests and isolated WSL execution; inspect actual runtime on resume.

Plans through 57 are delivered, frozen, retired or superseded as recorded in [Plan index](PLAN_INDEX.md). Future work is evidence-led, not automatic feature expansion. See [Architecture roadmap](ARCHITECTURE_ROADMAP.md).

Recover actual Git, release, CI, profile and runtime state before maintenance. Do not treat dated observations as live evidence. Keep transient logs and personal machine details outside public documents. Preserve earlier release evidence in Git history and [CHANGELOG.md](../../CHANGELOG.md).
