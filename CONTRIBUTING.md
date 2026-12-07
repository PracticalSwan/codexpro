# Contributing

Keep changes scoped to the CodexPro Full fork. Preserve CLI/protocol compatibility unless a breaking change is explicitly agreed. Report vulnerabilities through [Security](SECURITY.md).

## Development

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

## Pull requests

- Explain the problem, change and verification evidence.
- Add focused regressions for behavior changes; describe security and compatibility implications.
- Exclude secrets, private paths, runtime data and unrelated changes.
- Documentation-only changes need link, command and diff checks rather than runtime suites.

## Documentation

Use the README for purpose and quick start, Getting Started for installation, Features for capabilities, workflows for task recipes, FAQ for troubleshooting, and Security for trust boundaries. Put release-specific changes in CHANGELOG.md. Keep README files evergreen and align English/Chinese counterparts and the website. Keep internal plans and maintenance procedures out of public usage guides.
