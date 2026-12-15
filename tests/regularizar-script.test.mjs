// Office Script real: base.regularizar (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

const CAB = ["Nr", "Data", "Empresa", "Fornecedor", "Valor", "Obs", "Nr de Despacho", "Data de Despacho", "Estado do Despacho", "Data de Saída", "Status", "ID_Despesa", "Data_Actualizacao"];
const S = (a, m, d) => Math.round(Date.UTC(a, m - 1, d) / 86400000) + 25569;
function base() {
  const w = livro();
  const f = w.addWorksheet("T. DESPESAS"); f.cab = CAB.slice(); const t = f.addTable(); t.setName("Lançamentos");
  const L = [
    {ID_Despesa: "P1", Empresa: "Alfa", Fornecedor: "F", Valor: 100, Status: "Pendente", "Nr de Despacho": "DES-2026-0040"},
    {ID_Despesa: "A1", Empresa: "Alfa", Fornecedor: "F", Valor: 50, Status: "Aguardando Saída"},
    {ID_Despesa: "G1", Empresa: "Alfa", Fornecedor: "F", Valor: 70, Status: "Pago", "Data de Saída": S(2026, 3, 5), Obs: "nota antiga"},
    {ID_Despesa: "V1", Empresa: "Alfa", Fornecedor: "F", Valor: 30, Status: ""},
    {ID_Despesa: "V2", Empresa: "", Fornecedor: "CFM", Valor: "", Status: ""},
    {ID_Despesa: "D1", Empresa: "Alfa", Fornecedor: "F", Valor: 10, Status: "Pago", Data: S(2026, 5, 21), "Data de Despacho": S(2026, 4, 29)},
  ];
  t.rows = L.map((o) => CAB.map((c) => o[c] ?? ""));
  chamar(w, {operacao: "base.despachos_historico", id_pedido: "H", despachos: [{ID_Despacho: "MAPA|2026-12-01", Data_Despacho: "2026-12-01",
    linhas: [{ID_Despesa: "P1", Valor: 100, Estado_Linha: "Aprovada"}, {ID_Despesa: "X9", Valor: 5, Estado_Linha: "Paga"}]}]});
  return w;
}
const L = (w) => Object.fromEntries(w.ler("Lançamentos").map((x) => [x.ID_Despesa, x]));
const reg = (w, accao, itens, extra = {}) => chamar(w, {operacao: "base.regularizar", id_pedido: "R" + Math.random(), accao, itens, utilizador: "Teste", ...extra});

test("despacho_pendente: Pendente com nº num agrupado aprovado passa a Aguardando Saída", () => {
  const w = base();
  const r = reg(w, "despacho_pendente", [{ID_Despesa: "P1"}]);
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(L(w).P1.Status, "Aguardando Saída");
  assert.equal(L(w).P1["Estado do Despacho"], "Aprovado");
  assert.equal(L(w).P1["Data de Despacho"], S(2026, 12, 1));
  assert.equal(reg(w, "despacho_pendente", [{ID_Despesa: "P1"}]).sucesso, false, "repetir é recusado");
});

test("atribuir_numero e regularizar_pago: nº novo a seguir ao maior; o pago exige quem autorizou", () => {
  const w = base();
  let r = reg(w, "atribuir_numero", [{ID_Despesa: "A1", Data_Despacho: "2026-12-10"}]);
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(L(w).A1["Nr de Despacho"], "DES-2026-0042", "depois de DES-2026-0041 (o agrupado)");
  assert.equal(reg(w, "regularizar_pago", [{ID_Despesa: "G1"}]).codigo, "VALIDACAO");
  r = reg(w, "regularizar_pago", [{ID_Despesa: "G1"}], {autorizado_por: "Director Financeiro"});
  assert.equal(r.sucesso, true, r.mensagem);
  const g = L(w).G1;
  assert.equal(g["Nr de Despacho"], "DES-2026-0043");
  assert.equal(g["Estado do Despacho"], "Finalizado");
  assert.equal(g["Data de Despacho"], S(2026, 3, 5), "a data da saída");
  assert.match(g.Obs, /^nota antiga \| Regularização: pago sem despacho; autorizado por Director Financeiro/);
});

test("definir_pendente só com valor, fornecedor e empresa; corrigir_data só inverte dia e mês", () => {
  const w = base();
  assert.equal(reg(w, "definir_pendente", [{ID_Despesa: "V1"}]).sucesso, true);
  assert.equal(L(w).V1.Status, "Pendente");
  assert.match(reg(w, "definir_pendente", [{ID_Despesa: "V2"}]).mensagem, /complete no Excel/);
  assert.equal(reg(w, "corrigir_data", [{ID_Despesa: "D1", Campo: "Data", De: "2026-05-21", Para: "2026-01-01"}]).sucesso, false, "não é uma inversão");
  const r = reg(w, "corrigir_data", [{ID_Despesa: "D1", Campo: "Data de Despacho", De: "2026-04-29", Para: "2026-29-04"}]);
  assert.equal(r.sucesso, false, "29 não pode ser mês");
  const w2 = base();
  const L2 = w2.ler("Lançamentos"); // D1: requisição 21/05, despacho 29/04 → só a requisição poderia estar trocada? 21 > 12: não
  assert.equal(reg(w2, "corrigir_data", [{ID_Despesa: "D1", Campo: "Data", De: "2026-05-21", Para: "2026-21-05"}]).sucesso, false);
});
