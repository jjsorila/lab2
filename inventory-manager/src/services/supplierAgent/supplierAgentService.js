import { createGuardrailsService } from '../guardrails.js';
import { buildSupplierSystemPrompt } from './prompt.js';
import { formatSupplierReply } from './formatReply.js';
export function createSupplierAgentService({ agentRunner, tools, supplierNames = [], model, env = process.env, guardrails = createGuardrailsService() }) {
  return {
    id: 'supplier_agent', name: 'Supplier Agent',
    get model() { return model || env.SUPPLIER_MODEL; },
    async handleQuery(query, history, { onStatus = () => {}, onTool, signal } = {}) {
      const input = guardrails.validateInput(query);
      const cleanHistory = guardrails.sanitizeHistory(history);
      const currentModel = model || env.SUPPLIER_MODEL;
      if (!currentModel) throw new Error('Set SUPPLIER_MODEL in the root .env.');
      await onStatus({ state: 'active', agent: this.name, model: currentModel, label: `${this.name} - ${currentModel}` });
      const unsupported = /\b(bins?|aisles?|shelf locations?|warehouse locations?|tracking(?:\s+(?:numbers?|ids?|codes?))?)\b/i.test(input);
      const boundary = 'Supplier data includes availability, stock, wholesale prices, and lead times. Warehouse bin locations and live tracking numbers are not provided.';
      if (unsupported && !/\b(stock|availab\w*|price\w*|cost\w*|lead[ -]?time\w*|delivery|inventor\w*|catalog\w*|compar\w*)\b/i.test(input)) return { reply: boundary, toolsUsed: [] };
      const executed = [];
      const result = await agentRunner.run({
        model: currentModel, systemPrompt: buildSupplierSystemPrompt(supplierNames), query: input, history: cleanHistory, tools, signal,
        shortCircuit: (results) => results.some(({ result }) => result.complete === false || result.found === false) ? formatSupplierReply(results) : null,
        onTool: async (event) => { executed.push(event); await onTool?.(event); }
      });
      const reply = formatSupplierReply(executed) || result.reply;
      return { ...result, reply: unsupported ? `${reply}\n\n${boundary}` : reply };
    }
  };
}
