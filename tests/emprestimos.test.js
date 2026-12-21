// Empréstimos — núcleo (dados fictícios)
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../emprestimos-core.js");
const base = {Capital: 1200, Taxa_Juro: 0, Periodicidade: "Mensal", Data_Contratacao: "2026-01-01", Primeiro_Pagamento: "2026-02-10", Data_Vencimento: "2026-04-10", Imposto_Selo_Pct: 2};

test("plano: nº de parcelas pela periodicidade; capital soma o emprestado; métodos do formulário", () => {
  assert.equal(E.nParcelas("2026-02-10", "2026-04-10", "Mensal"), 3);
  assert.equal(E.nParcelas("2026-02-10", "2027-02-10", "Trimestral"), 5);
  for (const m of E.METODOS) {
    const p = E.plano({...base, Taxa_Juro: 15, Metodo: m});
    assert.equal(Math.round(p.reduce((s, x) => s + x.capital, 0) * 100) / 100, 1200, m);
    assert.equal(p[p.length - 1].saldo, 0, m);
    for (const x of p) assert.equal(x.prestacao, Math.round((x.capital + x.juros + x.selo) * 100) / 100);
  }
  const sac = E.plano({...base, Metodo: "SAC"});
  assert.deepEqual(sac.map((x) => x.capital), [400, 400, 400]);
  const price = E.plano({...base, Taxa_Juro: 12, Metodo: "Francês (Price)"});
  assert.ok(Math.abs(price[0].selo - price[0].juros * 0.02) < 0.01);
});

const emp = {ID_Emprestimo: "EMP000001", Tipo: "Empréstimo bancário", Empresa: "Empresa A", Banco: "Banco X", ID_Conta: "K1", Capital: 1200, Estado: "Activo"};
const parc = [1, 2, 3].map((n) => ({ID_Parcela: "EMP000001|00" + n, ID_Emprestimo: "EMP000001", Nr_Parcela: n, Data_Vencimento: "2026-0" + (n + 1) + "-10", Prestacao: 450, Capital: 400, Juros: 49.02, Imposto_Selo: 0.98, Saldo_Capital: 1200 - 400 * n}));

test("estado das parcelas pelas ligações: Pago, Parcial, Em Atraso; indicadores do empréstimo", () => {
  const pag = [
    {ID_Emprestimo: "EMP000001", ID_Parcela: "EMP000001|001", Componente: "Capital", Valor: 400, Data: "2026-02-10"},
    {ID_Emprestimo: "EMP000001", ID_Parcela: "EMP000001|001", Componente: "Juros", Valor: 49.02, Data: "2026-02-10"},
    {ID_Emprestimo: "EMP000001", ID_Parcela: "EMP000001|001", Componente: "Imposto de selo", Valor: 0.98, Data: "2026-02-10"},
    {ID_Emprestimo: "EMP000001", ID_Parcela: "EMP000001|002", Componente: "Prestação", Valor: 200, Data: "2026-03-15"},
    {ID_Emprestimo: "EMP000001", ID_Parcela: "EMP000001|002", Componente: "Mora", Valor: 12, Data: "2026-03-15"},
    {ID_Emprestimo: "EMP000001", ID_Parcela: "", Componente: "Desembolso", Valor: 1200, Data: "2026-01-02"}];
  const [e] = E.estado({emprestimos: [emp], parcelas: parc, pagamentos: pag, hoje: "2026-03-20"});
  assert.deepEqual(e.parcelas.map((p) => p.estado), ["Pago", "Em atraso (parcial)", "Pendente"]);
  assert.equal(e.parcelas[1].capitalPago, 150); // 200 pagos: 50 de juros+selo primeiro, 150 de capital
  assert.deepEqual([e.capitalPago, e.capitalDivida, e.parcelasPagas, e.parcelasVencidas, e.emAtraso, e.mora, e.desembolsado, e.estado], [550, 650, 1, 1, 250, 12, 1200, "Em atraso"]);
  assert.equal(e.proxima.nr, 2);
  const f = E.futuras([e], {desde: "2026-03-20"});
  assert.deepEqual(f.map((x) => [x.data, x.valor, x.atrasada]), [["2026-03-20", 250, true], ["2026-04-10", 450, false]]);
  const r = E.resumo([e], "2026-03-20");
  assert.deepEqual([r.capitalDivida, r.proximos30, r.emAtraso, r.nAtraso], [650, 700, 250, 1]);
});

test("sugestões: débitos de crédito da conta do empréstimo perto do vencimento; grupo amortização+juros+selo", () => {
  const [e] = E.estado({emprestimos: [emp], parcelas: parc, pagamentos: [], hoje: "2026-02-01"});
  const movimentos = [
    {ID_Movimento: "m1", ID_Conta: "K1", Data_Movimento: "2026-02-10", Valor: -400, Descricao: "Pagamento de Amortização"},
    {ID_Movimento: "m2", ID_Conta: "K1", Data_Movimento: "2026-02-10", Valor: -49.02, Descricao: "Pag.Juros Crédito"},
    {ID_Movimento: "m3", ID_Conta: "K1", Data_Movimento: "2026-02-10", Valor: -0.98, Descricao: "Imp. Selo Crédito"},
    {ID_Movimento: "m4", ID_Conta: "K1", Data_Movimento: "2026-02-11", Valor: -99, Descricao: "Pagamento Fornecedor"},
    {ID_Movimento: "m5", ID_Conta: "K9", Data_Movimento: "2026-02-10", Valor: -400, Descricao: "Pagamento de Amortização"},
    {ID_Movimento: "m6", ID_Conta: "K1", Data_Movimento: "2026-01-02", Valor: 1200, Descricao: "Desembolso crédito"}];
  const s = E.sugestoes(e, e.parcelas[0], {movimentos, contas: [{ID_Conta: "K1", ID_Empresa: "A", Banco: "Banco X"}, {ID_Conta: "K9", ID_Empresa: "B"}], empresas: [{ID_Empresa: "A", Nome_Empresa: "Empresa A"}]});
  assert.deepEqual(s.map((x) => [x.id, x.componente, !!x.grupo]), [["m1", "Capital", true], ["m2", "Juros", true], ["m3", "Imposto de selo", true]]);
  const d = E.sugestoes(e, null, {movimentos, contas: [{ID_Conta: "K1", ID_Empresa: "A"}], empresas: [{ID_Empresa: "A", Nome_Empresa: "Empresa A"}]});
  assert.equal(d.find((x) => x.id === "m6").componente, "Desembolso");
});

test("importar o plano do banco colado do Excel", () => {
  const r = E.importarPlano("Data\tPrestação\tCapital\tJuros\tSelo\n10/02/2026\t450,00\t400,00\t49,02\t0,98\n10/03/2026\t450\t400\t49.02\t0.98");
  assert.deepEqual([r.erros.length, r.parcelas.length, r.total, r.parcelas[1].data], [0, 2, 800, "2026-03-10"]);
});

test("liquidez: prestações na previsão das 13 semanas (sem contar o despacho do mesmo crédito)", () => {
  const G = require("../gestao-core.js");
  const r = G.previsao({liquidezHoje: 10000, hoje: "2026-03-02", prestacoes: [{data: "2026-03-01", valor: 300, empresa: ""}, {data: "2026-03-20", valor: 450, empresa: ""}],
    porSair: [{idDespesa: "X", valor: 450, dataReferencia: "2026-03-10"}], registos: [{idDocumento: "X", categoria: "Empréstimos Bancários"}]});
  assert.deepEqual([r.semanas[0].emprestimos, r.semanas[2].emprestimos, r.emprestimos, r.semanas.reduce((s, l) => s + l.compromissos, 0)], [300, 450, 750, 0]);
});

test("orçamento: prestações conciliadas em Financiamento (capital / juros) e previsão pelo plano", () => {
  const O = require("../orcamento-core.js");
  const r = O.factosConciliados({empresas: [{ID_Empresa: "E1", Nome_Empresa: "SIR"}], contas: [{ID_Conta: "K1", ID_Empresa: "E1"}],
    movimentos: [{ID_Movimento: "a", ID_Conta: "K1", Data_Movimento: "2026-03-02", Valor: -400}, {ID_Movimento: "b", ID_Conta: "K1", Data_Movimento: "2026-03-02", Valor: -50}, {ID_Movimento: "c", ID_Conta: "K1", Data_Movimento: "2026-01-02", Valor: 1200}],
    conciliacoes: [{ID_Movimento: "a", Tipo_Documento: "emprestimo", Documento: "EMP000001 prestação 001 · Capital", Motivos: "Capital de BCI", Valor: 400, Valor_Banco: -400, Data_Banco: "2026-03-02"},
      {ID_Movimento: "b", Tipo_Documento: "emprestimo", Documento: "EMP000001 prestação 001 · Juros", Motivos: "Juros de BCI", Valor: 50, Valor_Banco: -50, Data_Banco: "2026-03-02"},
      {ID_Movimento: "c", Tipo_Documento: "emprestimo", Documento: "EMP000001 · Desembolso", Motivos: "Desembolso de BCI", Valor: 1200, Valor_Banco: 1200, Data_Banco: "2026-01-02"}]});
  assert.deepEqual(r.factos.map((f) => [f.seccao, f.linha, f.valor]).sort(), [["FIN", "BCI — capital", 400], ["FIN", "BCI — juros e encargos", 50]]);
  const m = O.construir({factos: [...r.factos, {empresa: "SIR", ym: "2026-02", data: "2026-02-01", valor: 999, fonte: "x", seccao: "FIN", rubrica: "PRESTAÇÕES BANCÁRIAS", linha: "BCI"}], ano: 2026, corte: "2026-03",
    contratos: [{empresa: "SIR", seccao: "FIN", rubrica: "PRESTAÇÕES BANCÁRIAS", linha: "BCI — capital", meses: {"2026-04": 400, "2026-05": 400}}]});
  const l = (n) => m.linhas.find((x) => x.linha === n);
  assert.deepEqual([l("BCI — capital").valores["2026-04"].orcamento, l("BCI — capital").valores["2026-06"].orcamento, l("BCI — capital").metodo, l("BCI").valores["2026-04"].orcamento], [400, 0, "contrato", 0]);
});

test("conformidade: prestação vencida, débito de crédito sem empréstimo e juros de mora", () => {
  const K = require("../conformidade-core.js");
  const [e] = E.estado({emprestimos: [emp], parcelas: parc, pagamentos: [], hoje: "2026-03-20"});
  const r = K.avaliar({registos: [], hoje: "2026-03-20", emprestimos: [e], ehDebitoCredito: E.ehDebitoDeCredito, conciliacao: [{ID_Movimento: "m1"}],
    movimentos: [{ID_Movimento: "m1", ID_Conta: "K1", Data_Movimento: "2026-02-10", Valor: -400, Descricao: "Pagamento de Amortização"}, {ID_Movimento: "m2", ID_Conta: "K1", Data_Movimento: "2026-03-12", Valor: -5, Descricao: "Juros Mora"}, {ID_Movimento: "m3", ID_Conta: "K1", Data_Movimento: "2026-03-12", Valor: -9, Descricao: "Juros Devedores D/O"}]});
  const ids = (k) => r.regras.find((g) => g.id === k).ocorrencias.map((o) => o.id);
  assert.deepEqual(ids("M1"), ["parc:EMP000001|001", "parc:EMP000001|002"]);
  assert.deepEqual(ids("M2"), ["mov:m2"]);
  assert.deepEqual(ids("M3"), ["mov:m2"]);
});
