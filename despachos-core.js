/* Despachos — motor (sem DOM). Navegador: window.TES_DESPACHOS; Node: module.exports (testes).
 *
 * Dois tipos de despacho:
 *  - Espontâneo: uma despesa, emitido na ficha da despesa (fluxo V9 «despacho.registar», já existente).
 *  - Agrupado: várias despesas pendentes juntas num despacho, com um ciclo próprio:
 *      Em preparação → Por Aprovar (enviado à Direcção) → Aprovado (o que não foi aprovado é retirado e volta a
 *      Pendente) → Desembolsado (cada saída com meio, conta e nº do cheque / código da transferência) →
 *      Finalizado (todas as saídas bancárias com data).
 *    A data do despacho e a data da saída bancária são distintas: só a saída bancária mexe no saldo do banco.
 * Gravação: Office Script TesourariaBaseMae, operação «base.despacho» (tabelas tbl_Despachos e tbl_DespachoLinhas,
 * e os campos do despacho na tabela Lançamentos). Sem ligação, o mesmo ciclo corre localmente com `aplicar`.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TES_DESPACHOS = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ESTADOS = Object.freeze(["Em preparação", "Por Aprovar", "Aprovado", "Desembolsado", "Finalizado", "Anulado"]);
  const ETAPAS = Object.freeze([
    {estado: "Em preparação", nome: "Agrupar", texto: "Arraste as despesas pendentes para o despacho"},
    {estado: "Por Aprovar", nome: "Direcção", texto: "Enviado à Direcção para aprovação"},
    {estado: "Aprovado", nome: "Desembolso", texto: "Registar cada saída: cheque ou transferência"},
    {estado: "Desembolsado", nome: "Saída bancária", texto: "Confirmar a data em que o dinheiro saiu do banco"},
    {estado: "Finalizado", nome: "Concluído", texto: "Todas as saídas bancárias registadas"},
  ]);
  const LINHA = Object.freeze({incluida: "Incluída", aprovada: "Aprovada", retirada: "Retirada", desembolsada: "Desembolsada", paga: "Paga"});
  const MEIOS = Object.freeze(["Cheque", "Transferência"]);
  // Paleta categórica validada (ordem fixa; daltonismo e contraste verificados com o validador da skill dataviz)
  const PALETA = Object.freeze(["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]);
  const CHAVE_COR = "Cor_Empresa:";

  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const numero = (v) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : 0;
    let s = texto(v).replace(/\s/g, "");
    if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (s.includes(",")) s = s.replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };
  const cent = (v) => Math.round(numero(v) * 100);
  const soma = (lista, f) => lista.reduce((s, x) => s + cent(f(x)), 0) / 100;
  const chave = (v) => texto(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  function iso(v) {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" && v > 1000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const t = texto(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = t.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})/);
    if (m) return m[3] + "-" + m[2] + "-" + m[1];
    if (/^\d{4,6}(\.\d+)?$/.test(t)) return iso(Number(t));
    return "";
  }

  // ---------- Fixo / variável ----------
  function tipoCusto(v) {
    const k = chave(v);
    if (/fix/.test(k)) return {codigo: "F", nome: "Fixo", classe: "fixo"};
    if (/variav/.test(k)) return {codigo: "V", nome: "Variável", classe: "variavel"};
    if (/acert/.test(k)) return {codigo: "A", nome: "Acerto de contas", classe: "acerto"};
    return {codigo: "?", nome: "Sem tipo de custo", classe: "sem-tipo"};
  }

  // ---------- Empresas e cores ----------
  // empresas: [{id, nome, abreviado, observacoes}] (tblEmpresas). Os registos usam às vezes uma designação alternativa
  // («H. Inhambane», «Indígena»), indicada nas Observações do cadastro.
  function empresaOficial(nome, empresas) {
    const k = chave(nome);
    if (!k) return "";
    for (const e of empresas || []) {
      const alternativas = [e.nome, e.abreviado, ...(texto(e.observacoes).match(/registos:\s*([^;]+?)\.?\s*(;|$)/i) || []).slice(1, 2)];
      if (alternativas.some((a) => a && chave(a) === k)) return texto(e.nome);
    }
    return texto(nome);
  }
  // tblConfiguracoes → {empresa: cor}
  function coresDaConfiguracao(linhas) {
    const out = {};
    for (const l of linhas || []) {
      const k = texto(l.Chave);
      if (k.startsWith(CHAVE_COR) && /^#[0-9a-f]{6}$/i.test(texto(l.Valor))) out[k.slice(CHAVE_COR.length)] = texto(l.Valor).toLowerCase();
    }
    return out;
  }
  // Cor da empresa: a definida nas definições; senão uma da paleta, estável pela ordem do cadastro.
  function corDaEmpresa(nome, cores, empresas) {
    const oficial = empresaOficial(nome, empresas);
    if (cores && cores[oficial]) return cores[oficial];
    const lista = (empresas || []).map((e) => texto(e.nome));
    let i = lista.indexOf(oficial);
    if (i < 0) { i = 0; for (const ch of chave(oficial)) i = (i * 31 + ch.charCodeAt(0)) % 997; i += lista.length; }
    return oficial ? PALETA[i % PALETA.length] : "#94a3b8";
  }
  // Texto legível sobre a cor (contraste WCAG simples)
  function textoSobre(hex) {
    const m = texto(hex).match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (!m) return "#182330";
    const [r, g, b] = m.slice(1).map((x) => { const c = parseInt(x, 16) / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#182330" : "#ffffff";
  }

  // ---------- Leitura da base ----------
  function linhaDaBase(l) {
    return {id: texto(l.ID_Linha), idDespacho: texto(l.ID_Despacho), numero: texto(l.Nr_Despacho), idDespesa: texto(l.ID_Despesa), nr: texto(l.Nr),
      requisicao: texto(l.Requisicao), empresa: texto(l.Empresa), fornecedor: texto(l.Fornecedor), tipoCusto: texto(l.Tipo_Custo),
      valor: numero(l.Valor), ordem: numero(l.Ordem), estado: texto(l.Estado_Linha) || LINHA.incluida, motivo: texto(l.Motivo),
      idConta: texto(l.ID_Conta), conta: texto(l.Conta), banco: texto(l.Banco), nrConta: texto(l.Nr_Conta), meio: texto(l.Meio_Pagamento),
      referencia: texto(l.Referencia), dataDesembolso: iso(l.Data_Desembolso), dataSaida: iso(l.Data_Saida), idPagamento: texto(l.ID_Pagamento)};
  }
  function despachosDaBase(tblDespachos, tblLinhas) {
    const porDespacho = new Map();
    for (const l of (tblLinhas || []).map(linhaDaBase)) if (l.idDespacho) porDespacho.set(l.idDespacho, (porDespacho.get(l.idDespacho) || []).concat([l]));
    return (tblDespachos || []).filter((d) => texto(d.ID_Despacho)).map((d) => ({
      id: texto(d.ID_Despacho), numero: texto(d.Nr_Despacho), tipo: texto(d.Tipo) || "Agrupado", estado: texto(d.Estado) || "Em preparação",
      data: iso(d.Data_Despacho), descricao: texto(d.Descricao), observacoes: texto(d.Observacoes),
      criadoEm: texto(d.Data_Criacao), enviadoEm: iso(d.Data_Envio), aprovadoEm: iso(d.Data_Aprovacao), aprovadoPor: texto(d.Aprovado_Por),
      finalizadoEm: iso(d.Data_Finalizacao), utilizador: texto(d.Utilizador),
      linhas: (porDespacho.get(texto(d.ID_Despacho)) || []).sort((a, b) => a.ordem - b.ordem),
    })).sort((a, b) => (b.data || "").localeCompare(a.data || "") || b.numero.localeCompare(a.numero));
  }

  // Linhas «vivas»: ocupam a despesa (não retiradas, despacho não anulado)
  const viva = (d, l) => d.estado !== "Anulado" && l.estado !== LINHA.retirada;
  function despesasOcupadas(despachos) {
    const m = new Map();
    for (const d of despachos || []) for (const l of d.linhas) if (viva(d, l)) m.set(l.idDespesa, d);
    return m;
  }
  // Despesas pendentes disponíveis para agrupar: estado Pendente, sem nº de despacho, fora de outro despacho e de fundos de maneio.
  function despesasPendentes(registos, despachos) {
    const ocupadas = despesasOcupadas(despachos);
    // Despesas já pagas por um fundo de maneio («ID Fundo») não se despacham: seriam pagas duas vezes
    return (registos || []).filter((r) => chave(r.estado) === "pendente" && !texto(r.despacho) && texto(r.idDocumento) && !ocupadas.has(texto(r.idDocumento))
      && !(texto(r.idFundo) && !/^fundo( de)? maneio/.test(chave(r.categoria))));
  }
  const numerosAgrupados = (despachos) => new Set((despachos || []).map((d) => d.numero).filter(Boolean));
  // Despesas que pertencem a um despacho agrupado (vivo): não aparecem nos espontâneos, mesmo com nº de despacho próprio
  const despesasAgrupadas = (despachos) => new Set([...despesasOcupadas(despachos).keys()]);

  // ---------- Resumo e etapa ----------
  function resumo(d) {
    const vivas = d.linhas.filter((l) => l.estado !== LINHA.retirada);
    const porEmpresa = new Map();
    for (const l of vivas) { const e = porEmpresa.get(l.empresa) || {empresa: l.empresa, n: 0, total: 0}; e.n++; e.total = (cent(e.total) + cent(l.valor)) / 100; porEmpresa.set(l.empresa, e); }
    const conta = (f) => vivas.filter(f).length;
    return {
      n: vivas.length, total: soma(vivas, (l) => l.valor), retiradas: d.linhas.length - vivas.length,
      fixos: soma(vivas.filter((l) => tipoCusto(l.tipoCusto).codigo === "F"), (l) => l.valor),
      variaveis: soma(vivas.filter((l) => tipoCusto(l.tipoCusto).codigo === "V"), (l) => l.valor),
      desembolsadas: conta((l) => l.estado === LINHA.desembolsada || l.estado === LINHA.paga),
      pagas: conta((l) => l.estado === LINHA.paga),
      porEmpresa: [...porEmpresa.values()].sort((a, b) => b.total - a.total),
    };
  }
  const etapa = (d) => (d.estado === "Anulado" ? -1 : Math.max(0, ETAPAS.findIndex((e) => e.estado === d.estado)));

  // Próximo nº DES-AAAA-NNNN (o Office Script atribui o definitivo; isto serve o modo local)
  function proximoNumero(numeros, data) {
    const ano = texto(data).slice(0, 4);
    if (!/^\d{4}$/.test(ano)) return "";
    let max = 0;
    for (const n of numeros || []) { const m = texto(n).match(/^DES-(\d{4})-(\d+)$/i); if (m && m[1] === ano) max = Math.max(max, Number(m[2])); }
    return "DES-" + ano + "-" + String(max + 1).padStart(4, "0");
  }

  // ---------- Validação dos pedidos (a mesma regra que o Office Script aplica) ----------
  const ACCOES = {
    guardar: ["Em preparação"], enviar: ["Em preparação"], devolver: ["Por Aprovar"], aprovar: ["Por Aprovar"],
    desembolsar: ["Aprovado"], saida: ["Aprovado", "Desembolsado"], anular: ["Em preparação", "Por Aprovar", "Aprovado"],
  };
  function validar(d, pedido, registos) {
    const erros = [], a = texto(pedido.accao);
    if (!ACCOES[a]) return ["Acção desconhecida: " + a];
    if (d && ACCOES[a].indexOf(d.estado) < 0) erros.push("O despacho " + (d.numero || "") + " está «" + d.estado + "»: não permite «" + a + "».");
    if (!d && a !== "guardar") erros.push("Despacho inexistente.");
    if (a === "guardar") {
      if (!iso(pedido.despacho?.Data_Despacho)) erros.push("Indique a data do despacho.");
      const ids = (pedido.linhas || []).map((l) => texto(l.ID_Despesa));
      if (new Set(ids).size !== ids.length) erros.push("Há despesas repetidas no despacho.");
      for (const l of pedido.linhas || []) if (!(numero(l.Valor) > 0)) erros.push("Valor inválido na requisição " + texto(l.Requisicao) + ".");
    }
    if (a === "enviar" && !d?.linhas.some((l) => l.estado !== LINHA.retirada)) erros.push("O despacho não tem despesas.");
    if (a === "aprovar") {
      if (!texto(pedido.aprovado_por)) erros.push("Indique quem aprovou (Direcção).");
      const vivas = d ? d.linhas.filter((l) => l.estado !== LINHA.retirada).map((l) => l.idDespesa) : [];
      const ap = (pedido.aprovadas || []).map(texto), ret = (pedido.retiradas || []).map((r) => texto(r.ID_Despesa));
      if (!ap.length) erros.push("Aprove pelo menos uma despesa (ou anule o despacho).");
      if (vivas.some((id) => ap.indexOf(id) < 0 && ret.indexOf(id) < 0)) erros.push("Cada despesa tem de ser aprovada ou retirada.");
    }
    if (a === "desembolsar") {
      if (!(pedido.linhas || []).length) erros.push("Seleccione as despesas a desembolsar.");
      for (const l of pedido.linhas || []) {
        const linha = d?.linhas.find((x) => x.idDespesa === texto(l.ID_Despesa));
        const onde = "Requisição " + (linha?.requisicao || texto(l.ID_Despesa)) + ": ";
        if (!linha || linha.estado !== LINHA.aprovada) erros.push(onde + "não está aprovada por desembolsar.");
        if (MEIOS.indexOf(texto(l.Meio_Pagamento)) < 0) erros.push(onde + "escolha cheque ou transferência.");
        if (!texto(l.ID_Conta)) erros.push(onde + "escolha a conta de saída.");
        if (!texto(l.Referencia)) erros.push(onde + (texto(l.Meio_Pagamento) === "Cheque" ? "indique o nº do cheque." : "indique o código da transferência."));
        if (!iso(l.Data_Desembolso)) erros.push(onde + "indique a data do desembolso.");
      }
    }
    if (a === "saida") {
      if (!(pedido.linhas || []).length) erros.push("Seleccione as saídas bancárias a confirmar.");
      for (const l of pedido.linhas || []) {
        const linha = d?.linhas.find((x) => x.idDespesa === texto(l.ID_Despesa));
        const onde = "Requisição " + (linha?.requisicao || texto(l.ID_Despesa)) + ": ";
        if (!linha || linha.estado !== LINHA.desembolsada) erros.push(onde + "ainda não foi desembolsada.");
        else if (iso(l.Data_Saida) && iso(l.Data_Saida) < linha.dataDesembolso) erros.push(onde + "a saída bancária não pode ser anterior ao desembolso.");
        if (!iso(l.Data_Saida)) erros.push(onde + "indique a data da saída bancária.");
      }
    }
    if (a === "anular" && d && d.linhas.some((l) => l.estado === LINHA.desembolsada || l.estado === LINHA.paga)) erros.push("Já há saídas desembolsadas: não é possível anular.");
    if (registos && a === "guardar") {
      const porId = new Map(registos.map((r) => [texto(r.idDocumento), r]));
      for (const l of pedido.linhas || []) {
        const r = porId.get(texto(l.ID_Despesa));
        if (r && chave(r.estado) !== "pendente") erros.push("Requisição " + texto(l.Requisicao) + ": já não está pendente (" + r.estado + ").");
      }
    }
    return erros;
  }

  // ---------- Aplicar (modo local; espelha o Office Script) ----------
  // estado: {despachos:[...], lancamentos: Map idDespesa → {estado, despacho, dataDespacho, estadoDespacho, dataSaida, meio, referencia, idConta}}
  function aplicar(estado, pedido, {hoje = new Date().toISOString().slice(0, 10), registos} = {}) {
    const despachos = estado.despachos.map((d) => ({...d, linhas: d.linhas.map((l) => ({...l}))}));
    const lanc = new Map(estado.lancamentos);
    const id = texto(pedido.ID_Despacho || pedido.despacho?.ID_Despacho);
    let d = despachos.find((x) => x.id === id) || null;
    const erros = validar(d, pedido, registos);
    if (erros.length) return {ok: false, erros, estado};
    const mudar = (idDespesa, campos) => lanc.set(idDespesa, {...(lanc.get(idDespesa) || {}), ...campos});
    const vivas = () => d.linhas.filter((l) => l.estado !== LINHA.retirada);
    const a = pedido.accao;
    if (a === "guardar") {
      const cab = pedido.despacho;
      if (!d) {
        d = {id, numero: proximoNumero(despachos.map((x) => x.numero).concat([...lanc.values()].map((x) => x.despacho), (registos || []).map((r) => r.despacho)), cab.Data_Despacho),
          tipo: "Agrupado", estado: "Em preparação", criadoEm: hoje, linhas: []};
        despachos.unshift(d);
      }
      Object.assign(d, {data: iso(cab.Data_Despacho), descricao: texto(cab.Descricao), observacoes: texto(cab.Observacoes)});
      d.linhas = (pedido.linhas || []).map((l, i) => linhaDaBase({...l, ID_Linha: id + "|" + texto(l.ID_Despesa), ID_Despacho: id, Nr_Despacho: d.numero, Ordem: i + 1, Estado_Linha: LINHA.incluida}));
    } else if (a === "enviar") {
      d.estado = "Por Aprovar"; d.enviadoEm = hoje;
      for (const l of vivas()) mudar(l.idDespesa, {despacho: d.numero, dataDespacho: d.data, estadoDespacho: "Por Aprovar"});
    } else if (a === "devolver") {
      d.estado = "Em preparação";
      for (const l of vivas()) mudar(l.idDespesa, {despacho: "", dataDespacho: "", estadoDespacho: ""});
    } else if (a === "aprovar") {
      const ret = new Map((pedido.retiradas || []).map((r) => [texto(r.ID_Despesa), texto(r.Motivo)]));
      for (const l of vivas()) {
        if (ret.has(l.idDespesa)) { l.estado = LINHA.retirada; l.motivo = ret.get(l.idDespesa) || "Não aprovada"; mudar(l.idDespesa, {despacho: "", dataDespacho: "", estadoDespacho: ""}); }
        else { l.estado = LINHA.aprovada; mudar(l.idDespesa, {estadoDespacho: "Aprovado", estado: "Aguardando Saída"}); }
      }
      Object.assign(d, {estado: "Aprovado", aprovadoEm: hoje, aprovadoPor: texto(pedido.aprovado_por)});
    } else if (a === "desembolsar") {
      for (const p of pedido.linhas) {
        const l = d.linhas.find((x) => x.idDespesa === texto(p.ID_Despesa));
        Object.assign(l, {estado: LINHA.desembolsada, idConta: texto(p.ID_Conta), conta: texto(p.Conta), banco: texto(p.Banco), nrConta: texto(p.Nr_Conta),
          meio: texto(p.Meio_Pagamento), referencia: texto(p.Referencia), dataDesembolso: iso(p.Data_Desembolso), idPagamento: "DSP|" + l.id});
        mudar(l.idDespesa, {meio: l.meio, referencia: l.referencia, idConta: l.idConta});
      }
      if (vivas().every((l) => l.estado !== LINHA.aprovada)) d.estado = "Desembolsado";
    } else if (a === "saida") {
      for (const p of pedido.linhas) {
        const l = d.linhas.find((x) => x.idDespesa === texto(p.ID_Despesa));
        l.estado = LINHA.paga; l.dataSaida = iso(p.Data_Saida);
        mudar(l.idDespesa, {dataSaida: l.dataSaida, estado: "Pago"});
      }
      if (vivas().every((l) => l.estado === LINHA.paga)) {
        d.estado = "Finalizado"; d.finalizadoEm = hoje;
        for (const l of vivas()) mudar(l.idDespesa, {estadoDespacho: "Finalizado"});
      }
    } else if (a === "anular") {
      for (const l of vivas()) {
        l.estado = LINHA.retirada; l.motivo = texto(pedido.motivo) || "Despacho anulado";
        mudar(l.idDespesa, {despacho: "", dataDespacho: "", estadoDespacho: "", estado: "Pendente"});
      }
      d.estado = "Anulado";
    }
    return {ok: true, erros: [], estado: {despachos, lancamentos: lanc}, despacho: d};
  }

  // ---------- Saldos por conta ----------
  // Saldo do último extracto importado, menos o que já saiu ou vai sair e ainda não aparece no extracto:
  //  - saídas bancárias registadas depois da data do extracto (tblPagamentos confirmados e linhas pagas);
  //  - desembolsos sem saída bancária (cheques emitidos / transferências ordenadas, «em trânsito»);
  //  - despachos espontâneos «Aguardando Saída» com conta escolhida (comprometido).
  // Os despachos agrupados aprovados ainda sem desembolso não têm conta: contam no total «por desembolsar».
  function saldosPorConta({contas = [], movimentos = [], pagamentos = [], despachos = [], registos = []} = {}) {
    const porConta = new Map();
    for (const c of contas) {
      const id = texto(c.ID_Conta);
      if (!id || /inactiv/.test(chave(c.Estado))) continue;
      porConta.set(id, {idConta: id, designacao: texto(c.Designacao_Conta) || texto(c.Conta) || id, banco: texto(c.Banco), moeda: texto(c.Moeda),
        saldoExtracto: null, dataExtracto: "", saidasPosExtracto: 0, emTransito: 0, comprometido: 0, nTransito: 0});
    }
    movimentos.forEach((m, i) => {
      const s = porConta.get(texto(m.ID_Conta)), dt = iso(m.Data_Movimento);
      if (!s || texto(m.Saldo) === "" || !dt) return;
      if (dt > s.dataExtracto || (dt === s.dataExtracto)) { s.dataExtracto = dt; s.saldoExtracto = numero(m.Saldo); }
    });
    const vistos = new Set(), despesasComPagamento = new Set(pagamentos.map((p) => texto(p.ID_Despesa)).filter(Boolean));
    for (const p of pagamentos) {
      const s = porConta.get(texto(p.ID_Conta));
      if (!s || /anulad|cancelad|estornad/.test(chave(p.Estado_Pagamento))) continue;
      vistos.add(texto(p.ID_Pagamento));
      const dt = iso(p.Data_Pagamento);
      if (/confirm/.test(chave(p.Estado_Pagamento)) && dt) { if (s.dataExtracto && dt > s.dataExtracto) s.saidasPosExtracto += cent(p.Valor_Pagamento); }
      else if (!dt) { s.emTransito += cent(p.Valor_Pagamento); s.nTransito++; }
    }
    let porDesembolsar = 0;
    const agrupadas = new Set();
    for (const d of despachos) for (const l of d.linhas) {
      if (!viva(d, l)) continue;
      agrupadas.add(l.idDespesa);
      if (l.estado === LINHA.aprovada) { porDesembolsar += cent(l.valor); continue; }
      const s = porConta.get(l.idConta);
      if (!s || vistos.has(l.idPagamento) || despesasComPagamento.has(l.idDespesa)) continue;
      if (l.estado === LINHA.desembolsada) { s.emTransito += cent(l.valor); s.nTransito++; }
      else if (l.estado === LINHA.paga && s.dataExtracto && l.dataSaida > s.dataExtracto) s.saidasPosExtracto += cent(l.valor);
    }
    for (const r of registos) {
      if (chave(r.estado) !== "aguardando saida" || agrupadas.has(texto(r.idDocumento))) continue;
      const s = porConta.get(texto(r.idConta));
      if (s) s.comprometido += cent(r.valor);
    }
    const lista = [...porConta.values()].map((s) => {
      const out = {...s, saidasPosExtracto: s.saidasPosExtracto / 100, emTransito: s.emTransito / 100, comprometido: s.comprometido / 100};
      out.saldoDisponivel = s.saldoExtracto === null ? null : (cent(s.saldoExtracto) - s.saidasPosExtracto - s.emTransito) / 100;
      out.saldoPrevisto = out.saldoDisponivel === null ? null : (cent(out.saldoDisponivel) - s.comprometido) / 100;
      return out;
    });
    return {contas: lista, porDesembolsar: porDesembolsar / 100};
  }

  // ---------- Pesquisa e ordenação das pendentes ----------
  function filtrarPendentes(lista, {texto: q = "", empresa = "", tipo = "", ordem = "prioridade"} = {}) {
    const k = chave(q);
    const out = lista.filter((r) => (!empresa || r.empresaOficial === empresa) && (!tipo || tipoCusto(r.tipoCusto).codigo === tipo)
      && (!k || chave([r.requisicao, r.fornecedor, r.descricao, r.categoria, r.nr, r.valor].join(" ")).includes(k)));
    const pr = (r) => { const n = Number(texto(r.prioridade)); return Number.isFinite(n) && texto(r.prioridade) ? n : 99; };
    const f = {
      prioridade: (a, b) => pr(a) - pr(b) || (a.data || "").localeCompare(b.data || ""),
      data: (a, b) => (a.data || "").localeCompare(b.data || ""),
      valor: (a, b) => numero(b.valor) - numero(a.valor),
      fornecedor: (a, b) => texto(a.fornecedor).localeCompare(texto(b.fornecedor), "pt"),
    }[ordem] || (() => 0);
    return out.sort(f);
  }

  const pedido = (accao, campos) => ({operacao: "base.despacho", accao, id_pedido: (globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random()), ...campos});

  return Object.freeze({ESTADOS, ETAPAS, LINHA, MEIOS, PALETA, CHAVE_COR, tipoCusto, empresaOficial, coresDaConfiguracao, corDaEmpresa, textoSobre,
    despachosDaBase, despesasPendentes, despesasOcupadas, despesasAgrupadas, numerosAgrupados, resumo, etapa, proximoNumero, validar, aplicar,
    saldosPorConta, filtrarPendentes, pedido, iso, numero});
});
