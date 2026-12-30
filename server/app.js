/**
 * API do controle de vendas. Com API_KEY definida, toda rota /api exige o cabeçalho X-Api-Key.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, createHttpServer, createRouter, readJson, sendJson, sendText } from './http.js';
import { PAYMENTS } from './sales.js';
import { toCsv } from './csv.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();

export function createSalesServer({ sales, apiKey = '', staticDir = null, corsOrigins = [], rateLimit = { limit: 300, windowMs: 60_000 }, now = () => new Date() }) {
  const expected = apiKey ? digest(apiKey) : null;
  const guard = (handler) => async (ctx) => {
    if (expected) {
      const given = ctx.req.headers['x-api-key'];
      if (!given) throw new HttpError(401, 'missing_key', 'Informe a chave de acesso (cabeçalho X-Api-Key).');
      if (!timingSafeEqual(digest(given), expected)) throw new HttpError(401, 'invalid_key', 'Chave de acesso inválida.');
    }
    return handler(ctx);
  };
  const month = (q) => q.get('mes') || undefined;
  const saleFilters = (q) => ({ month: month(q), sellerId: q.get('vendedor') || undefined, status: q.get('situacao') || undefined, q: q.get('q') || undefined });
  const csv = (res, rows, name) => sendText(res, 200, toCsv(rows), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}"` });
  const router = createRouter()
    .get('/api/config', guard(({ res }) => sendJson(res, 200, { payments: PAYMENTS, tiers: sales.tiers(), saleDays: sales.saleDays(), today: sales.today() })))
    .get('/api/painel', guard(({ res, query }) => sendJson(res, 200, sales.dashboard(month(query)))))
    .get('/api/abc', guard(({ res, query }) => sendJson(res, 200, sales.abc({ month: month(query), months: query.get('meses') || 3 }))))
    .get('/api/vendedores', guard(({ res, query }) => sendJson(res, 200, sales.sellers({ all: query.get('todos') === '1' }))))
    .post('/api/vendedores', guard(async ({ req, res }) => sendJson(res, 201, sales.addSeller(await readJson(req)))))
    .patch('/api/vendedores/:id', guard(async ({ req, res, params }) => sendJson(res, 200, sales.setSellerActive(params.id, Boolean((await readJson(req)).active)))))
    .put('/api/vendedores/:id/metas/:mes', guard(async ({ req, res, params }) => sendJson(res, 200, sales.setGoal(params.id, params.mes, (await readJson(req)).goalCents))))
    .get('/api/vendedores/:id/extrato.csv', guard(({ res, params, query }) => {
      const s = sales.statement(params.id, month(query) ?? sales.today().slice(0, 7));
      csv(res, s.rows, s.filename);
    }))
    .post('/api/metas/copiar', guard(async ({ req, res }) => sendJson(res, 200, sales.copyGoals((await readJson(req)).month))))
    .put('/api/comissao', guard(async ({ req, res }) => sendJson(res, 200, sales.setTiers((await readJson(req)).tiers))))
    .get('/api/produtos', guard(({ res, query }) => sendJson(res, 200, sales.products({ all: query.get('todos') === '1', q: query.get('q') || undefined }))))
    .post('/api/produtos', guard(async ({ req, res }) => sendJson(res, 201, sales.saveProduct(await readJson(req)))))
    .patch('/api/produtos/:id', guard(async ({ req, res, params }) => sendJson(res, 200, sales.saveProduct(await readJson(req), params.id))))
    .get('/api/vendas', guard(({ res, query }) => sendJson(res, 200, sales.listSales(saleFilters(query)))))
    .get('/api/vendas.csv', guard(({ res, query }) => csv(res, sales.salesCsvRows(saleFilters(query)), `vendas-${month(query) ?? sales.today().slice(0, 7)}.csv`)))
    .post('/api/vendas', guard(async ({ req, res }) => sendJson(res, 201, sales.createSale(await readJson(req, { limit: 64 * 1024 })))))
    .get('/api/vendas/:id', guard(({ res, params }) => sendJson(res, 200, sales.sale(params.id))))
    .post('/api/vendas/:id/cancelamento', guard(async ({ req, res, params }) => sendJson(res, 200, sales.cancelSale(params.id, await readJson(req)))));
  return createHttpServer({ router, staticDir, corsOrigins, rateLimit, now });
}
