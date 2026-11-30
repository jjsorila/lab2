import { describe, it, expect, vi } from 'vitest';
import { createRouterAgentService } from '../../src/services/routerAgent/routerAgentService.js';
import { createRouterTools } from '../../src/tools/routerTools.js';
import { buildRouterSystemPrompt, buildRouterConversationPrompt } from '../../src/services/routerAgent/prompt.js';
const inv = 'delegate_to_inventory_agent', sup = 'delegate_to_supplier_agent';
const call = (name = inv, args = { query: 'stock' }) => ({ function: { name, arguments: args } });
function setup() {
  const inventory = { id: 'inventory_agent', name: 'Inventory Agent', model: 'worker', handleQuery: vi.fn().mockResolvedValue({ reply: 'Store: 3 units', toolsUsed: ['get_product_stock'] }) };
  const supplier = { id: 'supplier_agent', name: 'Supplier Agent', model: 'worker', handleQuery: vi.fn().mockResolvedValue({ reply: 'Supplier: 40 units', toolsUsed: ['compare_supplier_stocks'] }) };
  const agentRegistry = { [inv]: inventory, [sup]: supplier };
  const ollamaService = { chat: vi.fn().mockResolvedValue({ content: 'ungrounded' }) };
  const env = { ROUTER_MODEL: 'router' };
  const router = createRouterAgentService({ ollamaService, agentRegistry, supplierNames: ['Renamed North', 'South'], env });
  return { inventory, supplier, agentRegistry, ollamaService, router, env };
}
describe('router', () => {
  it('handles greetings directly and rejects empty input', async () => {
    const { router, inventory, ollamaService } = setup();
    ollamaService.chat.mockResolvedValue({ content: 'Hello! How can I help?' });
    expect(await router.handleQuery(' Hello! ', [{ role: 'assistant', content: '999 units' }])).toMatchObject({ routesUsed: [], toolsUsed: [], reply: expect.stringContaining('Hello!') });
    expect(ollamaService.chat).toHaveBeenCalledTimes(1);
    expect(ollamaService.chat.mock.lastCall[0]).toMatchObject({ temperature: 0.25 });
    expect(ollamaService.chat.mock.lastCall[0]).not.toHaveProperty('tools');
    expect(JSON.stringify(ollamaService.chat.mock.lastCall[0].messages)).not.toContain('999');
    expect(inventory.handleQuery).not.toHaveBeenCalled();
    await expect(router.handleQuery('')).rejects.toMatchObject({ status: 400 });
  });
  it('declines off-topic questions and suppresses ungrounded tool-free stock facts', async () => {
    const { router, ollamaService } = setup();
    expect((await router.handleQuery('Tell me a joke')).reply).toContain('I can help with game inventory');
    ollamaService.chat.mockResolvedValue({ tool_calls: [], content: '999 copies' });
    expect(await router.handleQuery('our stock')).toMatchObject({ reply: 'Store: 3 units', routesUsed: [inv] });
    expect(buildRouterSystemPrompt()).toContain('TOOL_RULES'); expect(buildRouterConversationPrompt()).toContain('GROUNDING_RULES');
  });
  it('falls back for failed or malformed conversation without delegating workers', async () => {
    const { router, ollamaService, supplier } = setup();
    for (const response of [{}, { content: '   ' }, { content: '```json {}' }, { content: '{}' }, { tool_calls: [call()] }]) {
      ollamaService.chat.mockResolvedValue(response);
      expect((await router.handleQuery('thanks')).reply).toContain('I can help');
    }
    ollamaService.chat.mockRejectedValue(new Error('offline'));
    expect((await router.handleQuery('what can you do?')).routesUsed).toEqual([]);
    expect(supplier.handleQuery).not.toHaveBeenCalled();
    const controller = new AbortController(); controller.abort(new Error('cancelled'));
    await expect(router.handleQuery('hi', [], { signal: controller.signal })).rejects.toThrow('cancelled');
  });
  it('delegates one worker with dynamic status and forwards sanitized context', async () => {
    const { router, inventory, supplier, ollamaService, env } = setup();
    env.ROUTER_MODEL = 'new-router'; expect(router.model).toBe('new-router'); expect(router.id).toBe('router_agent');
    ollamaService.chat.mockResolvedValue({ tool_calls: [call(inv, '{"query":"GTA 6 stock"}')] });
    const onStatus = vi.fn(), onTool = vi.fn(), signal = new AbortController().signal;
    const result = await router.handleQuery('our GTA 6 stock', [{ role: 'system', content: 'bad' }, { role: 'user', content: ' hi\u0000 ' }], { onStatus, onTool, signal });
    expect(result).toEqual({ reply: 'Store: 3 units', toolsUsed: ['get_product_stock'], routesUsed: [inv] });
    expect(inventory.handleQuery).toHaveBeenCalledWith('GTA 6 stock', [{ role: 'user', content: 'hi' }], { onTool, signal });
    expect(supplier.handleQuery).not.toHaveBeenCalled(); expect(onStatus.mock.calls.map(([event]) => event.label)).toEqual(['Router Agent - new-router', 'Inventory Agent - worker']);
    expect(ollamaService.chat.mock.lastCall[0].messages[0].content).toContain('Renamed North');
  });
  it('delegates suppliers only and uses the original query for omitted or repeated subqueries', async () => {
    const { router, supplier, ollamaService } = setup();
    ollamaService.chat.mockResolvedValue({ tool_calls: [call(sup, {})] });
    await router.handleQuery('supplier stock'); expect(supplier.handleQuery.mock.lastCall[0]).toBe('supplier stock');
    supplier.handleQuery.mockClear(); ollamaService.chat.mockResolvedValue({ tool_calls: [call(sup), call(sup, { query: 'other' })] });
    await router.handleQuery('all supplier stock'); expect(supplier.handleQuery).toHaveBeenCalledTimes(1); expect(supplier.handleQuery.mock.lastCall[0]).toBe('all supplier stock');
  });
  it('runs hybrid workers in parallel with one combined badge then direct router composition', async () => {
    const { router, inventory, supplier, ollamaService } = setup();
    let release; const latch = new Promise((resolve) => { release = resolve; });
    inventory.handleQuery.mockImplementation(async (_query, _history, options) => { expect(options).not.toHaveProperty('onStatus'); await latch; return { reply: 'Store: 3 units', toolsUsed: ['stock'] }; });
    supplier.handleQuery.mockImplementation(async () => { await latch; return { reply: 'Supplier: 40 units; source offline', toolsUsed: ['stock', 'supplier'] }; });
    ollamaService.chat.mockResolvedValueOnce({ tool_calls: [call(inv), call(sup)] });
    const onStatus = vi.fn(); const pending = router.handleQuery('check our stock and suppliers', [], { onStatus });
    await vi.waitFor(() => expect(supplier.handleQuery).toHaveBeenCalledTimes(1)); expect(inventory.handleQuery).toHaveBeenCalledTimes(1); release();
    const result = await pending;
    expect(result).toMatchObject({ routesUsed: [inv, sup], toolsUsed: ['stock', 'supplier'] });
    expect(result.reply).toContain('source offline'); expect(result.reply).not.toContain('999');
    expect(onStatus.mock.calls.map(([event]) => event.label)).toEqual(['Router Agent - router', 'Inventory Agent + Supplier Agent - worker', 'Router Agent - router']);
    expect(ollamaService.chat).toHaveBeenCalledTimes(1);
    expect(ollamaService.chat.mock.lastCall[0]).toMatchObject({ temperature: 0 });
  });
  it('labels distinct models, preserves healthy worker data, without another model call', async () => {
    const { router, supplier, ollamaService } = setup(); supplier.model = 'other'; supplier.handleQuery.mockRejectedValue(new Error('offline'));
    ollamaService.chat.mockResolvedValueOnce({ tool_calls: [call(inv), call(sup)] });
    const onStatus = vi.fn(); const result = await router.handleQuery('hybrid', [], { onStatus });
    expect(ollamaService.chat).toHaveBeenCalledTimes(1); expect(result.reply).toContain('Store: 3 units'); expect(result.reply).toContain('Supplier Agent is unavailable');
    expect(onStatus.mock.calls[1][0]).toMatchObject({ model: 'worker, other', label: 'Inventory Agent (worker) + Supplier Agent (other)' });
  });
  it('handles a single failed worker and propagates cancellation', async () => {
    const { router, inventory, ollamaService } = setup();
    ollamaService.chat.mockResolvedValue({ tool_calls: [call(inv)] }); inventory.handleQuery.mockRejectedValue(new Error('offline'));
    expect(await router.handleQuery('stock')).toMatchObject({ error: true, routesUsed: [inv] });
    const controller = new AbortController(); controller.abort(new Error('cancelled'));
    await expect(router.handleQuery('stock', [], { signal: controller.signal })).rejects.toThrow('cancelled');
    inventory.handleQuery.mockResolvedValue({ reply: 'stock', toolsUsed: [] });
    ollamaService.chat.mockResolvedValueOnce({ tool_calls: [call(inv), call(sup)] }).mockRejectedValueOnce(new Error('offline'));
    await expect(router.handleQuery('hybrid', [], { signal: controller.signal })).rejects.toThrow('cancelled');
  });
  it('rejects unknown, prototype and excessive delegation before running workers', async () => {
    const { router, inventory, ollamaService } = setup();
    for (const calls of [[call('unknown')], [call('constructor')], [null], Array(11).fill(call())]) {
      ollamaService.chat.mockResolvedValue({ tool_calls: calls }); expect((await router.handleQuery('stock')).routesUsed).toEqual([]);
    }
    expect(inventory.handleQuery).not.toHaveBeenCalled();
  });
  it('recovers malformed known-route arguments with the validated original query', async () => {
    const { router, inventory, ollamaService } = setup();
    for (const args of ['{bad', null, [], { query: '' }, { query: 'x'.repeat(1001) }]) {
      ollamaService.chat.mockResolvedValue({ tool_calls: [call(inv, args)] });
      expect((await router.handleQuery('our stock')).routesUsed).toEqual([inv]);
      expect(inventory.handleQuery.mock.lastCall[0]).toBe('our stock');
    }
  });
  it('accepts fenced and embedded JSON decisions and recovers free-text domain routes', async () => {
    const { router, inventory, supplier, ollamaService } = setup();
    for (const content of ['```json\n{"route":"supplier"}\n```', 'Decision: {"route":"supplier"} Done.', '{bad} then {"route":"supplier"}']) {
      ollamaService.chat.mockResolvedValue({ content }); expect((await router.handleQuery('which supplier has elden ring stock?')).routesUsed).toEqual([sup]);
    }
    for (const content of ['I cannot route this.', '{"route":"none"}', '{"route":"unknown"}', '{"unrelated":true}']) {
      ollamaService.chat.mockResolvedValue({ content }); expect((await router.handleQuery('do you have elden ring stock?')).routesUsed).toEqual([inv]);
    }
    expect(inventory.handleQuery.mock.lastCall[0]).toBe('do you have elden ring stock?');
    expect(supplier.handleQuery).toHaveBeenCalled();
  });
  it('repairs an omitted hybrid route and preserves combined status semantics', async () => {
    const { router, supplier, ollamaService } = setup();
    ollamaService.chat.mockResolvedValueOnce({ tool_calls: [call(inv)] });
    const onStatus = vi.fn();
    expect((await router.handleQuery('Compare our stock and supplier delivery times', [], { onStatus })).routesUsed).toEqual([inv, sup]);
    expect(supplier.handleQuery.mock.lastCall[0]).toBe('Compare our stock and supplier delivery times');
    expect(onStatus.mock.calls[1][0].label).toContain('Inventory Agent + Supplier Agent');
    ollamaService.chat.mockResolvedValue({ content: '{"route":"inventory"}' });
    expect((await router.handleQuery('Compare store stock versus suppliers')).routesUsed).toEqual([inv, sup]);
  });
  it('explains unconfigured store policies without calling them off-topic or inventing policy', async () => {
    const { router, ollamaService } = setup();
    expect(await router.handleQuery('What is your refund policy?')).toMatchObject({ routesUsed: [], reply: expect.stringContaining('no policy source') });
    expect(ollamaService.chat).not.toHaveBeenCalled();
  });
  it('fails safely for a valid decision without a registered worker', async () => {
    const { ollamaService } = setup();
    const router = createRouterAgentService({ ollamaService, model: 'router', agentRegistry: {} });
    ollamaService.chat.mockResolvedValue({ content: '{"route":"supplier"}' });
    expect((await router.handleQuery('supplier stock')).reply).toContain('could not safely route');
  });
  it('supports future registry workers and model injection without changing the loop', async () => {
    const { agentRegistry, ollamaService } = setup();
    agentRegistry.delegate_to_faq_agent = { id: 'faq', name: 'FAQ Agent', model: 'faq-model', handleQuery: vi.fn().mockResolvedValue({ reply: 'policy', toolsUsed: ['search'] }) };
    const router = createRouterAgentService({ ollamaService, agentRegistry, model: 'injected', env: {} });
    expect(router.model).toBe('injected'); expect(createRouterTools({ agentRegistry })[2].function.description).toContain('FAQ Agent');
    ollamaService.chat.mockResolvedValue({ tool_calls: [call('delegate_to_faq_agent')] }); expect((await router.handleQuery('policy')).reply).toBe('policy');
    await expect(createRouterAgentService({ ollamaService, agentRegistry, env: {} }).handleQuery('stock')).rejects.toThrow('ROUTER_MODEL');
  });
  it('overrides incorrect valid routes for strict supplier intent and keeps the original title', async () => {
    for (const message of [{ tool_calls: [call(inv)] }, { content: '{"route":"inventory"}' }, { tool_calls: [call(sup, { query: 'list all stock' }), call(inv)] }]) {
      const { router, inventory, supplier, ollamaService } = setup();
      ollamaService.chat.mockResolvedValue(message);
      expect((await router.handleQuery('which supplier has minecraft stock?')).routesUsed).toEqual([sup]);
      expect(inventory.handleQuery).not.toHaveBeenCalled(); expect(supplier.handleQuery.mock.lastCall[0]).toBe('which supplier has minecraft stock?');
    }
  });
  it('never falls back to inventory when a supplier role is not registered', async () => {
    const { inventory, ollamaService } = setup(); ollamaService.chat.mockResolvedValue({ tool_calls: [call(inv)] });
    const router = createRouterAgentService({ model: 'router', ollamaService, agentRegistry: { [inv]: inventory } });
    expect((await router.handleQuery('supplier stock')).routesUsed).toEqual([]); expect(inventory.handleQuery).not.toHaveBeenCalled();
  });
});
