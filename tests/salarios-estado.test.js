// Estado por empresa/mês e agrupamento dos individuais (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const core = require("../conciliacao-salarios-core.js");
const c = (doc, emp, per, grupo, mov, v, data) => ({Tipo_Documento: "salario", ID_Documento: doc, Empresa_RH: emp, Periodo_RH: per, ID_Grupo_Salarial: grupo, ID_Movimento: mov, Valor: v, Valor_Banco: -v, Data_Banco: data, Documento: doc + " · Nome " + doc, Codigo_RH: doc, Motivos: "Individual"});

test("estado por empresa e mês", () => {
  const e = core.estadoPeriodos(
    [{empresa: "SIR", ano: 2026, mes: 1, finalizados: 2}, {empresa: "SIR", ano: 2026, mes: 2, finalizados: 3}, {empresa: "Metrobus", ano: 2026, mes: 2, finalizados: 4}],
    [c("A", "SIR", "2026-01", "G1", "M1", 1), c("B", "SIR", "2026-01", "G1", "M1", 1), c("C", "sir", "2026-02", "G2", "M2", 1), c("C", "SIR", "2026-02", "G2", "M2", 1)]);
  assert.equal(e.get("SIR|2026-01").estado, "conciliado");
  assert.deepEqual([e.get("SIR|2026-02").estado, e.get("SIR|2026-02").conciliados], ["parcial", 1]);
  assert.equal(e.get("Metrobus|2026-02").estado, "por conciliar");
});

test("individuais do mesmo mês ficam numa entrada com as datas de cada débito", () => {
  const h = core.agruparIndividuais(core.historico([
    c("A", "SIR", "2026-02", "G1", "M1", 100, "2026-03-16"), c("B", "SIR", "2026-02", "G2", "M2", 50, "2026-03-15"),
    c("C", "SIR", "2026-03", "G3", "M3", 70, "2026-04-02"),
    {...c("D", "SIR", "2026-01", "G4", "M4", 10, "2026-02-20"), Motivos: "Lote"}, {...c("E", "SIR", "2026-01", "G4", "M4", 20, "2026-02-20"), Motivos: "Lote"},
  ]));
  const fev = h.find((g) => g.tipo === "individuais" && g.periodos[0] === "2026-02");
  assert.equal(fev.itens.length, 2);
  assert.deepEqual(fev.itens.map((x) => [x.codigo, x.data]), [["B", "2026-03-15"], ["A", "2026-03-16"]]);
  assert.equal(fev.totais.salarios, 150);
  assert.equal(h.filter((g) => g.tipo === "individuais").length, 2);
  assert.equal(h.find((g) => g.id === "G4").salarios.length, 2);
});
