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

function baseLanc() {
  const w = livro();
  const fc = w.addWorksheet("Contas"); fc.cab = ["ID_Conta", "ID_Empresa"]; const tc = fc.addTable(); tc.setName("tblContas"); tc.rows = [["K1", "E1"]];
  const fe = w.addWorksheet("Emp"); fe.cab = ["ID_Empresa", "Nome_Empresa"]; const te = fe.addTable(); te.setName("tblEmpresas"); te.rows = [["E1", "SIR"]];
  const fm = w.addWorksheet("Mov"); fm.cab = ["ID_Movimento", "ID_Conta", "Conta", "Data_Movimento", "Descricao", "Valor"]; const tm = fm.addTable(); tm.setName("tbl_MovimentosBancarios");
  tm.rows = [["M1", "K1", "111", "2026-10-30", "BULK PAYMENT SALARIOS", -300], ["M2", "K1", "111", "2026-10-31", "Fornecedor", -50]];
  const fl = w.addWorksheet("T. DESPESAS"); fl.cab = ["Nr", "ID_Despesa", "Categoria", "Valor", "Status"]; const tl = fl.addTable(); tl.setName("Lançamentos");
  tl.rows = [["1", "D1", "Salários", 300, "Pago"], ["2", "D2", "Combustível", 50, "Pago"]];
  const fp = w.addWorksheet("Pag"); fp.cab = ["ID_Pagamento", "ID_Despesa", "Valor_Pagamento"]; const tp = fp.addTable(); tp.setName("tblPagamentos"); tp.rows = [["P1", "D1", 300], ["P2", "D2", 50]];
  return w;
}
const lig = (doc, mov, v, vb) => ({ID_Movimento: mov, Tipo_Documento: "pagamento", ID_Documento: doc, Valor: v, Valor_Banco: vb});

test("banco.conciliar recusa lançamentos da categoria Salário (só no separador Salários)", () => {
  const w = baseLanc();
  const r = chamar(w, {operacao: "banco.conciliar", id_pedido: "C1", ligacoes: [lig("P1", "M1", 300, -300)]});
  assert.equal(r.codigo, "SALARIO", r.mensagem);
  assert.equal(chamar(w, {operacao: "banco.conciliar", id_pedido: "C2", ligacoes: [lig("P2", "M2", 50, -50)]}).sucesso, true, "outras categorias continuam");
});

test("grupo salarial com o lançamento de salário: empresa pelo ID_Empresa; RH e lançamento contra o mesmo débito", () => {
  const w = baseLanc();
  const L = [{Tipo_Documento: "pagamento", ID_Documento: "P1", Documento: "Salários Outubro"}];
  // só lançamento
  let r = chamar(w, {operacao: "banco.conciliar_salarios", id_pedido: "S1", id_grupo: "G1", empresa: "SIR", periodo: "2026-10", metodo: "Manual", movimentos: ["M1"], lancamentos: L});
  assert.equal(r.sucesso, true, r.mensagem);
  let c = w.ler("tbl_ConciliacaoBancaria");
  assert.deepEqual(c.map((l) => [l.ID_Conciliacao, l.ID_Movimento, l.Valor]), [["pagamento|P1", "M1", 300]]);
  assert.equal(chamar(w, {operacao: "banco.conciliar_salarios", id_pedido: "S1b", id_grupo: "G1", empresa: "SIR", periodo: "2026-10", metodo: "Manual", movimentos: ["M1"], lancamentos: L}).sucesso, true, "idempotente");
  // RH + lançamento, num livro novo
  const w2 = baseLanc();
  r = chamar(w2, {operacao: "banco.conciliar_salarios", id_pedido: "S2", id_grupo: "G2", empresa: "SIR", periodo: "2026-10", metodo: "Lote", movimentos: ["M1"], lancamentos: L, salarios: [s("A", 100, "2026-10"), s("B", 200, "2026-10")]});
  assert.equal(r.sucesso, true, r.mensagem);
  c = w2.ler("tbl_ConciliacaoBancaria");
  assert.deepEqual(c.map((l) => l.Tipo_Documento).sort(), ["pagamento", "salario", "salario"]);
  // lançamento que não é de salário ou totais diferentes
  assert.equal(chamar(baseLanc(), {operacao: "banco.conciliar_salarios", id_pedido: "S3", id_grupo: "G3", empresa: "SIR", periodo: "2026-10", metodo: "x", movimentos: ["M2"], lancamentos: [{Tipo_Documento: "pagamento", ID_Documento: "P2"}]}).codigo, "VALIDACAO");
  assert.equal(chamar(baseLanc(), {operacao: "banco.conciliar_salarios", id_pedido: "S4", id_grupo: "G4", empresa: "SIR", periodo: "2026-10", metodo: "x", movimentos: ["M1", "M2"], lancamentos: L}).codigo, "VALIDACAO");
});

test("salários de uma empresa pagos pelas contas de outra do grupo (empresa_pagadora)", () => {
  const si = (id, v) => ({...s(id, v, "2026-08"), empresa: "Indigena"});
  // sem pagadora: a conta K1 é da SIR, não da Indigena
  let r = chamar(base(), pedido({empresa: "Indigena", salarios: [si("A", 100), si("B", 250)]}));
  assert.equal(r.codigo, "VALIDACAO");
  assert.match(r.mensagem, /Indigena/);
  const w = base();
  r = chamar(w, pedido({empresa: "Indigena", empresa_pagadora: "SIR", salarios: [si("A", 100), si("B", 250)]}));
  assert.equal(r.sucesso, true, r.mensagem);
  const c = w.ler("tbl_ConciliacaoBancaria");
  assert.deepEqual([...new Set(c.map((l) => l.Empresa_RH))], ["Indigena"]);
  assert.match(c[0].Motivos, /pago pela SIR/);
});

test("várias conciliações individuais num só pedido (banco.conciliar_salarios_individuais)", () => {
  const w = base();
  const g = (id, sal, mov) => ({id_grupo: id, periodo: "2026-08", salarios: [sal], movimentos: [mov]});
  const ped = {operacao: "banco.conciliar_salarios_individuais", id_pedido: "L1", empresa: "SIR", metodo: "Individual",
    grupos: [g("G1", s("A", 350, "2026-08"), "M1"), g("G2", s("B", 5, "2026-08"), "M2")]};
  let r = chamar(w, ped);
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.ligacoes, 2);
  const c = w.ler("tbl_ConciliacaoBancaria");
  assert.deepEqual(c.map((l) => [l.ID_Documento, l.ID_Grupo_Salarial]), [["A", "G1"], ["B", "G2"]]);
  assert.match(c[0].Motivos, /^Individual/);
  // repetir é seguro
  assert.equal(chamar(w, ped).sucesso, true);
  assert.equal(w.ler("tbl_ConciliacaoBancaria").length, 2);
  // um grupo inválido pára e diz quantos ficaram gravados
  r = chamar(base(), {...ped, id_pedido: "L2", grupos: [g("G1", s("A", 350, "2026-08"), "M1"), g("G3", s("C", 999, "2026-08"), "M2")]});
  assert.equal(r.sucesso, false);
  assert.match(r.mensagem, /Gravadas 1 de 2/);
});
