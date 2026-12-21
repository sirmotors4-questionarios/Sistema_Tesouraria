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
    {id: "FIN", nome: "ACTIVIDADES DE FINANCIAMENTO", total: "TOTAL DE PAGAMENTOS DE FINANCIAMENTO", sinal: -1, rubricas: ["PRESTAÇÕES BANCÁRIAS", "EMPRÉSTIMOS A COLABORADORES"]},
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
    if (v < 0 && /bulk payment|pagto\.? massa|salari|ordenado/.test(t)) return {seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha: "Salários Líquidos"};
    if (v < 0 && /\binss\b|seguranca social/.test(t)) return {seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha: "Segurança Social"};
    if (v < 0 && /e-?tributac|imposto|\biva\b|\birps\b|\birpc\b|autoridade tributaria|\bat\b/.test(t)) return {seccao: "IMP", rubrica: "IMPOSTOS E TAXAS", linha: /\birps\b/.test(t) ? "IRPS" : /\biva\b/.test(t) ? "IVA" : "Impostos pagos no banco"};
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
    // Movimentos conciliados com salários do RH: o documento é a folha (não há saída na Tesouraria) — conta o banco
    const salarial = new Set((conciliacoes || []).filter((c) => chave(c.Tipo_Documento) === "salario").map((c) => texto(c.ID_Movimento)));
    // Saídas registadas por conta e valor, para não contar o mesmo débito duas vezes (registado mas ainda não conciliado)
    const registadas = new Map();
    for (const p of pagamentos) { if (anulado(p.Estado_Pagamento)) continue; const k = texto(p.ID_Conta) + "|" + Math.round(Math.abs(num(p.Valor_Pagamento)) * 100); (registadas.get(k) || registadas.set(k, []).get(k)).push(iso(p.Data_Pagamento)); }
    const jaRegistado = (conta, v, d) => (registadas.get(conta + "|" + Math.round(Math.abs(v) * 100)) || []).some((x) => x && Math.abs(Date.parse(x) - Date.parse(d)) <= 7 * 86400000);
    const empConta = new Map();
    for (const c of contas || []) empConta.set(texto(c.ID_Conta), empresaOficial(nomeEmp.get(texto(c.ID_Empresa)) || "", oficiais));
    for (const m of movimentos) {
      const id = texto(m.ID_Movimento); if (!id || (conc.has(id) && !salarial.has(id))) continue;
      const d = iso(m.Data_Movimento), v = num(m.Valor); if (!d || !v) continue;
      const mv = {descricao: texto(m.Descricao), valor: v, banco: texto(m.Banco)};
      const cls = salarial.has(id) && v < 0 ? {seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha: "Salários Líquidos"} : classificarMovimento(mv, ehEncargo(mv));
      if (!cls || (!salarial.has(id) && jaRegistado(texto(m.ID_Conta), v, d))) continue;
      out.push({empresa: empConta.get(texto(m.ID_Conta)) || "Sem empresa", data: d, ym: d.slice(0, 7), valor: r2(Math.abs(v)), fonte: "Extracto bancário", regularidade: "", tipoCusto: "", ref: id, conta: texto(m.ID_Conta), contraparte: texto(m.Descricao), ...cls});
    }
    // ---- Conferência com o extracto: o que o banco mostra e a Tesouraria não registou ----
    // Por conta e mês com extracto completo: débitos do banco (sem transferências entre contas do Grupo) − saídas
    // registadas nessa conta (tblPagamentos, todas, incl. fundo de maneio) − débitos próprios do banco já contados.
    // A diferença positiva entra como linha própria, para o realizado espelhar o banco. Créditos: o mesmo por empresa.
    const lacunas = [];
    {
      const mv = (movimentos || []).map((m) => ({id: texto(m.ID_Movimento), conta: texto(m.ID_Conta), d: iso(m.Data_Movimento), v: num(m.Valor)})).filter((m) => m.conta && m.d && m.v);
      // Transferências internas: débito numa conta do Grupo e crédito do mesmo valor noutra conta do Grupo (±2 dias)
      const creditos = new Map(); mv.filter((m) => m.v > 0).forEach((m) => { const k = Math.round(m.v * 100); (creditos.get(k) || creditos.set(k, []).get(k)).push(m); });
      const interno = new Set();
      for (const m of mv.filter((x) => x.v < 0)) {
        const par = (creditos.get(Math.round(-m.v * 100)) || []).find((c) => !interno.has(c.id) && c.conta !== m.conta && Math.abs(Date.parse(c.d) - Date.parse(m.d)) <= 2 * 86400000);
        if (par) { interno.add(m.id); interno.add(par.id); }
      }
      // Meses completos por conta: com movimentos e não o último mês parcial (último movimento antes do dia 25)
      const ultimo = new Map(); mv.forEach((m) => { if (!ultimo.has(m.conta) || m.d > ultimo.get(m.conta)) ultimo.set(m.conta, m.d); });
      const completo = (conta, ym) => { const u = ultimo.get(conta) || ""; return ym < u.slice(0, 7) || (ym === u.slice(0, 7) && Number(u.slice(8, 10)) >= 25); };
      const soma = new Map(), add = (k, campo, v) => { const o = soma.get(k) || {deb: 0, cred: 0, regDeb: 0, regCred: 0, internoDeb: 0, internoCred: 0}; o[campo] += v; soma.set(k, o); };
      for (const m of mv) { const ym = m.d.slice(0, 7); if (!completo(m.conta, ym)) continue; const k = m.conta + "|" + ym; if (interno.has(m.id)) add(k, m.v < 0 ? "internoDeb" : "internoCred", Math.abs(m.v)); else add(k, m.v < 0 ? "deb" : "cred", Math.abs(m.v)); }
      for (const p of pagamentos) { if (anulado(p.Estado_Pagamento)) continue; const d = iso(p.Data_Pagamento), c = texto(p.ID_Conta); if (d && c && soma.has(c + "|" + d.slice(0, 7))) add(c + "|" + d.slice(0, 7), "regDeb", Math.abs(num(p.Valor_Pagamento))); }
      for (const f of out) if (f.fonte === "Extracto bancário" && f.conta && soma.has(f.conta + "|" + f.ym)) add(f.conta + "|" + f.ym, "regDeb", f.valor);
      // Créditos: recebimentos da empresa da conta no mês (muitos recebimentos não indicam a conta)
      const recEmp = new Map(); for (const f of out) if (f.seccao === "REC") recEmp.set(f.empresa + "|" + f.ym, (recEmp.get(f.empresa + "|" + f.ym) || 0) + f.valor);
      const credEmp = new Map(), transporte = new Map();
      // Por ordem cronológica: o que foi registado a mais num mês (saída registada antes de o banco a debitar) abate
      // à diferença dos meses seguintes da mesma conta — diferenças de calendário não são despesas a mais.
      [...soma.keys()].sort((a, b) => a.split("|")[1].localeCompare(b.split("|")[1])).forEach((k) => {
        const o = soma.get(k);
        const [conta, ym] = k.split("|"), e = empConta.get(conta) || "Sem empresa";
        let liq = o.deb - o.regDeb - (transporte.get(conta) || 0);
        transporte.set(conta, liq < 0 ? -liq : 0);
        const gap = r2(Math.max(0, liq));
        lacunas.push({conta, empresa: e, ym, bancoDebitos: r2(o.deb), registadoDebitos: r2(o.regDeb), interno: r2(o.internoDeb), lacuna: gap});
        if (gap > Math.max(1000, o.deb * 0.01)) out.push({empresa: e, data: ym + "-28", ym, valor: gap, fonte: "Diferença extracto", regularidade: "", tipoCusto: "", ref: conta, conta, contraparte: "Débitos do banco sem registo",
          seccao: "FSE", rubrica: "OUTROS FSE", linha: "Saídas do extracto sem registo na Tesouraria", lacuna: true});
        const ke = e + "|" + ym; credEmp.set(ke, (credEmp.get(ke) || 0) + o.cred);
      });
      const transpC = new Map();
      [...credEmp.keys()].sort((a, b) => a.split("|")[1].localeCompare(b.split("|")[1])).forEach((ke) => { const cred = credEmp.get(ke), [e, ym] = ke.split("|"), reg = recEmp.get(ke) || 0;
        const liq = cred - reg - (transpC.get(e) || 0); transpC.set(e, liq < 0 ? -liq : 0); const gap = r2(Math.max(0, liq));
        if (gap > Math.max(1000, cred * 0.01)) out.push({empresa: e, data: ym + "-28", ym, valor: gap, fonte: "Diferença extracto", regularidade: "", tipoCusto: "", ref: e, contraparte: "Créditos do banco sem registo",
          seccao: "REC", rubrica: "OUTROS SERVIÇOS", linha: "Entradas do extracto sem registo na Tesouraria", lacuna: true}); });
    }
    // Intragrupo: fornecedor ou cliente que é uma empresa do Grupo (conta para a empresa; anula-se no consolidado)
    const doGrupo = (t) => { const k = chave(t); return !!k && oficiais.some((o) => { const ko = chave(o); return ko.length >= 3 && (k === ko || k.startsWith(ko + " ") || (ko === "sir" && /^sir (comercio|motors)/.test(k))); }); };
    for (const f of out) if (f.contraparte && doGrupo(f.contraparte)) f.intragrupo = true;
    return {factos: out, excluidos, lacunas};
  }


  /* Base conciliada: o realizado do orçamento é só o que está conciliado em tbl_ConciliacaoBancaria (cada movimento do
   * banco ligado ao seu documento) + encargos bancários (justificados pela natureza, como na conciliação). Cada facto é
   * classificado pelo documento ligado; data e valor do banco. Devolve também a cobertura da conciliação por empresa e
   * mês (valor conciliado ou justificado ÷ valor dos movimentos, sem transferências entre contas do Grupo). */
  function factosConciliados({conciliacoes = [], pagamentos = [], registos = [], recebimentos = [], recibos = [], movimentos = [], contas = [], empresas = [], ehEncargo = () => false} = {}) {
    const oficiais = (empresas || []).map((e) => texto(e.Nome_Empresa ?? e.nome ?? e)).filter(Boolean);
    const nomeEmp = new Map((empresas || []).map((e) => [texto(e.ID_Empresa), texto(e.Nome_Empresa)]));
    const empConta = new Map((contas || []).map((c) => [texto(c.ID_Conta), empresaOficial(nomeEmp.get(texto(c.ID_Empresa)) || "", oficiais)]));
    const movPorId = new Map((movimentos || []).map((m) => [texto(m.ID_Movimento), m]));
    const pagPorId = new Map((pagamentos || []).map((p) => [texto(p.ID_Pagamento), p]));
    const regPorDespesa = new Map((registos || []).map((r) => [texto(r.idDocumento), r]));
    const despesasPorFundo = new Map(); for (const r of registos || []) { const f = texto(r.idFundo); if (f) (despesasPorFundo.get(f) || despesasPorFundo.set(f, []).get(f)).push(r); }
    const recPorId = new Map((recibos || []).map((r) => [texto(r.ID_Recibo).toUpperCase(), r]));
    const recebPorChave = new Map();
    for (const r of recebimentos || []) { const k = [texto(r.Empresa), texto(r["Tipo Doc Recibo"]), texto(r["Ano Recibo"]), texto(r["Nr Recibo"])].join("|").toUpperCase(); if (!/\|\|/.test(k)) recebPorChave.set(k, r); }
    const out = [], semDoc = [];
    const base = (c, m) => { const d = iso(c.Data_Banco) || iso(m?.Data_Movimento); return d ? {data: d, ym: d.slice(0, 7), conta: texto(m?.ID_Conta), ref: texto(c.ID_Movimento), conciliado: true} : null; };
    for (const c of conciliacoes || []) {
      const m = movPorId.get(texto(c.ID_Movimento)), b = base(c, m); if (!b) continue;
      const tipo = chave(c.Tipo_Documento), id = texto(c.ID_Documento), v = r2(Math.abs(num(c.Valor)) || Math.abs(num(c.Valor_Banco)));
      if (!v) continue;
      const empConc = empConta.get(b.conta) || "Sem empresa";
      if (tipo === "pagamento" || tipo === "despesa") {
        const p = tipo === "pagamento" ? pagPorId.get(id) : null, r = regPorDespesa.get(texto(p ? p.ID_Despesa : id)) || {};
        // Entrega de um fundo de maneio: reparte-se pelas despesas do fundo (categoria de cada uma); o que o gestor
        // ainda não gastou fica em «Fundo de maneio por justificar»
        const fundo = texto(r.idFundo);
        if (fundo && /fundo( de)? maneio/.test(chave(r.categoria))) {
          // Com reforços, as despesas repartem-se pelas entregas (cada entrega leva a sua parte)
          const todas = despesasPorFundo.get(fundo) || [], fm = todas.filter((d) => /fundo( de)? maneio/.test(chave(d.categoria))), comDes = fm.filter((d) => texto(d.despacho));
          const entregas = comDes.length ? comDes : fm.slice(0, 1), totEnt = entregas.reduce((t, d) => t + Math.abs(num(d.valor)), 0) || v, parte = Math.abs(num(r.valor)) / totEnt || 1;
          const ds = todas.filter((d) => !entregas.includes(d)), gasto = ds.reduce((t, d) => t + Math.abs(num(d.valor)), 0) * parte, k = parte * (gasto > v ? v / gasto : 1);
          const emp = empresaOficial(r.empresa, oficiais) !== "Sem empresa" ? empresaOficial(r.empresa, oficiais) : empConc;
          for (const d of ds) { const cd = classificarSaida(d, ""); const vd = r2(Math.abs(num(d.valor)) * k); if (!cd.seccao || !vd) continue;
            out.push({...b, empresa: empresaOficial(d.empresa, oficiais) !== "Sem empresa" ? empresaOficial(d.empresa, oficiais) : emp, valor: vd, fonte: "Conciliado (fundo de maneio " + fundo + ")", regularidade: texto(d.regularidade), tipoCusto: texto(d.tipoCusto), contraparte: texto(d.fornecedor) || fundo, ...cd}); }
          const resto = r2(v - Math.min(v, gasto));
          if (resto > 0) out.push({...b, empresa: emp, valor: resto, fonte: "Conciliado (fundo de maneio " + fundo + ")", regularidade: "", tipoCusto: "", contraparte: texto(r.requisitadoPor) || fundo, seccao: "FSE", rubrica: "OUTROS FSE", linha: "Fundo de maneio por justificar"});
          continue;
        }
        const cls = classificarSaida(r, texto(p?.Observacoes));
        if (!cls.seccao) continue; // fundo de maneio sem fundo, acertos, transferências internas
        out.push({...b, empresa: empresaOficial(r.empresa, oficiais) !== "Sem empresa" ? empresaOficial(r.empresa, oficiais) : empConc, valor: v, fonte: "Conciliado (saída)", regularidade: texto(r.regularidade), tipoCusto: texto(r.tipoCusto), contraparte: texto(r.fornecedor) || texto(c.Documento), ...cls});
      } else if (tipo === "salario") {
        out.push({...b, empresa: empresaOficial(texto(c.Empresa_RH), oficiais), valor: v, fonte: "Conciliado (salários)", regularidade: "Mensal", tipoCusto: "Custos Fixos", contraparte: texto(c.Documento),
          seccao: "PES", rubrica: "SALÁRIOS E IMPOSTOS RELACIONADOS", linha: "Salários Líquidos"});
      } else if (tipo === "recibo") {
        const rr = recebPorChave.get(id.toUpperCase()), rp = recPorId.get(id.toUpperCase()), emp = empresaOficial(texto(rr?.Empresa || rp?.Empresa || id.split("|")[0]), oficiais);
        const cls = rr ? classificarEntrada({tipoReceita: rr["Tipo Receita"], fonte: rr["Fonte de Receita"], sector: rr.Sector, empresa: rr.Empresa, cliente: rr.Cliente})
          : classificarEntrada({tipoReceita: "", fonte: "", sector: "", empresa: emp, cliente: texto(rp?.Cliente) || texto(c.Documento)});
        if (!cls.seccao) continue;
        out.push({...b, empresa: emp !== "Sem empresa" ? emp : empConc, valor: v, fonte: "Conciliado (recibo)", regularidade: chave(rr?.Categoria).includes("fixa") ? "Mensal" : "", tipoCusto: "", contraparte: texto(rr?.Cliente || rp?.Cliente || c.Documento), ...cls});
      } else if (tipo === "emprestimo") {
        // Empréstimos: prestações (capital) e juros/selo/mora em Financiamento; desembolso recebido não é receita
        const comp = texto(c.Documento).split(" · ").pop(), banco = texto(c.Motivos).split(" de ").slice(1).join(" de ") || "Empréstimos";
        const recebido = num(c.Valor_Banco) > 0;
        if (comp === "Desembolso" && recebido) continue;
        if (comp === "Desembolso") { out.push({...b, empresa: empConc, valor: v, fonte: "Conciliado (empréstimo)", regularidade: "", tipoCusto: "", contraparte: banco, seccao: "FIN", rubrica: "EMPRÉSTIMOS A COLABORADORES", linha: "Concedidos · " + banco}); continue; }
        if (recebido) continue; // reembolso de colaborador
        out.push({...b, empresa: empConc, valor: v, fonte: "Conciliado (empréstimo)", regularidade: "Mensal", tipoCusto: "Custos Fixos", contraparte: banco, seccao: "FIN", rubrica: "PRESTAÇÕES BANCÁRIAS",
          linha: banco + (["Juros", "Imposto de selo", "Mora"].includes(comp) ? " — juros e encargos" : " — capital")});
      } else if (tipo === "vd" || tipo === "fecho") {
        out.push({...b, empresa: empConc, valor: v, fonte: "Conciliado (VD/TPA)", regularidade: "", tipoCusto: "", contraparte: texto(c.Documento), seccao: "REC", rubrica: "OUTROS SERVIÇOS", linha: "Vendas a dinheiro (TPA / VD)"});
      } else semDoc.push(c);
    }
    // Encargos bancários: justificados pela natureza na conciliação (não ficam gravados como ligação)
    const conc = new Set((conciliacoes || []).map((c) => texto(c.ID_Movimento)));
    for (const m of movimentos || []) {
      const id = texto(m.ID_Movimento), v = num(m.Valor), d = iso(m.Data_Movimento);
      if (!id || conc.has(id) || v >= 0 || !d || !ehEncargo({descricao: texto(m.Descricao), valor: v})) continue;
      out.push({data: d, ym: d.slice(0, 7), conta: texto(m.ID_Conta), ref: id, conciliado: true, justificado: true, empresa: empConta.get(texto(m.ID_Conta)) || "Sem empresa", valor: r2(-v),
        fonte: "Encargo bancário (justificado)", regularidade: "", tipoCusto: "", contraparte: texto(m.Descricao), seccao: "FSE", rubrica: "OUTROS FSE", linha: "Encargos bancários"});
    }
    // Cobertura: por empresa e mês, valor conciliado/justificado ÷ valor dos movimentos (sem transferências internas)
    const mv = (movimentos || []).map((m) => ({id: texto(m.ID_Movimento), conta: texto(m.ID_Conta), d: iso(m.Data_Movimento), v: num(m.Valor), desc: texto(m.Descricao)})).filter((m) => m.d && m.v);
    const interno = transferenciasInternas(mv), cobertura = new Map();
    for (const m of mv) {
      if (interno.has(m.id)) continue;
      const k = (empConta.get(m.conta) || "Sem empresa") + "|" + m.d.slice(0, 7), o = cobertura.get(k) || {total: 0, conciliado: 0, n: 0, nConciliado: 0};
      o.total += Math.abs(m.v); o.n++;
      if (conc.has(m.id) || (m.v < 0 && ehEncargo({descricao: m.desc, valor: m.v}))) { o.conciliado += Math.abs(m.v); o.nConciliado++; }
      cobertura.set(k, o);
    }
    cobertura.forEach((o) => { o.pct = o.total ? Math.round((o.conciliado / o.total) * 1000) / 10 : 0; });
    const doGrupo = (t) => { const k = chave(t); return !!k && oficiais.some((o) => { const ko = chave(o); return ko.length >= 3 && (k === ko || k.startsWith(ko + " ") || (ko === "sir" && /^sir (comercio|comercial|motors)/.test(k))); }); };
    for (const f of out) if (f.contraparte && doGrupo(f.contraparte)) f.intragrupo = true;
    return {factos: out, cobertura, semDocumento: semDoc};
  }
  // Débito numa conta do Grupo e crédito do mesmo valor noutra conta do Grupo (±2 dias): transferência interna
  function transferenciasInternas(mv) {
    const creditos = new Map(); mv.filter((m) => m.v > 0).forEach((m) => { const k = Math.round(m.v * 100); (creditos.get(k) || creditos.set(k, []).get(k)).push(m); });
    const interno = new Set();
    for (const m of mv.filter((x) => x.v < 0)) {
      const par = (creditos.get(Math.round(-m.v * 100)) || []).find((c) => !interno.has(c.id) && c.conta !== m.conta && Math.abs(Date.parse(c.d) - Date.parse(m.d)) <= 2 * 86400000);
      if (par) { interno.add(m.id); interno.add(par.id); }
    }
    return interno;
  }
  // Meses que servem de base à previsão: conciliados pelo menos minimo% (por empresa)
  function mesesBase(cobertura, minimo = 80) {
    const out = new Map();
    cobertura.forEach((o, k) => { const [e, ym] = k.split("|"); if (o.pct >= minimo) (out.get(e) || out.set(e, new Set()).get(e)).add(ym); });
    return out;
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
  /* contratos: [{empresa, seccao, rubrica, linha, meses: {ym: valor}, explicacao}] — valores conhecidos por contrato (plano dos
   * empréstimos). Mandam na previsão dessas linhas; as outras linhas de PRESTAÇÕES BANCÁRIAS da mesma empresa passam a 0. */
  function construir({factos: fs = [], ano, corte, crescimento = 0, ajustes = new Map(), empresa = "", fimExtracto = "", mesesConferidos = null, semIntragrupo = false, mesesBase: base = null, contratos = []} = {}) {
    if (semIntragrupo) fs = fs.filter((f) => !f.intragrupo);
    // Meses em que o extracto foi conferido com os registos (para as linhas «sem registo na Tesouraria»)
    const conferidos = (mesesConferidos ? [...mesesConferidos] : [...new Set(fs.filter((f) => f.lacuna).map((f) => f.ym))]).filter((m) => m <= corte).sort();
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
      (l.valorFonte || (l.valorFonte = new Map())).set(f.fonte, (l.valorFonte.get(f.fonte) || 0) + f.valor);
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
    // Linha com várias fontes: acaba na fonte que mais tarde deixa de ter registos, excepto se o extracto pesar ≥ 30%
    // (ex.: salários pagos em massa no banco) — aí acaba no último extracto, para a falta de extracto não parecer queda.
    const histDe = (l) => {
      const fs_ = [...l.fontes.keys()], tot = [...(l.valorFonte || new Map()).values()].reduce((s, v) => s + v, 0);
      const pesoBanco = tot ? ((l.valorFonte.get("Extracto bancário") || 0) + (l.valorFonte.get("Diferença extracto") || 0)) / tot : 0;
      const fins = fs_.map((f) => cobertura[f] || corte).sort();
      const fim = (pesoBanco >= 0.3 ? fins[0] : fins[fins.length - 1]) || corte;
      return fim < corte ? historico.filter((m) => m <= fim) : historico;
    };
    const previsoes = new Map(), pontuais = new Map();
    for (const l of linhas.values()) {
      let p;
      if (l.fontes.size === 1 && l.fontes.has("Diferença extracto")) {
        // Diferença banco − registos: repete a do último mês conferido (os registos da Tesouraria foram ficando completos;
        // a diferença antiga não se projecta)
        const ult = conferidos[conferidos.length - 1], v = ult ? l.serie.get(ult) || 0 : 0, vals = new Map();
        prever_.forEach((m) => vals.set(m, r2(v)));
        p = {valores: vals, metodo: "conferência", explicacao: "Diferença entre o extracto e os registos da Tesouraria. Previsto o valor do último mês conferido (" + (ult || "—") + ": " + r2(v).toLocaleString("pt-PT") + "); baixa à medida que tudo passa a ser registado."};
      } else if (base) {
        // Só meses suficientemente conciliados servem de base (o que não está conciliado não entra na previsão)
        const h = [...(base.get(l.empresa) || [])].filter((m) => m <= corte).sort();
        if (!h.length) { const z = new Map(); prever_.forEach((m) => z.set(m, 0)); p = {valores: z, metodo: "sem base conciliada", explicacao: "Nenhum mês desta empresa está conciliado o suficiente para servir de base: concilie os extractos para prever."}; }
        else { p = prever(l.serie, {historico: h, alvo: prever_, regularidade: dominante(l.regs), tipoCusto: dominante(l.tipos), crescimento}); p.explicacao += " Base: " + h.length + " mês(es) conciliado(s) (" + h.join(", ") + ")."; }
      } else p = prever(l.serie, {historico: histDe(l), alvo: prever_, regularidade: dominante(l.regs), tipoCusto: dominante(l.tipos), crescimento});
      previsoes.set(l.id, p);
      if (p.metodo === "pontual") { const k = chaveLinha(l.empresa, l.seccao, l.rubrica, "Pontuais diversos"); const a = pontuais.get(k) || {empresa: l.empresa, seccao: l.seccao, rubrica: l.rubrica, serie: new Map(), linhas: []}; l.serie.forEach((v, m) => a.serie.set(m, r2((a.serie.get(m) || 0) + v))); a.linhas.push(l.linha); pontuais.set(k, a); }
    }
    // Contratos (plano dos empréstimos): previsão = plano
    const comContrato = new Set();
    for (const ct of contratos || []) {
      if (empresa && ct.empresa !== empresa) continue;
      const k = chaveLinha(ct.empresa, ct.seccao, ct.rubrica, ct.linha);
      if (!linhas.has(k)) linhas.set(k, {id: k, empresa: ct.empresa, seccao: ct.seccao, rubrica: ct.rubrica, linha: ct.linha, serie: new Map(), regs: new Map(), tipos: new Map(), fontes: new Map([["Plano do empréstimo", 1]]), n: 0, contrapartes: new Map()});
      const vals = new Map(); prever_.forEach((m) => vals.set(m, r2(num((ct.meses || {})[m]))));
      previsoes.set(k, {valores: vals, metodo: "contrato", explicacao: ct.explicacao || "Plano de prestações do empréstimo."});
      comContrato.add(ct.empresa + "|" + ct.rubrica);
    }
    for (const l of linhas.values()) if (comContrato.has(l.empresa + "|" + l.rubrica) && previsoes.get(l.id)?.metodo !== "contrato") {
      const z = new Map(); prever_.forEach((m) => z.set(m, 0));
      previsoes.set(l.id, {valores: z, metodo: "contrato", explicacao: "Previsão substituída pelo plano dos empréstimos registados (módulo Empréstimos)."});
    }
    for (const k of [...pontuais.keys()]) { const a = pontuais.get(k); if (comContrato.has(a.empresa + "|" + a.rubrica)) pontuais.delete(k); }
    // As linhas pontuais (0 cada uma) somam-se numa linha «Pontuais diversos» da rubrica, prevista pela média do conjunto
    const extra = new Map();
    for (const [k, a] of pontuais) {
      const hAg = base ? [...(base.get(a.empresa) || [])].filter((m) => m <= corte).sort() : historico;
      let p = hAg.length ? prever(a.serie, {historico: hAg, alvo: prever_, crescimento, forcar: "variável"}) : {valores: new Map(prever_.map((m) => [m, 0])), metodo: "sem base conciliada", explicacao: "Sem meses conciliados."};
      // Investimentos pontuais são decisões, não tendência: não se projectam (planeie-os à mão)
      if (a.seccao === "INV") { const z = new Map(); prever_.forEach((m) => z.set(m, 0)); p = {valores: z, metodo: "a planear", explicacao: "Investimentos pontuais não se repetem por tendência: introduza o plano de investimento à mão."}; }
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

  return Object.freeze({factosConciliados, transferenciasInternas, mesesBase, SECCOES, RESULTADOS, MESES, classificarSaida, classificarEntrada, classificarMovimento, factos, prever, construir, totais, saldoProjectado,
    linhasParaGravar, ajustesDaBase, chaveLinha, mesesEntre, somaMes, empresaOficial, iso, valorCelula});
});
