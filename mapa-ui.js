/* Importar o Mapa de Despachos — interface (separador «Importar mapa» dos Despachos).
 * Lê o Excel no navegador (SheetJS), mostra o cruzamento com a base (mapa-core.js) e grava por lotes pelo Office Script
 * («base.importar_mapa»). Nada é gravado sem o utilizador carregar em «Gravar na base de dados». */
(() => {
  "use strict";
  const M = window.TES_MAPA, $ = (id) => document.getElementById(id);
  if (!M || !$("dsp-mapa")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], contas: () => [], empresas: () => [], escritaDisponivel: () => false};
  const XLSX_URL = "https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs";
  const MAPA_KEY = "sir.tesouraria.mapa.contas.v1";
  const fmt = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (n) => fmt.format(Number(n) || 0) + " MT";
  const dataPt = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
  const lerLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
  function h(tag, attrs, ...filhos) {
    const [nome, ...classes] = tag.split(".");
    const el = document.createElement(nome || "div");
    if (classes.length) el.className = classes.join(" ");
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== "string") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) el.append(f instanceof Node ? f : String(f));
    return el;
  }
  const SIT = {existente: ["Já existe", "ligada à despesa da base"], nova: ["Nova", "criada como despesa paga"], repetida: ["Repetida", "passou para outro dia: conta uma vez"],
    proposta: ["Proposta", "«Requisições para hoje»: não é despacho"], "sem valor": ["Sem valor", "ignorada"], "sem data": ["Sem data", "ignorada"]};
  const st = {blocos: null, plano: null, ficheiro: "", filtro: "", busca: "", mapaContas: lerLS(MAPA_KEY, {}), gravando: false};

  async function ler(ficheiro) {
    $("mapa-estado").textContent = "A ler " + ficheiro.name + "…";
    try {
      const XLSX = await import(XLSX_URL);
      const livro = XLSX.read(new Uint8Array(await ficheiro.arrayBuffer()), {type: "array", dense: true, cellDates: false, cellFormula: true});
      // A folha com mais blocos de despacho
      let melhor = null;
      for (const nome of livro.SheetNames) {
        const folha = livro.Sheets[nome], g = folha["!data"] || (Array.isArray(folha) ? folha : []);
        const blocos = M.lerMapa(g);
        if (!melhor || blocos.length > melhor.length) melhor = blocos;
      }
      if (!melhor || !melhor.length) throw Error("não encontrei blocos «REQUISICAO/PEDIDO de DESPACHO» no ficheiro");
      st.blocos = melhor; st.ficheiro = ficheiro.name;
      document.querySelector(".dsp-ficheiro span").textContent = "📄 " + ficheiro.name + " · escolher outro ficheiro…";
      calcular();
      $("mapa-estado").textContent = "";
    } catch (e) {
      $("mapa-estado").textContent = "Não foi possível ler o mapa: " + e.message;
    }
  }
  function calcular() {
    if (!st.blocos) return;
    st.plano = M.plano(st.blocos, {registos: ctx().registos(), contas: ctx().contas(), empresas: ctx().tabela("tblEmpresas").length ? ctx().tabela("tblEmpresas") : ctx().empresas(),
      movimentos: ctx().tabela("tbl_MovimentosBancarios"), mapaContas: st.mapaContas});
    render();
  }

  function render() {
    const caixa = $("mapa-resultado"), p = st.plano;
    caixa.hidden = !p;
    if (!p) return;
    const r = p.resumo;
    const cartao = (titulo, valor, texto, classe) => h("article.metric" + (classe ? "." + classe : ""), {}, h("small", {}, titulo), h("strong", {}, valor), h("span", {}, texto));
    const contas = ctx().contas().filter((c) => !/inactiv/i.test(String(c.Estado || "")));
    const gravavel = ctx().ligado() && ctx().escritaDisponivel();
    const semRegistos = !ctx().registos().length;
    caixa.replaceChildren(...[
      h("div.cards", {},
        cartao("Linhas do mapa", String(r.linhas), r.blocos + " dias · " + dataPt(r.de) + " a " + dataPt(r.ate)),
        cartao("Já existem na base", String(r.existentes), mt(r.valorExistentes) + " · ficam ligadas" + (r.actualizar ? "; " + r.actualizar + " completadas" : "")),
        cartao("Novas", String(r.novas), mt(r.valorNovas) + " · entram como despesas pagas"),
        cartao("Não entram", String(r.repetidas + r.propostas + r.semValor), r.repetidas + " repetidas · " + r.propostas + " propostas · " + r.semValor + " sem valor/data")),
      h("div.dsp-aviso", {}, "Saída bancária das novas: ", h("strong", {}, r.saidaExtracto + " pela data do débito no extracto"), ", ", h("strong", {}, r.saidaProvisoria + " provisórias"),
        " (data do despacho, a confirmar na conciliação). ", r.saldos + " saldos diários por conta ficam no histórico.",
        r.semConta ? h("span", {}, " ", h("strong", {}, r.semConta + " novas sem conta"), ": escolha a conta do rótulo abaixo ou ficam sem conta.") : null),
      semRegistos ? h("p.dsp-alerta", {}, "⚠ Não há despesas carregadas: ligue a base de dados antes, senão todas as linhas parecem novas.") : null,
      h("section.dsp-bloco", {}, h("header", {}, h("h4", {}, "Contas do mapa"), h("small", {}, "Confirme a conta de cada rótulo. A escolha fica guardada neste navegador.")),
        h("div.mapa-contas", {}, ...p.rotulos.map((x) => h("label.mapa-conta", {}, h("span", {}, h("strong", {}, x.rotulo), h("small", {}, x.linhas + " linha(s)")),
          h("select", {"aria-label": "Conta para " + x.rotulo, onchange: (e) => { st.mapaContas[x.rotulo] = e.target.value; try { localStorage.setItem(MAPA_KEY, JSON.stringify(st.mapaContas)); } catch {} calcular(); }},
            h("option", {value: ""}, "— sem conta —"), ...contas.map((c) => h("option", {value: String(c.ID_Conta), selected: x.conta?.idConta === String(c.ID_Conta)}, c.Designacao_Conta + (c.Numero_Conta ? " · " + c.Numero_Conta : "")))))))),
      tabela(p),
      h("div.dsp-barra-accoes", {},
        h("div", {}, h("button.btn", {type: "button", onclick: exportar}, "Exportar pré-visualização (CSV)"), h("small.note", {}, st.ficheiro)),
        h("div.dsp-direita", {}, !gravavel ? h("small.dsp-pendente", {}, "Para gravar: «Conectar base de dados» com o endpoint da base mãe") : null,
          h("button.btn.btn-primary", {type: "button", id: "mapa-gravar", disabled: !gravavel || st.gravando || semRegistos, onclick: gravar}, "Gravar na base de dados"))),
      h("div", {id: "mapa-progresso", hidden: true, class: "mapa-progresso"}, h("div", {}, h("i", {id: "mapa-barra"})), h("span", {id: "mapa-progresso-texto"}))].filter(Boolean));
  }
  function tabela(p) {
    const k = st.busca.toLowerCase();
    const lista = p.linhas.filter((l) => (!st.filtro || l.situacao === st.filtro) && (!k || [l.quem, l.desc, l.contaMapa, String(l.valor), l.despesa?.fornecedor].join(" ").toLowerCase().includes(k)));
    const n = (s) => p.linhas.filter((l) => l.situacao === s).length;
    const chips = [["", "Todas", p.linhas.length], ...Object.keys(SIT).filter((s) => n(s)).map((s) => [s, SIT[s][0], n(s)])];
    return h("section.dsp-bloco", {},
      h("header", {}, h("h4", {}, "Linhas do mapa"), h("small", {}, lista.length + " linha(s)")),
      h("div.dsp-fchips", {}, ...chips.map(([s, t, q]) => h("button.dsp-fchip" + (st.filtro === s ? ".activo" : ""), {type: "button", "aria-pressed": String(st.filtro === s), onclick: () => { st.filtro = s; render(); }}, t + " " + q)),
        h("input.mapa-busca", {type: "search", placeholder: "Procurar fornecedor, descrição, valor…", value: st.busca, oninput: (e) => { st.busca = e.target.value; const pos = e.target.selectionStart; render(); const i = document.querySelector(".mapa-busca"); i.focus(); i.setSelectionRange(pos, pos); }})),
      h("div.table-wrap", {}, h("table.mapa-tabela", {}, h("thead", {}, h("tr", {}, ...["Linha", "Data", "Fornecedor / requisitante", "Descrição", "Valor", "Conta", "Situação", "Na base / saída bancária"].map((t) => h("th", {class: t === "Valor" ? "num" : ""}, t)))),
        h("tbody", {}, ...lista.slice(0, 400).map((l) => h("tr", {"data-sit": l.situacao},
          h("td", {}, String(l.linha)), h("td", {}, dataPt(l.data)), h("td", {}, l.quem), h("td.mapa-desc", {title: l.desc}, l.desc), h("td.num", {}, Number.isFinite(l.valor) ? mt(l.valor) : "—"),
          h("td", {}, l.conta ? l.conta.designacao : h("span.dsp-pendente", {}, l.contaMapa || "sem conta")),
          h("td", {}, h("span.mapa-sit", {"data-sit": l.situacao, title: SIT[l.situacao]?.[1] || ""}, SIT[l.situacao]?.[0] || l.situacao), l.confirmar ? h("small.dsp-pendente", {title: "Mesmo valor, mas fornecedor diferente e data afastada"}, " confirmar") : null),
          h("td.mapa-onde", {}, l.situacao === "existente" ? [(l.despesa.despacho || "sem nº (recebe um)") + " · " + (l.despesa.fornecedor || "") + (l.diasDiferenca ? " · " + l.diasDiferenca + " dia(s)" : "")]
            : l.situacao === "nova" ? ["Saída " + dataPt(l.saida) + " · " + (l.origemSaida === "extracto" ? "extracto" : "provisória") + (l.referencia ? " · " + l.meio + " " + l.referencia : "")]
            : l.repetidaDe ? ["igual à linha " + l.repetidaDe] : [l.notas.join("; ")])))))),
      lista.length > 400 ? h("p.note", {}, "A mostrar 400 de " + lista.length + ". Use os filtros ou a pesquisa.") : null);
  }

  function exportar() {
    const p = st.plano;
    const cols = ["Linha", "Data", "Fornecedor", "Descrição", "Valor", "Conta do mapa", "Conta", "Situação", "Despesa existente", "Nº despacho existente", "Saída bancária", "Origem da saída", "Notas"];
    const enc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const linhas = p.linhas.map((l) => [l.linha, l.data, l.quem, l.desc, Number.isFinite(l.valor) ? String(l.valor).replace(".", ",") : "", l.contaMapa, l.conta?.designacao || "", SIT[l.situacao]?.[0] || l.situacao,
      l.despesa ? l.despesa.fornecedor + " " + (l.despesa.requisicao || "") : "", l.despesa?.despacho || "", l.saida || "", l.origemSaida || "", l.notas.concat(l.confirmar ? ["confirmar ligação"] : []).join("; ")]);
    const csv = "﻿" + [cols, ...linhas].map((x) => x.map(enc).join(";")).join("\r\n");
    const a = h("a", {href: URL.createObjectURL(new Blob([csv], {type: "text/csv;charset=utf-8"})), download: "mapa-despachos-previsualizacao.csv"});
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Lotes por ordem de data (a numeração dos despachos segue a ordem cronológica)
  function lotes(p, tamanho = 150) {
    const itens = [];
    for (const n of p.novas) itens.push({data: n.Data, tipo: "nova", reg: n, id: n.ID_Despesa});
    for (const a of p.actualizar) { const h0 = p.historico.find((x) => x.ID_Mapa === a.ID_Mapa); itens.push({data: h0?.Data || "", tipo: "actualizar", reg: a, id: a.ID_Despesa}); }
    itens.sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    const out = [];
    for (let i = 0; i < itens.length; i += tamanho) {
      const parte = itens.slice(i, i + tamanho), ids = new Set(parte.map((x) => x.id));
      out.push({novas: parte.filter((x) => x.tipo === "nova").map((x) => x.reg), actualizar: parte.filter((x) => x.tipo === "actualizar").map((x) => x.reg),
        pagamentos: p.pagamentos.filter((x) => ids.has(x.ID_Despesa)), historico: p.historico.filter((x) => ids.has(x.ID_Despesa)), saldos: []});
    }
    const restantes = p.historico.filter((x) => !x.ID_Despesa || !itens.some((i) => i.id === x.ID_Despesa));
    for (let i = 0; i < restantes.length; i += 500) out.push({novas: [], actualizar: [], pagamentos: [], historico: restantes.slice(i, i + 500), saldos: []});
    for (let i = 0; i < p.saldos.length; i += 500) out.push({novas: [], actualizar: [], pagamentos: [], historico: [], saldos: p.saldos.slice(i, i + 500)});
    return out;
  }
  async function gravar() {
    const p = st.plano, r = p.resumo;
    if (!confirm("Gravar na base de dados?\n\n• " + r.novas + " despesas novas (" + mt(r.valorNovas) + ")\n• " + r.existentes + " ligadas a despesas existentes (" + r.actualizar + " completadas)\n• " + r.saldos + " saldos diários\n\nRepetir a importação não duplica.")) return;
    st.gravando = true; render();
    const lista = lotes(p), barra = () => $("mapa-barra"), txt = () => $("mapa-progresso-texto");
    $("mapa-progresso").hidden = false;
    const tot = {novos: 0, alterados: 0, pagamentos: 0, duplicados: 0};
    try {
      for (let i = 0; i < lista.length; i++) {
        txt().textContent = "Lote " + (i + 1) + " de " + lista.length + "…";
        barra().style.width = Math.round((i / lista.length) * 100) + "%";
        const res = await ctx().escrever({operacao: "base.importar_mapa", id_pedido: crypto.randomUUID(), ...lista[i]});
        tot.novos += res.novos || 0; tot.alterados += res.alterados || 0; tot.pagamentos += res.ligacoes || 0; tot.duplicados += res.duplicados || 0;
      }
      barra().style.width = "100%";
      txt().textContent = "A actualizar as despesas…";
      await Promise.all([ctx().recarregarBase?.(), ctx().recarregarDespesas?.()]);
      txt().textContent = "A criar os despachos agrupados (um por dia do mapa)…";
      const agrupados = (await window.TES_DESPACHOS_UI?.criarDoMapa?.()) || 0;
      st.gravando = false;
      calcular();
      $("mapa-estado").textContent = "Importação concluída: " + tot.novos + " despesa(s) nova(s), " + tot.alterados + " completada(s), " + tot.pagamentos + " pagamento(s)" + (tot.duplicados ? ", " + tot.duplicados + " já existiam" : "") + (agrupados ? ", " + agrupados + " despacho(s) agrupado(s)" : "") + ".";
    } catch (e) {
      st.gravando = false; render();
      $("mapa-estado").textContent = "Importação interrompida: " + e.message + " Os lotes anteriores ficaram gravados; pode repetir (não duplica).";
    }
  }

  $("mapa-ficheiro").addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) ler(f); });
  document.addEventListener("tes:contexto", () => { if (st.blocos && !st.gravando) calcular(); });
  window.TES_MAPA_UI = Object.freeze({ler, calcular, lotes: () => (st.plano ? lotes(st.plano) : [])});
})();
