// Office Script real: fecho de períodos da conciliação e registo de auditoria no tbl_log (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

const LOG = ["Nr", "Data", "Hora", "Utilizador", "Tabela", "Chave", "Campo", "Valor Anterior", "Valor Novo", "Operação", "ID_Historico", "Motivo", "Resultado"];
function base({log = true} = {}) {
  const w = livro();
  const fc = w.addWorksheet("Contas"); fc.cab = ["ID_Conta", "Empresa"]; const tc = fc.addTable(); tc.setName("tblContas"); tc.rows = [["K1", "SIR"]];
  const fm = w.addWorksheet("Mov"); fm.cab = ["ID_Movimento", "ID_Conta", "Conta", "Data_Movimento", "Descricao", "Valor"]; const tm = fm.addTable(); tm.setName("tbl_MovimentosBancarios");
  tm.rows = [["M1", "K1", "111", "2026-03-05", "Transferencia", -100], ["M2", "K1", "111", "2026-03-06", "Comissao", -100], ["M3", "K1", "111", "2026-04-01", "Outro", -100]];
  if (log) { const fl = w.addWorksheet("Log"); fl.cab = LOG; const tl = fl.addTable(); tl.setName("tbl_log"); tl.rows = [[1, "2026-07-08", "14:55:15", "Mvala", "tbl_transferencias", "x", "Valor", 1, 2, "Alteração", "h1", "", ""]]; }
  return w;
}
const ligar = (w, mov, doc) => chamar(w, {operacao: "banco.conciliar", id_pedido: "C" + mov + Math.random(), utilizador: "ana@sir", ligacoes: [{ID_Movimento: mov, Tipo_Documento: "despesa", ID_Documento: doc, Documento: doc, Valor: 100, Valor_Banco: -100, Data_Banco: "2026-03-05", Conta: "111", Metodo: "confirmado"}]});
const fechar = (w, extra = {}) => chamar(w, {operacao: "banco.fechar_periodo", id_pedido: "F" + Math.random(), id_conta: "K1", periodo: "2026-03", accao: "fechar", utilizador: "ana@sir", ...extra});

test("só fecha o mês completo (encargos justificados) e regista no tbl_log", () => {
  const w = base();
  assert.equal(ligar(w, "M1", "D1").sucesso, true);
  let r = fechar(w);
  assert.equal(r.codigo, "VALIDACAO"); assert.match(r.mensagem, /1 de 2/);
  r = fechar(w, {justificados: ["M2"], resumo: "Saldo banco 100"});
  assert.equal(r.sucesso, true, r.mensagem);
  const log = w.ler("tbl_log").filter((l) => l.Tabela === "Fecho_Conciliacao");
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].Chave, log[0]["Valor Novo"], log[0].Utilizador, log[0].Nr, log[0].Resultado], ["K1|2026-03", "Fechado", "ana@sir", 2, "Saldo banco 100"]);
  assert.equal(fechar(w, {justificados: ["M2"]}).sucesso, true); // idempotente, sem nova linha
  assert.equal(w.ler("tbl_log").filter((l) => l.Tabela === "Fecho_Conciliacao").length, 1);
});

test("mês fechado bloqueia conciliar e desfazer; reabrir exige motivo e fica registado", () => {
  const w = base();
  ligar(w, "M1", "D1"); fechar(w, {justificados: ["M2"]});
  assert.equal(ligar(w, "M2", "D2").codigo, "PERIODO_FECHADO");
  assert.equal(chamar(w, {operacao: "banco.desfazer", id_pedido: "X1", movimentos: ["M1"], motivo: "erro"}).codigo, "PERIODO_FECHADO");
  assert.equal(ligar(w, "M3", "D3").sucesso, true); // Abril continua aberto
  assert.equal(fechar(w, {accao: "reabrir"}).codigo, "VALIDACAO");
  const r = fechar(w, {accao: "reabrir", motivo: "Correcção de um recibo"});
  assert.equal(r.sucesso, true, r.mensagem);
  const d = chamar(w, {operacao: "banco.desfazer", id_pedido: "X2", movimentos: ["M1"], motivo: "Documento errado", utilizador: "rui@sir"});
  assert.equal(d.sucesso, true, d.mensagem);
  const anul = w.ler("tbl_log").filter((l) => l.Operação === "Desfazer conciliação");
  assert.deepEqual([anul[0].Chave, anul[0]["Valor Anterior"], anul[0].Motivo, anul[0].Utilizador], ["M1", "despesa:D1", "Documento errado", "rui@sir"]);
});

test("base.consultar devolve só os fechos e anulações do tbl_log", () => {
  const w = base(); ligar(w, "M1", "D1"); fechar(w, {justificados: ["M2"]});
  const r = chamar(w, {operacao: "base.consultar", id_pedido: "Q", tabelas: ["tbl_log"]});
  const t = JSON.parse(r.tabelas_json)[0];
  assert.equal(t.linhas.length, 1);
  assert.equal(fechar(base({log: false}), {justificados: ["M2"]}).codigo, "ESTRUTURA");
});
