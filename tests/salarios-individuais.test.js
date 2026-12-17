// Conciliação individual por escalão (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const core = require("../conciliacao-salarios-core.js");
const s = (id, nome, v, periodo) => ({id_lancamento: id, codigo: id, nome, salario_liquido: v, periodo});
const m = (id, data, v, descricao = "Transferencia MTR Cust Debit") => ({id, data, valor: -v, descricao});

test("um débito por salário; meses mais antigos primeiro; ignora bulk e fora da janela", () => {
  const r = core.individuais(
    [s("A", "Ana Teste Exemplo", 522270, "2026-03"), s("B", "Ana Teste Exemplo", 522270, "2026-02"), s("C", "Carlos Teste", 150000.84, "2026-02"), s("D", "Dora", 999, "2026-02")],
    [m("M1", "2026-03-16", 522270), m("M2", "2026-03-25", 522270), m("M3", "2026-03-16", 150000.84), m("M4", "2026-02-20", 999, "Instrucao de pagto. massa SG BULK PAYMENT"), m("M5", "2025-12-01", 150000.84)]);
  assert.deepEqual(r.pares.map((p) => [p.salario.id_lancamento, p.movimento.id]), [["B", "M1"], ["C", "M3"], ["A", "M2"]]);
  assert.deepEqual(r.semDebito.map((x) => x.id_lancamento), ["D"]);
  assert.equal(r.pares[0].alternativas, 1);
});

test("nome no descritivo tem preferência sobre a data", () => {
  const r = core.individuais([s("A", "Simiao Armando Zandamela", 1000, "2026-03")], [m("M1", "2026-03-10", 1000), m("M2", "2026-03-20", 1000, "SIMIAO ARMANDO ZANDAMELA")]);
  assert.equal(r.pares[0].movimento.id, "M2");
  assert.equal(r.pares[0].porNome, true);
});
