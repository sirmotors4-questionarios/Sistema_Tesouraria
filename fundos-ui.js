/* Fundos de maneio — página. Lê as despesas (Lançamentos) e o controlo (tbl_FundosCiclos, tbl_FundosDocumentos) pelo
 * app.js (TES_CONTEXTO), calcula com fundos-core.js (TES_FUNDOS) e grava pelo Office Script (fundo.gravar).
 * Fluxo do formulário Despachos → Fundo: Por abrir → Criar fundo (escolher despesas) → Aberto → Fechar.
 * Controlo do Sistema Central: prestação de contas, verificação, documento de cada despesa, override, reposição. */
(() => {
  "use strict";
  const F = window.TES_FUNDOS, $ = (id) => document.getElementById(id);
  if (!F || !$("fm-lista")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => []};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const fmt = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (v) => fmt.format(Number(v) || 0) + " MT";
  const dataPt = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : "—");
  const hoje = () => new Date().toLocaleDateString("en-CA");
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const COR = {"Por abrir": "fm-por-abrir", Aberto: "fm-aberto", Fechado: "fm-fechado"}; // azul, laranja, verde (como no formulário)
  let dados = null, aberto = null, edicao = null, ocupado = false;

  function tolerancia() {
    const c = ctx().tabela("tblConfiguracoes").find((x) => String(x.Chave) === "Fundo_Tolerancia_MZN");
    return Math.max(0, Number(c?.Valor) || 0);
  }
  function carregar() {
    const c = ctx();
    dados = F.montar({registos: c.registos(), ciclos: c.tabela("tbl_FundosCiclos"), documentos: c.tabela("tbl_FundosDocumentos"), tolerancia: tolerancia()});
    return dados;
  }
  const todos = () => dados.porAbrir.concat(dados.fundos);
  const procurar = (chave) => todos().find((f) => (f.id || "ent:" + f.entrega?.idDocumento) === chave) || null;
  const chaveDe = (f) => f.id || "ent:" + f.entrega?.idDocumento;
  function status(msg, tipo = "") { const el = $("fm-status"); el.textContent = msg; el.className = "note " + (tipo ? "fm-" + tipo : ""); }

  function opcoes(id, valores, actual, todosTxt) {
    const el = $(id), v = actual ?? el.value;
    el.innerHTML = '<option value="">' + todosTxt + "</option>" + valores.map((x) => '<option value="' + esc(x[0]) + '">' + esc(x[1]) + "</option>").join("");
    if ([...el.options].some((o) => o.value === v)) el.value = v;
  }
  function filtros() {
    const lista = todos();
    const uniq = (f) => [...new Set(lista.map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    opcoes("fm-empresa", uniq((f) => f.empresa).map((x) => [x, x]), null, "Todas");
    opcoes("fm-gestor", uniq((f) => f.gestor).map((x) => [x, x]), null, "Todos");
    opcoes("fm-ano", uniq((f) => f.data.slice(0, 4)).reverse().map((x) => [x, x]), null, "Todos");
    opcoes("fm-mes", MESES.map((m, i) => [String(i + 1).padStart(2, "0"), m]), null, "Todos");
  }

  // ---------- Lista ----------
  function desenhar() {
    if (!ctx().ligado()) { $("fm-kpis").innerHTML = ""; $("fm-lista").innerHTML = '<p class="note">Conecte a base de dados para ver os fundos de maneio.</p>'; return; }
    carregar(); filtros();
    $("fm-tolerancia").textContent = "Tolerância: " + mt(tolerancia());
    const k = F.resumo(dados.fundos, dados.porAbrir);
    $("fm-kpis").innerHTML = [["Fundos abertos", k.abertos + " · " + mt(k.entregueAberto)], ["Saldo com os gestores", mt(k.saldoGestores)], ["Por justificar", mt(k.porJustificar), k.porJustificar > 0 ? "neg" : ""],
      ["Aptos para fechar", String(k.aptos)], ["Entregas por abrir", k.porAbrir + " · " + mt(k.valorPorAbrir), k.porAbrir ? "neg" : ""], ["Overrides", String(k.overrides)]]
      .map(([t, v, c]) => '<div class="orc-kpi ' + (c || "") + '"><span>' + esc(t) + "</span><strong>" + esc(v) + "</strong></div>").join("");
    const lista = F.filtrar(todos(), {estado: $("fm-estado").value, empresa: $("fm-empresa").value, gestor: $("fm-gestor").value, ano: $("fm-ano").value, mes: $("fm-mes").value, busca: $("fm-busca").value});
    if (dados.avisos.length) status("Atenção: " + dados.avisos.join(" "), "aviso");
    if (!lista.length) { $("fm-lista").innerHTML = '<p class="note">Nenhum fundo com estes filtros.' + (k.porAbrir && $("fm-estado").value !== "Por abrir" ? " Há " + k.porAbrir + " entrega(s) por abrir: escolha o estado «Por abrir»." : "") + "</p>"; return; }
    $("fm-lista").innerHTML = '<table class="data-table fm-tab"><thead><tr><th>Estado</th><th>Fundo</th><th>Gestor</th><th>Empresa</th><th>Data</th><th class="num">Entregue</th><th class="num">Despesas</th><th class="num">Saldo</th><th class="num">Justificado</th><th>Próxima acção</th></tr></thead><tbody>'
      + lista.map((f) => '<tr class="fm-linha" data-fm="' + esc(chaveDe(f)) + '" tabindex="0"><td><span class="fm-chip ' + COR[f.estado] + '">' + esc(f.estado) + "</span>" + (f.estadoControlo && !f.fechado ? '<br><small>' + esc(f.estadoControlo) + "</small>" : "") + "</td><td>" + esc(f.id || "—") + "</td><td>" + esc(f.gestor || "—") + "</td><td>" + esc(f.empresa) + "</td><td>" + esc(dataPt(f.data)) + '</td><td class="num">' + esc(mt(f.entregue)) + '</td><td class="num">' + esc(mt(f.gasto)) + " <small>(" + f.despesas.length + ')</small></td><td class="num' + (f.saldo < 0 ? " neg" : "") + '">' + esc(mt(f.saldo)) + '</td><td class="num">' + (f.entregue ? Math.round((f.justificado / f.entregue) * 100) + "%" : "—") + "</td><td>" + (f.alertaMinimo ? "⚠ " : "") + esc(f.proximaAccao || "—") + "</td></tr>").join("")
      + "</tbody></table>";
    if (aberto) { const f = procurar(aberto); if (f) ficha(f); else fecharFicha(); }
  }

  // ---------- Ficha ----------
  function fecharFicha() { $("fm-ficha").hidden = true; aberto = null; edicao = null; }
  function ficha(f) {
    aberto = chaveDe(f);
    const el = $("fm-ficha"), c = f.controlo || {}, porAbrir = f.estado === "Por abrir", fechado = f.fechado;
    const emEdicao = edicao && edicao.chave === aberto;
    let h = '<div class="fm-ficha-top"><h3>' + esc(f.id || "Nova entrega · " + (f.gestor || "sem gestor")) + ' <span class="fm-chip ' + COR[f.estado] + '">' + esc(f.estado) + '</span></h3><button type="button" class="text-btn" data-fm-acc="fechar-ficha" aria-label="Fechar">✕</button></div>'
      + '<dl class="fm-resumo"><div><dt>Gestor</dt><dd>' + esc(f.gestor || "—") + "</dd></div><div><dt>Empresa</dt><dd>" + esc(f.empresa) + "</dd></div><div><dt>Entrega</dt><dd>" + esc(dataPt(f.data)) + " · " + esc(f.entrega ? "lançamento " + (f.entrega.nr || f.entrega.idDocumento) : "—") + "</dd></div>"
      + '<div><dt>Entregue</dt><dd>' + esc(mt(f.entregue)) + "</dd></div><div><dt>Despesas</dt><dd>" + esc(mt(emEdicao ? somaEdicao() : f.gasto)) + '</dd></div><div><dt>Saldo</dt><dd class="' + ((emEdicao ? f.entregue - somaEdicao() : f.saldo) < 0 ? "neg" : "") + '">' + esc(mt(emEdicao ? f.entregue - somaEdicao() : f.saldo)) + "</dd></div>"
      + (porAbrir ? "" : '<div><dt>Justificado</dt><dd>' + esc(mt(f.justificado)) + "</dd></div><div><dt>Por justificar</dt><dd>" + esc(mt(f.porJustificar)) + "</dd></div><div><dt>Controlo</dt><dd>" + esc(f.estadoControlo) + "</dd></div>") + "</dl>";
    if (!porAbrir && !fechado) h += '<p class="note"><strong>Próxima acção:</strong> ' + esc(f.proximaAccao) + (f.alertaMinimo ? " · saldo abaixo do mínimo (" + esc(mt(f.valorMinimo)) + ")" : "") + "</p>";
    if (porAbrir && !f.gestor) h += '<p class="note fm-aviso">A entrega não tem gestor («Requisitado Por»). Corrija o lançamento em Despesas antes de criar o fundo.</p>';

    // Escolha de despesas (Criar fundo / Editar despesas): como o formulário, mover entre «pendentes» e «do fundo»
    if (emEdicao) {
      const cands = F.candidatas(ctx().registos(), f), sel = edicao.ids;
      const doFundo = f.despesas.map((d) => ({...d, requisitadoPor: d.registo.requisitadoPor, empresa: d.registo.empresa}));
      const linhas = doFundo.concat(cands);
      h += '<h4>Despesas do fundo <small>(marque as que o gestor pagou com o fundo)</small></h4><p class="note">Candidatas: despesas Pendentes, sem despacho e sem outro fundo. Primeiro as da mesma empresa e as requisitadas pelo gestor.</p>'
        + '<input type="search" id="fm-cand-busca" placeholder="Filtrar despesas…" value="' + esc(edicao.busca || "") + '">'
        + '<div class="table-wrap fm-cands"><table class="data-table"><thead><tr><th></th><th>Data</th><th>Fornecedor / descrição</th><th>Categoria</th><th>Empresa</th><th class="num">Valor</th></tr></thead><tbody>'
        + linhas.filter((d) => !edicao.busca || (d.fornecedor + " " + d.descricao + " " + d.categoria + " " + d.empresa + " " + d.requisitadoPor).toLowerCase().includes(edicao.busca.toLowerCase()) || sel.has(d.id)).slice(0, 300)
          .map((d) => '<tr class="' + (d.empresa && f.empresa && d.empresa !== f.empresa ? "fm-outra-emp" : "") + '"><td><input type="checkbox" data-fm-sel="' + esc(d.id) + '"' + (sel.has(d.id) ? " checked" : "") + ' aria-label="Incluir no fundo"></td><td>' + esc(dataPt(d.data)) + "</td><td>" + esc(d.fornecedor || "—") + "<br><small>" + esc(d.descricao.slice(0, 80)) + (d.requisitadoPor ? " · " + esc(d.requisitadoPor) : "") + "</small></td><td>" + esc(d.categoria) + "</td><td>" + esc(d.empresa) + '</td><td class="num">' + esc(mt(d.valor)) + "</td></tr>").join("")
        + "</tbody></table></div>"
        + '<div class="fm-botoes"><button type="button" class="btn btn-primary" data-fm-acc="gravar-fundo"' + (f.gestor ? "" : " disabled") + ">" + (porAbrir ? "Criar fundo" : "Gravar despesas") + '</button><button type="button" class="btn" data-fm-acc="cancelar-edicao">Cancelar</button></div>';
    } else if (porAbrir) {
      h += '<div class="fm-botoes"><button type="button" class="btn btn-primary" data-fm-acc="editar"' + (f.gestor ? "" : " disabled") + ">Criar fundo</button></div>";
    } else {
      // Despesas do fundo com o documento (só justifica a despesa com documento válido)
      h += "<h4>Despesas do fundo (" + f.despesas.length + ")</h4>";
      if (!f.despesas.length) h += '<p class="note">Ainda sem despesas.</p>';
      else h += '<div class="table-wrap"><table class="data-table fm-docs"><thead><tr><th>Data</th><th>Fornecedor / descrição</th><th class="num">Valor</th><th>Documento</th><th>Válido?</th><th>Observação</th></tr></thead><tbody>'
        + f.despesas.map((d) => "<tr><td>" + esc(dataPt(d.data)) + "</td><td>" + esc(d.fornecedor || "—") + "<br><small>" + esc(d.categoria) + " · " + esc(d.descricao.slice(0, 60)) + '</small></td><td class="num">' + esc(mt(d.valor)) + "</td>"
          + (fechado ? "<td>" + esc(d.documento || "—") + "</td><td>" + esc(d.documentoOk || "—") + "</td><td>" + esc(d.observacao) + "</td>"
            : '<td><input type="text" data-fm-doc="' + esc(d.id) + '" value="' + esc(d.documento) + '" placeholder="FT / VD / recibo nº" size="12"></td><td><select data-fm-ok="' + esc(d.id) + '"><option value=""' + (!d.documentoOk ? " selected" : "") + ">—</option><option" + (d.documentoOk === "Sim" ? " selected" : "") + ">Sim</option><option" + (d.documentoOk === "Não" ? " selected" : "") + '>Não</option></select></td><td><input type="text" data-fm-obs="' + esc(d.id) + '" value="' + esc(d.observacao) + '" placeholder="Obrigatória se não for válido" size="16"></td>')
          + "</tr>").join("") + "</tbody></table></div>";
      if (!fechado) {
        h += '<div class="fm-botoes">' + (f.despesas.length ? '<button type="button" class="btn btn-primary" data-fm-acc="gravar-docs">Gravar documentos</button>' : "") + '<button type="button" class="btn" data-fm-acc="editar">Editar despesas</button><button type="button" class="btn" data-fm-acc="imprimir">Imprimir prestação de contas</button></div>';
        // Controlo do Sistema Central
        h += '<h4>Controlo</h4><div class="fm-controlo">'
          + '<label>Prestação de contas<input type="date" id="fm-prestacao" value="' + esc(F.iso(c.Data_Prestacao_Contas)) + '" max="' + hoje() + '"></label>'
          + '<label>Verificação da Tesouraria<input type="date" id="fm-verificacao" value="' + esc(F.iso(c.Data_Verificacao)) + '" max="' + hoje() + '"></label>'
          + '<label>Verificado por<input type="text" id="fm-verificado-por" value="' + esc(c.Verificado_Por || "") + '" placeholder="' + esc(window.TES_UTILIZADOR?.nome?.() || "") + '"></label>'
          + '<label title="Abaixo deste saldo o painel avisa que a prestação de contas deve começar">Saldo mínimo (MT)<input type="number" id="fm-minimo" min="0" step="0.01" value="' + esc(c.Valor_Minimo ?? "") + '"></label>'
          + '<label class="fm-largo">Observações<input type="text" id="fm-obs" value="' + esc(c.Observacoes || "") + '"></label>'
          + '<button type="button" class="btn" data-fm-acc="gravar-controlo">Gravar controlo</button></div>'
          + '<details class="fm-override"' + (String(c.Override_Reposicao) === "Sim" ? " open" : "") + '><summary>Override: fechar sem estar apto</summary><p class="note">A Gestora pode fechar e repor sem justificação completa. Fica registado, com motivo e quem autorizou.</p>'
          + '<label><input type="checkbox" id="fm-ov"' + (String(c.Override_Reposicao) === "Sim" ? " checked" : "") + "> Autorizar override</label>"
          + '<label>Motivo<input type="text" id="fm-ov-motivo" value="' + esc(c.Motivo_Override_Reposicao || "") + '"></label><label>Autorizado por<input type="text" id="fm-ov-por" value="' + esc(c.Autorizado_Por || "") + '"></label>'
          + '<button type="button" class="btn" data-fm-acc="gravar-override">Gravar override</button></details>'
          + '<h4>Fechar o fundo</h4><p class="note">' + (f.podeFechar ? (f.apto ? "Apto: pode fechar." : "Apto por override.") : "Ainda não pode fechar: " + esc(f.motivoNaoApto) + ".") + " Fechar põe «Estado Fundo» Fechado e Status Pago em todas as linhas do fundo (entrega e despesas).</p>"
          + '<div class="fm-controlo"><label>Nº da requisição de reposição<input type="text" id="fm-req" value="' + esc(c.Nr_Requisicao_Reposicao || "") + '" placeholder="opcional"></label>'
          + '<button type="button" class="btn btn-primary" data-fm-acc="fechar-fundo"' + (f.podeFechar ? "" : " disabled") + ">Fechar fundo</button></div>";
      } else {
        h += '<p class="note">Fechado' + (c.Data_Fecho ? " em " + esc(dataPt(F.iso(c.Data_Fecho))) : "") + (c.Fechado_Por ? " por " + esc(c.Fechado_Por) : "") + (c.Nr_Requisicao_Reposicao ? " · reposição " + esc(c.Nr_Requisicao_Reposicao) : "") + (String(c.Override_Reposicao) === "Sim" ? " · override: " + esc(c.Motivo_Override_Reposicao) + " (" + esc(c.Autorizado_Por) + ")" : "") + '.</p><div class="fm-botoes"><button type="button" class="btn" data-fm-acc="imprimir">Imprimir prestação de contas</button></div>';
      }
    }
    h += '<p class="note" id="fm-ficha-status" role="status"></p>';
    el.innerHTML = h; el.hidden = false;
  }
  function somaEdicao() {
    const f = procurar(aberto); if (!f || !edicao) return 0;
    const valores = new Map(f.despesas.map((d) => [d.id, d.valor]).concat(F.candidatas(ctx().registos(), f).map((d) => [d.id, d.valor])));
    return [...edicao.ids].reduce((s, id) => s + (valores.get(id) || 0), 0);
  }

  // ---------- Gravar ----------
  async function enviar(pedido, ok) {
    if (ocupado) return;
    const st = $("fm-ficha-status"), c = ctx();
    if (!c.escritaDisponivel?.()) { st.textContent = "Escrita não configurada: indique o endpoint da base mãe em «Conectar base de dados»."; return; }
    ocupado = true; $("fm-ficha").querySelectorAll("button").forEach((b) => (b.disabled = true)); st.textContent = "A gravar…";
    try {
      const r = await c.escrever({operacao: "base.fundo", id_pedido: crypto.randomUUID(), ...pedido});
      status(r.mensagem || "Gravado.", "ok");
      if (ok) ok(r);
      edicao = null;
      await Promise.allSettled([c.recarregarDespesas?.(), c.recarregarBase?.()]);
      desenhar();
    } catch (e) { st.textContent = e.message; $("fm-ficha").querySelectorAll("button").forEach((b) => (b.disabled = false)); }
    finally { ocupado = false; }
  }
  function lerDocs() {
    const fx = $("fm-ficha"), out = [];
    fx.querySelectorAll("[data-fm-doc]").forEach((i) => { const id = i.dataset.fmDoc; out.push({ID_Despesa: id, Documento: i.value.trim(), Documento_OK: fx.querySelector('[data-fm-ok="' + CSS.escape(id) + '"]').value, Observacao: fx.querySelector('[data-fm-obs="' + CSS.escape(id) + '"]').value.trim()}); });
    return out;
  }
  function imprimir(f) {
    const w = window.open("", "_blank"); if (!w) return;
    const c = f.controlo || {};
    w.document.write('<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><title>' + esc(f.id) + '</title><style>body{font:13px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:left}.n{text-align:right}h1{font-size:18px}.ass{margin-top:48px;display:flex;gap:60px}.ass div{border-top:1px solid #000;padding-top:4px;width:220px}</style></head><body>'
      + "<h1>Prestação de contas · Fundo de maneio " + esc(f.id) + "</h1><p>Gestor: <b>" + esc(f.gestor) + "</b> · Empresa: " + esc(f.empresa) + " · Entrega: " + esc(dataPt(f.data)) + " · Entregue: <b>" + esc(mt(f.entregue)) + "</b></p>"
      + '<table><thead><tr><th>Data</th><th>Fornecedor</th><th>Descrição</th><th>Categoria</th><th>Documento</th><th>Válido</th><th class="n">Valor</th></tr></thead><tbody>'
      + f.despesas.map((d) => "<tr><td>" + esc(dataPt(d.data)) + "</td><td>" + esc(d.fornecedor) + "</td><td>" + esc(d.descricao) + "</td><td>" + esc(d.categoria) + "</td><td>" + esc(d.documento) + "</td><td>" + esc(d.documentoOk) + '</td><td class="n">' + esc(mt(d.valor)) + "</td></tr>").join("")
      + '</tbody><tfoot><tr><th colspan="6">Total das despesas</th><th class="n">' + esc(mt(f.gasto)) + '</th></tr><tr><th colspan="6">Justificado (documento válido)</th><th class="n">' + esc(mt(f.justificado)) + '</th></tr><tr><th colspan="6">Saldo (entregue − despesas)</th><th class="n">' + esc(mt(f.saldo)) + "</th></tr></tfoot></table>"
      + "<p>Prestação de contas: " + esc(dataPt(F.iso(c.Data_Prestacao_Contas))) + " · Verificação: " + esc(dataPt(F.iso(c.Data_Verificacao))) + (c.Verificado_Por ? " por " + esc(c.Verificado_Por) : "") + "</p>"
      + '<div class="ass"><div>O gestor</div><div>A Tesouraria</div></div><script>print()<\/script></body></html>');
    w.document.close();
  }

  $("fm-ficha").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fm-acc]"); if (!b) return;
    const f = procurar(aberto); if (!f) return;
    const acc = b.dataset.fmAcc, c = f.controlo || {};
    if (acc === "fechar-ficha") return fecharFicha();
    if (acc === "editar") { edicao = {chave: aberto, ids: new Set(f.despesas.map((d) => d.id)), busca: ""}; return ficha(f); }
    if (acc === "cancelar-edicao") { edicao = null; return ficha(f); }
    if (acc === "imprimir") return imprimir(f);
    if (acc === "gravar-fundo") {
      const ids = [...edicao.ids], total = somaEdicao();
      if (total > f.entregue && !confirm("As despesas (" + mt(total) + ") passam o valor entregue (" + mt(f.entregue) + "). Gravar mesmo assim?")) return;
      return enviar(f.id ? {accao: "gravar", id_fundo: f.id, despesas: ids} : {accao: "gravar", entrega: f.entrega.idDocumento, despesas: ids}, (r) => { if (r.estado) aberto = r.estado; });
    }
    if (acc === "gravar-docs") return enviar({accao: "documentos", id_fundo: f.id, linhas: lerDocs()});
    if (acc === "gravar-controlo") {
      const dados = {Data_Prestacao_Contas: $("fm-prestacao").value, Data_Verificacao: $("fm-verificacao").value, Verificado_Por: $("fm-verificado-por").value.trim() || ($("fm-verificacao").value ? window.TES_UTILIZADOR?.nome?.() || "" : ""), Valor_Minimo: $("fm-minimo").value, Observacoes: $("fm-obs").value.trim()};
      for (const k of Object.keys(dados)) if (String(dados[k] ?? "") === String(k.startsWith("Data_") ? F.iso(c[k]) : c[k] ?? "")) delete dados[k];
      if (!Object.keys(dados).length) { $("fm-ficha-status").textContent = "Nada mudou."; return; }
      return enviar({accao: "controlo", id_fundo: f.id, dados});
    }
    if (acc === "gravar-override") return enviar({accao: "controlo", id_fundo: f.id, dados: {Override_Reposicao: $("fm-ov").checked ? "Sim" : "Não", Motivo_Override_Reposicao: $("fm-ov-motivo").value.trim(), Autorizado_Por: $("fm-ov-por").value.trim()}});
    if (acc === "fechar-fundo") {
      if (!confirm("Fechar o fundo " + f.id + "? Todas as linhas ficam com Estado Fundo «Fechado» e Status «Pago».")) return;
      return enviar({accao: "fechar", id_fundo: f.id, nr_requisicao_reposicao: $("fm-req").value.trim()});
    }
  });
  $("fm-ficha").addEventListener("change", (e) => {
    const s = e.target.closest("[data-fm-sel]"); if (!s || !edicao) return;
    if (s.checked) edicao.ids.add(s.dataset.fmSel); else edicao.ids.delete(s.dataset.fmSel);
    const f = procurar(aberto); if (f) { const y = $("fm-ficha").scrollTop; ficha(f); $("fm-ficha").scrollTop = y; }
  });
  $("fm-ficha").addEventListener("input", (e) => {
    if (e.target.id !== "fm-cand-busca" || !edicao) return;
    edicao.busca = e.target.value; const f = procurar(aberto); if (f) { ficha(f); const i = $("fm-cand-busca"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  });
  $("fm-lista").addEventListener("click", (e) => { const tr = e.target.closest("[data-fm]"); if (!tr) return; edicao = null; const f = procurar(tr.dataset.fm); if (f) ficha(f); });
  $("fm-lista").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.closest("[data-fm]")?.click(); });
  ["fm-estado", "fm-empresa", "fm-gestor", "fm-ano", "fm-mes"].forEach((id) => $(id).addEventListener("change", desenhar));
  $("fm-busca").addEventListener("input", desenhar);
  $("fm-tolerancia").addEventListener("click", async () => {
    const v = prompt("Valor por justificar tolerado para fechar um fundo (MT). Zero = tudo justificado.", String(tolerancia()));
    if (v === null) return;
    const n = Number(String(v).replace(",", "."));
    if (!(n >= 0)) { status("Valor inválido.", "aviso"); return; }
    try { await ctx().escrever({operacao: "base.configurar", id_pedido: crypto.randomUUID(), definicoes: [{Chave: "Fundo_Tolerancia_MZN", Valor: n.toFixed(2)}]}); status("Tolerância gravada.", "ok"); await ctx().recarregarBase?.(); desenhar(); }
    catch (e) { status(e.message, "aviso"); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("fm-ficha").hidden) fecharFicha(); });
  document.addEventListener("tes:contexto", () => { if (document.getElementById("fundos")?.classList.contains("active")) desenhar(); });
  document.querySelectorAll('[data-view="fundos"]').forEach((b) => b.addEventListener("click", () => setTimeout(desenhar, 0)));
  window.TES_FUNDOS_UI = Object.freeze({desenhar});
})();
