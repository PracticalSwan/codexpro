# Public launch checklist

Use for release and connector launch readiness, not routine documentation edits.

## Package

- [ ] Complete the [release workflow](https://github.com/PracticalSwan/codexpro/blob/main/docs/agentic/DEVELOPMENT_WORKFLOW.md#full-release-workflow).
- [ ] Verify the public archive, checksum, isolated installation and CLI entrypoints.
- [ ] Exclude credentials, profiles, private URLs, runtime state and unrelated artifacts.
- [ ] Confirm installation instructions and English/Chinese documentation match the release. Do not claim npm publication unless independently verified.

## Connector

- [ ] Test a fresh OpenAI Tunnel connection with CSP enabled, then sustained connection and recovery.
- [ ] Verify each advertised HTTP fallback and local-only mode separately.
- [ ] Refresh actions after schema/widget metadata changes; verify actual rendering.
- [ ] Test read/search, authorized edits, blocked paths/commands, verification and representative failures in a disposable fixture.
- [ ] Verify cross-call process/event continuity, bounded Git output and Goal fingerprint rejection when those surfaces change.
- [ ] Confirm keys are absent from profiles, argv, logs and screenshots; default Safe Bash and scoped roots remain intact.

## Onboarding

- [ ] From a clean installation, verify setup saves the non-secret tunnel ID and client path; the runtime key stays separate.
- [ ] Verify launch instructions show workspace, mode, connection strategy and how to stop. OpenAI mode must not claim a public Server URL.
- [ ] Verify manual startup from the saved project.
- [ ] Confirm public site navigation and links.

Do not describe CodexPro as an approved public ChatGPT app unless the applicable app review has actually succeeded.
