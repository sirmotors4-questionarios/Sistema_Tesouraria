/* Pagamentos e Saídas — motor (sem DOM). Navegador: window.TES_PAGAMENTOS; Node: module.exports (testes).
 *
 *  - Por sair: tudo o que foi despachado e ainda não saiu do banco — despachos espontâneos «Aguardando Saída» e despesas
 *    de despachos agrupados aprovadas (por desembolsar) ou desembolsadas (cheque emitido / transferência ordenada).
 *  - Pagamentos: as saídas registadas (tblPagamentos), com a conta, o meio, a referência, o estado da conciliação e se a
 *    data é provisória (importada do Mapa de Despachos sem extracto).
 *  - Cheques: cada cheque emitido — em circulação (sem débito), debitado ou conciliado — e há quantos dias.
 *  - Sugestão do extracto: o débito da mesma conta e valor (de 3 dias antes a 60 depois da data de referência), ainda
 *    não conciliado; com nº de cheque, o débito com esse nº no descritivo tem prioridade.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TES_PAGAMENTOS = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const cent = (v) => Math.round(Number(v) * 100);
  const MEIOS = Object.freeze(["Cheque", "Transferência", "Débito directo"]);
  function iso(v) {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" && v > 30000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    return m ? m[3] + "-" + m[2] + "-" + m[1] : "";
  }
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const provisoria = (obs) => /provis[oó]ria/i.test(texto(obs)) && !/sa[ií]da confirmada/i.test(texto(obs));

  // Conciliação: conjunto de documentos já ligados a um movimento → {pagamento|ID, despesa|ID} e movimentos usados
  function conciliados(tblConciliacao) {
    const docs = new Map(), movs = new Set();
    for (const c of tblConciliacao || []) {
      const id = texto(c.ID_Conciliacao) || texto(c.Tipo_Documento) + "|" + texto(c.ID_Documento);
      docs.set(id, {movimento: texto(c.ID_Movimento), data: iso(c.Data_Banco), metodo: texto(c.Metodo)});
      movs.add(texto(c.ID_Movimento));
    }
    return {docs, movs};
  }
  function contaInfo(contas, id) {
    const c = (contas || []).find((x) => texto(x.ID_Conta) === texto(id));
    return c ? {idConta: texto(c.ID_Conta), designacao: texto(c.Designacao_Conta), numero: texto(c.Numero_Conta), banco: texto(c.Banco)} : null;
  }

  // ---------- Por sair ----------
  /* registos: despesas do site; despachos: TES_DESPACHOS.despachosDaBase(...). Devolve itens
   * {chave, tipo: "espontaneo"|"agrupado", fase: "por desembolsar"|"emitido"|"aguarda saida", idDespesa, despacho, ...} */
  function porSair(registos, despachos, contas, hoje) {
    const out = [], agrupadas = new Map();
    for (const d of despachos || []) {
      if (d.estado === "Anulado") continue;
      for (const l of d.linhas) {
        if (l.estado === "Retirada") continue;
        agrupadas.set(l.idDespesa, true);
        if (l.estado !== "Aprovada" && l.estado !== "Desembolsada") continue;
        const r = (registos || []).find((x) => texto(x.idDocumento) === l.idDespesa) || {};
        const ref = l.dataDesembolso || d.aprovadoEm || d.data;
        out.push({chave: "agr|" + d.id + "|" + l.idDespesa, tipo: "agrupado", fase: l.estado === "Aprovada" ? "por desembolsar" : "emitido", idDespesa: l.idDespesa, idDespacho: d.id,
          despacho: d.numero, requisicao: l.requisicao || texto(r.requisicao), fornecedor: l.fornecedor || texto(r.fornecedor), empresa: l.empresa || texto(r.empresa), descricao: texto(r.descricao),
          valor: l.valor, conta: l.idConta ? contaInfo(contas, l.idConta) || {idConta: l.idConta, designacao: l.conta} : null, meio: l.meio, referencia: l.referencia,
          dataDespacho: d.data, dataReferencia: ref, diasEspera: ref && hoje ? dias(hoje, ref) : 0, registo: r});
      }
    }
    for (const r of registos || []) {
      const id = texto(r.idDocumento);
      if (chave(r.estado) !== "aguardando saida" || agrupadas.has(id)) continue;
      const ref = iso(r.dataDespacho) || iso(r.data);
      out.push({chave: "esp|" + id, tipo: "espontaneo", fase: "aguarda saida", idDespesa: id, despacho: texto(r.despacho), requisicao: texto(r.requisicao), fornecedor: texto(r.fornecedor),
        empresa: texto(r.empresa), descricao: texto(r.descricao), valor: Number(r.valor) || 0, conta: contaInfo(contas, r.idConta) || (texto(r.banco) ? {idConta: texto(r.idConta), designacao: texto(r.banco)} : null),
        meio: texto(r.meio), referencia: texto(r.referencia), dataDespacho: iso(r.dataDespacho), dataReferencia: ref, diasEspera: ref && hoje ? dias(hoje, ref) : 0, registo: r});
    }
    return out.sort((a, b) => b.diasEspera - a.diasEspera || b.valor - a.valor);
  }

  // ---------- Sugestão pelo extracto ----------
  function indiceDebitos(movimentos, conciliacao) {
    const usados = conciliados(conciliacao).movs, idx = new Map();
    for (const m of movimentos || []) {
      const v = Number(m.Valor);
      if (!(v < 0) || !texto(m.ID_Conta) || usados.has(texto(m.ID_Movimento))) continue;
      const k = texto(m.ID_Conta) + "|" + cent(-v);
      idx.set(k, (idx.get(k) || []).concat([{id: texto(m.ID_Movimento), data: iso(m.Data_Movimento), descricao: texto(m.Descricao), referencia: texto(m.Referencia)}]));
    }
    return idx;
  }
  // itens: [{chave, conta:{idConta}, valor, referencia, dataReferencia}] → Map chave → {movimento, data, porCheque}
  function sugerirDoExtracto(itens, movimentos, conciliacao) {
    const idx = indiceDebitos(movimentos, conciliacao), usados = new Set(), out = new Map();
    const ordem = itens.filter((i) => i.conta?.idConta && i.valor > 0).sort((a, b) => (a.dataReferencia || "").localeCompare(b.dataReferencia || ""));
    for (const i of ordem) {
      const nr = texto(i.referencia).replace(/\D/g, "").replace(/^0+/, "");
      const cand = (idx.get(i.conta.idConta + "|" + cent(i.valor)) || []).filter((m) => m.data && !usados.has(m.id) && (!i.dataReferencia || (dias(m.data, i.dataReferencia) >= -3 && dias(m.data, i.dataReferencia) <= 60)))
        .map((m) => ({...m, porCheque: nr.length >= 3 && (m.descricao + " " + m.referencia).replace(/\D+/g, " ").split(" ").some((x) => x.replace(/^0+/, "") === nr)}))
        .sort((a, b) => (b.porCheque - a.porCheque) || Math.abs(dias(a.data, i.dataReferencia || a.data)) - Math.abs(dias(b.data, i.dataReferencia || b.data)));
      if (cand.length) { usados.add(cand[0].id); out.set(i.chave, cand[0]); }
    }
    return out;
  }

  // ---------- Pagamentos (histórico) ----------
  function pagamentos(tblPagamentos, registos, contas, conciliacao, despachos) {
    const porDespesa = new Map((registos || []).map((r) => [texto(r.idDocumento), r]));
    const {docs} = conciliados(conciliacao);
    const despachoDe = new Map();
    for (const d of despachos || []) if (d.estado !== "Anulado") for (const l of d.linhas) if (l.estado !== "Retirada") despachoDe.set(l.idDespesa, d.numero);
    return (tblPagamentos || []).filter((p) => texto(p.ID_Pagamento) && !/anulad|cancelad|estornad/i.test(texto(p.Estado_Pagamento))).map((p) => {
      const r = porDespesa.get(texto(p.ID_Despesa)) || {};
      const conc = docs.get("pagamento|" + texto(p.ID_Pagamento)) || docs.get("despesa|" + texto(p.ID_Despesa));
      const data = iso(p.Data_Pagamento);
      return {chave: "pag|" + texto(p.ID_Pagamento), idPagamento: texto(p.ID_Pagamento), idDespesa: texto(p.ID_Despesa), data, valor: Number(p.Valor_Pagamento) || 0,
        conta: contaInfo(contas, p.ID_Conta), meio: texto(p.Meio_Pagamento) || texto(r.meio), referencia: texto(p.Referencia_Transaccao) || texto(r.referencia),
        estado: texto(p.Estado_Pagamento), provisoria: provisoria(p.Observacoes) || (!data && /registad/i.test(texto(p.Estado_Pagamento))), confirmado: /confirm/i.test(texto(p.Estado_Pagamento)) && !!data,
        conciliado: !!conc, conciliacao: conc || null, fornecedor: texto(r.fornecedor), requisicao: texto(r.requisicao), empresa: texto(r.empresa), descricao: texto(r.descricao),
        despacho: texto(r.despacho), despachoAgrupado: despachoDe.get(texto(p.ID_Despesa)) || "", dataDespacho: iso(r.dataDespacho), dataReferencia: iso(r.dataDespacho) || data, observacoes: texto(p.Observacoes)};
    }).sort((a, b) => (b.data || "9").localeCompare(a.data || "9"));
  }

  // ---------- Cheques ----------
  function cheques(listaPagamentos, itensPorSair, hoje) {
    const out = [];
    for (const p of listaPagamentos) {
      if (!/cheq/i.test(p.meio) || !texto(p.referencia)) continue;
      const estado = p.conciliado ? "Conciliado" : p.provisoria ? "Data provisória" : p.data ? "Debitado" : "Em circulação";
      out.push({numero: p.referencia, conta: p.conta, valor: p.valor, fornecedor: p.fornecedor, despacho: p.despachoAgrupado || p.despacho, emitido: p.dataDespacho, debitado: p.provisoria ? "" : p.data,
        estado, dias: !p.data || p.provisoria ? (p.dataDespacho && hoje ? dias(hoje, p.dataDespacho) : 0) : 0, origem: p});
    }
    for (const i of itensPorSair) {
      if (i.fase !== "emitido" || !/cheq/i.test(i.meio) || !texto(i.referencia)) continue;
      if (out.some((c) => c.numero === i.referencia && c.conta?.idConta === i.conta?.idConta && c.estado === "Em circulação")) continue;
      out.push({numero: i.referencia, conta: i.conta, valor: i.valor, fornecedor: i.fornecedor, despacho: i.despacho, emitido: i.dataReferencia, debitado: "", estado: "Em circulação",
        dias: i.diasEspera, origem: i});
    }
    return out.sort((a, b) => (a.estado === "Em circulação" ? 0 : 1) - (b.estado === "Em circulação" ? 0 : 1) || b.dias - a.dias || (b.emitido || "").localeCompare(a.emitido || ""));
  }

  // ---------- Resumo ----------
  function resumo(itens, lista, chs, hoje) {
    const soma = (ls) => Math.round(ls.reduce((s, x) => s + (Number(x.valor) || 0), 0) * 100) / 100;
    const mes = (hoje || "").slice(0, 7);
    const doMes = lista.filter((p) => !p.provisoria && p.data.slice(0, 7) === mes);
    const confirmados = lista.filter((p) => !p.provisoria && p.data);
    return {
      porSair: itens.length, valorPorSair: soma(itens),
      porDesembolsar: itens.filter((i) => i.fase === "por desembolsar").length,
      emCirculacao: chs.filter((c) => c.estado === "Em circulação").length, valorEmCirculacao: soma(chs.filter((c) => c.estado === "Em circulação")),
      chequesAntigos: chs.filter((c) => c.estado === "Em circulação" && c.dias > 30).length,
      saidasMes: doMes.length, valorSaidasMes: soma(doMes),
      provisorias: lista.filter((p) => p.provisoria).length, valorProvisorias: soma(lista.filter((p) => p.provisoria)),
      conciliados: confirmados.filter((p) => p.conciliado).length, confirmados: confirmados.length,
      pctConciliado: confirmados.length ? Math.round((confirmados.filter((p) => p.conciliado).length / confirmados.length) * 100) : 0,
    };
  }

  // ---------- Validação de uma saída ----------
  // correcao: a despesa já está paga (só se confirma ou corrige a data; meio, referência e conta são opcionais)
  function validarSaida(s, {correcao = false} = {}) {
    const erros = [];
    if (!iso(s.Data_Saida)) erros.push("indique a data da saída bancária");
    if (correcao) return texto(s.Meio_Pagamento) && MEIOS.indexOf(texto(s.Meio_Pagamento)) < 0 ? erros.concat(["meio inválido"]) : erros;
    if (MEIOS.indexOf(texto(s.Meio_Pagamento)) < 0) erros.push("escolha o meio (cheque, transferência ou débito directo)");
    if (texto(s.Meio_Pagamento) !== "Débito directo" && !texto(s.Referencia)) erros.push(texto(s.Meio_Pagamento) === "Cheque" ? "indique o nº do cheque" : "indique a referência da transferência");
    if (!texto(s.ID_Conta)) erros.push("escolha a conta");
    return erros;
  }

  return Object.freeze({MEIOS, iso, porSair, sugerirDoExtracto, pagamentos, cheques, resumo, validarSaida, conciliados, provisoria});
});
