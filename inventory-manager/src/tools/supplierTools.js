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
export function createSupplierTools({ supplierClient }) {
  return {
    definitions: supplierToolDefinitions,
    handlers: {
      get_supplier_product_stock: ({ productName }, { signal }) => supplierClient.getSupplierProductStock(productName, signal),
      compare_supplier_stocks: ({ productName, metric }, { signal }) => supplierClient.compareSupplierStocks(optional(productName), optional(metric), signal),
      list_supplier_inventories: ({ filterStatus }, { signal }) => supplierClient.listSupplierInventories(optional(filterStatus), signal)
    }
  };
}
