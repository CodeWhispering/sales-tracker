/**
 * Inicia o controle de vendas. Variáveis em .env (veja .env.example).
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// node:sqlite ainda é marcado como experimental no Node 22: esconde só esse aviso.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));

const { loadEnvFile } = await import('./http.js');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await loadEnvFile(resolve(root, '.env'));
const { createSales } = await import('./sales.js');
const { createSalesServer } = await import('./app.js');

const env = process.env;
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
const port = Number(env.PORT || 3039);
const host = env.HOST || '127.0.0.1';
const apiKey = (env.API_KEY ?? '').trim();
if (apiKey && apiKey.length < 16) fail('API_KEY precisa ter pelo menos 16 caracteres.');
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !apiKey) fail('HOST não é local: defina API_KEY (16+ caracteres).');
const offset = /^([+-])(\d{2}):(\d{2})$/.exec(env.FUSO || '-03:00');
if (!offset) fail('FUSO deve ter o formato -03:00.');
const utcOffsetMinutes = (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3]));

const sales = createSales(resolve(root, env.DATABASE_FILE || 'data/vendas.db'), { utcOffsetMinutes });
const dist = resolve(root, 'dist');
const staticDir = env.SERVE_STATIC === 'false' ? null : existsSync(dist) ? dist : null;
const server = createSalesServer({ sales, apiKey, staticDir, corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean) });
server.listen(port, host, () => {
  console.log(`Controle de vendas em http://${host}:${port}${staticDir ? '' : ' (só a API; o painel roda com npm run dev)'}`);
  process.send?.({ ready: true, port });
});
const stop = () => server.close(() => (sales.close(), process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
