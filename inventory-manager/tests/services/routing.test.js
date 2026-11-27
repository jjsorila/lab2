import { it, expect } from 'vitest';
import { extractRouteDecision, inferDomainRoute, createRouteCalls } from '../../src/services/routerAgent/routing.js';
it('extracts the first valid JSON object with fences, quotes, escaped quotes and nested braces', () => {
  expect(extractRouteDecision('```json\n{"route":"supplier"}\n```')).toEqual({ route: 'supplier' });
  expect(extractRouteDecision('before {oops} then {"route":"both","meta":{"text":"} \\\" {"}} after')).toMatchObject({ route: 'both' });
  expect(extractRouteDecision('[{"route":"inventory"}]')).toEqual({ route: 'inventory' });
  expect(extractRouteDecision('{"unknown":1} {"route":"supplier"}')).toBeNull();
  for (const text of [undefined, 2, 'free text', 'x'.repeat(20001), '{"route":"unknown"}', '{"route":null}', '{incomplete', '{"route":"supplier", broken}']) expect(extractRouteDecision(text)).toBeNull();
  expect(extractRouteDecision('{"route":"faq"}', ['faq'])).toEqual({ route: 'faq' });
});
it('infers domain scope without confusing supplier stock with internal stock', () => {
  for (const query of ['which supplier has elden ring stock?', 'wholesale prices', 'vendor delivery times', 'lead-time comparison', 'restock GTA 6', 'Apex quotes']) expect(inferDomainRoute(query, ['Apex'])).toBe('supplier');
  for (const query of ['do you have elden ring stock?', 'our stock', 'inventory summary', 'store price comparison', 'available games', 'full catalog']) expect(inferDomainRoute(query)).toBe('inventory');
  for (const query of ['Compare our stock and supplier delivery', 'store stock vs supplier stock', 'stock in our warehouse and vendors', 'check our inventory and restocking sources']) expect(inferDomainRoute(query)).toBe('both');
  expect(inferDomainRoute('supplier refund policy')).toBe('supplier'); expect(inferDomainRoute('Weather today')).toBeNull();
  expect(inferDomainRoute('Apex stock', [''])).toBe('inventory');
});
it('maps semantic routes through registered strategies and fails closed for missing roles', () => {
  const registry = { warehouse: { id: 'inventory_agent' }, vendors: { id: 'supplier_agent' }, policies: { id: 'faq_agent' } };
  expect(createRouteCalls('both', registry, 'query').map((call) => call.function.name)).toEqual(['warehouse', 'vendors']);
  expect(createRouteCalls('policy', registry, 'policy')[0].function.name).toBe('policies');
  expect(createRouteCalls('supplier', {}, 'query')).toEqual([]);
});
