// Mapa da conciliação por conta e mês, separado por natureza (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../conciliacao-core.js");
const mov = (id, conta, data, v, d = "Movimento") => ({ID_Movimento: id, ID_Conta: conta, Data_Movimento: data, Valor: v, Descricao: d});

test("conta × mês: completos, parciais e natureza", () => {
  const m = C.mapaConciliacao(
    [mov("1", "A", "2026-01-05", -10), mov("2", "A", "2026-01-20", 30), mov("3", "A", "2026-02-02", -5), mov("4", "A", "2026-02-03", -6), mov("5", "B", "15/02/2026", -1)],
    [{ID_Movimento: "1", Tipo_Documento: "despesa"}, {ID_Movimento: "2", Tipo_Documento: "recibo"}, {ID_Movimento: "3", Tipo_Documento: "salario"}, {ID_Movimento: "3", Tipo_Documento: "salario"}]);
  assert.equal(m.get("A|2026-01").estado, "completo");
  assert.deepEqual(m.get("A|2026-01").porTipo, {despesa: 1, recibo: 1});
  const f = m.get("A|2026-02");
  assert.deepEqual([f.estado, f.total, f.conciliados, f.porConciliarDebitos, f.familias.salarios.conciliados], ["parcial", 2, 1, 1, 1]);
  assert.equal(m.get("B|2026-02").estado, "por conciliar");
});

test("encargos bancários justificados à parte; fechos TPA e salários pendentes na sua natureza", () => {
  const m = C.mapaConciliacao([
    mov("1", "A", "2026-03-01", -150, "Comissao de manutencao de conta"), mov("2", "A", "2026-03-02", 9000, "Fecho TPA 123456"),
    mov("3", "A", "2026-03-03", -500000, "Instrucao de pagto. massa SG BULK PAYMENT SALARIOS"), mov("4", "A", "2026-03-04", -700, "Pagamento de Cheque 1"),
    mov("5", "A", "2026-03-05", 9100, "Fecho TPA 123457"),
  ], [{ID_Movimento: "5", Tipo_Documento: "vd"}]);
  const x = m.get("A|2026-03");
  assert.equal(x.encargos, 1);
  assert.equal(x.familias.encargos.estado, "completo");
  assert.deepEqual([x.familias.fechos.total, x.familias.fechos.conciliados, x.familias.fechos.estado], [2, 1, "parcial"]);
  assert.equal(x.familias.salarios.total, 1);
  assert.equal(x.familias.despesas.total, 1);
  assert.deepEqual([x.total, x.conciliados], [4, 1]); // encargos fora do «por conciliar»
});
