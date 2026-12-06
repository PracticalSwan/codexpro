# Testing Labs Implementation Plan

> **For agentic workers:** Implement and verify the two approved capabilities independently.

**Goal:** Let an AI challenge existing tests and generate deterministic dependency fixtures without modifying the source workspace.

**Architecture:** Two Full-mode MCP operations; a bounded disposable Git snapshot and the existing trusted-check/Bash execution seam for mutation experiments; an offline JSON contract reader and deterministic finite-subset generator for contract cases. No new dependency, scheduler, model, or server.

**Tech Stack:** TypeScript, Node, Git, existing MCP SDK and Zod.

## Global constraints

Preserve workspace policy, PathGuard, inherited-environment restrictions, secret detection, session guard, test output/time limits and source identity. No original-source edits, automatic dependency installations, network calls by the fixture generator, or automatic application of experiments. Host tests execute trusted repository code, not an OS security sandbox.

### Plan 50: Counterfactual Test Lab
- [x] Add a focused MCP test for tool discovery, baseline success, detected and surviving mutations, source preservation, invalid mutations and policy gates.
- [x] Implement `src/challengeTests.ts`: explicit unique source replacements (1–4); one discovered test check; bounded Git inventory; fresh disposable copy for baseline and each variant; baseline failure prevents mutation runs. Reject links, unsafe paths, credential introductions and test/config mutations. Report evidence conservatively; invalid/inconclusive cases are not detections. No dependency install or shared dependency directory. Tests needing unavailable dependencies report an inconclusive baseline.
- [x] Register `challenge_tests` with Full + workspace write + Bash access, connection-test exclusion, workspace policy and explicit execution consent. Run existing test commands only.
- [x] Verify focused smoke, cleanup, and full integration.

### Plan 51: Offline Contract Lab
- [x] Add MCP cases for repeatability, valid bounded JSON fixtures, distinct failure cases, malformed raw JSON, blocked schema path, unsupported schema and OpenAPI operation selection.
- [x] Implement `src/contractLab.ts`: bounded JSON Schema subset and OpenAPI JSON 3.1 response selection; deterministic seed; explicit error on unsupported constraints and remote references; bounded local JSON pointers; return fixture manifest and HTTP scenarios only (no network or file writes).
- [x] Register `simulate_contract` as Full-mode read-only; use guarded workspace-relative contract path.
- [x] Verify focused smoke and full integration.

### Integration
- [x] Improve CLI discovery, README, English/Chinese website and feature/workflow docs, compact AGENTS.md while preserving the detailed development workflow. Update changelog, roadmap, durable memory.
- [x] Run clean dependency install, build, focused and full smoke, stress, audit, package/isolated install verification; review diff. The full local gate passed; the subsequent process-fixture readiness-only correction passed three focused runs.
- Integrate and push verified main; install only after exact-owner stop authorization. Preserve profiles, settings and secrets; no automatic restart.

Scope decisions: first version uses explicit mutations supplied by the caller, not a universal mutation generator or automatic Stryker/Mutmut installation. Snapshot excludes blocked/ignored generated files, has finite inventory limits, and does not share node_modules or virtual environments. The contract lab uses a documented strict subset with bounded local JSON pointers rather than silently accepting unsupported JSON Schema constraints. A candidate may be installed from exact committed source without changing the published stable release.
