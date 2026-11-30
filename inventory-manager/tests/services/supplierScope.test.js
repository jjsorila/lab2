import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSupplierClientService } from '../../src/services/supplierClientService.js';
import { createSupplierTools } from '../../src/tools/supplierTools.js';
import { createSupplierAgentService } from '../../src/services/supplierAgent/supplierAgentService.js';
import { requestedSupplierProduct } from '../../src/services/supplierAgent/queryScope.js';
const catalogs = ['apex-supply', 'vanguard-wholesale'].map((file) => JSON.parse(readFileSync(new URL('../../../suppliers/' + file + '.json', import.meta.url))).products);
const suppliers = [{ name: 'Apex Supply', url: 'http://apex' }, { name: 'Vanguard Wholesale', url: 'http://vanguard' }];
function setup(offline = false) {
  const fetchImpl = vi.fn(async (url) => {
    if (offline && url.includes('vanguard')) throw new Error('offline');
    return { ok: true, json: async () => catalogs[url.includes('apex') ? 0 : 1] };
  });
  const client = createSupplierClientService({ suppliers, fetchImpl });
  // Deliberately wrong tool arguments must not replace the explicitly requested title.
  const ollamaService = { chat: vi.fn().mockResolvedValue({ tool_calls: [{ function: { name: 'get_supplier_product_stock', arguments: { productName: 'Invented Game' } } }] }) };
  const agent = createSupplierAgentService({ model: 'worker', supplierNames: suppliers.map((s) => s.name), ollamaService, tools: createSupplierTools({ supplierClient: client }) });
  return { agent, client, fetchImpl, ollamaService };
}
it('lists only Apex for the reported supplies request even when Vanguard is unavailable', async () => {
  const { agent, fetchImpl, ollamaService } = setup(true);
  const onTool = vi.fn();
  const result = await agent.handleQuery('List all supplies from Apex Supply', [], { onTool });
  expect(result.reply).toContain('Apex Supply:');
  for (const game of catalogs[0]) expect(result.reply).toContain(game.name);
  expect(result.reply).not.toMatch(/Vanguard|unavailable|incomplete/);
  expect(fetchImpl.mock.calls.every(([url]) => url === 'http://apex/products')).toBe(true);
  expect(ollamaService.chat).not.toHaveBeenCalled();
  expect(onTool).toHaveBeenCalledTimes(1);
});
it.each(suppliers.flatMap((supplier, index) => catalogs[index].map((game) => ({ supplier, game }))))('consistently finds $game.name at $supplier.name across question styles', async ({ supplier, game }) => {
  const { agent, fetchImpl } = setup();
  for (const query of [
    'What is the price of ' + game.name + ' at ' + supplier.name + '?',
    'Tell me whether ' + game.name.toLowerCase().replaceAll(' ', '') + ' is available from ' + supplier.name + '.'
  ]) {
    const { reply } = await agent.handleQuery(query, [{ role: 'assistant', content: game.name + ' was not found earlier.' }]);
    expect(reply).not.toMatch(/not found|not in|Invented Game/);
    expect(reply).toContain(game.name);
    expect(reply).toContain(supplier.name);
    expect(reply).not.toContain(suppliers.find((s) => s !== supplier).name);
    if (query.includes('price')) expect(reply).toContain('$' + game.wholesalePrice.toFixed(2));
    else expect(reply).toContain(game.stock + ' units');
  }
  expect(fetchImpl.mock.calls.every(([url]) => url === supplier.url + '/products')).toBe(true);
});
it('keeps full comparisons when both suppliers are requested', async () => {
  const { agent } = setup();
  const { reply } = await agent.handleQuery('Compare GTA 6 stock at Apex Supply and Vanguard Wholesale');
  expect(reply).toContain('40 units'); expect(reply).toContain('75 units');
  expect(reply).toContain('Stock leader: Vanguard Wholesale; stock gap: 35 units');
});
it('filters explicit availability lists and does not mistake a neighboring number for a known game', async () => {
  const { agent, client } = setup();
  const { reply } = await agent.handleQuery('Show available products from Apex Supply');
  expect(reply).not.toContain('Hogwarts Legacy'); expect(reply).toContain('GTA 6');
  const tools = createSupplierTools({ supplierClient: client });
  expect(await tools.resolveProduct('Is GTA 60 available?', 'GTA 60')).toBe('GTA 60');
  expect(await tools.resolveProduct('Compare GTA 6 and Elden Ring', null)).toBeNull();
  expect(await tools.resolveProduct('Check GAME-GTA6', null)).toBe('GTA 6');
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await expect(tools.resolveProduct('GTA 6', null, controller.signal)).rejects.toThrow('cancelled');
});
it('extracts names cleanly around named suppliers', () => {
  expect(requestedSupplierProduct('What is the price of Elden Ring at Apex Supply?', ['Apex Supply'])).toBe('Elden Ring');
  expect(requestedSupplierProduct('Does Apex Supply have GTA 6 stock?', ['Apex Supply'])).toBe('GTA 6');
});
