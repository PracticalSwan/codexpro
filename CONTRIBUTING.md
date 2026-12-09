# Contributing

Keep changes scoped to the CodexPro Full fork. Preserve CLI/protocol compatibility unless a breaking change is explicitly agreed. Report vulnerabilities through [Security](SECURITY.md).

## Development

Node.js 22 or newer is required; use a maintained LTS version (patched Node.js 24 LTS recommended). Node.js 20 is used only in an isolated legacy-migration regression, not for development or supported operation. Confirm the intended Node/npm environment before installing dependencies.

```bash
npm ci
npm run build
npm run smoke
```

For isolated local connector testing:

```bash
npm run connect:local -- --root /path/to/test/repo
```

Use a disposable test workspace, not a live user-owned runtime. See [development workflow](https://github.com/PracticalSwan/codexpro/blob/main/docs/agentic/DEVELOPMENT_WORKFLOW.md) for risk-specific checks.

## Build from source

To install a local development build instead of a published release:

```bash
git clone https://github.com/PracticalSwan/codexpro.git
cd codexpro
npm ci
npm run build
npm pack
```

Stop the intended running instance before replacing its installation. Install the printed tarball filename using `npm install -g --engine-strict=true --force=false ./codexpro-full-VERSION.tgz` (replace `VERSION`), check `codexpro --version`, and start manually. Use a disposable workspace for experiments.

## Pull requests

- Explain the problem, change and verification evidence.
- Add focused regressions for behavior changes; describe security and compatibility implications.
- Exclude secrets, private paths, runtime data and unrelated changes.
- Documentation-only changes need link, command and diff checks rather than runtime suites. Release-workflow changes require focused regression and CI checks. Publish qualification pre-releases without setting Latest; promote the exact verified artifact to Latest only after the authorized live gates pass.

## Documentation

Use the README for purpose and navigation, Getting Started for onboarding and lifecycle, Features for tools/configuration/limits, Workflows for task recipes, FAQ for common questions and Security for package verification and trust boundaries. Keep specialist details in their dedicated guides. Put release history in CHANGELOG.md and qualification evidence in maintainer records. Keep README files evergreen and align English/Chinese counterparts and the website. Keep internal plans and maintenance procedures out of public usage guides. Use [Diátaxis](https://diataxis.fr/) to separate how-to guidance from reference and explanation. Check commands against the current CLI, tool arguments against registered MCP schemas, and defaults against configuration code. Document non-default gates and failure behavior rather than treating a capability list as a complete reference.
