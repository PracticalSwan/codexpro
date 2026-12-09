# v0.36.0 implementation checkpoint — 2026-12-07

> Historical evidence. On 2026-12-09 the operator superseded the legacy Latest routing restriction: v0.36.1 is GitHub Latest, Node.js 22+ is mandatory, and engine-aware update refusal and qualification staging remain required. The statements below describe the original qualification and its former release policy, not current instructions. See [development workflow](../../agentic/DEVELOPMENT_WORKFLOW.md#full-release-workflow).

Companion to [master plan](2026-12-07-public-adoption-baseline.md) and [qualification specification](../specs/2026-12-07-public-adoption-qualification.md). This is partial implementation evidence, not a release or public-adoption claim.

## Source and runtime

Local branch v0.36.0-public-adoption, based on abfa8ad68fdd8ea13e3de3910cda5cd7c9c528d3 (origin/main at start). Prior 11 planning changes retained. Installed and running v0.35.3 unchanged. No version bump, commit, push, tag, public release, global installation, runtime restart, npm publication or directory submission. No new MCP tools or dependencies.

## Plan 58: measured initial baseline

Developer-only runner: scripts/workflow-evaluation.mjs. Installed v0.35.3 dist versus working candidate; Windows x64, Node 22.19.0, Git 2.51.0, optional providers disabled. Fresh-cache sample counts 5/2; warm 30/5; read-many 30 each. Fresh cache means new in-process cache, not a cold OS/process.

| Metric (ms except bytes) | 50 baseline | 50 candidate | 5,000 baseline | 5,000 candidate |
|---|---:|---:|---:|---:|
| Fresh median | 278.91 | 230.49 | 5141.61 | 3119.49 |
| Fresh p95 | 307.22 | 259.79 | 6712.29 | 3936.69 |
| Warm median | 286.34 | 239.07 | 3515.73 | 2095.10 |
| Warm p95 | 319.06 | 260.37 | 3571.62 | 2231.87 |
| Read-many median | 1.72 | 1.98 | 1.81 | 0.68 |
| Serialized context bytes | 2572 | 2855 | 2554 | 2836 |

Large warm median decreased 40.4%; serialized context increased ~11%. Not an actual tokenizer or ChatGPT end-to-end benchmark. Sample sizes, OS cache and workload limitations apply. Measurements preceded later HTTP/image/snapshot changes. Broader transport/host latency, provider-enabled scan/subprocess counts, tool-call efficiency and complete workflow rubric remain open. Baseline both fixtures incorrectly reported zero-check success and capped event completeness; candidate reports null and truncated.

## Plans 59–60: implementation and limits

Approximate evidence-byte ceiling from target tokens, explicit mandatory instruction coverage and partial sections, selected source hash revalidation, stronger context/provider/workspace/policy fingerprint, resumable parity, bounded multi-read/search coverage, compiled blocked glob reuse, single NUL-delimited Git inventory respecting configured executable, bounded CodeGraph calls, capped/metadata-only event coverage. Guarded inventory still precedes cache reuse. Legacy envelope retained. Size regression means deduplication remains open; compact contract conditional on measured benefit and actual client compatibility. Whole-envelope budgeting, exact boundary/range semantics, provider-call counts/fallback and wider event race review remain open.

Verification distinguishes passed/failed/not_run/incomplete, detects missing/duplicate results, avoids zero-check success. Partial jobs report incomplete; resumed provenance conservative. Source identity uses configured Git. Task snapshots include server-captured workspace/branch/source/policy and selected guarded file hashes. Legacy/incomplete source unknown; changed file/policy/workspace stale. Restricted-path tests passed. Fresh Git/branch and broader stale/resumed-job/recovery evidence remain open.

## Plan 61: reproduced failures and visual evidence

Installed v0.35.3 capacity=1 fixture admitted second initialization (200) during active call; candidate rejected 503, retained active call, allowed later idle eviction, classified reason codes and reinitialized after real 60s expiry. HTTP smoke now measures normal closure against prior deliberate rejection count. Normal GET stream closure is not a failure. Original 21:04 ICT incident remains unattributed; candidate live recovery, interrupted requests/concurrent initialization qualification remain open.

External creator fixture reproduced overwrite of competing new destination in v0.35.3. Candidate same-directory hardlink publication fails closed on collision, preserves competing content and foreign staging files, validates owned stage and destination identity. No-clobber, safety and operation tests passed on Windows NTFS. Unsupported hardlink filesystems and wider external same-user race analysis remain open; no sandbox guarantee.

Actual refreshed v0.35.3 native connector images visually inspected:
- Synthetic 800x450, 9709 bytes, SHA-256 c9135142a5d2d3ed85b84538c594a127f02d242234eba06d91d754eb5056654c, red square and green circle, marker CP36-VISUAL-7241.
- Authorized representative 1920x991 screenshot, 2383190 bytes, SHA-256 dd268ddb72aeb16c3fbaf2196e58a51b85f735aec83c514131a42981691fddd7, visible environment/obstructing object, using supported size override.

Original denial source and root cause not established. No private image retained. Candidate bounded reads detect changes and basic incomplete format structure; PNG/JPEG/GIF/WebP, size override, missing/blocked/truncated fixtures passed. Corrected malformed legacy PNG test fixture. Stdio smoke native PNG passed. This is not full image decoding proof. Actual v0.36 candidate connector image visibility remains a critical gate.

## Plans 62–63: verification and qualification

Node release policy rechecked 2026-12-07: Node20 EOL, Node22/24 maintained LTS (https://nodejs.org/en/about/previous-releases). Candidate engines, lock root, doctor and Linux CI minimum >=22; recommend patched Node24 LTS. No installed Node change. Existing pinned workflows retained. EN/ZH prerequisites and site, first read-only workflow, image/connection troubleshooting and two privacy-conscious issue templates updated. Working connector proves eligibility only in observed configuration. See https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt for current plan/workspace caveats.

2026-12-07 14:51:31–14:57:45 UTC: npm ci && npm run release:check && git diff --check exit 0, 6m14s. Full smoke (including new no-clobber and expiry), stress, npm audit (0 vulnerabilities), pack dry-run and isolated package installation passed on Windows Node22.19.0. Candidate version metadata intentionally still 0.35.3; pack reported 2850393 bytes and unpacked 5615597 bytes, not a published checksum or signed artifact. Safety preflight 48 files, 0 new issues, 7 unchanged secret-like notices. LF/CRLF notices non-fatal. Task-owned scratch and synthetic image fixture removed after identity/containment validation; historical uncertain artifact untouched.

Remaining: broader requirements identified above; final reviewed exact candidate, full lifecycle/uninstall/provenance/support documentation and links, hosted Windows/Linux/macOS ARM and Intel + Pages, independent 3–5 eligible testers if available and separately authorized, actual candidate ChatGPT connection/recovery/native images after user-controlled startup, signed release checksum/provenance/public URL consumer, protected global installation. Independent validation unavailable in this session; no fabricated tester results. Do not bypass critical gates or describe this as a released or recommended baseline. Preserve stable v0.35.3 and links; no agent restart. Conditional compact format and other optional improvements remain evidence-gated.

## Continuation — migration and policy review (2026-12-07)

Additional local fixes: exact delivered multi-read ranges, bounded related-source excerpts, failed Git-inventory coverage, bounded Git execution, staged/unstaged and branch identity, recovery references, policy-aware event rebaselining, disconnect recovery, and HTTP native PNG delivery. SDK compact result format is explicit opt-in. Legacy responses remain the default. Same synthetic fixture serialized envelopes:

| Tool | Legacy bytes | Compact bytes | Reduction |
|---|---:|---:|---:|
| read_many | 27067 | 13507 | 50.1% |
| search_many | 66852 | 16508 | 75.3% |
| gather_context | 42389 | 14903 | 64.8% |
| prepare_subtask_context | 41948 | 14911 | 64.5% |

Canonical evidence equivalence passed; these are serialized bytes, not actual host tokens or end-to-end latency. HTTP native PNG byte equality and compact read_many passed. Actual candidate ChatGPT client consumption remains unverified. The 15:27:08–15:33:42 UTC local release gate passed (6m34s); subsequent changes invalidate it as exact final-candidate proof.

### Additional operator requirements

- P0 Node20 migration: exact immutable v0.35.3 source (release commit 3a7d5c4087f7120a85b6bf92e6e29704a2d7ff7c) consults GitHub latest and installs with ignore-scripts, without engine-strict. New releases must use latest=false and verify the legacy latest endpoint remains v0.35.3 before and after publication. New updater discovers a bounded stable release list and enforces engine-strict/force=false at dry-run and install. Real isolated incompatible-package refusal preserved installation and left no replacement lock. Exact legacy selector test passed on Node22 with impossible engine fixture; hosted Node20-only migration test exercises actual >=22 boundary. Manual one-time upgrade after moving to maintained Node. Do not promote incompatible releases to GitHub latest while old updaters may reach it. No Node20 production support. Current public latest is still v0.35.3; post-publication check outstanding.
- P1 task snapshot: versioned canonical effective configuration and policy-document identity including tool rules; credential presence rather than values; legacy partial fingerprint unknown. Changed Git push, transcript/Goal/service permissions, nested limits, policy document and ordering tested. Tightened policy across actual isolated HTTP sessions returned stale.
- P1 submodule freshness: Gitlinks detected; superproject cannot attest nested working-tree contents. Completeness false and unchanged/current-match unknown, including repeated edits in already-dirty submodule fixture. No recursive verifier introduced.
- P2 rename inference: require unique content in both snapshots and matching single-link file identity. Ambiguous duplicates and independently created identical content produce separate create/delete. Incomplete inventory rebaselines. Signature grouping linear. Shared tracker uses calling session guard and policy digest. Actual isolated HTTP policy-change test rebaselined without disclosing earlier visible paths.

Focused build, context, source, async verification, HTTP lifecycle, auto-update and legacy tag regressions passed. Remaining gates: actual user-started candidate tunnel and image visibility, qualified versioned artifact/public release, protected global install and independent onboarding.

### Exact source candidate qualification checkpoint

Source commit 93ccee015f6bda7561ee4ee4ccf3f81156904b3e on v0.36.0-public-adoption pushed to origin. Clean exact source local gate (2026-12-07 15:48:04–15:54:56 UTC, 6m53s) exited zero: npm ci, release:check (full smoke/stress, zero reported audit vulnerabilities, package checks and isolated installation of three CLI entrypoints), standalone legacy-upgrade-smoke, and diff check. Package dry-run 2864267 bytes, unpacked 5667986 bytes. Source build metadata matches commit, channel source, version 0.35.3 deliberately retained. Safety preflight 60 files, zero new issues, eight unchanged notices; 322 relative doc links/anchors passed. [Hosted CI run 47858587876](https://github.com/PracticalSwan/codexpro/actions/runs/47858587876) succeeded on exact commit: Linux Node22, Windows Node24, Intel macOS Node24, Apple Silicon macOS Node24. Linux dedicated legacy migration test ran on Node20 and passed against immutable v0.35.3 source. This is code/package CI, not independent human adoption or actual new ChatGPT connector qualification.

Observed live runtime remains v0.35.3 release revision 3a7d5c4087f7120a85b6bf92e6e29704a2d7ff7c under Node22.19.0. Twelve saved profiles and two runtime records; the live launcher/server/tunnel is associated with the TDSMacro workspace, so no stop, global package replacement, restart, or profile mutation performed. User-controlled transition is necessary before actual candidate host rendering/reconnection tests. Stable GitHub latest endpoint remains v0.35.3. No version bump, main integration, tag, release, or public adoption claim. The subsequent evidence-only documentation revision does not change tested source; fresh exact release candidate gates remain necessary.


## Versioned candidate preparation

Source candidate dacb61e46ac0ae458af6af8532f4602ce7cc7836 introduces v0.36.0 package/lock metadata, explicit output schemas for four context tools, complete CI package-install matrix, engine-strict installation guidance, release-list links, and non-latest pre-release staging. Source build and focused schema, HTTP lifecycle, legacy migration, resumable and async checks passed; 321 local documentation references checked and CodeGraph synchronized. Its full local gate failed at HTTP connection-test annotations, exposing a real regression in the newly non-read-only gather_context descriptor. Corrected connection-test mode to use non-persisting direct context assembly and read-only annotations with no continuation argument; normal mode retains truthful non-destructive persistence metadata. Bound both direct and resumable context fingerprints to the full effective policy/document digest. Build, context-v2, resumable-batch and full HTTP smoke passed after the fix. Final exact commit requires fresh local and hosted gates. Do not tag a failed candidate. The operator explicitly instructs no runtime stop or replacement in this session. Pre-release artifacts remain excluded from automatic updates; actual user-started connector qualification is still necessary before promotion.

## Final versioned source, pre-release and installation checkpoint (2026-12-07 UTC)

Corrected source cb4e8e73a3b84c8d5396653e540d0411839f09d6 passed the complete local gate, 16:21:44-16:28:37 UTC (exit 0), including the corrected read-only connection-test, policy-bound context/batch continuity, full smoke/stress, audit (zero reported vulnerabilities), package and isolated install, standalone legacy migration and diff check. Fast-forwarded main and pushed exact commit. Hosted [CI](https://github.com/PracticalSwan/codexpro/actions/runs/47874230167) passed Windows Node24, Linux Node22 (including dedicated Node20 migration regression), Intel macOS Node24 and Apple Silicon macOS Node24; [Pages](https://github.com/PracticalSwan/codexpro/actions/runs/47874227341) passed and both live language pages matched source after line-ending normalization. 321 local documentation references verified; existing CodeGraph synchronized. Full legacy routing remains on v0.35.3.

Final source direct-module benchmark (same Windows x64, Node22.19.0, Git2.51.0, providers disabled, sequential deterministic fixtures, baseline v0.35.3 vs candidate v0.36.0):

| Fixture / metric | Baseline ms | Candidate ms |
|---|---:|---:|
| 50 modules cold median / p95 (n=5) | 254.46 / 320.36 | 265.62 / 303.39 |
| 50 modules warm median / p95 (n=30) | 268.67 / 291.49 | 264.80 / 280.57 |
| 5000 modules cold median / p95 (n=2) | 4669.23 / 5827.18 | 3109.90 / 4122.62 |
| 5000 modules warm median / p95 (n=5) | 2437.21 / 3665.60 | 2362.57 / 2416.25 |
| 5000 modules multi-read median / p95 (n=30) | 1.87 / 2.06 | 1.37 / 2.04 |

The 50/5000 module default serialized result sizes were 2572/2554 vs 2855/2836 bytes (added truthful coverage metadata); opt-in compact SDK comparisons above reduce duplication. Baseline no-check false success and capped-event false completeness reproduced; candidate returns null verification success and truncated event coverage. Small cold median regressed in this run; sample sizes are small, system load is uncontrolled, earlier warm-speed improvement was larger. No universal latency, tokenizer or live ChatGPT performance claim.

Published annotated tag v0.36.0 pointing to cb4e8e73a3b84c8d5396653e540d0411839f09d6. [Independent Release run 47880384373](https://github.com/PracticalSwan/codexpro/actions/runs/47880384373) succeeded, verify and publish jobs. [Release](https://github.com/PracticalSwan/codexpro/releases/tag/v0.36.0) is non-draft, pre-release, non-latest. Archive codexpro-full-0.36.0.tgz, 2863377 bytes, SHA-256 bdfe2bb7702d98aacaa68a4fc559c2a42737ab56d794f2b21ea59eb3a165bd8f. Public HTTPS download, exact sidecar and API asset digest agree. GitHub attestation verified against PracticalSwan/codexpro, exact signer workflow .github/workflows/release.yml, refs/tags/v0.36.0 and source commit, excluding self-hosted runners (exit 0). Verified legacy latest endpoint before and after publication remains v0.35.3. Previous v0.35.3 archive also checksum/provenance-verified for rollback.

Isolated public URL install passed on Windows Node22; all three entrypoints returned 0.36.0 and release metadata matched exact commit, no ancestor manifests changed. Following explicit stop/install approval, inspected all runtime records and 12 profiles, confirmed one live owned launcher/server/tunnel tree, no running TDS workspace jobs/Goals and no unexpected child, guarded stop passed with port released and all owned PIDs gone. Global npm replacement from the exact verified archive succeeded (exit 0). Three installed CLI entrypoints and command shims passed, exact release metadata verified, all 340 archive file hashes match installed bytes, protected 22 state entries and file ACLs unchanged, other top-level global package manifests unchanged. Confirmed zero live installed CodexPro node processes after install. No Node switch, runtime startup or user-state reset performed. Rollback archive retained for the next live gate.

Next (historical installation checkpoint): operator manually starts the existing saved profile; reconcile live identity, images, context, refusals and recovery. Do not bypass denied paths or restart the user's service.

## Post-user-start actual ChatGPT Full Tunnel qualification (2026-12-07 UTC)

Operator refreshed the installed v0.36.0 connector. Live server_config matched tagged release cb4e8e73a3b84c8d5396653e540d0411839f09d6, Full mode; tool surface 97 expected and 97 registered, no missing tools. Read-only self-test passed 15 checks, zero failed/warned/degraded, one intentional write-probe skip and one optional ripgrep informational result. Node22.19.0, npm10.9.3, Git2.51.0 Windows toolchain and native Bash aligned. CodeGraph synchronized and available/current; Node search fallback worked. Explicitly selected the CodexPro repo instead of mutating the unrelated active TDS workspace.

- Native image delivery: synthetic 640x360 PNG (3233 bytes, SHA-256 218c3ea9f1159e151c2821848146c9819f1b0bce194d7c136276f00da69fc4de) visibly showed the expected red square and green circle. Existing authorized 1920x991 failure screenshot (2383190 bytes, SHA-256 dd268ddb72aeb16c3fbaf2196e58a51b85f735aec83c514131a42981691fddd7) returned native image content; the central wooden post obscuring part of the map vote screen is recognizable. No private image/path is published. Deliberate 4096-byte limit request refused correctly. Earlier reported authorized image denial did not reproduce; original cause not established.
- All four read_many, search_many, gather_context and prepare_subtask_context legacy/compact contracts returned equivalent canonical evidence through the actual refreshed host. Mixed missing/blocked and valid reads returned isolated item failures and incomplete status. 24000 evidence-body bytes became 24076 deliveredTextBytes including Markdown framing. Tiny target_tokens=8 returned exactly 32 evidence-body bytes, 77 rendered bytes, truncated=true, instructionsComplete=false and both required instruction sources. Default legacy contract unchanged. These are not total-envelope or tokenizer measurements.
- Guarded create and exact SHA-256 edit in a uniquely created disposable fixture passed. Identical idempotency key returned the original receipt without rewriting. Deliberate stale hash rejected. Managed process checked exact content/hash and exited 0; receipt recovered. Checkpoint restore returned original hash and then original absence. Owned PNG/directory removed with containment, identity, hash and reparse checks; initial access-time-sensitive cleanup validation aborted safely before deletion, then relevant identity/content was revalidated and cleanup succeeded. No unrelated workspace changes.
- verify_changes run=false selected a trusted check and returned ok=null, status=not_run, executed=false.
- Live transport: initially healthy with 10 missing_session rejections, zero dispatch/auth failures and zero capacity/expiry/transport interruptions. After the representative workflow all ten counts were unchanged (215 arrivals, 205 dispatches, 203 completions at sampled point). Subsequent successful actual calls support observed refresh/recovery; no forced interruption of active user tunnel, no claim that original intermittent incident root cause is proven. Exact-release isolated HTTP lifecycle tests cover deliberate expiry, capacity and interruption.

Release decision: exact artifact and operator's live Full Tunnel passed the described gates. Maintain published v0.36.0 non-latest pre-release as a limited preview; no critical failure reproduced in these checks. Stable installer links and immutable legacy latest remain v0.35.3; the live operator-owned runtime stays running untouched.

## Final public preview release qualification (2026-12-07 UTC)

The operator authorized completion and release publication. Reconciled clean main and exact running 0.36.0 release revision cb4e8e73a3b84c8d5396653e540d0411839f09d6. Reconfirmed four-platform CI and independent release workflow passed at that exact revision. Reused the two independently verified published archives, without changing the tag, archive or runtime.

- Windows x64 side-by-side Node 24.11.1/npm 11.6.2, explicit isolated consumer prefix: install v0.36.0, rollback to v0.35.3, reinstall v0.36.0, uninstall (package and all three command shims absent), reinstall v0.36.0. Three CLI versions and release identities verified in the first three installs; final CLI version correct. Parent manifests, isolated dummy state marker and active global build metadata unchanged. Node22 remained the live environment. Removed 3414 validated fixture entries, retaining checksum-verified release and rollback archives.
- Exact v0.36.0 installed HTTP entrypoint under Node24 passed scripts/http-session-lifecycle-smoke.mjs with expiry: active request protection, protocol rejection, diagnostic reason codes, aborted-response exactly-once fixture, reinitialization and idle expiry (exit 0, 79.2 seconds). Isolated ephemeral loopback fixture only; no forced interruption of the real service.
- Live timing sample through the refreshed connector: three alternating read_many pairs, same two exact source ranges, canonical items equal and complete. Legacy elapsed milliseconds 4181, 3384, 3426 (median 3426); compact 3526, 4105, 3379 (median 3526). Visible structured JSON lengths 4589 and 4615 characters respectively. These are host wrapper elapsed measurements, not actual model latency, network byte counts or tokenizer usage. Compact reduces duplication in SDK wire envelopes but need not reduce time or structured-only size. No live v0.35.3 comparison was made; no general performance claim.
- Live diagnostics during this continuation: earlier counts grew since the previous session, confirming intermittent missing-session and transport interruptions still occur. Sample at 19:00 UTC: healthy, 841 arrivals, 791 dispatches, 789 completions, 50 missing_session and two transport_interrupted responses, zero dispatch/auth/capacity/internal failures. Do not infer a root cause from aggregate reason counters or claim zero failures. Subsequent actual calls succeeded; ongoing runtime untouched.
- Rechecked official Node release policy and OpenAI custom MCP access/tunnel logging guidance. Node20 is EOL; use a maintained Node release, patched Node24 LTS recommended. Eligibility remains account/workspace-dependent; secure tunnel does not waive host logging. Public repository issues enabled; Discussions and private vulnerability reporting not enabled. No support settings changed. English/Chinese site and FAQ clarify the public preview and stable installer distinction; Getting Started includes explicit preview install and manual lifecycle; alternate transports are documented but not independently qualified.

### Qualification disposition

| Plan | Delivered engineering scope | Residual qualification |
|---|---|---|
| 58 | Deterministic baseline/candidate measurements and bounded live equivalent-evidence sample | Representative comparative end-to-end host timing, provider-enabled performance and broader workflow study |
| 59 | Context truth, full policy identity, compact format, truncation and workspace intelligence regressions; actual host contract checks | Broader external provider and client combinations |
| 60 | Truthful verification, recovery, stale source/submodule and task identity regressions; actual no-run, guarded mutation and receipt checks | Wider real-world concurrency/race combinations |
| 61 | Reproduced HTTP active-capacity/no-clobber defects corrected; exact package HTTP lifecycle and live image/refusal/reconnection evidence | Historical intermittent incident cause remains unknown; no deliberate disruption of the operator tunnel |
| 62 | Signed artifact, four-platform package CI, Windows isolated Node22/24 install and rollback/uninstall, protected global install, bilingual preview guidance | Fresh independent people/machines and alternate provider trials |
| 63 | Verified exact tagged release and protected running build; limited public preview publication | Independent adoption and broad environment qualification before recommended stable promotion |

The preceding public-preview decision was the historical disposition before the operator explicitly authorized stable promotion. No independent testers were recruited or counted, no other platform or alternate transport live onboarding is claimed, and no npm registry or OpenAI directory publication is implied.

## Stable promotion — 2026-12-07 UTC / 2026-12-08 ICT

The operator explicitly authorized full stable release and accepted deferral of non-critical independent onboarding, broader live environment trials and comparative research. Critical engineering, integrity, security, compatibility and authorization gates remain mandatory. Exact released revision cb4e8e73a3b84c8d5396653e540d0411839f09d6 and all original assets preserved. Fresh actual Full Tunnel self-test: 15 passed, zero failed, 97/97 tools. Standalone legacy-upgrade and auto-update regressions passed on Node22.19.0, including incompatible engine refusal and isolated real npm replacement. Hosted four-platform CI and independent signed release workflow reconfirmed.

GitHub release metadata updated at 19:14 UTC: v0.36.0 non-draft, prerelease=false, latest=false, title CodexPro Full 0.36.0. Both asset digests and sizes unchanged. GitHub latest still resolves to v0.35.3 before and after promotion. No retag, repack, new installation or service restart. The stable install command now points directly at v0.36.0; modern engine-aware updaters select stable releases from the release list. The earlier preview-specific qualification decision is superseded, not erased from history. Independent tester count remains zero; other live environments/providers are best-effort until measured. No claim of fault-free operation or independent onboarding success. Plans 58–63 are released engineering scope; follow-up maintenance is driven by confirmed defects, security, measured performance and user feedback.
