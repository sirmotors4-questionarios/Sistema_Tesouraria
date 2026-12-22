/* Conciliação bancária — interface. Lê as despesas/contas carregadas pelo app.js (TES_CONTEXTO),
 * importa o extracto (TES_IMPORTAR), emparelha (TES_CONCILIACAO) e exporta o relatório.
 * Gravação na base mãe, sempre pelo fluxo de escrita do Power Automate (Office Script TesourariaBaseMae):
 *   banco.importar_extrato — movimentos do extracto (o script ignora os que já existem; o ficheiro é registado pelo SHA-256);
 *   banco.conciliar / banco.desfazer — correspondências movimento ↔ despesa/recibo (um documento ↔ um movimento).
 * No navegador só se guardam o mapeamento de colunas por conta e a opção «guardar o ficheiro no SharePoint».
 */
(function () {
  "use strict";
  const C = window.TES_CONCILIACAO, IMP = window.TES_IMPORTAR;
  const $ = (id) => document.getElementById(id);
  if (!C || !IMP || !$("conciliacao")) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  const mt = (n) => (n === "" || n == null || !Number.isFinite(Number(n)) ? "" : C.formatar(n));
  const isoQualquer = (v) => v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "number" && v > 20000 ? new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000)).toISOString().slice(0, 10) : (String(v ?? "").match(/^\d{4}-\d{2}-\d{2}/) || [""])[0] || (String(v ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})/) || []).slice(1).reverse().join("-");
  const dataPt = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "—");
  const ctx = () => window.TES_CONTEXTO || {ligado: () => false, contas: () => [], registos: () => []};
  const MAPAS_KEY = "sir.tesouraria.conciliacao.mapas.v1", ENVIAR_KEY = "sir.tesouraria.bancos.enviarFicheiro.v1";
  // Lotes grandes = menos execuções do Office Script (custo fixo de arranque de cada uma); o script aceita até 2 500 movimentos.
  const LOTE_MOV = 2000, LOTE_LIG = 1000, MAX_ENVIO = 10 * 1024 * 1024;

  // ---------- Base mãe (tabelas devolvidas pela consulta + o que foi gravado nesta sessão) ----------
  const sessao = {extratos: [], movimentos: [], conciliacoes: [], desfeitos: new Set(), fechos: []};
  const T = (n) => (ctx().tabela ? ctx().tabela(n) : []);
  const extratosBase = () => [...T("tbl_Extratos"), ...sessao.extratos];
  const movimentosBase = () => [...T("tbl_MovimentosBancarios"), ...sessao.movimentos];
  const idsBase = () => new Set(movimentosBase().map((l) => String(l.ID_Movimento ?? "").trim()).filter(Boolean));
  const conciliacoesBase = () => [...T("tbl_ConciliacaoBancaria").filter((l) => !sessao.desfeitos.has(String(l.ID_Movimento))), ...sessao.conciliacoes];
  const consultaTemBase = () => ctx().ligado() && (!!ctx().temTabela?.("tbl_MovimentosBancarios") || T("tbl_MovimentosBancarios").length > 0 || T("tbl_Extratos").length > 0);
  const escrita = () => !!(ctx().escritaDisponivel && ctx().escritaDisponivel());
  const avisarBancos = () => document.dispatchEvent(new Event("tes:bancos"));
  window.TES_BANCOS = Object.freeze({extratos: extratosBase, movimentos: movimentosBase, conciliacoes: conciliacoesBase, consultaTemBase});
  const banco1 = (b) => String(b ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim().split(/\s+/)[0] || "";

  const estado = {leitura: null, movimentos: [], saldoInicial: null, saldoFinal: null, pagamentos: [], resultado: null, avisosRecibos: [], naoEncargos: new Set(), encAberto: new Set(),
    tab: "conciliados", confirmados: [], rejeitados: new Set(), desactualizado: false,
    ficheiro: null, origem: "ficheiro", gravados: [], msgBase: null, aGravar: false};

  // ---------- Conta ----------
  // A conta escolhe-se pela designação do cadastro (tblContas) e o nº fica ligado a ela: vem do cadastro (Numero_Conta)
  // ou, se a consulta não o trouxer, dos despachos com a mesma designação. Com uma conta escolhida o nº não se escreve.
  // Sem conta escolhida («Todas as contas»), o campo do nº continua a servir de filtro livre.
  const numeroDe = (c) => (c ? C.numeroDaConta(c, ctx().registos()) : {numero: "", origem: ""});
  const contaTexto = (c) => {
    const banco = String(c.Banco ?? c.Nome_Banco ?? "").trim(), desig = String(c.Designacao_Conta ?? "").trim();
    const n = numeroDe(c).numero;
    // «BCI - Tesouraria» já diz o banco: não o repetir («BCI · BCI - Tesouraria»)
    const nome = desig && banco && desig.toUpperCase().startsWith(banco.toUpperCase()) ? desig : [banco, desig].filter(Boolean).join(" · ");
    return [nome || String(c.ID_Conta ?? ""), n ? "Nº " + n : "sem nº", String(c.Moeda ?? "").trim()].filter(Boolean).join(" · ");
  };
  function contasActivas() {
    return ctx().contas().filter((c) => String(c.Estado ?? "Activo").trim().toLowerCase() !== "inactivo" && String(c.ID_Conta ?? "").trim());
  }
  function preencherContas() {
    const sel = $("conc-conta"), actual = sel.value;
    const contas = contasActivas();
    sel.replaceChildren(new Option(contas.length ? "Todas as contas" : "Sem cadastro de contas — filtrar pelo nº abaixo", ""),
      ...contas.map((c) => new Option(contaTexto(c) || String(c.ID_Conta), String(c.ID_Conta))));
    if ([...sel.options].some((o) => o.value === actual)) sel.value = actual;
    const regs = ctx().registos();
    $("conc-fonte").textContent = ctx().ligado()
      ? "Dados da Tesouraria: consulta ao Excel (" + regs.length + " despesas)."
      : "Modo demonstração: são usadas as despesas de demonstração deste navegador (" + regs.length + ").";
    mostrarNumero();
  }
  function contaSeleccionada() {
    const id = $("conc-conta").value;
    const c = contasActivas().find((x) => String(x.ID_Conta) === id);
    if (!c) return {id: "", numero: $("conc-conta-num").value.trim(), banco: "", designacao: "", texto: "", partilhada: [], origemNumero: ""};
    const n = numeroDe(c);
    return {id, numero: n.numero, banco: String(c.Banco ?? "").trim(), designacao: String(c.Designacao_Conta ?? "").trim(), texto: contaTexto(c),
      partilhada: C.contasComMesmoNumero(contasActivas(), c, n.numero), origemNumero: n.origem};
  }
  // Conta do cadastro de um movimento da base mãe: pelo ID_Conta; senão pelo nº (e pelo banco, se o nº estiver repetido).
  function contaDoMovimento(m) {
    const contas = contasActivas();
    if (m.idConta) { const c = contas.find((x) => String(x.ID_Conta) === m.idConta); if (c) return c; }
    const cand = contas.filter((x) => C.mesmaConta(numeroDe(x).numero, m.conta));
    const doBanco = cand.filter((x) => !m.banco || banco1(x.Banco) === banco1(m.banco));
    return doBanco.length === 1 ? doBanco[0] : cand.length === 1 ? cand[0] : null;
  }
  // Conta (no formato de contaSeleccionada) a partir de um registo do cadastro.
  function contaDoCadastro(c) {
    const n = numeroDe(c);
    return {id: String(c.ID_Conta), numero: n.numero, banco: String(c.Banco ?? "").trim(), designacao: String(c.Designacao_Conta ?? "").trim(), texto: contaTexto(c),
      partilhada: C.contasComMesmoNumero(contasActivas(), c, n.numero), origemNumero: n.origem};
  }
  // Campo do nº: ligado à conta escolhida (só leitura) e aviso quando o nº falta, vem dos despachos ou está repetido.
  function mostrarNumero() {
    const campo = $("conc-conta-num"), aviso = $("conc-conta-aviso"), k = contaSeleccionada();
    campo.readOnly = !!k.id;
    if (k.id) campo.value = k.numero;
    campo.placeholder = k.id ? "A conta não tem nº no cadastro" : "Filtra os pagamentos por nº de conta";
    const t = !k.id ? "" : !k.numero ? "A conta «" + k.designacao + "» não tem nº no cadastro (tblContas): os pagamentos são ligados pela designação."
      : k.partilhada.length ? "O nº " + k.numero + " também está registado em «" + k.partilhada.map((x) => x.Designacao_Conta).join("», «") + "». Corrija o cadastro; até lá, os pagamentos são ligados pela designação «" + k.designacao + "»."
      : k.origemNumero === "despachos" ? "Nº obtido dos despachos com a designação «" + k.designacao + "» (a consulta não devolveu o nº do cadastro)." : "";
    if (aviso) { aviso.textContent = t; aviso.hidden = !t; }
  }
  $("conc-conta").addEventListener("change", () => {
    mostrarNumero();
    if (estado.origem === "base" && estado.leitura) reiniciar(true);
    desenharBase(); invalidar();
  });
  $("conc-conta-num").addEventListener("input", () => { desenharBase(); invalidar(); });
  // A conta indicada no ficheiro selecciona a conta do cadastro (mesmo nº e, se o ficheiro o disser, mesmo banco).
  // Associações confirmadas pelo utilizador: nº (ou NIB) que aparece no extracto → conta do cadastro. Servem para
  // bancos que mudaram a numeração (ex.: Vista Bank depois da mudança de gestão). Guardadas só neste navegador.
  const ALIAS_KEY = "sir.tesouraria.bancos.contasConfirmadas.v1";
  const lerAliases = () => { try { return JSON.parse(localStorage.getItem(ALIAS_KEY) || "{}") || {}; } catch { return {}; } };
  const chaveAlias = (v) => String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");
  function aliasDe(lf) {
    const a = lerAliases();
    for (const v of [lf?.conta, lf?.nib]) { const k = chaveAlias(v); if (k && a[k]) return a[k]; }
    return null;
  }
  function guardarAlias(lf, idConta, numeroCadastro) {
    const a = lerAliases(), q = {idConta, numero: numeroCadastro, em: new Date().toISOString().slice(0, 10)};
    for (const v of [lf?.conta, lf?.nib]) { const k = chaveAlias(v); if (k) a[k] = q; }
    try { localStorage.setItem(ALIAS_KEY, JSON.stringify(a)); } catch {}
  }
  // A conta seleccionada corresponde ao ficheiro? Pelo nº, pelo NIB do cadastro ou por uma associação já confirmada.
  function contaConfere(lf, k) {
    if (!lf?.conta && !lf?.nib) return true;
    if (lf.conta && k.conta && C.mesmaConta(lf.conta, k.conta)) return true;
    const c = contasActivas().find((x) => String(x.ID_Conta) === String(k.idConta));
    const nibCad = chaveAlias(c?.NIB ?? c?.NIB_IBAN ?? c?.IBAN);
    if (lf.nib && nibCad && nibCad.endsWith(chaveAlias(lf.nib).slice(-15))) return true;
    const al = aliasDe(lf);
    return !!(al && ((k.idConta && al.idConta === k.idConta) || (!k.idConta && chaveAlias(al.numero) === chaveAlias(k.conta))));
  }
  function escolherContaDoFicheiro(lf) {
    if (!lf || !lf.conta || $("conc-conta").value) return;
    const al = aliasDe(lf);
    if (al && al.idConta && contasActivas().some((c) => String(c.ID_Conta) === al.idConta)) {
      $("conc-conta").value = al.idConta; mostrarNumero(); return;
    }
    const cand = contasActivas().filter((c) => C.mesmaConta(numeroDe(c).numero, lf.conta) && (!lf.banco || !c.Banco || banco1(c.Banco) === banco1(lf.banco)));
    if (cand.length === 1) { $("conc-conta").value = String(cand[0].ID_Conta); mostrarNumero(); }
    else if (!$("conc-conta-num").value) $("conc-conta-num").value = lf.conta;
  }

  // ---------- Leitura do extracto ----------
  const progresso = (t, tipo = "") => { const p = $("conc-progresso"); p.textContent = t; p.className = "note " + tipo; };
  async function ler(ficheiro) {
    if (!ficheiro) return;
    reiniciar(false);
    progresso("A ler «" + ficheiro.name + "»…", "conc-a-ler");
    $("conc-ficheiro").disabled = true;
    try {
      const leitura = await IMP.lerFicheiro(ficheiro, {aoProgresso: (t) => progresso(t, "conc-a-ler"), forcarOcr: $("conc-ocr").checked});
      // Sem cabeçalho reconhecido num Excel/CSV: tentar o mapeamento guardado para esta conta
      if (!leitura.resultado.movimentos.length && leitura.matriz) {
        const guardado = mapas()[chaveConta()];
        if (guardado) {
          const r = C.matrizParaMovimentos(leitura.matriz, {mapa: guardado.mapa, linhaCabecalho: guardado.linhaCabecalho});
          if (r.movimentos.length) leitura.resultado = r;
        }
      }
      estado.leitura = leitura; estado.ficheiro = ficheiro; estado.origem = "ficheiro";
      $("conc-confirmar-conta").checked = false;
      escolherContaDoFicheiro(leitura.contaFicheiro);
      aplicarResultado(leitura.resultado);
      const n = estado.movimentos.length;
      progresso(n ? "«" + ficheiro.name + "» lido por " + leitura.metodo + ": " + n + " movimento(s)." : "Não foram encontrados movimentos em «" + ficheiro.name + "» (" + leitura.metodo + ").", n ? "conc-ok" : "conc-erro");
      if (!n && leitura.matriz) abrirMapa();
    } catch (e) {
      progresso(e.message || String(e), "conc-erro");
    } finally {
      $("conc-ficheiro").disabled = false; $("conc-ficheiro").value = "";
    }
  }
  function aplicarResultado(r) {
    estado.movimentos = r.movimentos.map((m) => ({...m}));
    estado.saldoInicial = r.saldoInicial ?? null; estado.saldoFinal = r.saldoFinal ?? null;
    estado.avisos = r.avisos || [];
    $("conc-passo2").hidden = false;
    $("conc-passo3").hidden = !estado.movimentos.length;
    const datas = estado.movimentos.map((m) => m.data).sort();
    anosConciliacao(datas);
    if (periodoConc.intervalo) { if (datas.length) { $("conc-de").value = datas[0]; $("conc-ate").value = datas[datas.length - 1]; } }
    else aplicarAnoConciliacao(false);
    desenharMovimentos(); invalidar();
  }
  $("conc-ficheiro").addEventListener("change", (e) => ler(e.target.files[0]));
  const drop = $("conc-drop");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); ler(e.dataTransfer.files[0]); });
  $("conc-limpar").addEventListener("click", () => reiniciar(true));
  function reiniciar(limparProgresso) {
    Object.assign(estado, {leitura: null, movimentos: [], saldoInicial: null, saldoFinal: null, resultado: null, confirmados: [], rejeitados: new Set(), tab: "conciliados", todasContas: false, naoEncargos: new Set(), encAberto: new Set(),
      ficheiro: null, origem: "ficheiro", gravados: [], msgBase: null});
    $("conc-passo2").hidden = true; $("conc-passo3").hidden = true; $("conc-mapa").hidden = true; $("conc-base").hidden = true;
    if (limparProgresso) progresso("");
  }

  // ---------- Movimentos (revisão) ----------
  function desenharMovimentos() {
    const daBase = estado.origem === "base", ro = daBase ? " disabled" : "";
    const v = daBase ? {quebras: [], duplicados: [], problemas: [], ok: true, saldoInicial: null, saldoFinal: null, debitos: estado.movimentos.filter((m) => m.valor < 0).reduce((s, m) => s + m.valor, 0), creditos: estado.movimentos.filter((m) => m.valor > 0).reduce((s, m) => s + m.valor, 0)}
      : C.validar(estado.movimentos, {saldoInicial: estado.saldoInicial, saldoFinal: estado.saldoFinal});
    const quebra = new Set(v.quebras), dup = new Set(v.duplicados);
    $("conc-mov-body").innerHTML = estado.movimentos.map((m) =>
      '<tr data-id="' + esc(m.id) + '" class="' + (quebra.has(m.id) ? "conc-quebra " : "") + (dup.has(m.id) ? "conc-dup" : "") + '">' +
      '<td><input type="date" value="' + esc(m.data) + '" data-campo="data"' + ro + '></td>' +
      '<td><input value="' + esc(m.descricao) + '" data-campo="descricao" class="conc-desc"' + ro + '></td>' +
      '<td><input value="' + esc(m.referencia) + '" data-campo="referencia" class="conc-ref"' + ro + '></td>' +
      '<td class="num"><input value="' + (m.valor < 0 ? esc(mt(-m.valor)) : "") + '" data-campo="debito" class="conc-valor" inputmode="decimal"' + ro + '></td>' +
      '<td class="num"><input value="' + (m.valor > 0 ? esc(mt(m.valor)) : "") + '" data-campo="credito" class="conc-valor" inputmode="decimal"' + ro + '></td>' +
      '<td class="num">' + esc(mt(m.saldo)) + '</td>' +
      '<td class="conc-acoes">' + (daBase ? "" : '<button type="button" class="icon-btn" data-accao="sinal" title="Trocar débito/crédito">±</button><button type="button" class="icon-btn" data-accao="remover" title="Remover esta linha">✕</button>') + '</td></tr>').join("") ||
      '<tr><td colspan="7" class="empty">Sem movimentos. Use «Indicar colunas» se o ficheiro tiver outro formato.</td></tr>';
    const avisos = [...(estado.avisos || []), ...v.problemas];
    $("conc-validacao").innerHTML =
      '<div class="conc-saldos"><span>Saldo inicial <b>' + (v.saldoInicial == null ? "—" : esc(mt(v.saldoInicial))) + '</b></span><span>Débitos <b>' + esc(mt(-v.debitos)) + '</b></span><span>Créditos <b>' + esc(mt(v.creditos)) + '</b></span><span>Saldo final <b>' + (v.saldoFinal == null ? "—" : esc(mt(v.saldoFinal))) + '</b></span>' +
      '<span class="tag ' + (v.ok ? "conc-tag-ok" : "waiting") + '">' + (daBase ? "Movimentos da base mãe por conciliar (só leitura)" : v.ok ? "Saldos conferidos" : "Rever antes de conciliar") + "</span></div>" +
      (avisos.length ? "<ul>" + avisos.map((a) => "<li>" + esc(a) + "</li>").join("") + "</ul>" : "");
    estado.saldosOk = v.ok;
    desenharBase();
  }

  // ---------- Gravar o extracto na base mãe ----------
  function contaParaIds() {
    const c = contaSeleccionada();
    return {banco: c.banco || $("conc-banco").value.trim() || estado.leitura?.contaFicheiro?.banco || "", conta: c.numero, idConta: c.id};
  }
  // Identidade de cada movimento na base mãe (igual entre CSV/Excel/PDF): m.idBase
  function calcularIds() {
    if (estado.origem === "base") return "";
    const k = contaParaIds();
    if (!k.banco) { estado.movimentos.forEach((m) => { delete m.idBase; }); return "Indique o banco da conta."; }
    try { C.idsMovimentos(estado.movimentos, k).forEach((id, i) => { estado.movimentos[i].idBase = id; }); return ""; }
    catch (e) { estado.movimentos.forEach((m) => { delete m.idBase; }); return e.message; }
  }
  const baseEstado = (t, tipo = "") => { const p = $("conc-base-estado"); p.textContent = t; p.className = "note " + tipo; };
  const estadosFinais = ["Completo", "Sem movimentos novos"];
  // ---------- Período da conciliação: por omissão o ano (actual); «Intervalo» mostra De / Até ----------
  const periodoConc={intervalo:false};
  function anosConciliacao(datas){
    const sel=$("conc-ano"), actual=sel.value, hoje=new Date().getFullYear();
    const anos=[...new Set([hoje,...(datas||[]).map(d=>Number(String(d).slice(0,4))).filter(a=>a>2000)])].sort((a,b)=>b-a);
    sel.replaceChildren(...anos.map(a=>new Option(String(a),String(a))));
    sel.value=anos.map(String).includes(actual)?actual:String(hoje);
  }
  function aplicarAnoConciliacao(avisar=true){
    const a=$("conc-ano").value; if(!a)return;
    $("conc-de").value=a+"-01-01"; $("conc-ate").value=a+"-12-31";
    if(avisar)for(const id of ["conc-de","conc-ate"])$(id).dispatchEvent(new Event("change"));
  }
  function modoIntervalo(ligar){
    periodoConc.intervalo=ligar;
    document.querySelectorAll(".conc-intervalo-campo").forEach(e=>e.hidden=!ligar);
    $("conc-ano-wrap").hidden=ligar;
    const b=$("conc-intervalo"); b.textContent=ligar?"Ano inteiro":"Intervalo"; b.setAttribute("aria-pressed",String(ligar));
    b.title=ligar?"Voltar a conciliar o ano inteiro":"Escolher datas De / Até em vez do ano inteiro";
    if(!ligar)aplicarAnoConciliacao();
  }
  $("conc-ano").addEventListener("change",()=>aplicarAnoConciliacao());
  $("conc-intervalo").addEventListener("click",()=>modoIntervalo(!periodoConc.intervalo));
  anosConciliacao([]); aplicarAnoConciliacao(false);
  // ---------- Investigação: ficha do movimento, «porque não há sugestão», pesquisa global ----------
  const somaDias=(iso,d)=>new Date(Date.parse(iso)+d*86400000).toISOString().slice(0,10);
  // Documentos de saída de todas as contas numa janela (para mostrar também os de outra conta, fora do período ou já conciliados)
  function documentosAlargados(de,ate){
    const f={de,ate,toleranciaDias:0}, tbl=T("tblPagamentos");
    try{return tbl.length?C.pagamentosDaTabela(tbl,ctx().registos(),f):C.pagamentosParaConciliar(ctx().registos(),f);}catch(e){console.warn("Investigação: documentos",e);return [];}
  }
  function recibosBase(){
    return T("tbl_Recibos").map(r=>({id:"rc|"+r.ID_Recibo,tipo:"recibo",idDocumento:String(r.ID_Recibo||""),valor:Number(r.Valor)||0,data:isoQualquer(r.Data),fornecedor:String(r.Cliente||""),requisicao:String(r.Documento||((r.Tipo_Documento||"")+" "+(r.Serie||"")+"/"+(r.Numero||""))).trim(),referencia:String(r.Referencia||""),conta:String(r.Conta_Bancaria||""),empresa:String(r.Empresa||"")}));
  }
  // Onde cada documento já está usado: conciliação gravada (com quem e quando) ou par desta conciliação com outro movimento
  function documentosEmUso(movId){
    const out=new Map(), M=porMov(), porDoc=new Map();
    for(const l of conciliacoesBase()) porDoc.set(String(l.Tipo_Documento)+"|"+String(l.ID_Documento),l);
    const txtBase=l=>"já conciliado na base com o movimento de "+dataPt(isoQualquer(l.Data_Banco))+" ("+mt(Math.abs(Number(l.Valor_Banco)||0))+")"+(l.Utilizador?" por "+l.Utilizador:"");
    const docs=[...estado.pagamentos,...(estado.investigacao?.alargados||[])];
    for(const p of docs){const l=porDoc.get(p.tipo+"|"+p.idDocumento)||(p.idDespesa&&porDoc.get("despesa|"+p.idDespesa));if(l)out.set(p.id,txtBase(l));}
    for(const par of estado.resultado?.pares||[]){ if(par.mov===movId||(par.movs||[]).includes(movId))continue; const om=M.get(par.mov);
      for(const id of par.pags) if(!out.has(id)) out.set(id,(par.estado==="sugerido"?"sugerido":"emparelhado")+" com o movimento de "+(om?dataPt(om.data)+" ("+mt(Math.abs(om.valor))+")":"outro movimento"));}
    return out;
  }
  function analiseDe(m){
    const tol=Math.max(0,Math.min(30,Number($("conc-tol").value)||0));
    const inv=estado.investigacao||(estado.investigacao={});
    if(!inv.alargados||inv.chave!==estado.resultado){ // uma vez por cálculo: janela larga, todas as contas
      const {de="",ate=""}=estado.periodoCalc||{}, d0=de||m.data, d1=ate||m.data;
      inv.alargados=[...documentosAlargados(somaDias(d0,-60),somaDias(d1,60)),...recibosBase().filter(r=>r.data>=somaDias(d0,-60)&&r.data<=somaDias(d1,60))]; inv.chave=estado.resultado;
    }
    const vistos=new Set(), docs=[];
    for(const p of [...estado.pagamentos,...inv.alargados]){ const k=p.tipo+"|"+(p.idDocumento||p.id); if(vistos.has(k))continue; vistos.add(k); docs.push(p); }
    const contaMov=m.idContaCad||contaSeleccionada().id||"";
    return {tol,analise:C.analisarMovimento(m,docs,{tolerancia:tol,emUso:documentosEmUso(m.id),contaMov}),contaMov};
  }
  function estadoDoMovimento(m){
    const res=estado.resultado; if(!res)return "";
    if(estado.gravados.includes(m.id)){const ls=conciliacoesBase().filter(l=>String(l.ID_Movimento)===String(m.idBase));return "Já conciliado na base: "+ls.map(l=>(l.Documento||l.ID_Documento)+" ("+l.Tipo_Documento+")").join("; ")+(ls[0]?.Utilizador?" · por "+ls[0].Utilizador:"");}
    const par=res.pares.find(p=>p.mov===m.id||(p.movs||[]).includes(m.id)); const P=porPag();
    if(par)return (par.estado==="sugerido"?"Sugerido":par.estado==="confirmado"?"Confirmado nesta sessão":"Conciliado automaticamente")+": "+par.pags.map(id=>P.get(id)).filter(Boolean).map(p=>(p.requisicao||p.fornecedor)+" · "+mt(p.valor)).join("; ")+" ("+par.pontos+" pontos)";
    if((res.encargos||[]).includes(m.id))return "Encargo bancário (justificado pela natureza).";
    if((res.fechos||[]).includes(m.id))return "Fecho TPA / VD por justificar.";
    return "Sem correspondência.";
  }
  let fichaMov=null;
  function abrirFicha(movId){
    const m=porMov().get(movId), el=$("conc-ficha"); if(!m||!el)return; fichaMov=movId;
    const {tol,analise}=analiseDe(m), semPar=(estado.resultado?.bancoSemPar||[]).includes(m.id), credito=m.valor>0;
    const P=new Set(estado.resultado?.tesourariaSemPar||[]);
    const chip=c=>'<span class="inv-c '+c.ok+'" title="'+esc(c.detalhe)+'"><b>'+esc(c.campo)+'</b> '+esc(c.detalhe)+'</span>';
    const cartao=(a,i)=>{const p=a.doc, livre=P.has(p.id)&&semPar&&a.criterios.some(c=>c.campo==="Valor"&&c.ok==="sim");
      return '<div class="inv-cand'+(i===0?" topo":"")+'"><div class="inv-cand-cab"><span class="conc-pontos" title="Pontuação (0–100); — = não passa nas regras">'+(a.pontos??"—")+'</span><strong>'+esc((p.requisicao||p.idDocumento||"")+" · "+(p.fornecedor||p.descricao||"").slice(0,48))+'</strong><span class="num">'+esc(mt(p.valor))+'</span></div>'
        +'<div class="inv-meta">'+esc([p.tipo, p.data?"saída "+dataPt(p.data):"sem data de saída", p.despacho, p.cheque?"cheque "+p.cheque:p.referencia, [p.banco,p.conta].filter(Boolean).join(" ")].filter(Boolean).join(" · "))+'</div>'
        +'<div class="inv-crit">'+a.criterios.map(chip).join("")+'</div>'
        +(livre?'<button type="button" class="btn conc-mini" data-inv-associar="'+esc(p.id)+'">Associar a este movimento</button>':'')+'</div>';};
    const hist=C.historicoDescritivo(m,conciliacoesBase());
    const melhor=analise[0];
    const lado=melhor?'<table class="inv-lado"><thead><tr><th></th><th>Banco</th><th>Documento mais próximo</th></tr></thead><tbody>'
      +[["Data",dataPt(m.data),melhor.doc.data?dataPt(melhor.doc.data):"—"],["Valor",mt(Math.abs(m.valor)),mt(melhor.doc.valor)],["Texto",m.descricao,(melhor.doc.fornecedor||"")+(melhor.doc.descricao?" — "+melhor.doc.descricao:"")],["Referência",m.referencia||"—",[melhor.doc.cheque&&"cheque "+melhor.doc.cheque,melhor.doc.referencia,melhor.doc.despacho].filter(Boolean).join(" · ")||"—"]]
        .map(([k,a,b])=>'<tr><th>'+k+'</th><td>'+esc(a)+'</td><td>'+esc(b)+'</td></tr>').join("")+'</tbody></table>':"";
    el.innerHTML='<div class="inv-topo"><h3>Investigar movimento</h3><button type="button" class="text-btn" id="conc-ficha-fechar" aria-label="Fechar">✕</button></div>'
      +'<div class="inv-mov"><div class="inv-valor '+(credito?"cr":"db")+'">'+(credito?"+":"−")+esc(mt(Math.abs(m.valor)))+'</div><div>'+esc(dataPt(m.data))+' · '+esc(m.contaTexto||contaSeleccionada().designacao||m.conta||"")+'</div><p>'+esc(m.descricao)+'</p>'+(m.referencia?'<small>Ref. '+esc(m.referencia)+'</small>':'')+(m.saldo!=null&&m.saldo!==""?'<small> · saldo '+esc(mt(m.saldo))+'</small>':'')+'</div>'
      +'<p class="inv-estado">'+esc(estadoDoMovimento(m))+'</p>'
      +(semPar?'<div class="inv-porque"><strong>Porque não há sugestão?</strong>'+C.porqueSemSugestao(analise,{credito}).map(t=>'<p>'+esc(t)+'</p>').join("")+'</div>':'')
      +lado
      +'<h4>Alternativas <small>'+analise.length+' documento(s) '+(credito?"de entrada":"de saída")+' analisados · tolerância '+tol+' dia(s)</small></h4>'
      +(analise.length?analise.slice(0,12).map(cartao).join(""):'<p class="note">Nenhum documento da mesma natureza na janela de ±60 dias.</p>')
      +'<h4>Histórico deste descritivo</h4>'+(hist.length?'<ul class="inv-hist">'+hist.map(h=>'<li><b>'+esc(h.documento)+'</b> · '+esc(h.tipo)+' · '+h.vezes+' vez(es), última '+esc(dataPt(isoQualquer(h.ultimo)))+'</li>').join("")+'</ul>':'<p class="note">Sem conciliações anteriores com um descritivo parecido.</p>')
      +'<p class="note">Legenda: <span class="inv-c sim">bate</span> <span class="inv-c perto">perto</span> <span class="inv-c nao">não bate</span> <span class="inv-c falta">sem informação</span></p>';
    el.hidden=false; el.focus();
    $("conc-ficha-fechar").onclick=fecharFicha;
    el.querySelectorAll("[data-inv-associar]").forEach(b=>b.onclick=()=>associarDaFicha(m.id,b.dataset.invAssociar));
  }
  function fecharFicha(){const el=$("conc-ficha");if(el)el.hidden=true;fichaMov=null;}
  function associarDaFicha(movId,pagId){
    const res=estado.resultado; if(!res||!res.bancoSemPar.includes(movId)||!res.tesourariaSemPar.includes(pagId))return;
    const par={mov:movId,pags:[pagId],pontos:100,motivos:["associação manual (investigação)"],tipo:"1:1",estado:"confirmado"};
    res.pares.push(par); estado.confirmados.push(par);
    res.bancoSemPar=res.bancoSemPar.filter(id=>id!==movId); res.tesourariaSemPar=res.tesourariaSemPar.filter(id=>id!==pagId);
    fecharFicha(); estado.tab="conciliados"; desenharResultado();
    progresso("Associação feita. Reveja em «Conciliados» e grave.","conc-ok");
  }
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&fichaMov)fecharFicha();});
  // Lupa em cada linha com movimento e pista curta nos movimentos sem par
  function lupasNasLinhas(){
    const res=estado.resultado; if(!res)return;
    const M=porMov(), semPar=new Set(res.bancoSemPar||[]);
    document.querySelectorAll("#conc-res-body tr[data-mov]").forEach(tr=>{
      const id=tr.dataset.mov, td=tr.querySelector("td"); if(!td||td.querySelector(".inv-lupa"))return;
      const b=document.createElement("button"); b.type="button"; b.className="inv-lupa"; b.title="Investigar este movimento"; b.setAttribute("aria-label","Investigar"); b.textContent="🔍";
      b.addEventListener("click",ev=>{ev.stopPropagation();abrirFicha(id);}); td.prepend(b);
      if(estado.tab==="banco"&&semPar.has(id)){const m=M.get(id); if(!m)return; const pista="🔍 "+C.porqueSemSugestao(analiseDe(m).analise,{credito:m.valor>0,curto:true})[0]; const d=tr.querySelector(".conc-wrap"); if(d){const s=document.createElement("small");s.className="inv-pista";s.textContent=pista;d.appendChild(s);}}
    });
  }
  // Pesquisa global
  function procurar(){
    const q=$("conc-procurar").value.trim(), out=$("conc-procura-res"); if(!q){out.hidden=true;return;}
    const nomes=new Map(ctx().contas().map(c=>[String(c.ID_Conta),contaTexto(c)]));
    const conc=new Map(); for(const l of conciliacoesBase()){const k=String(l.ID_Movimento);if(!conc.has(k))conc.set(k,[]);conc.get(k).push(l);}
    const movs=movimentosBase().map(l=>({id:String(l.ID_Movimento??""),data:isoQualquer(l.Data_Movimento),valor:Number(l.Valor)||0,descricao:String(l.Descricao??""),referencia:String(l.Referencia??""),conta:String(l.ID_Conta??""),contaTexto:nomes.get(String(l.ID_Conta??""))||String(l.Conta??"")}));
    const porDoc=new Map(); for(const l of conciliacoesBase())porDoc.set(String(l.Tipo_Documento)+"|"+String(l.ID_Documento),l);
    const docs=[...documentosAlargados("",""),...recibosBase()];
    const r=C.pesquisar(q,{movimentos:movs,documentos:docs,conciliacoes:conciliacoesBase()},{margem:Number($("conc-procurar-margem").value)||0});
    const tab=(tit,n,tot,cab,linhas)=>'<details open><summary>'+esc(tit)+' ('+(tot>n?n+" de "+tot:tot)+')</summary>'+(n?'<div class="table-wrap"><table class="pg-tabela"><thead><tr>'+cab.map(c=>'<th>'+c+'</th>').join("")+'</tr></thead><tbody>'+linhas+'</tbody></table></div>':'<p class="note">Nada encontrado.</p>')+'</details>';
    const estadoMov=m=>{const ls=conc.get(m.id);return ls?'<span class="inv-c sim">conciliado</span> '+esc(ls.map(l=>(l.Documento||l.ID_Documento)).slice(0,2).join("; "))+(ls[0].Utilizador?' · '+esc(ls[0].Utilizador):''):'<span class="inv-c perto">por conciliar</span>';};
    const estadoDoc=p=>{const l=porDoc.get(p.tipo+"|"+p.idDocumento)||(p.idDespesa&&porDoc.get("despesa|"+p.idDespesa));return l?'<span class="inv-c sim">conciliado</span> com o movimento de '+esc(dataPt(isoQualquer(l.Data_Banco)))+(l.Utilizador?' · '+esc(l.Utilizador):''):'<span class="inv-c perto">livre</span>';};
    out.innerHTML='<div class="inv-procura-cab"><strong>Resultados para «'+esc(q)+'»</strong>'+(r.tipo==="valor"?' <small>(valor '+esc(mt(r.alvo))+(Number($("conc-procurar-margem").value)?" ± "+$("conc-procurar-margem").value+"%":"")+'; números inteiros também procuram cheque/referência)</small>':'')+'<button type="button" class="text-btn" id="conc-procura-fechar">Fechar</button></div>'
      +tab("Movimentos do extracto",r.movimentos.length,r.totais.movimentos,["Data","Conta","Descritivo","Valor","Estado",""],r.movimentos.map(m=>'<tr><td>'+esc(dataPt(m.data))+'</td><td>'+esc(m.contaTexto)+'</td><td class="conc-wrap">'+esc(m.descricao)+'</td><td class="num">'+esc(mt(m.valor))+'</td><td>'+estadoMov(m)+'</td><td>'+(m.conta?'<button type="button" class="text-btn" data-procura-mes="'+esc(m.conta+"|"+m.data.slice(0,7))+'" data-procura-mov="'+esc(m.id)+'">Abrir mês</button>':'')+'</td></tr>').join(""))
      +tab("Documentos da Tesouraria",r.documentos.length,r.totais.documentos,["Data","Documento","Fornecedor / cliente","Valor","Conta","Estado"],r.documentos.map(p=>'<tr><td>'+esc(p.data?dataPt(p.data):"—")+'</td><td>'+esc([p.tipo,p.requisicao,p.despacho,p.cheque&&"cheque "+p.cheque].filter(Boolean).join(" · "))+'</td><td>'+esc(p.fornecedor||p.descricao||"")+'</td><td class="num">'+esc(mt(p.valor))+'</td><td>'+esc([p.banco,p.conta].filter(Boolean).join(" "))+'</td><td>'+estadoDoc(p)+'</td></tr>').join(""))
      +tab("Conciliações gravadas",r.conciliacoes.length,r.totais.conciliacoes,["Data banco","Documento","Tipo","Valor","Descritivo do banco","Por"],r.conciliacoes.map(l=>'<tr><td>'+esc(dataPt(isoQualquer(l.Data_Banco)))+'</td><td>'+esc(l.Documento||l.ID_Documento)+'</td><td>'+esc(l.Tipo_Documento)+'</td><td class="num">'+esc(mt(l.Valor))+'</td><td class="conc-wrap">'+esc(String(l.Descritivo_Banco||"").slice(0,70))+'</td><td>'+esc(l.Utilizador||"—")+'</td></tr>').join(""));
    out.hidden=false;
    $("conc-procura-fechar").onclick=()=>{out.hidden=true;};
    out.querySelectorAll("[data-procura-mes]").forEach(b=>b.onclick=()=>{const idBase=b.dataset.procuraMov;abrirMesMapa(b.dataset.procuraMes);setTimeout(()=>{const m=estado.movimentos.find(x=>String(x.idBase)===idBase);if(m)abrirFicha(m.id);},700);});
  }
  $("conc-procurar-ir").addEventListener("click",procurar);
  $("conc-procurar").addEventListener("keydown",e=>{if(e.key==="Enter")procurar();});
  // ---------- Fecho do mês por conta e reconciliação de saldos ----------
  // Fechos: últimas entradas «Fecho_Conciliacao» do registo tbl_log (Fechado / Reaberto), mais as desta sessão.
  function fechosBase(){
    const m=new Map();
    for(const l of [...T("tbl_log"),...sessao.fechos]) if(String(l.Tabela)==="Fecho_Conciliacao") m.set(String(l.Chave),{estado:String(l["Valor Novo"]||""),por:String(l.Utilizador||""),data:isoQualquer(l.Data),motivo:String(l.Motivo||""),resultado:String(l.Resultado||"")});
    return m;
  }
  function periodosFechadosNaConciliacao(){
    const f=fechosBase(), out=new Set(), sel=contaSeleccionada().id||"";
    if(![...f.values()].some(x=>x.estado==="Fechado"))return [];
    for(const m of estado.movimentos){ if(estado.idsPeriodo&&!estado.idsPeriodo.has(m.id))continue; const c=m.idContaCad||m.idConta||sel, per=String(m.data||"").slice(0,7); if(f.get(c+"|"+per)?.estado==="Fechado")out.add(per); }
    return [...out];
  }
  let mesAberto=null;
  function reconciliacaoMes(conta,per){
    const [a,m]=per.split("-").map(Number), fim=new Date(Date.UTC(a,m,0)).toISOString().slice(0,10), ini=per+"-01";
    const num=v=>{const n=typeof v==="number"?v:Number(String(v??"").replace(/\s/g,"").replace(",","."));return Number.isFinite(n)?n:null;};
    const todos=movimentosBase().map((l,i)=>({i,id:String(l.ID_Movimento??""),conta:String(l.ID_Conta??""),data:isoQualquer(l.Data_Movimento),valor:num(l.Valor)||0,saldo:l.Saldo===""||l.Saldo==null?null:num(l.Saldo),descricao:String(l.Descricao??"")})).filter(x=>x.conta===conta&&x.data);
    const conc=new Set(conciliacoesBase().map(l=>String(l.ID_Movimento)));
    const enc=x=>x.valor<0&&!!C.encargoBancario({descricao:x.descricao,valor:x.valor});
    const ate=todos.filter(x=>x.data<=fim);
    let sb=null; for(const x of ate) if(x.saldo!=null&&(!sb||x.data>sb.data||(x.data===sb.data&&x.i>sb.i))) sb=x;
    const pend=ate.filter(x=>!conc.has(x.id));
    const debitos=pend.filter(x=>x.valor<0&&!enc(x)), encargos=pend.filter(enc), creditos=pend.filter(x=>x.valor>0);
    const doMes=todos.filter(x=>x.data>=ini&&x.data<=fim), faltamMes=doMes.filter(x=>!conc.has(x.id)&&!enc(x)), encMes=doMes.filter(x=>!conc.has(x.id)&&enc(x));
    const k=contasActivas().find(c=>String(c.ID_Conta)===conta)||ctx().contas().find(c=>String(c.ID_Conta)===conta);
    let transito=[];
    if(k&&todos.length){ const gravadas=conciliacoesBase(), docConc=new Set(gravadas.map(l=>String(l.Tipo_Documento)+"|"+String(l.ID_Documento))), inicio=todos.reduce((x,y)=>y.data<x?y.data:x,todos[0].data);
      try{transito=documentosDaConta(contaDoCadastro(k),{de:inicio,ate:fim,tol:0,gravadas,docConc}).despesasLivres.filter(p=>p.data&&p.data>=inicio&&p.data<=fim);}catch(e){console.warn("Reconciliação: saídas em trânsito",e);} }
    const sm=T("tbl_SaldosMapa").map(l=>({data:isoQualquer(l.Data),conta:String(l.ID_Conta??""),rem:num(l.Remanescente),linha:Number(l.Linha)||0})).filter(l=>l.conta===conta&&l.data&&l.data<=fim&&l.rem!=null).sort((x,y)=>x.data.localeCompare(y.data)||x.linha-y.linha).pop()||null;
    const soma=xs=>Math.round(xs.reduce((n,x)=>n+Math.abs(Number(x.valor)||0),0)*100)/100;
    const r={conta,per,fim,nome:k?contaTexto(k):conta,saldoBanco:sb?sb.saldo:null,dataSaldoBanco:sb?sb.data:"",transito,debitos,encargos,creditos,
      tTransito:soma(transito),tDebitos:soma(debitos),tEncargos:soma(encargos),tCreditos:soma(creditos),mapa:sm,doMes:doMes.length,faltamMes,encMes};
    r.ajustado=r.saldoBanco==null?null:Math.round((r.saldoBanco-r.tTransito+r.tDebitos+r.tEncargos-r.tCreditos)*100)/100;
    r.diferenca=r.ajustado==null||!sm?null:Math.round((r.ajustado-sm.rem)*100)/100;
    return r;
  }
  function desenharMes(){
    const el=$("conc-mes-painel"); if(!el)return;
    if(!mesAberto){el.hidden=true;return;}
    const {conta,per}=mesAberto, r=reconciliacaoMes(conta,per), fx=fechosBase().get(conta+"|"+per), fechado=fx?.estado==="Fechado";
    const [a,m]=per.split("-").map(Number), nomeMes=nomesMesRH[m-1]+" "+a;
    const completo=r.doMes>0&&!r.faltamMes.length, pode=escrita();
    const estadoTxt=fechado?'<span class="conc-mes-estado fechado">🔒 Fechado por '+esc(fx.por||"—")+(fx.data?" em "+esc(dataPt(fx.data)):"")+'</span>'
      :completo?'<span class="conc-mes-estado ok">✓ Completo — pode ser fechado</span>':'<span class="conc-mes-estado falta">'+r.faltamMes.length+' de '+r.doMes+' movimento(s) por conciliar</span>';
    const lin=(t,v,cls="")=>'<tr class="'+cls+'"><td>'+t+'</td><td class="num">'+(v==null?"—":esc(mt(v)))+'</td></tr>';
    const lista=(t,xs,fmt)=>xs.length?'<details><summary>'+esc(t)+' ('+xs.length+')</summary><table class="pg-tabela"><tbody>'+xs.slice(0,200).map(fmt).join("")+'</tbody></table>'+(xs.length>200?'<p class="note">… e mais '+(xs.length-200)+'.</p>':'')+'</details>':'';
    const movL=x=>'<tr><td>'+esc(dataPt(x.data))+'</td><td>'+esc(x.descricao.slice(0,70))+'</td><td class="num">'+esc(mt(Math.abs(x.valor)))+'</td></tr>';
    const pagL=p=>'<tr><td>'+esc(dataPt(p.data))+'</td><td>'+esc((p.requisicao?p.requisicao+" · ":"")+(p.fornecedor||p.descricao||"").slice(0,60))+'</td><td class="num">'+esc(mt(p.valor))+'</td></tr>';
    const extrato=r.saldoBanco==null?'<p class="note rh-dif">O extracto não tem saldo até '+esc(dataPt(r.fim))+' para esta conta: a reconciliação de saldos precisa do saldo do banco.</p>':'';
    el.innerHTML='<div class="panel-head"><h3>'+esc(nomeMes)+' · <span class="conc-mes-conta">'+esc(r.nome)+'</span></h3><div class="conc-linha">'+estadoTxt
      +(fechado?'<button type="button" class="btn" id="conc-mes-reabrir" '+(pode?"":"disabled")+'>Reabrir mês</button>':'<button type="button" class="btn btn-primary" id="conc-mes-fechar" '+(completo&&pode?"":"disabled")+' title="'+(completo?"Aprovar e bloquear este mês":"Só se fecha um mês com todos os movimentos conciliados (os encargos bancários ficam justificados)")+'">Fechar mês</button>')
      +'<button type="button" class="btn" id="conc-mes-imprimir">Imprimir / PDF</button><button type="button" class="text-btn" id="conc-mes-fechar-painel" aria-label="Fechar painel">✕</button></div></div>'
      +(fx&&!fechado&&fx.estado==="Reaberto"?'<p class="note">Reaberto por '+esc(fx.por||"—")+(fx.data?" em "+esc(dataPt(fx.data)):"")+': '+esc(fx.motivo)+'</p>':'')
      +'<div id="conc-mes-relatorio"><h4>Reconciliação de saldos em '+esc(dataPt(r.fim))+'</h4>'+extrato
      +'<table class="conc-reconc"><tbody>'
      +lin("Saldo do extracto bancário"+(r.dataSaldoBanco?" ("+esc(dataPt(r.dataSaldoBanco))+")":""),r.saldoBanco,"forte")
      +lin("(−) Saídas registadas na Tesouraria ainda não debitadas no banco ("+r.transito.length+")",r.tTransito)
      +lin("(+) Débitos do banco sem registo na Tesouraria ("+r.debitos.length+")",r.tDebitos)
      +lin("(+) Encargos bancários ainda não registados ("+r.encargos.length+")",r.tEncargos)
      +lin("(−) Créditos do banco sem registo na Tesouraria ("+r.creditos.length+")",r.tCreditos)
      +lin("= Saldo reconciliado",r.ajustado,"forte")
      +lin("Saldo no mapa de tesouraria"+(r.mapa?" ("+esc(dataPt(r.mapa.data))+")":" (sem registo)"),r.mapa?r.mapa.rem:null)
      +lin("Diferença por explicar",r.diferenca,"forte"+(r.diferenca&&Math.abs(r.diferenca)>=0.01?" dif":""))
      +'</tbody></table>'
      +lista("Saídas em trânsito (registadas, não debitadas)",r.transito,pagL)+lista("Débitos do banco sem registo",r.debitos,movL)+lista("Encargos bancários",r.encargos,movL)+lista("Créditos do banco sem registo",r.creditos,movL)
      +'<p class="note">Itens pendentes acumulados até ao fim do mês, desde o primeiro extracto desta conta. Saldo da Tesouraria: último «Remanescente» do mapa de saldos (tbl_SaldosMapa) até essa data.</p></div>';
    el.hidden=false;
    $("conc-mes-fechar-painel").onclick=()=>{mesAberto=null;desenharMes();};
    $("conc-mes-imprimir").onclick=()=>imprimirMes(nomeMes,r.nome);
    if($("conc-mes-fechar"))$("conc-mes-fechar").onclick=e=>fecharMes("fechar",r,e.target);
    if($("conc-mes-reabrir"))$("conc-mes-reabrir").onclick=e=>fecharMes("reabrir",r,e.target);
  }
  async function fecharMes(accao,r,b){
    const [a,m]=r.per.split("-").map(Number), nomeMes=nomesMesRH[m-1]+" "+a;
    let motivo="";
    if(accao==="reabrir"){motivo=(window.prompt("Motivo para reabrir "+nomeMes+" (fica registado):","")||"").trim();if(motivo.length<5){progresso("Reabertura cancelada: indique o motivo (pelo menos 5 caracteres).","conc-erro");return;}}
    else if(!confirm("Fechar "+nomeMes+" da conta "+r.nome+"?\n\nDepois de fechado, nenhuma conciliação deste mês pode ser gravada ou desfeita sem reabrir (com motivo)."))return;
    b.disabled=true;
    const resumo="Saldo extracto "+(r.saldoBanco==null?"—":mt(r.saldoBanco))+"; reconciliado "+(r.ajustado==null?"—":mt(r.ajustado))+"; mapa "+(r.mapa?mt(r.mapa.rem):"—")+"; diferença "+(r.diferenca==null?"—":mt(r.diferenca))+"; "+r.encMes.length+" encargo(s) justificados";
    try{
      await ctx().escrever({operacao:"banco.fechar_periodo",id_pedido:crypto.randomUUID(),id_conta:r.conta,periodo:r.per,accao,motivo,justificados:r.encMes.map(x=>x.id),resumo});
      sessao.fechos.push({Tabela:"Fecho_Conciliacao",Chave:r.conta+"|"+r.per,"Valor Novo":accao==="fechar"?"Fechado":"Reaberto",Utilizador:window.TES_UTILIZADOR?.nome()||"",Data:new Date().toISOString().slice(0,10),Motivo:motivo,Resultado:resumo});
      progresso(nomeMes+(accao==="fechar"?" fechado.":" reaberto."),"conc-ok");
    }catch(e){progresso(e.message,"conc-erro");}
    desenharMes(); desenharMapa();
  }
  function imprimirMes(nomeMes,conta){
    const w=window.open("","_blank"); if(!w){progresso("O navegador bloqueou a janela de impressão: permita janelas deste site.","conc-erro");return;}
    const corpo=$("conc-mes-relatorio").cloneNode(true); corpo.querySelectorAll("details").forEach(d=>d.setAttribute("open",""));
    w.document.write('<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><title>Reconciliação '+esc(conta)+' '+esc(nomeMes)+'</title><style>body{font:13px system-ui,sans-serif;margin:24px;color:#0f172a}h1{font-size:18px;margin:0}h4{margin:16px 0 6px}table{border-collapse:collapse;width:100%;margin:6px 0}td{padding:4px 6px;border-bottom:1px solid #e2e8f0}.num{text-align:right;white-space:nowrap}.forte td{font-weight:700}.dif td{color:#b91c1c}summary{font-weight:600;margin-top:8px}.note{color:#475569;font-size:12px}.ass{margin-top:40px;display:flex;gap:60px}.ass div{border-top:1px solid #0f172a;padding-top:4px;width:220px}</style></head><body><h1>Grupo SIR · Reconciliação bancária</h1><p>'+esc(conta)+' · '+esc(nomeMes)+' · emitido em '+esc(dataPt(new Date().toISOString().slice(0,10)))+(window.TES_UTILIZADOR?.nome()?' por '+esc(TES_UTILIZADOR.nome()):'')+'</p>'+corpo.innerHTML+'<div class="ass"><div>Preparado por</div><div>Aprovado por</div></div></body></html>');
    w.document.close(); w.focus(); setTimeout(()=>w.print(),300);
  }
  document.addEventListener("tes:bancos",()=>{if(mesAberto)desenharMes();});
  // ---------- Mapa da conciliação: conta × mês, completo / parcial / por conciliar, com a natureza ----------
  let mapaAno=null;
  const FAM_NOME={despesas:"Despesas e pagamentos",recebimentos:"Recebimentos",salarios:"Salários",fechos:"Fechos TPA / VD",encargos:"Encargos bancários",outros:"Outros"};
  const NATUREZA={despesa:"despesas",pagamento:"pagamentos",recibo:"recibos",salario:"salários",encargo:"encargos bancários",fecho:"fechos TPA/VD",transferencia:"transferências"};
  const MESES_CURTOS=["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
  function desenharMapa(){
    const el=$("conc-estado-mapa"); if(!el)return;
    const movs=movimentosBase(); if(!movs.length){el.innerHTML='<p class="note">'+(ctx().ligado()?"Ainda não há movimentos bancários gravados na base mãe.":"Ligue a Tesouraria para ver o mapa.")+'</p>';$("conc-estado-ano").replaceChildren();return;}
    const mapa=C.mapaConciliacao(movs,conciliacoesBase()), fechos=fechosBase();
    const anos=[...new Set([...mapa.values()].map(x=>Number(x.periodo.slice(0,4))))].sort((a,b)=>b-a);
    const ano=anos.includes(mapaAno)?mapaAno:anos[0];
    $("conc-estado-ano").replaceChildren(...anos.map(a=>{const o=new Option(String(a),String(a));o.selected=a===ano;return o;}));
    const nomes=new Map(contasActivas().map(c=>[String(c.ID_Conta),contaTexto(c)]));
    ctx().contas().forEach(c=>{const id=String(c.ID_Conta??"");if(id&&!nomes.has(id))nomes.set(id,contaTexto(c));});
    const contas=[...new Set([...mapa.values()].filter(x=>x.periodo.startsWith(ano+"-")).map(x=>x.conta))].sort((a,b)=>(nomes.get(a)||a).localeCompare(nomes.get(b)||b));
    const fam=$("conc-estado-nat")?.value||"";
    // Valores da célula conforme a natureza escolhida (os encargos bancários ficam justificados pela natureza)
    const val=x=>fam?x.familias[fam]:{total:x.total,conciliados:x.conciliados};
    const linhasFam=x=>Object.entries(x.familias).filter(([,f])=>f.total).map(([k,f])=>FAM_NOME[k]+": "+(k==="encargos"?f.total+" justificado(s)":f.conciliados+" de "+f.total+(f.conciliados>=f.total?" ✓":""))).join("\n");
    const nat=x=>Object.entries(x.porTipo).sort((a,b)=>b[1]-a[1]).map(([t,n])=>n+" "+(NATUREZA[t]||t)).join(", ");
    let tot=0,feitos=0;
    const linhas=contas.map(conta=>{let falta=0;
      const cels=MESES_CURTOS.map((_,i)=>{const per=ano+"-"+String(i+1).padStart(2,"0"),x=mapa.get(conta+"|"+per),v=x&&val(x);if(!x||!v.total)return '<td class="rh-est vazio">—</td>';
        tot+=v.total;feitos+=v.conciliados;const f=fam==="encargos"?0:v.total-v.conciliados;falta+=f;
        const tit=(nomes.get(conta)||conta||"Sem conta")+" · "+MESES_CURTOS[i]+" "+ano+"\n"+linhasFam(x)+(f?"\nPor conciliar: "+x.porConciliarDebitos+" débito(s), "+x.porConciliarCreditos+" crédito(s)":"");
        const estado=f===0?"completo":v.conciliados>0?"parcial":"por conciliar", fx=fechos.get(conta+"|"+per), fech=fx?.estado==="Fechado";
        const txt=fech?"🔒":estado==="completo"?(fam==="encargos"?String(v.total):"✓"):f+"";
        const tit2=tit+(fech?"\nFechado por "+(fx.por||"—")+(fx.data?" em "+dataPt(fx.data):""):fx?.estado==="Reaberto"?"\nReaberto por "+(fx.por||"—")+": "+fx.motivo:"");
        return '<td class="rh-est '+(fech?"ok fechado":estado==="completo"?"ok":estado==="parcial"?"parcial":"falta")+'"><button type="button" data-mapa="'+esc(conta)+'|'+per+'" title="'+esc(tit2)+'">'+txt+'</button></td>';}).join("");
      return '<tr><th title="'+esc(nomes.get(conta)||conta)+'">'+esc((nomes.get(conta)||conta||"Sem conta").slice(0,38))+'</th>'+cels+'<td class="num conc-mapa-falta">'+(falta?falta:"✓")+'</td></tr>';}).join("");
    const pct=tot?Math.floor(feitos*1000/tot)/10:0, encAno=[...mapa.values()].filter(x=>x.periodo.startsWith(ano+"-")).reduce((n,x)=>n+x.encargos,0);
    el.innerHTML='<p class="note"><strong>'+ano+(fam?' · '+FAM_NOME[fam]:'')+':</strong> '+(fam==="encargos"?tot.toLocaleString("pt-PT")+' encargos bancários, justificados pela natureza (não entram no «por conciliar»).':tot.toLocaleString("pt-PT")+' movimentos, '+feitos.toLocaleString("pt-PT")+' conciliados ('+pct.toLocaleString("pt-PT")+'%), '+(tot-feitos).toLocaleString("pt-PT")+' por conciliar'+(fam?'':' · '+encAno.toLocaleString("pt-PT")+' encargos bancários à parte')+'.')+'</p>'
      +'<div class="rh-est-wrap"><table class="rh-est-tab conc-mapa-tab"><thead><tr><th>Conta</th>'+MESES_CURTOS.map(m=>'<th>'+m+'</th>').join("")+'<th>Por conciliar</th></tr></thead><tbody>'+linhas+'</tbody></table></div>'
      +'<p class="note"><span class="rh-est-leg ok">✓</span> completo · <span class="rh-est-leg ok">🔒</span> fechado · <span class="rh-est-leg parcial">N</span> parcial, faltam N movimentos · <span class="rh-est-leg falta">N</span> nada conciliado (N movimentos) · — sem extracto. Os encargos bancários ficam à parte, justificados pela natureza. Use «Natureza» para ver só despesas, recebimentos, salários, fechos TPA/VD ou encargos; passe o rato para o detalhe e clique para conciliar essa conta e mês.</p>';
    el.querySelectorAll("[data-mapa]").forEach(b=>b.addEventListener("click",()=>abrirMesMapa(b.dataset.mapa)));
  }
  // Clique no mapa: escolhe a conta e o mês, carrega da base mãe os movimentos por conciliar, concilia logo e abre o
  // separador da natureza escolhida (por omissão «Banco sem correspondência»), para trabalhar só no que falta.
  function abrirMesMapa(chave){
    const [conta,per]=chave.split("|"),[a,m]=per.split("-").map(Number),fim=new Date(Date.UTC(a,m,0)).toISOString().slice(0,10);
    const nomeMes=MESES_CURTOS[m-1]+" "+a, sel=$("conc-conta");
    mesAberto={conta,per}; desenharMes();
    if([...sel.options].some(o=>o.value===conta)){sel.value=conta;sel.dispatchEvent(new Event("change"));}
    if(!periodoConc.intervalo)modoIntervalo(true);
    $("conc-da-base").click(); // movimentos por conciliar desta conta (síncrono)
    $("conc-de").value=per+"-01"; $("conc-ate").value=fim;
    if(!estado.movimentos.length){$("conc-conta").closest(".panel")?.scrollIntoView({block:"start",behavior:"smooth"});return;}
    const b=$("conc-executar"); b.disabled=true; b.textContent="A conciliar…";
    $("conc-fonte-pag").textContent="A conciliar "+nomeMes+"…";
    setTimeout(()=>{
      try{executar();}finally{b.disabled=false;}
      if(!estado.resultado)return;
      const fam=$("conc-estado-nat")?.value||"";
      const tab=fam==="salarios"?"salarios":fam==="fechos"?"fechos":fam==="encargos"?"encargos":"banco";
      const bt=document.querySelector('[data-conc-tab="'+tab+'"]'); if(bt)bt.click(); else {estado.tab=tab;desenharResultado();}
      const n=(estado.resultado.bancoSemPar||[]).length;
      if(fechosBase().get(conta+"|"+per)?.estado==="Fechado"){$("conc-gravar").disabled=true;$("conc-fonte-pag").textContent=nomeMes+" está fechado: só consulta. Para alterar, reabra o mês (com motivo) no painel acima.";$("conc-mes-painel").scrollIntoView({block:"start",behavior:"smooth"});return;}
      $("conc-fonte-pag").textContent=nomeMes+": conciliação calculada. "+n+" movimento(s) do banco sem correspondência neste mês. Reveja as sugestões e grave.";
      $("conc-passo3").scrollIntoView({block:"start",behavior:"smooth"});
    },25);
  }
  $("conc-estado-ano")?.addEventListener("change",e=>{mapaAno=Number(e.target.value);desenharMapa();});
  $("conc-estado-nat")?.addEventListener("change",()=>desenharMapa());
  document.addEventListener("tes:bancos",()=>desenharMapa());
  function desenharBase() {
    const painel = $("conc-base");
    if (!estado.leitura || estado.origem === "base" || !estado.movimentos.length) { painel.hidden = true; return; }
    painel.hidden = false;
    const lf = estado.leitura.contaFicheiro || {}, c = contaSeleccionada();
    $("conc-banco-wrap").hidden = !!c.banco;
    if (!c.banco && !$("conc-banco").value && lf.banco) $("conc-banco").value = lf.banco;
    const erroIds = calcularIds(), k = contaParaIds(), info = [];
    const datas = estado.movimentos.map((m) => m.data).filter(Boolean).sort();
    estado.nomePadronizado = C.nomePadronizado({banco: k.banco, conta: k.conta, de: datas[0], ate: datas[datas.length - 1], extensao: estado.leitura.extensao});
    let bloqueio = "";
    const caixa = $("conc-confirmar-conta-wrap");
    caixa.hidden = true;
    if (lf.conta) {
      const directo = k.conta && C.mesmaConta(lf.conta, k.conta), confere = k.conta && contaConfere(lf, k);
      info.push("Conta indicada no ficheiro: <b>" + esc(lf.conta) + "</b>" + (lf.nib ? " · NIB " + esc(lf.nib) : "") +
        (directo ? ' <span class="tag conc-tag-ok">confere com a conta seleccionada</span>'
          : confere ? ' <span class="tag conc-tag-ok">associada a esta conta (confirmado antes)</span>' : ""));
      if (!k.conta) bloqueio = "Seleccione a conta bancária (o ficheiro indica a conta " + lf.conta + ").";
      else if (!confere) {
        // Numeração diferente (ex.: o banco mudou de sistema): o utilizador confirma em vez de ser obrigado a mudar
        caixa.hidden = false;
        $("conc-confirmar-conta-texto").textContent = "O extracto indica a conta " + lf.conta + " e está seleccionada a conta " + k.conta +
          (contaSeleccionada().texto ? " (" + contaSeleccionada().texto + ")" : "") + ". Confirmo que este extracto é desta conta (o banco mudou a numeração).";
        if (!$("conc-confirmar-conta").checked) bloqueio = "O nº da conta no extracto (" + lf.conta + ") é diferente do cadastro (" + k.conta + "). Confirme a conta para gravar, ou escolha outra.";
        else info.push('<span class="tag waiting">Conta confirmada manualmente</span> Os movimentos ficam registados na conta do cadastro (' + esc(k.conta) + ").");
      }
    } else if (!k.conta) bloqueio = "Seleccione a conta bancária: o ficheiro não indica o número da conta.";
    if (!bloqueio && erroIds) bloqueio = erroIds;
    info.push("Nome padronizado: <b>" + esc(estado.nomePadronizado) + "</b> <span class=\"note\">(original: " + esc(estado.leitura.nome) + ")</span>");
    const ja = extratosBase().find((e) => String(e.ID_Extrato ?? "").toLowerCase() === estado.leitura.hash);
    if (ja) {
      info.push("Este ficheiro já foi importado: <b>" + esc(ja.Nome_Padronizado) + "</b> · " + esc(ja.Estado) + (ja.Novos !== undefined && ja.Novos !== "" ? " · " + esc(ja.Novos) + " movimento(s) novos" : ""));
      if (estadosFinais.includes(String(ja.Estado)) && !bloqueio) bloqueio = "Este ficheiro já está na base mãe: não é gravado outra vez.";
    }
    if (!erroIds) {
      const s = idsBase(), existentes = estado.movimentos.filter((m) => s.has(m.idBase)).length;
      info.push("<b>" + (estado.movimentos.length - existentes) + "</b> movimento(s) novo(s) · <b>" + existentes + "</b> já na base mãe (não são gravados outra vez)" +
        (consultaTemBase() || sessao.movimentos.length ? "" : ' <span class="note">— a consulta não devolveu a base de movimentos; o Power Automate volta a verificar ao gravar.</span>'));
    }
    $("conc-forcar-wrap").hidden = !!estado.saldosOk;
    if (!bloqueio && !estado.saldosOk && !$("conc-forcar").checked) bloqueio = "Os saldos não conferem: reveja as linhas ou marque «Gravar mesmo com avisos de saldo».";
    if (!bloqueio && !escrita()) bloqueio = "Para gravar, ligue a base de dados e indique o endpoint de escrita do Power Automate (V9) em «Conectar base de dados».";
    $("conc-base-info").innerHTML = info.map((t) => "<div>" + t + "</div>").join("");
    const b = $("conc-gravar-extrato");
    b.disabled = !!bloqueio || estado.aGravar; b.title = bloqueio;
    if (estado.msgBase) baseEstado(estado.msgBase.t, estado.msgBase.tipo);
    else if (!estado.aGravar) baseEstado(bloqueio, bloqueio ? "conc-erro" : "");
  }
  ["input", "change"].forEach((ev) => $("conc-banco").addEventListener(ev, () => { desenharBase(); invalidar(); }));
  $("conc-forcar").addEventListener("change", desenharBase);
  $("conc-confirmar-conta").addEventListener("change", desenharBase);
  try { $("conc-enviar-ficheiro").checked = localStorage.getItem(ENVIAR_KEY) === "1"; } catch {}
  $("conc-enviar-ficheiro").addEventListener("change", (e) => { try { localStorage.setItem(ENVIAR_KEY, e.target.checked ? "1" : "0"); } catch {} });
  const paraBase64 = (f) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => erro(r.error); r.readAsDataURL(f); });

  async function gravarExtrato() {
    desenharBase();
    if ($("conc-gravar-extrato").disabled) return;
    const k = contaParaIds(), agora = new Date().toISOString(), hash = estado.leitura.hash;
    const ids = estado.movimentos.map((m) => m.idBase);
    const todas = C.movimentosParaBase(estado.movimentos, ids, {idConta: k.idConta, banco: k.banco, conta: k.conta, idExtrato: hash, dataImportacao: agora});
    const conhecidos = idsBase(), enviar = todas.filter((l) => !conhecidos.has(l.ID_Movimento));
    const datas = todas.map((l) => l.Data_Movimento).sort();
    const v = C.validar(estado.movimentos, {saldoInicial: estado.saldoInicial, saldoFinal: estado.saldoFinal});
    const extrato = {ID_Extrato: hash, Nome_Original: estado.leitura.nome, Nome_Padronizado: estado.nomePadronizado, Banco: k.banco, ID_Conta: k.idConta,
      Conta: k.conta.replace(/\D/g, ""), Formato: estado.leitura.metodo, De: datas[0], Ate: datas[datas.length - 1], Movimentos_Ficheiro: todas.length,
      Saldo_Inicial: v.saldoInicial ?? "", Saldo_Final: v.saldoFinal ?? "", Utilizador: ""};
    const lotes = [];
    for (let i = 0; i < enviar.length; i += LOTE_MOV) lotes.push(enviar.slice(i, i + LOTE_MOV));
    if (!lotes.length) lotes.push([]);
    let ficheiro = null;
    if ($("conc-enviar-ficheiro").checked && estado.ficheiro) {
      if (estado.ficheiro.size > MAX_ENVIO) { estado.msgBase = {t: "O ficheiro tem mais de 10 MB: não é enviado para o SharePoint. Desmarque a opção ou guarde-o manualmente com o nome padronizado.", tipo: "conc-erro"}; desenharBase(); return; }
      ficheiro = {nome: estado.nomePadronizado, pasta: "02_Importacoes/Bancos/" + estado.nomePadronizado.split("_")[0], conteudo_base64: await paraBase64(estado.ficheiro)};
    }
    estado.aGravar = true; estado.msgBase = null; desenharBase();
    let novos = 0, duplicados = 0, ultimo = null;
    try {
      for (let i = 0; i < lotes.length; i++) {
        const final = i === lotes.length - 1;
        baseEstado("A gravar no Power Automate… lote " + (i + 1) + " de " + lotes.length + " (" + lotes[i].length + " movimentos).", "conc-a-ler");
        ultimo = await ctx().escrever({operacao: "banco.importar_extrato", id_pedido: crypto.randomUUID(), final, extrato, movimentos: lotes[i], ...(final && ficheiro ? {ficheiro} : {})});
        novos += Number(ultimo.novos) || 0; duplicados += Number(ultimo.duplicados) || 0;
        sessao.movimentos.push(...lotes[i]);
      }
      duplicados += todas.length - enviar.length;
      if ($("conc-confirmar-conta").checked && !$("conc-confirmar-conta-wrap").hidden) guardarAlias(estado.leitura.contaFicheiro, k.idConta, k.conta);
      if (ultimo?.nome_padronizado) { extrato.Nome_Padronizado = ultimo.nome_padronizado; estado.nomePadronizado = ultimo.nome_padronizado; }
      sessao.extratos.push({...extrato, Novos: novos, Ja_Existentes: duplicados, Estado: ultimo?.estado || (novos ? "Completo" : "Sem movimentos novos"), Data_Importacao: agora});
      estado.msgBase = {t: "Gravado na base mãe: " + novos + " movimento(s) novo(s), " + duplicados + " já existiam (ignorados). Extracto registado como «" + estado.nomePadronizado + "»" + (ficheiro ? "; o fluxo guarda o ficheiro original no SharePoint com este nome." : "."), tipo: "conc-ok"};
      avisarBancos();
    } catch (e) {
      const ja = /EXTRATO_JA_IMPORTADO/.test(e.message);
      estado.msgBase = {t: (ja ? "Este ficheiro já tinha sido importado: nada foi gravado. " : "") + e.message + (novos ? " (Lotes anteriores gravados: " + novos + " movimento(s); repetir é seguro, não duplica.)" : ""), tipo: "conc-erro"};
    } finally { estado.aGravar = false; desenharBase(); invalidar(); }
  }
  $("conc-gravar-extrato").addEventListener("click", gravarExtrato);
  $("conc-descarregar").addEventListener("click", () => {
    if (!estado.ficheiro) return;
    const url = URL.createObjectURL(estado.ficheiro), a = document.createElement("a");
    a.href = url; a.download = estado.nomePadronizado || estado.ficheiro.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // ---------- Conciliar a partir da base mãe (sem voltar a ler o ficheiro) ----------
  $("conc-da-base").addEventListener("click", () => {
    const c = contaSeleccionada(), todas = !c.id && !c.numero;
    const conc = new Set(conciliacoesBase().map((l) => String(l.ID_Movimento)));
    // Uma conta: pelo ID_Conta (ou pelo nº, nos movimentos antigos sem ID). Todas as contas: todos os movimentos por conciliar.
    const movs = C.movimentosDaBase(movimentosBase(), {conta: c.id ? "" : c.numero, excluir: conc})
      .filter((m) => todas || !c.id || (m.idConta ? m.idConta === c.id : C.mesmaConta(m.conta, c.numero)));
    const nome = todas ? "de todas as contas" : "da conta " + (c.designacao || c.numero);
    if (!movs.length) {
      progresso(movimentosBase().length ? "Não há movimentos por conciliar " + nome + " na base mãe." : "A consulta do Power Automate não devolveu a tabela tbl_MovimentosBancarios ou ainda não foram gravados extractos. Indique o endpoint do TES_BASE_MAE em «Conectar base de dados» (docs/BANCOS_EXTRATOS.md, secção 3).", "conc-erro");
      return;
    }
    reiniciar(false);
    estado.origem = "base"; estado.todasContas = todas; estado.leitura = {metodo: "base mãe", nome: "base mãe", origem: "base"};
    for (const m of movs) { const k = contaDoMovimento(m); m.idContaCad = k?.ID_Conta ? String(k.ID_Conta) : ""; m.contaTexto = k ? String(k.Designacao_Conta || k.ID_Conta) : (m.banco + " " + m.conta).trim() || "sem conta"; }
    aplicarResultado({movimentos: movs, saldoInicial: null, saldoFinal: null, avisos: []});
    const nContas = new Set(movs.map((m) => m.idContaCad || "?" + m.conta)).size;
    progresso(movs.length + " movimento(s) por conciliar " + nome + (todas ? " (" + nContas + " conta(s))" : "") + " carregados da base mãe." +
      (todas ? " Cada conta é conciliada só com os seus pagamentos e recibos." : ""), "conc-ok");
  });
  $("conc-mov-body").addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-id]"); if (!tr) return;
    const m = estado.movimentos.find((x) => x.id === tr.dataset.id); if (!m) return;
    const campo = e.target.dataset.campo, v = e.target.value;
    if (campo === "debito" || campo === "credito") {
      const n = C.numero(v);
      if (v.trim() && !Number.isFinite(n)) { e.target.classList.add("conc-invalido"); return; }
      e.target.classList.remove("conc-invalido");
      if (Number.isFinite(n) && n !== 0) m.valor = campo === "debito" ? -Math.abs(n) : Math.abs(n);
    } else m[campo] = campo === "data" ? v : v.trim();
    desenharMovimentos(); invalidar();
  });
  $("conc-mov-body").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-accao]"); if (!b) return;
    const id = b.closest("tr").dataset.id, i = estado.movimentos.findIndex((x) => x.id === id);
    if (i < 0) return;
    if (b.dataset.accao === "sinal") estado.movimentos[i].valor = -estado.movimentos[i].valor;
    else estado.movimentos.splice(i, 1);
    desenharMovimentos(); invalidar();
  });

  // ---------- Mapeamento manual de colunas ----------
  const NOMES = {data: "Data do movimento", dataValor: "Data-valor", descricao: "Descritivo", referencia: "Referência", debito: "Débito", credito: "Crédito", montante: "Montante (com sinal)", saldo: "Saldo"};
  const mapas = () => { try { return JSON.parse(localStorage.getItem(MAPAS_KEY) || "{}") || {}; } catch { return {}; } };
  const chaveConta = () => { const c = contaSeleccionada(); return c.id || c.numero || "geral"; };
  function abrirMapa() {
    const matriz = estado.leitura?.matriz;
    if (!matriz || !matriz.length) { progresso("Este ficheiro não tem colunas para indicar (texto lido de PDF/OCR). Corrija as linhas directamente na tabela.", "conc-erro"); return; }
    const linhaCab = estado.leitura.resultado.linhaCabecalho >= 0 ? estado.leitura.resultado.linhaCabecalho : Math.max(0, matriz.findIndex((l) => l.filter((x) => String(x).trim()).length >= 3));
    const cab = matriz[linhaCab] || [];
    const largura = Math.max(...matriz.slice(0, 60).map((l) => l.length));
    const opcoes = ['<option value="">—</option>', ...Array.from({length: largura}, (_, j) => '<option value="' + j + '">' + esc("Coluna " + String.fromCharCode(65 + (j % 26)) + (j >= 26 ? Math.floor(j / 26) : "") + (String(cab[j] ?? "").trim() ? " — " + String(cab[j]).trim().slice(0, 30) : "")) + "</option>")].join("");
    const actual = estado.leitura.resultado.mapa || mapas()[chaveConta()]?.mapa || {};
    $("conc-mapa-campos").innerHTML = '<label>Linha do cabeçalho<input type="number" min="1" id="conc-mapa-linha" value="' + (linhaCab + 1) + '"></label>' +
      Object.keys(NOMES).map((c) => '<label>' + NOMES[c] + '<select data-campo-mapa="' + c + '">' + opcoes + "</select></label>").join("");
    for (const [c, j] of Object.entries(actual)) { const s = document.querySelector('[data-campo-mapa="' + c + '"]'); if (s && j != null) s.value = String(j); }
    $("conc-mapa").hidden = false;
  }
  $("conc-mapear").addEventListener("click", abrirMapa);
  $("conc-mapa-fechar").addEventListener("click", () => { $("conc-mapa").hidden = true; });
  $("conc-mapa-aplicar").addEventListener("click", () => {
    const mapa = {};
    document.querySelectorAll("[data-campo-mapa]").forEach((s) => { if (s.value !== "") mapa[s.dataset.campoMapa] = Number(s.value); });
    if (mapa.data == null || (mapa.debito == null && mapa.credito == null && mapa.montante == null)) { progresso("Indique pelo menos a Data e o Débito/Crédito ou o Montante.", "conc-erro"); return; }
    const linhaCabecalho = Math.max(0, Number($("conc-mapa-linha").value || 1) - 1);
    const r = C.matrizParaMovimentos(estado.leitura.matriz, {mapa, linhaCabecalho});
    estado.leitura.resultado = r;
    aplicarResultado(r);
    try { const todos = mapas(); todos[chaveConta()] = {mapa, linhaCabecalho}; localStorage.setItem(MAPAS_KEY, JSON.stringify(todos)); } catch {}
    $("conc-mapa").hidden = true;
    progresso(r.movimentos.length + " movimento(s) com as colunas indicadas. Colunas memorizadas para esta conta.", r.movimentos.length ? "conc-ok" : "conc-erro");
  });

  // ---------- Conciliação ----------
  function invalidar() {
    if (estado.resultado) { estado.desactualizado = true; $("conc-executar").textContent = "Conciliar novamente"; desenharResultado(); }
  }
  // Pagamentos (tblPagamentos ou despachos) e recibos por ligar de uma conta (ou de todas, com conta vazia) no período.
  function documentosDaConta(conta, {de, ate, tol, gravadas, docConc}) {
    const filtro = {idConta: conta.id, conta: conta.numero, banco: conta.banco, designacao: conta.designacao, contaPartilhada: conta.partilhada.length > 0,
      de, ate, toleranciaDias: tol};
    const tblPag = T("tblPagamentos");
    const despesas = tblPag.length ? C.pagamentosDaTabela(tblPag, ctx().registos(), filtro) : C.pagamentosParaConciliar(ctx().registos(), filtro);
    // Entradas do extracto ↔ recibos: os da Tesouraria (tbl_recebimentos: Tipo Doc Recibo · Ano Recibo · Nr Recibo, data de
    // recebimento e conta) e os do PRIMAVERA (tbl_Recibos) que a Tesouraria não tem. O mesmo recibo nunca entra duas vezes
    // (chave Empresa · RC/RE · Ano · Nº) e os já ligados a um crédito ficam de fora, venham de que fonte vierem.
    const BD = window.TES_BASE_DADOS, BASE = window.TES_BASE;
    let recibos = [], avisos = [];
    if (BASE) {
      const d = BD ? BD.dados() : {recibos: T("tbl_Recibos"), ligacoes: T("tbl_RecebimentosBanco")};
      const ligados = [...d.ligacoes.map((l) => l.ID_Recibo), ...gravadas.filter((l) => String(l.Tipo_Documento) === "recibo").map((l) => l.ID_Documento)];
      const rr = BASE.recibosConciliacao({recibos: d.recibos, recebimentos: T("tbl_recebimentos"), de, ate, toleranciaDias: Math.max(tol, 60), ligados, // recibo emitido noutro mês ainda pode justificar um crédito deste
        conta: conta.id ? {idConta: conta.id, designacao: conta.designacao, numero: conta.numero} : null});
      recibos = rr.recibos; avisos = rr.avisos;
    }
    // Já conciliado: o pagamento (pagamento|ID_Pagamento) ou, de gravações antigas, a despesa (despesa|ID_Despesa)
    const despesasLivres = despesas.filter((p) => !(p.idDocumento && docConc.has(p.tipo + "|" + p.idDocumento)) && !(p.idDespesa && docConc.has("despesa|" + p.idDespesa)));
    const recibosLivres = recibos.filter((p) => !docConc.has("recibo|" + p.idRecibo));
    return {despesasLivres, recibosLivres, jaConciliados: despesas.length - despesasLivres.length + recibos.length - recibosLivres.length, avisos};
  }
  // «Tesouraria sem correspondência» mostra só o que é do período: saídas pela Data de Saída dentro do período (sem a
  // tolerância usada para emparelhar) e recibos só quando há no extracto do período um crédito livre com o mesmo valor,
  // mesmo que o recibo tenha sido emitido noutro mês. Os restantes continuam disponíveis na associação manual.
  function tesourariaVisivel(res){
    if(!res)return [];
    const {de="",ate=""}=estado.periodoCalc||{}, M=porMov(), P=new Map(estado.pagamentos.map(p=>[p.id,p]));
    const cent=v=>Math.round(Math.abs(Number(v)||0)*100);
    const creditos=new Set((res.bancoSemPar||[]).map(id=>M.get(id)).filter(m=>m&&Number(m.valor)>0).map(m=>cent(m.valor)));
    return (res.tesourariaSemPar||[]).filter(id=>{const p=P.get(id);if(!p)return false;
      if(p.tipo==="recibo")return creditos.has(cent(p.valor));
      return !p.data||((!de||p.data>=de)&&(!ate||p.data<=ate));});
  }
  function executar() {
    try { executarCalculo(); } catch (e) {
      estado.resultado = null; estado.desactualizado = true;
      desenharResultado();
      $("conc-fonte-pag").textContent = "Erro ao conciliar: " + (e?.message || String(e));
      $("conc-executar").textContent = "Tentar novamente";
      $("conc-gravar").disabled = true;
      console.error("Conciliação bancária", e);
    }
  }
  function executarCalculo() {
    criterioSugestao="";seleccaoSugestoes.clear();
    limparRH();
    const conta = contaSeleccionada(), tol = Math.max(0, Math.min(30, Number($("conc-tol").value) || 0));
    const de = $("conc-de").value, ate = $("conc-ate").value, usaTabela = T("tblPagamentos").length > 0;
    estado.periodoCalc = {de, ate};
    if (de && ate && de > ate) throw new Error("A data inicial não pode ser posterior à final.");
    const movimentosPeriodo = estado.movimentos.filter(m => (!de || m.data >= de) && (!ate || m.data <= ate));
    estado.idsPeriodo = new Set(movimentosPeriodo.map(m => m.id));
    if (typeof C.separarPendentes !== "function") throw new Error("Versões diferentes do sistema em cache. Recarregue a página com Ctrl+F5.");
    // Já conciliados na base mãe: o movimento e os documentos ficam de fora (cada um só é conciliado uma vez)
    const gravadas = conciliacoesBase(), movConc = new Set(gravadas.map((l) => String(l.ID_Movimento)));
    const docConc = new Set(gravadas.map((l) => String(l.Tipo_Documento) + "|" + String(l.ID_Documento)));
    estado.gravados = movimentosPeriodo.filter((m) => m.idBase && movConc.has(m.idBase)).map((m) => m.id);
    // Uma conta: um só grupo. Todas as contas (movimentos da base mãe): um grupo por conta, cada um só com os seus
    // pagamentos e recibos. Um documento sem conta conhecida pode servir a várias contas: só é usado uma vez.
    const grupos = [];
    if (estado.todasContas) {
      const porConta = new Map();
      for (const m of movimentosPeriodo) { const k = m.idContaCad || ""; if (!porConta.has(k)) porConta.set(k, []); porConta.get(k).push(m); }
      for (const [id, movs] of porConta) {
        const c = contasActivas().find((x) => String(x.ID_Conta) === id);
        grupos.push({conta: c ? contaDoCadastro(c) : null, movs});
      }
    } else grupos.push({conta, movs: movimentosPeriodo});
    // vistos: documentos já ligados numa conta (não voltam a ser candidatos); naLista: documentos já listados.
    // docGrupos: contas em que cada documento foi candidato (a associação manual só oferece os da conta do movimento).
    const todosDocs = [], vistos = new Set(), naLista = new Set(), semConta = [], docGrupos = new Map();
    let jaConciliados = 0;
    estado.avisosRecibos = [];
    const pares = [], bancoSemPar = [], tesourariaSemPar = [];
    // Decisões manuais mantêm-se: confirmados saem do cálculo; rejeitados não voltam a ser sugeridos.
    const confirmadosAntes = estado.confirmados.filter(p => (p.movs || [p.mov]).every(id => estado.idsPeriodo.has(id)));
    const fixosM = new Set([...confirmadosAntes.flatMap((p) => p.movs || [p.mov]), ...estado.gravados]), fixosP = new Set(confirmadosAntes.flatMap((p) => p.pags));
    for (const g of grupos) {
      if (!g.conta) { semConta.push(...g.movs); bancoSemPar.push(...g.movs.filter((m) => !fixosM.has(m.id)).map((m) => m.id)); continue; }
      const docs = documentosDaConta(g.conta, {de, ate, tol, gravadas, docConc});
      jaConciliados += docs.jaConciliados;
      for (const a of docs.avisos) if (!estado.avisosRecibos.includes(a)) estado.avisosRecibos.push(a);
      const cadastro = contasActivas().find(c => String(c.ID_Conta) === g.conta.id);
      const norm = v => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toUpperCase();
      const empresa = norm(cadastro?.Empresa || cadastro?.Nome_Empresa);
      const vendas = T("tbl_Faturas").filter(v => /^VDS?$/i.test(String(v.Tipo_Documento)) && !/anulad|cancel|estornad/i.test(String(v.Estado)) && v.ID_Documento && !docConc.has("vd|" + v.ID_Documento) && (!empresa || norm(v.Empresa) === empresa))
        .map(v => ({id:"VD:"+v.ID_Documento,idDocumento:String(v.ID_Documento),tipo:"vd",valor:C.numero(v.Total),data:C.data(v.Data),requisicao:String(v.Documento),fornecedor:String(v.Cliente || ""),empresa:String(v.Empresa || ""),estado:"VD",conta:g.conta.numero}))
        .filter(v => v.valor > 0 && v.data && (!de || v.data >= de) && (!ate || v.data <= ate));
      const livresG = [...docs.despesasLivres, ...docs.recibosLivres, ...vendas].filter((p) => !vistos.has(p.id));
      for (const p of livresG) {
        if (!naLista.has(p.id)) { naLista.add(p.id); todosDocs.push(p); }
        if (!docGrupos.has(p.id)) docGrupos.set(p.id, new Set());
        docGrupos.get(p.id).add(g.conta.id);
      }
      const movLivres = g.movs.filter((m) => !fixosM.has(m.id)), pagLivres = livresG.filter((p) => !fixosP.has(p.id));
      const r1 = C.conciliar(movLivres, pagLivres.filter((p) => p.tipo !== "recibo" && p.tipo !== "vd"), {toleranciaDias: tol});
      const r2 = C.conciliar(movLivres.filter(m => !C.fechoTPA(m)), pagLivres.filter((p) => p.tipo === "recibo"), {toleranciaDias: tol, sentido: "credito"});
      const ps = [...r1.pares, ...r2.pares], comPar = new Set(ps.map((p) => p.mov)), pagComPar = new Set(ps.flatMap((p) => p.pags));
      pares.push(...ps);
      bancoSemPar.push(...movLivres.filter((m) => !comPar.has(m.id)).map((m) => m.id));
      tesourariaSemPar.push(...pagLivres.filter((p) => !pagComPar.has(p.id)).map((p) => p.id));
      // Um documento sem conta, já ligado nesta conta, não volta a ser candidato nas seguintes
      for (const id of pagComPar) vistos.add(id);
    }
    // Pagamentos sem par que acabaram ligados noutra conta saem da lista «sem par»
    const ligadosEmAlgum = new Set(pares.flatMap((p) => p.pags));
    estado.pagamentos = todosDocs; estado.docGrupos = docGrupos;
    estado.docsJaConciliados = jaConciliados;
    const idsMov = estado.idsPeriodo, idsPag = new Set(estado.pagamentos.map((p) => p.id));
    estado.confirmados = confirmadosAntes.filter((p) => (p.movs || [p.mov]).every(id => idsMov.has(id)) && p.pags.every((id) => idsPag.has(id)));
    const aceites = pares.filter((p) => !p.pags.some((id) => estado.rejeitados.has(p.mov + "|" + id)));
    const recusados = pares.filter((p) => !aceites.includes(p));
    estado.resultado = {
      pares: [...estado.confirmados, ...aceites],
      bancoSemPar: [...bancoSemPar, ...recusados.map((p) => p.mov)],
      tesourariaSemPar: [...new Set([...tesourariaSemPar.filter((id) => !ligadosEmAlgum.has(id)), ...recusados.flatMap((p) => p.pags)])],
    };
    // Encargos bancários (comissões, imposto de selo, IRPC, juros) sem correspondência: não conciliáveis, agrupados à parte.
    // «Não é encargo» devolve o movimento à lista «Banco sem correspondência» e a decisão mantém-se ao conciliar de novo.
    const Mx = porMov();
    Object.assign(estado.resultado, C.separarPendentes(estado.movimentos, estado.resultado.bancoSemPar, estado.naoEncargos));
    estado.fechoCandidatos = C.candidatosFechos(estado.resultado.fechos.map(id => Mx.get(id)).filter(Boolean), todosDocs.filter(p => p.tipo === "vd" && estado.resultado.tesourariaSemPar.includes(p.id)), {toleranciaDias:tol}).filter(p => !estado.todasContas || p.movs.every(id => docGrupos.get(p.pags[0])?.has(Mx.get(id)?.idContaCad)));
    estado.desactualizado = false;
    $("conc-executar").textContent = "Conciliar";
    const nDesp = todosDocs.filter(p => p.tipo !== "recibo" && p.tipo !== "vd").length, nRec = todosDocs.filter(p=>p.tipo==="recibo").length, nVD = todosDocs.filter(p=>p.tipo==="vd").length;
    $("conc-fonte-pag").textContent = (usaTabela ? "Fonte: tblPagamentos. " : "Fonte: despachos (a consulta não devolveu tblPagamentos). ") + nDesp + " pagamento(s) da Tesouraria e " + nRec + " recibo(s) e " + nVD + " VD por ligar no período · " + movimentosPeriodo.length + " movimento(s) analisado(s)" +
      (estado.todasContas ? " · todas as contas (" + grupos.filter((g) => g.conta).length + ", cada uma com os seus documentos)" : conta.texto ? " · " + conta.texto : conta.numero ? " · conta " + conta.numero : " · todas as contas") + "." +
      (semConta.length ? " " + semConta.length + " movimento(s) sem conta no cadastro ficaram por conciliar (indique o ID_Conta do extracto)." : "") +
      (estado.gravados.length || estado.docsJaConciliados ? " Já conciliados na base mãe: " + estado.gravados.length + " movimento(s), " + estado.docsJaConciliados + " documento(s)." : "") +
      (T("tbl_recebimentos").length ? "" : " Recibos só do PRIMAVERA: a consulta não devolveu a tbl_recebimentos da Tesouraria.") +
      (estado.avisosRecibos.length ? " Recibos a corrigir na Tesouraria (texto diferente das colunas): " + estado.avisosRecibos.slice(0, 5).join("; ") + (estado.avisosRecibos.length > 5 ? "…" : "") + "." : "");
    desenharResultado();
    $("conc-gravar").disabled = false;
    $("conc-fonte-pag").textContent += " · Actualizado às " + new Date().toLocaleTimeString("pt-MZ");
  }
  $("conc-executar").addEventListener("click", () => {
    const b = $("conc-executar"); if (b.disabled) return;
    b.disabled = true; b.textContent = "A conciliar…";
    $("conc-fonte-pag").textContent = "A recalcular os movimentos e documentos do período…";
    setTimeout(() => { try { executar(); } finally { b.disabled = false; } }, 25);
  });
  for (const id of ["conc-de","conc-ate","conc-tol"]) $(id).addEventListener("change", invalidar);

  const porMov = () => new Map(estado.movimentos.map((m) => [m.id, m]));
  // Com todas as contas, cada linha diz de que conta é o movimento.
  const contaNaLinha = (m) => (estado.todasContas && m ? '<br><span class="note">' + esc(m.contaTexto || "") + "</span>" : "");
  const porPag = () => new Map(estado.pagamentos.map((p) => [p.id, p]));

  // RH: sugestões independentes, sem gravação até existir validação na base mãe.
  const rhApi=window.TES_SALARIOS_API, rhCore=window.TES_SALARIOS_CORE;
  let rhResultado=null, rhVersao=0, rhPeriodos=[], rhCatalogoVersao=0, rhCatalogoCarregado=false, rhCatalogoOcupado=false;
  const nomesMesRH=["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
  function limparRH(){rhVersao++;rhResultado=null;rhInd=null;$("rh-salary-status").textContent="";if(estado.tab==="salarios")desenharResultado();}
  function opcoesRH(id,valores,rotulo,formatar=v=>v){
    const el=$(id), anterior=el.value;
    el.replaceChildren(new Option(rotulo,""),...valores.map(v=>new Option(formatar(v),String(v))));
    if(valores.some(v=>String(v)===anterior))el.value=anterior;
    else if(valores.length===1)el.value=String(valores[0]);
    el.disabled=!valores.length;
  }
  function estadosRH(){return rhCore.estadoPeriodos(rhPeriodos,conciliacoesBase());}
  function filtrosRH(){
    opcoesRH("rh-salary-company",[...new Set(rhPeriodos.map(p=>p.empresa))].sort((a,b)=>a.localeCompare(b)),"Seleccione empresa");
    const e=$("rh-salary-company").value;
    opcoesRH("rh-salary-year",[...new Set(rhPeriodos.filter(p=>p.empresa===e).map(p=>p.ano))].sort((a,b)=>b-a),"Seleccione ano");
    const a=Number($("rh-salary-year").value);
    const est=estadosRH(), estDe=(mes,ano=a)=>est.get(e+"|"+ano+"-"+String(mes).padStart(2,"0"));
    const mesesE=[...new Set(rhPeriodos.filter(p=>p.empresa===e&&p.ano===a).map(p=>p.mes))].sort((a,b)=>a-b);
    // Um mês com todos os salários finalizados já conciliados fica bloqueado (✓); os parciais mostram quantos faltam
    if(estDe(Number($("rh-salary-month").value))?.estado==="conciliado")$("rh-salary-month").value="";
    opcoesRH("rh-salary-month",mesesE,"Seleccione mês",v=>{const x=estDe(v);return nomesMesRH[v-1]+(!x?"":x.estado==="conciliado"?" — ✓ conciliado ("+x.finalizados+")":x.estado==="parcial"?" — faltam "+(x.finalizados-x.conciliados)+" de "+x.finalizados:" — por conciliar ("+x.finalizados+")");});
    for(const o of $("rh-salary-month").options)if(o.value&&estDe(Number(o.value))?.estado==="conciliado")o.disabled=true;
    if($("rh-salary-month").selectedOptions[0]?.disabled)$("rh-salary-month").value="";
    // Empresa pagadora: os salários de uma empresa podem ser pagos pelas contas/lançamentos de outra do grupo
    const pg=$("rh-salary-payer"), pgAnt=pg.value, nomes=[...new Set((ctx().empresas?.()||[]).map(x=>x.nome).filter(Boolean))].sort((x,y)=>x.localeCompare(y));
    pg.replaceChildren(new Option(e?"A mesma ("+e+")":"A mesma empresa",""),...nomes.filter(n=>!e||n.toLowerCase()!==e.toLowerCase()).map(n=>new Option(n,n)));
    if(nomes.includes(pgAnt))pg.value=pgAnt; pg.disabled=!e;
    $("rh-salary-sync").disabled=!e||!a||!$("rh-salary-month").value;
    // Outros meses da mesma empresa: um lote pode pagar escalões de meses diferentes
    const m=Number($("rh-salary-month").value), marcados=new Set([...document.querySelectorAll("[data-rh-extra]:checked")].map(x=>x.value));
    const extra=rhPeriodos.filter(p=>p.empresa===e&&!(p.ano===a&&p.mes===m)).sort((x,y)=>y.ano-x.ano||y.mes-x.mes);
    $("rh-salary-extra-list").innerHTML=extra.length?extra.map(p=>{const k=p.ano+"-"+String(p.mes).padStart(2,"0");const x=estDe(p.mes,p.ano),feito=x?.estado==="conciliado";return '<label class="conc-check'+(feito?' rh-feito':'')+'"><input type="checkbox" data-rh-extra value="'+k+'" '+(marcados.has(k)&&!feito?"checked":"")+(feito?" disabled":"")+'> '+nomesMesRH[p.mes-1]+" "+p.ano+(feito?' <small>✓ conciliado</small>':x?.estado==="parcial"?' <small>faltam '+(x.finalizados-x.conciliados)+'</small>':'')+'</label>';}).join(""):'<span class="note">Sem outros meses para esta empresa.</span>';
    $("rh-salary-extra").hidden=!e;
  }
  async function carregarCatalogoRH(forcar=false){
    if(!rhApi.ligado()||rhCatalogoOcupado)return;rhCatalogoOcupado=true;rhCatalogoCarregado=false;const v=++rhCatalogoVersao; const status=$("rh-salary-status"), estadoLig=$("rh-salary-state");
    limparRH(); $("rh-salary-sync").disabled=true; $("rh-salary-refresh").disabled=true;
    status.textContent=estadoLig.textContent="A consultar empresas e períodos disponíveis no RH…";
    try{
      const p=await rhApi.catalogo(forcar); if(v!==rhCatalogoVersao)return;
      rhPeriodos=p;rhCatalogoCarregado=true; filtrosRH();
      estadoLig.textContent="Ligação validada · "+p.length+" períodos empresa/mês disponíveis.";
      status.textContent=p.length?"Seleccione a empresa, o ano e o mês salarial.":"Não existem períodos salariais válidos no RH.";
    }catch(e){if(v===rhCatalogoVersao){rhPeriodos=[];filtrosRH();status.textContent=estadoLig.textContent=e.message;}}
    finally{if(v===rhCatalogoVersao){rhCatalogoOcupado=false;$("rh-salary-refresh").disabled=false;}}
  }
  const RH_URL_KEY="tes.rh.endpoint.v1";
  function guardarEnderecoRH(u){try{localStorage.setItem(RH_URL_KEY,u);return true;}catch{return false;}}
  function apagarEnderecoRH(){try{localStorage.removeItem(RH_URL_KEY);}catch{}}
  function lerEnderecoRH(){try{return localStorage.getItem(RH_URL_KEY)||"";}catch{return "";}}
  $("rh-salary-connect").addEventListener("click",async()=>{
    const b=$("rh-salary-connect"),u=$("rh-salary-url").value.trim(),t=$("rh-salary-token").value;
    b.disabled=true;const v=++rhCatalogoVersao;rhCatalogoCarregado=false;rhCatalogoOcupado=false;
    try{
      rhApi.configurar(u,t);$("rh-salary-token").value="";rhPeriodos=[];limparRH();filtrosRH();
      $("rh-salary-state").textContent="A testar ligação RH…";await rhApi.testar();if(v!==rhCatalogoVersao)return;
      const saved=guardarEnderecoRH(u);
      $("rh-salary-state").textContent="Ligação RH validada. "+(saved?"Endereço guardado neste navegador. ":"Não foi possível guardar o endereço. ")+"Abra Salários para carregar os períodos.";
      if(estado.tab==="salarios")await carregarCatalogoRH(true);
    }catch(e){if(v===rhCatalogoVersao){rhApi.limpar();rhPeriodos=[];filtrosRH();$("rh-salary-state").textContent=e.message;$("rh-salary-status").textContent=e.message;}}
    finally{b.disabled=false;}
  });
  function desligarRH(){rhCatalogoVersao++;rhCatalogoCarregado=false;rhCatalogoOcupado=false;rhApi.limpar();rhPeriodos=[];filtrosRH();$("rh-salary-refresh").disabled=false;$("rh-salary-url").value="";$("rh-salary-token").value="";$("rh-salary-state").textContent="RH desligado. Endereço removido deste navegador.";apagarEnderecoRH();limparRH();}
  $("rh-salary-disconnect").addEventListener("click",desligarRH);
  $("disconnect-db").addEventListener("click",desligarRH);
  // Restore only the endpoint; never persist Entra tokens or payroll data.
  // Página de carregamento: verifica a ligação ao RH e carrega as empresas/meses disponíveis
  window.TES_RH_CARGA=async()=>{
    const carga=window.TES_CARGA||(()=>{});
    if(!rhApi.ligado()){carga("rh","nao");return;}
    carga("rh","a");
    rhCatalogoOcupado=false; await carregarCatalogoRH(true);
    if(rhCatalogoCarregado)carga("rh","ok",rhPeriodos.length+" períodos empresa/mês");
    else carga("rh","erro",$("rh-salary-state").textContent||"O RH não respondeu.");
  };
  const enderecoRHGuardado=lerEnderecoRH();
  if(enderecoRHGuardado){
    $("rh-salary-url").value=enderecoRHGuardado;
    try{
      rhApi.configurar(enderecoRHGuardado,"");
      $("rh-salary-state").textContent="Endereço RH recuperado. A ligação será verificada ao abrir Salários ou ao configurar RH.";
    }catch{
      $("rh-salary-state").textContent="Endereço RH recuperado. Introduza o token autorizado e configure a ligação.";
    }
  }
  for(const id of ["rh-salary-company","rh-salary-year","rh-salary-month"])$(id).addEventListener("change",()=>{limparRH();filtrosRH();});
  for(const id of ["conc-de","conc-ate","conc-conta","rh-salary-payer"])$(id).addEventListener("change",limparRH);
  // Empresa de uma conta: Empresa/Nome_Empresa no cadastro ou, no cadastro normalizado, ID_Empresa → tblEmpresas.Nome_Empresa
  function empresaDaConta(c){
    if(!c)return "";
    const directa=String(c.Empresa||c.Nome_Empresa||"").trim(); if(directa)return directa;
    const e=T("tblEmpresas").find(x=>String(x.ID_Empresa)===String(c.ID_Empresa));
    return String(e?.Nome_Empresa||"").trim();
  }
  async function sincronizarRH(forcar){
    const v=++rhVersao;rhResultado=null;
    const status=$("rh-salary-status"), buttons=[$("rh-salary-sync"),$("rh-salary-refresh")];
    buttons.forEach(b=>b.disabled=true);
    try{
      if(!ctx().ligado()||!estado.resultado||estado.desactualizado)throw Error("Ligue a Tesouraria e execute primeiro a conciliação bancária.");
      const empresa=$("rh-salary-company").value.trim(),ano=Number($("rh-salary-year").value),mes=Number($("rh-salary-month").value);
      const jaFeito=estadosRH().get(empresa+"|"+ano+"-"+String(mes).padStart(2,"0"));
      if(jaFeito?.estado==="conciliado")throw Error(nomesMesRH[mes-1]+" "+ano+" da "+empresa+" já está conciliado ("+jaFeito.conciliados+" de "+jaFeito.finalizados+" salários). Escolha um mês por conciliar.");
      status.textContent="A consultar salários e comparar movimentos…";
      const periodos=[[ano,mes],...[...document.querySelectorAll("[data-rh-extra]:checked")].map(x=>x.value.split("-").map(Number))];
      const lotes=[];
      for(const [pa,pm] of periodos){const d=await rhApi.consultar({empresa,ano:pa,mes:pm},forcar);if(v!==rhVersao)return;lotes.push({periodo:pa+"-"+String(pm).padStart(2,"0"),d});}
      const data={salarios:lotes.flatMap(l=>l.d.salarios.map(x=>({...x,periodo:l.periodo}))),actualizado:lotes.map(l=>l.d.actualizado).sort((a,b)=>a-b)[0]};
      if(new Set(data.salarios.map(x=>String(x.id_lancamento))).size!==data.salarios.length)throw Error("O RH devolveu o mesmo lançamento em dois meses: verifique o RH.");
      const norm=x=>String(x??"").trim().toLowerCase(), pagadora=$("rh-salary-payer").value.trim()||empresa;
      const conta=contaSeleccionada(), cadastro=contasActivas().find(c=>String(c.ID_Conta)===String(conta.id));
      const livres=new Set(estado.resultado.bancoSemPar);
      const movs=estado.movimentos.filter(m=>{
        if(!livres.has(m.id)||m.valor>=0)return false;
        const c=estado.todasContas?contasActivas().find(c=>String(c.ID_Conta)===String(m.idContaCad)):cadastro;
        return !!c&&norm(empresaDaConta(c))===norm(pagadora);
      });
      const existentes=conciliacoesBase();
      const pagos=new Set(existentes.filter(l=>l.Tipo_Documento==="salario").map(l=>String(l.ID_Documento)));
      const porPagar=data.salarios.filter(x=>!pagos.has(String(x.id_lancamento))&&Number(x.salario_liquido)>0);rhResultado=rhCore.sugerir(porPagar,movs);rhResultado.movimentosElegiveis=movs;rhResultado.porPagar=porPagar;rhResultado.blocosTodos=rhCore.blocos(porPagar);
      rhResultado.empresa=empresa;rhResultado.pagadora=pagadora;rhResultado.periodo=ano+"-"+String(mes).padStart(2,"0");rhResultado.periodos=periodos.map(([pa,pm])=>pa+"-"+String(pm).padStart(2,"0"));
      rhResultado.gravados=existentes.filter(l=>l.Tipo_Documento==="salario"&&norm(l.Empresa_RH)===norm(empresa)&&rhResultado.periodos.includes(String(l.Periodo_RH)));
      rhSel={sal:new Set(),lanc:new Set(),mov:new Set()};rhInd=null;
      // Lançamentos da Tesouraria da categoria Salário (só se conciliam aqui) e ligação às sugestões de valor igual
      rhResultado.lancamentos=rhCore.lancamentosSalariais(ctx().registos(),T("tblPagamentos"),existentes,pagadora);
      const usadosL=new Set();
      for(const g of rhResultado.grupos){const c=rhResultado.lancamentos.filter(l=>!usadosL.has(l.chave)&&Math.round(l.valor*100)===Math.round(g.valor*100));if(c.length===1){g.lancamentos=c;usadosL.add(c[0].chave);}else g.lancamentos=[];}
      rhResultado.grupos.forEach(g=>g.id=crypto.randomUUID());
      status.textContent=(periodos.length>1?periodos.length+" meses · ":"")+data.salarios.length+" salários · "+(rhResultado.comEscalao?"com escalão do RH · ":"o RH não indica o escalão (blocos = mês inteiro) · ")+movs.length+" débitos elegíveis da "+pagadora+(pagadora!==empresa?" (pagadora)":"")+" · RH actualizado às "+data.actualizado.toLocaleTimeString()+" · Sugestões sujeitas a confirmação."+(!movs.length?" Confirme a empresa no cadastro das contas e os movimentos sem correspondência.":"");
      $("rh-salary-state").textContent="Consulta validada às "+data.actualizado.toLocaleTimeString();
      estado.tab="salarios";desenharResultado();
    }catch(e){if(v===rhVersao){status.textContent=e.message;desenharResultado();}}finally{buttons.forEach(b=>b.disabled=false);}
  }
  async function gravarRH(i,b){ return gravarGrupoRH(rhResultado?.grupos[i],b); }
  // Erros da gravação salarial: no topo do painel, junto ao botão e numa janela de aviso
  function erroRH(msg,b){
    $("rh-salary-status").textContent=msg;
    if(b){b.parentElement?.querySelector(".rh-erro-linha")?.remove();const s=document.createElement("div");s.className="rh-erro-linha";s.setAttribute("role","alert");s.textContent=msg;b.insertAdjacentElement("afterend",s);}
    alert("Não gravado.\n\n"+msg);
  }
  async function gravarGrupoRH(g,b){
    const empresa=rhResultado?.empresa, pagadora=rhResultado?.pagadora||empresa, sal=g?.salarios||[], lanc=g?.lancamentos||[], periodo=sal[0]?.periodo||rhResultado?.periodo;
    if(!g||estado.desactualizado||!escrita())return;
    const livres=new Set(estado.resultado.bancoSemPar), base=idsBase();
    if(!g.movimentos.every(m=>livres.has(m.id)&&m.idBase&&base.has(m.idBase))) { erroRH("Movimentos já associados ou não gravados na base mãe. Recalcule a conciliação e sincronize de novo.",b);return; }
    const cmp=rhCore.comparar({salarios:sal,lancamentos:lanc,movimentos:g.movimentos});
    if(!cmp.ok){erroRH(cmp.erro,b);return;}
    // Os débitos são validados no livro pelo valor da base mãe: confirmar antes de enviar
    const naBase=new Map(T("tbl_MovimentosBancarios").map(l=>[String(l.ID_Movimento),C.numero(l.Valor)]));
    const totalBase=Math.round(g.movimentos.reduce((n,m)=>n-(naBase.get(String(m.idBase))??NaN)*100,0));
    if(!Number.isFinite(totalBase)||totalBase!==Math.round(cmp.totais.banco*100)){erroRH("O valor dos débitos na base mãe ("+(Number.isFinite(totalBase)?mt(totalBase/100):"movimento não encontrado")+") difere do ecrã ("+mt(cmp.totais.banco)+"). Recarregue a base e volte a sincronizar.",b);return;}
    if(!confirm("Confirma o grupo salarial «"+g.tipo+"», empresa "+empresa+(pagadora!==empresa?" (pago pela "+pagadora+")":"")+"?\n\nBanco: "+mt(cmp.totais.banco)+" MT ("+g.movimentos.length+" débito(s))"+(sal.length?"\nRH: "+mt(cmp.totais.rh)+" MT ("+sal.length+" salários)":"")+(lanc.length?"\nLançamentos de salário: "+mt(cmp.totais.lancamentos)+" MT ("+lanc.length+")":"")+"\n\nCorrespondências colectivas não comprovam beneficiários individualmente."))return;
    b.disabled=true;b.parentElement?.querySelector(".rh-erro-linha")?.remove();
    const status=$("rh-salary-status");status.textContent="A gravar o grupo «"+g.tipo+"»…";
    try{
      await ctx().escrever({operacao:"banco.conciliar_salarios",id_pedido:crypto.randomUUID(),id_grupo:g.id,empresa,empresa_pagadora:pagadora,periodo,metodo:g.tipo,salarios:sal,
        lancamentos:lanc.map(l=>({Tipo_Documento:l.tipo,ID_Documento:l.idDocumento,Documento:(l.descricao||l.fornecedor||"").slice(0,120)})),movimentos:g.movimentos.map(m=>m.idBase)});
      // Bloquear os movimentos e documentos imediatamente, mesmo se a consulta de actualização falhar.
      for(const m of g.movimentos)sessao.conciliacoes.push({ID_Movimento:m.idBase,Tipo_Documento:"salario",ID_Grupo_Salarial:g.id});
      for(const x of sal)sessao.conciliacoes.push({ID_Documento:x.id_lancamento,Tipo_Documento:"salario",ID_Grupo_Salarial:g.id,Empresa_RH:empresa,Periodo_RH:x.periodo||periodo});
      for(const l of lanc)sessao.conciliacoes.push({ID_Documento:l.idDocumento,Tipo_Documento:l.tipo,ID_Grupo_Salarial:g.id});
      try{await ctx().recarregarBase();sessao.conciliacoes=sessao.conciliacoes.filter(l=>l.ID_Grupo_Salarial!==g.id||!T("tbl_ConciliacaoBancaria").some(x=>x.ID_Grupo_Salarial===g.id));}catch{}
      executar();estado.tab="salarios";desenharResultado();avisarBancos();
      await sincronizarRH(false); // volta a comparar com o RH em cache: o grupo gravado sai das listas
      status.textContent="Grupo «"+g.tipo+"» gravado ("+mt(cmp.totais.banco)+" MT). "+status.textContent;
    }catch(e){b.disabled=false;erroRH(e.message,b);}
  }
  // ---------- Escalões, lançamentos de salário e grupo manual (comparação RH × lançamentos × banco) ----------
  let rhSel={sal:new Set(),lanc:new Set(),mov:new Set()}, rhInd=null;
  // Conciliação individual: cada salário seleccionado com o seu próprio débito (não o lote bulk)
  function individualHtml(){
    const sel=seleccaoRH(); if(rhSel.grupo!=null||!sel.salarios.length)return "";
    if(!rhInd)return '<div class="rh-individual"><button type="button" class="btn" id="rh-ind-propor">Conciliar individualmente</button> <span class="note">Procura, para cada um dos '+sel.salarios.length+' salários seleccionados, um débito próprio com o mesmo valor (transferência ou cheque, não o lote bulk).</span></div>';
    const nomeMes=m=>/^\d{4}-\d{2}$/.test(m)?nomesMesRH[Number(m.slice(5))-1]+" "+m.slice(0,4):m;
    const linhas=rhInd.pares.map((p,i)=>'<tr><td><input type="checkbox" data-rh-ind="'+i+'" '+(p.incluir?"checked":"")+' aria-label="Incluir"></td><td>'+esc(p.salario.codigo+" · "+p.salario.nome)+'<br><small>'+esc(nomeMes(p.salario.periodo||""))+'</small></td><td class="num">'+esc(mt(p.salario.salario_liquido))+'</td><td>'+esc(dataPt(p.movimento.data)+" · "+String(p.movimento.descricao).slice(0,55))+(p.porNome?' <span class="rh-chip ok">nome no extracto</span>':'')+(p.alternativas?' <span class="rh-chip dif" title="Há outros débitos livres com o mesmo valor nesta janela">+'+p.alternativas+' com o mesmo valor</span>':'')+'</td></tr>').join("");
    const n=rhInd.pares.filter(p=>p.incluir).length;
    return '<div class="rh-individual"><h4>Conciliação individual <small>um débito por salário</small></h4>'
      +(rhInd.pares.length?'<table class="pg-tabela"><thead><tr><th></th><th>Salário</th><th class="num">Valor (MT)</th><th>Débito proposto</th></tr></thead><tbody>'+linhas+'</tbody></table>':'')
      +(rhInd.semDebito.length?'<p class="note rh-dif">'+rhInd.semDebito.length+' salário(s) sem débito individual do mesmo valor: '+rhInd.semDebito.slice(0,8).map(x=>esc(x.codigo+" · "+x.nome+" ("+mt(x.salario_liquido)+")")).join("; ")+(rhInd.semDebito.length>8?"; …":"")+'. Estes podem estar num lote: concilie-os pela soma.</p>':'')
      +'<div class="conc-linha"><button type="button" class="btn btn-primary" id="rh-ind-gravar" '+(n&&escrita()?"":"disabled")+'>Gravar '+n+' conciliação(ões) individual(is)</button><button type="button" class="text-btn" id="rh-ind-cancelar">Cancelar</button></div></div>';
  }
  function proporIndividuais(){
    const r=rhResultado, sel=seleccaoRH(); if(!r||!sel.salarios.length)return;
    const res=rhCore.individuais(sel.salarios,r.movimentosElegiveis||r.movimentosPendentes||[]);
    rhInd={pares:res.pares.map(p=>({...p,incluir:true})),semDebito:res.semDebito};
    $("rh-salary-status").textContent="Conciliação individual: "+res.pares.length+" salário(s) com débito próprio, "+res.semDebito.length+" sem débito do mesmo valor. Reveja e grave.";
  }
  async function gravarIndividuaisRH(b){
    const r=rhResultado; if(!r||!rhInd||estado.desactualizado||!escrita())return;
    const pares=rhInd.pares.filter(p=>p.incluir); if(!pares.length)return;
    const livres=new Set(estado.resultado.bancoSemPar), base=idsBase();
    const mal=pares.filter(p=>!livres.has(p.movimento.id)||!p.movimento.idBase||!base.has(p.movimento.idBase));
    if(mal.length){erroRH(mal.length+" débito(s) já associados ou não gravados na base mãe. Recalcule a conciliação e sincronize de novo.",b);return;}
    const empresa=r.empresa, pagadora=r.pagadora||empresa, total=pares.reduce((n,p)=>n+Number(p.salario.salario_liquido),0);
    if(!confirm("Gravar "+pares.length+" conciliação(ões) individual(is) da "+empresa+(pagadora!==empresa?" (pago pela "+pagadora+")":"")+"?\n\nTotal: "+mt(total)+" MT\nCada salário fica ligado ao seu próprio débito."))return;
    b.disabled=true;const status=$("rh-salary-status");let feitos=0;
    const progresso=()=>{const t="A gravar "+feitos+" de "+pares.length+"… não feche a página.";status.textContent=t;b.textContent=t;};
    const marcar=(p,id,per)=>sessao.conciliacoes.push({ID_Movimento:p.movimento.idBase,Tipo_Documento:"salario",ID_Grupo_Salarial:id},{ID_Documento:p.salario.id_lancamento,Tipo_Documento:"salario",ID_Grupo_Salarial:id,Empresa_RH:empresa,Periodo_RH:per});
    const itens=pares.map(p=>({p,id:crypto.randomUUID(),per:p.salario.periodo||r.periodo}));
    try{
      progresso();
      // Em lotes de 10 por pedido (banco.conciliar_salarios_individuais); com um script antigo, um pedido por salário
      let porLote=true;
      for(let k=0;k<itens.length;){
        const lote=porLote?itens.slice(k,k+10):[itens[k]];
        try{
          if(porLote)await ctx().escrever({operacao:"banco.conciliar_salarios_individuais",id_pedido:crypto.randomUUID(),empresa,empresa_pagadora:pagadora,metodo:"Individual",
            grupos:lote.map(x=>({id_grupo:x.id,periodo:x.per,salarios:[x.p.salario],lancamentos:[],movimentos:[x.p.movimento.idBase]}))});
          else await ctx().escrever({operacao:"banco.conciliar_salarios",id_pedido:crypto.randomUUID(),id_grupo:lote[0].id,empresa,empresa_pagadora:pagadora,periodo:lote[0].per,metodo:"Individual",salarios:[lote[0].p.salario],lancamentos:[],movimentos:[lote[0].p.movimento.idBase]});
        }catch(e){if(porLote&&/OPERACAO_DESCONHECIDA|não suportada/i.test(e.message)){porLote=false;continue;}throw e;}
        lote.forEach(x=>marcar(x.p,x.id,x.per));feitos+=lote.length;k+=lote.length;progresso();
      }
    }catch(e){erroRH((feitos?feitos+" gravada(s) antes do erro; as restantes ficam por gravar. ":"")+e.message,b);}
    rhInd=null;rhSel={sal:new Set(),lanc:new Set(),mov:new Set()};
    try{await ctx().recarregarBase();}catch{}
    executar();estado.tab="salarios";desenharResultado();avisarBancos();
    await sincronizarRH(false);
    if(feitos)status.textContent=feitos+" conciliação(ões) individual(is) gravada(s). "+status.textContent;
  }
  // Uma sugestão em comparação (rhSel.grupo) usa os seus próprios itens; marcar à mão volta à selecção manual.
  const seleccaoRH=()=>{const r=rhResultado||{};const g=rhSel.grupo!=null?r.grupos?.[rhSel.grupo]:null;if(g)return {salarios:g.salarios,lancamentos:g.lancamentos||[],movimentos:g.movimentos};return {salarios:(r.porPagar||r.pendentes||[]).filter(x=>rhSel.sal.has(String(x.id_lancamento))),lancamentos:(r.lancamentos||[]).filter(l=>rhSel.lanc.has(l.chave)),movimentos:(r.movimentosElegiveis||r.movimentosPendentes||[]).filter(m=>rhSel.mov.has(m.id))};};
  function comparacaoHtml(cmp){
    const chip=(p,rot)=>!p?'<span class="rh-chip">'+rot+': —</span>':'<span class="rh-chip '+(p.igual?"ok":"dif")+'">'+rot+': '+(p.igual?"✓ iguais":"✗ diferença "+esc(mt(p.diferenca)))+'</span>';
    const meses=[...new Set([...cmp.meses.rh,...cmp.meses.lancamentos,...cmp.meses.banco].map(x=>x.mes))].sort();
    const v=(lista,m)=>{const x=lista.find(y=>y.mes===m);return x?esc(mt(x.valor)):"—";};
    const nomeMes=m=>/^\d{4}-\d{2}$/.test(m)?nomesMesRH[Number(m.slice(5))-1]+" "+m.slice(0,4):m;
    const g=rhSel.grupo!=null?rhResultado?.grupos?.[rhSel.grupo]:null;
    return '<div class="rh-comparacao" aria-live="polite"><h4>'+(g?"Comparação da sugestão «"+esc(g.tipo)+"»":"Comparação da selecção")+'</h4><table class="pg-tabela"><thead><tr><th></th><th class="num">Salários RH</th><th class="num">Lançamentos de salário</th><th class="num">Extracto (débitos)</th></tr></thead><tbody>'
      +'<tr class="rh-tot"><th>Total</th><td class="num">'+esc(mt(cmp.totais.rh))+'</td><td class="num">'+esc(mt(cmp.totais.lancamentos))+'</td><td class="num">'+esc(mt(cmp.totais.banco))+'</td></tr>'
      +'<tr><th>Itens</th><td class="num">'+cmp.n.rh+'</td><td class="num">'+cmp.n.lancamentos+'</td><td class="num">'+cmp.n.banco+'</td></tr>'
      +meses.map(m=>'<tr class="rh-mes"><th>'+esc(nomeMes(m))+'</th><td class="num">'+v(cmp.meses.rh,m)+'</td><td class="num">'+v(cmp.meses.lancamentos,m)+'</td><td class="num">'+v(cmp.meses.banco,m)+'</td></tr>').join("")
      +'</tbody></table><div class="rh-chips">'+chip(cmp.rhBanco,"RH × Extracto")+chip(cmp.laBanco,"Lançamentos × Extracto")+chip(cmp.rhLa,"RH × Lançamentos")+'</div>'
      +'<div class="conc-linha"><span class="'+(cmp.ok?"rh-ok":"rh-dif")+'">'+(cmp.ok?"Pronto a gravar: os lados escolhidos coincidem com o extracto.":esc(cmp.erro))+'</span><button type="button" class="btn btn-primary" id="rh-manual-gravar" '+(!cmp.ok||!escrita()||estado.desactualizado?"disabled":"")+'>Gravar grupo salarial</button><button type="button" class="text-btn" id="rh-manual-limpar">Limpar selecção</button></div></div>';
  }
  // Tabela do separador Salários. Com uma selecção feita no painel acima, mostra SÓ o que está seleccionado
  // (salários por bloco, lançamentos e débitos escolhidos); sem selecção, mostra as sugestões e os blocos por justificar.
  function corpoSalariosRH(){
    const r=rhResultado; if(!r)return "";
    const sel=seleccaoRH(), manual=rhSel.grupo==null&&(rhSel.sal.size||rhSel.lanc.size||rhSel.mov.size);
    const blocosVisiveis=manual?rhCore.blocos(sel.salarios):(r.blocos||[]);
      const lista=(nomes)=>'<details class="rh-pend"><summary>'+nomes.length+' salários</summary>'+nomes.map(x=>esc(x.codigo+" · "+x.nome)+' <span class="num">'+esc(mt(x.salario_liquido))+'</span>').join("<br>")+'</details>';
      let body=(manual?[]:(rhResultado?.grupos||[])).map((g,i)=>'<tr><td>'+esc(g.tipo)+' — por rever'+((g.lancamentos||[]).length?'<br><small>Lançamento: '+g.lancamentos.map(l=>esc((l.descricao||l.fornecedor).slice(0,50)+" · "+mt(l.valor))).join("; ")+'</small>':'')+'<br><button type="button" class="text-btn" data-res="ver-rh" data-k="'+i+'">Comparar</button></td><td>'+(g.salarios.length>3?lista(g.salarios):g.salarios.map(x=>esc(x.codigo+" · "+x.nome)).join("<br>"))+'</td><td>'+g.movimentos.map(m=>esc(dataPt(m.data)+" · "+m.descricao+" · "+mt(-m.valor))).join("<br>")+'</td><td>'+esc(mt(g.valor))+'</td><td><button type="button" class="btn conc-mini" data-res="gravar-rh" data-k="'+i+'" '+(!escrita()||estado.desactualizado?'disabled':'')+'>Confirmar e gravar</button></td></tr>').join("");
      // Salários por justificar: uma linha por bloco (mês + escalão); abre para ver nomes e valores; «Seleccionar» leva só esse bloco à comparação
      body+=(blocosVisiveis).map(b=>'<tr class="rh-linha-bloco"><td>'+(manual?"Seleccionado":"Por justificar")+'<br><strong>'+esc(rhCore.nomeBloco(b,rhResultado.comEscalao))+'</strong><br><button type="button" class="text-btn" data-res="sel-bloco" data-k="'+esc(b.chave)+'">Seleccionar '+(b.escalao?"este escalão":"este bloco")+'</button></td><td>'+(b.salarios.length===1?esc(b.salarios[0].codigo+" · "+b.salarios[0].nome):lista(b.salarios))+'</td><td>—</td><td>'+esc(mt(b.total/100))+'</td><td>—</td></tr>').join("");
      if(manual){
        body='<tr class="rh-linha-sel"><td colspan="5"><strong>A mostrar só a selecção</strong> ('+sel.salarios.length+' salário(s), '+sel.lancamentos.length+' lançamento(s), '+sel.movimentos.length+' débito(s)). O que não está seleccionado acima não entra. <button type="button" class="text-btn" data-res="limpar-sel">Limpar selecção</button></td></tr>'+body;
        body+=sel.lancamentos.map(l=>'<tr><td>Lançamento seleccionado</td><td>'+esc((l.descricao||l.fornecedor||"").slice(0,80))+'</td><td>—</td><td>'+esc(mt(l.valor))+'</td><td>—</td></tr>').join("");
        body+=sel.movimentos.map(m=>'<tr><td>Débito seleccionado</td><td>—</td><td>'+esc(dataPt(m.data)+" · "+String(m.descricao).slice(0,70))+'</td><td>'+esc(mt(-m.valor))+'</td><td>—</td></tr>').join("");
      }
      return body;
  }
  // ---------- Histórico das conciliações salariais gravadas ----------
  let histFiltro={empresa:null,ano:""};
  // Grelha empresa × mês: ✓ conciliado (bloqueado), parcial (faltam N) ou por conciliar; clicar escolhe o período
  let grelhaAno=null;
  function estadoGrelhaRH(){
    if(!rhPeriodos.length)return "";
    const est=estadosRH(), anos=[...new Set(rhPeriodos.map(p=>p.ano))].sort((a,b)=>b-a);
    const ano=anos.includes(grelhaAno)?grelhaAno:(anos.includes(Number($("rh-salary-year").value))?Number($("rh-salary-year").value):anos[0]);
    const empresas=[...new Set(rhPeriodos.map(p=>p.empresa))].sort((a,b)=>a.localeCompare(b)), meses=[...Array(12)].map((_,i)=>i+1);
    const cel=(e,m)=>{const x=est.get(e+"|"+ano+"-"+String(m).padStart(2,"0"));if(!x)return '<td class="rh-est vazio">—</td>';
      const t=x.estado==="conciliado"?"✓":x.estado==="parcial"?(x.finalizados-x.conciliados)+" por conc.":x.finalizados+"";
      const tit=e+" · "+nomesMesRH[m-1]+" "+ano+": "+x.conciliados+" de "+x.finalizados+" salários conciliados";
      return x.estado==="conciliado"?'<td class="rh-est ok" title="'+esc(tit)+'">'+t+'</td>':'<td class="rh-est '+(x.estado==="parcial"?"parcial":"falta")+'"><button type="button" data-rh-periodo="'+esc(e)+'|'+ano+'|'+m+'" title="'+esc(tit)+' — clique para conciliar">'+esc(t)+'</button></td>';};
    return '<div class="rh-estado"><div class="rh-hist-cab"><h4>Estado da conciliação salarial <small>por empresa e mês</small></h4><label>Ano<select id="rh-est-ano">'+anos.map(a=>'<option'+(a===ano?" selected":"")+'>'+a+'</option>').join("")+'</select></label></div>'
      +'<div class="rh-est-wrap"><table class="rh-est-tab"><thead><tr><th>Empresa</th>'+meses.map(m=>'<th>'+nomesMesRH[m-1].slice(0,3)+'</th>').join("")+'</tr></thead><tbody>'
      +empresas.map(e=>'<tr><th>'+esc(e)+'</th>'+meses.map(m=>cel(e,m)).join("")+'</tr>').join("")+'</tbody></table></div>'
      +'<p class="note"><span class="rh-est-leg ok">✓</span> conciliado (bloqueado) · <span class="rh-est-leg parcial">N</span> parcial, faltam N · <span class="rh-est-leg falta">N</span> por conciliar (N salários finalizados) · — sem salários finalizados no RH. Clique num mês por conciliar para o escolher.</p></div>';
  }
  function desenharHistoricoRH(){
    const el=$("rh-salary-historico"); if(!el)return;
    if(estado.tab!=="salarios"){el.innerHTML="";return;}
    const todos=rhCore.agruparIndividuais(rhCore.historico(conciliacoesBase()));
    const empresas=[...new Set(todos.map(g=>g.empresa).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    const anos=[...new Set(todos.flatMap(g=>g.periodos.map(p=>p.slice(0,4))))].sort().reverse();
    // Por omissão segue a «Empresa RH» escolhida acima; o filtro do histórico pode mudar para outra ou «Todas»
    const emp=histFiltro.empresa??($("rh-salary-company")?.value||"");
    const lista=todos.filter(g=>(!emp||g.empresa===emp)&&(!histFiltro.ano||g.periodos.some(p=>p.startsWith(histFiltro.ano))));
    const nomeMes=m=>/^\d{4}-\d{2}$/.test(m)?nomesMesRH[Number(m.slice(5))-1]+" "+m.slice(0,4):m;
    const per=g=>g.periodos.length?g.periodos.map(nomeMes).join(" + "):"—";
    // Empresa por cima do mês em cada linha (sobretudo com o filtro «Todas»)
    const cab=g=>'<span class="rh-hist-per">'+(g.empresa?'<span class="rh-hist-emp">'+esc(g.empresa)+'</span>':'')+esc(per(g))+'</span>';
    const movTxt=g=>g.movimentos.map(m=>dataPt(m.data)+" · "+(m.conta?m.conta+" · ":"")+mt(m.valor)).join("; ");
    const dif=g=>g.salarios.length&&Math.round(g.totais.salarios*100)!==Math.round(g.totais.banco*100)?' <span class="rh-dif">≠ banco '+esc(mt(g.totais.banco))+'</span>':"";
    const pagoPor=g=>g.pagadora?' <small>pago pela '+esc(g.pagadora)+'</small>':"";
    const linha=g=>{
      if(g.tipo==="individuais"){
        const tab='<table class="pg-tabela"><thead><tr><th>Código</th><th>Nome</th><th>Data do débito</th><th>Conta</th><th class="num">Valor (MT)</th></tr></thead><tbody>'+g.itens.map(x=>'<tr><td>'+esc(x.codigo)+'</td><td>'+esc(x.nome)+'</td><td>'+esc(dataPt(x.data))+'</td><td>'+esc(x.conta)+'</td><td class="num">'+esc(mt(x.valor))+'</td></tr>').join("")+'</tbody></table>';
        const datas=[...new Set(g.itens.map(x=>x.data).filter(Boolean))].sort(), intervalo=datas.length?dataPt(datas[0])+(datas.length>1?" a "+dataPt(datas[datas.length-1]):""):"";
        return '<details class="rh-hist-grupo"><summary>'+cab(g)+'<span><strong>Pagamentos individuais</strong>'+pagoPor(g)+'<br><small>'+g.itens.length+' salários · '+g.itens.length+' débito(s) individuais'+(intervalo?' de '+esc(intervalo):'')+(g.gravado?' · gravado em '+esc(dataPt(g.gravado)):"")+'</small></span><span class="num">'+esc(mt(g.totais.salarios))+dif(g)+'</span></summary>'+tab+'</details>';
      }
      if(g.individual){const x=g.salarios[0];
        return '<div class="rh-hist-ind">'+cab(g)+'<span>'+(x?esc((x.codigo?x.codigo+" · ":"")+x.nome):esc(g.lancamentos.map(l=>l.documento).join("; ")||"Lançamento de salário"))+pagoPor(g)+'</span><span class="num">'+esc(mt(x?x.valor:g.totais.lancamentos))+'</span><small>'+esc(movTxt(g))+'</small></div>';}
      const tabSal='<table class="pg-tabela"><thead><tr><th>Código</th><th>Nome</th><th>Mês</th><th class="num">Valor (MT)</th></tr></thead><tbody>'+g.salarios.map(x=>'<tr><td>'+esc(x.codigo)+'</td><td>'+esc(x.nome)+'</td><td>'+esc(nomeMes(x.periodo))+'</td><td class="num">'+esc(mt(x.valor))+'</td></tr>').join("")+'</tbody></table>';
      const lancs=g.lancamentos.length?'<p class="note">Lançamentos da Tesouraria: '+g.lancamentos.map(l=>esc(l.documento.slice(0,70)+" · "+mt(l.valor))).join("; ")+'</p>':"";
      return '<details class="rh-hist-grupo"><summary>'+cab(g)+'<span><strong>'+esc(g.metodo||"Grupo salarial")+'</strong>'+pagoPor(g)+'<br><small>'+g.salarios.length+' salários · '+g.movimentos.length+' débito(s): '+esc(movTxt(g))+(g.gravado?' · gravado em '+esc(dataPt(g.gravado)):"")+'</small></span><span class="num">'+esc(mt(g.salarios.length?g.totais.salarios:g.totais.lancamentos))+dif(g)+'</span></summary>'+(g.salarios.length?tabSal:"")+lancs+'</details>';
    };
    const opt=(v,t,sel)=>'<option value="'+esc(v)+'"'+(v===sel?" selected":"")+'>'+esc(t)+'</option>';
    const total=lista.reduce((n,g)=>n+(g.salarios.length?g.totais.salarios:g.totais.lancamentos),0);
    el.innerHTML=estadoGrelhaRH()+'<div class="rh-hist-cab"><h4>Histórico de conciliações salariais <small>gravadas na base mãe</small></h4>'
      +'<label>Empresa<select id="rh-hist-empresa">'+opt("","Todas",emp)+empresas.map(e=>opt(e,e,emp)).join("")+'</select></label>'
      +'<label>Ano<select id="rh-hist-ano">'+opt("","Todos",histFiltro.ano)+anos.map(a=>opt(a,a,histFiltro.ano)).join("")+'</select></label></div>'
      +(lista.length?'<p class="note">'+lista.length+' conciliação(ões) · '+esc(mt(total))+' MT. Os lotes aparecem resumidos: clique para ver os nomes e os valores individuais; os pagamentos individuais aparecem um a um.</p>'+lista.map(linha).join(""):'<p class="note">Ainda não há conciliações salariais gravadas'+(emp?" para "+esc(emp):"")+'.</p>');
    $("rh-hist-empresa").addEventListener("change",e=>{histFiltro.empresa=e.target.value;desenharHistoricoRH();});
    $("rh-hist-ano").addEventListener("change",e=>{histFiltro.ano=e.target.value;desenharHistoricoRH();});
    $("rh-est-ano")?.addEventListener("change",e=>{grelhaAno=Number(e.target.value);desenharHistoricoRH();});
    el.querySelectorAll("[data-rh-periodo]").forEach(b=>b.addEventListener("click",()=>{const [e,a,m]=b.dataset.rhPeriodo.split("|");
      $("rh-salary-company").value=e;filtrosRH();$("rh-salary-year").value=a;filtrosRH();$("rh-salary-month").value=m;filtrosRH();limparRH();
      $("rh-salary-status").textContent=e+" · "+nomesMesRH[Number(m)-1]+" "+a+" escolhido. Clique «Sincronizar e comparar».";$("rh-salary-company").scrollIntoView({block:"center",behavior:"smooth"});}));
  }
  function desenharEscaloesRH(){
    const el=$("rh-salary-escaloes"); if(!el)return;
    const r=rhResultado; if(!r||estado.tab!=="salarios"){el.innerHTML="";return;}
    const blocos=r.blocosTodos||r.blocos||[], lancs=r.lancamentos||[], movs=r.movimentosElegiveis||r.movimentosPendentes||[];
    const cmp=rhCore.comparar(seleccaoRH());
    const n=(k,s,p)=>k===1?"1 "+s:k+" "+p;
    const salSug=new Map();(r.grupos||[]).forEach((g,i)=>g.salarios.forEach(x=>salSug.set(String(x.id_lancamento),i+1)));
    const blocoHtml=blocos.map(b=>{const ids=b.salarios.map(x=>String(x.id_lancamento)), todos=ids.every(i=>rhSel.sal.has(i)), algum=ids.some(i=>rhSel.sal.has(i));
      return '<details class="rh-bloco"><summary><label class="conc-check"><input type="checkbox" data-rh-bloco="'+esc(b.chave)+'" '+(todos?"checked":"")+(algum&&!todos?' data-parcial="1"':"")+'> <strong>'+esc(rhCore.nomeBloco(b,r.comEscalao))+'</strong></label><span>'+n(b.salarios.length,"salário","salários")+'</span><span class="num">'+esc(mt(b.total/100))+'</span></summary>'
        +b.salarios.map(x=>'<label class="conc-check rh-sal"><input type="checkbox" data-rh-sal="'+esc(x.id_lancamento)+'" '+(rhSel.sal.has(String(x.id_lancamento))?"checked":"")+'> '+esc(x.codigo+" · "+x.nome)+(salSug.has(String(x.id_lancamento))?' <small class="rh-chip" title="Já proposto numa sugestão automática (tabela abaixo). Pode confirmá-la lá ou conciliá-lo aqui à mão.">na sugestão '+salSug.get(String(x.id_lancamento))+'</small>':'')+' <span class="num">'+esc(mt(x.salario_liquido))+'</span></label>').join("")+'</details>';}).join("");
    const lancHtml=lancs.map(l=>'<label class="conc-check rh-mov"><input type="checkbox" data-rh-lanc="'+esc(l.chave)+'" '+(rhSel.lanc.has(l.chave)?"checked":"")+'> <span>'+esc(dataPt(l.data))+' · '+esc((l.descricao||l.fornecedor||"").slice(0,60))+(l.despacho?' <small>'+esc(l.despacho)+'</small>':'')+'</span> <span class="num">'+esc(mt(l.valor))+'</span></label>').join("");
    // Débitos: com salários/lançamentos escolhidos, os de valor igual ao total aparecem primeiro e os outros por proximidade
    const selN=seleccaoRH(), alvo=Math.round((selN.salarios.reduce((n,x)=>n+Number(x.salario_liquido||0),0)||selN.lancamentos.reduce((n,l)=>n+Number(l.valor||0),0))*100);
    const emSug=new Map();(r.grupos||[]).forEach((g,i)=>g.movimentos.forEach(m=>emSug.set(m.id,i+1)));
    const dist=m=>Math.abs(Math.round(-m.valor*100)-alvo);
    const ordem=movs.slice().sort((a,b)=>alvo?(rhSel.mov.has(b.id)-rhSel.mov.has(a.id))||dist(a)-dist(b):String(a.data).localeCompare(String(b.data)));
    const iguais=alvo?movs.filter(m=>dist(m)===0).length:0;
    const movHtml=(alvo&&!iguais?'<p class="note rh-dif">Nenhum débito livre de '+esc(mt(alvo/100))+' MT. Os mais próximos estão em cima; um lote pode ter sido pago em vários débitos (marque vários).</p>':'')+ordem.map(m=>'<label class="conc-check rh-mov'+(alvo&&dist(m)===0?' rh-igual':'')+'"><input type="checkbox" data-rh-mov="'+esc(m.id)+'" '+(rhSel.mov.has(m.id)?"checked":"")+'> '+esc(dataPt(m.data))+' · '+esc(String(m.descricao).slice(0,60))+(emSug.has(m.id)?' <small class="rh-chip">na sugestão '+emSug.get(m.id)+'</small>':'')+(alvo&&dist(m)===0?' <small class="rh-chip ok">= selecção</small>':alvo&&!rhSel.mov.has(m.id)?' <small>dif. '+esc(mt((Math.round(-m.valor*100)-alvo)/100))+'</small>':'')+' <span class="num">'+esc(mt(-m.valor))+'</span></label>').join("");
    el.innerHTML='<div class="rh-manual">'
      +'<div><h4>Salários do RH por pagar <small>por escalão</small></h4><p class="note">'+(r.comEscalao?"Escalão lido da coluna do RH."+(r.semEscalao?" "+r.semEscalao+" salário(s) sem escalão ficam no bloco «sem escalão».":""):"")+'</p>'+(r.comEscalao?"":'<div class="rh-aviso" role="note"><strong>O RH não enviou o escalão de nenhum salário</strong>, por isso há um só bloco por mês com todos os salários. Para separar por escalão: (1) no RH, Configurações → Escalões salariais → «Aplicar escalões» aos meses; (2) no Excel do RH, o script da Consulta Salarial tem de ser o ConsultaSalarial.ts (lê a coluna «Escalão»); (3) clique «Sincronizar e comparar» de novo. Entretanto pode abrir o bloco e marcar os salários um a um.</div>')+'<div class="rh-lista">'+(salSug.size?'<p class="note">'+n(salSug.size,"salário está","salários estão")+' também numa sugestão automática (marcado «na sugestão»). Confirme a sugestão na tabela abaixo ou concilie aqui à mão.</p>':'')+(blocoHtml||'<p class="note">Sem salários por conciliar nestes meses.</p>')+'</div></div>'
      +'<div><h4>Lançamentos de salário <small>Tesouraria, categoria Salário</small></h4><p class="note">Só se conciliam aqui. '+lancs.length+' por conciliar da '+esc(r.pagadora||r.empresa||"empresa")+'.</p><div class="rh-lista">'+(lancHtml||'<p class="note">Sem lançamentos de salário por conciliar.</p>')+'</div></div>'
      +'<div><h4>Extracto <small>débitos por conciliar</small></h4><p class="note">Lotes, aprovisionamentos ou transferências.</p><div class="rh-lista rh-movs">'+(movHtml||'<p class="note">Sem débitos livres da '+esc(r.pagadora||r.empresa||"empresa")+'.'+(r.pagadora===r.empresa?' Se estes salários foram pagos por outra empresa do grupo (ex.: pela SIR), escolha-a em «Pago por».':'')+'</p>')+'</div></div>'
      +'</div>'+comparacaoHtml(cmp)+individualHtml();
    el.querySelectorAll("[data-parcial]").forEach(x=>x.indeterminate=true);
  }
  $("rh-salary-panel").addEventListener("change",e=>{
    const t=e.target;if(!rhResultado)return;
    if(t.matches("[data-rh-extra]")){limparRH();return;}
    if(t.dataset.rhInd!=null){const p=rhInd?.pares[Number(t.dataset.rhInd)];if(p)p.incluir=t.checked;const g=$("rh-ind-gravar");if(g){const n=rhInd.pares.filter(x=>x.incluir).length;g.textContent="Gravar "+n+" conciliação(ões) individual(is)";g.disabled=!n||!escrita();}return;}
    if(t.dataset.rhBloco!=null){const b=(rhResultado.blocosTodos||rhResultado.blocos||[]).find(x=>x.chave===t.dataset.rhBloco);b?.salarios.forEach(x=>t.checked?rhSel.sal.add(String(x.id_lancamento)):rhSel.sal.delete(String(x.id_lancamento)));}
    else if(t.dataset.rhSal!=null)t.checked?rhSel.sal.add(t.dataset.rhSal):rhSel.sal.delete(t.dataset.rhSal);
    else if(t.dataset.rhLanc!=null)t.checked?rhSel.lanc.add(t.dataset.rhLanc):rhSel.lanc.delete(t.dataset.rhLanc);
    else if(t.dataset.rhMov!=null)t.checked?rhSel.mov.add(t.dataset.rhMov):rhSel.mov.delete(t.dataset.rhMov);
    else return;
    rhSel.grupo=null; rhInd=null;
    const abertos=[...document.querySelectorAll(".rh-bloco[open] [data-rh-bloco]")].map(x=>x.dataset.rhBloco), topos=[...$("rh-salary-escaloes").querySelectorAll(".rh-lista")].map(x=>x.scrollTop);
    desenharEscaloesRH(); actualizarTabelaRH();
    abertos.forEach(k=>document.querySelector('[data-rh-bloco="'+CSS.escape(k)+'"]')?.closest("details")?.setAttribute("open",""));
    [...$("rh-salary-escaloes").querySelectorAll(".rh-lista")].forEach((x,i)=>x.scrollTop=topos[i]||0);
  });
  $("rh-salary-panel").addEventListener("click",e=>{
    if(!rhResultado)return;
    if(e.target.id==="rh-ind-propor"){proporIndividuais();desenharEscaloesRH();return;}
    if(e.target.id==="rh-ind-cancelar"){rhInd=null;desenharEscaloesRH();return;}
    if(e.target.id==="rh-ind-gravar"){gravarIndividuaisRH(e.target);return;}
    if(e.target.id==="rh-manual-limpar"){rhSel={sal:new Set(),lanc:new Set(),mov:new Set()};rhInd=null;desenharEscaloesRH();actualizarTabelaRH();return;}
    if(e.target.id!=="rh-manual-gravar")return;
    if(rhSel.grupo!=null&&rhResultado.grupos[rhSel.grupo]){gravarGrupoRH(rhResultado.grupos[rhSel.grupo],e.target);return;}
    const sel=seleccaoRH(), cmp=rhCore.comparar(sel); if(!cmp.ok){$("rh-salary-status").textContent=cmp.erro;return;}
    const bs=rhCore.blocos(sel.salarios);
    gravarGrupoRH({id:crypto.randomUUID(),tipo:"Manual — "+(bs.length?bs.map(rhCore.nomeBloco).join(" + "):"lançamentos de salário"),salarios:sel.salarios,lancamentos:sel.lancamentos,movimentos:sel.movimentos,valor:cmp.totais.banco},e.target);
  });
  function actualizarTabelaRH(){if(estado.tab==='salarios'&&rhResultado)$("conc-res-body").innerHTML=corpoSalariosRH()||'<tr><td colspan="9" class="empty">Nada nesta lista.</td></tr>';}
  // Seleccionar só um bloco (mês + escalão) dos salários por justificar: substitui a selecção de salários
  function seleccionarBlocoRH(chave){const bl=(rhResultado?.blocos||[]).find(x=>x.chave===chave);if(!bl)return;rhSel={sal:new Set(bl.salarios.map(x=>String(x.id_lancamento))),lanc:rhSel.lanc||new Set(),mov:rhSel.mov||new Set()};rhInd=null;desenharEscaloesRH();actualizarTabelaRH();document.querySelector('[data-rh-bloco="'+CSS.escape(chave)+'"]')?.closest("details")?.setAttribute("open","");$("rh-salary-escaloes").querySelector(".rh-comparacao")?.scrollIntoView({block:"center",behavior:"smooth"});$("rh-salary-status").textContent="Seleccionado: "+rhCore.nomeBloco(bl,rhResultado.comEscalao)+" ("+bl.salarios.length+" salários, "+mt(bl.total/100)+" MT). Escolha agora os débitos do extracto na lista «Extracto».";}
  // Seleccionar uma sugestão para a ver na comparação
  function seleccionarGrupoRH(i){const g=rhResultado?.grupos[i];if(!g)return;rhSel={sal:new Set(),lanc:new Set(),mov:new Set(),grupo:i};desenharEscaloesRH();$("rh-salary-escaloes").querySelector(".rh-comparacao")?.scrollIntoView({block:"nearest",behavior:"smooth"});}
  $("rh-salary-sync").addEventListener("click",()=>sincronizarRH(true));
  $("rh-salary-refresh").addEventListener("click",async()=>{await carregarCatalogoRH(true);});
  // Exact matching criteria, not ranges; ambiguous candidates remain individually reviewable.
  let criterioSugestao="", seleccaoSugestoes=new Set();
  function chaveCriterio(p){return JSON.stringify([p.pontos,p.tipo,p.dias??null,[...p.motivos].sort(),!!p.ambiguo,!!p.diferenca]);}
  function elegivelLote(p){return p.estado==="sugerido"&&!p.diferenca&&!p.ambiguo&&p.tipo==="1:1"&&p.motivos.includes("valor igual")&&!p.motivos.some(t=>/sem data|sem saída|sem Data de Saída|verificar|parecido|diferente|duplicado|abreviado/i.test(t));}
  function gruposSugestoes(){
    const g=new Map();
    for(const p of estado.resultado?.pares||[]){if(p.estado!=="sugerido")continue;const k=chaveCriterio(p);if(!g.has(k))g.set(k,[]);g.get(k).push(p);}
    return g;
  }
  function visiveisSugestoes(){return (estado.resultado?.pares||[]).filter(p=>p.estado==="sugerido"&&(!criterioSugestao||chaveCriterio(p)===criterioSugestao));}
  function actualizarSeleccaoSugestoes(){
    const ps=visiveisSugestoes().filter(elegivelLote), ids=new Set(ps.map(p=>p.mov));
    seleccaoSugestoes=new Set([...seleccaoSugestoes].filter(id=>ids.has(id)));
    const escolhidos=ps.filter(p=>seleccaoSugestoes.has(p.mov)), M=porMov();
    const total=escolhidos.reduce((n,p)=>n+Math.round(Math.abs(M.get(p.mov)?.valor||0)*100),0)/100;
    $("conc-sug-status").textContent=escolhidos.length+" seleccionadas · "+mt(total)+" MT · "+visiveisSugestoes().length+" sugestões visíveis";
    $("conc-sug-confirmar").disabled=!escolhidos.length||estado.desactualizado;
    $("conc-sug-todas").disabled=!ps.length||estado.desactualizado;
    $("conc-sug-limpar").disabled=!escolhidos.length;
  }
  $("conc-sug-criterio").addEventListener("change",e=>{criterioSugestao=e.target.value;seleccaoSugestoes.clear();desenharResultado();});
  $("conc-sug-todas").addEventListener("click",()=>{if(estado.desactualizado)return;seleccaoSugestoes=new Set(visiveisSugestoes().filter(elegivelLote).map(p=>p.mov));desenharResultado();});
  $("conc-sug-limpar").addEventListener("click",()=>{seleccaoSugestoes.clear();desenharResultado();});
  $("conc-res-body").addEventListener("change",e=>{const el=e.target.closest("[data-sug-check]");if(!el||estado.desactualizado)return;const id=el.closest("tr").dataset.mov;if(el.checked)seleccaoSugestoes.add(id);else seleccaoSugestoes.delete(id);actualizarSeleccaoSugestoes();});
  $("conc-sug-confirmar").addEventListener("click",()=>{
    if(estado.desactualizado||estado.tab!=="sugeridos")return;
    const ps=visiveisSugestoes().filter(p=>elegivelLote(p)&&seleccaoSugestoes.has(p.mov)), M=porMov(), P=porPag(), usedM=new Set(), usedP=new Set();
    for(const p of estado.resultado.pares.filter(p=>p.estado!=="sugerido")){for(const id of p.movs||[p.mov])usedM.add(id);for(const id of p.pags)usedP.add(id);}
    for(const p of ps){const m=M.get(p.mov),d=P.get(p.pags[0]);if(!m||!d||p.pags.length!==1||usedM.has(p.mov)||usedP.has(d.id)||estado.gravados.includes(p.mov)||Math.round(Math.abs(m.valor)*100)!==Math.round(Math.abs(d.valor)*100)){alert("Conflito ou valor inválido. Concilie novamente antes de confirmar em lote.");return;}usedM.add(p.mov);usedP.add(d.id);}
    if(!ps.length||!confirm("Confirmar "+ps.length+" sugestões seleccionadas? A gravação na base mãe continua a ser feita em Gravar conciliação."))return;
    for(const p of ps){p.estado="confirmado";estado.confirmados.push(p);}
    seleccaoSugestoes.clear();desenharResultado();
  });
  function desenharResultado() {
    $("rh-salary-panel").hidden = estado.tab !== "salarios";
    const res = estado.resultado;
    $("conc-sug-panel").hidden=estado.tab!=="sugeridos"||!res;
    if (!res) { $("conc-resumo").innerHTML = ""; $("conc-res-head").innerHTML = ""; $("conc-res-body").innerHTML = '<tr><td class="empty">Clique em «Conciliar» para comparar o extracto com as saídas da Tesouraria.</td></tr>'; return; }
    const gravados = new Set(estado.gravados), disponiveis = estado.movimentos.filter((m) => (!estado.idsPeriodo || estado.idsPeriodo.has(m.id)) && !gravados.has(m.id));
    const s = C.resumo(disponiveis, estado.pagamentos, res);
    const tvis = tesourariaVisivel(res), tvisP = porPag(), tvisValor = tvis.reduce((n, id) => n + (tvisP.get(id)?.valor || 0), 0);
    $("conc-resumo").innerHTML = [
      ["Conciliado", s.conciliados + " de " + (s.movimentos - s.encargos) + " movimentos", s.percentagem + "% · " + mt(s.valorConciliado) + " MT" + (s.encargos ? " · sem os encargos bancários" : "")],
      ["Por confirmar", String(s.sugeridos), "sugestões a rever"],
      ["Banco sem correspondência", String(s.bancoSemPar), mt(s.valorBancoSemPar) + " MT"],
      ["Fechos TPA / VD", String(s.fechos), mt(s.valorFechos) + " MT por justificar"],
      ["Encargos bancários", String(s.encargos), mt(s.valorEncargos) + " MT (saldo líquido)"],
      ["Tesouraria sem correspondência", String(tvis.length), mt(tvisValor) + " MT do período sem movimento"],
    ].map(([t, v, d]) => '<div class="metric"><small>' + esc(t) + "</small><strong>" + esc(v) + "</strong><span>" + esc(d) + "</span></div>").join("") +
      (estado.desactualizado ? '<p class="conc-aviso">Os movimentos ou a conta mudaram. Clique em «Conciliar novamente».</p>' : "");
    document.querySelectorAll("[data-conc-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.concTab === estado.tab);
      const n = {conciliados: s.conciliados, sugeridos: s.sugeridos, banco: s.bancoSemPar, encargos: s.encargos, tesouraria: tvis.length, gravados: estado.gravados.length, fechos: s.fechos, salarios: rhResultado?.grupos.length || 0}[b.dataset.concTab];
      b.dataset.n = n;
    });
    const M = porMov(), P = porPag();
    const descPags = (ids) => ids.map((id) => P.get(id)).filter(Boolean);
    const colPar = '<tr><th>Data banco</th><th>Descritivo banco</th><th class="num">Valor</th><th>Requisição / recibo</th><th>Fornecedor / cliente</th><th>Despacho / Ref.</th><th>Data</th><th>Motivos</th><th></th></tr>';
    const linhaPar = (p, botoes) => {
      const original = M.get(p.mov), ms = (p.movs || [p.mov]).map(id => M.get(id)).filter(Boolean), m = p.movs ? {...original, descricao: ms.length + " fecho(s) · " + ms.map(x => dataPt(x.data)+" "+mt(x.valor)).join("; "), valor:ms.reduce((n,x)=>n+x.valor,0)} : original, ps = descPags(p.pags);
      return '<tr data-mov="' + esc(p.mov) + '"><td>' + esc(dataPt(m?.data)) + contaNaLinha(m) + '</td><td class="conc-wrap">' + esc(m?.descricao) + '</td><td class="num">' + esc(mt(Math.abs(m?.valor || 0))) + "</td>" +
        "<td>" + ps.map((x) => esc(x.requisicao)).join("<br>") + '</td><td class="conc-wrap">' + ps.map((x) => esc(x.fornecedor)).join("<br>") + "</td>" +
        "<td>" + ps.map((x) => esc([x.despacho, x.referencia].filter(Boolean).join(" / ") || "—")).join("<br>") + "</td><td>" + ps.map((x) => esc((x.data ? dataPt(x.data) : "sem saída"))).join("<br>") + "</td>" +
        '<td><div class="conc-motivos"><span class="conc-pontos" title="Pontuação (0–100)">' + esc(p.pontos) + "</span>" + p.motivos.map((t) => '<span class="conc-chip">' + esc(curto(t)) + "</span>").join("") + (p.ambiguo ? '<span class="conc-chip amb">outro candidato igual</span>' : "") + "</div></td>" +
        '<td class="conc-acoes">' + botoes + "</td></tr>";
    };
    let head = "", body = "";
    if (estado.tab === "conciliados") {
      head = colPar;
      body = res.pares.filter((p) => p.estado !== "sugerido").map((p) => linhaPar(p, '<button type="button" class="text-btn" data-res="desfazer">Desfazer</button>')).join("");
    } else if (estado.tab === "sugeridos") {
      const grupos=gruposSugestoes(), select=$("conc-sug-criterio");
      if(!grupos.has(criterioSugestao))criterioSugestao="";
      select.replaceChildren(new Option("Todos os critérios ("+res.pares.filter(p=>p.estado==="sugerido").length+")",""),...[...grupos].sort((a,b)=>b[1][0].pontos-a[1][0].pontos).map(([k,ps])=>new Option(ps[0].pontos+" · "+ps[0].motivos.map(curto).join(" · ")+(ps[0].ambiguo?" · ambíguo":"")+" ("+ps.length+")",k)));select.value=criterioSugestao;actualizarSeleccaoSugestoes();
      head = colPar;
      // Pelo nº do cheque com valor diferente: só para rever (a gravação exige a soma igual ao débito). Rejeitar liberta o
      // débito e os pagamentos para «Associar…» com as despesas certas, depois de corrigir o valor ou a referência.
      body = visiveisSugestoes().map((p) => linhaPar(p, (p.diferenca
        ? '<span class="conc-chip amb" title="O nº do cheque é igual mas o valor não: corrija o valor ou a referência na Tesouraria">Valor diferente</span><button type="button" class="text-btn" data-res="rejeitar">Rejeitar</button>'
        : '<button type="button" class="btn btn-primary conc-mini" data-res="confirmar">Confirmar</button><button type="button" class="text-btn" data-res="rejeitar">Rejeitar</button>')+(elegivelLote(p)?'<label class="conc-check"><input type="checkbox" data-sug-check aria-label="Seleccionar sugestão para confirmação em lote" '+(seleccaoSugestoes.has(p.mov)?'checked ':'')+(estado.desactualizado?'disabled':'')+'> Seleccionar</label>':'<span class="note">Revisão individual</span>'))).join("");
    } else if (estado.tab === "salarios") {
      desenharEscaloesRH();
      head='<tr><th>Modalidade / estado</th><th>Colaboradores</th><th>Movimentos</th><th>Valor (MT)</th><th>Acção</th></tr>';
      body=corpoSalariosRH();
      desenharHistoricoRH(); // os grupos já gravados aparecem resumidos no histórico, não linha a linha aqui
    } else if (estado.tab === "fechos") {
      head = '<tr><th>Conta / terminal</th><th>Período e movimentos</th><th>Valor bruto</th><th>VD / empresa</th><th>Diferença</th><th>Acção</th></tr>';
      const livres = new Set(res.fechos || []), docs = new Set(res.tesourariaSemPar);
      const candidatos = (estado.fechoCandidatos || []).filter(p => p.movs.every(id => livres.has(id)) && docs.has(p.pags[0]));
      body = candidatos.map(p => {
        const ms = p.movs.map(id => M.get(id)), vd = P.get(p.pags[0]);
        return '<tr><td>'+esc(ms[0].contaTexto || ms[0].conta || contaSeleccionada().texto)+' / '+esc(p.terminal || "não indicado")+'</td><td>'+esc(ms.map(m=>dataPt(m.data)+" · "+m.descricao+" · "+mt(m.valor)).join("; "))+'</td><td>'+esc(mt(vd.valor))+'</td><td>'+esc(vd.requisicao+" · "+vd.empresa)+'</td><td>0,00</td><td><button class="btn btn-primary conc-mini" type="button" data-res="confirmar-fecho" data-k="'+(estado.fechoCandidatos.indexOf(p))+'">Confirmar VD</button></td></tr>';
      }).join("");
      body += (res.fechos || []).map(id=>M.get(id)).filter(C.fechoTPA).map(m=>'<tr><td>'+esc(m.contaTexto || m.conta || contaSeleccionada().texto)+'</td><td>'+esc(dataPt(m.data)+" · "+m.descricao)+'</td><td>'+esc(mt(m.valor))+'</td><td colspan="3">Fecho por justificar</td></tr>').join("");
    } else if (estado.tab === "banco") {
      const temRecibos = estado.pagamentos.some((p) => p.tipo === "recibo");
      head = '<tr><th>Data</th><th>Descritivo</th><th>Referência</th><th class="num">Débito</th><th class="num">Crédito</th><th></th></tr>';
      body = res.bancoSemPar.map((id) => M.get(id)).filter(Boolean).map((m) => '<tr data-mov="' + esc(m.id) + '"><td>' + esc(dataPt(m.data)) + contaNaLinha(m) + '</td><td class="conc-wrap">' + esc(m.descricao) + "</td><td>" + esc(m.referencia) + '</td><td class="num">' + (m.valor < 0 ? esc(mt(-m.valor)) : "") + '</td><td class="num">' + (m.valor > 0 ? esc(mt(m.valor)) : "") + "</td><td>" +
        (m.valor < 0 || temRecibos ? '<button type="button" class="text-btn" data-res="associar">Associar…</button>' : '<span class="note">Sem recibos na base mãe</span>') + "</td></tr>").join("");
    } else if (estado.tab === "encargos") {
      // Totais por grupo e tipo (e por conta, com todas as contas); cada linha abre o detalhe dos movimentos.
      const movs = (res.encargos || []).map((id) => M.get(id)).filter(Boolean);
      const grupos = C.agruparEncargos(movs), comConta = estado.todasContas;
      head = '<tr><th>Grupo</th><th>Tipo</th>' + (comConta ? "<th>Conta</th>" : "") + '<th class="num">Movimentos</th><th class="num">Valor (MT)</th><th>Período</th><th></th></tr>';
      const total = movs.reduce((t, m) => t + m.valor, 0), nCol = comConta ? 7 : 6;
      body = grupos.map((g) => {
        const k = [g.grupo, g.categoria, g.conta].join("|"), aberto = estado.encAberto.has(k);
        return '<tr class="conc-enc-grupo"><td><b>' + esc(g.grupo) + "</b></td><td>" + esc(g.categoria) + "</td>" + (comConta ? "<td>" + esc(g.conta) + "</td>" : "") +
          '<td class="num">' + g.movimentos + '</td><td class="num">' + esc(mt(g.valor)) + "</td><td>" + esc(dataPt(g.de)) + (g.ate !== g.de ? " a " + esc(dataPt(g.ate)) : "") + "</td>" +
          '<td class="conc-acoes"><button type="button" class="text-btn" data-res="enc-ver" data-k="' + esc(k) + '">' + (aberto ? "Fechar" : "Ver movimentos") + "</button></td></tr>" +
          (aberto ? g.ids.map((id) => M.get(id)).map((m) => '<tr class="conc-enc-mov" data-mov="' + esc(m.id) + '"><td></td><td>' + esc(dataPt(m.data)) + '</td><td colspan="' + (nCol - 5) + '" class="conc-wrap">' + esc(m.descricao) + '</td><td class="num">' + esc(mt(m.valor)) + '</td><td></td><td class="conc-acoes"><button type="button" class="text-btn" data-res="nao-encargo" title="Devolve o movimento a «Banco sem correspondência»">Não é encargo</button></td></tr>').join("") : "");
      }).join("") + (grupos.length ? '<tr class="conc-enc-total"><td colspan="' + (comConta ? 3 : 2) + '"><b>Total</b></td><td class="num"><b>' + movs.length + '</b></td><td class="num"><b>' + esc(mt(total)) + "</b></td><td colspan=\"2\"></td></tr>" : "");
    } else if (estado.tab === "gravados") {
      const porMovBase = new Map();
      for (const l of conciliacoesBase()) porMovBase.set(String(l.ID_Movimento), (porMovBase.get(String(l.ID_Movimento)) || []).concat([l]));
      head = '<tr><th>Data banco</th><th>Descritivo banco</th><th class="num">Valor</th><th>Documento(s)</th><th>Tipo</th><th>Método</th><th>Por / quando</th><th></th></tr>';
      body = estado.gravados.map((id) => M.get(id)).filter(Boolean).map((m) => { const ls = porMovBase.get(m.idBase) || [];
        return '<tr data-mov="' + esc(m.id) + '"><td>' + esc(dataPt(m.data)) + '</td><td class="conc-wrap">' + esc(m.descricao) + '</td><td class="num">' + esc(mt(Math.abs(m.valor))) + "</td><td>" + ls.map((l) => esc(l.Documento || l.ID_Documento) + " (" + esc(mt(l.Valor)) + ")").join("<br>") + "</td><td>" + esc([...new Set(ls.map((l) => l.Tipo_Documento))].join(", ")) + "</td><td>" + esc([...new Set(ls.map((l) => l.Metodo))].join(", ")) + "</td><td>" + esc([...new Set(ls.map((l) => l.Utilizador).filter(Boolean))].join(", ") || "—") + (ls[0]?.Data_Importacao ? "<br><small>" + esc(dataPt(isoQualquer(ls[0].Data_Importacao))) + "</small>" : "") + '</td><td class="conc-acoes"><button type="button" class="text-btn" data-res="desfazer-base" title="Remove esta conciliação da base mãe">Desfazer</button></td></tr>'; }).join("");
    } else {
      head = '<tr><th>Requisição / recibo</th><th>Fornecedor / cliente</th><th class="num">Valor</th><th>Estado</th><th>Data</th><th>Despacho</th><th>Referência</th><th>Conta</th></tr>';
      body = tesourariaVisivel(res).map((id) => P.get(id)).filter(Boolean).map((p) => "<tr><td>" + esc(p.requisicao) + '</td><td class="conc-wrap">' + esc(p.fornecedor) + '</td><td class="num">' + esc(mt(p.valor)) + "</td><td>" + esc(p.estado) + "</td><td>" + esc((p.data ? dataPt(p.data) : "sem saída")) + "</td><td>" + esc(p.despacho) + "</td><td>" + esc(p.referencia) + "</td><td>" + esc([p.banco, p.conta].filter(Boolean).join(" · ")) + "</td></tr>").join("");
    }
    $("conc-res-head").innerHTML = head;
    $("conc-res-body").innerHTML = body || '<tr><td colspan="9" class="empty">Nada nesta lista.</td></tr>';
    try { lupasNasLinhas(); } catch (e) { console.warn("Investigação", e); }
  }
  document.querySelectorAll("[data-conc-tab]").forEach((b) => b.addEventListener("click", () => { estado.tab = b.dataset.concTab; desenharResultado(); if(estado.tab==="salarios"&&rhApi.ligado()&&!rhCatalogoCarregado&&!rhCatalogoOcupado)carregarCatalogoRH(); }));
  $("conc-res-body").addEventListener("click", (e) => {
    const b = e.target.closest("[data-res]"); if (!b || !estado.resultado) return;
    const mov = b.closest("tr").dataset.mov, res = estado.resultado;
    const par = res.pares.find((p) => p.mov === mov);
    if (b.dataset.res === "gravar-rh") { gravarRH(Number(b.dataset.k),b); return; }
    if (b.dataset.res === "ver-rh") { seleccionarGrupoRH(Number(b.dataset.k)); return; }
    if (b.dataset.res === "sel-bloco") { seleccionarBlocoRH(b.dataset.k); return; }
    if (b.dataset.res === "limpar-sel") { rhSel={sal:new Set(),lanc:new Set(),mov:new Set()}; rhInd=null; desenharEscaloesRH(); actualizarTabelaRH(); return; }
    if (b.dataset.res === "confirmar-fecho") {
      const p = estado.fechoCandidatos?.[Number(b.dataset.k)];
      if (!p || estado.desactualizado || !p.movs.every(id=>(res.fechos || []).includes(id)) || !res.tesourariaSemPar.includes(p.pags[0])) return;
      if (!confirm("Confirma que a VD corresponde a todos os fechos, à empresa, conta e terminal indicados?")) return;
      p.estado = "confirmado"; res.pares.push(p); estado.confirmados.push(p);
      res.fechos = res.fechos.filter(id => !p.movs.includes(id));
      res.tesourariaSemPar = res.tesourariaSemPar.filter(id => !p.pags.includes(id));
    } else if (b.dataset.res === "confirmar" && par && !par.diferenca) {
      par.estado = "confirmado"; estado.confirmados.push(par);
    } else if ((b.dataset.res === "rejeitar" || b.dataset.res === "desfazer") && par) {
      res.pares = res.pares.filter((p) => p !== par);
      estado.confirmados = estado.confirmados.filter((p) => p.mov !== mov);
      if (b.dataset.res === "rejeitar" || par.estado === "automatico") par.pags.forEach((id) => estado.rejeitados.add(mov + "|" + id));
      Object.assign(res, C.separarPendentes(estado.movimentos, [...res.bancoSemPar, ...(res.fechos || []), ...(res.encargos || []), ...(par.movs || [mov])], estado.naoEncargos)); res.tesourariaSemPar.push(...par.pags);
    } else if (b.dataset.res === "associar") { abrirAssociar(mov); return; }
    else if (b.dataset.res === "enc-ver") { const k = b.dataset.k; if (estado.encAberto.has(k)) estado.encAberto.delete(k); else estado.encAberto.add(k); }
    else if (b.dataset.res === "nao-encargo") {
      estado.naoEncargos.add(mov); res.encargos = (res.encargos || []).filter((id) => id !== mov); res.bancoSemPar.push(mov);
      const m = porMov().get(mov); if (m) delete m.encargo;
    }
    else if (b.dataset.res === "desfazer-base") { desfazerBase(mov, b); return; }
    desenharResultado();
  });

  // ---------- Associação manual (1 ou vários pagamentos com a mesma soma) ----------
  // Motivos em etiquetas curtas (o texto completo vai no relatório exportado)
  function curto(t) {
    return t.replace(" no descritivo", "").replace("referência do pagamento", "ref. pagamento").replace("nº de despacho", "despacho")
      .replace("nº de requisição", "requisição").replace(" dia(s) de diferença", " dia(s)").replace("soma de ", "soma ").replace(" pagamentos igual ao débito", " pagamentos");
  }
  let associarMov = null;
  function abrirAssociar(mov) {
    const m = porMov().get(mov); if (!m) return;
    if (C.fechoTPA(m)) { estado.tab = "fechos"; desenharResultado(); return; }
    associarMov = m;
    $("conc-assoc-mov").textContent = dataPt(m.data) + " · " + m.descricao + " · " + mt(Math.abs(m.valor)) + " MT" + (m.valor > 0 ? " (entrada: associar a recibos)" : "");
    $("conc-assoc-filtro").value = "";
    listarAssociar();
    $("conc-associar").showModal();
  }
  function listarAssociar() {
    const P = porPag(), alvo = Math.abs(associarMov.valor), f = $("conc-assoc-filtro").value.trim().toLowerCase();
    const marcados = new Set([...document.querySelectorAll("#conc-assoc-lista input:checked")].map((i) => i.value));
    const credito = associarMov.valor > 0;
    const livres = estado.resultado.tesourariaSemPar.map((id) => P.get(id)).filter((p) => p && p.tipo !== "vd" && (p.tipo === "recibo") === credito)
      .filter((p) => !estado.todasContas || !!estado.docGrupos?.get(p.id)?.has(associarMov.idContaCad)) // só documentos da conta do movimento
      .filter((p) => !f || [p.requisicao, p.fornecedor, p.despacho, p.referencia, mt(p.valor), String(p.valor)].join(" ").toLowerCase().includes(f))
      .sort((a, b) => Math.abs(a.valor - alvo) - Math.abs(b.valor - alvo));
    $("conc-assoc-lista").innerHTML = livres.map((p) => '<label class="conc-assoc-item"><input type="checkbox" value="' + esc(p.id) + '"' + (marcados.has(p.id) ? " checked" : "") + "><span><b>" + esc(mt(p.valor)) + " MT</b> · " + esc(p.requisicao) + " · " + esc(p.fornecedor) + "<br><small>" + esc((p.data ? dataPt(p.data) : "sem saída")) + (p.despacho ? " · despacho " + esc(p.despacho) : "") + (p.referencia ? " · ref. " + esc(p.referencia) : "") + "</small></span></label>").join("") ||
      '<p class="note">Não há ' + (credito ? "recibos" : "pagamentos") + ' sem correspondência neste período. Alargue as datas ou a tolerância e concilie novamente.</p>';
    somaAssociar();
  }
  function somaAssociar() {
    const P = porPag(), ids = [...document.querySelectorAll("#conc-assoc-lista input:checked")].map((i) => i.value);
    const soma = ids.reduce((s, id) => s + (P.get(id)?.valor || 0), 0), alvo = Math.abs(associarMov.valor);
    const igual = Math.round(soma * 100) === Math.round(alvo * 100);
    $("conc-assoc-soma").textContent = ids.length ? "Seleccionado: " + mt(soma) + " MT de " + mt(alvo) + " MT" + (igual ? " ✓" : " — a soma tem de ser igual ao movimento") : "Seleccione um ou mais documentos cuja soma seja igual ao movimento.";
    $("conc-assoc-ok").disabled = !igual;
  }
  $("conc-assoc-lista").addEventListener("change", somaAssociar);
  $("conc-assoc-filtro").addEventListener("input", listarAssociar);
  $("conc-assoc-cancelar").addEventListener("click", () => $("conc-associar").close());
  $("conc-assoc-ok").addEventListener("click", () => {
    const ids = [...document.querySelectorAll("#conc-assoc-lista input:checked")].map((i) => i.value), res = estado.resultado;
    const par = {mov: associarMov.id, pags: ids, pontos: 100, motivos: ["associação manual"], tipo: ids.length > 1 ? "N:1" : "1:1", estado: "confirmado"};
    res.pares.push(par); estado.confirmados.push(par);
    res.bancoSemPar = res.bancoSemPar.filter((id) => id !== associarMov.id);
    res.tesourariaSemPar = res.tesourariaSemPar.filter((id) => !ids.includes(id));
    $("conc-associar").close();
    estado.tab = "conciliados"; desenharResultado();
  });

  // ---------- Exportação ----------
  function nomeFicheiro(ext) {
    const c = contaSeleccionada();
    return ("conciliacao-" + (c.numero || c.id || "conta") + "-" + ($("conc-de").value || "") + "_" + ($("conc-ate").value || "")).replace(/[^\w.\-]+/g, "_") + "." + ext;
  }
  function linhasRelatorio() {
    if (!estado.resultado) { progresso("Concilie antes de exportar.", "conc-erro"); return null; }
    if (estado.desactualizado) { progresso("Os movimentos mudaram desde a última conciliação: clique em «Conciliar novamente» antes de exportar.", "conc-erro"); return null; }
    return C.relatorio(estado.movimentos.filter(m => !estado.idsPeriodo || estado.idsPeriodo.has(m.id)), estado.pagamentos, estado.resultado);
  }
  // Correspondências conciliadas (automáticas, confirmadas e manuais) → base mãe, pelo Power Automate (banco.conciliar).
  async function gravarConciliacao() {
    if (!estado.resultado || estado.desactualizado) { progresso("Concilie antes de gravar.", "conc-erro"); return; }
    if (!escrita()) { progresso("Para gravar, ligue a base de dados e indique o endpoint de escrita do Power Automate (V9).", "conc-erro"); return; }
    const fechados = periodosFechadosNaConciliacao();
    if (fechados.length) { progresso("Período fechado: " + fechados.join(", ") + ". Reabra-o (com motivo) no painel do mês antes de gravar.", "conc-erro"); return; }
    const M = porMov(), P = porPag(), naBase = idsBase(), conta = contaSeleccionada();
    const ligacoes = [], lotesVD = [], semId = [], foraBase = [];
    for (const p of estado.resultado.pares.filter((x) => x.estado !== "sugerido" && !x.diferenca)) {
      if (p.movs) {
        const ms = p.movs.map(id => M.get(id)), vd = P.get(p.pags[0]);
        if (!vd?.idDocumento || ms.length > LOTE_LIG || ms.some(m => !m?.idBase || !naBase.has(m.idBase))) { foraBase.push(p); continue; }
        lotesVD.push(ms.map(m => ({ID_Movimento:m.idBase,Tipo_Documento:"vd",ID_Documento:vd.idDocumento,Documento:vd.requisicao,Valor:m.valor,Valor_Banco:m.valor,Data_Banco:m.data,Descritivo_Banco:m.descricao,Conta:m.conta || conta.numero,Pontos:p.pontos,Motivos:p.motivos.join("; "),Metodo:"confirmado"})));
        continue;
      }
      const m = M.get(p.mov), ps = p.pags.map((id) => P.get(id));
      if (!m || !m.idBase || (consultaTemBase() || sessao.movimentos.length ? !naBase.has(m.idBase) : false)) { foraBase.push(p); continue; }
      if (ps.some((x) => !x || !(x.tipo === "recibo" ? x.idRecibo : x.idDocumento))) { semId.push(p); continue; }
      const metodo = p.motivos.includes("associação manual") ? "manual" : p.estado === "automatico" ? "automatico" : "confirmado";
      for (const x of ps) ligacoes.push({ID_Movimento: m.idBase, Tipo_Documento: x.tipo === "recibo" ? "recibo" : x.tipo === "pagamento" ? "pagamento" : "despesa", ID_Documento: x.tipo === "recibo" ? x.idRecibo : x.idDocumento,
        Documento: String(x.requisicao || "").slice(0, 80), Valor: Math.round(x.valor * 100) / 100, Data_Banco: m.data, Valor_Banco: Math.round(m.valor * 100) / 100,
        Descritivo_Banco: String(m.descricao || "").slice(0, 250), Conta: (estado.todasContas ? m.conta : conta.numero) || m.conta || "", Pontos: p.pontos, Motivos: p.motivos.join("; ").slice(0, 250), Metodo: metodo});
    }
    if (!ligacoes.length && !lotesVD.length) {
      progresso(foraBase.length ? "Grave primeiro o extracto na base mãe (passo 2): as conciliações ligam-se aos movimentos gravados." : semId.length ? "As despesas conciliadas não têm ID_Despesa nem Nr na consulta: não é possível gravá-las." : "Não há correspondências conciliadas para gravar (confirme as sugestões primeiro).", "conc-erro");
      return;
    }
    const b = $("conc-gravar"); b.disabled = true;
    let gravadas = 0;
    try {
      const lotes = [...lotesVD];
      for (let i = 0; i < ligacoes.length; i += LOTE_LIG) lotes.push(ligacoes.slice(i,i+LOTE_LIG));
      for (const lote of lotes) {
        progresso("A gravar a conciliação no Power Automate… " + lote.length + " ligação(ões).", "conc-a-ler");
        const r = await ctx().escrever({operacao: "banco.conciliar", id_pedido: crypto.randomUUID(), ligacoes: lote});
        gravadas += Number(r.ligacoes) || 0;
        sessao.conciliacoes.push(...lote.map((l) => ({...l, ID_Conciliacao: l.Tipo_Documento + "|" + l.ID_Documento + (l.Tipo_Documento === "vd" ? "@" + l.ID_Movimento : "")})));
        window.TES_BASE_DADOS?.registarLigacoes(lote.filter((l) => l.Tipo_Documento === "recibo").map((l) => ({ID_Ligacao: l.ID_Documento + "@" + l.ID_Movimento, ID_Recibo: l.ID_Documento, Data_Banco: l.Data_Banco, Valor: l.Valor, Descritivo_Banco: l.Descritivo_Banco, Conta: l.Conta})));
      }
      estado.confirmados = []; executar(); estado.tab = "gravados"; desenharResultado(); avisarBancos();
      progresso(gravadas + " ligação(ões) gravada(s) na base mãe." + (foraBase.length ? " " + foraBase.length + " correspondência(s) de movimentos ainda não gravados ficaram de fora." : "") + (semId.length ? " " + semId.length + " sem identificação da despesa ficaram de fora." : ""), "conc-ok");
    } catch (e) { progresso(e.message + (gravadas ? " (Já gravadas: " + gravadas + "; repetir é seguro.)" : ""), "conc-erro"); }
    finally { b.disabled = false; }
  }
  $("conc-gravar").addEventListener("click", gravarConciliacao);
  async function desfazerBase(mov, botao) {
    const m = porMov().get(mov);
    if (!m?.idBase || !escrita()) { progresso("Para desfazer na base mãe é preciso o endpoint de escrita do Power Automate.", "conc-erro"); return; }
    const todas = conciliacoesBase(), vdIds = new Set(todas.filter(l => l.ID_Movimento === m.idBase && l.Tipo_Documento === "vd").map(l => l.ID_Documento));
    const gruposRH=new Set(todas.filter(l=>l.ID_Movimento===m.idBase&&l.Tipo_Documento==="salario").map(l=>l.ID_Grupo_Salarial));
    const alvos = [...new Set([m.idBase, ...todas.filter(l=>(l.Tipo_Documento==="vd" && vdIds.has(l.ID_Documento))||(l.Tipo_Documento==="salario"&&gruposRH.has(l.ID_Grupo_Salarial))).map(l=>l.ID_Movimento).filter(Boolean)])];
    if (!confirm((alvos.length > 1 ?  "Será desfeito todo o grupo (" + alvos.length + " movimentos). " : "") + "Remover da base mãe a conciliação deste movimento (" + dataPt(m.data) + ", " + mt(Math.abs(m.valor)) + " MT)?")) return;
    botao.disabled = true;
    try {
      const motivo = (window.prompt("Motivo para desfazer (fica registado no tbl_log com o seu nome):", "") || "").trim();
      if (motivo.length < 5) { progresso("Anulação cancelada: indique um motivo (pelo menos 5 caracteres).", "conc-erro"); botao.disabled = false; return; }
      const r = await ctx().escrever({operacao: "banco.desfazer", id_pedido: crypto.randomUUID(), movimentos: alvos, motivo});
      alvos.forEach(id=>sessao.desfeitos.add(id)); sessao.conciliacoes = sessao.conciliacoes.filter(l=>!alvos.includes(l.ID_Movimento));
      executar(); avisarBancos();
      progresso(String(r.mensagem || "Conciliação removida.") + " O movimento voltou a estar por conciliar.", "conc-ok");
    } catch (e) { progresso(e.message, "conc-erro"); botao.disabled = false; }
  }
  $("conc-csv").addEventListener("click", () => {
    const linhas = linhasRelatorio(); if (!linhas) return;
    const url = URL.createObjectURL(new Blob([C.csv(linhas)], {type: "text/csv;charset=utf-8"}));
    const a = document.createElement("a"); a.href = url; a.download = nomeFicheiro("csv"); a.click(); URL.revokeObjectURL(url);
  });
  $("conc-xlsx").addEventListener("click", async () => {
    const linhas = linhasRelatorio(); if (!linhas) return;
    try { await IMP.exportarExcel(linhas, nomeFicheiro("xlsx")); } catch (e) { progresso(e.message, "conc-erro"); }
  });

  // ---------- Arranque ----------
  function modo() { $("conc-modo").textContent = escrita() ? "Grava na base mãe pelo Power Automate" : ctx().ligado() ? "Consulta ligada · sem endpoint de escrita" : "Modo demonstração · não grava"; }
  document.addEventListener("tes:contexto", () => { preencherContas(); modo(); desenharBase(); invalidar(); desenharMapa(); if (mesAberto) desenharMes(); });
  modo();
  document.querySelector('[data-view="conciliacao"]')?.addEventListener("click", preencherContas);
  preencherContas();
  desenharResultado();
})();
