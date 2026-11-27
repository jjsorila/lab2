import { createSupplierConfig } from '../config/suppliers.js';
export const normalizeProductName = (value) => value.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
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
    return { id: row.id, sku, name: row.name.trim(), stock: row.stock, wholesalePrice: Math.round(Number(row.wholesalePrice) * 100) / 100, leadTimeDays: row.leadTimeDays };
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
      if (!Number.isSafeInteger(totalUnits)) throw new Error('Supplier total stock exceeds the safe numeric range.');
      return {
        id: config.id, supplier: config.name, reachable: true, products,
        totalUnits,
        inStockCount: products.filter((item) => item.stock > 0).length,
        outOfStockItems: products.filter((item) => item.stock === 0)
      };
    }));
    signal?.throwIfAborted();
    const results = responses.map((response, index) => response.status === 'fulfilled' ? response.value
      : { id: suppliers[index].id, supplier: suppliers[index].name, reachable: false, error: response.reason instanceof Error ? response.reason.message : 'Supplier is unavailable.' });
    return { complete: results.every((item) => item.reachable), suppliers: results };
  }
  return {
    listSupplierInventories: (signal) => snapshot(signal),
    async getSupplierProductStock(productName, signal) {
      productName = requestName(productName);
      return compareProduct(await snapshot(signal), productName);
    },
    async compareSupplierStocks(productName, signal) {
      if (productName !== undefined) {
        productName = requestName(productName);
        return compareProduct(await snapshot(signal), productName);
      }
      const result = await snapshot(signal);
      const products = new Map();
      for (const supplier of result.suppliers) if (supplier.reachable) for (const item of supplier.products) {
        if (!products.has(item.sku.toLowerCase())) products.set(item.sku.toLowerCase(), item);
      }
      return {
        ...result,
        overallStockLeader: result.complete ? leader(result.suppliers, 'totalUnits') : null,
        comparisons: [...products.values()].map((item) => compareProduct(result, item.name, item.sku)),
        message: result.complete ? 'Totals verified across all suppliers.' : 'Some suppliers are unavailable. Totals are partial; no overall stock leader was computed.'
      };
    }
  };
}
