import { createSupplierConfig } from '../config/suppliers.js';
export const normalizeProductName = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const comparisonMetrics = { stock: 'stock', price: 'price', wholesale_price: 'price', lead_time: 'lead_time', delivery: 'lead_time' };
function normalizeMetric(value = 'stock') {
  if (typeof value !== 'string' || !Object.hasOwn(comparisonMetrics, value)) throw new Error('metric must be stock, price, or lead_time.');
  return comparisonMetrics[value];
}
const requestName = (value) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || !normalizeProductName(value)) throw new Error('productName must contain 1–200 characters.');
  return value.trim();
};
function normalizeCatalog(rows) {
  if (!Array.isArray(rows) || rows.length > 10000) throw new Error('Supplier returned an invalid or oversized catalog.');
  const skus = new Set();
  return rows.map((row) => {
    if (!row || typeof row.sku !== 'string' || !row.sku.trim() || typeof row.name !== 'string' || !row.name.trim()
      || !Number.isSafeInteger(row.stock) || row.stock < 0 || !Number.isSafeInteger(row.leadTimeDays) || row.leadTimeDays < 0
      || !['number', 'string'].includes(typeof row.wholesalePrice) || String(row.wholesalePrice).trim() === ''
      || !Number.isSafeInteger(Math.round(Number(row.wholesalePrice) * 100)) || Number(row.wholesalePrice) < 0) throw new Error('Supplier returned invalid product data.');
    const sku = row.sku.trim();
    if (skus.has(sku.toLowerCase())) throw new Error('Supplier returned duplicate SKUs.');
    skus.add(sku.toLowerCase());
    return { id: row.id, sku, name: row.name.trim(), stock: row.stock, available: row.stock > 0, wholesalePrice: Math.round(Number(row.wholesalePrice) * 100) / 100, leadTimeDays: row.leadTimeDays };
  });
}
function matchProduct(products, name) {
  const normalized = normalizeProductName(name);
  const exact = products.find((item) => normalizeProductName(item.name) === normalized || normalizeProductName(item.sku) === normalized);
  if (exact) return { found: true, ...exact };
  const matches = products.filter((item) => normalizeProductName(item.name).includes(normalized));
  if (matches.length === 1) return { found: true, ...matches[0] };
  return matches.length ? { found: false, ambiguous: true, matches: matches.map((item) => item.name), message: 'Multiple products match; specify the full game name.' }
    : { found: false, message: `${name} is not in this supplier's catalog.` };
}
function leader(rows, field, direction = 1) {
  const best = Math.max(...rows.map((row) => direction * row[field]));
  const winners = rows.filter((row) => direction * row[field] === best).map((row) => row.supplier);
  return winners.length === 1 ? winners[0] : 'Tie';
}
function compareProduct(snapshot, productName, sku) {
  const suppliers = snapshot.suppliers.map((entry) => {
    const { id, supplier, reachable, error } = entry;
    if (!reachable) return { id, supplier, reachable, error, found: false };
    const match = sku ? entry.products.find((item) => item.sku.toLowerCase() === sku.toLowerCase()) : null;
    return { id, supplier, reachable, ...(sku ? match ? { ...match, found: true } : { found: false, message: `${productName} is not in this supplier's catalog.` } : matchProduct(entry.products, productName)) };
  });
  const available = suppliers.filter((item) => item.reachable && item.found);
  const comparisonComplete = snapshot.complete && available.length === suppliers.length;
  const stockLeader = comparisonComplete ? leader(available, 'stock') : null;
  const priceLeader = comparisonComplete ? leader(available, 'wholesalePrice', -1) : null;
  const inStock = available.filter((item) => item.stock > 0);
  const fastestDelivery = comparisonComplete && inStock.length ? leader(inStock, 'leadTimeDays', -1) : null;
  return {
    productName, ...(sku ? { sku } : {}), found: available.length > 0, complete: snapshot.complete, comparisonComplete, suppliers,
    highestStockSupplier: stockLeader, lowestPriceSupplier: priceLeader, fastestSupplier: fastestDelivery,
    stockLeader, priceLeader, fastestDelivery,
    stockGap: comparisonComplete ? Math.max(...available.map((item) => item.stock)) - Math.min(...available.map((item) => item.stock)) : null,
    message: !snapshot.suppliers.some((item) => item.reachable) ? 'Supplier availability could not be verified.'
      : !available.length ? 'No unambiguous product match was found in the reachable supplier catalogs.'
        : !comparisonComplete ? 'Comparison incomplete: a supplier is unavailable or a product is missing or ambiguous. Leaders were not computed.' : 'Comparison verified across all suppliers.'
  };
}
export function createSupplierClientService({ fetchImpl = fetch, suppliers = createSupplierConfig(), timeoutMs = Number(process.env.SUPPLIER_TIMEOUT_MS || 10000) } = {}) {
  if (!suppliers.length) throw new Error('Configure at least one supplier.');
  async function snapshot(signal) {
    const responses = await Promise.allSettled(suppliers.map(async (config) => {
      const response = await fetchImpl(`${config.url.replace(/\/$/, '')}/products`, {
        signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...signal ? [signal] : []])
      });
      if (!response.ok) throw new Error(`Supplier request failed (${response.status}).`);
      const products = normalizeCatalog(await response.json());
      const totalUnits = products.reduce((sum, item) => sum + item.stock, 0);
      const priceCents = products.reduce((sum, item) => sum + Math.round(item.wholesalePrice * 100), 0);
      const leadDays = products.reduce((sum, item) => sum + item.leadTimeDays, 0);
      if (![totalUnits, priceCents, leadDays].every(Number.isSafeInteger)) throw new Error('Supplier totals exceed the safe numeric range.');
      return {
        id: config.id, supplier: config.name, reachable: true, products,
        totalUnits,
        inStockCount: products.filter((item) => item.stock > 0).length,
        outOfStockCount: products.filter((item) => item.stock === 0).length,
        outOfStockItems: products.filter((item) => item.stock === 0),
        averageWholesalePrice: products.length ? Math.round(priceCents / products.length) / 100 : null,
        averageLeadTimeDays: products.length ? Math.round(leadDays / products.length * 100) / 100 : null
      };
    }));
    signal?.throwIfAborted();
    const results = responses.map((response, index) => response.status === 'fulfilled' ? response.value
      : { id: suppliers[index].id, supplier: suppliers[index].name, reachable: false, error: response.reason instanceof Error ? response.reason.message : 'Supplier is unavailable.' });
    return { complete: results.every((item) => item.reachable), suppliers: results };
  }
  return {
    forSuppliers(names) {
      const selected = suppliers.filter((supplier) => names.some((name) => normalizeProductName(name) === normalizeProductName(supplier.name)));
      return createSupplierClientService({ fetchImpl, suppliers: selected, timeoutMs });
    },
    async listSupplierInventories(filterStatus, signal) {
      if (filterStatus instanceof AbortSignal) { signal = filterStatus; filterStatus = undefined; }
      if (filterStatus !== undefined && !['in_stock', 'out_of_stock'].includes(filterStatus)) throw new Error('filterStatus must be in_stock or out_of_stock.');
      const result = await snapshot(signal);
      if (filterStatus === undefined) return result;
      return { ...result, filterStatus, summaryScope: 'full_catalog', suppliers: result.suppliers.map((supplier) => {
        if (!supplier.reachable) return supplier;
        const products = supplier.products.filter((item) => filterStatus === 'in_stock' ? item.available : !item.available);
        return { ...supplier, products, matchedProductCount: products.length };
      }) };
    },
    async getSupplierProductStock(productName, signal) {
      productName = requestName(productName);
      return compareProduct(await snapshot(signal), productName);
    },
    async compareSupplierStocks(productName, metric, signal) {
      if (metric instanceof AbortSignal) { signal = metric; metric = undefined; }
      metric = normalizeMetric(metric);
      if (productName !== undefined) {
        productName = requestName(productName);
        const result = compareProduct(await snapshot(signal), productName);
        return { ...result, metric, metricLeader: metric === 'price' ? result.priceLeader : metric === 'lead_time' ? result.fastestDelivery : result.stockLeader };
      }
      const result = await snapshot(signal);
      const products = new Map();
      for (const supplier of result.suppliers) if (supplier.reachable) for (const item of supplier.products) {
        if (!products.has(item.sku.toLowerCase())) products.set(item.sku.toLowerCase(), item);
      }
      const overallStockLeader = result.complete ? leader(result.suppliers, 'totalUnits') : null;
      const completeAverages = result.complete && result.suppliers.every((item) => item.averageWholesalePrice !== null && item.averageLeadTimeDays !== null);
      const overallPriceLeader = completeAverages ? leader(result.suppliers, 'averageWholesalePrice', -1) : null;
      const overallFastestDelivery = completeAverages ? leader(result.suppliers, 'averageLeadTimeDays', -1) : null;
      return {
        ...result,
        metric, overallStockLeader, overallPriceLeader, overallFastestDelivery,
        overallLeader: metric === 'price' ? overallPriceLeader : metric === 'lead_time' ? overallFastestDelivery : overallStockLeader,
        comparisons: [...products.values()].map((item) => compareProduct(result, item.name, item.sku)),
        message: result.complete ? 'Totals verified across all suppliers.' : 'Some suppliers are unavailable. Totals are partial; no overall stock leader was computed.'
      };
    }
  };
}
