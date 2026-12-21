/* Fundos de maneio — página. Lê as despesas (Lançamentos) e o controlo (tbl_FundosCiclos, tbl_FundosDocumentos) pelo
 * app.js (TES_CONTEXTO), calcula com fundos-core.js (TES_FUNDOS) e grava pelo Office Script (base.fundo → fundo.gravar).
 * Fluxo do formulário Despachos → Fundo: Por pagar → Por abrir → Criar fundo (ou reforço) → Aberto → Fechar (→ reposição).
 * Controlo do Sistema Central: prestação de contas, verificação, documento de cada despesa, override. */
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
  const dias = (d) => (d ? Math.round((Date.parse(hoje()) - Date.parse(d)) / 86400000) : null);
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const COR = {"Por pagar": "fm-por-pagar", "Por abrir": "fm-por-abrir", Aberto: "fm-aberto", Fechado: "fm-fechado"}; // como no formulário: azul, laranja, verde
  const ORDEM = {"Por abrir": 1, Aberto: 0, "Por pagar": 2, Fechado: 3};
  let dados = null, aberto = null, edicao = null, ocupado = false, sujo = false, novaAberta = false;

  function tolerancia() {
    const c = ctx().tabela("tblConfiguracoes").find((x) => String(x.Chave) === "Fundo_Tolerancia_MZN");
    return Math.max(0, Number(c?.Valor) || 0);
  }
  function carregar() {
    const c = ctx();
    dados = F.montar({registos: c.registos(), ciclos: c.tabela("tbl_FundosCiclos"), documentos: c.tabela("tbl_FundosDocumentos"), tolerancia: tolerancia()});
    return dados;
  }
  const todos = () => dados.porPagar.concat(dados.porAbrir, dados.fundos);
  const chaveDe = (f) => f.id || "ent:" + f.entrega?.idDocumento;
  const procurar = (k) => todos().find((f) => chaveDe(f) === k) || null;
  function status(msg, tipo = "") { const el = $("fm-status"); el.textContent = msg; el.className = "note " + (tipo ? "fm-" + tipo : ""); }

  function opcoes(id, valores, todosTxt) {
    const el = $(id), v = el.value;
    el.innerHTML = '<option value="">' + todosTxt + "</option>" + valores.map((x) => '<option value="' + esc(x[0]) + '">' + esc(x[1]) + "</option>").join("");
    if ([...el.options].some((o) => o.value === v)) el.value = v;
  }
  function filtros() {
    const lista = todos(), uniq = (f) => [...new Set(lista.map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    opcoes("fm-empresa", uniq((f) => f.empresa).map((x) => [x, x]), "Todas");
    opcoes("fm-gestor", uniq((f) => f.gestor).map((x) => [x, x]), "Todos");
    opcoes("fm-ano", uniq((f) => f.data.slice(0, 4)).reverse().map((x) => [x, x]), "Todos");
    opcoes("fm-mes", MESES.map((m, i) => [String(i + 1).padStart(2, "0"), m]), "Todos");
  }

  // ---------- Lista ----------
  function desenhar() {
    if (!ctx().ligado()) { $("fm-kpis").innerHTML = ""; $("fm-lista").innerHTML = '<p class="note">Conecte a base de dados para ver os fundos de maneio.</p>'; return; }
    carregar(); filtros();
    $("fm-tolerancia").textContent = "Tolerância: " + mt(tolerancia());
    const k = F.resumo(dados.fundos, dados.porAbrir, dados.porPagar);
    // Indicadores clicáveis: filtram a lista
    $("fm-kpis").innerHTML = [["Aberto", "Fundos abertos", k.abertos + " · " + mt(k.entregueAberto)], ["Aberto", "Saldo com os gestores", mt(k.saldoGestores)],
      ["Aberto", "Por justificar", mt(k.porJustificar), k.porJustificar > 0 ? "neg" : ""], ["Por abrir", "Entregas por abrir", k.porAbrir + " · " + mt(k.valorPorAbrir), k.porAbrir ? "neg" : ""],
      ["Por pagar", "Entregas por pagar", k.porPagar + " · " + mt(k.valorPorPagar)], ["Fechado", "Overrides", String(k.overrides)]]
      .map(([est, t, v, c]) => '<button type="button" class="orc-kpi fm-kpi ' + (c || "") + (($("fm-estado").value || "") === est ? " activo" : "") + '" data-fm-filtro="' + esc(est) + '" title="Mostrar: ' + esc(est) + '"><span>' + esc(t) + "</span><strong>" + esc(v) + "</strong></button>").join("");
    const lista = F.filtrar(todos(), {estado: $("fm-estado").value, empresa: $("fm-empresa").value, gestor: $("fm-gestor").value, ano: $("fm-ano").value, mes: $("fm-mes").value, busca: $("fm-busca").value})
      .sort((a, b) => (ORDEM[a.estado] - ORDEM[b.estado]) || ((b.podeFechar ? 1 : 0) - (a.podeFechar ? 1 : 0)) || a.data.localeCompare(b.data));
    if (dados.avisos.length) status("Atenção: " + dados.avisos.join(" "), "aviso");
    if (!lista.length) { $("fm-lista").innerHTML = '<p class="note fm-vazio">Nenhum fundo com estes filtros.' + (k.porAbrir ? " Há " + k.porAbrir + " entrega(s) por abrir." : "") + "</p>"; return; }
    $("fm-lista").innerHTML = '<table class="data-table fm-tab"><thead><tr><th>Estado</th><th>Fundo</th><th>Gestor</th><th>Empresa</th><th>Entrega</th><th class="num">Entregue</th><th class="num">Despesas</th><th class="num">Saldo</th><th>Justificado</th><th>Próxima acção</th></tr></thead><tbody>'
      + lista.map((f) => { const pct = f.entregue ? Math.min(100, Math.round((f.justificado / f.entregue) * 100)) : 0, d = dias(f.data);
        return '<tr class="fm-linha" data-fm="' + esc(chaveDe(f)) + '" tabindex="0"><td><span class="fm-chip ' + COR[f.estado] + '">' + esc(f.estado) + "</span>" + (f.estadoControlo && !f.fechado ? "<br><small>" + esc(f.estadoControlo) + "</small>" : "") + "</td>"
          + "<td>" + esc(f.id || "—") + (f.entregas && f.entregas.length > 1 ? "<br><small>+" + (f.entregas.length - 1) + " reforço(s)</small>" : "") + "</td><td>" + esc(f.gestor || "⚠ sem gestor") + "</td><td>" + esc(f.empresa) + "</td><td>" + esc(dataPt(f.data)) + (d !== null && !f.fechado ? "<br><small>há " + d + " dias</small>" : "") + "</td>"
          + '<td class="num">' + esc(mt(f.entregue)) + '</td><td class="num">' + (f.id ? esc(mt(f.gasto)) + " <small>(" + f.despesas.length + ")</small>" : "—") + '</td><td class="num' + (f.saldo < 0 ? " neg" : "") + '">' + (f.id ? esc(mt(f.saldo)) : "—") + "</td>"
          + "<td>" + (f.id ? '<div class="fm-barra" title="' + pct + '% justificado com documento válido"><span style="width:' + pct + '%"></span></div><small>' + pct + "%</small>" : "—") + "</td><td>" + (f.alertaMinimo ? "⚠ " : "") + esc(f.proximaAccao || "—") + "</td></tr>"; }).join("")
      + "</tbody></table>";
    if (aberto) { const f = procurar(aberto); if (f) ficha(f); else fecharFicha(true); }
  }

  // ---------- Ficha ----------
  function fecharFicha(forcar) {
    if (!forcar && sujo && !confirm("Há documentos alterados e não gravados. Fechar sem gravar?")) return;
    $("fm-ficha").hidden = true; aberto = null; edicao = null; sujo = false; novaAberta = false;
  }
  function etapas(f) {
    const c = f.controlo || {};
    const passos = [["Entrega paga", f.estado !== "Por pagar"], ["Fundo criado", !!f.id], ["Despesas", f.despesas.length > 0], ["Prestação de contas", !!c.Data_Prestacao_Contas], ["Verificação", !!c.Data_Verificacao], ["Fechado", !!f.fechado]];
    const actual = passos.findIndex((p) => !p[1]);
    return '<ol class="fm-etapas">' + passos.map(([n, ok], i) => '<li class="' + (ok ? "feito" : i === actual ? "actual" : "") + '">' + esc(n) + "</li>").join("") + "</ol>";
  }
  function ficha(f) {
    aberto = chaveDe(f);
    const el = $("fm-ficha"), c = f.controlo || {}, porAbrir = f.estado === "Por abrir", porPagar = f.estado === "Por pagar", fechado = f.fechado;
    const emEdicao = edicao && edicao.chave === aberto, soma = emEdicao ? somaEdicao() : f.gasto, saldo = f.entregue - soma;
    let h = '<div class="fm-ficha-top"><h3>' + esc(f.id || (porPagar ? "Entrega por pagar" : "Entrega por abrir") + " · " + (f.gestor || "sem gestor")) + ' <span class="fm-chip ' + COR[f.estado] + '">' + esc(f.estado) + '</span></h3><button type="button" class="text-btn" data-fm-acc="fechar-ficha" aria-label="Fechar">✕</button></div>'
      + etapas(f)
      + '<dl class="fm-resumo"><div><dt>Gestor</dt><dd>' + esc(f.gestor || "—") + "</dd></div><div><dt>Empresa</dt><dd>" + esc(f.empresa) + "</dd></div><div><dt>Entregue</dt><dd>" + esc(mt(f.entregue)) + "</dd></div>"
      + (porPagar || (porAbrir && !emEdicao) ? "" : "<div><dt>Despesas</dt><dd>" + esc(mt(soma)) + '</dd></div><div><dt>Saldo com o gestor</dt><dd class="' + (saldo < 0 ? "neg" : "") + '">' + esc(mt(saldo)) + "</dd></div>")
      + (f.id ? "<div><dt>Justificado</dt><dd>" + esc(mt(f.justificado)) + "</dd></div><div><dt>Por justificar</dt><dd>" + esc(mt(f.porJustificar)) + "</dd></div>" : "") + "</dl>";
    // Entregas (a inicial e os reforços)
    const ents = f.entregas || (f.entrega ? [f.entrega] : []);
    h += '<p class="note fm-entregas">' + (ents.length > 1 ? "Entregas: " : "Entrega: ") + ents.map((e) => esc(dataPt(F.iso(e.data))) + " · " + esc(mt(e.valor)) + (e.despacho ? " · " + esc(e.despacho) : "") + (e.nr ? " · lançamento " + esc(e.nr) : "")).join(" + ") + "</p>";
    if (saldo < 0 && !porPagar) h += '<p class="note fm-aviso">As despesas passam o valor entregue em ' + esc(mt(-saldo)) + ": o gestor pagou do seu bolso; reembolse-o com uma despesa normal ou um reforço.</p>";

    if (porPagar) {
      h += '<p class="note">A entrega ainda não saiu do banco (' + esc(f.entrega.estado) + '). Só depois de paga se abre o fundo.</p><div class="fm-botoes"><button type="button" class="btn" data-fm-ir="' + (f.entrega.estado === "Pendente" ? "despachos" : "pagamentos") + '">' + (f.entrega.estado === "Pendente" ? "Ir para Despachos" : "Ir para Pagamentos e Saídas") + "</button></div>";
    } else if (porAbrir && !f.gestor) {
      h += '<p class="note fm-aviso">A entrega não tem gestor («Requisitado Por»). Indique quem recebeu o dinheiro: é o responsável único pelo fundo.</p>'
        + '<div class="fm-controlo"><label>Gestor<input type="text" id="fm-gestor-novo" list="fm-lista-gestores" placeholder="Nome de quem recebeu"></label><button type="button" class="btn btn-primary" data-fm-acc="definir-gestor">Gravar gestor</button></div>'
        + '<datalist id="fm-lista-gestores">' + [...new Set(todos().map((x) => x.gestor).filter(Boolean))].map((g) => '<option value="' + esc(g) + '">').join("") + "</datalist>";
    } else if (emEdicao) {
      const cands = F.candidatas(ctx().registos(), f, {comRequisicao: edicao.comRequisicao}), sel = edicao.ids;
      const linhas = f.despesas.map((d) => ({...d, requisitadoPor: d.registo.requisitadoPor, empresa: d.registo.empresa, requisicao: d.registo.requisicao})).concat(cands);
      const q = (edicao.busca || "").toLowerCase();
      h += "<h4>" + (porAbrir ? "Criar fundo: escolha as despesas" : "Editar as despesas do fundo") + '</h4><p class="note">Marque as despesas que o gestor pagou com este dinheiro: ficam <b>pagas pelo fundo</b> (meio «Fundo de Maneio»); as que retirar voltam a Pendente. Candidatas: lançamentos <b>Pendentes, sem despacho, sem outro fundo' + (edicao.comRequisicao ? "" : " e sem nº de requisição") + "</b> (como no formulário), primeiro as da mesma empresa e as requisitadas pelo gestor. Se a despesa ainda não existe, crie o fundo e use «Registar despesa».</p>"
        + '<div class="fm-controlo"><label class="fm-largo">Filtrar<input type="search" id="fm-cand-busca" placeholder="Fornecedor, categoria, empresa…" value="' + esc(edicao.busca || "") + '"></label><label class="fm-check"><input type="checkbox" id="fm-com-req"' + (edicao.comRequisicao ? " checked" : "") + "> Mostrar também as que têm nº de requisição</label></div>"
        + '<div class="table-wrap fm-cands"><table class="data-table"><thead><tr><th></th><th>Data</th><th>Fornecedor / descrição</th><th>Categoria</th><th>Empresa</th><th class="num">Valor</th></tr></thead><tbody>'
        + (linhas.filter((d) => sel.has(d.id) || !q || (d.fornecedor + " " + d.descricao + " " + d.categoria + " " + d.empresa + " " + (d.requisitadoPor || "")).toLowerCase().includes(q)).slice(0, 300)
          .map((d) => { const av = [d.antesEntrega && "anterior à entrega", d.empresa && f.empresa && d.empresa !== f.empresa && "outra empresa", d.requisicao && "requisição " + d.requisicao].filter(Boolean);
            return '<tr class="' + (av.length ? "fm-outra-emp" : "") + '"><td><input type="checkbox" data-fm-sel="' + esc(d.id) + '"' + (sel.has(d.id) ? " checked" : "") + ' aria-label="Incluir no fundo"></td><td>' + esc(dataPt(d.data)) + "</td><td>" + esc(d.fornecedor || "—") + "<br><small>" + esc((d.descricao || "").slice(0, 80)) + (d.requisitadoPor ? " · " + esc(d.requisitadoPor) : "") + (av.length ? ' · <span class="fm-aviso">' + esc(av.join(", ")) + "</span>" : "") + "</small></td><td>" + esc(d.categoria) + "</td><td>" + esc(d.empresa) + '</td><td class="num">' + esc(mt(d.valor)) + "</td></tr>"; }).join("") || '<tr><td colspan="6" class="note">Nenhuma despesa candidata.</td></tr>')
        + "</tbody></table></div>"
        + '<div class="fm-botoes fm-fixo"><span class="note">' + sel.size + " despesa(s) · " + esc(mt(soma)) + " · saldo " + esc(mt(saldo)) + '</span><button type="button" class="btn btn-primary" data-fm-acc="gravar-fundo">' + (porAbrir ? "Criar fundo" : "Gravar despesas") + '</button><button type="button" class="btn" data-fm-acc="cancelar-edicao">Cancelar</button></div>';
    } else if (porAbrir) {
      const alvo = f.fundoAbertoDoGestor;
      h += (alvo ? '<p class="note">' + esc(f.gestor) + " já tem o fundo <b>" + esc(alvo.id) + "</b> aberto (saldo " + esc(mt(alvo.saldo)) + "). Se esta entrega é um reforço desse fundo, junte-a; se é um fundo novo (por exemplo, o do mês seguinte), crie-o.</p>" : "")
        + '<div class="fm-botoes">' + (alvo ? '<button type="button" class="btn btn-primary" data-fm-acc="reforco" data-fm-alvo="' + esc(alvo.id) + '">Juntar como reforço a ' + esc(alvo.id) + "</button>" : "") + '<button type="button" class="btn' + (alvo ? "" : " btn-primary") + '" data-fm-acc="editar">Criar fundo novo</button></div>';
    } else {
      // Despesas do fundo com o documento (só justifica a despesa com documento válido)
      h += "<h4>Despesas do fundo (" + f.despesas.length + ")</h4>";
      if (!f.despesas.length) h += '<p class="note">Ainda sem despesas. Junte despesas já lançadas («Editar despesas») ou registe as que o gestor trouxe («Registar despesa»).</p>';
      else h += '<div class="table-wrap"><table class="data-table fm-docs"><thead><tr><th>Data</th><th>Fornecedor / descrição</th><th class="num">Valor</th><th>Documento</th><th>Válido?</th><th>Observação</th></tr></thead><tbody>'
        + f.despesas.map((d) => { const av = [d.antesEntrega && "anterior à entrega", d.outroGestor && "requisitada por " + d.registo.requisitadoPor].filter(Boolean);
          return '<tr class="' + (d.documentoOk === "Sim" ? "fm-ok-linha" : d.documentoOk === "Não" ? "fm-nao-linha" : "") + '"><td>' + esc(dataPt(d.data)) + "</td><td>" + esc(d.fornecedor || "—") + "<br><small>" + esc(d.categoria) + " · " + esc(d.descricao.slice(0, 60)) + (av.length ? ' · <span class="fm-aviso">' + esc(av.join(", ")) + "</span>" : "") + '</small></td><td class="num">' + esc(mt(d.valor)) + "</td>"
          + (fechado ? "<td>" + esc(d.documento || "—") + "</td><td>" + esc(d.documentoOk || "—") + "</td><td>" + esc(d.observacao) + "</td>"
            : '<td><input type="text" data-fm-doc="' + esc(d.id) + '" value="' + esc(d.documento) + '" placeholder="FT / VD / recibo nº" size="12"></td><td><select data-fm-ok="' + esc(d.id) + '"><option value=""' + (!d.documentoOk ? " selected" : "") + ">—</option><option" + (d.documentoOk === "Sim" ? " selected" : "") + ">Sim</option><option" + (d.documentoOk === "Não" ? " selected" : "") + '>Não</option></select></td><td><input type="text" data-fm-obs="' + esc(d.id) + '" value="' + esc(d.observacao) + '" placeholder="Obrigatória se não for válido" size="16"></td>')
          + "</tr>"; }).join("") + "</tbody></table></div>";
      if (!fechado) {
        h += '<div class="fm-botoes">' + (f.despesas.length ? '<button type="button" class="btn btn-primary" data-fm-acc="gravar-docs">Gravar documentos</button><button type="button" class="btn" data-fm-acc="todos-validos" title="Marca como válidos os documentos já preenchidos">Validar preenchidos</button>' : "")
          + '<button type="button" class="btn" data-fm-acc="nova">Registar despesa</button><button type="button" class="btn" data-fm-acc="editar">Editar despesas</button><button type="button" class="btn" data-fm-acc="imprimir">Imprimir prestação de contas</button></div>';
        if (novaAberta) {
          const cats = [...new Set(ctx().registos().map((r) => r.categoria).filter((x) => x && !F.ehFundo(x)))].sort(), forns = [...new Set(ctx().registos().map((r) => r.fornecedor).filter(Boolean))].sort();
          h += '<form id="fm-nova" class="fm-nova"><h4>Registar despesa paga pelo fundo</h4><div class="fm-controlo">'
            + '<label>Data<input type="date" name="Data" required max="' + hoje() + '" min="' + esc(f.data) + '" value="' + hoje() + '"></label>'
            + '<label>Fornecedor<input type="text" name="Fornecedor" required list="fm-forns"></label><label>Categoria<input type="text" name="Categoria" required list="fm-cats"></label>'
            + '<label>Valor (MT)<input type="number" name="Valor" required min="0.01" step="0.01"></label><label class="fm-largo">Descrição<input type="text" name="Descrição"></label><label>Documento<input type="text" name="Documento" placeholder="FT / VD / recibo nº"></label>'
            + '</div><datalist id="fm-cats">' + cats.map((x) => '<option value="' + esc(x) + '">').join("") + '</datalist><datalist id="fm-forns">' + forns.slice(0, 800).map((x) => '<option value="' + esc(x) + '">').join("") + "</datalist>"
            + '<p class="note">Fica em Lançamentos como despesa <b>paga pelo fundo</b> (Status Pago, meio «Fundo de Maneio», referência ' + esc(f.id) + '); não se despacha. O gestor é ' + esc(f.gestor) + '.</p><div class="fm-botoes"><button type="submit" class="btn btn-primary">Registar</button><button type="button" class="btn" data-fm-acc="cancelar-nova">Cancelar</button></div></form>';
        }
        // Controlo do Sistema Central
        h += '<h4>Prestação de contas e verificação</h4><div class="fm-controlo">'
          + '<label>Prestação de contas<input type="date" id="fm-prestacao" value="' + esc(F.iso(c.Data_Prestacao_Contas)) + '" min="' + esc(f.data) + '" max="' + hoje() + '"></label>'
          + '<label>Verificação da Tesouraria<input type="date" id="fm-verificacao" value="' + esc(F.iso(c.Data_Verificacao)) + '" max="' + hoje() + '"></label>'
          + '<label>Verificado por<input type="text" id="fm-verificado-por" value="' + esc(c.Verificado_Por || "") + '" placeholder="' + esc(window.TES_UTILIZADOR?.nome?.() || "") + '"></label>'
          + '<label title="Abaixo deste saldo a próxima acção pede a prestação de contas">Saldo mínimo (MT)<input type="number" id="fm-minimo" min="0" step="0.01" value="' + esc(c.Valor_Minimo ?? "") + '"></label>'
          + '<label class="fm-largo">Observações<input type="text" id="fm-obs" value="' + esc(c.Observacoes || "") + '"></label>'
          + '<button type="button" class="btn" data-fm-acc="gravar-controlo">Gravar</button></div>'
          + '<details class="fm-override"' + (String(c.Override_Reposicao) === "Sim" ? " open" : "") + '><summary>Override: fechar sem estar apto</summary><p class="note">A Gestora pode fechar e repor sem justificação completa. Fica registado, com motivo e quem autorizou, e aparece na Conformidade.</p>'
          + '<label class="fm-check"><input type="checkbox" id="fm-ov"' + (String(c.Override_Reposicao) === "Sim" ? " checked" : "") + "> Autorizar override</label>"
          + '<label>Motivo<input type="text" id="fm-ov-motivo" value="' + esc(c.Motivo_Override_Reposicao || "") + '"></label><label>Autorizado por<input type="text" id="fm-ov-por" value="' + esc(c.Autorizado_Por || "") + '"></label>'
          + '<button type="button" class="btn" data-fm-acc="gravar-override">Gravar override</button></details>'
          + '<h4>Fechar o fundo</h4><p class="note">' + (f.podeFechar ? (f.apto ? "✓ Apto: pode fechar." : "✓ Apto por override.") : "Ainda não pode fechar: " + esc(f.motivoNaoApto) + ".") + " Fechar põe «Estado Fundo» Fechado (as despesas já estão pagas pelo fundo desde que entraram).</p>"
          + '<label class="fm-check"><input type="checkbox" id="fm-repor"' + (f.justificado > 0 ? " checked" : " disabled") + "> Criar a requisição de reposição (" + esc(mt(f.justificado)) + ", Pendente, para despachar ao mesmo gestor)</label>"
          + '<div class="fm-botoes"><button type="button" class="btn btn-primary" data-fm-acc="fechar-fundo"' + (f.podeFechar ? "" : " disabled") + ">Fechar fundo</button></div>";
      } else {
        h += '<p class="note">Fechado' + (c.Data_Fecho ? " em " + esc(dataPt(F.iso(c.Data_Fecho))) : "") + (c.Fechado_Por ? " por " + esc(c.Fechado_Por) : "") + (c.Nr_Requisicao_Reposicao ? " · reposição " + esc(c.Nr_Requisicao_Reposicao) : "") + (String(c.Override_Reposicao) === "Sim" ? " · override: " + esc(c.Motivo_Override_Reposicao) + " (" + esc(c.Autorizado_Por) + ")" : "") + '.</p><div class="fm-botoes"><button type="button" class="btn" data-fm-acc="imprimir">Imprimir prestação de contas</button><button type="button" class="btn" data-fm-acc="reabrir">Reabrir</button></div>';
      }
    }
    h += '<p class="note" id="fm-ficha-status" role="status" aria-live="polite"></p>';
    const y = el.scrollTop; el.innerHTML = h; el.hidden = false; el.scrollTop = y;
  }
  function somaEdicao() {
    const f = procurar(aberto); if (!f || !edicao) return 0;
    const valores = new Map(f.despesas.map((d) => [d.id, d.valor]).concat(F.candidatas(ctx().registos(), f, {comRequisicao: true}).map((d) => [d.id, d.valor])));
    return [...edicao.ids].reduce((s, id) => s + (valores.get(id) || 0), 0);
  }

  // ---------- Gravar ----------
  async function enviar(pedido, ok) {
    if (ocupado) return;
    const st = $("fm-ficha-status"), c = ctx();
    if (!c.escritaDisponivel?.()) { st.textContent = "Escrita não configurada: indique o endpoint da base mãe em «Conectar base de dados»."; return; }
    ocupado = true; $("fm-ficha").querySelectorAll("button").forEach((b) => (b.disabled = true)); st.textContent = "A gravar…"; $("fm-ficha").classList.add("ocupado");
    try {
      const r = await c.escrever({operacao: "base.fundo", id_pedido: crypto.randomUUID(), ...pedido});
      status(r.mensagem || "Gravado.", "ok");
      edicao = null; sujo = false; novaAberta = false;
      if (ok) ok(r);
      await Promise.allSettled([c.recarregarDespesas?.(), c.recarregarBase?.()]);
      desenhar();
      const s2 = $("fm-ficha-status"); if (s2) s2.textContent = "✓ " + (r.mensagem || "Gravado.");
    } catch (e) { st.textContent = e.message; $("fm-ficha").querySelectorAll("button").forEach((b) => (b.disabled = false)); }
    finally { ocupado = false; $("fm-ficha").classList.remove("ocupado"); }
  }
  function lerDocs() {
    const fx = $("fm-ficha"), out = [];
    fx.querySelectorAll("[data-fm-doc]").forEach((i) => { const id = i.dataset.fmDoc; out.push({ID_Despesa: id, Documento: i.value.trim(), Documento_OK: fx.querySelector('[data-fm-ok="' + CSS.escape(id) + '"]').value, Observacao: fx.querySelector('[data-fm-obs="' + CSS.escape(id) + '"]').value.trim()}); });
    return out;
  }
  function imprimir(f) {
    const w = window.open("", "_blank"); if (!w) return;
    const c = f.controlo || {}, ents = f.entregas || [f.entrega];
    w.document.write('<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><title>' + esc(f.id) + '</title><style>body{font:13px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:left}.n{text-align:right}h1{font-size:18px}.ass{margin-top:48px;display:flex;gap:60px}.ass div{border-top:1px solid #000;padding-top:4px;width:200px}</style></head><body>'
      + "<h1>Prestação de contas · Fundo de maneio " + esc(f.id) + "</h1><p>Gestor: <b>" + esc(f.gestor) + "</b> · Empresa: " + esc(f.empresa) + "</p><p>Entregas: " + ents.map((e) => esc(dataPt(F.iso(e.data))) + " " + esc(mt(e.valor))).join(" + ") + " = <b>" + esc(mt(f.entregue)) + "</b></p>"
      + '<table><thead><tr><th>Data</th><th>Fornecedor</th><th>Descrição</th><th>Categoria</th><th>Documento</th><th>Válido</th><th class="n">Valor</th></tr></thead><tbody>'
      + f.despesas.map((d) => "<tr><td>" + esc(dataPt(d.data)) + "</td><td>" + esc(d.fornecedor) + "</td><td>" + esc(d.descricao) + "</td><td>" + esc(d.categoria) + "</td><td>" + esc(d.documento) + "</td><td>" + esc(d.documentoOk) + '</td><td class="n">' + esc(mt(d.valor)) + "</td></tr>").join("")
      + '</tbody><tfoot><tr><th colspan="6">Total das despesas</th><th class="n">' + esc(mt(f.gasto)) + '</th></tr><tr><th colspan="6">Justificado (documento válido)</th><th class="n">' + esc(mt(f.justificado)) + '</th></tr><tr><th colspan="6">Saldo em poder do gestor</th><th class="n">' + esc(mt(f.saldo)) + "</th></tr></tfoot></table>"
      + "<p>Prestação de contas: " + esc(dataPt(F.iso(c.Data_Prestacao_Contas))) + " · Verificação: " + esc(dataPt(F.iso(c.Data_Verificacao))) + (c.Verificado_Por ? " por " + esc(c.Verificado_Por) : "") + "</p>"
      + '<div class="ass"><div>O gestor</div><div>A Tesouraria</div><div>A Direcção</div></div><script>print()<\/script></body></html>');
    w.document.close();
  }

  $("fm-ficha").addEventListener("click", (e) => {
    const ir = e.target.closest("[data-fm-ir]"); if (ir) { fecharFicha(true); document.querySelector('[data-view="' + ir.dataset.fmIr + '"]')?.click(); return; }
    const b = e.target.closest("[data-fm-acc]"); if (!b) return;
    const f = procurar(aberto); if (!f) return;
    const acc = b.dataset.fmAcc, c = f.controlo || {}, st = $("fm-ficha-status");
    if (acc === "fechar-ficha") return fecharFicha();
    if (acc === "editar") { edicao = {chave: aberto, ids: new Set(f.despesas.map((d) => d.id)), busca: "", comRequisicao: false}; return ficha(f); }
    if (acc === "cancelar-edicao") { edicao = null; return ficha(f); }
    if (acc === "nova") { novaAberta = true; ficha(f); $("fm-nova")?.querySelector('[name="Fornecedor"]')?.focus(); return; }
    if (acc === "cancelar-nova") { novaAberta = false; return ficha(f); }
    if (acc === "imprimir") return imprimir(f);
    if (acc === "definir-gestor") { const g = $("fm-gestor-novo").value.trim(); if (g.length < 3) { st.textContent = "Indique o nome do gestor."; return; } return enviar({accao: "gestor", entrega: f.entrega.idDocumento, gestor: g}); }
    if (acc === "reforco") {
      const alvo = b.dataset.fmAlvo;
      if (!confirm("Juntar esta entrega (" + mt(f.entregue) + ") como reforço do fundo " + alvo + "?")) return;
      return enviar({accao: "reforco", id_fundo: alvo, entrega: f.entrega.idDocumento}, () => { aberto = alvo; });
    }
    if (acc === "gravar-fundo") {
      const ids = [...edicao.ids], total = somaEdicao();
      if (total > f.entregue && !confirm("As despesas (" + mt(total) + ") passam o valor entregue (" + mt(f.entregue) + "). Gravar mesmo assim?")) return;
      return enviar(f.id ? {accao: "gravar", id_fundo: f.id, despesas: ids} : {accao: "gravar", entrega: f.entrega.idDocumento, despesas: ids}, (r) => { if (r.estado) aberto = r.estado; });
    }
    if (acc === "todos-validos") {
      let n = 0; $("fm-ficha").querySelectorAll("[data-fm-doc]").forEach((i) => { const s = $("fm-ficha").querySelector('[data-fm-ok="' + CSS.escape(i.dataset.fmDoc) + '"]'); if (i.value.trim() && !s.value) { s.value = "Sim"; sujo = true; n++; } });
      st.textContent = n ? n + " documento(s) marcados como válidos. Grave para confirmar." : "Não há documentos preenchidos por validar."; return;
    }
    if (acc === "gravar-docs") {
      const ls = lerDocs(), erros = ls.filter((l) => (l.Documento_OK === "Sim" && !l.Documento) || (l.Documento_OK === "Não" && !l.Observacao));
      if (erros.length) { st.textContent = erros.length + " linha(s): «Sim» precisa do nº do documento e «Não» precisa de observação."; return; }
      return enviar({accao: "documentos", id_fundo: f.id, linhas: ls});
    }
    if (acc === "gravar-controlo") {
      const dados = {Data_Prestacao_Contas: $("fm-prestacao").value, Data_Verificacao: $("fm-verificacao").value, Verificado_Por: $("fm-verificado-por").value.trim() || ($("fm-verificacao").value ? window.TES_UTILIZADOR?.nome?.() || "" : ""), Valor_Minimo: $("fm-minimo").value, Observacoes: $("fm-obs").value.trim()};
      for (const k of Object.keys(dados)) if (String(dados[k] ?? "") === String(k.startsWith("Data_") ? F.iso(c[k]) : c[k] ?? "")) delete dados[k];
      if (!Object.keys(dados).length) { st.textContent = "Nada mudou."; return; }
      return enviar({accao: "controlo", id_fundo: f.id, dados});
    }
    if (acc === "gravar-override") {
      const sim = $("fm-ov").checked, mot = $("fm-ov-motivo").value.trim(), por = $("fm-ov-por").value.trim();
      if (sim && (mot.length < 5 || !por)) { st.textContent = "O override exige o motivo e quem autorizou."; return; }
      return enviar({accao: "controlo", id_fundo: f.id, dados: {Override_Reposicao: sim ? "Sim" : "Não", Motivo_Override_Reposicao: mot, Autorizado_Por: por}});
    }
    if (acc === "fechar-fundo") {
      const repor = $("fm-repor").checked;
      if (sujo && !confirm("Há documentos alterados e não gravados: não contam para o fecho. Continuar?")) return;
      if (!confirm("Fechar o fundo " + f.id + "?\n\nTodas as linhas ficam com Estado Fundo «Fechado»." + (repor ? "\nCria-se a requisição de reposição de " + mt(f.justificado) + " (Pendente)." : ""))) return;
      return enviar({accao: "fechar", id_fundo: f.id, reposicao: repor && f.justificado > 0});
    }
    if (acc === "reabrir") {
      const motivo = (prompt("Motivo da reabertura do fundo " + f.id + " (fica registado).") || "").trim();
      if (motivo.length < 5) { if (motivo) st.textContent = "Motivo demasiado curto."; return; }
      return enviar({accao: "reabrir", id_fundo: f.id, motivo});
    }
  });
  $("fm-ficha").addEventListener("submit", (e) => {
    if (e.target.id !== "fm-nova") return; e.preventDefault();
    const f = procurar(aberto); if (!f) return;
    const d = Object.fromEntries(new FormData(e.target).entries());
    d.Valor = Number(d.Valor);
    if (F.ehFundo(d.Categoria)) { $("fm-ficha-status").textContent = "A categoria de uma despesa do fundo não pode ser «Fundo Maneio»."; return; }
    enviar({accao: "nova_despesa", id_fundo: f.id, despesa: d});
  });
  $("fm-ficha").addEventListener("change", (e) => {
    if (e.target.matches("[data-fm-doc],[data-fm-ok],[data-fm-obs]")) { sujo = true; return; }
    if (e.target.id === "fm-com-req" && edicao) { edicao.comRequisicao = e.target.checked; const f = procurar(aberto); if (f) ficha(f); return; }
    const s = e.target.closest("[data-fm-sel]"); if (!s || !edicao) return;
    if (s.checked) edicao.ids.add(s.dataset.fmSel); else edicao.ids.delete(s.dataset.fmSel);
    const f = procurar(aberto); if (f) ficha(f);
  });
  $("fm-ficha").addEventListener("input", (e) => {
    if (e.target.matches("[data-fm-doc],[data-fm-obs]")) { sujo = true; return; }
    if (e.target.id !== "fm-cand-busca" || !edicao) return;
    edicao.busca = e.target.value; const f = procurar(aberto); if (f) { ficha(f); const i = $("fm-cand-busca"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  });
  $("fm-lista").addEventListener("click", (e) => { const tr = e.target.closest("[data-fm]"); if (!tr) return; if (sujo && !confirm("Há documentos alterados e não gravados. Mudar de fundo sem gravar?")) return; sujo = false; edicao = null; novaAberta = false; const f = procurar(tr.dataset.fm); if (f) ficha(f); });
  $("fm-lista").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.closest("[data-fm]")?.click(); });
  $("fm-kpis").addEventListener("click", (e) => { const b = e.target.closest("[data-fm-filtro]"); if (!b) return; $("fm-estado").value = $("fm-estado").value === b.dataset.fmFiltro ? "Por tratar" : b.dataset.fmFiltro; desenhar(); });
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
  window.addEventListener("beforeunload", (e) => { if (sujo) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("tes:contexto", () => { if (document.getElementById("fundos")?.classList.contains("active") && !ocupado) desenhar(); });
  document.querySelectorAll('[data-view="fundos"]').forEach((b) => b.addEventListener("click", () => setTimeout(desenhar, 0)));
  window.TES_FUNDOS_UI = Object.freeze({desenhar});
})();
