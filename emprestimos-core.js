/* Empréstimos — núcleo (sem DOM). window.TES_EMPRESTIMOS; também require() nos testes.
 *
 * Réplica do formulário frm_emprestimos (Cadastro · Parcelas · Resumo) com a ligação à liquidez:
 *  - Plano: gerado pelos métodos do formulário (Francês/Price, SAC, Americano, Bullet, Alemão), com carência (só juros),
 *    juros pelos dias do período ÷ base (360, como JurosPeriodo) e imposto de selo sobre os juros; ou importado do banco.
 *  - Nº de parcelas pela periodicidade entre o primeiro pagamento e o vencimento (CalcularParcelas).
 *  - Pagamento de cada parcela: ligações a débitos do extracto (amortização, juros, selo, mora), a despesas pagas por
 *    despacho ou, nos empréstimos a colaboradores, a descontos no salário. Estado da parcela calculado das ligações:
 *    Pendente · Parcial · Pago · Em Atraso · Anulado. Indicadores do empréstimo como ActualizarIndicadores.
 *  - Descobertos / contas correntes: sem plano; os juros devedores ligam-se ao contrato.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (raiz) raiz.TES_EMPRESTIMOS = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  function iso(v) {
    if (typeof v === "number" && v > 1000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v), m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})/);
    return !m ? "" : m[1].length === 4 ? m[1] + "-" + m[2] + "-" + m[3] : m[3] + "-" + m[2] + "-" + m[1];
  }
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const addDias = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  function addMeses(d, n) { // mantém o dia (ajusta ao fim do mês)
    const [y, m, dd] = d.split("-").map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)), ult = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(dd, ult))).toISOString().slice(0, 10);
  }

  const TIPOS = Object.freeze(["Empréstimo bancário", "Descoberto / conta corrente", "Empréstimo a colaborador"]);
  const METODOS = Object.freeze(["Francês (Price)", "SAC", "Americano", "Bullet", "Alemão"]);
  const PERIODOS = Object.freeze({Mensal: {m: 1}, Bimestral: {m: 2}, Trimestral: {m: 3}, Quadrimestral: {m: 4}, Semestral: {m: 6}, Anual: {m: 12}, Semanal: {d: 7}, Quinzenal: {d: 15}, "Diário": {d: 1}});
  const COMPONENTES = Object.freeze(["Prestação", "Capital", "Juros", "Imposto de selo", "Mora", "Desembolso"]);
  const sentido = (tipo) => (/colaborador/.test(chave(tipo)) ? "Concedido" : "Obtido");
  const ehDescoberto = (e) => /descoberto|conta corrente/.test(chave(e.Tipo || e.tipo));
  const periodo = (p) => PERIODOS[texto(p)] || PERIODOS[Object.keys(PERIODOS).find((k) => chave(k) === chave(p)) || ""] || null;
  const proxima = (d, per, k) => (per.m ? addMeses(d, per.m * k) : addDias(d, per.d * k));

  // Nº de parcelas entre o primeiro pagamento e o vencimento (CalcularParcelas do formulário)
  function nParcelas(primeiro, vencimento, periodicidade) {
    const a = iso(primeiro), b = iso(vencimento), per = periodo(periodicidade);
    if (!a || !b || !per || b < a) return 0;
    if (per.d) return Math.floor(dias(b, a) / per.d) + 1;
    const [ya, ma] = a.split("-").map(Number), [yb, mb] = b.split("-").map(Number);
    return Math.floor(((yb - ya) * 12 + (mb - ma)) / per.m) + 1;
  }

  /* plano(e) → [{nr, tipo, data, prestacao, capital, juros, selo, saldo}]
   * e: {Capital, Taxa_Juro (% ao ano), Metodo, Periodicidade, Data_Contratacao, Primeiro_Pagamento, Carencia_Meses,
   *     Data_Vencimento, N_Parcelas?, Imposto_Selo_Pct (sobre juros), Base_Dias (360)} */
  function plano(e) {
    const C = num(e.Capital), taxa = num(e.Taxa_Juro) / 100, base = num(e.Base_Dias) || 360, selo = num(e.Imposto_Selo_Pct) / 100;
    const per = periodo(e.Periodicidade), d0 = iso(e.Data_Contratacao), p1 = iso(e.Primeiro_Pagamento), metodo = texto(e.Metodo);
    if (!(C > 0) || !per || !d0 || !p1) return [];
    const n = metodo === "Bullet" ? 1 : num(e.N_Parcelas) || nParcelas(p1, e.Data_Vencimento, e.Periodicidade);
    if (!(n > 0)) return [];
    const ip = per.m ? (taxa * per.m) / 12 : (taxa * per.d) / base; // taxa do período (para a prestação constante)
    const jurosEntre = (saldo, a, b) => r2(saldo * taxa * Math.max(0, dias(b, a)) / base);
    const out = [];
    let saldo = C, ant = d0, nr = 0;
    const push = (tipo, data, capital, juros) => { capital = r2(capital); juros = r2(juros); saldo = r2(saldo - capital); const s = r2(juros * selo);
      out.push({nr: ++nr, tipo, data, capital, juros, selo: s, prestacao: r2(capital + juros + s), saldo: Math.max(0, saldo)}); ant = data; };
    // Carência: só juros, mensais, até ao primeiro pagamento
    const car = Math.max(0, Math.floor(num(e.Carencia_Meses)));
    for (let k = 1; k <= car; k++) { const d = addMeses(d0, k); if (d >= p1) break; push("Carência", d, 0, jurosEntre(saldo, ant, d)); }
    const datas = metodo === "Bullet" ? [iso(e.Data_Vencimento) || p1] : Array.from({length: n}, (_, k) => proxima(p1, per, k));
    if (metodo === "Francês (Price)") {
      const P = ip > 0 ? (C * ip) / (1 - Math.pow(1 + ip, -n)) : C / n;
      datas.forEach((d, k) => { const j = jurosEntre(saldo, ant, d); push("Normal", d, k === n - 1 ? saldo : Math.min(saldo, P - j), j); });
    } else if (metodo === "SAC") {
      const A = C / n; datas.forEach((d, k) => push("Normal", d, k === n - 1 ? saldo : A, jurosEntre(saldo, ant, d)));
    } else if (metodo === "Americano") {
      datas.forEach((d, k) => push("Normal", d, k === n - 1 ? saldo : 0, jurosEntre(saldo, ant, d)));
    } else if (metodo === "Bullet") {
      push("Normal", datas[0], saldo, jurosEntre(saldo, ant, datas[0]));
    } else if (metodo === "Alemão") {
      // Juros antecipados: na contratação paga-se o juro do 1.º período; a prestação P é constante e inclui o juro
      // antecipado do período seguinte. A_n = P, A_(k-1) = A_k·(1−i).
      const P = ip > 0 ? (C * ip) / (1 - Math.pow(1 - ip, n)) : C / n, A = new Array(n);
      A[n - 1] = P; for (let k = n - 2; k >= 0; k--) A[k] = A[k + 1] * (1 - ip);
      const j0 = r2(C * ip), s0 = r2(j0 * selo);
      out.push({nr: ++nr, tipo: "Juros antecipados", data: d0, capital: 0, juros: j0, selo: s0, prestacao: r2(j0 + s0), saldo: C});
      datas.forEach((d, k) => { const cap = k === n - 1 ? saldo : A[k]; push("Normal", d, cap, P - A[k]); });
    } else return [];
    return out;
  }

  /* Plano do banco colado do Excel/PDF: uma linha por prestação — data; prestação; capital; juros; [selo]
   * Aceita separadores tab/;/espaços múltiplos e números «1.234.567,89» ou «1,234,567.89». */
  function numeroPt(t) {
    t = texto(t).replace(/\s|MT|MZN/gi, ""); if (!t) return NaN;
    if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", "."); else t = t.replace(/,/g, "");
    return Number(t);
  }
  function importarPlano(textoColado) {
    const linhas = [], erros = [];
    texto(textoColado).split(/\r?\n/).forEach((l, i) => {
      if (!l.trim()) return;
      const cel = l.split(/\t|;|\s{2,}/).map((x) => x.trim()).filter(Boolean);
      const d = cel.map(iso).find(Boolean), nums = cel.filter((x) => !iso(x)).map(numeroPt).filter((x) => Number.isFinite(x));
      if (!d) { if (i > 0 || nums.length) erros.push("linha " + (i + 1) + ": sem data"); return; } // 1.ª linha pode ser o cabeçalho
      // Formatos: [nr] prestação capital juros [selo] [saldo] — o nº da parcela (inteiro pequeno) é ignorado
      // Com 4 números: «prestação capital juros selo» se a soma bater; senão «nº prestação capital juros»
      const bate = (x) => x.length >= 3 && Math.abs(x[0] - x[1] - x[2] - (x.length >= 4 ? x[3] : 0)) < 1;
      const temNr = Number.isInteger(nums[0]) && nums[0] < 1000 && (nums.length >= 5 ? !bate(nums) || bate(nums.slice(1)) : nums.length === 4 ? !bate(nums) : false);
      const v = temNr ? nums.slice(1) : nums;
      if (v.length < 3) { erros.push("linha " + (i + 1) + ": faltam valores (prestação, capital, juros)"); return; }
      const [prestacao, capital, juros] = v, selo = v.length >= 4 ? v[3] : Math.max(0, prestacao - capital - juros);
      if (Math.abs(prestacao - capital - juros - selo) >= 1) erros.push("linha " + (i + 1) + ": prestação (" + prestacao + ") ≠ capital + juros + selo (" + r2(capital + juros + selo) + ")");
      linhas.push({data: d, prestacao: r2(prestacao), capital: r2(capital), juros: r2(juros), selo: r2(selo)});
    });
    linhas.sort((a, b) => a.data.localeCompare(b.data));
    const total = r2(linhas.reduce((s, l) => s + l.capital, 0));
    let saldo = total;
    return {parcelas: linhas.map((l, k) => { saldo = r2(saldo - l.capital); return {nr: k + 1, tipo: l.capital > 0 ? "Normal" : "Carência", ...l, saldo: Math.max(0, saldo)}; }), erros, total};
  }

  // Componente de um débito do banco ligado a um crédito
  function componente(descricao) {
    const t = chave(descricao);
    if (/selo/.test(t)) return "Imposto de selo";
    if (/mora|atraso|remunerat/.test(t)) return "Mora";
    if (/juro/.test(t)) return "Juros";
    if (/amortiz|reembolso/.test(t)) return "Capital";
    if (/desembolso|credito concedido|financiamento concedido/.test(t)) return "Desembolso";
    return "Prestação";
  }
  const ehDebitoDeCredito = (descricao) => /amortiz|juros? cr[eé]dito|pag\.? ?juros|pagamento (de )?cr[eé]dito|presta[cç]|reembolso empr|juros? (mora|remunerat|devedor)|selo (cr[eé]dito|sobre juros)|imp\.? selo cr|regulariza[cç][aã]o de juros/.test(chave(descricao));

  /* estado({emprestimos, parcelas, pagamentos, hoje}) → lista de empréstimos com parcelas e indicadores */
  function estado({emprestimos = [], parcelas = [], pagamentos = [], hoje}) {
    const porEmp = new Map(), pagPorParcela = new Map(), pagPorEmp = new Map();
    for (const p of parcelas) { if (/^sim$/i.test(texto(p.Anulada))) continue; (porEmp.get(texto(p.ID_Emprestimo)) || porEmp.set(texto(p.ID_Emprestimo), []).get(texto(p.ID_Emprestimo))).push(p); }
    for (const g of pagamentos) {
      const e = texto(g.ID_Emprestimo), pa = texto(g.ID_Parcela);
      (pagPorEmp.get(e) || pagPorEmp.set(e, []).get(e)).push(g);
      if (pa) (pagPorParcela.get(pa) || pagPorParcela.set(pa, []).get(pa)).push(g);
    }
    return emprestimos.map((e) => {
      const id = texto(e.ID_Emprestimo), anulado = /anulad/i.test(texto(e.Estado)), desc = ehDescoberto(e);
      const ps = (porEmp.get(id) || []).map((p) => {
        const ligs = pagPorParcela.get(texto(p.ID_Parcela)) || [], val = (c) => r2(ligs.filter((g) => c.includes(texto(g.Componente))).reduce((s, g) => s + num(g.Valor), 0));
        const prest = num(p.Prestacao), pago = val(["Prestação", "Capital", "Juros", "Imposto de selo"]), mora = val(["Mora"]), venc = iso(p.Data_Vencimento);
        // Uma ligação «Prestação» (despesa / transferência) cobre capital e juros pela ordem: juros+selo primeiro, depois capital
        const capPago = Math.min(num(p.Capital), val(["Capital"]) + Math.max(0, val(["Prestação"]) - (num(p.Juros) + num(p.Imposto_Selo) - val(["Juros", "Imposto de selo"]))));
        const ultimo = ligs.map((g) => iso(g.Data)).sort().pop() || "";
        const estadoP = anulado ? "Anulado" : pago >= prest - 1 ? "Pago" : venc && venc < hoje ? (pago > 0 ? "Em Atraso (parcial)" : "Em Atraso") : pago > 0 ? "Parcial" : "Pendente";
        return {id: texto(p.ID_Parcela), nr: num(p.Nr_Parcela), tipo: texto(p.Tipo_Parcela) || "Normal", data: venc, prestacao: r2(prest), capital: r2(num(p.Capital)), juros: r2(num(p.Juros)), selo: r2(num(p.Imposto_Selo)),
          saldo: r2(num(p.Saldo_Capital)), pago, capitalPago: r2(Math.max(0, capPago)), mora, emFalta: r2(Math.max(0, prest - pago)), estado: estadoP, ultimoPagamento: ultimo,
          diasAtraso: estadoP === "Pago" ? Math.max(0, ultimo && venc ? dias(ultimo, venc) : 0) : venc && venc < hoje ? dias(hoje, venc) : 0, ligacoes: ligs, origem: texto(p.Origem)};
      }).sort((a, b) => a.data.localeCompare(b.data) || a.nr - b.nr);
      const ligsEmp = pagPorEmp.get(id) || [];
      const soma = (f) => r2(ps.reduce((s, p) => s + f(p), 0));
      const capital = num(e.Capital), capitalPago = soma((p) => p.capitalPago);
      const prox = ps.find((p) => p.estado !== "Pago" && p.estado !== "Anulado");
      const vencidas = ps.filter((p) => /atraso/i.test(p.estado));
      const jurosLig = r2(ligsEmp.filter((g) => ["Juros", "Imposto de selo", "Mora"].includes(texto(g.Componente))).reduce((s, g) => s + num(g.Valor), 0));
      const liquidado = !anulado && !desc && ps.length > 0 && ps.every((p) => p.estado === "Pago");
      return {id, registo: e, tipo: texto(e.Tipo), sentido: sentido(e.Tipo), descoberto: desc, empresa: texto(e.Empresa), banco: texto(e.Banco), contraparte: texto(e.Contraparte) || texto(e.Banco),
        moeda: texto(e.Moeda) || "MZN", capital: r2(capital), taxa: num(e.Taxa_Juro), metodo: texto(e.Metodo), periodicidade: texto(e.Periodicidade), limite: num(e.Limite), idConta: texto(e.ID_Conta),
        estado: anulado ? "Anulado" : liquidado ? "Liquidado" : vencidas.length ? "Em atraso" : "Activo",
        parcelas: ps, ligacoes: ligsEmp, capitalPago, capitalDivida: desc ? 0 : r2(Math.max(0, capital - capitalPago)),
        jurosPagos: soma((p) => Math.min(p.juros + p.selo, p.pago - p.capitalPago)) + r2(ligsEmp.filter((g) => !texto(g.ID_Parcela) && ["Juros", "Imposto de selo"].includes(texto(g.Componente))).reduce((s, g) => s + num(g.Valor), 0)),
        jurosEmDivida: soma((p) => (p.estado === "Pago" ? 0 : Math.max(0, p.juros + p.selo - Math.max(0, p.pago - p.capitalPago)))),
        mora: r2(ligsEmp.filter((g) => texto(g.Componente) === "Mora").reduce((s, g) => s + num(g.Valor), 0)), encargos: jurosLig,
        totalPago: r2(ligsEmp.filter((g) => texto(g.Componente) !== "Desembolso").reduce((s, g) => s + num(g.Valor), 0)),
        parcelasPagas: ps.filter((p) => p.estado === "Pago").length, parcelasPendentes: ps.filter((p) => p.estado !== "Pago" && p.estado !== "Anulado").length, parcelasVencidas: vencidas.length,
        emAtraso: r2(vencidas.reduce((s, p) => s + p.emFalta, 0)), proxima: prox || null, desembolsado: r2(ligsEmp.filter((g) => texto(g.Componente) === "Desembolso").reduce((s, g) => s + num(g.Valor), 0))};
    });
  }

  /* sugestoes(emp, parcela, {movimentos, contas, conciliados, registos, ligados}) → candidatos para ligar
   * Débitos do banco nas contas da empresa (primeiro a conta do empréstimo e as do mesmo banco) entre 10 dias antes e
   * 45 depois do vencimento, ainda por conciliar, com texto de crédito; e despesas pagas de empréstimo/financiamento. */
  function sugestoes(emp, parcela, {movimentos = [], contas = [], conciliados = new Set(), registos = [], ligados = new Set(), empresas = []} = {}) {
    const idEmp = new Set(empresas.filter((x) => chave(x.Nome_Empresa) === chave(emp.empresa)).map((x) => texto(x.ID_Empresa)));
    const contasEmp = new Map(contas.filter((c) => !idEmp.size || idEmp.has(texto(c.ID_Empresa))).map((c) => [texto(c.ID_Conta), c]));
    const banco = chave(emp.banco), ref = parcela ? parcela.data : "", desde = ref ? addDias(ref, -10) : "", ate = ref ? addDias(ref, 45) : "9999";
    const concedido = emp.sentido === "Concedido";
    const movs = movimentos.filter((m) => {
      const id = texto(m.ID_Movimento), d = iso(m.Data_Movimento), v = num(m.Valor), c = texto(m.ID_Conta);
      if (!id || conciliados.has(id) || ligados.has(id) || !d) return false;
      if (emp.idConta ? c !== emp.idConta && !contasEmp.has(c) : !contasEmp.has(c)) return false;
      if (parcela) { if (d < desde || d > ate || v >= 0) return false; return concedido || ehDebitoDeCredito(m.Descricao) || Math.abs(Math.abs(v) - parcela.prestacao) < 1 || Math.abs(Math.abs(v) - parcela.emFalta) < 1; }
      return concedido ? v < 0 : v > 0 || ehDebitoDeCredito(m.Descricao); // sem parcela: desembolsos (créditos) e juros de descoberto
    }).map((m) => {
      const c = contasEmp.get(texto(m.ID_Conta)) || {}, v = Math.abs(num(m.Valor)), comp = num(m.Valor) > 0 && !concedido ? "Desembolso" : concedido && !parcela ? "Desembolso" : componente(m.Descricao);
      const alvo = parcela ? (comp === "Capital" ? parcela.capital : comp === "Juros" ? parcela.juros : comp === "Imposto de selo" ? parcela.selo : parcela.emFalta) : 0;
      let pontos = 0;
      if (emp.idConta && texto(m.ID_Conta) === emp.idConta) pontos += 40; else if (banco && chave(c.Banco).includes(banco.split(" ")[0])) pontos += 25;
      if (parcela && Math.abs(v - alvo) < 1) pontos += 40; if (parcela && iso(m.Data_Movimento) === parcela.data) pontos += 15; else if (parcela) pontos += Math.max(0, 12 - Math.abs(dias(iso(m.Data_Movimento), parcela.data)) / 3);
      if (ehDebitoDeCredito(m.Descricao)) pontos += 10;
      return {tipo: "movimento", id: texto(m.ID_Movimento), data: iso(m.Data_Movimento), valor: r2(v), descricao: texto(m.Descricao), conta: texto(c.Designacao_Conta) || texto(m.Conta), componente: comp, pontos: Math.round(pontos), confere: parcela ? Math.abs(v - alvo) < 1 : false};
    }).sort((a, b) => b.pontos - a.pontos || a.data.localeCompare(b.data));
    // Mesmo dia com amortização + juros + selo que somam a prestação: marca o grupo
    if (parcela) {
      const porDia = new Map(); movs.forEach((m) => (porDia.get(m.data + "|" + m.conta) || porDia.set(m.data + "|" + m.conta, []).get(m.data + "|" + m.conta)).push(m));
      porDia.forEach((g) => { const s = g.filter((m) => ["Capital", "Juros", "Imposto de selo"].includes(m.componente)).reduce((t, m) => t + m.valor, 0); if (g.length > 1 && Math.abs(s - parcela.emFalta) < 2) g.forEach((m) => { if (["Capital", "Juros", "Imposto de selo"].includes(m.componente)) { m.grupo = true; m.pontos += 30; } }); });
      movs.sort((a, b) => b.pontos - a.pontos || a.data.localeCompare(b.data));
    }
    const desp = (registos || []).filter((r) => texto(r.idDocumento) && !ligados.has(texto(r.idDocumento)) && chave(r.empresa) === chave(emp.empresa) && /^pago$/i.test(texto(r.estado))
      && (concedido ? /emprest/.test(chave(r.descricao + " " + r.categoria)) : /emprest|financiamento|presta[cç]|credito/.test(chave(r.categoria + " " + r.descricao)) || (banco && chave(r.fornecedor).includes(banco.split(" ")[0]))))
      .map((r) => { const d = iso(r.dataSaida) || iso(r.data), v = num(r.valor); return {tipo: "despesa", id: texto(r.idDocumento), data: d, valor: r2(v), descricao: [texto(r.fornecedor), texto(r.descricao)].filter(Boolean).join(" · "), conta: texto(r.banco), componente: parcela ? "Prestação" : concedido ? "Desembolso" : "Prestação",
        pontos: (parcela && Math.abs(v - parcela.emFalta) < 1 ? 50 : 0) + (parcela && d ? Math.max(0, 30 - Math.abs(dias(d, parcela.data))) : 0), confere: parcela ? Math.abs(v - parcela.emFalta) < 1 : false}; })
      .filter((x) => !parcela || (x.data >= addDias(parcela.data, -20) && x.data <= addDias(parcela.data, 60)))
      .sort((a, b) => b.pontos - a.pontos);
    return movs.slice(0, 40).concat(desp.slice(0, 20));
  }

  // Prestações futuras (empréstimos obtidos, não pagas): para a previsão de tesouraria e o orçamento
  function futuras(lista, {desde = "", ate = "9999-12-31", empresa = ""} = {}) {
    const out = [];
    for (const e of lista) {
      if (e.sentido !== "Obtido" || e.estado === "Anulado" || (empresa && e.empresa !== empresa)) continue;
      for (const p of e.parcelas) if (p.estado !== "Pago" && p.estado !== "Anulado" && p.emFalta > 0 && (!desde || p.data >= desde || /atraso/i.test(p.estado)) && p.data <= ate)
        out.push({emprestimo: e.id, banco: e.banco, empresa: e.empresa, data: p.data < desde ? desde : p.data, venc: p.data, valor: p.emFalta, capital: Math.max(0, p.capital - p.capitalPago), juros: r2(p.emFalta - Math.max(0, p.capital - p.capitalPago)), atrasada: /atraso/i.test(p.estado)});
    }
    return out.sort((a, b) => a.data.localeCompare(b.data));
  }

  function resumo(lista, hoje) {
    const act = lista.filter((e) => e.estado !== "Anulado" && e.estado !== "Liquidado"), obt = act.filter((e) => e.sentido === "Obtido" && !e.descoberto), conc = act.filter((e) => e.sentido === "Concedido");
    const f = futuras(lista, {desde: hoje}), em = (d) => r2(f.filter((x) => x.data <= addDias(hoje, d)).reduce((s, x) => s + x.valor, 0));
    const ano = hoje.slice(0, 4);
    return {activos: act.length, capitalDivida: r2(obt.reduce((s, e) => s + e.capitalDivida, 0)), proximos30: em(30), proximos90: em(90), emAtraso: r2(act.reduce((s, e) => s + e.emAtraso, 0)),
      nAtraso: act.filter((e) => e.parcelasVencidas).length, colaboradores: r2(conc.reduce((s, e) => s + e.capitalDivida, 0)), nColaboradores: conc.length,
      jurosAno: r2(lista.flatMap((e) => e.ligacoes).filter((g) => ["Juros", "Imposto de selo", "Mora"].includes(texto(g.Componente)) && iso(g.Data).slice(0, 4) === ano).reduce((s, g) => s + num(g.Valor), 0)),
      moraAno: r2(lista.flatMap((e) => e.ligacoes).filter((g) => texto(g.Componente) === "Mora" && iso(g.Data).slice(0, 4) === ano).reduce((s, g) => s + num(g.Valor), 0))};
  }

  return Object.freeze({TIPOS, METODOS, PERIODOS: Object.keys(PERIODOS), COMPONENTES, nParcelas, plano, importarPlano, componente, ehDebitoDeCredito, estado, sugestoes, futuras, resumo, sentido, ehDescoberto, iso, addMeses, numeroPt});
});
