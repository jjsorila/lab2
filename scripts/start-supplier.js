import jsonServer from 'json-server';
import { fileURLToPath } from 'node:url';
const catalogs = {
  apex: { file: '../suppliers/apex-supply.json', port: 'SUPPLIER_APEX_PORT', name: 'SUPPLIER_APEX_NAME' },
  vanguard: { file: '../suppliers/vanguard-wholesale.json', port: 'SUPPLIER_VANGUARD_PORT', name: 'SUPPLIER_VANGUARD_NAME' }
};
const key = process.argv[2];
if (!Object.hasOwn(catalogs, key)) throw new Error('Choose apex or vanguard.');
const config = catalogs[key];
const app = jsonServer.create();
app.use(jsonServer.defaults({ logger: false }));
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  res.status(405).json({ error: 'Supplier catalogs are read-only.' });
});
app.use(jsonServer.router(fileURLToPath(new URL(config.file, import.meta.url))));
const port = Number(process.env[config.port] || (key === 'apex' ? 4003 : 4004));
const server = app.listen(port, '127.0.0.1', () => console.log(`${process.env[config.name] || key} supplier ready on ${port}.`));
process.on('SIGINT', () => server.close());
process.on('SIGTERM', () => server.close());
