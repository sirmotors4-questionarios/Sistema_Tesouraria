// Fundos de maneio — núcleo (dados fictícios)
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../fundos-core.js");
const reg = (o) => ({idDocumento: o.id, nr: o.nr || "", categoria: o.cat || "Combustível", estado: o.estado || "Pendente", idFundo: o.fundo || "", estadoFundo: o.ef || "", requisitadoPor: o.req || "", valor: o.valor, data: o.data || "2026-10-05", empresa: o.emp || "Empresa A", fornecedor: o.forn || "", descricao: "", despacho: o.des || "", requisicao: ""});
const base = () => [
  reg({id: "E1", cat: "Fundo Maneio", estado: "Pago", req: "Ana Teste", valor: 1000}),
  reg({id: "E2", cat: "Fundo Maneio", estado: "Pago", req: "Rui Teste", valor: 500, fundo: "FND-Rui-0001", ef: "Aberto"}),
  reg({id: "D1", valor: 300, fundo: "FND-Rui-0001", ef: "Aberto"}),
  reg({id: "D2", valor: 100, fundo: "FND-Rui-0001", ef: "Aberto"}),
  reg({id: "C1", valor: 70, req: "Ana Teste"}), reg({id: "C2", valor: 80, emp: "Empresa B"}), reg({id: "C3", valor: 90, des: "DES-2026-0001"}),
  reg({id: "E3", cat: "Fundo Maneio", estado: "Aguardando Saída", req: "Ana Teste", valor: 200}),
];

test("por abrir = entrega «Fundo Maneio» paga sem ID Fundo; fundo agrupa por ID Fundo com saldo", () => {
  const m = F.montar({registos: base()});
  assert.deepEqual(m.porAbrir.map((f) => f.entrega.idDocumento), ["E1"]);
  const f = m.fundos[0];
  assert.deepEqual([f.id, f.gestor, f.entregue, f.gasto, f.saldo, f.estado, f.estadoControlo], ["FND-Rui-0001", "Rui Teste", 500, 400, 100, "Aberto", "Em utilização"]);
  assert.equal(F.proximoId("Ana Teste", ["FND-Ana-0003", "FND-Anabela-0009"]), "FND-Ana-0004");
});

test("controlo do Sistema Central: só justifica com documento válido; apto ou override", () => {
  const docs = [{ID_Fundo: "FND-Rui-0001", ID_Despesa: "D1", Documento: "FT1", Documento_OK: "Sim"}, {ID_Fundo: "FND-Rui-0001", ID_Despesa: "D2", Documento: "FT2", Documento_OK: "Não"}];
  let f = F.montar({registos: base(), documentos: docs, ciclos: [{ID_Fundo: "FND-Rui-0001", Data_Prestacao_Contas: "2026-10-10", Data_Verificacao: "2026-10-11"}]}).fundos[0];
  assert.deepEqual([f.justificado, f.porJustificar, f.semDocumento, f.estadoControlo, f.podeFechar], [300, 200, 1, "Em verificação", false]);
  assert.match(f.proximaAccao, /Validar documentos/);
  docs[1].Documento_OK = "Sim";
  f = F.montar({registos: base(), documentos: docs, ciclos: [{ID_Fundo: "FND-Rui-0001", Data_Prestacao_Contas: "2026-10-10", Data_Verificacao: "2026-10-11"}]}).fundos[0];
  assert.equal(f.podeFechar, false); // ainda faltam 100 (entregue 500, justificado 400)
  f = F.montar({registos: base(), documentos: docs, tolerancia: 100, ciclos: [{ID_Fundo: "FND-Rui-0001", Data_Prestacao_Contas: "2026-10-10", Data_Verificacao: "2026-10-11"}]}).fundos[0];
  assert.deepEqual([f.estadoControlo, f.podeFechar], ["Apto para fechar", true]);
  f = F.montar({registos: base(), ciclos: [{ID_Fundo: "FND-Rui-0001", Override_Reposicao: "Sim", Motivo_Override_Reposicao: "Urgência", Autorizado_Por: "Gestora"}]}).fundos[0];
  assert.deepEqual([f.estadoControlo, f.podeFechar], ["Apto por override", true]);
  f = F.montar({registos: base(), ciclos: [{ID_Fundo: "FND-Rui-0001", Valor_Minimo: 150}]}).fundos[0];
  assert.match(f.proximaAccao, /mínimo/);
});

test("candidatas: pendentes sem despacho e sem fundo; primeiro mesma empresa e do gestor", () => {
  const m = F.montar({registos: base()});
  assert.deepEqual(F.candidatas(base(), m.porAbrir[0]).map((c) => c.id), ["C1", "C2"]);
  assert.equal(F.filtrar(m.porAbrir.concat(m.fundos), {estado: "Aberto"}).length, 1);
  assert.equal(F.filtrar(m.porAbrir.concat(m.fundos), {gestor: "ana teste"}).length, 1);
});

test("reforços (Fundo Maneio com despacho) somam ao entregue; entregas por pagar; candidatas sem requisição por omissão", () => {
  const regs = [
    reg({id: "E1", cat: "Fundo Maneio", estado: "Pago", req: "Ana Teste", valor: 1000, fundo: "FND-Ana-0001", ef: "Aberto", des: "DES-1"}),
    reg({id: "E2", cat: "Fundo Maneio", estado: "Pago", req: "Ana Teste", valor: 500, fundo: "FND-Ana-0001", ef: "Aberto", des: "DES-2", data: "2026-10-09"}),
    reg({id: "X", cat: "Fundo Maneio", estado: "Pago", req: "Ana Teste", valor: 50, fundo: "FND-Ana-0001", ef: "Aberto"}), // antigo: despesa
    reg({id: "D1", valor: 200, fundo: "FND-Ana-0001", ef: "Aberto", data: "2026-10-01"}),
    reg({id: "E3", cat: "Fundo Maneio", estado: "Pago", req: "Ana Teste", valor: 300, des: "DES-3"}),
    reg({id: "E4", cat: "Fundo Maneio", estado: "Aguardando Saída", req: "Ana Teste", valor: 300, des: "DES-4"}),
    reg({id: "C1", valor: 10}), {...reg({id: "C2", valor: 20}), requisicao: "REQ-1"}];
  const m = F.montar({registos: regs}), f = m.fundos[0];
  assert.deepEqual([f.entregue, f.entregas.length, f.gasto, f.despesas.map((d) => d.id).sort().join()], [1500, 2, 250, "D1,X"]);
  assert.equal(f.despesas.find((d) => d.id === "D1").antesEntrega, true);
  assert.deepEqual(m.porPagar.map((x) => x.entrega.idDocumento), ["E4"]);
  assert.equal(m.porAbrir[0].fundoAbertoDoGestor.id, "FND-Ana-0001");
  assert.deepEqual(F.candidatas(regs, f).map((c) => c.id), ["C1"]);
  assert.deepEqual(F.candidatas(regs, f, {comRequisicao: true}).map((c) => c.id).sort(), ["C1", "C2"]);
  assert.equal(F.filtrar(m.porAbrir.concat(m.fundos, m.porPagar), {estado: "Por tratar"}).length, 2);
});

test("despesas de fundo: fora dos despachos, dos compromissos e das regras de pagamento bancário", () => {
  const D = require("../despachos-core.js"), G = require("../gestao-core.js"), K = require("../conformidade-core.js");
  const regs = [reg({id: "E1", cat: "Fundo Maneio", estado: "Pago", req: "Ana", valor: 1000, fundo: "FND-Ana-0001", ef: "Fechado", des: "DES-1", data: "2026-01-05"}),
    reg({id: "D1", estado: "Pago", valor: 200, fundo: "FND-Ana-0001", ef: "Fechado", data: "2026-01-02"}),
    reg({id: "D2", valor: 100, fundo: "FND-Ana-0002", ef: "Aberto"}), reg({id: "P1", valor: 30}),
    reg({id: "E9", cat: "Fundo Maneio", estado: "Pago", req: "Rui", valor: 70, des: "DES-9", data: "2026-01-01"}),
    reg({id: "D3", valor: 40, fundo: "FND-Ana-0001", ef: "Fechado", des: "DES-7"})];
  assert.deepEqual(D.despesasPendentes(regs, []).map((r) => r.idDocumento), ["P1"]);
  assert.equal(G.compromissos({registos: regs, hoje: "2026-12-01"}).nPendentes, 1);
  const r = K.avaliar({registos: regs, hoje: "2026-12-01", fundosCiclos: [{ID_Fundo: "FND-Ana-0001", Override_Reposicao: "Sim", Motivo_Override_Reposicao: "Urgente", Autorizado_Por: "G"}]});
  const ids = (k) => r.regras.find((g) => g.id === k).ocorrencias.map((o) => o.id);
  assert.ok(!ids("L3").includes("D1") && !ids("L4").includes("D1") && !ids("D1").includes("D1"));
  assert.deepEqual(ids("F1"), ["E9"]);
  assert.deepEqual(ids("F3"), ["D3"]);
  assert.deepEqual(ids("F4"), ["D1"]);
  assert.deepEqual(ids("F5"), ["fundo:FND-Ana-0001"]);
});
