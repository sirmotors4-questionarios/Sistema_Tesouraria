// Office Script real: fundo.gravar (fundos de maneio em Lançamentos; dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

const CAB_L = ["Nr", "Data", "Empresa", "Categoria", "Requisitado Por", "Fornecedor", "Valor", "Nr de Despacho", "Status", "F. de Pagamento", "Ref. Pagamento", "ID Fundo", "Estado Fundo", "ID_Despesa", "Valor_Pago", "Valor_Pendente"];
const LOG = ["Nr", "Data", "Hora", "Utilizador", "Tabela", "Chave", "Campo", "Valor Anterior", "Valor Novo", "Operação", "ID_Historico", "Motivo", "Resultado"];
function tabela(w, folha, nome, cab, linhas) {
  const f = w.addWorksheet(folha); f.cab = cab.slice(); const t = f.addTable(); t.setName(nome);
  t.rows = linhas.length ? linhas.map((o) => cab.map((c) => o[c] ?? "")) : [cab.map(() => "")];
}
function base() {
  const w = livro();
  tabela(w, "T. DESPESAS", "Lançamentos", CAB_L, [
    {Nr: 1, Data: 46300, Empresa: "Empresa A", Categoria: "Fundo Maneio", "Requisitado Por": "Ana Teste", Valor: 1000, Status: "Pago", ID_Despesa: "E1"},
    {Nr: 2, Data: 46301, Empresa: "Empresa A", Categoria: "Combustível", Fornecedor: "Bomba X", Valor: 600, Status: "Pendente", ID_Despesa: "D1"},
    {Nr: 3, Data: 46302, Empresa: "Empresa A", Categoria: "Material de Escritório", Fornecedor: "Papelaria Y", Valor: 400, Status: "Pendente", ID_Despesa: "D2"},
    {Nr: 4, Data: 46302, Empresa: "Empresa A", Categoria: "Gás", Valor: 50, Status: "Pendente", "Nr de Despacho": "DES-2026-0001", ID_Despesa: "D3"},
    {Nr: 5, Data: 46200, Empresa: "Empresa A", Categoria: "Fundo Maneio", "Requisitado Por": "Ana Teste", Valor: 300, Status: "Pago", "ID Fundo": "FND-Ana-0001", "Estado Fundo": "Fechado", ID_Despesa: "E0"},
    {Nr: 6, Data: 46305, Empresa: "Empresa A", Categoria: "Fundo Maneio", "Requisitado Por": "Ana Teste", Valor: 800, Status: "Aguardando Saída", ID_Despesa: "E2"},
    {Nr: 7, Data: 46306, Empresa: "Empresa A", Categoria: "Fundo Maneio", "Requisitado Por": "Ana Teste", Valor: 500, Status: "Pago", "Nr de Despacho": "DES-2026-0009", ID_Despesa: "R1"},
    {Nr: 8, Data: 46306, Empresa: "Empresa A", Categoria: "Fundo Maneio", Valor: 200, Status: "Pago", "Nr de Despacho": "DES-2026-0010", ID_Despesa: "S1"},
  ]);
  const fl = w.addWorksheet("Log"); fl.cab = LOG; const tl = fl.addTable(); tl.setName("tbl_log"); tl.rows = [];
  return w;
}
const L = (w) => Object.fromEntries(w.ler("Lançamentos").map((x) => [x.ID_Despesa, x]));
const f = (w, o) => chamar(w, {operacao: "base.fundo", id_pedido: "F" + Math.random(), utilizador: "Teste", ...o});

test("gravar: cria FND-<gestor>-NNNN a partir da entrega paga e junta despesas pendentes (como o formulário)", () => {
  const w = base();
  const r = f(w, {accao: "gravar", entrega: "E1", despesas: ["D1", "D2"]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.estado, "FND-Ana-0002");
  const l = L(w);
  for (const k of ["E1", "D1", "D2"]) assert.deepEqual([l[k]["ID Fundo"], l[k]["Estado Fundo"], l[k].Status], ["FND-Ana-0002", "Aberto", "Pago"]);
  // a despesa fica paga pelo fundo (sem saída bancária); a entrega mantém o seu meio
  assert.deepEqual([l.D1["F. de Pagamento"], l.D1["Ref. Pagamento"], l.D1.Valor_Pago, l.D1.Valor_Pendente], ["Fundo de Maneio", "FND-Ana-0002", 600, 0]);
  assert.equal(l.E1["F. de Pagamento"], "");
  assert.equal(l.D3["ID Fundo"], "");
  assert.equal(w.ler("tbl_FundosCiclos")[0].Valor_Atribuido, 1000);
  // retirar uma despesa: volta a ficar livre
  assert.equal(f(w, {accao: "gravar", id_fundo: "FND-Ana-0002", despesas: ["D1"]}).sucesso, true);
  assert.deepEqual([L(w).D2["ID Fundo"], L(w).D2["Estado Fundo"], L(w).D2.Status, L(w).D2["F. de Pagamento"], L(w).D2.Valor_Pendente], ["", "", "Pendente", "", 400]);
  assert.ok(w.ler("tbl_log").some((x) => x.Operação === "Retirar despesa do fundo de maneio"));
});

test("gravar recusa entrega não paga, despesa em despacho ou de outro fundo", () => {
  const w = base();
  assert.equal(f(w, {accao: "gravar", entrega: "E2", despesas: []}).codigo, "VALIDACAO");
  assert.match(f(w, {accao: "gravar", entrega: "E1", despesas: ["D3"]}).mensagem, /despacho/);
  assert.match(f(w, {accao: "gravar", entrega: "E1", despesas: ["E0"]}).mensagem, /Fundo Maneio/);
  assert.match(f(w, {accao: "gravar", id_fundo: "FND-Ana-0001", despesas: []}).mensagem, /fechado/);
});

test("fechar só apto (prestação, verificação, documentos válidos) ou com override; fecha com Status Pago", () => {
  const w = base();
  f(w, {accao: "gravar", entrega: "E1", despesas: ["D1", "D2"]});
  const id = "FND-Ana-0002";
  assert.match(f(w, {accao: "fechar", id_fundo: id}).mensagem, /prestação de contas/);
  assert.equal(f(w, {accao: "controlo", id_fundo: id, dados: {Data_Prestacao_Contas: "2026-10-10"}}).sucesso, true);
  assert.equal(f(w, {accao: "controlo", id_fundo: id, dados: {Data_Verificacao: "2026-10-11"}}).codigo, "VALIDACAO"); // falta quem verificou
  assert.equal(f(w, {accao: "controlo", id_fundo: id, dados: {Data_Verificacao: "2026-10-11", Verificado_Por: "Teste"}}).sucesso, true);
  assert.equal(f(w, {accao: "documentos", id_fundo: id, linhas: [{ID_Despesa: "D1", Documento: "FT 12", Documento_OK: "Sim"}, {ID_Despesa: "D2", Documento: "", Documento_OK: "Não"}]}).codigo, "VALIDACAO");
  assert.equal(f(w, {accao: "documentos", id_fundo: id, linhas: [{ID_Despesa: "D1", Documento: "FT 12", Documento_OK: "Sim"}, {ID_Despesa: "D2", Documento: "VD 3", Documento_OK: "Não", Observacao: "Ilegível"}]}).sucesso, true);
  assert.match(f(w, {accao: "fechar", id_fundo: id}).mensagem, /sem documento válido/);
  assert.equal(f(w, {accao: "documentos", id_fundo: id, linhas: [{ID_Despesa: "D2", Documento: "VD 3", Documento_OK: "Sim"}]}).sucesso, true);
  const r = f(w, {accao: "fechar", id_fundo: id, nr_requisicao_reposicao: "REQ-9"});
  assert.equal(r.sucesso, true, r.mensagem);
  const l = L(w);
  for (const k of ["E1", "D1", "D2"]) assert.deepEqual([l[k]["Estado Fundo"], l[k].Status], ["Fechado", "Pago"]);
  assert.equal(l.D1["F. de Pagamento"], "Fundo de Maneio");
  assert.equal(w.ler("tbl_FundosCiclos")[0].Nr_Requisicao_Reposicao, "REQ-9");
  assert.equal(f(w, {accao: "documentos", id_fundo: id, linhas: [{ID_Despesa: "D2", Documento: "X", Documento_OK: "Sim"}]}).codigo, "VALIDACAO");
});

test("override: fecha sem estar apto, com motivo e quem autorizou (fica no registo)", () => {
  const w = base();
  f(w, {accao: "gravar", entrega: "E1", despesas: ["D1"]});
  const id = "FND-Ana-0002";
  assert.equal(f(w, {accao: "controlo", id_fundo: id, dados: {Override_Reposicao: "Sim", Motivo_Override_Reposicao: "Urgência"}}).codigo, "VALIDACAO");
  assert.equal(f(w, {accao: "controlo", id_fundo: id, dados: {Override_Reposicao: "Sim", Motivo_Override_Reposicao: "Urgência na obra", Autorizado_Por: "Gestora"}}).sucesso, true);
  const r = f(w, {accao: "fechar", id_fundo: id});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.match(r.mensagem, /override/);
  assert.ok(w.ler("tbl_log").some((x) => x.Operação === "Override de reposição do fundo" && x.Motivo === "Urgência na obra"));
});

test("o mesmo documento não justifica duas despesas", () => {
  const w = base();
  f(w, {accao: "gravar", entrega: "E1", despesas: ["D1", "D2"]});
  assert.equal(f(w, {accao: "documentos", id_fundo: "FND-Ana-0002", linhas: [{ID_Despesa: "D1", Documento: "FT 1", Documento_OK: "Sim"}]}).sucesso, true);
  assert.match(f(w, {accao: "documentos", id_fundo: "FND-Ana-0002", linhas: [{ID_Despesa: "D2", Documento: "ft 1", Documento_OK: "Sim"}]}).mensagem, /já justificou/);
});

test("reforço, gestor em falta, despesa registada no fundo e protecção contra despacho", () => {
  const w = base();
  f(w, {accao: "gravar", entrega: "E1", despesas: ["D1"]});
  const id = "FND-Ana-0002";
  let r = f(w, {accao: "reforco", id_fundo: id, entrega: "R1"});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(w.ler("tbl_FundosCiclos")[0].Valor_Atribuido, 1500);
  assert.match(f(w, {accao: "reforco", id_fundo: id, entrega: "S1"}).mensagem, /outro gestor/);
  assert.match(f(w, {accao: "gravar", entrega: "S1", despesas: []}).mensagem, /gestor/);
  assert.equal(f(w, {accao: "gestor", entrega: "S1", gestor: "Rui Teste"}).sucesso, true);
  assert.equal(L(w).S1["Requisitado Por"], "Rui Teste");
  r = f(w, {accao: "nova_despesa", id_fundo: id, despesa: {Data: "2026-10-07", Fornecedor: "Táxi", Categoria: "Transporte", Valor: 150, Documento: "RC 5"}});
  assert.equal(r.sucesso, true, r.mensagem);
  const nova = L(w)[r.estado];
  assert.deepEqual([nova.Nr, nova.Status, nova["F. de Pagamento"], nova["ID Fundo"], nova["Estado Fundo"], nova["Requisitado Por"], nova.Valor, nova.Valor_Pendente], [9, "Pago", "Fundo de Maneio", id, "Aberto", "Ana Teste", 150, 0]);
  assert.equal(w.ler("tbl_FundosDocumentos")[0].Documento, "RC 5");
  // uma despesa do fundo não se despacha nem sai do banco
  const s = chamar(w, {operacao: "base.registar_saida", id_pedido: "X1", utilizador: "Teste", saidas: [{ID_Despesa: "D1", Data_Saida: "2026-10-08", Meio: "Transferência", Referencia: "1", ID_Conta: "C1"}]});
  assert.equal(s.sucesso, false);
  assert.match(s.mensagem, /fundo de maneio/);
});

test("fechar com reposição cria a requisição Pendente pelo justificado; reabrir só reabre o fundo", () => {
  const w = base();
  f(w, {accao: "gravar", entrega: "E1", despesas: ["D1", "D2"]});
  const id = "FND-Ana-0002";
  f(w, {accao: "controlo", id_fundo: id, dados: {Data_Prestacao_Contas: "2026-10-10", Data_Verificacao: "2026-10-11", Verificado_Por: "Teste"}});
  f(w, {accao: "documentos", id_fundo: id, linhas: [{ID_Despesa: "D1", Documento: "FT 1", Documento_OK: "Sim"}, {ID_Despesa: "D2", Documento: "FT 2", Documento_OK: "Sim"}]});
  const r = f(w, {accao: "fechar", id_fundo: id, reposicao: true});
  assert.equal(r.sucesso, true, r.mensagem);
  const c = w.ler("tbl_FundosCiclos")[0], rep = L(w)[c.Nr_Requisicao_Reposicao];
  assert.deepEqual([rep.Categoria, rep.Status, rep.Valor, rep["Requisitado Por"], rep["ID Fundo"]], ["Fundo Maneio", "Pendente", 1000, "Ana Teste", ""]);
  assert.equal(f(w, {accao: "reabrir", id_fundo: id}).codigo, "VALIDACAO");
  assert.equal(f(w, {accao: "reabrir", id_fundo: id, motivo: "Fechado por engano"}).sucesso, true);
  const l = L(w);
  assert.deepEqual([l.E1.Status, l.D1.Status, l.D1["Estado Fundo"]], ["Pago", "Pago", "Aberto"]);
});
