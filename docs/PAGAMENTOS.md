# Pagamentos e Saídas

O menu mostra tudo o que foi despachado e ainda não saiu do banco, as saídas registadas e o controlo dos cheques. Aplica uma regra fixa: o **despacho** e o **desembolso** não mexem no banco. Só a **saída bancária** mexe, porque é a data do débito no extracto, e é essa a data que conta para os saldos e para a conciliação.

## Indicadores

| Cartão | O que conta |
|---|---|
| Por sair | Despesas despachadas sem saída bancária: espontâneas «Aguardando Saída», e despesas de despachos agrupados aprovadas ou desembolsadas |
| Cheques em circulação | Cheques emitidos sem débito no banco. Os que estão em circulação há mais de 30 dias ficam em destaque |
| Saídas este mês | Saídas com data confirmada no mês corrente |
| Datas provisórias | Saídas importadas do Mapa de Despachos com a data do despacho, a confirmar. Mostra também a % das saídas já conciliadas |

## Por sair

A lista vem ordenada pelo tempo de espera.

- A coluna **Situação** pode ter três valores:
  - **Aguarda saída**: despacho espontâneo;
  - **Emitido**: despacho agrupado já desembolsado (cheque emitido ou transferência ordenada);
  - **Por desembolsar**: despacho agrupado aprovado, ainda sem meio nem referência.
- A coluna **Extracto** mostra o débito com a mesma conta e o mesmo valor, de 3 dias antes a 60 dias depois do despacho e ainda não conciliado. Se houver um débito com o nº do cheque no descritivo, esse tem prioridade. O botão **«Usar»** regista a saída com essa data.
- **Registar a saída:** seleccione uma ou várias despesas e indique a data. O meio, a referência (nº do cheque ou código da transferência) e a conta são os de cada despesa, e os campos do formulário completam o que falta. Se faltar informação, o site diz a quem falta e o quê.
- **«Usar o extracto (n)»** regista as seleccionadas, cada uma com a data do seu débito.
- As despesas de despachos agrupados gravam-se pelo próprio despacho, com a operação `base.despacho` (desembolsar, se preciso, e saída). O link «Agrupado ↗» abre o despacho.

## Pagamentos

É o histórico da tblPagamentos, com a despesa, o despacho (o agrupado e o da despesa), a conta, o meio e a referência, o valor e o estado da conciliação.

- **Filtros:** conta, mês, datas provisórias, provisórias com débito no extracto, por conciliar e conciliados. A pesquisa aceita fornecedor, requisição, despacho, nº do cheque ou valor.
- **Corrigir a data da saída:** seleccione as despesas e indique a data, ou use o extracto. Basta a data, e o meio, a referência e a conta mantêm-se. A nota «data provisória» sai das observações.
- **Exportar CSV** exporta a lista filtrada.

## Cheques

Cada cheque emitido aparece com a conta, o beneficiário, o despacho, o valor, a data de emissão, a data de débito, o estado e os dias em circulação. O estado é um destes: Em circulação, Data provisória, Debitado ou Conciliado.

## Gravação (Office Script `base.registar_saida`)

- **Em Lançamentos** grava a Data de Saída e o Status Pago. Grava também o F. de Pagamento, a Ref. Pagamento e a conta, quando vêm no pedido, e o Estado do Despacho Finalizado, se a despesa tiver nº de despacho. Preenche o Valor_Pago e o Valor_Pendente.
- **Na tblPagamentos** actualiza o pagamento que a despesa já tem, ou cria `SAI|<ID_Despesa>` se não tiver nenhum. **Nunca duplica.** Uma despesa com vários pagamentos parciais é recusada e tem de ser corrigida à mão.
- **O script recusa:**
  - despesas que ainda não foram despachadas;
  - despesas de despachos agrupados ainda por pagar, que se registam no despacho;
  - registos sem meio, referência ou conta, quando a despesa ainda não está paga.
- **Despesas de despachos agrupados já pagas:** a correcção também actualiza a linha do despacho.
