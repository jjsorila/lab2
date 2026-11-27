const definition = (name, description, required = []) => ({
  type: 'function', function: { name, description, parameters: {
    type: 'object', additionalProperties: false,
    properties: name === 'list_supplier_inventories' ? {} : { productName: { type: 'string', description: 'Full game name or SKU. Spacing and case are normalized.' } }, required
  } }
});
export const supplierToolDefinitions = [
  definition('get_supplier_product_stock', 'Look up a game across suppliers: exact stock, wholesale prices, lead times and precomputed leaders.', ['productName']),
  definition('compare_supplier_stocks', 'Compare supplier stock, price or delivery. Provide productName for one game; omit it for full totals, overall ranking, and out-of-stock items.'),
  definition('list_supplier_inventories', 'List complete supplier catalogs with precomputed total units and in-stock counts.')
];
export function createSupplierTools({ supplierClient }) {
  return {
    definitions: supplierToolDefinitions,
    handlers: {
      get_supplier_product_stock: ({ productName }, { signal }) => supplierClient.getSupplierProductStock(productName, signal),
      compare_supplier_stocks: ({ productName }, { signal }) => {
        // Tool-capable local models commonly represent omitted optional strings as null or empty text.
        const optionalName = productName === null || typeof productName === 'string' && !productName.trim() ? undefined : productName;
        return supplierClient.compareSupplierStocks(optionalName, signal);
      },
      list_supplier_inventories: (_args, { signal }) => supplierClient.listSupplierInventories(signal)
    }
  };
}
