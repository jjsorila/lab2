import { it, expect, vi } from 'vitest';
import { requestedSupplierProduct, scopeSupplierResults } from '../../src/services/supplierAgent/queryScope.js';
import { formatSupplierReply } from '../../src/services/supplierAgent/formatReply.js';
import { createSupplierAgentService } from '../../src/services/supplierAgent/supplierAgentService.js';
import { createSupplierTools } from '../../src/tools/supplierTools.js';
const found = { productName: 'Game', complete: true, found: true, comparisonComplete: true, stockLeader: 'North', stockGap: 0, priceLeader: 'North', fastestDelivery: 'North', suppliers: [{ supplier: 'North Supply', reachable: true, found: true, name: 'Game', stock: 5, wholesalePrice: 10, leadTimeDays: 2 }] };
it('identifies named-title questions without turning catalog requests into product names', () => {
  expect(requestedSupplierProduct('which supplier has minecraft stock?')).toBe('minecraft');
  for (const query of ['Show offers for Minecraft.', 'Compare Minecraft stock across suppliers', 'Minecraft stock?', 'Check "Minecraft" please']) expect(requestedSupplierProduct(query)).toBe('Minecraft');
  expect(requestedSupplierProduct('Which supplier has more GTA 6 stock?')).toBe('GTA 6');
  expect(requestedSupplierProduct('We are low on GTA 6—check our stock and which supplier can restock it fastest.')).toBe('GTA 6');
  for (const query of ['List all supplier games', 'Which supplier has more total stock?', 'Compare suppliers', 'Compare GTA 6 and Elden Ring stock', 'no title', `Show offers for ${'x'.repeat(201)}`]) expect(requestedSupplierProduct(query)).toBeNull();
});
it('scopes facts to the requested title and prefers a comparison over duplicate lookups', () => {
  const lookup = { name: 'get_supplier_product_stock', result: found };
  const compare = { name: 'compare_supplier_stocks', result: found };
  const catalog = { name: 'list_supplier_inventories', result: {} };
  expect(scopeSupplierResults([catalog, lookup], 'game')).toEqual([lookup]);
  expect(scopeSupplierResults([lookup, compare], 'Game')).toEqual([compare]);
  expect(scopeSupplierResults([catalog], 'Minecraft')).toEqual([]);
  expect(scopeSupplierResults([catalog, lookup], null, 'a specific title')).toEqual([lookup]);
  expect(scopeSupplierResults([catalog, lookup], null, 'list all games')).toEqual([catalog, lookup]);
});
it('selects tools once at zero temperature and renders only requested stock facts', async () => {
  const ollamaService = { chat: vi.fn().mockResolvedValue({ content: '999 invented units', tool_calls: [{ function: { name: 'get_supplier_product_stock', arguments: { productName: 'Game' } } }] }) };
  const tools = createSupplierTools({ supplierClient: { listSupplierInventories: vi.fn().mockResolvedValue({ suppliers: [] }), getSupplierProductStock: vi.fn().mockResolvedValue(found) } });
  const agent = createSupplierAgentService({ model: 'worker', ollamaService, tools });
  const result = await agent.handleQuery('Which supplier has Game stock?');
  expect(result.shortCircuited).toBe(true);
  expect(result.reply).toContain('5 units');
  for (const extra of ['999', '$', 'days', 'SKU:']) expect(result.reply).not.toContain(extra);
  expect(ollamaService.chat).toHaveBeenCalledTimes(1);
  expect(ollamaService.chat.mock.lastCall[0].temperature).toBe(0);
});
it('forces the requested title lookup and prevents a model-selected catalog from replacing a missing game', async () => {
  const missing = { productName: 'Minecraft', found: false, complete: true, comparisonComplete: false, message: 'Minecraft was not found.', suppliers: [{ supplier: 'North Supply', reachable: true, found: false, message: 'Minecraft is not in this supplier catalog.' }] };
  const supplierClient = { listSupplierInventories: vi.fn().mockResolvedValue({ complete: true, suppliers: [] }), getSupplierProductStock: vi.fn().mockResolvedValue(missing) };
  const ollamaService = { chat: vi.fn().mockResolvedValue({ tool_calls: [{ function: { name: 'list_supplier_inventories', arguments: {} } }] }) };
  const agent = createSupplierAgentService({ model: 'worker', ollamaService, tools: createSupplierTools({ supplierClient }) });
  const result = await agent.handleQuery('Which supplier has Minecraft stock?');
  expect(supplierClient.getSupplierProductStock).toHaveBeenCalledWith('Minecraft', undefined);
  expect(result).toMatchObject({ shortCircuited: true, reply: expect.stringContaining('Minecraft was not found') });
  expect(result.reply).not.toContain('catalog totals'); expect(ollamaService.chat).toHaveBeenCalledTimes(1);
});
it('clarifies an unspecified best supplier before selecting tools', async () => {
  const agentRunner = { run: vi.fn().mockResolvedValue({ reply: 'verified', toolsUsed: [] }) };
  const agent = createSupplierAgentService({ model: 'worker', agentRunner, tools: {} });
  expect((await agent.handleQuery('Who is the best supplier for Game?')).reply).toBe('Are you prioritizing wholesale price, stock, or listed lead time?');
  expect(agentRunner.run).not.toHaveBeenCalled();
  await agent.handleQuery('Who has the best wholesale price for Game?');
  expect(agentRunner.run).toHaveBeenCalledTimes(1);
});
it('shows only requested metrics and bases tradeoffs on complete precomputed leaders', () => {
  const result = { ...found, stockLeader: 'South', stockGap: 3, priceLeader: 'North', fastestDelivery: 'South', suppliers: [
    { supplier: 'North', reachable: true, found: true, sku: 'N-G', stock: 5, wholesalePrice: 10, leadTimeDays: 2 },
    { supplier: 'South', reachable: true, found: true, sku: 'S-G', stock: 8, wholesalePrice: 12, leadTimeDays: 1 }
  ] };
  const render = (query, data = result) => formatSupplierReply([{ name: 'compare_supplier_stocks', result: data }], { query });
  const price = render('Which supplier is cheaper for Game?');
  expect(price).toContain('$10.00'); expect(price).toContain('Lowest wholesale quote: North');
  expect(price).not.toMatch(/units|days|SKU:/);
  const time = render('Which supplier is fastest for Game?');
  expect(time).toContain('listed lead time: 1 day'); expect(time).toContain('Shortest listed lead time with stock: South'); expect(time).not.toMatch(/\$|units/);
  expect(render('Compare Game stock')).toContain('stock gap: 3 units');
  expect(render('Show Game SKU')).toContain('SKU: N-G');
  expect(render('Compare Game price and lead time')).toContain('North has the lower wholesale quote; South has the shorter listed lead time');
  const tie = render('Compare Game price and lead time', { ...result, priceLeader: 'Tie', fastestDelivery: 'Tie' });
  expect(tie).toContain('Lowest wholesale quote: Tie'); expect(tie).not.toContain('has the lower');
  const incomplete = render('Compare Game price and lead time', { ...result, complete: false, suppliers: [result.suppliers[0], { supplier: 'South', reachable: false }] });
  expect(incomplete).toContain('No overall winner could be verified'); expect(incomplete).not.toContain('Lowest wholesale quote:');
  expect(incomplete).not.toContain('has the lower');
});
it('keeps catalog totals concise and distinguishes filtered items from full-catalog summaries', () => {
  const row = { name: 'Game', stock: 5, wholesalePrice: 10, leadTimeDays: 2 };
  const supplier = { supplier: 'North', reachable: true, products: [row], totalUnits: 5, inStockCount: 1, outOfStockCount: 0, outOfStockItems: [], averageWholesalePrice: 10, averageLeadTimeDays: 2, matchedProductCount: 1 };
  const full = { complete: true, suppliers: [supplier], overallStockLeader: 'North', comparisons: [] };
  const render = (name, result, query) => formatSupplierReply([{ name, result }], { query });
  expect(render('compare_supplier_stocks', full, 'Which supplier has more total stock?')).not.toContain('Game');
  const filtered = render('list_supplier_inventories', { ...full, filterStatus: 'in_stock' }, 'List in-stock supplier games');
  expect(filtered).toContain('Showing In Stock: 1'); expect(filtered).not.toContain('total units');
  expect(render('compare_supplier_stocks', { ...full, overallStockLeader: null }, 'total stock')).toContain('Not computed');
  expect(render('compare_supplier_stocks', { ...full, overallPriceLeader: null, overallFastestDelivery: null }, 'average price and lead time')).toContain('empty or incomplete catalogs');
});
