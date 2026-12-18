// Investigação: análise de candidatos, «porque não há sugestão», histórico e pesquisa (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../conciliacao-core.js");
const mov = {id: "M1", data: "2026-03-10", valor: -15000, descricao: "Transferencia MTR ALFA SERVICOS LDA", referencia: ""};
const doc = (id, valor, data, extra = {}) => ({id, tipo: "pagamento", valor, data, fornecedor: "Alfa Serviços Lda", requisicao: "R" + id, despacho: "", referencia: "", ...extra});

test("analisa todos os candidatos com critérios explicados, incluindo os que falham", () => {
  const a = C.analisarMovimento(mov, [doc("1", 15000, "2026-03-10"), doc("2", 15100, "2026-03-11"), doc("3", 15000, "2026-04-20"), {...doc("4", 15000, "2026-03-10"), tipo: "recibo"}], {tolerancia: 5});
  assert.deepEqual(a.map((x) => x.doc.id).sort(), ["1", "2", "3"]); // recibo é de outra natureza
  assert.equal(a[0].doc.id, "1");
  assert.ok(a[0].pontos >= 75);
  const d2 = a.find((x) => x.doc.id === "2"), d3 = a.find((x) => x.doc.id === "3");
  assert.equal(d2.pontos, null);
  assert.equal(d2.criterios.find((c) => c.campo === "Valor").ok, "perto");
  assert.match(d3.criterios.find((c) => c.campo === "Data").detalhe, /fora da tolerância/);
  assert.equal(a[0].criterios.find((c) => c.campo === "Fornecedor").ok, "sim");
});

test("documento já usado ou de outra conta não pontua e diz porquê", () => {
  const a = C.analisarMovimento(mov, [doc("1", 15000, "2026-03-10", {idConta: "K2"}), doc("2", 15000, "2026-03-10")], {emUso: new Map([["2", "já conciliado com o movimento de 05/03"]]), contaMov: "K1"});
  assert.ok(a.every((x) => x.pontos == null));
  assert.match(C.porqueSemSugestao(a)[0], /outra conta|já conciliado/);
  assert.match(C.porqueSemSugestao([], {credito: true})[0], /recibos/);
});

test("histórico de descritivos parecidos", () => {
  const h = C.historicoDescritivo({descricao: "Transferencia MTR ALFA SERVICOS 1234"}, [
    {Tipo_Documento: "pagamento", Documento: "Renda Alfa", Descritivo_Banco: "Transferencia MTR ALFA SERVICOS 999", Data_Banco: "2026-01-05"},
    {Tipo_Documento: "pagamento", Documento: "Renda Alfa", Descritivo_Banco: "TRANSFERENCIA MTR ALFA SERVICOS 77", Data_Banco: "2026-02-05"},
    {Tipo_Documento: "pagamento", Documento: "Outro", Descritivo_Banco: "Pagamento de Cheque 1", Data_Banco: "2026-02-05"}]);
  assert.deepEqual(h.map((x) => [x.documento, x.vezes]), [["Renda Alfa", 2]]);
});

test("pesquisa por valor (formatos pt), por nº e por texto", () => {
  const dados = {movimentos: [{data: "2026-03-10", valor: -1234567.89, descricao: "Pagamento de Cheque 51419720"}, {data: "2026-03-11", valor: 50, descricao: "x"}],
    documentos: [{data: "2026-03-09", valor: 1234567.89, fornecedor: "Beta", cheque: "51419720"}], conciliacoes: [{Valor: 50, Documento: "Gama", Descritivo_Banco: "x"}]};
  assert.equal(C.pesquisar("1 234 567,89", dados).movimentos.length, 1);
  assert.equal(C.pesquisar("1.234.567,89", dados).documentos.length, 1);
  assert.equal(C.pesquisar("51419720", dados).movimentos.length, 1);
  assert.equal(C.pesquisar("51419720", dados).documentos.length, 1);
  assert.equal(C.pesquisar("49,9", dados, {margem: 1}).conciliacoes.length, 1);
  assert.equal(C.pesquisar("gama", dados).conciliacoes.length, 1);
});

test("sem documento plausível: não aponta um candidato absurdo", () => {
  const a = C.analisarMovimento({id: "M", data: "2026-01-13", valor: -190000, descricao: "Transferencia MTR R-CU"}, [{id: "R5", tipo: "pagamento", valor: 888.88, data: "2026-01-10", fornecedor: "Beta"}]);
  assert.match(C.porqueSemSugestao(a)[0], /Nenhum documento de saída parecido/);
});
