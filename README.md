![Controle de vendas](.github/banner.png)

# Controle de vendas

[![Testes](https://github.com/CodeWhispering/sales-tracker/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/sales-tracker/actions/workflows/testes.yml)

Registro de vendas com **metas mensais por vendedor** e **comissão por faixa de atingimento**. O painel mostra o mês: quanto já foi vendido e quanto deveria ter sido até hoje, a **projeção** para o fim do mês e quanto falta vender por dia. Também traz **ranking**, comparação com o mesmo período do mês anterior, margem bruta e **curva ABC** de produtos.

![Painel do mês](screenshots/desktop.png)

## O que faz

- **Vendas**
  - vendedor, cliente (opcional), forma de pagamento e itens com quantidade, preço e desconto por item;
  - desconto geral, que não pode passar do subtotal;
  - total calculado **ao vivo** com a mesma conta do servidor, em centavos;
  - o custo do produto é guardado no momento da venda, para a margem não mudar quando o cadastro mudar;
  - **cancelamento com motivo**: a venda continua no histórico, riscada, mas sai dos totais, metas e comissões.
- **Metas**
  - por vendedor e por mês;
  - botão para **copiar as metas do mês anterior**;
  - **ritmo**: conta os dias de venda (segunda a sábado) e mostra o vendido contra o esperado até hoje. Na barra de cada vendedor, um traço marca onde ele deveria estar.
  - **projeção** no fim do mês e **quanto precisa vender por dia** nos dias que faltam.
- **Comissão por faixa**:

  | Atingiu da meta | Comissão |
  |---|---|
  | até 79% | 2% |
  | de 80% a 99% | 3% |
  | de 100% a 119% | 4% |
  | 120% ou mais | 5% |

  - A taxa da faixa alcançada vale para **todo** o vendido no mês. As faixas são configuráveis e validadas: começam em 0%, sem repetir.
  - Cada vendedor vê **quanto falta para a próxima faixa**.
  - **Extrato de comissão** em CSV por vendedor, com cada venda, total, meta, atingimento e valor.
- **Painel**
  - vendido no mês com a variação contra o **mesmo período** do mês anterior (dia 1 até o mesmo dia);
  - meta da equipe, ticket médio, itens e margem bruta;
  - gráfico do **acumulado do mês contra o ritmo da meta**, com o valor de cada dia ao passar o mouse;
  - ranking, 5 mais vendidos e formas de pagamento;
  - navegação entre meses: os meses fechados mostram o resultado final.
- **Curva ABC** do mês, de 3, 6 ou 12 meses, por faturamento:
  - A: até 80% acumulado. O produto que cruza os 80% ainda é A.
  - B: até 95%.
  - C: o resto.
  - Mostra a margem de cada produto e lista os que não venderam nada no período.
- **Cadastros**: produtos (código único, preço, custo e margem; desativar sem perder o histórico) e vendedores (ativar e desativar).
- **Planilhas CSV** das vendas do mês e dos extratos (`;`, compatível com o Excel em português, e com fórmulas neutralizadas).

| Nova venda | Metas e comissões | Curva ABC | Celular |
|---|---|---|---|
| ![Vendas](screenshots/vendas.png) | ![Metas](screenshots/metas.png) | ![ABC](screenshots/abc.png) | ![Celular](screenshots/mobile.png) |

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Requer **Node.js 22.13 ou mais novo**. O banco é o SQLite embutido no Node, e não há dependências de produção além das fontes.

```bash
npm install
npm run build && npm start      # http://127.0.0.1:3039
# desenvolvimento: npm run dev  (API + Vite em http://localhost:5173)
```

| `.env` | Padrão | |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `3039` | fora do localhost exige `API_KEY` |
| `API_KEY` | — | 16+ caracteres. O painel pede a chave e a guarda só nesta aba |
| `FUSO` | `-03:00` | define o que é "hoje" |
| `DATABASE_FILE` | `data/vendas.db` | |

### Demonstração

```bash
npm run build && npm run demo   # http://127.0.0.1:3039
```

Traz uma loja inventada de cafés especiais, com 18 produtos e 4 vendedores. Há mais de 600 vendas dos últimos 3 meses e do mês atual até hoje, com metas, alguns descontos e cancelamentos. As vendas saem de um sorteio com semente fixa, então os números se repetem para a mesma data.

## API

Com `API_KEY`, envie o cabeçalho `X-Api-Key`.

| Método | Rota | |
|---|---|---|
| GET | `/api/config` · `/api/painel?mes=AAAA-MM` · `/api/abc?mes=&meses=` | |
| GET/POST | `/api/vendas` | `?mes=&vendedor=&situacao=&q=` · `{ sellerId, payment, customer, date, items: [{ productId, quantity, unitCents?, discountCents? }], discountCents }` |
| GET | `/api/vendas.csv?mes=` · `/api/vendas/:id` | |
| POST | `/api/vendas/:id/cancelamento` | `{ reason }` |
| GET/POST/PATCH | `/api/vendedores[/:id]` · `/api/produtos[/:id]` | |
| PUT | `/api/vendedores/:id/metas/:mes` | `{ goalCents }` (0 remove) |
| POST | `/api/metas/copiar` | `{ month }` |
| GET | `/api/vendedores/:id/extrato.csv?mes=` | |
| PUT | `/api/comissao` | `{ tiers: [{ from, rate }] }` |

## Testes

```bash
npm test
```

São 24 testes:

- contas: dias do mês, linha da venda, faixas de comissão nos limites, dias de venda, ritmo e projeção, curva ABC;
- cadastros: código único, custo acima do preço, vendedor repetido;
- vendas: preço do cadastro, custo guardado, numeração, validação por item e desconto acima do subtotal;
- cancelamento fora dos totais;
- metas: cópia do mês anterior, ranking, equipe e margem;
- comparação com o mesmo período do mês anterior;
- faixas configuráveis e extrato;
- a API, com a chave e os CSVs;
- o painel em jsdom contra o servidor real, com "hoje" fixo: totais, troca de mês, nova venda com total ao vivo, cancelamento, mudança de meta recalculando a comissão e curva ABC.

## Estrutura

```
server/sales.js        regras: cadastros, vendas, metas, comissão, painel, ABC, extrato
server/shared/calc.js  contas usadas no servidor e no painel (linha da venda, meses)
server/app.js          API            server/index.js   inicialização
src/main.js            painel (gráfico em SVG próprio, sem biblioteca)
scripts/exemplos.mjs   dados de exemplo (sorteio com semente)   scripts/demo.mjs
```

## Limitações

- Não emite nota fiscal nem controla estoque.
- Não há login por vendedor: o painel inteiro é protegido pela chave de acesso.

## Licença

MIT
