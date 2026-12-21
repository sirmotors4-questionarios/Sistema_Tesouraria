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
