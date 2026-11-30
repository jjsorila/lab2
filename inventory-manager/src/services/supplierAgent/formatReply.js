const money = (value) => `$${value.toFixed(2)}`;
const days = (value) => `${value} ${value === 1 ? 'day' : 'days'}`;
function fieldsFor(query) {
  const stock = /\b(stock|units?|copies|available|availability)\b/i.test(query);
  const price = /\b(prices?|pricing|cost\w*|cheap\w*|expensive|quotes?)\b/i.test(query);
  const leadTime = /\b(lead[ -]?times?|deliver\w*|fast\w*|quick\w*|soon)\b/i.test(query);
  const sku = /\bskus?\b/i.test(query);
  const all = !query || (!stock && !price && !leadTime && !sku);
  return { stock: stock || all, price: price || all, leadTime: leadTime || all, sku };
}
function facts(item, fields) {
  return [
    fields.sku ? `SKU: ${item.sku}` : '',
    fields.stock ? `${item.stock} units${item.stock === 0 ? ' (Out of Stock)' : ''}` : '',
    fields.price ? `wholesale ${money(item.wholesalePrice)}` : '',
    fields.leadTime ? `listed lead time: ${days(item.leadTimeDays)}` : '',
    !fields.stock && (fields.price || fields.leadTime) && item.stock === 0 ? 'Out of Stock' : ''
  ].filter(Boolean).join('; ');
}
const partial = 'Supplier data is incomplete; unavailable catalogs are not counted as zero stock. No overall winner could be verified.';
function productComparison(result, fields, query) {
  const ambiguous = result.suppliers.some((item) => item.ambiguous);
  if (result.found === false && result.complete !== false && !ambiguous) return `${result.productName} was not found in the supplier catalogs.`;
  const lines = result.suppliers.map((item) => {
    if (!item.reachable) return `- ${item.supplier}: unavailable; this supplier could not be checked.`;
    if (!item.found) return `- ${item.supplier}: ${item.message}${item.ambiguous ? ` Options: ${item.matches.join(', ')}.` : ''}`;
    return `- ${item.supplier}: ${facts(item, fields)}.`;
  });
  if (result.comparisonComplete && result.complete !== false) {
    const compare = !query || /\b(compar\w*|more|most|higher|lower|less|leaders?|rank\w*|best|better)\b/i.test(query);
    if (fields.stock && compare) lines.push(`- Stock leader: ${result.stockLeader}; stock gap: ${result.stockGap} units.`);
    if (fields.price) lines.push(`- Lowest wholesale quote: ${result.priceLeader}.`);
    if (fields.leadTime) lines.push(`- Shortest listed lead time with stock: ${result.fastestDelivery || 'None (all suppliers out of stock)'}.`);
    if (fields.price && fields.leadTime && result.priceLeader && result.fastestDelivery && result.priceLeader !== 'Tie' && result.fastestDelivery !== 'Tie' && result.priceLeader !== result.fastestDelivery) {
      lines.push(`${result.priceLeader} has the lower wholesale quote; ${result.fastestDelivery} has the shorter listed lead time among suppliers with stock.`);
    }
  } else lines.push(result.complete === false ? partial : 'Comparison incomplete: a product is missing or ambiguous. No overall winner could be verified.');
  if (ambiguous) lines.push('Which product or SKU do you mean?');
  return `${result.productName}:\n${lines.join('\n')}`;
}
function catalogReply(name, result, fields, query) {
  const summaryRequested = !query || /\b(totals?|summary|averages?|counts?)\b/i.test(query) || name === 'compare_supplier_stocks';
  const sections = result.suppliers.map((supplier) => {
    if (!supplier.reachable) return `${supplier.supplier}: unavailable; this supplier could not be checked.`;
    const lines = [`${supplier.supplier}:`];
    if (summaryRequested || !result.filterStatus) {
      if (fields.stock) lines.push(`${supplier.totalUnits} total units; ${supplier.inStockCount} games in stock; ${supplier.outOfStockCount} games out of stock.`);
      if (fields.price) lines.push(`Average wholesale quote: ${supplier.averageWholesalePrice == null ? 'No catalog quotes' : money(supplier.averageWholesalePrice)}.`);
      if (fields.leadTime) lines.push(`Average listed lead time: ${supplier.averageLeadTimeDays == null ? 'No catalog quotes' : days(supplier.averageLeadTimeDays)}.`);
      if (result.filterStatus) lines.push('Summary counts and averages describe the full catalog.');
    }
    if (result.filterStatus) lines.push(`Showing ${result.filterStatus === 'in_stock' ? 'In Stock' : 'Out of Stock'}: ${supplier.matchedProductCount} matching games.`);
    if (name === 'list_supplier_inventories') lines.push(...supplier.products.map((item) => `- ${item.name}: ${facts(item, fields)}.`));
    else if (fields.stock && (!query || /out[ -]of[ -]stock/i.test(query))) lines.push(`Out of Stock: ${supplier.outOfStockItems.length ? supplier.outOfStockItems.map((item) => item.name).join(', ') : 'None'}.`);
    return lines.join('\n');
  });
  if (name === 'compare_supplier_stocks' && result.complete) {
    if (fields.stock) sections.push(`Overall stock leader: ${result.overallStockLeader || 'Not computed (supplier data incomplete)'}.`);
    if (fields.price) sections.push(`Lowest average wholesale quote: ${result.overallPriceLeader || 'Not computed (empty or incomplete catalogs)'}.`);
    if (fields.leadTime) sections.push(`Lowest average listed lead time across catalog quotes: ${result.overallFastestDelivery || 'Not computed (empty or incomplete catalogs)'}.`);
    if (!query || /\b(each|every|all games|all products|product-by-product|per[ -](product|sku))\b/i.test(query)) sections.push(...result.comparisons.map((item) => productComparison(item, fields, query)));
  }
  if (!result.complete) sections.push(partial);
  return sections.join('\n\n');
}
// Facts and trade-offs are assembled from validated, precomputed supplier data only.
export function formatSupplierReply(executed, { query = '' } = {}) {
  const fields = fieldsFor(query);
  const sections = executed.map(({ name, result }) => {
    if (name === 'get_supplier_product_stock' || name === 'compare_supplier_stocks' && Object.hasOwn(result, 'productName')) return productComparison(result, fields, query);
    if (!['list_supplier_inventories', 'compare_supplier_stocks'].includes(name)) return '';
    return catalogReply(name, result, fields, query);
  }).filter(Boolean);
  return [...new Set(sections)].join('\n\n');
}
