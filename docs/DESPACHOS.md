# Despachos

O menu **Despachos** tem três separadores:

| Separador | Para quê |
|---|---|
| **Agrupados** | Várias despesas pendentes num só despacho, com o ciclo Direcção → desembolso → saída bancária |
| **Instantâneos** | Uma só despesa, emitido na ficha da despesa («Preparar pagamento»), como até aqui |
| **Saldos das contas** | Saldo do último extracto, menos o que já saiu ou vai sair e ainda não aparece no extracto |

## Ciclo do despacho agrupado

| Etapa | Estado | O que se faz | Efeito na despesa (Lançamentos) |
|---|---|---|---|
| 1 · Agrupar | Em preparação | Arrastar as despesas pendentes para o despacho; guardar o rascunho | Nenhum (a despesa fica reservada para este despacho) |
| 2 · Direcção | Por Aprovar | «Enviar à Direcção» | Nr de Despacho, Data de Despacho, Estado do Despacho = Por Aprovar |
| | Aprovado | Marcar cada despesa: **Aprovar** ou **Retirar**; indicar quem aprovou | Aprovadas: Estado do Despacho = Aprovado, Status = Aguardando Saída. Retiradas: perdem o nº de despacho e voltam às pendentes |
| 3 · Desembolso | Desembolsado | Para cada saída: conta, **cheque** (nº do cheque) ou **transferência** (código), data do desembolso | F. de Pagamento, Ref. Pagamento, ID_Conta, Nome do Banco, Nr de Conta. Linha na tblPagamentos com estado «Registado» |
| 4 · Saída bancária | Finalizado | Confirmar a data em que o dinheiro saiu do banco | Data de Saída, Status = Pago. A tblPagamentos passa a «Confirmado» com a Data_Pagamento |

- **Devolver para edição** (em «Por Aprovar») volta a «Em preparação» para acrescentar ou tirar despesas.
- **Anular** é possível até haver um desembolso; as despesas voltam a pendentes.
- Várias despesas pagas pelo mesmo cheque ou pela mesma transferência: seleccionam-se juntas e regista-se um só desembolso. A saída bancária confirma-se por cheque/transferência.
- A data do despacho e a data da saída bancária são diferentes. **Só a saída bancária mexe no saldo** e é a data usada na conciliação.

## Área de agrupamento

- **Arrastar e largar** entre «Despesas pendentes» e «Neste despacho». Pode seleccionar várias (caixa de cada cartão, ou «Seleccionar visíveis») e arrastá-las juntas. Em ecrãs tácteis ou pelo teclado, use **+** / **×** (ou a barra de espaço no cartão).
- Cada cartão mostra a **cor da empresa** (barra à esquerda e etiqueta), **Fixo / Variável** (do «Tipo de Custo»), prioridade e data.
- **Clicar num cartão** abre a ficha completa da requisição: fornecedor, empresa, sector, departamento, requisitante, categoria, regularidade, descrição, observações e, se estiver num despacho, o meio, a referência, a conta e as datas.
- Filtros por empresa, só fixos / só variáveis, pesquisa e ordenação (prioridade, mais antigas, maior valor, fornecedor).
- O resumo do despacho mostra o total, a divisão por empresa (barra com as cores) e o total de fixos e variáveis.

## Cores das empresas

«🎨 Cores das empresas» define uma cor por empresa. Com a ligação à base mãe, as cores ficam na `tblConfiguracoes` (chave `Cor_Empresa:<empresa>`) e valem para todos os utilizadores; sem ligação, ficam neste navegador. Sem cor definida, usa-se uma cor automática.

## Saldos das contas

| Coluna | Cálculo |
|---|---|
| Saldo do extracto | Saldo do último movimento importado (`tbl_MovimentosBancarios`) |
| Saídas depois do extracto | Pagamentos confirmados com Data de Saída posterior ao extracto |
| Em trânsito | Desembolsado (cheque emitido / transferência ordenada) sem saída bancária |
| **Disponível** | Extracto − saídas depois do extracto − em trânsito |
| Comprometido | Despachos instantâneos «Aguardando Saída» com conta escolhida |
| **Previsto** | Disponível − comprometido |

Os despachos agrupados aprovados e ainda sem desembolso não têm conta: aparecem no total «Aprovado por desembolsar». No desembolso, a lista de contas mostra o saldo disponível e o site avisa quando o valor seleccionado o ultrapassa.

## Gravação

- Office Script **TesourariaBaseMae**, operação `base.despacho` (campo `accao`: guardar, enviar, devolver, aprovar, desembolsar, saida, anular) e `base.configurar` (cores). O fluxo TES_BASE_MAE já envia ao script todas as operações `base.*`: basta **actualizar o script no Excel**.
- Tabelas criadas na primeira utilização: `tbl_Despachos` (folha BM_Despachos) e `tbl_DespachoLinhas` (folha BM_DespachoLinhas). O nº `DES-AAAA-NNNN` é atribuído pelo script, a seguir ao maior nº existente (despachos instantâneos e agrupados).
- Na tabela **Lançamentos** só se escrevem valores nos campos do despacho que já existem; a estrutura não muda e as colunas de fórmulas não são tocadas.
- O script recusa: despesas que já não estão Pendentes ou que já estão noutro despacho, acções fora da etapa, desembolsos sem conta / meio / nº do cheque ou código, e saídas bancárias anteriores ao desembolso. Nada é gravado se houver um erro.
- **Sem o endpoint da base mãe** (ou em demonstração) o ciclo funciona em **modo local**, só neste navegador, com as mesmas regras; o separador indica o modo.
