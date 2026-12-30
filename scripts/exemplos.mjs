// Dados de exemplo para a demonstração e os testes: uma loja inventada de cafés especiais, com
// vendas dos últimos 3 meses e do mês atual até hoje. Gerados por um sorteio com semente fixa,
// então a mesma data produz sempre os mesmos números.
import { addDays } from '../server/shared/dates.js';
import { prevMonth } from '../server/sales.js';

export const DEMO_SELLERS = ['Ana Souza', 'Bruno Lima', 'Carla Mendes', 'Diego Souza'];
const PRODUCTS = [
  ['CAF-001', 'Café especial Mantiqueira 250 g', 'Cafés', 4890, 2600, 30],
  ['CAF-002', 'Café especial Cerrado 250 g', 'Cafés', 4290, 2300, 26],
  ['CAF-003', 'Café em grãos tradicional 1 kg', 'Cafés', 8990, 5200, 18],
  ['CAF-004', 'Café descafeinado 250 g', 'Cafés', 4590, 2700, 5],
  ['CAF-005', 'Cápsulas compatíveis (10 un.)', 'Cafés', 2490, 1300, 22],
  ['CHA-001', 'Chá verde 100 g', 'Chás', 2990, 1400, 6],
  ['CHA-002', 'Chá de hibisco 100 g', 'Chás', 2690, 1200, 4],
  ['CHA-003', 'Chá mate tostado 250 g', 'Chás', 1990, 900, 5],
  ['UTE-001', 'Prensa francesa 600 ml', 'Utensílios', 14990, 8200, 5],
  ['UTE-002', 'Moedor manual de cerâmica', 'Utensílios', 18990, 10500, 3],
  ['UTE-003', 'Coador de pano (2 un.)', 'Utensílios', 1990, 700, 8],
  ['UTE-004', 'Filtros de papel 102 (100 un.)', 'Utensílios', 1290, 600, 12],
  ['UTE-005', 'Chaleira bico de ganso', 'Utensílios', 21990, 12800, 2],
  ['UTE-006', 'Balança digital com timer', 'Utensílios', 12990, 7100, 2],
  ['KIT-001', 'Kit presente degustação', 'Kits', 15990, 8800, 4],
  ['KIT-002', 'Kit iniciante coado', 'Kits', 9990, 5600, 3],
  ['DOC-001', 'Biscoito amanteigado 200 g', 'Doces', 1890, 900, 10],
  ['DOC-002', 'Chocolate 70% cacau 80 g', 'Doces', 1590, 800, 9],
];
const CUSTOMERS = ['Padaria Estrela', 'Mariana Rocha', 'Café do Largo', 'João Pedro', 'Restaurante Sabor da Terra', 'Lúcia Martins', 'Escritório Ponto Certo', 'Renato Alves', null, null, null, null];

/** Gerador pseudoaleatório com semente (mulberry32): mesmos números a cada execução. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list, weights) => {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = r() * total;
  for (let i = 0; i < list.length; i += 1) if ((x -= weights[i]) < 0) return list[i];
  return list.at(-1);
};

export function seed(s, clock) {
  const today = s.today();
  const r = rng(20261211);
  const sellers = DEMO_SELLERS.map((name) => s.addSeller({ name }));
  const products = PRODUCTS.map(([code, name, category, priceCents, costCents]) => s.saveProduct({ code, name, category, priceCents, costCents }));
  const weights = PRODUCTS.map((p) => p[5]);
  const sellerWeights = [34, 26, 24, 16];
  const payments = ['pix', 'credito', 'debito', 'dinheiro', 'boleto'];
  const payWeights = [38, 30, 18, 9, 5];

  let month = today.slice(0, 7);
  for (let i = 0; i < 3; i += 1) month = prevMonth(month);
  const start = `${month}-01`;
  // metas um pouco diferentes a cada mês
  const goals = [560_000, 500_000, 450_000, 300_000];
  for (let m = month, k = 0; m <= today.slice(0, 7); m = addDays(`${m}-28`, 7).slice(0, 7), k += 1) {
    sellers.forEach((sel, i) => s.setGoal(sel.id, m, Math.round((goals[i] * (0.97 + 0.01 * k)) / 1000) * 1000));
  }
  const made = [];
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow === 0) continue;
    const n = dow === 6 ? 9 + Math.floor(r() * 5) : 5 + Math.floor(r() * 5);
    for (let j = 0; j < n; j += 1) {
      clock.now = new Date(`${d}T${String(12 + Math.floor((j / n) * 9)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00Z`);
      const lines = new Map();
      const k = 1 + Math.floor(r() * r() * 4);
      for (let x = 0; x < k; x += 1) {
        const p = pick(r, products, weights);
        lines.set(p.id, (lines.get(p.id) ?? 0) + (p.category === 'Cafés' && r() < 0.3 ? 2 : 1));
      }
      const items = [...lines].map(([productId, quantity]) => ({ productId, quantity }));
      const seller = pick(r, sellers, sellerWeights);
      const sale = s.createSale({ date: d, sellerId: seller.id, customer: pick(r, CUSTOMERS, CUSTOMERS.map(() => 1)), payment: pick(r, payments, payWeights), items });
      if (r() < 0.06 && sale.totalCents > 2000) {
        // algumas vendas com desconto de 5% (registradas de novo com o desconto, como no caixa)
        s.db.prepare('UPDATE sales SET discount_cents = ?, total_cents = total_cents - ? WHERE id = ?').run(Math.round(sale.totalCents * 0.05), Math.round(sale.totalCents * 0.05), sale.id);
      }
      made.push(sale);
    }
  }
  // cancelamentos
  const reasons = ['Cliente desistiu antes de retirar.', 'Lançada em duplicidade.', 'Troca por outro produto.'];
  made.filter((_, i) => i % 97 === 13).forEach((sale, i) => {
    clock.now = new Date(`${sale.date}T20:00:00Z`);
    s.cancelSale(sale.id, { reason: reasons[i % reasons.length] });
  });
  clock.now = null;
  return { sellers, products, sales: made.length };
}
