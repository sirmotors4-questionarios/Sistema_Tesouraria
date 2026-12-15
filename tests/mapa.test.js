// Mapa de Despachos — leitura e cruzamento (dados fictícios).
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../mapa-core.js");

// Série do Excel para uma data guardada com dia e mês trocados (como no ficheiro real): 09/12/2026 → 12 de Setembro
const serieTrocada = (d, m, a) => Math.round(Date.UTC(a, d - 1, m) / 86400000) + 25569;
const c = (v, f) => ({v, f});
const G = [];
const linha = (n, ...cels) => { G[n - 1] = cels.map((x) => (x && typeof x === "object" ? x : {v: x})); };
linha(1, "REQUISICOES PARA HOJE");
linha(2, "17/04/2026", 999, "Prazo", "Proposta");
linha(4, "REQUISICAO/PEDIDO de DESPACHO 09/12/2026");
linha(5, serieTrocada(9, 12, 2026), 1200, "FORNECEDOR ALFA", "Compra de pneus", "BANCOX");
linha(6, serieTrocada(9, 12, 2026), 300, "LEVANTAMENTO CHEQUE 1234567", "Combustível", "");
linha(7, serieTrocada(9, 12, 2026), 450.5, "BETA LDA", "Serviços", "");
linha(8, "TOTAL", c(1950.5, "SUM(B5:B7)"));
linha(10, "SALDOS", "INICIAL", "SAIDAS", "REMANESCENTE");
linha(11, "BANCOX ", 10000, c(1200, "B5"), c(8800, "B11-C11"));
linha(12, "BANCO-Y(9005)", 5000, c(750.5, "B6+B7"), c(4249.5, "B12-C12"));
linha(14, "REQUISICAO/PEDIDO de DESPACHO 10/12/2026");
linha(15, "10/12/2026", 450.5, "BETA LDA", "Serviços", "BANCO-Y(9005)");
linha(16, "10/12/2026", 75, "GAMA", "Material", "BANCOX");
linha(17, "TOTAL", 525.5);
for (let i = 0; i < G.length; i++) if (!G[i]) G[i] = [];

const CONTAS = [{ID_Conta: "CV", Designacao_Conta: "Banco X - Teste", Numero_Conta: "1111", Banco: "Banco X", ID_Empresa: "E1"},
  {ID_Conta: "CM", Designacao_Conta: "Banco Y - Teste", Numero_Conta: "2222", Banco: "Banco Y", ID_Empresa: "E2"}];
const EMPRESAS = [{ID_Empresa: "E1", Nome_Empresa: "SIR"}, {ID_Empresa: "E2", Nome_Empresa: "Metrobus"}];

test("lê blocos: data do cabeçalho (dia/mês trocados corrigidos), conta pela fórmula das saídas e saldos", () => {
  const b = M.lerMapa(G);
  assert.equal(b.length, 3);
  assert.ok(b[0].propostas);
  assert.equal(b[1].data, "2026-12-09");
  assert.deepEqual(b[1].linhas.map((l) => l.data), ["2026-12-09", "2026-12-09", "2026-12-09"]);
  assert.deepEqual(b[1].linhas.map((l) => l.contaMapa), ["BANCOX", "BANCO-Y(9005)", "BANCO-Y(9005)"]);
  assert.equal(b[1].saldos.length, 2);
  assert.equal(M.dataCelula(serieTrocada(9, 12, 2026)), "2026-12-09");
});

test("plano: existentes ligadas, novas com conta e saída do extracto, repetidas e propostas fora", () => {
  const registos = [{idDocumento: "D1", valor: 1200, data: "2026-12-08", dataDespacho: "", fornecedor: "Fornecedor Alfa", descricao: "Pneus", despacho: "", estado: "Pago", idConta: "", banco: ""}];
  const movimentos = [{ID_Movimento: "M1", ID_Conta: "CM", Data_Movimento: "2026-12-11", Valor: -450.5}];
  const p = M.plano(M.lerMapa(G), {registos, contas: CONTAS, empresas: EMPRESAS, movimentos, hoje: "2026-12-15", mapaContas: {"BANCOX": "CV", "BANCO-Y(9005)": "CM"}});
  const sit = Object.fromEntries(p.linhas.map((l) => [l.linha, l.situacao]));
  assert.deepEqual(sit, {2: "proposta", 5: "existente", 6: "nova", 7: "repetida", 15: "nova", 16: "nova"});
  assert.equal(p.resumo.existentes, 1);
  assert.equal(p.resumo.novas, 3);
  // A existente sem nº recebe nº e conta
  assert.deepEqual(p.actualizar[0].campos, {"Nr de Despacho": "(novo)", "Data de Despacho": "2026-12-09", "Nome do Banco": "Banco X - Teste", "Nr de Conta": "1111", ID_Conta: "CV"});
  const n15 = p.novas.find((n) => n.Referencia_Externa.endsWith("|15"));
  assert.equal(n15["Data de Saída"], "2026-12-11", "data do débito no extracto");
  assert.equal(n15.Empresa, "Metrobus");
  const n6 = p.novas.find((n) => n.Referencia_Externa.endsWith("|6"));
  assert.equal(n6["F. de Pagamento"], "Cheque");
  assert.equal(n6["Ref. Pagamento"], "1234567");
  assert.match(n6.Obs, /provisória/);
  assert.equal(p.pagamentos.length, 3);
  assert.equal(p.saldos.length, 2);
  assert.equal(p.saldos[0].ID_Conta, "CV");
});

test("conta do rótulo deduzida das despesas já registadas (≥3 e 60%), e a escolha no ecrã prevalece", () => {
  const g = [[{v: "REQUISICAO/PEDIDO de DESPACHO 02/12/2026"}]];
  const regs = [];
  for (let i = 0; i < 4; i++) { g.push([{v: "02/12/2026"}, {v: 100 + i}, {v: "FORN " + i}, {v: "Desc"}, {v: "BANCO-Z"}]); regs.push({idDocumento: "R" + i, valor: 100 + i, data: "2026-12-02", fornecedor: "Forn " + i, descricao: "", despacho: "DES-2026-000" + i, banco: "Banco X - Teste", idConta: ""}); }
  g.push([{v: "02/12/2026"}, {v: 999}, {v: "OUTRO"}, {v: "Nova"}, {v: "BANCO-Z"}]);
  g.push([{v: "TOTAL"}]);
  g.push([{v: "SALDOS"}], [{v: "BANCO-Z"}, {v: 5000}, {v: 1405}, {v: 3595}]);
  const p = M.plano(M.lerMapa(g), {registos: regs, contas: CONTAS});
  assert.equal(p.novas[0].ID_Conta, "CV");
  assert.ok(p.rotulos.find((r) => r.rotulo === "BANCO-Z").deduzida);
  const p2 = M.plano(M.lerMapa(g), {registos: regs, contas: CONTAS, mapaContas: {"BANCO-Z": "CM"}});
  assert.equal(p2.novas[0].ID_Conta, "CM");
  const p3 = M.plano(M.lerMapa(g), {registos: regs, contas: CONTAS, mapaContas: {"BANCO-Z": ""}});
  assert.equal(p3.novas[0].ID_Conta, "", "«sem conta» escolhido no ecrã");
});

test("histórico do mapa: um despacho agrupado por dia com 2+ despesas; dia com uma fica espontâneo", () => {
  const hist = [
    {Data: "2026-12-02", Linha: 5, Situacao: "existente", ID_Despesa: "A", Valor: 100, Fornecedor: "F1"},
    {Data: "2026-12-02", Linha: 6, Situacao: "nova", ID_Despesa: "B", Valor: 50, Fornecedor: "F2", Data_Saida: "2026-12-03"},
    {Data: "2026-12-02", Linha: 7, Situacao: "repetida", ID_Despesa: "", Valor: 50},
    {Data: "2026-12-03", Linha: 9, Situacao: "nova", ID_Despesa: "C", Valor: 70},
    {Data: "2026-12-04", Linha: 12, Situacao: "existente", ID_Despesa: "D", Valor: 10}, {Data: "2026-12-04", Linha: 13, Situacao: "existente", ID_Despesa: "E", Valor: 20},
  ];
  const registos = [{idDocumento: "A", estado: "Pago", valor: 100, despacho: "DES-2026-0001", idConta: "CV", dataSaida: "2026-12-02", meio: "Cheque", referencia: "123"},
    {idDocumento: "B", estado: "Pago", valor: 50, despacho: "DES-2026-0002"}, {idDocumento: "D", estado: "Aguardando Saída", valor: 10, despacho: "DES-2026-0003"}, {idDocumento: "E", estado: "Pago", valor: 20}];
  const g = M.despachosDoHistorico(hist, {registos, contas: CONTAS});
  assert.deepEqual(g.map((d) => d.ID_Despacho), ["MAPA|2026-12-02", "MAPA|2026-12-04"]);
  assert.deepEqual(g[0].linhas.map((l) => [l.ID_Despesa, l.Estado_Linha, l.Data_Saida]), [["A", "Paga", "2026-12-02"], ["B", "Paga", "2026-12-03"]]);
  assert.equal(g[0].linhas[0].Conta, "Banco X - Teste");
  assert.match(g[0].linhas[0].Motivo, /DES-2026-0001/);
  assert.equal(g[1].linhas[0].Estado_Linha, "Aprovada", "despesa ainda a aguardar saída");
  assert.equal(M.despachosDoHistorico(hist, {registos, existentes: new Set(["MAPA|2026-12-02"])}).length, 1, "não cria o mesmo dia duas vezes");
  assert.equal(M.despachosDoHistorico(hist, {registos, agrupadas: new Set(["A"])}).length, 1, "despesa já agrupada noutro despacho não conta");
});
