/* Conciliação de salários (RH ↔ débitos bancários) — lógica pura.
 * Formas de pagamento cobertas, todas sujeitas a confirmação humana:
 *  - Unitário: uma transferência por trabalhador (nome ou NIB no descritivo e valor exacto).
 *  - Unitário colectivo: N transferências salariais do mesmo valor para N salários desse valor.
 *  - Escalões: os salários pagam-se por escalão (1º, 2º, 3º…) e por mês. Um débito em lote, um aprovisionamento
 *    da conta salários ou vários débitos do mesmo dia pagam um ou mais blocos «mês × escalão» inteiros.
 *    O escalão vem da coluna do RH; o descritivo do banco («2º escalão», «Agosto») restringe as combinações.
 *  - Bulk remanescente / parcial: um lote igual a todos os salários restantes ou a um subconjunto único.
 *  - Manual: o utilizador escolhe salários e débitos; os totais têm de ser iguais (validado também no Office Script).
 * Navegador: window.TES_SALARIOS_CORE; Node: module.exports.
 */
(function (root) {
  "use strict";
  const norm = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  const cents = (v) => Math.round(Number(v) * 100);
  const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const ORDINAIS = {primeiro: 1, segundo: 2, terceiro: 3, quarto: 4, quinto: 5, i: 1, ii: 2, iii: 3, iv: 4};

  // Escalão de um salário do RH: aceita «1», «1º», «1º Escalão», «Primeiro», «II»… e os nomes de coluna habituais.
  const CAMPOS_ESCALAO = ["escalao", "escalão", "Escalao", "Escalão", "ESCALAO", "ESCALÃO", "escalao_pagamento", "Escalao_Pagamento", "escalao_salarial"];
  function escalao(v) {
    const t = norm(v).replace(/escalao/g, " ").trim();
    if (!t) return 0;
    const n = t.match(/^(\d{1,2})/);
    if (n) return Number(n[1]);
    const w = t.split(/[\s.ºª°-]+/).find((x) => ORDINAIS[x]);
    return w ? ORDINAIS[w] : 0;
  }
  const escalaoDe = (s) => { for (const k of CAMPOS_ESCALAO) if (s && s[k] != null && String(s[k]).trim() !== "") return escalao(s[k]); return 0; };

  // Escalões e meses citados num descritivo («PAGAMENTO DE SALARIOS 2O ESCALAO SIR REF AO MES DE OUTUBRO»)
  function escaloesNoTexto(t) {
    const s = norm(t), out = new Set();
    for (const m of s.matchAll(/(\d)\s*[oºª°]?\s*(?:e\s*(\d)\s*[oºª°]?\s*)?(?:e\s*(\d)\s*[oºª°]?\s*)?-?\s*escal/g)) [m[1], m[2], m[3]].filter(Boolean).forEach((x) => out.add(Number(x)));
    for (const m of s.matchAll(/\b(primeiro|segundo|terceiro|quarto)\b[\s-]*escal/g)) out.add(ORDINAIS[m[1]]);
    for (const m of s.matchAll(/escal\w*\s+(\d)\b/g)) out.add(Number(m[1]));
    return out;
  }
  function mesesNoTexto(t) { const s = norm(t), out = new Set(); MESES.forEach((m, i) => { if (new RegExp("\\b" + m.slice(0, 3) + "(" + m.slice(3) + ")?\\b").test(s)) out.add(i + 1); }); return out; }

  const LOTE = /\b(bulk|lote|massa|ficheiro|batch)\b/;
  const bulk = (m) => LOTE.test(norm(m.descricao));
  const aprov = (m) => /aprovis/.test(norm(m.descricao));
  const salarial = (m) => /sal[a]?r|vencimento|ordenado|payroll|escal/.test(norm(m.descricao));
  // Transferência individual: fala de salário no singular e não cita escalões (esses são lotes)
  const unit = (m) => { const d = norm(m.descricao); return !bulk(m) && !aprov(m) && !/escal|salarios|vencimentos|ordenados/.test(d) && /salar|vencimento|ordenado|payroll/.test(d); };

  // Blocos «período × escalão» (escalão 0 = o RH não indica o escalão: o bloco é o mês inteiro)
  function blocos(salarios) {
    const mapa = new Map();
    for (const s of salarios) {
      const per = String(s.periodo || ""), esc = escalaoDe(s), k = per + "|" + esc;
      if (!mapa.has(k)) mapa.set(k, {chave: k, periodo: per, escalao: esc, salarios: [], total: 0});
      const b = mapa.get(k); b.salarios.push(s); b.total += cents(s.salario_liquido);
    }
    return [...mapa.values()].sort((a, b) => a.periodo.localeCompare(b.periodo) || a.escalao - b.escalao);
  }
  const nomeBloco = (b, comEscalao) => (b.escalao ? b.escalao + "º escalão" : comEscalao ? "sem escalão" : "mês completo") + (b.periodo ? " " + MESES[Number(b.periodo.slice(5, 7)) - 1]?.replace("marco", "março") + " " + b.periodo.slice(0, 4) : "");

  function combinacoes(lista, alvo, max, aceitar) {
    const out = [];
    const rec = (i, acc, soma) => {
      if (out.length > 1) return;
      if (soma === alvo && acc.length) { if (aceitar(acc)) out.push(acc); return; }
      if (acc.length === max || soma > alvo) return;
      for (let j = i; j < lista.length; j++) rec(j + 1, acc.concat([lista[j]]), soma + lista[j].total);
    };
    rec(0, [], 0);
    return out;
  }

  function sugerir(salarios, movimentos) {
    const rows = salarios.filter((s) => Number.isFinite(Number(s.salario_liquido)) && cents(s.salario_liquido) > 0);
    const ms = movimentos.filter((m) => Number(m.valor) < 0);
    const grupos = [], usados = new Set(), pagos = new Set();
    const add = (tipo, ss, mm, extra = {}) => {
      grupos.push({tipo, salarios: ss, movimentos: mm, valor: ss.reduce((n, s) => n + cents(s.salario_liquido), 0) / 100, ...extra});
      ss.forEach((s) => pagos.add(s.id_lancamento)); mm.forEach((m) => usados.add(m.id));
    };
    // 1. Unitário por nome ou NIB
    for (const s of rows) {
      if (pagos.has(s.id_lancamento)) continue;
      const nome = norm(s.nome), nib = String(s.nib || "").replace(/\D/g, "");
      const casa = (m) => (nome.length >= 8 && norm(m.descricao).includes(nome)) || (nib.length >= 10 && String(m.descricao).replace(/\D/g, "").includes(nib));
      const candidatos = ms.filter((m) => !usados.has(m.id) && !bulk(m) && cents(-m.valor) === cents(s.salario_liquido) && casa(m));
      const iguais = rows.filter((x) => cents(x.salario_liquido) === cents(s.salario_liquido) && ((nome.length >= 8 && norm(x.nome) === nome) || (nib.length >= 10 && String(x.nib || "").replace(/\D/g, "") === nib)));
      if (candidatos.length === 1 && iguais.length === 1) add("Unitário por beneficiário", [s], candidatos);
    }
    // 2. Unitário por valor / colectivo
    const by = new Map();
    for (const s of rows.filter((s) => !pagos.has(s.id_lancamento))) { const k = cents(s.salario_liquido); if (!by.has(k)) by.set(k, []); by.get(k).push(s); }
    for (const [k, ss] of by) { const mm = ms.filter((m) => !usados.has(m.id) && unit(m) && cents(-m.valor) === k); if (mm.length === ss.length) add(ss.length === 1 ? "Unitário por valor" : "Unitário colectivo", ss, mm); }

    // 3. Escalões: um débito paga 1–3 blocos inteiros; ou 2–3 débitos do mesmo dia pagam um bloco
    const livresSal = () => rows.filter((s) => !pagos.has(s.id_lancamento));
    let bs = blocos(livresSal()).filter((b) => b.total > 0);
    const coerente = (m) => {
      const e = escaloesNoTexto(m.descricao), meses = mesesNoTexto(m.descricao);
      return (acc) => (!e.size || acc.every((b) => !b.escalao || e.has(b.escalao))) && (!meses.size || acc.every((b) => !b.periodo || meses.has(Number(b.periodo.slice(5, 7)))));
    };
    const candidatosLote = ms.filter((m) => !usados.has(m.id) && (bulk(m) || aprov(m) || salarial(m)));
    for (const m of candidatosLote.sort((a, b) => a.valor - b.valor)) {
      if (usados.has(m.id)) continue;
      const alvo = cents(-m.valor), ok = coerente(m);
      const c = combinacoes(bs, alvo, 3, ok);
      if (c.length !== 1) continue;
      const acc = c[0], ss = acc.flatMap((b) => b.salarios);
      const forma = aprov(m) ? "Aprovisionamento" : "Lote";
      add(forma + " — " + acc.map(nomeBloco).join(" + "), ss, [m], {escaloes: acc.map((b) => b.chave)});
      const usadas = new Set(acc.map((b) => b.chave)); bs = bs.filter((b) => !usadas.has(b.chave));
    }
    // vários débitos salariais do mesmo dia = um bloco
    const porDia = new Map();
    for (const m of ms.filter((m) => !usados.has(m.id) && (bulk(m) || aprov(m) || salarial(m)))) { const d = String(m.data || ""); if (!porDia.has(d)) porDia.set(d, []); porDia.get(d).push(m); }
    for (const b of [...bs]) {
      const hits = [];
      for (const [, mm] of porDia) {
        const livres = mm.filter((m) => !usados.has(m.id)).map((m) => ({m, total: cents(-m.valor)}));
        for (const acc of combinacoes(livres, b.total, 3, (a) => a.length >= 2)) hits.push(acc);
      }
      if (hits.length === 1) add("Lote em " + hits[0].length + " débitos — " + nomeBloco(b), b.salarios, hits[0].map((x) => x.m), {escaloes: [b.chave]});
    }

    // 4. Bulk remanescente e parcial (sem escalão que os explique)
    const restantes = livresSal(), total = restantes.reduce((n, s) => n + cents(s.salario_liquido), 0);
    const bm = ms.filter((m) => !usados.has(m.id) && bulk(m) && cents(-m.valor) === total);
    if (total > 0 && bm.length === 1) add("Bulk remanescente", restantes, bm);
    for (const m of ms.filter((m) => !usados.has(m.id) && bulk(m))) {
      const ss = livresSal(), alvo = cents(-m.valor);
      if (!ss.length || alvo <= 0 || ss.length > 120) continue;
      const dp = new Map([[0, {count: 1, indices: []}]]); let limite = false;
      for (let i = 0; i < ss.length && !limite; i++) {
        const v = cents(ss[i].salario_liquido);
        for (const [sum, e] of [...dp.entries()]) {
          const next = sum + v; if (next > alvo) continue;
          const old = dp.get(next);
          if (old) dp.set(next, {count: Math.min(2, old.count + e.count), indices: old.indices});
          else dp.set(next, {count: e.count, indices: [...e.indices, i]});
          if (dp.size > 15000) { limite = true; break; }
        }
      }
      const hit = dp.get(alvo);
      if (!limite && hit?.count === 1) add("Bulk parcial", hit.indices.map((i) => ss[i]), [m]);
    }
    const pendentes = livresSal();
    return {grupos, pendentes, blocos: blocos(pendentes), comEscalao: rows.some((s) => escalaoDe(s) > 0), semEscalao: rows.filter((s) => !(escalaoDe(s) > 0)).length, movimentosPendentes: ms.filter((m) => !usados.has(m.id))};
  }

  // Grupo escolhido pelo utilizador: válido só com totais iguais, sem repetições.
  function grupoManual(salarios, movimentos) {
    const ids = new Set(salarios.map((s) => String(s.id_lancamento))), mids = new Set(movimentos.map((m) => String(m.id)));
    const ts = salarios.reduce((n, s) => n + cents(s.salario_liquido), 0), tm = movimentos.reduce((n, m) => n - cents(m.valor), 0);
    const erro = !salarios.length || !movimentos.length ? "Escolha pelo menos um salário e um débito."
      : ids.size !== salarios.length || mids.size !== movimentos.length ? "Há salários ou débitos repetidos."
      : movimentos.some((m) => Number(m.valor) >= 0) ? "Só débitos podem pagar salários."
      : ts !== tm ? "Os totais não coincidem: salários " + (ts / 100).toFixed(2) + " · débitos " + (tm / 100).toFixed(2) + "." : "";
    const bs = blocos(salarios);
    return {ok: !erro, erro, diferenca: (ts - tm) / 100, totalSalarios: ts / 100, totalDebitos: tm / 100,
      grupo: erro ? null : {tipo: "Manual — " + bs.map(nomeBloco).join(" + "), salarios, movimentos, valor: ts / 100, escaloes: bs.map((b) => b.chave)}};
  }

  // Lançamentos da Tesouraria da categoria Salário(s) por conciliar, de uma empresa: as linhas da tblPagamentos
  // da despesa (uma por saída) ou, sem elas, a própria despesa. Pago ou Aguardando Saída.
  const eSalario = (c) => /^salari/.test(norm(c));
  function lancamentosSalariais(registos, tblPagamentos, conciliacoes, empresa) {
    const conc = new Set((conciliacoes || []).map((l) => String(l.Tipo_Documento) + "|" + String(l.ID_Documento)));
    const pags = new Map();
    for (const p of tblPagamentos || []) { if (!p.ID_Pagamento || /anulad|cancelad|estornad/.test(norm(p.Estado_Pagamento))) continue; const k = String(p.ID_Despesa); if (!pags.has(k)) pags.set(k, []); pags.get(k).push(p); }
    const iso = (v) => { if (typeof v === "number" && v > 1000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10); const t = String(v ?? ""), m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return !m ? "" : m[1].length === 4 ? m[1] + "-" + m[2] + "-" + m[3] : m[3] + "-" + m[2] + "-" + m[1]; };
    const out = [];
    for (const r of registos || []) {
      if (!eSalario(r.categoria) || !/^(pago|aguardando saida)$/.test(norm(r.estado)) || (empresa && norm(r.empresa) !== norm(empresa))) continue;
      const id = String(r.idDocumento || ""); if (!id || conc.has("despesa|" + id)) continue;
      const base = {idDespesa: id, descricao: r.descricao || "", fornecedor: r.fornecedor || "", despacho: r.despacho || "", requisicao: r.requisicao || "", observacoes: r.observacoes || "", estado: r.estado, escaloes: [...escaloesNoTexto((r.descricao || "") + " " + (r.observacoes || ""))], meses: [...mesesNoTexto(r.descricao || "")]};
      const ps = pags.get(id) || [];
      if (ps.length) { for (const p of ps) if (!conc.has("pagamento|" + p.ID_Pagamento)) out.push({...base, chave: "pagamento|" + p.ID_Pagamento, tipo: "pagamento", idDocumento: String(p.ID_Pagamento), valor: Number(p.Valor_Pagamento) || 0, data: iso(p.Data_Pagamento) || r.dataSaida || ""}); }
      else out.push({...base, chave: "despesa|" + id, tipo: "despesa", idDocumento: id, valor: Number(r.valor) || 0, data: r.dataSaida || r.dataDespacho || r.data || ""});
    }
    return out.filter((l) => l.valor > 0).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  }

  // Comparação dos três lados escolhidos (RH, lançamentos, banco), em cêntimos
  function comparar({salarios = [], lancamentos = [], movimentos = []} = {}) {
    const rh = salarios.reduce((n, s) => n + cents(s.salario_liquido), 0), la = lancamentos.reduce((n, l) => n + cents(l.valor), 0), ba = movimentos.reduce((n, m) => n - cents(m.valor), 0);
    const par = (a, b, na, nb) => (!na || !nb ? null : {igual: a === b, diferenca: (a - b) / 100});
    const lados = (salarios.length ? 1 : 0) + (lancamentos.length ? 1 : 0);
    const rhBanco = par(rh, ba, salarios.length, movimentos.length), laBanco = par(la, ba, lancamentos.length, movimentos.length), rhLa = par(rh, la, salarios.length, lancamentos.length);
    const ok = movimentos.length > 0 && lados > 0 && (!rhBanco || rhBanco.igual) && (!laBanco || laBanco.igual);
    const porMes = (itens, data) => { const m = new Map(); for (const [k, v] of itens.map(data)) m.set(k, (m.get(k) || 0) + v); return [...m].sort().map(([mes, v]) => ({mes, valor: v / 100})); };
    return {ok, totais: {rh: rh / 100, lancamentos: la / 100, banco: ba / 100}, n: {rh: salarios.length, lancamentos: lancamentos.length, banco: movimentos.length}, rhBanco, laBanco, rhLa,
      meses: {rh: porMes(salarios, (s) => [String(s.periodo || "").slice(0, 7) || "—", cents(s.salario_liquido)]), lancamentos: porMes(lancamentos, (l) => [String(l.data || "").slice(0, 7) || "—", cents(l.valor)]), banco: porMes(movimentos, (m) => [String(m.data || "").slice(0, 7) || "—", -cents(m.valor)])},
      erro: ok ? "" : !movimentos.length ? "Escolha os débitos do banco." : !lados ? "Escolha os salários do RH e/ou os lançamentos de salário." : "Os totais escolhidos não coincidem com o banco."};
  }


  // Histórico das conciliações salariais gravadas (tbl_ConciliacaoBancaria), agrupado por ID_Grupo_Salarial.
  // Um grupo com um só salário é um pagamento individual; os outros mostram-se resumidos e abrem-se para ver os nomes.
  function historico(conciliacoes) {
    const num = (v) => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
    const dataIso = (v) => { if (v instanceof Date) return v.toISOString().slice(0, 10); if (typeof v === "number" && v > 1000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000)).toISOString().slice(0, 10); const t = String(v ?? ""); const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return !m ? "" : m[1].length === 4 ? m[1] + "-" + m[2] + "-" + m[3] : m[3] + "-" + m[2] + "-" + m[1]; };
    const grupos = new Map();
    for (const l of conciliacoes || []) {
      const sal = norm(l.Tipo_Documento) === "salario";
      if (!sal && !l.ID_Grupo_Salarial) continue;
      const k = String(l.ID_Grupo_Salarial || "mov:" + l.ID_Movimento);
      if (!grupos.has(k)) grupos.set(k, {id: k, empresa: "", pagadora: "", metodo: "", periodos: new Set(), gravado: "", movimentos: new Map(), salarios: new Map(), lancamentos: new Map()});
      const g = grupos.get(k), motivos = String(l.Motivos || "");
      if (!g.metodo && motivos) g.metodo = motivos.split(";")[0].trim();
      const pg = motivos.match(/pago pela ([^;]+)/i); if (pg) g.pagadora = pg[1].trim();
      const gi = dataIso(l.Data_Importacao); if (gi > g.gravado) g.gravado = gi;
      if (l.ID_Movimento && !g.movimentos.has(String(l.ID_Movimento))) g.movimentos.set(String(l.ID_Movimento), {id: String(l.ID_Movimento), data: dataIso(l.Data_Banco), valor: Math.abs(num(l.Valor_Banco)), descricao: String(l.Descritivo_Banco || ""), conta: String(l.Conta || "")});
      if (sal) {
        if (l.Empresa_RH) g.empresa = String(l.Empresa_RH);
        if (l.Periodo_RH) g.periodos.add(String(l.Periodo_RH));
        const d = String(l.ID_Documento), x = g.salarios.get(d) || {id: d, codigo: String(l.Codigo_RH || ""), nome: String(l.Documento || "").replace(/^[^·]*·\s*/, ""), periodo: String(l.Periodo_RH || ""), valor: 0};
        x.valor += num(l.Valor); g.salarios.set(d, x);
      } else {
        const d = String(l.Tipo_Documento) + "|" + String(l.ID_Documento), x = g.lancamentos.get(d) || {id: d, tipo: String(l.Tipo_Documento || ""), documento: String(l.Documento || l.ID_Documento || ""), valor: 0};
        x.valor += num(l.Valor); g.lancamentos.set(d, x);
      }
    }
    const r2 = (n) => Math.round(n * 100) / 100;
    return [...grupos.values()].map((g) => {
      const salarios = [...g.salarios.values()].map((x) => ({...x, valor: r2(x.valor)})).sort((a, b) => a.periodo.localeCompare(b.periodo) || a.codigo.localeCompare(b.codigo, "pt", {numeric: true}));
      const movimentos = [...g.movimentos.values()].sort((a, b) => a.data.localeCompare(b.data));
      const lancamentos = [...g.lancamentos.values()].map((x) => ({...x, valor: r2(x.valor)}));
      return {id: g.id, empresa: g.empresa, pagadora: g.pagadora, metodo: g.metodo, gravado: g.gravado, periodos: [...g.periodos].sort(), salarios, movimentos, lancamentos,
        individual: salarios.length <= 1, totais: {salarios: r2(salarios.reduce((n, x) => n + x.valor, 0)), banco: r2(movimentos.reduce((n, m) => n + m.valor, 0)), lancamentos: r2(lancamentos.reduce((n, x) => n + x.valor, 0))}};
    }).sort((a, b) => (b.periodos[0] || "").localeCompare(a.periodos[0] || "") || b.gravado.localeCompare(a.gravado));
  }


  // Conciliação individual: cada salário com um débito próprio do mesmo valor (transferência/cheque, não lote bulk).
  // Janela: desde o 1.º dia do mês do salário até 75 dias depois do fim desse mês. Preferência: nome do colaborador no
  // descritivo, depois a data mais antiga. Cada débito só serve um salário; os meses mais antigos escolhem primeiro.
  function individuais(salarios, movimentos) {
    const dia = (t) => { const m = String(t || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : NaN; };
    const ms = (movimentos || []).filter((m) => Number(m.valor) < 0 && !bulk(m));
    const usados = new Set(), pares = [], semDebito = [];
    const ordem = (salarios || []).slice().sort((a, b) => String(a.periodo || "").localeCompare(String(b.periodo || "")) || String(a.codigo).localeCompare(String(b.codigo), "pt", {numeric: true}));
    for (const s of ordem) {
      const v = cents(s.salario_liquido), per = String(s.periodo || ""), nome = norm(s.nome);
      const ini = /^\d{4}-\d{2}$/.test(per) ? Date.UTC(+per.slice(0, 4), +per.slice(5, 7) - 1, 1) / 86400000 : -Infinity;
      const fim = /^\d{4}-\d{2}$/.test(per) ? Date.UTC(+per.slice(0, 4), +per.slice(5, 7), 0) / 86400000 + 75 : Infinity;
      const temNome = (m) => nome.length >= 8 && norm(m.descricao).includes(nome);
      const cands = ms.filter((m) => !usados.has(m.id) && cents(-m.valor) === v && (() => { const d = dia(m.data); return !Number.isFinite(d) || (d >= ini && d <= fim); })())
        .sort((a, b) => (temNome(b) - temNome(a)) || String(a.data).localeCompare(String(b.data)));
      if (!v || !cands.length) { semDebito.push(s); continue; }
      const m = cands[0]; usados.add(m.id);
      pares.push({salario: s, movimento: m, porNome: temNome(m), alternativas: cands.length - 1});
    }
    return {pares, semDebito};
  }


  // Estado de conciliação por empresa e mês: compara os salários finalizados no RH com os já conciliados na base mãe
  // (tbl_ConciliacaoBancaria, Tipo_Documento «salario», contados por ID_Documento distinto).
  function estadoPeriodos(periodos, conciliacoes) {
    const conc = new Map();
    for (const l of conciliacoes || []) {
      if (norm(l.Tipo_Documento) !== "salario" || !l.Periodo_RH || !l.Empresa_RH) continue;
      const k = norm(l.Empresa_RH) + "|" + String(l.Periodo_RH);
      if (!conc.has(k)) conc.set(k, new Set());
      conc.get(k).add(String(l.ID_Documento));
    }
    const out = new Map();
    for (const p of periodos || []) {
      const per = p.ano + "-" + String(p.mes).padStart(2, "0"), k = norm(p.empresa) + "|" + per;
      const feitos = conc.has(k) ? conc.get(k).size : 0, total = Number(p.finalizados) || 0;
      out.set(p.empresa + "|" + per, {empresa: p.empresa, periodo: per, ano: p.ano, mes: p.mes, finalizados: total, conciliados: feitos,
        estado: total > 0 && feitos >= total ? "conciliado" : feitos > 0 ? "parcial" : "por conciliar"});
    }
    return out;
  }

  // Junta as conciliações individuais (um salário, um débito) do mesmo mês, empresa e pagadora numa só entrada do histórico.
  function agruparIndividuais(grupos) {
    const out = [], juntos = new Map();
    for (const g of grupos || []) {
      if (!g.individual || g.salarios.length !== 1) { out.push(g); continue; }
      const k = g.empresa + "|" + g.periodos.join("+") + "|" + g.pagadora;
      let j = juntos.get(k);
      if (!j) { j = {id: "ind:" + k, tipo: "individuais", empresa: g.empresa, pagadora: g.pagadora, metodo: "Pagamentos individuais", periodos: g.periodos.slice(), gravado: "", individual: false, salarios: [], movimentos: [], lancamentos: [], itens: [], totais: {salarios: 0, banco: 0, lancamentos: 0}}; juntos.set(k, j); out.push(j); }
      const m = g.movimentos[0] || {};
      j.itens.push({...g.salarios[0], data: m.data || "", conta: m.conta || "", descricao: m.descricao || "", valorBanco: m.valor || 0});
      j.salarios.push(g.salarios[0]); j.movimentos.push(...g.movimentos);
      j.totais.salarios = Math.round((j.totais.salarios + g.totais.salarios) * 100) / 100;
      j.totais.banco = Math.round((j.totais.banco + g.totais.banco) * 100) / 100;
      if (g.gravado > j.gravado) j.gravado = g.gravado;
    }
    for (const j of juntos.values()) j.itens.sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.codigo).localeCompare(String(b.codigo), "pt", {numeric: true}));
    return out;
  }

  const api = {estadoPeriodos, agruparIndividuais, individuais, historico, sugerir, grupoManual, lancamentosSalariais, comparar, eSalario, blocos, nomeBloco, escalao, escalaoDe, escaloesNoTexto, mesesNoTexto};
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.TES_SALARIOS_CORE = api;
})(typeof window !== "undefined" ? window : globalThis);
