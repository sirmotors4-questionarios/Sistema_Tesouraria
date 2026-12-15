// Office Script real: base.registar_saida (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import {livro, chamar} from "./livro-excel-mock.mjs";

const CAB_L = ["Nr", "Fornecedor", "Valor", "Nr de Despacho", "Estado do Despacho", "Data de Saída", "Status", "F. de Pagamento", "Ref. Pagamento", "Nome do Banco", "Nr de Conta",
  "ID_Despesa", "ID_Conta", "Valor_Pago", "Valor_Pendente", "Data_Actualizacao"];
const CAB_P = ["ID_Pagamento", "ID_Despesa", "Data_Pagamento", "ID_Conta", "Meio_Pagamento", "Referencia_Transaccao", "Moeda", "Valor_Pagamento", "Estado_Pagamento", "ID_Responsavel",
  "Data_Registo", "Data_Confirmacao", "ID_Confirmador", "Comprovativo_URL", "Observacoes"];
function tabela(w, folha, nome, cab, linhas) {
  const f = w.addWorksheet(folha); f.cab = cab.slice(); const t = f.addTable(); t.setName(nome);
  t.rows = linhas.length ? linhas.map((o) => cab.map((c) => o[c] ?? "")) : [cab.map(() => "")];
}
function base() {
  const w = livro();
  tabela(w, "T. DESPESAS", "Lançamentos", CAB_L, [
    {Nr: 1, Valor: 1000, "Nr de Despacho": "DES-2026-0001", "Estado do Despacho": "Aprovado", Status: "Aguardando Saída", ID_Despesa: "E1", ID_Conta: "C1"},
    {Nr: 2, Valor: 500, Status: "Pago", ID_Despesa: "P1", "Data de Saída": 46150},
    {Nr: 3, Valor: 70, Status: "Pendente", ID_Despesa: "N1"},
    {Nr: 4, Valor: 90, Status: "Aguardando Saída", ID_Despesa: "G1"},
  ]);
  tabela(w, "BD_Pagamentos", "tblPagamentos", CAB_P, [
    {ID_Pagamento: "MAPA|P1", ID_Despesa: "P1", Data_Pagamento: 46150, ID_Conta: "C1", Valor_Pagamento: 500, Estado_Pagamento: "Confirmado", Observacoes: "Mapa de Despachos linha 9 · data provisória"}]);
  return w;
}
const L = (w) => Object.fromEntries(w.ler("Lançamentos").map((x) => [x.ID_Despesa, x]));
const pedir = (w, saidas) => chamar(w, {operacao: "base.registar_saida", id_pedido: "S" + Math.random(), utilizador: "Teste", saidas});

test("registar saída de um despacho espontâneo: Pago, Finalizado e pagamento novo", () => {
  const w = base();
  const r = pedir(w, [{ID_Despesa: "E1", Data_Saida: "2026-12-14", Meio_Pagamento: "Cheque", Referencia: "00123", ID_Conta: "C1", Conta: "Banco X - Teste", Nr_Conta: "0001"}]);
  assert.equal(r.sucesso, true, r.mensagem);
  const e = L(w).E1;
  assert.equal(e.Status, "Pago");
  assert.equal(e["Estado do Despacho"], "Finalizado");
  assert.equal(e["Ref. Pagamento"], "00123");
  assert.equal(typeof e["Data de Saída"], "number");
  assert.equal(e.Valor_Pago, 1000);
  const p = w.ler("tblPagamentos").find((x) => x.ID_Despesa === "E1");
  assert.equal(p.ID_Pagamento, "SAI|E1");
  assert.equal(p.Estado_Pagamento, "Confirmado");
  assert.equal(p.Valor_Pagamento, 1000);
});

test("corrigir uma data provisória actualiza o pagamento existente (não duplica)", () => {
  const w = base();
  const r = pedir(w, [{ID_Despesa: "P1", Data_Saida: "2026-05-20", Meio_Pagamento: "Transferência", Referencia: "TRF-1", ID_Conta: "C1", ID_Movimento: "M9"}]);
  assert.equal(r.sucesso, true, r.mensagem);
  const ps = w.ler("tblPagamentos").filter((x) => x.ID_Despesa === "P1");
  assert.equal(ps.length, 1);
  assert.equal(ps[0].Data_Pagamento, Math.round(Date.UTC(2026, 4, 20) / 86400000) + 25569);
  assert.doesNotMatch(ps[0].Observacoes, /provis/);
  assert.match(ps[0].Observacoes, /saída confirmada 2026-05-20 \(extracto\)/);
});

test("recusa despesas pendentes, de despachos agrupados por pagar e pedidos incompletos", () => {
  const w = base();
  assert.equal(pedir(w, [{ID_Despesa: "N1", Data_Saida: "2026-12-14", Meio_Pagamento: "Cheque", Referencia: "1", ID_Conta: "C1"}]).codigo, "ESTADO");
  assert.equal(pedir(w, [{ID_Despesa: "E1", Data_Saida: "2026-12-14", Meio_Pagamento: "Cheque", ID_Conta: "C1"}]).codigo, "VALIDACAO");
  // G1 num despacho agrupado ainda por pagar
  chamar(w, {operacao: "base.despachos_historico", id_pedido: "H", despachos: [{ID_Despacho: "MAPA|2026-12-01", Data_Despacho: "2026-12-01",
    linhas: [{ID_Despesa: "G1", Valor: 90, Estado_Linha: "Aprovada"}, {ID_Despesa: "P1", Valor: 500, Estado_Linha: "Paga"}]}]});
  const r = pedir(w, [{ID_Despesa: "G1", Data_Saida: "2026-12-14", Meio_Pagamento: "Transferência", Referencia: "T", ID_Conta: "C1"}]);
  assert.equal(r.codigo, "DESPACHO_AGRUPADO");
  assert.equal(L(w).G1.Status, "Aguardando Saída", "nada gravado");
  // P1 está paga no despacho agrupado: a correcção actualiza a linha
  const r2 = pedir(w, [{ID_Despesa: "P1", Data_Saida: "2026-05-21", Meio_Pagamento: "Cheque", Referencia: "777", ID_Conta: "C1"}]);
  assert.equal(r2.sucesso, true, r2.mensagem);
  assert.equal(w.ler("tbl_DespachoLinhas").find((l) => l.ID_Despesa === "P1").Referencia, "777");
});

test("corrigir só a data de uma despesa paga (sem meio nem conta) mantém o resto", () => {
  const w = base();
  const r = pedir(w, [{ID_Despesa: "P1", Data_Saida: "2026-05-22"}]);
  assert.equal(r.sucesso, true, r.mensagem);
  const p = w.ler("tblPagamentos").find((x) => x.ID_Despesa === "P1");
  assert.equal(p.ID_Conta, "C1", "conta mantida");
  assert.equal(p.Estado_Pagamento, "Confirmado");
  assert.equal(pedir(w, [{ID_Despesa: "E1", Data_Saida: "2026-12-14"}]).codigo, "VALIDACAO", "espontâneo por pagar precisa de meio, referência e conta");
});
