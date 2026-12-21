# Orçamento de tesouraria

Página **Orçamento** (menu Visão geral). Motor: `orcamento-core.js` (`TES_ORCAMENTO`); ecrã: `orcamento-ui.js`;
gravação: Office Script `orcamento.gravar` → tabela nova `tbl_Orcamento` (folha BM_Orcamento, criada na 1.ª gravação).

## Estrutura (modelo «SIR ORÇAMENTO»)
Vendas e prestação de serviços (recebimentos) · FSE por centro de custo (Património, Vendas, Aluguer de viaturas e
carruagens, Oficina, Despesas gerais, Outros FSE) · Gastos com pessoal · Actividades de investimento · Actividades de
financiamento · Impostos; resultados antes de investimentos, antes de financiamento, operacional antes e depois dos
impostos; e saldo de tesouraria previsto (liquidez actual + entradas − saídas).

## Realizado (base de caixa)
- Saídas: tblPagamentos (data da saída), classificadas pela despesa: categoria → secção/linha; sector → centro de custo.
- Entradas: tbl_recebimentos (data de recebimento) pelo tipo de receita, sector e cliente (linha = cliente); recibos do
  PRIMAVERA só para empresas sem recebimentos na Tesouraria. Transferências internas, movimentos técnicos e
  financiamentos obtidos ficam de fora; fundo de maneio e acertos de contas também.
- Extracto: só o que é próprio do banco e ainda não está conciliado (encargos bancários; prestações/juros de
  empréstimos) — o que tem documento conta pelo documento, sem dupla contagem.
- Cobertura por fonte: último mês com registos normais (≥ 20% da mediana). Depois disso a falta de registos não é zero:
  o histórico dessa linha acaba aí.

## Previsão por linha
- **fixo**: presente em ≥ 70% dos meses e estável (variação ≤ 12%), ou declarado fixo/mensal → repete o valor habitual.
- **periódico**: regularidade anual/semestral/trimestral → repete no mesmo mês.
- **variável**: média dos últimos 6 meses com tendência limitada a ±1%/mês; sazonalidade só com um ano anterior completo.
- **pontual**: ≤ 2 ocorrências em 12 meses → 0; as linhas pontuais de cada rubrica somam-se em «Pontuais diversos»,
  prevista pela média do conjunto (**agregado**).
- **manual**: ajuste por % sobre a sugestão ou valores por mês, com motivo.
- Crescimento anual % (filtro) aplica-se ao ano seguinte.

## Gravar e aprovar
Por empresa e ano (o consolidado é a soma). `base.orcamento` (no script: `orcamento.gravar`) substitui as linhas da empresa × ano; Rascunho /
Aprovado. Um orçamento aprovado fica congelado (o ecrã mostra os valores gravados) e só se regrava com reabrir + motivo.
Tudo registado no tbl_log (Tabela tbl_Orcamento).

## Exportar
«Exportar Excel»: folha resumo no formato do modelo (por mês Realizado · Orçamento · Progresso, e Geral) e uma folha por
secção com Rubrica · Descrição · meses · método · motivo do ajuste.

## Conferência com o extracto (realidade bancária)
- Por conta e mês com extracto completo: débitos do banco (sem transferências entre contas do Grupo, detectadas por
  débito/crédito do mesmo valor em contas do Grupo até 2 dias) − saídas registadas nessa conta − débitos próprios do
  banco já contados. A diferença positiva entra em «OUTROS FSE · Saídas do extracto sem registo na Tesouraria»; o que
  foi registado a mais num mês abate aos meses seguintes da mesma conta (diferenças de calendário). Créditos: o mesmo
  por empresa → «OUTROS SERVIÇOS · Entradas do extracto sem registo na Tesouraria».
- Próprios do banco (quando não há saída registada na mesma conta, mesmo valor, ±7 dias): encargos bancários,
  prestações/juros, salários pagos em massa e movimentos conciliados com o RH, INSS, impostos (e-Tributação, IVA,
  IRPS, IRPC).
- Previsão das diferenças: o valor do último mês conferido (método «conferência»).
- Intragrupo: fornecedor/cliente que é empresa do Grupo — conta na empresa, sai do consolidado.
- Investimentos pontuais não se projectam («a planear»). Linhas em que o extracto pesa ≥ 30% acabam o histórico no
  último extracto.

## Validação (dados reais, Dezembro 2026)
- Saídas do realizado = débitos do banco em Jan–Mai 2026 (100%); Jun 145% e Jul 93% por saídas registadas em Junho
  ainda não debitadas até Julho.
- Retroteste (prever 3 meses a partir de um corte e comparar): com corte em Agosto, viés das saídas +12% / FSE −1%;
  entradas −16% a +13%; erro mensal por empresa×secção 45–55% (pagamentos irregulares), sempre abaixo dos métodos
  ingénuos (média dos 3 meses / último mês).
- Gastos com pessoal previstos para 2027 ≈ 5,1 M MT/mês; folha do RH 2026: 4,4–5,6 M/mês líquidos (média 5,1 M).

## Regra: só o que está conciliado (desde Dezembro 2026)
O orçamento usa `factosConciliados`: cada movimento do banco conciliado (tbl_ConciliacaoBancaria) entra com o valor e a
data do banco, classificado pelo documento ligado — saída (despesa/categoria/sector), recibo (tipo de receita/cliente),
salários do RH (Pessoal), VD/TPA (Outros serviços) — mais os encargos bancários, justificados pela natureza como na
conciliação. Saídas e recebimentos registados mas não conciliados, e movimentos do banco por conciliar, **não entram**.
A previsão usa só os meses de cada empresa com pelo menos «Mínimo conciliado %» (por omissão 80%) do valor dos
movimentos conciliado (transferências entre contas do Grupo fora); sem esses meses a linha fica a 0. A tabela mostra o
% conciliado de cada mês e marca com ✓ os meses usados como base. As secções anteriores (conferência com o extracto)
descrevem a versão anterior, já não usada pelo ecrã.
