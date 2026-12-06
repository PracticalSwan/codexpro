# Security policy

## Scope and reporting

CodexPro Full is a local development bridge for trusted workspaces and authorized users. It is not an OS sandbox, credential proxy, account pool or means of bypassing service limits.

Security fixes target the latest published version until 1.0.0. Report suspected vulnerabilities privately to the repository maintainer via GitHub security reporting where available. Do not include credentials, private files or exploit details in public issues.

## Connection and credentials

- Keep local bearer authentication enabled; use OpenAI Secure MCP Tunnel with the authorized workspace and a restricted runtime key.
- Save the OpenAI key with `codexpro openai-key save` (protected per-user storage), or supply `CONTROL_PLANE_API_KEY` for the session. Never place keys in profiles, commands, screenshots, chat or Git.
- Public/non-loopback HTTP endpoints require authentication. Use a cryptographically random token of at least 24 bytes; failed authentication is rate-limited. A query-token URL is a compatibility option, not a URL to share. Use header authentication or OAuth for shared production integrations.
- Use protected token files for alternative tunnels. Keep the host's CSP and authorization controls enabled.
- CodexPro verifies the pinned Cloudflare binary against its checksum when installing it. See [HTTP transport setup](DOMAIN_SETUP.md).

## Workspace and execution boundaries

Allowed roots, canonical path containment, workspace policy and tool permissions constrain the exposed MCP operations. Sensitive paths (including `.env`, `.git`, dependency/build/cache directories) and symlink escapes are blocked by default. Explicit dependency inspection is a narrow, read-only exception; it does not grant unrestricted dependency-tree access.

Workspace policy can only tighten server/profile permissions. File import accepts supported ChatGPT attachment references rather than arbitrary download URLs. Codex transcript access is opt-in.

Safe Bash limits commands but trusted scripts can still execute code. Full Bash runs with the host user's authority and blocks selected direct destructive shell/Git operations as accident prevention. It cannot constrain all subprocesses or arbitrary programs. Handoff/Pro modes restrict writes to bounded handoff artifacts; disable Bash entirely for untrusted repositories. Never circumvent a guard by changing tools or wrapping a blocked command. Keep roots narrow and use only trusted scripts and repositories.

Optional Docker execution uses a selected local image, one scoped workspace mount, sanitized environment and bounded resources, without network access, privileged mounts or image pulls; unavailable isolation fails closed rather than falling back to host execution. Goals remain host-only. See [advanced workflows](docs/usage-workflows.md).

## Changes, recovery and publication

- Use SHA-256 preconditions and guarded change sets to avoid overwriting concurrent edits. Review receipts and checkpoints before retrying an ambiguous mutation.
- Owned scratch artifacts are scoped to recorded task ownership and verified containment. Receipt ownership is scoped to the live runtime. Preview before cleanup; cleanup cannot guarantee protection against every concurrent filesystem race or I/O failure. Do not substitute arbitrary paths or deletion commands.
- Stage only intended files. Git publication is separately gated; no automatic push is implied by a commit or Goal projection.
- Trusted hooks require an explicit fingerprint match. Local handoff execution and remote-side-effect controls do not constitute a sandbox.
- Process operations are ownership-checked and bounded by their own timeout/output limits. Reconcile interrupted operations before retrying external side effects.

See [workspace policy](docs/workspace-policy.md), [checkpoints](docs/checkpoints.md), [hooks](docs/hooks.md) and [Goals](docs/goals.md).

## Data handling

Secret detection is heuristic. It rejects newly introduced or duplicated detected secrets while allowing unchanged legacy findings to remain visible for review. Redaction is not a guarantee that arbitrary command output is safe to share.

Diagnostics and activity records are bounded and sanitized; the activity ledger is not a raw transcript archive. Absolute diagnostic paths require explicit opt-in (`CODEXPRO_EXPOSE_ABSOLUTE_PATHS=1`) where supported. Review output before sharing it.

Local-service probing is opt-in, bounded, loopback-only HTTP GET/HEAD on ports 1024–65535, without credentials, custom headers, proxies or redirects. Service ownership is not inferred. A GET may still have application-side effects.

## Recommended configuration

Grant only the modes and roots the task requires. Disable shell or writes for inspection-only use, leave Git push and unrestricted environment inheritance off unless needed, and review all externally visible changes before publication.
