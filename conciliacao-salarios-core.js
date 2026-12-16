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
  const nomeBloco = (b) => (b.escalao ? b.escalao + "º escalão" : "mês completo") + (b.periodo ? " " + MESES[Number(b.periodo.slice(5, 7)) - 1]?.replace("marco", "março") + " " + b.periodo.slice(0, 4) : "");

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
    return {grupos, pendentes, blocos: blocos(pendentes), comEscalao: rows.some((s) => escalaoDe(s) > 0), movimentosPendentes: ms.filter((m) => !usados.has(m.id))};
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

  const api = {sugerir, grupoManual, blocos, nomeBloco, escalao, escalaoDe, escaloesNoTexto, mesesNoTexto};
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.TES_SALARIOS_CORE = api;
})(typeof window !== "undefined" ? window : globalThis);
