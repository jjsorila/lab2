// Opt-in live checks. Requires the five local services; --chat additionally requires installed Ollama models.
import assert from 'node:assert/strict';
import { createSupplierConfig } from '../inventory-manager/src/config/suppliers.js';
import { createSupplierClientService } from '../inventory-manager/src/services/supplierClientService.js';
const manager = `http://127.0.0.1:${process.env.INVENTORY_MANAGER_PORT || 4002}`;
const backend = process.env.INVENTORY_BE_URL || 'http://localhost:4001';
async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, url); return response.json();
}
const health = await json(`${manager}/api/health`);
assert.deepEqual(health.agents.map((agent) => agent.id), ['router_agent', 'inventory_agent', 'supplier_agent']);
assert(health.agents.every((agent) => agent.model));
const suppliers = createSupplierConfig();
for (const supplier of suppliers) {
  const products = await json(`${supplier.url}/products`); assert.equal(products.length, 5);
  assert.equal((await fetch(`${supplier.url}/products`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 405);
}
const client = createSupplierClientService({ suppliers });
const gta = await client.compareSupplierStocks('gta6');
assert(gta.comparisonComplete); assert.equal(gta.stockGap, 35); assert.equal(gta.stockLeader, suppliers[1].name);
const totals = await client.compareSupplierStocks();
assert.deepEqual(totals.suppliers.map((supplier) => supplier.totalUnits), [140, 175]);
assert.deepEqual(totals.suppliers.map((supplier) => supplier.outOfStockCount), [1, 1]);
assert.deepEqual(totals.suppliers.map((supplier) => supplier.averageWholesalePrice), [38.6, 36.9]);
assert.deepEqual(totals.suppliers.map((supplier) => supplier.averageLeadTimeDays), [3.2, 2.4]);
assert((await client.getSupplierProductStock('elden, ring!')).suppliers.every((supplier) => supplier.found && supplier.available));
const filtered = await client.listSupplierInventories('out_of_stock');
assert.deepEqual(filtered.suppliers.map((supplier) => supplier.products.map((item) => item.name)), [['Hogwarts Legacy'], ['Call of Duty']]);
assert(filtered.suppliers.every((supplier) => supplier.products.every((item) => item.available === false)));
assert.equal((await client.compareSupplierStocks('elden ring', 'price')).metricLeader, suppliers[1].name);
assert.equal((await client.compareSupplierStocks('elden ring', 'lead_time')).metricLeader, suppliers[0].name);
assert.equal(totals.comparisons.find((item) => item.sku === 'GAME-R6').stockLeader, 'Tie');
const partial = createSupplierClientService({ suppliers: [suppliers[0], { ...suppliers[1], url: 'http://127.0.0.1:1' }] });
assert.deepEqual((await partial.compareSupplierStocks('GTA6')).suppliers.map((item) => item.reachable), [true, false]);
assert.equal((await partial.compareSupplierStocks()).overallStockLeader, null);
await json(`${backend}/api/products/summary`);
assert.equal((await fetch(`${manager}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '' }) })).status, 400);
assert.equal((await fetch(`http://127.0.0.1:${process.env.INVENTORY_FE_PORT || 5173}`)).status, 200);
console.log('PASS: five-service startup, registry health, read-only supplier APIs, normalized lookup, totals, ties, partial outage, input validation, and UI HTTP response.');
if (!process.argv.includes('--chat') && !process.argv.includes('--updated') && !process.argv.includes('--priority') && !process.argv.includes('--scope')) process.exit();
const elden = (await json(`${backend}/api/products/search?name=elden%20ring`)).find((item) => item.name === 'Elden Ring');
const cases = process.argv.includes('--scope') ? [
  { query: 'List all supplies from Apex Supply', routes: ['delegate_to_supplier_agent'], fragments: [suppliers[0].name, 'GTA 6', 'Elden Ring', 'Hogwarts Legacy', 'Rainbow Six', 'Call of Duty'], exclude: [suppliers[1].name] },
  { query: 'What is the price of Elden Ring at Apex Supply?', routes: ['delegate_to_supplier_agent'], fragments: ['Elden Ring', '$39.99'], exclude: [suppliers[1].name, 'not found'] },
  { query: 'Tell me whether hogwartslegacy is available from Apex Supply.', routes: ['delegate_to_supplier_agent'], fragments: ['Hogwarts Legacy', '0 units (Out of Stock)'], exclude: [suppliers[1].name, 'not found'] }
] : process.argv.includes('--priority') ? [
  { query: 'which supplier has minecraft stock?', routes: ['delegate_to_supplier_agent'], fragments: [], missing: 'minecraft', exclude: totals.suppliers.flatMap((supplier) => supplier.products.map((item) => item.name)) },
  { query: 'Which supplier has more GTA 6 stock?', routes: ['delegate_to_supplier_agent'], fragments: ['GTA 6', '40 units', '75 units', suppliers[1].name], exclude: ['$', 'days', 'SKU:'] },
  { query: 'Which supplier is cheaper for Elden Ring?', routes: ['delegate_to_supplier_agent'], fragments: ['$39.99', '$38.50', `Lowest wholesale quote: ${suppliers[1].name}`], exclude: ['units', 'days'] },
  { query: 'Which supplier is fastest for Elden Ring?', routes: ['delegate_to_supplier_agent'], fragments: ['listed lead time: 2 days', 'listed lead time: 4 days', `Shortest listed lead time with stock: ${suppliers[0].name}`], exclude: ['$', 'guarantee'] },
  { query: 'Who is the best supplier?', routes: ['delegate_to_supplier_agent'], fragments: ['Are you prioritizing wholesale price, stock, or listed lead time?'] },
  { query: 'Hello!', routes: [], fragments: [] },
  { query: 'We are low on GTA 6—check our stock and which supplier can restock it fastest.', routes: ['delegate_to_inventory_agent', 'delegate_to_supplier_agent'], fragments: ['GTA 6', '3 units', suppliers[1].name], hybrid: true }
] : process.argv.includes('--updated') ? [
  { query: 'which supplier has elden ring stock?', routes: ['delegate_to_supplier_agent'], fragments: ['Elden Ring', '60 units', '45 units'] },
  { query: 'do you have elden ring stock?', routes: ['delegate_to_inventory_agent'], fragments: ['Elden Ring', `${elden.stock} units`] },
  { query: 'List only out-of-stock supplier games.', routes: ['delegate_to_supplier_agent'], tools: ['list_supplier_inventories'], fragments: ['Showing Out of Stock: 1', 'Hogwarts Legacy', 'Call of Duty'], exclude: ['Elden Ring'] },
  { query: 'Which supplier is cheaper for Elden Ring? Compare wholesale prices.', routes: ['delegate_to_supplier_agent'], tools: ['compare_supplier_stocks'], fragments: ['Lowest wholesale quote', suppliers[1].name, '$38.50'] }
] : [
  { query: 'Hello!', routes: [], fragments: [] },
  { query: 'Which supplier has more GTA 6 stock?', routes: ['delegate_to_supplier_agent'], tools: ['compare_supplier_stocks'], fragments: [suppliers[0].name, suppliers[1].name, '35 units', '75 units'] },
  { query: 'Which supplier has more total stock? Compare supplier inventories and list their out-of-stock games.', routes: ['delegate_to_supplier_agent'], tools: ['compare_supplier_stocks'], fragments: ['140 total units', '175 total units', 'Hogwarts Legacy', 'Call of Duty'] },
  { query: 'We are low on GTA 6—check our stock and which supplier can restock it fastest.', routes: ['delegate_to_inventory_agent', 'delegate_to_supplier_agent'], fragments: ['GTA 6', '3 units', suppliers[1].name], hybrid: true }
];
for (const test of cases) {
  const start = Date.now();
  const response = await fetch(`${manager}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: test.query }), signal: AbortSignal.timeout(300000)
  });
  assert.equal(response.status, 200);
  const raw = await response.text();
  const events = raw.split('\n\n').flatMap((frame) => {
    const lines = frame.split('\n'), type = lines.find((line) => line.startsWith('event: '))?.slice(7), data = lines.find((line) => line.startsWith('data: '))?.slice(6);
    return data ? [{ type, data: JSON.parse(data) }] : [];
  });
  assert(!events.some((event) => event.type === 'error'), raw);
  const done = events.find((event) => event.type === 'done'); assert(done, raw);
  assert.deepEqual([...done.data.routesUsed].sort(), [...test.routes].sort(), raw);
  if (!test.routes.length) assert.deepEqual(done.data.toolsUsed, [], raw);
  for (const tool of test.tools || []) assert(done.data.toolsUsed.includes(tool), raw);
  for (const fragment of test.fragments) assert(done.data.reply.includes(fragment), raw);
  for (const fragment of test.exclude || []) assert(!done.data.reply.includes(fragment), raw);
  if (test.missing) { assert(done.data.reply.toLowerCase().includes(test.missing), raw); assert(/not in|not found|no .*match/i.test(done.data.reply), raw); }
  const statuses = events.filter((event) => event.type === 'status').map((event) => event.data);
  assert.equal(statuses[0].agent, 'Router Agent'); assert.equal(statuses.at(-1).state, 'ready');
  if (test.hybrid) {
    assert(statuses.some((status) => status.label.includes('Inventory Agent + Supplier Agent')));
    assert.equal(statuses.at(-2).agent, 'Router Agent');
  }
  assert.equal(events.filter((event) => event.type === 'token').map((event) => event.data.text).join(''), done.data.reply);
  console.log(`PASS CHAT (${((Date.now() - start) / 1000).toFixed(1)}s): ${test.query}\n${done.data.reply}\n`);
}
