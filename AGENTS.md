# CodexPro Full — Agent Instructions

Applies throughout this repository.

## Work

- Read [project memory](docs/agentic/PROJECT_MEMORY.md), [development workflow](docs/agentic/DEVELOPMENT_WORKFLOW.md), [plan index](docs/agentic/PLAN_INDEX.md) and the relevant plan. Confirm the canonical workspace, Git state, concurrent work and runtime ownership before changes.
- Node.js 22+ is mandatory; Node.js 20 and earlier are unsupported for maintained releases. GitHub Latest points to the qualified stable release; never pin it to the historical legacy updater target. Retain engine-strict checks and candidate qualification gates.
- v0.36.1 is the current released engineering baseline, building on v0.36.0 public-adoption qualification. For related maintenance, read the [canonical master plan](docs/superpowers/plans/2026-12-07-public-adoption-baseline.md), qualification specification and implementation evidence. Plans 58–63 are implemented within the tested scope; independent adoption and broader live environment trials are non-blocking follow-up validation. Do not claim unobserved qualification or waive critical safety, compatibility, integrity or authorization gates. Planning documentation is not authorization to publish, replace a runtime or contact external testers.
- For safety and hook maintenance, follow [Plan 64](docs/superpowers/plans/2026-12-08-safety-hooks-maintenance.md). Keep direct-command classification bounded and distinct from OS isolation. Hook configuration edits never grant trust; create, review, enable and revoke locally. Do not expose remote trust mutation or claim arbitrary code containment.
- Complete authorized work end to end. Investigate before editing; reuse existing architecture and dependencies. Never invoke or delegate to Codex CLI.
- Preserve user-owned changes, worktrees, profiles, credentials, preferences and processes. No force-push, history rewrite or unapproved destructive operation.
- Follow the [architecture decisions](docs/agentic/DECISIONS.md), especially local trust, containment, redaction, process identity, bounded execution, recovery and tightening-only policy. Retired features stay retired.
- Use specialist tools and CodeGraph when useful; verify with direct source and runtime evidence. Use Testing Labs for applicable trusted tests/contracts, not as mandatory overhead. Clean only validated task-owned artifacts; never bypass guard denials. Use the existing owned scratch workflow for disposable work; do not leave extra candidate, staging or backup folders unless required for verified rollback, active work or unresolved evidence. Reconcile ownership and exact contents before cleanup.

## Documentation

Keep each document focused on its audience. Concision means removing duplication, not required technical detail: reference and setup guides should include applicable prerequisites, defaults, argument semantics, examples, limitations, and recovery steps backed by current code or official sources. README files are evergreen product overviews: purpose, quick start, essential capabilities and navigation. No release-specific headings, feature introduction versions, widget revisions, pinned release asset URLs or changes solely for version bumps. Getting Started is a task-oriented onboarding and lifecycle guide, not a release announcement or full configuration/API reference. Put CLI flags, defaults and tool contracts in Features; task recipes in Workflows; hook management in the hooks guide; package verification and security boundaries in Security; contributor-only build/release procedures in Contributing or internal records. Group FAQs by topic and link to canonical details rather than duplicating them. Keep English/Chinese counterparts and affected website content aligned. Release history belongs in CHANGELOG.md; never publish private local paths, credentials or runtime data.

## Integration and lifecycle

Apply the verification and release rules in the [development workflow](docs/agentic/DEVELOPMENT_WORKFLOW.md). Documentation-only work requires document/link/diff checks, not a new package version, runtime suite or reinstall. Stage only intended files, inspect for secrets, and verify authorized publication.

Never start or restart a user-owned CodexPro service. Stop only with explicit authorization for the exact owned runtime and operation. Inspect all profiles and ownership before replacement; if stopping is not authorized, defer the installation and finish safe source work. No npm publication without verified authorization.
