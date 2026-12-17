// Histórico das conciliações salariais (dados fictícios)
const test = require("node:test"), assert = require("node:assert/strict");
const core = require("../conciliacao-salarios-core.js");
const sal = (g, mov, doc, cod, nome, v, per, extra = {}) => ({ID_Grupo_Salarial: g, ID_Movimento: mov, Tipo_Documento: "salario", ID_Documento: doc, Documento: cod + " · " + nome, Valor: v,
  Valor_Banco: -900, Data_Banco: "2026-02-20", Descritivo_Banco: "BULK SALARIOS", Conta: "111", Empresa_RH: "SIR", Periodo_RH: per, Codigo_RH: cod, Motivos: "Lote — mês completo; repartição contabilística", Data_Importacao: "2026-12-16T11:12:00", ...extra});

test("agrupa por grupo salarial; lote resumido e individual separado", () => {
  const h = core.historico([
    sal("G1", "M1", "RH1", "0001", "Ana", 300, "2026-01"), sal("G1", "M1", "RH2", "0002", "Bruno", 600, "2026-01"),
    sal("G2", "M2", "RH3", "0003", "Carla", 50, "2026-02", {Valor_Banco: -50, Motivos: "Manual; pago pela SIR; repartição", Empresa_RH: "Indigena"}),
    {ID_Movimento: "M9", Tipo_Documento: "despesa", ID_Documento: "D1", Valor: 10}, // fora dos salários: ignorado
  ]);
  assert.equal(h.length, 2);
  const [g2, g1] = h; // mais recente primeiro
  assert.equal(g1.individual, false);
  assert.deepEqual(g1.salarios.map((x) => [x.codigo, x.nome, x.valor]), [["0001", "Ana", 300], ["0002", "Bruno", 600]]);
  assert.deepEqual(g1.totais, {salarios: 900, banco: 900, lancamentos: 0});
  assert.equal(g1.metodo, "Lote — mês completo");
  assert.equal(g2.individual, true);
  assert.equal(g2.pagadora, "SIR");
  assert.equal(g2.empresa, "Indigena");
});

test("lançamentos do grupo repartidos por vários débitos somam por documento", () => {
  const h = core.historico([
    {ID_Grupo_Salarial: "G3", ID_Movimento: "M1", Tipo_Documento: "pagamento", ID_Documento: "P1", Documento: "Salários Março", Valor: 70, Valor_Banco: -70},
    {ID_Grupo_Salarial: "G3", ID_Movimento: "M2", Tipo_Documento: "pagamento", ID_Documento: "P1", Documento: "Salários Março", Valor: 30, Valor_Banco: -30},
  ]);
  assert.equal(h[0].lancamentos.length, 1);
  assert.equal(h[0].totais.lancamentos, 100);
  assert.equal(h[0].totais.banco, 100);
});
