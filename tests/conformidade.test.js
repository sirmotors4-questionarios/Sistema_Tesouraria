// Conformidade — regras transversais (dados fictícios).
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../conformidade-core.js");
const DS = require("../despachos-core.js");

const HOJE = "2026-12-15";
const CONTAS = [{ID_Conta: "C1", Designacao_Conta: "Banco X"}, {ID_Conta: "C2", Designacao_Conta: "Banco Y"}];
const comp = {fornecedor: "F", empresa: "Alfa", categoria: "Gás", tipoCusto: "Custos Variáveis"};
const REG = [
  {idDocumento: "A", ...comp, valor: 100, data: "2026-11-01", dataDespacho: "2026-11-02", dataSaida: "2026-11-03", estado: "Pago", despacho: "DES-1", idConta: "C1", meio: "Cheque", referencia: "123456"},
  {idDocumento: "B", ...comp, fornecedor: "G", valor: 200, data: "2026-11-01", dataDespacho: "2026-11-02", dataSaida: "2026-11-04", estado: "Pago", despacho: "", idConta: "C1", meio: "Cheque", referencia: "123456"},
  {idDocumento: "C", ...comp, categoria: "", valor: 50, data: "2026-11-05", estado: "Pendente"},
  {idDocumento: "D", ...comp, valor: 50, data: "2026-11-06", estado: "Pendente"},
  {idDocumento: "E", ...comp, valor: 70, data: "2026-09-01", dataDespacho: "2026-09-02", estado: "Aguardando Saída", despacho: "DES-3"},
];
const PAG = [
  {ID_Pagamento: "P1", ID_Despesa: "A", Data_Pagamento: "2026-11-03", ID_Conta: "C1", Valor_Pagamento: 100, Estado_Pagamento: "Confirmado"},
  {ID_Pagamento: "P2", ID_Despesa: "B", Data_Pagamento: "2026-11-04", ID_Conta: "C1", Valor_Pagamento: 200, Estado_Pagamento: "Confirmado", Observacoes: "Mapa · data provisória"},
];
const MOV = [
  {ID_Movimento: "M0", ID_Conta: "C1", Data_Movimento: "2026-11-01", Valor: 1000, Saldo: 1000},
  {ID_Movimento: "M1", ID_Conta: "C1", Data_Movimento: "2026-11-03", Valor: -100, Saldo: 900},
  {ID_Movimento: "M2", ID_Conta: "C1", Data_Movimento: "2026-11-20", Valor: -999, Saldo: 1},
  {ID_Movimento: "M3", ID_Conta: "C1", Data_Movimento: "2026-11-25", Valor: -10, Saldo: -500},
];
const CONC = [{ID_Conciliacao: "pagamento|P1", ID_Movimento: "M1", Tipo_Documento: "pagamento", ID_Documento: "P1", Data_Banco: "2026-11-03"}];
const base = () => ({registos: REG, pagamentos: PAG, movimentos: MOV, conciliacao: CONC, contas: CONTAS, despachos: [], saldosMapa: [{ID_Conta: "C1", Data: "2026-11-04", Saldo_Inicial: 5000}], hoje: HOJE});
const ids = (r, id) => r.regras.find((g) => g.id === id).ocorrencias.map((o) => o.id);

test("regras dos lançamentos, despachos e saídas", () => {
  const r = K.avaliar(base());
  assert.deepEqual(ids(r, "L1"), ["C"], "sem categoria");
  assert.deepEqual(ids(r, "D1"), ["B"], "paga sem despacho");
  assert.deepEqual(ids(r, "D3"), ["E"], "despachada há mais de 30 dias");
  assert.deepEqual(ids(r, "D6").sort(), ["A", "B"], "mesmo cheque, fornecedores diferentes");
  assert.deepEqual(ids(r, "S1"), ["B"], "data provisória");
  assert.deepEqual(ids(r, "S2"), ["B"], "o extracto cobre a data e não tem o débito de 200");
  assert.deepEqual(ids(r, "L7"), [], "pendentes recentes");
});

test("regras dos extractos: débito sem documento, quebra de saldo, mapa diferente do banco", () => {
  const r = K.avaliar(base());
  assert.deepEqual(ids(r, "E4").sort(), ["mov:M2", "mov:M3"]);
  assert.equal(r.regras.find((g) => g.id === "E2").n, 2, "900 − 999 ≠ 1 e 1 − 10 ≠ −500");
  assert.equal(r.regras.find((g) => g.id === "E3").ocorrencias[0].valor, 4100, "mapa 5000 vs banco 900");
  assert.ok(r.indice < 100 && r.indice > 0);
  assert.ok(r.dominios.find((d) => d.id === "extractos").criticos >= 1);
});

test("encargos bancários não contam como débito sem documento", () => {
  const r = K.avaliar({...base(), classificar: (m) => (m.valor === -10 ? "encargo" : null)});
  assert.deepEqual(ids(r, "E4"), ["mov:M2"]);
});

test("despacho agrupado diferente da despesa e caminho certo (funil)", () => {
  const ds = DS.despachosDaBase([{ID_Despacho: "X", Nr_Despacho: "DES-9", Estado: "Aprovado"}], [{ID_Linha: "1", ID_Despacho: "X", ID_Despesa: "D", Estado_Linha: "Paga", Valor: 50}]);
  const b = {...base(), despachos: ds};
  const r = K.avaliar(b);
  assert.deepEqual(ids(r, "D5"), ["D"], "paga no despacho, pendente na despesa");
  const f = K.fluxo(b, r);
  assert.deepEqual(f.etapas.map((e) => e.n), [5, 3, 1, 1, 1], "A, E e D despachadas; só A com saída, extracto e conciliação");
  assert.equal(f.saltos.pagoSemDespacho, 1);
});

test("investigação: percurso de uma despesa e pesquisa", () => {
  const b = base(), r = K.avaliar(b);
  const t = K.rastrear("A", b, r);
  assert.deepEqual(t.passos.map((p) => p.ok), [true, true, true, true, true, true, true]);
  const t2 = K.rastrear("B", b, r);
  assert.equal(t2.passos[1].ok, false, "sem despacho");
  assert.ok(t2.ocorrencias.some((o) => o.regra === "D1"));
  assert.deepEqual(K.pesquisar("des-3", REG).map((x) => x.idDocumento), ["E"]);
  assert.deepEqual(K.emFalta(REG[2]), ["categoria"]);
});

test("regularizações: grupos detectados a partir do estado actual", () => {
  const regs = [
    {idDocumento: "P", ...comp, valor: 10, data: "2026-11-01", estado: "Pendente", despacho: "DES-7"},
    {idDocumento: "A", ...comp, valor: 20, data: "2026-11-01", estado: "Aguardando Saída", despacho: "", dataDespacho: "2026-11-02"},
    {idDocumento: "S", ...comp, valor: 30, data: "2026-11-01", estado: ""},
    {idDocumento: "S2", fornecedor: "CFM", valor: null, data: "2026-11-01", estado: "", nr: "226"},
    {idDocumento: "T", ...comp, valor: 40, data: "2026-05-21", dataDespacho: "2026-04-29", estado: "Pendente"},
    {idDocumento: "T2", ...comp, valor: 40, data: "2026-11-03", dataDespacho: "2026-10-11", estado: "Pendente"},
    {idDocumento: "T3", ...comp, valor: 40, data: "2026-10-25", dataDespacho: "2026-01-11", estado: "Pendente"},
  ];
  const ds = DS.despachosDaBase([{ID_Despacho: "X", Nr_Despacho: "DES-9", Estado: "Aprovado"}], [{ID_Linha: "1", ID_Despacho: "X", ID_Despesa: "P", Estado_Linha: "Aprovada", Valor: 10}]);
  const b = {...base(), registos: regs, pagamentos: [], despachos: ds};
  const g = Object.fromEntries(K.regularizacoes(b, K.avaliar(b)).map((x) => [x.id, x]));
  assert.deepEqual(g.despacho_pendente.itens.map((i) => i.id), ["P"]);
  assert.deepEqual(g.atribuir_numero.itens.map((i) => [i.id, i.dataSugerida]), [["A", "2026-11-02"]]);
  assert.deepEqual(g.definir_pendente.itens.map((i) => [i.id, i.bloqueada]), [["S", false], ["S2", true]]);
  // T: nenhuma inversão serve; T2: ambígua (requisição ou despacho); T3: só o despacho 11/01 → 01/11
  assert.deepEqual(g.corrigir_data.itens.map((i) => [i.id, i.campo, i.para]), [["T3", "Data de Despacho", "2026-11-01"]]);
});

test("E2: depósito de cheque com data-valor dentro do extracto não é quebra; falta de período entre extractos é", () => {
  const mov = [
    {ID_Movimento: "V1", ID_Conta: "C1", ID_Extrato: "X1", Data_Movimento: "2026-11-02", Valor: -100, Saldo: 900},
    {ID_Movimento: "V2", ID_Conta: "C1", ID_Extrato: "X1", Data_Movimento: "2026-11-04", Valor: 500, Saldo: 1400}, // cheque: data-valor
    {ID_Movimento: "V3", ID_Conta: "C1", ID_Extrato: "X1", Data_Movimento: "2026-11-02", Valor: -50, Saldo: 1350},
    {ID_Movimento: "V4", ID_Conta: "C1", ID_Extrato: "X1", Data_Movimento: "2026-11-05", Valor: -50, Saldo: 1300},
    {ID_Movimento: "V5", ID_Conta: "C1", ID_Extrato: "X2", Data_Movimento: "2026-11-20", Valor: -10, Saldo: 1000}, // falta período: 1300 − 10 ≠ 1000
    {ID_Movimento: "V6", ID_Conta: "C1", ID_Extrato: "X2", Data_Movimento: "2026-11-21", Valor: -10, Saldo: 990},
  ];
  const r = K.avaliar({...base(), movimentos: mov, conciliacao: []});
  assert.deepEqual(ids(r, "E2"), ["quebra:C1:V5"]);
});

test("E2: linha sem saldo no ficheiro do banco segue com o saldo calculado", () => {
  const mov = [
    {ID_Movimento: "S1", ID_Conta: "C1", ID_Extrato: "X", Data_Movimento: "2026-11-02", Valor: 100, Saldo: 1100},
    {ID_Movimento: "S2", ID_Conta: "C1", ID_Extrato: "X", Data_Movimento: "2026-11-02", Valor: 0.5, Saldo: ""},
    {ID_Movimento: "S3", ID_Conta: "C1", ID_Extrato: "X", Data_Movimento: "2026-11-03", Valor: 10, Saldo: 1110.5},
  ];
  assert.deepEqual(ids(K.avaliar({...base(), movimentos: mov, conciliacao: []}), "E2"), []);
});
