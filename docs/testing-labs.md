# Testing Labs

Available in the 0.35.0 development candidate. Both labs require Full tool mode for MCP. Use `codexpro labs` for the equivalent local commands. Local CLI invocations honor saved mode settings and workspace policy, do not start a tunnel, and do not change profiles.

## When agents should use the labs

After ordinary checks pass, discover eligible Counterfactual Test Lab checks for substantial correctness-critical changes, regression fixes, or uncertain test strength. Use one to four meaningful source replacements only with trusted dependency-ready tests; skip trivial/docs-only tasks and unavailable compatible checks. Use the Offline Contract Lab for API-client, structured AI response, validation and retry/error-handling changes when a supported local schema exists. Run actual assertions with generated scenarios. The MCP server and tool descriptions recommend these routes; tool selection remains client-dependent, not guaranteed.

## Counterfactual Test Lab

A normal test pass shows the observed behavior passes selected checks. A controlled replacement can reveal whether those checks would notice a regression.

1. Open the Git repository root and call `challenge_tests` with no arguments to discover eligible test check IDs.
2. Choose one existing test check. Select a small source expression and a meaningful alternative. Do not mutate tests, fixtures or build/configuration files.
3. Provide one to four replacements and explicit consent:

```json
{
  "check_id": "check_ID_FROM_DISCOVERY",
  "confirm": true,
  "mutations": [
    {"path": "src/logic.js", "old_text": "n >= 2", "new_text": "n > 2"}
  ],
  "timeout_ms": 10000
}
```

CLI: store the mutations array in a workspace-relative UTF-8 JSON file.

```powershell
codexpro labs challenge --root .
codexpro labs challenge --check-id check_ID_FROM_DISCOVERY --mutations-file mutations.json --confirm --json
```

### Results

| Status | Meaning |
|---|---|
| detected | Recognized comparable test execution reported an assertion failure |
| survived | Comparable tests passed despite the replacement; inspect for an equivalent mutation or a coverage gap |
| invalid | Invalid replacement, syntax error, missing dependency or unsupported execution |
| inconclusive | Timeouts, truncated output, unrecognized test evidence or non-comparable outcomes |
| not_run | Passing, recognized baseline was not established |

The test lab requires workspace-write and host Bash access, a Git repository root, and an explicit `confirm`. It discovers existing test commands, copies guarded tracked/non-ignored source into a bounded disposable snapshot, and runs the baseline and each variant in separate fresh copies. A snapshot digest and source-identity evidence accompany results. Inventory respects Git ignore rules, includes tracked ignored files, and never follows junctions or symbolic links. Omitted paths or missing Git HEAD prevent a claim of complete source identity. The traversal is limited to 20,000 entries and 20 seconds; use a smaller repository if exceeded. Paths denied by policy, links, blocked files, generated dependencies, and known secret-like content are excluded; missing or excluded mutation targets fail. Limits: 4,000 candidate files, up to 64 MB total copied bytes and the effective read/write limits per file; maximum four variants, per-run timeout 1–30 seconds. Temporary copies are removed on completion or failure.

Dependencies are **not** installed, copied from `node_modules` or virtual environments, or linked back to the project. Use tests runnable with the available host toolchain (for example Node's built-in test runner or an available Python test runner). A baseline requiring unavailable dependencies or producing only informal pass messages without recognized test counts is inconclusive. For dependency-heavy projects with an existing mutation-testing engine such as Stryker or Mutmut, prefer that project's established runner when appropriate. The lab is intentionally not a universal mutation engine, durable job, or security sandbox. Only run trusted project tests; host test code may have its own external side effects, and isolated source copies do not isolate the OS.

## Offline Contract Lab

Generate synthetic fixtures without a provider API key, network requests, persistent mock server, or file writes.

```json
{"path":"contracts/feedback.schema.json","seed":42}
```

For OpenAPI 3.1 JSON, select an exact operation and JSON response:

```json
{
  "path": "openapi.json",
  "operation": {"path":"/feedback","method":"post","status":"200"},
  "seed":42
}
```

CLI:

```powershell
codexpro labs contract --path contracts/feedback.schema.json --seed 42
codexpro labs contract --path openapi.json --operation-path /feedback --method post --status 200
```

Use the returned `scenarios` array as test data for your existing mocks or test runner. It includes sample, minimum and maximum valid fixtures for the supported schema subset, empty and malformed raw bodies, and synthetic 429/503 responses. The seed and schema SHA-256 make generation reproducible. The error cases are not assertions about actual provider responses or model quality.

### Supported contracts

UTF-8 JSON files (max 64 KiB and effective workspace read limit). Supported JSON Schema dialects: draft-07 and 2020-12, with an intentionally strict subset:

- Explicit object, array, string, integer, number, boolean, null types; object properties/required/boolean additionalProperties, array items/minItems/maxItems, string minLength/maxLength, inclusive numeric minimum/maximum.
- Bounded scalar enum or const (optional matching scalar type); ordinary descriptive annotations are ignored. Samples do not reuse default/example values.
- Bounded document-local `#/...` JSON pointers, including definitions and OpenAPI components. Remote or cyclic references, conditional/composition keywords, pattern/format constraints, external YAML, and unsupported dialects are rejected rather than approximated.

Maximum schema depth 4, 16 object properties, 8 array elements, string length 128, 256 generated nodes per case and 16 KB manifest. Enum/const values must be synthetic; detected private or credential-like strings are refused. For OpenAPI, only explicit body-capable 2xx `application/json` responses are supported. These constraints make generation predictable; the lab does not claim full JSON Schema validation or real service conformance.
