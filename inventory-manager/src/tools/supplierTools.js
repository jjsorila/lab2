import { normalizeProductName } from '../services/supplierClientService.js';
const productName = { type: 'string', description: 'Full game name or SKU. Spacing, punctuation and case are normalized.' };
const definition = (name, description, properties, required = []) => ({
  type: 'function', function: { name, description, parameters: {
    type: 'object', additionalProperties: false,
    properties, required
  } }
});
export const supplierToolDefinitions = [
  definition('get_supplier_product_stock', 'Look up one game across suppliers: available flag, stock, wholesale price, lead time and computed leaders.', { productName }, ['productName']),
  definition('compare_supplier_stocks', 'Compare supplier stock, wholesale price or delivery. Omit productName for catalog averages and totals. Choose metric stock, price, or lead_time.', {
    productName, metric: { type: 'string', enum: ['stock', 'price', 'lead_time'] }
  }),
  definition('list_supplier_inventories', 'List or filter supplier games by availability. Summaries always describe the full catalog, not just filtered rows.', {
    filterStatus: { type: 'string', enum: ['in_stock', 'out_of_stock'] }
  })
];
const optional = (value) => value === null || typeof value === 'string' && !value.trim() ? undefined : value;
export function createSupplierTools({ supplierClient, requestedProduct }) {
  return {
    definitions: supplierToolDefinitions,
    forRequest({ supplierNames = [], productName }) {
      return createSupplierTools({ supplierClient: supplierNames.length ? supplierClient.forSuppliers(supplierNames) : supplierClient, requestedProduct: productName });
    },
    async resolveProduct(query, candidate, signal) {
      const catalog = await supplierClient.listSupplierInventories(undefined, signal);
      const words = query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
      const mentions = (name) => {
        const target = normalizeProductName(name);
        return words.some((_, start) => {
          let text = '';
          for (const word of words.slice(start)) {
            text += word;
            if (text.length >= target.length) return text === target;
          }
          return false;
        });
      };
      const matches = new Map();
      for (const source of catalog.suppliers) if (source.reachable) for (const item of source.products) {
        if (mentions(item.name) || mentions(item.sku)) matches.set(normalizeProductName(item.name), item.name);
      }
      // Use catalog names, not a model's rewritten spelling. Multiple titles stay a multi-product request.
      return matches.size === 1 ? [...matches.values()][0] : matches.size > 1 ? null : candidate;
    },
    handlers: {
      get_supplier_product_stock: ({ productName }, { signal }) => supplierClient.getSupplierProductStock(requestedProduct || productName, signal),
      compare_supplier_stocks: ({ productName, metric }, { signal }) => supplierClient.compareSupplierStocks(requestedProduct || optional(productName), optional(metric), signal),
      list_supplier_inventories: ({ filterStatus }, { signal }) => supplierClient.listSupplierInventories(optional(filterStatus), signal)
    }
  };
}
