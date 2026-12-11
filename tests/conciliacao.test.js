const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../conciliacao-core.js");

test("números nos formatos dos extractos", () => {
  const casos = [["1.234,56", 1234.56], ["1 234,56", 1234.56], ["1,234.56", 1234.56], ["-1234.56", -1234.56],
    ["(1 234,56)", -1234.56], ["1.234,56-", -1234.56], ["1.234,56 D", -1234.56], ["1.234,56 CR", 1234.56],
    ["MZN 25.000,00", 25000], ["12.500", 12500], ["0,50", 0.5], [1500, 1500], ["2.345.678,90", 2345678.9], ["1'250.00", 1250]];
  for (const [v, esperado] of casos) assert.equal(C.numero(v), esperado, String(v));
  for (const v of ["", "-", "abc", "12/11/2026"]) assert.ok(Number.isNaN(C.numero(v)), v);
});

test("datas nos formatos dos extractos", () => {
  assert.equal(C.data("05/11/2026"), "2026-11-05");
  assert.equal(C.data("5-11-26"), "2026-11-05");
  assert.equal(C.data("05.11.2026"), "2026-11-05");
  assert.equal(C.data("2026-11-05"), "2026-11-05");
  assert.equal(C.data(46331), "2026-11-05");
  assert.equal(C.data("05 Nov 2026"), "2026-11-05");
  assert.equal(C.data("05-DEZ-26"), "2026-12-05");
  assert.equal(C.data("05/11", 2026), "2026-11-05");
  assert.equal(C.data("31/02/2026"), "");
  assert.equal(C.data("Saldo"), "");
});

test("cabeçalhos com acentos, unidades e sinónimos em inglês", () => {
  assert.equal(C.campoDoCabecalho("Data Mov."), "data");
  assert.equal(C.campoDoCabecalho("Data Valor"), "dataValor");
  assert.equal(C.campoDoCabecalho("Débito (MZN)"), "debito");
  assert.equal(C.campoDoCabecalho("Crédito"), "credito");
  assert.equal(C.campoDoCabecalho("Saldo Contabilístico"), "saldo");
  assert.equal(C.campoDoCabecalho("Descritivo"), "descricao");
  assert.equal(C.campoDoCabecalho("Nº Doc"), "referencia");
  assert.equal(C.campoDoCabecalho("Withdrawals"), "debito");
});

// Extracto típico exportado do internet banking: título, dados da conta, cabeçalho na linha 6, saldo inicial.
const EXCEL = [
  ["BANCO EXEMPLO, SA"], ["Extracto de Conta"], ["Conta:", "0001234567"], ["Período:", "01/11/2026 a 30/11/2026"], [],
  ["Data Mov.", "Data Valor", "Descritivo", "Nº Doc", "Débito", "Crédito", "Saldo"],
  ["", "", "Saldo Anterior", "", "", "", "100.000,00"],
  ["03/11/2026", "03/11/2026", "TRF FORNECEDOR ALFA LDA REF PAG-0045", "778812", "25.000,00", "", "75.000,00"],
  ["", "", "despacho D-2026-118", "", "", "", ""],
  ["05/11/2026", "05/11/2026", "DEPOSITO CLIENTE", "", "", "40.000,00", "115.000,00"],
  ["06/11/2026", "06/11/2026", "COMISSAO MANUTENCAO", "", "350,00", "", "114.650,00"],
  ["07/11/2026", "07/11/2026", "TRF LOTE SALARIOS", "", "30.000,00", "", "84.650,00"],
  [], ["", "", "Saldo Final", "", "", "", "84.650,00"],
];

test("Excel: encontra o cabeçalho, junta linhas de continuação e lê saldos", () => {
  const r = C.matrizParaMovimentos(EXCEL);
  assert.equal(r.linhaCabecalho, 5);
  assert.equal(r.movimentos.length, 4);
  assert.deepEqual(r.movimentos.map((m) => m.valor), [-25000, 40000, -350, -30000]);
  assert.match(r.movimentos[0].descricao, /despacho D-2026-118$/);
  assert.equal(r.movimentos[0].referencia, "778812");
  assert.equal(r.saldoInicial, 100000);
  assert.equal(r.saldoFinal, 84650);
  const v = C.validar(r.movimentos, r);
  assert.equal(v.ok, true, v.problemas.join(" "));
  assert.equal(v.debitos, -55350); assert.equal(v.creditos, 40000);
});

test("Excel: coluna única de montante com sinal e mapeamento manual", () => {
  const m = [["Quando", "O quê", "Quanto"], ["03/11/2026", "Pagamento", "-1.500,00"], ["04/11/2026", "Recebido", "2.000,00"]];
  assert.equal(C.matrizParaMovimentos(m).movimentos.length, 0);
  const r = C.matrizParaMovimentos(m, {mapa: {data: 0, descricao: 1, montante: 2}, linhaCabecalho: 0});
  assert.deepEqual(r.movimentos.map((x) => x.valor), [-1500, 2000]);
});

test("validação: detecta saldo que não bate e movimentos repetidos", () => {
  const r = C.matrizParaMovimentos(EXCEL);
  const errado = r.movimentos.map((m, i) => (i === 2 ? {...m, valor: 350} : m)); // comissão lida como crédito
  const v = C.validar(errado, r);
  assert.equal(v.ok, false);
  assert.ok(v.problemas.some((p) => /saldo não bate/.test(p)));
  const dup = C.validar([...r.movimentos, r.movimentos[1]], {});
  assert.ok(dup.problemas.some((p) => /repetido/.test(p)));
});

test("PDF com texto: reconstrói as colunas pelas posições do cabeçalho", () => {
  const it = (x, str, w = str.length * 5) => ({x, w, str});
  const linhas = [
    {y: 800, itens: [it(40, "BANCO EXEMPLO - EXTRACTO")]},
    {y: 760, itens: [it(40, "Data", 20), it(100, "Descritivo", 50), it(330, "Débito", 30), it(410, "Crédito", 35), it(490, "Saldo", 25)]},
    {y: 740, itens: [it(40, "03/11/2026", 50), it(100, "TRF FORNECEDOR ALFA LDA", 120), it(310, "25.000,00", 50)]},
    {y: 730, itens: [it(100, "REF PAG-0045", 60)]},
    {y: 720, itens: [it(40, "05/11/2026", 50), it(100, "DEPOSITO CLIENTE", 80), it(395, "40.000,00", 50), it(470, "115.000,00", 45)]},
  ];
  // linha de 03/11 sem saldo (algumas páginas omitem) — só testa colunas
  const p = C.linhasPdfParaMatriz(linhas);
  assert.ok(p);
  const r = C.matrizParaMovimentos(p.matriz, {mapa: p.mapa, linhaCabecalho: 0});
  assert.deepEqual(r.movimentos.map((m) => m.valor), [-25000, 40000]);
  assert.match(r.movimentos[0].descricao, /REF PAG-0045/);
  assert.equal(r.movimentos[1].saldo, 115000);
});

test("texto de OCR sem cabeçalho: sinal pela variação do saldo e números da descrição preservados", () => {
  const linhas = [
    "BANCO EXEMPLO EXTRACTO", "SALDO ANTERIOR 100.000,00",
    "03/11/2026 TRF FORNECEDOR ALFA REF 0045 25.000,00 75.000,00",
    "05/11/2026 DEPOSITO CLIENTE 40.000,00 115.000,00",
    "06/11/2026 06/11/2026 COMISSAO 350,00 114.650,00",
  ];
  const r = C.textoParaMovimentos(linhas);
  assert.deepEqual(r.movimentos.map((m) => m.valor), [-25000, 40000, -350]);
  assert.match(r.movimentos[0].descricao, /REF 0045$/);
  assert.equal(r.saldoInicial, 100000);
  assert.equal(C.validar(r.movimentos, r).ok, true);
});

const REGISTOS = [
  {id: "D1", estado: "Pago", valor: 25000, dataSaida: "2026-11-03", referencia: "PAG-0045", despacho: "D-2026-118", requisicao: "REQ-501", fornecedor: "Fornecedor Alfa, Lda", conta: "0001234567", banco: "Banco Exemplo"},
  {id: "D2", estado: "Pago", valor: 12000, dataSaida: "2026-11-07", requisicao: "REQ-510", fornecedor: "Salários Lote A", conta: "0001234567"},
  {id: "D3", estado: "Pago", valor: 18000, dataSaida: "2026-11-07", requisicao: "REQ-511", fornecedor: "Salários Lote B", conta: "0001234567"},
  {id: "D4", estado: "Pago", valor: 9999, dataSaida: "2026-11-10", requisicao: "REQ-520", fornecedor: "Gama", conta: "0001234567"},
  {id: "D5", estado: "Pendente", valor: 350, dataSaida: "", requisicao: "REQ-530", conta: "0001234567"},
  {id: "D6", estado: "Pago", valor: 5000, dataSaida: "2026-11-04", requisicao: "REQ-540", conta: "999888777"},
];

test("selecção de pagamentos: estado, período com margem e conta", () => {
  const p = C.pagamentosParaConciliar(REGISTOS, {conta: "0001234567", de: "2026-11-01", ate: "2026-11-30"});
  assert.deepEqual(p.map((x) => x.id), ["D1", "D2", "D3", "D4"]);
  assert.deepEqual(C.pagamentosParaConciliar(REGISTOS, {de: "2026-12-10", ate: "2026-12-31"}).map((x) => x.id), []);
});

test("conciliação: 1:1 automático por valor+data+referência, N:1 sugerido, sobras de cada lado", () => {
  const {movimentos} = C.matrizParaMovimentos(EXCEL);
  const pags = C.pagamentosParaConciliar(REGISTOS, {conta: "0001234567", de: "2026-11-01", ate: "2026-11-30"});
  const r = C.conciliar(movimentos, pags);
  const par1 = r.pares.find((p) => p.pags[0] === "D1");
  assert.equal(par1.estado, "automatico");
  assert.equal(par1.mov, movimentos[0].id);
  assert.ok(par1.motivos.includes("referência do pagamento no descritivo"));
  assert.ok(par1.motivos.includes("nº de despacho no descritivo"));
  const lote = r.pares.find((p) => p.tipo === "N:1");
  assert.equal(lote.mov, movimentos[3].id);
  assert.deepEqual(lote.pags.sort(), ["D2", "D3"]);
  assert.equal(lote.estado, "sugerido");
  assert.deepEqual(r.bancoSemPar, [movimentos[1].id, movimentos[2].id]); // depósito e comissão
  assert.deepEqual(r.tesourariaSemPar, ["D4"]);
  const s = C.resumo(movimentos, pags, r);
  assert.equal(s.conciliados, 1); assert.equal(s.sugeridos, 1); assert.equal(s.valorTesourariaSemPar, 9999);
});

test("conciliação: valor diferente ou data fora da tolerância nunca emparelha; empate fica como sugestão", () => {
  const mov = [{id: "m1", data: "2026-11-03", valor: -1000, descricao: "TRF", referencia: ""}, {id: "m2", data: "2026-11-03", valor: -1000, descricao: "TRF", referencia: ""}];
  assert.equal(C.conciliar(mov, [{id: "p", valor: 1000.01, data: "2026-11-03"}]).pares.length, 0);
  assert.equal(C.conciliar(mov, [{id: "p", valor: 1000, data: "2026-11-20"}]).pares.length, 0);
  const r = C.conciliar(mov, [{id: "p1", valor: 1000, data: "2026-11-03"}, {id: "p2", valor: 1000, data: "2026-11-03"}]);
  assert.equal(r.pares.length, 2);
  assert.ok(r.pares.every((p) => p.estado === "sugerido" && p.ambiguo));
});

test("relatório CSV: separador ;, decimais com vírgula e protecção contra fórmulas", () => {
  const {movimentos} = C.matrizParaMovimentos(EXCEL);
  const pags = C.pagamentosParaConciliar(REGISTOS, {conta: "0001234567"});
  const r = C.conciliar(movimentos, pags);
  const linhas = C.relatorio(movimentos, pags, r);
  assert.equal(linhas.length, movimentos.length + r.tesourariaSemPar.length);
  const texto = C.csv([...linhas, {...linhas[0], "Descritivo banco": "=HYPERLINK(\"x\")"}]);
  assert.ok(texto.startsWith("﻿Data banco;"));
  assert.match(texto, /;25000;/);
  assert.match(texto, /"'=HYPERLINK\(""x""\)"/);
});

test("PDF: títulos vizinhos (Data Mov. | Data Valor) e títulos de duas palavras", () => {
  const it = (x, str, w) => ({x, w, str});
  const linhas = [
    {y: 760, itens: [it(40, "Data", 18), it(60, "Mov.", 18), it(82, "Data", 18), it(102, "Valor", 22), it(140, "Descritivo", 50), it(330, "Débito", 30), it(410, "Crédito", 35), it(470, "Saldo", 25), it(497, "Contabilístico", 50)]},
    {y: 740, itens: [it(40, "03/11/2026", 40), it(82, "04/11/2026", 40), it(140, "TRF ALFA", 40), it(310, "25.000,00", 50), it(490, "75.000,00", 50)]},
  ];
  const p = C.linhasPdfParaMatriz(linhas);
  assert.deepEqual(p.matriz[0], ["Data Mov.", "Data Valor", "Descritivo", "Débito", "Crédito", "Saldo Contabilístico"]);
  const r = C.matrizParaMovimentos(p.matriz, {mapa: p.mapa, linhaCabecalho: 0});
  assert.equal(r.movimentos[0].data, "2026-11-03"); assert.equal(r.movimentos[0].dataValor, "2026-11-04");
  assert.equal(r.movimentos[0].valor, -25000); assert.equal(r.movimentos[0].saldo, 75000);
});

test("selecção de pagamentos pelo ID_Conta quando existe", () => {
  const regs = [{id: "a", estado: "Pago", valor: 10, dataSaida: "2026-11-02", idConta: "C7", conta: ""}, {id: "b", estado: "Pago", valor: 10, dataSaida: "2026-11-02", idConta: "C8", conta: "0001234567"}];
  assert.deepEqual(C.pagamentosParaConciliar(regs, {idConta: "C7", conta: "0001234567"}).map((x) => x.id), ["a"]);
});

// Formatos reais (dados fictícios): normalizado da equipa, CSV do BCI e CSV do ABSA
test("formato normalizado (ID_Transacao;…;Data_Movimento;…;Debito;Credito;Valor;Saldo)", () => {
  const m = [["ID_Transacao", "Banco", "Titular", "Conta", "NIB", "Moeda", "Data_Movimento", "Data_Valor", "Referencia", "Num_Operacao", "Descricao", "Tipo", "Debito", "Credito", "Valor", "Saldo", "Ficheiro_Origem"],
    ["1-20260103-1", "BCI", "EMPRESA X", "1", "", "MZN", "2026-01-03", "2026-01-03", "691202801", "8476", "Fecho TPA", "Credito", "0.00", "3500.00", "3500.00", "64460.51", "x.xls"],
    ["1-20260103-2", "BCI", "EMPRESA X", "1", "", "MZN", "2026-01-03", "2026-01-03", "691188496", "8476", "Comissão-Fecho TPA", "Debito", "22.75", "0.00", "-22.75", "64437.76", "x.xls"]];
  const r = C.matrizParaMovimentos(m);
  assert.deepEqual(r.movimentos.map((x) => x.valor), [3500, -22.75]);
  assert.equal(r.movimentos[0].referencia, "691202801"); assert.equal(r.movimentos[1].saldo, 64437.76);
  assert.equal(C.validar(r.movimentos, r).ok, true);
});
test("CSV do BCI: bloco de conta, Saldo Anterior, valores com sinal e vírgula", () => {
  const m = [["Conta", "123", "", "", "", "", "", ""], ["Nib", "0008", "", "", "", "", "", ""], ["Saldo Anterior", "+812.700,40 MZN", "", "", "", "", "", ""], ["", "", "", "", "", "", "", ""],
    ["Data Mov.", "Número de Documento", "Num. Oper.", "Data Valor", "Descrição", "Valor", "Saldo", "Moeda"],
    ["01-08-2025", "304918149", "796217264", "01/08/2025", "Fecho TPA", "+22.398,00", "+835.098,40", "MZN"],
    ["01-08-2025", "304918150", "796217264", "01/08/2025", "Comissão-Fecho TPA", "-167,99", "+834.930,41", "MZN"]];
  const r = C.matrizParaMovimentos(m);
  assert.deepEqual(r.movimentos.map((x) => x.valor), [22398, -167.99]);
  assert.equal(C.validar(r.movimentos, r).saldoInicial, 812700.4);
});
test("CSV do ABSA: coluna de saldo sem título e linha SALDO DE ABERTURA", () => {
  const m = [["Data", "Descrição", "Referência", "Data Valor", "Débitos", "Créditos", ""],
    ["01/01/2026", "SALDO DE ABERTURA", "", "01/01/2026", "0.00", "191988.23", "191988.23"],
    ["14/01/2026", "2000004894", "", "14/01/2026", "0.00", "823147.60", "1015135.83"],
    ["16/01/2026", "BY CLG", "000000003574", "16/01/2026", "500000.00", "0.00", "515135.83"]];
  const r = C.matrizParaMovimentos(m);
  assert.equal(r.saldoInicial, 191988.23);
  assert.deepEqual(r.movimentos.map((x) => [x.valor, x.saldo]), [[823147.6, 1015135.83], [-500000, 515135.83]]);
  assert.equal(C.validar(r.movimentos, r).ok, true);
});

test("estorno: débito negativo conta como entrada; Num_Operacao não é o descritivo", () => {
  const m = [["Data_Movimento", "Referencia", "Num_Operacao", "Descricao", "Debito", "Credito", "Saldo"],
    ["2026-06-04", "3605", "1", "LEV CHQ 3605", "34210.00", "0.00", "678423.03"],
    ["2026-06-04", "3605", "2", "REVERSAL: LEV CHQ 3605", "-34210.00", "0.00", "712633.03"]];
  const r = C.matrizParaMovimentos(m);
  assert.deepEqual(r.movimentos.map((x) => x.valor), [-34210, 34210]);
  assert.equal(r.movimentos[1].descricao, "REVERSAL: LEV CHQ 3605");
});

test("código do recibo: Tesouraria «RC-Nº/Ano» e PRIMAVERA «RE Ano/Nº» dão o mesmo Tipo · Ano · Nº", () => {
  const ok = (v, tipo, ano, numero) => assert.deepEqual([C.codigoRecibo(v)?.tipo, C.codigoRecibo(v)?.ano, C.codigoRecibo(v)?.numero], [tipo, ano, numero], v);
  ok("RC-6/2026", "RC", 2026, 6); ok("RC 6/2026", "RC", 2026, 6); ok("RC/6/2026", "RC", 2026, 6); ok("RC-2026/6", "RC", 2026, 6);
  ok("RC-6/26", "RC", 2026, 6); ok("RE 2026/47", "RE", 2026, 47); ok("RE 2026/2025", "RE", 2026, 2025); ok("RC-2025/2026", "RC", 2026, 2025);
  assert.equal(C.codigoRecibo("abc"), null);
  assert.equal(C.chaveRecibo("SIR", C.codigoRecibo("RC-47/2026")), C.chaveRecibo("SIR", C.codigoRecibo("RE 2026/47")));
  assert.notEqual(C.chaveRecibo("Metrobus", C.codigoRecibo("RC-6/2026")), C.chaveRecibo("SIR", C.codigoRecibo("RE 2026/6")), "a numeração recomeça em cada empresa");
});

test("colunas Tipo Doc Recibo / Ano Recibo / Nr Recibo têm prioridade e o texto diferente fica assinalado", () => {
  assert.deepEqual(C.reciboDasColunas("RC", 2026, 6, "RC-6/2026"), {tipo: "RC", ano: 2026, numero: 6, codigo: "RC-6/2026"});
  assert.match(C.reciboDasColunas("RC", "2026", "6", "RC-7/2026").aviso, /diferente das colunas/);
  assert.equal(C.reciboDasColunas("", "", "", "RC-9/2026").numero, 9, "sem colunas usa o texto");
});

test("recibo no descritivo do banco: com o ano conta mais, e telefones ou NIB não são recibos", () => {
  const r = C.codigoRecibo("RC-147/2026");
  assert.deepEqual(C.reciboNoTexto("Pagamento RC 147/2026 cliente X", r), {forte: true});
  assert.deepEqual(C.reciboNoTexto("RC147/2026", r), {forte: true});
  assert.deepEqual(C.reciboNoTexto("RE 2026/147", r), {forte: true});
  assert.deepEqual(C.reciboNoTexto("Recibo nº 147", r), {forte: false});
  for (const t of ["P24-Transf.Rec. 0849906106", "Transf.Rec.NIB 000800003202833410180", "RC 14/2026", "REFERENCIA 147/2026"]) assert.equal(C.reciboNoTexto(t, r), null, t);
  const mov = {data: "2026-03-11", descricao: "TRF RC-147/2026", referencia: "", valor: 1500};
  const p = C.pontuar(mov, {valor: 1500, data: "2026-03-11", recibo: r, requisicao: "RC-147/2026", fornecedor: ""}, 5);
  assert.ok(p.motivos.some((m) => /recibo RC-147\/2026 no descritivo/.test(m)));
  assert.equal(p.pontos, 100);
});

test("conta: a designação liga ao nº; com o nº repetido no cadastro, a designação decide", () => {
  const regs = [
    {id: "1", estado: "Pago", valor: 100, dataSaida: "2026-11-03", banco: "BCI - Tesouraria", conta: "1000000007"},
    {id: "2", estado: "Pago", valor: 100, dataSaida: "2026-11-03", banco: "BCI - Tesouraria", conta: ""},
    {id: "3", estado: "Pago", valor: 100, dataSaida: "2026-11-03", banco: "BCI - Vendas", conta: "1000000005"},
    {id: "4", estado: "Pago", valor: 100, dataSaida: "2026-11-03", banco: "ABSA - SIR Atrelados", conta: "9000000001"},
    {id: "5", estado: "Pago", valor: 100, dataSaida: "2026-11-03", banco: "Moza Banco - Financiamento", conta: "9000000001"}];
  const ids = (o) => C.pagamentosParaConciliar(regs, {de: "2026-11-01", ate: "2026-11-30", ...o}).map((p) => p.id);
  assert.deepEqual(ids({conta: "1000000007", designacao: "BCI - Tesouraria", banco: "BCI"}), ["1", "2"], "o despacho sem nº entra pela designação");
  assert.deepEqual(ids({conta: "9000000001", designacao: "Moza Banco - Financiamento", contaPartilhada: true}), ["5"]);
  assert.deepEqual(ids({conta: "9000000001", designacao: "Moza Banco - Financiamento"}), ["4", "5"], "sem aviso de nº repetido, o nº continua a bastar");
  const contas = [{ID_Conta: "A", Designacao_Conta: "ABSA - SIR Atrelados", Numero_Conta: "9000000001"}, {ID_Conta: "M", Designacao_Conta: "Moza Banco - Financiamento", Numero_Conta: "9000000001"}];
  assert.deepEqual(C.contasComMesmoNumero(contas, contas[1], "9000000001").map((c) => c.ID_Conta), ["A"]);
  assert.deepEqual(C.numeroDaConta({Designacao_Conta: "BCI - Tesouraria", Numero_Conta: "1000000007"}, regs), {numero: "1000000007", origem: "cadastro"});
  assert.equal(C.numeroDaConta({Designacao_Conta: "BCI - Tesouraria"}, regs).origem, "despachos", "sem nº na consulta usa os despachos");
  assert.equal(C.numeroDaConta({Designacao_Conta: "BCI - Tesouraria"}, regs).numero, "1000000007");
});

test("nº do cheque no descritivo: «Ch.Comp.» é cheque e códigos do banco (B0000000X0XXXXXX) não são nº de cheque", () => {
  const pag = {id: "p", valor: 75000, data: "2026-04-10", cheque: "33330003", referencia: "33330003"};
  const comp = C.pontuar({data: "2026-04-10", descricao: "Ch.Comp.88881234", referencia: "88881234", valor: -75000}, pag, 5);
  assert.ok(comp.motivos.some((m) => /nº do cheque diferente/.test(m)), "outro nº num Ch.Comp. é assinalado");
  const vista = C.pontuar({data: "2026-05-18", descricao: "VISTA cheque em compensacao SIR", referencia: "B0000000X0XXXXXX", valor: -9876.54},
    {id: "q", valor: 9876.54, data: "2026-05-14", cheque: "7002"}, 5);
  assert.ok(!vista.motivos.some((m) => /diferente/.test(m)), "sem nº no descritivo, não há cheque diferente");
});

test("associação pelo nº do cheque: data fora da janela e valor diferente ficam como sugestão a rever", () => {
  const mov = [
    {id: "m1", data: "2026-02-06", descricao: "Chq.Caixa 11110001", referencia: "11110001", valor: -12345.67},   // 85 dias antes
    {id: "m2", data: "2026-04-09", descricao: "Chq.Caixa 22220002", referencia: "22220002", valor: -50000},     // valor diferente
    {id: "m3", data: "2026-05-22", descricao: "Levantamento de ME com Cheque SR X 7001", referencia: "TT00000AB", valor: -30000}]; // arredondamento
  const pags = [
    {id: "a", valor: 12345.67, data: "2026-05-02", cheque: "11110001"},
    {id: "b", valor: 45250, data: "2026-04-09", cheque: "22220002"},
    {id: "c1", valor: 15000, data: "2026-05-22", cheque: "7001"}, {id: "c2", valor: 12000, data: "2026-05-22", cheque: "7001"}, {id: "c3", valor: 2999.39, data: "2026-05-22", cheque: "7001"}];
  const r = C.conciliar(mov, pags, {toleranciaDias: 5});
  const por = Object.fromEntries(r.pares.map((p) => [p.mov, p]));
  assert.equal(por.m1.estado, "sugerido"); assert.equal(por.m1.diferenca, 0);
  assert.ok(por.m1.motivos.some((m) => /85 dia\(s\) antes/.test(m)));
  assert.equal(por.m2.diferenca, 4750); assert.ok(por.m2.motivos.some((m) => /outras despesas/.test(m)));
  assert.deepEqual(por.m3.pags.sort(), ["c1", "c2", "c3"]); assert.equal(por.m3.diferenca, 0.61);
  assert.ok(por.m3.motivos.some((m) => /arredondamento/.test(m)));
  assert.ok(r.pares.every((p) => p.estado === "sugerido"), "nunca automático");
  assert.deepEqual(r.tesourariaSemPar, []);
});

test("relatório com todas as contas: cada linha diz a conta; com uma só conta o formato não muda", () => {
  const movs = [{id: "a", data: "2026-11-03", descricao: "X", referencia: "", valor: -10, contaTexto: "BCI - Tesouraria"},
    {id: "b", data: "2026-11-03", descricao: "Y", referencia: "", valor: -20, contaTexto: "ABSA - Financiamento"}];
  const pags = [{id: "p", valor: 10, data: "2026-11-03", requisicao: "R1", banco: "BCI - Tesouraria"}, {id: "q", valor: 99, data: "2026-11-03", requisicao: "R2", banco: "ABSA - Financiamento"}];
  const r = C.conciliar(movs, pags, {toleranciaDias: 5});
  const l = C.relatorio(movs, pags, r);
  assert.deepEqual(l.map((x) => x.Conta), ["BCI - Tesouraria", "ABSA - Financiamento", "ABSA - Financiamento"]);
  assert.equal("Conta" in C.relatorio(movs.map(({contaTexto, ...m}) => m), pags, r)[0], false);
});

test("encargos bancários: comissões, imposto de selo, IRPC e juros identificados e agrupados; transferências e vendas POS não", () => {
  const e = (d, v = -10) => C.encargoBancario({descricao: d, valor: v});
  const g = (d, v) => { const x = e(d, v); return x && x.grupo + " · " + x.categoria; };
  assert.equal(g("IRPC COMISSAO"), "IRPC · IRPC sobre comissões");
  assert.equal(g("IRPC IMPOSTO SELO"), "IRPC · IRPC sobre imposto de selo");
  assert.equal(g("Debito do imposto de selo"), "Imposto de selo · Imposto de selo sobre serviços");
  assert.equal(g("DEB IS Cobrança de Imposto de Selo"), "Imposto de selo · Imposto de selo sobre serviços");
  assert.equal(g("Imp. Selo Crédito"), "Imposto de selo · Imposto de selo sobre crédito e juros");
  assert.equal(g("Juros Devedores D/O - Conta à Ordem"), "Juros · Juros e encargos de crédito");
  assert.equal(g("Comissão-Fecho TPA Loc. 0000228176"), "Comissões · Comissões de TPA/POS");
  assert.equal(g("Comissao de Transferencia MTR"), "Comissões · Comissões de transferências");
  assert.equal(g("Despesa de transf. Local AC-12SIR"), "Comissões · Comissões de transferências");
  assert.equal(g("Custos com emissão de livro de cheques"), "Comissões · Comissões de cheques");
  assert.equal(g("REG COMISSAO LIVRO DE CHEQUES", 500), "Devoluções de encargos · Comissões de cheques");
  for (const [d, v] of [["Fecho TPA Loc. 0000228176", 25000], ["Transferencia MTR Cust Debit with charges", -10000], ["Transf. Telegr. SWIFT enviada Cust Debit with", -5000],
    ["Devolução cheque Compens.", 3000000], ["TRANSF REF: SIR - FLEET SERVICE", -1000], ["Chq.Caixa 40689238", -5000], ["TRF : Mensalidade MARCO", 3861]])
    assert.equal(e(d, v), null, d);
  const movs = [{id: "1", data: "2026-11-02", descricao: "IRPC COMISSAO", valor: -540}, {id: "2", data: "2026-11-09", descricao: "IRPC COMISSAO", valor: -270},
    {id: "3", data: "2026-11-05", descricao: "IRPC IMPOSTO SELO", valor: -10.8}, {id: "4", data: "2026-11-05", descricao: "Pagamento fornecedor", valor: -100}];
  const grupos = C.agruparEncargos(movs);
  assert.deepEqual(grupos.map((x) => [x.categoria, x.movimentos, x.valor, x.de, x.ate]),
    [["IRPC sobre comissões", 2, -810, "2026-11-02", "2026-11-09"], ["IRPC sobre imposto de selo", 1, -10.8, "2026-11-05", "2026-11-05"]]);
  const r = {pares: [], bancoSemPar: ["4"], tesourariaSemPar: [], encargos: ["1", "2", "3"]};
  const s = C.resumo(movs, [], r);
  assert.equal(s.encargos, 3); assert.equal(s.valorEncargos, -820.8);
  assert.equal(C.relatorio(movs, [], r)[0].Estado, "Encargo bancário (não conciliável)");
  assert.equal(C.relatorio(movs, [], r)[0].Encargo, "IRPC · IRPC sobre comissões");
});


test("Fechos TPA: soma exacta de vários créditos, sem comissões nem mistura de terminais", () => {
  const m = (id,valor,descricao="Fecho TPA Loc. 0000228176",conta="BCI") => ({id,valor,descricao,conta,data:"2026-12-01"});
  const movs = [m("a",100),m("b",200),m("c",-5,"Comissão-Fecho TPA"),m("d",300,"Fecho TPA Loc. 0000228177"),m("e",200,undefined,"ABSA")];
  const vd = {id:"VD:1",valor:300,data:"2026-12-01"};
  const r = C.candidatosFechos(movs,[vd]);
  assert.equal(C.fechoTPA(movs[2]),false);
  assert.ok(r.some(p=>p.movs.join(",")==="a,b"));
  assert.ok(r.every(p=>!p.movs.includes("c") && !p.movs.includes("e")));
  const par = {...r.find(p=>p.movs.length===2),estado:"confirmado"};
  const res = {pares:[par],bancoSemPar:[],tesourariaSemPar:[],encargos:[]};
  assert.equal(C.resumo(movs,[vd],res).conciliados,2);
  assert.equal(C.resumo(movs,[vd],res).valorConciliado,300);
  assert.deepEqual(C.relatorio(movs,[vd],res).slice(0,2).map(x=>x["Valor Tesouraria"]),[100,200]);
});


test("Pendentes: fechos e encargos não contam no banco sem correspondência", () => {
  const movs = [{id:"f",valor:100,descricao:"Fecho TPA"},{id:"e",valor:-5,descricao:"Comissão-Fecho TPA"},{id:"b",valor:-20,descricao:"Pagamento fornecedor"}];
  const r = C.separarPendentes(movs,["f","e","b","f"]);
  assert.deepEqual(r,{bancoSemPar:["b"],fechos:["f"],encargos:["e"]});
  const s = C.resumo(movs,[],{...r,pares:[],tesourariaSemPar:[]});
  assert.equal(s.bancoSemPar,1); assert.equal(s.valorBancoSemPar,20); assert.equal(s.fechos,1); assert.equal(s.valorFechos,100); assert.equal(s.encargos,1);
  assert.deepEqual(C.separarPendentes(movs,["f","e","b"],new Set(["e"])),{bancoSemPar:["e","b"],fechos:["f"],encargos:[]});
});
