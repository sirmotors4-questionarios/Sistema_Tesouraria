/* Conformidade — motor de regras transversal (sem DOM). Navegador: window.TES_CONFORMIDADE; Node: module.exports.
 *
 * O caminho certo de cada pagamento:
 *   Requisição (Lançamentos) → Despacho (nº, conta) → [Direcção] → Desembolso (meio, referência) → Saída bancária (data)
 *   → Extracto (o débito aparece no banco) → Conciliação (débito ligado ao pagamento)
 * Cada regra verifica um passo ou a coerência entre dois módulos e devolve as ocorrências com o valor afectado (impacto),
 * porque importa e como se corrige. Não altera nada: informa, mede o desvio e aponta o ecrã onde se resolve.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TES_CONFORMIDADE = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const num = (v) => { if (typeof v === "number") return Number.isFinite(v) ? v : 0; const n = Number(texto(v).replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const cent = (v) => Math.round(num(v) * 100);
  const r2 = (v) => Math.round(v * 100) / 100;
  function iso(v) {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" && v > 30000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0") : "";
  }
  const addDias = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const anulado = (e) => /anulad|cancelad|estornad/.test(chave(e));
  const pago = (r) => chave(r.estado) === "pago";

  const DOMINIOS = Object.freeze([
    {id: "extractos", nome: "Extractos bancários", ecra: "bancos"},
    {id: "lancamentos", nome: "Lançamentos (despesas)", ecra: "despesas"},
    {id: "despachos", nome: "Despachos", ecra: "despachos"},
    {id: "saidas", nome: "Saídas e pagamentos", ecra: "pagamentos"},
    {id: "conciliacao", nome: "Conciliação", ecra: "conciliacao"},
    {id: "fundos", nome: "Fundos de maneio", ecra: "fundos"},
    {id: "emprestimos", nome: "Empréstimos", ecra: "emprestimos"},
  ]);
  const GRAV = Object.freeze({critico: 3, atencao: 2, info: 1});

  // Catálogo: o quê, porque importa e o caminho certo
  const REGRAS = Object.freeze([
    {id: "E1", dominio: "extractos", gravidade: "critico", titulo: "Conta sem extracto recente", porque: "As saídas dessa conta não podem ser verificadas no banco: um pagamento errado ou em falta passa despercebido.", caminho: "Importe o extracto da conta em Bancos e Extractos (pelo menos mensal; semanal nas contas com movimento)."},
    {id: "E2", dominio: "extractos", gravidade: "critico", titulo: "Quebra de saldo no extracto", porque: "O saldo de um dia não bate com o do dia anterior mais os movimentos: faltam movimentos ou o ficheiro está incompleto.", caminho: "Volte a importar o extracto completo desse período (o sistema não duplica movimentos já gravados)."},
    {id: "E3", dominio: "extractos", gravidade: "atencao", titulo: "Saldo do Mapa de Despachos diferente do banco", porque: "O mapa decide os pagamentos com base num saldo que não é o real: risco de cheques sem cobertura ou de dinheiro parado.", caminho: "Corrija o saldo inicial no mapa a partir do extracto do dia anterior."},
    {id: "E4", dominio: "extractos", gravidade: "atencao", titulo: "Débito no banco sem documento", porque: "Saiu dinheiro sem despesa registada (ou registada com outro valor/conta): fuga ao controlo de aprovação.", caminho: "Na Conciliação, associe o débito à despesa; se não existir, registe a despesa e o despacho."},
    {id: "L1", dominio: "lancamentos", gravidade: "atencao", titulo: "Despesa sem dados obrigatórios", porque: "Sem fornecedor, empresa, categoria e tipo de custo não há análise de custos nem responsabilização.", caminho: "Complete a despesa em Despesas antes de a despachar."},
    {id: "L2", dominio: "lancamentos", gravidade: "atencao", titulo: "Possível despesa duplicada", porque: "O mesmo fornecedor e valor em datas próximas pode significar pagar duas vezes.", caminho: "Confirme com o requisitante; elimine a duplicada enquanto Pendente."},
    {id: "L3", dominio: "lancamentos", gravidade: "critico", titulo: "Paga sem data de saída", porque: "Sem data de saída não se sabe quando o dinheiro saiu: não entra nos saldos nem na conciliação.", caminho: "Registe a data em Pagamentos e Saídas."},
    {id: "L4", dominio: "lancamentos", gravidade: "critico", titulo: "Paga sem registo de pagamento", porque: "A despesa diz Pago mas não há pagamento (conta, meio, referência): não há prova da saída.", caminho: "Registe a saída em Pagamentos e Saídas (cria o pagamento)."},
    {id: "L5", dominio: "lancamentos", gravidade: "atencao", titulo: "Datas fora de ordem", porque: "Um despacho antes da requisição, ou uma saída antes do despacho, indica registo à posteriori ou data errada.", caminho: "Corrija a data errada; se foi regularização, indique-o nas observações."},
    {id: "L6", dominio: "lancamentos", gravidade: "atencao", titulo: "Valor pago diferente da despesa", porque: "Pagou-se mais ou menos do que foi requisitado e aprovado.", caminho: "Corrija o valor da despesa ou do pagamento; diferenças legítimas (parciais) registam-se como pagamentos separados."},
    {id: "L7", dominio: "lancamentos", gravidade: "info", titulo: "Pendente há mais de 60 dias", porque: "Compromissos antigos distorcem a previsão e escondem dívida a fornecedores.", caminho: "Despache ou elimine (com motivo) as que já não se vão pagar."},
    {id: "D1", dominio: "despachos", gravidade: "critico", titulo: "Paga sem despacho", porque: "Saltou-se a aprovação: o pagamento não passou pela Tesouraria/Direcção.", caminho: "Regularize com um despacho (nº e data) e identifique quem autorizou."},
    {id: "D2", dominio: "despachos", gravidade: "atencao", titulo: "Despachada sem conta", porque: "Sem conta de saída não se controla o saldo nem se concilia.", caminho: "Indique a conta no despacho / na saída."},
    {id: "D3", dominio: "despachos", gravidade: "atencao", titulo: "Despachada há mais de 30 dias sem saída", porque: "Compromisso preso: ou o pagamento já saiu e não foi registado, ou o despacho deve ser anulado.", caminho: "Em Pagamentos e Saídas, registe a saída (veja a sugestão do extracto) ou anule o despacho."},
    {id: "D4", dominio: "despachos", gravidade: "critico", titulo: "Nº de despacho repetido", porque: "Dois pagamentos com o mesmo nº quebram a rastreabilidade (um deles pode não ter sido aprovado).", caminho: "Corrija o nº numa das despesas ou agrupe-as num despacho agrupado."},
    {id: "D5", dominio: "despachos", gravidade: "critico", titulo: "Despacho agrupado diferente da despesa", porque: "O estado no despacho e na despesa contradizem-se: um dos registos está errado.", caminho: "Registe a saída pelo despacho (ou corrija o estado da despesa)."},
    {id: "D6", dominio: "despachos", gravidade: "atencao", titulo: "Mesmo cheque em fornecedores diferentes", porque: "Um cheque paga um beneficiário: o mesmo nº em fornecedores diferentes indica erro de registo ou cheque reutilizado.", caminho: "Confirme o nº do cheque no talão e corrija a referência."},
    {id: "S1", dominio: "saidas", gravidade: "atencao", titulo: "Data de saída provisória", porque: "A data veio do despacho, não do banco: saldos e conciliação podem estar desfasados.", caminho: "Confirme a data em Pagamentos e Saídas (use o extracto)."},
    {id: "S2", dominio: "saidas", gravidade: "critico", titulo: "Saída que não aparece no banco", porque: "O extracto da conta já cobre a data e não há débito com esse valor: o pagamento não saiu, saiu de outra conta ou com outro valor.", caminho: "Verifique a conta e o valor; se o cheque não foi levantado, volte a «Aguardando Saída»."},
    {id: "S3", dominio: "saidas", gravidade: "atencao", titulo: "Saída sem conta", porque: "Não se sabe de que conta saiu: não entra no saldo da conta nem na conciliação.", caminho: "Indique a conta em Pagamentos e Saídas."},
    {id: "C1", dominio: "conciliacao", gravidade: "atencao", titulo: "Saída por conciliar com débito correspondente", porque: "O banco tem o débito mas a ligação não está gravada: o controlo fica por fechar.", caminho: "Corra a Conciliação e grave as ligações sugeridas."},
    {id: "F1", dominio: "fundos", gravidade: "atencao", titulo: "Entrega de fundo por abrir há mais de 15 dias", porque: "O dinheiro está com o gestor mas não há fundo: as despesas pagas com ele não são acompanhadas nem justificadas.", caminho: "Em Fundos de Maneio, crie o fundo (ou junte a entrega como reforço do fundo aberto do gestor)."},
    {id: "F2", dominio: "fundos", gravidade: "atencao", titulo: "Fundo aberto há mais de 45 dias sem prestação de contas", porque: "Dinheiro da empresa fora do controlo da Tesouraria por muito tempo.", caminho: "Peça a prestação de contas ao gestor e registe-a no fundo."},
    {id: "F3", dominio: "fundos", gravidade: "critico", titulo: "Despesa do fundo também despachada ou paga pelo banco", porque: "A despesa foi paga com o dinheiro do fundo e de novo pelo banco: pagamento em duplicado.", caminho: "Retire a despesa do fundo ou anule o despacho / a saída bancária."},
    {id: "F4", dominio: "fundos", gravidade: "atencao", titulo: "Despesa do fundo anterior à entrega", porque: "O gestor não podia ter pago com um fundo que ainda não tinha recebido: data errada ou despesa de outro fundo.", caminho: "Corrija a data da despesa ou retire-a deste fundo."},
    {id: "F5", dominio: "fundos", gravidade: "info", titulo: "Fundo fechado por override", porque: "Fechou-se sem justificação completa: a Direcção deve conhecer cada caso.", caminho: "Veja o motivo e quem autorizou no fundo; complete os documentos em falta."},
    {id: "M1", dominio: "emprestimos", gravidade: "critico", titulo: "Prestação de empréstimo vencida por pagar", porque: "Prestação em atraso gera juros de mora, marca a empresa na Central de Riscos e pode levar o banco a executar garantias.", caminho: "Pague a prestação ou, se já saiu do banco, ligue o débito à prestação em Empréstimos."},
    {id: "M2", dominio: "emprestimos", gravidade: "atencao", titulo: "Débito de crédito no banco sem empréstimo", porque: "Amortizações, juros e selo de crédito debitados que não estão ligados a nenhum empréstimo: o capital em dívida e a previsão ficam errados.", caminho: "Em Empréstimos, registe o empréstimo (se faltar) e ligue o débito à prestação."},
    {id: "M3", dominio: "emprestimos", gravidade: "atencao", titulo: "Juros de mora ou de atraso debitados", porque: "Custo evitável: o banco cobrou juros por pagamento tardio.", caminho: "Garanta saldo na conta de débito antes do vencimento (veja as prestações dos próximos 30 dias)."},
    {id: "M4", dominio: "emprestimos", gravidade: "atencao", titulo: "Empréstimo a colaborador com prestações em atraso", porque: "O desconto no salário não foi feito ou não foi registado: o valor pode não ser recuperado.", caminho: "Registe o desconto (ou combine com o RH o desconto em falta)."},
    {id: "M5", dominio: "emprestimos", gravidade: "info", titulo: "Empréstimo sem conta de débito", porque: "Sem a conta, os débitos do banco não são sugeridos para as prestações.", caminho: "Indique a conta de débito no cadastro do empréstimo."},
    {id: "C2", dominio: "conciliacao", gravidade: "info", titulo: "Conciliada com datas afastadas", porque: "Mais de 10 dias entre a data registada e a do banco: a data de saída registada está errada.", caminho: "Corrija a data de saída para a data do banco."},
  ]);
  const REGRA = new Map(REGRAS.map((r) => [r.id, r]));

  /* avaliar(base) — base: {registos (despesas no formato do site), pagamentos (tblPagamentos), movimentos
   * (tbl_MovimentosBancarios), conciliacao (tbl_ConciliacaoBancaria), contas, despachos (TES_DESPACHOS.despachosDaBase),
   * saldosMapa, hoje, de, ate, classificar (m → "encargo"|"fecho"|null; opcional)} */
  function avaliar(base) {
    const {registos = [], pagamentos = [], movimentos = [], conciliacao = [], contas = [], despachos = [], saldosMapa = [], hoje, classificar = () => null, fundosCiclos = [], emprestimos = [], ehDebitoCredito = null} = base;
    // Despesas pagas por um fundo de maneio: não passam por despacho nem pelo banco (regras próprias F*)
    const ehFundoMan = (r) => /^fundo( de)? maneio/.test(chave(r.categoria));
    const doFundo = (r) => (!!texto(r.idFundo) && !ehFundoMan(r)) || /^fundo( de)? maneio$/.test(chave(r.meio));
    const de = base.de || "0000", ate = base.ate || "9999";
    const noPer = (d) => !!d && d >= de && d <= ate;
    // Início do sistema: a primeira requisição registada. Movimentos bancários anteriores não se exigem documentados.
    const inicio = base.inicio || registos.map((r) => iso(r.data)).filter(Boolean).sort()[0] || "0000";
    const occ = new Map(REGRAS.map((r) => [r.id, []]));
    const aval = new Map(REGRAS.map((r) => [r.id, 0]));
    const add = (id, o) => occ.get(id).push({regra: id, ...o, valor: r2(o.valor || 0)});
    const contaNome = new Map(contas.map((c) => [texto(c.ID_Conta), texto(c.Designacao_Conta) || texto(c.ID_Conta)]));
    const activas = contas.filter((c) => !/inactiv/.test(chave(c.Estado)));
    const regPorId = new Map(registos.map((r) => [texto(r.idDocumento), r]));
    const pagsVal = pagamentos.filter((p) => texto(p.ID_Pagamento) && !anulado(p.Estado_Pagamento));
    const pagsPorDespesa = new Map();
    for (const p of pagsVal) pagsPorDespesa.set(texto(p.ID_Despesa), (pagsPorDespesa.get(texto(p.ID_Despesa)) || []).concat([p]));
    const conc = new Map(); const movConc = new Set();
    for (const c of conciliacao) { const id = texto(c.ID_Conciliacao) || texto(c.Tipo_Documento) + "|" + texto(c.ID_Documento); conc.set(id, c); movConc.add(texto(c.ID_Movimento)); }
    const conciliadoPag = (p) => conc.get("pagamento|" + texto(p.ID_Pagamento)) || conc.get("despesa|" + texto(p.ID_Despesa));
    // Despachos agrupados: linha viva por despesa
    const linhaDe = new Map();
    for (const d of despachos) if (d.estado !== "Anulado") for (const l of d.linhas) if (l.estado !== "Retirada") linhaDe.set(l.idDespesa, {d, l});
    const ref = (r) => ({id: texto(r.idDocumento), ref: [r.requisicao && "Req. " + r.requisicao, texto(r.despacho)].filter(Boolean).join(" · ") || texto(r.idDocumento).slice(0, 12),
      descricao: texto(r.fornecedor) || "(sem fornecedor)", empresa: texto(r.empresa), data: iso(r.data), destino: "despesas"});

    // ---------- Extractos ----------
    const movPorConta = new Map();
    movimentos.forEach((m, i) => { const id = texto(m.ID_Conta); if (!id) return; movPorConta.set(id, (movPorConta.get(id) || []).concat([{...m, _i: i, _d: iso(m.Data_Movimento), _v: num(m.Valor)}])); });
    const ultimoExtracto = new Map();
    movPorConta.forEach((ms, id) => ultimoExtracto.set(id, ms.reduce((x, m) => (m._d > x ? m._d : x), "")));
    // E1: contas activas com saídas nos últimos 60 dias e extracto com mais de 30 dias
    for (const c of activas) {
      const id = texto(c.ID_Conta), ps = pagsVal.filter((p) => texto(p.ID_Conta) === id && iso(p.Data_Pagamento) > addDias(hoje, -60));
      if (!ps.length) continue;
      aval.set("E1", aval.get("E1") + 1);
      const u = ultimoExtracto.get(id) || "";
      if (!u || dias(hoje, u) > 30) {
        const desde = pagsVal.filter((p) => texto(p.ID_Conta) === id && (!u || iso(p.Data_Pagamento) > u));
        add("E1", {id: "conta:" + id, ref: contaNome.get(id) || id, descricao: u ? "Último extracto " + u.split("-").reverse().join("/") + " (" + dias(hoje, u) + " dias)" : "Nunca importado",
          valor: desde.reduce((s, p) => s + num(p.Valor_Pagamento), 0), data: u, conta: contaNome.get(id), destino: "bancos", detalhe: desde.length + " saída(s) por verificar no banco"});
      }
    }
    // E2: continuidade do saldo na ordem do extracto (saldo anterior + movimento = saldo da linha). Os bancos listam
    // os depósitos de cheque pela ordem de lançamento mas com a data-valor, por isso a verificação por dia dava falsas
    // quebras. Entre extractos que não se sobrepõem, o primeiro saldo do seguinte tem de continuar o último do anterior.
    movPorConta.forEach((ms, id) => {
      const porExtracto = new Map();
      for (const m of ms) { const k = texto(m.ID_Extrato) || "-"; porExtracto.set(k, (porExtracto.get(k) || []).concat([m])); }
      const quebra = (m, desc, dif) => add("E2", {id: "quebra:" + id + ":" + texto(m.ID_Movimento || m._i), ref: contaNome.get(id) || id, descricao: desc, valor: Math.abs(dif) / 100, data: m._d, conta: contaNome.get(id), destino: "bancos"});
      const blocos = [];
      porExtracto.forEach((ls) => {
        ls.sort((a, b) => a._i - b._i);
        // Linhas sem saldo (célula vazia no ficheiro do banco) seguem com o saldo calculado
        let esperado = null, anterior = null;
        for (const m of ls) {
          const temSaldo = texto(m.Saldo) !== "";
          if (esperado !== null && temSaldo && noPer(m._d) && m._d >= inicio) {
            aval.set("E2", aval.get("E2") + 1);
            const dif = cent(m.Saldo) - (esperado + cent(m.Valor));
            if (dif) quebra(m, "Saldo não continua após " + anterior._d.split("-").reverse().join("/") + " (linha do extracto)", dif);
          }
          esperado = temSaldo ? cent(m.Saldo) : esperado === null ? null : esperado + cent(m.Valor);
          anterior = m;
        }
        ls.splice(0, ls.length, ...ls.filter((m) => texto(m.Saldo) !== ""));
        if (!ls.length) return;
        const datas = ls.map((m) => m._d).sort();
        blocos.push({de: datas[0], ate: datas[datas.length - 1], primeiro: ls[0], ultimo: ls[ls.length - 1]});
      });
      blocos.sort((a, b) => a.de.localeCompare(b.de));
      for (let i = 1; i < blocos.length; i++) {
        const a = blocos[i - 1], b = blocos[i];
        if (b.de <= a.ate || !noPer(b.de) || b.de < inicio) continue; // extractos sobrepostos: sem fronteira a verificar
        aval.set("E2", aval.get("E2") + 1);
        const dif = cent(b.primeiro.Saldo) - cent(b.primeiro.Valor) - cent(a.ultimo.Saldo);
        if (dif) quebra(b.primeiro, "Entre extractos: " + a.ate.split("-").reverse().join("/") + " → " + b.de.split("-").reverse().join("/") + " (falta um período?)", dif);
      }
    });
    // E3: saldo inicial do mapa vs saldo do extracto no fim do dia anterior (quando o extracto cobre a data)
    for (const s of saldosMapa) {
      const id = texto(s.ID_Conta), d = iso(s.Data), ms = movPorConta.get(id);
      if (!id || !d || !ms || !noPer(d) || texto(s.Saldo_Inicial) === "" || (ultimoExtracto.get(id) || "") < d) continue;
      const antes = ms.filter((m) => m._d < d && texto(m.Saldo) !== "");
      if (!antes.length) continue;
      aval.set("E3", aval.get("E3") + 1);
      const diaAnt = antes.reduce((x, m) => (m._d > x ? m._d : x), "");
      const saldosAnt = antes.filter((m) => m._d === diaAnt).map((m) => num(m.Saldo));
      const dif = Math.min(...saldosAnt.map((b) => Math.abs(b - num(s.Saldo_Inicial))));
      if (dif > 1) add("E3", {id: "mapa:" + id + ":" + d, ref: contaNome.get(id) || id, descricao: "Mapa " + d.split("-").reverse().join("/") + ": " + r2(num(s.Saldo_Inicial)) + " · banco: " + r2(saldosAnt[saldosAnt.length - 1]), valor: dif, data: d, conta: contaNome.get(id), destino: "despachos"});
    }
    // E4: débitos sem documento (não conciliados, não encargos, com mais de 15 dias)
    movPorConta.forEach((ms, id) => {
      for (const m of ms) {
        if (!(m._v < 0) || !noPer(m._d) || m._d < inicio || dias(hoje, m._d) < 15) continue;
        const tipo = classificar({descricao: texto(m.Descricao), valor: m._v});
        if (tipo) continue;
        aval.set("E4", aval.get("E4") + 1);
        if (!movConc.has(texto(m.ID_Movimento))) add("E4", {id: "mov:" + texto(m.ID_Movimento), ref: contaNome.get(id) || id, descricao: texto(m.Descricao) || "(sem descritivo)", valor: -m._v, data: m._d, conta: contaNome.get(id), destino: "conciliacao"});
      }
    });

    // ---------- Lançamentos ----------
    const vistosDup = new Map();
    for (const r of registos) {
      if (anulado(r.estado)) continue;
      const d = iso(r.data), v = num(r.valor), id = texto(r.idDocumento);
      if (!noPer(d)) continue;
      ["L1", "L2", "L5", "L6"].forEach((k) => aval.set(k, aval.get(k) + 1));
      const falta = [["fornecedor", r.fornecedor], ["empresa", r.empresa], ["categoria", r.categoria], ["tipo de custo", r.tipoCusto], ["valor", v > 0 ? "x" : ""]].filter(([, x]) => !texto(x)).map(([n]) => n);
      if (falta.length) add("L1", {...ref(r), valor: v, detalhe: "Falta: " + falta.join(", ")});
      const k = chave(r.fornecedor) + "|" + cent(v);
      if (texto(r.fornecedor) && v > 0) {
        const ant = (vistosDup.get(k) || []).find((x) => Math.abs(dias(d, x.d)) <= 5);
        if (ant) add("L2", {...ref(r), valor: v, detalhe: "Igual a " + (ant.r.requisicao ? "Req. " + ant.r.requisicao : texto(ant.r.despacho) || ant.r.idDocumento) + " (" + ant.d.split("-").reverse().join("/") + ")"});
        vistosDup.set(k, (vistosDup.get(k) || []).concat([{d, r}]));
      }
      const dd = iso(r.dataDespacho), ds = iso(r.dataSaida);
      if ((dd && d && dias(d, dd) > 1) || (ds && dd && dias(dd, ds) > 1)) add("L5", {...ref(r), valor: v, detalhe: "Requisição " + (d || "—") + " · despacho " + (dd || "—") + " · saída " + (ds || "—")});
      if (pago(r) && !doFundo(r)) {
        ["L3", "L4", "D1"].forEach((k2) => aval.set(k2, aval.get(k2) + 1));
        const ps = pagsPorDespesa.get(id) || [];
        if (!ds && !ps.some((p) => iso(p.Data_Pagamento))) add("L3", {...ref(r), valor: v, destino: "pagamentos"});
        if (!ps.length) add("L4", {...ref(r), valor: v, destino: "pagamentos"});
        const somaPag = ps.reduce((s, p) => s + cent(p.Valor_Pagamento), 0);
        if (ps.length && Math.abs(somaPag - cent(v)) > 100) add("L6", {...ref(r), valor: Math.abs(somaPag / 100 - v), detalhe: "Despesa " + r2(v) + " · pago " + r2(somaPag / 100)});
        if (!texto(r.despacho) && !linhaDe.has(id)) add("D1", {...ref(r), valor: v, destino: "despachos"});
      }
      if (chave(r.estado) === "pendente" && !doFundo(r)) { aval.set("L7", aval.get("L7") + 1); if (d && dias(hoje, d) > 60) add("L7", {...ref(r), valor: v, detalhe: dias(hoje, d) + " dias"}); }
      if (chave(r.estado) === "aguardando saida") {
        ["D2", "D3"].forEach((k2) => aval.set(k2, aval.get(k2) + 1));
        const l = linhaDe.get(id);
        if (!texto(r.idConta) && !texto(r.banco) && !(l && l.l.idConta)) add("D2", {...ref(r), valor: v, destino: "pagamentos"});
        const desde = (l && (l.l.dataDesembolso || l.d.aprovadoEm || l.d.data)) || dd;
        if (desde && dias(hoje, desde) > 30) add("D3", {...ref(r), valor: v, destino: "pagamentos", detalhe: dias(hoje, desde) + " dias desde " + desde.split("-").reverse().join("/")});
      }
    }
    // D4: nº de despacho repetido fora de um despacho agrupado
    const porNr = new Map();
    for (const r of registos) if (texto(r.despacho) && !anulado(r.estado) && noPer(iso(r.data))) porNr.set(texto(r.despacho), (porNr.get(texto(r.despacho)) || []).concat([r]));
    aval.set("D4", porNr.size);
    porNr.forEach((rs, nr) => {
      if (rs.length < 2) return;
      const grupos = new Set(rs.map((r) => linhaDe.get(texto(r.idDocumento))?.d.id || "solto:" + r.idDocumento));
      if (grupos.size > 1) for (const r of rs.slice(1)) add("D4", {...ref(r), valor: num(r.valor), detalhe: rs.length + " despesas com " + nr});
    });
    // D5: despacho agrupado vs despesa
    linhaDe.forEach(({d, l}, id) => {
      const r = regPorId.get(id);
      if (!r || !noPer(iso(r.data) || d.data)) return;
      aval.set("D5", aval.get("D5") + 1);
      const est = chave(r.estado);
      const erro = l.estado === "Paga" && est !== "pago" ? "Paga no despacho, «" + r.estado + "» na despesa"
        : (l.estado === "Aprovada" || l.estado === "Desembolsada") && est === "pago" ? "Paga na despesa, «" + l.estado + "» no despacho " + d.numero
        : l.estado !== "Incluída" && est === "pendente" ? "Pendente na despesa, «" + l.estado + "» no despacho " + d.numero : "";
      if (erro) add("D5", {...ref(r), valor: l.valor, detalhe: erro, destino: "despachos"});
    });
    // D6: o mesmo cheque em fornecedores diferentes
    const porCheque = new Map();
    for (const r of registos) {
      if (!/cheq/.test(chave(r.meio)) || anulado(r.estado)) continue;
      const nr = texto(r.referencia).replace(/\D/g, "").replace(/^0+/, "");
      if (nr.length < 5) continue;
      porCheque.set(nr, (porCheque.get(nr) || []).concat([r]));
    }
    aval.set("D6", porCheque.size);
    porCheque.forEach((rs, nr) => {
      const forn = new Set(rs.map((r) => chave(r.fornecedor).split(" ").slice(0, 2).join(" ")).filter((f) => f && !/levant/.test(f)));
      if (forn.size > 1 && rs.some((r) => noPer(iso(r.data)))) for (const r of rs) add("D6", {...ref(r), valor: num(r.valor), detalhe: "Cheque " + nr + " em " + forn.size + " fornecedores"});
    });

    // ---------- Empréstimos ----------
    for (const e of emprestimos) {
      if (e.estado === "Anulado") continue;
      const refE = {id: "emp:" + e.id, ref: e.id, descricao: e.contraparte, empresa: e.empresa, destino: "emprestimos"};
      if (!e.descoberto) { aval.set("M5", aval.get("M5") + 1); if (!e.idConta && e.sentido === "Obtido") add("M5", {...refE, valor: e.capitalDivida, data: iso(e.registo?.Data_Contratacao)}); }
      for (const p of e.parcelas || []) {
        if (!noPer(p.data) || p.data > hoje) continue;
        const k = e.sentido === "Concedido" ? "M4" : "M1";
        aval.set(k, aval.get(k) + 1);
        if (/atraso/i.test(p.estado) && p.emFalta > 0) add(k, {...refE, id: "parc:" + p.id, data: p.data, valor: p.emFalta, detalhe: "Prestação " + p.nr + " · " + p.diasAtraso + " dias"});
      }
    }
    if (ehDebitoCredito) for (const m of movimentos) {
      const d = iso(m.Data_Movimento), v = num(m.Valor), id = texto(m.ID_Movimento);
      if (v >= 0 || !noPer(d) || d < inicio || !ehDebitoCredito(m.Descricao)) continue;
      const desc = chave(m.Descricao), ref = {id: "mov:" + id, ref: contaNome.get(texto(m.ID_Conta)) || texto(m.ID_Conta), descricao: texto(m.Descricao), empresa: "", data: d, destino: "emprestimos"};
      if (/mora|atraso/.test(desc)) { aval.set("M3", aval.get("M3") + 1); add("M3", {...ref, valor: -v}); }
      if (/devedor|d\/o|descoberto/.test(desc)) continue; // juros de descoberto: contrato próprio, não prestação
      aval.set("M2", aval.get("M2") + 1);
      if (!movConc.has(id)) add("M2", {...ref, valor: -v});
    }

    // ---------- Fundos de maneio ----------
    {
      const cicloDe = new Map(fundosCiclos.map((c) => [texto(c.ID_Fundo), c]));
      const fundos = new Map();
      for (const r of registos) { const f = texto(r.idFundo); if (f) (fundos.get(f) || fundos.set(f, []).get(f)).push(r); }
      for (const r of registos) {
        if (!ehFundoMan(r) || texto(r.idFundo) || !pago(r)) continue;
        const d = iso(r.dataSaida) || iso(r.data); if (!noPer(d)) continue;
        aval.set("F1", aval.get("F1") + 1);
        if (dias(hoje, d) > 15) add("F1", {...ref(r), valor: num(r.valor), destino: "fundos", descricao: texto(r.requisitadoPor) || "(sem gestor)", detalhe: dias(hoje, d) + " dias"});
      }
      fundos.forEach((ls, f) => {
        const ents = ls.filter(ehFundoMan), ent = ents.filter((r) => texto(r.despacho))[0] || ents[0];
        if (!ent || !noPer(iso(ent.data))) return;
        const c = cicloDe.get(f) || {}, fechado = ls.some((r) => chave(r.estadoFundo) === "fechado"), d0 = iso(ent.data);
        const base_ = {id: "fundo:" + f, ref: f, descricao: texto(ent.requisitadoPor), empresa: texto(ent.empresa), data: d0, destino: "fundos"};
        ["F2", "F5"].forEach((k) => aval.set(k, aval.get(k) + 1));
        if (!fechado && !texto(c.Data_Prestacao_Contas) && d0 && dias(hoje, d0) > 45) add("F2", {...base_, valor: num(ent.valor), detalhe: dias(hoje, d0) + " dias desde a entrega"});
        if (fechado && /^sim$/i.test(texto(c.Override_Reposicao))) add("F5", {...base_, valor: num(ent.valor), detalhe: texto(c.Motivo_Override_Reposicao) + " · " + texto(c.Autorizado_Por)});
        for (const r of ls.filter((x) => !ehFundoMan(x) || (ents.length > 1 && x !== ent && !texto(x.despacho)))) {
          if (ehFundoMan(r)) continue;
          ["F3", "F4"].forEach((k) => aval.set(k, aval.get(k) + 1));
          if (texto(r.despacho) || iso(r.dataSaida) || (pagsPorDespesa.get(texto(r.idDocumento)) || []).length) add("F3", {...ref(r), valor: num(r.valor), destino: "fundos", detalhe: "Fundo " + f + (texto(r.despacho) ? " · despacho " + texto(r.despacho) : "") + (iso(r.dataSaida) ? " · saída " + iso(r.dataSaida) : "")});
          if (iso(r.data) && d0 && iso(r.data) < d0) add("F4", {...ref(r), valor: num(r.valor), destino: "fundos", detalhe: "Despesa " + iso(r.data) + " · entrega " + d0 + " (" + f + ")"});
        }
      });
    }

    // ---------- Saídas e conciliação ----------
    const debitosLivres = new Map();
    movPorConta.forEach((ms, id) => { for (const m of ms) if (m._v < 0 && !movConc.has(texto(m.ID_Movimento))) { const k = id + "|" + cent(-m._v); debitosLivres.set(k, (debitosLivres.get(k) || []).concat([m])); } });
    for (const p of pagsVal) {
      const d = iso(p.Data_Pagamento), r = regPorId.get(texto(p.ID_Despesa)) || {idDocumento: p.ID_Despesa}, id = texto(p.ID_Conta), v = num(p.Valor_Pagamento);
      if (!noPer(d) || !/confirm/.test(chave(p.Estado_Pagamento))) continue;
      ["S1", "S3"].forEach((k) => aval.set(k, aval.get(k) + 1));
      const base_ = {...ref(r), valor: v, data: d, conta: contaNome.get(id), destino: "pagamentos"};
      if (/provis[oó]ria/i.test(texto(p.Observacoes)) && !/confirmada/i.test(texto(p.Observacoes))) add("S1", base_);
      if (!id) { add("S3", base_); continue; }
      const c = conciliadoPag(p);
      const cobre = (ultimoExtracto.get(id) || "") >= addDias(d, 10);
      if (c) {
        aval.set("C2", aval.get("C2") + 1);
        const db = iso(c.Data_Banco);
        if (db && Math.abs(dias(db, d)) > 10) add("C2", {...base_, detalhe: "Registado " + d.split("-").reverse().join("/") + " · banco " + db.split("-").reverse().join("/"), destino: "pagamentos"});
        continue;
      }
      if (!cobre) continue;
      ["S2", "C1"].forEach((k) => aval.set(k, aval.get(k) + 1));
      const cand = (debitosLivres.get(id + "|" + cent(v)) || []).filter((m) => dias(m._d, d) >= -5 && dias(m._d, d) <= 30);
      if (cand.length) add("C1", {...base_, detalhe: "Débito de " + cand[0]._d.split("-").reverse().join("/") + " no extracto", destino: "conciliacao"});
      else add("S2", {...base_, detalhe: "Extracto até " + ultimoExtracto.get(id).split("-").reverse().join("/") + " sem débito de " + r2(v)});
    }

    // ---------- Resultado ----------
    const regras = REGRAS.map((r) => {
      const o = occ.get(r.id).sort((a, b) => b.valor - a.valor);
      return {...r, ocorrencias: o, n: o.length, impacto: r2(o.reduce((s, x) => s + x.valor, 0)), avaliados: Math.max(aval.get(r.id), o.length)};
    });
    const dominios = DOMINIOS.map((d) => {
      const rs = regras.filter((r) => r.dominio === d.id);
      const avaliados = rs.reduce((s, r) => s + r.avaliados, 0), comProblema = rs.reduce((s, r) => s + r.n * GRAV[r.gravidade], 0), peso = rs.reduce((s, r) => s + r.avaliados * GRAV[r.gravidade], 0);
      return {...d, regras: rs, ocorrencias: rs.reduce((s, r) => s + r.n, 0), criticos: rs.filter((r) => r.gravidade === "critico").reduce((s, r) => s + r.n, 0),
        impacto: r2(rs.reduce((s, r) => s + r.impacto, 0)), avaliados, indice: peso ? Math.max(0, Math.round((1 - comProblema / peso) * 100)) : 100};
    });
    const pesoT = dominios.reduce((s, d) => s + d.avaliados, 0);
    const indice = pesoT ? Math.round(dominios.reduce((s, d) => s + d.indice * d.avaliados, 0) / pesoT) : 100;
    // Ocorrências por despesa (para a investigação e a tendência)
    const porDespesa = new Map();
    for (const r of regras) for (const o of r.ocorrencias) if (o.id && regPorId.has(o.id)) porDespesa.set(o.id, (porDespesa.get(o.id) || []).concat([{regra: r.id, gravidade: r.gravidade, titulo: r.titulo, detalhe: o.detalhe}]));
    return {regras, dominios, indice, porDespesa, criticos: regras.filter((r) => r.gravidade === "critico").reduce((s, r) => s + r.n, 0),
      impacto: r2(regras.reduce((s, r) => s + r.impacto, 0)), ultimoExtracto, inicio};
  }

  // ---------- O caminho certo: funil do processo e fugas ----------
  function fluxo(base, res) {
    const {registos = [], pagamentos = []} = base;
    const de = base.de || "0000", ate = base.ate || "9999";
    const linhaDe = new Set();
    for (const d of base.despachos || []) if (d.estado !== "Anulado") for (const l of d.linhas) if (l.estado !== "Retirada") linhaDe.add(l.idDespesa);
    const pags = new Map(); for (const p of pagamentos) if (!anulado(p.Estado_Pagamento)) pags.set(texto(p.ID_Despesa), (pags.get(texto(p.ID_Despesa)) || []).concat([p]));
    const conc = new Set((base.conciliacao || []).map((c) => texto(c.ID_Conciliacao) || texto(c.Tipo_Documento) + "|" + texto(c.ID_Documento)));
    const ls = registos.filter((r) => !anulado(r.estado) && iso(r.data) >= de && iso(r.data) <= ate);
    const etapa = (nome, f, fuga) => { const l = ls.filter(f); return {nome, n: l.length, valor: r2(l.reduce((s, r) => s + num(r.valor), 0)), fuga}; };
    const despachada = (r) => !!texto(r.despacho) || linhaDe.has(texto(r.idDocumento));
    const comSaida = (r) => pago(r) && (iso(r.dataSaida) || (pags.get(texto(r.idDocumento)) || []).some((p) => iso(p.Data_Pagamento)));
    const noBanco = (r) => comSaida(r) && (pags.get(texto(r.idDocumento)) || []).some((p) => { const u = res.ultimoExtracto.get(texto(p.ID_Conta)) || ""; return u && u >= iso(p.Data_Pagamento); });
    const conciliada = (r) => (pags.get(texto(r.idDocumento)) || []).some((p) => conc.has("pagamento|" + texto(p.ID_Pagamento))) || conc.has("despesa|" + texto(r.idDocumento));
    const etapas = [
      etapa("Requisição registada", () => true),
      etapa("Despachada", despachada, "pendentes por despachar"),
      etapa("Saída bancária registada", (r) => despachada(r) && comSaida(r), "despachadas sem saída"),
      etapa("Coberta por extracto", (r) => despachada(r) && noBanco(r), "saídas ainda sem extracto da conta"),
      etapa("Conciliada", (r) => despachada(r) && conciliada(r), "no banco por conciliar ou não encontradas"),
    ];
    const saltos = {pagoSemDespacho: ls.filter((r) => pago(r) && !despachada(r)).length, valorPagoSemDespacho: r2(ls.filter((r) => pago(r) && !despachada(r)).reduce((s, r) => s + num(r.valor), 0))};
    return {etapas, saltos};
  }

  // ---------- Tendência mensal: % de despesas sem ocorrências críticas/de atenção ----------
  function tendencia(registos, res, meses) {
    return meses.map((m) => {
      const ls = registos.filter((r) => !anulado(r.estado) && iso(r.data).slice(0, 7) === m);
      const mal = ls.filter((r) => (res.porDespesa.get(texto(r.idDocumento)) || []).some((o) => o.gravidade !== "info"));
      return {mes: m, n: ls.length, conformes: ls.length - mal.length, pct: ls.length ? Math.round(((ls.length - mal.length) / ls.length) * 100) : null, valorNaoConforme: r2(mal.reduce((s, r) => s + num(r.valor), 0))};
    });
  }

  // ---------- Investigação: o percurso completo de uma despesa ----------
  function rastrear(id, base, res) {
    const r = (base.registos || []).find((x) => texto(x.idDocumento) === texto(id));
    if (!r) return null;
    const ps = (base.pagamentos || []).filter((p) => texto(p.ID_Despesa) === texto(id));
    let grupo = null;
    for (const d of base.despachos || []) for (const l of d.linhas) if (l.idDespesa === texto(id)) grupo = {d, l};
    const conc = (base.conciliacao || []).filter((c) => ps.some((p) => texto(c.ID_Documento) === texto(p.ID_Pagamento)) || (texto(c.Tipo_Documento) === "despesa" && texto(c.ID_Documento) === texto(id)));
    const movs = conc.map((c) => (base.movimentos || []).find((m) => texto(m.ID_Movimento) === texto(c.ID_Movimento))).filter(Boolean);
    const mapa = (base.mapa || []).filter((h) => texto(h.ID_Despesa) === texto(id));
    const passos = [
      {passo: "Requisição", ok: !!iso(r.data), data: iso(r.data), detalhe: [r.requisicao && "Req. " + r.requisicao, r.fornecedor, r.categoria, r.tipoCusto].filter(Boolean).join(" · ")},
      {passo: "Despacho", ok: !!texto(r.despacho) || !!grupo, data: iso(r.dataDespacho) || grupo?.d.data || "", detalhe: [texto(r.despacho), grupo && "agrupado " + grupo.d.numero + " (" + grupo.d.estado + ")"].filter(Boolean).join(" · ") || "sem despacho"},
      {passo: "Aprovação", ok: grupo ? ["Aprovada", "Desembolsada", "Paga"].includes(grupo.l.estado) : !!texto(r.despacho), data: grupo?.d.aprovadoEm || "", detalhe: grupo ? (grupo.d.aprovadoPor || "—") : "despacho espontâneo"},
      {passo: "Desembolso", ok: !!texto(r.meio) || !!grupo?.l.meio, data: grupo?.l.dataDesembolso || "", detalhe: [texto(r.meio) || grupo?.l.meio, texto(r.referencia) || grupo?.l.referencia, texto(r.banco)].filter(Boolean).join(" · ") || "sem meio/referência"},
      {passo: "Saída bancária", ok: pago(r) && (!!iso(r.dataSaida) || ps.some((p) => iso(p.Data_Pagamento))), data: iso(r.dataSaida) || iso(ps[0]?.Data_Pagamento), detalhe: ps.map((p) => texto(p.Estado_Pagamento) + " " + num(p.Valor_Pagamento) + (/provis/i.test(texto(p.Observacoes)) ? " (data provisória)" : "")).join(" · ") || "sem pagamento"},
      {passo: "Banco (extracto)", ok: movs.length > 0, data: iso(movs[0]?.Data_Movimento), detalhe: movs.map((m) => texto(m.Descricao) + " " + num(m.Valor)).join(" · ") || "não ligado a um débito"},
      {passo: "Conciliação", ok: conc.length > 0, data: iso(conc[0]?.Data_Banco), detalhe: conc.map((c) => texto(c.Metodo) || "conciliado").join(" · ") || "por conciliar"},
    ];
    return {registo: r, passos, ocorrencias: res.porDespesa.get(texto(id)) || [], pagamentos: ps, despacho: grupo, mapa};
  }
  function pesquisar(q, registos, limite = 30) {
    const k = chave(q);
    if (k.length < 2) return [];
    const nums = k.replace(/\D/g, "");
    return registos.filter((r) => chave([r.fornecedor, r.requisicao, r.despacho, r.referencia, r.descricao, r.idDocumento].join(" ")).includes(k)
      || (nums.length >= 3 && String(Math.round(num(r.valor))).includes(nums))).slice(0, limite);
  }

  /* Regularizações possíveis: registos fora do ciclo que o sistema sabe corrigir, um tipo de cada vez.
   * Cada grupo: {id, titulo, explicacao, accao (base.regularizar) | operacao, itens:[{id, ref, descricao, valor, ...}]} */
  function regularizacoes(base, res) {
    const regs = base.registos || [];
    const linhaDe = new Map();
    for (const d of base.despachos || []) if (d.estado !== "Anulado") for (const l of d.linhas) if (l.estado !== "Retirada") linhaDe.set(l.idDespesa, {d, l});
    const item = (r, extra = {}) => ({id: texto(r.idDocumento), ref: [r.requisicao && "Req. " + r.requisicao, texto(r.despacho)].filter(Boolean).join(" · ") || texto(r.idDocumento).slice(0, 14),
      descricao: texto(r.fornecedor) || "(sem fornecedor)", empresa: texto(r.empresa), valor: num(r.valor), data: iso(r.data), ...extra});
    const ids = (regra) => new Set((res.regras.find((g) => g.id === regra)?.ocorrencias || []).map((o) => o.id));
    const inv = (d) => { const m = d && d.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m && Number(m[3]) <= 12 ? m[1] + "-" + m[3] + "-" + m[2] : ""; };
    const ordem = (a, b, c) => (!a || !b || dias(b, a) >= -1) && (!b || !c || dias(c, b) >= -1);
    const trocadas = [];
    for (const r of regs.filter((x) => ids("L5").has(texto(x.idDocumento)))) {
      const d = iso(r.data), dd = iso(r.dataDespacho), ds = iso(r.dataSaida);
      // Só quando uma única inversão põe a ordem certa (se várias servem, a correcção é ambígua: fica para análise)
      const cs = [["Data", d, () => ordem(inv(d), dd, ds)], ["Data de Despacho", dd, () => ordem(d, inv(dd), ds)], ["Data de Saída", ds, () => ordem(d, dd, inv(ds))]]
        .filter(([, v, ok]) => v && inv(v) && inv(v) !== v && ok());
      const c = cs.length === 1 ? cs[0] : null;
      if (c) trocadas.push(item(r, {campo: c[0], de: c[1], para: inv(c[1]), detalhe: c[0] + ": " + c[1].split("-").reverse().join("/") + " → " + inv(c[1]).split("-").reverse().join("/")}));
    }
    const grupos = [
      {id: "despacho_pendente", accao: "despacho_pendente", titulo: "Pendentes com nº de despacho num despacho agrupado aprovado",
        explicacao: "Vieram do Mapa de Despachos já despachadas, mas a despesa ficou Pendente. Passam a «Aguardando Saída» no seu despacho; depois regista-se a saída em Pagamentos e Saídas.",
        itens: regs.filter((r) => chave(r.estado) === "pendente" && texto(r.despacho) && linhaDe.get(texto(r.idDocumento))?.l.estado === "Aprovada").map((r) => item(r, {detalhe: "Despacho agrupado " + linhaDe.get(texto(r.idDocumento)).d.numero}))},
      {id: "atribuir_numero", accao: "atribuir_numero", pedeData: "Data do despacho", titulo: "Aguardando saída sem nº de despacho",
        explicacao: "Foram despachadas sem número: recebem um nº DES novo com a data do despacho indicada.",
        itens: regs.filter((r) => chave(r.estado) === "aguardando saida" && !texto(r.despacho) && !linhaDe.has(texto(r.idDocumento))).map((r) => item(r, {dataSugerida: iso(r.dataDespacho) || iso(r.data)}))},
      {id: "regularizar_pago", accao: "regularizar_pago", pedeAutorizacao: true, titulo: "Pagas sem despacho",
        explicacao: "Saltaram a aprovação. A regularização dá-lhes um nº de despacho (Finalizado) e regista nas observações quem autorizou o pagamento.",
        itens: regs.filter((r) => ids("D1").has(texto(r.idDocumento))).map((r) => item(r, {dataSugerida: iso(r.dataSaida) || iso(r.data)}))},
      {id: "definir_pendente", accao: "definir_pendente", titulo: "Despesas sem estado",
        explicacao: "Foram lançadas fora do ciclo (directamente no Excel). As que têm valor, fornecedor e empresa passam a Pendente; as outras têm de ser completadas no Excel (linha indicada).",
        itens: regs.filter((r) => !texto(r.estado)).map((r) => item(r, {bloqueada: !(num(r.valor) > 0 && texto(r.fornecedor) && texto(r.empresa)), detalhe: !(num(r.valor) > 0) ? "sem valor" : !texto(r.empresa) ? "sem empresa" : !texto(r.fornecedor) ? "sem fornecedor" : "", nr: texto(r.nr)}))},
      {id: "pago_sem_saida", operacao: "base.registar_saida", pedeData: "Data da saída bancária", titulo: "Pagas sem data de saída",
        explicacao: "Sem data de saída o pagamento não entra nos saldos nem na conciliação. Indique a data em que saiu do banco.",
        itens: regs.filter((r) => ids("L3").has(texto(r.idDocumento))).map((r) => item(r, {dataSugerida: iso(r.dataDespacho) || iso(r.data)}))},
      {id: "corrigir_data", accao: "corrigir_data", titulo: "Datas com o dia e o mês trocados",
        explicacao: "A ordem requisição → despacho → saída só fica certa invertendo o dia e o mês de uma das datas (erro típico do Excel). A correcção fica anotada nas observações.",
        itens: trocadas},
    ];
    return grupos.map((g) => ({...g, valor: r2(g.itens.reduce((s, x) => s + x.valor, 0))}));
  }

  // Dados obrigatórios de uma despesa para ser despachada (o mesmo critério da regra L1 e do Office Script)
  function emFalta(r) {
    return [["fornecedor", r.fornecedor], ["empresa", r.empresa], ["categoria", r.categoria], ["tipo de custo", r.tipoCusto], ["valor", num(r.valor) > 0 ? "x" : ""]].filter(([, x]) => !texto(x)).map(([n]) => n);
  }

  return Object.freeze({regularizacoes, emFalta, DOMINIOS, REGRAS, REGRA, GRAV, avaliar, fluxo, tendencia, rastrear, pesquisar, iso});
});
