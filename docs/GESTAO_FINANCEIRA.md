# Gestão Financeira

Painel executivo do Grupo. Tem filtros por **período** (este mês, últimos 3, 6 ou 12 meses, este ano) e por **empresa** (o Grupo ou cada empresa, com a cor definida nos Despachos). Os gráficos são SVG próprios. Cada um mostra os valores ao passar o rato e tem uma **Tabela** com os mesmos dados.

## Indicadores

| Indicador | Cálculo |
|---|---|
| Liquidez disponível | Soma dos saldos actuais das contas (ver Liquidez) e variação em 30 dias |
| Saídas | Pagamentos com data de saída no período (tblPagamentos), com a variação face ao período anterior de igual duração |
| Entradas | Entradas implícitas nos saldos do Mapa de Despachos. Sem mapa, usa os recebimentos registados |
| Fluxo líquido | Entradas − saídas |
| Compromissos | Despachado por sair + despesas pendentes |
| Cobertura de liquidez | Liquidez ÷ média mensal das saídas dos últimos 3 meses |

## Liquidez por empresa e conta

**Saldo de cada conta**
- É o mais recente entre o último extracto importado e o remanescente do Mapa de Despachos.
- Desse saldo descontam-se as saídas confirmadas depois dessa data.
- A conta pertence à empresa indicada no cadastro.
- Saldos com mais de 30 dias ficam assinalados.

**Evolução:** último saldo conhecido de cada conta, por semana, nas últimas 26 semanas.

## Entradas implícitas

Entre dois dias seguidos do mapa, o que o saldo inicial de uma conta subiu face ao remanescente do dia anterior entrou na conta. Inclui as transferências entre contas do Grupo.

## Previsão de tesouraria (13 semanas)

| Elemento | Pressuposto |
|---|---|
| Ponto de partida | Liquidez actual |
| Entradas | Média semanal deduzida das últimas 12 semanas: variação da liquidez + saídas. É coerente por construção, porque as transferências entre contas se anulam. Com filtro de empresa, usa as entradas implícitas |
| Saídas | Em cada semana, o maior entre o ritmo corrente (média semanal das últimas 12 semanas) e os compromissos já despachados previstos para essa semana. A semana prevista é a data do despacho + o atraso mediano até à saída |
| Despachos com mais de 90 dias | Ficam fora por omissão (provavelmente desactualizados). Há uma opção para os incluir |
| Despesas pendentes | Ficam fora por omissão. Com a opção ligada, P1–P3 entram nas semanas 1–4 e as restantes repartem-se pelas semanas 5–13 |

A previsão mostra o saldo final, o mínimo e a primeira semana negativa. Os pressupostos estão no próprio cartão.

## Estrutura de custos

Usa as despesas pela data da requisição.
- Categorias em Pareto (top 10 + Outros, com % e % acumulado).
- Fixos, variáveis e acertos de contas.
- Regularidade.
- Top 10 fornecedores e concentração dos 5 maiores.

## Compromissos e antiguidade

- Por sair: 0–30, 31–60, 61–90 e mais de 90 dias desde o despacho.
- Pendentes: as mesmas faixas, contadas desde a requisição, e o total por prioridade.

## Indicadores FAC/TES

- Facturado no período.
- Recebido: recibos do PRIMAVERA e recebimentos da Tesouraria.
- Taxa de cobrança.
- Em aberto e prazo médio de recebimento: só aparecem quando as liquidações dos recibos estão importadas. Sem elas o painel mostra «—» e não estima.

## Alertas executivos

Por gravidade:
- **Críticos:**
  - liquidez prevista negativa;
  - contas com saldo negativo.
- **Atenção:**
  - saldos desactualizados;
  - cheques em circulação há mais de 30 dias;
  - pendentes com mais de 60 dias;
  - despachos à espera de saída;
  - saídas a crescer mais de 25%;
  - facturas vencidas.
- **Informação:**
  - concentração de fornecedores;
  - datas provisórias;
  - conciliação abaixo de 60%;
  - despesas sem categoria.

Cada alerta leva ao ecrã onde se resolve.
