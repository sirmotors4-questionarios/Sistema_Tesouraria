/* Despachos — interface. Agrupados (arrastar e largar, ciclo Direcção → desembolso → saída bancária), espontâneos e
 * saldos das contas. Lê as despesas e a base mãe pelo app.js (TES_CONTEXTO); grava pelo Office Script («base.despacho»,
 * «base.configurar»). Sem ligação de escrita funciona em modo local (só neste navegador), com as mesmas regras. */
(() => {
  "use strict";
  const D = window.TES_DESPACHOS;
  const $ = (id) => document.getElementById(id);
  if (!D || !$("dsp-agrupados")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], temTabela: () => false, contas: () => [], empresas: () => [], escritaDisponivel: () => false};
  const LOCAL_KEY = "sir.tesouraria.despachos.local.v1", CORES_KEY = "sir.tesouraria.despachos.cores.v1", NOME_KEY = "sir.tesouraria.despachos.aprovador.v1";
  const hoje = () => new Date().toLocaleDateString("en-CA");
  const fmt = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (n) => fmt.format(Number(n) || 0) + " MT";
  const dataPt = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
  const lerLS = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v ?? def; } catch { return def; } };
  const gravarLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  // Elemento: h("div.classe", {atributos}, filhos…)
  function h(tag, attrs, ...filhos) {
    const [nome, ...classes] = tag.split(".");
    const el = document.createElement(nome || "div");
    if (classes.length) el.className = classes.join(" ");
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k in el && k !== "list" && typeof v !== "string") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) el.append(f instanceof Node ? f : String(f));
    return el;
  }
  const put = (el, ...filhos) => el.replaceChildren(...filhos.flat().filter((f) => f !== null && f !== undefined && f !== false));
  function toast(msg, tipo = "ok") {
    const t = $("dsp-toast");
    t.textContent = msg; t.dataset.tipo = tipo; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, tipo === "erro" ? 9000 : 4000);
  }

  // ---------- Estado ----------
  const st = {
    tab: "agrupados", filtroEstado: "", busca: "",
    aberto: null,            // id do despacho em trabalho (ou "novo")
    rascunho: null,          // {id, data, descricao, observacoes, ids: []}
    selPend: new Set(), selLinhas: new Set(),
    filtros: {texto: "", empresa: "", tipo: "", ordem: "prioridade"},
    aprovacao: new Map(),    // idDespesa → {aprovar, motivo}
    ocupado: false,
  };
  let local = lerLS(LOCAL_KEY, {despachos: [], lancamentos: []});
  const remoto = () => ctx().ligado() && ctx().temTabela("tbl_Despachos") && ctx().escritaDisponivel();

  function empresas() {
    const e = ctx().empresas().map((x) => ({...x, observacoes: (ctx().tabela("tblEmpresas").find((t) => String(t.ID_Empresa || "").trim() === x.id) || {}).Observacoes || ""}));
    if (e.length) return e;
    const nomes = [...new Set(ctx().registos().map((r) => r.empresa).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
    return nomes.map((n) => ({id: n, nome: n, abreviado: "", observacoes: ""}));
  }
  function cores() { return {...D.coresDaConfiguracao(ctx().tabela("tblConfiguracoes")), ...lerLS(CORES_KEY, {})}; }
  const corDe = (empresa) => D.corDaEmpresa(empresa, cores(), empresas());

  function despachos() {
    return remoto() ? D.despachosDaBase(ctx().tabela("tbl_Despachos"), ctx().tabela("tbl_DespachoLinhas")) : local.despachos;
  }
  // Despesas com os campos do despacho actualizados pelo modo local
  function registos() {
    const emp = empresas();
    const sobre = remoto() ? new Map() : new Map(local.lancamentos);
    return ctx().registos().map((r) => {
      const o = sobre.get(String(r.idDocumento)) || {};
      return {...r, ...o, empresaOficial: D.empresaOficial(r.empresa, emp)};
    });
  }
  const porId = () => new Map(registos().map((r) => [String(r.idDocumento), r]));
  const despachoAberto = () => (st.aberto && st.aberto !== "novo" ? despachos().find((d) => d.id === st.aberto) : null);

  // ---------- Gravação ----------
  async function executar(pedido, botao, sucesso) {
    if (st.ocupado) return false;
    const d = despachos().find((x) => x.id === (pedido.ID_Despacho || pedido.despacho?.ID_Despacho)) || null;
    const erros = D.validar(d, pedido, registos());
    if (erros.length) { toast(erros.slice(0, 3).join(" "), "erro"); return false; }
    st.ocupado = true;
    const texto = botao?.textContent;
    if (botao) { botao.disabled = true; botao.textContent = "A gravar…"; }
    try {
      if (remoto()) {
        const r = await ctx().escrever({...pedido, utilizador: lerLS(NOME_KEY, "")});
        await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]);
        toast(sucesso || r.mensagem || "Gravado.");
      } else {
        const res = D.aplicar({despachos: local.despachos, lancamentos: new Map(local.lancamentos)}, pedido, {registos: registos()});
        if (!res.ok) { toast(res.erros.join(" "), "erro"); return false; }
        local = {despachos: res.estado.despachos, lancamentos: [...res.estado.lancamentos]};
        gravarLS(LOCAL_KEY, local);
        toast((sucesso || "Gravado.") + " (modo local, só neste navegador)");
      }
      return true;
    } catch (e) {
      toast("Não gravado: " + e.message, "erro");
      return false;
    } finally {
      st.ocupado = false;
      if (botao) { botao.disabled = false; botao.textContent = texto; }
      render();
    }
  }

  // ---------- Elementos comuns ----------
  function pillEmpresa(nome) {
    const cor = corDe(nome);
    return h("span.dsp-emp", {style: {background: cor, color: D.textoSobre(cor)}, title: "Empresa"}, D.empresaOficial(nome, empresas()) || "Sem empresa");
  }
  function badgeTipo(tipo) {
    const t = D.tipoCusto(tipo);
    return h("span.dsp-tipo." + t.classe, {title: t.nome}, t.codigo === "?" ? "—" : t.nome);
  }
  function estadoBadge(estado) { return h("span.dsp-estado", {"data-estado": estado}, estado); }

  function cartao(r, {noDespacho = false, linha = null, arrastavel = true} = {}) {
    const id = String(r.idDocumento || linha?.idDespesa);
    const selec = noDespacho ? st.selLinhas : st.selPend;
    const cor = corDe(r.empresa || linha?.empresa);
    const el = h("article.dsp-card", {draggable: arrastavel ? "true" : "false", tabIndex: 0, "data-id": id, style: {borderLeftColor: cor},
      "aria-label": (r.requisicao || linha?.requisicao || "") + " · " + (r.fornecedor || linha?.fornecedor || "") + " · " + mt(r.valor ?? linha?.valor),
      onclick: (e) => { if (!e.target.closest("button,input")) abrirFicha(id); },
      onkeydown: (e) => { if (e.key === "Enter") abrirFicha(id); if (e.key === " " && arrastavel) { e.preventDefault(); mover([id], !noDespacho); } }});
    if (arrastavel) {
      el.addEventListener("dragstart", (e) => {
        const ids = selec.has(id) ? [...selec] : [id];
        e.dataTransfer.setData("text/plain", JSON.stringify({ids, de: noDespacho ? "despacho" : "pendentes"}));
        e.dataTransfer.effectAllowed = "move";
        el.classList.add("arrastar");
        if (ids.length > 1) { const g = h("div.dsp-arrastar-n", {}, ids.length + " despesas"); document.body.append(g); e.dataTransfer.setDragImage(g, 10, 10); setTimeout(() => g.remove(), 0); }
      });
      el.addEventListener("dragend", () => el.classList.remove("arrastar"));
    }
    const caixa = arrastavel ? h("input", {type: "checkbox", checked: selec.has(id), "aria-label": "Seleccionar", onchange: (e) => { e.target.checked ? selec.add(id) : selec.delete(id); renderEtapa(); }}) : null;
    const botao = arrastavel ? h("button.dsp-mover", {type: "button", title: noDespacho ? "Retirar do despacho" : "Adicionar ao despacho", "aria-label": noDespacho ? "Retirar do despacho" : "Adicionar ao despacho", onclick: () => mover([id], !noDespacho)}, noDespacho ? "×" : "+") : null;
    el.append(
      h("div.dsp-card-topo", {}, caixa, h("span.dsp-req", {}, r.requisicao || linha?.requisicao || "Sem requisição"), pillEmpresa(r.empresa || linha?.empresa), botao),
      h("div.dsp-forn", {}, r.fornecedor || linha?.fornecedor || "—"),
      r.descricao ? h("div.dsp-desc", {title: r.descricao}, r.descricao) : null,
      h("div.dsp-card-base", {}, h("strong", {}, mt(r.valor ?? linha?.valor)), badgeTipo(r.tipoCusto || linha?.tipoCusto),
        r.prioridade ? h("span.dsp-prio", {title: "Prioridade"}, "P" + r.prioridade) : null, r.data ? h("span.dsp-data", {}, dataPt(r.data)) : null),
    );
    const falta = window.TES_CONFORMIDADE && r.idDocumento ? window.TES_CONFORMIDADE.emFalta(r) : [];
    if (falta.length && !linha?.estado?.match(/Paga|Desembolsada/)) el.append(h("div.dsp-incompleta", {title: "Obrigatório antes de despachar"}, "⚑ Incompleta: falta " + falta.join(", ")));
    if (linha && linha.estado && linha.estado !== D.LINHA.incluida) el.append(h("div.dsp-linha-estado", {"data-estado": linha.estado}, linha.estado + (linha.referencia ? " · " + linha.meio + " " + linha.referencia : "") + (linha.dataSaida ? " · saída " + dataPt(linha.dataSaida) : "")));
    return el;
  }

  function zona(el, destinoDespacho) {
    el.addEventListener("dragover", (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; el.classList.add("alvo"); });
    el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("alvo"); });
    el.addEventListener("drop", (e) => {
      e.preventDefault(); el.classList.remove("alvo");
      let dados; try { dados = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
      if ((dados.de === "despacho") === destinoDespacho) return;
      mover(dados.ids, destinoDespacho);
    });
  }
  // Mover despesas entre as pendentes e o despacho em preparação
  function mover(ids, paraDespacho) {
    const r = st.rascunho;
    if (!r) return;
    if (paraDespacho) { for (const id of ids) if (!r.ids.includes(id)) r.ids.push(id); ids.forEach((id) => st.selPend.delete(id)); }
    else { r.ids = r.ids.filter((id) => !ids.includes(id)); ids.forEach((id) => st.selLinhas.delete(id)); }
    renderTrabalho();
    const n = ids.length;
    $("dsp-etapa").querySelector(".dsp-anuncio")?.replaceChildren(n + (n === 1 ? " despesa " : " despesas ") + (paraDespacho ? "adicionada(s) ao despacho." : "devolvida(s) às pendentes."));
  }

  // ---------- Ficha (pop-up) ----------
  function abrirFicha(id) {
    const r = porId().get(id) || {};
    const d = despachos().find((x) => x.linhas.some((l) => l.idDespesa === id && l.estado !== D.LINHA.retirada && x.estado !== "Anulado"));
    const l = d?.linhas.find((x) => x.idDespesa === id);
    $("dsp-ficha-sub").textContent = "REQUISIÇÃO " + (r.requisicao || l?.requisicao || "");
    $("dsp-ficha-titulo").textContent = r.fornecedor || l?.fornecedor || "Despesa";
    const campo = (rotulo, valor, largo) => (valor === undefined || valor === null || valor === "" ? null : h("div" + (largo ? ".largo" : ""), {}, h("dt", {}, rotulo), h("dd", {}, valor)));
    const corpo = $("dsp-ficha-corpo");
    put(corpo, 
      h("div.dsp-ficha-destaque", {}, h("strong", {}, mt(r.valor ?? l?.valor)), pillEmpresa(r.empresa || l?.empresa), badgeTipo(r.tipoCusto || l?.tipoCusto), estadoBadge(r.estado || "—")),
      h("dl.dsp-ficha-dados", {},
        campo("Requisição", r.requisicao || l?.requisicao), campo("Nr", r.nr || l?.nr), campo("Data", dataPt(r.data)),
        campo("Empresa", r.empresaOficial || r.empresa), campo("Sector", r.sector), campo("Departamento", r.departamento),
        campo("Requisitado por", r.requisitadoPor), campo("Fornecedor", r.fornecedor || l?.fornecedor), campo("Categoria", r.categoria),
        campo("Tipo de custo", D.tipoCusto(r.tipoCusto || l?.tipoCusto).nome), campo("Regularidade", r.regularidade), campo("Prioridade", r.prioridade),
        campo("Descrição", r.descricao, true), campo("Observações", r.observacoes, true)),
      d ? h("div.dsp-ficha-despacho", {}, h("h4", {}, "Despacho " + (d.numero || "(por numerar)")),
        h("dl.dsp-ficha-dados", {}, campo("Estado do despacho", d.estado), campo("Data do despacho", dataPt(d.data)), campo("Situação da despesa", l.estado),
          campo("Meio", l.meio), campo(l.meio === "Cheque" ? "Nº do cheque" : "Código da transferência", l.referencia), campo("Conta", l.conta),
          campo("Data do desembolso", l.dataDesembolso && dataPt(l.dataDesembolso)), campo("Saída bancária", l.dataSaida && dataPt(l.dataSaida)), campo("Motivo", l.motivo, true)))
        : r.despacho ? h("p.note", {}, "Despacho espontâneo " + r.despacho + (r.dataSaida ? " · saída bancária " + dataPt(r.dataSaida) : " · a aguardar saída bancária")) : null,
    );
    const accoes = $("dsp-ficha-accoes");
    put(accoes);
    const emPrep = st.rascunho && despachoEditavel();
    if (emPrep && st.rascunho.ids.includes(id)) accoes.append(h("button.btn", {type: "button", onclick: () => { mover([id], false); $("dsp-ficha").close(); }}, "Retirar do despacho"));
    else if (emPrep && D.despesasPendentes([r], despachos()).length) accoes.append(h("button.btn.btn-primary", {type: "button", onclick: () => { mover([id], true); $("dsp-ficha").close(); }}, "+ Adicionar ao despacho"));
    if (D.despesasPendentes([r], despachos()).length && ctx().abrirDespesa) accoes.append(h("button.btn", {type: "button", title: "Abre a ficha da despesa para emitir um despacho só desta despesa", onclick: () => { $("dsp-ficha").close(); ctx().abrirDespesa(r.id); }}, "⚡ Despacho espontâneo"));
    accoes.append(h("button.btn", {type: "submit"}, "Fechar"));
    $("dsp-ficha").showModal();
  }

  // ---------- Lista de despachos agrupados ----------
  function renderLista() {
    const todos = despachos();
    const filtro = $("dsp-filtro-estados");
    put(filtro, ...[{estado: "", nome: "Todos"}, ...D.ETAPAS.map((e) => ({estado: e.estado, nome: e.estado})), {estado: "Anulado", nome: "Anulados"}].map((e) => {
      const lista = todos.filter((d) => (e.estado ? d.estado === e.estado : d.estado !== "Anulado"));
      const total = lista.reduce((s, d) => s + D.resumo(d).total, 0);
      return h("button.dsp-chip" + (st.filtroEstado === e.estado ? ".activo" : ""), {type: "button", "data-estado": e.estado, "aria-pressed": String(st.filtroEstado === e.estado),
        onclick: () => { st.filtroEstado = e.estado; renderLista(); }}, h("span", {}, e.nome), h("b", {}, String(lista.length)), e.estado !== "Anulado" && lista.length ? h("small", {}, mt(total)) : null);
    }));
    const k = st.busca.toLowerCase();
    const lista = todos.filter((d) => (st.filtroEstado ? d.estado === st.filtroEstado : d.estado !== "Anulado"))
      .filter((d) => !k || [d.numero, d.descricao, d.estado, ...d.linhas.map((l) => l.empresa + " " + l.fornecedor + " " + l.requisicao)].join(" ").toLowerCase().includes(k));
    const cont = $("dsp-lista");
    const doMapa = pendentesDoMapa();
    const banner = doMapa.length ? h("div.dsp-aviso.dsp-mapa-aviso", {}, h("span", {}, "O histórico do Mapa de Despachos tem ", h("strong", {}, doMapa.length + " dia(s) com várias despesas"),
      " (" + doMapa.reduce((n, d) => n + d.linhas.length, 0) + " despesas) ainda sem despacho agrupado. Cada despesa mantém o seu nº; o despacho do dia recebe um nº próprio."),
      h("button.btn.btn-primary.dsp-btn-peq", {type: "button", onclick: (e) => criarDoMapa(e.currentTarget)}, "Criar " + doMapa.length + " despachos agrupados")) : null;
    $("dsp-mapa-aviso")?.remove();
    if (banner) { banner.id = "dsp-mapa-aviso"; cont.before(banner); }
    if (!lista.length) {
      put(cont, h("div.dsp-vazio", {}, h("strong", {}, todos.length ? "Nenhum despacho nesta etapa." : "Ainda não há despachos agrupados."),
        h("p", {}, "Crie um despacho e arraste para ele as despesas pendentes."), h("button.btn.btn-primary", {type: "button", onclick: novo}, "+ Novo despacho agrupado")));
      return;
    }
    put(cont, ...lista.map((d) => {
      const r = D.resumo(d), et = D.etapa(d);
      const prox = {"Em preparação": "Continuar a agrupar", "Por Aprovar": "Registar aprovação", "Aprovado": "Registar desembolso", "Desembolsado": "Confirmar saída bancária"}[d.estado];
      return h("button.dsp-item", {type: "button", onclick: () => abrir(d.id)},
        h("div.dsp-item-a", {}, h("strong", {}, d.numero || "Sem nº"), h("span", {}, dataPt(d.data)), d.descricao ? h("em", {}, d.descricao) : null),
        h("div.dsp-item-b", {}, estadoBadge(d.estado), h("div.dsp-mini", {"aria-label": "Etapa " + (et + 1) + " de " + D.ETAPAS.length}, ...D.ETAPAS.map((_, i) => h("i" + (i <= et ? ".feito" : ""))))),
        h("div.dsp-item-c", {}, ...r.porEmpresa.map((e) => h("span.dsp-ponto", {style: {background: corDe(e.empresa)}, title: e.empresa + ": " + mt(e.total)}))),
        h("div.dsp-item-d", {}, h("strong", {}, mt(r.total)), h("small", {}, r.n + " despesa(s)" + (d.estado === "Desembolsado" || d.estado === "Aprovado" ? " · " + r.desembolsadas + "/" + r.n + " desembolsadas · " + r.pagas + "/" + r.n + " saídas" : ""))),
        prox ? h("span.dsp-item-accao", {}, prox + " →") : h("span.dsp-item-accao.fim", {}, "Ver"));
    }));
  }

  // ---------- Despachos agrupados do histórico do mapa ----------
  function pendentesDoMapa() {
    const M = window.TES_MAPA, hist = ctx().tabela("tbl_MapaDespachos");
    if (!M || !remoto() || !hist.length) return [];
    return M.despachosDoHistorico(hist, {registos: registos(), contas: ctx().contas(), agrupadas: D.despesasAgrupadas(despachos()), existentes: new Set(despachos().map((d) => d.id))});
  }
  async function criarDoMapa(botao, silencioso) {
    const lista = pendentesDoMapa();
    if (!lista.length || st.ocupado) return 0;
    st.ocupado = true;
    const texto = botao?.textContent;
    if (botao) { botao.disabled = true; botao.textContent = "A criar…"; }
    let n = 0;
    try {
      for (let i = 0; i < lista.length; i += 40) {
        const r = await ctx().escrever({operacao: "base.despachos_historico", id_pedido: crypto.randomUUID(), despachos: lista.slice(i, i + 40), utilizador: lerLS(NOME_KEY, "")});
        n += r.novos || 0;
        if (botao) botao.textContent = "A criar… " + Math.min(i + 40, lista.length) + "/" + lista.length;
      }
      await ctx().recarregarBase?.();
      if (!silencioso) toast(n + " despacho(s) agrupado(s) criados a partir do mapa.");
    } catch (e) { toast("Não gravado: " + e.message, "erro"); }
    finally { st.ocupado = false; if (botao) { botao.disabled = false; botao.textContent = texto; } render(); }
    return n;
  }

  // ---------- Área de trabalho ----------
  function novo() {
    st.aberto = "novo";
    st.rascunho = {id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())), data: hoje(), descricao: "", observacoes: "", ids: [], gravado: null};
    st.selPend.clear(); st.selLinhas.clear();
    renderTrabalho();
  }
  function abrir(id) {
    const d = despachos().find((x) => x.id === id);
    if (!d) return;
    st.aberto = id;
    const ids = d.linhas.filter((l) => l.estado !== D.LINHA.retirada).map((l) => l.idDespesa);
    st.rascunho = {id, data: d.data || hoje(), descricao: d.descricao, observacoes: d.observacoes, ids, gravado: JSON.stringify([d.data, d.descricao, d.observacoes, ids])};
    st.selPend.clear(); st.selLinhas.clear(); st.aprovacao.clear();
    renderTrabalho();
  }
  function fechar() {
    if (sujo() && !confirm("Há alterações por guardar neste despacho. Sair sem guardar?")) return;
    st.aberto = null; st.rascunho = null;
    render();
  }
  const despachoEditavel = () => st.aberto === "novo" || despachoAberto()?.estado === "Em preparação";
  const sujo = () => !!st.rascunho && despachoEditavel() && JSON.stringify([st.rascunho.data, st.rascunho.descricao, st.rascunho.observacoes, st.rascunho.ids]) !== st.rascunho.gravado && (st.aberto !== "novo" || st.rascunho.ids.length > 0);

  function renderTrabalho() {
    const emTrabalho = !!st.aberto;
    $("dsp-lista-vista").hidden = emTrabalho; $("dsp-trabalho").hidden = !emTrabalho;
    if (!emTrabalho) return;
    const d = despachoAberto(), estado = d?.estado || "Em preparação";
    $("dsp-cab-numero").textContent = d?.numero ? "Despacho " + d.numero : "Novo despacho agrupado";
    $("dsp-cab-tipo").textContent = /mapa/i.test(d?.tipo || "") ? "DESPACHO AGRUPADO · MAPA DE DESPACHOS" : "DESPACHO AGRUPADO";
    $("dsp-cab-estado").textContent = estado; $("dsp-cab-estado").dataset.estado = estado;
    $("dsp-sujo").hidden = !sujo();
    const et = d ? D.etapa(d) : 0;
    put($("dsp-stepper"), ...D.ETAPAS.map((e, i) => h("li" + (i < et || estado === "Finalizado" ? ".feito" : i === et ? ".actual" : ""), {"aria-current": i === et ? "step" : null},
      h("b", {}, i < et || estado === "Finalizado" ? "✓" : String(i + 1)), h("span", {}, e.nome), h("small", {}, e.texto))));
    if (estado === "Anulado") put($("dsp-stepper"), h("li.anulado", {}, h("b", {}, "×"), h("span", {}, "Anulado"), h("small", {}, "As despesas voltaram a pendentes")));
    const editavel = despachoEditavel();
    for (const [id, campo] of [["dsp-data", "data"], ["dsp-descricao", "descricao"], ["dsp-obs", "observacoes"]]) {
      const el = $(id);
      if (document.activeElement !== el) el.value = st.rascunho[campo] || "";
      el.disabled = !editavel;
    }
    renderEtapa();
  }
  function renderEtapa() {
    const d = despachoAberto(), estado = d?.estado || "Em preparação";
    $("dsp-sujo").hidden = !sujo();
    const alvo = $("dsp-etapa");
    if (estado === "Em preparação") put(alvo, etapaAgrupar(d));
    else if (estado === "Por Aprovar") put(alvo, etapaAprovar(d));
    else if (estado === "Aprovado" || estado === "Desembolsado") put(alvo, etapaDesembolso(d));
    else put(alvo, etapaResumo(d));
  }

  function resumoBarra(linhas) {
    const total = linhas.reduce((s, l) => s + (Number(l.valor) || 0), 0);
    const porEmp = new Map(), porTipo = {F: 0, V: 0, A: 0, "?": 0};
    for (const l of linhas) { porEmp.set(l.empresa, (porEmp.get(l.empresa) || 0) + (Number(l.valor) || 0)); porTipo[D.tipoCusto(l.tipoCusto).codigo] += Number(l.valor) || 0; }
    const pct = (v) => (total ? Math.max(1.5, (v / total) * 100) : 0) + "%";
    return h("div.dsp-resumo", {},
      h("div.dsp-resumo-total", {}, h("small", {}, linhas.length + (linhas.length === 1 ? " despesa" : " despesas")), h("strong", {}, mt(total))),
      total ? h("div.dsp-barra", {title: "Por empresa"}, ...[...porEmp].map(([e, v]) => h("i", {style: {width: pct(v), background: corDe(e)}, title: D.empresaOficial(e, empresas()) + ": " + mt(v)}))) : null,
      total ? h("div.dsp-legenda", {}, ...[...porEmp].map(([e, v]) => h("span", {}, h("i", {style: {background: corDe(e)}}), D.empresaOficial(e, empresas()) + " " + mt(v)))) : null,
      total ? h("div.dsp-legenda", {}, h("span", {}, h("b.dsp-tipo.fixo", {}, "Fixo"), " " + mt(porTipo.F)), h("span", {}, h("b.dsp-tipo.variavel", {}, "Variável"), " " + mt(porTipo.V)),
        porTipo.A ? h("span", {}, h("b.dsp-tipo.acerto", {}, "Acerto"), " " + mt(porTipo.A)) : null, porTipo["?"] ? h("span", {}, "Sem tipo " + mt(porTipo["?"])) : null) : null);
  }

  // Etapa 1: agrupar (arrastar e largar)
  function etapaAgrupar(d) {
    const mapa = porId();
    const pend = D.despesasPendentes(registos(), despachos().filter((x) => x.id !== st.rascunho.id)).filter((r) => !st.rascunho.ids.includes(String(r.idDocumento)));
    const lista = D.filtrarPendentes(pend, st.filtros);
    const noDesp = st.rascunho.ids.map((id) => {
      const l = d?.linhas.find((x) => x.idDespesa === id) || {};
      const r = mapa.get(id) || {idDocumento: id, requisicao: l.requisicao, empresa: l.empresa, fornecedor: l.fornecedor, valor: l.valor, tipoCusto: l.tipoCusto};
      return r;
    });
    const emps = [...new Set(pend.map((r) => r.empresaOficial).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
    const f = st.filtros;
    const filtroBtn = (rotulo, activo, fn, cor) => h("button.dsp-fchip" + (activo ? ".activo" : ""), {type: "button", "aria-pressed": String(activo), onclick: fn, style: cor ? {"--cor": cor} : null}, cor ? h("i", {style: {background: cor}}) : null, rotulo);
    const fonte = h("section.dsp-coluna.dsp-fonte", {"aria-label": "Despesas pendentes"},
      h("header", {}, h("div", {}, h("h4", {}, "Despesas pendentes"), h("small", {}, lista.length + " de " + pend.length + " · " + mt(lista.reduce((s, r) => s + (Number(r.valor) || 0), 0)))),
        st.selPend.size ? h("button.btn.btn-primary.dsp-btn-peq", {type: "button", onclick: () => mover([...st.selPend], true)}, "Adicionar " + st.selPend.size + " →")
          : lista.length ? h("button.btn.dsp-btn-peq", {type: "button", title: "Seleccionar todas as despesas visíveis", onclick: () => { lista.forEach((r) => st.selPend.add(String(r.idDocumento))); renderEtapa(); }}, "Seleccionar visíveis") : null),
      h("div.dsp-filtros", {},
        h("input", {type: "search", placeholder: "Procurar requisição, fornecedor, descrição…", value: f.texto, "aria-label": "Procurar despesas pendentes",
          oninput: (e) => { f.texto = e.target.value; const pos = e.target.selectionStart; renderEtapa(); const n = $("dsp-etapa").querySelector(".dsp-filtros input"); n.focus(); n.setSelectionRange(pos, pos); }}),
        h("div.dsp-fchips", {}, filtroBtn("Todas", !f.empresa, () => { f.empresa = ""; renderEtapa(); }), ...emps.map((e) => filtroBtn(e, f.empresa === e, () => { f.empresa = f.empresa === e ? "" : e; renderEtapa(); }, corDe(e)))),
        h("div.dsp-fchips", {}, filtroBtn("Fixos e variáveis", !f.tipo, () => { f.tipo = ""; renderEtapa(); }), filtroBtn("Só fixos", f.tipo === "F", () => { f.tipo = f.tipo === "F" ? "" : "F"; renderEtapa(); }),
          filtroBtn("Só variáveis", f.tipo === "V", () => { f.tipo = f.tipo === "V" ? "" : "V"; renderEtapa(); }),
          h("label.dsp-ordem", {}, "Ordenar ", h("select", {onchange: (e) => { f.ordem = e.target.value; renderEtapa(); }}, ...[["prioridade", "Prioridade"], ["data", "Mais antigas"], ["valor", "Maior valor"], ["fornecedor", "Fornecedor"]].map(([v, t]) => h("option", {value: v, selected: f.ordem === v}, t)))))),
      h("div.dsp-cartoes", {}, ...(lista.length ? lista.slice(0, 300).map((r) => cartao(r)) : [h("p.dsp-vazio-peq", {}, pend.length ? "Nenhuma despesa corresponde aos filtros." : "Não há despesas pendentes por agrupar.")])),
      lista.length > 300 ? h("p.note", {}, "A mostrar 300 de " + lista.length + ". Use a pesquisa ou os filtros.") : null);
    const destino = h("section.dsp-coluna.dsp-destino", {"aria-label": "Despesas neste despacho"},
      h("header", {}, h("div", {}, h("h4", {}, "Neste despacho"), h("small", {}, "Arraste para aqui, ou use +")),
        st.selLinhas.size ? h("button.btn.dsp-btn-peq", {type: "button", onclick: () => mover([...st.selLinhas], false)}, "← Retirar " + st.selLinhas.size) : null),
      noDesp.length ? resumoBarra(noDesp.map((r) => ({valor: r.valor, empresa: r.empresa, tipoCusto: r.tipoCusto}))) : null,
      h("div.dsp-cartoes", {}, ...(noDesp.length ? noDesp.map((r) => cartao(r, {noDespacho: true})) : [h("div.dsp-largar", {}, h("span", {}, "⇣"), h("strong", {}, "Largue aqui as despesas a pagar"), h("small", {}, "Pode seleccionar várias e arrastá-las juntas."))])));
    zona(fonte, false); zona(destino, true);
    const podeEnviar = st.rascunho.ids.length > 0;
    return h("div", {},
      h("div.dsp-quadro", {}, fonte, destino),
      h("p.dsp-anuncio.sr-only", {"aria-live": "polite"}),
      h("div.dsp-barra-accoes", {},
        d ? h("button.btn.dsp-perigo", {type: "button", onclick: (e) => { if (confirm("Anular o despacho " + d.numero + "? As despesas voltam a pendentes.")) executar(D.pedido("anular", {ID_Despacho: d.id}), e.currentTarget, "Despacho anulado.").then((ok) => ok && fechar()); }}, "Anular despacho") : h("span"),
        h("div.dsp-direita", {},
          h("button.btn", {type: "button", disabled: !podeEnviar && !d, onclick: (e) => guardar(e.currentTarget)}, "Guardar rascunho"),
          h("button.btn.btn-primary", {type: "button", disabled: !podeEnviar, title: podeEnviar ? "" : "Adicione pelo menos uma despesa", onclick: (e) => enviar(e.currentTarget)}, "Enviar à Direcção →"))));
  }
  function pedidoGuardar() {
    const mapa = porId(), d = despachoAberto();
    return D.pedido("guardar", {despacho: {ID_Despacho: st.rascunho.id, Data_Despacho: st.rascunho.data, Descricao: st.rascunho.descricao, Observacoes: st.rascunho.observacoes},
      linhas: st.rascunho.ids.map((id) => {
        const r = mapa.get(id) || {}, l = d?.linhas.find((x) => x.idDespesa === id) || {};
        return {ID_Despesa: id, Nr: r.nr || l.nr || "", Requisicao: r.requisicao || l.requisicao || "", Empresa: r.empresaOficial || r.empresa || l.empresa || "", Fornecedor: r.fornecedor || l.fornecedor || "",
          Tipo_Custo: r.tipoCusto || l.tipoCusto || "", Valor: Number(r.valor ?? l.valor) || 0};
      })});
  }
  async function guardar(botao) {
    const ok = await executar(pedidoGuardar(), botao, "Rascunho guardado.");
    if (ok) { st.aberto = st.rascunho.id; abrir(st.rascunho.id); }
    return ok;
  }
  // Conformidade: só se envia à Direcção com as despesas completas (fornecedor, empresa, categoria, tipo de custo)
  function incompletas() {
    const K = window.TES_CONFORMIDADE, mapa = porId();
    if (!K) return [];
    return st.rascunho.ids.map((id) => ({id, r: mapa.get(id)})).filter((x) => x.r).map((x) => ({...x, falta: K.emFalta(x.r)})).filter((x) => x.falta.length);
  }
  async function enviar(botao) {
    const inc = incompletas();
    if (inc.length) { toast("Não pode enviar: " + inc.length + " despesa(s) incompleta(s) — " + inc.slice(0, 3).map((x) => (x.r.requisicao || x.r.fornecedor || "despesa") + " (falta " + x.falta.join(", ") + ")").join("; ") + ". Complete-as em Despesas ou retire-as do despacho.", "erro"); renderEtapa(); return; }
    if (sujo() || st.aberto === "novo") { if (!(await guardar(botao))) return; }
    if (await executar(D.pedido("enviar", {ID_Despacho: st.rascunho.id}), botao, "Enviado à Direcção para aprovação.")) abrir(st.rascunho.id);
  }

  // Etapa 2: aprovação da Direcção
  function etapaAprovar(d) {
    const vivas = d.linhas.filter((l) => l.estado !== D.LINHA.retirada), mapa = porId();
    for (const l of vivas) if (!st.aprovacao.has(l.idDespesa)) st.aprovacao.set(l.idDespesa, {aprovar: true, motivo: ""});
    const ap = vivas.filter((l) => st.aprovacao.get(l.idDespesa).aprovar), ret = vivas.filter((l) => !st.aprovacao.get(l.idDespesa).aprovar);
    const soma = (ls) => ls.reduce((s, l) => s + l.valor, 0);
    const nome = h("input", {id: "dsp-aprovador", value: lerLS(NOME_KEY, ""), placeholder: "Nome de quem aprovou", required: true, oninput: (e) => gravarLS(NOME_KEY, e.target.value)});
    return h("div", {},
      h("div.dsp-aviso", {}, "Marque o que a Direcção aprovou. O que não foi aprovado é ", h("strong", {}, "retirado"), " e volta às despesas pendentes, para outro despacho."),
      h("div.dsp-aprov-topo", {}, h("div.dsp-kpi.ok", {}, h("small", {}, "Aprovado"), h("strong", {}, mt(soma(ap))), h("span", {}, ap.length + " despesa(s)")),
        h("div.dsp-kpi.ret", {}, h("small", {}, "Retirado"), h("strong", {}, mt(soma(ret))), h("span", {}, ret.length + " despesa(s)")),
        h("div.dsp-aprov-accoes-rapidas", {}, h("button.btn.dsp-btn-peq", {type: "button", onclick: () => { vivas.forEach((l) => (st.aprovacao.get(l.idDespesa).aprovar = true)); renderEtapa(); }}, "Aprovar todas"),
          h("button.btn.dsp-btn-peq", {type: "button", onclick: () => { vivas.forEach((l) => (st.aprovacao.get(l.idDespesa).aprovar = false)); renderEtapa(); }}, "Retirar todas"))),
      h("div.dsp-linhas", {}, ...vivas.map((l) => {
        const a = st.aprovacao.get(l.idDespesa), r = mapa.get(l.idDespesa) || {};
        return h("div.dsp-linha" + (a.aprovar ? "" : ".retirada"), {style: {borderLeftColor: corDe(l.empresa)}},
          h("div.dsp-linha-info", {onclick: () => abrirFicha(l.idDespesa), title: "Ver a requisição"}, h("strong", {}, l.requisicao || "—"), pillEmpresa(l.empresa), h("span", {}, l.fornecedor), badgeTipo(l.tipoCusto), r.descricao ? h("small", {}, r.descricao) : null),
          h("strong.dsp-linha-valor", {}, mt(l.valor)),
          h("div.dsp-segmento", {role: "group", "aria-label": "Decisão para " + (l.requisicao || "")},
            h("button", {type: "button", "aria-pressed": String(a.aprovar), class: a.aprovar ? "on ok" : "", onclick: () => { a.aprovar = true; renderEtapa(); }}, "✓ Aprovar"),
            h("button", {type: "button", "aria-pressed": String(!a.aprovar), class: !a.aprovar ? "on ret" : "", onclick: () => { a.aprovar = false; renderEtapa(); }}, "Retirar")),
          !a.aprovar ? h("input.dsp-motivo", {placeholder: "Motivo (opcional)", value: a.motivo, oninput: (e) => { a.motivo = e.target.value; }}) : null);
      })),
      h("div.dsp-barra-accoes", {},
        h("div", {}, h("button.btn.dsp-perigo", {type: "button", onclick: (e) => { if (confirm("Anular o despacho " + d.numero + "? As despesas voltam a pendentes.")) executar(D.pedido("anular", {ID_Despacho: d.id}), e.currentTarget, "Despacho anulado.").then((ok) => ok && fechar()); }}, "Anular"),
          h("button.btn", {type: "button", title: "Volta a «Em preparação» para acrescentar ou tirar despesas", onclick: (e) => executar(D.pedido("devolver", {ID_Despacho: d.id}), e.currentTarget, "Despacho devolvido para edição.").then((ok) => ok && abrir(d.id))}, "← Devolver para edição")),
        h("div.dsp-direita", {}, h("label.dsp-inline", {}, "Aprovado por ", nome),
          h("button.btn.btn-primary", {type: "button", disabled: !ap.length, onclick: (e) => {
            if (!nome.value.trim()) { nome.focus(); toast("Indique quem aprovou.", "erro"); return; }
            executar(D.pedido("aprovar", {ID_Despacho: d.id, aprovado_por: nome.value.trim(), aprovadas: ap.map((l) => l.idDespesa), retiradas: ret.map((l) => ({ID_Despesa: l.idDespesa, Motivo: st.aprovacao.get(l.idDespesa).motivo}))}),
              e.currentTarget, "Aprovado: " + mt(soma(ap)) + (ret.length ? " · " + ret.length + " retirada(s) voltaram a pendentes." : ".")).then((ok) => ok && abrir(d.id));
          }}, "Registar aprovação (" + ap.length + ")"))));
  }

  // Etapas 3 e 4: desembolso e saída bancária
  function contasDisponiveis() {
    const s = saldos();
    return ctx().contas().filter((c) => !/inactiv/i.test(String(c.Estado || ""))).map((c) => {
      const x = s.contas.find((y) => y.idConta === String(c.ID_Conta || "").trim());
      return {id: String(c.ID_Conta || "").trim(), designacao: String(c.Designacao_Conta || c.Conta || c.ID_Conta || "").trim(), banco: String(c.Banco || "").trim(),
        numero: String(c.Numero_Conta ?? c.Nr_Conta ?? c.Conta ?? "").trim(), disponivel: x?.saldoDisponivel ?? null};
    }).filter((c) => c.id).sort((a, b) => a.designacao.localeCompare(b.designacao, "pt"));
  }
  function etapaDesembolso(d) {
    const vivas = d.linhas.filter((l) => l.estado !== D.LINHA.retirada);
    const porDesembolsar = vivas.filter((l) => l.estado === D.LINHA.aprovada), semSaida = vivas.filter((l) => l.estado === D.LINHA.desembolsada), pagas = vivas.filter((l) => l.estado === D.LINHA.paga);
    for (const id of [...st.selLinhas]) if (!porDesembolsar.some((l) => l.idDespesa === id)) st.selLinhas.delete(id);
    const sel = porDesembolsar.filter((l) => st.selLinhas.has(l.idDespesa)), totalSel = sel.reduce((s, l) => s + l.valor, 0);
    const contas = contasDisponiveis(), f = st.formDesemb || (st.formDesemb = {conta: "", meio: "Cheque", ref: "", data: hoje()});
    const conta = contas.find((c) => c.id === f.conta);
    const aviso = conta && conta.disponivel !== null && totalSel > conta.disponivel ? h("p.dsp-alerta", {}, "⚠ O saldo disponível desta conta (" + mt(conta.disponivel) + ") é inferior ao valor seleccionado.") : null;
    const blocoDesemb = h("section.dsp-bloco", {},
      h("header", {}, h("h4", {}, "3 · Desembolso"), h("small", {}, porDesembolsar.length ? porDesembolsar.length + " despesa(s) por desembolsar · " + mt(porDesembolsar.reduce((s, l) => s + l.valor, 0)) : "Tudo desembolsado ✓")),
      porDesembolsar.length ? h("div", {},
        h("p.note", {}, "Seleccione as despesas que saem pelo mesmo cheque ou pela mesma transferência e preencha os dados da saída. Repita para cada saída."),
        h("div.dsp-desemb", {},
          h("div.dsp-linhas", {}, h("label.dsp-tudo", {}, h("input", {type: "checkbox", checked: sel.length === porDesembolsar.length, onchange: (e) => { porDesembolsar.forEach((l) => (e.target.checked ? st.selLinhas.add(l.idDespesa) : st.selLinhas.delete(l.idDespesa))); renderEtapa(); }}), "Seleccionar todas"),
            ...porDesembolsar.map((l) => h("label.dsp-linha.compacta", {style: {borderLeftColor: corDe(l.empresa)}},
              h("input", {type: "checkbox", checked: st.selLinhas.has(l.idDespesa), onchange: (e) => { e.target.checked ? st.selLinhas.add(l.idDespesa) : st.selLinhas.delete(l.idDespesa); renderEtapa(); }}),
              h("div.dsp-linha-info", {}, h("strong", {}, l.requisicao || "—"), pillEmpresa(l.empresa), h("span", {}, l.fornecedor), badgeTipo(l.tipoCusto)), h("strong.dsp-linha-valor", {}, mt(l.valor))))),
          h("form.dsp-form", {onsubmit: (e) => { e.preventDefault(); desembolsar(d, sel, e.submitter); }},
            h("label", {}, "Conta de saída", h("select", {required: true, onchange: (e) => { f.conta = e.target.value; renderEtapa(); }}, h("option", {value: ""}, contas.length ? "Escolha a conta…" : "Sem contas na consulta"),
              ...contas.map((c) => h("option", {value: c.id, selected: f.conta === c.id}, c.designacao + (c.numero ? " · " + c.numero : "") + (c.disponivel !== null ? " · disp. " + mt(c.disponivel) : ""))))),
            h("fieldset.dsp-segmento", {}, h("legend", {}, "Meio"), ...D.MEIOS.map((m) => h("button", {type: "button", class: f.meio === m ? "on ok" : "", "aria-pressed": String(f.meio === m), onclick: () => { f.meio = m; renderEtapa(); }}, m === "Cheque" ? "🧾 Cheque" : "⇄ Transferência"))),
            h("label", {}, f.meio === "Cheque" ? "Nº do cheque" : "Código da transferência", h("input", {required: true, value: f.ref, placeholder: f.meio === "Cheque" ? "Ex.: 00012345" : "Ex.: referência do banco", oninput: (e) => { f.ref = e.target.value; }})),
            h("label", {}, "Data do desembolso", h("input", {type: "date", required: true, value: f.data, onchange: (e) => { f.data = e.target.value; }})),
            aviso,
            h("button.btn.btn-primary", {type: "submit", disabled: !sel.length}, sel.length ? "Registar desembolso · " + sel.length + " · " + mt(totalSel) : "Seleccione despesas")))) : null);
    // Saída bancária: agrupada por saída (mesma conta, meio e referência)
    const grupos = new Map();
    for (const l of semSaida) { const k = l.idConta + "|" + l.meio + "|" + l.referencia; grupos.set(k, (grupos.get(k) || []).concat([l])); }
    st.datasSaida = st.datasSaida || {};
    const blocoSaida = h("section.dsp-bloco", {},
      h("header", {}, h("h4", {}, "4 · Saída bancária"), h("small", {}, semSaida.length ? grupos.size + " saída(s) por confirmar" : pagas.length ? "Todas as saídas confirmadas ✓" : "Aparece depois do desembolso")),
      grupos.size ? h("p.note", {}, "Confirme a data em que o dinheiro saiu efectivamente da conta (débito no extracto). É esta data que conta para o saldo e para a conciliação.") : null,
      ...[...grupos].map(([k, ls]) => {
        const l0 = ls[0], total = ls.reduce((s, l) => s + l.valor, 0);
        const data = st.datasSaida[k] || (l0.dataDesembolso > hoje() ? l0.dataDesembolso : hoje());
        return h("div.dsp-saida", {},
          h("div", {}, h("strong", {}, (l0.meio === "Cheque" ? "🧾 Cheque " : "⇄ Transferência ") + l0.referencia), h("small", {}, l0.conta + " · desembolso " + dataPt(l0.dataDesembolso)),
            h("small", {}, ls.map((l) => (l.requisicao || "—") + " " + (l.fornecedor || "")).join(" · "))),
          h("strong.dsp-linha-valor", {}, mt(total)),
          h("label", {}, "Saída em ", h("input", {type: "date", value: data, min: l0.dataDesembolso, onchange: (e) => { st.datasSaida[k] = e.target.value; }})),
          h("button.btn.btn-primary", {type: "button", onclick: (e) => executar(D.pedido("saida", {ID_Despacho: d.id, linhas: ls.map((l) => ({ID_Despesa: l.idDespesa, Data_Saida: st.datasSaida[k] || data}))}), e.currentTarget, "Saída bancária confirmada: " + mt(total) + ".").then((ok) => ok && abrir(d.id))}, "Confirmar saída"));
      }),
      pagas.length ? h("details.dsp-feitas", {}, h("summary", {}, pagas.length + " saída(s) já confirmadas · " + mt(pagas.reduce((s, l) => s + l.valor, 0))),
        h("table", {}, h("tbody", {}, ...pagas.map((l) => h("tr", {}, h("td", {}, l.requisicao), h("td", {}, l.fornecedor), h("td", {}, l.meio + " " + l.referencia), h("td", {}, l.conta), h("td", {}, "Saída " + dataPt(l.dataSaida)), h("td.num", {}, mt(l.valor))))))) : null);
    const desembolsadas = vivas.filter((l) => l.estado !== D.LINHA.aprovada);
    return h("div", {},
      h("div.dsp-aprov-topo", {}, h("div.dsp-kpi.ok", {}, h("small", {}, "Aprovado por " + (d.aprovadoPor || "—")), h("strong", {}, mt(vivas.reduce((s, l) => s + l.valor, 0))), h("span", {}, "em " + dataPt(d.aprovadoEm))),
        h("div.dsp-kpi", {}, h("small", {}, "Desembolsado"), h("strong", {}, mt(desembolsadas.reduce((s, l) => s + l.valor, 0))), h("span", {}, desembolsadas.length + "/" + vivas.length)),
        h("div.dsp-kpi", {}, h("small", {}, "Saída bancária"), h("strong", {}, mt(pagas.reduce((s, l) => s + l.valor, 0))), h("span", {}, pagas.length + "/" + vivas.length))),
      blocoDesemb, blocoSaida,
      porDesembolsar.length === vivas.length ? h("div.dsp-barra-accoes", {}, h("button.btn.dsp-perigo", {type: "button", onclick: (e) => { if (confirm("Anular o despacho aprovado " + d.numero + "? As despesas voltam a pendentes.")) executar(D.pedido("anular", {ID_Despacho: d.id}), e.currentTarget, "Despacho anulado.").then((ok) => ok && fechar()); }}, "Anular despacho"), h("span")) : null);
  }
  async function desembolsar(d, sel, botao) {
    const f = st.formDesemb, conta = contasDisponiveis().find((c) => c.id === f.conta);
    if (!conta) { toast("Escolha a conta de saída.", "erro"); return; }
    if (conta.disponivel !== null && sel.reduce((s, l) => s + l.valor, 0) > conta.disponivel && !confirm("O saldo disponível da conta é inferior ao valor. Registar mesmo assim?")) return;
    const ok = await executar(D.pedido("desembolsar", {ID_Despacho: d.id, linhas: sel.map((l) => ({ID_Despesa: l.idDespesa, ID_Conta: conta.id, Conta: conta.designacao, Banco: conta.banco, Nr_Conta: conta.numero,
      Meio_Pagamento: f.meio, Referencia: f.ref.trim(), Data_Desembolso: f.data}))}), botao, "Desembolso registado: " + f.meio.toLowerCase() + " " + f.ref.trim() + ".");
    if (ok) { st.formDesemb = {...f, ref: ""}; st.selLinhas.clear(); abrir(d.id); }
  }
  function etapaResumo(d) {
    const vivas = d.linhas.filter((l) => l.estado !== D.LINHA.retirada), retiradas = d.linhas.filter((l) => l.estado === D.LINHA.retirada);
    const doMapa = /mapa/i.test(d.tipo || ""), nrDaDespesa = (l) => (l.motivo.match(/despesa:\s*(.+)$/) || [])[1] || "—";
    return h("div", {},
      resumoBarra(vivas),
      h("div.dsp-cronologia", {}, ...[["Despacho", d.data], ["Enviado à Direcção", d.enviadoEm], ["Aprovado" + (d.aprovadoPor ? " por " + d.aprovadoPor : ""), d.aprovadoEm], ["Concluído", d.finalizadoEm]].filter((x) => x[1]).map(([t, v]) => h("div", {}, h("small", {}, t), h("strong", {}, dataPt(v))))),
      h("div.table-wrap", {}, h("table", {}, h("thead", {}, h("tr", {}, ...(doMapa ? ["Nº da despesa"] : []).concat(["Requisição", "Empresa", "Fornecedor", "Tipo", "Meio", "Referência", "Conta", "Desembolso", "Saída bancária", "Valor"]).map((t) => h("th", {}, t)))),
        h("tbody", {}, ...vivas.map((l) => h("tr", {onclick: () => abrirFicha(l.idDespesa), class: "clicavel"}, doMapa ? h("td", {}, nrDaDespesa(l)) : null, h("td", {}, l.requisicao), h("td", {}, pillEmpresa(l.empresa)), h("td", {}, l.fornecedor), h("td", {}, badgeTipo(l.tipoCusto)),
          h("td", {}, l.meio || "—"), h("td", {}, l.referencia || "—"), h("td", {}, l.conta || "—"), h("td", {}, dataPt(l.dataDesembolso)), h("td", {}, dataPt(l.dataSaida)), h("td.num", {}, mt(l.valor))))))),
      retiradas.length ? h("p.note", {}, retiradas.length + " despesa(s) retirada(s): " + retiradas.map((l) => l.requisicao + (l.motivo ? " (" + l.motivo + ")" : "")).join(", ")) : null);
  }

  // ---------- Espontâneos ----------
  function renderInstantaneos() {
    const agrupados = D.numerosAgrupados(despachos()), despesasAgrupadas = D.despesasAgrupadas(despachos());
    const lista = registos().filter((r) => r.despacho && !agrupados.has(r.despacho) && !despesasAgrupadas.has(String(r.idDocumento))).sort((a, b) => (b.dataDespacho || "").localeCompare(a.dataDespacho || ""));
    $("dsp-n-instantaneos").textContent = String(lista.length);
    const corpo = $("dsp-inst-corpo");
    put(corpo, ...(lista.length ? lista.slice(0, 500).map((r) => h("tr.clicavel", {onclick: () => abrirFicha(String(r.idDocumento))},
      h("td", {}, h("strong", {}, r.despacho)), h("td", {}, dataPt(r.dataDespacho)), h("td", {}, r.requisicao), h("td", {}, pillEmpresa(r.empresa)), h("td", {}, r.fornecedor),
      h("td", {}, badgeTipo(r.tipoCusto)), h("td.num", {}, mt(r.valor)), h("td", {}, estadoBadge(r.estado)), h("td", {}, r.dataSaida ? dataPt(r.dataSaida) : h("span.dsp-pendente", {}, "Por confirmar")),
      h("td", {}, ctx().abrirDespesa ? h("button.edit-btn", {type: "button", title: "Abrir a despesa", onclick: (e) => { e.stopPropagation(); ctx().abrirDespesa(r.id); }}, "👁") : null)))
      : [h("tr", {}, h("td", {colSpan: 10, class: "empty"}, "Sem despachos espontâneos na última consulta."))]));
    $("dispatch-info").textContent = lista.length > 500 ? "A mostrar 500 de " + lista.length + "." : lista.length + " despacho(s) espontâneo(s).";
  }

  // ---------- Saldos ----------
  function saldos() {
    return D.saldosPorConta({contas: ctx().contas(), movimentos: ctx().tabela("tbl_MovimentosBancarios"), pagamentos: ctx().tabela("tblPagamentos"), despachos: despachos(), registos: registos()});
  }
  function renderSaldos() {
    const s = saldos();
    const com = s.contas.filter((c) => c.saldoExtracto !== null);
    const tot = (k) => com.reduce((a, c) => a + (c[k] || 0), 0);
    put($("dsp-saldos-cards"), 
      h("article.metric", {}, h("small", {}, "Saldo dos extractos"), h("strong", {}, mt(tot("saldoExtracto"))), h("span", {}, com.length + " conta(s) com extracto importado")),
      h("article.metric", {}, h("small", {}, "Em trânsito"), h("strong", {}, mt(tot("emTransito"))), h("span", {}, "Desembolsado, sem saída bancária")),
      h("article.metric", {}, h("small", {}, "Disponível"), h("strong", {}, mt(tot("saldoDisponivel"))), h("span", {}, "Extracto − saídas registadas − em trânsito")),
      h("article.metric", {}, h("small", {}, "Aprovado por desembolsar"), h("strong", {}, mt(s.porDesembolsar)), h("span", {}, "Despachos agrupados ainda sem conta")));
    put($("dsp-saldos-corpo"), ...(s.contas.length ? s.contas.map((c) => h("tr", {},
      h("td", {}, h("strong", {}, c.designacao), h("br"), h("small", {}, c.banco)),
      h("td.num", {}, c.saldoExtracto === null ? h("span.dsp-pendente", {}, "Sem extracto") : [mt(c.saldoExtracto), h("br"), h("small", {}, dataPt(c.dataExtracto))]),
      h("td.num", {}, c.saidasPosExtracto ? "− " + mt(c.saidasPosExtracto) : "—"),
      h("td.num", {}, c.emTransito ? ["− " + mt(c.emTransito), h("br"), h("small", {}, c.nTransito + " saída(s)")] : "—"),
      h("td.num", {}, c.saldoDisponivel === null ? "—" : h("strong" + (c.saldoDisponivel < 0 ? ".negativo" : ""), {}, mt(c.saldoDisponivel))),
      h("td.num", {}, c.comprometido ? "− " + mt(c.comprometido) : "—"),
      h("td.num", {}, c.saldoPrevisto === null ? "—" : h("strong" + (c.saldoPrevisto < 0 ? ".negativo" : ""), {}, mt(c.saldoPrevisto)))))
      : [h("tr", {}, h("td", {colSpan: 7, class: "empty"}, "Sem contas: ligue a base de dados (tblContas)."))]));
  }

  // ---------- Cores ----------
  function abrirCores() {
    const atual = cores(), lista = empresas();
    const cont = $("dsp-cores-lista");
    put(cont, ...(lista.length ? lista.map((e) => {
      const cor = D.corDaEmpresa(e.nome, atual, lista);
      const amostra = h("span.dsp-emp", {style: {background: cor, color: D.textoSobre(cor)}}, e.nome);
      return h("label.dsp-cor", {}, h("input", {type: "color", value: cor, "data-empresa": e.nome, oninput: (ev) => { amostra.style.background = ev.target.value; amostra.style.color = D.textoSobre(ev.target.value); }}), amostra);
    }) : [h("p.note", {}, "Sem empresas: ligue a base de dados.")]));
    $("dsp-cores-estado").textContent = "";
    $("dsp-cores").showModal();
  }
  async function gravarCores() {
    const defs = [...$("dsp-cores-lista").querySelectorAll("input[type=color]")].map((i) => ({Chave: D.CHAVE_COR + i.dataset.empresa, Valor: i.value}));
    const mapa = Object.fromEntries(defs.map((d) => [d.Chave.slice(D.CHAVE_COR.length), d.Valor]));
    gravarLS(CORES_KEY, mapa);
    if (ctx().ligado() && ctx().escritaDisponivel() && defs.length) {
      $("dsp-cores-estado").textContent = "A gravar na base de dados…";
      try { await ctx().escrever({operacao: "base.configurar", id_pedido: crypto.randomUUID(), definicoes: defs, utilizador: lerLS(NOME_KEY, "")}); await ctx().recarregarBase?.(); localStorage.removeItem(CORES_KEY); toast("Cores gravadas para todos os utilizadores."); }
      catch (e) { toast("Cores guardadas só neste navegador: " + e.message, "erro"); }
    } else toast("Cores guardadas neste navegador.");
    $("dsp-cores").close();
    render();
  }

  // ---------- Render geral ----------
  function render() {
    const todos = despachos();
    $("dsp-n-agrupados").textContent = String(todos.filter((d) => !["Finalizado", "Anulado"].includes(d.estado)).length || "");
    $("dsp-modo").textContent = remoto() ? "● Gravação na base de dados" : ctx().ligado() ? "● Modo local: sem endpoint da base mãe (despachos só neste navegador)" : "● Modo local (demonstração)";
    $("dsp-modo").dataset.remoto = String(remoto());
    for (const t of ["agrupados", "instantaneos", "saldos", "mapa"]) { $("dsp-" + t).hidden = st.tab !== t; }
    document.querySelectorAll("[data-dsp-tab]").forEach((b) => { b.classList.toggle("active", b.dataset.dspTab === st.tab); b.setAttribute("aria-selected", String(b.dataset.dspTab === st.tab)); });
    renderInstantaneos();
    if (st.tab === "saldos") renderSaldos();
    if (st.tab === "agrupados") { if (st.aberto && st.aberto !== "novo" && !despachoAberto()) { st.aberto = null; st.rascunho = null; } if (st.aberto) renderTrabalho(); else { renderTrabalho(); renderLista(); } }
  }

  document.querySelectorAll("[data-dsp-tab]").forEach((b) => b.addEventListener("click", () => { st.tab = b.dataset.dspTab; render(); }));
  $("dsp-novo").addEventListener("click", novo);
  $("dsp-voltar").addEventListener("click", fechar);
  $("dsp-lista-busca").addEventListener("input", (e) => { st.busca = e.target.value; renderLista(); });
  $("dsp-cores-abrir").addEventListener("click", abrirCores);
  $("dsp-cores-gravar").addEventListener("click", gravarCores);
  $("dsp-cores-repor").addEventListener("click", () => { gravarLS(CORES_KEY, {}); const atual = D.coresDaConfiguracao(ctx().tabela("tblConfiguracoes")); $("dsp-cores-lista").querySelectorAll("input[type=color]").forEach((i) => { i.value = D.corDaEmpresa(i.dataset.empresa, atual, empresas()); i.dispatchEvent(new Event("input")); }); });
  $("reload-dispatches").addEventListener("click", () => { ctx().recarregarBase?.(); });
  for (const [id, campo] of [["dsp-data", "data"], ["dsp-descricao", "descricao"], ["dsp-obs", "observacoes"]]) $(id).addEventListener("input", (e) => { if (st.rascunho) { st.rascunho[campo] = e.target.value; $("dsp-sujo").hidden = !sujo(); } });
  window.addEventListener("beforeunload", (e) => { if (sujo()) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("tes:contexto", render);
  document.querySelectorAll('[data-view="despachos"]').forEach((b) => b.addEventListener("click", () => setTimeout(render, 0)));
  window.TES_DESPACHOS_UI = Object.freeze({render, abrirFicha, criarDoMapa: () => criarDoMapa(null, true), abrirDespacho: (id) => { st.tab = "agrupados"; document.querySelector('[data-view="despachos"]')?.click(); setTimeout(() => abrir(id), 0); }});
  render();
})();
