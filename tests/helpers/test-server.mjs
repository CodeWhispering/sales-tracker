// Sobe a API real (SQLite em memória) com os dados de exemplo para os testes de interface.
// "Hoje" fixo (quinta-feira, 10/12/2026) para os números não dependerem do dia do teste.
process.emitWarning = () => {};
const { createSales } = await import('../../server/sales.js');
const { createSalesServer } = await import('../../server/app.js');
const { seed } = await import('../../scripts/exemplos.mjs');

const TODAY = new Date('2026-12-10T19:00:00Z');
const clock = { now: null };
const sales = createSales(':memory:', { now: () => clock.now ?? TODAY });
seed(sales, clock);
const server = createSalesServer({ sales, rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
