// Office Script real: banco.conciliar_salarios com salários de períodos diferentes (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

function base() {
  const w = livro();
  const fc = w.addWorksheet("Contas"); fc.cab = ["ID_Conta", "Empresa"]; const tc = fc.addTable(); tc.setName("tblContas"); tc.rows = [["K1", "SIR"]];
  const MC = ["ID_Movimento", "ID_Conta", "Conta", "Data_Movimento", "Descricao", "Valor"];
  const fm = w.addWorksheet("Mov"); fm.cab = MC; const tm = fm.addTable(); tm.setName("tbl_MovimentosBancarios");
  tm.rows = [["M1", "K1", "111", "2026-10-30", "Salarios 2o escalao Agosto, 1o escalao Outubro", -350], ["M2", "K1", "111", "2026-10-30", "outro", -5]];
  return w;
}
const s = (id, v, periodo) => ({id_lancamento: id, codigo: "C" + id, nome: "N" + id, salario_liquido: v, empresa: "SIR", estado: "Finalizado", periodo});
const pedido = (extra) => ({operacao: "banco.conciliar_salarios", id_pedido: "P" + Math.random(), id_grupo: "G1", empresa: "SIR", periodo: "2026-08", metodo: "Lote — 2º escalão agosto 2026 + 1º escalão outubro 2026", movimentos: ["M1"], ...extra});

test("um lote paga escalões de dois meses: cada salário fica com o seu período", () => {
  const w = base();
  const r = chamar(w, pedido({salarios: [s("A", 100, "2026-08"), s("B", 250, "2026-10")]}));
  assert.equal(r.sucesso, true, r.mensagem);
  const c = w.ler("tbl_ConciliacaoBancaria");
  assert.deepEqual(c.map((l) => [l.ID_Documento, l.Periodo_RH, l.Valor]), [["A", "2026-08", 1], ["B", "2026-10", 2.5]].map(([a, b, v]) => [a, b, v * 100]));
  assert.match(c[0].Motivos, /escalão/);
  // repetir o mesmo grupo é idempotente
  assert.equal(chamar(w, pedido({salarios: [s("A", 100, "2026-08"), s("B", 250, "2026-10")]})).sucesso, true);
});

test("período inválido num salário ou totais diferentes são recusados", () => {
  assert.equal(chamar(base(), pedido({salarios: [s("A", 100, "2026-13"), s("B", 250, "2026-10")]})).codigo, "VALIDACAO");
  assert.equal(chamar(base(), pedido({salarios: [s("A", 100, "2026-08")]})).codigo, "VALIDACAO");
});
