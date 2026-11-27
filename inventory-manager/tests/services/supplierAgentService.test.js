import { it, expect, vi } from 'vitest';
import { createSupplierAgentService } from '../../src/services/supplierAgent/supplierAgentService.js';
import { createSupplierTools, supplierToolDefinitions } from '../../src/tools/supplierTools.js';
import { formatSupplierReply } from '../../src/services/supplierAgent/formatReply.js';
import { buildSupplierSystemPrompt } from '../../src/services/supplierAgent/prompt.js';
import { createAgentRunnerService } from '../../src/services/agentRunner.js';
const item = { name: 'Game', stock: 0, wholesalePrice: 10.25, leadTimeDays: 3 };
const supplier = { supplier: 'North', reachable: true, products: [item], totalUnits: 0, inStockCount: 0, outOfStockItems: [item] };
const comparison = { productName: 'Game', suppliers: [{ ...supplier, ...item, found: true }], comparisonComplete: true, stockLeader: 'North', stockGap: 0, priceLeader: 'North', fastestDelivery: null };
it('defines and wires all three supplier tools with cancellation', async () => {
  expect(supplierToolDefinitions).toHaveLength(3);
  const supplierClient = { getSupplierProductStock: vi.fn(), compareSupplierStocks: vi.fn(), listSupplierInventories: vi.fn() };
  const { handlers } = createSupplierTools({ supplierClient });
  const signal = new AbortController().signal;
  await handlers.get_supplier_product_stock({ productName: 'Game' }, { signal }); expect(supplierClient.getSupplierProductStock).toHaveBeenCalledWith('Game', signal);
  await handlers.compare_supplier_stocks({}, { signal }); expect(supplierClient.compareSupplierStocks).toHaveBeenCalledWith(undefined, signal);
  for (const productName of [null, '', '   ']) { await handlers.compare_supplier_stocks({ productName }, { signal }); expect(supplierClient.compareSupplierStocks).toHaveBeenLastCalledWith(undefined, signal); }
  await handlers.compare_supplier_stocks({ productName: 'GTA 6' }, { signal }); expect(supplierClient.compareSupplierStocks).toHaveBeenLastCalledWith('GTA 6', signal);
  await handlers.list_supplier_inventories({}, { signal }); expect(supplierClient.listSupplierInventories).toHaveBeenCalledWith(signal);
});
it('exposes the strategy, live model, supplier names and sanitized history', async () => {
  const agentRunner = { run: vi.fn().mockResolvedValue({ reply: 'fallback', toolsUsed: [] }) };
  const env = { SUPPLIER_MODEL: 'one' }, names = ['Renamed North', 'South'];
  const agent = createSupplierAgentService({ agentRunner, tools: {}, supplierNames: names, env });
  expect(agent.id).toBe('supplier_agent'); expect(agent.model).toBe('one'); env.SUPPLIER_MODEL = 'two';
  const onStatus = vi.fn();
  expect(await agent.handleQuery(' stock\u0000 ', [{ role: 'system', content: 'bad' }], { onStatus })).toMatchObject({ reply: 'fallback' });
  expect(onStatus).toHaveBeenCalledWith({ state: 'active', agent: 'Supplier Agent', model: 'two', label: 'Supplier Agent - two' });
  expect(agentRunner.run).toHaveBeenCalledWith(expect.objectContaining({ model: 'two', history: [], query: 'stock', systemPrompt: expect.stringContaining('Renamed North') }));
  await agent.handleQuery('stock');
  expect(agentRunner.run.mock.lastCall[0].shortCircuit([{ result: { complete: true, found: true } }])).toBeNull();
  expect(agentRunner.run.mock.lastCall[0].shortCircuit([{ name: 'get_supplier_product_stock', result: { ...comparison, found: false } }])).toContain('Game:');
  await expect(agent.handleQuery('')).rejects.toMatchObject({ status: 400 });
  expect(buildSupplierSystemPrompt()).toContain('GROUNDING_RULES');
});
it('uses injected models and formats tool results without trusting generated numbers', async () => {
  const event = { name: 'get_supplier_product_stock', result: comparison };
  const agentRunner = { run: vi.fn(async ({ onTool }) => { await onTool(event); return { reply: '999 invented copies', toolsUsed: [event.name] }; }) };
  const agent = createSupplierAgentService({ agentRunner, tools: {}, model: 'injected', env: {} });
  expect(agent.model).toBe('injected'); const onTool = vi.fn();
  expect((await agent.handleQuery('stock', [], { onTool })).reply).toContain('0 units (Out of Stock)'); expect(onTool).toHaveBeenCalledWith(event);
  await agent.handleQuery('stock');
  await expect(createSupplierAgentService({ agentRunner, tools: {}, env: {} }).handleQuery('stock')).rejects.toThrow('SUPPLIER_MODEL');
});
it('formats product comparisons, totals, empty catalogs, ambiguities and offline warnings', () => {
  const format = (name, result) => formatSupplierReply([{ name, result }]);
  expect(format('get_supplier_product_stock', comparison)).toContain('None (all suppliers out of stock)');
  expect(format('compare_supplier_stocks', { ...comparison, fastestDelivery: 'North' })).toContain('Fastest delivery with stock available: North');
  const incomplete = { ...comparison, comparisonComplete: false, message: 'Incomplete', suppliers: [{ supplier: 'North', reachable: false, error: 'offline' }, { supplier: 'South', reachable: true, found: false, message: 'Ambiguous', ambiguous: true, matches: ['One', 'Two'] }] };
  expect(format('get_supplier_product_stock', incomplete)).toContain('Options: One, Two');
  incomplete.suppliers[1].ambiguous = false; expect(format('get_supplier_product_stock', incomplete)).not.toContain('Options:');
  expect(format('list_supplier_inventories', { complete: true, suppliers: [supplier] })).toContain('Out of Stock: Game');
  const full = { complete: true, suppliers: [{ ...supplier, outOfStockItems: [], products: [] }], overallStockLeader: 'North', comparisons: [comparison] };
  expect(format('compare_supplier_stocks', full)).toContain('Out of Stock: None');
  full.complete = false; full.overallStockLeader = null; full.suppliers = [{ supplier: 'South', reachable: false, error: 'offline' }];
  expect(format('compare_supplier_stocks', full)).toContain('Not computed (supplier data incomplete)');
  expect(format('list_supplier_inventories', full)).toContain('unavailable catalogs are not counted as zero stock');
  expect(format('unknown', {})).toBe(''); expect(formatSupplierReply([])).toBe('');
  expect(formatSupplierReply([{ name: 'get_supplier_product_stock', result: comparison }, { name: 'compare_supplier_stocks', result: comparison }])).toBe(format('get_supplier_product_stock', comparison));
});
it('uses the unchanged runner short-circuit hook for outages before a second model pass', async () => {
  const result = { ...comparison, complete: false, comparisonComplete: false, message: 'Comparison incomplete', suppliers: [{ supplier: 'North', reachable: false, error: 'offline' }] };
  const ollamaService = { chat: vi.fn().mockResolvedValue({ tool_calls: [{ function: { name: 'compare_supplier_stocks', arguments: {} } }] }) };
  const tools = createSupplierTools({ supplierClient: { compareSupplierStocks: vi.fn().mockResolvedValue(result) } });
  const agent = createSupplierAgentService({ model: 'worker', tools, agentRunner: createAgentRunnerService({ ollamaService }) });
  expect(await agent.handleQuery('supplier stock')).toMatchObject({ shortCircuited: true, reply: expect.stringContaining('unavailable') });
  expect(ollamaService.chat).toHaveBeenCalledTimes(1);
});
