// Orçamento: classificação, previsão e totais (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const O = require("../orcamento-core.js");

test("classifica saídas e entradas na estrutura do modelo", () => {
  const s = (o) => O.classificarSaida({categoria: "", sector: "", descricao: "", fornecedor: "", tipoCusto: "", ...o}, "");
  assert.deepEqual([s({categoria: "Salários"}).seccao, s({categoria: "Salários"}).linha], ["PES", "Salários Líquidos"]);
  assert.equal(s({categoria: "Impostos, Taxas e Contribuições", descricao: "Pagamento IVA Março"}).linha, "IVA");
  assert.equal(s({categoria: "Impostos, Taxas e Contribuições", descricao: "INSS Fevereiro"}).seccao, "PES");
  assert.equal(s({categoria: "Investimentos", fornecedor: "TATA"}).linha, "TATA");
  assert.equal(s({categoria: "Empréstimos Bancários", fornecedor: "BIM"}).rubrica, "PRESTAÇÕES BANCÁRIAS");
  assert.deepEqual([s({categoria: "Seguros", sector: "Rodovia"}).rubrica, s({categoria: "Seguros", sector: "Rodovia"}).linha], ["ALUGUER DE VIATURAS E CARRUAGENS - CC", "Seguros"]);
  assert.equal(s({categoria: "Gas", sector: "Administração e Finanças"}).rubrica, "DESPESAS GERAIS");
  assert.equal(s({categoria: "Fundo Maneio"}).seccao, null);
  const e = (o) => O.classificarEntrada({tipoReceita: "", fonte: "Receitas de Clientes", sector: "", empresa: "SIR", cliente: "Cliente X", ...o});
  assert.equal(e({tipoReceita: "Renda de Imóveis"}).rubrica, "ARRENDAMENTO DE IMÓVEIS");
  assert.equal(e({tipoReceita: "Contratos Institucionais", empresa: "Metrobus"}).rubrica, "TRANSPORTE DE PASSAGEIROS");
  assert.equal(e({tipoReceita: "Serviços de Oficina"}).rubrica, "OFICINA");
  assert.equal(e({fonte: "Transferências Internas"}).seccao, null);
  assert.equal(O.classificarMovimento({descricao: "Comissao manutencao", valor: -150}, true).linha, "Encargos bancários");
  assert.equal(O.classificarMovimento({descricao: "Pagamento de Cheque 1", valor: -150}, false), null);
});

test("previsão: fixo, periódico, pontual e variável com tendência", () => {
  const hist = O.mesesEntre("2026-01", "2026-11"), alvo = O.mesesEntre("2026-12", "2027-12");
  const serie = (f) => new Map(hist.map((m, i) => [m, f(i, m)]));
  let p = O.prever(serie(() => 21593.98), {historico: hist, alvo});
  assert.equal(p.metodo, "fixo"); assert.equal(p.valores.get("2027-06"), 21593.98);
  p = O.prever(new Map([["2026-02", 3287576.5]]), {historico: hist, alvo, regularidade: "Anual"});
  assert.equal(p.metodo, "periódico"); assert.equal(p.valores.get("2027-02"), 3287576.5); assert.equal(p.valores.get("2027-03"), 0);
  p = O.prever(new Map([["2026-03", 500], ["2026-08", 700]]), {historico: hist, alvo});
  assert.equal(p.metodo, "pontual"); assert.equal(p.valores.get("2027-01"), 0);
  p = O.prever(serie((i) => 1000 + i * 100 + (i % 2 ? 300 : -300)), {historico: hist, alvo});
  assert.equal(p.metodo, "variável"); assert.ok(p.valores.get("2027-12") > p.valores.get("2026-12"));
  p = O.prever(serie(() => 1000), {historico: hist, alvo, crescimento: 10});
  assert.equal(p.valores.get("2026-12"), 1000); assert.equal(p.valores.get("2027-01"), 1100);
});

test("factos sem dupla contagem, construir, ajustes, totais e resultados", () => {
  const {factos, excluidos} = O.factos({
    empresas: [{ID_Empresa: "E1", Nome_Empresa: "SIR"}, {ID_Empresa: "E2", Nome_Empresa: "Hotel Inhambane"}],
    contas: [{ID_Conta: "K1", ID_Empresa: "E1"}],
    registos: [{idDocumento: "D1", empresa: "SIR", categoria: "Arrendamento", sector: "Patrimonio", regularidade: "Mensal", tipoCusto: "Custos Fixos", fornecedor: "Senhorio"},
      {idDocumento: "D2", empresa: "H. Inhambane", categoria: "Fundo Maneio"}],
    pagamentos: [...O.mesesEntre("2026-01", "2026-11").map((m) => ({ID_Despesa: "D1", Data_Pagamento: m + "-05", Valor_Pagamento: 1000})), {ID_Despesa: "D2", Data_Pagamento: "2026-03-01", Valor_Pagamento: 50}],
    recebimentos: O.mesesEntre("2026-01", "2026-11").map((m) => ({Data: m, "Data de Recebimento": m + "-10", Valor: 5000, Empresa: "SIR", "Tipo Receita": "Renda de Imóveis", "Fonte de Receita": "Receitas de Clientes", Cliente: "Inquilino A", Estado: "Finalizado"})),
    movimentos: [{ID_Movimento: "M1", ID_Conta: "K1", Data_Movimento: "2026-02-03", Valor: -20, Descricao: "Comissao"}, {ID_Movimento: "M2", ID_Conta: "K1", Data_Movimento: "2026-02-03", Valor: -20, Descricao: "Comissao"}],
    conciliacoes: [{ID_Movimento: "M2"}], ehEncargo: (m) => /comiss/i.test(m.descricao)});
  assert.equal(excluidos.length, 1);
  assert.equal(factos.filter((f) => f.fonte === "Extracto bancário").length, 1); // M2 já conciliado: não conta
  const mod = O.construir({factos, ano: 2027, corte: "2026-11", ajustes: new Map([["SIR|FSE|PATRIMÓNIO - CC|Arrendamento", {pct: 10, motivo: "Indexação"}]])});
  const renda = mod.linhas.find((l) => l.linha === "Arrendamento");
  assert.equal(renda.metodo, "manual"); assert.equal(renda.valores["2027-05"].orcamento, 1100); assert.equal(renda.valores["2027-05"].sugerido, 1000);
  const t = O.totais(mod);
  assert.equal(t.porMes["2027-05"].REC, 5000);
  const pm = t.porMes["2027-05"], enc = mod.linhas.find((l) => l.linha === "Encargos bancários");
  assert.ok(enc && enc.valores["2027-05"].orcamento > 0); // encargos do extracto previstos a partir do mês com extracto
  assert.equal(t.resultados.R4["2027-05"], Math.round((5000 - pm.FSE) * 100) / 100);
  assert.equal(pm.FSE, Math.round((1100 + enc.valores["2027-05"].orcamento) * 100) / 100);
  const s = O.saldoProjectado(mod, 10000, "2027-01");
  assert.equal(s["2027-01"].final, Math.round((10000 + 5000 - t.porMes["2027-01"].FSE) * 100) / 100);
  const g = O.linhasParaGravar(mod);
  assert.equal(g.length, mod.linhas.length * 12);
  const aj = O.ajustesDaBase(g.map((x) => (x.Linha === "Arrendamento" ? {...x, Metodo: "manual"} : x)), 2027);
  assert.equal(aj.get("SIR|FSE|PATRIMÓNIO - CC|Arrendamento").meses["2027-05"], 1100);
});

test("falta de registos depois do último mês de uma fonte não é zero", () => {
  const rec = (m, v) => ({fonte: "Recebimento (Tesouraria)", empresa: "SIR", seccao: "REC", rubrica: "ARRENDAMENTO DE IMÓVEIS", linha: "Inquilino", ym: m, valor: v});
  const sai = (m) => ({fonte: "Saída (Tesouraria)", empresa: "SIR", seccao: "FSE", rubrica: "DESPESAS GERAIS", linha: "Gas", ym: m, valor: 100});
  const fs = [...O.mesesEntre("2026-01", "2026-07").map((m) => rec(m, 5000)), ...O.mesesEntre("2026-01", "2026-11").map(sai)];
  const mod = O.construir({factos: fs, ano: 2027, corte: "2026-11"});
  assert.equal(mod.cobertura["Recebimento (Tesouraria)"], "2026-07");
  assert.equal(mod.linhas.find((l) => l.linha === "Inquilino").valores["2027-03"].orcamento, 5000);
});
