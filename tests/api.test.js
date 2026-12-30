import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSales } from '../server/sales.js';
import { createSalesServer } from '../server/app.js';

process.emitWarning = () => {};
const KEY = 'chave-de-teste-vendas';
let server, base;
const call = async (method, path, { body, key = KEY, raw } = {}) => {
  const headers = {};
  if (key) headers['X-Api-Key'] = key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw) return res;
  return { status: res.status, body: await res.json() };
};
beforeAll(async () => {
  const s = createSales(':memory:', { now: () => new Date('2026-12-10T15:00:00Z') });
  server = createSalesServer({ sales: s, apiKey: KEY, rateLimit: { limit: 10_000, windowMs: 60_000 } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

describe('API', () => {
  let seller, product, sale;
  it('exige a chave', async () => {
    expect((await call('GET', '/api/painel', { key: '' })).status).toBe(401);
    expect((await call('GET', '/api/config')).body.tiers).toHaveLength(4);
  });
  it('cadastra vendedor, produto e meta', async () => {
    seller = (await call('POST', '/api/vendedores', { body: { name: 'João Pedro' } })).body;
    product = (await call('POST', '/api/produtos', { body: { code: 'KIT-1', name: 'Kit presente', category: 'Kits', priceCents: 15990, costCents: 8800 } })).body;
    expect(product.marginPct).toBe(45);
    expect((await call('PUT', `/api/vendedores/${seller.id}/metas/2026-12`, { body: { goalCents: 50_000 } })).body.goalCents).toBe(50_000);
    expect((await call('PUT', `/api/vendedores/${seller.id}/metas/2026-13`, { body: { goalCents: 1 } })).status).toBe(400);
  });
  it('registra a venda; erro de item vem com o índice', async () => {
    const bad = await call('POST', '/api/vendas', { body: { sellerId: seller.id, payment: 'pix', items: [{ productId: product.id, quantity: 1.5 }] } });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details).toHaveProperty(['items.0.quantity']);
    sale = (await call('POST', '/api/vendas', { body: { sellerId: seller.id, payment: 'credito', customer: 'Lúcia', items: [{ productId: product.id, quantity: 3 }] } })).body;
    expect(sale).toMatchObject({ number: 1, totalCents: 47_970, date: '2026-12-10' });
  });
  it('painel com comissão e extrato em CSV', async () => {
    const d = (await call('GET', '/api/painel?mes=2026-12')).body;
    expect(d.sellers[0]).toMatchObject({ name: 'João Pedro', percentOfGoal: 95.9, rate: 3, commissionCents: 1439 });
    const res = await call('GET', `/api/vendedores/${seller.id}/extrato.csv?mes=2026-12`, { raw: true });
    expect(res.headers.get('content-disposition')).toContain('comissao-joao-pedro-2026-12.csv');
    expect(await res.text()).toContain('Comissão;;;;14,39');
  });
  it('cancela e exporta as vendas do mês', async () => {
    expect((await call('POST', `/api/vendas/${sale.id}/cancelamento`, { body: { reason: 'Cliente desistiu' } })).body.status).toBe('cancelada');
    expect((await call('GET', '/api/painel?mes=2026-12')).body.revenueCents).toBe(0);
    const csv = await (await call('GET', '/api/vendas.csv?mes=2026-12', { raw: true })).text();
    expect(csv).toContain('1;10/12/2026;João Pedro;Lúcia;3× Kit presente;Cartão de crédito;0,00;479,70;Cancelada;Cliente desistiu');
  });
  it('faixas de comissão inválidas dão 422', async () => {
    expect((await call('PUT', '/api/comissao', { body: { tiers: [] } })).status).toBe(422);
    expect((await call('PUT', '/api/comissao', { body: { tiers: [{ from: 0, rate: 2.5 }, { from: 100, rate: 4 }] } })).body).toEqual([{ from: 0, rate: 2.5 }, { from: 100, rate: 4 }]);
  });
});
