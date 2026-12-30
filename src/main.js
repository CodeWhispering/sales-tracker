import '@fontsource/archivo/400.css';
import '@fontsource/archivo/600.css';
import '@fontsource/archivo/800.css';
import '@fontsource/ibm-plex-mono/400.css';
import './style.css';
import { $, $$, h, fill, toast } from './dom.js';
import { formatMoney, moneyInput, parseMoney } from '../server/shared/money.js';
import { formatDate } from '../server/shared/dates.js';
import { lineTotal, prevMonth } from '../server/shared/calc.js';

let config = null;
let month = '';
let tab = 'painel';
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthName = (m) => `${MONTHS[Number(m.slice(5)) - 1]} de ${m.slice(0, 4)}`;
const nextMonth = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 7);
const pct = (n) => (n === null || n === undefined ? '—' : `${String(n).replace('.', ',')}%`);
const money0 = (c) => formatMoney(c).replace(/,\d\d$/, '');
const TABS = [
  ['painel', 'Painel'],
  ['vendas', 'Vendas'],
  ['metas', 'Metas e comissões'],
  ['produtos', 'Produtos e curva ABC'],
  ['equipe', 'Equipe'],
];

// ───────────────────────────────────────── API
let key = '';
try {
  key = sessionStorage.getItem('vendas:chave') ?? '';
} catch {
  /* sem armazenamento */
}
class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Erro ${status}`);
    this.status = status;
    this.details = body?.error?.details ?? null;
  }
}
async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = {};
  if (key) headers['X-Api-Key'] = key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401) {
    $('#keybar').hidden = false;
    $('#key-msg').textContent = key ? 'Chave recusada.' : 'Este painel exige chave de acesso.';
    $('#key').focus();
  }
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return raw ? res : res.json();
}
$('#keybar').addEventListener('submit', (e) => {
  e.preventDefault();
  key = $('#key').value.trim();
  try {
    sessionStorage.setItem('vendas:chave', key);
  } catch {
    /* ok */
  }
  $('#keybar').hidden = true;
  start();
});
function showErrors(form, err) {
  $$('.field__err', form).forEach((n) => n.remove());
  $$('[aria-invalid]', form).forEach((n) => n.removeAttribute('aria-invalid'));
  if (err.status !== 422 || !err.details) return toast(err.message);
  let any = false;
  for (const [name, msg] of Object.entries(err.details)) {
    const input = form.elements[name] ?? form.querySelector(`[data-field="${name}"]`);
    const host = input?.closest?.('label') ?? input?.closest?.('[data-host]');
    if (!host) continue;
    any = true;
    input.setAttribute('aria-invalid', 'true');
    host.append(h('span', { class: 'field__err' }, msg));
  }
  if (!any) toast(Object.values(err.details).join(' '));
  form.querySelector('[aria-invalid]')?.focus();
}
async function download(path, fallback) {
  try {
    const res = await api(path, { raw: true });
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) {
    toast(err.message);
  }
}
const field = (label, input, cls = '') => h('label', { class: `field ${cls}` }, label, input);

// ───────────────────────────────────────── navegação
function renderTabs() {
  fill($('#tabs'), TABS.map(([id, label]) => h('button', { type: 'button', 'aria-current': id === tab ? 'page' : null, class: id === tab ? 'is-on' : '', onclick: () => ((tab = id), render()) }, label)));
  $('#m-label').textContent = monthName(month);
  $('#m-next').disabled = month >= config.today.slice(0, 7);
}
$('#m-prev').addEventListener('click', () => ((month = prevMonth(month)), render()));
$('#m-next').addEventListener('click', () => ((month = nextMonth(month)), render()));
async function render() {
  renderTabs();
  try {
    await { painel: renderDashboard, vendas: renderSales, metas: renderGoals, produtos: renderProducts, equipe: renderTeam }[tab]();
  } catch (err) {
    if (err.status !== 401) toast(err.message);
  }
}

// ───────────────────────────────────────── painel
async function renderDashboard() {
  const d = await api(`/painel?mes=${month}`);
  const current = month === config.today.slice(0, 7);
  const delta = d.previous.deltaPct;
  const tile = (label, value, sub, cls = '') => h('div', { class: `tile ${cls}` }, h('span', { class: 'tile__l' }, label), h('strong', {}, value), sub ? h('span', { class: 'tile__s' }, sub) : null);
  fill(
    $('#main'),
    h('div', { class: 'tiles' },
      tile(current ? `Vendido até ${formatDate(d.until).slice(0, 5)}` : 'Vendido no mês', formatMoney(d.revenueCents), h('span', {}, delta === null ? 'sem vendas no mesmo período do mês anterior' : [h('b', { class: delta >= 0 ? 'up' : 'down' }, `${delta >= 0 ? '▲' : '▼'} ${pct(Math.abs(delta))}`), ` vs ${formatDate(d.previous.until).slice(0, 5)} do mês anterior`])),
      tile('Meta da equipe', d.team.goalCents ? pct(d.team.percentOfGoal) : '—', d.team.goalCents ? (current && d.team.pace.remaining ? `projeção ${money0(d.team.pace.projectionCents)} de ${money0(d.team.goalCents)}` : `${money0(d.revenueCents)} de ${money0(d.team.goalCents)}`) : 'defina as metas na aba Metas', d.team.goalCents && d.team.pace.onTrack === false && current ? 'tile--warn' : ''),
      tile('Ticket médio', d.avgTicketCents ? formatMoney(d.avgTicketCents) : '—', `${d.count} venda(s) · ${d.itemsSold} item(ns)`),
      tile('Margem bruta', pct(d.marginPct), `${formatMoney(d.grossProfitCents)} de lucro bruto${d.cancelled.count ? ` · ${d.cancelled.count} cancelada(s)` : ''}`),
    ),
    h('div', { class: 'dgrid' },
      h('section', { class: 'card', 'aria-labelledby': 'c-title' }, h('div', { class: 'card__head' }, h('h2', { id: 'c-title' }, 'Acumulado do mês'), h('ul', { class: 'legend' }, h('li', {}, h('i', { class: 'sw sw--sold' }), 'vendido'), d.team.goalCents ? h('li', {}, h('i', { class: 'sw sw--goal' }), 'ritmo para bater a meta') : null)), chart(d), current && d.team.pace.perDayNeededCents ? h('p', { class: 'hint' }, `Para bater a meta da equipe: ${formatMoney(d.team.pace.perDayNeededCents)} por dia de venda nos ${d.team.pace.remaining} dia(s) que faltam.`) : null),
      h('section', { class: 'card' }, h('h2', {}, 'Ranking'), h('ol', { class: 'rank' }, d.sellers.map((s) => sellerRow(s, current)))),
    ),
    h('div', { class: 'dgrid dgrid--even' },
      h('section', { class: 'card' }, h('h2', {}, 'Mais vendidos no mês'), d.topProducts.length ? h('ol', { class: 'best' }, d.topProducts.map((p) => h('li', {}, h('span', { class: `abc abc--${p.class}` }, p.class), h('span', { class: 'best__name' }, p.name, h('small', {}, `${p.quantity} un.`)), h('b', {}, formatMoney(p.revenueCents))))) : h('p', { class: 'muted' }, 'Nenhuma venda no mês.')),
      h('section', { class: 'card' }, h('h2', {}, 'Formas de pagamento'), d.byPayment.length ? h('ul', { class: 'hbars' }, d.byPayment.map((p) => h('li', {}, h('span', {}, p.label), h('span', { class: 'hbars__t' }, h('i', { style: `width:${(p.totalCents / d.revenueCents) * 100}%` })), h('b', {}, pct(Math.round((p.totalCents / d.revenueCents) * 1000) / 10))))) : h('p', { class: 'muted' }, '—')),
    ),
  );
}
function sellerRow(s, current) {
  const reached = s.percentOfGoal ?? 0;
  const expected = s.goalCents && current ? (s.pace.expectedSoFarCents / s.goalCents) * 100 : null;
  return h(
    'li',
    { class: 'rk' },
    h('span', { class: 'rk__pos' }, `${s.rank}º`),
    h('div', { class: 'rk__body' },
      h('div', { class: 'rk__top' }, h('b', {}, s.name), h('span', { class: 'mono' }, formatMoney(s.soldCents))),
      s.goalCents
        ? h('div', { class: 'bar', role: 'img', 'aria-label': `${pct(s.percentOfGoal)} da meta${expected !== null ? `; o esperado até hoje era ${Math.round(expected)}%` : ''}` }, h('i', { class: reached >= 100 ? 'is-done' : expected !== null && reached < expected ? 'is-behind' : '', style: `width:${Math.min(100, reached)}%` }), expected !== null ? h('b', { class: 'bar__mark', style: `left:${Math.min(100, expected)}%`, title: 'esperado até hoje' }) : null)
        : null,
      h('span', { class: 'rk__sub' }, s.goalCents ? `${pct(s.percentOfGoal)} da meta de ${money0(s.goalCents)}` : 'sem meta', ` · ${s.count} venda(s) · comissão ${formatMoney(s.commissionCents)} (${pct(s.rate)})`, current && s.goalCents && s.pace.remaining ? ` · projeção ${money0(s.pace.projectionCents)}` : ''),
    ),
  );
}
/** Linhas do acumulado e do ritmo da meta (mesmo eixo, em reais). */
function chart(d) {
  const W = 640;
  const H = 230;
  const P = { l: 56, r: 12, t: 10, b: 26 };
  const days = d.daily;
  const raw = Math.max(1, d.team.goalCents ?? 0, ...days.map((x) => x.cumulativeCents ?? 0));
  // escala "redonda": passo de 1, 2, 2,5 ou 5 × 10^n
  const mag = 10 ** Math.floor(Math.log10(raw / 4));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st * 4 >= raw);
  const max = step * 4;
  const x = (i) => P.l + (i / Math.max(1, days.length - 1)) * (W - P.l - P.r);
  const y = (v) => H - P.b - (v / max) * (H - P.t - P.b);
  const line = (k) => days.map((p, i) => [i, p[k]]).filter(([, v]) => v !== null).map(([i, v], j) => `${j ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const ticks = [0, 1, 2, 3, 4].map((k) => k * step);
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Vendido acumulado: ${formatMoney(d.revenueCents)} até ${formatDate(d.until)}${d.team.goalCents ? `; ritmo da meta até a mesma data: ${formatMoney(days.find((p) => p.date === d.until)?.goalPaceCents ?? 0)}` : ''}">
    ${ticks.map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${P.l - 8}" y="${y(v) + 4}" text-anchor="end" class="ax">${v >= 100000 ? `${String(v / 100000).replace('.', ',')} mil` : Math.round(v / 100)}</text>`).join('')}
    ${days.map((p, i) => (Number(p.date.slice(8)) % 5 === 1 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" class="ax">${p.date.slice(8)}</text>` : '')).join('')}
    ${d.team.goalCents ? `<path d="${line('goalPaceCents')}" class="ln ln--goal"/>` : ''}
    <path d="${line('cumulativeCents')}" class="ln ln--sold"/>
    ${days.map((p, i) => (p.cumulativeCents === null ? '' : `<g class="hit"><rect x="${x(i) - (W - P.l - P.r) / days.length / 2}" y="${P.t}" width="${(W - P.l - P.r) / days.length}" height="${H - P.t - P.b}"/><circle cx="${x(i)}" cy="${y(p.cumulativeCents)}" r="4"/><title>${formatDate(p.date)}: ${formatMoney(p.revenueCents)} no dia · acumulado ${formatMoney(p.cumulativeCents)}${p.goalPaceCents ? ` · ritmo da meta ${formatMoney(p.goalPaceCents)}` : ''}</title></g>`)).join('')}
  </svg>`;
  const box = h('div', { class: 'chartbox' });
  box.innerHTML = svg;
  return box;
}

// ───────────────────────────────────────── vendas
let products = [];
let sellers = [];
async function renderSales() {
  [products, sellers] = await Promise.all([api('/produtos'), api('/vendedores')]);
  const list = await api(`/vendas?mes=${month}`);
  fill(
    $('#main'),
    h('div', { class: 'sgrid' },
      saleForm(),
      h('section', { class: 'card' },
        h('div', { class: 'card__head' }, h('h2', {}, `Vendas de ${monthName(month)}`), h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => download(`/vendas.csv?mes=${month}`, `vendas-${month}.csv`) }, 'Planilha (CSV)')),
        list.length
          ? h('div', { class: 'scroll' }, h('table', { class: 'tbl', id: 'sales' }, h('thead', {}, h('tr', {}, h('th', {}, 'Nº'), h('th', {}, 'Data'), h('th', {}, 'Vendedor'), h('th', {}, 'Itens'), h('th', { class: 'num' }, 'Total'), h('th', {}))), h('tbody', {}, list.slice(0, 200).map(saleRow))))
          : h('p', { class: 'muted' }, 'Nenhuma venda neste mês.'),
        list.length > 200 ? h('p', { class: 'hint' }, `Mostrando as 200 mais recentes de ${list.length}. A planilha traz todas.`) : null,
      ),
    ),
  );
}
function saleRow(s) {
  const cancel = h('button', { type: 'button', class: 'linkbtn danger', onclick: () => {
      const f = h('form', { class: 'cancelf', novalidate: true }, h('label', { class: 'field' }, h('span', { class: 'sr-only' }, 'Motivo'), h('input', { name: 'reason', placeholder: 'motivo do cancelamento' })), h('button', { class: 'btn btn--sm btn--bad' }, 'Cancelar venda'));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api(`/vendas/${s.id}/cancelamento`, { method: 'POST', body: { reason: f.elements.reason.value } });
          toast(`Venda ${s.number} cancelada.`);
          renderSales();
        } catch (err) {
          showErrors(f, err);
        }
      });
      fill(cancel.parentElement, f);
      f.elements.reason.focus();
    } }, 'cancelar');
  return h(
    'tr',
    { class: s.status === 'cancelada' ? 'cancelled' : '', dataset: { id: String(s.id) } },
    h('td', { class: 'mono' }, String(s.number)),
    h('td', { class: 'nowrap' }, formatDate(s.date)),
    h('td', {}, s.seller),
    h('td', {}, h('span', { class: 'items' }, s.summary), h('span', { class: 'sub' }, [s.customer, s.paymentLabel, s.discountCents ? `desconto ${formatMoney(s.discountCents)}` : null].filter(Boolean).join(' · ')), s.status === 'cancelada' ? h('span', { class: 'sub bad' }, `Cancelada: ${s.cancelReason}`) : null),
    h('td', { class: 'num mono' }, formatMoney(s.totalCents)),
    h('td', { class: 'num' }, s.status === 'concluida' ? cancel : h('span', { class: 'tag' }, 'cancelada')),
  );
}
function saleForm() {
  const rows = h('tbody', {});
  const total = h('strong', { class: 'stotal__v' }, formatMoney(0));
  const form = h(
    'form',
    { class: 'card saleform', novalidate: true },
    h('h2', {}, 'Nova venda'),
    h('div', { class: 'grid3' },
      field('Data', h('input', { name: 'date', type: 'date', value: month === config.today.slice(0, 7) ? config.today : `${month}-01`, max: config.today })),
      field('Vendedor', h('select', { name: 'sellerId' }, h('option', { value: '' }, 'Escolha…'), sellers.map((s) => h('option', { value: String(s.id) }, s.name)))),
      field('Pagamento', h('select', { name: 'payment' }, Object.entries(config.payments).map(([k, l]) => h('option', { value: k }, l)))),
    ),
    field('Cliente (opcional)', h('input', { name: 'customer' })),
    h('div', { 'data-host': '' }, h('table', { class: 'itbl', 'data-field': 'items', tabindex: '-1' }, h('thead', {}, h('tr', {}, h('th', {}, 'Produto'), h('th', {}, 'Qtd.'), h('th', {}, 'Preço'), h('th', {}, 'Desc. (R$)'), h('th', { class: 'num' }, 'Total'), h('th', {}))), rows)),
    h('button', { type: 'button', class: 'linkbtn', onclick: () => addRow() }, '+ adicionar item'),
    h('div', { class: 'stotal' }, h('label', { class: 'field inline' }, 'Desconto geral (R$)', h('input', { name: 'discount', inputmode: 'decimal', placeholder: '0,00', class: 'w-money' })), h('span', { class: 'stotal__l' }, 'Total', total)),
    h('button', { class: 'btn' }, 'Registrar venda'),
  );
  const recalc = () => {
    let sum = 0;
    for (const tr of rows.children) {
      const p = products.find((x) => String(x.id) === tr.querySelector('select').value);
      const q = Number(tr.querySelector('.w-qty').value) || 0;
      const unit = parseMoney(tr.querySelector('.w-unit').value) ?? 0;
      const disc = parseMoney(tr.querySelector('.w-disc').value) ?? 0;
      const t = p ? lineTotal(q, unit, disc) : 0;
      tr.querySelector('.w-total').textContent = formatMoney(t);
      sum += t;
    }
    const disc = parseMoney(form.elements.discount.value) ?? 0;
    total.textContent = formatMoney(Math.max(0, sum - disc));
  };
  function addRow() {
    const sel = h('select', { 'aria-label': 'Produto' }, h('option', { value: '' }, 'Escolha o produto…'), Object.entries(Object.groupBy(products, (p) => p.category)).map(([cat, list]) => h('optgroup', { label: cat }, list.map((p) => h('option', { value: String(p.id) }, `${p.code} · ${p.name}`)))));
    const unit = h('input', { class: 'w-unit', inputmode: 'decimal', 'aria-label': 'Preço unitário' });
    const tr = h('tr', {}, h('td', {}, sel), h('td', {}, h('input', { class: 'w-qty', type: 'number', min: '1', step: '1', value: '1', 'aria-label': 'Quantidade' })), h('td', {}, unit), h('td', {}, h('input', { class: 'w-disc', inputmode: 'decimal', placeholder: '0,00', 'aria-label': 'Desconto do item' })), h('td', { class: 'num w-total mono' }, formatMoney(0)), h('td', {}, h('button', { type: 'button', class: 'icon', 'aria-label': 'Remover item', onclick: () => (tr.remove(), recalc()) }, '×')));
    sel.addEventListener('change', () => {
      const p = products.find((x) => String(x.id) === sel.value);
      unit.value = p ? moneyInput(p.priceCents) : '';
      recalc();
    });
    rows.append(tr);
    sel.focus();
    return tr;
  }
  form.addEventListener('input', recalc);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const items = [...rows.children]
      .filter((tr) => tr.querySelector('select').value)
      .map((tr) => ({ productId: Number(tr.querySelector('select').value), quantity: Number(tr.querySelector('.w-qty').value), unitCents: parseMoney(tr.querySelector('.w-unit').value) ?? -1, discountCents: parseMoney(tr.querySelector('.w-disc').value || '0') ?? -1 }));
    try {
      const s = await api('/vendas', { method: 'POST', body: { date: f.date.value, sellerId: Number(f.sellerId.value) || null, payment: f.payment.value, customer: f.customer.value, items, discountCents: parseMoney(f.discount.value || '0') ?? -1 } });
      toast(`Venda ${s.number} registrada: ${formatMoney(s.totalCents)}.`);
      renderSales();
    } catch (err) {
      const d = err.details ?? {};
      const lineErr = Object.entries(d).find(([k]) => k.startsWith('items.'));
      if (lineErr) err.details = { ...Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith('items.'))), items: `Item ${Number(lineErr[0].split('.')[1]) + 1}: ${lineErr[1]}` };
      if (err.details?.discountCents) err.details.discount = err.details.discountCents;
      showErrors(form, err);
    }
  });
  addRow();
  return form;
}

// ───────────────────────────────────────── metas e comissões
async function renderGoals() {
  const d = await api(`/painel?mes=${month}`);
  const tiers = config.tiers;
  const rows = d.sellers.map((s) => {
    const goal = h('input', { class: 'w-money', inputmode: 'decimal', value: s.goalCents ? moneyInput(s.goalCents) : '', placeholder: 'sem meta', 'aria-label': `Meta de ${s.name}` });
    goal.addEventListener('change', async () => {
      const v = goal.value.trim() ? parseMoney(goal.value) : 0;
      if (v === null) return toast('Meta inválida (ex.: 5.000,00).');
      try {
        await api(`/vendedores/${s.id}/metas/${month}`, { method: 'PUT', body: { goalCents: v } });
        toast(`Meta de ${s.name} salva.`);
        renderGoals();
      } catch (err) {
        toast(err.message);
      }
    });
    return h(
      'tr',
      {},
      h('td', {}, h('b', {}, s.name)),
      h('td', {}, goal),
      h('td', { class: 'num mono' }, formatMoney(s.soldCents)),
      h('td', { class: 'num' }, pct(s.percentOfGoal)),
      h('td', { class: 'num' }, h('span', { class: 'rate' }, pct(s.rate))),
      h('td', { class: 'num mono' }, h('b', {}, formatMoney(s.commissionCents))),
      h('td', { class: 'small' }, s.next ? `faltam ${formatMoney(s.next.missingCents)} para ${pct(s.next.rate)}` : s.goalCents ? 'faixa máxima' : 'defina a meta'),
      h('td', { class: 'num' }, h('button', { type: 'button', class: 'linkbtn', onclick: () => download(`/vendedores/${s.id}/extrato.csv?mes=${month}`, 'extrato.csv') }, 'extrato')),
    );
  });
  const totalCommission = d.sellers.reduce((a, s) => a + s.commissionCents, 0);
  const tierForm = h(
    'form',
    { class: 'tiers', novalidate: true },
    h('div', { 'data-host': '' }, h('table', { class: 'tbl tbl--tiers', 'data-field': 'tiers', tabindex: '-1' }, h('thead', {}, h('tr', {}, h('th', {}, 'A partir de (% da meta)'), h('th', {}, 'Comissão sobre o total vendido'), h('th', {}))), h('tbody', {}, tiers.map((t, i) => tierRow(t, i === 0))))),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'linkbtn', onclick: (e) => e.currentTarget.closest('form').querySelector('tbody').append(tierRow({ from: '', rate: '' })) }, '+ faixa'), h('button', { class: 'btn btn--sm' }, 'Salvar faixas')),
  );
  tierForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const list = $$('tbody tr', tierForm).map((tr) => ({ from: Number(String(tr.querySelector('.t-from').value).replace(',', '.')), rate: Number(String(tr.querySelector('.t-rate').value).replace(',', '.')) }));
    try {
      config.tiers = await api('/comissao', { method: 'PUT', body: { tiers: list } });
      toast('Faixas salvas. As comissões foram recalculadas.');
      renderGoals();
    } catch (err) {
      showErrors(tierForm, err);
    }
  });
  fill(
    $('#main'),
    h('section', { class: 'card' },
      h('div', { class: 'card__head' }, h('h2', {}, `Metas e comissões · ${monthName(month)}`), h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: async () => {
            const r = await api('/metas/copiar', { method: 'POST', body: { month } }).catch((e) => toast(e.message));
            if (r) toast(r.copied ? `${r.copied} meta(s) copiada(s) do mês anterior.` : 'Todos já têm meta (ou o mês anterior não tinha).');
            renderGoals();
          } }, 'Copiar metas do mês anterior')),
      h('div', { class: 'scroll' }, h('table', { class: 'tbl', id: 'goals' }, h('thead', {}, h('tr', {}, h('th', {}, 'Vendedor'), h('th', {}, 'Meta (R$)'), h('th', { class: 'num' }, 'Vendido'), h('th', { class: 'num' }, 'Atingido'), h('th', { class: 'num' }, 'Faixa'), h('th', { class: 'num' }, 'Comissão'), h('th', {}, 'Próxima faixa'), h('th', {}))), h('tbody', {}, rows), h('tfoot', {}, h('tr', {}, h('td', { colspan: '5' }, 'Total de comissões'), h('td', { class: 'num mono' }, h('b', {}, formatMoney(totalCommission))), h('td', { colspan: '2' }))))),
      h('p', { class: 'hint' }, 'A taxa da faixa alcançada vale para todo o vendido no mês (vendas canceladas não contam). Mude a meta e saia do campo para salvar.'),
    ),
    h('section', { class: 'card' }, h('h2', {}, 'Faixas de comissão'), tierForm),
  );
}
function tierRow(t, first = false) {
  return h('tr', {}, h('td', {}, h('input', { class: 't-from', value: String(t.from), inputmode: 'decimal', readonly: first, 'aria-label': 'A partir de (% da meta)' }), ' %'), h('td', {}, h('input', { class: 't-rate', value: String(t.rate).replace('.', ','), inputmode: 'decimal', 'aria-label': 'Comissão (%)' }), ' %'), h('td', {}, first ? h('span', { class: 'muted small' }, 'faixa inicial') : h('button', { type: 'button', class: 'icon', 'aria-label': 'Remover faixa', onclick: (e) => e.currentTarget.closest('tr').remove() }, '×')));
}

// ───────────────────────────────────────── produtos e ABC
let abcMonths = 3;
async function renderProducts() {
  const [curve, all] = await Promise.all([api(`/abc?mes=${month}&meses=${abcMonths}`), api('/produtos?todos=1')]);
  const counts = { A: 0, B: 0, C: 0 };
  curve.forEach((p) => (counts[p.class] += 1));
  const unsold = all.filter((p) => p.active && !curve.some((c) => c.productId === p.id));
  const form = h(
    'form',
    { class: 'pform', novalidate: true },
    h('h3', {}, 'Novo produto'),
    h('div', { class: 'grid5' }, field('Código', h('input', { name: 'code', class: 'mono' })), field('Nome', h('input', { name: 'name' }), 'span2'), field('Categoria', h('input', { name: 'category', list: 'cats' })), field('Preço (R$)', h('input', { name: 'priceCents', inputmode: 'decimal' })), field('Custo (R$)', h('input', { name: 'costCents', inputmode: 'decimal' }))),
    h('datalist', { id: 'cats' }, [...new Set(all.map((p) => p.category))].map((c) => h('option', { value: c }))),
    h('button', { class: 'btn btn--sm' }, 'Cadastrar produto'),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    try {
      const p = await api('/produtos', { method: 'POST', body: { code: f.code.value, name: f.name.value, category: f.category.value, priceCents: parseMoney(f.priceCents.value) ?? -1, costCents: parseMoney(f.costCents.value) ?? -1 } });
      toast(`${p.name} cadastrado (margem ${pct(p.marginPct)}).`);
      renderProducts();
    } catch (err) {
      showErrors(form, err);
    }
  });
  fill(
    $('#main'),
    h('section', { class: 'card' },
      h('div', { class: 'card__head' }, h('h2', {}, 'Curva ABC'), h('div', { class: 'seg', role: 'group', 'aria-label': 'Período' }, [1, 3, 6, 12].map((n) => h('button', { type: 'button', class: n === abcMonths ? 'is-on' : '', 'aria-pressed': String(n === abcMonths), onclick: () => ((abcMonths = n), renderProducts()) }, n === 1 ? 'só o mês' : `${n} meses`)))),
      h('p', { class: 'hint' }, `Por faturamento até ${monthName(month)}. `, h('b', {}, `A: ${counts.A}`), ' produtos fazem 80% do faturamento · ', h('b', {}, `B: ${counts.B}`), ' os 15% seguintes · ', h('b', {}, `C: ${counts.C}`), ' o resto.'),
      curve.length
        ? h('div', { class: 'scroll' }, h('table', { class: 'tbl', id: 'abc' }, h('thead', {}, h('tr', {}, h('th', {}, 'Classe'), h('th', {}, 'Produto'), h('th', { class: 'num' }, 'Qtd.'), h('th', { class: 'num' }, 'Faturamento'), h('th', { class: 'num' }, '% do total'), h('th', {}, '% acumulado'), h('th', { class: 'num' }, 'Margem'))), h('tbody', {}, curve.map((p) => h('tr', { class: `row--${p.class}` }, h('td', {}, h('span', { class: `abc abc--${p.class}` }, p.class)), h('td', {}, h('b', {}, p.name), h('span', { class: 'sub mono' }, `${p.code} · ${p.category}`)), h('td', { class: 'num' }, String(p.quantity)), h('td', { class: 'num mono' }, formatMoney(p.revenueCents)), h('td', { class: 'num' }, pct(p.share)), h('td', {}, h('span', { class: 'cum' }, h('i', { style: `width:${p.cumulative}%` }), h('span', {}, pct(p.cumulative)))), h('td', { class: 'num' }, pct(p.marginPct)))))))
        : h('p', { class: 'muted' }, 'Nenhuma venda no período.'),
      unsold.length ? h('p', { class: 'warn' }, `Sem venda no período: ${unsold.map((p) => p.name).join(', ')}.`) : null,
    ),
    h('section', { class: 'card' },
      h('h2', {}, 'Produtos'),
      h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Código'), h('th', {}, 'Produto'), h('th', { class: 'num' }, 'Preço'), h('th', { class: 'num' }, 'Custo'), h('th', { class: 'num' }, 'Margem'), h('th', {}))), h('tbody', {}, all.map((p) => h('tr', { class: p.active ? '' : 'cancelled' }, h('td', { class: 'mono' }, p.code), h('td', {}, p.name, h('span', { class: 'sub' }, p.category)), h('td', { class: 'num mono' }, formatMoney(p.priceCents)), h('td', { class: 'num mono' }, formatMoney(p.costCents)), h('td', { class: 'num' }, pct(p.marginPct)), h('td', { class: 'num' }, h('button', { type: 'button', class: 'linkbtn', onclick: async () => {
                    await api(`/produtos/${p.id}`, { method: 'PATCH', body: { active: !p.active } }).catch((e) => toast(e.message));
                    renderProducts();
                  } }, p.active ? 'desativar' : 'reativar'))))))),
      form,
    ),
  );
}

// ───────────────────────────────────────── equipe
async function renderTeam() {
  const list = await api('/vendedores?todos=1');
  const form = h('form', { class: 'row', novalidate: true }, field('Nome', h('input', { name: 'name' })), h('button', { class: 'btn btn--sm' }, 'Adicionar vendedor'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const s = await api('/vendedores', { method: 'POST', body: { name: form.elements.name.value } });
      toast(`${s.name} adicionado. Defina a meta na aba Metas.`);
      renderTeam();
    } catch (err) {
      showErrors(form, err);
    }
  });
  fill(
    $('#main'),
    h('section', { class: 'card narrow' },
      h('h2', {}, 'Equipe de vendas'),
      h('ul', { class: 'team' }, list.map((s) => h('li', { class: s.active ? '' : 'off' }, h('span', {}, s.name, s.active ? null : h('span', { class: 'tag' }, 'inativo')), h('button', { type: 'button', class: 'linkbtn', onclick: async () => {
              await api(`/vendedores/${s.id}`, { method: 'PATCH', body: { active: !s.active } }).catch((e) => toast(e.message));
              renderTeam();
            } }, s.active ? 'desativar' : 'reativar')))),
      h('p', { class: 'hint' }, 'Vendedor inativo não aparece para novas vendas, mas o histórico e as comissões antigas continuam.'),
      form,
    ),
  );
}

// ───────────────────────────────────────── início
async function start() {
  try {
    config = await api('/config');
    month = config.today.slice(0, 7);
    await render();
    document.body.dataset.state = 'pronto';
  } catch (err) {
    document.body.dataset.state = 'erro';
    if (err.status !== 401) toast(`Servidor indisponível: ${err.message}`);
  }
}
start();
