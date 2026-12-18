// Mapa da conciliação por conta e mês (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../conciliacao-core.js");
test("conta × mês: completos, parciais e natureza", () => {
  const mov = (id, conta, data, v) => ({ID_Movimento: id, ID_Conta: conta, Data_Movimento: data, Valor: v});
  const m = C.mapaConciliacao(
    [mov("1", "A", "2026-01-05", -10), mov("2", "A", "2026-01-20", 30), mov("3", "A", "2026-02-02", -5), mov("4", "A", "2026-02-03", -6), mov("5", "B", "15/02/2026", -1)],
    [{ID_Movimento: "1", Tipo_Documento: "despesa"}, {ID_Movimento: "2", Tipo_Documento: "recibo"}, {ID_Movimento: "3", Tipo_Documento: "salario"}, {ID_Movimento: "3", Tipo_Documento: "salario"}]);
  assert.equal(m.get("A|2026-01").estado, "completo");
  assert.deepEqual(m.get("A|2026-01").porTipo, {despesa: 1, recibo: 1});
  const f = m.get("A|2026-02");
  assert.deepEqual([f.estado, f.total, f.conciliados, f.porConciliarDebitos, f.porTipo.salario], ["parcial", 2, 1, 1, 1]);
  assert.equal(m.get("B|2026-02").estado, "por conciliar");
});
