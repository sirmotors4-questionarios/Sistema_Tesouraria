/* Gestão Financeira — motor analítico (sem DOM). Navegador: window.TES_GESTAO; Node: module.exports (testes).
 *
 * Visão consolidada do Grupo a partir do que já está na base:
 *  - Liquidez por conta: o saldo mais recente entre o último extracto importado (tbl_MovimentosBancarios.Saldo) e o
 *    remanescente do Mapa de Despachos (tbl_SaldosMapa), menos as saídas confirmadas depois dessa data.
 *  - Saídas: tblPagamentos (data da saída bancária). Entradas: recebimentos da Tesouraria (tbl_recebimentos, data de
 *    recebimento) e recibos do PRIMAVERA (tbl_Recibos).
 *  - Custos: despesas (Lançamentos) pela data da requisição — categoria, fixo/variável, regularidade, fornecedor.
 *  - Compromissos: o que está por sair (despachado) e as despesas pendentes, por antiguidade e prioridade.
 *  - Previsão a 13 semanas: liquidez de hoje + entradas médias − compromissos − custos fixos médios (− pendentes).
 *  - FAC/TES: facturado, recebido, taxa de cobrança, em aberto e prazo médio de recebimento.
 * Todas as funções recebem as linhas tal como vêm da base (datas ISO, número de série do Excel ou dd/mm/aaaa).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TES_GESTAO = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const num = (v) => { if (typeof v === "number") return Number.isFinite(v) ? v : 0; const n = Number(texto(v).replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const r2 = (v) => Math.round(v * 100) / 100;
  function iso(v) {
    if (v === null || v === undefined || v === "") return "";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === "number" && v > 30000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0") : "";
  }
  const addDias = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const mesDe = (d) => d.slice(0, 7);
  const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const nomeMes = (m) => MESES[Number(m.slice(5, 7)) - 1] + "/" + m.slice(2, 4);
  const anulado = (estado) => /anulad|cancelad|estornad/.test(chave(estado));

  // ---------- Período ----------
  const PERIODOS = Object.freeze({mes: "Este mês", trimestre: "Últimos 3 meses", semestre: "Últimos 6 meses", ano: "Este ano", "12m": "Últimos 12 meses"});
  function periodo(tipo, hoje) {
    const a = Number(hoje.slice(0, 4)), m = Number(hoje.slice(5, 7));
    const inicioMes = (ano, mes) => { while (mes < 1) { mes += 12; ano--; } return ano + "-" + String(mes).padStart(2, "0") + "-01"; };
    const n = {mes: 1, trimestre: 3, semestre: 6, "12m": 12}[tipo];
    const de = tipo === "ano" ? a + "-01-01" : inicioMes(a, m - (n || 1) + 1);
    const ate = hoje, comp = dias(ate, de);
    const antAte = addDias(de, -1), antDe = tipo === "ano" ? (a - 1) + "-01-01" : addDias(antAte, -comp);
    const meses = [];
    for (let d = de.slice(0, 7); d <= ate.slice(0, 7);) { meses.push(d); const [y, mm] = d.split("-").map(Number); d = mm === 12 ? (y + 1) + "-01" : y + "-" + String(mm + 1).padStart(2, "0"); }
    return {tipo, nome: PERIODOS[tipo] || tipo, de, ate, antDe, antAte: tipo === "ano" ? addDias(antDe, comp) : antAte, meses};
  }
  const noPeriodo = (d, de, ate) => !!d && d >= de && d <= ate;

  // ---------- Empresas e contas ----------
  function mapaEmpresas(empresas, contas) {
    const nomePorId = new Map((empresas || []).map((e) => [texto(e.ID_Empresa ?? e.id), texto(e.Nome_Empresa ?? e.nome)]));
    const contaInfo = new Map((contas || []).map((c) => [texto(c.ID_Conta), {idConta: texto(c.ID_Conta), designacao: texto(c.Designacao_Conta) || texto(c.ID_Conta), banco: texto(c.Banco),
      empresa: nomePorId.get(texto(c.ID_Empresa)) || "Sem empresa", inactiva: /inactiv/.test(chave(c.Estado))}]));
    return {nomePorId, contaInfo};
  }
  // Nome oficial a partir de uma designação dos registos («H. Inhambane», «Indígena»)
  function empresaOficial(nome, empresas) {
    const k = chave(nome);
    if (!k) return "Sem empresa";
    for (const e of empresas || []) {
      const n = texto(e.Nome_Empresa ?? e.nome), alt = (texto(e.Observacoes ?? e.observacoes).match(/registos:\s*([^;]+?)\.?\s*(;|$)/i) || [])[1];
      if (chave(n) === k || (alt && chave(alt) === k)) return n;
    }
    return texto(nome);
  }

  // ---------- Liquidez ----------
  function liquidez({contas = [], empresas = [], movimentos = [], saldosMapa = [], pagamentos = [], hoje}) {
    const {contaInfo} = mapaEmpresas(empresas, contas);
    const ultimo = new Map(); // idConta → {saldo, data, fonte}
    const historico = new Map(); // idConta → [{data, saldo}]
    const registar = (id, data, saldo, fonte) => {
      if (!id || !data || !Number.isFinite(saldo)) return;
      const u = ultimo.get(id);
      if (!u || data > u.data || (data === u.data && fonte === "Mapa de Despachos")) ultimo.set(id, {saldo, data, fonte});
      historico.set(id, (historico.get(id) || []).concat([{data, saldo}]));
    };
    movimentos.forEach((m) => { if (texto(m.Saldo) !== "") registar(texto(m.ID_Conta), iso(m.Data_Movimento), num(m.Saldo), "Extracto"); });
    for (const s of saldosMapa) registar(texto(s.ID_Conta), iso(s.Data), texto(s.Remanescente) !== "" ? num(s.Remanescente) : num(s.Saldo_Inicial) - num(s.Saidas), "Mapa de Despachos");
    // Saídas confirmadas depois da data do saldo
    const saidasDepois = new Map();
    for (const p of pagamentos) {
      const id = texto(p.ID_Conta), d = iso(p.Data_Pagamento), u = ultimo.get(id);
      if (!u || !d || anulado(p.Estado_Pagamento) || !/confirm/.test(chave(p.Estado_Pagamento)) || d <= u.data || d > hoje) continue;
      saidasDepois.set(id, (saidasDepois.get(id) || 0) + num(p.Valor_Pagamento));
    }
    const lista = [...ultimo].map(([id, u]) => {
      const c = contaInfo.get(id) || {idConta: id, designacao: id, banco: "", empresa: "Sem empresa"};
      const depois = r2(saidasDepois.get(id) || 0);
      return {...c, saldoBase: r2(u.saldo), data: u.data, fonte: u.fonte, saidasDepois: depois, saldo: r2(u.saldo - depois), idade: dias(hoje, u.data)};
    }).filter((c) => !c.inactiva).sort((a, b) => b.saldo - a.saldo);
    const porEmpresa = new Map();
    for (const c of lista) { const e = porEmpresa.get(c.empresa) || {empresa: c.empresa, saldo: 0, contas: 0}; e.saldo = r2(e.saldo + c.saldo); e.contas++; porEmpresa.set(c.empresa, e); }
    // Evolução semanal (último saldo conhecido de cada conta, arrastado), últimas 26 semanas
    const semanas = [];
    for (let k = 25; k >= 0; k--) semanas.push(addDias(hoje, -7 * k));
    const ordenado = new Map([...historico].map(([id, h]) => [id, h.slice().sort((a, b) => a.data.localeCompare(b.data))]));
    const evolucao = semanas.map((d) => {
      let total = 0, contasComSaldo = 0;
      ordenado.forEach((h, id) => {
        if (contaInfo.get(id)?.inactiva) return;
        let s = null; for (const x of h) { if (x.data <= d) s = x.saldo; else break; }
        if (s !== null) { total += s; contasComSaldo++; }
      });
      return {data: d, total: r2(total), contas: contasComSaldo};
    });
    const total = r2(lista.reduce((s, c) => s + c.saldo, 0));
    const ha30 = evolucao.find((e) => e.data >= addDias(hoje, -30)) || evolucao[0];
    return {contas: lista, porEmpresa: [...porEmpresa.values()].sort((a, b) => b.saldo - a.saldo), total, evolucao, variacao30: ha30 ? r2(total - ha30.total) : 0,
      maisAntigo: lista.reduce((m, c) => Math.max(m, c.idade), 0)};
  }

  // ---------- Fluxos (saídas e entradas) ----------
  function saidasDe(pagamentos, registos, empresas) {
    const porDespesa = new Map((registos || []).map((r) => [texto(r.idDocumento), r]));
    return (pagamentos || []).filter((p) => !anulado(p.Estado_Pagamento) && iso(p.Data_Pagamento)).map((p) => {
      const r = porDespesa.get(texto(p.ID_Despesa)) || {};
      return {data: iso(p.Data_Pagamento), valor: num(p.Valor_Pagamento), empresa: empresaOficial(r.empresa, empresas), provisoria: /provis[oó]ria/i.test(texto(p.Observacoes)) && !/confirmada/i.test(texto(p.Observacoes)),
        categoria: texto(r.categoria) || "Sem categoria", tipoCusto: texto(r.tipoCusto), fornecedor: texto(r.fornecedor), idDespesa: texto(p.ID_Despesa)};
    });
  }
  function entradasDe(recebimentos, recibos, empresas) {
    const out = [];
    for (const r of recebimentos || []) {
      if (anulado(r.Estado) || /nota de credito|^nc$/.test(chave(r["Tipo Doc Recibo"] ?? r.Tipo))) continue;
      const d = iso(r["Data de Recebimento"] ?? r.Data_Recebimento ?? r["Data de Recibo"]);
      if (d && num(r.Valor) > 0) out.push({data: d, valor: num(r.Valor), empresa: empresaOficial(r.Empresa, empresas), fonte: "Tesouraria"});
    }
    // Recibos do PRIMAVERA só onde a Tesouraria não tem recebimentos dessa empresa
    const comTes = new Set(out.map((e) => e.empresa));
    for (const r of recibos || []) {
      if (anulado(r.Estado) || /estorn/.test(chave(r.Estorno))) continue;
      const d = iso(r.Data), e = empresaOficial(r.Empresa, empresas);
      if (d && num(r.Valor) > 0 && !comTes.has(e)) out.push({data: d, valor: num(r.Valor), empresa: e, fonte: "PRIMAVERA"});
    }
    return out;
  }
  /* Entradas implícitas nos saldos do Mapa de Despachos: entre dois dias seguidos do mapa, o que o saldo inicial de uma
   * conta subiu face ao remanescente do dia anterior entrou na conta (recebimentos, transferências recebidas). É a
   * fonte de entradas com melhor cobertura; inclui transferências entre contas do Grupo. */
  function entradasImplicitas(saldosMapa, contas, empresas) {
    const {contaInfo} = mapaEmpresas(empresas, contas);
    const porConta = new Map();
    for (const x of saldosMapa || []) {
      const id = texto(x.ID_Conta) || "rotulo:" + texto(x.Conta_Mapa), d = iso(x.Data);
      if (!d || texto(x.Saldo_Inicial) === "") continue;
      const m = porConta.get(id) || new Map();
      if (!m.has(d)) m.set(d, {data: d, inicial: num(x.Saldo_Inicial), remanescente: texto(x.Remanescente) !== "" ? num(x.Remanescente) : num(x.Saldo_Inicial) - num(x.Saidas)});
      porConta.set(id, m);
    }
    const out = [];
    porConta.forEach((m, id) => {
      const dias_ = [...m.values()].sort((a, b) => a.data.localeCompare(b.data));
      for (let i = 1; i < dias_.length; i++) {
        const v = r2(dias_[i].inicial - dias_[i - 1].remanescente);
        if (v > 0.5) out.push({data: dias_[i].data, valor: v, empresa: contaInfo.get(id)?.empresa || "Sem empresa", idConta: id, fonte: "Saldos do mapa"});
      }
    });
    return out;
  }
  function fluxos({saidas, entradas, per, empresa = ""}) {
    const f = (l) => !empresa || l.empresa === empresa;
    const somaEm = (l, de, ate) => r2(l.filter((x) => f(x) && noPeriodo(x.data, de, ate)).reduce((s, x) => s + x.valor, 0));
    const meses = per.meses;
    const empresas = [...new Set(saidas.filter((s) => f(s) && noPeriodo(s.data, per.de, per.ate)).map((s) => s.empresa))];
    const totEmp = new Map(empresas.map((e) => [e, saidas.filter((s) => s.empresa === e && noPeriodo(s.data, per.de, per.ate)).reduce((t, s) => t + s.valor, 0)]));
    empresas.sort((a, b) => totEmp.get(b) - totEmp.get(a));
    const porMes = meses.map((m) => {
      const s = saidas.filter((x) => f(x) && mesDe(x.data) === m), e = entradas.filter((x) => f(x) && mesDe(x.data) === m);
      const porEmpresa = {}; for (const x of s) porEmpresa[x.empresa] = r2((porEmpresa[x.empresa] || 0) + x.valor);
      return {mes: m, nome: nomeMes(m), saidas: r2(s.reduce((t, x) => t + x.valor, 0)), entradas: r2(e.reduce((t, x) => t + x.valor, 0)), porEmpresa,
        provisorias: r2(s.filter((x) => x.provisoria).reduce((t, x) => t + x.valor, 0))};
    });
    const saidasP = somaEm(saidas, per.de, per.ate), saidasA = somaEm(saidas, per.antDe, per.antAte);
    const entradasP = somaEm(entradas, per.de, per.ate), entradasA = somaEm(entradas, per.antDe, per.antAte);
    const delta = (a, b) => (b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : null);
    return {porMes, empresas, saidas: saidasP, saidasAnterior: saidasA, deltaSaidas: delta(saidasP, saidasA), entradas: entradasP, entradasAnterior: entradasA,
      deltaEntradas: delta(entradasP, entradasA), liquido: r2(entradasP - saidasP), liquidoAnterior: r2(entradasA - saidasA)};
  }

  // ---------- Custos ----------
  function custos({registos, empresas, per, empresa = ""}) {
    const ls = (registos || []).filter((r) => !anulado(r.estado) && num(r.valor) > 0 && noPeriodo(iso(r.data), per.de, per.ate))
      .map((r) => ({...r, empresaOficial: empresaOficial(r.empresa, empresas), valorN: num(r.valor)})).filter((r) => !empresa || r.empresaOficial === empresa);
    const total = r2(ls.reduce((s, r) => s + r.valorN, 0));
    const agrupar = (k, n = 10) => {
      const m = new Map();
      for (const r of ls) { const c = texto(k(r)) || "Sem informação"; const x = m.get(c) || {nome: c, valor: 0, n: 0}; x.valor += r.valorN; x.n++; m.set(c, x); }
      const todos = [...m.values()].map((x) => ({...x, valor: r2(x.valor), pct: total ? x.valor / total : 0})).sort((a, b) => b.valor - a.valor);
      const top = todos.slice(0, n);
      if (todos.length > n) { const resto = todos.slice(n); top.push({nome: "Outros (" + resto.length + ")", valor: r2(resto.reduce((s, x) => s + x.valor, 0)), n: resto.reduce((s, x) => s + x.n, 0), pct: resto.reduce((s, x) => s + x.pct, 0), outros: true}); }
      let acum = 0; for (const x of top) { acum += x.pct; x.acumulado = acum; }
      return {itens: top, distintos: todos.length};
    };
    const tipo = (r) => (/fix/.test(chave(r.tipoCusto)) ? "Fixos" : /variav/.test(chave(r.tipoCusto)) ? "Variáveis" : /acert/.test(chave(r.tipoCusto)) ? "Acertos de contas" : "Sem tipo");
    const fornecedores = agrupar((r) => r.fornecedor, 10);
    const top5 = fornecedores.itens.filter((x) => !x.outros).slice(0, 5).reduce((s, x) => s + x.pct, 0);
    return {total, n: ls.length, categorias: agrupar((r) => r.categoria, 10), tipos: agrupar(tipo, 4), regularidade: agrupar((r) => r.regularidade, 6), fornecedores,
      empresas: agrupar((r) => r.empresaOficial, 8), concentracaoTop5: top5, semCategoria: ls.filter((r) => !texto(r.categoria)).length};
  }

  // ---------- Compromissos ----------
  function compromissos({porSair = [], registos = [], empresas, hoje, empresa = ""}) {
    const f = (e) => !empresa || empresaOficial(e, empresas) === empresa;
    const ps = porSair.filter((i) => f(i.empresa));
    // Despesas de um fundo de maneio já foram pagas com o dinheiro entregue ao gestor: não são compromissos por pagar
    const pend = (registos || []).filter((r) => chave(r.estado) === "pendente" && num(r.valor) > 0 && f(r.empresa) && !(texto(r.idFundo) && !/^fundo( de)? maneio/.test(chave(r.categoria)))).map((r) => ({...r, idade: iso(r.data) ? dias(hoje, iso(r.data)) : 0, valorN: num(r.valor)}));
    const faixas = [["0–30 dias", 0, 30], ["31–60 dias", 31, 60], ["61–90 dias", 61, 90], ["Mais de 90 dias", 91, 1e9]];
    const antiguidade = (lista, idade) => faixas.map(([nome, a, b]) => { const l = lista.filter((x) => idade(x) >= a && idade(x) <= b); return {nome, n: l.length, valor: r2(l.reduce((s, x) => s + (x.valorN ?? x.valor), 0))}; });
    const prioridade = new Map();
    for (const r of pend) { const p = texto(r.prioridade) || "—"; const x = prioridade.get(p) || {nome: "P" + p, n: 0, valor: 0, ordem: Number(p) || 99}; x.n++; x.valor = r2(x.valor + r.valorN); prioridade.set(p, x); }
    return {porSair: r2(ps.reduce((s, i) => s + i.valor, 0)), nPorSair: ps.length, pendentes: r2(pend.reduce((s, r) => s + r.valorN, 0)), nPendentes: pend.length,
      antiguidadePorSair: antiguidade(ps, (x) => x.diasEspera), antiguidadePendentes: antiguidade(pend, (x) => x.idade),
      porPrioridade: [...prioridade.values()].sort((a, b) => a.ordem - b.ordem), pendentesAntigas: pend.filter((r) => r.idade > 60)};
  }

  // ---------- Previsão a 13 semanas ----------
  /* Pressupostos (mostrados no ecrã):
   *  - entradas: média semanal das entradas das últimas 12 semanas com dados;
   *  - compromissos por sair: saem na semana prevista = data do despacho + atraso mediano despacho→saída (mínimo: esta semana);
   *  - saídas: em cada semana, o maior entre o ritmo corrente (média semanal das saídas das últimas 12 semanas) e os
   *    compromissos já despachados previstos para essa semana — os despachos fazem parte do ritmo, não se somam;
   *  - pendentes (opcional): P1–P3 nas semanas 1–4, as restantes repartidas pelas semanas 5–13. */
  /* prestacoes: prestações de empréstimos por pagar ({data, valor, empresa}) — saídas certas na semana do vencimento
   * (as vencidas na semana 1). Os compromissos e pendentes de empréstimos/financiamento saem da previsão quando há plano
   * (o plano é a fonte: não se contam duas vezes). */
  function previsao({liquidezHoje, porSair = [], pendentes = [], saidas = [], entradas = [], registos = [], hoje, semanas = 13, incluirPendentes = false, incluirAntigos = false, empresa = "", evolucao = null, prestacoes = []}) {
    if (prestacoes.length) {
      const deCredito = (r) => /emprestimo|financiamento|prestac[a-z]* banc/.test(chave((r && (r.categoria + " " + r.descricao)) || ""));
      const reg = new Map((registos || []).map((r) => [texto(r.idDocumento), r]));
      porSair = porSair.filter((i) => !deCredito(reg.get(texto(i.idDespesa))));
      pendentes = pendentes.filter((r) => !deCredito(r));
    }
    const f = (e) => !empresa || e === empresa;
    const inicio = Array.from({length: semanas}, (_, k) => addDias(hoje, 7 * k));
    const idxSemana = (d) => Math.max(0, Math.min(semanas - 1, Math.floor(dias(d, hoje) / 7)));
    // Atraso mediano despacho → saída (despesas pagas com as duas datas)
    const atrasos = (registos || []).map((r) => (iso(r.dataDespacho) && iso(r.dataSaida) ? dias(iso(r.dataSaida), iso(r.dataDespacho)) : null)).filter((x) => x !== null && x >= 0 && x < 120).sort((a, b) => a - b);
    const atraso = atrasos.length ? atrasos[Math.floor(atrasos.length / 2)] : 7;
    // Entradas médias: últimas 12 semanas com dados
    const ent = entradas.filter((e) => f(e.empresa));
    const ultimaEntrada = ent.reduce((m, e) => (e.data > m ? e.data : m), "");
    const janelaDe = ultimaEntrada ? addDias(ultimaEntrada, -83) : "";
    const entradaSemanal = ultimaEntrada ? r2(ent.filter((e) => e.data >= janelaDe && e.data <= ultimaEntrada).reduce((s, e) => s + e.valor, 0) / 12) : 0;
    // Custos fixos: média semanal dos últimos 3 meses
    const fixos3m = saidas.filter((s) => f(s.empresa) && /fix/.test(chave(s.tipoCusto)) && s.data > addDias(hoje, -91) && s.data <= hoje).reduce((t, s) => t + s.valor, 0);
    const fixoSemanal = r2(fixos3m / 13);
    const sai12 = saidas.filter((s) => f(s.empresa) && s.data > addDias(hoje, -84) && s.data <= hoje).reduce((t, s) => t + s.valor, 0);
    const saidaSemanal = r2(sai12 / 12);
    // Com a evolução da liquidez (Grupo, sem filtro de empresa): entradas = variação da liquidez + saídas, nas mesmas
    // 12 semanas — coerente por construção (as transferências entre contas anulam-se).
    let fonteEntradas = "entradas implícitas nos saldos do mapa (média de 12 semanas)", entradaSem = entradaSemanal;
    const ha12 = evolucao && !empresa ? evolucao.filter((e) => e.data <= addDias(hoje, -84)).pop() || evolucao[0] : null;
    if (ha12 && ha12.contas) { entradaSem = r2(Math.max(0, (liquidezHoje - ha12.total + sai12) / 12)); fonteEntradas = "variação da liquidez + saídas das últimas 12 semanas"; }
    const linhas = inicio.map((d, k) => ({semana: k + 1, inicio: d, entradas: entradaSem, compromissos: 0, correntes: 0, pendentes: 0, emprestimos: 0}));
    for (const x of prestacoes.filter((y) => f(y.empresa) && y.data <= addDias(hoje, 7 * semanas - 1))) linhas[x.data < hoje ? 0 : idxSemana(x.data)].emprestimos += num(x.valor);
    // Compromissos com mais de 90 dias à espera ficam de fora por omissão (provavelmente desactualizados)
    const antigos = porSair.filter((x) => f(x.empresa) && (x.diasEspera || 0) > 90);
    for (const i of porSair.filter((x) => f(x.empresa) && (incluirAntigos || (x.diasEspera || 0) <= 90))) linhas[idxSemana(addDias(i.dataReferencia || hoje, atraso))].compromissos += i.valor;
    if (incluirPendentes) {
      for (const r of pendentes.filter((x) => f(x.empresaOficial || x.empresa))) {
        const p = Number(texto(r.prioridade)) || 10, v = num(r.valor);
        if (p <= 3) { for (let k = 0; k < 4; k++) linhas[k].pendentes += v / 4; } else { for (let k = 4; k < semanas; k++) linhas[k].pendentes += v / (semanas - 4); }
      }
    }
    let saldo = liquidezHoje;
    for (const l of linhas) {
      l.compromissos = r2(l.compromissos); l.pendentes = r2(l.pendentes); l.emprestimos = r2(l.emprestimos);
      l.correntes = r2(Math.max(0, saidaSemanal - l.compromissos));
      l.saidas = r2(l.compromissos + l.correntes + l.pendentes + l.emprestimos);
      l.saldoInicial = r2(saldo); saldo = saldo + l.entradas - l.saidas; l.saldoFinal = r2(saldo);
    }
    const minimo = linhas.reduce((m, l) => (l.saldoFinal < m.saldoFinal ? l : m), linhas[0]);
    return {semanas: linhas, atraso, entradaSemanal: entradaSem, fonteEntradas, saidaSemanal, fixoSemanal, minimo, primeiraNegativa: linhas.find((l) => l.saldoFinal < 0) || null, saldoFinal: r2(saldo),
      ultimaEntrada, incluirPendentes, incluirAntigos, emprestimos: r2(linhas.reduce((s, l) => s + l.emprestimos, 0)), antigos: {n: antigos.length, valor: r2(antigos.reduce((s, i) => s + i.valor, 0))}};
  }

  // ---------- FAC/TES ----------
  function fac({faturas = [], recibos = [], liquidacoes = [], recebimentos = [], empresas, per, empresa = "", hoje}) {
    const f = (e) => !empresa || empresaOficial(e, empresas) === empresa;
    const valido = (x) => !anulado(x.Estado) && !/^(nc|ncf|nd)/i.test(texto(x.Tipo_Documento));
    const fs = faturas.filter((x) => valido(x) && f(x.Empresa));
    const sinal = (x) => (num(x.Sinal) < 0 || /^nc/i.test(texto(x.Tipo_Documento)) ? -1 : 1);
    const faturado = r2(fs.filter((x) => noPeriodo(iso(x.Data), per.de, per.ate)).reduce((s, x) => s + sinal(x) * num(x.Total), 0));
    const recebidoPrim = r2(recibos.filter((x) => !anulado(x.Estado) && f(x.Empresa) && noPeriodo(iso(x.Data), per.de, per.ate)).reduce((s, x) => s + num(x.Valor), 0));
    const comLiquidacoes = (liquidacoes || []).length > 0;
    const pago = new Map(); for (const l of liquidacoes) pago.set(texto(l.ID_Documento), (pago.get(texto(l.ID_Documento)) || 0) + num(l.Valor));
    const abertas = fs.map((x) => ({doc: texto(x.Documento), cliente: texto(x.Cliente), empresa: empresaOficial(x.Empresa, empresas), data: iso(x.Data), vencimento: iso(x.Data_Vencimento) || iso(x.Data),
      aberto: r2(num(x.Total) - (pago.get(texto(x.ID_Documento)) || 0))})).filter((x) => x.aberto > 0.5 && !/^vd/i.test(x.doc));
    const emAberto = r2(abertas.reduce((s, x) => s + x.aberto, 0));
    const vencido = r2(abertas.filter((x) => x.vencimento && x.vencimento < hoje).reduce((s, x) => s + x.aberto, 0));
    const fat90 = fs.filter((x) => noPeriodo(iso(x.Data), addDias(hoje, -90), hoje)).reduce((s, x) => s + num(x.Total), 0);
    const clientes = new Map(); for (const x of abertas) clientes.set(x.cliente, r2((clientes.get(x.cliente) || 0) + x.aberto));
    const recebidoTes = r2((recebimentos || []).filter((x) => !anulado(x.Estado) && f(x.Empresa) && noPeriodo(iso(x["Data de Recebimento"]), per.de, per.ate)).reduce((s, x) => s + num(x.Valor), 0));
    return {faturado, recebidoPrimavera: recebidoPrim, recebidoTesouraria: recebidoTes, taxaCobranca: faturado > 0 ? recebidoPrim / faturado : null, comLiquidacoes,
      emAberto: comLiquidacoes ? emAberto : null, vencido: comLiquidacoes ? vencido : null, nAbertas: comLiquidacoes ? abertas.length : null,
      dso: comLiquidacoes && fat90 > 0 ? Math.round((emAberto / fat90) * 90) : null, topClientes: !comLiquidacoes ? [] : [...clientes].map(([nome, valor]) => ({nome, valor})).sort((a, b) => b.valor - a.valor).slice(0, 5),
      ultimaFatura: fs.reduce((m, x) => (iso(x.Data) > m ? iso(x.Data) : m), "")};
  }

  // ---------- Alertas executivos ----------
  function alertas({liq, prev, comp, cust, fluxo, facI, cheques = [], provisorias = 0, conciliacaoPct = null, hoje}) {
    const out = [];
    const add = (nivel, titulo, detalhe, destino) => out.push({nivel, titulo, detalhe, destino});
    const fmt = (v) => new Intl.NumberFormat("pt-MZ", {maximumFractionDigits: 0}).format(v) + " MT";
    if (prev?.primeiraNegativa) add("critico", "Liquidez prevista negativa na semana " + prev.primeiraNegativa.semana, "Saldo previsto de " + fmt(prev.primeiraNegativa.saldoFinal) + " a partir de " + prev.primeiraNegativa.inicio.split("-").reverse().join("/") + ". Reveja compromissos ou antecipe recebimentos.", "previsao");
    for (const c of (liq?.contas || []).filter((c) => c.saldo < 0)) add("critico", "Conta com saldo negativo: " + c.designacao, fmt(c.saldo) + " (" + c.fonte + ", " + c.data.split("-").reverse().join("/") + ").", "liquidez");
    const desact = (liq?.contas || []).filter((c) => c.idade > 30 && Math.abs(c.saldo) > 0);
    if (desact.length) add("atencao", desact.length + " conta(s) com saldo desactualizado (> 30 dias)", desact.slice(0, 4).map((c) => c.designacao + " (" + c.idade + " dias)").join(", ") + ". Importe o extracto ou actualize o mapa.", "liquidez");
    const antigos = cheques.filter((c) => c.estado === "Em circulação" && c.dias > 30);
    if (antigos.length) add("atencao", antigos.length + " cheque(s) em circulação há mais de 30 dias", fmt(antigos.reduce((s, c) => s + c.valor, 0)) + " sem débito no banco.", "pagamentos");
    if (comp?.pendentesAntigas?.length) add("atencao", comp.pendentesAntigas.length + " despesa(s) pendentes há mais de 60 dias", fmt(comp.pendentesAntigas.reduce((s, r) => s + r.valorN, 0)) + " por despachar.", "despesas");
    const espera = (comp?.antiguidadePorSair || []).filter((f) => f.nome !== "0–30 dias").reduce((s, f) => s + f.n, 0);
    if (espera) add("atencao", espera + " despacho(s) à espera de saída há mais de 30 dias", "Confirme se saíram do banco ou anule.", "pagamentos");
    if (cust && cust.concentracaoTop5 > 0.5) add("info", "Concentração de fornecedores: " + Math.round(cust.concentracaoTop5 * 100) + "% nos 5 maiores", "Dependência elevada de poucos fornecedores no período.", "custos");
    if (fluxo && fluxo.deltaSaidas !== null && fluxo.deltaSaidas > 25) add("atencao", "Saídas +" + fluxo.deltaSaidas + "% face ao período anterior", fmt(fluxo.saidas) + " contra " + fmt(fluxo.saidasAnterior) + ".", "fluxos");
    if (provisorias) add("info", provisorias + " saída(s) com data provisória", "Confirme as datas em Pagamentos e Saídas para saldos e conciliação exactos.", "pagamentos");
    if (conciliacaoPct !== null && conciliacaoPct < 60) add("info", "Só " + conciliacaoPct + "% das saídas estão conciliadas", "Importe os extractos recentes e corra a conciliação.", "conciliacao");
    if (prev?.antigos?.n && !prev.incluirAntigos) add("atencao", prev.antigos.n + " despacho(s) por sair há mais de 90 dias (" + fmt(prev.antigos.valor) + ")", "Ficam fora da previsão. Confirme se saíram do banco ou anule-os em Pagamentos e Saídas.", "pagamentos");
    if (facI?.vencido > 0) add("atencao", "Facturas vencidas por cobrar: " + fmt(facI.vencido), facI.nAbertas + " documento(s) em aberto no total.", "fac");
    if (cust?.semCategoria) add("info", cust.semCategoria + " despesa(s) sem categoria no período", "Limita a análise de custos por categoria.", "custos");
    const peso = {critico: 0, atencao: 1, info: 2};
    return out.sort((a, b) => peso[a.nivel] - peso[b.nivel]);
  }

  return Object.freeze({PERIODOS, iso, periodo, empresaOficial, liquidez, saidasDe, entradasDe, entradasImplicitas, fluxos, custos, compromissos, previsao, fac, alertas, nomeMes});
});
