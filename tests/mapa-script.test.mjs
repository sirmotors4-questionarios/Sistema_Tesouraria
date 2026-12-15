// Office Script real: base.importar_mapa (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

const CAB_L = ["Nr", "Data", "Ano", "Mês", "Empresa", "Fornecedor", "Descrição", "Valor", "Obs", "Nr de Despacho", "Data de Despacho", "Estado do Despacho", "Data de Saída", "Status",
  "F. de Pagamento", "Ref. Pagamento", "Nome do Banco", "Nr de Conta", "ID_Despesa", "ID_Empresa", "ID_Conta", "Moeda", "Valor_Pago", "Valor_Pendente", "Data_Registo", "Data_Actualizacao", "Referencia_Externa"];
const CAB_P = ["ID_Pagamento", "ID_Despesa", "Data_Pagamento", "ID_Conta", "Meio_Pagamento", "Referencia_Transaccao", "Moeda", "Valor_Pagamento", "Estado_Pagamento", "Data_Registo", "Observacoes"];
function tabela(w, folha, nome, cab, linhas) {
  const f = w.addWorksheet(folha); f.cab = cab.slice();
  const t = f.addTable(); t.setName(nome);
  t.rows = linhas.length ? linhas.map((o) => cab.map((c) => o[c] ?? "")) : [cab.map(() => "")];
}
function base() {
  const w = livro();
  tabela(w, "T. DESPESAS", "Lançamentos", CAB_L, [
    {Nr: 10, Fornecedor: "Forn A", Valor: 500, Status: "Pago", ID_Despesa: "E1", "Nr de Despacho": "DES-2026-0040", "Nome do Banco": "Banco X"},
    {Nr: 11, Fornecedor: "Forn B", Valor: 800, Status: "Pago", ID_Despesa: "E2"},
  ]);
  tabela(w, "BD_Pagamentos", "tblPagamentos", CAB_P, []);
  return w;
}
const nova = (id, data, valor) => ({ID_Despesa: id, Data: data, Ano: 2026, "Mês": "Maio", Fornecedor: "Novo " + id, "Descrição": "Teste", Valor: valor, "Data de Despacho": data,
  "Estado do Despacho": "Finalizado", "Data de Saída": data, Status: "Pago", "Nome do Banco": "Banco X", "Nr de Conta": "0001", ID_Conta: "C1", Valor_Pago: valor, Valor_Pendente: 0,
  Referencia_Externa: "MAPA|" + id, Data_Registo: "2026-12-15T00:00:00"});
const pedido = () => ({operacao: "base.importar_mapa", id_pedido: "M" + Math.random(),
  novas: [nova("N1", "2026-05-06", 1200), nova("N2", "2026-05-07", 300)],
  actualizar: [{ID_Despesa: "E1", campos: {"Nr de Despacho": "(novo)", "Data de Despacho": "2026-05-06", "Nome do Banco": "Outro"}},
    {ID_Despesa: "E2", campos: {"Nr de Despacho": "(novo)", "Data de Despacho": "2026-05-06", "Nome do Banco": "Banco X", "Nr de Conta": "0001", ID_Conta: "C1"}}],
  pagamentos: [{ID_Pagamento: "MAPA|N1", ID_Despesa: "N1", Data_Pagamento: "2026-05-06", ID_Conta: "C1", Valor_Pagamento: 1200, Estado_Pagamento: "Confirmado"},
    {ID_Pagamento: "MAPA|N2", ID_Despesa: "N2", Data_Pagamento: "2026-05-07", ID_Conta: "C1", Valor_Pagamento: 300, Estado_Pagamento: "Confirmado"}],
  historico: [{ID_Mapa: "MAPA|N1", Linha: 5, Data: "2026-05-06", Valor: 1200, Situacao: "nova", ID_Despesa: "N1"}, {ID_Mapa: "MAPA|E2", Linha: 6, Data: "2026-05-06", Valor: 800, Situacao: "existente", ID_Despesa: "E2"}],
  saldos: [{ID_Saldo: "2026-05-06|VISTA|9", Data: "2026-05-06", Conta_Mapa: "VISTA", ID_Conta: "C1", Saldo_Inicial: 10000, Saidas: 1200, Remanescente: 8800, Linha: 9}]});
const L = (w) => Object.fromEntries(w.ler("Lançamentos").map((x) => [x.ID_Despesa, x]));

test("importar mapa: cria as novas com Nr e nº de despacho, completa só campos vazios das existentes", () => {
  const w = base();
  const r = chamar(w, pedido());
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.novos, 2);
  const l = L(w);
  assert.equal(l.N1.Nr, 12);
  assert.equal(l.N1["Nr de Despacho"], "DES-2026-0041", "continua a numeração existente");
  assert.equal(l.N2["Nr de Despacho"], "DES-2026-0042");
  assert.equal(typeof l.N1.Data, "number", "data do Excel");
  assert.equal(l.N1.Status, "Pago");
  assert.equal(l.E1["Nr de Despacho"], "DES-2026-0040", "não substitui o nº existente");
  assert.equal(l.E1["Nome do Banco"], "Banco X", "não substitui o banco existente");
  assert.equal(l.E2["Nr de Despacho"], "DES-2026-0043", "a existente sem nº recebe um");
  assert.equal(l.E2.ID_Conta, "C1");
  assert.equal(w.ler("tblPagamentos").length, 2);
  const h = w.ler("tbl_MapaDespachos");
  assert.equal(h.find((x) => x.ID_Despesa === "N1").Nr_Despacho, "DES-2026-0041");
  assert.equal(h.find((x) => x.ID_Despesa === "E2").Nr_Despacho, "DES-2026-0043");
  assert.equal(w.ler("tbl_SaldosMapa")[0].Remanescente, 8800);
});

test("repetir a importação não duplica nada", () => {
  const w = base();
  chamar(w, pedido());
  const r = chamar(w, pedido());
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.novos, 0);
  assert.equal(r.duplicados, 2);
  assert.equal(w.ler("Lançamentos").length, 4);
  assert.equal(w.ler("tblPagamentos").length, 2);
  assert.equal(w.ler("tbl_MapaDespachos").length, 2);
  assert.equal(L(w).E2["Nr de Despacho"], "DES-2026-0043", "o nº já atribuído mantém-se");
});

test("colunas que não existem em Lançamentos são recusadas sem gravar", () => {
  const w = base();
  const p = pedido(); p.novas[0].Coluna_Inventada = "x";
  const r = chamar(w, p);
  assert.equal(r.sucesso, false);
  assert.equal(w.ler("Lançamentos").length, 2);
});
