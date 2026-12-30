import { beforeEach, describe, expect, it } from 'vitest';
import { abcCurve, commissionFor, createSales, daysInMonth, lineTotal, pace, prevMonth, saleDays } from '../server/sales.js';

process.emitWarning = () => {};
let s, clock, ana, bia, cafe, prensa;
const err = (fn) => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('não falhou');
};
const sell = (extra = {}) => s.createSale({ date: '2026-12-10', sellerId: ana.id, payment: 'pix', items: [{ productId: cafe.id, quantity: 2 }], ...extra });
beforeEach(() => {
  clock = { now: new Date('2026-12-10T15:00:00Z') };
  s = createSales(':memory:', { now: () => clock.now });
  ana = s.addSeller({ name: 'Ana' });
  bia = s.addSeller({ name: 'Bia' });
  cafe = s.saveProduct({ code: 'caf-1', name: 'Café 250 g', category: 'Cafés', priceCents: 4890, costCents: 2600 });
  prensa = s.saveProduct({ code: 'UTE-1', name: 'Prensa francesa', category: 'Utensílios', priceCents: 14990, costCents: 8200 });
});

describe('contas puras', () => {
  it('meses e linha da venda', () => {
    expect([daysInMonth('2026-02'), daysInMonth('2028-02'), daysInMonth('2026-12')]).toEqual([28, 29, 31]);
    expect([prevMonth('2026-01'), prevMonth('2026-12')]).toEqual(['2025-12', '2026-11']);
    expect([lineTotal(3, 1000, 500), lineTotal(1, 1000, 5000)]).toEqual([2500, 0]);
  });
  it('comissão pela faixa alcançada vale para todo o vendido', () => {
    expect(commissionFor(79_000, 100_000)).toMatchObject({ percentOfGoal: 79, rate: 2, commissionCents: 1580, next: { from: 80, rate: 3, missingCents: 1000 } });
    expect(commissionFor(80_000, 100_000)).toMatchObject({ rate: 3, commissionCents: 2400 });
    expect(commissionFor(125_000, 100_000)).toMatchObject({ rate: 5, next: null });
    expect(commissionFor(50_000, null)).toMatchObject({ percentOfGoal: null, rate: 2, commissionCents: 1000, next: null });
  });
  it('dias de venda (segunda a sábado) e ritmo da meta', () => {
    expect(saleDays('2026-12', '2026-12-10')).toMatchObject({ total: 27, elapsed: 9 });
    const p = pace(300_000, 900_000, '2026-12', '2026-12-10');
    expect(p).toMatchObject({ saleDays: 27, elapsed: 9, remaining: 18, projectionCents: 900_000, expectedSoFarCents: 300_000, onTrack: true, perDayNeededCents: 33_334 });
    expect(pace(500, 900, '2026-11', '2026-12-10')).toMatchObject({ remaining: 0, projectionCents: 500, perDayNeededCents: null });
  });
  it('curva ABC: o item que cruza os 80% ainda é A', () => {
    const c = abcCurve([{ name: 'a', revenueCents: 50 }, { name: 'b', revenueCents: 35 }, { name: 'c', revenueCents: 10 }, { name: 'd', revenueCents: 5 }, { name: 'e', revenueCents: 0 }]);
    expect(c.map((x) => [x.name, x.class, x.cumulative])).toEqual([['a', 'A', 50], ['b', 'A', 85], ['c', 'B', 95], ['d', 'C', 100]]);
  });
});

describe('cadastros', () => {
  it('produto: código único (maiúsculo), custo não passa do preço; vendedor sem repetir', () => {
    expect(cafe.code).toBe('CAF-1');
    expect(cafe.marginPct).toBe(46.8);
    expect(err(() => s.saveProduct({ code: 'CAF-1', name: 'Outro', category: 'x', priceCents: 1, costCents: 0 })).details.code).toMatch(/Já existe/);
    expect(err(() => s.saveProduct({ code: 'X 1', name: '', category: '', priceCents: 0, costCents: 5 })).details).toMatchObject({ code: expect.any(String), name: expect.any(String), category: expect.any(String), priceCents: expect.any(String) });
    expect(err(() => s.saveProduct({ code: 'X1', name: 'Xícara', category: 'x', priceCents: 100, costCents: 200 })).details.costCents).toMatch(/maior/);
    expect(err(() => s.addSeller({ name: 'ana' })).details.name).toMatch(/Já existe/);
  });
});

describe('vendas', () => {
  it('usa o preço do cadastro, guarda custo e numera em sequência', () => {
    const v = sell({ items: [{ productId: cafe.id, quantity: 2 }, { productId: prensa.id, quantity: 1, discountCents: 990 }], discountCents: 780 });
    expect(v).toMatchObject({ number: 1, totalCents: 9780 + 14000 - 780, costCents: 5200 + 8200, seller: 'Ana' });
    expect(v.items.map((i) => i.totalCents)).toEqual([9780, 14000]);
    expect(sell().number).toBe(2);
  });
  it('valida itens, descontos, data e vendedor', () => {
    const e = err(() => s.createSale({ date: '2026-12-11', sellerId: 99, payment: 'fiado', items: [{ productId: 99, quantity: 0 }, { productId: cafe.id, quantity: 1, discountCents: 5000 }] }));
    expect(Object.keys(e.details).sort()).toEqual(['date', 'items.0.productId', 'items.0.quantity', 'items.1.discountCents', 'payment', 'sellerId']);
    expect(err(() => sell({ discountCents: 99_999 })).details.discountCents).toMatch(/subtotal/);
    s.setSellerActive(bia.id, false);
    expect(err(() => sell({ sellerId: bia.id })).details.sellerId).toMatch(/inativo/);
    expect(err(() => sell({ items: [] })).details.items).toBeTruthy();
  });
  it('cancelamento exige motivo e tira a venda dos totais', () => {
    const v = sell();
    sell();
    expect(err(() => s.cancelSale(v.id, { reason: '' })).details.reason).toBeTruthy();
    s.cancelSale(v.id, { reason: 'Lançada em duplicidade' });
    expect(err(() => s.cancelSale(v.id, { reason: 'de novo' })).status).toBe(409);
    const d = s.dashboard('2026-12');
    expect(d).toMatchObject({ revenueCents: 9780, count: 1, cancelled: { count: 1, totalCents: 9780 } });
    expect(s.listSales({ month: '2026-12', status: 'cancelada' })).toHaveLength(1);
  });
});

describe('metas, painel e comissão', () => {
  it('meta por vendedor e mês, cópia do mês anterior, ranking e equipe', () => {
    s.setGoal(ana.id, '2026-11', 50_000);
    s.setGoal(bia.id, '2026-11', 40_000);
    expect(s.copyGoals('2026-12')).toEqual({ copied: 2 });
    expect(s.copyGoals('2026-12')).toEqual({ copied: 0 });
    sell();
    sell({ sellerId: bia.id, items: [{ productId: prensa.id, quantity: 2 }] });
    const d = s.dashboard('2026-12');
    expect(d.sellers.map((x) => [x.rank, x.name, x.soldCents, x.percentOfGoal, x.rate])).toEqual([[1, 'Bia', 29_980, 75, 2], [2, 'Ana', 9780, 19.6, 2]]);
    expect(d.team).toMatchObject({ goalCents: 90_000, percentOfGoal: 44.2 });
    expect(d.marginPct).toBe(Math.round(((39_760 - 21_600) / 39_760) * 1000) / 10);
  });
  it('comparação com o mesmo período do mês anterior', () => {
    sell();
    sell({ date: '2026-11-05' });
    sell({ date: '2026-11-05' });
    sell({ date: '2026-11-20' }); // depois do dia 10: fica fora da comparação
    const d = s.dashboard('2026-12');
    expect(d.previous).toMatchObject({ month: '2026-11', until: '2026-11-10', revenueCents: 19_560, deltaPct: -50 });
    expect(d.daily.find((x) => x.date === '2026-12-10').cumulativeCents).toBe(9780);
    expect(d.daily.find((x) => x.date === '2026-12-11').cumulativeCents).toBeNull();
  });
  it('faixas de comissão configuráveis e validadas; extrato do vendedor', () => {
    expect(err(() => s.setTiers([{ from: 10, rate: 1 }])).details.tiers).toMatch(/começar em 0/);
    expect(err(() => s.setTiers([{ from: 0, rate: 1 }, { from: 0, rate: 2 }])).details.tiers).toMatch(/mesmo ponto/);
    s.setTiers([{ from: 100, rate: 6 }, { from: 0, rate: 1 }]);
    s.setGoal(ana.id, '2026-12', 9000);
    sell({ customer: 'Padaria Estrela' });
    const st = s.statement(ana.id, '2026-12');
    expect(st.filename).toBe('comissao-ana-2026-12.csv');
    expect(st.rows.at(-1)).toEqual(['Comissão', '', '', '', '5,87']);
    expect(st.rows.at(-3)).toEqual(['Atingimento', '', '', '', '108,7%']);
    expect(st.rows[3]).toEqual(['10/12/2026', 1, 'Padaria Estrela', 'Pix', '97,80']);
  });
  it('ABC por período e mês inválido', () => {
    sell({ items: [{ productId: cafe.id, quantity: 10 }] });
    sell({ date: '2026-10-02', items: [{ productId: prensa.id, quantity: 5 }] });
    expect(s.abc({ month: '2026-12', months: 1 }).map((x) => x.code)).toEqual(['CAF-1']);
    expect(s.abc({ month: '2026-12', months: 3 }).map((x) => [x.code, x.class])).toEqual([['UTE-1', 'A'], ['CAF-1', 'A']]) // a prensa fica em 61%: o café cruza os 80% e ainda é A;
    expect(err(() => s.dashboard('2026-13')).status).toBe(400);
  });
});
