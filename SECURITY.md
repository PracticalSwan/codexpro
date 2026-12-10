# Security policy

## Scope and reporting

CodexPro Full is a local development bridge for trusted workspaces and authorized users. It is not an OS sandbox, credential proxy, account pool or means of bypassing service limits.

Security fixes target the maintained release line until 1.0.0. Use the [latest stable release](https://github.com/PracticalSwan/codexpro/releases/latest) with Node.js 22 or newer. For upgrades from older installations, follow [Node.js migration](GETTING_STARTED.md#nodejs-compatibility-migration).

Report suspected vulnerabilities privately through GitHub private vulnerability reporting where enabled. Otherwise, request a private reporting channel without exposing the vulnerability. Do not include credentials, private files or exploit details in public issues.

## Verify release packages

Download the matching archive and `.sha256` sidecar from the release page. Compare the sidecar digest with the archive digest before installing. Replace `VERSION` in the examples with the actual release version. On Windows PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\codexpro-full-VERSION.tgz
Get-Content -LiteralPath .\codexpro-full-VERSION.tgz.sha256
```

On Linux use `sha256sum codexpro-full-VERSION.tgz`; on macOS use `shasum -a 256 codexpro-full-VERSION.tgz`. Do not install if the digests differ. After matching them, run `npm install -g --engine-strict=true --force=false ./codexpro-full-VERSION.tgz`.

For independent provenance verification, if GitHub CLI is available, run the following against the downloaded archive. Replace VERSION and RELEASE_COMMIT with the actual release tag version and exact verified source revision:

    gh attestation verify codexpro-full-VERSION.tgz --repo PracticalSwan/codexpro --signer-workflow PracticalSwan/codexpro/.github/workflows/release.yml --source-ref refs/tags/vVERSION --source-digest RELEASE_COMMIT --deny-self-hosted-runners

The startup updater verifies the checksum, not the signed attestation. The optional manual verification above establishes artifact provenance, not absence of defects.

The current stable release is identified by [GitHub Latest](https://github.com/PracticalSwan/codexpro/releases/latest). Installation instructions are in [Getting started](GETTING_STARTED.md#1-install).

## Connection and credentials

- Keep local bearer authentication enabled; use OpenAI Secure MCP Tunnel with the authorized workspace and a restricted runtime key.
- Save the OpenAI key with `codexpro openai-key save` (protected per-user storage), or supply `CONTROL_PLANE_API_KEY` for the session. Never place keys in profiles, commands, screenshots, chat or Git.
- Public/non-loopback HTTP endpoints require authentication. Use a cryptographically random token of at least 24 bytes; failed authentication is rate-limited. A query-token URL is a compatibility option, not a URL to share. Use header authentication or OAuth for shared production integrations.
- Prefer `CODEXPRO_MCP_ALLOW_QUERY_TOKEN=0` when the MCP client supports bearer headers. Legacy query tokens remain enabled by default for existing clients. The setting applies only to MCP; setup/status/admin URL authentication is unchanged.
- MCP rejects untrusted supplied Origins before processing requests. Loopback HTTP origins on the listener port are trusted; add exact trusted browser origins using `CODEXPRO_MCP_ALLOWED_ORIGINS`. Clients without an Origin header still require the configured authentication. Origin validation is not authorization.
- Explicitly tokenless loopback HTTP rejects Host values outside the local listener's loopback names and port, even without Origin. Do not expose tokenless HTTP through a proxy or tunnel.
- Use protected token files for alternative tunnels. Keep the host's CSP and authorization controls enabled.
- CodexPro verifies the pinned Cloudflare binary against its checksum when installing it. See [HTTP transport setup](DOMAIN_SETUP.md).

### Threat model and layers

| Boundary | Protection | Residual risk |
| --- | --- | --- |
| Remote connection | OpenAI tunnel identity/association or HTTPS fallback plus local bearer token | An authorized client still has the granted MCP capabilities |
| Local listener | Loopback by default; authenticated MCP and admin routes | Local software running with equivalent OS authority can access local state |
| Workspace | Canonical roots, blocked paths, policy and guarded mutations | Full host Bash is not confined to those paths by an OS sandbox |
| Credentials | Protected local storage, bounded redaction, secret-like write scanning | Project-specific secrets and encoded values may not be recognized |
| Publication | Explicit Git gates and expected state | Authorized project scripts or external agents can have independent side effects |

Keep all layers enabled. The [MCP transport security guidance](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) explains why HTTP endpoints need authentication and carefully scoped networking; CodexPro's bearer token is a local application-level access control, not a general OAuth authorization service.

## Workspace and execution boundaries

Allowed roots, canonical path containment, workspace policy and tool permissions constrain the exposed MCP operations. Sensitive paths (including `.env`, `.git`, dependency/build/cache directories) and symlink escapes are blocked by default. Explicit dependency inspection is a narrow, read-only exception in legacy profiles. The v0.37.0 locally selected Full profile permits ordinary in-root generated/dependency files. Unrestricted additionally allows explicit operator-authorized host-directory scopes and selection of descendants; it does not automatically grant host-wide authority, inherit saved roots, allow tokenless HTTP, or persist elevated authority. Both retain canonical, protected-state, hardlink, policy and resource-ceiling checks and use guarded per-file search before content reads. Nested selection cannot discard protected ancestors or a governing policy. Neither profile is an OS sandbox or an authorization grant for destructive operations.

v0.37.1 adds an explicitly reviewed local per-workspace access preference and separately recorded Unrestricted host scopes. Manual relaunches restore that preference; one-off flags do not rewrite it. Shared HTTP Settings preserves the local selection but cannot change the profile, project roots or host scopes. Copying settings does not transfer expanded scope or Full Bash from an explicitly reviewed access profile to another workspace; destination Bash and project choices are retained in that case. The local project editor is created by the interactive launcher, binds a separate ephemeral loopback port, uses an independently generated session credential and requires canonical directory review with stale-revision and identity checks. Neither that local session nor terminal confirmation is an OS isolation boundary or proof of independent human authorization against arbitrary same-user execution. Restricted Windows subprocesses retain only explicitly named validated OS installation and temporary-directory variables; arbitrary parent variables remain filtered unless the operator enables environment inheritance. Protected state, resource ceilings, policy rules, authentication and existing consequential-operation gates remain active. Native Windows long-command delivery uses an internal fixed bootstrap: the original source passes the same static inspection before launch, and the complete NUL-terminated UTF-8 frame must match its expected byte length before evaluation. The 100,000 UTF-16 source limit remains; this is transport compatibility, not a new authorization mechanism or OS sandbox. Cooperating Settings writers use exclusive per-file locks, expected-snapshot checks and atomic JSON replacement. Older runtimes and arbitrary external writers do not participate in those locks; crash-retained locks are not automatically stolen. Snapshot reads and atomic replacement retry transient Windows sharing failures for up to five seconds per retry operation. Writes revalidate lock ownership, target snapshots and owned temporary-file identities at the applicable retry boundaries. The short-lived local operator credential can survive a refresh of its browser tab through session storage; it is removed from the address bar, cleared on authentication failure, never written to persistent browser storage, and invalidated when the listener closes or expires.

Workspace policy can only tighten server/profile permissions. File import accepts supported ChatGPT attachment references rather than arbitrary download URLs. Codex transcript access is opt-in.

Safe Bash limits commands but trusted scripts can still execute code. Full Bash runs with the host user's authority and blocks selected direct destructive shell/Git operations as accident prevention. The guard recognizes static quoting, wrappers, nested shell invocations, substitutions, selected destructive Git/storage/synchronization operations and direct PowerShell variable/file deletion forms, with bounded inspection and conservative rejection of selected opaque forms. It cannot constrain all subprocesses or arbitrary programs. This lightweight guard is not a complete shell parser, OS sandbox, or defense against malicious same-user code; shell aliases, dynamic execution and unsupported grammar are not exhaustively modeled. Handoff/Pro modes restrict writes to bounded handoff artifacts; disable Bash entirely for untrusted repositories. Never circumvent a guard by changing tools or wrapping a blocked command. Keep roots narrow and use only trusted scripts and repositories.

Optional Docker execution uses a selected local image, one scoped workspace mount, sanitized environment and bounded resources, without network access, privileged mounts or image pulls; unavailable isolation fails closed rather than falling back to host execution. Goals remain host-only. v0.37.0 refuses detached Goal/verification-job start and resume under Docker selection rather than silently falling back to the host. See [advanced workflows](docs/usage-workflows.md).

## Changes, recovery and publication

- Use SHA-256 preconditions and guarded change sets to avoid overwriting concurrent edits. Guarded reads preserve exact native file identities in hook, trust, settings and instruction reads, and rechecks bounded read metadata before accepting content. Review receipts and checkpoints before retrying an ambiguous mutation.
- Guarded writes through hardlinks require a bounded proof that every alias is an allowed regular file in the same canonical directory; otherwise they fail closed. Ordinary edits preserve verified sibling hardlink identity and serialize on the shared inode. Change sets require single-link targets. These checks do not constitute a sandbox or eliminate external filesystem races.
- New-file publication uses exclusive same-directory staging and a no-clobber hardlink operation; an externally created destination is preserved. Filesystems that cannot provide this operation fail closed instead of falling back to overwrite rename. Arbitrary same-user races remain outside the sandbox-free guarantees.

- Owned scratch artifacts are scoped to recorded task ownership and verified containment. Receipt ownership is scoped to the live runtime. Preview before cleanup; cleanup cannot guarantee protection against every concurrent filesystem race or I/O failure. Do not substitute arbitrary paths or deletion commands.
- Stage only intended files. Git publication is separately gated; no automatic push is implied by a commit or Goal projection.
- Trusted hooks require an explicit configuration fingerprint match outside the workspace, not trust in referenced script bytes. Local management commands and Settings shortcuts do not automatically trust newly created or edited hooks. Review referenced code and grant trust only locally. Local handoff execution and remote-side-effect controls do not constitute a sandbox.
- Process operations are ownership-checked and bounded by their own timeout/output limits. Reconcile interrupted operations before retrying external side effects.

See [workspace policy](docs/workspace-policy.md), [checkpoints](docs/checkpoints.md), [hooks](docs/hooks.md) and [Goals](docs/goals.md).

## Data handling

Secret detection is heuristic. It rejects newly introduced or duplicated detected secrets while allowing unchanged legacy findings to remain visible for review. Redaction is not a guarantee that arbitrary command output is safe to share.

Diagnostics and activity records are bounded and sanitized; the activity ledger is not a raw transcript archive. Absolute diagnostic paths require explicit opt-in (`CODEXPRO_EXPOSE_ABSOLUTE_PATHS=1`) where supported. Review output before sharing it.

Local-service probing is opt-in, bounded, loopback-only HTTP GET/HEAD on ports 1024–65535, without credentials, custom headers, proxies or redirects. Service ownership is not inferred. A GET may still have application-side effects.

### Credential or connection exposure

If a runtime key or HTTP token is exposed, stop relying on the exposed credential, revoke/rotate it through the issuing service or local configuration, update the affected profile/file privately, and reconnect deliberately. Inspect the actual running runtime: editing saved settings does not rotate the credential of an already-running instance. Investigate activity and Git history when relevant, but do not publish raw logs or assume heuristic redaction makes them safe. A tunnel ID alone is an identifier, not the runtime secret.

Local admin and MCP traffic can share the same authenticated listener. Do not publish token-bearing status or setup URLs. Authentication failures and admin saves use bounded rate-limit windows. Admin updates require JSON and validate supplied Origins; local control pages use per-response CSP nonces. These are defense-in-depth measures, not substitutes for restricted access.

## Recommended configuration

Grant only the modes and roots the task requires. Disable shell or writes for inspection-only use, leave Git push and unrestricted environment inheritance off unless needed, and review all externally visible changes before publication.
