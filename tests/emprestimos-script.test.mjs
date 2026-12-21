// Office Script real: base.emprestimo (dados fictícios)
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";
import {createRequire} from "node:module";
const E = createRequire(import.meta.url)("../emprestimos-core.js");

const LOG = ["Nr", "Data", "Hora", "Utilizador", "Tabela", "Chave", "Campo", "Valor Anterior", "Valor Novo", "Operação", "ID_Historico", "Motivo", "Resultado"];
const CAB_M = ["ID_Movimento", "ID_Conta", "Banco", "Conta", "Data_Movimento", "Data_Valor", "Referencia", "Descricao", "Debito", "Credito", "Valor", "Saldo", "ID_Extrato", "Data_Importacao"];
function tabela(w, folha, nome, cab, linhas) { const f = w.addWorksheet(folha); f.cab = cab.slice(); const t = f.addTable(); t.setName(nome); t.rows = linhas.length ? linhas.map((o) => cab.map((c) => o[c] ?? "")) : [cab.map(() => "")]; }
function base() {
  const w = livro();
  tabela(w, "Log", "tbl_log", LOG, []);
  tabela(w, "BM_Movimentos", "tbl_MovimentosBancarios", CAB_M, [
    {ID_Movimento: "m0", ID_Conta: "K1", Conta: "1", Data_Movimento: "2026-01-02", Valor: 1200, Descricao: "Desembolso crédito"},
    {ID_Movimento: "m1", ID_Conta: "K1", Conta: "1", Data_Movimento: "2026-02-10", Valor: -400, Descricao: "Pagamento de Amortização"},
    {ID_Movimento: "m2", ID_Conta: "K1", Conta: "1", Data_Movimento: "2026-02-10", Valor: -50, Descricao: "Pag.Juros Crédito"},
    {ID_Movimento: "m3", ID_Conta: "K1", Conta: "1", Data_Movimento: "2026-03-12", Valor: -5, Descricao: "Juros Mora"}]);
  return w;
}
const contrato = {Tipo: "Empréstimo bancário", Empresa: "Empresa A", Banco: "Banco X", ID_Conta: "K1", Capital: 1200, Moeda: "MZN", Taxa_Juro: 0, Imposto_Selo_Pct: 0, Metodo: "SAC", Periodicidade: "Mensal",
  Data_Contratacao: "2026-01-01", Primeiro_Pagamento: "2026-02-10", Data_Vencimento: "2026-04-10"};
const plano = E.plano(contrato).map((x) => ({...x, juros: 50, prestacao: x.capital + 50}));
const f = (w, o) => chamar(w, {operacao: "base.emprestimo", id_pedido: "E" + Math.random(), utilizador: "Teste", ...o});

test("gravar contrato com plano; nº EMP000001; capital tem de bater", () => {
  const w = base();
  assert.match(f(w, {accao: "gravar", emprestimo: contrato, parcelas: plano.slice(0, 2)}).mensagem, /difere do capital/);
  const r = f(w, {accao: "gravar", emprestimo: contrato, parcelas: plano});
  assert.equal(r.sucesso, true, r.mensagem);
  assert.equal(r.estado, "EMP000001");
  assert.deepEqual(w.ler("tbl_EmprestimoParcelas").map((x) => [x.ID_Parcela, x.Capital, x.Prestacao]), [["EMP000001|001", 400, 450], ["EMP000001|002", 400, 450], ["EMP000001|003", 400, 450]]);
  assert.equal(w.ler("tbl_Emprestimos")[0].Sentido, "Obtido");
});

test("ligar débitos do extracto: concilia o movimento; soma tem de bater; depois o plano só muda por replanear", () => {
  const w = base();
  f(w, {accao: "gravar", emprestimo: contrato, parcelas: plano});
  const id = "EMP000001";
  assert.match(f(w, {accao: "ligar", id_emprestimo: id, ligacoes: [{ID_Parcela: id + "|001", Componente: "Capital", Tipo_Origem: "movimento", ID_Origem: "m1", Valor: 300}]}).mensagem, /somar o valor do banco/);
  assert.match(f(w, {accao: "ligar", id_emprestimo: id, ligacoes: [{ID_Parcela: id + "|001", Componente: "Capital", Tipo_Origem: "movimento", ID_Origem: "m0", Valor: 1200}]}).mensagem, /débito/);
  let r = f(w, {accao: "ligar", id_emprestimo: id, ligacoes: [
    {ID_Parcela: id + "|001", Componente: "Capital", Tipo_Origem: "movimento", ID_Origem: "m1", Valor: 400},
    {ID_Parcela: id + "|001", Componente: "Juros", Tipo_Origem: "movimento", ID_Origem: "m2", Valor: 50},
    {ID_Parcela: "", Componente: "Desembolso", Tipo_Origem: "movimento", ID_Origem: "m0", Valor: 1200},
    {ID_Parcela: id + "|002", Componente: "Mora", Tipo_Origem: "movimento", ID_Origem: "m3", Valor: 5}]});
  assert.equal(r.sucesso, true, r.mensagem);
  const c = w.ler("tbl_ConciliacaoBancaria");
  assert.deepEqual(c.map((x) => [x.ID_Movimento, x.Tipo_Documento]).sort(), [["m0", "emprestimo"], ["m1", "emprestimo"], ["m2", "emprestimo"], ["m3", "emprestimo"]]);
  assert.match(f(w, {accao: "ligar", id_emprestimo: id, ligacoes: [{ID_Parcela: id + "|002", Componente: "Capital", Tipo_Origem: "movimento", ID_Origem: "m1", Valor: 400}]}).mensagem, /já está conciliado/);
  assert.match(f(w, {accao: "gravar", emprestimo: {...contrato, ID_Emprestimo: id, Taxa_Juro: 10}}).mensagem, /Replanear/);
  assert.equal(f(w, {accao: "gravar", emprestimo: {...contrato, ID_Emprestimo: id, Referencia_Contrato: "CT-9"}}).sucesso, true);
  assert.match(f(w, {accao: "anular", id_emprestimo: id, motivo: "Registo duplicado"}).mensagem, /desligue/);
  // estado calculado no site
  const [e] = E.estado({emprestimos: w.ler("tbl_Emprestimos"), parcelas: w.ler("tbl_EmprestimoParcelas").map((x) => ({...x, Data_Vencimento: E.iso(x.Data_Vencimento)})), pagamentos: w.ler("tbl_EmprestimoPagamentos").map((x) => ({...x, Data: E.iso(x.Data)})), hoje: "2026-03-20"});
  assert.deepEqual(e.parcelas.map((p) => p.estado), ["Pago", "Em atraso", "Pendente"]);
  assert.deepEqual([e.desembolsado, e.mora, e.capitalDivida], [1200, 5, 800]);
  // desligar remove a ligação e a conciliação
  const lig = w.ler("tbl_EmprestimoPagamentos").find((x) => x.ID_Origem === "m3").ID_Ligacao;
  assert.equal(f(w, {accao: "desligar", id_emprestimo: id, ligacoes: [lig], motivo: "Mora de outro crédito"}).sucesso, true);
  assert.equal(w.ler("tbl_ConciliacaoBancaria").some((x) => x.ID_Movimento === "m3"), false);
  // banco.desfazer na conciliação também limpa a ligação
  assert.equal(chamar(w, {operacao: "banco.desfazer", id_pedido: "D1", movimentos: ["m2"], motivo: "teste", utilizador: "T"}).sucesso, true);
  assert.equal(w.ler("tbl_EmprestimoPagamentos").some((x) => x.ID_Origem === "m2"), false);
});

test("replanear: prestações futuras sem pagamentos ficam anuladas e entram as novas; colaborador com desconto e anteriores", () => {
  const w = base();
  f(w, {accao: "gravar", emprestimo: contrato, parcelas: plano});
  const id = "EMP000001";
  f(w, {accao: "ligar", id_emprestimo: id, ligacoes: [{ID_Parcela: id + "|001", Componente: "Prestação", Tipo_Origem: "anterior", ID_Origem: "", Valor: 450, Descricao: "Paga antes do início do sistema"}]});
  assert.match(f(w, {accao: "replanear", id_emprestimo: id, desde: "2026-02-01", motivo: "Revisão da taxa", parcelas: []}).mensagem, /pagamentos ligados/);
  const novo = [{data: "2026-03-10", capital: 800, juros: 80, selo: 0, prestacao: 880, saldo: 0}];
  const r = f(w, {accao: "replanear", id_emprestimo: id, desde: "2026-03-01", motivo: "Revisão da taxa", taxa: 12, parcelas: novo});
  assert.equal(r.sucesso, true, r.mensagem);
  const ps = w.ler("tbl_EmprestimoParcelas");
  assert.deepEqual(ps.map((x) => [x.Nr_Parcela, x.Anulada, x.Origem]), [[1, "Não", "Gerado"], [2, "Sim", "Gerado"], [3, "Sim", "Gerado"], [4, "Não", "Replaneado"]]);
  assert.equal(w.ler("tbl_Emprestimos")[0].Taxa_Juro, 12);
  // colaborador: desconto no salário
  const col = {...contrato, Tipo: "Empréstimo a colaborador", Banco: "João Teste", ID_Conta: "", Capital: 300, Metodo: "SAC", Data_Vencimento: "2026-04-10"};
  const r2 = f(w, {accao: "gravar", emprestimo: col, parcelas: E.plano(col)});
  assert.equal(r2.estado, "EMP000002");
  assert.equal(w.ler("tbl_Emprestimos")[1].Sentido, "Concedido");
  assert.equal(f(w, {accao: "ligar", id_emprestimo: "EMP000002", ligacoes: [{ID_Parcela: "EMP000002|001", Componente: "Prestação", Tipo_Origem: "desconto", ID_Origem: "RH 2026-02", Data: "2026-02-28", Valor: 100, Descricao: "Salário de Fevereiro"}]}).sucesso, true);
  assert.match(f(w, {accao: "ligar", id_emprestimo: id, ligacoes: [{ID_Parcela: id + "|004", Componente: "Prestação", Tipo_Origem: "desconto", ID_Origem: "x", Data: "2026-03-01", Valor: 10, Descricao: "x"}]}).mensagem, /colaboradores/);
});
