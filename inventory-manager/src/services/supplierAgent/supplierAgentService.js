import { createGuardrailsService } from '../guardrails.js';
import { buildSupplierSystemPrompt } from './prompt.js';
import { formatSupplierReply } from './formatReply.js';
import { createAgentRunnerService } from '../agentRunner.js';
import { requestedSupplierProduct, scopeSupplierResults } from './queryScope.js';
export function createSupplierAgentService({ agentRunner, ollamaService, tools, supplierNames = [], model, env = process.env, guardrails = createGuardrailsService() }) {
  return {
    id: 'supplier_agent', name: 'Supplier Agent',
    get model() { return model || env.SUPPLIER_MODEL; },
    async handleQuery(query, history, { onStatus = () => {}, onTool, signal } = {}) {
      const input = guardrails.validateInput(query);
      const cleanHistory = guardrails.sanitizeHistory(history);
      const currentModel = model || env.SUPPLIER_MODEL;
      if (!currentModel) throw new Error('Set SUPPLIER_MODEL in the root .env.');
      await onStatus({ state: 'active', agent: this.name, model: currentModel, label: `${this.name} - ${currentModel}` });
      if (/\b(best|better|recommend\w*)\b/i.test(input) && !/\b(stock|units|copies|prices?|cost\w*|cheap\w*|lead[ -]?time\w*|deliver\w*|fast\w*|quick\w*)\b/i.test(input)) {
        return { reply: 'Are you prioritizing wholesale price, stock, or listed lead time?', toolsUsed: [] };
      }
      const unsupported = /\b(bins?|aisles?|shelf locations?|warehouse locations?|tracking(?:\s+(?:numbers?|ids?|codes?))?|polic\w*|refund\w*|returns?)\b/i.test(input);
      const boundary = 'Supplier data includes availability, stock, wholesale prices, and lead times. Warehouse bin locations, live tracking numbers, and store policies are not provided.';
      if (unsupported && !/\b(stock|availab\w*|price\w*|cost\w*|lead[ -]?time\w*|delivery|inventor\w*|catalog\w*|compar\w*)\b/i.test(input)) return { reply: boundary, toolsUsed: [] };
      const executed = [];
      const productName = requestedSupplierProduct(input);
      const scoped = (results) => scopeSupplierResults(results, productName, input);
      const render = (results) => formatSupplierReply(scoped(results), { query: input });
      const runner = agentRunner || createAgentRunnerService({ ollamaService: { chat: (options) => ollamaService.chat({ ...options, temperature: 0 }) } });
      const result = await runner.run({
        model: currentModel, systemPrompt: buildSupplierSystemPrompt(supplierNames), query: input, history: cleanHistory, tools, signal,
        requiredToolCalls: productName ? [{ function: { name: 'get_supplier_product_stock', arguments: { productName } } }] : [],
        shortCircuit: (results) => render(results) || 'Live supplier data is unavailable. Please try again.',
        onTool: async (event) => { executed.push(event); await onTool?.(event); }
      });
      const reply = render(executed) || result.reply;
      return { ...result, reply: unsupported ? `${reply}\n\n${boundary}` : reply };
    }
  };
}
