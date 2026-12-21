# Fundos de Maneio

Réplica do modo **Fundo** do formulário *Despachos* do Excel da Tesouraria, com o controlo do módulo
«Fundo de Maneio (TES)» do Sistema Central.

## Onde vivem os dados
| O quê | Onde | Quem escreve |
|---|---|---|
| Entrega ao gestor | `Lançamentos`: categoria «Fundo Maneio», Status Pago, gestor em «Requisitado Por» | Despesas / despachos (como hoje) |
| Fundo | `Lançamentos`: «ID Fundo» (FND-<primeiro nome do gestor>-NNNN) e «Estado Fundo» (Aberto / Fechado) | `base.fundo` → `fundo.gravar` |
| Pagamento da despesa | `Lançamentos`: Status **Pago**, «F. de Pagamento» = «Fundo de Maneio», «Ref. Pagamento» = ID Fundo, Valor_Pago = Valor (sem data de saída: não sai do banco) | idem |
| Despesas do fundo | `Lançamentos` com o mesmo «ID Fundo» | idem |
| Controlo (prestação de contas, verificação, override, reposição) | `tbl_FundosCiclos` (folha BM_FundosCiclos, nova) | idem |
| Documento de cada despesa | `tbl_FundosDocumentos` (folha BM_FundosDocumentos, nova) | idem |
| Tolerância | `tblConfiguracoes` «Fundo_Tolerancia_MZN» (zero por omissão) | `base.configurar` |

Em `Lançamentos` só se escrevem **valores** de colunas existentes (e linhas novas: despesa registada no fundo e
requisição de reposição). A estrutura não muda.

### Porque a despesa de fundo é «Pago» (e não «Pendente»)
O gestor pagou-a com o dinheiro entregue, que já saiu do banco na entrega. «Pendente» quer dizer «por aprovar e pagar»:
fazia o resto do sistema (despachos, previsão, compromissos, folhas do Excel filtradas por Status) contá-la como dívida.
O que fica por fazer é a **justificação** — documento válido e verificação — e isso vive em «Estado Fundo» e no controlo.
Retirar a despesa do fundo devolve-a a Pendente (limpa o meio e a referência). Fechar e reabrir mudam só «Estado Fundo».

## Fluxo (igual ao formulário, sem lacunas)
0. **Por pagar** (cinzento) — entrega «Fundo Maneio» ainda Pendente / Aguardando Saída: segue o ciclo normal (Despachos →
   Pagamentos e Saídas). Só depois de paga se abre o fundo.
1. **Por abrir** (azul) — entrega paga, sem «ID Fundo». Sem gestor («Requisitado Por»)? Indica-se na ficha.
   Se o gestor já tem um fundo aberto, a ficha propõe **juntar como reforço** (aumenta o entregue) ou criar um fundo novo.
2. **Criar fundo** — escolhem-se as despesas pagas pelo gestor: lançamentos *Pendentes*, sem despacho, sem outro fundo e,
   como no formulário, **sem nº de requisição** (opção para mostrar também as que têm). Avisos: outra empresa, anterior
   à entrega. Código FND-<Gestor>-NNNN atribuído pelo script. Saldo = entregue − despesas.
3. **Aberto** (laranja) — «Editar despesas» junta ou retira; «Registar despesa» cria a despesa já dentro do fundo
   (nova linha em Lançamentos, paga pelo fundo, com o documento). Documentos, prestação de contas, verificação, override.
4. **Fechar** (verde) — «Estado Fundo» Fechado em todas as linhas (despesas antigas ainda Pendentes ficam pagas pelo fundo). Opção: criar a **requisição de
   reposição** (novo «Fundo Maneio» Pendente para o mesmo gestor, pelo valor justificado) que segue para despacho e,
   paga, volta a aparecer como entrega por abrir.
5. **Reabrir** — com motivo; volta «Estado Fundo» Aberto (as despesas continuam pagas pelo fundo).

Entregas de um fundo: os «Fundo Maneio» com nº de despacho (a inicial e os reforços). Um «Fundo Maneio» sem despacho
dentro de um fundo antigo do formulário é uma despesa.

## Protecções nos outros módulos
- **Despachos / Pagamentos e Saídas / Regularizar**: uma despesa de fundo nunca é oferecida nem aceite (o script recusa)
  — evita pagar duas vezes (pelo fundo e pelo banco).
- **Gestão**: despesas de fundo não são compromissos por pagar nem entram na previsão de saídas.
- **Conformidade**: despesas pagas pelo fundo (ID Fundo ou meio «Fundo de Maneio») fora de L3/L4/L6/L7/D1; regras novas F1 (entrega por abrir > 15 dias), F2 (fundo
  aberto > 45 dias sem prestação de contas), F3 (despesa do fundo também despachada/paga pelo banco — crítico),
  F4 (despesa anterior à entrega), F5 (fechado por override).
- **Despesas**: o estado mostra o fundo (ex.: «Pendente · FND-Ana-0002»).

## Controlo (Sistema Central)
- Uma despesa só **justifica** o fundo com documento validado (Documento_OK = Sim). «Não» exige observação.
  O mesmo documento não justifica duas despesas.
- Estados: Em utilização → Em verificação → Apto para fechar (ou Apto por override) → Fechado.
- **Apto**: prestação de contas e verificação datadas, todas as despesas com documento válido, por justificar ≤ tolerância.
- O script **recusa fechar** um fundo que não esteja apto, a não ser com override (motivo + quem autorizou).
- Saldo mínimo opcional: abaixo dele, a próxima acção pede a prestação de contas.
- Cada alteração fica no `tbl_log` (quem, quando, antes/depois, motivo).

## Orçamento
Quando a entrega de um fundo está conciliada no banco, o orçamento reparte-a pelas categorias das despesas do fundo
(com reforços, cada entrega leva a sua parte);
o que ainda não foi gasto fica em «Fundo de maneio por justificar» (FSE · Outros FSE).

## Operações
`base.fundo` (no script: `fundo.gravar`), campo `accao`: `gravar` (entrega ou id_fundo + despesas), `reforco`,
`gestor`, `nova_despesa`, `documentos`, `controlo`, `fechar` (com `reposicao`), `reabrir` (com `motivo`). O fluxo TES_BASE_MAE só aceita operações «base.*» / «banco.*»; por isso o orçamento grava como
`base.orcamento`.
