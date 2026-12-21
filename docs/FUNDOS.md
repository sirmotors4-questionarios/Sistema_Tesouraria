# Fundos de Maneio

Réplica do modo **Fundo** do formulário *Despachos* do Excel da Tesouraria, com o controlo do módulo
«Fundo de Maneio (TES)» do Sistema Central.

## Onde vivem os dados
| O quê | Onde | Quem escreve |
|---|---|---|
| Entrega ao gestor | `Lançamentos`: categoria «Fundo Maneio», Status Pago, gestor em «Requisitado Por» | Despesas / despachos (como hoje) |
| Fundo | `Lançamentos`: «ID Fundo» (FND-<primeiro nome do gestor>-NNNN) e «Estado Fundo» (Aberto / Fechado) | `base.fundo` → `fundo.gravar` |
| Despesas do fundo | `Lançamentos` com o mesmo «ID Fundo» | idem |
| Controlo (prestação de contas, verificação, override, reposição) | `tbl_FundosCiclos` (folha BM_FundosCiclos, nova) | idem |
| Documento de cada despesa | `tbl_FundosDocumentos` (folha BM_FundosDocumentos, nova) | idem |
| Tolerância | `tblConfiguracoes` «Fundo_Tolerancia_MZN» (zero por omissão) | `base.configurar` |

Em `Lançamentos` só se escrevem os **valores** de «ID Fundo», «Estado Fundo» e, ao fechar, «Status». A estrutura não muda.

## Fluxo (igual ao formulário)
1. **Por abrir** — entrega «Fundo Maneio» paga, sem «ID Fundo» (azul).
2. **Criar fundo** — escolhem-se as despesas pagas pelo gestor: lançamentos *Pendentes*, sem despacho e sem outro fundo
   (primeiro os da mesma empresa e os requisitados pelo gestor). O código FND-<Gestor>-NNNN é atribuído pelo script.
   Saldo = entregue − despesas.
3. **Aberto** (laranja) — «Editar despesas» junta ou retira despesas (as retiradas voltam a ficar livres).
4. **Fechar** (verde) — «Estado Fundo» Fechado e Status Pago em todas as linhas do fundo.

## Controlo (Sistema Central)
- Uma despesa só **justifica** o fundo com documento validado (Documento_OK = Sim). «Não» exige observação.
  O mesmo documento não justifica duas despesas.
- Estados: Em utilização → Em verificação → Apto para fechar (ou Apto por override) → Fechado.
- **Apto**: prestação de contas e verificação datadas, todas as despesas com documento válido, por justificar ≤ tolerância.
- O script **recusa fechar** um fundo que não esteja apto, a não ser com override (motivo + quem autorizou).
- Saldo mínimo opcional: abaixo dele, a próxima acção pede a prestação de contas.
- Cada alteração fica no `tbl_log` (quem, quando, antes/depois, motivo).

## Orçamento
Quando a entrega de um fundo está conciliada no banco, o orçamento reparte-a pelas categorias das despesas do fundo;
o que ainda não foi gasto fica em «Fundo de maneio por justificar» (FSE · Outros FSE).

## Operações
`base.fundo` (no script: `fundo.gravar`), campo `accao`: `gravar` (entrega ou id_fundo + despesas), `documentos`,
`controlo`, `fechar`. O fluxo TES_BASE_MAE só aceita operações «base.*» / «banco.*»; por isso o orçamento grava como
`base.orcamento`.
