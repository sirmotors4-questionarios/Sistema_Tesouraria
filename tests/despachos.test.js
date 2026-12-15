// Despachos agrupados — motor (dados fictícios).
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../despachos-core.js");

const EMPRESAS = [
  {id: "E1", nome: "Alfa", abreviado: "", observacoes: ""},
  {id: "E2", nome: "Hotel Beta", abreviado: "", observacoes: "Designação alternativa nos registos: H. Beta"},
];
const REG = [
  {idDocumento: "D1", requisicao: "REQ-1", estado: "Pendente", despacho: "", valor: 1000, empresa: "Alfa", fornecedor: "Forn A", tipoCusto: "Custos Fixos", prioridade: "2", data: "2026-12-01"},
  {idDocumento: "D2", requisicao: "REQ-2", estado: "Pendente", despacho: "", valor: 2500.5, empresa: "H. Beta", fornecedor: "Forn B", tipoCusto: "Custos Variáveis", prioridade: "1", data: "2026-12-02"},
  {idDocumento: "D3", requisicao: "REQ-3", estado: "Pendente", despacho: "", valor: 300, empresa: "Alfa", fornecedor: "Forn C", tipoCusto: "Custos Variáveis", prioridade: "10", data: "2026-12-03"},
  {idDocumento: "D4", requisicao: "REQ-4", estado: "Pago", despacho: "DES-2026-0007", valor: 50, empresa: "Alfa"},
  {idDocumento: "D5", requisicao: "REQ-5", estado: "Aguardando Saída", despacho: "DES-2026-0008", valor: 700, empresa: "Alfa", idConta: "C1"},
];
const linhasDe = (ids) => ids.map((id) => { const r = REG.find((x) => x.idDocumento === id); return {ID_Despesa: id, Requisicao: r.requisicao, Empresa: r.empresa, Fornecedor: r.fornecedor, Tipo_Custo: r.tipoCusto, Valor: r.valor}; });
const vazio = () => ({despachos: [], lancamentos: new Map(REG.map((r) => [r.idDocumento, {estado: r.estado, despacho: r.despacho}]))});

test("fixo / variável / acerto a partir do Tipo de Custo", () => {
  assert.equal(D.tipoCusto("Custos Fixos").codigo, "F");
  assert.equal(D.tipoCusto("Custos Variáveis").codigo, "V");
  assert.equal(D.tipoCusto("Acertos Contas").codigo, "A");
  assert.equal(D.tipoCusto("").codigo, "?");
});

test("empresa: designação alternativa dos registos e cor definida nas definições", () => {
  assert.equal(D.empresaOficial("H. Beta", EMPRESAS), "Hotel Beta");
  assert.equal(D.empresaOficial("alfa", EMPRESAS), "Alfa");
  const cores = D.coresDaConfiguracao([{Chave: "Cor_Empresa:Hotel Beta", Valor: "#FF0000"}, {Chave: "Outra", Valor: "#000000"}, {Chave: "Cor_Empresa:Alfa", Valor: "vermelho"}]);
  assert.deepEqual(cores, {"Hotel Beta": "#ff0000"});
  assert.equal(D.corDaEmpresa("H. Beta", cores, EMPRESAS), "#ff0000");
  assert.equal(D.corDaEmpresa("Alfa", cores, EMPRESAS), D.PALETA[0], "sem cor definida: paleta pela ordem do cadastro");
  assert.equal(D.textoSobre("#ffff00"), "#182330");
  assert.equal(D.textoSobre("#1e3a8a"), "#ffffff");
});

test("ciclo completo: agrupar → Direcção → aprovar (retira uma) → desembolsar → saída bancária", () => {
  let st = vazio();
  const r1 = D.aplicar(st, D.pedido("guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10", Descricao: "Semana 50"}, linhas: linhasDe(["D1", "D2", "D3"])}), {registos: REG});
  assert.ok(r1.ok, r1.erros.join());
  st = r1.estado;
  const d = st.despachos[0];
  assert.equal(d.numero, "DES-2026-0009", "continua a numeração dos despachos existentes");
  assert.equal(D.resumo(d).total, 3800.5);
  assert.equal(D.resumo(d).fixos, 1000);
  assert.deepEqual(D.despesasPendentes(REG, st.despachos).map((r) => r.idDocumento), [], "as agrupadas saem das pendentes");

  assert.ok(!D.aplicar(st, D.pedido("aprovar", {ID_Despacho: "X1", aprovado_por: "Dir", aprovadas: ["D1"]})).ok, "não se aprova antes de enviar");
  st = D.aplicar(st, D.pedido("enviar", {ID_Despacho: "X1"})).estado;
  assert.equal(st.lancamentos.get("D1").estadoDespacho, "Por Aprovar");
  assert.equal(st.lancamentos.get("D1").despacho, "DES-2026-0009");

  const semTudo = D.aplicar(st, D.pedido("aprovar", {ID_Despacho: "X1", aprovado_por: "Dir", aprovadas: ["D1"]}));
  assert.ok(!semTudo.ok && /aprovada ou retirada/.test(semTudo.erros.join()));
  st = D.aplicar(st, D.pedido("aprovar", {ID_Despacho: "X1", aprovado_por: "Dir", aprovadas: ["D1", "D2"], retiradas: [{ID_Despesa: "D3", Motivo: "Adiar"}]})).estado;
  assert.equal(st.despachos[0].estado, "Aprovado");
  assert.equal(st.lancamentos.get("D1").estado, "Aguardando Saída");
  assert.equal(st.lancamentos.get("D3").despacho, "", "a retirada volta a pendente, sem nº de despacho");
  assert.deepEqual(D.despesasPendentes(REG, st.despachos).map((r) => r.idDocumento), ["D3"]);

  const semRef = D.aplicar(st, D.pedido("desembolsar", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Meio_Pagamento: "Cheque", ID_Conta: "C1", Data_Desembolso: "2026-12-11"}]}));
  assert.ok(!semRef.ok && /nº do cheque/.test(semRef.erros.join()));
  st = D.aplicar(st, D.pedido("desembolsar", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Meio_Pagamento: "Cheque", Referencia: "00123", ID_Conta: "C1", Data_Desembolso: "2026-12-11"}]})).estado;
  assert.equal(st.despachos[0].estado, "Aprovado", "ainda falta uma saída");
  st = D.aplicar(st, D.pedido("desembolsar", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D2", Meio_Pagamento: "Transferência", Referencia: "TRF-9", ID_Conta: "C1", Data_Desembolso: "2026-12-11"}]})).estado;
  assert.equal(st.despachos[0].estado, "Desembolsado");
  assert.equal(st.lancamentos.get("D1").estado, "Aguardando Saída", "desembolso não é saída bancária");

  const antes = D.aplicar(st, D.pedido("saida", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Data_Saida: "2026-12-09"}]}));
  assert.ok(!antes.ok, "a saída não pode ser anterior ao desembolso");
  st = D.aplicar(st, D.pedido("saida", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Data_Saida: "2026-12-12"}, {ID_Despesa: "D2", Data_Saida: "2026-12-14"}]})).estado;
  assert.equal(st.despachos[0].estado, "Finalizado");
  assert.equal(st.lancamentos.get("D2").estado, "Pago");
  assert.equal(st.lancamentos.get("D2").dataSaida, "2026-12-14");
  assert.equal(st.lancamentos.get("D1").estadoDespacho, "Finalizado");
});

test("anular devolve as despesas a pendente; não se anula depois do desembolso", () => {
  let st = D.aplicar(vazio(), D.pedido("guardar", {despacho: {ID_Despacho: "X2", Data_Despacho: "2026-12-10"}, linhas: linhasDe(["D1"])})).estado;
  st = D.aplicar(st, D.pedido("anular", {ID_Despacho: "X2"})).estado;
  assert.equal(st.despachos[0].estado, "Anulado");
  assert.deepEqual(D.despesasPendentes(REG, st.despachos).map((r) => r.idDocumento), ["D1", "D2", "D3"]);
});

test("não se agrupa uma despesa que já não está pendente", () => {
  const r = D.aplicar(vazio(), D.pedido("guardar", {despacho: {ID_Despacho: "X3", Data_Despacho: "2026-12-10"}, linhas: [{ID_Despesa: "D4", Requisicao: "REQ-4", Valor: 50}]}), {registos: REG});
  assert.ok(!r.ok && /já não está pendente/.test(r.erros.join()));
});

test("saldos: extracto menos saídas posteriores, em trânsito e comprometido", () => {
  let st = D.aplicar(vazio(), D.pedido("guardar", {despacho: {ID_Despacho: "X1", Data_Despacho: "2026-12-10"}, linhas: linhasDe(["D1", "D2"])})).estado;
  st = D.aplicar(st, D.pedido("enviar", {ID_Despacho: "X1"})).estado;
  st = D.aplicar(st, D.pedido("aprovar", {ID_Despacho: "X1", aprovado_por: "Dir", aprovadas: ["D1", "D2"]})).estado;
  st = D.aplicar(st, D.pedido("desembolsar", {ID_Despacho: "X1", linhas: [{ID_Despesa: "D1", Meio_Pagamento: "Cheque", Referencia: "1", ID_Conta: "C1", Data_Desembolso: "2026-12-11"}]})).estado;
  const s = D.saldosPorConta({
    contas: [{ID_Conta: "C1", Designacao_Conta: "Banco X - Alfa", Banco: "Banco X"}, {ID_Conta: "C2", Designacao_Conta: "Inactiva", Estado: "Inactivo"}],
    movimentos: [{ID_Conta: "C1", Data_Movimento: "2026-12-05", Saldo: 9000}, {ID_Conta: "C1", Data_Movimento: "2026-12-08", Saldo: 10000}],
    pagamentos: [{ID_Pagamento: "P1", ID_Conta: "C1", Data_Pagamento: "2026-12-09", Valor_Pagamento: 400, Estado_Pagamento: "Confirmado"},
      {ID_Pagamento: "P0", ID_Conta: "C1", Data_Pagamento: "2026-12-01", Valor_Pagamento: 999, Estado_Pagamento: "Confirmado"}],
    despachos: st.despachos, registos: REG,
  });
  assert.equal(s.contas.length, 1);
  const c = s.contas[0];
  assert.equal(c.saldoExtracto, 10000);
  assert.equal(c.dataExtracto, "2026-12-08");
  assert.equal(c.saidasPosExtracto, 400, "só as saídas depois do extracto");
  assert.equal(c.emTransito, 1000, "cheque emitido sem saída bancária");
  assert.equal(c.comprometido, 700, "despacho instantâneo a aguardar saída");
  assert.equal(c.saldoDisponivel, 8600);
  assert.equal(c.saldoPrevisto, 7900);
  assert.equal(s.porDesembolsar, 2500.5, "aprovado sem conta escolhida");
});

test("pendentes: pesquisa, filtro por empresa e tipo, ordem por prioridade", () => {
  const lista = REG.map((r) => ({...r, empresaOficial: D.empresaOficial(r.empresa, EMPRESAS)}));
  const p = D.despesasPendentes(lista, []);
  assert.deepEqual(D.filtrarPendentes(p).map((r) => r.idDocumento), ["D2", "D1", "D3"]);
  assert.deepEqual(D.filtrarPendentes(p, {empresa: "Hotel Beta"}).map((r) => r.idDocumento), ["D2"]);
  assert.deepEqual(D.filtrarPendentes(p, {tipo: "F"}).map((r) => r.idDocumento), ["D1"]);
  assert.deepEqual(D.filtrarPendentes(p, {texto: "forn c"}).map((r) => r.idDocumento), ["D3"]);
  assert.deepEqual(D.filtrarPendentes(p, {ordem: "valor"}).map((r) => r.idDocumento), ["D2", "D1", "D3"]);
});

test("despesas agrupadas: as linhas vivas de despachos agrupados (mesmo com nº próprio) saem dos espontâneos", () => {
  const ds = D.despachosDaBase([{ID_Despacho: "M1", Nr_Despacho: "DES-2026-0100", Estado: "Finalizado"}, {ID_Despacho: "M2", Estado: "Anulado"}],
    [{ID_Linha: "1", ID_Despacho: "M1", ID_Despesa: "A", Estado_Linha: "Paga"}, {ID_Linha: "2", ID_Despacho: "M1", ID_Despesa: "B", Estado_Linha: "Retirada"}, {ID_Linha: "3", ID_Despacho: "M2", ID_Despesa: "C"}]);
  assert.deepEqual([...D.despesasAgrupadas(ds)], ["A"]);
});
