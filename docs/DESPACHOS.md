# Despachos

O menu **Despachos** tem três separadores:

| Separador | Para quê |
|---|---|
| **Agrupados** | Várias despesas pendentes num só despacho, com o ciclo Direcção → desembolso → saída bancária |
| **Espontâneos** | Uma só despesa, emitido na ficha da despesa («Preparar pagamento»), como até aqui |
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
| Comprometido | Despachos espontâneos «Aguardando Saída» com conta escolhida |
| **Previsto** | Disponível − comprometido |

Os despachos agrupados aprovados e ainda sem desembolso não têm conta: aparecem no total «Aprovado por desembolsar». No desembolso, a lista de contas mostra o saldo disponível e o site avisa quando o valor seleccionado o ultrapassa.

## Gravação

- Office Script **TesourariaBaseMae**, operação `base.despacho` (campo `accao`: guardar, enviar, devolver, aprovar, desembolsar, saida, anular) e `base.configurar` (cores). O fluxo TES_BASE_MAE já envia ao script todas as operações `base.*`: basta **actualizar o script no Excel**.
- Tabelas criadas na primeira utilização: `tbl_Despachos` (folha BM_Despachos) e `tbl_DespachoLinhas` (folha BM_DespachoLinhas). O nº `DES-AAAA-NNNN` é atribuído pelo script, a seguir ao maior nº existente (despachos espontâneos e agrupados).
- Na tabela **Lançamentos** só se escrevem valores nos campos do despacho que já existem; a estrutura não muda e as colunas de fórmulas não são tocadas.
- O script recusa: despesas que já não estão Pendentes ou que já estão noutro despacho, acções fora da etapa, desembolsos sem conta / meio / nº do cheque ou código, e saídas bancárias anteriores ao desembolso. Nada é gravado se houver um erro.
- **Sem o endpoint da base mãe** (ou em demonstração) o ciclo funciona em **modo local**, só neste navegador, com as mesmas regras; o separador indica o modo.

## Importar o Mapa de Despachos (histórico)

O separador **⇪ Importar mapa** lê o Excel do mapa diário («REQUISICAO/PEDIDO de DESPACHO <data>» + quadro SALDOS). Antes de gravar, mostra como cada linha cruza com a base.

| Situação | O que acontece |
|---|---|
| **Já existe** | A linha tem uma despesa em Lançamentos com o mesmo valor e uma data próxima (normalmente o mesmo fornecedor). Fica ligada a essa despesa, e só se preenchem os campos **vazios**: o Nr de Despacho (com um nº novo), a Data de Despacho e a conta. Nada é substituído. «confirmar» marca uma ligação com fornecedor diferente e data afastada. |
| **Nova** | Entra em Lançamentos como despesa **paga** (Status Pago, Estado do Despacho Finalizado), com o seu **Nr** e o seu **nº de despacho DES-AAAA-NNNN**. Também cria uma linha na tblPagamentos para os saldos e a conciliação. |
| Repetida | A mesma requisição (valor e texto) noutro dia até 14 dias depois, porque passou para o despacho seguinte. Conta uma vez, a última. |
| Proposta | Bloco «REQUISICOES PARA HOJE». Não é um despacho. |

**Cuidados aplicados ao ficheiro**
- As datas que o Excel guardou como data têm o dia e o mês trocados. Por exemplo, «09/12/2026» ficou 12 de Setembro. A importação corrige-as e usa a data do cabeçalho do bloco.
- Os anos errados (2025, 2027) passam a 2026.

**Contas**
- A conta de cada linha vem da fórmula das SAÍDAS no quadro de saldos (por exemplo `=B219+B220`), senão da coluna CONTA.
- Cada rótulo do mapa liga-se à conta do cadastro **mais usada pelas despesas já registadas** que as suas linhas encontram (pelo menos 3 e 60%). Os rótulos sem dedução escolhem-se no ecrã; a escolha prevalece e fica guardada no navegador.

**Saída bancária das novas**
- A data é a do **débito no extracto** da mesma conta e com o mesmo valor (de 3 dias antes a 30 dias depois do despacho).
- Sem extracto, fica a data do despacho como **provisória**, indicada nas Obs, a confirmar na conciliação.

**Histórico**
- `tbl_MapaDespachos` guarda cada linha do mapa e a despesa a que ficou ligada.
- `tbl_SaldosMapa` guarda o saldo inicial, as saídas e o remanescente por conta e por dia.

**Gravação**
- O Office Script `base.importar_mapa` grava por lotes, por ordem de data, para que a numeração siga a cronologia.
- **Repetir não duplica.** A chave é o ID da linha do mapa, na Referencia_Externa da despesa.

**«Exportar pré-visualização (CSV)»** dá a lista completa para revisão antes de gravar.

Com o mapa de 15/12/2026 e a base desse dia, o resultado é:

| Linhas | Quantidade | Valor | Notas |
|---|---|---|---|
| Total do mapa | 979 | | 127 dias |
| Já existem | 532 | 96,9 M MT | 40 completadas |
| Novas | 334 | 116,4 M MT | 26 com saída pelo extracto, 308 provisórias, 54 sem conta até se escolher a conta dos rótulos pequenos |
| Não entram | 113 | | 105 repetidas, 6 propostas, 2 sem valor |
| Saldos diários | 928 | | |

## Despachos agrupados do mapa

Cada **dia do mapa com duas ou mais despesas** (já existentes ou importadas) passa a ser um **despacho agrupado** do tipo «Agrupado (mapa)». Um dia com uma só despesa fica como despacho **espontâneo**.

- O despacho do dia recebe um **nº próprio** DES-AAAA-NNNN, por ordem de data.
- Cada despesa **mantém o seu nº** em Lançamentos. No despacho aparece na coluna «Nº da despesa». Lançamentos não é alterada.
- Estado de cada despesa: «Paga», se está paga na base, com a conta, o meio, a referência e a saída; senão «Aprovada», por desembolsar.
- Estado do despacho: «Finalizado» se todas estão pagas; senão «Aprovado», e o desembolso e a saída das restantes registam-se no próprio despacho.
- Os despachos criam-se **automaticamente no fim da importação**. Para um mapa já importado, aparece em «Agrupados» o aviso «Criar N despachos agrupados». O Office Script é `base.despachos_historico` e não repete um dia já criado.
- O separador «Espontâneos» (antes «Instantâneos») mostra só as despesas com nº de despacho que não pertencem a nenhum despacho agrupado.

Com o mapa e a base de 15/12/2026 o resultado é:
- **100 despachos agrupados**, com 853 despesas: 65 finalizados e 35 aprovados, que têm 59 despesas ainda por pagar na base;
- os espontâneos passam de 1221 para 368.
