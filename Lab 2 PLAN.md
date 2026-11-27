# Inventory & Supplier Portal (Multi-Agent Router Pattern) — Lab 2 Implementation Plan

> **Governance:** Strictly adheres to `CONSTITUTION.md` (Single root `.env`, Git portability across machines, Sequelize ORM, fast indexed DB lookups, `json-server` mock suppliers, Registry/Strategy patterns, deterministic supplier data/comparisons with natural phrasing, strict supplier routing & no unrequested catalog dumps, and backend-only Vitest coverage).

## 1. Architecture Overview (Extending Lab 1 -> Lab 2)

Lab 2 extends the Lab 1 single-agent foundation into a **Multi-Agent Router Pattern** without modifying `inventory-be` (Sequelize ORM), `agentRunner.js`, `guardrails.js`, or `inventoryAgent/`. A dedicated **Router Agent (Orchestrator)** classifies user intent and delegates to specialized worker agents—**Inventory Agent** and **Supplier Agent** (**Apex Supply** & **Vanguard Wholesale**, served via `json-server`).

```text
+-------------------------------------------------------+
|  User                                                 |
|  "Which supplier has more GTA 6 stock?"               |
+-------------------------------------------------------+
                            |
                            v
+-------------------------------------------------------+
|  Inventory Web Portal (inventory-fe :5173)            |
|  - Zero UI badge rewrites (renders SSE label live)    |
+-------------------------------------------------------+
                            | GET /api/health & POST /api/chat (SSE)
                            v
+-------------------------------------------------------+
|  OLLAMA MIDDLE TIER (inventory-manager :4002)         |
|  (node --watch --watch-path=. --watch-path=../.env    |
|        --env-file=../.env src/server.js)              |
|                                                       |
|          +---------------------------------+          |
|          |   Router Agent (Orchestrator)   |          |
|          |  [ process.env.ROUTER_MODEL ]   |          |
|          +----------------+----------------+          |
|                           |                           |
|              +------------+------------+              |
|              |                         |              |
|              v                         v              |
|  +-----------------------+  +----------------------+  |
|  | Supplier Agent (SLM)  |  | Inventory Agent (SLM)|  |
|  |  [ SUPPLIER_MODEL ]   |  |  [ INVENTORY_MODEL ] |  |
|  +-----------+-----------+  +----------+-----------+  |
|              |                         |              |
|              +------------+------------+              |
|                           |                           |
|                           v                           |
|          +---------------------------------+          |
|          |  agentRunner.js + guardrails.js |          |
|          +----------------+----------------+          |
+--------------|-------------------------|--------------+
               |                         |
       +-------+-------+                 v
       |               |      +----------------------+
       v               v      |  Inventory-BE (:4001)|
+------------+  +------------+ |  Sequelize ORM + PG  |
|Apex Supply |  |  Vanguard  | +----------------------+
|json-server |  | Wholesale  |
|  (:4003)   |  |json-server |
+------------+  |  (:4004)   |
                +------------+
```

### Performance & Model Strategy (Independent Swapping via Root `.env`)

| Agent Role | Root `.env` Variable | Recommended Default | Approx. Size | Why This Default (Swappable Anytime) |
| :--- | :--- | :--- | :--- | :--- |
| **Router Agent (Orchestrator)** | `ROUTER_MODEL` | `qwen2.5:3b` *(or `qwen3:1.7b` with `think: false`)* | ~1.4–1.9 GB | Fast intent classification, direct greeting handling, and off-topic guardrails. |
| **Inventory Agent (SLM)** | `INVENTORY_MODEL` | `llama3.2:3b` | ~2.0 GB | Reused from Lab 1; queries indexed Sequelize-backed `Inventory-BE`. |
| **Supplier Agent (SLM)** | `SUPPLIER_MODEL` | `llama3.2:3b` | ~2.0 GB | **Shares `llama3.2:3b` by default** so Ollama keeps one worker model hot in RAM with **zero disk/RAM model-reload delay** on hybrid queries. Can be pointed to any other tool-capable model in root `.env` at any time. |

---

## 2. Design Patterns & Dynamic SSE / Root `.env` Backend Hook

* **Registry Pattern (`routerAgentService.js`):** Maps delegation tools (`delegate_to_inventory_agent`, `delegate_to_supplier_agent`) to worker strategies in an `agentRegistry` object. Adding Lab 3's FAQ Agent later only requires adding one entry to `agentRegistry`.
* **Strategy Pattern (`supplierAgentService.js`):** Implements the exact same `{ id, name, model, handleQuery(query, history, { onStatus }) }` interface established by `inventoryAgentService.js` in Lab 1.
* **Template Method (`agentRunner.js`):** Reused unchanged from Lab 1 to run the two-pass tool loop for both `inventoryAgent` and `supplierAgent`.
* **Prompt Builder Pattern (`supplierAgent/prompt.js` & `routerAgent/prompt.js`):** Dynamically injects `supplierNames` (`['Apex Supply', 'Vanguard Wholesale']`) into both prompts so supplier renames propagate automatically.
* **Factory Pattern with DI:** `createSupplierAgentService` and `createRouterAgentService` accept injected dependencies for isolated Vitest coverage.

### Dynamic SSE Status & `/api/health` Backend Hook (Single + Parallel Hybrid Safe)
To ensure `inventory-fe` displays live `"Agent - Model"` transitions cleanly—even when 2+ agents execute concurrently—and reflects root `.env` edits immediately:

1. **Dynamic SSE `onStatus` Propagation (`routerAgentService.js`):**
   * `managerController.js` passes `{ onStatus }` into `routerAgentService.handleQuery(message, history, { onStatus })`.
   * Before routing, `routerAgentService` emits:
     ```js
     onStatus?.({
       state: 'active',
       agent: 'Router Agent',
       model: routerModel,
       label: `Router Agent - ${routerModel}`,
     });
     ```
   * **Single-Worker Delegation:** When delegating to 1 worker (`const worker = agentRegistry[toolName]`), emit `${worker.name} - ${worker.model}` before calling `worker.handleQuery(...)`.
   * **Parallel Hybrid Delegation (No Badge Overwrite):** When delegating to 2+ workers concurrently via `Promise.all`, emit **one combined label** from `routerAgentService.js` and omit individual worker `onStatus` callbacks so parallel workers do not race/overwrite the UI badge:
     ```js
     const uniqueModels = [...new Set(workers.map((w) => w.model))];
     const combinedLabel =
       uniqueModels.length === 1
         ? `${workers.map((w) => w.name).join(' + ')} - ${uniqueModels[0]}`
         : workers.map((w) => `${w.name} (${w.model})`).join(' + ');

     onStatus?.({
       state: 'active',
       agent: workers.map((w) => w.name).join(' + '),
       model: uniqueModels.join(', '),
       label: combinedLabel,
     });
     ```
   * During hybrid synthesis (after `Promise.all` resolves), `routerAgentService` emits `Router Agent - ${routerModel}` again before synthesizing, and `managerController.js` emits `{ state: 'ready', agent: null, model: null, label: 'Ready' }` on completion.
2. **Registry-Driven `GET /api/health` (`app.js`):**
   * `GET /api/health` builds the `agents` array dynamically from the Router plus `Object.values(agentRegistry)` (never hardcoded):
     ```js
     const agents = [
       { id: 'router_agent', name: 'Router Agent', model: routerAgent.model },
       ...Object.values(agentRegistry).map((worker) => ({
         id: worker.id,
         name: worker.name,
         model: worker.model,
       })),
     ];
     ```
   * Because `inventory-manager` runs with `node --watch --watch-path=. --watch-path=../.env --env-file=../.env src/server.js`, changing `ROUTER_MODEL`, `INVENTORY_MODEL`, or `SUPPLIER_MODEL` in root `./.env` immediately reloads the server and updates both `/api/health` and the live SSE badge in `inventory-fe`.

---

## 3. `json-server` Mock Suppliers & Deterministic Stock Comparisons

Both mock suppliers are tracked as static JSON catalog files inside `suppliers/` and served locally via `json-server` so cloning the repository onto another laptop gives full supplier APIs immediately with zero external cloud dependencies.

### `json-server` Setup & Catalog Schema (`suppliers/`)
* **Packages & Ports:** `json-server` is installed in the workspace/root and launched via `npm start` using `SUPPLIER_APEX_PORT` (`4003`) and `SUPPLIER_VANGUARD_PORT` (`4004`) from root `.env`:
  ```bash
  npx json-server suppliers/apex-supply.json --port ${SUPPLIER_APEX_PORT:-4003}
  npx json-server suppliers/vanguard-wholesale.json --port ${SUPPLIER_VANGUARD_PORT:-4004}
  ```
* **Catalog JSON Shape (`products` array):** Each entry in `apex-supply.json` and `vanguard-wholesale.json` exposes `{ id, sku, name, stock, wholesalePrice, leadTimeDays }` (e.g., `GET http://localhost:4003/products` and `GET http://localhost:4004/products`), covering the same core catalog titles (such as *GTA 6*, *Elden Ring*, *Hogwarts Legacy*, *Rainbow Six*, and *Call of Duty*) so product lookups and comparisons work consistently across titles.

### Deterministic Supplier Tools (`src/tools/supplierTools.js`)
Small local models ($3\text{B}$) frequently miscalculate sums or mix up stock leaders when comparing two raw JSON arrays, and an agent can only report what its tools expose from `json-server`. To balance **deterministic facts/comparisons** with **natural, creative phrasing and trade-off commentary**, **all numeric comparisons, filters, and aggregations are computed deterministically in `supplierClientService.js`** before returning JSON to the LLM, while the LLM has freedom in structure, tone, and trade-off framing within those facts:
1. **`get_supplier_product_stock(productName)`** — Looks up a single product across **Apex Supply** and **Vanguard Wholesale**, returning per-supplier availability (`available: stock > 0`), stock count, wholesale price, lead time, plus pre-computed `highestStockSupplier`, `lowestPriceSupplier`, and `fastestSupplier` (or `{ found: false }` when a product is not in supplier catalogs).
2. **`compare_supplier_stocks(productName?, metric?)`** — Supports both single-product and catalog-wide comparisons/rankings across stock, wholesale price, and lead time/delivery:
   * **When `productName` is provided** (e.g., *"Which supplier has more Elden Ring stock?"* or *"Which supplier is cheaper/faster for GTA 6?"*): Returns side-by-side stock, wholesale price, lead time, `stockGap`, `stockLeader` (or `"Tie"`), `priceLeader`, and `fastestDelivery`.
   * **When `productName` is omitted** (e.g., *"Compare supplier stocks"*, *"Which supplier has more total stock?"*, *"Which items are out of stock at suppliers?"*): Returns per-supplier `totalUnits`, `inStockCount`, `outOfStockItems`, `averageWholesalePrice`, `averageLeadTimeDays`, `overallStockLeader`, and a product-by-product comparison array with `stockLeader` for every SKU.
3. **`list_supplier_inventories(filterStatus?)`** — Lists supplier catalog items (optionally filtered to `'in_stock'` or `'out_of_stock'`) along with per-supplier `totalUnits`, `inStockCount`, and `outOfStockCount` summaries so questions about supplier stock availability beyond a single comparison are still grounded in tool data.

---

## 4. Rules & Guardrails (Extended for Multi-Agent Routing)

### Prompt Rules
* **Router Agent (`routerAgent/prompt.js`):**
  * Handle greetings directly (`routesUsed: []`) and politely decline genuinely off-topic questions (outside store inventory, wholesale suppliers, pricing, delivery/lead times, and store policies) without calling worker agents.
  * **Strict Supplier-Intent Priority:** Any query containing words like `supplier`, `suppliers`, `wholesale`, `vendor`, `lead time`, or `restock` must route to `delegate_to_supplier_agent` (or both `delegate_to_supplier_agent` and `delegate_to_inventory_agent` when internal store stock is also asked)—**never** `delegate_to_inventory_agent` alone.
  * Clearly distinguish internal store stock (`delegate_to_inventory_agent`), external wholesale/supplier stock, wholesale pricing, or supplier lead times (`delegate_to_supplier_agent`), and side-by-side store vs. supplier checks (`both`).
  * During hybrid synthesis, merge only facts returned by worker agents—never extrapolate prices or stock, and explicitly state when a requested title is not found.
* **Supplier Agent (`supplierAgent/prompt.js` — Balanced Deterministic Data + Creative Phrasing):**
  * **Tool Selection Mapping:**
    * Single-product stock, price, or lead-time lookup -> `get_supplier_product_stock`
    * Comparing suppliers, ranking who has more stock / lower wholesale price / faster delivery, or checking supplier out-of-stock items -> `compare_supplier_stocks`
    * Listing or filtering available/out-of-stock supplier items -> `list_supplier_inventories`
  * **No Unrequested Catalog Dump:** When a user asks about a specific title (e.g., *Minecraft*), explicitly state whether that exact title was found or not found across suppliers—never silently dump a list of other games as a substitute answer.
  * **Creative Phrasing Within Hard Fact Boundaries:** Use a warm, clear, natural tone and adapt formatting (e.g., concise bullets, short summaries, or practical trade-offs comparing cost vs. speed vs. stock depth) to fit the user's question, and offer helpful follow-ups without promising actions or guessing. Every stock count, price, lead time, leader label, and availability status must match tool results verbatim—never invent numbers or claim fields not returned by the tools (such as warehouse bin locations or live tracking numbers).

### Code-Level Guardrails (`guardrails.js` + `routerAgentService.js` + `supplierClientService.js`)
* **History Cap Inherited:** `guardrails.js` continues capping conversation `history` to `MAX_HISTORY_MESSAGES = 8` before routing.
* **Supplier Sampling Balance (`supplierAgentService.js`):** Run `Supplier Agent` with a light temperature (e.g., `0.25`–`0.35`) so wording stays natural and varied while remaining grounded in tool outputs.
* **Tolerant Router JSON Extraction & Deterministic Fallback (`routerAgentService.js`):**
  * Strip markdown code fences (```` ```json ... ``` ````) and extract the first valid JSON object before validating route keys (`inventory`, `supplier`, `both`, `none`).
  * **Deterministic Supplier Priority in Fallback:** If JSON parsing fails, the model emits free text instead of JSON, or a route is missing on a clear domain query, apply deterministic fallback routing that **always** prioritizes `supplier` for supplier/wholesale/vendor/lead-time/restock terms (or `both` if internal/store stock is also requested) before falling back to `inventory` for store stock/price/comparison/summary/catalog queries—preventing false refusals and preventing supplier queries from hitting `Inventory Agent` alone.
* **Graceful Supplier Degradation:** `supplierClientService.js` uses `Promise.allSettled` across `:4003` and `:4004`. If one `json-server` instance is stopped or unreachable, it returns `{ supplier, reachable: false, error }` alongside the healthy supplier's data rather than failing the request.
* **Normalized Product Matching:** Strips spaces, punctuation, and casing (`"gta6"` / `"elden ring"` -> canonical match) so minor spacing or capitalization differences never cause false negative lookups.
* **Unknown Route Guardrail:** If the Router model hallucinates an unregistered delegation tool name, `routerAgentService.js` safely returns a controlled fallback message instead of throwing an unhandled error.

---

## 5. Updated Directory Structure (Lab 1 -> Lab 2)

Items are tagged `[REUSED]` (from Lab 1), `[UPDATED]`, or `[NEW]`:

```text
inventory-tool-use/
├── .env                                  # [UPDATED] Single root .env (gitignored; adds ROUTER_MODEL, SUPPLIER_MODEL, SUPPLIER URLs)
├── .env.example                          # [UPDATED] Template with Lab 2 supplier & router variables
├── CONSTITUTION.md                       # [REUSED] Project-wide engineering rulebook
├── package.json                          # [UPDATED] 5-process start (BE, SUP1 json-server, SUP2 json-server, MANAGER, UI)
├── scripts/
│   ├── coverage.js                       # [REUSED] Overall coverage table (no Uncovered Line #s)
│   └── coverage-all.js                   # [REUSED] Backend-only coverage aggregator (inventory-be + inventory-manager)
├── suppliers/                            # [NEW] json-server mock catalogs
│   ├── apex-supply.json                  # [NEW] Apex Supply json-server DB (:4003)
│   └── vanguard-wholesale.json           # [NEW] Vanguard Wholesale json-server DB (:4004)
├── inventory-be/                         # [REUSED] Sequelize ORM + PostgreSQL (:4001) with indexes & idempotent startup seed
├── inventory-manager/                    # [UPDATED] Multi-Agent Router Middle Tier (:4002)
│   ├── src/
│   │   ├── tools/
│   │   │   ├── routerTools.js            # [NEW] delegate_to_inventory_agent, delegate_to_supplier_agent
│   │   │   ├── inventoryTools.js         # [REUSED]
│   │   │   └── supplierTools.js          # [NEW] get_supplier_product_stock, compare_supplier_stocks, list_supplier_inventories
│   │   ├── services/
│   │   │   ├── guardrails.js             # [REUSED]
│   │   │   ├── ollamaService.js          # [REUSED] Supports per-call modelOverride & think: false
│   │   │   ├── agentRunner.js            # [REUSED] Shared 2-pass tool loop + shortCircuit hook
│   │   │   ├── inventoryClientService.js # [REUSED]
│   │   │   ├── supplierClientService.js  # [NEW] Parallel HTTP client + deterministic comparison/filter/ranking logic
│   │   │   ├── routerAgent/              # [NEW]
│   │   │   │   ├── routerAgentService.js # [NEW] Registry orchestrator + tolerant JSON/fallback + combined parallel SSE status
│   │   │   │   └── prompt.js             # [NEW] Router & hybrid synthesis prompt builders
│   │   │   ├── inventoryAgent/           # [REUSED]
│   │   │   └── supplierAgent/            # [NEW]
│   │   │       ├── supplierAgentService.js # [NEW] Supplier tool strategy using agentRunner + balanced phrasing temperature
│   │   │       └── prompt.js             # [NEW] Balanced Supplier prompt (deterministic facts + natural phrasing/trade-offs)
│   │   ├── controllers/
│   │   │   └── managerController.js      # [UPDATED] Delegates to routerAgentService with SSE status stream
│   │   ├── routes/
│   │   │   └── managerRoutes.js          # [REUSED]
│   │   └── app.js                        # [UPDATED] GET /api/health maps dynamically over router + agentRegistry
│   └── tests/
│       └── services/
│           ├── guardrails.test.js             # [REUSED]
│           ├── ollamaService.test.js          # [REUSED]
│           ├── agentRunner.test.js            # [REUSED]
│           ├── inventoryClientService.test.js # [REUSED]
│           ├── inventoryAgentService.test.js  # [REUSED]
│           ├── supplierClientService.test.js  # [NEW] Covers stock lookup, filters, totals, leaders, ties & offline fallback
│           ├── supplierAgentService.test.js   # [NEW] Covers all 3 supplier tools via agentRunner
│           └── routerAgentService.test.js     # [NEW] Covers routing, JSON fallback recovery, single & parallel SSE status, greetings & synthesis
└── inventory-fe/                         # [REUSED] Dynamic badge works out-of-the-box; optionally adds supplier quick chips (No UI tests)
```

---

## 6. Step-by-Step Implementation & Testing Plan

### Phase 1: `json-server` Mock Suppliers (`suppliers/`)
1. Add `json-server` dependency and update root `package.json` so `npm start` launches `BE` (`:4001`), `SUP1` (`json-server` on `:4003`), `SUP2` (`json-server` on `:4004`), `MANAGER` (`:4002`), and `UI` (`:5173`).
2. Populate `suppliers/apex-supply.json` and `suppliers/vanguard-wholesale.json` with matching titles across the catalog and complementary wholesale stock, pricing, and lead times.

### Phase 2: `supplierAgent/`, `routerAgent/` & Dynamic Status Wiring
1. Create `supplierClientService.js` with parallel fetching, normalized product matching, status filtering, and deterministic `compareSupplierStocks(productName?)`.
2. Create `supplierTools.js`, `supplierAgent/prompt.js`, and `supplierAgentService.js` exposing `{ id, name, model, handleQuery }` with deterministic data and natural, varied phrasing.
3. Create `routerTools.js`, `routerAgent/prompt.js`, and `routerAgentService.js` using `agentRegistry`, tolerant JSON parsing + deterministic domain fallback, and combined parallel hybrid SSE status labels.
4. Update `managerController.js` and `app.js` (`GET /api/health` dynamically mapping over `agentRegistry`).

### Phase 3: Backend Service Coverage, Git Transfer & Manual UI Verification
1. **Testing Scope (Backend Services Only):** Run `npm run test:coverage` across `inventory-be` and `inventory-manager` services only—**`inventory-fe` is excluded** from automated unit testing and coverage. Confirm $\ge 90\%$ overall coverage without the `Uncovered Line #s` column.
2. **Git Transfer Check:** Push Lab 2 from personal laptop to GitHub; on work laptop, pull latest changes, sync `.env` from `.env.example`, and run `npm start` to verify `json-server` instances (`:4003`, `:4004`), `inventory-be` (`:4001`, idempotent seed), `inventory-manager` (`:4002`), and `inventory-fe` (`:5173`) come up cleanly.
3. **Manual UI Verification (`http://localhost:5173`):**
   * *"which supplier has elden ring stock?"* and *"do you have elden ring stock?"* -> route cleanly (no false router fallback), use normalized matching, and report grounded results.
   * *"which supplier has minecraft stock?"* -> routes to `Supplier Agent` (never `Inventory Agent` alone with an unrequested in-stock dump) and explicitly states whether Minecraft was found or not found in supplier stock.
   * *"Which supplier has more GTA 6 stock?"* -> badge transitions `Ready` -> `Router Agent - {ROUTER_MODEL}` -> `Supplier Agent - {SUPPLIER_MODEL}` -> `Ready`; reports exact `stockLeader`, unit counts, and natural trade-off/comparison commentary.
   * *"We are low on GTA 6—check our stock and which supplier can restock it fastest."* -> badge shows combined parallel label (`Inventory Agent + Supplier Agent - llama3.2:3b`) -> `Router Agent - {ROUTER_MODEL}` -> `Ready`.
   * Change `SUPPLIER_MODEL` in root `./.env` and save -> verify `--watch-path=../.env` restarts `inventory-manager` and updates `/api/health` + the `inventory-fe` badge immediately.