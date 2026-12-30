/**
 * Regras do controle de vendas: produtos, vendedores, vendas com itens e descontos (valores em
 * centavos), cancelamento com motivo, metas mensais com ritmo e projeção, comissão por faixa de
 * atingimento da meta, ranking, comparação com o mês anterior e curva ABC de produtos.
 */
import { openDatabase, transaction } from './db.js';
import { HttpError } from './http.js';
import { isDate, todayAt } from './shared/dates.js';
import { daysInMonth, lineTotal, prevMonth } from './shared/calc.js';

export { daysInMonth, lineTotal, prevMonth };

const MIGRATIONS = [
  `CREATE TABLE sellers (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL
   );
   CREATE TABLE products (
     id INTEGER PRIMARY KEY,
     code TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     category TEXT NOT NULL,
     price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
     cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0),
     active INTEGER NOT NULL DEFAULT 1
   );
   CREATE TABLE goals (
     seller_id INTEGER NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
     month TEXT NOT NULL,
     goal_cents INTEGER NOT NULL CHECK (goal_cents >= 0),
     PRIMARY KEY (seller_id, month)
   );
   CREATE TABLE sales (
     id INTEGER PRIMARY KEY,
     number INTEGER NOT NULL UNIQUE,
     date TEXT NOT NULL,
     seller_id INTEGER NOT NULL REFERENCES sellers(id),
     customer TEXT,
     payment TEXT NOT NULL,
     discount_cents INTEGER NOT NULL DEFAULT 0,
     total_cents INTEGER NOT NULL,
     cost_cents INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'concluida',
     cancel_reason TEXT,
     cancelled_at TEXT,
     created_at TEXT NOT NULL
   );
   CREATE TABLE sale_items (
     id INTEGER PRIMARY KEY,
     sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
     product_id INTEGER NOT NULL REFERENCES products(id),
     name TEXT NOT NULL,
     quantity INTEGER NOT NULL CHECK (quantity > 0),
     unit_cents INTEGER NOT NULL,
     discount_cents INTEGER NOT NULL DEFAULT 0,
     total_cents INTEGER NOT NULL,
     cost_cents INTEGER NOT NULL
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE INDEX sales_date ON sales (date, status);
   CREATE INDEX items_sale ON sale_items (sale_id);`,
];

export const PAYMENTS = { pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito', dinheiro: 'Dinheiro', boleto: 'Boleto' };
/** Comissão por faixa: a taxa da faixa alcançada vale para todas as vendas do mês. */
export const DEFAULT_TIERS = [
  { from: 0, rate: 2 },
  { from: 80, rate: 3 },
  { from: 100, rate: 4 },
  { from: 120, rate: 5 },
];
/** Dias com venda (0 = domingo … 6 = sábado): usados no ritmo da meta. */
export const DEFAULT_SALE_DAYS = [1, 2, 3, 4, 5, 6];

const fail = (details, message = 'Confira os campos destacados.') => {
  throw new HttpError(422, 'validation_failed', message, details);
};
const text = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const isMonth = (m) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const pct1 = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

/** Faixa de comissão para um % da meta; sem meta, vale a primeira faixa. */
export function commissionFor(soldCents, goalCents, tiers = DEFAULT_TIERS) {
  const sorted = [...tiers].sort((a, b) => a.from - b.from);
  const reached = goalCents ? (soldCents / goalCents) * 100 : null;
  let tier = sorted[0];
  if (reached !== null) for (const t of sorted) if (reached >= t.from) tier = t;
  const next = reached === null ? null : sorted.find((t) => t.from > tier.from) ?? null;
  return {
    percentOfGoal: reached === null ? null : Math.round(reached * 10) / 10,
    rate: tier.rate,
    commissionCents: Math.round((soldCents * tier.rate) / 100),
    next: next ? { from: next.from, rate: next.rate, missingCents: Math.max(0, Math.ceil((goalCents * next.from) / 100) - soldCents) } : null,
  };
}

/** Dias de venda do mês e quantos já passaram até `today` (inclusive). */
export function saleDays(month, today, days = DEFAULT_SALE_DAYS) {
  const set = new Set(days);
  let total = 0;
  let elapsed = 0;
  const list = [];
  for (let d = 1; d <= daysInMonth(month); d += 1) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const isSaleDay = set.has(new Date(`${iso}T12:00:00Z`).getUTCDay());
    if (isSaleDay) {
      total += 1;
      if (iso <= today) elapsed += 1;
    }
    list.push({ date: iso, saleDay: isSaleDay, saleDaysSoFar: total });
  }
  return { total, elapsed, list };
}

/** Ritmo: projeção no fim do mês e quanto precisa vender por dia restante. */
export function pace(soldCents, goalCents, month, today, days = DEFAULT_SALE_DAYS) {
  const { total, elapsed } = saleDays(month, today, days);
  const finished = today > `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const remaining = Math.max(0, total - elapsed);
  const projection = finished || !elapsed ? soldCents : Math.round((soldCents / elapsed) * total);
  const expectedSoFar = goalCents ? Math.round((goalCents * elapsed) / total) : null;
  return {
    saleDays: total,
    elapsed,
    remaining,
    projectionCents: projection,
    expectedSoFarCents: expectedSoFar,
    onTrack: goalCents ? soldCents >= expectedSoFar : null,
    perDayNeededCents: goalCents && remaining && soldCents < goalCents ? Math.ceil((goalCents - soldCents) / remaining) : null,
  };
}

/** Curva ABC por faturamento: A até 80% acumulado, B até 95%, C o resto. */
export function abcCurve(rows) {
  const sorted = [...rows].filter((r) => r.revenueCents > 0).sort((a, b) => b.revenueCents - a.revenueCents || String(a.name).localeCompare(b.name));
  const total = sorted.reduce((s, r) => s + r.revenueCents, 0);
  let acc = 0;
  return sorted.map((r) => {
    const before = acc;
    acc += r.revenueCents;
    // a classe vem de onde o item começa: o que cruza os 80% ainda é A
    const cls = before / total < 0.8 ? 'A' : before / total < 0.95 ? 'B' : 'C';
    return { ...r, share: pct1(r.revenueCents, total), cumulative: pct1(acc, total), class: cls };
  });
}

export function createSales(file, { now = () => new Date(), utcOffsetMinutes = -180 } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const today = () => todayAt(utcOffsetMinutes, now().getTime());
  const stamp = () => now().toISOString();
  const setting = (key, fallback) => {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return r ? JSON.parse(r.value) : fallback;
  };
  const saveSetting = (key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  const tiers = () => setting('tiers', DEFAULT_TIERS);
  const days = () => setting('saleDays', DEFAULT_SALE_DAYS);
  const sellerRow = (id) => {
    const r = db.prepare('SELECT * FROM sellers WHERE id = ?').get(Number(id));
    if (!r) throw new HttpError(404, 'not_found', 'Vendedor não encontrado.');
    return r;
  };
  const toSeller = (r) => ({ id: r.id, name: r.name, active: Boolean(r.active) });
  const toProduct = (r) => ({ id: r.id, code: r.code, name: r.name, category: r.category, priceCents: r.price_cents, costCents: r.cost_cents, marginPct: r.price_cents ? pct1(r.price_cents - r.cost_cents, r.price_cents) : null, active: Boolean(r.active) });
  const monthRange = (month) => [`${month}-01`, `${month}-${String(daysInMonth(month)).padStart(2, '0')}`];
  const checkMonth = (m) => {
    if (!isMonth(m)) throw new HttpError(400, 'invalid_parameter', 'Mês no formato AAAA-MM.');
    return m;
  };

  function toSale(r, withItems = false) {
    const s = { id: r.id, number: r.number, date: r.date, sellerId: r.seller_id, seller: db.prepare('SELECT name FROM sellers WHERE id = ?').get(r.seller_id).name, customer: r.customer, payment: r.payment, paymentLabel: PAYMENTS[r.payment], discountCents: r.discount_cents, totalCents: r.total_cents, costCents: r.cost_cents, status: r.status, cancelReason: r.cancel_reason, cancelledAt: r.cancelled_at, createdAt: r.created_at };
    const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(r.id);
    s.itemCount = items.reduce((a, i) => a + i.quantity, 0);
    if (withItems) s.items = items.map((i) => ({ productId: i.product_id, name: i.name, quantity: i.quantity, unitCents: i.unit_cents, discountCents: i.discount_cents, totalCents: i.total_cents }));
    else s.summary = items.map((i) => `${i.quantity}× ${i.name}`).join(', ');
    return s;
  }
  /** Vendas concluídas de um intervalo de datas (inclusive). */
  const concluded = (from, to, sellerId = null) => db.prepare(`SELECT * FROM sales WHERE status = 'concluida' AND date BETWEEN ? AND ?${sellerId ? ' AND seller_id = ?' : ''}`).all(from, to, ...(sellerId ? [Number(sellerId)] : []));
  const sum = (rows, k = 'total_cents') => rows.reduce((a, r) => a + r[k], 0);
  const goalOf = (sellerId, month) => db.prepare('SELECT goal_cents FROM goals WHERE seller_id = ? AND month = ?').get(sellerId, month)?.goal_cents ?? null;

  const api = {
    db,
    today,
    close: () => db.close(),

    // ───── cadastros
    sellers: ({ all = false } = {}) => db.prepare(`SELECT * FROM sellers${all ? '' : ' WHERE active = 1'} ORDER BY name`).all().map(toSeller),
    addSeller({ name }) {
      const n = text(name, 80);
      if (n.length < 2) fail({ name: 'Informe o nome.' });
      if (db.prepare('SELECT 1 FROM sellers WHERE name = ?').get(n)) fail({ name: 'Já existe um vendedor com esse nome.' });
      const r = db.prepare('INSERT INTO sellers (name, created_at) VALUES (?, ?)').run(n, stamp());
      return toSeller(sellerRow(Number(r.lastInsertRowid)));
    },
    setSellerActive(id, active) {
      const r = sellerRow(id);
      db.prepare('UPDATE sellers SET active = ? WHERE id = ?').run(active ? 1 : 0, r.id);
      return toSeller(sellerRow(r.id));
    },
    products: ({ all = false, q } = {}) => {
      let rows = db.prepare(`SELECT * FROM products${all ? '' : ' WHERE active = 1'} ORDER BY name`).all();
      if (q) {
        const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
        rows = rows.filter((r) => norm(`${r.code} ${r.name} ${r.category}`).includes(norm(q)));
      }
      return rows.map(toProduct);
    },
    saveProduct(input, id = null) {
      const cur = id ? db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id)) : null;
      if (id && !cur) throw new HttpError(404, 'not_found', 'Produto não encontrado.');
      const v = { code: cur?.code, name: cur?.name, category: cur?.category, priceCents: cur?.price_cents, costCents: cur?.cost_cents, active: cur ? Boolean(cur.active) : true, ...input };
      const d = {};
      const code = text(v.code, 30).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(code)) d.code = 'Código com letras, números, ponto ou hífen.';
      else if (db.prepare('SELECT 1 FROM products WHERE code = ? AND id IS NOT ?').get(code, cur?.id ?? null)) d.code = 'Já existe um produto com esse código.';
      const name = text(v.name, 120);
      if (name.length < 2) d.name = 'Informe o nome.';
      const category = text(v.category, 60);
      if (!category) d.category = 'Informe a categoria.';
      if (!Number.isSafeInteger(v.priceCents) || v.priceCents <= 0) d.priceCents = 'Preço inválido.';
      if (!Number.isSafeInteger(v.costCents) || v.costCents < 0) d.costCents = 'Custo inválido.';
      else if (!d.priceCents && v.costCents > v.priceCents) d.costCents = 'Custo maior que o preço: confira os valores.';
      if (Object.keys(d).length) fail(d);
      if (cur) db.prepare('UPDATE products SET code=?, name=?, category=?, price_cents=?, cost_cents=?, active=? WHERE id=?').run(code, name, category, v.priceCents, v.costCents, v.active ? 1 : 0, cur.id);
      const r = cur ?? { id: Number(db.prepare('INSERT INTO products (code, name, category, price_cents, cost_cents) VALUES (?,?,?,?,?)').run(code, name, category, v.priceCents, v.costCents).lastInsertRowid) };
      return toProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(r.id));
    },

    // ───── vendas
    /**
     * Registra a venda. Itens: { productId, quantity, unitCents?, discountCents? } (o preço vem do
     * cadastro se não for informado). O desconto geral não pode passar do subtotal.
     */
    createSale({ date, sellerId, customer, payment, items, discountCents = 0 }) {
      const d = {};
      const when = date ?? today();
      if (!isDate(when)) d.date = 'Data inválida.';
      else if (when > today()) d.date = 'A data não pode estar no futuro.';
      const seller = db.prepare('SELECT * FROM sellers WHERE id = ?').get(Number(sellerId));
      if (!seller) d.sellerId = 'Escolha o vendedor.';
      else if (!seller.active) d.sellerId = 'Vendedor inativo.';
      if (!(payment in PAYMENTS)) d.payment = 'Escolha a forma de pagamento.';
      if (!Array.isArray(items) || !items.length) d.items = 'Inclua ao menos um item.';
      else if (items.length > 100) d.items = 'No máximo 100 itens por venda.';
      const lines = [];
      (Array.isArray(items) ? items : []).forEach((it, i) => {
        const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(it?.productId));
        const q = Number(it?.quantity);
        const unit = it?.unitCents ?? p?.price_cents;
        const disc = it?.discountCents ?? 0;
        if (!p || !p.active) d[`items.${i}.productId`] = 'Produto inválido ou inativo.';
        if (!Number.isInteger(q) || q < 1 || q > 100_000) d[`items.${i}.quantity`] = 'Quantidade inteira a partir de 1.';
        if (p && (!Number.isSafeInteger(unit) || unit < 0)) d[`items.${i}.unitCents`] = 'Preço inválido.';
        if (!Number.isSafeInteger(disc) || disc < 0 || (Number.isInteger(q) && Number.isSafeInteger(unit) && disc > q * unit)) d[`items.${i}.discountCents`] = 'Desconto maior que o valor do item.';
        if (p) lines.push({ p, q, unit, disc, total: lineTotal(q, unit, disc) });
      });
      const subtotal = lines.reduce((a, l) => a + l.total, 0);
      if (!Number.isSafeInteger(discountCents) || discountCents < 0) d.discountCents = 'Desconto inválido.';
      else if (discountCents > subtotal) d.discountCents = 'O desconto passa do subtotal.';
      if (Object.keys(d).length) fail(d);
      const cost = lines.reduce((a, l) => a + l.p.cost_cents * l.q, 0);
      return transaction(db, () => {
        const number = (db.prepare('SELECT MAX(number) AS n FROM sales').get().n ?? 0) + 1;
        const r = db.prepare('INSERT INTO sales (number, date, seller_id, customer, payment, discount_cents, total_cents, cost_cents, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(number, when, seller.id, text(customer, 120) || null, payment, discountCents, subtotal - discountCents, cost, stamp());
        const id = Number(r.lastInsertRowid);
        const ins = db.prepare('INSERT INTO sale_items (sale_id, product_id, name, quantity, unit_cents, discount_cents, total_cents, cost_cents) VALUES (?,?,?,?,?,?,?,?)');
        for (const l of lines) ins.run(id, l.p.id, l.p.name, l.q, l.unit, l.disc, l.total, l.p.cost_cents * l.q);
        return api.sale(id);
      });
    },
    sale(id) {
      const r = db.prepare('SELECT * FROM sales WHERE id = ?').get(Number(id));
      if (!r) throw new HttpError(404, 'not_found', 'Venda não encontrada.');
      return toSale(r, true);
    },
    listSales({ month, sellerId, status, q } = {}) {
      const [from, to] = monthRange(checkMonth(month ?? today().slice(0, 7)));
      let rows = db.prepare(`SELECT * FROM sales WHERE date BETWEEN ? AND ?${sellerId ? ' AND seller_id = ?' : ''} ORDER BY date DESC, number DESC`).all(from, to, ...(sellerId ? [Number(sellerId)] : []));
      if (status) rows = rows.filter((r) => r.status === status);
      let list = rows.map((r) => toSale(r));
      if (q) {
        const n = String(q).toLowerCase();
        list = list.filter((s) => String(s.number).includes(n) || (s.customer ?? '').toLowerCase().includes(n) || s.summary.toLowerCase().includes(n));
      }
      return list;
    },
    /** Cancela com motivo; a venda some dos totais, metas e comissões, mas fica no histórico. */
    cancelSale(id, { reason }) {
      const r = db.prepare('SELECT * FROM sales WHERE id = ?').get(Number(id));
      if (!r) throw new HttpError(404, 'not_found', 'Venda não encontrada.');
      if (r.status === 'cancelada') throw new HttpError(409, 'already_cancelled', 'Venda já cancelada.');
      const why = text(reason, 300);
      if (why.length < 3) fail({ reason: 'Diga o motivo do cancelamento.' });
      db.prepare("UPDATE sales SET status = 'cancelada', cancel_reason = ?, cancelled_at = ? WHERE id = ?").run(why, stamp(), r.id);
      return api.sale(r.id);
    },

    // ───── metas e comissões
    setGoal(sellerId, month, goalCents) {
      const s = sellerRow(sellerId);
      checkMonth(month);
      if (!Number.isSafeInteger(goalCents) || goalCents < 0) fail({ goalCents: 'Meta inválida.' });
      if (goalCents === 0) db.prepare('DELETE FROM goals WHERE seller_id = ? AND month = ?').run(s.id, month);
      else db.prepare('INSERT INTO goals (seller_id, month, goal_cents) VALUES (?,?,?) ON CONFLICT(seller_id, month) DO UPDATE SET goal_cents = excluded.goal_cents').run(s.id, month, goalCents);
      return { sellerId: s.id, month, goalCents: goalCents || null };
    },
    /** Copia as metas do mês anterior para os vendedores ativos sem meta no mês. */
    copyGoals(month) {
      checkMonth(month);
      const prev = prevMonth(month);
      let n = 0;
      for (const s of api.sellers()) {
        const g = goalOf(s.id, prev);
        if (g && !goalOf(s.id, month)) {
          db.prepare('INSERT INTO goals (seller_id, month, goal_cents) VALUES (?,?,?)').run(s.id, month, g);
          n += 1;
        }
      }
      return { copied: n };
    },
    tiers,
    setTiers(list) {
      if (!Array.isArray(list) || !list.length || list.length > 8) fail({ tiers: 'De 1 a 8 faixas.' });
      const clean = list.map((t) => ({ from: Number(t.from), rate: Number(t.rate) }));
      if (clean.some((t) => !Number.isFinite(t.from) || t.from < 0 || t.from > 500 || !Number.isFinite(t.rate) || t.rate < 0 || t.rate > 50)) fail({ tiers: 'Faixas de 0% a 500% da meta, com taxa de 0% a 50%.' });
      clean.sort((a, b) => a.from - b.from);
      if (clean[0].from !== 0) fail({ tiers: 'A primeira faixa precisa começar em 0% da meta.' });
      if (new Set(clean.map((t) => t.from)).size !== clean.length) fail({ tiers: 'Duas faixas começam no mesmo ponto.' });
      saveSetting('tiers', clean);
      return clean;
    },
    saleDays: days,

    // ───── relatórios
    /** Painel do mês: totais, comparação, dia a dia, ritmo da equipe e de cada vendedor. */
    dashboard(month = today().slice(0, 7)) {
      checkMonth(month);
      const t = today();
      const [from, to] = monthRange(month);
      const cut = t < to ? (t < from ? from : t) : to; // até hoje no mês atual
      const rows = concluded(from, to);
      const revenue = sum(rows);
      // mesmo período do mês anterior (dia 1 até o mesmo dia, ou o mês inteiro se este já acabou)
      const pm = prevMonth(month);
      const dayCut = Math.min(Number(cut.slice(8, 10)), daysInMonth(pm));
      const prevRows = concluded(`${pm}-01`, `${pm}-${String(dayCut).padStart(2, '0')}`);
      const prevRevenue = sum(prevRows);
      const cancelled = db.prepare("SELECT total_cents FROM sales WHERE status = 'cancelada' AND date BETWEEN ? AND ?").all(from, to);
      const items = rows.length ? db.prepare(`SELECT SUM(quantity) AS n FROM sale_items WHERE sale_id IN (${rows.map((r) => r.id).join(',')})`).get().n : 0;

      const sellers = api.sellers({ all: true }).map((s) => {
        const mine = rows.filter((r) => r.seller_id === s.id);
        const sold = sum(mine);
        const goal = goalOf(s.id, month);
        return { id: s.id, name: s.name, active: s.active, soldCents: sold, count: mine.length, avgTicketCents: mine.length ? Math.round(sold / mine.length) : null, goalCents: goal, ...commissionFor(sold, goal, tiers()), pace: pace(sold, goal, month, t, days()) };
      }).filter((s) => s.active || s.count);
      sellers.sort((a, b) => b.soldCents - a.soldCents);
      sellers.forEach((s, i) => (s.rank = i + 1));
      const teamGoal = sellers.reduce((a, s) => a + (s.goalCents ?? 0), 0) || null;

      const sd = saleDays(month, t, days());
      let acc = 0;
      const daily = sd.list.map((d) => {
        const v = sum(rows.filter((r) => r.date === d.date));
        acc += v;
        return { date: d.date, saleDay: d.saleDay, revenueCents: v, cumulativeCents: d.date <= cut ? acc : null, goalPaceCents: teamGoal ? Math.round((teamGoal * d.saleDaysSoFar) / sd.total) : null };
      });
      const byPayment = Object.entries(PAYMENTS).map(([k, label]) => {
        const r = rows.filter((x) => x.payment === k);
        return { key: k, label, count: r.length, totalCents: sum(r) };
      }).filter((x) => x.count);
      return {
        month,
        until: cut,
        revenueCents: revenue,
        count: rows.length,
        avgTicketCents: rows.length ? Math.round(revenue / rows.length) : null,
        itemsSold: items ?? 0,
        grossProfitCents: revenue - sum(rows, 'cost_cents'),
        marginPct: pct1(revenue - sum(rows, 'cost_cents'), revenue),
        cancelled: { count: cancelled.length, totalCents: sum(cancelled) },
        previous: { month: pm, until: `${pm}-${String(dayCut).padStart(2, '0')}`, revenueCents: prevRevenue, count: prevRows.length, deltaPct: prevRevenue ? pct1(revenue - prevRevenue, prevRevenue) : null },
        team: { goalCents: teamGoal, percentOfGoal: teamGoal ? pct1(revenue, teamGoal) : null, pace: pace(revenue, teamGoal, month, t, days()) },
        sellers,
        daily,
        byPayment,
        topProducts: api.abc({ month, months: 1 }).slice(0, 5),
      };
    },
    /** Curva ABC dos últimos `months` meses terminando em `month`. */
    abc({ month = today().slice(0, 7), months = 3 } = {}) {
      checkMonth(month);
      const n = Math.min(12, Math.max(1, Number(months) || 3));
      let start = month;
      for (let i = 1; i < n; i += 1) start = prevMonth(start);
      const rows = db.prepare(`SELECT i.product_id AS productId, p.code, p.name, p.category, SUM(i.quantity) AS quantity, SUM(i.total_cents) AS revenueCents, SUM(i.cost_cents) AS costCents
        FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id
        WHERE s.status = 'concluida' AND s.date BETWEEN ? AND ? GROUP BY i.product_id`).all(`${start}-01`, monthRange(month)[1]);
      return abcCurve(rows.map((r) => ({ ...r, marginPct: pct1(r.revenueCents - r.costCents, r.revenueCents) })));
    },
    /** Extrato de comissão de um vendedor no mês (linhas para CSV). */
    statement(sellerId, month) {
      const s = sellerRow(sellerId);
      checkMonth(month);
      const [from, to] = monthRange(month);
      const rows = concluded(from, to, s.id).sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
      const sold = sum(rows);
      const c = commissionFor(sold, goalOf(s.id, month), tiers());
      const money = (cents) => (cents / 100).toFixed(2).replace('.', ',');
      return {
        filename: `comissao-${s.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').toLowerCase()}-${month}.csv`,
        rows: [
          ['Extrato de comissão', s.name, month],
          [],
          ['Data', 'Venda', 'Cliente', 'Pagamento', 'Valor (R$)'],
          ...rows.map((r) => [r.date.split('-').reverse().join('/'), r.number, r.customer ?? '', PAYMENTS[r.payment], money(r.total_cents)]),
          [],
          ['Total vendido', '', '', '', money(sold)],
          ['Meta', '', '', '', c.percentOfGoal === null ? 'sem meta' : money(goalOf(s.id, month))],
          ['Atingimento', '', '', '', c.percentOfGoal === null ? '—' : `${String(c.percentOfGoal).replace('.', ',')}%`],
          ['Taxa da faixa', '', '', '', `${String(c.rate).replace('.', ',')}%`],
          ['Comissão', '', '', '', money(c.commissionCents)],
        ],
      };
    },
    salesCsvRows(filters) {
      return [['Venda', 'Data', 'Vendedor', 'Cliente', 'Itens', 'Pagamento', 'Desconto (R$)', 'Total (R$)', 'Situação', 'Motivo do cancelamento'], ...api.listSales(filters).map((s) => [s.number, s.date.split('-').reverse().join('/'), s.seller, s.customer ?? '', s.summary, s.paymentLabel, (s.discountCents / 100).toFixed(2).replace('.', ','), (s.totalCents / 100).toFixed(2).replace('.', ','), s.status === 'concluida' ? 'Concluída' : 'Cancelada', s.cancelReason ?? ''])];
    },
  };
  return api;
}

