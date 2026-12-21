/* Orçamento de tesouraria — motor (sem DOM). Navegador: window.TES_ORCAMENTO; Node: module.exports (testes).
 *
 * Estrutura do modelo «SIR ORÇAMENTO»: recebimentos (vendas e prestação de serviços), FSE por centro de custo,
 * gastos com pessoal, investimento, financiamento e impostos, com os resultados intermédios.
 *
 * Realizado (base de caixa), por empresa, linha e mês:
 *  - Saídas: tblPagamentos (data da saída bancária), classificadas pela despesa (Lançamentos: categoria, sector,
 *    regularidade, tipo de custo, fornecedor).
 *  - Entradas: tbl_recebimentos (data de recebimento), pelo tipo de receita, sector e cliente; recibos do PRIMAVERA só
 *    para empresas sem recebimentos na Tesouraria.
 *  - Extracto bancário: só o que não tem documento na Tesouraria e é próprio do banco (encargos bancários, prestações
 *    e juros de empréstimos), e apenas quando o movimento ainda não está conciliado — sem contar duas vezes.
 * Previsão por linha: fixo/recorrente (repete o valor habitual), periódico (anual/semestral/trimestral no mesmo mês),
 * variável (média recente com tendência limitada e sazonalidade quando há 12+ meses) e pontual (não se repete).
 * Cada linha pode ser ajustada à mão (valor mensal ou %), com motivo.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TES_ORCAMENTO = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const num = (v) => { if (typeof v === "number") return Number.isFinite(v) ? v : 0; const n = Number(texto(v).replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const r2 = (v) => Math.round(v * 100) / 100;
  function iso(v) {
    if (v === null || v === undefined || v === "") return "";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === "number" && v > 30000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); if (m) return m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
    return "";
  }
  const anulado = (v) => /anulad|cancelad|estornad/.test(chave(v));
  const mesesEntre = (de, ate) => { const out = []; let [a, m] = de.split("-").map(Number); const [a2, m2] = ate.split("-").map(Number); while (a < a2 || (a === a2 && m <= m2)) { out.push(a + "-" + String(m).padStart(2, "0")); m++; if (m > 12) { m = 1; a++; } } return out; };
  const somaMes = (ym, n) => { let [a, m] = ym.split("-").map(Number); m += n; while (m > 12) { m -= 12; a++; } while (m < 1) { m += 12; a--; } return a + "-" + String(m).padStart(2, "0"); };
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

  // ---------- Estrutura do modelo ----------
  const SECCOES = [
    {id: "REC", nome: "VENDAS E PRESTAÇÃO DE SERVIÇOS", total: "TOTAL DE RECEBIMENTOS", sinal: 1,
      rubricas: ["ARRENDAMENTO DE IMÓVEIS", "VENDA DE IMÓVEIS", "VENDAS DE VEÍCULOS", "ALUGUER DE VIATURAS", "TRANSPORTE DE PASSAGEIROS", "PEÇAS", "OFICINA", "OUTROS SERVIÇOS"]},
    {id: "FSE", nome: "FORNECIMENTOS E SERVIÇOS EXTERNOS (FSE)", total: "TOTAL DOS PAGAMENTOS", sinal: -1,
      rubricas: ["PATRIMÓNIO - CC", "VENDAS - CC", "ALUGUER DE VIATURAS E CARRUAGENS - CC", "OFICINA - CC", "DESPESAS GERAIS", "OUTROS FSE"]},
    {id: "PES", nome: "GASTOS COM PESSOAL", total: "TOTAL DE CUSTOS COM PESSOAL", sinal: -1, rubricas: ["SALÁRIOS E IMPOSTOS RELACIONADOS"]},
    {id: "INV", nome: "ACTIVIDADES DE INVESTIMENTO", total: "TOTAL DE PAGAMENTOS DE INVESTIMENTOS", sinal: -1, rubricas: ["INVESTIMENTOS"]},
    {id: "FIN", nome: "ACTIVIDADES DE FINANCIAMENTO", total: "TOTAL DE PAGAMENTOS DE FINANCIAMENTO", sinal: -1, rubricas: ["PRESTAÇÕES BANCÁRIAS"]},
    {id: "IMP", nome: "IMPOSTOS", total: "TOTAL DE GASTOS COM IMPOSTOS", sinal: -1, rubricas: ["IMPOSTOS E TAXAS"]},
  ];
  // Resultados do modelo (valores positivos = entradas líquidas)
  const RESULTADOS = [
    {id: "R1", nome: "RESULTADO ANTES DE INVESTIMENTOS", depoisDe: "PES", formula: (t) => t.REC - t.FSE - t.PES},
    {id: "R2", nome: "RESULTADO ANTES DE FINANCIAMENTO", depoisDe: "INV", formula: (t) => t.REC - t.FSE - t.PES - t.INV},
    {id: "R3", nome: "RESULTADO OPERACIONAL ANTES DOS IMPOSTOS", depoisDe: "FIN", formula: (t) => t.REC - t.FSE - t.PES - t.INV - t.FIN},
    {id: "R4", nome: "RESULTADO OPERACIONAL DEPOIS DOS IMPOSTOS", depoisDe: "IMP", formula: (t) => t.REC - t.FSE - t.PES - t.INV - t.FIN - t.IMP},
  ];

  // ---------- Classificação ----------
  const tem = (t, re) => re.test(t);
  const EXCLUIR = {seccao: null};
  function classificarSaida(r, texto_) {
    const cat = chave(r.categoria), sec = chave(r.sector), t = chave(texto_ + " " + r.descricao + " " + r.fornecedor), tc = chave(r.tipoCusto);
    if (/fundo maneio/.test(cat) || /acertos? contas/.test(tc) || /transferencia (interna|entre contas)/.test(t)) return {...EXCLUIR, motivo: "movimento interno (fundo de maneio, acertos, transferências entre contas)"};
    if (/^(salarios?|indemnizac|accao social|acção social|saude|subesidio|subsidio)/.test(cat) || (/recursos humanos/.test(sec) && !/impost/.test(cat))) {
      const linha = /salari/.test(cat) ? "Salários Líquidos" : /indemniz/.test(cat) ? "Indemnizações / Rescisão" : /accao social/.test(cat) ? "Acção Social" : /saude/.test(cat) ? "Reembolso Receitas + Assistência Médica" : /subs/.test(cat) ? "Subsídios" : texto(r.categoria) || "Outros (pessoal)";
      return {seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha};
    }
    if (/impost|taxas e contrib/.test(cat)) {
      if (tem(t, /\binss\b|seguranca social/)) return {seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha: "Segurança Social"};
      if (tem(t, /\birps\b/)) return {seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha: "Encargos sobre Remunerações (IRPS)"};
      const linha = tem(t, /\biva\b/) ? "IVA" : tem(t, /\birpc\b/) ? (tem(t, /especial/) ? "Especial por Conta" : tem(t, /por conta/) ? "Por Conta" : "IRPC") : tem(t, /\bispc\b/) ? "ISPC" : tem(t, /autarq|municip|ipra|predial/) ? "Impostos municipais" : "Outros impostos e taxas";
      return {seccao: "IMP", rubrica: "IMPOSTOS E TAXAS", linha};
    }
    if (/investiment|despesas de capital|obras e projectos/.test(cat)) return {seccao: "INV", rubrica: "INVESTIMENTOS", linha: texto(r.fornecedor) || texto(r.categoria)};
    if (/emprestimo|financiamento|pagamento de divida|prestac/.test(cat)) return {seccao: "FIN", rubrica: "PRESTAÇÕES BANCÁRIAS", linha: texto(r.fornecedor) || "Prestações bancárias"};
    const rubrica = /patrimon/.test(sec) ? "PATRIMÓNIO - CC" : /comercial|vendas/.test(sec) ? "VENDAS - CC" : /rodovia|ferrovia|atrelados|publico escolar/.test(sec) ? "ALUGUER DE VIATURAS E CARRUAGENS - CC" : /oficina/.test(sec) ? "OFICINA - CC" : /administra/.test(sec) ? "DESPESAS GERAIS" : "OUTROS FSE";
    return {seccao: "FSE", rubrica, linha: texto(r.categoria) || "Sem categoria"};
  }
  function classificarEntrada(r) {
    const tipo = chave(r.tipoReceita), fonte = chave(r.fonte), sec = chave(r.sector), emp = chave(r.empresa);
    if (/transferencia/.test(fonte + " " + tipo) || /movimentos tecnicos|saldo inicial|ajuste de saldo/.test(fonte + " " + tipo)) return {...EXCLUIR, motivo: "transferência interna / movimento técnico"};
    if (/financiamento|aportes|emprestimos internos/.test(fonte + " " + tipo)) return {...EXCLUIR, motivo: "financiamento obtido (não é receita operacional)"};
    const linha = texto(r.cliente) || texto(r.tipoReceita) || "Sem cliente";
    let rubrica;
    if (/renda de imoveis|aluguer de espacos|armazenagem/.test(tipo) || /patrimon/.test(sec)) rubrica = "ARRENDAMENTO DE IMÓVEIS";
    else if (/venda de activos/.test(tipo)) rubrica = "VENDA DE IMÓVEIS";
    else if (/comercial|vendas/.test(sec) || /vendas/.test(emp)) rubrica = "VENDAS DE VEÍCULOS";
    else if (/parts|pecas/.test(emp + " " + sec + " " + tipo)) rubrica = "PEÇAS";
    else if (/oficina|manutencao a terceiros|cometal/.test(tipo + " " + sec + " " + emp)) rubrica = "OFICINA";
    else if (/bilhet|passes|transportes contratuais|contratos (institucionais|corporativos)|avencas/.test(tipo) || /rodovia|ferrovia/.test(sec)) rubrica = /metrobus/.test(emp) ? "TRANSPORTE DE PASSAGEIROS" : "ALUGUER DE VIATURAS";
    else rubrica = "OUTROS SERVIÇOS";
    return {seccao: "REC", rubrica, linha};
  }
  // Movimentos do extracto que só o banco conhece (sem documento na Tesouraria)
  function classificarMovimento(m, ehEncargo) {
    const t = chave(m.descricao), v = num(m.valor);
    if (v < 0 && ehEncargo) return {seccao: "FSE", rubrica: "OUTROS FSE", linha: "Encargos bancários"};
    if (v < 0 && /prestac|amortiz|emprestimo|juros? (de|do) (credito|emprestimo)|pagamento credito|transferencia pagamento credito/.test(t)) return {seccao: "FIN", rubrica: "PRESTAÇÕES BANCÁRIAS", linha: texto(m.banco) || "Prestações bancárias"};
    return null;
  }

  // ---------- Factos (realizado) ----------
  function empresaOficial(nome, oficiais) {
    const k = chave(nome); if (!k) return "Sem empresa";
    for (const o of oficiais || []) { const ko = chave(o); if (ko === k || ko.replace(/^h(otel)?\.? /, "") === k.replace(/^h(otel)?\.? /, "")) return o; }
    if (/^indigena/.test(k)) return (oficiais || []).find((o) => /^indigena/.test(chave(o))) || texto(nome);
    return texto(nome);
  }
  /* factos({pagamentos, registos, recebimentos, recibos, movimentos, conciliacoes, contas, empresas, ehEncargo})
   * → [{empresa, data, ym, valor (positivo), seccao, rubrica, linha, fonte, regularidade, tipoCusto}] + excluídos. */
  function factos({pagamentos = [], registos = [], recebimentos = [], recibos = [], movimentos = [], conciliacoes = [], contas = [], empresas = [], ehEncargo = () => false} = {}) {
    const oficiais = (empresas || []).map((e) => texto(e.Nome_Empresa ?? e.nome ?? e)).filter(Boolean);
    const out = [], excluidos = [];
    const push = (base, cls, extra) => { if (!cls || !cls.seccao) { excluidos.push({...base, ...extra, motivo: cls?.motivo || "sem classificação"}); return; } out.push({...base, ...cls, ...extra}); };
    const nomeEmp = new Map((empresas || []).map((e) => [texto(e.ID_Empresa), texto(e.Nome_Empresa)]));
    const porDespesa = new Map((registos || []).map((r) => [texto(r.idDocumento), r]));
    for (const p of pagamentos) {
      if (anulado(p.Estado_Pagamento)) continue;
      const d = iso(p.Data_Pagamento), v = num(p.Valor_Pagamento); if (!d || !v) continue;
      const r = porDespesa.get(texto(p.ID_Despesa)) || {};
      push({empresa: empresaOficial(r.empresa, oficiais), data: d, ym: d.slice(0, 7), valor: r2(Math.abs(v)), fonte: "Saída (Tesouraria)", regularidade: texto(r.regularidade), tipoCusto: texto(r.tipoCusto), ref: texto(r.requisicao || p.ID_Despesa), contraparte: texto(r.fornecedor)},
        classificarSaida(r, texto(p.Observacoes)));
    }
    const comTes = new Set();
    for (const r of recebimentos) {
      if (anulado(r.Estado) || /nota de credito|^nc$/.test(chave(r["Tipo Doc Recibo"] ?? r.Tipo))) continue;
      const d = iso(r["Data de Recebimento"] ?? r.Data_Recebimento ?? r["Data de Recibo"]), v = num(r.Valor); if (!d || v <= 0) continue;
      const e = empresaOficial(texto(r.Empresa) || nomeEmp.get(texto(r.ID_Empresa)) || "", oficiais); comTes.add(e);
      push({empresa: e, data: d, ym: d.slice(0, 7), valor: r2(v), fonte: "Recebimento (Tesouraria)", regularidade: chave(r.Categoria).includes("fixa") ? "Mensal" : "", tipoCusto: texto(r.Categoria), ref: texto(r["Factura / Referência"] || r.Recibo), contraparte: texto(r.Cliente)},
        classificarEntrada({tipoReceita: r["Tipo Receita"], fonte: r["Fonte de Receita"], sector: r.Sector, empresa: r.Empresa, cliente: r.Cliente}));
    }
    for (const r of recibos) {
      if (anulado(r.Estado) || /estorn/.test(chave(r.Estorno))) continue;
      const d = iso(r.Data), e = empresaOficial(r.Empresa, oficiais), v = num(r.Valor); if (!d || v <= 0 || comTes.has(e)) continue;
      push({empresa: e, data: d, ym: d.slice(0, 7), valor: r2(v), fonte: "Recibo (PRIMAVERA)", regularidade: "", tipoCusto: "", ref: texto(r.Documento), contraparte: texto(r.Cliente)},
        classificarEntrada({tipoReceita: "", fonte: "", sector: "", empresa: r.Empresa, cliente: r.Cliente}));
    }
    const conc = new Set((conciliacoes || []).map((c) => texto(c.ID_Movimento)));
    const empConta = new Map();
    for (const c of contas || []) empConta.set(texto(c.ID_Conta), empresaOficial(nomeEmp.get(texto(c.ID_Empresa)) || "", oficiais));
    for (const m of movimentos) {
      const id = texto(m.ID_Movimento); if (!id || conc.has(id)) continue;
      const d = iso(m.Data_Movimento), v = num(m.Valor); if (!d || !v) continue;
      const mv = {descricao: texto(m.Descricao), valor: v, banco: texto(m.Banco)};
      const cls = classificarMovimento(mv, ehEncargo(mv)); if (!cls) continue;
      out.push({empresa: empConta.get(texto(m.ID_Conta)) || "Sem empresa", data: d, ym: d.slice(0, 7), valor: r2(Math.abs(v)), fonte: "Extracto bancário", regularidade: "", tipoCusto: "", ref: id, contraparte: texto(m.Descricao), ...cls});
    }
    return {factos: out, excluidos};
  }

  // ---------- Previsão ----------
  const media = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const mediana = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  function declive(ys) { // regressão linear simples (x = 0..n-1)
    const n = ys.length; if (n < 3) return 0;
    const mx = (n - 1) / 2, my = media(ys); let a = 0, b = 0;
    ys.forEach((y, i) => { a += (i - mx) * (y - my); b += (i - mx) * (i - mx); });
    return b ? a / b : 0;
  }
  /* prever(serie, {historico (meses ISO ordenados até ao corte), alvo (meses a prever), regularidade, tipoCusto, crescimento (% anual)})
   * serie: Map ym → valor. Devolve {valores: Map, metodo, explicacao}. */
  function prever(serie, {historico, alvo, regularidade = "", tipoCusto = "", crescimento = 0, forcar = ""} = {}) {
    const vals = historico.map((m) => serie.get(m) || 0);
    const ult12 = vals.slice(-12), ult6 = vals.slice(-6), comValor = ult12.filter((v) => v > 0);
    const out = new Map(), g = (m) => (crescimento ? Math.pow(1 + crescimento / 100, Math.max(0, (Number(m.slice(0, 4)) - Number(historico[historico.length - 1].slice(0, 4))))) : 1);
    const reg = chave(regularidade), fixoDecl = /fix/.test(chave(tipoCusto)) || /mensal/.test(reg);
    if (!comValor.length) { alvo.forEach((m) => out.set(m, 0)); return {valores: out, metodo: "sem histórico", explicacao: "Sem valores nos últimos 12 meses: previsto 0 (ajuste à mão se houver)."}; }
    const ativos = ult12.length, freq = comValor.length / ativos;
    const ult6v = ult6.filter((v) => v > 0), cv = ult6v.length >= 3 ? Math.sqrt(media(ult6v.map((v) => (v - media(ult6v)) ** 2))) / media(ult6v) : 1;
    if (forcar === "variável") return variavel();
    // Periódico: anual / semestral / trimestral, no(s) mesmo(s) mês(es) da última ocorrência
    const per = /anual/.test(reg) ? 12 : /semestral/.test(reg) ? 6 : /trimestral/.test(reg) ? 3 : 0;
    if (per && comValor.length <= Math.ceil(12 / per) + 1) {
      const ocorr = historico.filter((m) => (serie.get(m) || 0) > 0), ultima = ocorr[ocorr.length - 1], v = serie.get(ultima);
      alvo.forEach((m) => { let k = 0, x = ultima; while (x < m && k < 40) { x = somaMes(x, per); k++; } out.set(m, x === m ? r2(v * g(m)) : 0); });
      return {valores: out, metodo: "periódico", explicacao: "Pagamento " + regularidade.toLowerCase() + ": repete " + r2(v).toLocaleString("pt-PT") + " a cada " + per + " meses desde " + ultima + "."};
    }
    // Fixo / recorrente: presente em quase todos os meses com valor estável
    if ((freq >= 0.7 && cv <= 0.12) || (fixoDecl && freq >= 0.5 && cv <= 0.25)) {
      const base = mediana(ult6v.length ? ult6v.slice(-3) : comValor.slice(-3));
      alvo.forEach((m) => out.set(m, r2(base * g(m))));
      return {valores: out, metodo: "fixo", explicacao: "Recorrente e estável (" + Math.round(freq * 100) + "% dos meses, variação " + Math.round(cv * 100) + "%): repete " + r2(base).toLocaleString("pt-PT") + " por mês."};
    }
    // Pontual: poucas ocorrências → não se repete
    if (comValor.length <= 2 && ativos >= 6) {
      alvo.forEach((m) => out.set(m, 0));
      return {valores: out, metodo: "pontual", explicacao: "Só " + comValor.length + " ocorrência(s) em " + ativos + " meses: tratado como pontual (0). Ajuste à mão se for repetir."};
    }
    // Variável: média dos últimos 6 meses (com zeros) + tendência limitada (±1%/mês) + sazonalidade (12+ meses)
    return variavel();
    function variavel() {
    const base = media(ult6), d = declive(ult12), tendMes = base ? Math.max(-0.01, Math.min(0.01, d / base)) : 0;
    const sazonal = historico.length >= 24 && vals.slice(-24, -12).filter((v) => v > 0).length >= 6; // só com um ano anterior completo
    const media12 = media(vals.slice(-12));
    alvo.forEach((m, i) => {
      let v = base * Math.pow(1 + tendMes, i + 1);
      if (sazonal && media12 > 0) { const homologo = serie.get(somaMes(m, -12)) ?? serie.get(somaMes(m, -24)); if (homologo !== undefined) v = v * (0.5 + 0.5 * (homologo / media12)); }
      out.set(m, r2(Math.max(0, v) * g(m)));
    });
    return {valores: out, metodo: forcar ? "agregado" : "variável", explicacao: (forcar ? "Soma das linhas pontuais desta rubrica: " : "") + "Média dos últimos 6 meses " + r2(base).toLocaleString("pt-PT") + (tendMes ? ", tendência " + (tendMes > 0 ? "+" : "") + (tendMes * 100).toFixed(1).replace(".", ",") + "%/mês" : "") + (sazonal ? ", com sazonalidade do ano anterior" : "") + "."};
    }
  }

  /* construir({factos, ano, corte, crescimento, ajustes}) → modelo para o ecrã/exportação.
   * corte: último mês fechado (AAAA-MM). Meses até ao corte = realizado; depois = previsão (no ano do orçamento e no
   * resto do ano corrente). ajustes: Map chaveLinha → {meses: {ym: valor}} | {pct}. */
  function chaveLinha(empresa, seccao, rubrica, linha) { return [empresa, seccao, rubrica, linha].join("|"); }
  function construir({factos: fs = [], ano, corte, crescimento = 0, ajustes = new Map(), empresa = "", fimExtracto = ""} = {}) {
    const primeiro = fs.reduce((m, f) => (!m || f.ym < m ? f.ym : m), "") || corte;
    const historico = mesesEntre(primeiro < somaMes(corte, -35) ? somaMes(corte, -35) : primeiro, corte);
    const mesesAno = mesesEntre(ano + "-01", ano + "-12");
    const prever_ = mesesEntre(somaMes(corte, 1), ano + "-12");
    const linhas = new Map();
    for (const f of fs) {
      if (empresa && f.empresa !== empresa) continue;
      const k = chaveLinha(f.empresa, f.seccao, f.rubrica, f.linha);
      let l = linhas.get(k);
      if (!l) linhas.set(k, l = {id: k, empresa: f.empresa, seccao: f.seccao, rubrica: f.rubrica, linha: f.linha, serie: new Map(), regs: new Map(), tipos: new Map(), fontes: new Map(), n: 0, contrapartes: new Map()});
      l.serie.set(f.ym, r2((l.serie.get(f.ym) || 0) + f.valor)); l.n++;
      if (f.regularidade) l.regs.set(f.regularidade, (l.regs.get(f.regularidade) || 0) + 1);
      if (f.tipoCusto) l.tipos.set(f.tipoCusto, (l.tipos.get(f.tipoCusto) || 0) + 1);
      l.fontes.set(f.fonte, (l.fontes.get(f.fonte) || 0) + 1);
      if (f.contraparte) l.contrapartes.set(f.contraparte, (l.contrapartes.get(f.contraparte) || 0) + f.valor);
    }
    const dominante = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    // Cobertura de cada fonte: último mês com registos «normais» (≥ 20% da mediana mensal). Depois disso a falta de
    // registos (extractos por importar, recebimentos por lançar) não é zero: o histórico da linha acaba aí.
    const cobertura = {};
    {
      const porFonte = new Map();
      for (const f of fs) { const m = porFonte.get(f.fonte) || new Map(); m.set(f.ym, (m.get(f.ym) || 0) + f.valor); porFonte.set(f.fonte, m); }
      porFonte.forEach((m, fonte) => { const vals = [...m.values()].filter((v) => v > 0), md = mediana(vals); const ok = [...m.keys()].filter((k) => k <= corte && m.get(k) >= md * 0.2).sort(); cobertura[fonte] = ok[ok.length - 1] || corte; });
      if (fimExtracto && cobertura["Extracto bancário"] && fimExtracto < cobertura["Extracto bancário"]) cobertura["Extracto bancário"] = fimExtracto;
    }
    const histDe = (l) => { const fim = [...l.fontes.keys()].map((f) => cobertura[f] || corte).sort().pop() || corte; return fim < corte ? historico.filter((m) => m <= fim) : historico; };
    const previsoes = new Map(), pontuais = new Map();
    for (const l of linhas.values()) {
      const p = prever(l.serie, {historico: histDe(l), alvo: prever_, regularidade: dominante(l.regs), tipoCusto: dominante(l.tipos), crescimento});
      previsoes.set(l.id, p);
      if (p.metodo === "pontual") { const k = chaveLinha(l.empresa, l.seccao, l.rubrica, "Pontuais diversos"); const a = pontuais.get(k) || {empresa: l.empresa, seccao: l.seccao, rubrica: l.rubrica, serie: new Map(), linhas: []}; l.serie.forEach((v, m) => a.serie.set(m, r2((a.serie.get(m) || 0) + v))); a.linhas.push(l.linha); pontuais.set(k, a); }
    }
    // As linhas pontuais (0 cada uma) somam-se numa linha «Pontuais diversos» da rubrica, prevista pela média do conjunto
    const extra = new Map();
    for (const [k, a] of pontuais) {
      const p = prever(a.serie, {historico, alvo: prever_, crescimento, forcar: "variável"});
      p.explicacao += " Inclui " + a.linhas.length + " linha(s): " + a.linhas.slice(0, 6).join(", ") + (a.linhas.length > 6 ? "…" : "") + ".";
      extra.set(k, {id: k, empresa: a.empresa, seccao: a.seccao, rubrica: a.rubrica, linha: "Pontuais diversos", serie: new Map(), regs: new Map(), tipos: new Map(), fontes: new Map([["Previsão agregada", 1]]), n: 0, contrapartes: new Map(), agregado: true, previsao: p});
    }
    const lista = [];
    for (const l of [...linhas.values(), ...extra.values()]) {
      const p = l.previsao || previsoes.get(l.id);
      const aj = ajustes.get(l.id);
      const valores = {};
      for (const m of mesesAno) {
        const real = m <= corte ? (l.serie.get(m) || 0) : null;
        let sug = m > corte ? (p.valores.get(m) || 0) : null, orc = sug;
        if (aj && m > corte) { if (aj.meses && aj.meses[m] !== undefined) orc = num(aj.meses[m]); else if (aj.pct) orc = r2(sug * (1 + num(aj.pct) / 100)); }
        valores[m] = {real, sugerido: sug, orcamento: orc};
      }
      lista.push({id: l.id, agregado: !!l.agregado, empresa: l.empresa, seccao: l.seccao, rubrica: l.rubrica, linha: l.linha, metodo: aj ? "manual" : p.metodo, metodoSugerido: p.metodo, explicacao: p.explicacao,
        ajuste: aj || null, valores, historico: historico.map((m) => [m, l.serie.get(m) || 0]), n: l.n, fontes: Object.fromEntries(l.fontes), regularidade: dominante(l.regs), tipoCusto: dominante(l.tipos),
        contrapartes: [...l.contrapartes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([nome, v]) => ({nome, valor: r2(v)}))});
    }
    const ordemS = new Map(SECCOES.map((s, i) => [s.id, i])), ordemR = new Map(SECCOES.flatMap((s) => s.rubricas.map((r, i) => [s.id + "|" + r, i])));
    lista.sort((a, b) => ordemS.get(a.seccao) - ordemS.get(b.seccao) || (ordemR.get(a.seccao + "|" + a.rubrica) ?? 99) - (ordemR.get(b.seccao + "|" + b.rubrica) ?? 99) || total(b) - total(a) || a.linha.localeCompare(b.linha));
    return {ano, corte, meses: mesesAno, linhas: lista, historico, cobertura};
    function total(l) { return Object.values(l.valores).reduce((s, v) => s + (v.real ?? v.orcamento ?? 0), 0); }
  }
  // Valor da célula: realizado quando existe; senão o orçamento (previsão ajustada)
  const valorCelula = (v, modo = "auto") => (modo === "real" ? v.real ?? 0 : modo === "orcamento" ? v.orcamento ?? 0 : v.real ?? v.orcamento ?? 0);
  /* Totais por secção e rubrica, resultados do modelo, por mês e ano. */
  function totais(modelo, modo = "auto") {
    const porMes = {}, porRubrica = {}, porSeccao = {};
    for (const m of modelo.meses) porMes[m] = Object.fromEntries(SECCOES.map((s) => [s.id, 0]));
    for (const l of modelo.linhas) {
      for (const m of modelo.meses) {
        const v = valorCelula(l.valores[m], modo);
        porMes[m][l.seccao] += v;
        const kr = l.seccao + "|" + l.rubrica; (porRubrica[kr] = porRubrica[kr] || {})[m] = r2((porRubrica[kr][m] || 0) + v);
        (porSeccao[l.seccao] = porSeccao[l.seccao] || {})[m] = r2((porSeccao[l.seccao][m] || 0) + v);
      }
    }
    const resultados = {};
    for (const r of RESULTADOS) { resultados[r.id] = {}; for (const m of modelo.meses) resultados[r.id][m] = r2(r.formula(porMes[m])); }
    const ano = (obj) => r2(Object.values(obj || {}).reduce((s, v) => s + v, 0));
    return {porMes, porRubrica, porSeccao, resultados, ano};
  }
  // Saldo de tesouraria projectado: saldo inicial + entradas − saídas, mês a mês
  function saldoProjectado(modelo, saldoInicial, desde) {
    const t = totais(modelo, "auto"); let s = num(saldoInicial); const out = {};
    for (const m of modelo.meses) {
      if (desde && m < desde) { out[m] = null; continue; }
      const p = t.porMes[m];
      const varia = p.REC - p.FSE - p.PES - p.INV - p.FIN - p.IMP;
      out[m] = {inicial: r2(s), variacao: r2(varia), final: r2(s + varia)}; s += varia;
    }
    return out;
  }
  // Linhas para gravar em tbl_Orcamento (meses do ano, um registo por linha × mês)
  function linhasParaGravar(modelo, {versao = "1", estado = "Rascunho"} = {}) {
    const out = [];
    for (const l of modelo.linhas) for (const m of modelo.meses) {
      const v = l.valores[m]; if (v.orcamento === null || v.orcamento === undefined) continue;
      out.push({ID_Orcamento: [l.empresa, modelo.ano, l.seccao, l.rubrica, l.linha, m].join("|"), Empresa: l.empresa, Ano: Number(modelo.ano), Mes: m, Seccao: l.seccao, Rubrica: l.rubrica, Linha: l.linha,
        Valor: r2(v.orcamento), Valor_Sugerido: r2(v.sugerido ?? 0), Metodo: l.metodo, Motivo: l.ajuste?.motivo || "", Versao: versao, Estado: estado});
    }
    return out;
  }
  // Ajustes já gravados (tbl_Orcamento, Metodo «manual») → Map para construir()
  function ajustesDaBase(linhasBase, ano) {
    const m = new Map();
    for (const r of linhasBase || []) {
      if (Number(r.Ano) !== Number(ano) || chave(r.Metodo) !== "manual") continue;
      const k = chaveLinha(texto(r.Empresa), texto(r.Seccao), texto(r.Rubrica), texto(r.Linha));
      const a = m.get(k) || {meses: {}, motivo: texto(r.Motivo)}; a.meses[texto(r.Mes)] = num(r.Valor); m.set(k, a);
    }
    return m;
  }

  return Object.freeze({SECCOES, RESULTADOS, MESES, classificarSaida, classificarEntrada, classificarMovimento, factos, prever, construir, totais, saldoProjectado,
    linhasParaGravar, ajustesDaBase, chaveLinha, mesesEntre, somaMes, empresaOficial, iso, valorCelula});
});
