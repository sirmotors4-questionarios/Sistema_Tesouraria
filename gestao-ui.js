/* Gestão Financeira — painel executivo. Lê a base pelo app.js (TES_CONTEXTO), calcula com gestao-core.js e desenha
 * gráficos SVG próprios (sem bibliotecas externas): cada gráfico tem dica ao passar o rato e uma tabela com os dados. */
(() => {
  "use strict";
  const G = window.TES_GESTAO, $ = (id) => document.getElementById(id);
  // Módulos carregados depois deste ficheiro: lidos no momento do cálculo
  let D = window.TES_DESPACHOS, P = window.TES_PAGAMENTOS;
  if (!G || !$("gf-conteudo")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], contas: () => [], empresas: () => []};
  const CORES_KEY = "sir.tesouraria.despachos.cores.v1", OPC_KEY = "sir.tesouraria.gestao.v1";
  // Papéis de cor (paleta categórica validada): entradas, saídas, saldo, compromissos, pendentes
  const COR = {saldo: "#257de0", saidas: "#f47230", entradas: "#00b894", pendentes: "#f2a600", compromissos: "#6a4ce2", neutro: "#94a3b8", critico: "#dc3c3d"};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const fmt0 = new Intl.NumberFormat("pt-MZ", {maximumFractionDigits: 0}), fmt2 = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (v) => fmt2.format(Number(v) || 0) + " MT";
  const compacto = (v) => { const a = Math.abs(v), s = v < 0 ? "−" : ""; return a >= 1e6 ? s + fmt2.format(a / 1e6).replace(/,?0+$/, "") + " M" : a >= 1e3 ? s + fmt0.format(a / 1e3) + " mil" : s + fmt0.format(a); };
  const pct = (v) => (v === null || v === undefined ? "—" : (v > 0 ? "+" : "") + String(v).replace(".", ",") + "%");
  const dataPt = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
  const hoje = () => new Date().toLocaleDateString("en-CA");
  const lerLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
  const opc = Object.assign({periodo: "semestre", empresa: "", pendentes: false, antigos: false}, lerLS(OPC_KEY, {}));
  const guardar = () => { try { localStorage.setItem(OPC_KEY, JSON.stringify(opc)); } catch {} };
  const corEmpresa = (nome) => (D ? D.corDaEmpresa(nome, {...D.coresDaConfiguracao(ctx().tabela("tblConfiguracoes")), ...lerLS(CORES_KEY, {})}, ctx().empresas()) : COR.neutro);

  // ---------- Gráficos SVG ----------
  let W = 680; const PAD = {t: 14, r: 12, b: 30, l: 62};
  function escala(min, max, n = 4) {
    if (min === max) { max = min + 1; }
    const passo0 = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(Math.abs(passo0) || 1)));
    const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= passo0) || passo0;
    const lo = Math.floor(min / passo) * passo, hi = Math.ceil(max / passo) * passo, ticks = [];
    for (let v = lo; v <= hi + passo / 2; v += passo) ticks.push(Math.round(v * 100) / 100);
    return {lo, hi, ticks};
  }
  function eixos(H, y, ticks, labels, x, cada = 1) {
    let s = "";
    for (const t of ticks) s += `<line class="gf-grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(t)}" y2="${y(t)}"/><text class="gf-eixo" x="${PAD.l - 8}" y="${y(t) + 4}" text-anchor="end">${esc(compacto(t))}</text>`;
    labels.forEach((l, i) => { if (i % cada === 0) s += `<text class="gf-eixo" x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`; });
    if (ticks[0] < 0) s += `<line class="gf-zero" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(0)}" y2="${y(0)}"/>`;
    return s;
  }
  // Barras verticais empilhadas (ou agrupadas) — series: [{nome, cor, valores[]}]
  function barras({labels, series, H = 250, agrupadas = false, linha = null, dica, largura = 680}) {
    W = largura;
    const n = labels.length, larg = (W - PAD.l - PAD.r) / n;
    const tops = labels.map((_, i) => agrupadas ? Math.max(0, ...series.map((s) => s.valores[i] || 0)) : series.reduce((t, s) => t + Math.max(0, s.valores[i] || 0), 0));
    const linhaVals = linha ? linha.valores : [];
    const {lo, hi, ticks} = escala(Math.min(0, ...linhaVals), Math.max(1, ...tops, ...linhaVals));
    const y = (v) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - lo) / (hi - lo)), x = (i) => PAD.l + larg * (i + 0.5);
    let s = `<svg class="gf-svg" viewBox="0 0 ${W} ${H}" role="img">` + eixos(H, y, ticks, labels, x, n > 14 ? 2 : 1);
    labels.forEach((lab, i) => {
      const bw = Math.min(46, larg * 0.62), x0 = x(i) - bw / 2;
      let base = 0;
      s += `<g class="gf-col" data-tip="${esc(dica(i))}"><rect class="gf-hit" x="${x(i) - larg / 2}" y="${PAD.t}" width="${larg}" height="${H - PAD.t - PAD.b}"/>`;
      series.forEach((se, k) => {
        const v = Math.max(0, se.valores[i] || 0);
        if (!v) return;
        if (agrupadas) {
          const w = bw / series.length - 2, xx = x0 + k * (bw / series.length);
          s += `<rect x="${xx}" y="${y(v)}" width="${w}" height="${Math.max(1, y(0) - y(v))}" rx="3" fill="${se.cor}"/>`;
        } else {
          const y1 = y(base + v), y0 = y(base);
          s += `<rect x="${x0}" y="${y1}" width="${bw}" height="${Math.max(1, y0 - y1 - (base ? 2 : 0))}" rx="${k === series.length - 1 ? 3 : 1}" fill="${se.cor}"/>`;
          base += v;
        }
      });
      s += `<line class="gf-hair" x1="${x(i)}" x2="${x(i)}" y1="${PAD.t}" y2="${H - PAD.b}"/></g>`;
    });
    if (linha) {
      s += `<polyline class="gf-linha" fill="none" stroke="${linha.cor}" points="${linhaVals.map((v, i) => x(i) + "," + y(v)).join(" ")}"/>`;
      linhaVals.forEach((v, i) => { s += `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${v < 0 ? COR.critico : linha.cor}" class="gf-ponto"/>`; });
    }
    return s + "</svg>";
  }
  function linhaChart({labels, series, H = 250, dica, largura = 680}) {
    W = largura;
    const vals = series.flatMap((s) => s.valores);
    const {lo, hi, ticks} = escala(Math.min(0, ...vals), Math.max(...vals, 1));
    const n = labels.length, larg = (W - PAD.l - PAD.r) / Math.max(1, n - 1);
    const y = (v) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - lo) / (hi - lo)), x = (i) => PAD.l + larg * i;
    let s = `<svg class="gf-svg" viewBox="0 0 ${W} ${H}" role="img">` + eixos(H, y, ticks, labels, x, Math.ceil(n / 7));
    for (const se of series) {
      s += `<path d="M${x(0)},${y(0)} ${se.valores.map((v, i) => "L" + x(i) + "," + y(v)).join(" ")} L${x(n - 1)},${y(0)}Z" fill="${se.cor}" opacity=".08"/>`;
      s += `<polyline class="gf-linha" fill="none" stroke="${se.cor}" points="${se.valores.map((v, i) => x(i) + "," + y(v)).join(" ")}"/>`;
      s += `<circle cx="${x(n - 1)}" cy="${y(se.valores[n - 1])}" r="4" fill="${se.cor}" class="gf-ponto"/>`;
    }
    labels.forEach((_, i) => { s += `<g class="gf-col" data-tip="${esc(dica(i))}"><rect class="gf-hit" x="${x(i) - larg / 2}" y="${PAD.t}" width="${larg}" height="${H - PAD.t - PAD.b}"/><line class="gf-hair" x1="${x(i)}" x2="${x(i)}" y1="${PAD.t}" y2="${H - PAD.b}"/></g>`; });
    return s + "</svg>";
  }
  // Barras horizontais em HTML (rótulos legíveis, sem cortes)
  function barrasH(itens, {total, valor = (x) => x.valor, cor = () => COR.saldo, extra = () => "", max = null}) {
    const m = max ?? Math.max(1, ...itens.map((x) => Math.abs(valor(x))));
    return `<div class="gf-hbars">${itens.map((x) => {
      const v = valor(x), w = Math.max(0.5, (Math.abs(v) / m) * 100);
      return `<div class="gf-hbar" data-tip="${esc(x.nome + "\n" + mt(v) + (total ? "\n" + (Math.round((v / total) * 1000) / 10).toString().replace(".", ",") + "% do total" : "") + (x.dica ? "\n" + x.dica : ""))}">
        <span class="gf-hbar-nome" title="${esc(x.nome)}">${esc(x.nome)}</span>
        <span class="gf-hbar-pista"><i style="width:${w}%;background:${v < 0 ? COR.critico : cor(x)}"></i></span>
        <span class="gf-hbar-valor">${esc(compacto(v))}${extra(x)}</span></div>`;
    }).join("")}</div>`;
  }
  const legenda = (items) => `<div class="gf-legenda">${items.map(([nome, cor, tipo]) => `<span><i class="${tipo === "linha" ? "linha" : ""}" style="background:${cor}"></i>${esc(nome)}</span>`).join("")}</div>`;
  function tabela(cab, linhas, num = []) {
    return `<div class="table-wrap gf-tabela" hidden><table><thead><tr>${cab.map((c, i) => `<th class="${num.includes(i) ? "num" : ""}">${esc(c)}</th>`).join("")}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((v, i) => `<td class="${num.includes(i) ? "num" : ""}">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  const cartao = ({id, titulo, sub, corpo, tab, cls = "", accoes = ""}) => `<section class="gf-card ${cls}" id="${id}"><header><div><h3>${esc(titulo)}</h3>${sub ? `<p>${sub}</p>` : ""}</div><div class="gf-card-accoes">${accoes}${tab ? `<button type="button" class="gf-btn" data-gf-tabela>Tabela</button>` : ""}</div></header>${corpo}${tab || ""}</section>`;

  // ---------- Dados ----------
  function calcular() {
    D = window.TES_DESPACHOS; P = window.TES_PAGAMENTOS;
    const c = ctx(), h = hoje(), per = G.periodo(opc.periodo, h), emp = opc.empresa;
    const empresas = c.tabela("tblEmpresas").length ? c.tabela("tblEmpresas") : c.empresas().map((e) => ({ID_Empresa: e.id, Nome_Empresa: e.nome}));
    const registos = c.registos(), contas = c.contas(), pagamentos = c.tabela("tblPagamentos");
    const despachos = D ? D.despachosDaBase(c.tabela("tbl_Despachos"), c.tabela("tbl_DespachoLinhas")) : [];
    const liq = G.liquidez({contas, empresas, movimentos: c.tabela("tbl_MovimentosBancarios"), saldosMapa: c.tabela("tbl_SaldosMapa"), pagamentos, hoje: h});
    const saidas = G.saidasDe(pagamentos, registos, empresas);
    const implicitas = G.entradasImplicitas(c.tabela("tbl_SaldosMapa"), contas, empresas);
    const registadas = G.entradasDe(c.tabela("tbl_recebimentos"), c.tabela("tbl_Recibos"), empresas);
    const entradas = implicitas.length ? implicitas : registadas;
    const fluxo = G.fluxos({saidas, entradas, per, empresa: emp});
    const cust = G.custos({registos, empresas, per, empresa: emp});
    const porSair = P ? P.porSair(registos, despachos, contas, h).map((i) => ({...i, empresa: G.empresaOficial(i.empresa, empresas)})) : [];
    const comp = G.compromissos({porSair, registos, empresas, hoje: h, empresa: emp});
    const liqEmp = emp ? (liq.porEmpresa.find((e) => e.empresa === emp)?.saldo || 0) : liq.total;
    const prev = G.previsao({liquidezHoje: liqEmp, porSair, pendentes: registos.filter((r) => /^pendente$/i.test(String(r.estado || "").trim()) && !(r.idFundo && !/^fundo( de)? maneio/i.test(String(r.categoria || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")))).map((r) => ({...r, empresaOficial: G.empresaOficial(r.empresa, empresas)})),
      saidas, entradas, registos, hoje: h, incluirPendentes: opc.pendentes, incluirAntigos: opc.antigos, empresa: emp, evolucao: liq.evolucao, prestacoes: prestacoesEmprestimos(c, h, empresas)});
    const facI = G.fac({faturas: c.tabela("tbl_Faturas"), recibos: c.tabela("tbl_Recibos"), liquidacoes: c.tabela("tbl_Liquidacoes"), recebimentos: c.tabela("tbl_recebimentos"), empresas, per, empresa: emp, hoje: h});
    let chs = [], provisorias = 0, concPct = null;
    if (P) {
      const lista = P.pagamentos(pagamentos, registos, contas, c.tabela("tbl_ConciliacaoBancaria"), despachos);
      chs = P.cheques(lista, porSair, h); const r = P.resumo(porSair, lista, chs, h); provisorias = r.provisorias; concPct = r.pctConciliado;
    }
    const alertas = G.alertas({liq, prev, comp, cust, fluxo, facI, cheques: chs, provisorias, conciliacaoPct: concPct, hoje: h});
    const mediaMensal = (() => { const ult = saidas.filter((s) => s.data > G.periodo("trimestre", h).de && s.data <= h && (!emp || s.empresa === emp)); return ult.reduce((t, s) => t + s.valor, 0) / 3; })();
    return {h, per, emp, empresas, liq, liqEmp, fluxo, cust, comp, prev, facI, alertas, cobertura: mediaMensal ? liqEmp / mediaMensal : null, mediaMensal, fonteEntradas: implicitas.length ? "saldos do mapa" : "recebimentos registados",
      nomesEmpresas: [...new Set(liq.porEmpresa.map((e) => e.empresa).concat(saidas.map((s) => s.empresa)))].filter((e) => e && e !== "Sem empresa").sort((a, b) => a.localeCompare(b, "pt"))};
  }

  // ---------- Render ----------
  function render() {
    if (!$("gestao")?.classList.contains("active")) return;
    if (!ctx().ligado() && !ctx().registos().length) return;
    let x;
    try { x = calcular(); } catch (e) { $("gf-conteudo").innerHTML = `<div class="dsp-vazio"><strong>Não foi possível calcular a análise.</strong><p>${esc(e.message)}</p></div>`; return; }
    $("gf-ref").textContent = "Dados até " + dataPt(x.h) + " · liquidez de " + dataPt(x.liq.contas.reduce((m, c) => (c.data > m ? c.data : m), ""));
    $("gf-barra").innerHTML = `<div class="gf-seg" role="group" aria-label="Período">${Object.entries(G.PERIODOS).map(([k, n]) => `<button type="button" data-gf-periodo="${k}" aria-pressed="${opc.periodo === k}" class="${opc.periodo === k ? "on" : ""}">${esc(n)}</button>`).join("")}</div>
      <div class="gf-emps" role="group" aria-label="Empresa"><button type="button" data-gf-empresa="" class="${!opc.empresa ? "on" : ""}" aria-pressed="${!opc.empresa}">Grupo</button>${x.nomesEmpresas.map((e) => `<button type="button" data-gf-empresa="${esc(e)}" class="${opc.empresa === e ? "on" : ""}" aria-pressed="${opc.empresa === e}"><i style="background:${corEmpresa(e)}"></i>${esc(e)}</button>`).join("")}</div>`;
    $("gf-conteudo").innerHTML = [kpis(x), alertasHtml(x), `<div class="gf-grelha">`, liquidezHtml(x), evolucaoHtml(x), previsaoHtml(x), saidasHtml(x), fluxoHtml(x), custosHtml(x), fornecedoresHtml(x), compromissosHtml(x), facHtml(x), `</div>`].join("");
  }

  function kpis(x) {
    const f = x.fluxo, dlt = (v, inverso) => (v === null ? "" : `<em class="${(inverso ? -v : v) >= 0 ? "bom" : "mau"}">${v >= 0 ? "▲" : "▼"} ${pct(v)}</em>`);
    const t = (titulo, valor, sub, extra = "", cls = "") => `<article class="gf-kpi ${cls}"><small>${esc(titulo)}</small><strong>${valor}</strong><span>${sub}</span>${extra}</article>`;
    const cob = x.cobertura;
    return `<div class="gf-kpis">${[
      t("Liquidez disponível", esc(compacto(x.liqEmp)) + " MT", (x.emp ? esc(x.emp) : x.liq.contas.length + " contas") + " · " + (x.liq.variacao30 >= 0 ? "+" : "") + esc(compacto(x.liq.variacao30)) + " em 30 dias"),
      t("Saídas · " + x.per.nome.toLowerCase(), esc(compacto(f.saidas)) + " MT", "vs " + esc(compacto(f.saidasAnterior)) + " no período anterior", dlt(f.deltaSaidas, true)),
      t("Entradas · " + x.per.nome.toLowerCase(), esc(compacto(f.entradas)) + " MT", "pelos " + esc(x.fonteEntradas) + " · anterior " + esc(compacto(f.entradasAnterior)), dlt(f.deltaEntradas)),
      t("Fluxo líquido", esc(compacto(f.liquido)) + " MT", "entradas − saídas no período", "", f.liquido < 0 ? "neg" : ""),
      t("Compromissos", esc(compacto(x.comp.porSair + x.comp.pendentes)) + " MT", esc(compacto(x.comp.porSair)) + " por sair · " + esc(compacto(x.comp.pendentes)) + " pendentes"),
      t("Cobertura de liquidez", cob === null ? "—" : esc(String(Math.round(cob * 10) / 10).replace(".", ",")) + " meses", "liquidez ÷ saídas médias mensais (" + esc(compacto(x.mediaMensal)) + ")", "", cob !== null && cob < 0.5 ? "neg" : ""),
    ].join("")}</div>`;
  }
  function alertasHtml(x) {
    if (!x.alertas.length) return `<div class="gf-alertas ok"><strong>✓ Sem alertas</strong></div>`;
    const icone = {critico: "⛔", atencao: "⚠", info: "ℹ"}, nome = {critico: "Crítico", atencao: "Atenção", info: "Informação"};
    const destinoView = {liquidez: null, previsao: null, pagamentos: "pagamentos", despesas: "despesas", conciliacao: "conciliacao", custos: null, fluxos: null, fac: "facturacao"};
    return `<section class="gf-alertas"><header><h3>Alertas executivos</h3><span>${x.alertas.filter((a) => a.nivel === "critico").length} crítico(s) · ${x.alertas.filter((a) => a.nivel === "atencao").length} de atenção</span></header><ul>${x.alertas.slice(0, 8).map((a) => `<li class="${a.nivel}"><span class="gf-nivel">${icone[a.nivel]} ${nome[a.nivel]}</span><div><strong>${esc(a.titulo)}</strong><p>${esc(a.detalhe)}</p></div>${destinoView[a.destino] ? `<button type="button" class="gf-btn" data-gf-ir="${destinoView[a.destino]}">Abrir →</button>` : `<button type="button" class="gf-btn" data-gf-ver="gf-${a.destino}">Ver →</button>`}</li>`).join("")}</ul>${x.alertas.length > 8 ? `<p class="note">E mais ${x.alertas.length - 8}.</p>` : ""}</section>`;
  }
  function liquidezHtml(x) {
    const contas = x.liq.contas.filter((c) => !x.emp || c.empresa === x.emp);
    const total = contas.reduce((s, c) => s + c.saldo, 0);
    const porEmp = barrasH(x.liq.porEmpresa.filter((e) => !x.emp || e.empresa === x.emp).map((e) => ({nome: e.empresa, valor: e.saldo, dica: e.contas + " conta(s)"})), {total, cor: (e) => corEmpresa(e.nome)});
    const porConta = barrasH(contas.map((c) => ({nome: c.designacao, valor: c.saldo, empresa: c.empresa, dica: c.empresa + " · " + c.fonte + " de " + dataPt(c.data) + (c.saidasDepois ? " · −" + mt(c.saidasDepois) + " de saídas posteriores" : "")})),
      {total, cor: (c) => corEmpresa(c.empresa), extra: (c) => { const k = contas.find((y) => y.designacao === c.nome); return k && k.idade > 30 ? ` <b class="gf-velho" title="Saldo com ${k.idade} dias">${k.idade}d</b>` : ""; }});
    return cartao({id: "gf-liquidez", cls: "c5", titulo: "Liquidez por empresa e conta", sub: "Saldo mais recente de cada conta (extracto ou Mapa de Despachos), menos as saídas registadas depois.",
      corpo: `<h4 class="gf-sub">Por empresa</h4>${porEmp}<h4 class="gf-sub">Por conta</h4>${porConta}`,
      tab: tabela(["Conta", "Empresa", "Banco", "Saldo", "Data", "Fonte", "Idade (dias)"], contas.map((c) => [c.designacao, c.empresa, c.banco, mt(c.saldo), dataPt(c.data), c.fonte, c.idade]), [3, 6])});
  }
  function evolucaoHtml(x) {
    const ev = x.liq.evolucao;
    const svg = linhaChart({labels: ev.map((e) => e.data.slice(8, 10) + "/" + e.data.slice(5, 7)), series: [{nome: "Liquidez do Grupo", cor: COR.saldo, valores: ev.map((e) => e.total)}],
      dica: (i) => "Semana de " + dataPt(ev[i].data) + "\nLiquidez: " + mt(ev[i].total) + "\n" + ev[i].contas + " conta(s) com saldo"});
    return cartao({id: "gf-evolucao", cls: "c7", titulo: "Evolução da liquidez do Grupo", sub: "Últimas 26 semanas · último saldo conhecido de cada conta.", corpo: svg,
      tab: tabela(["Semana", "Liquidez", "Contas"], ev.map((e) => [dataPt(e.data), mt(e.total), e.contas]), [1, 2])});
  }
  // Prestações de empréstimos por pagar (plano dos empréstimos obtidos)
  function prestacoesEmprestimos(c, h, empresas) {
    const EM = window.TES_EMPRESTIMOS; if (!EM) return [];
    try {
      const lista = EM.estado({emprestimos: c.tabela("tbl_Emprestimos"), parcelas: c.tabela("tbl_EmprestimoParcelas").map((p) => ({...p, Data_Vencimento: EM.iso(p.Data_Vencimento)})), pagamentos: c.tabela("tbl_EmprestimoPagamentos").map((g) => ({...g, Data: EM.iso(g.Data)})), hoje: h});
      return EM.futuras(lista, {desde: h}).map((x) => ({...x, data: x.atrasada ? h : x.data, empresa: G.empresaOficial(x.empresa, empresas)}));
    } catch (e) { console.warn("Gestão: empréstimos", e); return []; }
  }
  function previsaoHtml(x) {
    const p = x.prev, s = p.semanas;
    const svg = barras({labels: s.map((l) => "S" + l.semana), agrupadas: true, largura: 1360, H: 300,
      series: [{nome: "Entradas", cor: COR.entradas, valores: s.map((l) => l.entradas)}, {nome: "Saídas", cor: COR.saidas, valores: s.map((l) => l.saidas)}],
      linha: {nome: "Saldo previsto", cor: COR.saldo, valores: s.map((l) => l.saldoFinal)},
      dica: (i) => `Semana ${s[i].semana} · ${dataPt(s[i].inicio)}\nSaldo previsto: ${mt(s[i].saldoFinal)}\nEntradas: ${mt(s[i].entradas)}\nSaídas: ${mt(s[i].saidas)}\n  compromissos: ${mt(s[i].compromissos)}\n  ritmo corrente: ${mt(s[i].correntes)}` + (s[i].pendentes ? `\n  pendentes: ${mt(s[i].pendentes)}` : "") + (s[i].emprestimos ? `\n  prestações de empréstimos: ${mt(s[i].emprestimos)}` : "")});
    const opt = (k, t) => `<label class="gf-opt"><input type="checkbox" data-gf-opt="${k}" ${opc[k] ? "checked" : ""}> ${t}</label>`;
    const fim = p.semanas[p.semanas.length - 1];
    return cartao({id: "gf-previsao", cls: "c12", titulo: "Previsão de tesouraria — 13 semanas", sub: `Saldo final previsto <b class="${fim.saldoFinal < 0 ? "neg" : ""}">${esc(mt(fim.saldoFinal))}</b> · mínimo <b class="${p.minimo.saldoFinal < 0 ? "neg" : ""}">${esc(mt(p.minimo.saldoFinal))}</b> na semana ${p.minimo.semana}` + (p.primeiraNegativa ? ` · <b class="neg">negativo a partir da semana ${p.primeiraNegativa.semana}</b>` : ""),
      accoes: opt("pendentes", "Incluir despesas pendentes") + opt("antigos", "Incluir despachos com mais de 90 dias"),
      corpo: legenda([["Entradas", COR.entradas], ["Saídas", COR.saidas], ["Saldo previsto", COR.saldo, "linha"]]) + svg +
        `<details class="gf-pressupostos"><summary>Pressupostos</summary><ul>
          <li>Ponto de partida: liquidez actual ${esc(mt(x.liqEmp))}.</li>
          <li>Entradas: ${esc(mt(p.entradaSemanal))} por semana — ${esc(p.fonteEntradas)}.</li>
          <li>Saídas: em cada semana, o maior entre o ritmo corrente (${esc(mt(p.saidaSemanal))}/semana, média das últimas 12 semanas) e os compromissos já despachados previstos (data do despacho + ${p.atraso} dia(s), atraso mediano até à saída).</li>
          <li>Prestações de empréstimos (plano dos empréstimos, módulo Empréstimos): ${esc(mt(p.emprestimos))} nas 13 semanas, na semana do vencimento; as em atraso na semana 1.</li>
          <li>${p.incluirAntigos ? "Inclui" : "Exclui"} ${p.antigos.n} despacho(s) por sair há mais de 90 dias (${esc(mt(p.antigos.valor))}).</li>
          <li>${p.incluirPendentes ? "Inclui as despesas pendentes: P1–P3 nas semanas 1–4, as restantes repartidas pelas semanas 5–13." : "Não inclui as despesas pendentes (ainda não despachadas)."}</li></ul></details>`,
      tab: tabela(["Semana", "Início", "Saldo inicial", "Entradas", "Compromissos", "Ritmo corrente", "Pendentes", "Empréstimos", "Saídas", "Saldo final"], s.map((l) => ["S" + l.semana, dataPt(l.inicio), mt(l.saldoInicial), mt(l.entradas), mt(l.compromissos), mt(l.correntes), mt(l.pendentes), mt(l.emprestimos), mt(l.saidas), mt(l.saldoFinal)]), [2, 3, 4, 5, 6, 7, 8, 9])});
  }
  function saidasHtml(x) {
    const f = x.fluxo, emps = f.empresas.slice(0, 7), resto = f.empresas.slice(7);
    const series = emps.map((e) => ({nome: e, cor: corEmpresa(e), valores: f.porMes.map((m) => m.porEmpresa[e] || 0)}));
    if (resto.length) series.push({nome: "Outras", cor: COR.neutro, valores: f.porMes.map((m) => resto.reduce((t, e) => t + (m.porEmpresa[e] || 0), 0))});
    const svg = barras({labels: f.porMes.map((m) => m.nome), series, dica: (i) => f.porMes[i].nome + "\nTotal: " + mt(f.porMes[i].saidas) + "\n" + series.filter((s) => s.valores[i]).map((s) => s.nome + ": " + mt(s.valores[i])).join("\n") + (f.porMes[i].provisorias ? "\n(" + mt(f.porMes[i].provisorias) + " com data provisória)" : "")});
    return cartao({id: "gf-fluxos", cls: "c7", titulo: "Saídas por mês e empresa", sub: esc(x.per.nome) + " · " + esc(mt(f.saidas)) + " (" + pct(f.deltaSaidas) + " vs período anterior).",
      corpo: legenda(series.map((s) => [s.nome, s.cor])) + svg, tab: tabela(["Mês", ...series.map((s) => s.nome), "Total"], f.porMes.map((m, i) => [m.nome, ...series.map((s) => mt(s.valores[i])), mt(m.saidas)]), series.map((_, i) => i + 1).concat([series.length + 1]))});
  }
  function fluxoHtml(x) {
    const f = x.fluxo;
    const svg = barras({labels: f.porMes.map((m) => m.nome), agrupadas: true, series: [{nome: "Entradas", cor: COR.entradas, valores: f.porMes.map((m) => m.entradas)}, {nome: "Saídas", cor: COR.saidas, valores: f.porMes.map((m) => m.saidas)}],
      dica: (i) => f.porMes[i].nome + "\nEntradas: " + mt(f.porMes[i].entradas) + "\nSaídas: " + mt(f.porMes[i].saidas) + "\nLíquido: " + mt(f.porMes[i].entradas - f.porMes[i].saidas)});
    return cartao({id: "gf-entradas", cls: "c5", titulo: "Entradas vs saídas", sub: "Entradas pelos " + esc(x.fonteEntradas) + (x.fonteEntradas === "saldos do mapa" ? " (inclui transferências entre contas do Grupo)" : "") + ".",
      corpo: legenda([["Entradas", COR.entradas], ["Saídas", COR.saidas]]) + svg, tab: tabela(["Mês", "Entradas", "Saídas", "Líquido"], f.porMes.map((m) => [m.nome, mt(m.entradas), mt(m.saidas), mt(m.entradas - m.saidas)]), [1, 2, 3])});
  }
  function custosHtml(x) {
    const c = x.cust, cat = c.categorias.itens;
    const pareto = `<div class="gf-hbars">${cat.map((k) => `<div class="gf-hbar" data-tip="${esc(k.nome + "\n" + mt(k.valor) + "\n" + k.n + " despesa(s)\n" + (Math.round(k.pct * 1000) / 10).toString().replace(".", ",") + "% · acumulado " + Math.round(k.acumulado * 100) + "%")}">
      <span class="gf-hbar-nome" title="${esc(k.nome)}">${esc(k.nome)}</span><span class="gf-hbar-pista"><i style="width:${Math.max(0.5, (k.valor / (cat[0]?.valor || 1)) * 100)}%;background:${k.outros || /sem informa/i.test(k.nome) ? COR.neutro : COR.saldo}"></i></span>
      <span class="gf-hbar-valor">${esc(compacto(k.valor))} <small>${Math.round(k.pct * 100)}% · Σ${Math.round(k.acumulado * 100)}%</small></span></div>`).join("")}</div>`;
    const tipos = c.tipos.itens, coresT = {"Fixos": COR.saldo, "Variáveis": COR.saidas, "Acertos de contas": COR.compromissos, "Sem tipo": COR.neutro};
    const barra100 = `<div class="gf-100">${tipos.map((t) => `<i style="width:${t.pct * 100}%;background:${coresT[t.nome] || COR.neutro}" data-tip="${esc(t.nome + "\n" + mt(t.valor) + "\n" + Math.round(t.pct * 100) + "%")}"></i>`).join("")}</div>` + legenda(tipos.map((t) => [t.nome + " " + Math.round(t.pct * 100) + "%", coresT[t.nome] || COR.neutro]));
    return cartao({id: "gf-custos", cls: "c7", titulo: "Estrutura de custos", sub: "Despesas pela data da requisição · " + esc(x.per.nome.toLowerCase()) + " · " + esc(mt(c.total)) + " em " + c.n + " despesa(s)" + (c.semCategoria ? ` · <b class="neg">${c.semCategoria} sem categoria</b>` : ""),
      corpo: `<h4 class="gf-sub">Categorias (Pareto)</h4>${pareto}<h4 class="gf-sub">Fixos e variáveis</h4>${barra100}`,
      tab: tabela(["Categoria", "Valor", "Despesas", "% do total", "% acumulado"], cat.map((k) => [k.nome, mt(k.valor), k.n, Math.round(k.pct * 1000) / 10 + "%", Math.round(k.acumulado * 1000) / 10 + "%"]), [1, 2, 3, 4])});
  }
  function fornecedoresHtml(x) {
    const f = x.cust.fornecedores.itens, reg = x.cust.regularidade.itens;
    return cartao({id: "gf-fornecedores", cls: "c5", titulo: "Fornecedores e regularidade", sub: `Os 5 maiores fornecedores concentram <b class="${x.cust.concentracaoTop5 > 0.5 ? "neg" : ""}">${Math.round(x.cust.concentracaoTop5 * 100)}%</b> dos custos (${x.cust.fornecedores.distintos} fornecedores).`,
      corpo: `<h4 class="gf-sub">Top fornecedores</h4>` + barrasH(f.map((k) => ({nome: k.nome, valor: k.valor, outros: k.outros, dica: k.n + " despesa(s)"})), {total: x.cust.total, cor: (k) => (k.outros ? COR.neutro : COR.compromissos), extra: (k) => ` <small>${Math.round((k.valor / (x.cust.total || 1)) * 100)}%</small>`}) +
        `<h4 class="gf-sub">Regularidade</h4>` + barrasH(reg.map((k) => ({nome: k.nome, valor: k.valor, dica: k.n + " despesa(s)"})), {total: x.cust.total, cor: () => COR.saldo}),
      tab: tabela(["Fornecedor", "Valor", "Despesas", "% do total"], f.map((k) => [k.nome, mt(k.valor), k.n, Math.round(k.pct * 1000) / 10 + "%"]), [1, 2, 3])});
  }
  function compromissosHtml(x) {
    const c = x.comp, faixa = (lista, cor) => barrasH(lista.map((f) => ({nome: f.nome, valor: f.valor, dica: f.n + " despesa(s)"})), {cor: (f) => (/90/.test(f.nome) ? COR.critico : cor), extra: (f) => ` <small>${lista.find((y) => y.nome === f.nome).n}</small>`});
    return cartao({id: "gf-compromissos", cls: "c7", titulo: "Compromissos e antiguidade", sub: esc(mt(c.porSair)) + " despachados por sair (" + c.nPorSair + ") · " + esc(mt(c.pendentes)) + " pendentes por despachar (" + c.nPendentes + ").",
      corpo: `<div class="gf-duas"><div><h4 class="gf-sub">Por sair (desde o despacho)</h4>${faixa(c.antiguidadePorSair, COR.compromissos)}</div><div><h4 class="gf-sub">Pendentes (desde a requisição)</h4>${faixa(c.antiguidadePendentes, COR.pendentes)}</div></div>
        <h4 class="gf-sub">Pendentes por prioridade</h4>${barrasH(c.porPrioridade.map((p) => ({nome: p.nome, valor: p.valor, dica: p.n + " despesa(s)"})), {cor: () => COR.pendentes})}
        <div class="gf-links"><button type="button" class="gf-btn" data-gf-ir="pagamentos">Pagamentos e Saídas →</button><button type="button" class="gf-btn" data-gf-ir="despachos">Despachos →</button></div>`,
      tab: tabela(["Antiguidade", "Por sair (n)", "Por sair", "Pendentes (n)", "Pendentes"], c.antiguidadePorSair.map((f, i) => [f.nome, f.n, mt(f.valor), c.antiguidadePendentes[i].n, mt(c.antiguidadePendentes[i].valor)]), [1, 2, 3, 4])});
  }
  function facHtml(x) {
    const f = x.facI, t = (titulo, valor, sub) => `<div class="gf-mini"><small>${esc(titulo)}</small><strong>${valor}</strong><span>${sub}</span></div>`;
    return cartao({id: "gf-fac", cls: "c5", titulo: "Indicadores FAC/TES", sub: "Facturação e recebimentos do período (PRIMAVERA e Tesouraria)" + (f.ultimaFatura ? " · última factura " + dataPt(f.ultimaFatura) : "") + ".",
      corpo: `<div class="gf-minis">${[
        t("Facturado", esc(compacto(f.faturado)) + " MT", esc(x.per.nome.toLowerCase())),
        t("Recebido (PRIMAVERA)", esc(compacto(f.recebidoPrimavera)) + " MT", "recibos do período"),
        t("Taxa de cobrança", f.taxaCobranca === null ? "—" : Math.round(f.taxaCobranca * 100) + "%", "recebido ÷ facturado"),
        t("Recebido (Tesouraria)", esc(compacto(f.recebidoTesouraria)) + " MT", "recebimentos registados"),
        t("Em aberto", f.emAberto === null ? "—" : esc(compacto(f.emAberto)) + " MT", f.emAberto === null ? "importe as liquidações dos recibos" : f.nAbertas + " documento(s)"),
        t("Prazo médio de recebimento", f.dso === null ? "—" : f.dso + " dias", f.dso === null ? "precisa das liquidações" : "em aberto ÷ facturado 90 dias"),
      ].join("")}</div>` + (f.topClientes.length ? `<h4 class="gf-sub">Maiores saldos de clientes</h4>` + barrasH(f.topClientes, {cor: () => COR.entradas}) : "") + `<div class="gf-links"><button type="button" class="gf-btn" data-gf-ir="facturacao">Facturação →</button></div>`});
  }

  // ---------- Dica (tooltip) e eventos ----------
  const tip = $("gf-tip"), area = $("gestao");
  area.addEventListener("pointermove", (e) => {
    const alvo = e.target.closest("[data-tip]");
    if (!alvo) { tip.hidden = true; return; }
    const linhas = alvo.getAttribute("data-tip").split("\n");
    tip.replaceChildren(...linhas.map((l, i) => { const d = document.createElement(i ? "span" : "strong"); d.textContent = l; return d; }));
    tip.hidden = false;
    const r = area.getBoundingClientRect(), w = tip.offsetWidth;
    tip.style.left = Math.min(e.clientX - r.left + 14, r.width - w - 8) + "px";
    tip.style.top = (e.clientY - r.top + 14) + "px";
  });
  area.addEventListener("pointerleave", () => { tip.hidden = true; });
  area.addEventListener("click", (e) => {
    const b = e.target.closest("button,input");
    if (!b) return;
    if (b.dataset.gfPeriodo) { opc.periodo = b.dataset.gfPeriodo; guardar(); render(); }
    else if (b.dataset.gfEmpresa !== undefined && b.hasAttribute("data-gf-empresa")) { opc.empresa = b.dataset.gfEmpresa; guardar(); render(); }
    else if (b.hasAttribute("data-gf-tabela")) { const t = b.closest(".gf-card").querySelector(".gf-tabela"); t.hidden = !t.hidden; b.textContent = t.hidden ? "Tabela" : "Gráfico"; b.closest(".gf-card").classList.toggle("mostra-tabela", !t.hidden); }
    else if (b.dataset.gfIr) document.querySelector(`[data-view="${b.dataset.gfIr}"]`)?.click();
    else if (b.dataset.gfVer) $(b.dataset.gfVer)?.scrollIntoView({behavior: "smooth", block: "start"});
    else if (b.dataset.gfOpt) { opc[b.dataset.gfOpt] = b.checked; guardar(); render(); }
  });
  $("gf-actualizar").addEventListener("click", async (e) => { e.currentTarget.disabled = true; try { await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]); } finally { e.currentTarget.disabled = false; render(); } });
  document.addEventListener("tes:contexto", render);
  document.querySelectorAll('[data-view="gestao"]').forEach((b) => b.addEventListener("click", () => setTimeout(render, 0)));
  window.TES_GESTAO_UI = Object.freeze({render});
})();
