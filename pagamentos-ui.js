/* Pagamentos e Saídas — interface. Lê as despesas, os despachos, a tblPagamentos, os extractos e a conciliação pelo
 * app.js (TES_CONTEXTO); grava pelo Office Script: «base.registar_saida» (despachos espontâneos e correcção de datas) e
 * «base.despacho» (despesas de despachos agrupados: desembolsar e saída). */
(() => {
  "use strict";
  const P = window.TES_PAGAMENTOS, D = window.TES_DESPACHOS, $ = (id) => document.getElementById(id);
  if (!P || !D || !$("pg-conteudo")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], temTabela: () => false, contas: () => [], escritaDisponivel: () => false};
  const fmt = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (n) => fmt.format(Number(n) || 0) + " MT";
  const dataPt = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
  const hoje = () => new Date().toLocaleDateString("en-CA");
  const NOME_KEY = "sir.tesouraria.despachos.aprovador.v1";
  function h(tag, attrs, ...filhos) {
    const [nome, ...classes] = tag.split(".");
    const el = document.createElement(nome || "div");
    if (classes.length) el.className = classes.join(" ");
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k in el && typeof v !== "string") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) el.append(f instanceof Node ? f : String(f));
    return el;
  }
  const put = (el, ...filhos) => el.replaceChildren(...filhos.flat().filter((f) => f !== null && f !== undefined && f !== false));
  function toast(msg, tipo = "ok") {
    const t = $("dsp-toast");
    if (!t) return alert(msg);
    t.textContent = msg; t.dataset.tipo = tipo; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, tipo === "erro" ? 10000 : 4500);
  }

  const st = {tab: "porsair", sel: new Set(), busca: "", conta: "", tipo: "", filtroPag: "", mes: "", filtroCheque: "", form: {data: hoje(), meio: "", ref: "", conta: ""}, ocupado: false};
  const gravavel = () => ctx().ligado() && ctx().escritaDisponivel();

  // ---------- Dados ----------
  function dados() {
    const registos = ctx().registos(), contas = ctx().contas();
    const despachos = D.despachosDaBase(ctx().tabela("tbl_Despachos"), ctx().tabela("tbl_DespachoLinhas"));
    const conc = ctx().tabela("tbl_ConciliacaoBancaria"), movs = ctx().tabela("tbl_MovimentosBancarios");
    const itens = P.porSair(registos, despachos, contas, hoje());
    const lista = P.pagamentos(ctx().tabela("tblPagamentos"), registos, contas, conc, despachos);
    const chs = P.cheques(lista, itens, hoje());
    const sugeridos = P.sugerirDoExtracto([...itens, ...lista.filter((p) => p.provisoria)], movs, conc);
    return {registos, contas, despachos, itens, lista, chs, sugeridos, resumo: P.resumo(itens, lista, chs, hoje())};
  }
  const contasActivas = () => ctx().contas().filter((c) => !/inactiv/i.test(String(c.Estado || ""))).map((c) => ({id: String(c.ID_Conta), designacao: String(c.Designacao_Conta || ""), numero: String(c.Numero_Conta || ""), banco: String(c.Banco || "")}))
    .sort((a, b) => a.designacao.localeCompare(b.designacao, "pt"));

  // ---------- Render ----------
  function render() {
    if (!document.getElementById("pagamentos")?.classList.contains("active") && !render.forcar) return;
    const x = dados(), r = x.resumo;
    $("pg-modo").textContent = gravavel() ? "● Gravação na base de dados" : ctx().ligado() ? "● Só consulta (sem endpoint da base mãe)" : "● Sem ligação à base";
    $("pg-modo").dataset.remoto = String(gravavel());
    const kpi = (t, v, s, cls) => h("article.metric" + (cls ? "." + cls : ""), {}, h("small", {}, t), h("strong", {}, v), h("span", {}, s));
    put($("pg-kpis"),
      kpi("Por sair", mt(r.valorPorSair), r.porSair + " despesa(s) despachadas sem saída bancária" + (r.porDesembolsar ? " · " + r.porDesembolsar + " por desembolsar" : "")),
      kpi("Cheques em circulação", mt(r.valorEmCirculacao), r.emCirculacao + " cheque(s) emitidos sem débito" + (r.chequesAntigos ? " · " + r.chequesAntigos + " há mais de 30 dias" : ""), r.chequesAntigos ? "pg-alerta" : ""),
      kpi("Saídas este mês", mt(r.valorSaidasMes), r.saidasMes + " saída(s) com data confirmada"),
      kpi("Datas provisórias", String(r.provisorias), mt(r.valorProvisorias) + " · " + r.pctConciliado + "% das saídas conciliadas", r.provisorias ? "pg-aviso" : ""));
    $("pg-n-porsair").textContent = r.porSair ? String(r.porSair) : "";
    $("pg-n-prov").textContent = r.provisorias ? r.provisorias + " provisórias" : "";
    $("pg-n-cheques").textContent = r.emCirculacao ? r.emCirculacao + " em circulação" : "";
    document.querySelectorAll("[data-pg-tab]").forEach((b) => { b.classList.toggle("active", b.dataset.pgTab === st.tab); b.setAttribute("aria-selected", String(b.dataset.pgTab === st.tab)); });
    put($("pg-conteudo"), st.tab === "porsair" ? vistaPorSair(x) : st.tab === "pagamentos" ? vistaPagamentos(x) : vistaCheques(x));
  }

  const filtroTexto = (o) => !st.busca || [o.fornecedor, o.requisicao, o.despacho, o.despachoAgrupado, o.referencia, o.empresa, o.descricao, String(o.valor), o.conta?.designacao].join(" ").toLowerCase().includes(st.busca.toLowerCase());
  function barraFiltros(extra) {
    const contas = contasActivas();
    return h("div.pg-filtros", {},
      h("input", {type: "search", placeholder: "Procurar fornecedor, requisição, despacho, nº do cheque, valor…", value: st.busca, "aria-label": "Procurar",
        oninput: (e) => { st.busca = e.target.value; const pos = e.target.selectionStart; render(); const i = document.querySelector(".pg-filtros input[type=search]"); i.focus(); i.setSelectionRange(pos, pos); }}),
      h("select", {"aria-label": "Conta", onchange: (e) => { st.conta = e.target.value; render(); }}, h("option", {value: ""}, "Todas as contas"), h("option", {value: "-", selected: st.conta === "-"}, "Sem conta"),
        ...contas.map((c) => h("option", {value: c.id, selected: st.conta === c.id}, c.designacao))),
      extra);
  }
  const filtroConta = (o) => !st.conta || (st.conta === "-" ? !o.conta?.idConta : o.conta?.idConta === st.conta);
  function sugestao(x, o, accao) {
    const s = x.sugeridos.get(o.chave);
    if (!s) return h("span.pg-sem", {}, "—");
    return h("span.pg-sug", {}, h("span", {title: s.descricao}, "Extracto " + dataPt(s.data) + (s.porCheque ? " · nº do cheque" : "")), accao ? h("button.pg-usar", {type: "button", title: "Registar a saída com a data do extracto", onclick: (e) => { e.stopPropagation(); accao(s); }}, "Usar") : null);
  }

  // ---------- Por sair ----------
  function vistaPorSair(x) {
    const lista = x.itens.filter((i) => filtroTexto(i) && filtroConta(i) && (!st.tipo || (st.tipo === "sug" ? x.sugeridos.has(i.chave) : i.tipo === st.tipo || i.fase === st.tipo)));
    for (const k of [...st.sel]) if (!x.itens.some((i) => i.chave === k)) st.sel.delete(k);
    const sel = x.itens.filter((i) => st.sel.has(i.chave)), comSug = sel.filter((i) => x.sugeridos.has(i.chave));
    const fase = {"aguarda saida": ["Aguarda saída", "Despacho espontâneo: registar a saída"], "emitido": ["Emitido", "Desembolsado (cheque emitido / transferência ordenada): falta a saída bancária"], "por desembolsar": ["Por desembolsar", "Aprovado no despacho agrupado: falta o meio, a conta e a referência"]};
    const chip = (v, t) => h("button.dsp-fchip" + (st.tipo === v ? ".activo" : ""), {type: "button", "aria-pressed": String(st.tipo === v), onclick: () => { st.tipo = st.tipo === v ? "" : v; render(); }}, t);
    if (!x.itens.length) return h("div.dsp-vazio", {}, h("strong", {}, "Nada por sair."), h("p", {}, "Todas as despesas despachadas já têm saída bancária registada."));
    return h("div", {},
      barraFiltros(h("div.dsp-fchips", {}, chip("", "Todas"), chip("espontaneo", "Espontâneos"), chip("agrupado", "Agrupados"), chip("por desembolsar", "Por desembolsar"), chip("sug", "Com débito no extracto (" + x.itens.filter((i) => x.sugeridos.has(i.chave)).length + ")"))),
      h("div.table-wrap", {}, h("table.pg-tabela", {},
        h("thead", {}, h("tr", {}, h("th", {}, h("input", {type: "checkbox", "aria-label": "Seleccionar todas", checked: lista.length > 0 && lista.every((i) => st.sel.has(i.chave)), onchange: (e) => { lista.forEach((i) => (e.target.checked ? st.sel.add(i.chave) : st.sel.delete(i.chave))); render(); }})),
          ...["Despacho", "Fornecedor / requisição", "Conta", "Meio · referência", "Valor", "Situação", "Em espera", "Extracto"].map((t) => h("th", {class: t === "Valor" ? "num" : ""}, t)))),
        h("tbody", {}, ...lista.slice(0, 400).map((i) => h("tr" + (st.sel.has(i.chave) ? ".sel" : ""), {onclick: (e) => { if (e.target.closest("button,input,a")) return; st.sel.has(i.chave) ? st.sel.delete(i.chave) : st.sel.add(i.chave); render(); }},
          h("td", {}, h("input", {type: "checkbox", checked: st.sel.has(i.chave), "aria-label": "Seleccionar " + (i.requisicao || i.fornecedor), onchange: (e) => { e.target.checked ? st.sel.add(i.chave) : st.sel.delete(i.chave); render(); }})),
          h("td", {}, h("strong", {}, i.despacho || "—"), h("br"), h("small", {}, i.tipo === "agrupado" ? h("a", {href: "#", onclick: (e) => { e.preventDefault(); window.TES_DESPACHOS_UI?.abrirDespacho?.(i.idDespacho); }}, "Agrupado ↗") : "Espontâneo")),
          h("td", {}, i.fornecedor || "—", h("br"), h("small", {}, [i.requisicao, i.empresa].filter(Boolean).join(" · "))),
          h("td", {}, i.conta?.designacao || h("span.dsp-pendente", {}, "sem conta")),
          h("td", {}, i.meio ? i.meio + (i.referencia ? " · " + i.referencia : "") : "—"),
          h("td.num", {}, mt(i.valor)),
          h("td", {}, h("span.pg-fase", {"data-fase": i.fase, title: fase[i.fase][1]}, fase[i.fase][0])),
          h("td", {}, h("span" + (i.diasEspera > 15 ? ".negativo" : ""), {}, i.diasEspera + " dia(s)"), h("br"), h("small", {}, "desde " + dataPt(i.dataReferencia))),
          h("td", {}, sugestao(x, i, i.fase === "por desembolsar" ? null : (s) => registar([i], {data: s.data, movimento: s.id}, null)))))))),
      lista.length > 400 ? h("p.note", {}, "A mostrar 400 de " + lista.length + ".") : null,
      painelSaida(sel, comSug, x));
  }

  // Formulário de saída para as seleccionadas (barra fixa)
  function painelSaida(sel, comSug, x) {
    if (!sel.length) return h("div.dsp-barra-accoes.pg-dica", {}, h("span", {}, "Seleccione as despesas que saíram do banco para registar a saída (uma a uma ou várias com a mesma data)."));
    const f = st.form, contas = contasActivas(), total = sel.reduce((s, i) => s + i.valor, 0);
    const precisamDados = sel.filter((i) => !i.meio || (!i.referencia && i.meio !== "Débito directo") || !i.conta?.idConta || i.fase === "por desembolsar");
    return h("form.dsp-barra-accoes.pg-form", {onsubmit: (e) => { e.preventDefault(); registar(sel, {data: f.data, meio: f.meio, ref: f.ref.trim(), conta: f.conta}, e.submitter); }},
      h("div.pg-form-resumo", {}, h("strong", {}, sel.length + " seleccionada(s)"), h("span", {}, mt(total)), h("button.text-btn", {type: "button", onclick: () => { st.sel.clear(); render(); }}, "Limpar")),
      h("label", {}, "Data da saída", h("input", {type: "date", required: true, value: f.data, onchange: (e) => { f.data = e.target.value; }})),
      h("label", {}, "Meio", h("select", {onchange: (e) => { f.meio = e.target.value; render(); }}, h("option", {value: ""}, precisamDados.length ? "O de cada despesa / escolher…" : "O de cada despesa"), ...P.MEIOS.map((m) => h("option", {value: m, selected: f.meio === m}, m)))),
      h("label", {}, f.meio === "Cheque" ? "Nº do cheque" : "Referência", h("input", {value: f.ref, placeholder: sel.length > 1 ? "A de cada despesa" : "Ex.: 00012345", oninput: (e) => { f.ref = e.target.value; }})),
      h("label", {}, "Conta", h("select", {onchange: (e) => { f.conta = e.target.value; }}, h("option", {value: ""}, "A de cada despesa"), ...contas.map((c) => h("option", {value: c.id, selected: f.conta === c.id}, c.designacao)))),
      h("div.dsp-direita", {},
        comSug.length ? h("button.btn", {type: "button", disabled: !gravavel() || st.ocupado, title: "Cada uma com a data do débito no extracto", onclick: (e) => registarComExtracto(comSug, x, e.currentTarget)}, "Usar o extracto (" + comSug.length + ")") : null,
        h("button.btn.btn-primary", {type: "submit", disabled: !gravavel() || st.ocupado, title: gravavel() ? "" : "Ligue a base de dados com o endpoint da base mãe"}, "Registar saída (" + sel.length + ")")),
      precisamDados.length ? h("p.pg-form-nota", {}, precisamDados.length + " sem meio, referência ou conta: preencha acima (vale para essas).") : null);
  }

  // ---------- Gravação ----------
  async function registar(itens, opcoes, botao) {
    if (!gravavel()) { toast("Ligue a base de dados com o endpoint da base mãe para gravar.", "erro"); return; }
    if (st.ocupado) return;
    const contas = contasActivas(), erros = [];
    const montar = (i) => {
      const cont = opcoes.conta ? contas.find((c) => c.id === opcoes.conta) : i.conta?.idConta ? contas.find((c) => c.id === i.conta.idConta) || {id: i.conta.idConta, designacao: i.conta.designacao || ""} : null;
      const correcao = i.chave.startsWith("pag|");
      const s = {ID_Despesa: i.idDespesa, Data_Saida: opcoes.data, Meio_Pagamento: opcoes.meio || (correcao ? "" : i.meio), Referencia: opcoes.ref || (correcao ? "" : i.referencia), ID_Conta: cont?.id || "", Conta: cont?.designacao || "", Nr_Conta: cont?.numero || "", ID_Movimento: opcoes.movimento || ""};
      if (/^d[eé]bito/i.test(s.Meio_Pagamento)) s.Meio_Pagamento = "Débito directo";
      if (/transf/i.test(s.Meio_Pagamento)) s.Meio_Pagamento = "Transferência";
      if (/cheq/i.test(s.Meio_Pagamento)) s.Meio_Pagamento = "Cheque";
      const e = P.validarSaida(s, {correcao: i.chave.startsWith("pag|")});
      if (i.dataReferencia && opcoes.data < i.dataReferencia && i.tipo === "agrupado") e.push("a saída é anterior ao desembolso (" + dataPt(i.dataReferencia) + ")");
      if (e.length) erros.push((i.requisicao || i.fornecedor || i.idDespesa) + ": " + e.join(", "));
      return s;
    };
    const esp = itens.filter((i) => i.tipo !== "agrupado" || i.chave.startsWith("pag|")).map((i) => montar(i));
    const agr = itens.filter((i) => i.tipo === "agrupado").map((i) => ({i, s: montar(i)}));
    if (erros.length) { toast("Falta informação — " + erros.slice(0, 3).join(" | ") + (erros.length > 3 ? " (e mais " + (erros.length - 3) + ")" : ""), "erro"); return; }
    st.ocupado = true;
    const texto = botao?.textContent;
    if (botao) { botao.disabled = true; botao.textContent = "A gravar…"; }
    let feitas = 0;
    try {
      for (let k = 0; k < esp.length; k += 200) { const r = await ctx().escrever({operacao: "base.registar_saida", id_pedido: crypto.randomUUID(), utilizador: lerNome(), saidas: esp.slice(k, k + 200)}); feitas += r.alterados || 0; }
      const porDespacho = new Map();
      for (const a of agr) porDespacho.set(a.i.idDespacho, (porDespacho.get(a.i.idDespacho) || []).concat([a]));
      for (const [id, lista] of porDespacho) {
        const porDesembolsar = lista.filter((a) => a.i.fase === "por desembolsar");
        if (porDesembolsar.length) await ctx().escrever(D.pedido("desembolsar", {ID_Despacho: id, utilizador: lerNome(), linhas: porDesembolsar.map((a) => ({ID_Despesa: a.s.ID_Despesa, ID_Conta: a.s.ID_Conta, Conta: a.s.Conta, Nr_Conta: a.s.Nr_Conta, Meio_Pagamento: a.s.Meio_Pagamento === "Débito directo" ? "Transferência" : a.s.Meio_Pagamento, Referencia: a.s.Referencia || "Débito directo", Data_Desembolso: a.s.Data_Saida}))}));
        await ctx().escrever(D.pedido("saida", {ID_Despacho: id, utilizador: lerNome(), linhas: lista.map((a) => ({ID_Despesa: a.s.ID_Despesa, Data_Saida: a.s.Data_Saida}))}));
        feitas += lista.length;
      }
      st.sel.clear(); st.form.ref = "";
      if (botao) botao.textContent = "A actualizar…";
      await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]);
      toast(feitas + " saída(s) bancária(s) registada(s).");
    } catch (e) {
      toast("Não gravado: " + e.message + (feitas ? " (" + feitas + " já ficaram gravadas)" : ""), "erro");
    } finally {
      st.ocupado = false;
      if (botao) { botao.disabled = false; botao.textContent = texto; }
      render();
    }
  }
  async function registarComExtracto(itens, x, botao) {
    // Uma gravação por data do extracto
    const porData = new Map();
    for (const i of itens) { const s = x.sugeridos.get(i.chave); if (s && i.fase !== "por desembolsar") porData.set(s.data, (porData.get(s.data) || []).concat([i])); }
    for (const [data, lista] of porData) await registar(lista, {data}, botao);
  }
  const lerNome = () => { try { return JSON.parse(localStorage.getItem(NOME_KEY) || '""') || ""; } catch { return ""; } };

  // ---------- Pagamentos ----------
  function vistaPagamentos(x) {
    const meses = [...new Set(x.lista.map((p) => p.data.slice(0, 7)).filter(Boolean))].sort().reverse();
    const lista = x.lista.filter((p) => filtroTexto(p) && filtroConta(p) && (!st.mes || p.data.slice(0, 7) === st.mes)
      && (!st.filtroPag || (st.filtroPag === "prov" ? p.provisoria : st.filtroPag === "porconc" ? !p.conciliado && !p.provisoria : st.filtroPag === "conc" ? p.conciliado : st.filtroPag === "sug" ? x.sugeridos.has(p.chave) : true)));
    const selP = lista.filter((p) => st.sel.has(p.chave)), comSug = selP.filter((p) => x.sugeridos.has(p.chave));
    const total = lista.reduce((s, p) => s + p.valor, 0);
    const chip = (v, t) => h("button.dsp-fchip" + (st.filtroPag === v ? ".activo" : ""), {type: "button", "aria-pressed": String(st.filtroPag === v), onclick: () => { st.filtroPag = st.filtroPag === v ? "" : v; st.sel.clear(); render(); }}, t);
    const nProv = x.lista.filter((p) => p.provisoria).length, nSug = x.lista.filter((p) => x.sugeridos.has(p.chave)).length;
    const comoItem = (p) => ({...p, tipo: "espontaneo", fase: "aguarda saida", chave: p.chave, dataReferencia: p.dataDespacho});
    return h("div", {},
      barraFiltros([h("select", {"aria-label": "Mês", onchange: (e) => { st.mes = e.target.value; render(); }}, h("option", {value: ""}, "Todos os meses"), ...meses.map((m) => h("option", {value: m, selected: st.mes === m}, m.slice(5) + "/" + m.slice(0, 4)))),
        h("div.dsp-fchips", {}, chip("", "Todos"), chip("prov", "Datas provisórias (" + nProv + ")"), chip("sug", "Provisórias com débito no extracto (" + nSug + ")"), chip("porconc", "Por conciliar"), chip("conc", "Conciliados"))]),
      nProv ? h("div.dsp-aviso", {}, h("strong", {}, nProv + " saída(s) com data provisória"), " (importadas do Mapa de Despachos sem extracto). Confirme a data: ", h("strong", {}, nSug + " têm o débito no extracto"), " — seleccione e use «Usar o extracto», ou indique a data à mão.") : null,
      h("div.table-wrap", {}, h("table.pg-tabela", {},
        h("thead", {}, h("tr", {}, h("th", {}, h("input", {type: "checkbox", "aria-label": "Seleccionar visíveis", checked: lista.length > 0 && lista.slice(0, 400).every((p) => st.sel.has(p.chave)), onchange: (e) => { lista.slice(0, 400).forEach((p) => (e.target.checked ? st.sel.add(p.chave) : st.sel.delete(p.chave))); render(); }})),
          ...["Saída bancária", "Fornecedor / requisição", "Despacho", "Conta", "Meio · referência", "Valor", "Conciliação", "Extracto"].map((t) => h("th", {class: t === "Valor" ? "num" : ""}, t)))),
        h("tbody", {}, ...lista.slice(0, 400).map((p) => h("tr" + (st.sel.has(p.chave) ? ".sel" : ""), {onclick: (e) => { if (e.target.closest("button,input,a")) return; st.sel.has(p.chave) ? st.sel.delete(p.chave) : st.sel.add(p.chave); render(); }},
          h("td", {}, h("input", {type: "checkbox", checked: st.sel.has(p.chave), "aria-label": "Seleccionar", onchange: (e) => { e.target.checked ? st.sel.add(p.chave) : st.sel.delete(p.chave); render(); }})),
          h("td", {}, dataPt(p.data), p.provisoria ? h("span.pg-prov", {title: "Data do despacho, a confirmar"}, "provisória") : null),
          h("td", {}, p.fornecedor || "—", h("br"), h("small", {}, [p.requisicao, p.empresa].filter(Boolean).join(" · "))),
          h("td", {}, p.despachoAgrupado ? [h("strong", {}, p.despachoAgrupado), h("br"), h("small", {}, p.despacho)] : p.despacho || "—"),
          h("td", {}, p.conta?.designacao || h("span.dsp-pendente", {}, "sem conta")),
          h("td", {}, p.meio ? p.meio + (p.referencia ? " · " + p.referencia : "") : "—"),
          h("td.num", {}, mt(p.valor)),
          h("td", {}, p.conciliado ? h("span.pg-conc", {}, "✓ " + dataPt(p.conciliacao.data)) : h("span.pg-semconc", {}, "Por conciliar")),
          h("td", {}, p.provisoria ? sugestao(x, p, (s) => registar([comoItem(p)], {data: s.data, movimento: s.id}, null)) : h("span.pg-sem", {}, "—"))))),
        h("tfoot", {}, h("tr", {}, h("td", {colSpan: 6}, lista.length + " pagamento(s)" + (lista.length > 400 ? " (a mostrar 400)" : "")), h("td.num", {}, h("strong", {}, mt(total))), h("td", {colSpan: 2}))))),
      h("div.dsp-barra-accoes", {},
        h("div", {}, h("button.btn", {type: "button", onclick: () => exportar(lista)}, "Exportar CSV")),
        selP.length ? h("div.dsp-direita", {},
          h("span", {}, selP.length + " seleccionado(s) · " + mt(selP.reduce((s, p) => s + p.valor, 0))),
          comSug.length ? h("button.btn", {type: "button", disabled: !gravavel() || st.ocupado, onclick: (e) => registarComExtracto(comSug.map(comoItem), x, e.currentTarget)}, "Usar o extracto (" + comSug.length + ")") : null,
          h("label.dsp-inline", {}, "Data ", h("input", {type: "date", value: st.form.data, onchange: (e) => { st.form.data = e.target.value; }})),
          h("button.btn.btn-primary", {type: "button", disabled: !gravavel() || st.ocupado, onclick: (e) => registar(selP.map(comoItem), {data: st.form.data}, e.currentTarget)}, "Corrigir data da saída")) : h("small.note", {}, "Seleccione pagamentos para confirmar ou corrigir a data da saída.")));
  }
  function exportar(lista) {
    const cols = ["Saída bancária", "Provisória", "Fornecedor", "Requisição", "Empresa", "Despacho", "Despacho agrupado", "Conta", "Meio", "Referência", "Valor", "Conciliado", "Data no banco"];
    const enc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const linhas = lista.map((p) => [p.data, p.provisoria ? "sim" : "", p.fornecedor, p.requisicao, p.empresa, p.despacho, p.despachoAgrupado, p.conta?.designacao || "", p.meio, p.referencia, String(p.valor).replace(".", ","), p.conciliado ? "sim" : "", p.conciliacao?.data || ""]);
    const a = h("a", {href: URL.createObjectURL(new Blob(["﻿" + [cols, ...linhas].map((l) => l.map(enc).join(";")).join("\r\n")], {type: "text/csv;charset=utf-8"})), download: "pagamentos-e-saidas.csv"});
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Cheques ----------
  function vistaCheques(x) {
    const estados = ["Em circulação", "Data provisória", "Debitado", "Conciliado"];
    const lista = x.chs.filter((c) => filtroTexto({...c, referencia: c.numero}) && filtroConta(c) && (!st.filtroCheque || c.estado === st.filtroCheque));
    const chip = (v, t) => h("button.dsp-fchip" + (st.filtroCheque === v ? ".activo" : ""), {type: "button", "aria-pressed": String(st.filtroCheque === v), onclick: () => { st.filtroCheque = st.filtroCheque === v ? "" : v; render(); }}, t);
    const antigos = x.chs.filter((c) => c.estado === "Em circulação" && c.dias > 30);
    return h("div", {},
      barraFiltros(h("div.dsp-fchips", {}, chip("", "Todos"), ...estados.map((e) => chip(e, e + " (" + x.chs.filter((c) => c.estado === e).length + ")")))),
      antigos.length ? h("p.dsp-alerta", {}, "⚠ " + antigos.length + " cheque(s) emitidos há mais de 30 dias sem débito no banco (" + mt(antigos.reduce((s, c) => s + c.valor, 0)) + "). Confirme com o beneficiário ou com o banco.") : null,
      h("div.table-wrap", {}, h("table.pg-tabela", {},
        h("thead", {}, h("tr", {}, ...["Nº do cheque", "Conta", "Beneficiário", "Despacho", "Valor", "Emitido", "Debitado", "Estado", "Dias"].map((t) => h("th", {class: t === "Valor" ? "num" : ""}, t)))),
        h("tbody", {}, ...(lista.length ? lista.slice(0, 400).map((c) => h("tr", {},
          h("td", {}, h("strong", {}, c.numero)), h("td", {}, c.conta?.designacao || "—"), h("td", {}, c.fornecedor || "—"), h("td", {}, c.despacho || "—"), h("td.num", {}, mt(c.valor)),
          h("td", {}, dataPt(c.emitido)), h("td", {}, dataPt(c.debitado)), h("td", {}, h("span.pg-cheque", {"data-estado": c.estado}, c.estado)),
          h("td", {}, c.estado === "Em circulação" || c.estado === "Data provisória" ? h("span" + (c.dias > 30 ? ".negativo" : ""), {}, c.dias + " dia(s)") : "—")))
          : [h("tr", {}, h("td", {colSpan: 9, class: "empty"}, "Sem cheques com estes filtros."))])))));
  }

  // ---------- Eventos ----------
  document.querySelectorAll("[data-pg-tab]").forEach((b) => b.addEventListener("click", () => { st.tab = b.dataset.pgTab; st.sel.clear(); render(); }));
  $("pg-actualizar").addEventListener("click", async (e) => { e.currentTarget.disabled = true; try { await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]); } finally { e.currentTarget.disabled = false; render(); } });
  document.addEventListener("tes:contexto", render);
  document.querySelectorAll('[data-view="pagamentos"]').forEach((b) => b.addEventListener("click", () => setTimeout(render, 0)));
  window.TES_PAGAMENTOS_UI = Object.freeze({render: () => { render.forcar = true; render(); render.forcar = false; }});
})();
