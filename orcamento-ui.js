/* Orçamento de tesouraria — página. Lê a base pelo app.js (TES_CONTEXTO), calcula com orcamento-core.js
 * (TES_ORCAMENTO) e grava em tbl_Orcamento pelo Office Script (orcamento.gravar). Estrutura e exportação no formato do
 * modelo «SIR ORÇAMENTO»: realizado, orçamento e progresso por mês, com os resultados intermédios. */
(() => {
  "use strict";
  const O = window.TES_ORCAMENTO, G = window.TES_GESTAO, $ = (id) => document.getElementById(id);
  if (!O || !$("orc-conteudo")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], contas: () => [], empresas: () => []};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const fmt0 = new Intl.NumberFormat("pt-MZ", {maximumFractionDigits: 0}), fmt2 = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const n0 = (v) => (v === null || v === undefined ? "" : fmt0.format(Math.round(v)));
  const mt = (v) => fmt2.format(Number(v) || 0) + " MT";
  const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const nomeMes = (ym) => O.MESES[Number(ym.slice(5)) - 1] + " " + ym.slice(0, 4);
  const hojeIso = () => new Date().toLocaleDateString("en-CA");
  const OPC = "sir.tesouraria.orcamento.v1";
  const lerLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
  const opc = Object.assign({empresa: "", ano: new Date().getFullYear() + 1, crescimento: 0, minConc: 80}, lerLS(OPC, {}));
  const guardarOpc = () => { try { localStorage.setItem(OPC, JSON.stringify(opc)); } catch { /* sem armazenamento */ } };
  // Ajustes ainda não gravados: empresa|ano → Map(idLinha → ajuste)
  const pendentes = new Map();
  let cache = null, abertas = new Set(), linhaAberta = null;

  // ---------- Dados ----------
  function empresasBase() { const c = ctx(); return c.tabela("tblEmpresas").length ? c.tabela("tblEmpresas") : c.empresas().map((e) => ({ID_Empresa: e.id, Nome_Empresa: e.nome})); }
  function corteActual() { return O.somaMes(hojeIso().slice(0, 7), -1); } // último mês fechado
  function dadosBase() {
    const c = ctx();
    if (cache && cache.versao === c) return cache;
    const empresas = empresasBase(), movs = c.tabela("tbl_MovimentosBancarios");
    const ehEncargo = (m) => !!(window.TES_CONCILIACAO?.encargoBancario?.(m));
    // Só o que está conciliado (ligado no tbl_ConciliacaoBancaria) e os encargos bancários justificados
    const r = O.factosConciliados({pagamentos: c.tabela("tblPagamentos"), registos: c.registos(), recebimentos: c.tabela("tbl_recebimentos"), recibos: c.tabela("tbl_Recibos"),
      movimentos: movs, conciliacoes: c.tabela("tbl_ConciliacaoBancaria"), contas: c.contas(), empresas, ehEncargo});
    const fimExtracto = movs.reduce((m, x) => { const d = O.iso(x.Data_Movimento).slice(0, 7); return d > m ? d : m; }, "");
    let liquidez = null;
    try { if (G) liquidez = G.liquidez({contas: c.contas(), empresas, movimentos: movs, saldosMapa: c.tabela("tbl_SaldosMapa"), pagamentos: c.tabela("tblPagamentos"), hoje: hojeIso()}); } catch (e) { console.warn("Orçamento: liquidez", e); }
    cache = {versao: c, factos: r.factos, cobertura: r.cobertura, excluidos: [], fimExtracto, liquidez, gravado: c.tabela("tbl_Orcamento"), empresas: [...new Set(r.factos.map((f) => f.empresa))].filter((e) => e !== "Sem empresa").sort((a, b) => a.localeCompare(b))};
    return cache;
  }
  function gravadoDe(empresa, ano) { return dadosBase().gravado.filter((l) => String(l.Empresa) === empresa && Number(l.Ano) === Number(ano)); }
  function estadoGravado(empresa, ano) { const ls = gravadoDe(empresa, ano); return ls.length ? {estado: ls.some((l) => l.Estado === "Aprovado") ? "Aprovado" : "Rascunho", por: ls[0].Utilizador || "", quando: String(ls[0].Data_Actualizacao || "")} : null; }
  function chavePend(empresa) { return empresa + "|" + opc.ano; }
  // Modelo de uma empresa: previsão + ajustes gravados + ajustes por gravar; um orçamento aprovado usa os valores gravados
  // Plano dos empréstimos obtidos por pagar → linhas de PRESTAÇÕES BANCÁRIAS por banco (capital / juros e encargos)
  function contratosEmprestimos() {
    const EM = window.TES_EMPRESTIMOS, c = ctx(); if (!EM || !c.tabela("tbl_Emprestimos").length) return [];
    try {
      const h = hojeIso(), lista = EM.estado({emprestimos: c.tabela("tbl_Emprestimos"), parcelas: c.tabela("tbl_EmprestimoParcelas").map((p) => ({...p, Data_Vencimento: EM.iso(p.Data_Vencimento)})), pagamentos: c.tabela("tbl_EmprestimoPagamentos").map((g) => ({...g, Data: EM.iso(g.Data)})), hoje: h});
      const oficiais = empresasBase().map((e) => String(e.Nome_Empresa)), m = new Map();
      for (const x of EM.futuras(lista, {desde: h})) {
        const emp = O.empresaOficial(x.empresa, oficiais), ym = x.data.slice(0, 7);
        for (const [linha, v] of [[x.banco + " — capital", x.capital], [x.banco + " — juros e encargos", x.juros]]) {
          if (!(v > 0)) continue;
          const k = emp + "|" + linha, o = m.get(k) || {empresa: emp, seccao: "FIN", rubrica: "PRESTAÇÕES BANCÁRIAS", linha, meses: {}, explicacao: "Plano de prestações dos empréstimos de " + x.banco + " (módulo Empréstimos); as prestações em atraso contam no mês corrente."};
          o.meses[ym] = Math.round(((o.meses[ym] || 0) + v) * 100) / 100; m.set(k, o);
        }
      }
      return [...m.values()];
    } catch (e) { console.warn("Orçamento: empréstimos", e); return []; }
  }
  function modeloEmpresa(empresa, {semIntragrupo = false} = {}) {
    const d = dadosBase(), corte = corteActual(), ano = Number(opc.ano);
    const ajustes = O.ajustesDaBase(gravadoDe(empresa, ano), ano);
    (pendentes.get(chavePend(empresa)) || new Map()).forEach((v, k) => ajustes.set(k, v));
    const mod = O.construir({factos: d.factos, ano, corte, crescimento: Number(opc.crescimento) || 0, ajustes, empresa, fimExtracto: d.fimExtracto, semIntragrupo, mesesBase: O.mesesBase(d.cobertura, Number(opc.minConc) || 0), contratos: contratosEmprestimos()});
    const est = estadoGravado(empresa, ano), gravado = gravadoDe(empresa, ano);
    if (gravado.length) {
      const porId = new Map(mod.linhas.map((l) => [l.id, l]));
      for (const g of gravado) {
        const id = O.chaveLinha(String(g.Empresa), String(g.Seccao), String(g.Rubrica), String(g.Linha));
        let l = porId.get(id);
        if (!l) { l = {id, empresa, seccao: g.Seccao, rubrica: g.Rubrica, linha: g.Linha, metodo: String(g.Metodo || "gravado"), metodoSugerido: "", explicacao: "Linha do orçamento gravado sem movimentos no histórico.", ajuste: null, valores: Object.fromEntries(mod.meses.map((m) => [m, {real: m <= corte ? 0 : null, sugerido: null, orcamento: null}])), historico: [], contrapartes: [], fontes: {}}; mod.linhas.push(l); porId.set(id, l); }
        const v = l.valores[String(g.Mes)]; if (!v) continue;
        // Aprovado: o orçamento é o gravado (congelado); rascunho: os meses ainda por realizar seguem a previsão + ajustes
        if (est?.estado === "Aprovado" || v.orcamento === null) v.orcamento = Number(g.Valor) || 0;
        if (est?.estado === "Aprovado") l.aprovado = true;
      }
    }
    mod.estado = est; mod.empresa = empresa;
    return mod;
  }
  // Consolidado: soma das empresas, linha a linha (mesma secção, rubrica e descrição)
  function modeloConsolidado() {
    const d = dadosBase(), mods = d.empresas.map((e) => modeloEmpresa(e, {semIntragrupo: true})); if (!mods.length) return null; // pagamentos e recebimentos entre empresas do Grupo anulam-se
    const base = {ano: mods[0].ano, corte: mods[0].corte, meses: mods[0].meses, cobertura: mods[0].cobertura, linhas: [], consolidado: true, empresasIncluidas: d.empresas};
    const porId = new Map();
    for (const m of mods) for (const l of m.linhas) {
      const id = O.chaveLinha("Grupo", l.seccao, l.rubrica, l.linha);
      let c = porId.get(id);
      if (!c) { c = {...l, id, empresa: "Grupo", valores: Object.fromEntries(base.meses.map((x) => [x, {real: null, sugerido: null, orcamento: null}])), metodo: "consolidado", explicacao: "Soma das empresas.", historico: l.historico.map(([x]) => [x, 0]), contrapartes: [], porEmpresa: []}; porId.set(id, c); base.linhas.push(c); }
      for (const x of base.meses) { const a = c.valores[x], b = l.valores[x]; for (const k of ["real", "sugerido", "orcamento"]) if (b[k] !== null && b[k] !== undefined) a[k] = Math.round(((a[k] || 0) + b[k]) * 100) / 100; }
      l.historico.forEach(([x, v], i) => { if (c.historico[i]) c.historico[i][1] += v; });
      c.porEmpresa.push(l.empresa);
    }
    const ordem = new Map(O.SECCOES.flatMap((s, i) => s.rubricas.map((r, j) => [s.id + "|" + r, i * 100 + j])));
    base.linhas.sort((a, b) => (ordem.get(a.seccao + "|" + a.rubrica) ?? 9999) - (ordem.get(b.seccao + "|" + b.rubrica) ?? 9999) || a.linha.localeCompare(b.linha));
    return base;
  }
  // % conciliado por mês (empresa ou Grupo) e meses que servem de base à previsão
  function coberturaDe(empresa, meses) {
    const cob = dadosBase().cobertura, out = {};
    for (const m of meses) { let t = 0, c = 0; cob.forEach((o, k) => { const [e, ym] = k.split("|"); if (ym === m && (!empresa || e === empresa)) { t += o.total; c += o.conciliado; } }); out[m] = t ? Math.round((c / t) * 1000) / 10 : null; }
    return out;
  }
  function modeloActual() { return opc.empresa ? modeloEmpresa(opc.empresa) : modeloConsolidado(); }
  function saldoInicial(mod) {
    const liq = dadosBase().liquidez; if (!liq) return null;
    if (mod.consolidado) return liq.total;
    const e = (liq.porEmpresa || []).find((x) => x.empresa === mod.empresa || x.nome === mod.empresa);
    return e ? e.saldo : null;
  }

  // ---------- Ecrã ----------
  const valor = (v) => (v.real !== null && v.real !== undefined ? v.real : v.orcamento ?? 0);
  function celula(v, extra = "") {
    if (!v) return "<td></td>";
    const real = v.real !== null && v.real !== undefined, orc = v.orcamento;
    const prog = real && orc ? Math.round((v.real / orc) * 100) : null;
    const tit = (real ? "Realizado " + mt(v.real) : "Previsão") + (orc !== null && orc !== undefined ? " · Orçamento " + mt(orc) : "") + (v.sugerido !== null && v.sugerido !== undefined && v.sugerido !== orc ? " · sugerido " + mt(v.sugerido) : "") + (prog !== null ? " · progresso " + prog + "%" : "");
    return '<td class="num ' + (real ? "orc-real" : "orc-prev") + extra + '" title="' + esc(tit) + '">' + n0(real ? v.real : orc) + (prog !== null && Math.abs(prog - 100) > 10 ? '<small class="orc-prog ' + (prog > 100 ? "acima" : "abaixo") + '">' + prog + "%</small>" : "") + "</td>";
  }
  function somaLinhas(ls, meses) { const out = {}; for (const m of meses) { const a = {real: null, orcamento: null}; for (const l of ls) { const v = l.valores[m]; if (v.real !== null && v.real !== undefined) a.real = (a.real || 0) + v.real; if (v.orcamento !== null && v.orcamento !== undefined) a.orcamento = (a.orcamento || 0) + v.orcamento; } out[m] = a; } return out; }
  const totalAno = (vals, meses) => meses.reduce((s, m) => s + valor(vals[m]), 0);
  function desenhar() {
    const el = $("orc-conteudo"), c = ctx();
    if (!c.ligado || !c.ligado()) { el.innerHTML = '<p class="note">Ligue a Tesouraria para calcular o orçamento.</p>'; return; }
    const d = dadosBase();
    const sel = $("orc-empresa"), actual = opc.empresa;
    sel.replaceChildren(new Option("Grupo (consolidado)", ""), ...d.empresas.map((e) => new Option(e, e)));
    sel.value = d.empresas.includes(actual) ? actual : ""; opc.empresa = sel.value;
    const anoAct = new Date().getFullYear(), anos = [anoAct + 1, anoAct];
    $("orc-ano").replaceChildren(...anos.map((a) => new Option(a === anoAct + 1 ? a + " (orçamento)" : a + " (realizado + previsão)", String(a))));
    if (!anos.includes(Number(opc.ano))) opc.ano = anoAct + 1;
    $("orc-ano").value = String(opc.ano); $("orc-crescimento").value = opc.crescimento; $("orc-minconc").value = opc.minConc;
    const mod = modeloActual();
    if (!mod) { el.innerHTML = '<p class="note">Sem movimentos para calcular o orçamento.</p>'; return; }
    const meses = mod.meses, t = O.totais(mod, "auto"), si = saldoInicial(mod);
    const desdeSaldo = O.somaMes(mod.corte, 1), saldo = si !== null ? O.saldoProjectado(mod, si, desdeSaldo < meses[0] ? meses[0] : desdeSaldo) : null;
    // Cabeçalho de estado
    const est = mod.estado, pend = !mod.consolidado && (pendentes.get(chavePend(mod.empresa)) || new Map()).size;
    const base = O.mesesBase(d.cobertura, Number(opc.minConc) || 0), empsVer = mod.consolidado ? mod.empresasIncluidas : [mod.empresa];
    const infoBase = empsVer.map((e) => { const b = [...(base.get(e) || [])].filter((x) => x <= mod.corte).sort(); return e + ": " + (b.length ? b.length + " mês(es) — " + b.map((x) => MES3[Number(x.slice(5)) - 1] + "/" + x.slice(2, 4)).join(", ") : "nenhum"); }).join(" · ");
    const poucos = empsVer.some((e) => [...(base.get(e) || [])].length < 3);
    const semCat = d.factos.filter((f) => (!opc.empresa || f.empresa === opc.empresa) && f.linha === "Sem categoria").reduce((s, f) => s + f.valor, 0);
    const semEmp = d.factos.filter((f) => f.empresa === "Sem empresa").reduce((s, f) => s + f.valor, 0);
    $("orc-estado").innerHTML = '<span class="orc-chip ' + (est ? (est.estado === "Aprovado" ? "ok" : "rasc") : "novo") + '">' + (mod.consolidado ? "Consolidado de " + mod.empresasIncluidas.length + " empresas" : est ? est.estado + (est.por ? " · " + esc(est.por) : "") + (est.quando ? " · " + esc(String(est.quando).slice(0, 16)) : "") : "Ainda não gravado") + "</span>"
      + (pend ? '<span class="orc-chip rasc">' + pend + " ajuste(s) por gravar</span>" : "")
      + '<span class="note"> Meses até ' + esc(nomeMes(mod.corte)) + " com o realizado conciliado; extracto importado até " + esc(d.fimExtracto ? nomeMes(d.fimExtracto) : "—") + ".</span>"
      + '<p class="note orc-base"><strong>Só entra o que está conciliado.</strong> Meses com pelo menos ' + esc(opc.minConc) + "% conciliado servem de base à previsão — " + esc(infoBase) + ".</p>"
      + (poucos ? '<p class="note orc-aviso">Poucos meses conciliados: a previsão fica pouco fiável. Concilie mais meses (Conciliação Bancária) para a previsão melhorar.</p>' : "")
      + (semCat > 0 ? '<p class="note orc-aviso">' + esc(mt(semCat)) + " em despesas sem categoria (ficam em «OUTROS FSE · Sem categoria»): classifique-as nos Lançamentos para um orçamento mais fiel.</p>" : "")
      + (semEmp > 0 && !opc.empresa ? '<p class="note orc-aviso">' + esc(mt(semEmp)) + " sem empresa identificada: não entram no consolidado.</p>" : "");
    const soLeitura = mod.consolidado || Number(opc.ano) <= anoAct; // o ano corrente é realizado + previsão; orçamenta-se o próximo
    $("orc-gravar").disabled = soLeitura; $("orc-aprovar").disabled = soLeitura || est?.estado === "Aprovado";
    $("orc-gravar").textContent = est?.estado === "Aprovado" ? "Reabrir e gravar" : "Gravar rascunho";
    // Cartões
    const rec = t.ano(t.porSeccao.REC || {}), pag = ["FSE", "PES", "INV", "FIN", "IMP"].reduce((s, k) => s + t.ano(t.porSeccao[k] || {}), 0), res = t.ano(t.resultados.R4), sf = saldo ? saldo[meses[meses.length - 1]]?.final : null;
    $("orc-kpis").innerHTML = [["Recebimentos " + mod.ano, rec, "entradas"], ["Pagamentos " + mod.ano, pag, "saidas"], ["Resultado depois de impostos", res, res >= 0 ? "pos" : "neg"], ["Saldo de tesouraria previsto em Dez", sf, sf !== null && sf < 0 ? "neg" : "pos"]]
      .map(([tt, v, c2]) => '<div class="orc-kpi ' + c2 + '"><span>' + esc(tt) + "</span><strong>" + (v === null || v === undefined ? "—" : esc(mt(v))) + "</strong></div>").join("");
    // Tabela
    let h = '<table class="orc-tab"><thead><tr><th class="orc-rub">Rubrica</th>' + meses.map((m) => '<th class="' + (m <= mod.corte ? "orc-real" : "orc-prev") + '">' + MES3[Number(m.slice(5)) - 1] + "<small>" + (m <= mod.corte ? "realizado" : "orçamento") + "</small></th>").join("") + "<th>Total</th></tr></thead><tbody>";
    const linhaRes = (r) => '<tr class="orc-res"><th>' + esc(r.nome) + "</th>" + meses.map((m) => '<td class="num' + (t.resultados[r.id][m] < 0 ? " neg" : "") + '">' + n0(t.resultados[r.id][m]) + "</td>").join("") + '<td class="num">' + n0(t.ano(t.resultados[r.id])) + "</td></tr>";
    for (const s of O.SECCOES) {
      const ls = mod.linhas.filter((l) => l.seccao === s.id);
      h += '<tr class="orc-sec"><th colspan="' + (meses.length + 2) + '">' + esc(s.nome) + "</th></tr>";
      const rubricas = [...new Set([...s.rubricas.filter((r) => ls.some((l) => l.rubrica === r)), ...ls.map((l) => l.rubrica)])];
      for (const rb of rubricas) {
        const lr = ls.filter((l) => l.rubrica === rb), k = s.id + "|" + rb, aberta = abertas.has(k), vals = somaLinhas(lr, meses);
        h += '<tr class="orc-rubrica" data-orc-rubrica="' + esc(k) + '"><th><button type="button" class="orc-seta" aria-expanded="' + aberta + '">' + (aberta ? "▾" : "▸") + "</button>" + esc(rb) + ' <small>' + lr.length + "</small></th>" + meses.map((m) => celula(vals[m])).join("") + '<td class="num">' + n0(totalAno(vals, meses)) + "</td></tr>";
        if (aberta) for (const l of lr) {
          const tot = totalAno(l.valores, meses);
          h += '<tr class="orc-linha' + (l.ajuste ? " ajustada" : "") + (l.aprovado ? " aprovada" : "") + '" data-orc-linha="' + esc(l.id) + '"><th><span class="orc-metodo m-' + esc(String(l.metodo).replace(/\W/g, "")) + '" title="' + esc(l.explicacao) + '">' + esc(l.metodo) + "</span>" + esc(l.linha) + "</th>" + meses.map((m) => celula(l.valores[m])).join("") + '<td class="num">' + n0(tot) + "</td></tr>";
        }
      }
      const vs = somaLinhas(ls, meses);
      h += '<tr class="orc-total"><th>' + esc(s.total) + "</th>" + meses.map((m) => celula(vs[m])).join("") + '<td class="num">' + n0(totalAno(vs, meses)) + "</td></tr>";
      for (const r of O.RESULTADOS.filter((x) => x.depoisDe === s.id)) h += linhaRes(r);
    }
    if (saldo) {
      h += '<tr class="orc-sec"><th colspan="' + (meses.length + 2) + '">SALDO DE TESOURARIA (previsto)</th></tr>';
      for (const [k, nome] of [["inicial", "Saldo inicial"], ["variacao", "Entradas − saídas"], ["final", "Saldo final"]]) h += '<tr class="orc-res"><th>' + nome + "</th>" + meses.map((m) => '<td class="num' + (saldo[m] && saldo[m][k] < 0 ? " neg" : "") + '">' + (saldo[m] ? n0(saldo[m][k]) : "") + "</td>").join("") + "<td></td></tr>";
    }
    const cobM = coberturaDe(mod.consolidado ? "" : mod.empresa, meses), baseE = mod.consolidado ? null : (base.get(mod.empresa) || new Set());
    h += '<tr class="orc-sec"><th colspan="' + (meses.length + 2) + '">CONCILIAÇÃO</th></tr><tr class="orc-res"><th>% conciliado no mês' + (baseE ? " (✓ = base da previsão)" : "") + "</th>" + meses.map((m) => '<td class="num' + (cobM[m] !== null && cobM[m] < (Number(opc.minConc) || 0) ? " neg" : "") + '">' + (cobM[m] === null ? "—" : String(cobM[m]).replace(".", ",") + "%" + (baseE && baseE.has(m) ? " ✓" : "")) + "</td>").join("") + "<td></td></tr>";
    h += "</tbody></table>";
    el.innerHTML = '<div class="table-wrap orc-wrap">' + h + '</div><p class="note">Realizado = movimentos do banco conciliados, classificados pelo documento ligado (saída, recibo, salários do RH, VD/TPA), mais os encargos bancários (justificados pela natureza). O que não está conciliado não entra.' + (mod.consolidado ? " No consolidado, pagamentos e recebimentos entre empresas do Grupo não contam." : "") + '</p><p class="note">Clique numa rubrica para ver as linhas e numa linha para ver o histórico, o método de previsão e ajustar. Células a azul: previsão/orçamento; normais: realizado (com % do orçamento quando difere mais de 10%). Saldo inicial: liquidez actual das contas' + (mod.consolidado ? " do Grupo" : " da empresa") + " (Gestão Financeira).</p>";
    el.querySelectorAll("[data-orc-rubrica]").forEach((tr) => tr.addEventListener("click", () => { const k = tr.dataset.orcRubrica; abertas.has(k) ? abertas.delete(k) : abertas.add(k); desenhar(); }));
    el.querySelectorAll("[data-orc-linha]").forEach((tr) => tr.addEventListener("click", () => abrirLinha(tr.dataset.orcLinha)));
    if (linhaAberta) abrirLinha(linhaAberta, true);
  }

  // ---------- Detalhe e ajuste de uma linha ----------
  function grafico(l, meses, corte) {
    const pts = [...l.historico.slice(-12).map(([m, v]) => ({m, v, tipo: "real"})), ...meses.filter((m) => m > corte).map((m) => ({m, v: l.valores[m].orcamento ?? 0, tipo: "prev"}))];
    const W = 500, H = 140, max = Math.max(1, ...pts.map((p) => p.v)), bw = Math.max(4, Math.floor((W - 20) / pts.length) - 3);
    return '<svg viewBox="0 0 ' + W + " " + H + '" class="orc-graf" role="img" aria-label="Histórico e previsão">' + pts.map((p, i) => { const h = Math.round((p.v / max) * (H - 30)), x = 10 + i * (bw + 3); return '<rect x="' + x + '" y="' + (H - 18 - h) + '" width="' + bw + '" height="' + Math.max(0, h) + '" rx="2" class="' + p.tipo + '"><title>' + esc(nomeMes(p.m) + ": " + mt(p.v) + (p.tipo === "prev" ? " (previsão)" : "")) + "</title></rect>" + (i % 3 === 0 ? '<text x="' + (x + bw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">' + MES3[Number(p.m.slice(5)) - 1] + "</text>" : ""); }).join("") + "</svg>";
  }
  function abrirLinha(id, silencioso) {
    const mod = modeloActual(), l = mod?.linhas.find((x) => x.id === id), el = $("orc-ficha"); if (!l || !el) return;
    linhaAberta = id;
    const futuros = mod.meses.filter((m) => m > mod.corte), aj = l.ajuste || {};
    const editavel = !mod.consolidado && futuros.length && !l.aprovado && Number(mod.ano) > new Date().getFullYear();
    el.innerHTML = '<div class="inv-topo"><h3>' + esc(l.linha) + '</h3><button type="button" class="text-btn" id="orc-ficha-fechar" aria-label="Fechar">✕</button></div>'
      + '<p class="note">' + esc(l.empresa + " · " + (O.SECCOES.find((s) => s.id === l.seccao)?.nome || l.seccao) + " · " + l.rubrica) + "</p>"
      + '<p><span class="orc-metodo m-' + esc(String(l.metodo).replace(/\W/g, "")) + '">' + esc(l.metodo) + "</span> " + esc(l.explicacao) + "</p>"
      + (l.metodo === "manual" && l.metodoSugerido ? '<p class="note">Sugestão do sistema: ' + esc(l.metodoSugerido) + ".</p>" : "")
      + grafico(l, mod.meses, mod.corte)
      + (l.contrapartes?.length ? '<h4>Principais ' + (l.seccao === "REC" ? "clientes" : "fornecedores / descritivos") + '</h4><ul class="inv-hist">' + l.contrapartes.map((c) => "<li>" + esc(c.nome) + " · " + esc(mt(c.valor)) + "</li>").join("") + "</ul>" : "")
      + (l.porEmpresa ? '<p class="note">Empresas: ' + esc([...new Set(l.porEmpresa)].join(", ")) + ".</p>" : "")
      + (editavel ? '<h4>Ajustar o orçamento desta linha</h4><div class="orc-aj"><label><input type="radio" name="orc-aj-modo" value="" ' + (!l.ajuste ? "checked" : "") + '> Usar a sugestão</label><label><input type="radio" name="orc-aj-modo" value="pct" ' + (aj.pct !== undefined && !aj.meses ? "checked" : "") + '> Sugestão ± <input type="number" id="orc-aj-pct" step="1" value="' + esc(aj.pct ?? 0) + '" style="width:70px">%</label><label><input type="radio" name="orc-aj-modo" value="meses" ' + (aj.meses ? "checked" : "") + '> Valores por mês</label>'
        + '<div class="orc-aj-meses">' + futuros.map((m) => '<label>' + MES3[Number(m.slice(5)) - 1] + " " + m.slice(2, 4) + '<input type="number" step="0.01" data-orc-mes="' + m + '" value="' + esc(l.valores[m].orcamento ?? 0) + '"></label>').join("") + '</div><button type="button" class="text-btn" id="orc-aj-igual">Mesmo valor em todos os meses</button>'
        + '<label class="orc-aj-motivo">Motivo<input type="text" id="orc-aj-motivo" value="' + esc(aj.motivo || "") + '" placeholder="Ex.: contrato novo, aumento de renda, fim do empréstimo"></label><button type="button" class="btn btn-primary" id="orc-aj-aplicar">Aplicar ajuste</button></div>'
        : '<p class="note">' + (mod.consolidado ? "No consolidado não se ajusta: escolha a empresa." : l.aprovado ? "Orçamento aprovado: reabra-o para ajustar." : "Sem meses por orçamentar neste ano.") + "</p>");
    el.hidden = false; if (!silencioso) el.focus();
    $("orc-ficha-fechar").onclick = () => { el.hidden = true; linhaAberta = null; };
    if (!editavel) return;
    $("orc-aj-igual").onclick = () => { const ins = el.querySelectorAll("[data-orc-mes]"), v = ins[0]?.value; ins.forEach((i) => (i.value = v)); el.querySelector('[name="orc-aj-modo"][value="meses"]').checked = true; };
    el.querySelectorAll("[data-orc-mes]").forEach((i) => i.addEventListener("input", () => (el.querySelector('[name="orc-aj-modo"][value="meses"]').checked = true)));
    $("orc-aj-pct").addEventListener("input", () => (el.querySelector('[name="orc-aj-modo"][value="pct"]').checked = true));
    $("orc-aj-aplicar").onclick = () => {
      const modo = el.querySelector('[name="orc-aj-modo"]:checked')?.value || "", motivo = $("orc-aj-motivo").value.trim(), k = chavePend(l.empresa);
      const mapa = pendentes.get(k) || new Map(); pendentes.set(k, mapa);
      if (!modo) mapa.set(l.id, null);
      else {
        if (motivo.length < 3) { $("orc-aj-motivo").focus(); $("orc-aj-motivo").placeholder = "Indique o motivo do ajuste"; return; }
        mapa.set(l.id, modo === "pct" ? {pct: Number($("orc-aj-pct").value) || 0, motivo} : {meses: Object.fromEntries([...el.querySelectorAll("[data-orc-mes]")].map((i) => [i.dataset.orcMes, Number(i.value) || 0])), motivo});
      }
      desenhar();
    };
  }

  // ---------- Gravar / aprovar ----------
  async function gravar(estado) {
    const mod = modeloActual(); if (!mod || mod.consolidado) return;
    const st = $("orc-status"), est = mod.estado;
    let motivo = "";
    if (est?.estado === "Aprovado") { motivo = (window.prompt("O orçamento " + mod.ano + " da " + mod.empresa + " está aprovado. Motivo para o reabrir e gravar (fica registado):", "") || "").trim(); if (motivo.length < 5) { st.textContent = "Gravação cancelada: indique o motivo."; return; } }
    if (estado === "Aprovado" && !confirm("Aprovar o orçamento " + mod.ano + " da " + mod.empresa + "?\n\nDepois de aprovado fica congelado: só se altera reabrindo, com motivo.")) return;
    // Pendentes «null» (voltar à sugestão) tiram o método manual
    const pend = pendentes.get(chavePend(mod.empresa)) || new Map();
    for (const l of mod.linhas) if (pend.has(l.id) && pend.get(l.id) === null) { l.metodo = l.metodoSugerido || l.metodo; l.ajuste = null; }
    const linhas = O.linhasParaGravar(mod, {estado}).filter((x) => x.Mes > mod.corte || mod.ano > Number(mod.corte.slice(0, 4)));
    st.textContent = "A gravar " + linhas.length + " valores…";
    for (const b of [$("orc-gravar"), $("orc-aprovar")]) b.disabled = true;
    try {
      await ctx().escrever({operacao: "base.orcamento", id_pedido: crypto.randomUUID(), empresa: mod.empresa, ano: mod.ano, estado, linhas, reabrir: est?.estado === "Aprovado", motivo});
      pendentes.delete(chavePend(mod.empresa));
      st.textContent = "Orçamento " + mod.ano + " da " + mod.empresa + " gravado (" + estado + "). A actualizar…";
      cache = null; try { await ctx().recarregarBase(); } catch { /* a página volta a ler ao actualizar */ }
      st.textContent = "Orçamento " + mod.ano + " da " + mod.empresa + " gravado (" + estado + ").";
    } catch (e) { st.textContent = "Não foi possível gravar: " + e.message; }
    desenhar();
  }

  // ---------- Exportar no formato do modelo ----------
  async function exportar() {
    const mod = modeloActual(); if (!mod) return;
    const st = $("orc-status"); st.textContent = "A preparar o Excel…";
    let XLSX; try { XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs"); } catch { st.textContent = "Não foi possível carregar o gerador de Excel (sem acesso a cdn.sheetjs.com)."; return; }
    const meses = mod.meses, t = O.totais(mod, "auto"), nomeE = mod.consolidado ? "GRUPO" : mod.empresa.toUpperCase();
    const MES_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const cab1 = ["", ""], cab3 = ["", ""];
    meses.forEach((m) => { const n = MES_EN[Number(m.slice(5)) - 1]; cab1.push(n, n, n); cab3.push("Realizado", "Orçamento", "Progresso"); });
    cab1.push("Geral", "Geral", "Geral"); cab3.push("Realizado", "Orçamento", "Progresso");
    const linhaVals = (vals) => { const out = []; let rT = 0, oT = 0; meses.forEach((m) => { const v = vals[m] || {}; const q = (x) => (x === null ? null : Math.round(x * 100) / 100), r = q(v.real ?? null), o = q(v.orcamento ?? null); out.push(r, o, r !== null && o ? Math.round((r / o) * 1000) / 1000 : null); rT += r || 0; oT += o || 0; }); out.push(Math.round(rT * 100) / 100, Math.round(oT * 100) / 100, oT ? Math.round((rT / oT) * 1000) / 1000 : null); return out; };
    const resumo = [[nomeE + " ORÇAMENTO " + mod.ano], []];
    for (const s of O.SECCOES) {
      const ls = mod.linhas.filter((l) => l.seccao === s.id);
      resumo.push(["", s.nome, ...cab1.slice(2)], ["", "", ...cab3.slice(2)]);
      const rubricas = [...new Set([...s.rubricas, ...ls.map((l) => l.rubrica)])];
      for (const rb of rubricas) resumo.push(["", rb, ...linhaVals(somaLinhas(ls.filter((l) => l.rubrica === rb), meses))]);
      resumo.push(["", s.total, ...linhaVals(somaLinhas(ls, meses))]);
      for (const r of O.RESULTADOS.filter((x) => x.depoisDe === s.id)) { const v = {}; meses.forEach((m) => { v[m] = {real: m <= mod.corte ? t.resultados[r.id][m] : null, orcamento: m > mod.corte ? t.resultados[r.id][m] : null}; }); resumo.push(["", r.nome, ...linhaVals(v)]); }
      resumo.push([]);
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(resumo); ws["!cols"] = [{wch: 2}, {wch: 44}, ...Array(meses.length * 3 + 3).fill({wch: 13})];
    XLSX.utils.book_append_sheet(wb, ws, (nomeE + " ORÇAMENTO " + mod.ano).slice(0, 31));
    for (const s of O.SECCOES) {
      const ls = mod.linhas.filter((l) => l.seccao === s.id); if (!ls.length) continue;
      const cabD = ["Rubrica", "Descrição"], sub = ["", ""];
      meses.forEach((m) => { const n = MES_EN[Number(m.slice(5)) - 1]; cabD.push(n, n); sub.push("Realizado", "Orçamento"); }); cabD.push("Geral", "Geral", "Método", "Motivo do ajuste"); sub.push("Realizado", "Orçamento", "", "");
      const rows = [["ORÇAMENTO"], [], cabD, sub, ...ls.map((l) => { let rT = 0, oT = 0; const v = []; meses.forEach((m) => { const x = l.valores[m]; v.push(x.real ?? null, x.orcamento ?? null); rT += x.real || 0; oT += x.orcamento || 0; }); return [l.rubrica, l.linha, ...v, rT, oT, l.metodo, l.ajuste?.motivo || ""]; })];
      const w2 = XLSX.utils.aoa_to_sheet(rows); w2["!cols"] = [{wch: 34}, {wch: 40}, ...Array(meses.length * 2 + 2).fill({wch: 13}), {wch: 12}, {wch: 30}];
      XLSX.utils.book_append_sheet(wb, w2, s.nome.replace(/[\\/?*[\]:]/g, "").slice(0, 31));
    }
    XLSX.writeFile(wb, (nomeE + " ORÇAMENTO " + mod.ano + ".xlsx").replace(/\s+/g, " "));
    st.textContent = "Excel exportado.";
  }

  // ---------- Ligações ----------
  $("orc-empresa").addEventListener("change", (e) => { opc.empresa = e.target.value; guardarOpc(); linhaAberta = null; $("orc-ficha").hidden = true; desenhar(); });
  $("orc-ano").addEventListener("change", (e) => { opc.ano = Number(e.target.value); guardarOpc(); linhaAberta = null; $("orc-ficha").hidden = true; desenhar(); });
  $("orc-crescimento").addEventListener("change", (e) => { opc.crescimento = Number(e.target.value) || 0; guardarOpc(); desenhar(); });
  $("orc-minconc").addEventListener("change", (e) => { opc.minConc = Math.max(0, Math.min(100, Number(e.target.value) || 0)); guardarOpc(); desenhar(); });
  $("orc-gravar").addEventListener("click", () => gravar(modeloActual()?.estado?.estado === "Aprovado" ? "Aprovado" : "Rascunho"));
  $("orc-aprovar").addEventListener("click", () => gravar("Aprovado"));
  $("orc-exportar").addEventListener("click", exportar);
  $("orc-abrir-tudo").addEventListener("click", () => { const mod = modeloActual(); if (!mod) return; const todas = new Set(mod.linhas.map((l) => l.seccao + "|" + l.rubrica)); abertas = abertas.size >= todas.size ? new Set() : todas; desenhar(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("orc-ficha").hidden) { $("orc-ficha").hidden = true; linhaAberta = null; } });
  document.addEventListener("tes:contexto", () => { cache = null; if (document.getElementById("orcamento")?.classList.contains("active")) desenhar(); });
  document.querySelectorAll('[data-view="orcamento"]').forEach((b) => b.addEventListener("click", () => setTimeout(desenhar, 0)));
  window.TES_ORCAMENTO_UI = Object.freeze({desenhar});
})();
