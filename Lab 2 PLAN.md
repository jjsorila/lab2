# Lab 2: Inventory and Supplier Portal

## Goal

Keep the existing multi-agent Router architecture and make supplier replies simple, natural, and grounded. Let the model understand different ways of asking and select tools. Let code own facts, arithmetic, and comparisons. Natural language is welcome; unsupported facts and promises are not.

Follow CONSTITUTION.md for the Node ESM workspaces, Sequelize/PostgreSQL, local Ollama, one root .env, registry/strategy factories, dynamic SSE status, and backend-only coverage. Preserve the user's existing environment-file tracking choice.

## 1. Architecture Overview (Multi-Agent Router Pattern)

Lab 2 extends the Lab 1 single-agent foundation with a **Router Agent** that delegates to the **Inventory Agent**, **Supplier Agent**, or both in parallel. Internal inventory stays in PostgreSQL through Sequelize; external wholesale catalogs come from two local, read-only supplier APIs. Verified facts return to the same React portal with live agent/model status badges.

```text
+-----------------------------------------------------------------------------+
|  User                                                                       |
|  "Check our GTA 6 stock and the fastest supplier."                          |
+-----------------------------------------------------------------------------+
                                       |
                                       v
+-----------------------------------------------------------------------------+
|  Inventory Web Portal (inventory-fe :5173)                                  |
|  - No hardcoded agent/model names                                           |
|  - Reads /api/health and renders live SSE status badges                     |
+-----------------------------------------------------------------------------+
                                       | GET /api/health
                                       | POST /api/chat (SSE)
                                       v
+-----------------------------------------------------------------------------+
|  OLLAMA MIDDLE TIER (inventory-manager :4002)                               |
|  node --watch --watch-path=. --watch-path=../.env                           |
|       --env-file=../.env src/server.js                                      |
|                                                                             |
|                    +---------------------------------+                      |
|                    | Router Agent + agentRegistry    |                      |
|                    | [ process.env.ROUTER_MODEL ]    |                      |
|                    +----------------+----------------+                      |
|                                     |                                       |
|                   +-----------------+------------------+                    |
|                   |                                    |                    |
|                   v                                    v                    |
|   +-------------------------------+   +-------------------------------+     |
|   | Inventory Agent (SLM)         |   | Supplier Agent (SLM)          |     |
|   | [ INVENTORY_MODEL ]           |   | [ SUPPLIER_MODEL ]            |     |
|   +---------------+---------------+   +---------------+---------------+     |
|                   |                                    |                    |
|                   +-----------------+------------------+                    |
|                                     v                                       |
|                    +---------------------------------+                      |
|                    | agentRunner.js + guardrails.js  |                      |
|                    | Registered tools per worker     |                      |
|                    +---------------------------------+                      |
|                                                                             |
|   Inventory tools + HTTP client       Supplier scope + tools + client       |
|   -> Internal stock / retail prices   -> Selected supplier catalogs only    |
+-----------------------------------------------------------------------------+
                  |                                    |
                  v                                    v
+-----------------------------------+   +-----------------------------------+
| Inventory-BE (:4001)              |   | Read-only json-server APIs        |
| Sequelize ORM + repositories      |   | Apex Supply (:4003)               |
+-----------------+-----------------+   | Vanguard Wholesale (:4004)        |
                  |                     +-----------------+-----------------+
                  v                                       |
+-----------------------------------+                     v
| PostgreSQL                        |   +-----------------------------------+
| Configured DB_NAME (inventory_db)  |   | suppliers/apex-supply.json        |
+-----------------------------------+   | suppliers/vanguard-wholesale.json |
                                        +-----------------------------------+
```

Ports shown are defaults configured through the single root `.env`. Ollama supplies model inference; database and supplier facts come from the data services through registered tools.

### Model Strategy & Simple Response Ownership (Swappable via Root `.env`)

- **Router Agent:** `ROUTER_MODEL` defaults to `qwen2.5:3b`; owns routing and natural conversation.
- **Inventory Agent:** `INVENTORY_MODEL` defaults to `llama3.2:3b`; preserves the existing Lab 2 inventory strategy.
- **Supplier Agent:** `SUPPLIER_MODEL` defaults to `llama3.2:3b`; uses scoped supplier tools and code-formatted facts.
- **Local inference:** All agents use the shared Ollama service (default `http://localhost:11434`). Change each model independently in root `.env` to an installed tool-capable model.
- **Response ownership:** The Router handles conversation; tools and application code supply facts. Hybrid replies join labeled worker results directly without another model synthesis call.

### How a request is answered

1. The UI sends the question and recent conversation history to the manager.
2. The Router answers conversational requests directly or selects Inventory, Supplier, or both from `agentRegistry`.
3. The selected workers read their data sources. Supplier requests bind named suppliers and resolve game titles against their catalogs before executing lookups; explicit catalog listings use the listing tool directly.
4. Backend code computes comparisons and formats verified facts. The shared runner's `shortCircuit` hook returns Supplier results without a model rewriting pass.
5. A single-worker reply returns directly. For a hybrid request, workers run in parallel and the Router joins their labeled replies. SSE events update the UI badge and deliver the answer.

### Agent responsibilities

- Router Agent owns routing, greetings, thanks, and questions about what the app can do. Supplier Agent does not become a second router.
- Inventory Agent handles internal store stock and prices. Reuse inventory-be, inventoryAgent/, guardrails.js, and agentRunner.js unchanged from this Lab 2 foundation.
- Supplier Agent handles external supplier stock, wholesale quotes, and listed lead times using its registered tools.
- Greetings, thanks, and capability questions receive a short natural Router response without tools or worker delegation. Use only the current message and a capability prompt, without historical stock or price facts.
- Requests involving store and supplier facts run both workers in parallel. The Router joins their replies under agent labels directly, preserving warnings and source attribution. No model synthesis call is needed.
- Requests for data the lab cannot provide receive a clear limitation. Do not invent warehouse locations, tracking numbers, policies, orders, reservations, or shipping guarantees.

Use registry and strategy interfaces: each worker exposes { id, name, model, handleQuery }. Keep dependency injection and prompts separate from service logic. Future agents register through agentRegistry and their delegation tools.

## 2. Model freedom and factual boundaries

Use temperature 0 for Router routing and Supplier tool selection. Use 0.25 for Router conversation. The reused Inventory Agent keeps its existing behavior. Temperature alone is not a factual safeguard.

The Supplier model can understand varied wording and choose among the three tools. It does not rewrite the factual answer after the tools return. Use the existing runner's shortCircuit hook for every supplier result, including successful results. Code formats the validated facts immediately, avoiding a second model call, phrasing JSON, or a phrasing-validation layer.

Keep supplier replies brief and relevant:

- Stock question: requested product's stock; include precomputed leader/gap when comparing stock.
- Price question: wholesale quotes and the precomputed lowest quote. Do not add unrelated stock counts or delivery fields; mark an out-of-stock quote clearly.
- Delivery question: listed lead times and the precomputed shortest listed lead time among suppliers with stock. A catalog estimate is not a delivery promise.
- Multiple requested metrics: show those metrics. A cost-versus-time sentence is allowed only when complete precomputed leaders support it.
- General product details: show stock, quote, and listed lead time. Show SKU only when asked or needed to disambiguate a match.
- Totals/summary: show aggregates rather than every product. List products when requested, including filtered stock lists or explicit per-product comparisons.
- An unclear question such as "Who is the best supplier?" gets: "Are you prioritizing wholesale price, stock, or listed lead time?" Do not choose the user's priority.
- Report ties directly. Do not turn a tie into a recommendation.

## 3. Supplier APIs and deterministic tools

Keep local read-only json-server catalogs in suppliers/apex-supply.json and suppliers/vanguard-wholesale.json. Each product exposes id, sku, name, stock, wholesalePrice, and leadTimeDays. Default titles are GTA 6, Elden Ring, Hogwarts Legacy, Rainbow Six, and Call of Duty.

All numeric calculations, comparisons, filters, totals, averages, and leader selection belong in supplierClientService.js. The formatter uses those results without mental math or model-generated values.

Registered tools:

1. get_supplier_product_stock(productName): exact/normalized single-product lookup across supplier catalogs with per-source facts and precomputed comparisons.
2. compare_supplier_stocks(productName?, metric?): product or catalog comparison; metric can select stock, price, or lead_time. Product results include stockLeader, stockGap, priceLeader, and fastestDelivery. Catalog results include totals, counts, averages, overall leaders, and per-product comparisons.
3. list_supplier_inventories(filterStatus?): list all products or only in_stock/out_of_stock items. Summary counts and averages describe the full catalog; filtered matching counts describe the displayed subset.

A request naming one configured supplier must query and display only that supplier. Requests naming both suppliers retain both. Bind this source scope in code before fetching so another supplier cannot leak into the answer or affect completeness/leader calculations. Explicit catalog listings use the listing tool directly.

Resolve game mentions against the actual selected supplier catalogs, including spacing, punctuation, case, and SKU variants. Use a unique catalog match as the canonical title and bind clear product requests to that title so model-written tool arguments cannot replace it. Retain explicit missing-title lookups, ambiguous/multiple-title handling, and cancellation. Never invent a title alias.

Normalize Unicode, punctuation, spacing, and case. Prefer exact SKU/name matches; ambiguous partial matches ask for the product or SKU. A clear named-title request requires a lookup for that title even if the model selected a catalog tool. Scope displayed results to the title; do not substitute unrelated games when it is absent.

Missing, zero stock, and unavailable are different:

- A successful lookup with no matching title means not found.
- A matching item with zero units means out of stock.
- An unreachable, malformed, or oversized source means unavailable, not zero or not found.
- Fetch sources with Promise.allSettled. Return healthy facts with an explicit warning when another source fails.
- A missing/ambiguous product or unavailable source prevents a verified overall winner. Suppress overall leader claims and tradeoffs for incomplete comparisons.
- Empty catalogs have null averages, not fabricated zero quotes. Wholesale price leaders may include out-of-stock quotes; fastest listed lead-time rankings require positive stock.
- Cancellation aborts the request rather than being reported as an outage.

## 4. Router rules and UI contract

The Router selects delegate_to_inventory_agent, delegate_to_supplier_agent, both, or a controlled no-route response.

Supplier, wholesale, vendor, lead-time, and restock intent must reach Supplier Agent; never Inventory Agent alone. Explicit store-plus-supplier requests reach both. Preserve the original named title rather than trusting an unrelated rewritten catalog subquery.

Retain tolerant fenced/embedded JSON extraction, deterministic domain fallback, registered-tool validation, bounded delegation, sanitized input, and the inherited history cap of eight messages. Unknown tools fail safely. Do not allow tool-free model text to supply inventory facts.

The existing light frontend remains unchanged and renders backend-provided agent/model names dynamically:

- Single worker: Router -> selected worker -> Ready.
- Hybrid: Router -> one combined worker label -> Router (direct composition) -> Ready.
- Conversation: Router -> Ready, with empty routesUsed and toolsUsed.

Parallel workers do not emit competing status callbacks. GET /api/health lists the Router and registered workers dynamically. Preserve healthy worker replies and unavailable-worker warnings in hybrid answers. Do not call Ollama again to merge them.

## 5. Configuration and startup

Keep all configuration in the root .env and document it in .env.example:

- PostgreSQL: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, optional DATABASE_URL, pool settings, and SEED_ON_START.
- Backend/manager/UI ports default to 4001/4002/5173.
- SUPPLIER_APEX_PORT/URL and SUPPLIER_VANGUARD_PORT/URL default to 4003/4004.
- OLLAMA_BASE_URL, OLLAMA_DISABLE_THINKING, ROUTER_MODEL, INVENTORY_MODEL, and SUPPLIER_MODEL independently select installed models.
- Supplier selection temperature is fixed at 0; SUPPLIER_TEMPERATURE is obsolete and not used.

npm start launches the database backend, both read-only supplier APIs, manager, and frontend. Preserve idempotent database setup/seed on a fresh machine with PostgreSQL and the configured Ollama models installed. Backend watch flags include the root .env so model changes update health and status labels after restart. A supplier failure must not stop the healthy app processes.

## 6. Files involved

- supplierAgent/prompt.js: tool selection and grounding rules.
- supplierAgent/supplierAgentService.js: strategy, requested-title scope, priority clarification, and shortCircuit rendering.
- supplierAgent/formatReply.js: requested-field factual replies, ties, missing/outage warnings, and supported tradeoffs.
- supplierAgent/queryScope.js: named-title extraction and scope selection.
- supplierClientService.js and supplierTools.js: validated API data, deterministic calculations, tool schemas and handlers.
- routerAgent/prompt.js: routing and tool-free conversation prompts.
- routerAgent/routerAgentService.js: registry routing, natural conversation, parallel statuses, direct hybrid composition.
- Remove supplierAgent/phrasing.js and all obsolete second-pass phrasing rules.
- Update README.md, TEST_PROMPTS.md, .env.example, backend regression tests, and the Lab 2 verification record.

## 7. Implementation and verification

1. Replace Supplier's phrasing pass with direct formatting through the unchanged runner's shortCircuit hook.
2. Add requested-field formatting and clear best-priority clarification. Keep deterministic comparisons and missing/outage boundaries.
3. Use a dedicated tool-free Router conversation prompt; keep routing in the Router. Remove hybrid model synthesis and directly label worker results.
4. Update documentation and meaningful backend tests. Run npm run test:coverage with at least 90% overall statements, branches, functions, and lines. Exclude frontend tests and the uncovered-line column.
5. Verify local supplier APIs, startup, registry health, and a basic UI HTTP response. Exercise missing Minecraft, GTA 6 stock comparison, price-only, listed lead-time, unclear best-supplier, natural greeting, and store-plus-supplier hybrid replies with installed Ollama models.
6. Confirm partial-source results retain known facts without a winner. Stop app processes started for verification. No deep frontend testing is required.

Expected examples:

- "Which supplier has more GTA 6 stock?" -> Apex 40 units, Vanguard 75 units, Vanguard stock leader, gap 35 units; no unrelated price/time dump.
- "Which supplier is cheaper for Elden Ring?" -> Apex $39.99, Vanguard $38.50, lowest wholesale quote Vanguard.
- "Which supplier is fastest for Elden Ring?" -> listed lead times Apex 2 days and Vanguard 4 days; Apex has the shortest listed lead time with stock. No guaranteed arrival date.
- "Which supplier has Minecraft stock?" -> explicit not-found result, without substituting catalog items.
- "Who is the best supplier?" -> ask whether price, stock, or listed lead time matters.
- "Check our GTA 6 stock and the fastest supplier" -> separate Inventory and Supplier sections, combined worker status, no generated merge.

GitHub publishing is a separate action and is performed only when requested.
