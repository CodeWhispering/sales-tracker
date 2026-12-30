/** Escrita de CSV para o Excel em português (separador ";" e BOM). Origem: contacts-api (#30). */

/** Célula segura: aspas quando precisa e fórmulas (=, +, -, @) neutralizadas com apóstrofo. */
export function csvCell(value) {
  let v = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
