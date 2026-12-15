# Conformidade

O sistema liga os módulos num só controlo. Cada pagamento tem um **caminho certo**:

> Requisição (Lançamentos) → Despacho (nº, conta) → Direcção (despachos agrupados) → Desembolso (meio, referência) → Saída bancária (data) → Extracto (o débito aparece no banco) → Conciliação (o débito fica ligado ao pagamento)

O menu **Conformidade** verifica cada passo e a coerência entre os módulos. Para cada regra mostra:
- as ocorrências;
- o **valor afectado** (impacto);
- **porque importa**;
- **o caminho certo** para corrigir;
- o ecrã onde se corrige.

O menu **não altera dados**: informa e mede.

## O que o ecrã mostra

- **Índice de conformidade:** pesa as ocorrências pela gravidade (crítico ×3, atenção ×2, informação ×1) sobre os registos avaliados. Junto ao índice aparecem as ocorrências críticas, o valor afectado e as 3 prioridades.
- **O caminho certo (funil):** as requisições do período e até onde chegaram — despachadas, com saída bancária, cobertas por extracto e conciliadas. Entre cada passo aparecem a **fuga** (quantas ficaram para trás e o valor) e os **saltos** (pagas sem despacho).
- **Domínios:** extractos, lançamentos, despachos, saídas e conciliação, cada um com o seu índice. Clicar num domínio filtra as regras.
- **Inconformidades:** as regras por gravidade e valor afectado. Ao abrir uma regra vê porque importa, o caminho certo e a lista de ocorrências, com «Investigar» e «Corrigir →».
- **Evolução da conformidade:** % das requisições de cada mês sem ocorrências críticas ou de atenção.
- **Investigação retrocedida:** pesquisa por fornecedor, requisição, nº de despacho, nº do cheque ou valor. Mostra o percurso completo da despesa (os 7 passos, com datas e detalhe), as suas inconformidades e a linha do Mapa de Despachos.
- **Exportar ocorrências (CSV):** todas as ocorrências com o caminho certo, para auditoria.
- **Período:** desde o início (a primeira requisição registada), este ano, 6 meses, 3 meses ou este mês. Os movimentos bancários anteriores ao início do sistema não se exigem documentados.

## Nos outros módulos

Despesas, Despachos, Pagamentos e Saídas, Bancos e Extractos e Conciliação mostram no topo o índice de conformidade do seu domínio, as inconformidades (as críticas em destaque) e o valor afectado. O botão «Ver e corrigir →» abre a Conformidade já filtrada nesse domínio.

## O que o sistema impede

- **Lançar despesas fora do ciclo (formulário ligado).** A despesa nasce sempre **Pendente**: o campo Estado já não aparece no formulário. A categoria e o tipo de custo passam a obrigatórios. Fornecedor, categoria, tipo de custo e empresa têm de existir nos Cadastros, quando estes estão carregados. Se já houver uma despesa do mesmo fornecedor e valor, com 5 dias ou menos de diferença, o sistema pede confirmação antes de gravar.
- **Despachar despesas incompletas.** Uma despesa sem fornecedor, empresa, categoria ou tipo de custo não pode ser **enviada à Direcção**. O ecrã dos Despachos marca o cartão com «⚑ Incompleta: falta …» e recusa o envio. O Office Script recusa-o também, com o código `INCOMPLETA`, mesmo que o pedido venha de fora do site.
- **Já existente — despesas pendentes:** não se regista a saída bancária de despesas ainda Pendentes (por despachar).
- **Já existente — despachos agrupados:** as despesas de despachos agrupados ainda por pagar registam-se no despacho.
- **Já existente — pagamentos:** não se duplicam pagamentos.

## Regularizar

O painel «Regularizar», na Conformidade, junta os registos fora do ciclo que o sistema sabe corrigir. Para cada tipo mostra a lista, o valor e a explicação. Pode escolher os registos um a um. O Office Script grava a correcção com a operação `base.regularizar` e volta a verificar o estado actual de cada despesa: se alguma já mudou entretanto, recusa o pedido.

| Grupo | Correcção |
|---|---|
| Pendentes com nº num despacho agrupado aprovado | Passam a «Aguardando Saída» (`despacho_pendente`). |
| Aguardando saída sem nº de despacho | Recebem um nº DES novo, com a data de despacho indicada (`atribuir_numero`). |
| Pagas sem despacho | Recebem um nº de despacho. As observações registam quem autorizou o pagamento, que é obrigatório indicar (`regularizar_pago`). |
| Despesas sem estado | Passam a Pendente se tiverem valor, fornecedor e empresa (`definir_pendente`). As restantes têm de ser completadas no Excel, na linha Nr indicada. |
| Pagas sem data de saída | Recebem a data da saída bancária (`base.registar_saida`). |
| Datas com o dia e o mês trocados | Só entram quando exactamente uma inversão põe a ordem requisição → despacho → saída certa. O script aceita apenas a inversão exacta do valor actual, e as observações registam a correcção (`corrigir_data`). |

Nenhuma regularização apaga registos nem altera a estrutura da tabela Lançamentos: só escreve valores em campos que já existem.

## Regras

| Regra | Domínio | Gravidade | O que verifica | Porque importa | Caminho certo |
|---|---|---|---|---|---|
| E1 | Extractos bancários | critico | Conta sem extracto recente | As saídas dessa conta não podem ser verificadas no banco: um pagamento errado ou em falta passa despercebido. | Importe o extracto da conta em Bancos e Extractos (pelo menos mensal; semanal nas contas com movimento). |
| E2 | Extractos bancários | critico | Quebra de saldo no extracto | O saldo de um dia não bate com o do dia anterior mais os movimentos: faltam movimentos ou o ficheiro está incompleto. | Volte a importar o extracto completo desse período (o sistema não duplica movimentos já gravados). |
| E3 | Extractos bancários | atencao | Saldo do Mapa de Despachos diferente do banco | O mapa decide os pagamentos com base num saldo que não é o real: risco de cheques sem cobertura ou de dinheiro parado. | Corrija o saldo inicial no mapa a partir do extracto do dia anterior. |
| E4 | Extractos bancários | atencao | Débito no banco sem documento | Saiu dinheiro sem despesa registada (ou registada com outro valor/conta): fuga ao controlo de aprovação. | Na Conciliação, associe o débito à despesa; se não existir, registe a despesa e o despacho. |
| L1 | Lançamentos (despesas) | atencao | Despesa sem dados obrigatórios | Sem fornecedor, empresa, categoria e tipo de custo não há análise de custos nem responsabilização. | Complete a despesa em Despesas antes de a despachar. |
| L2 | Lançamentos (despesas) | atencao | Possível despesa duplicada | O mesmo fornecedor e valor em datas próximas pode significar pagar duas vezes. | Confirme com o requisitante; elimine a duplicada enquanto Pendente. |
| L3 | Lançamentos (despesas) | critico | Paga sem data de saída | Sem data de saída não se sabe quando o dinheiro saiu: não entra nos saldos nem na conciliação. | Registe a data em Pagamentos e Saídas. |
| L4 | Lançamentos (despesas) | critico | Paga sem registo de pagamento | A despesa diz Pago mas não há pagamento (conta, meio, referência): não há prova da saída. | Registe a saída em Pagamentos e Saídas (cria o pagamento). |
| L5 | Lançamentos (despesas) | atencao | Datas fora de ordem | Um despacho antes da requisição, ou uma saída antes do despacho, indica registo à posteriori ou data errada. | Corrija a data errada; se foi regularização, indique-o nas observações. |
| L6 | Lançamentos (despesas) | atencao | Valor pago diferente da despesa | Pagou-se mais ou menos do que foi requisitado e aprovado. | Corrija o valor da despesa ou do pagamento; diferenças legítimas (parciais) registam-se como pagamentos separados. |
| L7 | Lançamentos (despesas) | info | Pendente há mais de 60 dias | Compromissos antigos distorcem a previsão e escondem dívida a fornecedores. | Despache ou elimine (com motivo) as que já não se vão pagar. |
| D1 | Despachos | critico | Paga sem despacho | Saltou-se a aprovação: o pagamento não passou pela Tesouraria/Direcção. | Regularize com um despacho (nº e data) e identifique quem autorizou. |
| D2 | Despachos | atencao | Despachada sem conta | Sem conta de saída não se controla o saldo nem se concilia. | Indique a conta no despacho / na saída. |
| D3 | Despachos | atencao | Despachada há mais de 30 dias sem saída | Compromisso preso: ou o pagamento já saiu e não foi registado, ou o despacho deve ser anulado. | Em Pagamentos e Saídas, registe a saída (veja a sugestão do extracto) ou anule o despacho. |
| D4 | Despachos | critico | Nº de despacho repetido | Dois pagamentos com o mesmo nº quebram a rastreabilidade (um deles pode não ter sido aprovado). | Corrija o nº numa das despesas ou agrupe-as num despacho agrupado. |
| D5 | Despachos | critico | Despacho agrupado diferente da despesa | O estado no despacho e na despesa contradizem-se: um dos registos está errado. | Registe a saída pelo despacho (ou corrija o estado da despesa). |
| D6 | Despachos | atencao | Mesmo cheque em fornecedores diferentes | Um cheque paga um beneficiário: o mesmo nº em fornecedores diferentes indica erro de registo ou cheque reutilizado. | Confirme o nº do cheque no talão e corrija a referência. |
| S1 | Saídas e pagamentos | atencao | Data de saída provisória | A data veio do despacho, não do banco: saldos e conciliação podem estar desfasados. | Confirme a data em Pagamentos e Saídas (use o extracto). |
| S2 | Saídas e pagamentos | critico | Saída que não aparece no banco | O extracto da conta já cobre a data e não há débito com esse valor: o pagamento não saiu, saiu de outra conta ou com outro valor. | Verifique a conta e o valor; se o cheque não foi levantado, volte a «Aguardando Saída». |
| S3 | Saídas e pagamentos | atencao | Saída sem conta | Não se sabe de que conta saiu: não entra no saldo da conta nem na conciliação. | Indique a conta em Pagamentos e Saídas. |
| C1 | Conciliação | atencao | Saída por conciliar com débito correspondente | O banco tem o débito mas a ligação não está gravada: o controlo fica por fechar. | Corra a Conciliação e grave as ligações sugeridas. |
| C2 | Conciliação | info | Conciliada com datas afastadas | Mais de 10 dias entre a data registada e a do banco: a data de saída registada está errada. | Corrija a data de saída para a data do banco. |

## Detalhes de cálculo

- **E2 (quebra de saldo):** em cada dia, um dos saldos do dia tem de ser igual a um dos saldos do dia anterior mais a soma dos movimentos do dia. Assim, a ordem dos movimentos dentro do dia não importa.
- **E3 (mapa vs banco):** compara o saldo inicial do mapa com o saldo do extracto no fim do dia anterior. Só conta quando o extracto cobre a data.
- **E4 (débitos sem documento):** conta os débitos com mais de 15 dias, não conciliados, que não são encargos bancários nem fechos TPA (a classificação é a da Conciliação).
- **S2 e C1:** só se avaliam quando o extracto da conta já cobre a data da saída mais 10 dias. Há débito igual por conciliar entre −5 e +30 dias? → C1 (por conciliar). Não há? → S2 (não aparece no banco).
- **D6 (cheques):** considera números com 5 ou mais dígitos. Os levantamentos não contam como fornecedor.
