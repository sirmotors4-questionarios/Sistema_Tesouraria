/* Fundos de maneio — núcleo (sem DOM). window.TES_FUNDOS; também require() nos testes.
 *
 * Como o formulário Despachos → Fundo do Excel da Tesouraria: o fundo vive na tabela Lançamentos.
 *  - Entrega: lançamento da categoria «Fundo Maneio» já Pago (o gestor é «Requisitado Por»).
 *  - Por abrir: entrega paga ainda sem «ID Fundo».
 *  - Fundo: «ID Fundo» FND-<primeiro nome do gestor>-NNNN na entrega e nas despesas; «Estado Fundo» Aberto / Fechado.
 *  - Despesas do fundo: lançamentos com o mesmo «ID Fundo». Candidatas: Pendentes, sem despacho e sem outro fundo.
 *  - Saldo = entregue − despesas.
 * Controlo do Sistema Central (tbl_FundosCiclos, tbl_FundosDocumentos): só justifica a despesa com documento validado;
 * estado Em utilização → Em verificação → Apto para fechar (ou Apto por override) → Fechado; próxima acção.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (raiz) raiz.TES_FUNDOS = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const r2 = (n) => Math.round(n * 100) / 100;
  const ehFundo = (cat) => /^fundo( de)? maneio/.test(chave(cat));
  const SIM = (v) => /^sim$/i.test(texto(v));
  function iso(v) {
    if (typeof v === "number" && v > 1000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v), m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    return !m ? "" : m[1].length === 4 ? m[1] + "-" + m[2] + "-" + m[3] : m[3] + "-" + m[2] + "-" + m[1];
  }
  const idDe = (r) => texto(r.idDocumento);
  const dataDe = (r) => iso(r.data);

  // Próximo código FND-<primeiro nome>-NNNN (como GerarCodigoDespachoComSiglaF)
  function proximoId(gestor, existentes) {
    const prefixo = "FND-" + texto(gestor).split(" ")[0] + "-";
    const n = (existentes || []).reduce((m, f) => (texto(f).indexOf(prefixo) === 0 ? Math.max(m, Number(texto(f).slice(prefixo.length)) || 0) : m), 0) + 1;
    return prefixo + String(n).padStart(4, "0");
  }

  /* montar({registos, ciclos, documentos, tolerancia}) → {fundos, porAbrir, avisos}
   * registos: ctx.registos() (idDocumento, categoria, estado, idFundo, estadoFundo, requisitadoPor, valor, data, empresa, despacho…) */
  function montar({registos = [], ciclos = [], documentos = [], tolerancia = 0} = {}) {
    const cicloDe = new Map(ciclos.map((c) => [texto(c.ID_Fundo), c]));
    const docDe = new Map(documentos.map((d) => [texto(d.ID_Fundo) + "|" + texto(d.ID_Despesa), d]));
    const grupos = new Map(), porAbrir = [], porPagar = [], avisos = [];
    for (const r of registos) {
      const f = texto(r.idFundo);
      if (f) { (grupos.get(f) || grupos.set(f, []).get(f)).push(r); continue; }
      if (ehFundo(r.categoria) && idDe(r) && /^(pendente|aguardando saida)$/.test(chave(r.estado)))
        porPagar.push({id: "", estado: "Por pagar", entrega: r, gestor: texto(r.requisitadoPor), empresa: texto(r.empresa), data: dataDe(r), entregue: r2(num(r.valor)), despesas: [], gasto: 0, saldo: 0,
          justificado: 0, porJustificar: 0, semDocumento: 0, controlo: {}, proximaAccao: texto(r.estado) === "Pendente" ? "Despachar a entrega (Despachos)" : "Registar a saída (Pagamentos e Saídas)"});
      if (ehFundo(r.categoria) && texto(r.estado) === "Pago" && idDe(r))
        porAbrir.push({id: "", estado: "Por abrir", entrega: r, gestor: texto(r.requisitadoPor), empresa: texto(r.empresa), data: dataDe(r), entregue: r2(num(r.valor)), despesas: [], gasto: 0, saldo: r2(num(r.valor)),
          justificado: 0, porJustificar: r2(num(r.valor)), semDocumento: 0, controlo: {}, proximaAccao: texto(r.requisitadoPor) ? "Criar o fundo e juntar as despesas" : "Indicar o gestor (Requisitado Por) na entrega"});
    }
    const fundos = [];
    grupos.forEach((ls, id) => {
      // Entregas: «Fundo Maneio» que passaram por despacho (a inicial e os reforços); se nenhum tiver despacho, o mais
      // antigo. Um «Fundo Maneio» sem despacho dentro do fundo é uma despesa (fundos antigos do formulário).
      const fm = ls.filter((r) => ehFundo(r.categoria)).sort((a, b) => dataDe(a).localeCompare(dataDe(b))), comDes = fm.filter((r) => texto(r.despacho));
      const entregas = comDes.length ? comDes : fm.slice(0, 1), entrega = entregas[0] || null;
      if (!entrega) avisos.push(id + ": sem lançamento «Fundo Maneio» (a entrega).");
      const despesas = ls.filter((r) => !entregas.includes(r)).map((r) => {
        const d = docDe.get(id + "|" + idDe(r)) || {};
        return {registo: r, id: idDe(r), data: dataDe(r), fornecedor: texto(r.fornecedor), descricao: texto(r.descricao), categoria: texto(r.categoria), valor: r2(num(r.valor)),
          documento: texto(d.Documento), documentoOk: texto(d.Documento_OK), observacao: texto(d.Observacao), validadoPor: texto(d.Utilizador)};
      }).sort((a, b) => a.data.localeCompare(b.data));
      const c = cicloDe.get(id) || {};
      const entregue = r2(entregas.length ? entregas.reduce((t, r) => t + num(r.valor), 0) : num(c.Valor_Atribuido)), gasto = r2(despesas.reduce((s, d) => s + d.valor, 0));
      const justificado = r2(despesas.filter((d) => SIM(d.documentoOk)).reduce((s, d) => s + d.valor, 0));
      const semDocumento = despesas.filter((d) => !SIM(d.documentoOk)).length;
      const fechado = ls.some((r) => chave(r.estadoFundo) === "fechado");
      const d0 = entrega ? dataDe(entrega) : iso(c.Data_Entrega);
      for (const d of despesas) { d.antesEntrega = !!(d.data && d0 && d.data < d0); d.outroGestor = !!(texto(d.registo.requisitadoPor) && entrega && chave(d.registo.requisitadoPor) !== chave(entrega.requisitadoPor)); }
      const f = {id, entrega, entregas, gestor: texto(entrega ? entrega.requisitadoPor : c.Gestor), empresa: texto(entrega ? entrega.empresa : c.Empresa), data: entrega ? dataDe(entrega) : iso(c.Data_Entrega),
        entregue, despesas, gasto, saldo: r2(entregue - gasto), justificado, porJustificar: r2(entregue - justificado), semDocumento, fechado, controlo: c,
        valorMinimo: texto(c.Valor_Minimo) ? num(c.Valor_Minimo) : null};
      Object.assign(f, estado(f, tolerancia));
      fundos.push(f);
    });
    fundos.sort((a, b) => (a.fechado - b.fechado) || b.data.localeCompare(a.data));
    porAbrir.sort((a, b) => b.data.localeCompare(a.data));
    // Reforço: entregas por abrir de um gestor que já tem um fundo aberto
    for (const e of porAbrir) e.fundoAbertoDoGestor = fundos.find((f) => !f.fechado && e.gestor && chave(f.gestor) === chave(e.gestor)) || null;
    return {fundos, porAbrir, porPagar, avisos};
  }

  // Estado e próxima acção (fórmulas «Estado» e «Proxima_Accao» do Sistema Central)
  function estado(f, tolerancia = 0) {
    const c = f.controlo || {};
    const override = SIM(c.Override_Reposicao) && texto(c.Motivo_Override_Reposicao).length >= 5 && !!texto(c.Autorizado_Por);
    const overridePorJustificar = SIM(c.Override_Reposicao) && !override;
    const prestado = !!texto(c.Data_Prestacao_Contas), verificado = !!texto(c.Data_Verificacao);
    const apto = prestado && verificado && f.semDocumento === 0 && f.porJustificar <= num(tolerancia);
    let estadoControlo, proximaAccao, motivoNaoApto = "";
    if (f.fechado) { estadoControlo = "Fechado"; proximaAccao = ""; }
    else if (override) { estadoControlo = "Apto por override"; proximaAccao = "Fechar o fundo (override autorizado)"; }
    else if (apto) { estadoControlo = "Apto para fechar"; proximaAccao = "Fechar o fundo e requisitar a reposição"; }
    else if (prestado) { estadoControlo = "Em verificação"; proximaAccao = f.semDocumento > 0 ? "Validar documentos (" + f.semDocumento + " por validar)" : !verificado ? "Registar a verificação" : "Por justificar " + f.porJustificar.toFixed(2); }
    else { estadoControlo = "Em utilização"; proximaAccao = "Aguardar prestação de contas"; }
    if (!f.fechado && !apto) motivoNaoApto = !prestado ? "falta a prestação de contas" : !verificado ? "falta a verificação da Tesouraria" : f.semDocumento ? f.semDocumento + " despesa(s) sem documento válido" : f.porJustificar > num(tolerancia) ? "faltam justificar " + f.porJustificar.toFixed(2) + " MT" : "";
    if (overridePorJustificar) proximaAccao = "Justificar override (motivo e quem autorizou)";
    const alertaMinimo = !f.fechado && f.valorMinimo !== null && f.valorMinimo !== undefined && f.saldo < f.valorMinimo;
    if (alertaMinimo && estadoControlo === "Em utilização") proximaAccao = "Saldo abaixo do mínimo: pedir a prestação de contas";
    return {estado: f.fechado ? "Fechado" : "Aberto", estadoControlo, proximaAccao, apto, override, motivoNaoApto, alertaMinimo, podeFechar: !f.fechado && (apto || override)};
  }

  // Despesas que podem entrar no fundo: Pendentes, sem despacho, sem outro fundo, não «Fundo Maneio».
  // Ordem: mesma empresa, requisitadas pelo gestor, mais perto da data da entrega.
  // Como o formulário: sem nº de requisição (as requisitadas seguem para despacho); comRequisicao mostra também essas.
  function candidatas(registos, fundo, {comRequisicao = false} = {}) {
    const emp = chave(fundo.empresa), gestor = chave(fundo.gestor), d0 = Date.parse(fundo.data || "") || 0;
    return (registos || []).filter((r) => idDe(r) && !texto(r.idFundo) && !ehFundo(r.categoria) && texto(r.estado) === "Pendente" && !texto(r.despacho) && num(r.valor) > 0 && (comRequisicao || !texto(r.requisicao)))
      .map((r) => ({registo: r, id: idDe(r), data: dataDe(r), fornecedor: texto(r.fornecedor), descricao: texto(r.descricao), categoria: texto(r.categoria), empresa: texto(r.empresa), requisitadoPor: texto(r.requisitadoPor), valor: r2(num(r.valor)),
        mesmaEmpresa: chave(r.empresa) === emp, doGestor: !!gestor && chave(r.requisitadoPor) === gestor, semRequisicao: !texto(r.requisicao), requisicao: texto(r.requisicao),
        antesEntrega: !!(fundo.data && dataDe(r) && dataDe(r) < fundo.data)}))
      .sort((a, b) => (b.mesmaEmpresa - a.mesmaEmpresa) || (b.doGestor - a.doGestor) || (Math.abs((Date.parse(a.data) || 0) - d0) - Math.abs((Date.parse(b.data) || 0) - d0)));
  }

  // Filtros do formulário: ano, mês, estado (Por abrir / Aberto / Fechado), gestor, empresa, texto
  function filtrar(lista, {ano = "", mes = "", estado: est = "", gestor = "", empresa = "", busca = ""} = {}) {
    const q = chave(busca);
    return lista.filter((f) => (!ano || f.data.slice(0, 4) === String(ano)) && (!mes || f.data.slice(5, 7) === String(mes).padStart(2, "0"))
      && (!est || f.estado === est || (est === "Por tratar" && (f.estado === "Por abrir" || f.estado === "Aberto"))) && (!gestor || chave(f.gestor) === chave(gestor)) && (!empresa || chave(f.empresa) === chave(empresa))
      && (!q || chave([f.id, f.gestor, f.empresa, ...f.despesas.map((d) => d.fornecedor + " " + d.descricao + " " + d.documento)].join(" ")).includes(q)));
  }

  function resumo(fundos, porAbrir, porPagar = []) {
    const abertos = fundos.filter((f) => !f.fechado);
    return {abertos: abertos.length, entregueAberto: r2(abertos.reduce((s, f) => s + f.entregue, 0)), saldoGestores: r2(abertos.reduce((s, f) => s + Math.max(0, f.saldo), 0)),
      porJustificar: r2(abertos.reduce((s, f) => s + Math.max(0, f.porJustificar), 0)), aptos: abertos.filter((f) => f.podeFechar).length,
      overrides: fundos.filter((f) => f.override).length, porAbrir: porAbrir.length, valorPorAbrir: r2(porAbrir.reduce((s, f) => s + f.entregue, 0)),
      abaixoMinimo: abertos.filter((f) => f.alertaMinimo).length, porPagar: porPagar.length, valorPorPagar: r2(porPagar.reduce((s, f) => s + f.entregue, 0)),
      porVerificar: abertos.filter((f) => f.estadoControlo === "Em verificação").length};
  }

  return Object.freeze({montar, estado, candidatas, filtrar, resumo, proximoId, ehFundo, iso});
});
