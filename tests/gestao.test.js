// Gestão Financeira — motor analítico (dados fictícios).
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../gestao-core.js");

const EMP = [{ID_Empresa: "E1", Nome_Empresa: "Alfa"}, {ID_Empresa: "E2", Nome_Empresa: "Beta Hotel", Observacoes: "Designação alternativa nos registos: B. Hotel"}];
const CONTAS = [{ID_Conta: "C1", Designacao_Conta: "Banco X", ID_Empresa: "E1"}, {ID_Conta: "C2", Designacao_Conta: "Banco Y", ID_Empresa: "E2"}, {ID_Conta: "C3", Designacao_Conta: "Fechada", ID_Empresa: "E1", Estado: "Inactivo"}];
const HOJE = "2026-12-15";

test("período: meses e período anterior do mesmo comprimento", () => {
  const p = G.periodo("trimestre", HOJE);
  assert.equal(p.de, "2026-10-01");
  assert.deepEqual(p.meses, ["2026-10", "2026-11", "2026-12"]);
  assert.equal(p.antAte, "2026-09-30");
  assert.equal(G.periodo("ano", HOJE).antDe, "2025-01-01");
});

test("liquidez: saldo mais recente (extracto ou mapa), menos saídas posteriores; contas inactivas fora", () => {
  const l = G.liquidez({contas: CONTAS, empresas: EMP, hoje: HOJE,
    movimentos: [{ID_Conta: "C1", Data_Movimento: "2026-11-01", Saldo: 5000}, {ID_Conta: "C2", Data_Movimento: "2026-12-10", Saldo: 900}, {ID_Conta: "C3", Data_Movimento: "2026-12-10", Saldo: 77}],
    saldosMapa: [{ID_Conta: "C1", Data: "2026-12-01", Saldo_Inicial: 3000, Saidas: 1000, Remanescente: 2000}],
    pagamentos: [{ID_Conta: "C1", Data_Pagamento: "2026-12-05", Valor_Pagamento: 300, Estado_Pagamento: "Confirmado"}, {ID_Conta: "C2", Data_Pagamento: "2026-12-01", Valor_Pagamento: 50, Estado_Pagamento: "Confirmado"}]});
  const c1 = l.contas.find((c) => c.idConta === "C1");
  assert.equal(c1.fonte, "Mapa de Despachos");
  assert.equal(c1.saldo, 1700);
  assert.equal(l.contas.find((c) => c.idConta === "C2").saldo, 900, "saída anterior ao extracto não conta");
  assert.equal(l.total, 2600);
  assert.deepEqual(l.porEmpresa.map((e) => e.empresa), ["Alfa", "Beta Hotel"]);
  assert.equal(l.evolucao.length, 26);
});

test("entradas implícitas no mapa, fluxos por mês e empresa com variação", () => {
  const ent = G.entradasImplicitas([{ID_Conta: "C1", Data: "2026-11-02", Saldo_Inicial: 1000, Saidas: 200, Remanescente: 800}, {ID_Conta: "C1", Data: "2026-11-03", Saldo_Inicial: 1500, Saidas: 0, Remanescente: 1500}], CONTAS, EMP);
  assert.deepEqual(ent.map((e) => [e.data, e.valor, e.empresa]), [["2026-11-03", 700, "Alfa"]]);
  const registos = [{idDocumento: "D1", empresa: "B. Hotel", categoria: "Gás"}, {idDocumento: "D2", empresa: "Alfa"}];
  const sai = G.saidasDe([{ID_Despesa: "D1", Data_Pagamento: "2026-11-10", Valor_Pagamento: 400, Estado_Pagamento: "Confirmado"}, {ID_Despesa: "D2", Data_Pagamento: "2026-08-10", Valor_Pagamento: 100, Estado_Pagamento: "Confirmado"},
    {ID_Despesa: "D2", Data_Pagamento: "2026-11-11", Valor_Pagamento: 9, Estado_Pagamento: "Anulado"}], registos, EMP);
  assert.equal(sai.length, 2);
  assert.equal(sai[0].empresa, "Beta Hotel");
  const f = G.fluxos({saidas: sai, entradas: ent, per: G.periodo("trimestre", HOJE)});
  assert.equal(f.saidas, 400);
  assert.equal(f.saidasAnterior, 100);
  assert.equal(f.deltaSaidas, 300);
  assert.equal(f.porMes[1].porEmpresa["Beta Hotel"], 400);
  assert.equal(f.liquido, 300);
});

test("custos: Pareto com acumulado, fixos/variáveis e concentração de fornecedores", () => {
  const reg = [["A", "Gás", "Custos Fixos", 600], ["B", "Gás", "Custos Variáveis", 200], ["C", "Água", "Custos Variáveis", 150], ["D", "", "", 50]]
    .map(([f, c, t, v], i) => ({idDocumento: "X" + i, fornecedor: f, categoria: c, tipoCusto: t, valor: v, data: "2026-12-01", estado: "Pago", empresa: "Alfa"}));
  const c = G.custos({registos: reg, empresas: EMP, per: G.periodo("mes", HOJE)});
  assert.equal(c.total, 1000);
  assert.deepEqual(c.categorias.itens.map((x) => [x.nome, x.valor, Math.round(x.acumulado * 100)]), [["Gás", 800, 80], ["Água", 150, 95], ["Sem informação", 50, 100]]);
  assert.equal(c.tipos.itens[0].nome, "Fixos");
  assert.equal(c.semCategoria, 1);
  assert.equal(Math.round(c.concentracaoTop5 * 100), 100);
});

test("previsão: max(ritmo corrente, compromissos) por semana; antigos fora; negativo assinalado", () => {
  const saidas = Array.from({length: 12}, (_, k) => ({data: G.iso(new Date(Date.parse(HOJE) - (k * 7 + 1) * 86400000)), valor: 100, empresa: "Alfa"}));
  const porSair = [{valor: 500, dataReferencia: HOJE, diasEspera: 0, empresa: "Alfa"}, {valor: 9999, dataReferencia: "2026-01-01", diasEspera: 300, empresa: "Alfa"}];
  const p = G.previsao({liquidezHoje: 300, porSair, saidas, entradas: [], registos: [], hoje: HOJE});
  assert.equal(p.saidaSemanal, 100);
  assert.equal(p.atraso, 7, "sem histórico: 7 dias entre despacho e saída");
  assert.equal(p.semanas[0].saidas, 100);
  assert.equal(p.semanas[1].saidas, 500, "compromissos acima do ritmo substituem-no");
  assert.equal(p.antigos.valor, 9999);
  assert.equal(p.primeiraNegativa.semana, 2);
  const alertas = G.alertas({prev: p, hoje: HOJE});
  assert.equal(alertas[0].nivel, "critico");
});

test("FAC: sem liquidações não inventa valores em aberto", () => {
  const f = G.fac({faturas: [{Empresa: "Alfa", Tipo_Documento: "FA", Documento: "FA 1", Data: "2026-12-01", Total: 1000, Estado: "Normal"}], recibos: [{Empresa: "Alfa", Data: "2026-12-05", Valor: 800}],
    empresas: EMP, per: G.periodo("mes", HOJE), hoje: HOJE});
  assert.equal(f.faturado, 1000);
  assert.equal(f.taxaCobranca, 0.8);
  assert.equal(f.emAberto, null);
});
