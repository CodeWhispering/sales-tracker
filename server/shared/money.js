/** Dinheiro em centavos inteiros (nunca float). Usado no servidor e no painel. */

/** "1.234,56", "1234.56", "R$ 1.234", 1234.5 → centavos. Retorna null se não for um valor. */
export function parseMoney(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = String(input ?? '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return null;
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  // vírgula decimal (padrão brasileiro) ou ponto decimal com até 2 casas
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(s) || /^\d+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^\d+(\.\d{1,2})?$/.test(s) && !/^\d{1,3}(,\d{3})*(\.\d{1,2})?$/.test(s)) return null;
  else s = s.replace(/,/g, '');
  const [int, dec = ''] = s.split('.');
  const cents = Number(int) * 100 + Number(dec.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? (neg ? -cents : cents) : null;
}

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatMoney = (cents) => BRL.format((cents ?? 0) / 100);
/** "1234,56" (para campos de formulário). */
export const moneyInput = (cents) => ((cents ?? 0) / 100).toFixed(2).replace('.', ',');

/** Aplica um percentual (ex.: 4.83) arredondando para o centavo. */
export const applyPercent = (cents, percent) => Math.round(cents * (1 + percent / 100));
