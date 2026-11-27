// Generated language frames immutable tool facts; it cannot rewrite their values or attribution.
function safeFraming(value, entities, productNames) {
  if (typeof value !== 'string' || value.length > 250) return false;
  let checked = value;
  // A known title such as GTA 6 is context, not a new stock count or quote.
  for (const name of productNames) checked = checked.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
  if (/[\d$€£<>]|https?:|\{\{|[\r\n]/i.test(checked)) return false;
  if (/\b(?:available|unavailable|found|missing|stocked|ready|plenty|empty|tie|equal|both|all|neither|none|guarantee\w*|orders?|ordered|purchas\w*|reserve\w*|place\w*|ship\w*|send|contact|call|will)\b|\b(?:in|out of|low) stock\b|\b(?:I|we)['’]ll\b/i.test(checked)) return false;
  if (!checked.trim().endsWith('?') && /\b(?:cheaper|cheapest|faster|fastest|slower|highest|lowest)\b/i.test(checked)) return false;
  const lower = checked.toLowerCase();
  const words = new Set(lower.split(/[^\p{L}\p{N}]+/u));
  return !entities.some((entity) => entity && (lower.includes(entity.toLowerCase()) || entity.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.length >= 4 && !['wholesale', 'supply', 'supplier', 'game', 'games'].includes(word) && words.has(word))));
}
export function renderSupplierPhrasing(content, facts, entities = [], productNames = []) {
  if (typeof content !== 'string') return facts;
  let framing;
  try {
    const json = content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
    framing = JSON.parse(json.slice(json.indexOf('{'), json.lastIndexOf('}') + 1));
  } catch { return facts; }
  if (!framing || typeof framing !== 'object' || Array.isArray(framing)) return facts;
  const { intro, heading = '', followUp = '' } = framing;
  if (![intro, heading, followUp].every((part) => safeFraming(part, entities, productNames)) || !intro.trim() || followUp && !followUp.trim().endsWith('?')) return facts;
  return [intro.trim(), heading.trim() ? `**${heading.trim()}**` : '', facts, followUp.trim()].filter(Boolean).join('\n\n');
}
