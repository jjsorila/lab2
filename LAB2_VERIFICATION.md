# Lab 2 implementation and verification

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
