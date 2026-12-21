/* Empréstimos — página. Réplica do formulário frm_emprestimos (lista + Cadastro · Parcelas · Resumo) ligada à liquidez:
 * lê tbl_Emprestimos / tbl_EmprestimoParcelas / tbl_EmprestimoPagamentos e o extracto pelo app.js (TES_CONTEXTO),
 * calcula com emprestimos-core.js (TES_EMPRESTIMOS) e grava pelo Office Script (base.emprestimo → emprestimo.gravar). */
(() => {
  "use strict";
  const E = window.TES_EMPRESTIMOS, $ = (id) => document.getElementById(id);
  if (!E || !$("em-lista")) return;
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, registos: () => [], tabela: () => [], contas: () => []};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const fmt = new Intl.NumberFormat("pt-MZ", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mt = (v) => fmt.format(Number(v) || 0);
  const pct = (v) => String(Number(v) || 0).replace(".", ",") + "%";
  const dataPt = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : "—");
  const hoje = () => new Date().toLocaleDateString("en-CA");
  const COR = {Activo: "em-activo", "Em atraso": "em-atraso", Liquidado: "em-liquidado", Anulado: "em-anulado", Pago: "em-liquidado", Pendente: "em-pendente", Parcial: "em-activo", "Em atraso (parcial)": "em-atraso"};
  const chip = (t) => '<span class="em-chip ' + (COR[t] || "") + '">' + esc(t) + "</span>";
  let dados = null, aberto = null, aba = "cadastro", rascunho = null, parcelaSel = null, ocupado = false, filtroParc = {estado: "", ano: ""};

  // ---------- Dados ----------
  const empresasBase = () => ctx().tabela("tblEmpresas");
  const nomeEmpresaConta = (c) => (empresasBase().find((e) => String(e.ID_Empresa) === String(c.ID_Empresa)) || {}).Nome_Empresa || "";
  function carregar() {
    const c = ctx();
    const lista = E.estado({emprestimos: c.tabela("tbl_Emprestimos"), parcelas: c.tabela("tbl_EmprestimoParcelas").map((p) => ({...p, Data_Vencimento: E.iso(p.Data_Vencimento)})),
      pagamentos: c.tabela("tbl_EmprestimoPagamentos").map((g) => ({...g, Data: E.iso(g.Data)})), hoje: hoje()});
    const conc = new Set(c.tabela("tbl_ConciliacaoBancaria").map((x) => String(x.ID_Movimento)));
    const ligados = new Set(c.tabela("tbl_EmprestimoPagamentos").map((g) => String(g.ID_Origem)));
    // Débitos de crédito no extracto ainda sem empréstimo (nem conciliação): o que falta ligar
    const porLigar = c.tabela("tbl_MovimentosBancarios").filter((m) => Number(m.Valor) < 0 && !conc.has(String(m.ID_Movimento)) && !ligados.has(String(m.ID_Movimento)) && E.ehDebitoDeCredito(m.Descricao) && !/juros? devedor|descoberto|d\/o/i.test(String(m.Descricao)));
    dados = {lista, conc, ligados, porLigar};
    return dados;
  }
  const procurar = (id) => dados.lista.find((e) => e.id === id) || null;
  function status(msg, tipo = "") { const el = $("em-status"); el.textContent = msg; el.className = "note " + (tipo ? "em-" + tipo : ""); }
  function opcoes(id, valores, todos) { const el = $(id), v = el.value; el.innerHTML = '<option value="">' + todos + "</option>" + valores.map((x) => '<option value="' + esc(x) + '">' + esc(x) + "</option>").join(""); if ([...el.options].some((o) => o.value === v)) el.value = v; }

  // ---------- Lista ----------
  function desenhar() {
    if (!ctx().ligado()) { $("em-kpis").innerHTML = ""; $("em-alertas").innerHTML = ""; $("em-lista").innerHTML = '<p class="note">Conecte a base de dados para ver os empréstimos.</p>'; return; }
    carregar();
    const L = dados.lista, uniq = (f) => [...new Set(L.map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    opcoes("em-tipo", E.TIPOS, "Todos"); opcoes("em-empresa", uniq((e) => e.empresa), "Todas"); opcoes("em-banco", uniq((e) => e.banco), "Todos");
    const k = E.resumo(L, hoje());
    $("em-kpis").innerHTML = [["Capital em dívida (bancos)", mt(k.capitalDivida) + " MT"], ["Prestações nos próximos 30 dias", mt(k.proximos30) + " MT"], ["Próximos 90 dias", mt(k.proximos90) + " MT"],
      ["Em atraso", mt(k.emAtraso) + " MT" + (k.nAtraso ? " · " + k.nAtraso + (k.nAtraso === 1 ? " empréstimo" : " empréstimos") : ""), k.emAtraso > 0 ? "neg" : ""], ["Juros, selo e mora pagos em " + hoje().slice(0, 4), mt(k.jurosAno) + " MT" + (k.moraAno ? " (mora " + mt(k.moraAno) + ")" : ""), k.moraAno ? "neg" : ""],
      ["Concedidos a colaboradores", mt(k.colaboradores) + " MT" + (k.nColaboradores ? " · " + k.nColaboradores + (k.nColaboradores === 1 ? " contrato" : " contratos") : "")]].map(([t, v, c]) => '<div class="orc-kpi ' + (c || "") + '"><span>' + esc(t) + "</span><strong>" + esc(v) + "</strong></div>").join("");
    const pl = dados.porLigar;
    $("em-alertas").innerHTML = pl.length ? '<details class="em-alerta"><summary>⚠ ' + pl.length + " débito(s) de crédito no extracto por ligar a um empréstimo (" + mt(pl.reduce((s, m) => s + Math.abs(Number(m.Valor)), 0)) + ' MT)</summary><p class="note">Amortizações, juros de crédito, selo e mora que o banco debitou e ainda não estão ligados a nenhuma prestação. Abra o empréstimo e use «Ligar pagamento» na prestação, ou registe o empréstimo se ainda não existir.</p><div class="table-wrap"><table class="data-table"><thead><tr><th>Data</th><th>Conta</th><th>Descrição</th><th class="num">Valor</th></tr></thead><tbody>'
      + pl.slice().sort((a, b) => String(E.iso(b.Data_Movimento)).localeCompare(E.iso(a.Data_Movimento))).slice(0, 60).map((m) => { const c = ctx().contas().find((x) => String(x.ID_Conta) === String(m.ID_Conta)) || {}; return "<tr><td>" + esc(dataPt(E.iso(m.Data_Movimento))) + "</td><td>" + esc(c.Designacao_Conta || m.Conta) + "</td><td>" + esc(m.Descricao) + '</td><td class="num">' + esc(mt(Math.abs(m.Valor))) + "</td></tr>"; }).join("") + "</tbody></table></div></details>" : "";
    const est = $("em-estado").value, q = $("em-busca").value.trim().toLowerCase();
    const lista = L.filter((e) => (est === "activos" ? e.estado === "Activo" || e.estado === "Em atraso" : !est || e.estado === est) && (!$("em-tipo").value || e.tipo === $("em-tipo").value)
      && (!$("em-empresa").value || e.empresa === $("em-empresa").value) && (!$("em-banco").value || e.banco === $("em-banco").value)
      && (!q || [e.id, e.banco, e.contraparte, e.empresa, e.registo.Referencia_Contrato].join(" ").toLowerCase().includes(q)))
      .sort((a, b) => (b.parcelasVencidas - a.parcelasVencidas) || String(a.proxima?.data || "9").localeCompare(String(b.proxima?.data || "9")));
    if (!lista.length) { $("em-lista").innerHTML = '<p class="note em-vazio">' + (L.length ? "Nenhum empréstimo com estes filtros." : "Ainda não há empréstimos registados. Comece por «Novo empréstimo»: o plano pode ser gerado ou colado do documento do banco.") + "</p>"; return; }
    $("em-lista").innerHTML = '<table class="data-table em-tab"><thead><tr><th>Empréstimo</th><th>Estado</th><th>Banco / contraparte</th><th class="num">Capital · taxa</th><th class="num">Em dívida</th><th>Amortizado</th><th>Próxima prestação</th><th class="num">Em atraso</th></tr></thead><tbody>'
      + lista.map((e) => { const am = e.capital ? Math.round((e.capitalPago / e.capital) * 100) : 0;
        return '<tr class="em-linha" data-em="' + esc(e.id) + '" tabindex="0"><td><b>' + esc(e.id) + "</b><br><small>" + esc(e.tipo) + "</small></td><td>" + chip(e.estado) + "</td><td>" + esc(e.contraparte) + "<br><small>" + esc(e.empresa) + "</small></td>"
          + '<td class="num">' + esc(mt(e.descoberto ? e.limite : e.capital)) + (e.moeda !== "MZN" ? " " + esc(e.moeda) : "") + "<br><small>" + esc(pct(e.taxa)) + (e.descoberto ? " · limite" : "") + "</small></td>"
          + '<td class="num">' + (e.descoberto ? "—" : esc(mt(e.capitalDivida))) + "</td><td>" + (e.descoberto ? "—" : '<div class="fm-barra" title="' + am + '% do capital amortizado"><span style="width:' + am + '%"></span></div><small>' + am + "%</small>") + "</td>"
          + "<td>" + (e.proxima ? esc(dataPt(e.proxima.data)) + "<br><small>" + esc(mt(e.proxima.emFalta)) + "</small>" : "—") + '</td><td class="num' + (e.emAtraso ? " neg" : "") + '">' + (e.emAtraso ? esc(mt(e.emAtraso)) + "<br><small>" + e.parcelasVencidas + (e.parcelasVencidas === 1 ? " prestação" : " prestações") + "</small>" : "—") + "</td></tr>"; }).join("") + "</tbody></table>";
    if (aberto && aberto !== "novo") { const e = procurar(aberto); if (e) ficha(e); else fecharFicha(); }
  }

  // ---------- Ficha ----------
  function fecharFicha() { $("em-ficha").hidden = true; aberto = null; rascunho = null; parcelaSel = null; }
  const contasDe = (empresa) => ctx().contas().filter((c) => !empresa || nomeEmpresaConta(c) === empresa);
  function cabecalho(e) {
    const abas = e ? (e.descoberto ? [["cadastro", "Cadastro"], ["juros", "Juros e utilização"]] : [["cadastro", "Cadastro"], ["parcelas", "Parcelas (" + e.parcelas.length + ")"], ["resumo", "Resumo"]]) : [["cadastro", "Cadastro"]];
    return '<div class="fm-ficha-top"><h3>' + esc(e ? e.id + " · " + e.contraparte : "Novo empréstimo") + " " + (e ? chip(e.estado) : "") + '</h3><button type="button" class="text-btn" data-em-acc="fechar" aria-label="Fechar">✕</button></div>'
      + '<div class="em-abas" role="tablist">' + abas.map(([k, n]) => '<button type="button" role="tab" class="em-aba' + (aba === k ? " activa" : "") + '" data-em-aba="' + k + '" aria-selected="' + (aba === k) + '">' + esc(n) + "</button>").join("") + "</div>";
  }
  function ficha(e) {
    aberto = e ? e.id : "novo";
    if (!e) aba = "cadastro";
    const el = $("em-ficha");
    let h = cabecalho(e);
    if (aba === "cadastro") h += cadastro(e);
    else if (aba === "parcelas") h += parcelas(e);
    else if (aba === "resumo") h += resumoEmp(e);
    else if (aba === "juros") h += jurosDescoberto(e);
    h += '<p class="note" id="em-ficha-status" role="status" aria-live="polite"></p>';
    const y = el.scrollTop; el.innerHTML = h; el.hidden = false; el.scrollTop = y;
    if (aba === "cadastro") actualizarPlano();
  }

  // Cadastro (como o formulário: Identificação · Instituição · Condições · Plano · Observações)
  function cadastro(e) {
    const r = rascunho || (e ? {...e.registo, Data_Contratacao: E.iso(e.registo.Data_Contratacao), Primeiro_Pagamento: E.iso(e.registo.Primeiro_Pagamento), Data_Vencimento: E.iso(e.registo.Data_Vencimento), origem: "gerar"} : {Tipo: E.TIPOS[0], Moeda: "MZN", Tipo_Taxa: "Fixa", Metodo: "Francês (Price)", Periodicidade: "Mensal", Imposto_Selo_Pct: 2, Base_Dias: 360, Carencia_Meses: 0, Data_Contratacao: hoje(), origem: "gerar"});
    rascunho = r;
    const bloqueado = !!(e && e.ligacoes.length), anulado = e && e.estado === "Anulado", dis = (c) => (anulado || (bloqueado && ["Tipo", "Empresa", "Capital", "Moeda", "Taxa_Juro", "Base_Dias", "Imposto_Selo_Pct", "Metodo", "Periodicidade", "Data_Contratacao", "Primeiro_Pagamento", "Carencia_Meses", "Data_Vencimento", "Limite"].includes(c)) ? " disabled" : "");
    const desc = /descoberto/i.test(r.Tipo), col = /colaborador/i.test(r.Tipo);
    const empresas = empresasBase().map((x) => x.Nome_Empresa).filter(Boolean);
    const bancos = [...new Set(ctx().contas().map((c) => c.Banco).filter(Boolean))].sort();
    const campo = (c, rot, tipo, extra = "") => '<label>' + esc(rot) + '<input name="' + c + '" type="' + tipo + '" value="' + esc(r[c] ?? "") + '"' + dis(c) + extra + "></label>";
    const sel = (c, rot, ops) => '<label>' + esc(rot) + '<select name="' + c + '"' + dis(c) + ">" + ops.map((o) => '<option' + (String(r[c] ?? "") === String(o) ? " selected" : "") + ">" + esc(o) + "</option>").join("") + "</select></label>";
    let h = '<form id="em-form" class="em-form">' + (bloqueado ? '<p class="note em-aviso">Já há pagamentos ligados: as condições e o plano só mudam por «Replanear» (revisão de taxa ou novo plano do banco), com motivo.</p>' : "")
      + '<fieldset><legend>Identificação</legend><div class="fm-controlo"><label>Nº<input value="' + esc(e ? e.id : "(atribuído ao gravar)") + '" disabled></label>' + sel("Tipo", "Tipo", E.TIPOS) + campo("Referencia_Contrato", "Referência do contrato", "text") + "</div></fieldset>"
      + '<fieldset><legend>' + (col ? "Empresa e colaborador" : "Instituição financeira") + '</legend><div class="fm-controlo">' + sel("Empresa", "Empresa", [""].concat(empresas))
      + (col ? campo("Banco", "Colaborador", "text", ' list="em-colabs"') + campo("Codigo_RH", "Código RH", "text") : campo("Banco", "Banco", "text", ' list="em-bancos"'))
      + '<label>' + (col ? "Conta do desembolso" : "Conta de débito das prestações") + '<select name="ID_Conta"' + dis("ID_Conta") + '><option value="">—</option>' + contasDe(r.Empresa).map((c) => '<option value="' + esc(c.ID_Conta) + '"' + (String(r.ID_Conta) === String(c.ID_Conta) ? " selected" : "") + ">" + esc(c.Designacao_Conta || c.ID_Conta) + "</option>").join("") + "</select></label></div>"
      + '<datalist id="em-bancos">' + bancos.map((b) => '<option value="' + esc(b) + '">').join("") + '</datalist><datalist id="em-colabs">' + [...new Set(ctx().tabela("tblColaboradores").map((x) => x.Nome || x.Nome_Colaborador || x.Colaborador).filter(Boolean))].map((b) => '<option value="' + esc(b) + '">').join("") + "</datalist></fieldset>"
      + '<fieldset><legend>Condições</legend><div class="fm-controlo">' + (desc ? campo("Limite", "Limite (MT)", "number", ' step="0.01" min="0"') : campo("Capital", "Capital", "number", ' step="0.01" min="0"')) + sel("Moeda", "Moeda", ["MZN", "USD", "ZAR", "EUR"])
      + campo("Taxa_Juro", "Taxa de juro (% ao ano)", "number", ' step="0.0001" min="0"') + sel("Tipo_Taxa", "Tipo de taxa", ["Fixa", "Variável"])
      + (desc ? "" : sel("Metodo", "Método de amortização", E.METODOS.concat(["Plano do banco"])) + campo("Imposto_Selo_Pct", "Imposto de selo sobre juros (%)", "number", ' step="0.01" min="0"') + sel("Base_Dias", "Base de juros (dias)", ["360", "365"])) + "</div></fieldset>";
    if (!desc) {
      h += '<fieldset><legend>Plano de pagamento</legend><div class="fm-controlo">' + sel("Periodicidade", "Periodicidade", E.PERIODOS) + campo("Data_Contratacao", "Data de contratação", "date") + campo("Primeiro_Pagamento", "Primeiro pagamento", "date")
        + campo("Carencia_Meses", "Carência (meses, só juros)", "number", ' min="0" max="60" step="1"') + campo("Data_Vencimento", "Data de vencimento", "date") + '<label>Nº de parcelas<input id="em-n" disabled></label></div>'
        + (bloqueado ? "" : '<div class="fm-controlo"><label class="fm-check"><input type="radio" name="origem" value="gerar"' + (r.origem !== "banco" ? " checked" : "") + '> Gerar pelo método</label><label class="fm-check"><input type="radio" name="origem" value="banco"' + (r.origem === "banco" ? " checked" : "") + "> Colar o plano do banco (manda sobre o gerado)</label></div>"
          + '<textarea id="em-colar" name="colado" rows="5" placeholder="Cole do Excel/PDF do banco, uma linha por prestação: data · prestação · capital · juros · selo"' + (r.origem === "banco" ? "" : " hidden") + ">" + esc(r.colado || "") + "</textarea>")
        + '<div id="em-previa"></div></fieldset>';
    } else h += '<fieldset><legend>Datas</legend><div class="fm-controlo">' + campo("Data_Contratacao", "Data de contratação", "date") + campo("Data_Vencimento", "Data de revisão / vencimento", "date") + "</div></fieldset>";
    h += '<fieldset><legend>Observações</legend><textarea name="Observacoes" rows="2"' + dis("Observacoes") + ">" + esc(r.Observacoes || "") + "</textarea></fieldset>";
    if (!anulado) h += '<div class="fm-botoes fm-fixo"><button type="submit" class="btn btn-primary">' + (e ? "Gravar alterações" : "Gravar empréstimo") + "</button>" + (e && bloqueado && !desc ? '<button type="button" class="btn" data-em-acc="replanear">Replanear</button>' : "") + (e ? '<button type="button" class="btn" data-em-acc="anular">Anular</button>' : '<button type="button" class="btn" data-em-acc="fechar">Cancelar</button>') + "</div>";
    else h += '<p class="note">Anulado: ' + esc(e.registo.Motivo_Anulacao || "") + "</p>";
    return h + "</form>";
  }
  function lerForm() {
    const f = $("em-form"); if (!f) return rascunho;
    const d = Object.fromEntries(new FormData(f).entries());
    f.querySelectorAll("input:disabled,select:disabled,textarea:disabled").forEach((i) => { if (i.name && !(i.name in d)) d[i.name] = i.value; });
    rascunho = {...rascunho, ...d};
    return rascunho;
  }
  // Plano: gerado pelo método ou colado do banco; pré-visualização com totais
  function planoActual(r) {
    if (/descoberto/i.test(r.Tipo)) return {parcelas: [], erros: []};
    if (r.origem === "banco" || r.Metodo === "Plano do banco") {
      const imp = E.importarPlano(r.colado || ""); let saldo = Number(r.Capital) || imp.total;
      imp.parcelas.forEach((p) => { saldo = Math.round((saldo - p.capital) * 100) / 100; p.saldo = Math.max(0, saldo); });
      if (imp.parcelas.length && Math.abs(imp.total - (Number(r.Capital) || 0)) > 1) imp.erros.push("o capital das prestações coladas (" + mt(imp.total) + ") difere do capital (" + mt(r.Capital) + ")");
      return imp;
    }
    const n = E.nParcelas(r.Primeiro_Pagamento, r.Data_Vencimento, r.Periodicidade);
    return {parcelas: E.plano({...r, N_Parcelas: n}), erros: []};
  }
  function actualizarPlano() {
    const r = lerForm(), box = $("em-previa"); if (!box) return;
    const e = aberto && aberto !== "novo" ? procurar(aberto) : null;
    if (e && e.ligacoes.length) { box.innerHTML = '<p class="note">Plano actual: ' + e.parcelas.length + " prestação(ões). Veja-o no separador Parcelas.</p>"; $("em-n").value = e.parcelas.filter((p) => p.tipo === "Normal").length; return; }
    $("em-n").value = E.nParcelas(r.Primeiro_Pagamento, r.Data_Vencimento, r.Periodicidade) || "";
    const {parcelas: ps, erros} = planoActual(r);
    if (!ps.length) { box.innerHTML = '<p class="note">' + (erros.length ? esc(erros.join("; ")) : "Preencha capital, taxa, método, periodicidade e as datas para ver o plano.") + "</p>"; return; }
    const tot = (k) => ps.reduce((s, p) => s + p[k], 0);
    box.innerHTML = (erros.length ? '<p class="note em-aviso">' + esc(erros.join("; ")) + "</p>" : "")
      + '<p class="note"><b>' + ps.length + " prestação(ões)</b> · capital " + mt(tot("capital")) + " · juros " + mt(tot("juros")) + " · selo " + mt(tot("selo")) + " · <b>total a pagar " + mt(tot("prestacao")) + "</b></p>"
      + '<div class="table-wrap em-previa"><table class="data-table"><thead><tr><th>Nº</th><th>Tipo</th><th>Vencimento</th><th class="num">Prestação</th><th class="num">Capital</th><th class="num">Juros</th><th class="num">Selo</th><th class="num">Saldo</th></tr></thead><tbody>'
      + ps.map((p) => "<tr><td>" + p.nr + "</td><td>" + esc(p.tipo) + "</td><td>" + esc(dataPt(p.data)) + '</td><td class="num">' + mt(p.prestacao) + '</td><td class="num">' + mt(p.capital) + '</td><td class="num">' + mt(p.juros) + '</td><td class="num">' + mt(p.selo) + '</td><td class="num">' + mt(p.saldo) + "</td></tr>").join("") + "</tbody></table></div>";
  }

  // Parcelas (como o separador Parcelas: filtros Estado · Ano; pagamento da parcela seleccionada)
  function parcelas(e) {
    const anos = [...new Set(e.parcelas.map((p) => p.data.slice(0, 4)))];
    const ps = e.parcelas.filter((p) => (!filtroParc.estado || (filtroParc.estado === "Por pagar" ? p.estado !== "Pago" : p.estado.startsWith(filtroParc.estado))) && (!filtroParc.ano || p.data.slice(0, 4) === filtroParc.ano));
    const auto = sugestoesAuto(e);
    let h = '<div class="fm-controlo"><label>Estado<select id="em-pf-estado">' + ["", "Por pagar", "Pendente", "Pago", "Parcial", "Em atraso"].map((x) => '<option value="' + x + '"' + (filtroParc.estado === x ? " selected" : "") + ">" + (x || "Todos") + "</option>").join("") + '</select></label><label>Ano<select id="em-pf-ano"><option value="">Todos</option>' + anos.map((a) => '<option' + (filtroParc.ano === a ? " selected" : "") + ">" + a + "</option>").join("") + "</select></label>"
      + (auto.length ? '<button type="button" class="btn btn-primary" data-em-acc="auto">Ligar ' + auto.length + " prestação(ões) com débitos que conferem</button>" : "")
      + (e.parcelas.some((p) => /atraso/i.test(p.estado)) ? '<button type="button" class="btn" data-em-acc="anteriores" title="Prestações pagas antes de o sistema ter extractos">Reconhecer pagas antes do sistema…</button>' : "") + "</div>";
    h += '<div class="table-wrap"><table class="data-table em-parc"><thead><tr><th>Nº</th><th>Estado</th><th>Vencimento</th><th class="num">Prestação</th><th class="num">Capital</th><th class="num">Juros</th><th class="num">Selo</th><th class="num">Pago</th><th class="num">Em falta</th><th class="num">Saldo</th><th>Dias</th></tr></thead><tbody>'
      + ps.map((p) => '<tr class="em-plinha' + (parcelaSel === p.id ? " sel" : "") + '" data-em-parc="' + esc(p.id) + '" tabindex="0"><td>' + p.nr + (p.tipo !== "Normal" ? "<br><small>" + esc(p.tipo) + "</small>" : "") + "</td><td>" + chip(p.estado) + "</td><td>" + esc(dataPt(p.data)) + '</td><td class="num">' + mt(p.prestacao) + '</td><td class="num">' + mt(p.capital) + '</td><td class="num">' + mt(p.juros) + '</td><td class="num">' + mt(p.selo)
        + '</td><td class="num">' + mt(p.pago) + (p.mora ? "<br><small>+ mora " + mt(p.mora) + "</small>" : "") + '</td><td class="num' + (p.emFalta && /atraso/i.test(p.estado) ? " neg" : "") + '">' + mt(p.emFalta) + '</td><td class="num">' + mt(p.saldo) + "</td><td>" + (p.diasAtraso || "") + "</td></tr>").join("") + "</tbody></table></div>";
    const sel = e.parcelas.find((p) => p.id === parcelaSel);
    if (sel) h += painelPagamento(e, sel);
    else h += '<p class="note">Clique numa prestação para ver e ligar os pagamentos (débitos do banco, despesas pagas' + (e.sentido === "Concedido" ? ", descontos no salário" : "") + ").</p>";
    if (e.sentido === "Obtido") h += painelSemParcela(e, "Desembolso", "Desembolso recebido (crédito do banco)");
    else h += painelSemParcela(e, "Desembolso", "Desembolso ao colaborador (despesa paga ou débito)");
    return h;
  }
  const ctxSug = () => { const c = ctx(); return {movimentos: c.tabela("tbl_MovimentosBancarios"), contas: c.contas(), conciliados: dados.conc, registos: c.registos(), ligados: dados.ligados, empresas: empresasBase()}; };
  function painelPagamento(e, p) {
    let h = '<div class="em-pag"><h4>Prestação ' + p.nr + " · " + esc(dataPt(p.data)) + " · " + chip(p.estado) + "</h4>";
    if (p.ligacoes.length) h += '<table class="data-table"><thead><tr><th>Componente</th><th>Origem</th><th>Data</th><th class="num">Valor</th><th>Descrição</th><th></th></tr></thead><tbody>' + p.ligacoes.map((g) => "<tr><td>" + esc(g.Componente) + "</td><td>" + esc(g.Tipo_Origem) + "</td><td>" + esc(dataPt(E.iso(g.Data))) + '</td><td class="num">' + mt(g.Valor) + "</td><td>" + esc(String(g.Descricao || "").slice(0, 60)) + '</td><td><button type="button" class="text-btn" data-em-desligar="' + esc(g.ID_Ligacao) + '">Desligar</button></td></tr>').join("") + "</tbody></table>";
    if (p.estado === "Pago" && !p.ligacoes.some((g) => g.Componente === "Mora")) h += '<p class="note">✓ Paga.</p>';
    const sug = E.sugestoes(e, p, ctxSug());
    h += "<h4>Ligar pagamento</h4>" + (sug.length ? '<p class="note">Débitos do banco (conta do empréstimo primeiro) e despesas pagas perto do vencimento. ✓ = valor confere. Ajuste o componente se preciso.</p><div class="table-wrap em-cands"><table class="data-table"><thead><tr><th></th><th>Origem</th><th>Data</th><th>Descrição</th><th class="num">Valor</th><th>Componente</th></tr></thead><tbody>'
      + sug.map((s, i) => '<tr class="' + (s.grupo || s.confere ? "em-bom" : "") + '"><td><input type="checkbox" data-em-sug="' + i + '"' + (s.grupo || (s.confere && sug.filter((x) => x.confere).length === 1) ? " checked" : "") + "></td><td>" + (s.tipo === "movimento" ? "Banco<br><small>" + esc(s.conta) + "</small>" : "Despesa") + "</td><td>" + esc(dataPt(s.data)) + "</td><td>" + esc(s.descricao.slice(0, 70)) + (s.grupo ? ' <span class="em-tag">amortização+juros+selo</span>' : "") + '</td><td class="num">' + mt(s.valor) + (s.confere ? " ✓" : "") + '</td><td><select data-em-comp="' + i + '">' + E.COMPONENTES.filter((c) => c !== "Desembolso").map((c) => "<option" + (c === s.componente ? " selected" : "") + ">" + c + "</option>").join("") + "</select></td></tr>").join("")
      + '</tbody></table></div><div class="fm-botoes"><button type="button" class="btn btn-primary" data-em-acc="ligar">Ligar seleccionados</button></div>' : '<p class="note">Nenhum débito ou despesa candidata entre 10 dias antes e 45 depois do vencimento. Importe o extracto da conta ou use as opções abaixo.</p>');
    h += '<details class="em-manual"><summary>' + (e.sentido === "Concedido" ? "Registar desconto no salário" : "Reconhecer pagamento sem extracto (anterior ao sistema)") + '</summary><div class="fm-controlo"><label>Data<input type="date" id="em-m-data" value="' + esc(p.data) + '"></label><label>Valor<input type="number" id="em-m-valor" step="0.01" value="' + esc(p.emFalta) + '"></label><label class="fm-largo">' + (e.sentido === "Concedido" ? "Referência (mês do salário)" : "Motivo") + '<input type="text" id="em-m-desc" placeholder="' + (e.sentido === "Concedido" ? "Salário de Março 2026" : "Paga antes do início dos extractos") + '"></label><button type="button" class="btn" data-em-acc="manual">Registar</button></div></details>';
    return h + "</div>";
  }
  let sugAtual = [];
  function painelSemParcela(e, comp, titulo) {
    const ja = e.ligacoes.filter((g) => !g.ID_Parcela && g.Componente === comp);
    return '<details class="em-manual"><summary>' + esc(titulo) + (ja.length ? " · " + mt(ja.reduce((s, g) => s + Number(g.Valor), 0)) + " ligado" : "") + '</summary><p class="note">Ligue o ' + (e.sentido === "Obtido" ? "crédito do banco com o dinheiro do empréstimo" : "pagamento ao colaborador") + ' para fechar o circuito na conciliação.</p><button type="button" class="btn" data-em-acc="ver-desembolso">Procurar</button><div id="em-desemb"></div></details>';
  }
  // Prestações cujo grupo do mesmo dia (amortização + juros + selo) ou um débito único confere com o que falta
  function sugestoesAuto(e) {
    const out = [], usados = new Set();
    for (const p of e.parcelas.filter((x) => x.estado !== "Pago" && x.emFalta > 0)) {
      const s = E.sugestoes(e, p, ctxSug()).filter((x) => x.tipo === "movimento" && !usados.has(x.id));
      const grupo = s.filter((x) => x.grupo), unico = s.filter((x) => x.confere && ["Prestação"].includes(x.componente));
      const esc_ = grupo.length ? grupo : unico.length === 1 ? unico : [];
      if (esc_.length) { esc_.forEach((x) => usados.add(x.id)); out.push({p, ligs: esc_}); }
    }
    return out;
  }
  function resumoEmp(e) {
    const linha = (t, v, c = "") => "<tr><th>" + esc(t) + '</th><td class="num ' + c + '">' + v + "</td></tr>";
    const porAno = new Map(); e.parcelas.forEach((p) => { const a = p.data.slice(0, 4), x = porAno.get(a) || {cap: 0, jur: 0, pago: 0}; x.cap += p.capital; x.jur += p.juros + p.selo; x.pago += p.pago; porAno.set(a, x); });
    return '<div class="em-resumo"><table class="data-table"><tbody>' + linha("Capital", mt(e.capital) + " " + esc(e.moeda)) + linha("Desembolso recebido (ligado)", mt(e.desembolsado)) + linha("Capital pago", mt(e.capitalPago)) + linha("Capital em dívida", "<b>" + mt(e.capitalDivida) + "</b>")
      + linha("Juros e selo pagos", mt(e.jurosPagos)) + linha("Juros e selo por pagar (plano)", mt(e.jurosEmDivida)) + linha("Juros de mora e atraso", mt(e.mora), e.mora ? "neg" : "") + linha("Total pago", mt(e.totalPago))
      + linha("Prestações pagas / pendentes / vencidas", e.parcelasPagas + " / " + e.parcelasPendentes + " / " + e.parcelasVencidas, e.parcelasVencidas ? "neg" : "")
      + linha("Próxima prestação", e.proxima ? dataPt(e.proxima.data) + " · " + mt(e.proxima.emFalta) : "—") + linha("Taxa · método · periodicidade", esc(pct(e.taxa) + " · " + e.metodo + " · " + e.periodicidade)) + "</tbody></table>"
      + '<h4>Por ano</h4><table class="data-table"><thead><tr><th>Ano</th><th class="num">Capital</th><th class="num">Juros + selo</th><th class="num">Pago</th></tr></thead><tbody>' + [...porAno.entries()].map(([a, x]) => "<tr><td>" + a + '</td><td class="num">' + mt(x.cap) + '</td><td class="num">' + mt(x.jur) + '</td><td class="num">' + mt(x.pago) + "</td></tr>").join("") + "</tbody></table>"
      + '<div class="fm-botoes"><button type="button" class="btn" data-em-acc="imprimir">Imprimir plano e situação</button></div></div>';
  }
  // Descoberto: utilização (saldo da conta) e juros devedores ligados
  function jurosDescoberto(e) {
    const movs = ctx().tabela("tbl_MovimentosBancarios").filter((m) => String(m.ID_Conta) === e.idConta).sort((a, b) => String(E.iso(a.Data_Movimento)).localeCompare(E.iso(b.Data_Movimento)));
    const ult = movs[movs.length - 1], saldo = ult && ult.Saldo !== "" && ult.Saldo !== undefined ? Number(ult.Saldo) : null;
    const usado = saldo !== null && saldo < 0 ? -saldo : 0;
    const sug = E.sugestoes(e, null, ctxSug()).filter((s) => s.componente !== "Desembolso" && /devedor|d\/o|descoberto|conta (a|à) ordem|regulariza[cç][aã]o de juros/i.test(s.descricao));
    sugAtual = sug;
    const porMes = new Map(); e.ligacoes.forEach((g) => { const m = E.iso(g.Data).slice(0, 7); porMes.set(m, (porMes.get(m) || 0) + Number(g.Valor)); });
    return '<dl class="fm-resumo"><div><dt>Limite</dt><dd>' + mt(e.limite) + "</dd></div><div><dt>Saldo da conta" + (ult ? " (" + dataPt(E.iso(ult.Data_Movimento)) + ")" : "") + '</dt><dd class="' + (saldo < 0 ? "neg" : "") + '">' + (saldo === null ? (e.idConta ? "sem extracto" : "indique a conta") : mt(saldo)) + "</dd></div><div><dt>Utilizado</dt><dd>" + mt(usado) + (e.limite ? " (" + Math.round((usado / e.limite) * 100) + "%)" : "") + "</dd></div><div><dt>Juros ligados</dt><dd>" + mt(e.encargos) + "</dd></div></dl>"
      + (usado > e.limite && e.limite ? '<p class="note em-aviso">Utilização acima do limite contratado.</p>' : "")
      + "<h4>Juros por mês</h4>" + (porMes.size ? '<table class="data-table"><tbody>' + [...porMes.entries()].sort().map(([m, v]) => "<tr><td>" + m + '</td><td class="num">' + mt(v) + "</td></tr>").join("") + "</tbody></table>" : '<p class="note">Ainda sem juros ligados.</p>')
      + "<h4>Juros devedores por ligar</h4>" + (sug.length ? '<div class="table-wrap em-cands"><table class="data-table"><tbody>' + sug.map((s, i) => '<tr><td><input type="checkbox" data-em-sug="' + i + '" checked></td><td>' + esc(dataPt(s.data)) + "</td><td>" + esc(s.descricao) + '</td><td class="num">' + mt(s.valor) + '</td><td><select data-em-comp="' + i + '">' + ["Juros", "Imposto de selo", "Mora"].map((c) => "<option" + (c === s.componente ? " selected" : "") + ">" + c + "</option>").join("") + "</select></td></tr>").join("") + '</tbody></table></div><div class="fm-botoes"><button type="button" class="btn btn-primary" data-em-acc="ligar">Ligar seleccionados</button></div>' : '<p class="note">Nenhum juro devedor por ligar na conta do descoberto.</p>')
      + (e.estado !== "Anulado" ? '<div class="fm-botoes"><button type="button" class="btn" data-em-acc="anular">Anular</button></div>' : "");
  }

  // ---------- Gravar ----------
  async function enviar(pedido, ok) {
    if (ocupado) return;
    const st = $("em-ficha-status"), c = ctx();
    if (!c.escritaDisponivel?.()) { st.textContent = "Escrita não configurada: indique o endpoint da base mãe em «Conectar base de dados»."; return; }
    ocupado = true; $("em-ficha").classList.add("ocupado"); st.textContent = "A gravar…";
    try {
      const r = await c.escrever({operacao: "base.emprestimo", id_pedido: crypto.randomUUID(), ...pedido});
      status(r.mensagem || "Gravado.", "ok");
      if (ok) ok(r);
      await Promise.allSettled([c.recarregarBase?.()]);
      desenhar();
      const s2 = $("em-ficha-status"); if (s2) s2.textContent = "✓ " + (r.mensagem || "Gravado.");
    } catch (e) { st.textContent = e.message; }
    finally { ocupado = false; $("em-ficha").classList.remove("ocupado"); }
  }
  function ligacoesSeleccionadas(e, parcela) {
    const out = [];
    $("em-ficha").querySelectorAll("[data-em-sug]").forEach((cb) => { if (!cb.checked) return; const i = Number(cb.dataset.emSug), s = sugAtual[i], comp = $("em-ficha").querySelector('[data-em-comp="' + i + '"]')?.value || s.componente;
      out.push({ID_Parcela: comp === "Desembolso" ? "" : parcela ? parcela.id : "", Componente: comp, Tipo_Origem: s.tipo, ID_Origem: s.id, Valor: s.valor, Data: s.data, Descricao: s.descricao}); });
    return out;
  }
  function gravarCadastro() {
    const r = lerForm(), e = aberto && aberto !== "novo" ? procurar(aberto) : null, st = $("em-ficha-status");
    const desc = /descoberto/i.test(r.Tipo);
    const campos = ["Tipo", "Empresa", "Banco", "Codigo_RH", "ID_Conta", "Referencia_Contrato", "Capital", "Moeda", "Taxa_Juro", "Tipo_Taxa", "Base_Dias", "Imposto_Selo_Pct", "Metodo", "Periodicidade", "Data_Contratacao", "Primeiro_Pagamento", "Carencia_Meses", "Data_Vencimento", "Limite", "Observacoes"];
    const emp = Object.fromEntries(campos.filter((c) => r[c] !== undefined).map((c) => [c, r[c]]));
    if (/colaborador/i.test(r.Tipo)) emp.Contraparte = r.Banco;
    if (e) emp.ID_Emprestimo = e.id;
    if (!emp.Empresa || !emp.Banco) { st.textContent = /colaborador/i.test(r.Tipo) ? "Indique a empresa e o colaborador." : "Indique a empresa e o banco."; return; }
    let parcelas = [];
    if (!desc && !(e && e.ligacoes.length)) {
      const pl = planoActual(r);
      if (pl.erros.length) { st.textContent = "Plano: " + pl.erros.join("; "); return; }
      if (!pl.parcelas.length) { st.textContent = "Complete as condições e as datas: o plano está vazio."; return; }
      parcelas = pl.parcelas; emp.Origem_Plano = r.origem === "banco" || r.Metodo === "Plano do banco" ? "Banco" : "Gerado";
      emp.N_Parcelas = parcelas.length;
    }
    if (!confirm((e ? "Gravar as alterações de " + e.id : "Gravar este empréstimo") + (parcelas.length ? " com " + parcelas.length + " prestações" : "") + "?")) return;
    enviar({accao: "gravar", emprestimo: emp, parcelas}, (res) => { if (res.estado) { aberto = res.estado; rascunho = null; aba = desc ? "juros" : "parcelas"; } });
  }

  // ---------- Eventos ----------
  $("em-novo").addEventListener("click", () => { rascunho = null; parcelaSel = null; aberto = "novo"; aba = "cadastro"; ficha(null); });
  $("em-lista").addEventListener("click", (ev) => { const tr = ev.target.closest("[data-em]"); if (!tr) return; rascunho = null; parcelaSel = null; aba = "parcelas"; const e = procurar(tr.dataset.em); if (e) { if (e.descoberto) aba = "juros"; ficha(e); } });
  $("em-lista").addEventListener("keydown", (ev) => { if (ev.key === "Enter") ev.target.closest("[data-em]")?.click(); });
  $("em-ficha").addEventListener("input", (ev) => {
    if (ev.target.closest("#em-form")) { if (ev.target.name === "Tipo" || ev.target.name === "Empresa") return; actualizarPlano(); }
  });
  $("em-ficha").addEventListener("change", (ev) => {
    const t = ev.target, e = aberto && aberto !== "novo" ? procurar(aberto) : null;
    if (t.closest("#em-form")) {
      if (t.name === "origem") { lerForm(); $("em-colar").hidden = t.value !== "banco"; actualizarPlano(); return; }
      if (t.name === "Tipo" || t.name === "Empresa") { lerForm(); ficha(e); return; }
      actualizarPlano(); return;
    }
    if (t.id === "em-pf-estado") { filtroParc.estado = t.value; ficha(e); }
    if (t.id === "em-pf-ano") { filtroParc.ano = t.value; ficha(e); }
  });
  $("em-ficha").addEventListener("submit", (ev) => { if (ev.target.id === "em-form") { ev.preventDefault(); gravarCadastro(); } });
  $("em-ficha").addEventListener("click", (ev) => {
    const ab = ev.target.closest("[data-em-aba]"); if (ab) { lerForm(); aba = ab.dataset.emAba; ficha(aberto === "novo" ? null : procurar(aberto)); return; }
    const pr = ev.target.closest("[data-em-parc]"); if (pr) { parcelaSel = parcelaSel === pr.dataset.emParc ? null : pr.dataset.emParc; const e = procurar(aberto); ficha(e); if (parcelaSel) { const e2 = procurar(aberto), p = e2.parcelas.find((x) => x.id === parcelaSel); sugAtual = p ? E.sugestoes(e2, p, ctxSug()) : []; } $("em-ficha").querySelector(".em-pag")?.scrollIntoView({block: "nearest"}); return; }
    const dl = ev.target.closest("[data-em-desligar]"); if (dl) { const motivo = (prompt("Motivo para desligar este pagamento (fica registado):") || "").trim(); if (motivo.length < 5) return; return enviar({accao: "desligar", id_emprestimo: aberto, ligacoes: [dl.dataset.emDesligar], motivo}); }
    const b = ev.target.closest("[data-em-acc]"); if (!b) return;
    const acc = b.dataset.emAcc, e = aberto && aberto !== "novo" ? procurar(aberto) : null, st = $("em-ficha-status");
    if (acc === "fechar") return fecharFicha();
    if (!e) return;
    const p = e.parcelas.find((x) => x.id === parcelaSel);
    if (acc === "ligar") {
      if (aba === "parcelas" && !p) return;
      if (p) sugAtual = E.sugestoes(e, p, ctxSug());
      const ligs = ligacoesSeleccionadas(e, p);
      if (!ligs.length) { st.textContent = "Seleccione pelo menos um pagamento."; return; }
      return enviar({accao: "ligar", id_emprestimo: e.id, ligacoes: ligs});
    }
    if (acc === "manual" && p) {
      const v = Number($("em-m-valor").value), d = $("em-m-data").value, t = $("em-m-desc").value.trim();
      if (!(v > 0) || !d || t.length < 3) { st.textContent = "Indique data, valor e " + (e.sentido === "Concedido" ? "a referência do salário." : "o motivo."); return; }
      return enviar({accao: "ligar", id_emprestimo: e.id, ligacoes: [{ID_Parcela: p.id, Componente: "Prestação", Tipo_Origem: e.sentido === "Concedido" ? "desconto" : "anterior", ID_Origem: e.sentido === "Concedido" ? t : "", Valor: v, Data: d, Descricao: t}]});
    }
    if (acc === "auto") {
      const auto = sugestoesAuto(e);
      if (!confirm("Ligar " + auto.length + " prestação(ões) aos débitos do banco que conferem?\n\n" + auto.slice(0, 12).map((a) => "Prestação " + a.p.nr + " (" + dataPt(a.p.data) + "): " + a.ligs.map((x) => x.componente + " " + mt(x.valor)).join(" + ")).join("\n"))) return;
      return enviar({accao: "ligar", id_emprestimo: e.id, ligacoes: auto.flatMap((a) => a.ligs.map((x) => ({ID_Parcela: a.p.id, Componente: x.componente, Tipo_Origem: "movimento", ID_Origem: x.id, Valor: x.valor})))});
    }
    if (acc === "anteriores") {
      const ate = prompt("Reconhecer como pagas, sem extracto, as prestações vencidas até (aaaa-mm-dd). Use a data do primeiro extracto importado desta conta.", hoje());
      if (!ate || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) return;
      const motivo = (prompt("Motivo (fica registado):", "Pagas antes do início dos extractos no sistema") || "").trim(); if (motivo.length < 5) return;
      const ls = e.parcelas.filter((x) => x.data <= ate && x.estado !== "Pago" && x.emFalta > 0).map((x) => ({ID_Parcela: x.id, Componente: "Prestação", Tipo_Origem: "anterior", ID_Origem: "", Valor: x.emFalta, Data: x.data, Descricao: motivo}));
      if (!ls.length) { st.textContent = "Não há prestações por pagar até " + ate + "."; return; }
      if (!confirm("Reconhecer " + ls.length + " prestação(ões) como pagas (" + mt(ls.reduce((s, x) => s + x.Valor, 0)) + ")?")) return;
      return enviar({accao: "ligar", id_emprestimo: e.id, ligacoes: ls});
    }
    if (acc === "ver-desembolso") {
      sugAtual = E.sugestoes(e, null, ctxSug()).filter((s) => s.componente === "Desembolso" || e.sentido === "Concedido");
      $("em-desemb").innerHTML = sugAtual.length ? '<table class="data-table"><tbody>' + sugAtual.map((s, i) => '<tr><td><input type="checkbox" data-em-sug="' + i + '"></td><td>' + esc(s.tipo === "movimento" ? "Banco" : "Despesa") + "</td><td>" + esc(dataPt(s.data)) + "</td><td>" + esc(s.descricao.slice(0, 60)) + '</td><td class="num">' + mt(s.valor) + '<select data-em-comp="' + i + '" hidden><option>Desembolso</option></select></td></tr>').join("") + '</tbody></table><button type="button" class="btn" data-em-acc="ligar-desemb">Ligar</button>' : '<p class="note">Nada encontrado nas contas da empresa.</p>';
      return;
    }
    if (acc === "ligar-desemb") { const ligs = ligacoesSeleccionadas(e, null).map((l) => ({...l, ID_Parcela: "", Componente: "Desembolso"})); if (!ligs.length) return; return enviar({accao: "ligar", id_emprestimo: e.id, ligacoes: ligs}); }
    if (acc === "anular") { const motivo = (prompt("Motivo da anulação do empréstimo " + e.id + " (fica registado):") || "").trim(); if (motivo.length < 5) return; return enviar({accao: "anular", id_emprestimo: e.id, motivo}); }
    if (acc === "replanear") return replanear(e);
    if (acc === "imprimir") return imprimir(e);
  });
  // Replanear: revisão de taxa (gera o resto do plano a partir do capital em dívida) ou novo plano do banco
  function replanear(e) {
    const prox = e.parcelas.find((x) => x.estado !== "Pago" && !x.ligacoes.length);
    if (!prox) { $("em-ficha-status").textContent = "Não há prestações futuras sem pagamentos para replanear."; return; }
    const desde = prompt("Replanear a partir de (aaaa-mm-dd): as prestações a partir desta data, sem pagamentos, são substituídas.", prox.data); if (!desde) return;
    const taxa = prompt("Nova taxa de juro (% ao ano). Deixe vazio para colar o plano do banco.", String(e.taxa));
    let ps;
    const ficam = e.parcelas.filter((x) => x.data < desde), cap = Math.round((e.capital - ficam.reduce((s, x) => s + x.capital, 0)) * 100) / 100;
    if (taxa !== null && taxa.trim() !== "") {
      const n = e.parcelas.filter((x) => x.data >= desde && x.tipo === "Normal").length || 1, ult = ficam[ficam.length - 1];
      ps = E.plano({...e.registo, Capital: cap, Taxa_Juro: Number(taxa.replace(",", ".")), Data_Contratacao: ult ? ult.data : E.iso(e.registo.Data_Contratacao), Primeiro_Pagamento: desde, N_Parcelas: n, Carencia_Meses: 0, Metodo: E.METODOS.includes(e.metodo) ? e.metodo : "Francês (Price)"});
    } else {
      const col = prompt("Cole o novo plano do banco (data · prestação · capital · juros · selo, uma linha por prestação):"); if (!col) return;
      const imp = E.importarPlano(col); if (imp.erros.length) { $("em-ficha-status").textContent = imp.erros.join("; "); return; }
      let s = cap; ps = imp.parcelas.map((x) => { s = Math.round((s - x.capital) * 100) / 100; return {...x, saldo: Math.max(0, s)}; });
    }
    const motivo = (prompt("Motivo (fica registado):", taxa ? "Revisão da taxa para " + taxa + "%" : "Novo plano do banco") || "").trim(); if (motivo.length < 5) return;
    if (!confirm(ps.length + " prestação(ões) novas a partir de " + desde + ", capital " + mt(cap) + ". Confirmar?")) return;
    enviar({accao: "replanear", id_emprestimo: e.id, desde, motivo, taxa: taxa && taxa.trim() ? Number(taxa.replace(",", ".")) : "", parcelas: ps});
  }
  function imprimir(e) {
    const w = window.open("", "_blank"); if (!w) return;
    w.document.write('<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><title>' + esc(e.id) + '</title><style>body{font:12px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:3px 6px}.n{text-align:right}</style></head><body><h2>' + esc(e.id + " · " + e.tipo + " · " + e.contraparte) + "</h2><p>" + esc(e.empresa) + " · capital " + mt(e.capital) + " " + esc(e.moeda) + " · taxa " + pct(e.taxa) + " · " + esc(e.metodo + " · " + e.periodicidade) + " · em dívida <b>" + mt(e.capitalDivida) + "</b></p>"
      + '<table><thead><tr><th>Nº</th><th>Vencimento</th><th>Estado</th><th class="n">Prestação</th><th class="n">Capital</th><th class="n">Juros</th><th class="n">Selo</th><th class="n">Pago</th><th class="n">Saldo</th></tr></thead><tbody>'
      + e.parcelas.map((p) => "<tr><td>" + p.nr + "</td><td>" + dataPt(p.data) + "</td><td>" + esc(p.estado) + '</td><td class="n">' + mt(p.prestacao) + '</td><td class="n">' + mt(p.capital) + '</td><td class="n">' + mt(p.juros) + '</td><td class="n">' + mt(p.selo) + '</td><td class="n">' + mt(p.pago) + '</td><td class="n">' + mt(p.saldo) + "</td></tr>").join("") + "</tbody></table><script>print()<\/script></body></html>");
    w.document.close();
  }
  ["em-estado", "em-tipo", "em-empresa", "em-banco"].forEach((id) => $(id).addEventListener("change", desenhar));
  $("em-busca").addEventListener("input", desenhar);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("em-ficha").hidden) fecharFicha(); });
  document.addEventListener("tes:contexto", () => { if (document.getElementById("emprestimos")?.classList.contains("active") && !ocupado) desenhar(); });
  document.querySelectorAll('[data-view="emprestimos"]').forEach((b) => b.addEventListener("click", () => setTimeout(desenhar, 0)));
  window.TES_EMPRESTIMOS_UI = Object.freeze({desenhar});
})();
