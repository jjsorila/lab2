# Lab 2 implementation and verification

## Strict supplier priority and natural phrasing — 2026-11-27

Applied the latest plan revision while preserving the supplied plan text and local-only scope.

- **78 backend tests passed across 15 files.** Coverage: statements 99.67%, branches 99.04%, functions 100%, lines 100%.
- Supplier/vendor/wholesale/lead-time/restock intent now overrides a valid but incorrect inventory-only model route. Pure supplier requests select only that worker and retain the original question/title; explicit internal-and-supplier requests retain both specialists and their combined status. Unknown tools are still rejected before dispatch.
- Clear named-title questions require a lookup through the unchanged shared runner. Results are scoped to the requested title; model-selected unrelated catalogs do not enter the answer. A missing title is stated explicitly for each reachable supplier, and outages remain distinct from missing products.
- Supplier calls use temperature 0.3 by default, configurable through root `SUPPLIER_TEMPERATURE` within 0.25–0.35. An additive per-call temperature option in the existing Ollama client preserves the 0.1 default for routing and inventory. The production supplier factory sets its own sampling without modifying `agentRunner.js` or `inventoryAgent/`.
- The supplier's second pass generates natural framing only: introduction, heading, and an optional priority/follow-up question. Verified facts are inserted unchanged. Known game-title references are allowed; unsupported numeric claims, supplier attribution, availability assertions, and action promises are rejected. Unsafe or malformed framing falls back to verified facts. Missing/outage cases still short-circuit without another model call.
- Added tests that force a wrong inventory route, a rewritten catalog subquery, an incorrect full-catalog supplier tool call, missing Minecraft, unsafe wording, changed counts, and supplier-only sampling. The shared runner, guardrails, inventory agent, database backend, frontend, and local credential file remain unchanged.

Live verification passed:

| Case | Result |
| --- | --- |
| `which supplier has minecraft stock?` | Supplier worker only; Minecraft explicitly absent at Apex and Vanguard; none of the five unrelated catalog titles appeared |
| `Which supplier has more GTA 6 stock?` | Natural introduction, topic heading, and follow-up question; exact 40/75 units, $52.50/$50.00 quotes, 3/1-day lead times, and Vanguard leadership retained |
| Hybrid GTA 6 restock query | Both workers, combined SSE status followed by router synthesis and Ready; internal 3 units at $69.99 plus verified supplier findings preserved |

The first live framing attempt correctly fell back when generated wording violated the framing rules. The validator and prompt were refined to allow a verified title such as GTA 6 in introductions/headings and generic priority questions, while still rejecting additional quantities or unsupported supplier claims. Unit tests passed afterward; the repeated natural comparison and hybrid checks passed. Observed local CPU times were approximately 63 seconds for the missing-title check, 26 seconds for the final natural comparison, and 66 seconds for the hybrid check.

The existing five-service smoke checks and supplier totals/filter/average/outage checks also passed. No deep frontend testing, commits, pushes, or remote changes were performed. All task-owned app servers were closed after verification; PostgreSQL and Ollama were left running as before.

## Revised-plan verification — 2026-11-27

Applied the revised routing, supplier filtering, availability, average, metric, and data-boundary requirements. The supplied plan text was preserved.

- **70 backend tests passed across 14 files.** Coverage: statements 100%, branches 99.26%, functions 100%, lines 100%.
- Router extraction accepts fenced/embedded JSON and validates semantic routes against registered workers. Clear domain queries recover from invalid JSON, free-text replies, or missing routes using deterministic intent rules. Known routes with malformed arguments use the validated original query; unknown tools remain rejected. Clear hybrid requests recover a missing worker without changing combined SSE status ownership.
- Supplier product matching now strips punctuation as well as whitespace/case. Found rows expose `available: stock > 0`. Missing/unreachable records are not mislabeled as zero stock.
- Catalog summaries include `outOfStockCount`, average wholesale prices, and average lead times. Optional stock filters affect returned product rows; `summaryScope` and `matchedProductCount` distinguish those rows from full-catalog statistics. Empty-catalog averages and incomplete-data leaders are null.
- Price and delivery comparisons accept an explicit metric and return its precomputed leader. Catalog averages include all quotes, including out-of-stock quotes; per-product delivery eligibility still requires positive stock.
- Unsupported supplier bin/tracking requests receive an explicit explanation. Store policy requests are recognized as within scope but do not invent policy when no policy source is configured.
- The database backend, shared runner, guardrails, inventory agent, frontend, environment settings, and supplier fixtures were unchanged by this revision. No deep frontend tests or GitHub operations were performed.

`node --env-file=.env scripts/verify-lab2.js --updated` passed its live service checks plus all four targeted chat cases:

| Query/check | Verified result |
| --- | --- |
| which supplier has elden ring stock? | Supplier route, exact counts 60 and 45, normalized title matching, no false router fallback |
| do you have elden ring stock? | Inventory route, existing database value 25 units at $59.99, no false router fallback |
| List only out-of-stock supplier games. | One matching game per supplier: Hogwarts Legacy / Call of Duty; full-catalog statistics explicitly labeled |
| Which supplier is cheaper for Elden Ring? Compare wholesale prices. | Price metric selected; Vanguard's $38.50 quote beats Apex's $39.99 quote |
| Live supplier client | Availability flags, punctuation-normalized lookup, filters, average quotes $38.60 / $36.90, average lead times 3.2 / 2.4 days, price and delivery leaders, and partial-outage handling passed |

Observed local CPU chat times were approximately 82, 34, 37, and 57 seconds respectively. Every case verified expected worker routes, tool execution where specified, SSE completion/Ready status, and reply chunk consistency. Unit tests independently forced malformed/fenced JSON and free-text routing so recovery does not depend on the live model emitting a particular format. All task-owned app processes were closed after verification.

## Original Lab 2 implementation verification

Verified locally on 2026-11-27 with Node 26.13.0, PostgreSQL, and the existing CPU-backed Ollama installation. The router used `qwen2.5:3b`; both specialists used `llama3.2:3b`.

## Scope and architecture

- Added two loopback-only, read-only `json-server` mock APIs with tracked catalogs and root-configured ports and display names.
- Added deterministic supplier lookups, totals, comparisons, ties, and availability-aware delivery rankings. Catalog validation rejects invalid data, duplicate SKUs, unsafe totals, and oversized responses.
- Added the supplier strategy and registry-based router, both with dependency injection and separate prompt builders.
- Wired the existing generic manager controller to the router. Registry-driven health exposes all three agents without frontend changes.
- Added single-worker and combined parallel worker status events, followed by router synthesis and the existing final Ready event.
- Grounded output preserves verified supplier and inventory facts rather than trusting generated arithmetic. Partial data never produces a definitive comparison winner.
- Reused `inventory-be`, `agentRunner.js`, `guardrails.js`, `inventoryAgent/`, and `inventory-fe` without changes. The supplier strategy uses the unchanged runner's existing short-circuit hook for missing products and outages.

## Automated checks

| Check | Result |
| --- | --- |
| `npm run test:coverage` | 59 tests passed across 13 backend test files |
| Statements | 100% |
| Branches | 99.26% |
| Functions | 100% |
| Lines | 100% |
| Coverage formatting | Combined backend totals only; no uncovered-line column |
| `npm run build` | Passed; existing light frontend builds successfully |
| Dependency installation audit | Zero vulnerabilities reported after adding pinned `json-server` 0.17.4 |
| Source comparison | No changes to the reused backend, shared runner, guardrails, inventory agent, or frontend |

New isolated tests cover normalized and ambiguous product matching, missing games, numeric normalization, zero stock, ties, full-catalog totals, per-SKU comparisons, invalid data, partial/all supplier outages, concurrent requests, cancellation, supplier tool wiring, deterministic reply formatting, the short-circuit hook, registry extension, malformed/unknown routes, greetings, off-topic fallbacks, model configuration, parallel worker calls, combined status labels for shared and distinct models, worker errors, and synthesis failure.

## Live checks

`npm start` successfully launched the inventory backend (4001), manager (4002), Apex API (4003), Vanguard API (4004), and Vite UI (5173). The live verification script confirmed health metadata, both supplier catalogs, HTTP 405 for attempted supplier writes, normalized matching, totals, ties, partial outages, backend reachability, input validation, and UI HTTP 200.

Editing root `SUPPLIER_MODEL` updated `/api/health` independently while leaving the inventory model unchanged. The original model was restored. The first reload attempt exposed an inherited-environment issue in the initial launcher implementation; the final launcher lets each child load root `.env` directly, and the repeated reload check passed. Longer chat checks used `npm start -- --no-watch` to avoid unrelated Windows watch events during verification.

| Live query | Verified result |
| --- | --- |
| Hello! | Router answered directly; no worker routes or inventory claims |
| Which supplier has more GTA 6 stock? | Supplier worker only; Apex 40, Vanguard 75, stock gap 35; Vanguard lower quote and faster delivery |
| Which supplier has more total stock? Compare supplier inventories and list their out-of-stock games. | Apex 140 units, Vanguard 175; Apex's Hogwarts Legacy and Vanguard's Call of Duty explicitly out of stock; Rainbow Six rankings tied |
| We are low on GTA 6—check our stock and which supplier can restock it fastest. | Both workers executed; internal GTA 6 count 3 at $69.99, Low Stock; Vanguard stocked with a one-day lead time; combined worker badge then router synthesis then Ready |

SSE assertions verified active/status ordering, actual tool names, `routesUsed`, final Ready status, and that reply chunks reconstruct the final answer. Observed successful CPU timings were approximately 15 seconds for a single-game supplier comparison, 68 seconds for the complete supplier comparison, and 82 seconds for the hybrid query. These are local observations, not latency guarantees.

The full-catalog live test caught the worker model representing an omitted optional product name as an empty string. The tool adapter now treats empty/whitespace strings and null as an omitted optional name; the supplier client still validates actual names strictly. Tests and the repeated live scenario passed.

For a real outage, the task-owned Apex Node process was stopped. The launcher kept inventory, manager, Vanguard, and UI running. A live chat retained Vanguard's 75 GTA 6 units, marked Apex unavailable, and explicitly withheld comparison leaders. A follow-up live specialist check verified that the final short-circuit path stops before synthesis and renders the outage findings once.

## Operational notes

- Frontend source was preserved. No browser automation or deep frontend testing was performed; the production build, UI HTTP response, and API/SSE contract were checked.
- Supplier totals and stock are fictional fixture data. Fastest delivery considers only positive-stock suppliers; an out-of-stock wholesale quote may still be the lowest quoted price and is labeled with its actual availability.
- Models choose routing and tools; unsupported or malformed routes return controlled fallbacks. Hybrid output preserves the verified worker facts even if synthesis fails or adds unsupported prose.
- Root `.env` remains the only configuration file. Existing credentials and the user's established Git tracking preference were preserved; supplier name and timeout settings were added. `.env.example` documents the new settings.
- The user's pre-existing replacement of `PLAN.md` with `Lab 2 PLAN.md` was preserved.
- Per the user's instruction, Lab 2 remains local. No GitHub push, commit, remote change, or cloud deployment was performed.
- All task-owned app processes were stopped after verification; PostgreSQL and Ollama were left as they were.

To start the completed app: `npm start`, then open http://localhost:5173. For repeatable live checks: `node --env-file=.env scripts/verify-lab2.js --chat`.

## Simple grounded supplier revision ? 2026-11-30

This revision supersedes the earlier supplier phrasing and hybrid synthesis behavior described above. Lab 2 PLAN.md now documents the simpler flow: the Router owns routing and natural conversation, Supplier selects tools at temperature 0, and code formats requested facts through the existing runner short-circuit hook. Router conversation uses 0.25 with no tools or historical stock facts. Hybrid answers directly join labeled worker replies without a model merge. The separate supplier phrasing module was removed.

Validation:

- Backend coverage: 80 tests across 15 files passed; statements 100%, branches 99.39%, functions 100%, lines 100%. Regression tests cover requested fields, priority clarification, ties, empty catalogs, missing titles, outages, unsupported data, conversation fallbacks/cancellation, and direct hybrid composition.
- Five-service local startup passed. Registry/model health, read-only supplier APIs, normalized lookup, totals, averages, ties, partial-source behavior, backend reachability, input validation, and UI HTTP 200 passed.
- Live Ollama/SSE checks passed for missing Minecraft; GTA 6 stock (40 vs 75, Vanguard lead, gap 35); Elden Ring wholesale quotes ($39.99 vs $38.50, Vanguard lower); Elden Ring listed lead times (2 vs 4 days, Apex shorter); unspecified best-supplier clarification; a natural greeting with no worker/tool routes; and the combined GTA 6 store/supplier answer with the correct combined status sequence. Stock-only and price-only responses omitted unrelated fields.
- No deep frontend tests were run. Frontend, inventory-be, inventoryAgent, guardrails, and the shared runner were preserved. Root .env and .gitignore were preserved. No commit or push was performed.
- All app processes started for this verification were stopped; HTTP probes confirmed ports 4001, 4002, 4003, 4004, and 5173 were closed.

## Supplier scope and reliable title lookup ? 2026-11-30

Explicit supplier names now bind the client before fetching and comparison; Apex-only requests cannot display Vanguard or be affected by a Vanguard outage. Explicit catalog listings execute the listing tool directly. Game mentions are resolved against actual selected catalog names/SKUs with word boundaries and normalized spacing/punctuation/case, then clear lookup arguments are bound to the requested canonical title. Supplier names and trailing source phrases are removed from title extraction. Zero stock remains a found product.

- Backend checks: 94 tests across 16 files passed. Coverage: statements 100%, branches 99.14%, functions 100%, lines 100%. Regression tests cover every game in both supplier fixtures across two question styles, intentionally wrong model arguments and misleading previous missing-game replies, single/both-source scope, outage isolation, filtered listings, SKU lookup, number boundaries, and cancellation.
- Live five-service/API/SSE checks passed, including the exact request ?List all supplies from Apex Supply? returning only Apex; Elden Ring at Apex returning $39.99; and compact ?hogwartslegacy? at Apex returning 0 units (Out of Stock), rather than not found. Basic startup/health/supplier API checks also passed.
- No frontend changes or deep frontend tests. All verification app processes were stopped; ports 4001, 4002, 4003, 4004, and 5173 were confirmed closed.
