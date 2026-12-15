// Office Script real (base.despacho / base.configurar) sobre um livro em memória — dados fictícios.
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

const CAB_L = ["Nr", "Data", "Nr de Requisição", "Empresa", "Tipo de Custo", "Categoria", "Fornecedor", "Valor", "Nr de Despacho", "Data de Despacho", "Estado do Despacho",
  "Data de Saída", "Status", "F. de Pagamento", "Ref. Pagamento", "Nome do Banco", "Nr de Conta", "ID_Despesa", "ID_Conta"];
const CAB_P = ["ID_Pagamento", "ID_Despesa", "Data_Pagamento", "ID_Conta", "Meio_Pagamento", "Referencia_Transaccao", "Moeda", "Valor_Pagamento", "Estado_Pagamento",
  "ID_Responsavel", "Data_Registo", "Data_Confirmacao", "ID_Confirmador", "Comprovativo_URL", "Observacoes"];
function tabela(w, folha, nome, cab, linhas) {
  const f = w.addWorksheet(folha);
  f.cab = cab.slice();
  const t = f.addTable();
  t.setName(nome);
  t.rows = linhas.length ? linhas.map((o) => cab.map((c) => o[c] ?? "")) : [cab.map(() => "")];
  return t;
}
function base() {
  const w = livro();
  tabela(w, "T. DESPESAS", "Lançamentos", CAB_L, [
    {Nr: 1, "Nr de Requisição": "R1", Empresa: "Alfa", Valor: 1000, Status: "Pendente", ID_Despesa: "D1", "Tipo de Custo": "Custos Fixos", Categoria: "Serviços", Fornecedor: "Forn 1"},
    {Nr: 2, "Nr de Requisição": "R2", Empresa: "Beta", Valor: 250, Status: "Pendente", ID_Despesa: "D2", "Tipo de Custo": "Custos Variáveis", Categoria: "Gás", Fornecedor: "Forn 2"},
    {Nr: 3, "Nr de Requisição": "R3", Empresa: "Alfa", Valor: 75, Status: "Pendente", ID_Despesa: "D3", "Tipo de Custo": "Custos Variáveis", Categoria: "Água", Fornecedor: "Forn 3"},
    {Nr: 5, "Nr de Requisição": "R5", Empresa: "Alfa", Valor: 60, Status: "Pendente", ID_Despesa: "D5"},
    {Nr: 4, "Nr de Requisição": "R4", Empresa: "Alfa", Valor: 9, Status: "Pago", ID_Despesa: "D4", "Nr de Despacho": "DES-2026-0041"},
  ]);
  tabela(w, "BD_Pagamentos", "tblPagamentos", CAB_P, []);
  tabela(w, "BD_Configuracoes", "tblConfiguracoes", ["Chave", "Valor", "Tipo_Dado", "Descricao", "Categoria", "Editavel", "Data_Vigencia", "Data_Actualizacao", "ID_Responsavel"],
    [{Chave: "Casas_Decimais", Valor: "2"}]);
  return w;
}
const L = (w) => Object.fromEntries(w.ler("Lançamentos").map((x) => [x.ID_Despesa, x]));
const linhas = (ids) => ids.map((id, i) => ({ID_Despesa: id, Requisicao: "R" + id.slice(1), Empresa: "Alfa", Valor: [1000, 250, 75][Number(id.slice(1)) - 1]}));
const pedir = (w, accao, campos) => chamar(w, {operacao: "base.despacho", accao, id_pedido: "P-" + accao + Math.random(), utilizador: "Teste", ...campos});

test("despacho agrupado: ciclo completo grava despacho, linhas, Lançamentos e tblPagamentos", () => {
  const w = base();
  let r = pedir(w, "guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10", Descricao: "Semana"}, linhas: linhas(["D1", "D2", "D3"])});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.nome_padronizado, "DES-2026-0042", "numeração continua os despachos existentes");
  assert.equal(w.ler("tbl_DespachoLinhas").length, 3);
  assert.equal(L(w).D1["Nr de Despacho"], "", "em preparação ainda não marca a despesa");

  r = pedir(w, "guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10"}, linhas: linhas(["D1", "D2", "D3"])});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(w.ler("tbl_DespachoLinhas").length, 3, "guardar de novo substitui as linhas");
  assert.equal(w.ler("tbl_Despachos")[0].Nr_Despacho, "DES-2026-0042", "mantém o nº");

  const outro = pedir(w, "guardar", {despacho: {ID_Despacho: "X2", Data_Despacho: "2026-12-10"}, linhas: linhas(["D1"])});
  assert.equal(outro.sucesso, false);
  assert.match(outro.mensagem, /já está no despacho DES-2026-0042/);

  assert.equal(pedir(w, "aprovar", {ID_Despacho: "X1", aprovado_por: "Dir", aprovadas: ["D1"]}).codigo, "ESTADO");
  r = pedir(w, "enviar", {ID_Despacho: "X1"});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(L(w).D2["Nr de Despacho"], "DES-2026-0042");
  assert.equal(L(w).D2["Estado do Despacho"], "Por Aprovar");
  assert.equal(typeof L(w).D2["Data de Despacho"], "number", "data como data do Excel");

  r = pedir(w, "aprovar", {ID_Despacho: "X1", aprovado_por: "Direcção", aprovadas: ["D1", "D2"], retiradas: [{ID_Despesa: "D3", Motivo: "Próxima semana"}]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(L(w).D1.Status, "Aguardando Saída");
  assert.equal(L(w).D3.Status, "Pendente");
  assert.equal(L(w).D3["Nr de Despacho"], "", "a retirada fica livre para outro despacho");
  assert.equal(w.ler("tbl_Despachos")[0].Total_Aprovado, 1250);

  r = pedir(w, "desembolsar", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Meio_Pagamento: "Cheque", ID_Conta: "C1", Conta: "Banco X - Alfa", Nr_Conta: "0001", Data_Desembolso: "2026-12-11"}]});
  assert.equal(r.sucesso, false);
  assert.match(r.mensagem, /nº do cheque em falta/);
  r = pedir(w, "desembolsar", {ID_Despacho: "X1", linhas: [
    {ID_Despesa: "D1", Meio_Pagamento: "Cheque", Referencia: "00123", ID_Conta: "C1", Conta: "Banco X - Alfa", Nr_Conta: "0001", Data_Desembolso: "2026-12-11"},
    {ID_Despesa: "D2", Meio_Pagamento: "Transferência", Referencia: "TRF-77", ID_Conta: "C1", Conta: "Banco X - Alfa", Nr_Conta: "0001", Data_Desembolso: "2026-12-11"}]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.estado, "Desembolsado");
  assert.equal(L(w).D1["Ref. Pagamento"], "00123");
  assert.equal(L(w).D1["Data de Saída"], "", "o desembolso não é a saída bancária");
  let pags = w.ler("tblPagamentos");
  assert.equal(pags.length, 2);
  assert.equal(pags[0].Estado_Pagamento, "Registado");
  assert.equal(pags[0].Referencia_Transaccao, "00123");

  r = pedir(w, "saida", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Data_Saida: "2026-12-13"}]});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.estado, "Desembolsado", "falta a saída da D2");
  assert.equal(L(w).D1.Status, "Pago");
  r = pedir(w, "saida", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D2", Data_Saida: "2026-12-15"}]});
  assert.equal(r.estado, "Finalizado");
  assert.equal(L(w).D1["Estado do Despacho"], "Finalizado");
  pags = w.ler("tblPagamentos");
  assert.equal(pags.length, 2, "a saída actualiza o pagamento, não duplica");
  assert.ok(pags.every((p) => p.Estado_Pagamento === "Confirmado" && typeof p.Data_Pagamento === "number"));
  assert.equal(L(w).D4.Status, "Pago", "outras despesas intactas");
});

test("não agrupa despesas que já não estão pendentes; anular devolve a pendente", () => {
  const w = base();
  const r = pedir(w, "guardar", {despacho: {ID_Despacho: "X9", Data_Despacho: "2026-12-10"}, linhas: [{ID_Despesa: "D4", Valor: 9}]});
  assert.equal(r.codigo, "CONFLITO");
  assert.equal(w.ler("tbl_Despachos").length, 0, "nada gravado");
  pedir(w, "guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10"}, linhas: linhas(["D1"])});
  pedir(w, "enviar", {ID_Despacho: "X1"});
  const a = pedir(w, "anular", {ID_Despacho: "X1"});
  assert.equal(a.sucesso, true, a.mensagem);
  assert.equal(L(w).D1["Nr de Despacho"], "");
  assert.equal(L(w).D1.Status, "Pendente");
  assert.equal(pedir(w, "guardar", {despacho: {ID_Despacho: "X2", Data_Despacho: "2026-12-10"}, linhas: linhas(["D1"])}).sucesso, true, "volta a poder ser agrupada");
});

test("base.configurar grava só cores de empresas na tblConfiguracoes", () => {
  const w = base();
  let r = chamar(w, {operacao: "base.configurar", id_pedido: "C1", definicoes: [{Chave: "Cor_Empresa:Alfa", Valor: "#2563EB"}]});
  assert.equal(r.sucesso, true, r.mensagem);
  r = chamar(w, {operacao: "base.configurar", id_pedido: "C2", definicoes: [{Chave: "Cor_Empresa:Alfa", Valor: "#16a34a"}]});
  const c = w.ler("tblConfiguracoes");
  assert.equal(c.length, 2);
  assert.equal(c[1].Valor, "#16a34a", "actualiza a mesma chave");
  r = chamar(w, {operacao: "base.configurar", id_pedido: "C3", definicoes: [{Chave: "Casas_Decimais", Valor: "#000000"}]});
  assert.equal(r.sucesso, false, "outras definições não podem ser alteradas por aqui");
});

test("base.consultar devolve as tabelas dos despachos e as configurações", () => {
  const w = base();
  pedir(w, "guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10"}, linhas: linhas(["D1"])});
  const r = chamar(w, {operacao: "base.consultar", id_pedido: "Q"});
  const nomes = JSON.parse(r.tabelas_json).map((t) => t.tabela);
  for (const n of ["tbl_Despachos", "tbl_DespachoLinhas", "tblConfiguracoes"]) assert.ok(nomes.includes(n), n);
});

test("despachos do histórico do mapa: cria agrupados com nº próprio, sem mexer em Lançamentos, e não repete", () => {
  const w = base();
  const antes = JSON.stringify(w.ler("Lançamentos"));
  const desp = [{ID_Despacho: "MAPA|2026-12-02", Data_Despacho: "2026-12-02", Descricao: "Mapa 02/12", linhas: [
    {ID_Despesa: "D1", Valor: 1000, Estado_Linha: "Paga", Data_Saida: "2026-12-03", Empresa: "Alfa"}, {ID_Despesa: "D2", Valor: 250, Estado_Linha: "Aprovada"}]},
    {ID_Despacho: "MAPA|2026-12-01", Data_Despacho: "2026-12-01", linhas: [{ID_Despesa: "D3", Valor: 75, Estado_Linha: "Paga"}, {ID_Despesa: "D4", Valor: 9, Estado_Linha: "Paga"}]}];
  let r = chamar(w, {operacao: "base.despachos_historico", id_pedido: "H1", despachos: desp});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.novos, 2);
  const d = w.ler("tbl_Despachos");
  assert.deepEqual(d.map((x) => [x.ID_Despacho, x.Nr_Despacho, x.Estado]), [["MAPA|2026-12-01", "DES-2026-0042", "Finalizado"], ["MAPA|2026-12-02", "DES-2026-0043", "Aprovado"]], "por ordem de data");
  assert.equal(w.ler("tbl_DespachoLinhas").length, 4);
  assert.equal(JSON.stringify(w.ler("Lançamentos")), antes, "Lançamentos intacta");
  r = chamar(w, {operacao: "base.despachos_historico", id_pedido: "H2", despachos: desp});
  assert.equal(r.novos, 0);
  assert.equal(w.ler("tbl_Despachos").length, 2);
});

test("conformidade: não se envia à Direcção um despacho com despesas incompletas", () => {
  const w = base();
  pedir(w, "guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10"}, linhas: [{ID_Despesa: "D1", Valor: 1000}, {ID_Despesa: "D5", Valor: 60}]});
  const r = pedir(w, "enviar", {ID_Despacho: "X1"});
  assert.equal(r.codigo, "INCOMPLETA");
  assert.match(r.mensagem, /D5: falta Fornecedor, Categoria, Tipo de Custo/);
  assert.equal(w.ler("tbl_Despachos")[0].Estado, "Em preparação", "nada mudou");
});
