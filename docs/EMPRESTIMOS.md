# Empréstimos e financiamentos

Réplica do formulário `frm_emprestimos` (lista de empréstimos + Cadastro · Parcelas · Resumo), ligada à liquidez.

## Âmbito
- **Empréstimo bancário** (obtido): plano de prestações, pagamentos ligados ao extracto e às despesas.
- **Descoberto / conta corrente** (obtido): sem plano; limite, taxa, conta; juros devedores D/O ligados ao contrato;
  utilização = saldo negativo da conta (último extracto).
- **Empréstimo a colaborador** (concedido): plano (normalmente sem juros); reembolso por desconto no salário.

## Tabelas novas (folhas BM_*, criadas na primeira gravação)
| Tabela | Conteúdo |
|---|---|
| `tbl_Emprestimos` | Contrato: nº EMP000001, tipo, sentido, empresa, banco/colaborador, conta de débito, capital ou limite, moeda, taxa, tipo de taxa, base de dias, imposto de selo %, método, periodicidade, datas, carência, nº de parcelas, origem do plano |
| `tbl_EmprestimoParcelas` | Plano: nº, tipo (Normal / Carência / Juros antecipados), vencimento, prestação, capital, juros, selo, saldo, origem (Gerado / Banco / Replaneado), anulada |
| `tbl_EmprestimoPagamentos` | Ligações: prestação, componente (Prestação, Capital, Juros, Imposto de selo, Mora, Desembolso), origem (movimento, despesa, desconto, anterior), valor, data |

Nada nas tabelas existentes muda de estrutura. Os movimentos ligados ficam conciliados em `tbl_ConciliacaoBancaria`
(Tipo_Documento «emprestimo»); desfazer a conciliação na Conciliação Bancária limpa a ligação.

## Plano
- **Gerado** pelos métodos do formulário: Francês (Price), SAC, Americano, Bullet, Alemão (juros antecipados);
  carência (meses só de juros); juros pelos dias do período ÷ base (360, como `JurosPeriodo`); imposto de selo sobre os
  juros (2% por omissão, como nos débitos do BCI). Nº de parcelas pela periodicidade (`CalcularParcelas`).
- **Do banco**: colar do Excel/PDF (data · prestação · capital · juros · selo). Manda sobre o gerado. Avisa se a soma do
  capital não bater com o empréstimo ou se a prestação ≠ capital + juros + selo.
- **Replanear** (revisão da taxa ou novo plano do banco): as prestações a partir de uma data, sem pagamentos, ficam
  Anuladas (histórico) e entram as novas; motivo obrigatório. Com pagamentos ligados, as condições só mudam assim.

## Pagamentos e estado
- Sugestões por prestação: débitos da conta do empréstimo (depois as do mesmo banco e da empresa) entre 10 dias antes e
  45 depois do vencimento; amortização + juros + selo do mesmo dia que somam a prestação são marcados como grupo;
  despesas pagas de empréstimo/financiamento. «Ligar automaticamente» liga os grupos que conferem.
- Componentes: amortização → Capital; «Pag. Juros Crédito» → Juros; «Imp. Selo» → Imposto de selo; «Juros Mora»,
  «Juros Remuneratórios em Atraso» → Mora (não conta para a prestação).
- Prestações anteriores aos extractos: «Reconhecer pagas antes do sistema» (com motivo).
- Estado da prestação: Pendente · Parcial · Pago · Em Atraso · Anulado. Indicadores como `ActualizarIndicadores`:
  capital pago e em dívida, juros pagos e por pagar, mora, parcelas pagas/pendentes/vencidas, próxima prestação.

## Liquidez
- **Gestão — previsão de 13 semanas**: as prestações por pagar entram como saídas certas na semana do vencimento (as em
  atraso na semana 1). Despachos e pendentes de empréstimos/financiamento deixam de contar para não duplicar.
- **Orçamento**: prestações conciliadas em Financiamento · PRESTAÇÕES BANCÁRIAS (linhas «banco — capital» e
  «banco — juros e encargos»); meses futuros pelo plano (método «contrato»), que substitui a tendência das outras linhas
  da rubrica. Desembolsos recebidos não são receita; empréstimos concedidos em «EMPRÉSTIMOS A COLABORADORES».
- **Conformidade** (domínio Empréstimos): M1 prestação vencida por pagar (crítico), M2 débito de crédito sem
  empréstimo, M3 juros de mora/atraso, M4 colaborador com prestações em atraso, M5 empréstimo sem conta de débito.

## Operação
`base.emprestimo` (no script `emprestimo.gravar`), campo `accao`: `gravar`, `replanear`, `anular`, `ligar`, `desligar`.
Tudo no `tbl_log`. Períodos de conciliação fechados não se alteram.
