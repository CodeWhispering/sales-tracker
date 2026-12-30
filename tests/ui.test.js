// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const text = (el) => (typeof el === 'string' ? $(el) : el)?.textContent.replace(/\s+/g, ' ').trim();
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = fn();
      if (v) return v;
    } catch {}
    if (Date.now() > end) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 15));
  }
};
const submit = (form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const change = (el, v) => {
  el.value = v;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const tabTo = async (label, ready) => {
  $$('#tabs button').find((b) => text(b).startsWith(label)).click();
  await until(ready);
};
let server;
beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  globalThis.fetch = (u, o) => nodeFetch(server.base + u, o);
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  await import('../src/main.js');
  await until(() => document.body.dataset.state === 'pronto');
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  globalThis.fetch = nodeFetch;
  await server?.stop();
});

describe('painel', () => {
  it('mês atual, totais, comparação, ranking e gráfico', () => {
    expect(text('#m-label')).toBe('dezembro de 2026');
    expect($('#m-next').disabled).toBe(true);
    expect($$('.tile__l').map(text)).toEqual(['Vendido até 10/12', 'Meta da equipe', 'Ticket médio', 'Margem bruta']);
    expect(text($$('.tile__s')[0])).toMatch(/[▲▼] [\d,]+% vs 10\/11 do mês anterior/);
    expect($$('.rk b:first-child').map(text)).toHaveLength(4);
    expect($('.chart .ln--sold')).toBeTruthy();
    expect($('.chart .ln--goal')).toBeTruthy();
    expect($('.chart').getAttribute('aria-label')).toMatch(/^Vendido acumulado: R\$/);
  });
  it('navega para o mês anterior (fechado)', async () => {
    $('#m-prev').click();
    await until(() => text('#m-label') === 'novembro de 2026' && text($$('.tile__l')[0]) === 'Vendido no mês');
    expect($$('.hint').some((p) => text(p).startsWith('Para bater'))).toBe(false); // mês encerrado
    $('#m-next').click();
    await until(() => text('#m-label') === 'dezembro de 2026');
  });
});

describe('vendas', () => {
  it('monta a venda com total ao vivo e registra', async () => {
    await tabTo('Vendas', () => $('#sales'));
    const f = $('.saleform');
    submit(f);
    await until(() => f.elements.sellerId.getAttribute('aria-invalid') === 'true');
    const sel = $('.itbl select');
    const cafe = $$('option', sel).find((o) => text(o).startsWith('CAF-001'));
    change(sel, cafe.value);
    change($('.itbl .w-qty'), '3');
    expect(text('.stotal__v')).toBe('R$ 146,70');
    change(f.elements.discount, '6,70');
    expect(text('.stotal__v')).toBe('R$ 140,00');
    change(f.elements.sellerId, $$('option', f.elements.sellerId).find((o) => text(o) === 'Diego Souza').value);
    submit(f);
    await until(() => text('#toast').endsWith('registrada: R$ 140,00.'));
    await until(() => text($('#sales tbody tr')).includes('3× Café especial Mantiqueira'));
  });
  it('cancela com motivo', async () => {
    const row = $('#sales tbody tr');
    $$('button', row).find((b) => text(b) === 'cancelar').click();
    const f = await until(() => $('.cancelf', row));
    submit(f);
    await until(() => f.elements.reason.getAttribute('aria-invalid') === 'true');
    f.elements.reason.value = 'Cliente desistiu';
    submit(f);
    await until(() => $('#sales tbody tr').classList.contains('cancelled'));
    expect(text($('#sales tbody tr'))).toContain('Cancelada: Cliente desistiu');
  });
});

describe('metas e ABC', () => {
  it('muda a meta e a comissão é recalculada', async () => {
    await tabTo('Metas', () => $('#goals'));
    const row = $$('#goals tbody tr').find((tr) => text(tr).startsWith('Diego Souza'));
    const sold = text($$('td', row)[2]);
    const input = $('input', row);
    change(input, '300,00');
    await until(() => text('#toast') === 'Meta de Diego Souza salva.');
    const updated = await until(() => {
      const r = $$('#goals tbody tr').find((tr) => text(tr).startsWith('Diego Souza'));
      return $('input', r).value === '300,00' && r;
    });
    expect(text($$('td', updated)[2])).toBe(sold);
    expect(text($$('td', updated)[4])).toBe('5%'); // passou de 120% da meta
    expect(text($$('td', updated)[6])).toBe('faixa máxima');
  });
  it('curva ABC com classes e acumulado', async () => {
    await tabTo('Produtos', () => $('#abc'));
    const classes = $$('#abc tbody tr .abc').map(text);
    expect(classes[0]).toBe('A');
    expect(classes.at(-1)).toBe('C');
    expect([...classes].sort()).toEqual(classes); // ordenado A → B → C
    expect(text($$('#abc tbody tr').at(-1).querySelector('.cum span'))).toBe('100%');
  });
});
