const money = (value) => `$${value.toFixed(2)}`;
function productLine(item) {
  return `- ${item.name}: ${item.stock} units${item.stock === 0 ? ' (Out of Stock)' : ''}; wholesale ${money(item.wholesalePrice)}; lead time ${item.leadTimeDays} days.`;
}
function productComparison(result) {
  const lines = result.suppliers.map((item) => {
    if (!item.reachable) return `- ${item.supplier}: unavailable (${item.error}).`;
    if (!item.found) return `- ${item.supplier}: ${item.message}${item.ambiguous ? ` Options: ${item.matches.join(', ')}.` : ''}`;
    return `- ${item.supplier}: ${item.stock} units${item.stock === 0 ? ' (Out of Stock)' : ''}; wholesale ${money(item.wholesalePrice)}; lead time ${item.leadTimeDays} days.`;
  });
  return `${result.productName}:\n${lines.join('\n')}\n${result.comparisonComplete
    ? `- Stock leader: ${result.stockLeader}; stock gap: ${result.stockGap} units.\n- Lowest wholesale price: ${result.priceLeader}.\n- Fastest delivery with stock available: ${result.fastestDelivery || 'None (all suppliers out of stock)'}.`
    : result.message}`;
}
export function formatSupplierReply(executed) {
  const sections = executed.map(({ name, result }) => {
    if (name === 'get_supplier_product_stock' || name === 'compare_supplier_stocks' && Object.hasOwn(result, 'productName')) return productComparison(result);
    if (!['list_supplier_inventories', 'compare_supplier_stocks'].includes(name)) return '';
    const summaries = result.suppliers.map((supplier) => {
      if (!supplier.reachable) return `${supplier.supplier}: unavailable (${supplier.error}).`;
      const totals = `${supplier.supplier}: ${supplier.totalUnits} total units; ${supplier.inStockCount} games in stock.\nOut of Stock: ${supplier.outOfStockItems.length ? supplier.outOfStockItems.map((item) => item.name).join(', ') : 'None'}.`;
      return name === 'list_supplier_inventories' ? `${totals}\n${supplier.products.map(productLine).join('\n')}` : totals;
    });
    if (name === 'compare_supplier_stocks') summaries.push(`Overall stock leader: ${result.overallStockLeader || 'Not computed (supplier data incomplete)'}.`, ...result.comparisons.map(productComparison));
    if (!result.complete) summaries.push('Supplier data is incomplete; unavailable catalogs are not counted as zero stock.');
    return summaries.join('\n\n');
  }).filter(Boolean);
  return [...new Set(sections)].join('\n\n');
}
