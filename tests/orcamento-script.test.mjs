// Office Script real: orcamento.gravar (dados fictícios)
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";
const LOG = ["Nr", "Data", "Hora", "Utilizador", "Tabela", "Chave", "Campo", "Valor Anterior", "Valor Novo", "Operação", "ID_Historico", "Motivo", "Resultado"];
function base() { const w = livro(); const fl = w.addWorksheet("Log"); fl.cab = LOG; const tl = fl.addTable(); tl.setName("tbl_log"); tl.rows = []; return w; }
const linha = (emp, mes, valor, extra = {}) => ({ID_Orcamento: [emp, 2027, "FSE", "DESPESAS GERAIS", "Gas", mes].join("|"), Empresa: emp, Ano: 2027, Mes: mes, Seccao: "FSE", Rubrica: "DESPESAS GERAIS", Linha: "Gas", Valor: valor, Valor_Sugerido: valor, Metodo: "fixo", Motivo: "", Versao: "1", ...extra});
const gravar = (w, o) => chamar(w, {operacao: "orcamento.gravar", id_pedido: "O" + Math.random(), empresa: "SIR", ano: 2027, utilizador: "ana@sir", ...o});

test("cria tbl_Orcamento, substitui empresa × ano e regista no tbl_log", () => {
  const w = base();
  let r = gravar(w, {linhas: [linha("SIR", "2027-01", 100), linha("SIR", "2027-02", 100)]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(gravar(w, {empresa: "Metrobus", linhas: [linha("Metrobus", "2027-01", 5)]}).sucesso, true);
  r = gravar(w, {linhas: [linha("SIR", "2027-01", 120, {Metodo: "manual", Motivo: "Contrato novo"})]});
  assert.equal(r.sucesso, true);
  const t = w.ler("tbl_Orcamento");
  assert.deepEqual(t.map((l) => [l.Empresa, l.Mes, l.Valor, l.Estado, l.Utilizador]), [["Metrobus", "2027-01", 5, "Rascunho", "ana@sir"], ["SIR", "2027-01", 120, "Rascunho", "ana@sir"]]);
  assert.equal(w.ler("tbl_log").filter((l) => l.Tabela === "tbl_Orcamento").length, 3);
});

test("aprovado bloqueia até reabrir com motivo; valida linhas", () => {
  const w = base();
  assert.equal(gravar(w, {estado: "Aprovado", linhas: [linha("SIR", "2027-01", 100)]}).sucesso, true);
  assert.equal(gravar(w, {linhas: [linha("SIR", "2027-01", 90)]}).codigo, "VALIDACAO");
  assert.equal(gravar(w, {reabrir: true, linhas: [linha("SIR", "2027-01", 90)]}).codigo, "VALIDACAO");
  const r = gravar(w, {reabrir: true, motivo: "Revisão do 1.º trimestre", linhas: [linha("SIR", "2027-01", 90)]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(w.ler("tbl_log").pop().Operação, "Reabrir e gravar orçamento");
  assert.equal(gravar(w, {linhas: [linha("SIR", "2026-01", 1)]}).codigo, "VALIDACAO");
  assert.equal(gravar(w, {linhas: [linha("Metrobus", "2027-01", 1)]}).codigo, "VALIDACAO");
});

test("o fluxo só deixa passar base.*: base.orcamento grava como orcamento.gravar", () => {
  const w = base();
  const r = chamar(w, {operacao: "base.orcamento", id_pedido: "A1", empresa: "SIR", ano: 2027, utilizador: "ana@sir", linhas: [linha("SIR", "2027-01", 10)]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(w.ler("tbl_Orcamento").length, 1);
});
