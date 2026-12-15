// Pagamentos e Saídas — motor (dados fictícios).
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../pagamentos-core.js");
const D = require("../despachos-core.js");

const CONTAS = [{ID_Conta: "C1", Designacao_Conta: "Banco X - Teste", Numero_Conta: "0001", Banco: "Banco X"}];
const REG = [
  {idDocumento: "E1", estado: "Aguardando Saída", despacho: "DES-2026-0010", dataDespacho: "2026-12-01", valor: 1000, idConta: "C1", fornecedor: "Forn A", meio: "Cheque", referencia: "00123"},
  {idDocumento: "E2", estado: "Pago", despacho: "DES-2026-0011", valor: 300, fornecedor: "Forn B"},
  {idDocumento: "G1", estado: "Aguardando Saída", despacho: "DES-2026-0012", valor: 90, fornecedor: "Forn C"},
  {idDocumento: "G2", estado: "Aguardando Saída", valor: 40, fornecedor: "Forn D"},
];
const DESP = D.despachosDaBase([{ID_Despacho: "X", Nr_Despacho: "DES-2026-0050", Estado: "Aprovado", Data_Despacho: "2026-12-05"}],
  [{ID_Linha: "1", ID_Despacho: "X", ID_Despesa: "G1", Valor: 90, Estado_Linha: "Aprovada"},
   {ID_Linha: "2", ID_Despacho: "X", ID_Despesa: "G2", Valor: 40, Estado_Linha: "Desembolsada", ID_Conta: "C1", Meio_Pagamento: "Cheque", Referencia: "555", Data_Desembolso: "2026-12-06"}]);

test("por sair: espontâneos «Aguardando Saída» e despesas de agrupados por desembolsar ou emitidas", () => {
  const ps = P.porSair(REG, DESP, CONTAS, "2026-12-15");
  assert.deepEqual(ps.map((i) => [i.idDespesa, i.tipo, i.fase]).sort(), [["E1", "espontaneo", "aguarda saida"], ["G1", "agrupado", "por desembolsar"], ["G2", "agrupado", "emitido"]]);
  assert.equal(ps.find((i) => i.idDespesa === "E1").diasEspera, 14);
  assert.equal(ps.find((i) => i.idDespesa === "E1").conta.designacao, "Banco X - Teste");
});

test("sugestão do extracto: mesma conta e valor, não conciliado; o nº do cheque desempata", () => {
  const ps = P.porSair(REG, DESP, CONTAS, "2026-12-15");
  const movs = [
    {ID_Movimento: "M1", ID_Conta: "C1", Data_Movimento: "2026-12-03", Valor: -1000, Descricao: "TRF"},
    {ID_Movimento: "M2", ID_Conta: "C1", Data_Movimento: "2026-12-08", Valor: -1000, Descricao: "Chq 123"},
    {ID_Movimento: "M3", ID_Conta: "C1", Data_Movimento: "2026-12-07", Valor: -40, Descricao: "CHEQUE 555"},
    {ID_Movimento: "M4", ID_Conta: "C1", Data_Movimento: "2026-12-07", Valor: -40, Descricao: "Outro"}];
  const s = P.sugerirDoExtracto(ps, movs, [{ID_Conciliacao: "pagamento|Z", ID_Movimento: "M3"}]);
  assert.equal(s.get("esp|E1").id, "M2", "o débito com o nº do cheque");
  assert.ok(s.get("esp|E1").porCheque);
  assert.equal(s.get("agr|X|G2").id, "M4", "M3 já está conciliado");
});

test("pagamentos, cheques e resumo: provisórias, conciliados e cheques em circulação", () => {
  const tbl = [
    {ID_Pagamento: "P1", ID_Despesa: "E2", Data_Pagamento: "2026-12-10", ID_Conta: "C1", Meio_Pagamento: "Cheque", Referencia_Transaccao: "777", Valor_Pagamento: 300, Estado_Pagamento: "Confirmado"},
    {ID_Pagamento: "P2", ID_Despesa: "Z", Data_Pagamento: "2026-12-02", ID_Conta: "C1", Valor_Pagamento: 50, Estado_Pagamento: "Confirmado", Observacoes: "Mapa · data provisória"},
    {ID_Pagamento: "P3", ID_Despesa: "Y", Data_Pagamento: "2026-11-02", Valor_Pagamento: 9, Estado_Pagamento: "Anulado"}];
  const lista = P.pagamentos(tbl, REG, CONTAS, [{ID_Conciliacao: "pagamento|P1", ID_Movimento: "M7", Data_Banco: "2026-12-10"}], DESP);
  assert.equal(lista.length, 2, "anulados fora");
  assert.ok(lista.find((p) => p.idPagamento === "P1").conciliado);
  assert.ok(lista.find((p) => p.idPagamento === "P2").provisoria);
  const ps = P.porSair(REG, DESP, CONTAS, "2026-12-15");
  const ch = P.cheques(lista, ps, "2026-12-15");
  assert.deepEqual(ch.map((c) => [c.numero, c.estado]), [["555", "Em circulação"], ["777", "Conciliado"]]);
  const r = P.resumo(ps, lista, ch, "2026-12-15");
  assert.equal(r.porSair, 3);
  assert.equal(r.emCirculacao, 1);
  assert.equal(r.provisorias, 1);
  assert.equal(r.pctConciliado, 100);
  assert.equal(r.valorSaidasMes, 300);
});

test("validar saída", () => {
  assert.deepEqual(P.validarSaida({Data_Saida: "2026-12-14", Meio_Pagamento: "Débito directo", ID_Conta: "C1"}), []);
  assert.equal(P.validarSaida({Data_Saida: "", Meio_Pagamento: "Cheque", ID_Conta: ""}).length, 3);
});
