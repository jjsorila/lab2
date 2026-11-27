import express from 'express';
import { createManagerController } from './controllers/managerController.js';
import { createManagerRoutes } from './routes/managerRoutes.js';
export function createApp({ agent, agents }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.get('/api/health', (_req, res) => {
    const activeAgents = agents || [agent, ...Object.values(agent.agentRegistry || {})];
    res.json({ status: 'ok', agents: [...new Map(activeAgents.map((entry) => [entry.id, entry])).values()].map(({ id, name, model }) => ({ id, name, model })) });
  });
  app.use('/api', createManagerRoutes(createManagerController({ agent })));
  app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.status ? error.message : 'Chat request failed.' }));
  return app;
}
