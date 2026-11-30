# Inventory & Supplier Portal - Lab 2

A local, read-only game inventory portal built with React, Express, PostgreSQL/Sequelize, and Ollama. Two local json-server APIs provide fictional supplier catalogs.

## Key concept

The Router Agent sends each question to the right specialist:

| Agent | Responsibility |
| --- | --- |
| Router | Route requests and answer greetings or capability questions |
| Inventory | Check internal store stock, retail prices, and inventory summaries |
| Supplier | Check supplier stock, wholesale quotes, and listed lead times |

Questions involving both store and supplier data run both specialists in parallel. The UI displays the active agents and models through server-sent events (SSE).

Models interpret requests and select tools. Backend code calculates totals, gaps, rankings, and comparisons. Supplier replies use verified tool results directly; hybrid replies preserve each specialist's answer under its own label.

## What's new in Lab 2

- **Multi-agent routing:** Inventory, Supplier, or both, with configurable models and live status badges.
- **Supplier catalogs:** Apex Supply and Vanguard Wholesale expose local, read-only product APIs.
- **Supplier-specific answers:** "List all supplies from Apex Supply" queries and displays only Apex.
- **Reliable game lookup:** Game names and SKUs resolve against actual catalogs, with normalized spacing, punctuation, and case. Clear requested titles override incorrect model-written lookup names.
- **Relevant comparisons:** Show requested stock, wholesale prices, or listed lead times. An unspecified "best supplier" question asks for a priority.
- **Clear data boundaries:** Missing products, zero stock, and unavailable suppliers remain distinct. Incomplete comparisons withhold an overall winner; listed lead times are estimates, not delivery promises.

## Quick start

Requires **Node.js 22.12+**, **PostgreSQL**, and **Ollama**. Run commands from the repository root.

1. Run `npm install`.
2. Use the root `.env` for all workspaces. If absent, copy `.env.example`; set your database credentials and installed model names.
3. Start PostgreSQL, then run `npm run setup:db` to create the configured database if needed. The database user needs permission to create it, or you can provision it yourself.
4. Start Ollama and install the default models:

   ```sh
   ollama pull qwen2.5:3b
   ollama pull llama3.2:3b
   ```

5. Run `npm start` and open **http://localhost:5173**. Press **Ctrl+C** to stop.

Startup runs five services: inventory backend (**4001**), manager (**4002**), Apex (**4003**), Vanguard (**4004**), and frontend (**5173**). The backend syncs tables and seeds missing sample SKUs automatically; existing records are preserved. Set `SEED_ON_START=false` to disable seeding.

## Configuration

All settings live in the root `.env`; see [.env.example](.env.example).

- **Database:** Change `DB_NAME`, `DB_USER`, `DB_PASSWORD`, and connection settings. If `DATABASE_URL` is set, it takes precedence; update it too.
- **Models:** Set `ROUTER_MODEL`, `INVENTORY_MODEL`, and `SUPPLIER_MODEL` independently. The default backend watcher reloads root `.env` changes.
- **Suppliers:** Configure supplier names, URLs, and ports. Keep URLs consistent with their ports; restart the app after port changes.
- **Catalog data:** Edit the JSON files in [suppliers/](suppliers/) and restart the corresponding supplier process.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start all five services |
| `npm start -- --no-watch` | Start without backend file watching |
| `npm run setup:db` | Create the configured database if absent |
| `npm run seed` | Insert missing sample inventory records |
| `npm test` | Run isolated backend tests |
| `npm run test:coverage` | Check backend coverage against the 90% thresholds |
| `npm run build` | Build the frontend |
| `npm run start:supplier:apex` | Start Apex independently |
| `npm run start:supplier:vanguard` | Start Vanguard independently |

With the app running, use `node --env-file=.env scripts/verify-lab2.js --scope` to check supplier-specific listings and game lookups through the live app. Use `--priority` for routing, comparisons, greetings, and hybrid checks. Live chat checks require the configured Ollama models.

## More details

- [Lab 2 PLAN.md](<Lab 2 PLAN.md>): architecture and implementation rules.
- [TEST_PROMPTS.md](TEST_PROMPTS.md): sample questions and expected behavior.
- [LAB2_VERIFICATION.md](LAB2_VERIFICATION.md): test results and verification notes.
- [CONSTITUTION.md](CONSTITUTION.md): project engineering rules.

The app is intended for local use, has no authentication, and uses fictional sample data. A production frontend build needs an API reverse proxy to the manager.
