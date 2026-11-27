import { describe, it, expect, vi } from 'vitest';
import { createSupplierClientService, normalizeProductName } from '../../src/services/supplierClientService.js';
import { createSupplierConfig } from '../../src/config/suppliers.js';
const suppliers = [{ id: 'north', name: 'North', url: 'http://north/' }, { id: 'south', name: 'South', url: 'http://south' }];
const product = (sku = 'GTA', name = 'GTA 6', stock = 5, wholesalePrice = 50.1, leadTimeDays = 3) => ({ id: sku, sku, name, stock, wholesalePrice, leadTimeDays });
const response = (data) => ({ ok: true, json: async () => data });
function setup(a = [product()], b = [product('GTA', 'GTA 6', 9, 49.9, 1)]) {
  const fetchImpl = vi.fn(async (url) => response(url.includes('north') ? a : b));
  return { fetchImpl, client: createSupplierClientService({ fetchImpl, suppliers, timeoutMs: 1000 }) };
}
describe('supplier client', () => {
  it('builds configurable supplier metadata and permits factory defaults', () => {
    expect(createSupplierConfig({})[0]).toMatchObject({ name: 'Apex Supply', url: 'http://localhost:4003' });
    expect(createSupplierConfig({ SUPPLIER_APEX_NAME: 'Renamed', SUPPLIER_APEX_URL: 'http://renamed', SUPPLIER_VANGUARD_NAME: 'Other', SUPPLIER_VANGUARD_URL: 'http://other' }).map((s) => s.name)).toEqual(['Renamed', 'Other']);
    expect(createSupplierClientService()).toHaveProperty('compareSupplierStocks');
    expect(() => createSupplierClientService({ suppliers: [] })).toThrow('at least one');
  });
  it('normalizes spaces, case, punctuation variants and numeric prices', async () => {
    expect(normalizeProductName(' ＧＴＡ_ 6 ')).toBe('gta6');
    const { client, fetchImpl } = setup([product('GTA', 'GTA 6', 5, '50.10')]);
    const result = await client.getSupplierProductStock(' gta6 ', new AbortController().signal);
    expect(result).toMatchObject({ found: true, complete: true, comparisonComplete: true, highestStockSupplier: 'South', lowestPriceSupplier: 'South', fastestSupplier: 'South', stockLeader: 'South', priceLeader: 'South', fastestDelivery: 'South', stockGap: 4 });
    expect(result.suppliers[0].wholesalePrice).toBe(50.1); expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['http://north/products', 'http://south/products']);
    expect((await client.getSupplierProductStock('gta')).found).toBe(true);
  });
  it('supports partial names, explicit missing products and ambiguous matches', async () => {
    const { client } = setup([product('A', 'Game Alpha'), product('B', 'Game Beta')], []);
    expect(await client.getSupplierProductStock('alpha')).toMatchObject({ found: true, comparisonComplete: false, stockLeader: null });
    const ambiguous = await client.getSupplierProductStock('game');
    expect(ambiguous).toMatchObject({ found: false, comparisonComplete: false, suppliers: [expect.objectContaining({ ambiguous: true, matches: ['Game Alpha', 'Game Beta'] }), expect.objectContaining({ found: false })] });
    expect(await client.getSupplierProductStock('missing')).toMatchObject({ found: false, message: expect.stringContaining('No unambiguous') });
  });
  it('reports ties, zero stock, and fastest in-stock delivery without inventing availability', async () => {
    const { client } = setup([product()], [product()]);
    expect(await client.compareSupplierStocks('GTA6')).toMatchObject({ stockLeader: 'Tie', priceLeader: 'Tie', fastestDelivery: 'Tie', stockGap: 0 });
    const allZero = setup([product('GTA', 'GTA 6', 0)], [product('GTA', 'GTA 6', 0)]).client;
    expect(await allZero.getSupplierProductStock('GTA6')).toMatchObject({ found: true, stockLeader: 'Tie', fastestDelivery: null });
    const oneAvailable = setup([product('GTA', 'GTA 6', 5, 1, 4)], [product('GTA', 'GTA 6', 0, 0, 1)]).client;
    expect(await oneAvailable.getSupplierProductStock('GTA6')).toMatchObject({ stockLeader: 'North', lowestPriceSupplier: 'South', fastestSupplier: 'North' });
  });
  it('computes totals and SKU-based comparisons over both full catalogs', async () => {
    const { client } = setup([product('A', 'One', 5), product('B', 'Two', 0)], [product('A', 'One', 7), product('C', 'Three', 2)]);
    const list = await client.listSupplierInventories();
    expect(list.suppliers[0]).toMatchObject({ totalUnits: 5, inStockCount: 1, outOfStockItems: [expect.objectContaining({ name: 'Two', stock: 0 })] });
    const comparison = await client.compareSupplierStocks();
    expect(comparison.overallStockLeader).toBe('South'); expect(comparison.comparisons).toHaveLength(3);
    expect(comparison.comparisons[0]).toMatchObject({ sku: 'A', stockGap: 2, stockLeader: 'South' });
    expect(comparison.comparisons[1]).toMatchObject({ sku: 'B', comparisonComplete: false, stockLeader: null });
    expect((await setup([], []).client.compareSupplierStocks()).overallStockLeader).toBe('Tie');
  });
  it('returns a controlled partial result when one or both suppliers fail', async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockImplementation(async (url) => {
      if (url.includes('south')) throw new Error('offline');
      return response([product()]);
    });
    expect(await client.getSupplierProductStock('GTA6')).toMatchObject({ found: true, complete: false, comparisonComplete: false, stockLeader: null, fastestSupplier: null, suppliers: [expect.objectContaining({ reachable: true }), { id: 'south', supplier: 'South', reachable: false, error: 'offline', found: false }] });
    expect(await client.compareSupplierStocks()).toMatchObject({ overallStockLeader: null, complete: false, message: expect.stringContaining('partial') });
    fetchImpl.mockRejectedValue('offline');
    expect(await client.getSupplierProductStock('GTA6')).toMatchObject({ found: false, message: 'Supplier availability could not be verified.', suppliers: [expect.objectContaining({ error: 'Supplier is unavailable.' }), expect.any(Object)] });
    expect((await client.compareSupplierStocks()).comparisons).toEqual([]);
  });
  it('starts both requests before waiting for either', async () => {
    let release; const pending = new Promise((resolve) => { release = resolve; });
    const fetchImpl = vi.fn(async () => { await pending; return response([]); });
    const client = createSupplierClientService({ fetchImpl, suppliers });
    const call = client.listSupplierInventories(); expect(fetchImpl).toHaveBeenCalledTimes(2); release(); await call;
  });
  it('validates names before making network requests and propagates cancellation', async () => {
    const { client, fetchImpl } = setup();
    for (const value of [null, 1, '', ' ', 'a'.repeat(201), '-_']) {
      await expect(client.getSupplierProductStock(value)).rejects.toThrow('productName');
      await expect(client.compareSupplierStocks(value)).rejects.toThrow('productName');
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    const controller = new AbortController(); controller.abort(new Error('cancelled'));
    await expect(client.listSupplierInventories(controller.signal)).rejects.toThrow('cancelled');
  });
  it('marks HTTP errors and malformed catalogs unavailable instead of reporting false zero stock', async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValue({ ok: false, status: 503 }); expect((await client.listSupplierInventories()).suppliers[0].error).toContain('503');
    const badRows = [null, { name: 'bad' }, { ...product(), stock: -1 }, { ...product(), leadTimeDays: 1.2 }, { ...product(), wholesalePrice: '' }, { ...product(), wholesalePrice: null }, { ...product(), wholesalePrice: -1 }, { ...product(), wholesalePrice: 'no' }, { ...product(), wholesalePrice: 1e308 }, { ...product(), name: ' ' }, { ...product(), sku: ' ' }];
    for (const row of badRows) { fetchImpl.mockResolvedValue(response([row])); expect((await client.listSupplierInventories()).complete).toBe(false); }
    for (const rows of [{}, Array(10001).fill(product()), [product(), product()], [product('A', 'A', Number.MAX_SAFE_INTEGER), product('B', 'B', Number.MAX_SAFE_INTEGER)]]) {
      fetchImpl.mockResolvedValue(response(rows)); expect((await client.listSupplierInventories()).complete).toBe(false);
    }
  });
});
