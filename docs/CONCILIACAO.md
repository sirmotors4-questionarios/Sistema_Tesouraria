# Conciliação Bancária — módulo (fase 1: leitura, revisão e relatório)

**Estado:** activo no menu *Bancos e Controlo → Conciliação Bancária*. Lê o extracto, emparelha-o com as saídas da
Tesouraria e exporta o relatório. A gravação do extracto e da conciliação na base mãe (pelo Power Automate) está descrita em
[BANCOS_EXTRATOS.md](BANCOS_EXTRATOS.md).

## Ficheiros
| Ficheiro | Papel |
|---|---|
| `conciliacao-core.js` | Motor puro (sem DOM): números/datas, colunas, PDF→tabela, validação de saldos, emparelhamento, relatório. Testado em Node. |
| `conciliacao-import.js` | Leitura no navegador: Excel/CSV, PDF com texto e OCR. Carrega as bibliotecas a pedido. |
| `conciliacao-ui.js` | Interface da secção `#conciliacao`. |
| `app.js` | Só expõe `window.TES_CONTEXTO` (leitura das despesas e contas já carregadas) e o evento `tes:contexto`. |
| `tests/conciliacao.test.js` | `node --test tests/conciliacao.test.js` |

## Formatos de extracto
| Formato | Como é lido | Precisão |
|---|---|---|
| Excel (`.xlsx/.xls/.ods`) e CSV do internet banking | SheetJS / leitor CSV próprio (`;` `,` tab, UTF-8 ou Windows-1252). Procura o cabeçalho nas primeiras 40 linhas. | Exacta |
| PDF gerado pelo banco | pdf.js: texto e posição de cada palavra; as colunas vêm das posições dos títulos (Data, Descritivo, Débito, Crédito, Saldo…). | Exacta |
| PDF digitalizado ou fotografia | OCR Tesseract.js (português) sobre a página renderizada a ~180 dpi; mesma reconstrução por posições; sem cabeçalho, deduz débito/crédito pela variação do saldo. | Rever sempre |

- Cabeçalhos reconhecidos em português e inglês (Data Mov., Data Valor, Descritivo/Detalhes, Nº Doc, Débito/Saídas, Crédito/Entradas, Montante, Saldo…). Se um banco usar outros nomes, **Indicar colunas** permite escolher as colunas; o mapeamento fica guardado no navegador por conta.
- Valores: `1.234,56`, `1 234,56`, `1,234.56`, `(1 234,56)`, `1.234,56-`, `1.234,56 D/C/DR/CR`, prefixo MZN/MT.
- Datas: dd/mm/aaaa, dd-mm-aa, dd.mm.aaaa, ISO, série Excel, `05 Nov 2026`, `05-DEZ-26`, `05/11` (ano deduzido do extracto).
- Linhas de continuação do descritivo são juntadas ao movimento anterior; *Saldo anterior/final* são lidos à parte.

**Validação** antes de conciliar: saldo de cada linha = saldo anterior ± movimento; saldo inicial + movimentos = saldo final; movimentos repetidos. As linhas com problema ficam destacadas e podem ser corrigidas na tabela (data, descritivo, valor, trocar débito/crédito, remover).

## Privacidade
O extracto é lido **no navegador** e fica só na memória da página; não é enviado a nenhum servidor nem guardado.
Do CDN descarregam-se apenas as bibliotecas (versões fixas): SheetJS 0.20.3 (`cdn.sheetjs.com`), pdf.js 4.10.38,
Tesseract.js 5.1.1 e o dicionário de português (`cdn.jsdelivr.net`). No navegador guarda-se apenas o mapeamento de colunas.

## Regras de emparelhamento
Entram as despesas **Pago** e **Aguardando Saída** com valor positivo, na conta escolhida (por `ID_Conta` quando a
despesa o tem — despachos V9 — senão pelo número de conta) e com data de saída no período do extracto ± tolerância.

| Critério | Pontos |
|---|---|
| Valor igual ao cêntimo | **obrigatório** (50) |
| Mesma data / diferença de dias (até à tolerância, 5 por omissão) | +25 / +20 − 3 por dia |
| `Ref. Pagamento` no descritivo do banco | +30 |
| Nº de despacho no descritivo | +25 |
| Nº de requisição no descritivo | +20 |
| Palavras do fornecedor no descritivo | até +15 |

- **1:1** pela melhor pontuação global. **Automático** com ≥ 75 pontos e sem outro candidato com a mesma pontuação; caso contrário fica em **Sugestões** para confirmar ou rejeitar.
- **N:1** (vários pagamentos num só débito, ex. lote de salários): soma exacta de 2 a 5 pagamentos próximos; sempre sugestão.
- **Associação manual** de um débito a um ou mais pagamentos cuja soma seja igual ao débito.
- Decisões (confirmar, rejeitar, desfazer, associar) mantêm-se ao conciliar novamente.
- **Créditos ↔ recibos**: as entradas do extracto são emparelhadas com os recibos da base mãe (ver `docs/BASE_MAE_PRIMAVERA.md`); «Gravar ligações dos recibos» grava as ligações confirmadas em `tbl_RecebimentosBanco`.

## Relatório
CSV (`;`, decimais com vírgula, protegido contra fórmulas) ou Excel: uma linha por movimento do banco (estado,
pontuação, motivos, requisição, despacho, referência, fornecedor, data de saída, valor) e uma por pagamento sem movimento.

## Fase 2 — gravação no Excel (por implementar)
Pelo mesmo endpoint de escrita V9, com `id_pedido` para idempotência e validação de perfil no fluxo:

```json
{"operacao":"conciliacao.registar","id_pedido":"uuid",
 "extracto":{"id_conta":"C7","de":"2026-11-01","ate":"2026-11-30","saldo_inicial":850000,"saldo_final":731999.5,"ficheiro":"extracto.pdf","hash":"sha256"},
 "movimentos":[{"chave":"2026-11-03|12500000|trf alfa","data":"2026-11-03","descritivo":"…","referencia":"","valor":-125000,"saldo":725000}],
 "pares":[{"chave_movimento":"…","ids_despesa":["D-0001"],"tipo":"1:1","pontuacao":100,"motivos":"…"}]}
```

Tabelas sugeridas: `tbl_Extractos` (ID_Extracto, ID_Conta, Periodo_De, Periodo_Ate, Saldo_Inicial, Saldo_Final, Ficheiro,
Hash, Importado_Por, Data_Importacao), `tbl_MovimentosBancarios` (ID_Movimento, ID_Extracto, Data, Data_Valor, Descritivo,
Referencia, Valor, Saldo, Chave, Estado) e `tbl_Conciliacoes` (ID_Conciliacao, ID_Movimento, ID_Despesa, Tipo, Pontuacao,
Motivos, Estado Confirmado/Anulado, Utilizador, Data). O `hash` do ficheiro e a `chave` do movimento impedem importar o
mesmo extracto/movimento duas vezes. Uma despesa conciliada pode passar de *Aguardando Saída* a *Pago* com a data do banco.


## Fonte dos pagamentos: tblPagamentos

A conciliação usa a **tblPagamentos**, o registo de cada saída de dinheiro. Para cada pagamento usa:

| Campo | Para quê |
|---|---|
| `Data_Pagamento` | data de saída |
| `ID_Conta` | conta |
| `Meio_Pagamento` | meio (cheque, transferência…) |
| `Referencia_Transaccao` | **nº do cheque** |
| `Valor_Pagamento` | valor |

- O fornecedor, a requisição e o despacho vêm da despesa, pelo `ID_Despesa`.
- **Uma despesa paga em vários cheques** tem uma linha por cheque, e cada uma é conciliada com o seu débito.
- **De onde vem a tabela:** a `tblPagamentos` chega ao site pela consulta das despesas ou pelo `base.consultar` do TES_BASE_MAE, que a lê do mesmo livro sem a alterar.
- **Sem a tabela:** o site usa os despachos, com «F. de Pagamento» e «Ref. Pagamento». O ecrã indica qual das fontes foi usada.
- **Gravação:** as conciliações ficam gravadas como `pagamento|ID_Pagamento`. As gravações antigas, com `despesa|ID_Despesa`, continuam a contar como já conciliadas.

## Data que conta: Data de Saída

A conciliação usa **só a Data de Saída** do despacho (quando o dinheiro sai do banco), em todos os passos:
- na pontuação;
- no filtro de período;
- nas somas de vários pagamentos.

A Data de Despacho serve só para consulta.

Um despacho **sem Data de Saída** (por exemplo, «Aguardando Saída») só entra se o **nº do cheque** coincidir com o do banco. Nesse caso fica sempre como **sugestão**, com a nota «despacho sem Data de Saída: confirmar e registar a saída».

## Cheques (nº do cheque dos despachos)

Nos despachos (tabela `Lançamentos`), o meio de pagamento fica em **«F. de Pagamento»** e o nº do cheque em **«Ref. Pagamento»**.
No extracto, o nº aparece no descritivo («Chq.Caixa 45564506», «Ch.Comp.45564409», «Pagamento de Cheque 1294827») ou na referência.

| Situação | Resultado |
|---|---|
| Nº igual e valor igual | **Automático**. O cheque pode ser debitado até 90 dias depois da data de saída (quando é apresentado ao banco) e até 3 dias antes. |
| Vários despachos com o mesmo nº de cheque cuja soma é igual ao débito | **Automático**, um débito ligado a todas as despesas, sem limite de quantidade. |
| Nº abreviado no despacho («4517» = 45564417: início + fim) | **Automático**, com a nota «registar o nº completo». |
| Nº parecido (um algarismo trocado, a mais ou a menos) | **Sugestão**, com a nota «verificar digitação». Os dois números aparecem para corrigir o despacho. |
| Nº diferente com o mesmo valor | Nunca é automático. |
| O mesmo cheque e valor em dois despachos | **Sugestão**, com a nota «possível despacho duplicado». |
| Nº igual e valor igual, mas o débito cai mais de 3 dias **antes** (ou mais de 90 depois) da data de pagamento registada | **Sugestão** que se pode confirmar, com a nota «verificar a data». Aceita-se até 180 dias. |
| Nº igual e **valor diferente** (um ou vários pagamentos com esse nº) | **Sugestão só para rever**, com o valor do banco, o da Tesouraria e a diferença. Não tem botão «Confirmar», porque a gravação exige a soma igual ao débito. Até 1,00 MT: «arredondamento, corrigir o valor na Tesouraria». Débito maior: «o cheque pode pagar outras despesas sem este nº de cheque». Corrija na Tesouraria, ou rejeite e use «Associar…». |

**Como o nº do cheque é lido no extracto:** basta uma palavra de cheque no descritivo («Cheque», «Chq.Caixa», «Ch.Comp.», «DEP CHQ», «CQ»). Só contam números isolados, de 3 a 12 algarismos. Os códigos do banco com letras e algarismos («B0226070G0GDJGCJ», «TT26069JSMM7», do Vista Bank) não são números de cheque. «VISTA cheque em compensacao» não traz o nº: esse débito é ligado pelo valor e pela data.

Medido com a base de 11/12/2026 (363 pagamentos das contas com extractos gravados):

| | Antes | Agora |
|---|---|---|
| Conciliados automaticamente | 132 | **141** |
| Sem nenhuma correspondência | 113 | **93** |
| Associados pelo nº do cheque, a rever | 0 | **18** |
| Avisos falsos «nº do cheque diferente» nos débitos «cheque em compensação» | 82 | **0** |

Resultado com os extractos reais das contas BCI e ABSA e a base de despachos (25/11/2026):
- a conciliação automática passou de **150 para 188 despesas** e as sugestões desceram de 50 para 38;
- os dados mostraram 24 cheques registados abreviados, 6 com provável erro de digitação, 4 com nº diferente, 5 cheques que pagam várias despesas e 1 despacho possivelmente duplicado.

**Recomendação para o registo dos despachos:** escrever sempre o nº completo do cheque, tal como está impresso, por exemplo 45564417 e não 4517.

## PDFs impressos do browser e OCR

- **PDF com texto (impresso do internet banking):** é sempre lido pelo texto e nunca vai para o OCR sem o utilizador pedir. Se a tabela não for reconhecida, o site diz isso e pede que se indiquem as colunas.
- **Títulos de colunas cortados na margem** (por exemplo, o Vista Bank impresso pelo Edge, onde «CREDIT» e «BALANCE» ficam fora da página): as colunas em falta são deduzidas pelo alinhamento à direita dos valores.
- **Saldo cortado sem cêntimos** («2,306,722.»): o saldo exacto é reconstruído a partir dos débitos e créditos. Cada saldo cortado limita os cêntimos, e a intersecção de todos dá o valor. Um saldo mal lido é assinalado e não invalida os outros.
- **Contagem de movimentos:** «Results 1 - 354 of 354» é usado para confirmar que não falta nenhuma linha.
- **Conta no PDF:** a conta é lida de «Account Number : 3368» e o NIB do IBAN moçambicano (MZ + 21 algarismos).
- **OCR (PDF digitalizado ou imagem):**
  - a página é tratada como **um bloco único** (PSM 6), com os espaços preservados e as páginas a cerca de 300 dpi;
  - as confusões típicas em números são corrigidas (`]`, `|` e `l` → 1, `O` → 0);
  - o texto nunca vai para colunas de valores.
  - Medido com o extracto Vista convertido em imagem (3 páginas, 113 movimentos):

    | | Movimentos lidos |
    |---|---|
    | Antes | 0 |
    | Agora | **113, todos com data, valor e sinal certos** |

- **Melhor prática:** sempre que o banco permitir, exportar em Excel/CSV. Se for PDF, imprimir em **paisagem** ou com **«Ajustar à página»**, para nenhuma coluna ficar cortada.

## Conta bancária: designação ligada ao nº

A conta escolhe-se pela **designação** do cadastro (`tblContas.Designacao_Conta`, ex. «BCI - Tesouraria») e o **nº fica ligado a ela**:

- A lista mostra a designação e o nº (`BCI - Tesouraria · Nº … · MZN`). Já não repete o banco quando a designação o tem.
- Com uma conta escolhida, o campo «Nº da conta» é preenchido e fica **só de leitura**. Só com «Todas as contas» se pode escrever um nº para filtrar.
- O nº vem de `tblContas.Numero_Conta`. Se a consulta não o trouxer, usa o nº mais frequente nos despachos com a mesma designação («Nome do Banco» → «Nr de Conta»), e o ecrã avisa.
- Um pagamento é da conta pelo `ID_Conta`, **pela mesma designação** ou pelo mesmo nº.
- **Nº repetido no cadastro** (hoje: «ABSA - SIR Atrelados» e «Moza Banco - Financiamento» têm o mesmo nº): o ecrã avisa e os pagamentos passam a ser ligados pela designação, para não misturar as duas contas. Corrija o nº em `tblContas`.

## Recibos: Tipo · Ano · Nº

Na `tbl_recebimentos` (folha RECEBIMENTOS) o recibo está em **«Recibo»** (`RC-6/2026`) e separado em **«Tipo Doc Recibo»** (`RC`), **«Ano Recibo»** (`2026`) e **«Nr Recibo»** (`6`). A conciliação dos créditos usa estas colunas:

| Regra | Porquê |
|---|---|
| As colunas separadas têm prioridade; o texto «Recibo» só é usado quando faltam. Se disserem coisas diferentes, o ecrã lista o recibo a corrigir. | O texto pode ter erros de digitação («NC- 4/2026»). |
| `RC-6/2026` (Tesouraria: nº antes do ano) e `RE 2026/6` (PRIMAVERA: ano antes do nº) são lidos para o mesmo Tipo · Ano · Nº. RC e RE são o mesmo documento. | Antes, `RC-6/2026` seria lido ao contrário (série 6, nº 2026). |
| A chave do recibo leva sempre a **Empresa**: Empresa · RC/RE · Ano · Nº. | A numeração recomeça em cada empresa: o RC-6/2026 da Metrobus não é o RE 2026/6 da SIR. |
| As linhas do mesmo recibo, com a mesma data de recebimento e a mesma conta, são **somadas** num só crédito. Com datas ou contas diferentes ficam em partes separadas. | Um recibo liquida várias facturas e ocupa uma linha por factura. |
| Entram só os recibos (RC/RE) com «Data de Recebimento», da conta escolhida (`ID_Conta` ou «Conta») e no período. Ficam de fora as notas de crédito (NC), as canceladas e o numerário entregue em mão. «Dinheiro - Depósito» entra. | Só o dinheiro que passou pelo banco pode estar no extracto. |
| **Tesouraria e PRIMAVERA juntos, sem duplicar:** com o mesmo valor nas duas, conta o registo da Tesouraria (data de recebimento e conta). Com valores diferentes, entram os dois, com a nota «verificar». Ligado num lado, sai dos dois. | O mesmo recibo nunca é ligado a dois créditos. |
| O recibo no descritivo do banco («RC 147/2026», «RE 2026/147», «Recibo nº 147») soma pontos. Os telefones e NIB das transferências («Transf.Rec. 0849906106») não contam. | Reforça a sugestão quando o banco mostra o recibo. |

A `tbl_recebimentos` e a `tblContas` chegam ao site pelo `base.consultar` do TES_BASE_MAE, que as lê do livro sem as alterar. **Actualize o Office Script `TesourariaBaseMae` no Excel com a versão deste repositório.** Sem a `tbl_recebimentos`, a conciliação usa só os recibos do PRIMAVERA e o ecrã indica-o.

Medido com a base de 11/12/2026, nos créditos já importados das contas BCI, ABSA e Vista Bank:

| | Antes | Agora |
|---|---|---|
| Créditos ligados automaticamente a recibos | 9 | **30** |
| Pares 1:1 crédito ↔ recibo (automáticos + sugestões) | 44 | **62** |

Os recibos do PRIMAVERA já não entram em todas as contas: os que têm `Conta_Bancaria` só entram na sua conta.

## Conciliar todas as contas de uma vez

Escolha **«Todas as contas»** e clique em **«Usar movimentos já gravados na base mãe»**. São carregados os movimentos por conciliar de todas as contas.

- **Cada conta é conciliada só com os seus documentos.** Cada movimento pertence à conta do seu `ID_Conta` (ou do nº e banco, nos movimentos antigos). Só é emparelhado com os pagamentos e recibos dessa conta, pelas mesmas regras de uma só conta. Um débito de 7 000 MT na ABSA nunca é ligado a um pagamento de 7 000 MT do BCI.
- Um documento **sem conta registada** pode ser candidato em mais de uma conta, mas só é ligado uma vez.
- Os resultados aparecem num só ecrã. Cada linha mostra a conta por baixo da data, e o relatório CSV/Excel ganha a coluna «Conta».
- «Associar…» só oferece os documentos da conta do movimento.
- «Gravar conciliação» grava cada ligação com o nº da conta do seu movimento.
- **Movimentos sem conta no cadastro** ficam por conciliar, e o ecrã indica quantos são.
- Um extracto lido de ficheiro continua a ser de uma só conta: escolha-a (ou deixe que seja reconhecida pelo nº no ficheiro).


## Encargos bancários: não conciliáveis, agrupados

As comissões, o imposto de selo, o IRPC e os juros cobrados pelo banco não têm documento na Tesouraria. **Depois** do emparelhamento, os movimentos que ficaram sem correspondência e são encargos saem da lista «Banco sem correspondência» e vão para o separador **«Encargos bancários»**. Se a Tesouraria tiver registado o encargo como despesa (por exemplo os juros de um empréstimo), ele é conciliado normalmente e não entra aqui.

| Grupo | Tipos | Exemplos dos extractos |
|---|---|---|
| Comissões | TPA/POS · transferências · cheques · outras | «Comissão-Fecho TPA», «TSC-Fecho TPA», «Comissao de Transferencia MTR», «Despesa de transf. Local», «Comissão/Despesas de TEI», «Comunicações (SWIFT)», «Custos com emissão de livro de cheques», «Comissão Devolução Cheque» |
| Imposto de selo | sobre serviços · sobre crédito e juros | «Debito do imposto de selo», «DEB IS Cobrança de Imposto de Selo», «Imposto de Selo sobre Comissão», «Imp. Selo Crédito», «Imposto de Selo Abertura» |
| IRPC | sobre comissões · sobre imposto de selo | «IRPC COMISSAO», «IRPC IMPOSTO SELO» (ABSA) |
| Juros | juros e encargos de crédito | «Juros Devedores D/O», «Juros Mora», «Pag.Juros Crédito», «Regularização de Juros» |
| Devoluções de encargos | créditos que estornam um dos anteriores | «REG COMISSAO LIVRO DE CHEQUES», «DEV.Despesas de Expedien», «ANL-Comissão…» |

**Não são encargos:** «Fecho TPA» a crédito (liquidação das vendas POS), «Transferencia MTR Cust Debit with charges» e «Transf. Telegr. SWIFT» (transferências), «Devolução cheque» (cheque devolvido), «TRANSF REF», mensalidades e carregamentos de cartões pré-pagos.

- O separador mostra **um total por grupo e tipo**, e também por conta com «Todas as contas». Inclui o nº de movimentos, o valor e o período. «Ver movimentos» abre o detalhe.
- **«Não é encargo»** devolve o movimento a «Banco sem correspondência». A decisão mantém-se ao conciliar de novo.
- A percentagem conciliada conta só os movimentos que têm documento a conciliar. O cartão «Banco sem correspondência» indica à parte quantos encargos há e o seu valor.
- No relatório CSV/Excel, estes movimentos têm o estado «Encargo bancário (não conciliável)» e a coluna «Encargo» com o grupo e o tipo.

Nos 3 656 movimentos gravados das 7 contas, 1 480 dos que ficavam sem correspondência passam a encargos agrupados (−10,7 milhões MT; a maior parte são juros de crédito).


## Fechos TPA / VD

O separador apresenta candidatos de créditos com «Fecho», excluindo comissões, agrupados por conta e terminal. A soma de uma sequência de fechos deve corresponder exactamente ao total de uma VD/VDS importada em tbl_Faturas; a data final deve estar dentro da tolerância da VD. O utilizador confirma a empresa, terminal e período. Não há conciliação automática destes grupos nesta versão. Cada movimento fica ligado à mesma VD com apenas a sua parcela, sem duplicação do total. Desfazer um movimento de uma VD desfaz o grupo completo. Instale a versão correspondente do Office Script TesourariaBaseMae antes de gravar. Valide com os extractos reais antes de publicar.

## Salários: individuais, agrupados e por escalão

No separador **Salários** da Conciliação, os salários do RH (consulta `conciliacao_salarios`) são comparados com os débitos da empresa que estão por conciliar. Todas as propostas ficam por confirmar.

**Formas de pagamento reconhecidas**

| Forma | Quando é proposta |
|---|---|
| Unitário por beneficiário | Uma transferência por trabalhador, com o nome ou o NIB no descritivo e o mesmo valor |
| Unitário por valor / colectivo | N transferências de salário, no singular, para N salários do mesmo valor |
| **Lote — escalão(ões)** | Um débito em lote (BULK, massa, lote) ou com «salários» ou «escalão» no descritivo paga exactamente 1 a 3 blocos inteiros «mês × escalão» |
| **Aprovisionamento — escalão(ões)** | O mesmo, com um débito de aprovisionamento da conta salários |
| **Lote em vários débitos** | 2 ou 3 débitos salariais do mesmo dia somam exactamente um bloco |
| Bulk remanescente / parcial | O lote é igual a todos os salários restantes, ou a um único subconjunto deles |
| **Manual** | O utilizador escolhe os salários (um escalão inteiro ou salários soltos) e os débitos. Só grava quando os totais são iguais |

**Escalão.** O escalão vem da coluna do RH (`escalao` / `Escalão`; aceita «1», «1º», «1º Escalão», «Primeiro», «II»). Quando o descritivo do banco cita escalões ou meses (por exemplo «2º escalão Agosto, 1º escalão Outubro»), só são aceites combinações com esses escalões e meses. Se o RH não enviar o escalão, cada bloco é o mês inteiro.

**Vários meses.** «Juntar outros meses» carrega mais períodos da mesma empresa, para os lotes que pagam escalões de meses diferentes. Cada salário fica gravado com o seu período (`Periodo_RH`). O Office Script `banco.conciliar_salarios` aceita `periodo` por salário e continua a exigir que o total dos salários seja igual ao total dos débitos.

**Lançamentos da categoria Salário: só no separador Salários.** As despesas da Tesouraria com a categoria «Salário»/«Salários» (e os seus pagamentos na tblPagamentos) não entram na conciliação geral. Ficam de fora das sugestões, da conciliação automática e da lista «Tesouraria sem correspondência». O Office Script também o garante: `banco.conciliar` recusa-as com o código `SALARIO`.

**Comparação RH × lançamentos × extracto.** O separador Salários mostra três listas: os salários do RH (por escalão), os lançamentos de salário da empresa que estão por conciliar e os débitos do extracto. Por baixo, um quadro compara os três lados com:
- total e nº de itens de cada lado;
- totais por mês;
- indicadores ✓/✗ para RH × Extracto, Lançamentos × Extracto e RH × Lançamentos.

«Comparar», numa sugestão, mostra os itens dessa sugestão. O lançamento de salário com o mesmo valor é associado sozinho. Para gravar é preciso ter débitos do extracto escolhidos e pelo menos um dos outros lados, e cada lado escolhido tem de ser igual ao extracto. O `banco.conciliar_salarios` grava os salários do RH e/ou os lançamentos (`lancamentos`), com o valor do livro, repartidos pelos débitos e com o mesmo `ID_Grupo_Salarial`.

**Empresa das contas.** No cadastro normalizado, a empresa de uma conta vem de `ID_Empresa` → `tblEmpresas.Nome_Empresa`. Antes, sem a coluna «Empresa» na tblContas, o separador não encontrava nenhum débito da empresa.

### Empresa pagadora («Pago por»)

Os salários de uma empresa podem ser pagos pelas contas e lançamentos de outra empresa do grupo (por exemplo, salários
da Indigena ou da Metrobus pagos pela SIR). No separador Salários, «Pago por» escolhe a empresa cujas contas (débitos
do extracto) e lançamentos da categoria Salário entram na comparação; por omissão é a própria empresa do RH. O Office
Script recebe `empresa_pagadora`, valida os débitos contra as contas dessa empresa e regista «pago pela …» em Motivos;
`Empresa_RH` continua a ser a empresa dos salários.

### Histórico das conciliações salariais

No separador Salários, «Histórico de conciliações salariais» lê tbl_ConciliacaoBancaria e agrupa por
ID_Grupo_Salarial. Um lote aparece numa só linha (mês, método, nº de salários, débitos, total, «pago pela …») e abre
para mostrar código, nome, mês e valor de cada salário; um grupo com um só salário (pagamento individual) aparece
directamente com o nome. Filtros por empresa (segue a «Empresa RH») e ano. Os salários por justificar também se agrupam
por mês. Só leitura: não altera a base.

### Conciliação individual

Com salários seleccionados (por exemplo «Seleccionar este escalão»), «Conciliar individualmente» propõe para cada
salário um débito próprio do mesmo valor (transferência ou cheque; os lotes bulk ficam de fora), desde o 1.º dia do mês
do salário até 75 dias depois do fim desse mês. Preferência ao débito com o nome do colaborador no descritivo, depois o
mais antigo; os meses mais antigos escolhem primeiro e cada débito serve um só salário. Os débitos com outros do mesmo
valor na janela ficam assinalados para revisão. Cada par é gravado como um grupo próprio (método «Individual»).

### Estado por empresa e mês; individuais agrupados

- «Estado da conciliação salarial»: grelha empresa × mês comparando os salários finalizados no RH com os já conciliados
  (Tipo_Documento «salario», por ID_Documento). ✓ conciliado fica bloqueado (opção do mês desactivada e
  «Sincronizar» recusa); parcial mostra quantos faltam; clicar num mês por conciliar escolhe-o.
- No histórico, as conciliações individuais do mesmo mês/empresa/pagadora aparecem numa só linha («Pagamentos
  individuais», intervalo de datas e total); ao abrir, cada salário com a data, a conta e o valor do seu débito.

## Mapa da conciliação (conta × mês)

No topo da Conciliação Bancária, uma grelha por conta e mês (com escolha do ano) compara os movimentos gravados em
tbl_MovimentosBancarios com os já conciliados em tbl_ConciliacaoBancaria (por ID_Movimento): ✓ completo, parcial
(faltam N) ou nada conciliado (N movimentos), e a coluna «Por conciliar» por conta. Ao passar o rato, a natureza do que
está conciliado (despesas, pagamentos, recibos, salários, encargos…) e os débitos/créditos em falta; clicar escolhe a
conta e o mês para conciliar. Só leitura.

O mapa separa os movimentos pela natureza dos separadores: despesas e pagamentos, recebimentos, salários, fechos
TPA/VD (incluindo VD conciliadas) e encargos bancários. Conciliados: pelo Tipo_Documento gravado; por conciliar: pelas
mesmas regras do motor (encargoBancario, fechoTPA, pagamento em massa de salários). Os encargos bancários ficam
justificados pela natureza e fora do «por conciliar», como no resumo da conciliação. Selector «Natureza» no mapa.

### «Tesouraria sem correspondência» focada no período

Mostra as saídas cuja Data de Saída está dentro do período escolhido (a tolerância de dias continua a servir só para
emparelhar) e os recibos apenas quando há no extracto do período um crédito livre com o mesmo valor, mesmo que o recibo
tenha sido emitido noutro mês (os recibos são procurados até 60 dias antes/depois). Os restantes documentos continuam
disponíveis na associação manual. Os contadores do resumo e do separador seguem a mesma regra.

## Controlo: utilizador, fecho do mês e reconciliação de saldos

- **Utilizador**: o site pede o nome ou e-mail na primeira gravação (guardado no navegador, chip «Utilizador» no topo
  da Conciliação) e envia-o em todas as gravações (`utilizador`). Fica em tbl_ConciliacaoBancaria.Utilizador e no
  registo tbl_log. «Já conciliados na base» mostra quem e quando.
- **Desfazer** pede motivo; o Office Script regista em tbl_log (Tabela tbl_ConciliacaoBancaria, Operação «Desfazer
  conciliação», Chave = ID_Movimento, Valor Anterior = documentos que estavam ligados).
- **Fecho do mês** (`banco.fechar_periodo`, accao fechar | reabrir): só fecha uma conta×mês com todos os movimentos
  conciliados (os encargos bancários enviados em `justificados`); reabrir exige motivo. Fica em tbl_log (Tabela
  Fecho_Conciliacao, Chave «ID_Conta|AAAA-MM», Valor Novo Fechado/Reaberto). Com o mês fechado, banco.conciliar,
  banco.conciliar_salarios(_individuais) e banco.desfazer recusam (PERIODO_FECHADO). No mapa aparece 🔒.
- **Reconciliação de saldos** (painel do mês, ao clicar no mapa): saldo do extracto no fim do mês − saídas
  registadas não debitadas + débitos e encargos do banco sem registo − créditos sem registo = saldo reconciliado,
  comparado com o último Remanescente do tbl_SaldosMapa; diferença por explicar. «Imprimir / PDF» com espaço para
  assinaturas.
- base.consultar devolve também tbl_log, filtrado às entradas Fecho_Conciliacao e tbl_ConciliacaoBancaria.

## Investigação

- **🔍 em cada linha com movimento** abre a ficha lateral: movimento completo (descritivo, referência, saldo), estado
  actual, «Porque não há sugestão?», banco lado a lado com o documento mais próximo, **todas as alternativas** da
  mesma natureza (documentos do período e, numa janela de ±60 dias, de todas as contas e recibos do PRIMAVERA) com cada
  critério explicado — valor, data/tolerância, cheque, fornecedor/cliente, referências, conta, disponibilidade (já
  conciliado na base ou emparelhado com outro movimento) — e o histórico de conciliações com descritivo parecido.
  «Associar a este movimento» para documentos livres com o mesmo valor. Esc fecha.
- Em «Banco sem correspondência», cada movimento traz uma pista curta (sem documento parecido / mais próximo e o que
  falha). Só conta como candidato um documento plausível (valor até 20%, ou cheque, referência ou nome no descritivo).
- **Procurar** (no mapa): um valor (formatos 1 234,56 / 1.234,56, margem exacto/±1%/±5%), um nº inteiro (também cheque
  e referências) ou texto; mostra movimentos do extracto, documentos da Tesouraria e conciliações gravadas, com o
  estado (conciliado onde, quando e por quem / livre). «Abrir mês» concilia esse mês e abre a ficha do movimento.
