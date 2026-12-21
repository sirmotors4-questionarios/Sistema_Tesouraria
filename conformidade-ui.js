/* Conformidade — interface. Avalia as regras (conformidade-core.js) sobre a base carregada pelo app.js, mostra o caminho
 * certo e as fugas, as inconformidades por domínio com impacto, a tendência mensal e a investigação de uma despesa de
 * ponta a ponta. Coloca também um aviso de conformidade no topo de cada módulo (Despesas, Despachos, Pagamentos,
 * Bancos e Conciliação), com ligação para aqui. */
(() => {
  "use strict";
  const K = window.TES_CONFORMIDADE, $ = (id) => document.getElementById(id);
  if (!K || !$("cf-conteudo")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], contas: () => []};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const fmt0 = new Intl.NumberFormat("pt-MZ", {maximumFractionDigits: 0}), fmt2 = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (v) => fmt2.format(Number(v) || 0) + " MT";
  const compacto = (v) => { const a = Math.abs(v); return a >= 1e6 ? fmt2.format(a / 1e6).replace(/,?0+$/, "") + " M" : a >= 1e3 ? fmt0.format(a / 1e3) + " mil" : fmt0.format(a); };
  const dataPt = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
  const hoje = () => new Date().toLocaleDateString("en-CA");
  const NIVEL = {critico: ["⛔", "Crítico"], atencao: ["⚠", "Atenção"], info: ["ℹ", "Informação"]};
  const PERIODOS = {tudo: "Desde o início", ano: "Este ano", semestre: "Últimos 6 meses", trimestre: "Últimos 3 meses", mes: "Este mês"};
  const st = {rg: "", rgSel: new Map(), rgDatas: {}, rgAut: "", rgOcupado: false, periodo: "tudo", dominio: "", aberta: "", busca: "", rasto: "", cache: null, chaveCache: ""};

  function periodo() {
    const h = hoje(), a = Number(h.slice(0, 4)), m = Number(h.slice(5, 7));
    const ini = (n) => { let y = a, mm = m - n + 1; while (mm < 1) { mm += 12; y--; } return y + "-" + String(mm).padStart(2, "0") + "-01"; };
    return {tudo: {de: "", ate: h}, ano: {de: a + "-01-01", ate: h}, semestre: {de: ini(6), ate: h}, trimestre: {de: ini(3), ate: h}, mes: {de: ini(1), ate: h}}[st.periodo];
  }
  function emprestimosEstado(c) {
    const EM = window.TES_EMPRESTIMOS; if (!EM) return [];
    try { return EM.estado({emprestimos: c.tabela("tbl_Emprestimos"), parcelas: c.tabela("tbl_EmprestimoParcelas").map((p) => ({...p, Data_Vencimento: EM.iso(p.Data_Vencimento)})), pagamentos: c.tabela("tbl_EmprestimoPagamentos").map((g) => ({...g, Data: EM.iso(g.Data)})), hoje: hoje()}); }
    catch (e) { console.warn("Conformidade: empréstimos", e); return []; }
  }
  function base() {
    const c = ctx(), C = window.TES_CONCILIACAO, D = window.TES_DESPACHOS, p = periodo();
    const classificar = C ? (m) => (C.encargoBancario?.(m) ? "encargo" : C.fechoTPA?.(m) ? "fecho" : null) : () => null;
    return {registos: c.registos(), pagamentos: c.tabela("tblPagamentos"), movimentos: c.tabela("tbl_MovimentosBancarios"), conciliacao: c.tabela("tbl_ConciliacaoBancaria"),
      contas: c.contas(), despachos: D ? D.despachosDaBase(c.tabela("tbl_Despachos"), c.tabela("tbl_DespachoLinhas")) : [], saldosMapa: c.tabela("tbl_SaldosMapa"),
      mapa: c.tabela("tbl_MapaDespachos"), fundosCiclos: c.tabela("tbl_FundosCiclos"), emprestimos: emprestimosEstado(c), ehDebitoCredito: window.TES_EMPRESTIMOS?.ehDebitoDeCredito || null, hoje: hoje(), de: p.de, ate: p.ate, classificar};
  }
  // Avaliação partilhada (módulo e avisos), recalculada quando a base ou o período mudam
  function resultado() {
    const c = ctx(), k = [st.periodo, c.registos().length, c.tabela("tblPagamentos").length, c.tabela("tbl_MovimentosBancarios").length, c.tabela("tbl_ConciliacaoBancaria").length, c.tabela("tbl_DespachoLinhas").length, c.tabela("tbl_EmprestimoPagamentos").length, c.tabela("tbl_EmprestimoParcelas").length].join("|");
    if (st.cache && st.chaveCache === k) return st.cache;
    const b = base(), r = K.avaliar(b);
    st.cache = {b, r, f: K.fluxo(b, r)}; st.chaveCache = k;
    return st.cache;
  }

  // ---------- Render do módulo ----------
  function render() {
    if (!$("conformidade")?.classList.contains("active")) return;
    if (!ctx().registos().length) return;
    let x;
    try { x = resultado(); } catch (e) { $("cf-conteudo").innerHTML = `<div class="dsp-vazio"><strong>Não foi possível avaliar.</strong><p>${esc(e.message)}</p></div>`; return; }
    $("cf-barra").innerHTML = `<div class="gf-seg" role="group" aria-label="Período">${Object.entries(PERIODOS).map(([k, n]) => `<button type="button" data-cf-periodo="${k}" class="${st.periodo === k ? "on" : ""}" aria-pressed="${st.periodo === k}">${esc(n)}</button>`).join("")}</div>`;
    $("cf-conteudo").innerHTML = [topo(x), caminho(x), regularizarHtml(x), dominios(x), regras(x), `<div class="gf-grelha">`, tendencia(x), investigacao(x), `</div>`].join("");
  }
  function topo(x) {
    const r = x.r, cor = r.indice >= 90 ? "#16a34a" : r.indice >= 75 ? "#f2a600" : "#dc3c3d";
    const crit = r.regras.filter((g) => g.gravidade === "critico" && g.n).sort((a, b) => b.impacto - a.impacto).slice(0, 3);
    return `<section class="cf-topo"><div class="cf-indice" style="--p:${r.indice};--c:${cor}" role="img" aria-label="Índice de conformidade ${r.indice}%"><div><strong>${r.indice}%</strong><small>Índice de conformidade</small></div></div>
      <div class="cf-topo-txt"><div class="cf-topo-kpis"><div><small>Ocorrências críticas</small><strong class="${r.criticos ? "neg" : ""}">${r.criticos}</strong></div><div><small>Valor afectado</small><strong>${esc(compacto(r.impacto))} MT</strong></div><div><small>Avaliado desde</small><strong>${esc(dataPt(periodo().de || r.inicio))}</strong></div></div>
      ${crit.length ? `<p class="cf-prioridade"><b>Prioridade:</b> ${crit.map((g) => `<button type="button" class="cf-link" data-cf-regra="${g.id}">${esc(g.titulo)} (${g.n} · ${esc(compacto(g.impacto))} MT)</button>`).join(" · ")}</p>` : `<p class="cf-prioridade ok">✓ Sem ocorrências críticas no período.</p>`}
      <p class="note">O índice pesa as ocorrências pela gravidade (crítico ×3, atenção ×2, informação ×1) sobre os registos avaliados em cada domínio. «Valor afectado» soma o valor de cada ocorrência — o mesmo pagamento pode aparecer em mais de uma regra.</p></div></section>`;
  }
  function caminho(x) {
    const e = x.f.etapas;
    return `<section class="cf-caminho"><header><h3>O caminho certo</h3><span>Requisições do período e até onde chegaram</span></header><ol>${e.map((p, i) => {
      const ant = e[i - 1], perde = ant ? ant.n - p.n : 0, perdeV = ant ? ant.valor - p.valor : 0, pctE = e[0].n ? Math.round((p.n / e[0].n) * 100) : 0;
      return `${i ? `<li class="cf-fuga" title="${esc(p.fuga || "")}"><span>${perde > 0 ? "−" + perde : "✓"}</span><small>${perde > 0 ? esc(compacto(perdeV)) + " MT<br>" + esc(p.fuga || "") : "sem perdas"}</small></li>` : ""}
        <li class="cf-etapa"><b>${i + 1}</b><strong>${esc(p.nome)}</strong><span>${p.n} · ${esc(compacto(p.valor))} MT</span><i style="width:${pctE}%"></i><small>${pctE}%</small></li>`;
    }).join("")}</ol>${x.f.saltos.pagoSemDespacho ? `<p class="cf-salto">⛔ ${x.f.saltos.pagoSemDespacho} despesa(s) pagas <b>sem despacho</b> (${esc(mt(x.f.saltos.valorPagoSemDespacho))}) — saltaram a aprovação. <button type="button" class="cf-link" data-cf-regra="D1">Ver</button></p>` : ""}</section>`;
  }
  // ---------- Regularizar ----------
  function regularizarHtml(x) {
    const gs = K.regularizacoes(x.b, x.r).filter((g) => g.itens.length);
    if (!gs.length) return `<section class="cf-reg ok"><strong>✓ Nada a regularizar</strong> — todos os registos seguem o ciclo.</section>`;
    const gravavel = ctx().ligado() && ctx().escritaDisponivel?.();
    return `<section class="cf-reg"><header><div><h3>Regularizar</h3><p>Registos fora do ciclo que o sistema corrige por si, um tipo de cada vez. Cada correcção é validada no Office Script contra o estado actual e fica anotada.</p></div>${gravavel ? "" : `<span class="dsp-pendente">Ligue a base com o endpoint da base mãe para gravar.</span>`}</header>
      ${gs.map((g) => {
        const aberto = st.rg === g.id, sel = st.rgSel.get(g.id) || new Set(g.itens.filter((i) => !i.bloqueada).map((i) => i.id));
        if (!st.rgSel.has(g.id)) st.rgSel.set(g.id, sel);
        const nSel = g.itens.filter((i) => sel.has(i.id) && !i.bloqueada).length;
        return `<article class="cf-reg-g ${aberto ? "aberta" : ""}"><button type="button" class="cf-reg-cab" data-rg-abrir="${g.id}" aria-expanded="${aberto}"><strong>${esc(g.titulo)}</strong><span>${g.itens.length} · ${esc(compacto(g.valor))} MT</span><span class="gf-btn">${aberto ? "Fechar" : "Rever e corrigir"}</span></button>
          ${aberto ? `<div class="cf-reg-corpo"><p class="note">${esc(g.explicacao)}</p>
            ${g.pedeAutorizacao ? `<label class="dsp-inline">Autorizado por <input id="rg-aut" value="${esc(st.rgAut)}" placeholder="Nome e cargo de quem autorizou"></label>` : ""}
            <div class="table-wrap"><table class="pg-tabela cf-tab"><thead><tr><th><input type="checkbox" data-rg-todos="${g.id}" ${nSel === g.itens.filter((i) => !i.bloqueada).length ? "checked" : ""} aria-label="Todas"></th><th>Referência</th><th>Fornecedor</th><th>Detalhe</th>${g.pedeData ? `<th>${esc(g.pedeData)}</th>` : ""}<th class="num">Valor</th><th></th></tr></thead><tbody>
            ${g.itens.map((i) => `<tr class="${i.bloqueada ? "bloq" : ""}"><td>${i.bloqueada ? "—" : `<input type="checkbox" data-rg-sel="${g.id}|${esc(i.id)}" ${sel.has(i.id) ? "checked" : ""}>`}</td><td><strong>${esc(i.ref)}</strong>${i.nr ? `<br><small>Nr ${esc(i.nr)}</small>` : ""}</td><td>${esc(i.descricao)}<br><small>${esc(i.empresa)}</small></td>
              <td>${esc(i.detalhe || (i.bloqueada ? "" : ""))}${i.bloqueada ? `<br><small class="neg">Complete no Excel (linha Nr ${esc(i.nr || "?")})</small>` : ""}</td>
              ${g.pedeData ? `<td><input type="date" data-rg-data="${esc(i.id)}" value="${esc(st.rgDatas[i.id] || i.dataSugerida || "")}"></td>` : ""}<td class="num">${esc(mt(i.valor))}</td>
              <td>${ctx().registos().some((r) => String(r.idDocumento) === i.id) ? `<button type="button" class="gf-btn" data-cf-rastrear="${esc(i.id)}">Investigar</button>` : ""}</td></tr>`).join("")}</tbody></table></div>
            <div class="gf-links"><button type="button" class="btn btn-primary" data-rg-exec="${g.id}" ${!gravavel || !nSel || st.rgOcupado ? "disabled" : ""}>${st.rgOcupado ? "A gravar…" : "Regularizar " + nSel + " seleccionada(s)"}</button></div></div>` : ""}</article>`;
      }).join("")}</section>`;
  }
  async function executarRegularizacao(gid) {
    const x = resultado(), g = K.regularizacoes(x.b, x.r).find((y) => y.id === gid);
    if (!g || st.rgOcupado) return;
    const sel = st.rgSel.get(gid) || new Set(), itens = g.itens.filter((i) => sel.has(i.id) && !i.bloqueada);
    if (!itens.length) return;
    if (g.pedeAutorizacao && !st.rgAut.trim()) { alert("Indique quem autorizou os pagamentos."); return; }
    if (g.pedeData && itens.some((i) => !(st.rgDatas[i.id] || i.dataSugerida))) { alert("Indique a data em todas as seleccionadas."); return; }
    if (!confirm(g.titulo + "\n\nRegularizar " + itens.length + " despesa(s)? A alteração fica anotada e é validada contra o estado actual.")) return;
    st.rgOcupado = true; render();
    try {
      const nome = (() => { try { return JSON.parse(localStorage.getItem("sir.tesouraria.despachos.aprovador.v1") || '""'); } catch { return ""; } })();
      let pedido;
      if (g.operacao === "base.registar_saida") pedido = {operacao: "base.registar_saida", saidas: itens.map((i) => ({ID_Despesa: i.id, Data_Saida: st.rgDatas[i.id] || i.dataSugerida}))};
      else pedido = {operacao: "base.regularizar", accao: g.accao, autorizado_por: st.rgAut.trim(), itens: itens.map((i) => ({ID_Despesa: i.id, Data_Despacho: st.rgDatas[i.id] || i.dataSugerida || "", Campo: i.campo, De: i.de, Para: i.para}))};
      const r = await ctx().escrever({...pedido, id_pedido: crypto.randomUUID(), utilizador: nome});
      await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]);
      st.rgSel.delete(gid); st.cache = null;
      alert(r?.mensagem || "Regularizado.");
    } catch (e) { alert("Não gravado: " + e.message); }
    finally { st.rgOcupado = false; render(); avisos(); }
  }

  function dominios(x) {
    return `<div class="cf-dominios">${x.r.dominios.map((d) => `<button type="button" class="cf-dom ${st.dominio === d.id ? "on" : ""}" data-cf-dominio="${d.id}" aria-pressed="${st.dominio === d.id}">
      <span class="cf-dom-nome">${esc(d.nome)}</span><strong class="${d.indice < 75 ? "neg" : d.indice < 90 ? "med" : "bom"}">${d.indice}%</strong>
      <span>${d.ocorrencias} ocorrência(s)${d.criticos ? ` · <b class="neg">${d.criticos} crítica(s)</b>` : ""}</span><span>${esc(compacto(d.impacto))} MT afectados</span><i style="width:${d.indice}%"></i></button>`).join("")}</div>`;
  }
  function regras(x) {
    const lista = x.r.regras.filter((g) => (!st.dominio || g.dominio === st.dominio) && (g.n || st.dominio)).sort((a, b) => K.GRAV[b.gravidade] - K.GRAV[a.gravidade] || b.impacto - a.impacto);
    const dom = Object.fromEntries(K.DOMINIOS.map((d) => [d.id, d]));
    return `<section class="cf-regras"><header><h3>${st.dominio ? esc(dom[st.dominio].nome) : "Inconformidades"}</h3><span>${st.dominio ? `<button type="button" class="cf-link" data-cf-dominio="">Todos os domínios</button>` : "por gravidade e valor afectado · clique num domínio para filtrar"}</span></header>
      ${lista.length ? lista.map((g) => {
        const aberta = st.aberta === g.id, pctOk = g.avaliados ? Math.round((1 - g.n / g.avaliados) * 100) : 100;
        return `<article class="cf-regra ${g.gravidade} ${aberta ? "aberta" : ""}" id="cf-r-${g.id}">
          <button type="button" class="cf-regra-cab" data-cf-regra="${g.id}" aria-expanded="${aberta}">
            <span class="cf-nivel">${NIVEL[g.gravidade][0]} ${NIVEL[g.gravidade][1]}</span><span class="cf-regra-tit"><strong>${esc(g.titulo)}</strong><small>${esc(dom[g.dominio].nome)} · ${g.id}</small></span>
            <span class="cf-num">${g.n ? g.n : "✓"}<small>de ${g.avaliados}</small></span><span class="cf-num">${esc(compacto(g.impacto))}<small>MT afectados</small></span><span class="cf-pct"><i style="width:${pctOk}%"></i><small>${pctOk}% conforme</small></span></button>
          ${aberta ? detalheRegra(g, dom) : ""}</article>`;
      }).join("") : `<p class="cf-ok">✓ Sem inconformidades neste período.</p>`}</section>`;
  }
  function detalheRegra(g, dom) {
    const os = g.ocorrencias.slice(0, 200);
    return `<div class="cf-regra-corpo"><div class="cf-porque"><div><b>Porque importa</b><p>${esc(g.porque)}</p></div><div><b>O caminho certo</b><p>${esc(g.caminho)}</p></div></div>
      ${os.length ? `<div class="table-wrap"><table class="pg-tabela cf-tab"><thead><tr><th>Referência</th><th>Descrição</th><th>Detalhe</th><th>Data</th><th class="num">Valor</th><th></th></tr></thead><tbody>${os.map((o) => `<tr>
        <td><strong>${esc(o.ref)}</strong>${o.conta ? `<br><small>${esc(o.conta)}</small>` : o.empresa ? `<br><small>${esc(o.empresa)}</small>` : ""}</td><td>${esc(o.descricao)}</td><td>${esc(o.detalhe || "")}</td><td>${esc(dataPt(o.data))}</td><td class="num">${esc(mt(o.valor))}</td>
        <td class="cf-acc">${ctx().registos().some((r) => String(r.idDocumento) === o.id) ? `<button type="button" class="gf-btn" data-cf-rastrear="${esc(o.id)}">Investigar</button>` : ""}<button type="button" class="gf-btn" data-cf-ir="${esc(o.destino || dom[g.dominio].ecra)}">Corrigir →</button></td></tr>`).join("")}</tbody></table></div>${g.n > 200 ? `<p class="note">A mostrar 200 de ${g.n}. Exporte o CSV para a lista completa.</p>` : ""}` : ""}</div>`;
  }
  function tendencia(x) {
    const h = hoje(), meses = [];
    for (let k = 11; k >= 0; k--) { let y = Number(h.slice(0, 4)), m = Number(h.slice(5, 7)) - k; while (m < 1) { m += 12; y--; } meses.push(y + "-" + String(m).padStart(2, "0")); }
    // A tendência usa todas as regras (sem filtro de período) para comparar meses
    const total = st.periodo === "tudo" ? x : {r: K.avaliar({...x.b, de: "", ate: h})};
    const t = K.tendencia(x.b.registos, total.r, meses).filter((m) => m.n);
    const W = 640, H = 200, L = 40, B = 26, larg = (W - L - 10) / Math.max(1, t.length);
    const y = (v) => 10 + (H - 10 - B) * (1 - v / 100);
    const svg = `<svg class="gf-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Conformidade mensal">${[0, 50, 75, 90, 100].map((v) => `<line class="gf-grid" x1="${L}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}"/><text class="gf-eixo" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join("")}
      ${t.map((m, i) => { const x0 = L + larg * i + larg * 0.2, w = larg * 0.6, cor = m.pct >= 90 ? "#16a34a" : m.pct >= 75 ? "#f2a600" : "#dc3c3d";
        return `<g class="gf-col" data-tip="${esc(m.mes.slice(5) + "/" + m.mes.slice(0, 4) + "\n" + m.pct + "% conformes (" + m.conformes + " de " + m.n + ")\nNão conforme: " + mt(m.valorNaoConforme))}"><rect class="gf-hit" x="${L + larg * i}" y="10" width="${larg}" height="${H - 10 - B}"/><rect x="${x0}" y="${y(m.pct)}" width="${w}" height="${y(0) - y(m.pct)}" rx="3" fill="${cor}"/><text class="gf-eixo" x="${x0 + w / 2}" y="${H - 8}" text-anchor="middle">${["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"][Number(m.mes.slice(5)) - 1]}</text><text class="gf-eixo cf-val" x="${x0 + w / 2}" y="${y(m.pct) - 4}" text-anchor="middle">${m.pct}%</text></g>`; }).join("")}</svg>`;
    return `<section class="gf-card c5" id="cf-tendencia"><header><div><h3>Evolução da conformidade</h3><p>% das requisições de cada mês sem ocorrências críticas ou de atenção (todas as regras).</p></div></header>${svg}</section>`;
  }
  function investigacao(x) {
    const res = st.busca ? K.pesquisar(st.busca, x.b.registos) : [];
    const r = st.rasto ? K.rastrear(st.rasto, x.b, x.r) : null;
    return `<section class="gf-card c7" id="cf-investigar"><header><div><h3>Investigação retrocedida</h3><p>Procure uma despesa (fornecedor, requisição, nº de despacho, nº do cheque ou valor) e veja o percurso completo e as inconformidades.</p></div></header>
      <input type="search" id="cf-busca" class="cf-busca" placeholder="Ex.: CABO MOZ, DES-2026-0479, 112756, 552500" value="${esc(st.busca)}">
      ${res.length && !r ? `<div class="cf-resultados">${res.map((d) => { const o = x.r.porDespesa.get(String(d.idDocumento)) || []; return `<button type="button" data-cf-rastrear="${esc(d.idDocumento)}"><span><strong>${esc(d.fornecedor || "(sem fornecedor)")}</strong><small>${esc([d.requisicao && "Req. " + d.requisicao, d.despacho, dataPt(String(d.data || "").slice(0, 10))].filter(Boolean).join(" · "))}</small></span><span>${esc(mt(d.valor))}</span><span class="${o.length ? "neg" : "bom"}">${o.length ? "⚑ " + o.length : "✓"}</span></button>`; }).join("")}</div>` : st.busca && !r ? `<p class="note">Sem resultados.</p>` : ""}
      ${r ? rasto(r) : ""}</section>`;
  }
  function rasto(r) {
    const d = r.registo;
    return `<div class="cf-rasto"><div class="cf-rasto-cab"><div><strong>${esc(d.fornecedor || "(sem fornecedor)")}</strong><small>${esc([d.requisicao && "Req. " + d.requisicao, d.empresa, d.estado].filter(Boolean).join(" · "))}</small></div><strong>${esc(mt(d.valor))}</strong><button type="button" class="gf-btn" data-cf-fechar>← Resultados</button></div>
      <ol class="cf-passos">${r.passos.map((p) => `<li class="${p.ok ? "ok" : "falta"}"><b>${p.ok ? "✓" : "✕"}</b><div><strong>${esc(p.passo)}</strong><small>${esc(dataPt(p.data))}</small><p>${esc(p.detalhe)}</p></div></li>`).join("")}</ol>
      ${r.ocorrencias.length ? `<h4 class="gf-sub">Inconformidades desta despesa</h4><ul class="cf-occ">${r.ocorrencias.map((o) => `<li class="${o.gravidade}"><span>${NIVEL[o.gravidade][0]}</span><div><strong>${esc(o.titulo)}</strong>${o.detalhe ? `<p>${esc(o.detalhe)}</p>` : ""}<p class="note">${esc(K.REGRA.get(o.regra).caminho)}</p></div></li>`).join("")}</ul>` : `<p class="cf-ok">✓ Sem inconformidades nesta despesa.</p>`}
      ${r.mapa.length ? `<p class="note">Mapa de Despachos: linha ${r.mapa.map((m) => m.Linha).join(", ")} (${esc(r.mapa[0].Situacao)}).</p>` : ""}
      <div class="gf-links">${ctx().abrirDespesa ? `<button type="button" class="gf-btn" data-cf-abrir="${esc(d.id)}">Abrir a despesa</button>` : ""}</div></div>`;
  }

  function exportarCsv() {
    const x = resultado(), enc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const linhas = [["Regra", "Gravidade", "Domínio", "Inconformidade", "Referência", "Descrição", "Detalhe", "Data", "Valor", "Conta/Empresa", "Caminho certo"]];
    for (const g of x.r.regras) for (const o of g.ocorrencias) linhas.push([g.id, g.gravidade, g.dominio, g.titulo, o.ref, o.descricao, o.detalhe || "", o.data, String(o.valor).replace(".", ","), o.conta || o.empresa || "", g.caminho]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + linhas.map((l) => l.map(enc).join(";")).join("\r\n")], {type: "text/csv;charset=utf-8"}));
    a.download = "conformidade-" + hoje() + ".csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Avisos nos outros módulos ----------
  const AVISOS = {despesas: ["lancamentos"], despachos: ["despachos"], pagamentos: ["saidas"], bancos: ["extractos"], conciliacao: ["conciliacao", "extractos"]};
  function avisos() {
    if (!ctx().registos().length) return;
    let x; try { x = resultado(); } catch { return; }
    for (const [vista, doms] of Object.entries(AVISOS)) {
      const sec = $(vista); if (!sec) continue;
      const ds = x.r.dominios.filter((d) => doms.includes(d.id)), n = ds.reduce((s, d) => s + d.ocorrencias, 0), crit = ds.reduce((s, d) => s + d.criticos, 0), imp = ds.reduce((s, d) => s + d.impacto, 0);
      let el = sec.querySelector(":scope > .cf-aviso");
      if (!el) { el = document.createElement("div"); el.className = "cf-aviso"; sec.querySelector(".section-top")?.after(el); }
      el.className = "cf-aviso " + (crit ? "critico" : n ? "atencao" : "ok");
      el.innerHTML = n ? `<span>⚑ <b>Conformidade ${ds.map((d) => esc(d.nome.toLowerCase()) + " " + d.indice + "%").join(" · ")}</b> — ${n} inconformidade(s)${crit ? `, <b>${crit} crítica(s)</b>` : ""}, ${esc(compacto(imp))} MT afectados.</span><button type="button" class="gf-btn" data-cf-ver="${doms[0]}">Ver e corrigir →</button>`
        : `<span>✓ Conformidade ${ds.map((d) => esc(d.nome.toLowerCase())).join(" e ")}: sem inconformidades.</span>`;
    }
  }

  // Dica ao passar o rato (gráfico da tendência)
  const tip = $("cf-tip"), area = $("conformidade");
  area.addEventListener("pointermove", (e) => {
    const alvo = e.target.closest("[data-tip]");
    if (!alvo) { tip.hidden = true; return; }
    tip.replaceChildren(...alvo.getAttribute("data-tip").split("\n").map((l, i) => { const d = document.createElement(i ? "span" : "strong"); d.textContent = l; return d; }));
    tip.hidden = false;
    const r = area.getBoundingClientRect();
    tip.style.left = Math.min(e.clientX - r.left + 14, r.width - tip.offsetWidth - 8) + "px"; tip.style.top = (e.clientY - r.top + 14) + "px";
  });
  area.addEventListener("pointerleave", () => { tip.hidden = true; });

  // ---------- Eventos ----------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cf-periodo],[data-cf-dominio],[data-cf-regra],[data-cf-rastrear],[data-cf-fechar],[data-cf-ir],[data-cf-ver],[data-cf-abrir]");
    if (!b) return;
    if (b.dataset.cfPeriodo) { st.periodo = b.dataset.cfPeriodo; st.cache = null; render(); avisos(); }
    else if (b.hasAttribute("data-cf-dominio")) { st.dominio = b.dataset.cfDominio; st.aberta = ""; render(); }
    else if (b.dataset.cfRegra) { st.aberta = st.aberta === b.dataset.cfRegra ? "" : b.dataset.cfRegra; render(); $("cf-r-" + b.dataset.cfRegra)?.scrollIntoView({block: "nearest", behavior: "smooth"}); }
    else if (b.dataset.cfRastrear) { st.rasto = b.dataset.cfRastrear; if (!$("conformidade").classList.contains("active")) document.querySelector('[data-view="conformidade"]')?.click(); render(); setTimeout(() => $("cf-investigar")?.scrollIntoView({behavior: "smooth", block: "start"}), 50); }
    else if (b.hasAttribute("data-cf-fechar")) { st.rasto = ""; render(); }
    else if (b.dataset.cfIr) document.querySelector(`[data-view="${b.dataset.cfIr}"]`)?.click();
    else if (b.dataset.cfAbrir) ctx().abrirDespesa?.(b.dataset.cfAbrir);
    else if (b.dataset.cfVer) { st.dominio = b.dataset.cfVer; st.aberta = ""; document.querySelector('[data-view="conformidade"]')?.click(); setTimeout(() => { render(); window.scrollTo({top: 0}); }, 0); }
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rg-abrir],[data-rg-exec]");
    if (!b) return;
    if (b.dataset.rgAbrir) { st.rg = st.rg === b.dataset.rgAbrir ? "" : b.dataset.rgAbrir; render(); }
    else executarRegularizacao(b.dataset.rgExec);
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset?.rgSel) { const [g, id] = [t.dataset.rgSel.slice(0, t.dataset.rgSel.indexOf("|")), t.dataset.rgSel.slice(t.dataset.rgSel.indexOf("|") + 1)]; const s = st.rgSel.get(g) || new Set(); t.checked ? s.add(id) : s.delete(id); st.rgSel.set(g, s); render(); }
    else if (t.dataset?.rgTodos) { const x = resultado(), g = K.regularizacoes(x.b, x.r).find((y) => y.id === t.dataset.rgTodos); st.rgSel.set(g.id, new Set(t.checked ? g.itens.filter((i) => !i.bloqueada).map((i) => i.id) : [])); render(); }
    else if (t.dataset?.rgData) st.rgDatas[t.dataset.rgData] = t.value;
    else if (t.id === "rg-aut") st.rgAut = t.value;
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "rg-aut") { st.rgAut = e.target.value; return; }
    if (e.target.id !== "cf-busca") return;
    st.busca = e.target.value; st.rasto = "";
    const pos = e.target.selectionStart; render();
    const i = $("cf-busca"); i.focus(); i.setSelectionRange(pos, pos);
  });
  $("cf-csv").addEventListener("click", exportarCsv);
  $("cf-actualizar").addEventListener("click", async (e) => { e.currentTarget.disabled = true; try { await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]); } finally { e.currentTarget.disabled = false; st.cache = null; render(); avisos(); } });
  let espera = null;
  document.addEventListener("tes:contexto", () => { st.cache = null; clearTimeout(espera); espera = setTimeout(() => { render(); avisos(); }, 300); });
  document.querySelectorAll('[data-view="conformidade"]').forEach((b) => b.addEventListener("click", () => setTimeout(render, 0)));
  window.TES_CONFORMIDADE_UI = Object.freeze({render, avisos, resultado});
})();
