/** Contas usadas no servidor e no painel (sem dependências). */

/** Valor da linha: quantidade × unitário − desconto (nunca negativo). */
export const lineTotal = (quantity, unitCents, discountCents = 0) => Math.max(0, quantity * unitCents - discountCents);

export const daysInMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** "2026-01" → "2025-12". */
export const prevMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
