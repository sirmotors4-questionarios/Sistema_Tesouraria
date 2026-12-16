// Conciliação de salários: escalões, lotes, aprovisionamento e grupo manual (dados fictícios).
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../conciliacao-salarios-core.js");

const sal = (id, nome, v, esc, periodo = "2026-08") => ({id_lancamento: id, codigo: "C" + id, nome, salario_liquido: v, empresa: "SIR", estado: "Finalizado", escalao: esc, periodo});
const mov = (id, data, v, descricao) => ({id, data, valor: -v, descricao});

test("lê o escalão do RH e do descritivo do banco", () => {
  assert.deepEqual(["1", "2º", "3º Escalão", "Primeiro", "II", "", null].map(S.escalao), [1, 2, 3, 1, 2, 0, 0]);
  assert.deepEqual([...S.escaloesNoTexto("PAGAMENTO DE SALARIOS 2O ESCALAO SIR REF AO MES DE OUTUBRO")], [2]);
  assert.deepEqual([...S.escaloesNoTexto("APROVISIONAMENTO ... PATRIMONIO 2o e 3o ESCALAO")].sort(), [2, 3]);
  assert.deepEqual([...S.escaloesNoTexto("PRIMEIRO ESCALAO")], [1]);
  assert.deepEqual([...S.mesesNoTexto("Salários de 2º escalão Agosto, 1º escalão Outubro")].sort((a, b) => a - b), [8, 10]);
  assert.deepEqual([...S.mesesNoTexto("TRANSF REF: SALARIO AGO METROBUS")], [8]);
});

test("um lote paga um escalão inteiro; o descritivo desempata", () => {
  const ss = [sal(1, "Ana", 100, 1), sal(2, "Rui", 200, 1), sal(3, "Eva", 300, 2), sal(4, "Leo", 400, 3)];
  // 300 = 1º escalão (100+200) ou 2º escalão (300): só o descritivo «2º escalão» decide
  const r = S.sugerir(ss, [mov("M1", "2026-09-01", 300, "PAGAMENTO DE SALARIOS 2O ESCALAO SIR"), mov("M2", "2026-09-02", 400, "Instrucao de pagto. massa SG BULK PAYMENT")]);
  assert.deepEqual(r.grupos.map((g) => [g.tipo, g.salarios.map((s) => s.id_lancamento)]).sort(), [
    ["Lote — 2º escalão agosto 2026", [3]], ["Lote — 3º escalão agosto 2026", [4]]]);
  assert.deepEqual(r.pendentes.map((s) => s.id_lancamento), [1, 2]);
  assert.ok(r.comEscalao);
});

test("um lote paga escalões de meses diferentes; aprovisionamento; vários débitos num bloco", () => {
  const ss = [sal(1, "Ana", 100, 2, "2026-08"), sal(2, "Rui", 250, 1, "2026-10"), sal(3, "Eva", 70, 3, "2026-10"), sal(4, "Leo", 30, 3, "2026-10"), sal(5, "Gil", 500, 1, "2026-09")];
  const r = S.sugerir(ss, [
    mov("M1", "2026-10-30", 350, "Salários de 2º escalão Agosto, 1º escalão Outubro"),
    mov("M2", "2026-10-30", 100, "APROVISIONAMENTO DE SALARIO 3o escalao sir"),
    mov("M3", "2026-10-05", 200, "TRANSF REF: SALARIO SETEMBRO"), mov("M4", "2026-10-05", 300, "TRANSF REF: SALARIO SETEMBRO"),
  ]);
  const t = Object.fromEntries(r.grupos.map((g) => [g.tipo, g.salarios.map((s) => s.id_lancamento).sort()]));
  assert.deepEqual(t["Lote — 2º escalão agosto 2026 + 1º escalão outubro 2026"], [1, 2]);
  assert.deepEqual(t["Aprovisionamento — 3º escalão outubro 2026"], [3, 4]);
  assert.deepEqual(t["Lote em 2 débitos — 1º escalão setembro 2026"], [5]);
  assert.equal(r.pendentes.length, 0);
});

test("sem escalão no RH, o bloco é o mês inteiro; ambiguidade não gera sugestão", () => {
  const ss = [sal(1, "Ana", 100, "", "2026-08"), sal(2, "Rui", 100, "", "2026-09")];
  const r = S.sugerir(ss, [mov("M1", "2026-09-30", 100, "BULK PAYMENT SALARIOS")]);
  assert.equal(r.grupos.length, 0, "100 pode ser Agosto ou Setembro");
  assert.equal(r.comEscalao, false);
  const r2 = S.sugerir(ss, [mov("M1", "2026-09-30", 100, "BULK PAYMENT SALARIOS SETEMBRO")]);
  assert.deepEqual(r2.grupos.map((g) => g.tipo), ["Lote — mês completo setembro 2026"]);
});

test("grupo manual só com totais iguais", () => {
  const ss = [sal(1, "Ana", 100, 1), sal(2, "Rui", 50.5, 1)];
  assert.match(S.grupoManual(ss, [mov("M1", "2026-09-01", 150, "x")]).erro, /não coincidem/);
  const g = S.grupoManual(ss, [mov("M1", "2026-09-01", 100, "x"), mov("M2", "2026-09-01", 50.5, "y")]);
  assert.ok(g.ok); assert.equal(g.grupo.tipo, "Manual — 1º escalão agosto 2026"); assert.equal(g.grupo.valor, 150.5);
  assert.match(S.grupoManual(ss, []).erro, /pelo menos/);
});

test("lançamentos de salário: só a categoria Salário, da empresa, por conciliar; comparação dos três lados", () => {
  const C = require("../conciliacao-core.js");
  const regs = [
    {id: "1", idDocumento: "D1", estado: "Pago", valor: 300, dataSaida: "2026-10-30", categoria: "Salários", empresa: "SIR", descricao: "Salários 2º escalão Outubro"},
    {id: "2", idDocumento: "D2", estado: "Pago", valor: 50, dataSaida: "2026-10-30", categoria: "Combustível", empresa: "SIR"},
    {id: "3", idDocumento: "D3", estado: "Pago", valor: 70, dataSaida: "2026-10-30", categoria: "Salário", empresa: "Metrobus"},
    {id: "4", idDocumento: "D4", estado: "Pendente", valor: 90, categoria: "Salários", empresa: "SIR"},
  ];
  const L = S.lancamentosSalariais(regs, [], [], "SIR");
  assert.deepEqual(L.map((l) => [l.chave, l.valor, l.escaloes]), [["despesa|D1", 300, [2]]]);
  assert.equal(S.lancamentosSalariais(regs, [], [{Tipo_Documento: "despesa", ID_Documento: "D1"}], "SIR").length, 0, "já conciliado");
  // a conciliação geral não vê os lançamentos de salário; o separador Salários só vê esses
  assert.deepEqual(C.pagamentosParaConciliar(regs).map((p) => p.idDocumento).sort(), ["D2"]);
  assert.deepEqual(C.pagamentosParaConciliar(regs, {salarios: "so"}).map((p) => p.idDocumento).sort(), ["D1", "D3"]);
  const cmp = S.comparar({salarios: [sal(1, "Ana", 100, 2, "2026-10"), sal(2, "Rui", 200, 2, "2026-10")], lancamentos: L, movimentos: [mov("M1", "2026-10-30", 300, "x")]});
  assert.ok(cmp.ok); assert.deepEqual(cmp.totais, {rh: 300, lancamentos: 300, banco: 300});
  const dif = S.comparar({lancamentos: L, movimentos: [mov("M1", "2026-10-30", 250, "x")]});
  assert.equal(dif.ok, false); assert.equal(dif.laBanco.diferenca, 50); assert.equal(dif.rhBanco, null);
});
