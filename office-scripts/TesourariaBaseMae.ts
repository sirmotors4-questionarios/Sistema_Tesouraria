/**
 * Office Script "TesourariaBaseMae": grava a base mãe de Facturação/Recebimentos no livro da Tesouraria.
 * Chamado pelo fluxo de escrita V9 quando `operacao` começa por "base." ou "banco." (parâmetro único: pedido = corpo JSON).
 *
 *  base.importar      — upsert validado de facturas ou recibos (+ liquidações) importados do PRIMAVERA, por chave
 *                       (ID_Documento / ID_Recibo). Linhas novas entram num só addRows; alteradas são reescritas por
 *                       blocos de linhas seguidas; as liquidações dos recibos importados são substituídas. Regista a
 *                       importação em tbl_Importacoes (upsert por ID_Importacao: repetir o mesmo lote não duplica).
 *  base.ligar_banco   — regista ligações recibo ↔ crédito do extracto em tbl_RecebimentosBanco (upsert por ID_Ligacao).
 *
 *  Bancos (a base mãe nunca tem movimentos nem conciliações duplicados):
 *  banco.importar_extrato — grava os movimentos de um extracto em tbl_MovimentosBancarios. Só ACRESCENTA: um movimento
 *                       cuja chave (ID_Movimento = BANCO|CONTA|data|cêntimos|ocorrência) já existe é ignorado, venha do
 *                       mesmo ficheiro, de outro formato (CSV/Excel/PDF) ou de um extracto de período sobreposto.
 *                       O ficheiro é registado em tbl_Extratos pelo SHA-256 (ID_Extrato): um ficheiro já importado por
 *                       completo é recusado. Extractos grandes chegam em lotes; o último traz final=true.
 *  banco.conciliar    — grava ligações movimento ↔ pagamento (tblPagamentos)/despesa/recibo em tbl_ConciliacaoBancaria. Um documento só pode estar
 *                       ligado a um movimento e um movimento só a um conjunto de documentos (cuja soma = valor do banco).
 *                       Repetir o mesmo pedido não duplica. Os recibos também ficam em tbl_RecebimentosBanco.
 *  banco.desfazer     — remove a conciliação dos movimentos indicados (para corrigir uma ligação errada).
 *  base.consultar     — devolve as tabelas da base mãe (colunas + linhas em matriz, compacto) para o site, e também, do
 *                       livro, a tblPagamentos (nº do cheque), a tblContas (nº de cada conta) e a tbl_recebimentos
 *                       (recibos da Tesouraria). Tabelas da base mãe ainda não criadas vêm vazias.
 *                       Só leitura: não cria nem altera nada.
 *
 *  base.despacho     — despachos agrupados (tbl_Despachos + tbl_DespachoLinhas) e o seu ciclo, campo «accao»:
 *                       guardar (Em preparação: cria/actualiza o despacho e as despesas agrupadas; o nº DES-AAAA-NNNN é
 *                       atribuído aqui), enviar (→ Por Aprovar), devolver (→ Em preparação), aprovar (as não aprovadas são
 *                       retiradas e voltam a Pendente), desembolsar (meio, conta, nº do cheque / código da transferência),
 *                       saida (data da saída bancária → Pago; todas pagas → Finalizado) e anular.
 *                       Escreve na tabela Lançamentos só os valores dos campos do despacho que já existem (Nr de Despacho,
 *                       Data de Despacho, Estado do Despacho, Status, F. de Pagamento, Ref. Pagamento, Nome do Banco,
 *                       Nr de Conta, ID_Conta, Data de Saída) e regista cada saída na tblPagamentos (ID_Pagamento DSP|…):
 *                       «Registado» no desembolso, «Confirmado» com a Data_Pagamento na saída bancária.
 *  base.configurar   — grava definições do site na tblConfiguracoes (só chaves «Cor_Empresa:<empresa>» = #rrggbb).
 *  base.importar_mapa — histórico do Mapa de Despachos (folha Excel diária). Por lotes; repetir um lote não duplica:
 *                       novas: despesas que não existiam → novas linhas em Lançamentos (Status Pago), cada uma com o seu
 *                              Nr e um Nr de Despacho DES-AAAA-NNNN atribuídos aqui; ignoradas se a Referencia_Externa
 *                              (ID da linha do mapa) ou o ID_Despesa já existirem;
 *                       actualizar: despesas que já existiam → só se preenchem os campos VAZIOS (Nr de Despacho «(novo)»
 *                              recebe um nº, Data de Despacho, Nome do Banco, Nr de Conta, ID_Conta); nada é substituído;
 *                       pagamentos: tblPagamentos das despesas novas (só acrescenta IDs que não existem);
 *                       historico: tbl_MapaDespachos (cada linha do mapa e a despesa a que ficou ligada);
 *                       saldos: tbl_SaldosMapa (saldo inicial, saídas e remanescente por conta e dia).
 *  base.registar_saida — Pagamentos e Saídas: regista (ou corrige) a saída bancária de despesas despachadas: data, meio,
 *                       referência e conta. Lançamentos: Data de Saída, Status Pago, F. de Pagamento, Ref. Pagamento, conta
 *                       e Estado do Despacho Finalizado (se tiver nº). tblPagamentos: actualiza o pagamento da despesa (um
 *                       só, não anulado) ou cria «SAI|<ID_Despesa>»; nunca duplica. Despesas de despachos agrupados ainda
 *                       por pagar são recusadas (usar o despacho); as já pagas têm a linha do despacho corrigida.
 *  base.regularizar — Conformidade: corrige registos fora do ciclo, um tipo de cada vez (campo «accao»), sempre a
 *                       partir do estado actual em Lançamentos (recusa o que já não está na situação descrita):
 *                       despacho_pendente (Pendente com nº num despacho agrupado aprovado → Aguardando Saída / Aprovado),
 *                       atribuir_numero (Aguardando Saída sem nº → nº DES novo), regularizar_pago (Pago sem despacho → nº DES
 *                       novo, Finalizado, com quem autorizou nas Obs), definir_pendente (sem estado, com valor, fornecedor e
 *                       empresa → Pendente) e corrigir_data (data com dia e mês trocados → a data invertida).
 *  base.despachos_historico — despachos agrupados do histórico do mapa (um por dia com 2+ despesas): tbl_Despachos
 *                       (Tipo «Agrupado (mapa)», nº DES-AAAA-NNNN atribuído aqui) e tbl_DespachoLinhas. Não altera
 *                       Lançamentos (cada despesa mantém o seu nº). Despachos já criados (ID_Despacho) são ignorados.
 *
 *  emprestimo.gravar — empréstimos (base.emprestimo): contrato, plano e pagamentos ligados — ver a função emprestimo().
 *  fundo.gravar     — fundos de maneio (Lançamentos «ID Fundo» / «Estado Fundo»; controlo em tbl_FundosCiclos e
 *                       tbl_FundosDocumentos): ver a função fundo().
 *
 * Cria as tabelas na primeira utilização (folhas BM_*). Valida tudo antes de escrever; não apaga facturas nem recibos.
 * Exclusão mútua: o Power Automate não permite limitar a simultaneidade de um fluxo com resposta HTTP síncrona, por isso
 * as operações que gravam reservam o livro (folha BM_Controlo, A2:C2). Se outra gravação estiver em curso devolvem
 * EM_USO sem gravar nada e o site repete passados alguns segundos. A reserva expira ao fim de 150 s (script interrompido).
 * Desempenho (limite de 120 s do Power Automate; cada leitura é uma ida ao servidor do Excel):
 *  - cada tabela é aberta uma vez por execução com 2 leituras (cabeçalho + endereço do corpo); só se lêem as colunas
 *    necessárias (a chave), nunca a tabela inteira de movimentos;
 *  - cada bloco novo é escrito de uma vez (formatos + valores + redimensionar a tabela), sem leituras;
 *  - base.consultar lê cada tabela numa só leitura.
 */
interface Resultado {
  sucesso: boolean; codigo: string; mensagem: string; operacao: string;
  novos: number; alterados: number; liquidacoes: number; ligacoes: number; erros: string[]; ms: number;
  duplicados: number; estado: string;
  nome_padronizado: string; // banco.importar_extrato: nome final do ficheiro (o fluxo usa-o para o guardar no SharePoint)
  tabelas_json: string;      // base.consultar: [{tabela, colunas, linhas}] em JSON (o Office Scripts não aceita
                             // matrizes de tipos mistos no valor devolvido)
}
interface TabelaLida { tabela: string; colunas: string[]; linhas: Valor[][]; }
type Valor = string | number | boolean;
type Registo = Record<string, unknown>;

const TABELAS: Record<string, { folha: string; chave: string; colunas: string[] }> = {
  tbl_Faturas: { folha: "BM_Faturas", chave: "ID_Documento", colunas: ["ID_Documento", "Empresa", "Tipo_Documento", "Serie", "Numero", "Documento", "Data", "Data_Vencimento", "Codigo_Cliente", "Cliente", "NUIT", "Moeda", "Total", "Estado", "Hash", "ID_Importacao", "Data_Importacao",
    "Total_Mercadoria", "Total_IVA", "Total_Desconto", "Total_Outros", "Impostos", "Sinal", "Tipo_Nome"] },
  tbl_Recibos: { folha: "BM_Recibos", chave: "ID_Recibo", colunas: ["ID_Recibo", "Empresa", "Tipo_Documento", "Serie", "Numero", "Documento", "Data", "Codigo_Cliente", "Cliente", "Valor", "Modo_Pagamento", "Referencia", "Conta_Bancaria", "Estado", "Liquidacoes", "Hash", "ID_Importacao", "Data_Importacao",
    "Valor_Desconto", "Filial", "Moeda", "Motivo", "Estorno", "Tipo_Nome"] },
  tbl_Liquidacoes: { folha: "BM_Liquidacoes", chave: "ID_Liquidacao", colunas: ["ID_Liquidacao", "ID_Recibo", "ID_Documento", "Documento_Liquidado", "Valor", "ID_Importacao"] },
  tbl_Importacoes: { folha: "BM_Importacoes", chave: "ID_Importacao", colunas: ["ID_Importacao", "Tipo", "Empresa", "Ficheiro", "Hash_Ficheiro", "Utilizador", "Data", "Linhas_Ficheiro", "Novos", "Alterados", "Iguais", "Rejeitados", "Id_Pedido"] },
  tbl_RecebimentosBanco: { folha: "BM_RecebimentosBanco", chave: "ID_Ligacao", colunas: ["ID_Ligacao", "ID_Recibo", "Data_Banco", "Valor", "Descritivo_Banco", "Conta", "Utilizador", "Data"] },
  tbl_Extratos: { folha: "BM_Extratos", chave: "ID_Extrato", colunas: ["ID_Extrato", "Nome_Original", "Nome_Padronizado", "Banco", "ID_Conta", "Conta", "Formato", "De", "Ate", "Movimentos_Ficheiro", "Novos", "Ja_Existentes", "Saldo_Inicial", "Saldo_Final", "Estado", "Utilizador", "Data_Importacao", "Id_Pedido"] },
  tbl_MovimentosBancarios: { folha: "BM_Movimentos", chave: "ID_Movimento", colunas: ["ID_Movimento", "ID_Conta", "Banco", "Conta", "Data_Movimento", "Data_Valor", "Referencia", "Descricao", "Debito", "Credito", "Valor", "Saldo", "ID_Extrato", "Data_Importacao"] },
  tbl_Despachos: { folha: "BM_Despachos", chave: "ID_Despacho", colunas: ["ID_Despacho", "Nr_Despacho", "Tipo", "Estado", "Data_Despacho", "Descricao", "Total", "Total_Aprovado", "N_Linhas", "Empresas",
    "Data_Criacao", "Data_Envio", "Data_Aprovacao", "Aprovado_Por", "Data_Finalizacao", "Utilizador", "Observacoes", "Data_Actualizacao"] },
  tbl_DespachoLinhas: { folha: "BM_DespachoLinhas", chave: "ID_Linha", colunas: ["ID_Linha", "ID_Despacho", "Nr_Despacho", "ID_Despesa", "Nr", "Requisicao", "Empresa", "Fornecedor", "Tipo_Custo", "Valor", "Ordem",
    "Estado_Linha", "Motivo", "ID_Conta", "Conta", "Banco", "Nr_Conta", "Meio_Pagamento", "Referencia", "Data_Desembolso", "Data_Saida", "ID_Pagamento", "Data_Actualizacao"] },
  tbl_MapaDespachos: { folha: "BM_MapaDespachos", chave: "ID_Mapa", colunas: ["ID_Mapa", "Linha", "Data", "Fornecedor", "Descricao", "Valor", "Conta_Mapa", "ID_Conta", "Situacao",
    "ID_Despesa", "Nr_Despacho", "Data_Saida", "Origem_Saida", "ID_Movimento", "Notas", "Data_Importacao"] },
  tbl_Orcamento: { folha: "BM_Orcamento", chave: "ID_Orcamento", colunas: ["ID_Orcamento", "Empresa", "Ano", "Mes", "Seccao", "Rubrica", "Linha", "Valor", "Valor_Sugerido", "Metodo", "Motivo",
    "Versao", "Estado", "Utilizador", "Data_Actualizacao"] },
  // Fundos de maneio (como no formulário Despachos → Fundo): o fundo vive em Lançamentos («ID Fundo» FND-<Gestor>-NNNN e
  // «Estado Fundo» Aberto/Fechado). Estas tabelas guardam só o controlo do Sistema Central: prestação de contas,
  // verificação, override de reposição (tbl_FundosCiclos) e a validação do documento de cada despesa (tbl_FundosDocumentos).
  tbl_FundosCiclos: { folha: "BM_FundosCiclos", chave: "ID_Fundo", colunas: ["ID_Fundo", "ID_Despesa_Entrega", "Empresa", "Gestor", "Valor_Atribuido", "Data_Entrega",
    "Data_Prestacao_Contas", "Data_Verificacao", "Verificado_Por", "Valor_Minimo", "Override_Reposicao", "Motivo_Override_Reposicao", "Autorizado_Por",
    "Nr_Requisicao_Reposicao", "Data_Fecho", "Fechado_Por", "Observacoes", "Utilizador", "Data_Actualizacao"] },
  tbl_FundosDocumentos: { folha: "BM_FundosDocumentos", chave: "ID_Linha", colunas: ["ID_Linha", "ID_Fundo", "ID_Despesa", "Documento", "Documento_OK", "Observacao", "Utilizador", "Data_Actualizacao"] },
  // Empréstimos (formulário frm_emprestimos): contrato, plano de prestações e ligações de pagamento (extracto, despesa,
  // desconto no salário ou reconhecimento de prestações anteriores ao sistema).
  tbl_Emprestimos: { folha: "BM_Emprestimos", chave: "ID_Emprestimo", colunas: ["ID_Emprestimo", "Estado", "Tipo", "Sentido", "Empresa", "Banco", "Contraparte", "Codigo_RH", "ID_Conta",
    "Referencia_Contrato", "Capital", "Moeda", "Taxa_Juro", "Tipo_Taxa", "Base_Dias", "Imposto_Selo_Pct", "Metodo", "Periodicidade", "Data_Contratacao", "Primeiro_Pagamento",
    "Carencia_Meses", "Data_Vencimento", "N_Parcelas", "Limite", "Origem_Plano", "Observacoes", "Motivo_Anulacao", "Utilizador", "Data_Actualizacao"] },
  tbl_EmprestimoParcelas: { folha: "BM_EmprestimoParcelas", chave: "ID_Parcela", colunas: ["ID_Parcela", "ID_Emprestimo", "Nr_Parcela", "Tipo_Parcela", "Data_Vencimento", "Prestacao",
    "Capital", "Juros", "Imposto_Selo", "Saldo_Capital", "Origem", "Anulada", "Observacoes", "Utilizador", "Data_Actualizacao"] },
  tbl_EmprestimoPagamentos: { folha: "BM_EmprestimoPagamentos", chave: "ID_Ligacao", colunas: ["ID_Ligacao", "ID_Emprestimo", "ID_Parcela", "Componente", "Tipo_Origem", "ID_Origem",
    "Data", "Valor", "Descricao", "Utilizador", "Data_Registo"] },
  tbl_SaldosMapa: { folha: "BM_SaldosMapa", chave: "ID_Saldo", colunas: ["ID_Saldo", "Data", "Conta_Mapa", "ID_Conta", "Saldo_Inicial", "Saidas", "Remanescente", "Nota", "Linha", "Data_Importacao"] },
  tbl_ConciliacaoBancaria: { folha: "BM_Conciliacao", chave: "ID_Conciliacao", colunas: ["ID_Conciliacao", "ID_Movimento", "Tipo_Documento", "ID_Documento", "Documento", "Valor", "Data_Banco", "Valor_Banco", "Descritivo_Banco", "Conta", "Pontos", "Motivos", "Metodo", "Utilizador", "Data_Importacao", "ID_Grupo_Salarial", "Empresa_RH", "Periodo_RH", "Codigo_RH", "Valor_Salario_RH"] },
};
const TEXTO = ["ID_Documento", "ID_Recibo", "ID_Liquidacao", "ID_Importacao", "ID_Ligacao", "Empresa", "Tipo_Documento", "Serie", "Documento",
  "Codigo_Cliente", "Cliente", "NUIT", "Moeda", "Estado", "Hash", "Modo_Pagamento", "Referencia", "Conta_Bancaria", "Liquidacoes",
  "Documento_Liquidado", "Tipo", "Ficheiro", "Hash_Ficheiro", "Utilizador", "Descritivo_Banco", "Conta", "Id_Pedido",
  "ID_Extrato", "Nome_Original", "Nome_Padronizado", "Banco", "ID_Conta", "Formato", "ID_Movimento", "Descricao",
  "ID_Conciliacao", "Tipo_Documento", "Motivos", "Metodo", "ID_Grupo_Salarial", "Empresa_RH", "Periodo_RH", "Codigo_RH", "Filial", "Motivo", "Estorno", "Tipo_Nome",
  "ID_Despacho", "Nr_Despacho", "Descricao", "Empresas", "Aprovado_Por", "Observacoes", "ID_Linha", "ID_Despesa", "Nr", "Requisicao", "Fornecedor",
  "Tipo_Custo", "Estado_Linha", "Nr_Conta", "Meio_Pagamento", "ID_Pagamento", "Referencia_Transaccao", "Estado_Pagamento", "Chave",
  "ID_Mapa", "Conta_Mapa", "Situacao", "Origem_Saida", "Notas", "ID_Saldo", "Nota", "ID_Confirmador", "Comprovativo_URL", "ID_Responsavel",
  "ID_Orcamento", "Mes", "Seccao", "Rubrica", "Linha", "Versao",
  "ID_Fundo", "ID_Despesa_Entrega", "Gestor", "Verificado_Por", "Override_Reposicao", "Motivo_Override_Reposicao", "Autorizado_Por", "Nr_Requisicao_Reposicao",
  "Fechado_Por", "Documento_OK", "Observacao",
  "ID_Emprestimo", "Sentido", "Contraparte", "Referencia_Contrato", "Tipo_Taxa", "Periodicidade", "Origem_Plano", "Motivo_Anulacao", "ID_Parcela", "Tipo_Parcela", "Origem", "Anulada",
  "Componente", "Tipo_Origem", "ID_Origem"];
const DATAS = ["Data", "Data_Vencimento", "Data_Banco", "De", "Ate", "Data_Movimento", "Data_Valor",
  "Data_Despacho", "Data_Envio", "Data_Aprovacao", "Data_Finalizacao", "Data_Desembolso", "Data_Saida", "Data_Pagamento", "Data_Confirmacao",
  "Data_Entrega", "Data_Prestacao_Contas", "Data_Verificacao", "Data_Fecho", "Data_Contratacao", "Primeiro_Pagamento"];
const DATA_HORA = ["Data_Importacao", "Data_Criacao", "Data_Actualizacao", "Data_Registo"];
const NUMEROS = ["Numero", "Total", "Valor", "Linhas_Ficheiro", "Novos", "Alterados", "Iguais", "Rejeitados",
  "Movimentos_Ficheiro", "Ja_Existentes", "Saldo_Inicial", "Saldo_Final", "Debito", "Credito", "Saldo", "Valor_Banco", "Pontos",
  "Total_Mercadoria", "Total_IVA", "Total_Desconto", "Total_Outros", "Impostos", "Sinal", "Valor_Desconto", "Valor_Salario_RH",
  "Total_Aprovado", "N_Linhas", "Ordem", "Valor_Pagamento", "Linha", "Saidas", "Remanescente", "Ano", "Valor_Sugerido", "Valor_Minimo", "Valor_Atribuido", "Capital", "Taxa_Juro", "Base_Dias", "Imposto_Selo_Pct", "Carencia_Meses", "N_Parcelas", "Limite", "Nr_Parcela", "Prestacao", "Juros",
  "Imposto_Selo", "Saldo_Capital"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const digitos = (v: unknown) => texto(v).replace(/\D/g, "").replace(/^0+/, "");
const cent = (v: unknown) => Math.round(Number(v) * 100);
const LIMITE = 1500, LIMITE_MOV = 2500, RESERVA_MS = 150000;
const GRAVAM = ["base.importar", "base.ligar_banco", "banco.importar_extrato", "banco.conciliar", "banco.desfazer", "banco.conciliar_salarios", "base.despacho", "base.configurar", "base.importar_mapa", "base.despachos_historico", "base.registar_saida", "base.regularizar", "banco.fechar_periodo", "orcamento.gravar", "fundo.gravar", "emprestimo.gravar"];

function texto(v: unknown): string { return v === null || v === undefined ? "" : String(v).trim(); }
// "aaaa-mm-dd" (ou data-hora ISO) → número de série do Excel; outros valores ficam como vêm.
function serie(v: unknown, comHora: boolean): Valor {
  const t = texto(v);
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return typeof v === "number" ? v : t;
  const dias = Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 + 25569;
  return comHora && m[4] ? dias + (+m[4] * 60 + +m[5]) / 1440 : dias;
}
function celula(coluna: string, v: unknown): Valor {
  if (v === null || v === undefined || v === "") return "";
  if (DATAS.indexOf(coluna) >= 0) return serie(v, false);
  if (DATA_HORA.indexOf(coluna) >= 0) return serie(v, true);
  if (NUMEROS.indexOf(coluna) >= 0) { const n = Number(v); return isFinite(n) ? n : texto(v); }
  return texto(v);
}

function main(workbook: ExcelScript.Workbook, pedido: string): Resultado {
  const t0 = Date.now();
  ABERTAS.clear();
  const r: Resultado = { sucesso: false, codigo: "", mensagem: "", operacao: "", novos: 0, alterados: 0, liquidacoes: 0, ligacoes: 0, erros: [], ms: 0, duplicados: 0, estado: "", nome_padronizado: "", tabelas_json: "" };
  let reserva: ExcelScript.Range | null = null;
  const fim = (codigo: string, mensagem: string) => {
    if (reserva) { reserva.setValues([["", 0, ""]]); reserva = null; } // liberta o livro (escrita, sem leitura)
    r.codigo = codigo; r.mensagem = mensagem; r.ms = Date.now() - t0; return r;
  };

  // Diagnóstico da ligação no Power Automate: o parâmetro «pedido» tem de ser a expressão string(outputs('Pedido')).
  const DICA = " No fluxo TES_BASE_MAE, na acção «Executar script», o campo «pedido» deve ser a EXPRESSÃO (fx) string(outputs('Pedido')).";
  if (!texto(pedido)) return fim("PEDIDO_VAZIO", "O script recebeu o pedido vazio." + DICA);
  let p: Registo;
  try {
    let v: unknown = JSON.parse(pedido);
    if (typeof v === "string") v = JSON.parse(v); // pedido codificado duas vezes
    p = (v && typeof v === "object" ? v : {}) as Registo;
    // Aceita o corpo embrulhado (ex.: {"body": {...}} ou {"pedido": {...}})
    for (const k of ["body", "pedido", "Pedido"]) {
      const dentro = p[k];
      if (!texto(p.operacao) && dentro && typeof dentro === "object") p = dentro as Registo;
      else if (!texto(p.operacao) && typeof dentro === "string" && dentro.trim().charAt(0) === "{") p = JSON.parse(dentro) as Registo;
    }
  } catch { return fim("PEDIDO_INVALIDO", "O pedido não é JSON válido (recebido: «" + texto(pedido).slice(0, 60) + "»)." + DICA); }
  r.operacao = texto(p.operacao);
  // O fluxo TES_BASE_MAE só deixa passar «base.*» e «banco.*»: o orçamento e os fundos chegam como base.orcamento / base.fundo
  if (r.operacao === "base.orcamento") r.operacao = "orcamento.gravar";
  if (r.operacao === "base.fundo") r.operacao = "fundo.gravar";
  if (r.operacao === "base.emprestimo") r.operacao = "emprestimo.gravar";
  if (!r.operacao) return fim("PEDIDO_SEM_OPERACAO", "O pedido chegou sem «operacao» (recebido: «" + texto(pedido).slice(0, 80) + "»)." + DICA);
  // Período fechado: nenhuma conciliação nem anulação mexe em movimentos de uma conta/mês fechados (banco.fechar_periodo)
  if (["banco.conciliar", "banco.conciliar_salarios", "banco.conciliar_salarios_individuais", "banco.desfazer"].indexOf(r.operacao) >= 0) {
    const ids: string[] = [];
    ((p.ligacoes ?? []) as Registo[]).forEach((l) => ids.push(texto(l.ID_Movimento)));
    ((p.movimentos ?? []) as unknown[]).forEach((m) => ids.push(texto(m)));
    ((p.grupos ?? []) as Registo[]).forEach((g) => ((g.movimentos ?? []) as unknown[]).forEach((m) => ids.push(texto(m))));
    const bloq = movimentosEmPeriodoFechado(workbook, ids);
    if (bloq.length) return fim("PERIODO_FECHADO", "O período " + bloq.join(", ") + " está fechado. Reabra-o (com motivo) antes de conciliar ou desfazer.");
  }

  // Várias conciliações salariais individuais num só pedido (cada uma é um banco.conciliar_salarios completo, com as
  // mesmas validações e a sua própria reserva do livro). Pára no primeiro erro; repetir é seguro (idempotente por grupo).
  if (r.operacao === "banco.conciliar_salarios_individuais") {
    const gs = (Array.isArray(p.grupos) ? p.grupos : []) as Registo[];
    if (!gs.length || gs.length > 25) return fim("VALIDACAO", "Indique entre 1 e 25 grupos individuais.");
    const feitos: string[] = [];
    for (let i = 0; i < gs.length; i++) {
      const g = gs[i];
      const sub: Registo = { ...g, operacao: "banco.conciliar_salarios", id_pedido: texto(p.id_pedido) + "-" + texto(g.id_grupo), empresa: p.empresa, empresa_pagadora: p.empresa_pagadora, metodo: texto(g.metodo) || texto(p.metodo) || "Individual" };
      const rs = main(workbook, JSON.stringify(sub));
      if (!rs.sucesso) { r.ligacoes = feitos.length; r.erros = feitos; return fim(rs.codigo, "Gravadas " + feitos.length + " de " + gs.length + ". Falhou o grupo " + texto(g.id_grupo) + ": " + rs.mensagem); }
      feitos.push(texto(g.id_grupo)); r.novos += rs.novos;
    }
    r.sucesso = true; r.ligacoes = feitos.length; r.erros = [];
    return fim("OK", feitos.length + " conciliação(ões) salarial(is) individual(is) gravada(s).");
  }
  if (GRAVAM.indexOf(r.operacao) >= 0) {
    const idPedido = texto(p.id_pedido) || String(t0) + "-" + String(Math.random()).slice(2, 8);
    const ocupado = reservar(workbook, idPedido, r.operacao);
    if (typeof ocupado === "string") return fim("EM_USO", ocupado);
    reserva = ocupado;
  }

  if (r.operacao === "base.importar") {
    const tipo = texto(p.tipo);
    if (tipo !== "faturas" && tipo !== "recibos") return fim("TIPO_INVALIDO", "tipo deve ser faturas ou recibos.");
    const nome = tipo === "faturas" ? "tbl_Faturas" : "tbl_Recibos";
    const linhas = p.linhas as Registo[], liquidacoes = (p.liquidacoes ?? []) as Registo[], imp = (p.importacao ?? {}) as Registo;
    if (!Array.isArray(linhas) || !Array.isArray(liquidacoes)) return fim("PEDIDO_INVALIDO", "linhas/liquidacoes têm de ser listas.");
    if (linhas.length > LIMITE || liquidacoes.length > LIMITE * 3) return fim("LOTE_GRANDE", "Máximo " + LIMITE + " registos por chamada.");
    if (!texto(imp.ID_Importacao)) return fim("PEDIDO_INVALIDO", "importacao.ID_Importacao em falta.");
    // Validação antes de qualquer escrita
    const def = TABELAS[nome], vistos = new Set<string>();
    linhas.forEach((l, i) => {
      const k = texto(l?.[def.chave]);
      if (!k) r.erros.push("linha " + (i + 1) + ": " + def.chave + " em falta");
      else if (vistos.has(k)) r.erros.push("chave repetida no pedido: " + k);
      vistos.add(k);
      for (const c of Object.keys(l ?? {})) if (def.colunas.indexOf(c) < 0) r.erros.push("coluna desconhecida: " + c);
      const valor = Number(l?.[tipo === "faturas" ? "Total" : "Valor"]);
      if (!isFinite(valor) || valor < 0) r.erros.push("linha " + (i + 1) + ": valor inválido");
    });
    for (const q of liquidacoes) {
      if (!texto(q?.ID_Recibo) || !texto(q?.ID_Documento) || !isFinite(Number(q?.Valor))) r.erros.push("liquidação inválida: " + JSON.stringify(q).slice(0, 80));
      else if (!vistos.has(texto(q.ID_Recibo))) r.erros.push("liquidação de recibo fora do pedido: " + texto(q.ID_Recibo));
    }
    if (r.erros.length) return fim("VALIDACAO", r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : ""));

    const res = upsert(workbook, nome, linhas);
    if (res.erro) return fim("ESTRUTURA", res.erro);
    r.novos = res.novos; r.alterados = res.alterados;
    if (tipo === "recibos") {
      const t = abrir(workbook, "tbl_Liquidacoes", true);
      if (typeof t === "string" || !t) return fim("ESTRUTURA", String(t));
      // Substitui as liquidações dos recibos deste pedido (o recibo no PRIMAVERA pode ter sido corrigido)
      apagar(t, coluna(t, "ID_Recibo").map((k, i) => (vistos.has(k) ? i : -1)).filter(i => i >= 0));
      acrescentar(t, liquidacoes);
      r.liquidacoes = liquidacoes.length;
    }
    const regImp: Registo = { ...imp, Tipo: tipo, Data: imp.Data ?? new Date().toISOString(), Id_Pedido: texto(p.id_pedido) };
    for (const c of Object.keys(regImp)) if (TABELAS.tbl_Importacoes.colunas.indexOf(c) < 0) delete regImp[c];
    const ri = upsert(workbook, "tbl_Importacoes", [regImp]);
    if (ri.erro) return fim("ESTRUTURA", ri.erro);
    r.sucesso = true;
    return fim("OK", r.novos + " novo(s), " + r.alterados + " alterado(s)" + (tipo === "recibos" ? ", " + r.liquidacoes + " liquidação(ões)" : "") + ".");
  }

  if (r.operacao === "base.ligar_banco") {
    const ligacoes = p.ligacoes as Registo[];
    if (!Array.isArray(ligacoes) || !ligacoes.length || ligacoes.length > LIMITE) return fim("PEDIDO_INVALIDO", "ligacoes deve ser uma lista (1 a " + LIMITE + ").");
    for (const l of ligacoes) {
      if (!texto(l?.ID_Ligacao) || !texto(l?.ID_Recibo) || !isFinite(Number(l?.Valor))) r.erros.push("ligação inválida: " + JSON.stringify(l).slice(0, 80));
      for (const c of Object.keys(l ?? {})) if (TABELAS.tbl_RecebimentosBanco.colunas.indexOf(c) < 0) r.erros.push("coluna desconhecida: " + c);
    }
    if (r.erros.length) return fim("VALIDACAO", r.erros.slice(0, 5).join("; "));
    const res = upsert(workbook, "tbl_RecebimentosBanco", ligacoes);
    if (res.erro) return fim("ESTRUTURA", res.erro);
    r.ligacoes = res.novos + res.alterados; r.novos = res.novos; r.alterados = res.alterados;
    r.sucesso = true;
    return fim("OK", r.ligacoes + " ligação(ões) gravada(s).");
  }
  if (r.operacao === "base.consultar") {
    // Tabelas do livro que o script só lê (nunca cria nem altera), para a conciliação: pagamentos com o nº do cheque,
    // contas com o nº ligado à designação, recebimentos da Tesouraria (Tipo Doc Recibo · Ano Recibo · Nr Recibo) e
    // configurações (cores das empresas nos despachos).
    const EXTERNAS = ["tblPagamentos", "tblContas", "tbl_recebimentos", "tblConfiguracoes", "tbl_log"];
    const pedidas = Array.isArray(p.tabelas) && (p.tabelas as unknown[]).length ? (p.tabelas as unknown[]).map((x) => texto(x)) : Object.keys(TABELAS).concat(EXTERNAS);
    const tabelas: TabelaLida[] = [];
    for (const nome of pedidas) {
      const externa = EXTERNAS.indexOf(nome) >= 0;
      if (!TABELAS[nome] && !externa) return fim("PEDIDO_INVALIDO", "Tabela desconhecida: " + nome);
      const t = workbook.getTable(nome);
      if (!t) { if (!externa) tabelas.push({ tabela: nome, colunas: TABELAS[nome].colunas.slice(), linhas: [] }); continue; }
      const tudo = lerTabelaInteira(t); // cabeçalho + corpo numa só leitura por tabela
      const colunas = tudo[0].map((v) => String(v));
      let linhas = tudo.slice(1).filter((l) => l.some((v) => texto(v) !== ""));
      // Do registo (tbl_log) só interessam ao site os fechos e as anulações de conciliações
      if (nome === "tbl_log") { const j = colunas.indexOf("Tabela"); linhas = j < 0 ? [] : linhas.filter((l) => LOG_TABELAS.indexOf(texto(l[j])) >= 0); }
      tabelas.push({ tabela: nome, colunas, linhas });
      r.novos += linhas.length;
    }
    r.tabelas_json = JSON.stringify(tabelas);
    r.sucesso = true;
    return fim("OK", tabelas.length + " tabela(s), " + r.novos + " linha(s).");
  }

  if (r.operacao === "banco.importar_extrato") {
    const ext = (p.extrato ?? {}) as Registo, movs = p.movimentos as Registo[], final = p.final === true;
    const agora = new Date().toISOString();
    const idExt = texto(ext.ID_Extrato).toLowerCase(), conta = digitos(ext.Conta);
    if (!/^[0-9a-f]{64}$/.test(idExt)) return fim("PEDIDO_INVALIDO", "extrato.ID_Extrato tem de ser o SHA-256 do ficheiro.");
    if (!conta) return fim("PEDIDO_INVALIDO", "extrato.Conta em falta.");
    if (!texto(ext.Nome_Padronizado)) return fim("PEDIDO_INVALIDO", "extrato.Nome_Padronizado em falta.");
    if (!Array.isArray(movs) || movs.length > LIMITE_MOV) return fim("PEDIDO_INVALIDO", "movimentos deve ser uma lista (máximo " + LIMITE_MOV + " por lote).");
    for (const c of Object.keys(ext)) if (TABELAS.tbl_Extratos.colunas.indexOf(c) < 0) r.erros.push("coluna desconhecida em extrato: " + c);
    const vistos = new Set<string>();
    movs.forEach((m, i) => {
      const k = texto(m?.ID_Movimento), onde = "movimento " + (i + 1) + ": ";
      if (!k) r.erros.push(onde + "ID_Movimento em falta");
      else if (vistos.has(k)) r.erros.push("movimento repetido no pedido: " + k);
      vistos.add(k);
      if (digitos(m?.Conta) !== conta) r.erros.push(onde + "conta " + texto(m?.Conta) + " diferente da conta do extracto");
      if (!ISO.test(texto(m?.Data_Movimento))) r.erros.push(onde + "data inválida");
      if (!isFinite(Number(m?.Valor)) || cent(m?.Valor) === 0) r.erros.push(onde + "valor inválido");
      for (const c of Object.keys(m ?? {})) if (TABELAS.tbl_MovimentosBancarios.colunas.indexOf(c) < 0) r.erros.push("coluna desconhecida: " + c);
    });
    if (r.erros.length) return fim("VALIDACAO", r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : ""));

    const te = abrir(workbook, "tbl_Extratos", true);
    if (typeof te === "string" || !te) return fim("ESTRUTURA", String(te));
    // tbl_Extratos é pequena: lê-se inteira numa leitura (registo anterior + nomes já usados)
    const regs = corpo(te), jId = te.cab.indexOf("ID_Extrato"), jNome = te.cab.indexOf("Nome_Padronizado");
    const iAnt = regs.findIndex((l) => texto(l[jId]).toLowerCase() === idExt);
    const anterior: Registo | null = iAnt < 0 ? null : objecto(te.cab, regs[iAnt]);
    if (anterior && ["Completo", "Sem movimentos novos"].indexOf(texto(anterior.Estado)) >= 0) {
      r.duplicados = movs.length; r.estado = texto(anterior.Estado);
      return fim("EXTRATO_JA_IMPORTADO", "Este ficheiro já foi importado (" + texto(anterior.Nome_Padronizado) + ", estado " + texto(anterior.Estado) + "). Nada foi gravado.");
    }
    // Nome único: outro ficheiro (conteúdo diferente) da mesma conta e período recebe _v2, _v3…
    let nome = anterior ? texto(anterior.Nome_Padronizado) : texto(ext.Nome_Padronizado);
    if (!anterior) {
      const usados = new Set(regs.map((l) => texto(l[jNome]).toLowerCase()));
      const ponto = nome.lastIndexOf("."), raiz = ponto > 0 ? nome.slice(0, ponto) : nome, extensao = ponto > 0 ? nome.slice(ponto) : "";
      for (let v = 2; usados.has(nome.toLowerCase()); v++) nome = raiz + "_v" + v + extensao;
    }
    r.nome_padronizado = nome;
    const tm = abrir(workbook, "tbl_MovimentosBancarios", true);
    if (typeof tm === "string" || !tm) return fim("ESTRUTURA", String(tm));
    const existentes = new Set(coluna(tm, "ID_Movimento")); // a única leitura grande: a coluna chave
    const novos = movs.filter((m) => !existentes.has(texto(m.ID_Movimento)))
      .map((m) => ({ ...m, ID_Extrato: idExt, Data_Importacao: texto(m.Data_Importacao) || agora }));
    acrescentar(tm, novos);
    r.novos = novos.length; r.duplicados = movs.length - novos.length;
    // Total de novos do extracto: acumulado dos lotes; no último lote confirma-se pela coluna ID_Extrato (1 leitura)
    const totalNovos = final ? coluna(tm, "ID_Extrato").filter((x) => x.toLowerCase() === idExt).length
      : (anterior ? Number(anterior.Novos) || 0 : 0) + r.novos;
    const noFicheiro = Number(ext.Movimentos_Ficheiro);
    r.estado = !final ? "Parcial" : totalNovos > 0 ? "Completo" : "Sem movimentos novos";
    const reg: Registo = { ...ext, ID_Extrato: idExt, Nome_Padronizado: nome, Novos: totalNovos, Estado: r.estado, Data_Importacao: texto(ext.Data_Importacao) || agora, Id_Pedido: texto(p.id_pedido),
      Ja_Existentes: final && isFinite(noFicheiro) ? Math.max(0, noFicheiro - totalNovos) : "" };
    for (const c of Object.keys(reg)) if (te.cab.indexOf(c) < 0) delete reg[c];
    if (iAnt >= 0) escreverLinhas(te, iAnt, [te.cab.map((c, j) => (Object.prototype.hasOwnProperty.call(reg, c) ? celula(c, reg[c]) : regs[iAnt][j]))]);
    else acrescentar(te, [reg]);
    r.sucesso = true;
    return fim("OK", r.novos + " movimento(s) novo(s), " + r.duplicados + " já existiam na base (ignorados)." + (final ? " Extracto registado: " + nome + "." : ""));
  }

  if (r.operacao === "banco.conciliar_salarios") {
    // Um grupo completo, gravado numa só tabela: salários do RH e/ou lançamentos da categoria Salário (pagamento ou
    // despesa) contra os débitos do banco. Cada lado escolhido tem de somar exactamente o total dos débitos.
    // Cada salário pode trazer o seu período («periodo»): um lote pode pagar escalões de meses diferentes.
    // Os valores RH são um snapshot confirmado pelo operador (o livro não tem acesso ao RH para os autenticar).
    const ss = (Array.isArray(p.salarios) ? p.salarios : []) as Registo[], ms = p.movimentos as unknown[];
    const ls = (Array.isArray(p.lancamentos) ? p.lancamentos : []) as Registo[];
    const empresa = texto(p.empresa), periodo = texto(p.periodo), grupo = texto(p.id_grupo), metodo = texto(p.metodo);
    // Empresa pagadora (opcional): os salários de uma empresa podem sair das contas de outra do grupo (ex.: Indigena paga pela SIR).
    const pagadora = texto(p.empresa_pagadora) || empresa;
    const PER = /^\d{4}-(0[1-9]|1[0-2])$/, perDe = (x: Registo) => texto(x.periodo) || periodo;
    if (!grupo || !empresa || !PER.test(periodo) || (!ss.length && !ls.length) || ss.length > LIMITE || ls.length > LIMITE || !Array.isArray(ms) || !ms.length || ms.length > LIMITE)
      return fim("VALIDACAO", "Grupo, empresa, período, movimentos e salários ou lançamentos são obrigatórios.");
    // Atenção: o Office Scripts compila para ES5; um for…of sobre Set/Map não itera (a soma ficava 0). Usar listas.
    const ids = new Set<string>(), movIds = new Set(ms.map(v=>texto(v))), movLista: string[] = Array.from(movIds);
    const norm = (v: unknown) => texto(v).normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase();
    let total = 0;
    for (const x of ss) {
      const id = texto(x.id_lancamento), v = cent(x.salario_liquido);
      if (!id || ids.has(id) || norm(x.empresa) !== norm(empresa) || norm(x.estado) !== "finalizado" || !Number.isSafeInteger(v) || v <= 0 || !texto(x.codigo) || !PER.test(perDe(x)))
        return fim("VALIDACAO", "Lançamento salarial inválido ou repetido.");
      ids.add(id); total += v;
    }
    // Lançamentos da Tesouraria (categoria Salário): o valor é o do livro, não o do pedido
    const lancChaves = new Set<string>();
    for (const l of ls) {
      const t = texto(l.Tipo_Documento), k = t + "|" + texto(l.ID_Documento);
      if ((t !== "pagamento" && t !== "despesa") || !texto(l.ID_Documento) || lancChaves.has(k)) return fim("VALIDACAO", "Lançamento de salário inválido ou repetido.");
      lancChaves.add(k);
    }
    let totalLanc = 0;
    const valorLanc = new Map<string, number>();
    if (ls.length) {
      const ds = despesasSalariais(workbook, ls.map((l) => ({ tipo: texto(l.Tipo_Documento), id: texto(l.ID_Documento) })));
      for (const k of Array.from(lancChaves)) {
        if (!ds.salariais.has(k)) return fim("VALIDACAO", "Só lançamentos da categoria Salário entram aqui: " + k.replace("|", " ") + ".");
        const v = ds.valor.get(k);
        if (v === undefined || v <= 0) return fim("VALIDACAO", "Valor do lançamento não encontrado: " + k.replace("|", " ") + ".");
        valorLanc.set(k, v); totalLanc += v;
      }
    }
    if (movIds.size !== ms.length || movIds.has("")) return fim("VALIDACAO", "Movimentos repetidos ou vazios.");
    const tm = abrir(workbook,"tbl_MovimentosBancarios",false), tc = abrir(workbook,"tbl_ConciliacaoBancaria",true);
    if (!tm || typeof tm === "string" || !tc || typeof tc === "string") return fim("ESTRUTURA","Movimentos ou conciliações indisponíveis.");
    const contas = workbook.getTable("tblContas");
    if (!contas) return fim("ESTRUTURA","Cadastro de contas indisponível.");
    // Empresa da conta: coluna Empresa/Nome_Empresa ou, no cadastro normalizado, ID_Empresa → tblEmpresas.Nome_Empresa
    const cv = contas.getRange().getValues(), ch = cv[0].map(v=>String(v)), ci = ch.indexOf("ID_Conta");
    const ce = ch.indexOf("Empresa") >= 0 ? ch.indexOf("Empresa") : ch.indexOf("Nome_Empresa"), cie = ch.indexOf("ID_Empresa");
    const nomeEmpresa = new Map<string,string>(), te = workbook.getTable("tblEmpresas");
    if (te) { const ev = te.getRange().getValues(), eh = ev[0].map(v=>String(v)), a = eh.indexOf("ID_Empresa"), b = eh.indexOf("Nome_Empresa"); if (a >= 0 && b >= 0) ev.slice(1).forEach(l=>nomeEmpresa.set(texto(l[a]), texto(l[b]))); }
    if (ci < 0 || (ce < 0 && (cie < 0 || !nomeEmpresa.size))) return fim("VALIDACAO","Cadastro de contas sem identificação da empresa.");
    const empresaDe = (l: (string|number|boolean)[]) => ce >= 0 && texto(l[ce]) ? texto(l[ce]) : nomeEmpresa.get(texto(l[cie])) ?? "";
    const contasEmpresa = new Set(cv.slice(1).filter(l=>norm(empresaDe(l))===norm(pagadora)).map(l=>texto(l[ci])));
    const banco = new Map<string,Registo>();
    corpo(tm).forEach(l=>{const m=objecto(tm.cab,l);if(movIds.has(texto(m.ID_Movimento)))banco.set(texto(m.ID_Movimento),m);});
    let soma=0;
    for(const id of movLista){
      const m=banco.get(id);
      if(!m || !contasEmpresa.has(texto(m.ID_Conta)) || !Number.isSafeInteger(cent(m.Valor)) || cent(m.Valor)>=0)
        return fim("VALIDACAO","Movimento inexistente, não debitado ou de conta que não é da "+pagadora+".");
      soma-=cent(m.Valor);
    }
    const mt=(c:number)=>(c/100).toFixed(2);
    if(ss.length && soma!==total)return fim("VALIDACAO","Total salarial "+mt(total)+" ("+ss.length+" salários) diferente do total dos débitos "+mt(soma)+" ("+movIds.size+" movimento(s)) no livro.");
    if(ls.length && soma!==totalLanc)return fim("VALIDACAO","Total dos lançamentos de salário "+mt(totalLanc)+" (valor no livro) diferente do total dos débitos "+mt(soma)+".");
    const existentes=corpo(tc).map(l=>objecto(tc.cab,l));
    const anteriores=existentes.filter(l=>texto(l.ID_Grupo_Salarial)===grupo);
    if(anteriores.length){
      const sal=anteriores.filter(l=>texto(l.Tipo_Documento)==="salario"), lan=anteriores.filter(l=>texto(l.Tipo_Documento)!=="salario");
      const am=new Set(anteriores.map(l=>texto(l.ID_Movimento))), ad=new Set(sal.map(l=>texto(l.ID_Documento)));
      const anterioresSalarios = new Map<string,number>();
      sal.forEach(l=>anterioresSalarios.set(texto(l.ID_Documento),(anterioresSalarios.get(texto(l.ID_Documento))??0)+cent(l.Valor)));
      const lanAnt=new Set(lan.map(l=>texto(l.Tipo_Documento)+"|"+texto(l.ID_Documento)));
      if(am.size===movIds.size&&ad.size===ids.size&&Array.from(movIds).every(id=>am.has(id))&&ss.every(x=>anterioresSalarios.get(texto(x.id_lancamento))===cent(x.salario_liquido))&&sal.every(l=>norm(l.Empresa_RH)===norm(empresa)&&ss.some(x=>texto(x.id_lancamento)===texto(l.ID_Documento)&&perDe(x)===texto(l.Periodo_RH)))&&lanAnt.size===lancChaves.size&&Array.from(lancChaves).every(k=>lanAnt.has(k))){
        r.sucesso=true; r.duplicados=anteriores.length; return fim("OK","Grupo salarial já gravado.");
      }
      return fim("CONFLITO","Identificador de grupo já utilizado com outros dados.");
    }
    if(existentes.some(l=>movIds.has(texto(l.ID_Movimento))||(texto(l.Tipo_Documento)==="salario"&&ids.has(texto(l.ID_Documento)))||lancChaves.has(texto(l.Tipo_Documento)+"|"+texto(l.ID_Documento))))
      return fim("CONFLITO","Movimento, salário ou lançamento já conciliado. Actualize a base.");
    // Repartição contabilística determinística em cêntimos (cada lado pelos débitos); não comprova a identidade individual.
    const novos: Registo[]=[], agora=new Date().toISOString(), util=texto(p.utilizador);
    const repartir = (itens: {doc:string; valor:number}[], linha: (m: Registo, mov: string, i: number, v: number, primeira: boolean) => Registo) => {
      let j=0, restante=itens.length?itens[0].valor:0; const usados=new Set<number>();
      for(const id of movLista){
        const m=banco.get(id) as Registo; let saldo=-cent(m.Valor);
        while(saldo>0 && j<itens.length){
          const v=Math.min(saldo,restante); novos.push(linha(m,id,j,v,!usados.has(j))); usados.add(j);
          saldo-=v; restante-=v; if(!restante){j++;restante=j<itens.length?itens[j].valor:0;}
        }
      }
    };
    const comum = (m: Registo, mov: string, v: number) => ({ID_Movimento:mov,Valor:v/100,Data_Banco:m.Data_Movimento,Valor_Banco:m.Valor,Descritivo_Banco:m.Descricao,Conta:m.Conta,Metodo:"salarial confirmado",ID_Grupo_Salarial:grupo,Empresa_RH:empresa,Utilizador:util,Data_Importacao:agora});
    if (ss.length) repartir(ss.map(x=>({doc:texto(x.id_lancamento),valor:cent(x.salario_liquido)})), (m,mov,i,v)=>{const x=ss[i],doc=texto(x.id_lancamento);
      return {...comum(m,mov,v),ID_Conciliacao:"salario|"+JSON.stringify([doc,mov]),Tipo_Documento:"salario",ID_Documento:doc,Documento:texto(x.codigo)+" · "+texto(x.nome),Motivos:metodo+(norm(pagadora)!==norm(empresa)?"; pago pela "+pagadora:"")+"; repartição contabilística, não prova individual",Periodo_RH:perDe(x),Codigo_RH:texto(x.codigo),Valor_Salario_RH:cent(x.salario_liquido)/100};});
    if (ls.length) { const lista=Array.from(lancChaves); repartir(lista.map(k=>({doc:k,valor:valorLanc.get(k) as number})), (m,mov,i,v,primeira)=>{const k=lista[i],l=ls.find(x=>texto(x.Tipo_Documento)+"|"+texto(x.ID_Documento)===k) as Registo;
      return {...comum(m,mov,v),ID_Conciliacao:primeira?k:k+"@"+mov,Tipo_Documento:texto(l.Tipo_Documento),ID_Documento:texto(l.ID_Documento),Documento:texto(l.Documento).slice(0,120),Motivos:metodo+(ss.length?"; lançamento de salário do grupo (o débito está também repartido pelos salários do RH)":"; lançamento de salário"),Periodo_RH:periodo};}); }
    acrescentar(tc,novos);r.sucesso=true;r.ligacoes=novos.length;r.novos=novos.length;
    return fim("OK","Grupo salarial gravado.");
  }


  if (r.operacao === "banco.conciliar") {
    const ligs = p.ligacoes as Registo[], agora = new Date().toISOString(), utilizador = texto(p.utilizador);
    if (!Array.isArray(ligs) || !ligs.length || ligs.length > LIMITE) return fim("PEDIDO_INVALIDO", "ligacoes deve ser uma lista (1 a " + LIMITE + ").");
    const porMov = new Map<string, Registo[]>(), docs = new Set<string>();
    ligs.forEach((l, i) => {
      const onde = "ligação " + (i + 1) + ": ", tipo = texto(l?.Tipo_Documento);
      if (!texto(l?.ID_Movimento)) r.erros.push(onde + "ID_Movimento em falta");
      if (tipo !== "pagamento" && tipo !== "despesa" && tipo !== "recibo" && tipo !== "vd") r.erros.push(onde + "Tipo_Documento deve ser pagamento, despesa, recibo ou vd");
      if (!texto(l?.ID_Documento)) r.erros.push(onde + "ID_Documento em falta");
      if (!isFinite(Number(l?.Valor)) || Number(l?.Valor) <= 0 || !isFinite(Number(l?.Valor_Banco))) r.erros.push(onde + "valores inválidos");
      for (const c of Object.keys(l ?? {})) if (TABELAS.tbl_ConciliacaoBancaria.colunas.indexOf(c) < 0) r.erros.push("coluna desconhecida: " + c);
      const d = tipo + "|" + texto(l?.ID_Documento) + (tipo === "vd" ? "@" + texto(l?.ID_Movimento) : "");
      if (docs.has(d)) r.erros.push("documento repetido no pedido: " + texto(l?.ID_Documento));
      docs.add(d);
      const k = texto(l?.ID_Movimento);
      porMov.set(k, (porMov.get(k) ?? []).concat([l]));
    });
    porMov.forEach((ls, k) => {
      const soma = ls.reduce((s, l) => s + cent(l.Valor), 0), banco = Math.abs(cent(ls[0].Valor_Banco));
      if (soma !== banco) r.erros.push("movimento " + k + ": a soma dos documentos (" + soma / 100 + ") difere do valor do banco (" + banco / 100 + ")");
    });
    if (r.erros.length) return fim("VALIDACAO", r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : ""));
    const docsDesp = ligs.filter((l) => texto(l.Tipo_Documento) === "pagamento" || texto(l.Tipo_Documento) === "despesa").map((l) => ({ tipo: texto(l.Tipo_Documento), id: texto(l.ID_Documento) }));
    if (docsDesp.length) {
      const ds = despesasSalariais(workbook, docsDesp);
      if (ds.salariais.size) return fim("SALARIO", ds.salariais.size + " lançamento(s) da categoria Salário (ex.: " + Array.from(ds.salariais)[0].replace("|", " ") + "): concilie-os no separador Salários.");
    }
    const tm = abrir(workbook, "tbl_MovimentosBancarios", false);
    if (typeof tm === "string") return fim("ESTRUTURA", tm);
    const naBase = new Set(tm ? coluna(tm, "ID_Movimento") : []);
    const faltam = Array.from(porMov.keys()).filter((k) => !naBase.has(k));
    if (faltam.length) return fim("MOVIMENTO_INEXISTENTE", faltam.length + " movimento(s) não estão na base mãe (ex.: " + faltam[0] + "). Grave primeiro o extracto.");
    const tc = abrir(workbook, "tbl_ConciliacaoBancaria", true);
    if (typeof tc === "string" || !tc) return fim("ESTRUTURA", String(tc));
    // VD: cada movimento recebe apenas a sua parcela; o conjunto inteiro é validado contra a venda real.
    const vdGrupos = new Map<string, Registo[]>();
    for (const l of ligs) if (texto(l.Tipo_Documento) === "vd") {
      const id = texto(l.ID_Documento);
      vdGrupos.set(id, (vdGrupos.get(id) ?? []).concat([l]));
    }
    if (vdGrupos.size) {
      const tf = abrir(workbook, "tbl_Faturas", false);
      if (typeof tf === "string" || !tf || !tm) return fim("ESTRUTURA", "VD ou movimentos não disponíveis.");
      const vendas = new Map<string, Registo>();
      corpo(tf).forEach(l => { const o = objecto(tf.cab,l); vendas.set(texto(o.ID_Documento),o); });
      const banco = new Map<string, Registo>();
      corpo(tm).forEach(l => { const o = objecto(tm.cab,l); banco.set(texto(o.ID_Movimento),o); });
      vdGrupos.forEach((ls,id) => {
        const v = vendas.get(id), soma = ls.reduce((n,l) => n + cent(l.Valor),0);
        if (!v || !/^VD(S)?$/i.test(texto(v.Tipo_Documento)) || /anulad|cancel|estornad/i.test(texto(v.Estado)) || cent(v.Total) !== soma)
          r.erros.push("VD inválida ou soma diferente do total: " + id);
        const contas = new Set<string>(), terminais = new Set<string>();
        for (const l of ls) {
          const m = banco.get(texto(l.ID_Movimento));
          const desc = texto(m?.Descricao).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
          if (!m || cent(m.Valor) <= 0 || cent(m.Valor) !== cent(l.Valor) || cent(m.Valor) !== cent(l.Valor_Banco) ||
            !/\bfecho\b/.test(desc) || /comis|\btsc\b|\birpc\b|selo|juros?|estorno|devolucao|regularizacao/.test(desc) ||
            porMov.get(texto(l.ID_Movimento))?.length !== 1) r.erros.push("Fecho inválido: " + texto(l.ID_Movimento));
          if (m) { contas.add(texto(m.ID_Conta) || texto(m.Banco) + "|" + texto(m.Conta)); terminais.add(desc.match(/(?:loc\.?|terminal|tpa)\s*[:#.-]?\s*(\d{4,})\b/)?.[1] || ""); }
        }
        if (contas.size !== 1 || terminais.size !== 1) r.erros.push("VD com fechos de contas ou terminais diferentes: " + id);
      });
      if (r.erros.length) return fim("VALIDACAO", r.erros.slice(0,5).join("; "));
    }
    const [ids, movCol] = colunas(tc, ["ID_Conciliacao", "ID_Movimento"]); // colunas vizinhas: uma leitura
    const docParaMov = new Map<string, string>(), movParaDocs = new Map<string, string[]>();
    ids.forEach((id, i) => { if (!id) return; docParaMov.set(id, movCol[i]); movParaDocs.set(movCol[i], (movParaDocs.get(movCol[i]) ?? []).concat([id])); });
    const [tiposExist, docsExist] = colunas(tc, ["Tipo_Documento", "ID_Documento"]);
    vdGrupos.forEach((ls,id) => {
      const atuais = movCol.filter((m,i) => tiposExist[i] === "vd" && docsExist[i] === id);
      const pedidos = ls.map(l => texto(l.ID_Movimento));
      if (atuais.length && (atuais.length !== pedidos.length || atuais.some(m => pedidos.indexOf(m) < 0))) r.erros.push("VD_JA_CONCILIADA: " + id);
    });
    const novos: Registo[] = [];
    porMov.forEach((ls, mov) => {
      const pedidos = ls.map((l) => texto(l.Tipo_Documento) + "|" + texto(l.ID_Documento) + (texto(l.Tipo_Documento) === "vd" ? "@" + mov : ""));
      for (const d of pedidos) {
        const outro = docParaMov.get(d);
        if (outro && outro !== mov) r.erros.push("DOCUMENTO_JA_CONCILIADO: " + d.replace("|", " ") + " já está ligado ao movimento " + outro);
      }
      const atuais = movParaDocs.get(mov) ?? [];
      if (atuais.length && (atuais.length !== pedidos.length || atuais.some((d) => pedidos.indexOf(d) < 0)))
        r.erros.push("MOVIMENTO_JA_CONCILIADO: " + mov + " já está conciliado com " + atuais.join(", ") + " (desfaça antes de alterar)");
      ls.forEach((l, j) => { if (!docParaMov.has(pedidos[j])) novos.push({ ...l, ID_Conciliacao: pedidos[j], Utilizador: texto(l.Utilizador) || utilizador, Data_Importacao: agora }); });
    });
    if (r.erros.length) return fim("CONFLITO", r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : ""));
    acrescentar(tc, novos);
    const recibos = novos.filter((l) => texto(l.Tipo_Documento) === "recibo").map((l) => ({ ID_Ligacao: texto(l.ID_Documento) + "@" + texto(l.ID_Movimento), ID_Recibo: texto(l.ID_Documento),
      Data_Banco: l.Data_Banco, Valor: l.Valor, Descritivo_Banco: l.Descritivo_Banco, Conta: l.Conta, Utilizador: texto(l.Utilizador) || utilizador, Data: agora.slice(0, 10) }));
    if (recibos.length) { const rr = upsert(workbook, "tbl_RecebimentosBanco", recibos); if (rr.erro) return fim("ESTRUTURA", rr.erro); }
    r.ligacoes = novos.length; r.novos = novos.length; r.duplicados = ligs.length - novos.length;
    r.sucesso = true;
    return fim("OK", novos.length + " ligação(ões) gravada(s)" + (r.duplicados ? ", " + r.duplicados + " já existiam" : "") + ".");
  }

  if (r.operacao === "banco.fechar_periodo") {
    const conta = texto(p.id_conta), periodo = texto(p.periodo), accao = texto(p.accao), motivo = texto(p.motivo), chave = conta + "|" + periodo;
    if (!conta || !/^\d{4}-\d{2}$/.test(periodo) || ["fechar", "reabrir"].indexOf(accao) < 0) return fim("PEDIDO_INVALIDO", "Indique id_conta, periodo (AAAA-MM) e accao (fechar | reabrir).");
    if (!workbook.getTable("tbl_log")) return fim("ESTRUTURA", "Falta a tabela tbl_log (folha Log) onde ficam registados os fechos.");
    const fechado = estadosFecho(workbook).get(chave) === "Fechado";
    if (accao === "reabrir") {
      if (!fechado) return fim("VALIDACAO", "O período " + periodo + " desta conta não está fechado.");
      if (motivo.length < 5) return fim("VALIDACAO", "Indique o motivo da reabertura.");
    } else {
      if (fechado) { r.sucesso = true; return fim("OK", "O período já estava fechado."); }
      // Todos os movimentos da conta no mês têm de estar conciliados ou justificados (encargos bancários)
      const tm = abrir(workbook, "tbl_MovimentosBancarios", false);
      if (typeof tm === "string") return fim("ESTRUTURA", tm);
      const tc = abrir(workbook, "tbl_ConciliacaoBancaria", false);
      if (typeof tc === "string") return fim("ESTRUTURA", tc);
      const conc = new Set(tc ? coluna(tc, "ID_Movimento") : []), just = new Set(((p.justificados ?? []) as unknown[]).map((x) => texto(x)));
      const ids = tm ? coluna(tm, "ID_Movimento") : [], cts = tm ? coluna(tm, "ID_Conta") : [], dts = tm ? datasIso(tm, "Data_Movimento") : [];
      let total = 0; const faltam: string[] = [];
      ids.forEach((id, i) => { if (cts[i] !== conta || dts[i].slice(0, 7) !== periodo) return; total++; if (!conc.has(id) && !just.has(id)) faltam.push(id); });
      if (!total) return fim("VALIDACAO", "Não há movimentos desta conta em " + periodo + ": não há nada para fechar.");
      if (faltam.length) return fim("VALIDACAO", faltam.length + " de " + total + " movimento(s) ainda por conciliar em " + periodo + ". Só se fecha um mês completo.");
    }
    registarLog(workbook, [{ tabela: "Fecho_Conciliacao", chave, campo: "Estado", anterior: fechado ? "Fechado" : "Aberto", novo: accao === "fechar" ? "Fechado" : "Reaberto",
      operacao: accao === "fechar" ? "Fecho da conciliação" : "Reabertura da conciliação", motivo, resultado: texto(p.resumo).slice(0, 250), utilizador: texto(p.utilizador) }]);
    r.sucesso = true; r.estado = accao === "fechar" ? "Fechado" : "Reaberto";
    return fim("OK", periodo + (accao === "fechar" ? " fechado." : " reaberto."));
  }
  if (r.operacao === "banco.desfazer") {
    const movs = (p.movimentos ?? []) as unknown[];
    if (!Array.isArray(movs) || !movs.length || movs.length > LIMITE) return fim("PEDIDO_INVALIDO", "movimentos deve ser uma lista de ID_Movimento (1 a " + LIMITE + ").");
    const alvo = new Set(movs.map((x) => texto(x)));
    const tc = abrir(workbook, "tbl_ConciliacaoBancaria", false);
    if (typeof tc === "string") return fim("ESTRUTURA", tc);
    if (tc) {
      const [mov, tipos, docs] = colunas(tc, ["ID_Movimento", "Tipo_Documento", "ID_Documento"]);
      const grupos = coluna(tc,"ID_Grupo_Salarial");
      const sal = new Set(grupos.filter((g,i)=>g && tipos[i]==="salario" && alvo.has(mov[i])));
      mov.forEach((m,i)=>{if(tipos[i]==="salario" && sal.has(grupos[i]))alvo.add(m);});
      const vds = new Set(docs.filter((d,i) => tipos[i] === "vd" && alvo.has(mov[i])));
      mov.forEach((m,i) => { if (tipos[i] === "vd" && vds.has(docs[i])) alvo.add(m); });
      const ind = mov.map((k, i) => (alvo.has(k) ? i : -1)).filter((i) => i >= 0);
      // Registo de auditoria: quem desfez, porquê e o que estava ligado a cada movimento
      const porMov = new Map<string, string[]>();
      ind.forEach((i) => { const l = porMov.get(mov[i]) || []; l.push(tipos[i] + ":" + docs[i]); porMov.set(mov[i], l); });
      registarLog(workbook, Array.from(porMov.keys()).map((m) => ({ tabela: "tbl_ConciliacaoBancaria", chave: m, campo: "Conciliação", anterior: (porMov.get(m) as string[]).join("; ").slice(0, 250), novo: "",
        operacao: "Desfazer conciliação", motivo: texto(p.motivo), resultado: (porMov.get(m) as string[]).length + " ligação(ões) removida(s)", utilizador: texto(p.utilizador) })));
      apagar(tc, ind); r.ligacoes = ind.length;
    }
    // Ligações de empréstimos a estes movimentos deixam de valer (a conciliação foi desfeita)
    const tep = abrir(workbook, "tbl_EmprestimoPagamentos", false);
    if (tep && typeof tep !== "string") { const [to, io] = colunas(tep, ["Tipo_Origem", "ID_Origem"]); apagar(tep, io.map((x, i) => (to[i] === "movimento" && alvo.has(x) ? i : -1)).filter((i) => i >= 0)); }
    const tr = abrir(workbook, "tbl_RecebimentosBanco", false);
    if (typeof tr === "string") return fim("ESTRUTURA", tr);
    if (tr) {
      const col = coluna(tr, "ID_Ligacao");
      apagar(tr, col.map((k, i) => (alvo.has(k.slice(k.indexOf("@") + 1)) && k.indexOf("@") > 0 ? i : -1)).filter((i) => i >= 0));
    }
    r.sucesso = true;
    return fim("OK", r.ligacoes + " ligação(ões) removida(s).");
  }
  if (r.operacao === "base.despacho") {
    const res = despacho(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }

  // Orçamento de tesouraria: substitui as linhas da empresa × ano (tbl_Orcamento, tabela própria criada na 1.ª gravação).
  // Estado Rascunho / Aprovado; um orçamento aprovado só se regrava com reabrir = true (fica registado no tbl_log).
  if (r.operacao === "orcamento.gravar") {
    const empresa = texto(p.empresa), ano = Number(p.ano), estado = texto(p.estado) || "Rascunho", linhas = (Array.isArray(p.linhas) ? p.linhas : []) as Registo[];
    if (!empresa || !(ano >= 2000 && ano <= 2100)) return fim("PEDIDO_INVALIDO", "Indique empresa e ano do orçamento.");
    if (["Rascunho", "Aprovado"].indexOf(estado) < 0) return fim("PEDIDO_INVALIDO", "Estado deve ser Rascunho ou Aprovado.");
    const mal = linhas.filter((l) => texto(l.Empresa) !== empresa || Number(l.Ano) !== ano || texto(l.Mes).slice(0, 4) !== String(ano) || !texto(l.Seccao) || !texto(l.Rubrica) || !texto(l.Linha) || !Number.isFinite(Number(l.Valor)));
    if (!linhas.length || mal.length) return fim("VALIDACAO", mal.length + " linha(s) do orçamento inválidas (empresa, ano, mês, secção, rubrica, linha e valor são obrigatórios).");
    const tab = abrir(workbook, "tbl_Orcamento", true);
    if (typeof tab === "string" || !tab) return fim("ESTRUTURA", typeof tab === "string" ? tab : "Não foi possível criar tbl_Orcamento.");
    const emps = coluna(tab, "Empresa"), anos = coluna(tab, "Ano"), ests = coluna(tab, "Estado");
    const ind = emps.map((e, i) => (e === empresa && Number(anos[i]) === ano ? i : -1)).filter((i) => i >= 0);
    const aprovado = ind.some((i) => ests[i] === "Aprovado");
    if (aprovado && p.reabrir !== true) return fim("VALIDACAO", "O orçamento " + ano + " da " + empresa + " está aprovado. Reabra-o (com motivo) antes de o alterar.");
    if (aprovado && texto(p.motivo).length < 5) return fim("VALIDACAO", "Indique o motivo para reabrir o orçamento aprovado.");
    apagar(tab, ind);
    const quando = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 16); // hora de Maputo
    acrescentar(tab, linhas.map((l) => ({ ...l, Estado: estado, Utilizador: texto(p.utilizador), Data_Actualizacao: quando })));
    const total = linhas.reduce((s, l) => s + Number(l.Valor), 0);
    registarLog(workbook, [{ tabela: "tbl_Orcamento", chave: empresa + "|" + ano, campo: "Estado", anterior: ind.length ? (aprovado ? "Aprovado" : "Rascunho") : "", novo: estado,
      operacao: aprovado ? "Reabrir e gravar orçamento" : estado === "Aprovado" ? "Aprovar orçamento" : "Gravar orçamento", motivo: texto(p.motivo), resultado: linhas.length + " linha(s); total " + Math.round(total * 100) / 100, utilizador: texto(p.utilizador) }]);
    r.sucesso = true; r.novos = linhas.length; r.estado = estado;
    return fim("OK", "Orçamento " + ano + " da " + empresa + " gravado (" + estado + ", " + linhas.length + " linhas).");
  }
  if (r.operacao === "emprestimo.gravar") {
    const res = emprestimo(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }
  if (r.operacao === "fundo.gravar") {
    const res = fundo(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }
  if (r.operacao === "base.regularizar") {
    const res = regularizar(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }

  if (r.operacao === "base.registar_saida") {
    const res = registarSaida(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }

  if (r.operacao === "base.despachos_historico") {
    const res = despachosHistorico(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }

  if (r.operacao === "base.importar_mapa") {
    const res = importarMapa(workbook, p, r);
    if (res.codigo !== "OK") return fim(res.codigo, res.mensagem);
    r.sucesso = true;
    return fim("OK", res.mensagem);
  }

  if (r.operacao === "base.configurar") {
    const defs = (p.definicoes ?? []) as Registo[];
    if (!Array.isArray(defs) || !defs.length || defs.length > 50) return fim("PEDIDO_INVALIDO", "definicoes deve ser uma lista (1 a 50).");
    const agora = new Date().toISOString(), regs: Registo[] = [];
    for (const d of defs) {
      const k = texto(d?.Chave), v = texto(d?.Valor);
      if (k === "Fundo_Tolerancia_MZN") {
        if (!/^\d+(\.\d{1,2})?$/.test(v)) { r.erros.push("Fundo_Tolerancia_MZN deve ser um valor ≥ 0"); continue; }
        regs.push({ Chave: k, Valor: v, Tipo_Dado: "Número", Descricao: "Valor por justificar tolerado para um fundo de maneio ser apto a reposição (MZN)", Categoria: "Fundos de Maneio",
          Editavel: true, Data_Actualizacao: agora, ID_Responsavel: texto(p.utilizador) });
        continue;
      }
      if (k.indexOf("Cor_Empresa:") !== 0 || k.length > 80 || !/^#[0-9a-fA-F]{6}$/.test(v)) { r.erros.push("definição não permitida: " + k.slice(0, 40)); continue; }
      regs.push({ Chave: k, Valor: v.toLowerCase(), Tipo_Dado: "Cor", Descricao: "Cor da empresa " + k.slice(12) + " nos despachos", Categoria: "Despachos",
        Editavel: true, Data_Actualizacao: agora, ID_Responsavel: texto(p.utilizador) });
    }
    if (r.erros.length) return fim("VALIDACAO", r.erros.slice(0, 5).join("; "));
    const res = upsert(workbook, "tblConfiguracoes", regs, "Chave");
    if (res.erro) return fim("ESTRUTURA", res.erro);
    r.novos = res.novos; r.alterados = res.alterados; r.sucesso = true;
    return fim("OK", regs.length + " definição(ões) gravada(s).");
  }
  return fim("OPERACAO_DESCONHECIDA", "Operação não suportada: " + r.operacao);
}

// ---------- Reserva do livro (exclusão mútua entre execuções simultâneas) ----------
// Uma leitura e uma escrita. Devolve o intervalo da reserva (para libertar no fim) ou a mensagem «em uso».
// ---------- Registo de auditoria (tbl_log, folha Log) e fecho de períodos da conciliação ----------
const LOG_TABELAS = ["Fecho_Conciliacao", "tbl_ConciliacaoBancaria", "tbl_Orcamento", "tbl_FundosCiclos", "tbl_FundosDocumentos", "Lançamentos", "tbl_Emprestimos", "tbl_EmprestimoParcelas", "tbl_EmprestimoPagamentos"];
interface EntradaLog { tabela: string; chave: string; campo: string; anterior: string; novo: string; operacao: string; motivo: string; resultado: string; utilizador: string }
// Acrescenta linhas ao tbl_log existente (nunca o cria: é a tabela de registo do livro). Devolve false se não existir.
function registarLog(workbook: ExcelScript.Workbook, entradas: EntradaLog[]): boolean {
  if (!entradas.length) return true;
  const tab = abrir(workbook, "tbl_log", false);
  if (!tab || typeof tab === "string") return false;
  const nrs = coluna(tab, "Nr").map((v) => Number(v) || 0);
  let nr = nrs.length ? Math.max(...nrs) : 0;
  const local = new Date(Date.now() + 2 * 3600000), dois = (n: number) => (n < 10 ? "0" : "") + n; // hora de Maputo (UTC+2)
  const hoje = local.toISOString().slice(0, 10), hora = dois(local.getUTCHours()) + ":" + dois(local.getUTCMinutes()) + ":" + dois(local.getUTCSeconds());
  const id = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const v = Math.floor(Math.random() * 16); return (c === "x" ? v : (v & 3) | 8).toString(16); });
  const regs: Registo[] = entradas.map((e) => ({ Nr: ++nr, Data: hoje, Hora: hora, Utilizador: e.utilizador || "site Tesouraria", Tabela: e.tabela, Chave: e.chave, Campo: e.campo,
    "Valor Anterior": e.anterior, "Valor Novo": e.novo, "Operação": e.operacao, ID_Historico: id(), Motivo: e.motivo, Resultado: e.resultado }));
  // Formatos próprios do registo (Nr numérico, Data, Hora, resto texto), sem as regras das tabelas da base mãe
  const fmt = (c: string) => (c === "Nr" ? "General" : c === "Data" ? "dd/mm/yyyy" : c === "Hora" ? "hh:mm:ss" : "@");
  const val = (c: string, v: unknown): Valor => (c === "Nr" ? Number(v) : c === "Data" ? serie(v, false) : c === "Hora" ? Number(texto(v).split(":").reduce((n, x, i) => n + Number(x) / [24, 1440, 86400][i], 0).toFixed(8)) : texto(v));
  const rg = tab.folha.getRangeByIndexes(tab.l0 + tab.n, tab.c0, regs.length, tab.cab.length);
  rg.setNumberFormats(regs.map(() => tab.cab.map((c) => fmt(c))));
  rg.setValues(regs.map((o) => tab.cab.map((c) => val(c, o[c]))));
  const total = tab.n + regs.length;
  tab.t.resize(tab.folha.getRangeByIndexes(tab.l0 - 1, tab.c0, total + 1, tab.cab.length));
  tab.n = total;
  return true;
}
// Estado de cada «ID_Conta|AAAA-MM» pela última entrada «Fecho_Conciliacao» do registo (Fechado / Reaberto).
function estadosFecho(workbook: ExcelScript.Workbook): Map<string, string> {
  const out = new Map<string, string>(), tab = abrir(workbook, "tbl_log", false);
  if (!tab || typeof tab === "string") return out;
  const tabs = coluna(tab, "Tabela"), chaves = coluna(tab, "Chave"), novos = coluna(tab, "Valor Novo");
  tabs.forEach((t, i) => { if (t === "Fecho_Conciliacao") out.set(chaves[i], novos[i]); });
  return out;
}
function datasIso(tab: Tab, nome: string): string[] {
  const j = tab.cab.indexOf(nome);
  if (j < 0 || !tab.n) return [];
  return tab.folha.getRangeByIndexes(tab.l0, tab.c0 + j, tab.n, 1).getValues().map((v) => isoData(v[0]));
}
// Períodos fechados («conta AAAA-MM») tocados por estes movimentos.
function movimentosEmPeriodoFechado(workbook: ExcelScript.Workbook, ids: string[]): string[] {
  const alvo = new Set(ids.filter((x) => x)), fechados = new Set<string>();
  estadosFecho(workbook).forEach((v, k) => { if (v === "Fechado") fechados.add(k); });
  if (!alvo.size || !fechados.size) return [];
  const tm = abrir(workbook, "tbl_MovimentosBancarios", false);
  if (!tm || typeof tm === "string") return [];
  const mid = coluna(tm, "ID_Movimento"), cts = coluna(tm, "ID_Conta"), dts = datasIso(tm, "Data_Movimento"), out = new Set<string>();
  mid.forEach((m, i) => { const k = cts[i] + "|" + dts[i].slice(0, 7); if (alvo.has(m) && fechados.has(k)) out.add(dts[i].slice(0, 7)); });
  return Array.from(out);
}
function reservar(workbook: ExcelScript.Workbook, idPedido: string, operacao: string): ExcelScript.Range | string {
  let f = workbook.getWorksheet("BM_Controlo");
  if (!f) { f = workbook.addWorksheet("BM_Controlo"); f.getRange("A1:C1").setValues([["Reservado_Por", "Desde_ms", "Operacao"]]); }
  const rg = f.getRange("A2:C2"), v = rg.getValues()[0];
  const dono = texto(v[0]), desde = Number(v[1]);
  if (dono && dono !== idPedido && isFinite(desde) && Date.now() - desde < RESERVA_MS)
    return "Outra gravação está em curso (" + texto(v[2]) + "). Nada foi gravado; tente de novo dentro de alguns segundos.";
  rg.setValues([[idPedido, Date.now(), operacao]]);
  return rg;
}

// ---------- Tabelas (camada rápida) ----------
// Uma tabela aberta: posição do corpo (l0, c0), nº de linhas com dados (n) e cabeçalho. Aberta uma vez por execução.
interface Tab { nome: string; t: ExcelScript.Table; folha: ExcelScript.Worksheet; cab: string[]; l0: number; c0: number; n: number; }
const ABERTAS = new Map<string, Tab>();
function indiceColuna(letras: string): number { let n = 0; for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
// Abre (ou cria) a tabela. Existente: 2 leituras (cabeçalho e endereço do corpo) e mais 1 só se o corpo tiver uma linha.
function abrir(workbook: ExcelScript.Workbook, nome: string, criar: boolean): Tab | string | null {
  const ja = ABERTAS.get(nome);
  if (ja) return ja;
  const def = TABELAS[nome]; // sem definição: tabela do livro que já existe (Lançamentos, tblPagamentos…); nunca é criada
  const t = workbook.getTable(nome);
  let tab: Tab;
  if (!t) {
    if (!criar || !def) return null;
    const folha = workbook.getWorksheet(def.folha) ?? workbook.addWorksheet(def.folha);
    const cab = folha.getRangeByIndexes(0, 0, 1, def.colunas.length);
    cab.setValues([def.colunas]);
    const nova = folha.addTable(cab, true);
    nova.setName(nome);
    tab = { nome, t: nova, folha, cab: def.colunas.slice(), l0: 1, c0: 0, n: 0 }; // tabela nova: 1 linha vazia
  } else {
    const cab = t.getHeaderRowRange().getValues()[0].map((v) => String(v));
    const end = t.getRangeBetweenHeaderAndTotal().getAddress();
    const m = end.slice(end.lastIndexOf("!") + 1).replace(/\$/g, "").match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
    if (!m) return nome + ": endereço inesperado (" + end + ").";
    const l0 = Number(m[2]) - 1, n = (m[4] ? Number(m[4]) : Number(m[2])) - Number(m[2]) + 1;
    tab = { nome, t, folha: t.getWorksheet(), cab, l0, c0: indiceColuna(m[1]), n };
    if (n === 1 && tab.folha.getRangeByIndexes(l0, tab.c0, 1, cab.length).getValues()[0].every((v) => texto(v) === "")) tab.n = 0;
  }
  // Colunas novas (versões mais recentes do script) acrescentadas à direita da tabela existente, sem mexer nos dados
  const faltam = def ? def.colunas.filter((c) => tab.cab.indexOf(c) < 0) : [];
  for (const c of faltam) { tab.t.addColumn(-1, undefined, c); tab.cab.push(c); }
  ABERTAS.set(nome, tab);
  return tab;
}
// Uma coluna (texto): 1 leitura; [] se vazia.
function coluna(tab: Tab, nome: string): string[] {
  const j = tab.cab.indexOf(nome);
  if (j < 0 || !tab.n) return [];
  return tab.folha.getRangeByIndexes(tab.l0, tab.c0 + j, tab.n, 1).getValues().map((v) => texto(v[0]));
}
// Várias colunas vizinhas numa só leitura.
function colunas(tab: Tab, nomes: string[]): string[][] {
  const js = nomes.map((c) => tab.cab.indexOf(c));
  if (!tab.n || js.some((j) => j < 0)) return nomes.map(() => []);
  const j0 = Math.min(...js), j1 = Math.max(...js);
  if (j1 - j0 > 4) return nomes.map((c) => coluna(tab, c));
  const v = tab.folha.getRangeByIndexes(tab.l0, tab.c0 + j0, tab.n, j1 - j0 + 1).getValues();
  return js.map((j) => v.map((l) => texto(l[j - j0])));
}
function corpo(tab: Tab): Valor[][] {
  return tab.n ? (tab.folha.getRangeByIndexes(tab.l0, tab.c0, tab.n, tab.cab.length).getValues() as Valor[][]) : [];
}
function objecto(cab: string[], l: Valor[]): Registo { const o: Registo = {}; cab.forEach((c, j) => { o[c] = l[j]; }); return o; }
const formato = (c: string) => (TEXTO.indexOf(c) >= 0 ? "@" : DATAS.indexOf(c) >= 0 ? "dd/mm/yyyy" : DATA_HORA.indexOf(c) >= 0 ? "dd/mm/yyyy hh:mm" : "General");
// Escreve linhas a partir da linha «inicio» do corpo: formatos primeiro (texto fica texto: NUIT, contas, IDs), depois valores.
function escreverLinhas(tab: Tab, inicio: number, matriz: Valor[][]) {
  if (!matriz.length) return;
  const fmts = tab.cab.map((c) => formato(c)), rg = tab.folha.getRangeByIndexes(tab.l0 + inicio, tab.c0, matriz.length, tab.cab.length);
  rg.setNumberFormats(matriz.map(() => fmts));
  rg.setValues(matriz.map((l) => l.map((v, j) => (fmts[j] === "@" ? String(v) : v))));
}
// Acrescenta no fim: um bloco escrito + redimensionar a tabela. Sem leituras.
function acrescentar(tab: Tab, registos: Registo[]) {
  if (!registos.length) return;
  escreverLinhas(tab, tab.n, registos.map((o) => tab.cab.map((c) => celula(c, o[c]))));
  const total = tab.n + registos.length;
  if (total > Math.max(tab.n, 1)) tab.t.resize(tab.folha.getRangeByIndexes(tab.l0 - 1, tab.c0, total + 1, tab.cab.length));
  tab.n = total;
}
// Apaga linhas (índices do corpo) por blocos seguidos, de baixo para cima.
function apagar(tab: Tab, indices: number[]) {
  const ord = indices.slice().sort((a, b) => b - a);
  for (let p = 0; p < ord.length;) {
    let q = p;
    while (q + 1 < ord.length && ord[q + 1] === ord[q] - 1) q++;
    tab.t.deleteRowsAt(ord[q], q - p + 1);
    tab.n -= q - p + 1;
    p = q + 1;
  }
}
// Upsert por chave: 1 leitura da coluna chave; alterados reescritos por blocos (lê-se o bloco só se o pedido não trouxer
// todas as colunas); novos num só bloco.
function upsert(workbook: ExcelScript.Workbook, nome: string, registos: Registo[], chaveExterna = ""): { novos: number; alterados: number; erro: string } {
  const tab = abrir(workbook, nome, true);
  if (typeof tab === "string" || !tab) return { novos: 0, alterados: 0, erro: tab ? String(tab) : "A tabela " + nome + " não existe no livro." };
  const chave = chaveExterna || TABELAS[nome].chave, existentes = new Map<string, number>();
  coluna(tab, chave).forEach((k, i) => { if (k && !existentes.has(k)) existentes.set(k, i); });
  const novos: Registo[] = [], alterar = new Map<number, Registo>();
  for (const o of registos) {
    const i = existentes.get(texto(o[chave]));
    if (i === undefined) novos.push(o); else alterar.set(i, o);
  }
  if (alterar.size) {
    const ind = Array.from(alterar.keys()).sort((a, b) => a - b), ini = ind[0];
    const completos = Array.from(alterar.values()).every((o) => tab.cab.every((c) => Object.prototype.hasOwnProperty.call(o, c)));
    const bloco = completos ? [] : (tab.folha.getRangeByIndexes(tab.l0 + ini, tab.c0, ind[ind.length - 1] - ini + 1, tab.cab.length).getValues() as Valor[][]);
    for (let p = 0; p < ind.length;) {
      let q = p;
      while (q + 1 < ind.length && ind[q + 1] === ind[q] + 1) q++;
      const linhas: Valor[][] = [];
      for (let k = p; k <= q; k++) {
        const o = alterar.get(ind[k]) as Registo;
        linhas.push(tab.cab.map((c, j) => (Object.prototype.hasOwnProperty.call(o, c) ? celula(c, o[c]) : bloco[ind[k] - ini][j])));
      }
      escreverLinhas(tab, ind[p], linhas);
      p = q + 1;
    }
  }
  acrescentar(tab, novos);
  return { novos: novos.length, alterados: alterar.size, erro: "" };
}


// ---------- Fundos de maneio ----------
// Como o formulário Despachos → Fundo: um fundo nasce de um lançamento «Fundo Maneio» já pago (a entrega ao gestor,
// «Requisitado Por»); as despesas do fundo são lançamentos pendentes sem despacho que ficam com o mesmo «ID Fundo»
// (FND-<primeiro nome do gestor>-NNNN) e «Estado Fundo» Aberto. Uma despesa de fundo está PAGA (o gestor pagou-a com o
// dinheiro entregue, que já saiu do banco): ao entrar no fundo fica Status Pago, «F. de Pagamento» «Fundo de Maneio»,
// «Ref. Pagamento» = ID Fundo, Valor_Pago = Valor (sem data de saída nem pagamento bancário). O que fica por fazer é a
// justificação (documento e verificação), em «Estado Fundo» e no controlo. Retirar do fundo devolve-a a Pendente.
// Um fundo pode ter reforços (outra entrega «Fundo Maneio» paga). Entrega = «Fundo Maneio» que passou por despacho; um
// «Fundo Maneio» sem despacho dentro de um fundo antigo é uma despesa. Fechar / reabrir mudam só «Estado Fundo».
// Em Lançamentos só se escrevem valores de colunas existentes e acrescentam-se linhas (despesa registada no fundo e
// requisição de reposição). Controlo do Sistema Central em tbl_FundosCiclos / tbl_FundosDocumentos.
// Accões («accao»): gravar, reforco, gestor, nova_despesa, documentos, controlo, fechar, reabrir. Tudo no tbl_log.
const MESES_PT = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
function fundo(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const accao = texto(p.accao), utilizador = texto(p.utilizador), quando = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 16);
  const erro = (codigo: string, mensagem: string) => ({ codigo, mensagem });
  const log: EntradaLog[] = [];
  const lg = (tabela: string, chave: string, campo: string, anterior: string, novo: string, operacao: string, motivo = "", resultado = "") =>
    log.push({ tabela, chave, campo, anterior: anterior.slice(0, 250), novo: novo.slice(0, 250), operacao, motivo, resultado, utilizador });
  const SIM = (v: unknown) => /^sim$/i.test(texto(v));
  const norm = (v: unknown) => texto(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
  const ehFundo = (cat: unknown) => /^fundo( de)? maneio/.test(norm(cat));
  const MEIO = "Fundo de Maneio";
  const pagaPeloFundo = (id: string, valor: unknown): Registo => ({ Status: "Pago", "F. de Pagamento": MEIO, "Ref. Pagamento": id, Valor_Pago: Number(valor) || 0, Valor_Pendente: 0 });
  const tl = abrir(workbook, "Lançamentos", false);
  if (typeof tl === "string" || !tl) return erro("ESTRUTURA", tl ? String(tl) : "A tabela Lançamentos não existe no livro.");
  for (const c of ["ID_Despesa", "Categoria", "Status", "ID Fundo", "Estado Fundo", "Requisitado Por"]) if (tl.cab.indexOf(c) < 0) return erro("ESTRUTURA", "Lançamentos sem a coluna «" + c + "».");
  const col = (c: string) => (tl.cab.indexOf(c) >= 0 ? coluna(tl, c) : []);
  const L = { id: col("ID_Despesa"), cat: col("Categoria"), sta: col("Status"), fundo: col("ID Fundo"), est: col("Estado Fundo"), req: col("Requisitado Por"), val: col("Valor"),
    emp: col("Empresa"), des: col("Nr de Despacho"), rq: col("Nr de Requisição"), data: datasIso(tl, "Data") };
  const linhaDe = new Map<string, number>(); L.id.forEach((k, i) => { if (k && !linhaDe.has(k)) linhaDe.set(k, i); });
  const doFundo = (id: string) => L.fundo.map((f, i) => (f === id ? i : -1)).filter((i) => i >= 0);
  // Entregas de um fundo: «Fundo Maneio» com despacho; se nenhum tiver despacho, o mais antigo
  const entregasDe = (ls: number[]) => { const fm = ls.filter((i) => ehFundo(L.cat[i])); const comDes = fm.filter((i) => !!L.des[i]);
    return comDes.length ? comDes : fm.sort((a, b) => L.data[a].localeCompare(L.data[b])).slice(0, 1); };
  const mudar = new Map<string, Registo>();
  const escrever = () => { if (mudar.size) { const lin = new Map<string, number>(); mudar.forEach((_, k) => lin.set(k, linhaDe.get(k) as number)); escreverDespesas(tl, lin, mudar); } };
  const tc = abrir(workbook, "tbl_FundosCiclos", true);
  if (typeof tc === "string" || !tc) return erro("ESTRUTURA", String(tc));
  const ciclos = corpo(tc).map((l) => objecto(tc.cab, l)), cicloI = new Map<string, number>();
  ciclos.forEach((c, i) => cicloI.set(texto(c.ID_Fundo), i));
  const td = abrir(workbook, "tbl_FundosDocumentos", true);
  if (typeof td === "string" || !td) return erro("ESTRUTURA", String(td));
  const docs = corpo(td).map((l) => objecto(td.cab, l));
  const resumoCiclo = (id: string, ents: number[]): Registo => ({ ID_Fundo: id, ID_Despesa_Entrega: ents.map((i) => L.id[i]).join("; "), Empresa: texto(L.emp[ents[0]]), Gestor: texto(L.req[ents[0]]),
    Valor_Atribuido: ents.reduce((t, i) => t + cent(L.val[i]), 0) / 100, Data_Entrega: L.data[ents[0]], Utilizador: utilizador, Data_Actualizacao: quando });
  // Linha nova em Lançamentos (só colunas que existem): despesa registada no fundo ou requisição de reposição
  const novoLancamento = (o: Registo): string => {
    const nrs = col("Nr").map((v) => Number(v) || 0), nr = (nrs.length ? Math.max(...nrs) : 0) + 1;
    const d = isoData(o.Data) || quando.slice(0, 10), id = "FUNDO-" + d.replace(/-/g, "") + "-" + String(nr).padStart(5, "0");
    const reg: Registo = { Nr: nr, Data: d, Ano: Number(d.slice(0, 4)), "Mês": MESES_PT[Number(d.slice(5, 7)) - 1], Moeda: "MZN", Valor_Pendente: o.Valor, Data_Registo: quando, Data_Actualizacao: quando, ID_Despesa: id, ...o };
    reg.Data = d;
    const fmts = tl.cab.map((c) => (L_DATAS_NOVAS.indexOf(c) >= 0 ? "dd/mm/yyyy" : L_DATA_HORA.indexOf(c) >= 0 ? "dd/mm/yyyy hh:mm" : L_NUMEROS.indexOf(c) >= 0 ? "General" : "@"));
    const linha = tl.cab.map((c, j) => { const v = reg[c]; if (v === null || v === undefined || v === "") return ""; if (fmts[j] === "dd/mm/yyyy") return serie(v, false); if (fmts[j] === "dd/mm/yyyy hh:mm") return serie(v, true);
      if (fmts[j] === "General") { const x = Number(v); return isFinite(x) ? x : texto(v); } return texto(v); });
    const rg = tl.folha.getRangeByIndexes(tl.l0 + tl.n, tl.c0, 1, tl.cab.length);
    rg.setNumberFormats([fmts]); rg.setValues([linha]);
    tl.t.resize(tl.folha.getRangeByIndexes(tl.l0 - 1, tl.c0, tl.n + 2, tl.cab.length)); tl.n += 1;
    L.id.push(id); L.cat.push(texto(reg.Categoria)); L.sta.push(texto(reg.Status)); L.fundo.push(texto(reg["ID Fundo"])); L.est.push(texto(reg["Estado Fundo"])); L.req.push(texto(reg["Requisitado Por"]));
    L.val.push(texto(reg.Valor)); L.emp.push(texto(reg.Empresa)); L.des.push(""); L.rq.push(texto(reg["Nr de Requisição"])); L.data.push(d); linhaDe.set(id, L.id.length - 1);
    return id;
  };

  if (accao === "gestor") {
    // Entrega «Fundo Maneio» por abrir sem gestor: indica quem recebeu o dinheiro («Requisitado Por»)
    const i = linhaDe.get(texto(p.entrega)), gestor = texto(p.gestor);
    if (i === undefined || !ehFundo(L.cat[i])) return erro("VALIDACAO", "Indique a entrega «Fundo Maneio».");
    if (L.fundo[i]) return erro("VALIDACAO", "A entrega já está no fundo " + L.fundo[i] + ": o gestor não muda.");
    if (gestor.length < 3) return erro("VALIDACAO", "Indique o nome do gestor.");
    mudar.set(L.id[i], { "Requisitado Por": gestor }); escrever();
    lg("Lançamentos", L.id[i], "Requisitado Por", L.req[i], gestor, "Gestor da entrega de fundo de maneio");
    registarLog(workbook, log); r.alterados = 1;
    return erro("OK", "Gestor da entrega indicado: " + gestor + ".");
  }

  if (accao === "gravar") {
    let id = texto(p.id_fundo);
    const lista = ((Array.isArray(p.despesas) ? p.despesas : []) as unknown[]).map((x) => texto(x)).filter((x) => x);
    if (new Set(lista).size !== lista.length) return erro("VALIDACAO", "Há despesas repetidas na lista.");
    let ents: number[];
    if (id) {
      const ls = doFundo(id);
      if (!ls.length) return erro("VALIDACAO", "O fundo " + id + " não existe em Lançamentos.");
      if (ls.some((i) => norm(L.est[i]) === "fechado")) return erro("VALIDACAO", "O fundo " + id + " está fechado. Reabra-o (com motivo) para o alterar.");
      ents = entregasDe(ls);
      if (!ents.length) return erro("VALIDACAO", "O fundo " + id + " não tem entrega «Fundo Maneio».");
    } else {
      const i = linhaDe.get(texto(p.entrega));
      if (i === undefined) return erro("VALIDACAO", "Indique a entrega: o lançamento «Fundo Maneio» pago ao gestor.");
      if (!ehFundo(L.cat[i])) return erro("VALIDACAO", "A entrega tem de ser um lançamento da categoria «Fundo Maneio».");
      if (L.sta[i] !== "Pago") return erro("VALIDACAO", "A entrega ainda não está paga (Status «" + L.sta[i] + "»): pague-a primeiro em Despachos.");
      if (L.fundo[i]) return erro("VALIDACAO", "Essa entrega já é do fundo " + L.fundo[i] + ".");
      const gestor = texto(L.req[i]);
      if (!gestor) return erro("VALIDACAO", "A entrega não tem gestor («Requisitado Por»): indique-o primeiro.");
      const prefixo = "FND-" + gestor.split(" ")[0] + "-";
      const seq = L.fundo.concat(ciclos.map((c) => texto(c.ID_Fundo))).reduce((m, f) => (f.indexOf(prefixo) === 0 ? Math.max(m, Number(f.slice(prefixo.length)) || 0) : m), 0) + 1;
      id = prefixo + String(seq).padStart(4, "0");
      ents = [i];
    }
    const entSet = new Set(ents.map((i) => L.id[i]));
    for (const d of lista) {
      const i = linhaDe.get(d);
      if (i === undefined) { r.erros.push(d + " não está em Lançamentos"); continue; }
      if (entSet.has(d)) { r.erros.push(d + " é a entrega do fundo"); continue; }
      if (L.fundo[i] === id) continue;
      if (ehFundo(L.cat[i])) { r.erros.push(d + " é uma entrega «Fundo Maneio» (use «reforço»), não uma despesa"); continue; }
      if (L.fundo[i]) { r.erros.push(d + " já pertence ao fundo " + L.fundo[i]); continue; }
      if (L.sta[i] !== "Pendente") { r.erros.push(d + " não está Pendente (" + L.sta[i] + ")"); continue; }
      if (L.des[i]) { r.erros.push(d + " já está no despacho " + L.des[i]); continue; }
    }
    if (r.erros.length) return erro("VALIDACAO", r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : ""));
    const quer = new Set(lista.concat(Array.from(entSet)));
    let saem = 0, entram = 0;
    doFundo(id).forEach((i) => { if (quer.has(L.id[i])) return;
      mudar.set(L.id[i], { "ID Fundo": "", "Estado Fundo": "", Status: "Pendente", "F. de Pagamento": "", "Ref. Pagamento": "", Valor_Pago: 0, Valor_Pendente: Number(L.val[i]) || 0 }); saem++;
      lg("Lançamentos", L.id[i], "ID Fundo", id + " / Pago", "/ Pendente", "Retirar despesa do fundo de maneio"); });
    quer.forEach((d) => { const i = linhaDe.get(d) as number, ent = entSet.has(d);
      if (L.fundo[i] === id && L.est[i] && (ent || L.sta[i] === "Pago")) return;
      mudar.set(d, ent ? { "ID Fundo": id, "Estado Fundo": L.est[i] || "Aberto" } : { "ID Fundo": id, "Estado Fundo": L.est[i] || "Aberto", ...pagaPeloFundo(id, L.val[i]) }); if (!ent) entram++;
      lg("Lançamentos", d, "ID Fundo", L.fundo[i] + (ent ? "" : " / " + L.sta[i]), id + (ent ? "" : " / Pago (Fundo de Maneio)"), ent ? "Criar fundo de maneio" : "Juntar despesa ao fundo de maneio (paga pelo fundo)"); });
    escrever();
    const total = lista.reduce((t, d) => t + cent(L.val[linhaDe.get(d) as number]), 0), entregue = ents.reduce((t, i) => t + cent(L.val[i]), 0);
    const reg = resumoCiclo(id, ents);
    if (!cicloI.has(id)) reg.Override_Reposicao = "Não";
    const res = upsert(workbook, "tbl_FundosCiclos", [reg]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    registarLog(workbook, log); r.novos = entram; r.alterados = saem; r.estado = id;
    return erro("OK", "Fundo " + id + " gravado: " + lista.length + " despesa(s), " + total / 100 + " de " + entregue / 100 + " MZN (saldo " + (entregue - total) / 100 + ")" + (saem ? "; " + saem + " retirada(s)" : "") + ".");
  }

  const id = texto(p.id_fundo), ls = doFundo(id);
  if (!id || !ls.length) return erro("VALIDACAO", "O fundo " + id + " não existe em Lançamentos.");
  const fechado = ls.some((i) => norm(L.est[i]) === "fechado");
  const ents = entregasDe(ls), entSet = new Set(ents), despesasI = ls.filter((i) => !entSet.has(i));
  if (!ents.length) return erro("VALIDACAO", "O fundo " + id + " não tem entrega «Fundo Maneio».");
  const ciclo: Registo = cicloI.has(id) ? ciclos[cicloI.get(id) as number] : {};
  const docDe = new Map<string, Registo>(); docs.forEach((d) => { if (texto(d.ID_Fundo) === id) docDe.set(texto(d.ID_Despesa), d); });
  const gestor = texto(L.req[ents[0]]), empresa = texto(L.emp[ents[0]]);

  if (accao === "reabrir") {
    if (!fechado) return erro("OK", "O fundo " + id + " já está aberto.");
    if (texto(p.motivo).length < 5) return erro("VALIDACAO", "Indique o motivo da reabertura.");
    ls.forEach((i) => { mudar.set(L.id[i], { "Estado Fundo": "Aberto" }); lg("Lançamentos", L.id[i], "Estado Fundo", "Fechado", "Aberto", "Reabrir fundo de maneio", texto(p.motivo)); });
    escrever();
    const res = upsert(workbook, "tbl_FundosCiclos", [{ ...resumoCiclo(id, ents), Data_Fecho: "", Fechado_Por: "" }]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    registarLog(workbook, log); r.alterados = ls.length;
    return erro("OK", "Fundo " + id + " reaberto.");
  }
  if (fechado && ["controlo", "documentos", "reforco", "nova_despesa", "fechar"].indexOf(accao) >= 0 && !(accao === "controlo" && Object.keys((p.dados ?? {}) as Registo).every((c) => c === "Observacoes")))
    return erro(accao === "fechar" ? "OK" : "VALIDACAO", "O fundo " + id + " está fechado." + (accao === "fechar" ? "" : " Reabra-o (com motivo) para o alterar."));

  if (accao === "reforco") {
    // Outra entrega «Fundo Maneio» paga ao mesmo gestor junta-se ao fundo aberto (aumenta o valor atribuído)
    const i = linhaDe.get(texto(p.entrega));
    if (i === undefined || !ehFundo(L.cat[i])) return erro("VALIDACAO", "O reforço tem de ser um lançamento «Fundo Maneio».");
    if (L.sta[i] !== "Pago") return erro("VALIDACAO", "O reforço ainda não está pago.");
    if (L.fundo[i]) return erro("VALIDACAO", "Esse lançamento já é do fundo " + L.fundo[i] + ".");
    if (norm(L.req[i]) !== norm(gestor)) return erro("VALIDACAO", "O reforço é de outro gestor (" + (texto(L.req[i]) || "sem gestor") + "); o fundo " + id + " é de " + gestor + ".");
    mudar.set(L.id[i], { "ID Fundo": id, "Estado Fundo": "Aberto" }); escrever();
    lg("Lançamentos", L.id[i], "ID Fundo", "", id, "Reforço do fundo de maneio", "", texto(L.val[i]));
    const res = upsert(workbook, "tbl_FundosCiclos", [resumoCiclo(id, ents.concat([i]))]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    registarLog(workbook, log); r.alterados = 1;
    return erro("OK", "Reforço de " + texto(L.val[i]) + " MZN junto ao fundo " + id + ".");
  }

  if (accao === "nova_despesa") {
    // A despesa que o gestor pagou com o fundo, registada já dentro do fundo (Pendente, sem despacho)
    const d = (p.despesa ?? {}) as Registo, v = Number(d.Valor), data = isoData(d.Data);
    if (!(v > 0)) return erro("VALIDACAO", "Valor inválido.");
    if (!data || data > quando.slice(0, 10)) return erro("VALIDACAO", "Data inválida ou no futuro.");
    if (!texto(d.Fornecedor) || !texto(d.Categoria)) return erro("VALIDACAO", "Indique o fornecedor e a categoria.");
    if (ehFundo(d.Categoria)) return erro("VALIDACAO", "A categoria de uma despesa do fundo não pode ser «Fundo Maneio».");
    const nova = novoLancamento({ Data: data, Empresa: texto(d.Empresa) || empresa, Sector: texto(d.Sector), Categoria: texto(d.Categoria), "Tipo de Custo": texto(d["Tipo de Custo"]) || "Custos Variáveis",
      "Requisitado Por": gestor, Fornecedor: texto(d.Fornecedor), "Descrição": texto(d["Descrição"]) || texto(d.Categoria), Valor: v, "ID Fundo": id, "Estado Fundo": "Aberto", ...pagaPeloFundo(id, v),
      Obs: "Despesa paga pelo fundo de maneio " + id + " (registada no site)" });
    lg("Lançamentos", nova, "Despesa", "", texto(d.Fornecedor) + " · " + v + " · " + id, "Registar despesa do fundo de maneio");
    if (texto(d.Documento)) {
      const dup = docs.find((x) => norm(x.Documento) === norm(d.Documento) && SIM(x.Documento_OK));
      const res = upsert(workbook, "tbl_FundosDocumentos", [{ ID_Linha: id + "|" + nova, ID_Fundo: id, ID_Despesa: nova, Documento: texto(d.Documento), Documento_OK: "", Observacao: dup ? "Documento igual ao da despesa " + texto(dup.ID_Despesa) : "", Utilizador: utilizador, Data_Actualizacao: quando }]);
      if (res.erro) return erro("ESTRUTURA", res.erro);
    }
    registarLog(workbook, log); r.novos = 1; r.estado = nova;
    return erro("OK", "Despesa registada no fundo " + id + " (" + v + " MZN).");
  }

  if (accao === "documentos") {
    const linhas = (Array.isArray(p.linhas) ? p.linhas : []) as Registo[];
    if (!linhas.length || linhas.length > 200) return erro("VALIDACAO", "Indique entre 1 e 200 despesas.");
    const doFundoSet = new Set(despesasI.map((i) => L.id[i])), regs: Registo[] = [];
    for (const l of linhas) {
      const d = texto(l.ID_Despesa), ok = texto(l.Documento_OK), antes = docDe.get(d) ?? {};
      if (!doFundoSet.has(d)) { r.erros.push(d + " não é despesa do fundo " + id); continue; }
      if (ok && ["Sim", "Não"].indexOf(ok) < 0) { r.erros.push(d + ": Documento_OK deve ser Sim ou Não"); continue; }
      if (ok === "Sim" && !texto(l.Documento)) { r.erros.push(d + ": indique o nº da factura ou recibo"); continue; }
      if (ok === "Não" && !texto(l.Observacao)) { r.erros.push(d + ": diga porque o documento não é válido"); continue; }
      const doc = norm(l.Documento);
      if (doc && ok === "Sim") { const dup = docs.find((x) => !(texto(x.ID_Fundo) === id && texto(x.ID_Despesa) === d) && norm(x.Documento) === doc && SIM(x.Documento_OK));
        if (dup) { r.erros.push(d + ": o documento " + texto(l.Documento) + " já justificou a despesa " + texto(dup.ID_Despesa) + " (" + texto(dup.ID_Fundo) + ")"); continue; } }
      const novo: Registo = { ID_Linha: id + "|" + d, ID_Fundo: id, ID_Despesa: d, Documento: texto(l.Documento), Documento_OK: ok, Observacao: texto(l.Observacao), Utilizador: utilizador, Data_Actualizacao: quando };
      if (texto(antes.Documento) === novo.Documento && texto(antes.Documento_OK) === ok && texto(antes.Observacao) === novo.Observacao) continue;
      regs.push(novo);
      lg("tbl_FundosDocumentos", id + "|" + d, "Documento_OK", texto(antes.Documento) + " " + texto(antes.Documento_OK), novo.Documento + " " + ok, "Validar documento de fundo de maneio", texto(l.Observacao));
    }
    if (r.erros.length) return erro("VALIDACAO", r.erros.slice(0, 5).join("; "));
    if (!regs.length) return erro("OK", "Nada mudou.");
    const res = upsert(workbook, "tbl_FundosDocumentos", regs);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    registarLog(workbook, log); r.novos = res.novos; r.alterados = res.alterados;
    return erro("OK", regs.length + " documento(s) gravado(s) no fundo " + id + ".");
  }

  // Apto (Sistema Central): prestação de contas e verificação, despesas todas com documento válido, por justificar ≤ tolerância
  const entregue = ents.reduce((t, i) => t + cent(L.val[i]), 0);
  const justificado = despesasI.filter((i) => SIM(docDe.get(L.id[i])?.Documento_OK)).reduce((t, i) => t + cent(L.val[i]), 0);
  const aptidao = (c: Registo) => {
    const semDoc = despesasI.filter((i) => !SIM(docDe.get(L.id[i])?.Documento_OK)).length, falta = entregue - justificado, tol = cent(toleranciaFundo(workbook));
    const motivo = !texto(c.Data_Prestacao_Contas) ? "falta a prestação de contas" : !texto(c.Data_Verificacao) ? "falta a verificação da Tesouraria" : semDoc ? semDoc + " despesa(s) sem documento válido" : falta > tol ? "faltam justificar " + falta / 100 + " MZN" : "";
    return { apto: !motivo, motivo, override: SIM(c.Override_Reposicao) && texto(c.Motivo_Override_Reposicao).length >= 5 && !!texto(c.Autorizado_Por) };
  };

  if (accao === "controlo") {
    const d = (p.dados ?? {}) as Registo;
    const PERMITIDOS = ["Data_Prestacao_Contas", "Data_Verificacao", "Verificado_Por", "Valor_Minimo", "Override_Reposicao", "Motivo_Override_Reposicao", "Autorizado_Por", "Observacoes"];
    const fora = Object.keys(d).filter((c) => PERMITIDOS.indexOf(c) < 0);
    if (fora.length) return erro("VALIDACAO", "Campo não editável: " + fora.join(", ") + ".");
    const depois: Registo = { ...ciclo, ...d };
    for (const c of ["Data_Prestacao_Contas", "Data_Verificacao"]) if (texto(d[c]) && (!isoData(d[c]) || isoData(d[c]) > quando.slice(0, 10))) return erro("VALIDACAO", c + ": data inválida ou no futuro.");
    if (texto(depois.Data_Verificacao) && !texto(depois.Data_Prestacao_Contas)) return erro("VALIDACAO", "Registe primeiro a data da prestação de contas.");
    if (texto(depois.Data_Prestacao_Contas) && L.data[ents[0]] && isoData(depois.Data_Prestacao_Contas) < L.data[ents[0]]) return erro("VALIDACAO", "A prestação de contas não pode ser anterior à entrega.");
    if (texto(depois.Data_Verificacao) && isoData(depois.Data_Verificacao) < isoData(depois.Data_Prestacao_Contas)) return erro("VALIDACAO", "A verificação não pode ser anterior à prestação de contas.");
    if (texto(d.Data_Verificacao) && !texto(depois.Verificado_Por)) return erro("VALIDACAO", "Indique quem verificou.");
    if (texto(d.Override_Reposicao) && ["Sim", "Não"].indexOf(texto(d.Override_Reposicao)) < 0) return erro("VALIDACAO", "Override_Reposicao deve ser Sim ou Não.");
    if (SIM(depois.Override_Reposicao) && (texto(depois.Motivo_Override_Reposicao).length < 5 || !texto(depois.Autorizado_Por))) return erro("VALIDACAO", "O override exige motivo e quem autorizou.");
    if (texto(d.Valor_Minimo) && !(Number(d.Valor_Minimo) >= 0)) return erro("VALIDACAO", "Valor mínimo inválido.");
    const reg: Registo = { ID_Fundo: id, Utilizador: utilizador, Data_Actualizacao: quando };
    let n = 0;
    for (const c of Object.keys(d)) {
      const ehData = DATAS.indexOf(c) >= 0, novo = ehData ? isoData(d[c]) : texto(d[c]), antes = ehData ? isoData(ciclo[c]) : texto(ciclo[c]);
      if (novo === antes) continue;
      reg[c] = novo; n++;
      lg("tbl_FundosCiclos", id, c, antes, novo, c === "Override_Reposicao" ? "Override de reposição do fundo" : "Controlo do fundo de maneio", c === "Override_Reposicao" ? texto(depois.Motivo_Override_Reposicao) : "");
    }
    if (!n) return erro("OK", "Nada mudou.");
    if (!cicloI.has(id)) Object.assign(reg, resumoCiclo(id, ents), { Utilizador: utilizador });
    const res = upsert(workbook, "tbl_FundosCiclos", [reg]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    registarLog(workbook, log); r.alterados = 1;
    return erro("OK", "Fundo " + id + " actualizado.");
  }

  if (accao === "fechar") {
    const a = aptidao(ciclo);
    if (!a.apto && !a.override) return erro("VALIDACAO", "O fundo " + id + " não está apto para fechar (" + a.motivo + "). Conclua-o ou registe um override com motivo e quem autorizou.");
    // Só muda «Estado Fundo»; despesas antigas ainda Pendentes (do formulário) ficam pagas pelo fundo
    ls.forEach((i) => { const antiga = !entSet.has(i) && L.sta[i] !== "Pago"; mudar.set(L.id[i], antiga ? { "Estado Fundo": "Fechado", ...pagaPeloFundo(id, L.val[i]) } : { "Estado Fundo": "Fechado" });
      lg("Lançamentos", L.id[i], "Estado Fundo", L.est[i] + (antiga ? " / " + L.sta[i] : ""), "Fechado" + (antiga ? " / Pago (Fundo de Maneio)" : ""), "Fechar fundo de maneio", a.apto ? "" : "override: " + texto(ciclo.Motivo_Override_Reposicao)); });
    escrever();
    const reg: Registo = { ...resumoCiclo(id, ents), Data_Fecho: quando.slice(0, 10), Fechado_Por: utilizador };
    // Reposição (fundo fixo): nova requisição «Fundo Maneio» Pendente para o mesmo gestor, pelo valor justificado; segue
    // o ciclo normal (despacho → saída) e, paga, aparece como entrega por abrir do próximo fundo
    let repos = "";
    if (p.reposicao === true) {
      const v = Number(p.valor_reposicao) > 0 ? Number(p.valor_reposicao) : justificado / 100;
      if (!(v > 0)) return erro("VALIDACAO", "Não há valor justificado para repor.");
      const ent = ents[0];
      repos = novoLancamento({ Data: quando.slice(0, 10), Empresa: empresa, Sector: texto(col("Sector")[ent]), Categoria: L.cat[ent], "Tipo de Custo": texto(col("Tipo de Custo")[ent]),
        "Requisitado Por": gestor, Fornecedor: texto(col("Fornecedor")[ent]), "Descrição": "Reposição do fundo de maneio " + id, Valor: v, Status: "Pendente", Prioridade: texto(col("Prioridade")[ent]),
        Obs: "Reposição do fundo " + id + " (fechado no site)" });
      reg.Nr_Requisicao_Reposicao = repos;
      lg("Lançamentos", repos, "Reposição", "", v + " · " + gestor, "Requisitar reposição do fundo de maneio", "", id);
    } else if (texto(p.nr_requisicao_reposicao)) reg.Nr_Requisicao_Reposicao = texto(p.nr_requisicao_reposicao);
    const res = upsert(workbook, "tbl_FundosCiclos", [reg]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    registarLog(workbook, log); r.alterados = ls.length; r.estado = "Fechado"; r.novos = repos ? 1 : 0;
    return erro("OK", "Fundo " + id + " fechado" + (a.apto ? "" : " por override") + " (" + ls.length + " lançamento(s))" + (repos ? "; requisição de reposição criada (Pendente, para despachar)." : "."));
  }
  return erro("PEDIDO_INVALIDO", "accao deve ser gravar, reforco, gestor, nova_despesa, documentos, controlo, fechar ou reabrir.");
}

// Uma leitura por tabela (cabeçalho + corpo). Fora do ciclo da consulta: cada tabela pedida é lida uma única vez.
function lerTabelaInteira(t: ExcelScript.Table): Valor[][] {
  return t.getRange().getValues() as Valor[][];
}

// ---------- Empréstimos ----------
// emprestimo.gravar (o site envia base.emprestimo), campo «accao»:
//  gravar          — cria ou altera o contrato (tbl_Emprestimos) e o plano (tbl_EmprestimoParcelas). Nº EMP000001 atribuído
//                    aqui (GerarNumeroEmprestimo). Com pagamentos ligados, o plano e os valores já não mudam (use replanear).
//  replanear       — revisão de taxa / novo plano do banco: as parcelas a partir de uma data e sem pagamentos ficam
//                    Anuladas (histórico) e entram as novas (Origem «Replaneado»), com motivo.
//  anular          — anula um contrato sem pagamentos ligados (com motivo).
//  ligar           — liga pagamentos: débitos/créditos do extracto (ficam conciliados em tbl_ConciliacaoBancaria, Tipo_Documento
//                    «emprestimo»), despesas pagas por despacho, descontos no salário (colaboradores) ou prestações anteriores
//                    ao sistema (reconhecimento, com motivo).
//  desligar        — remove ligações (e a conciliação do movimento), com motivo.
// Tudo fica no tbl_log. Períodos de conciliação fechados não se alteram.
const TIPOS_EMP = ["Empréstimo bancário", "Descoberto / conta corrente", "Empréstimo a colaborador"];
const COMPONENTES_EMP = ["Prestação", "Capital", "Juros", "Imposto de selo", "Mora", "Desembolso"];
function emprestimo(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const accao = texto(p.accao), utilizador = texto(p.utilizador), quando = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 16), hoje = quando.slice(0, 10);
  const erro = (codigo: string, mensagem: string) => ({ codigo, mensagem });
  const log: EntradaLog[] = [];
  const lg = (tabela: string, chave: string, campo: string, anterior: string, novo: string, operacao: string, motivo = "", resultado = "") =>
    log.push({ tabela, chave, campo, anterior: anterior.slice(0, 250), novo: novo.slice(0, 250), operacao, motivo, resultado, utilizador });
  const te = abrir(workbook, "tbl_Emprestimos", true), tp = abrir(workbook, "tbl_EmprestimoParcelas", true), tg = abrir(workbook, "tbl_EmprestimoPagamentos", true);
  if (typeof te === "string" || !te || typeof tp === "string" || !tp || typeof tg === "string" || !tg) return erro("ESTRUTURA", "Não foi possível abrir as tabelas de empréstimos.");
  const emps = corpo(te).map((l) => objecto(te.cab, l)), parcs = corpo(tp).map((l) => objecto(tp.cab, l)), pags = corpo(tg).map((l) => objecto(tg.cab, l));
  const empI = new Map<string, number>(); emps.forEach((e, i) => empI.set(texto(e.ID_Emprestimo), i));
  const ligadasDe = (id: string) => pags.filter((g) => texto(g.ID_Emprestimo) === id);
  const SIM = (v: unknown) => /^sim$/i.test(texto(v));
  const validarParcelas = (ps: Registo[], capital: number, descoberto: boolean): string => {
    if (descoberto) return ps.length ? "Um descoberto não tem plano de prestações." : "";
    if (!ps.length) return "O plano não tem prestações.";
    if (ps.length > 600) return "Plano com demasiadas prestações (máx. 600).";
    let ant = "", soma = 0;
    for (let k = 0; k < ps.length; k++) {
      const x = ps[k], d = isoData(x.data);
      if (!d) return "Prestação " + (k + 1) + ": data inválida.";
      if (ant && d < ant) return "Prestação " + (k + 1) + ": datas fora de ordem.";
      for (const c of ["capital", "juros", "selo", "prestacao"]) if (!(Number(x[c]) >= 0)) return "Prestação " + (k + 1) + ": " + c + " inválido.";
      if (Math.abs(Number(x.prestacao) - Number(x.capital) - Number(x.juros) - Number(x.selo)) >= 1) return "Prestação " + (k + 1) + ": prestação ≠ capital + juros + selo.";
      ant = d; soma += cent(x.capital);
    }
    if (Math.abs(soma - cent(capital)) > 100) return "O capital das prestações (" + soma / 100 + ") difere do capital do empréstimo (" + capital + ").";
    return "";
  };
  const linhasParcela = (id: string, ps: Registo[], desde: number, origem: string): Registo[] => ps.map((x, k) => ({ ID_Parcela: id + "|" + String(desde + k).padStart(3, "0"), ID_Emprestimo: id, Nr_Parcela: desde + k,
    Tipo_Parcela: texto(x.tipo) || "Normal", Data_Vencimento: isoData(x.data), Prestacao: Number(x.prestacao), Capital: Number(x.capital), Juros: Number(x.juros), Imposto_Selo: Number(x.selo),
    Saldo_Capital: Number(x.saldo) || 0, Origem: origem, Anulada: "Não", Utilizador: utilizador, Data_Actualizacao: quando }));

  if (accao === "gravar") {
    const e = (p.emprestimo ?? {}) as Registo, ps = (Array.isArray(p.parcelas) ? p.parcelas : []) as Registo[];
    let id = texto(e.ID_Emprestimo);
    const tipo = texto(e.Tipo), desc = /descoberto/i.test(tipo), conced = /colaborador/i.test(tipo);
    if (TIPOS_EMP.indexOf(tipo) < 0) return erro("VALIDACAO", "Tipo de empréstimo inválido.");
    if (!texto(e.Empresa) || !texto(e.Banco)) return erro("VALIDACAO", conced ? "Indique a empresa e o colaborador." : "Indique a empresa e o banco.");
    if (!(Number(e.Taxa_Juro) >= 0)) return erro("VALIDACAO", "Taxa de juro inválida.");
    if (desc ? !(Number(e.Limite) > 0) : !(Number(e.Capital) > 0)) return erro("VALIDACAO", desc ? "Indique o limite do descoberto." : "O capital deve ser superior a zero.");
    if (!isoData(e.Data_Contratacao)) return erro("VALIDACAO", "Data de contratação inválida.");
    if (!desc && (!isoData(e.Primeiro_Pagamento) || isoData(e.Primeiro_Pagamento) < isoData(e.Data_Contratacao))) return erro("VALIDACAO", "O primeiro pagamento não pode ser anterior à contratação.");
    if (!desc && isoData(e.Data_Vencimento) && isoData(e.Data_Vencimento) < isoData(e.Primeiro_Pagamento)) return erro("VALIDACAO", "O vencimento deve ser posterior ao primeiro pagamento.");
    const existe = id ? empI.get(id) : undefined;
    if (id && existe === undefined) return erro("VALIDACAO", "Empréstimo " + id + " não existe.");
    const antes = existe !== undefined ? emps[existe] : null, ligs = id ? ligadasDe(id) : [];
    if (antes && /anulad/i.test(texto(antes.Estado))) return erro("VALIDACAO", "O empréstimo " + id + " está anulado.");
    const FIXOS = ["Tipo", "Empresa", "Capital", "Moeda", "Taxa_Juro", "Base_Dias", "Imposto_Selo_Pct", "Metodo", "Periodicidade", "Data_Contratacao", "Primeiro_Pagamento", "Carencia_Meses", "Data_Vencimento", "N_Parcelas"];
    if (antes && ligs.length) {
      const mudou = FIXOS.filter((c) => Object.prototype.hasOwnProperty.call(e, c) && String(celula(c, e[c])) !== String(celula(c, antes[c])) && !(DATAS.indexOf(c) >= 0 && isoData(e[c]) === isoData(antes[c])));
      if (mudou.length || ps.length) return erro("VALIDACAO", "O empréstimo já tem pagamentos ligados: o plano e as condições (" + (mudou.join(", ") || "parcelas") + ") só mudam por «Replanear» (com motivo).");
    } else if (!desc) { const v = validarParcelas(ps, Number(e.Capital), false); if (v) return erro("VALIDACAO", v); }
    if (!id) id = "EMP" + String(emps.reduce((m, x) => Math.max(m, Number(texto(x.ID_Emprestimo).replace(/\D/g, "")) || 0), 0) + 1).padStart(6, "0");
    const reg: Registo = { ...e, ID_Emprestimo: id, Estado: "Activo", Sentido: conced ? "Concedido" : "Obtido", N_Parcelas: desc ? 0 : ps.length || (antes ? antes.N_Parcelas : 0),
      Origem_Plano: texto(e.Origem_Plano) || (antes ? texto(antes.Origem_Plano) : ""), Utilizador: utilizador, Data_Actualizacao: quando };
    for (const c of Object.keys(reg)) if (te.cab.indexOf(c) < 0 && TABELAS.tbl_Emprestimos.colunas.indexOf(c) < 0) delete reg[c];
    const res = upsert(workbook, "tbl_Emprestimos", [reg]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    if (!ligs.length && !desc) {
      apagar(tp, parcs.map((x, i) => (texto(x.ID_Emprestimo) === id ? i : -1)).filter((i) => i >= 0));
      acrescentar(tp, linhasParcela(id, ps, 1, texto(e.Origem_Plano) || "Gerado"));
    }
    lg("tbl_Emprestimos", id, "Contrato", antes ? "(alterado)" : "", [tipo, texto(e.Empresa), texto(e.Banco), texto(e.Capital || e.Limite), texto(e.Taxa_Juro) + "%", texto(e.Metodo), ps.length + " prestações"].join(" · "), antes ? "Alterar empréstimo" : "Registar empréstimo");
    registarLog(workbook, log); r.novos = res.novos; r.alterados = res.alterados; r.estado = id;
    return erro("OK", "Empréstimo " + id + " gravado" + (ps.length ? " com " + ps.length + " prestações" : "") + ".");
  }

  const id = texto(p.id_emprestimo), k = empI.get(id);
  if (k === undefined) return erro("VALIDACAO", "Empréstimo " + id + " não existe.");
  const emp = emps[k], anulado = /anulad/i.test(texto(emp.Estado)), conced = texto(emp.Sentido) === "Concedido";
  const parcelasDe = parcs.map((x, i) => ({ x, i })).filter((o) => texto(o.x.ID_Emprestimo) === id);

  if (accao === "anular") {
    if (anulado) return erro("OK", "Já estava anulado.");
    if (texto(p.motivo).length < 5) return erro("VALIDACAO", "Indique o motivo da anulação.");
    if (ligadasDe(id).length) return erro("VALIDACAO", "O empréstimo tem pagamentos ligados: desligue-os antes de o anular.");
    const res = upsert(workbook, "tbl_Emprestimos", [{ ID_Emprestimo: id, Estado: "Anulado", Motivo_Anulacao: texto(p.motivo), Utilizador: utilizador, Data_Actualizacao: quando }]);
    if (res.erro) return erro("ESTRUTURA", res.erro);
    lg("tbl_Emprestimos", id, "Estado", texto(emp.Estado), "Anulado", "Anular empréstimo", texto(p.motivo));
    registarLog(workbook, log); r.alterados = 1;
    return erro("OK", "Empréstimo " + id + " anulado.");
  }
  if (anulado) return erro("VALIDACAO", "O empréstimo " + id + " está anulado.");

  if (accao === "replanear") {
    const desde = isoData(p.desde), ps = (Array.isArray(p.parcelas) ? p.parcelas : []) as Registo[], motivo = texto(p.motivo);
    if (!desde) return erro("VALIDACAO", "Indique a data a partir da qual o plano muda.");
    if (motivo.length < 5) return erro("VALIDACAO", "Indique o motivo (ex.: revisão da taxa, novo plano do banco).");
    const comPag = new Set(ligadasDe(id).map((g) => texto(g.ID_Parcela)));
    const sai = parcelasDe.filter((o) => !SIM(o.x.Anulada) && isoData(o.x.Data_Vencimento) >= desde);
    if (sai.some((o) => comPag.has(texto(o.x.ID_Parcela)))) return erro("VALIDACAO", "Há prestações a partir de " + desde + " com pagamentos ligados: escolha uma data posterior ou desligue-os.");
    if (ps.some((x) => isoData(x.data) < desde)) return erro("VALIDACAO", "As novas prestações têm de vencer a partir de " + desde + ".");
    const ficam = parcelasDe.filter((o) => !SIM(o.x.Anulada) && isoData(o.x.Data_Vencimento) < desde), capFica = ficam.reduce((t, o) => t + cent(o.x.Capital), 0);
    const v = validarParcelas(ps, cent(emp.Capital) / 100 - capFica / 100, false); if (v) return erro("VALIDACAO", v);
    for (const o of sai) escreverLinhas(tp, o.i, [tp.cab.map((c, j) => (c === "Anulada" ? "Sim" : c === "Observacoes" ? "Replaneado: " + motivo.slice(0, 80) : celula(c, o.x[c] as unknown) as Valor))]);
    const nr = parcelasDe.reduce((m, o) => Math.max(m, Number(o.x.Nr_Parcela) || 0), 0) + 1;
    acrescentar(tp, linhasParcela(id, ps, nr, "Replaneado"));
    const mud: Registo = { ID_Emprestimo: id, Utilizador: utilizador, Data_Actualizacao: quando, N_Parcelas: ficam.length + ps.length };
    if (texto(p.taxa) && Number(p.taxa) >= 0) { mud.Taxa_Juro = Number(p.taxa); lg("tbl_Emprestimos", id, "Taxa_Juro", texto(emp.Taxa_Juro), texto(p.taxa), "Revisão da taxa", motivo); }
    upsert(workbook, "tbl_Emprestimos", [mud]);
    lg("tbl_EmprestimoParcelas", id, "Plano", sai.length + " prestação(ões) desde " + desde, ps.length + " nova(s)", "Replanear empréstimo", motivo);
    registarLog(workbook, log); r.novos = ps.length; r.alterados = sai.length;
    return erro("OK", "Plano de " + id + " revisto: " + sai.length + " prestação(ões) anuladas, " + ps.length + " nova(s).");
  }

  if (accao === "ligar") {
    const ligs = (Array.isArray(p.ligacoes) ? p.ligacoes : []) as Registo[];
    if (!ligs.length || ligs.length > 100) return erro("VALIDACAO", "Indique entre 1 e 100 ligações.");
    const parcValidas = new Map(parcelasDe.filter((o) => !SIM(o.x.Anulada)).map((o) => [texto(o.x.ID_Parcela), o.x]));
    const jaLigado = new Set(pags.map((g) => texto(g.Tipo_Origem) + "|" + texto(g.ID_Origem) + "|" + texto(g.ID_Parcela) + "|" + texto(g.Componente)));
    const origensUsadas = new Map<string, string>(); pags.forEach((g) => { if (texto(g.Tipo_Origem) === "movimento" || texto(g.Tipo_Origem) === "despesa") origensUsadas.set(texto(g.Tipo_Origem) + "|" + texto(g.ID_Origem), texto(g.ID_Emprestimo)); });
    const movIds = ligs.filter((l) => texto(l.Tipo_Origem) === "movimento").map((l) => texto(l.ID_Origem));
    const bloq = movimentosEmPeriodoFechado(workbook, movIds);
    if (bloq.length) return erro("PERIODO_FECHADO", "O período " + bloq.join(", ") + " está fechado. Reabra-o (com motivo) antes de ligar.");
    const movs = new Map<string, Registo>();
    if (movIds.length) {
      const tm = abrir(workbook, "tbl_MovimentosBancarios", false);
      if (!tm || typeof tm === "string") return erro("ESTRUTURA", "Não há movimentos bancários na base.");
      const ids = coluna(tm, "ID_Movimento"), alvo = new Set(movIds);
      ids.forEach((m, i) => { if (alvo.has(m)) movs.set(m, objecto(tm.cab, tm.folha.getRangeByIndexes(tm.l0 + i, tm.c0, 1, tm.cab.length).getValues()[0] as Valor[])); });
    }
    const tcb = abrir(workbook, "tbl_ConciliacaoBancaria", true);
    if (typeof tcb === "string" || !tcb) return erro("ESTRUTURA", String(tcb));
    const conciliados = new Set(coluna(tcb, "ID_Movimento"));
    let despesas: Set<string> | null = null;
    const porMov = new Map<string, number>(), porParcela = new Map<string, number>();
    let seq = pags.filter((g) => texto(g.ID_Emprestimo) === id).reduce((m, g) => Math.max(m, Number(texto(g.ID_Ligacao).split("-").pop()) || 0), 0);
    const novos: Registo[] = [], concs: Registo[] = [];
    ligs.forEach((l, n) => {
      const onde = "ligação " + (n + 1) + ": ", to = texto(l.Tipo_Origem), io = texto(l.ID_Origem), comp = texto(l.Componente), pa = texto(l.ID_Parcela), v = Number(l.Valor);
      if (COMPONENTES_EMP.indexOf(comp) < 0) { r.erros.push(onde + "componente inválido"); return; }
      if (pa && !parcValidas.has(pa)) { r.erros.push(onde + "a prestação " + pa + " não é deste empréstimo"); return; }
      if (!pa && comp !== "Desembolso" && comp !== "Juros" && comp !== "Imposto de selo" && comp !== "Mora") { r.erros.push(onde + "indique a prestação"); return; }
      if (!(v > 0)) { r.erros.push(onde + "valor inválido"); return; }
      if (jaLigado.has(to + "|" + io + "|" + pa + "|" + comp)) { r.erros.push(onde + "já estava ligado"); return; }
      let data = isoData(l.Data), desc = texto(l.Descricao);
      if (to === "movimento") {
        const m = movs.get(io);
        if (!m) { r.erros.push(onde + "movimento " + io + " não está na base"); return; }
        if (conciliados.has(io)) { r.erros.push(onde + "o movimento " + io + " já está conciliado com outro documento"); return; }
        if (origensUsadas.has("movimento|" + io) && origensUsadas.get("movimento|" + io) !== id) { r.erros.push(onde + "o movimento já está ligado ao empréstimo " + origensUsadas.get("movimento|" + io)); return; }
        const val = Number(m.Valor), entrada = comp === "Desembolso" ? !conced : conced;
        if (entrada ? !(val > 0) : !(val < 0)) { r.erros.push(onde + (entrada ? "esperava um crédito (entrada) no banco" : "esperava um débito (saída) no banco")); return; }
        porMov.set(io, (porMov.get(io) ?? 0) + cent(v));
        data = isoData(m.Data_Movimento); desc = texto(m.Descricao);
        concs.push({ ID_Conciliacao: "emprestimo|" + id + "-" + String(seq + novos.length + 1).padStart(4, "0"), ID_Movimento: io, Tipo_Documento: "emprestimo", ID_Documento: pa || id, Documento: id + (pa ? " prestação " + pa.split("|")[1] : "") + " · " + comp,
          Valor: v, Data_Banco: data, Valor_Banco: val, Descritivo_Banco: desc.slice(0, 200), Conta: texto(m.Conta), Pontos: 100, Motivos: comp + " de " + texto(emp.Banco), Metodo: "empréstimo", Utilizador: utilizador, Data_Importacao: new Date().toISOString() });
      } else if (to === "despesa") {
        if (!despesas) { const tl = abrir(workbook, "Lançamentos", false); despesas = new Set(tl && typeof tl !== "string" ? coluna(tl, "ID_Despesa") : []); }
        if (!despesas.has(io)) { r.erros.push(onde + "despesa " + io + " não está em Lançamentos"); return; }
        if (origensUsadas.has("despesa|" + io) && origensUsadas.get("despesa|" + io) !== id) { r.erros.push(onde + "a despesa já está ligada ao empréstimo " + origensUsadas.get("despesa|" + io)); return; }
      } else if (to === "desconto") {
        if (!conced) { r.erros.push(onde + "descontos no salário só em empréstimos a colaboradores"); return; }
        if (!data || !desc) { r.erros.push(onde + "indique a data e a referência do desconto (mês do salário)"); return; }
      } else if (to === "anterior") {
        if (desc.length < 5) { r.erros.push(onde + "indique o motivo (ex.: paga antes do início do sistema)"); return; }
        if (!data) data = hoje;
      } else { r.erros.push(onde + "origem inválida (movimento, despesa, desconto ou anterior)"); return; }
      if (pa && comp !== "Mora") porParcela.set(pa, (porParcela.get(pa) ?? 0) + cent(v));
      novos.push({ ID_Ligacao: "LIG-" + id + "-" + String(seq + novos.length + 1).padStart(4, "0"), ID_Emprestimo: id, ID_Parcela: pa, Componente: comp, Tipo_Origem: to, ID_Origem: io || to, Data: data, Valor: v,
        Descricao: desc.slice(0, 200), Utilizador: utilizador, Data_Registo: quando });
    });
    // Um movimento liga-se pelo valor total; uma prestação não recebe mais do que vale
    movs.forEach((m, io) => { const s = porMov.get(io); if (s !== undefined && s !== Math.abs(cent(m.Valor))) r.erros.push("movimento " + io + ": as ligações (" + s / 100 + ") têm de somar o valor do banco (" + Math.abs(Number(m.Valor)) + ")"); });
    porParcela.forEach((s, pa) => { const x = parcValidas.get(pa) as Registo, ja = pags.filter((g) => texto(g.ID_Parcela) === pa && texto(g.Componente) !== "Mora").reduce((t, g) => t + cent(g.Valor), 0);
      if (s + ja > cent(x.Prestacao) + 100) r.erros.push("prestação " + pa + ": pagamentos (" + (s + ja) / 100 + ") acima da prestação (" + Number(x.Prestacao) + ") — a diferença é mora?"); });
    if (r.erros.length) return erro("VALIDACAO", r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : ""));
    acrescentar(tg, novos);
    if (concs.length) acrescentar(tcb, concs.map((c, i) => ({ ...c, ID_Conciliacao: "emprestimo|" + (novos.filter((x) => x.Tipo_Origem === "movimento")[i] as Registo).ID_Ligacao })));
    for (const g of novos) lg("tbl_EmprestimoPagamentos", texto(g.ID_Ligacao), "Pagamento", "", [texto(g.ID_Parcela) || id, texto(g.Componente), texto(g.Valor), texto(g.Tipo_Origem) + " " + texto(g.ID_Origem)].join(" · "), "Ligar pagamento de empréstimo", texto(g.Tipo_Origem) === "anterior" ? texto(g.Descricao) : "");
    registarLog(workbook, log); r.novos = novos.length; r.ligacoes = concs.length;
    return erro("OK", novos.length + " pagamento(s) ligado(s) a " + id + (concs.length ? " (" + concs.length + " movimento(s) conciliados)" : "") + ".");
  }

  if (accao === "desligar") {
    const alvo = new Set(((Array.isArray(p.ligacoes) ? p.ligacoes : []) as unknown[]).map((x) => texto(x)));
    if (!alvo.size) return erro("VALIDACAO", "Indique as ligações a desligar.");
    if (texto(p.motivo).length < 5) return erro("VALIDACAO", "Indique o motivo.");
    const ind = pags.map((g, i) => (alvo.has(texto(g.ID_Ligacao)) && texto(g.ID_Emprestimo) === id ? i : -1)).filter((i) => i >= 0);
    if (ind.length !== alvo.size) return erro("VALIDACAO", "Há ligações que não são deste empréstimo.");
    const movIds = ind.filter((i) => texto(pags[i].Tipo_Origem) === "movimento").map((i) => texto(pags[i].ID_Origem));
    const bloq = movimentosEmPeriodoFechado(workbook, movIds);
    if (bloq.length) return erro("PERIODO_FECHADO", "O período " + bloq.join(", ") + " está fechado. Reabra-o (com motivo) antes de desligar.");
    const tcb = abrir(workbook, "tbl_ConciliacaoBancaria", false);
    if (tcb && typeof tcb !== "string") { const ids = coluna(tcb, "ID_Conciliacao"); apagar(tcb, ids.map((x, i) => (x.indexOf("emprestimo|") === 0 && alvo.has(x.slice(11)) ? i : -1)).filter((i) => i >= 0)); }
    for (const i of ind) lg("tbl_EmprestimoPagamentos", texto(pags[i].ID_Ligacao), "Pagamento", [texto(pags[i].ID_Parcela), texto(pags[i].Componente), texto(pags[i].Valor), texto(pags[i].Tipo_Origem) + " " + texto(pags[i].ID_Origem)].join(" · "), "", "Desligar pagamento de empréstimo", texto(p.motivo));
    apagar(tg, ind);
    registarLog(workbook, log); r.alterados = ind.length;
    return erro("OK", ind.length + " ligação(ões) removida(s).");
  }
  return erro("PEDIDO_INVALIDO", "accao deve ser gravar, replanear, anular, ligar ou desligar.");
}
// Tolerância (MZN) para um fundo ser apto: tblConfiguracoes «Fundo_Tolerancia_MZN»; zero por omissão.
function toleranciaFundo(workbook: ExcelScript.Workbook): number {
  const t = abrir(workbook, "tblConfiguracoes", false);
  if (!t || typeof t === "string") return 0;
  const i = coluna(t, "Chave").indexOf("Fundo_Tolerancia_MZN");
  return i < 0 ? 0 : Math.max(0, Number(coluna(t, "Valor")[i]) || 0);
}

// ---------- Despachos agrupados ----------
const DESPACHO_ACCOES: Record<string, string[]> = {
  guardar: ["Em preparação"], enviar: ["Em preparação"], devolver: ["Por Aprovar"], aprovar: ["Por Aprovar"],
  desembolsar: ["Aprovado"], saida: ["Aprovado", "Desembolsado"], anular: ["Em preparação", "Por Aprovar", "Aprovado"],
};
const MEIOS_DESPACHO = ["Cheque", "Transferência"];
// Campos da tabela Lançamentos que o despacho actualiza (só valores; a estrutura não muda)
const L_DATAS = ["Data", "Data de Despacho", "Data de Saída"], L_TEXTO = ["Nr de Despacho", "Ref. Pagamento", "Nr de Conta", "ID_Conta"];
const isoData = (v: unknown): string => {
  if (typeof v === "string" && /^\d{5}(\.\d+)?$/.test(v.trim())) v = Number(v);
  if (typeof v === "number" && v > 1000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  const m = texto(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[1] + "-" + m[2] + "-" + m[3] : "";
};

// Localiza as despesas na tabela Lançamentos (ID_Despesa; «NR-<n>» pelo Nr). Só leitura.
// Despesas da categoria Salário(s) referidas por pagamentos (ID_Pagamento → ID_Despesa) ou directamente (ID_Despesa / NR-…).
// Só se conciliam no separador Salários (banco.conciliar_salarios).
function despesasSalariais(workbook: ExcelScript.Workbook, docs: { tipo: string; id: string }[]): { salariais: Set<string>; despesaDe: Map<string, string>; valor: Map<string, number>; erro: string } {
  const despesaDe = new Map<string, string>(), salariais = new Set<string>(), valor = new Map<string, number>();
  const pags = docs.filter((d) => d.tipo === "pagamento");
  if (pags.length) {
    const tp = abrir(workbook, "tblPagamentos", false);
    if (tp && typeof tp !== "string") { const [ip, idp, vp] = colunas(tp, ["ID_Pagamento", "ID_Despesa", "Valor_Pagamento"]); ip.forEach((id, i) => { if (id) { despesaDe.set("pagamento|" + id, idp[i]); valor.set("pagamento|" + id, cent(vp[i])); } }); }
  }
  for (const d of docs) if (d.tipo === "despesa") despesaDe.set("despesa|" + d.id, d.id);
  const tl = abrir(workbook, "Lançamentos", false);
  if (typeof tl === "string" || !tl) return { salariais, despesaDe, valor, erro: tl ? String(tl) : "" };
  const norm = (v: unknown) => texto(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const cat = new Map<string, string>(), val = new Map<string, number>();
  const ids = coluna(tl, "ID_Despesa"), cats = coluna(tl, "Categoria"), vals = coluna(tl, "Valor"), nrs = tl.cab.indexOf("Nr") >= 0 ? coluna(tl, "Nr") : [];
  ids.forEach((id, i) => { if (id) { cat.set(id, cats[i]); val.set(id, cent(vals[i])); } });
  nrs.forEach((nr, i) => { if (nr) { cat.set("NR-" + nr, cats[i]); val.set("NR-" + nr, cent(vals[i])); } });
  for (const d of docs) {
    const k = d.tipo + "|" + d.id, idd = despesaDe.get(k) ?? "";
    if (idd && /^salari/.test(norm(cat.get(idd)))) salariais.add(k);
    if (d.tipo === "despesa" && val.has(idd)) valor.set(k, val.get(idd) as number);
  }
  return { salariais, despesaDe, valor, erro: "" };
}
function localizarDespesas(workbook: ExcelScript.Workbook, ids: string[]): { tab: Tab; linha: Map<string, number>; status: string[]; nrDespacho: string[]; erro: string } | string {
  const tab = abrir(workbook, "Lançamentos", false);
  if (typeof tab === "string") return tab;
  if (!tab) return "A tabela Lançamentos não existe no livro.";
  const porId = new Map<string, number>(), porNr = new Map<string, number>();
  coluna(tab, "ID_Despesa").forEach((k, i) => { if (k && !porId.has(k)) porId.set(k, i); });
  if (ids.some((id) => id.indexOf("NR-") === 0)) coluna(tab, "Nr").forEach((k, i) => { if (k && !porNr.has(k)) porNr.set(k, i); });
  const linha = new Map<string, number>(), faltam: string[] = [];
  for (const id of ids) {
    const i = id.indexOf("NR-") === 0 ? porNr.get(id.slice(3)) : porId.get(id);
    if (i === undefined) faltam.push(id); else linha.set(id, i);
  }
  let erro = faltam.length ? faltam.length + " despesa(s) não encontradas em Lançamentos (ex.: " + faltam[0] + ")." : "";
  // Despesas pagas por um fundo de maneio («ID Fundo», categoria ≠ Fundo Maneio) nunca entram em despachos nem saídas do banco
  if (!erro && tab.cab.indexOf("ID Fundo") >= 0) {
    const fundos = coluna(tab, "ID Fundo"), cats = coluna(tab, "Categoria");
    const emFundo = ids.filter((id) => { const i = linha.get(id); return i !== undefined && fundos[i] && !/^fundo( de)? maneio/i.test(cats[i].normalize("NFD").replace(/[\u0300-\u036f]/g, "")); });
    if (emFundo.length) erro = emFundo.length + " despesa(s) já pagas pelo fundo de maneio " + fundos[linha.get(emFundo[0]) as number] + " (ex.: " + emFundo[0] + "): não se despacham nem saem do banco.";
  }
  return { tab, linha, status: coluna(tab, "Status"), nrDespacho: coluna(tab, "Nr de Despacho"), erro };
}
// Escreve valores célula a célula (as colunas de fórmulas da tabela não são tocadas).
function escreverDespesas(tab: Tab, linha: Map<string, number>, mudancas: Map<string, Registo>) {
  mudancas.forEach((campos, id) => {
    const i = linha.get(id);
    if (i === undefined) return;
    for (const c of Object.keys(campos)) {
      const j = tab.cab.indexOf(c);
      if (j < 0) continue;
      const rg = tab.folha.getRangeByIndexes(tab.l0 + i, tab.c0 + j, 1, 1), v = campos[c];
      if (L_DATAS.indexOf(c) >= 0) { rg.setNumberFormat("dd/mm/yyyy"); rg.setValues([[texto(v) ? serie(v, false) : ""]]); }
      else if (L_DATA_HORA.indexOf(c) >= 0) { rg.setNumberFormat("dd/mm/yyyy hh:mm"); rg.setValues([[texto(v) ? serie(v, true) : ""]]); }
      else if (L_TEXTO.indexOf(c) >= 0) { rg.setNumberFormat("@"); rg.setValues([[texto(v)]]); }
      else rg.setValues([[v === null || v === undefined ? "" : (v as Valor)]]);
    }
  });
}

function despacho(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const accao = texto(p.accao), agora = new Date().toISOString(), hoje = agora.slice(0, 10), utilizador = texto(p.utilizador);
  if (!DESPACHO_ACCOES[accao]) return { codigo: "PEDIDO_INVALIDO", mensagem: "accao desconhecida: " + accao };
  const cab = (p.despacho ?? {}) as Registo;
  const id = texto(p.ID_Despacho) || texto(cab.ID_Despacho);
  if (!id || id.length > 60) return { codigo: "PEDIDO_INVALIDO", mensagem: "ID_Despacho em falta." };
  const td = abrir(workbook, "tbl_Despachos", true), tl = abrir(workbook, "tbl_DespachoLinhas", true);
  if (typeof td === "string" || !td) return { codigo: "ESTRUTURA", mensagem: String(td) };
  if (typeof tl === "string" || !tl) return { codigo: "ESTRUTURA", mensagem: String(tl) };
  const despachos = corpo(td).map((l) => objecto(td.cab, l)).filter((d) => texto(d.ID_Despacho));
  const todas = corpo(tl).map((l, i) => ({ ...objecto(tl.cab, l), __i: i } as Registo)).filter((l) => texto(l.ID_Linha));
  const d = despachos.filter((x) => texto(x.ID_Despacho) === id)[0] ?? null;
  const estado = d ? texto(d.Estado) : "";
  if (!d && accao !== "guardar") return { codigo: "DESPACHO_INEXISTENTE", mensagem: "Despacho " + id + " não encontrado." };
  if (d && DESPACHO_ACCOES[accao].indexOf(estado) < 0) return { codigo: "ESTADO", mensagem: "O despacho " + texto(d.Nr_Despacho) + " está «" + estado + "»: não permite «" + accao + "»." };
  const minhas = todas.filter((l) => texto(l.ID_Despacho) === id);
  const vivas = minhas.filter((l) => texto(l.Estado_Linha) !== "Retirada");
  const mudLanc = new Map<string, Registo>(), mudLinhas: Registo[] = [];
  const mudar = (idDespesa: string, campos: Registo) => mudLanc.set(idDespesa, { ...(mudLanc.get(idDespesa) ?? {}), ...campos });
  const linhaDe = (idDespesa: string) => minhas.filter((l) => texto(l.ID_Despesa) === idDespesa)[0];
  const total = (ls: Registo[]) => ls.reduce((s, l) => s + cent(l.Valor), 0) / 100;
  let novoDespacho: Registo = d ? { ...d } : {};
  delete novoDespacho.__i;

  if (accao === "guardar") {
    const linhas = (p.linhas ?? []) as Registo[];
    if (!Array.isArray(linhas) || linhas.length > LIMITE) return { codigo: "PEDIDO_INVALIDO", mensagem: "linhas deve ser uma lista (até " + LIMITE + ")." };
    const data = isoData(cab.Data_Despacho);
    if (!data) r.erros.push("Data_Despacho inválida");
    const ids = linhas.map((l) => texto(l?.ID_Despesa));
    ids.forEach((x, i) => { if (!x) r.erros.push("linha " + (i + 1) + ": ID_Despesa em falta"); if (ids.indexOf(x) !== i) r.erros.push("despesa repetida: " + x); });
    linhas.forEach((l, i) => { if (!(Number(l?.Valor) > 0)) r.erros.push("linha " + (i + 1) + ": Valor inválido"); });
    // Uma despesa só pode estar viva num despacho
    const outros = new Map<string, string>();
    const estadoDe = new Map(despachos.map((x) => [texto(x.ID_Despacho), texto(x.Estado)] as [string, string]));
    for (const l of todas) if (texto(l.ID_Despacho) !== id && texto(l.Estado_Linha) !== "Retirada" && estadoDe.get(texto(l.ID_Despacho)) !== "Anulado") outros.set(texto(l.ID_Despesa), texto(l.Nr_Despacho));
    for (const x of ids) if (outros.has(x)) r.erros.push("a despesa " + x + " já está no despacho " + outros.get(x));
    if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") };
    const loc = localizarDespesas(workbook, ids);
    if (typeof loc === "string") return { codigo: "ESTRUTURA", mensagem: loc };
    if (loc.erro) return { codigo: "DESPESA_INEXISTENTE", mensagem: loc.erro };
    loc.linha.forEach((i, x) => {
      if (texto(loc.status[i]).toLowerCase() !== "pendente") r.erros.push("a despesa " + x + " já não está Pendente (" + texto(loc.status[i]) + ")");
      else if (texto(loc.nrDespacho[i])) r.erros.push("a despesa " + x + " já tem o despacho " + texto(loc.nrDespacho[i]));
    });
    if (r.erros.length) return { codigo: "CONFLITO", mensagem: r.erros.slice(0, 5).join("; ") };
    let numero = d ? texto(d.Nr_Despacho) : "";
    if (!numero) {
      const ano = data.slice(0, 4); let max = 0;
      for (const n of loc.nrDespacho.concat(despachos.map((x) => texto(x.Nr_Despacho)))) { const m = texto(n).match(/^DES-(\d{4})-(\d+)$/i); if (m && m[1] === ano) max = Math.max(max, Number(m[2])); }
      numero = "DES-" + ano + "-" + String(max + 1).padStart(4, "0");
    }
    // Substitui as linhas do despacho: apaga as antigas e acrescenta as novas
    apagar(tl, minhas.map((l) => Number(l.__i)));
    acrescentar(tl, linhas.map((l, i) => ({ ID_Linha: id + "|" + texto(l.ID_Despesa), ID_Despacho: id, Nr_Despacho: numero, ID_Despesa: texto(l.ID_Despesa), Nr: texto(l.Nr),
      Requisicao: texto(l.Requisicao), Empresa: texto(l.Empresa), Fornecedor: texto(l.Fornecedor), Tipo_Custo: texto(l.Tipo_Custo), Valor: Number(l.Valor),
      Ordem: i + 1, Estado_Linha: "Incluída", Data_Actualizacao: agora })));
    const empresas = linhas.map((l) => texto(l.Empresa)).filter((e, i, a) => e && a.indexOf(e) === i);
    novoDespacho = { ...novoDespacho, ID_Despacho: id, Nr_Despacho: numero, Tipo: "Agrupado", Estado: "Em preparação", Data_Despacho: data, Descricao: texto(cab.Descricao),
      Observacoes: texto(cab.Observacoes), Total: total(linhas), N_Linhas: linhas.length, Empresas: empresas.join("; "), Utilizador: utilizador || texto(novoDespacho.Utilizador),
      Data_Criacao: d ? novoDespacho.Data_Criacao : agora, Data_Actualizacao: agora };
    const rd = upsert(workbook, "tbl_Despachos", [novoDespacho]);
    if (rd.erro) return { codigo: "ESTRUTURA", mensagem: rd.erro };
    r.novos = linhas.length; r.estado = "Em preparação"; r.nome_padronizado = numero;
    return { codigo: "OK", mensagem: numero + " guardado com " + linhas.length + " despesa(s)." };
  }

  const nr = texto(d?.Nr_Despacho);
  if (accao === "enviar") {
    if (!vivas.length) return { codigo: "VALIDACAO", mensagem: "O despacho não tem despesas." };
    // Conformidade: só se envia à Direcção com as despesas completas
    const locE = localizarDespesas(workbook, vivas.map((l) => texto(l.ID_Despesa)));
    if (typeof locE === "string") return { codigo: "ESTRUTURA", mensagem: locE };
    if (locE.erro) return { codigo: "DESPESA_INEXISTENTE", mensagem: locE.erro };
    const obrig = ["Fornecedor", "Empresa", "Categoria", "Tipo de Custo"].filter((c) => locE.tab.cab.indexOf(c) >= 0);
    const valsObrig = obrig.map((c) => coluna(locE.tab, c));
    locE.linha.forEach((i, id) => {
      const falta = obrig.filter((c, j) => !texto(valsObrig[j][i]));
      if (falta.length) r.erros.push("despesa " + id + ": falta " + falta.join(", "));
    });
    if (r.erros.length) return { codigo: "INCOMPLETA", mensagem: "Complete as despesas antes de enviar à Direcção — " + r.erros.slice(0, 5).join("; ") };
    for (const l of vivas) mudar(texto(l.ID_Despesa), { "Nr de Despacho": nr, "Data de Despacho": isoData(d?.Data_Despacho), "Estado do Despacho": "Por Aprovar" });
    novoDespacho = { ...novoDespacho, Estado: "Por Aprovar", Data_Envio: hoje };
  } else if (accao === "devolver") {
    for (const l of vivas) mudar(texto(l.ID_Despesa), { "Nr de Despacho": "", "Data de Despacho": "", "Estado do Despacho": "" });
    novoDespacho = { ...novoDespacho, Estado: "Em preparação", Data_Envio: "" };
  } else if (accao === "aprovar") {
    const por = texto(p.aprovado_por), ap = ((p.aprovadas ?? []) as unknown[]).map((x) => texto(x));
    const ret = new Map(((p.retiradas ?? []) as Registo[]).map((x) => [texto(x?.ID_Despesa), texto(x?.Motivo)] as [string, string]));
    if (!por) r.erros.push("aprovado_por em falta");
    if (!ap.length) r.erros.push("nenhuma despesa aprovada (anule o despacho)");
    for (const l of vivas) { const x = texto(l.ID_Despesa); if (ap.indexOf(x) < 0 && !ret.has(x)) r.erros.push("a despesa " + x + " não foi aprovada nem retirada"); }
    if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") };
    for (const l of vivas) {
      const x = texto(l.ID_Despesa);
      if (ret.has(x)) { mudLinhas.push({ ID_Linha: l.ID_Linha, Estado_Linha: "Retirada", Motivo: ret.get(x) || "Não aprovada", Data_Actualizacao: agora }); mudar(x, { "Nr de Despacho": "", "Data de Despacho": "", "Estado do Despacho": "" }); }
      else { mudLinhas.push({ ID_Linha: l.ID_Linha, Estado_Linha: "Aprovada", Data_Actualizacao: agora }); mudar(x, { "Estado do Despacho": "Aprovado", Status: "Aguardando Saída" }); }
    }
    novoDespacho = { ...novoDespacho, Estado: "Aprovado", Data_Aprovacao: hoje, Aprovado_Por: por, Total_Aprovado: total(vivas.filter((l) => !ret.has(texto(l.ID_Despesa)))) };
  } else if (accao === "desembolsar" || accao === "saida") {
    const pedidas = (p.linhas ?? []) as Registo[];
    if (!Array.isArray(pedidas) || !pedidas.length) return { codigo: "PEDIDO_INVALIDO", mensagem: "linhas em falta." };
    const pags: Registo[] = [], depois = new Map<string, string>();
    for (const q of pedidas) {
      const x = texto(q?.ID_Despesa), l = linhaDe(x), onde = "despesa " + x + ": ";
      if (!l) { r.erros.push(onde + "não pertence ao despacho"); continue; }
      if (accao === "desembolsar") {
        const meio = texto(q.Meio_Pagamento), ref = texto(q.Referencia), dt = isoData(q.Data_Desembolso);
        if (texto(l.Estado_Linha) !== "Aprovada") r.erros.push(onde + "não está aprovada por desembolsar");
        if (MEIOS_DESPACHO.indexOf(meio) < 0) r.erros.push(onde + "meio deve ser Cheque ou Transferência");
        if (!texto(q.ID_Conta)) r.erros.push(onde + "conta em falta");
        if (!ref) r.erros.push(onde + (meio === "Cheque" ? "nº do cheque em falta" : "código da transferência em falta"));
        if (!dt) r.erros.push(onde + "data do desembolso em falta");
        const idPag = "DSP|" + texto(l.ID_Linha);
        mudLinhas.push({ ID_Linha: l.ID_Linha, Estado_Linha: "Desembolsada", ID_Conta: texto(q.ID_Conta), Conta: texto(q.Conta), Banco: texto(q.Banco), Nr_Conta: texto(q.Nr_Conta),
          Meio_Pagamento: meio, Referencia: ref, Data_Desembolso: dt, ID_Pagamento: idPag, Data_Actualizacao: agora });
        mudar(x, { "F. de Pagamento": meio, "Ref. Pagamento": ref, "ID_Conta": texto(q.ID_Conta), "Nome do Banco": texto(q.Conta) || texto(q.Banco), "Nr de Conta": texto(q.Nr_Conta) });
        pags.push({ ID_Pagamento: idPag, ID_Despesa: x, Data_Pagamento: "", ID_Conta: texto(q.ID_Conta), Meio_Pagamento: meio, Referencia_Transaccao: ref,
          Valor_Pagamento: Number(l.Valor), Estado_Pagamento: "Registado", Data_Registo: agora, Observacoes: "Despacho " + nr + " · desembolso " + dt });
        depois.set(x, "Desembolsada");
      } else {
        const dt = isoData(q.Data_Saida);
        if (texto(l.Estado_Linha) !== "Desembolsada") r.erros.push(onde + "ainda não foi desembolsada");
        if (!dt) r.erros.push(onde + "data da saída bancária em falta");
        else if (dt < isoData(l.Data_Desembolso)) r.erros.push(onde + "a saída bancária é anterior ao desembolso");
        mudLinhas.push({ ID_Linha: l.ID_Linha, Estado_Linha: "Paga", Data_Saida: dt, Data_Actualizacao: agora });
        mudar(x, { "Data de Saída": dt, Status: "Pago" });
        pags.push({ ID_Pagamento: texto(l.ID_Pagamento) || "DSP|" + texto(l.ID_Linha), Data_Pagamento: dt, Estado_Pagamento: "Confirmado", Data_Confirmacao: dt, ID_Confirmador: utilizador });
        depois.set(x, "Paga");
      }
    }
    if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : "") };
    const estadoFinal = (l: Registo) => depois.get(texto(l.ID_Despesa)) ?? texto(l.Estado_Linha);
    if (accao === "desembolsar" && vivas.every((l) => estadoFinal(l) !== "Aprovada")) novoDespacho = { ...novoDespacho, Estado: "Desembolsado" };
    if (accao === "saida" && vivas.every((l) => estadoFinal(l) === "Paga")) {
      novoDespacho = { ...novoDespacho, Estado: "Finalizado", Data_Finalizacao: hoje };
      for (const l of vivas) mudar(texto(l.ID_Despesa), { "Estado do Despacho": "Finalizado" });
    }
    const loc = localizarDespesas(workbook, Array.from(mudLanc.keys()));
    if (typeof loc === "string") return { codigo: "ESTRUTURA", mensagem: loc };
    if (loc.erro) return { codigo: "DESPESA_INEXISTENTE", mensagem: loc.erro };
    const rp = upsert(workbook, "tblPagamentos", pags, "ID_Pagamento");
    if (rp.erro) return { codigo: "ESTRUTURA", mensagem: rp.erro };
    escreverDespesas(loc.tab, loc.linha, mudLanc);
    r.ligacoes = pags.length;
  } else if (accao === "anular") {
    if (minhas.some((l) => ["Desembolsada", "Paga"].indexOf(texto(l.Estado_Linha)) >= 0)) return { codigo: "ESTADO", mensagem: "Já há saídas desembolsadas: não é possível anular." };
    for (const l of vivas) {
      mudLinhas.push({ ID_Linha: l.ID_Linha, Estado_Linha: "Retirada", Motivo: texto(p.motivo) || "Despacho anulado", Data_Actualizacao: agora });
      mudar(texto(l.ID_Despesa), { "Nr de Despacho": "", "Data de Despacho": "", "Estado do Despacho": "", Status: "Pendente" });
    }
    novoDespacho = { ...novoDespacho, Estado: "Anulado" };
  }
  if (accao !== "desembolsar" && accao !== "saida" && mudLanc.size) {
    const loc = localizarDespesas(workbook, Array.from(mudLanc.keys()));
    if (typeof loc === "string") return { codigo: "ESTRUTURA", mensagem: loc };
    if (loc.erro) return { codigo: "DESPESA_INEXISTENTE", mensagem: loc.erro };
    escreverDespesas(loc.tab, loc.linha, mudLanc);
  }
  if (mudLinhas.length) { const rl = upsert(workbook, "tbl_DespachoLinhas", mudLinhas); if (rl.erro) return { codigo: "ESTRUTURA", mensagem: rl.erro }; }
  novoDespacho.Data_Actualizacao = agora;
  const rd = upsert(workbook, "tbl_Despachos", [novoDespacho]);
  if (rd.erro) return { codigo: "ESTRUTURA", mensagem: rd.erro };
  r.alterados = mudLanc.size; r.estado = texto(novoDespacho.Estado); r.nome_padronizado = nr;
  return { codigo: "OK", mensagem: nr + ": " + accao + " gravado (" + texto(novoDespacho.Estado) + ")." };
}

// ---------- Mapa de Despachos (histórico) ----------
const L_NUMEROS = ["Nr", "Ano", "Valor", "Valor_Pago", "Valor_Pendente", "Prioridade", "Numeração"];
const L_DATAS_NOVAS = ["Data", "Data de Despacho", "Data de Saída"], L_DATA_HORA = ["Data_Registo", "Data_Actualizacao"];
function importarMapa(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const lista = (k: string) => { const v = p[k]; return Array.isArray(v) ? (v as Registo[]) : []; };
  const novas = lista("novas"), actualizar = lista("actualizar"), pagamentos = lista("pagamentos"), historico = lista("historico"), saldos = lista("saldos");
  for (const [k, v] of [["novas", novas], ["actualizar", actualizar], ["pagamentos", pagamentos], ["historico", historico], ["saldos", saldos]] as [string, Registo[]][])
    if (v.length > LIMITE) return { codigo: "PEDIDO_INVALIDO", mensagem: k + ": no máximo " + LIMITE + " por lote." };
  if (!novas.length && !actualizar.length && !historico.length && !saldos.length) return { codigo: "PEDIDO_INVALIDO", mensagem: "Lote vazio." };
  const agora = new Date().toISOString();
  novas.forEach((n, i) => {
    const onde = "nova " + (i + 1) + ": ";
    if (!texto(n.ID_Despesa) || !texto(n.Referencia_Externa)) r.erros.push(onde + "ID_Despesa e Referencia_Externa obrigatórios");
    if (!(Number(n.Valor) > 0)) r.erros.push(onde + "Valor inválido");
    if (!isoData(n.Data)) r.erros.push(onde + "Data inválida");
  });
  if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") };
  const tab = abrir(workbook, "Lançamentos", false);
  if (typeof tab === "string") return { codigo: "ESTRUTURA", mensagem: tab };
  if (!tab) return { codigo: "ESTRUTURA", mensagem: "A tabela Lançamentos não existe no livro." };
  for (const n of novas) for (const c of Object.keys(n)) if (tab.cab.indexOf(c) < 0) r.erros.push("coluna inexistente em Lançamentos: " + c);
  if (r.erros.length) return { codigo: "ESTRUTURA", mensagem: Array.from(new Set(r.erros)).slice(0, 5).join("; ") };
  // Leituras: chaves e numeração
  const ids = coluna(tab, "ID_Despesa"), refs = coluna(tab, "Referencia_Externa"), nrs = coluna(tab, "Nr"), desp = coluna(tab, "Nr de Despacho");
  const linhaDe = new Map<string, number>(); ids.forEach((k, i) => { if (k && !linhaDe.has(k)) linhaDe.set(k, i); });
  const refsSet = new Set(refs.filter((x) => x));
  let nr = 0; for (const x of nrs) { const n = Number(x); if (isFinite(n) && n > nr) nr = n; }
  const maxDes = new Map<string, number>();
  const td = abrir(workbook, "tbl_Despachos", false);
  const todosNumeros = desp.concat(td && typeof td !== "string" ? coluna(td, "Nr_Despacho") : []);
  for (const x of todosNumeros) { const m = texto(x).match(/^DES-(\d{4})-(\d+)$/i); if (m) maxDes.set(m[1], Math.max(maxDes.get(m[1]) ?? 0, Number(m[2]))); }
  const proximoDespacho = (data: string) => { const ano = isoData(data).slice(0, 4) || hojeAno(); const n = (maxDes.get(ano) ?? 0) + 1; maxDes.set(ano, n); return "DES-" + ano + "-" + String(n).padStart(4, "0"); };
  const numeroDe = new Map<string, string>(); // ID_Despesa → Nr de Despacho atribuído
  // 1) Despesas novas
  const aCriar = novas.filter((n) => !refsSet.has(texto(n.Referencia_Externa)) && !linhaDe.has(texto(n.ID_Despesa)));
  r.duplicados = novas.length - aCriar.length;
  const fmts = tab.cab.map((c) => (L_DATAS_NOVAS.indexOf(c) >= 0 ? "dd/mm/yyyy" : L_DATA_HORA.indexOf(c) >= 0 ? "dd/mm/yyyy hh:mm" : L_NUMEROS.indexOf(c) >= 0 ? "General" : "@"));
  const matriz: Valor[][] = aCriar.map((n) => {
    const reg: Registo = { ...n, Nr: ++nr, "Nr de Despacho": proximoDespacho(texto(n["Data de Despacho"]) || texto(n.Data)) };
    numeroDe.set(texto(n.ID_Despesa), texto(reg["Nr de Despacho"]));
    return tab.cab.map((c, j) => {
      const v = reg[c];
      if (v === null || v === undefined || v === "") return "";
      if (fmts[j] === "dd/mm/yyyy") return serie(v, false);
      if (fmts[j] === "dd/mm/yyyy hh:mm") return serie(v, true);
      if (fmts[j] === "General") { const x = Number(v); return isFinite(x) ? x : texto(v); }
      return texto(v);
    });
  });
  if (matriz.length) {
    const rg = tab.folha.getRangeByIndexes(tab.l0 + tab.n, tab.c0, matriz.length, tab.cab.length);
    rg.setNumberFormats(matriz.map(() => fmts));
    rg.setValues(matriz);
    const total = tab.n + matriz.length;
    if (total > Math.max(tab.n, 1)) tab.t.resize(tab.folha.getRangeByIndexes(tab.l0 - 1, tab.c0, total + 1, tab.cab.length));
    tab.n = total;
  }
  // 2) Despesas que já existiam: só campos vazios
  if (actualizar.length) {
    const campos = ["Data de Despacho", "Nome do Banco", "Nr de Conta", "ID_Conta"];
    const atuais = new Map<string, string[]>(campos.map((c) => [c, coluna(tab, c)] as [string, string[]]));
    const mud = new Map<string, Registo>(), linhas = new Map<string, number>();
    for (const a of actualizar) {
      const id = texto(a.ID_Despesa), i = linhaDe.get(id);
      if (i === undefined) { r.erros.push("despesa inexistente: " + id); continue; }
      linhas.set(id, i);
      const pedido = (a.campos ?? {}) as Registo, m: Registo = {};
      if (pedido["Nr de Despacho"] !== undefined && !texto(desp[i])) { m["Nr de Despacho"] = proximoDespacho(texto(pedido["Data de Despacho"])); numeroDe.set(id, texto(m["Nr de Despacho"])); }
      for (const c of campos) if (pedido[c] !== undefined && texto(pedido[c]) && !texto((atuais.get(c) ?? [])[i])) m[c] = pedido[c];
      if (Object.keys(m).length) mud.set(id, m);
    }
    if (r.erros.length) return { codigo: "DESPESA_INEXISTENTE", mensagem: r.erros.slice(0, 5).join("; ") };
    escreverDespesas(tab, linhas, mud);
    r.alterados = mud.size;
  }
  // 3) Pagamentos das despesas novas (só os que não existem)
  if (pagamentos.length) {
    const tp = abrir(workbook, "tblPagamentos", false);
    if (typeof tp === "string" || !tp) return { codigo: "ESTRUTURA", mensagem: tp ? String(tp) : "A tabela tblPagamentos não existe no livro." };
    const existe = new Set(coluna(tp, "ID_Pagamento"));
    const novosPag = pagamentos.filter((x) => texto(x.ID_Pagamento) && !existe.has(texto(x.ID_Pagamento)));
    if (novosPag.length) { const rp = upsert(workbook, "tblPagamentos", novosPag, "ID_Pagamento"); if (rp.erro) return { codigo: "ESTRUTURA", mensagem: rp.erro }; }
    r.ligacoes = novosPag.length;
  }
  // 4) Histórico do mapa e saldos
  if (historico.length) {
    const hs = historico.map((h) => ({ ...h, Nr_Despacho: numeroDe.get(texto(h.ID_Despesa)) || texto(h.Nr_Despacho), Data_Importacao: agora }));
    const rh = upsert(workbook, "tbl_MapaDespachos", hs);
    if (rh.erro) return { codigo: "ESTRUTURA", mensagem: rh.erro };
  }
  if (saldos.length) {
    const rs = upsert(workbook, "tbl_SaldosMapa", saldos.map((x) => ({ ...x, Data_Importacao: agora })));
    if (rs.erro) return { codigo: "ESTRUTURA", mensagem: rs.erro };
  }
  r.novos = matriz.length; r.estado = "Importado";
  return { codigo: "OK", mensagem: matriz.length + " despesa(s) nova(s), " + r.alterados + " completada(s), " + r.ligacoes + " pagamento(s), " +
    historico.length + " linha(s) do mapa, " + saldos.length + " saldo(s)" + (r.duplicados ? "; " + r.duplicados + " já importada(s)" : "") + "." };
}
const hojeAno = () => new Date().toISOString().slice(0, 4);

// ---------- Despachos agrupados do histórico do mapa ----------
function despachosHistorico(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const lista = Array.isArray(p.despachos) ? (p.despachos as Registo[]) : [];
  if (!lista.length || lista.length > 300) return { codigo: "PEDIDO_INVALIDO", mensagem: "despachos deve ser uma lista (1 a 300)." };
  lista.forEach((d, i) => {
    const ls = Array.isArray(d.linhas) ? (d.linhas as Registo[]) : [];
    if (texto(d.ID_Despacho).indexOf("MAPA|") !== 0 || !isoData(d.Data_Despacho)) r.erros.push("despacho " + (i + 1) + ": ID_Despacho (MAPA|data) e Data_Despacho obrigatórios");
    if (ls.length < 2) r.erros.push("despacho " + (i + 1) + ": precisa de 2 ou mais despesas");
    for (const l of ls) if (!texto(l.ID_Despesa) || !(Number(l.Valor) > 0) || ["Paga", "Aprovada"].indexOf(texto(l.Estado_Linha)) < 0) r.erros.push("despacho " + (i + 1) + ": linha inválida");
  });
  if (r.erros.length) return { codigo: "VALIDACAO", mensagem: Array.from(new Set(r.erros)).slice(0, 5).join("; ") };
  const td = abrir(workbook, "tbl_Despachos", true), tl = abrir(workbook, "tbl_DespachoLinhas", true);
  if (typeof td === "string" || !td) return { codigo: "ESTRUTURA", mensagem: String(td) };
  if (typeof tl === "string" || !tl) return { codigo: "ESTRUTURA", mensagem: String(tl) };
  const despachos = corpo(td).map((l) => objecto(td.cab, l)).filter((d) => texto(d.ID_Despacho));
  const existentes = new Set(despachos.map((d) => texto(d.ID_Despacho)));
  const estadoDe = new Map(despachos.map((d) => [texto(d.ID_Despacho), texto(d.Estado)] as [string, string]));
  const ocupadas = new Set<string>();
  for (const l of corpo(tl).map((x) => objecto(tl.cab, x))) if (texto(l.Estado_Linha) !== "Retirada" && estadoDe.get(texto(l.ID_Despacho)) !== "Anulado") ocupadas.add(texto(l.ID_Despesa));
  // Numeração: a seguir ao maior nº em Lançamentos e nos despachos
  const maxDes = new Map<string, number>();
  const tlanc = abrir(workbook, "Lançamentos", false);
  const numeros = despachos.map((d) => texto(d.Nr_Despacho)).concat(tlanc && typeof tlanc !== "string" ? coluna(tlanc, "Nr de Despacho") : []);
  for (const x of numeros) { const m = texto(x).match(/^DES-(\d{4})-(\d+)$/i); if (m) maxDes.set(m[1], Math.max(maxDes.get(m[1]) ?? 0, Number(m[2]))); }
  const agora = new Date().toISOString(), novosD: Registo[] = [], novasL: Registo[] = [];
  for (const d of lista.slice().sort((a, b) => isoData(a.Data_Despacho).localeCompare(isoData(b.Data_Despacho)))) {
    const id = texto(d.ID_Despacho), dia = isoData(d.Data_Despacho);
    if (existentes.has(id)) { r.duplicados++; continue; }
    const ls = (d.linhas as Registo[]).filter((l) => !ocupadas.has(texto(l.ID_Despesa)));
    if (ls.length < 2) { r.duplicados++; continue; }
    const ano = dia.slice(0, 4), n = (maxDes.get(ano) ?? 0) + 1; maxDes.set(ano, n);
    const nr = "DES-" + ano + "-" + String(n).padStart(4, "0");
    const pagas = ls.every((l) => texto(l.Estado_Linha) === "Paga"), total = ls.reduce((s0, l) => s0 + cent(l.Valor), 0) / 100;
    const empresas = ls.map((l) => texto(l.Empresa)).filter((e, i, a) => e && a.indexOf(e) === i);
    novosD.push({ ID_Despacho: id, Nr_Despacho: nr, Tipo: "Agrupado (mapa)", Estado: pagas ? "Finalizado" : "Aprovado", Data_Despacho: dia, Descricao: texto(d.Descricao), Total: total,
      Total_Aprovado: total, N_Linhas: ls.length, Empresas: empresas.join("; "), Data_Criacao: agora, Data_Envio: dia, Data_Aprovacao: dia, Aprovado_Por: "Mapa de Despachos",
      Data_Finalizacao: pagas ? (ls.map((l) => isoData(l.Data_Saida)).sort().pop() || dia) : "", Utilizador: texto(p.utilizador), Observacoes: "Importado do Mapa de Despachos", Data_Actualizacao: agora });
    ls.forEach((l, i) => {
      ocupadas.add(texto(l.ID_Despesa));
      novasL.push({ ID_Linha: id + "|" + texto(l.ID_Despesa), ID_Despacho: id, Nr_Despacho: nr, ID_Despesa: texto(l.ID_Despesa), Nr: texto(l.Nr), Requisicao: texto(l.Requisicao),
        Empresa: texto(l.Empresa), Fornecedor: texto(l.Fornecedor), Tipo_Custo: texto(l.Tipo_Custo), Valor: Number(l.Valor), Ordem: i + 1, Estado_Linha: texto(l.Estado_Linha),
        Motivo: texto(l.Motivo), ID_Conta: texto(l.ID_Conta), Conta: texto(l.Conta), Banco: texto(l.Banco), Nr_Conta: texto(l.Nr_Conta), Meio_Pagamento: texto(l.Meio_Pagamento),
        Referencia: texto(l.Referencia), Data_Desembolso: isoData(l.Data_Desembolso), Data_Saida: isoData(l.Data_Saida), Data_Actualizacao: agora });
    });
  }
  acrescentar(td, novosD);
  acrescentar(tl, novasL);
  r.novos = novosD.length; r.ligacoes = novasL.length;
  return { codigo: "OK", mensagem: novosD.length + " despacho(s) agrupado(s) com " + novasL.length + " despesa(s)" + (r.duplicados ? "; " + r.duplicados + " já existiam" : "") + "." };
}

// ---------- Pagamentos e Saídas: registar a saída bancária ----------
const MEIOS_SAIDA = ["Cheque", "Transferência", "Débito directo"];
function registarSaida(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const saidas = Array.isArray(p.saidas) ? (p.saidas as Registo[]) : [];
  if (!saidas.length || saidas.length > 500) return { codigo: "PEDIDO_INVALIDO", mensagem: "saidas deve ser uma lista (1 a 500)." };
  const agora = new Date().toISOString(), utilizador = texto(p.utilizador);
  const ids = saidas.map((x) => texto(x.ID_Despesa));
  // Correcção (despesa já paga): basta a data; meio, referência e conta só se mudam quando vêm no pedido
  const validar = (x: Registo, i: number, correcao: boolean) => {
    const onde = "saída " + (i + 1) + " (" + ids[i] + "): ", meio = texto(x.Meio_Pagamento);
    if (!isoData(x.Data_Saida)) r.erros.push(onde + "data da saída inválida");
    if ((meio || !correcao) && MEIOS_SAIDA.indexOf(meio) < 0) r.erros.push(onde + "meio deve ser Cheque, Transferência ou Débito directo");
    if (!correcao && meio !== "Débito directo" && !texto(x.Referencia)) r.erros.push(onde + (meio === "Cheque" ? "nº do cheque em falta" : "referência em falta"));
    if (!correcao && !texto(x.ID_Conta)) r.erros.push(onde + "conta em falta");
  };
  saidas.forEach((x, i) => {
    if (!ids[i]) r.erros.push("saída " + (i + 1) + ": ID_Despesa em falta");
    if (ids.indexOf(ids[i]) !== i) r.erros.push("saída " + (i + 1) + ": repetida no pedido");
  });
  if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") };
  // Despesas de despachos agrupados: só as já pagas se corrigem aqui
  const linhaPaga = new Map<string, Registo>();
  const td = abrir(workbook, "tbl_Despachos", false), tl = abrir(workbook, "tbl_DespachoLinhas", false);
  if (td && tl && typeof td !== "string" && typeof tl !== "string") {
    const estadoDe = new Map(corpo(td).map((l) => objecto(td.cab, l)).map((d) => [texto(d.ID_Despacho), texto(d.Estado)] as [string, string]));
    for (const l of corpo(tl).map((x) => objecto(tl.cab, x))) {
      const id = texto(l.ID_Despesa), est = texto(l.Estado_Linha);
      if (ids.indexOf(id) < 0 || est === "Retirada" || estadoDe.get(texto(l.ID_Despacho)) === "Anulado") continue;
      if (est === "Paga") linhaPaga.set(id, l);
      else r.erros.push("a despesa " + id + " está no despacho " + texto(l.Nr_Despacho) + " (" + est + "): registe a saída no despacho");
    }
  }
  if (r.erros.length) return { codigo: "DESPACHO_AGRUPADO", mensagem: r.erros.slice(0, 5).join("; ") };
  const loc = localizarDespesas(workbook, ids);
  if (typeof loc === "string") return { codigo: "ESTRUTURA", mensagem: loc };
  if (loc.erro) return { codigo: "DESPESA_INEXISTENTE", mensagem: loc.erro };
  const valores = coluna(loc.tab, "Valor");
  loc.linha.forEach((i, id) => {
    const st = texto(loc.status[i]).toLowerCase();
    if (st !== "aguardando saída" && st !== "pago") r.erros.push("a despesa " + id + " está «" + texto(loc.status[i]) + "»: só se regista a saída de despesas despachadas");
  });
  if (r.erros.length) return { codigo: "ESTADO", mensagem: r.erros.slice(0, 5).join("; ") };
  saidas.forEach((x, i) => { const k = loc.linha.get(ids[i]); validar(x, i, k !== undefined && texto(loc.status[k]).toLowerCase() === "pago"); });
  if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") };
  // tblPagamentos: um pagamento por despesa
  const tp = abrir(workbook, "tblPagamentos", false);
  if (typeof tp === "string" || !tp) return { codigo: "ESTRUTURA", mensagem: tp ? String(tp) : "A tabela tblPagamentos não existe no livro." };
  const pags = corpo(tp).map((l) => objecto(tp.cab, l)).filter((x) => texto(x.ID_Pagamento) && !/anulad|cancelad|estornad/i.test(texto(x.Estado_Pagamento)));
  const mudLanc = new Map<string, Registo>(), regPag: Registo[] = [], regLinhas: Registo[] = [];
  for (const x of saidas) {
    const id = texto(x.ID_Despesa), i = loc.linha.get(id) as number, dt = isoData(x.Data_Saida), meio = texto(x.Meio_Pagamento), ref = texto(x.Referencia);
    const campos: Registo = { "Data de Saída": dt, Status: "Pago" };
    if (meio) campos["F. de Pagamento"] = meio;
    if (ref) campos["Ref. Pagamento"] = ref;
    if (texto(x.ID_Conta)) campos.ID_Conta = texto(x.ID_Conta);
    if (texto(x.Conta)) campos["Nome do Banco"] = texto(x.Conta);
    if (texto(x.Nr_Conta)) campos["Nr de Conta"] = texto(x.Nr_Conta);
    if (texto(loc.nrDespacho[i])) campos["Estado do Despacho"] = "Finalizado";
    const valor = Number(valores[i]);
    if (isFinite(valor) && valor > 0) { campos.Valor_Pago = valor; campos.Valor_Pendente = 0; }
    campos.Data_Actualizacao = agora;
    mudLanc.set(id, campos);
    const existentes = pags.filter((q) => texto(q.ID_Despesa) === id);
    if (existentes.length > 1) { r.erros.push("a despesa " + id + " tem " + existentes.length + " pagamentos (parciais): corrija na tblPagamentos"); continue; }
    const obs = existentes.length ? texto(existentes[0].Observacoes).replace(/\s*·\s*data provis[oó]ria/i, "") : "";
    const ant = existentes[0] ?? {};
    regPag.push({ ID_Pagamento: existentes.length ? texto(ant.ID_Pagamento) : "SAI|" + id, ID_Despesa: id, Data_Pagamento: dt, ID_Conta: texto(x.ID_Conta) || texto(ant.ID_Conta),
      Meio_Pagamento: meio || texto(ant.Meio_Pagamento), Referencia_Transaccao: ref || texto(ant.Referencia_Transaccao), Valor_Pagamento: existentes.length ? Number(existentes[0].Valor_Pagamento) : valor, Estado_Pagamento: "Confirmado",
      Data_Confirmacao: agora.slice(0, 10), ID_Confirmador: utilizador, ...(existentes.length ? {} : { Data_Registo: agora, Moeda: "MZN" }),
      Observacoes: (obs ? obs + " · " : "") + "saída confirmada " + dt + (texto(x.ID_Movimento) ? " (extracto)" : "") });
    const lp = linhaPaga.get(id);
    if (lp) { const lr: Registo = { ID_Linha: lp.ID_Linha, Data_Saida: dt, Data_Actualizacao: agora }; if (meio) lr.Meio_Pagamento = meio; if (ref) lr.Referencia = ref;
      if (texto(x.ID_Conta)) { lr.ID_Conta = texto(x.ID_Conta); lr.Conta = texto(x.Conta); lr.Nr_Conta = texto(x.Nr_Conta); } regLinhas.push(lr); }
  }
  if (r.erros.length) return { codigo: "PAGAMENTOS_PARCIAIS", mensagem: r.erros.slice(0, 5).join("; ") };
  const novos = regPag.filter((q) => texto(q.ID_Pagamento).indexOf("SAI|") === 0 && !pags.some((x) => texto(x.ID_Pagamento) === texto(q.ID_Pagamento))).length;
  const rp = upsert(workbook, "tblPagamentos", regPag, "ID_Pagamento");
  if (rp.erro) return { codigo: "ESTRUTURA", mensagem: rp.erro };
  escreverDespesas(loc.tab, loc.linha, mudLanc);
  if (regLinhas.length) { const rl = upsert(workbook, "tbl_DespachoLinhas", regLinhas); if (rl.erro) return { codigo: "ESTRUTURA", mensagem: rl.erro }; }
  r.novos = novos; r.alterados = mudLanc.size; r.ligacoes = regPag.length;
  return { codigo: "OK", mensagem: mudLanc.size + " saída(s) registada(s); " + novos + " pagamento(s) novo(s), " + (regPag.length - novos) + " actualizado(s)." };
}

// ---------- Conformidade: regularizar registos fora do ciclo ----------
function regularizar(workbook: ExcelScript.Workbook, p: Registo, r: Resultado): { codigo: string; mensagem: string } {
  const accao = texto(p.accao), itens = Array.isArray(p.itens) ? (p.itens as Registo[]) : [];
  const ACCOES = ["despacho_pendente", "atribuir_numero", "regularizar_pago", "definir_pendente", "corrigir_data"];
  if (ACCOES.indexOf(accao) < 0) return { codigo: "PEDIDO_INVALIDO", mensagem: "accao desconhecida: " + accao };
  if (!itens.length || itens.length > 500) return { codigo: "PEDIDO_INVALIDO", mensagem: "itens deve ser uma lista (1 a 500)." };
  const autorizado = texto(p.autorizado_por), utilizador = texto(p.utilizador), agora = new Date().toISOString(), hoje = agora.slice(0, 10);
  if (accao === "regularizar_pago" && !autorizado) return { codigo: "VALIDACAO", mensagem: "Indique quem autorizou o pagamento (autorizado_por)." };
  const ids = itens.map((x) => texto(x.ID_Despesa));
  if (ids.some((x) => !x) || new Set(ids).size !== ids.length) return { codigo: "PEDIDO_INVALIDO", mensagem: "ID_Despesa em falta ou repetido." };
  const loc = localizarDespesas(workbook, ids);
  if (typeof loc === "string") return { codigo: "ESTRUTURA", mensagem: loc };
  if (loc.erro) return { codigo: "DESPESA_INEXISTENTE", mensagem: loc.erro };
  const col = (c: string) => (loc.tab.cab.indexOf(c) >= 0 ? coluna(loc.tab, c) : []);
  const obs = col("Obs"), valor = col("Valor"), forn = col("Fornecedor"), emp = col("Empresa"), dDesp = col("Data de Despacho"), dSaida = col("Data de Saída"), dReq = col("Data");
  // Linhas vivas de despachos agrupados
  const linhaViva = new Map<string, Registo>();
  const td = abrir(workbook, "tbl_Despachos", false), tl = abrir(workbook, "tbl_DespachoLinhas", false);
  const despachos = td && typeof td !== "string" ? corpo(td).map((l) => objecto(td.cab, l)) : [];
  if (tl && typeof tl !== "string") {
    const est = new Map(despachos.map((d) => [texto(d.ID_Despacho), texto(d.Estado)] as [string, string]));
    for (const l of corpo(tl).map((x) => objecto(tl.cab, x))) if (texto(l.Estado_Linha) !== "Retirada" && est.get(texto(l.ID_Despacho)) !== "Anulado") linhaViva.set(texto(l.ID_Despesa), l);
  }
  const dataDespachoDe = new Map(despachos.map((d) => [texto(d.ID_Despacho), isoData(d.Data_Despacho)] as [string, string]));
  // Numeração DES-AAAA-NNNN a seguir ao maior existente
  const maxDes = new Map<string, number>();
  for (const x of loc.nrDespacho.concat(despachos.map((d) => texto(d.Nr_Despacho)))) { const m = texto(x).match(/^DES-(\d{4})-(\d+)$/i); if (m) maxDes.set(m[1], Math.max(maxDes.get(m[1]) ?? 0, Number(m[2]))); }
  const novoNumero = (data: string) => { const ano = (isoData(data) || hoje).slice(0, 4), n = (maxDes.get(ano) ?? 0) + 1; maxDes.set(ano, n); return "DES-" + ano + "-" + String(n).padStart(4, "0"); };
  const inverter = (d: string) => { const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m && Number(m[3]) <= 12 ? m[1] + "-" + m[3] + "-" + m[2] : ""; };
  const nota = (i: number, t: string) => { const o = texto(obs[i]); return (o ? o + " | " : "") + t; };
  const mud = new Map<string, Registo>();
  for (const x of itens) {
    const id = texto(x.ID_Despesa), i = loc.linha.get(id) as number, st = texto(loc.status[i]), nr = texto(loc.nrDespacho[i]), onde = "despesa " + id + ": ";
    if (accao === "despacho_pendente") {
      const l = linhaViva.get(id);
      if (st !== "Pendente" || !nr) { r.erros.push(onde + "já não está Pendente com nº de despacho"); continue; }
      if (!l || texto(l.Estado_Linha) !== "Aprovada") { r.erros.push(onde + "não está aprovada num despacho agrupado"); continue; }
      const m: Registo = { Status: "Aguardando Saída", "Estado do Despacho": "Aprovado", Data_Actualizacao: agora };
      if (!isoData(dDesp[i])) m["Data de Despacho"] = dataDespachoDe.get(texto(l.ID_Despacho)) || hoje;
      mud.set(id, m);
    } else if (accao === "atribuir_numero") {
      if (st !== "Aguardando Saída" || nr) { r.erros.push(onde + "já não está «Aguardando Saída» sem nº"); continue; }
      const dt = isoData(x.Data_Despacho) || isoData(dDesp[i]) || hoje;
      mud.set(id, { "Nr de Despacho": novoNumero(dt), "Data de Despacho": dt, "Estado do Despacho": "Aprovado", Obs: nota(i, "Nº de despacho atribuído em regularização (" + hoje + (utilizador ? ", " + utilizador : "") + ")"), Data_Actualizacao: agora });
    } else if (accao === "regularizar_pago") {
      if (st !== "Pago" || nr || linhaViva.has(id)) { r.erros.push(onde + "já não está paga sem despacho"); continue; }
      const dt = isoData(x.Data_Despacho) || isoData(dSaida[i]) || isoData(dReq[i]) || hoje;
      mud.set(id, { "Nr de Despacho": novoNumero(dt), "Data de Despacho": dt, "Estado do Despacho": "Finalizado",
        Obs: nota(i, "Regularização: pago sem despacho; autorizado por " + autorizado + " (registado " + hoje + (utilizador ? " por " + utilizador : "") + ")"), Data_Actualizacao: agora });
    } else if (accao === "definir_pendente") {
      if (st) { r.erros.push(onde + "já tem estado («" + st + "»)"); continue; }
      if (!(Number(valor[i]) > 0) || !texto(forn[i]) || !texto(emp[i])) { r.erros.push(onde + "sem valor, fornecedor ou empresa: complete no Excel"); continue; }
      mud.set(id, { Status: "Pendente", Data_Actualizacao: agora });
    } else {
      const campo = texto(x.Campo), de = isoData(x.De), para = isoData(x.Para);
      const actual = campo === "Data" ? isoData(dReq[i]) : campo === "Data de Despacho" ? isoData(dDesp[i]) : campo === "Data de Saída" ? isoData(dSaida[i]) : "";
      if (!actual) { r.erros.push(onde + "campo inválido ou vazio: " + campo); continue; }
      if (actual !== de || inverter(de) !== para) { r.erros.push(onde + campo + " só se corrige invertendo o dia e o mês (" + actual + ")"); continue; }
      mud.set(id, { [campo]: para, Obs: nota(i, campo + " corrigida de " + de + " para " + para + " (dia/mês trocados; " + hoje + ")"), Data_Actualizacao: agora });
    }
  }
  if (r.erros.length) return { codigo: "VALIDACAO", mensagem: r.erros.slice(0, 5).join("; ") + (r.erros.length > 5 ? " (e mais " + (r.erros.length - 5) + ")" : "") };
  escreverDespesas(loc.tab, loc.linha, mud);
  r.alterados = mud.size;
  return { codigo: "OK", mensagem: mud.size + " despesa(s) regularizada(s) (" + accao + ")." };
}
