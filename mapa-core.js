/* Mapa de Despachos (folha Excel diária da Tesouraria) — leitura e cruzamento com a base. Sem DOM.
 * Navegador: window.TES_MAPA; Node: module.exports (testes).
 *
 * O mapa tem, por dia, um bloco «REQUISICAO/PEDIDO de DESPACHO <data>» com as linhas
 *   DATA | VALOR | FORNECEDOR / REQUISITANTE | DESCRIÇÃO | CONTA
 * fechado por TOTAL, e a seguir o quadro SALDOS (CONTA | INICIAL | SAÍDAS | REMANESCENTE), em que a fórmula das
 * SAÍDAS (=B219+B220…) diz de que conta saiu cada linha. Os primeiros blocos têm a CONTA na coluna A.
 *
 * Cuidados com o ficheiro:
 *  - as datas que o Excel guardou como data têm o dia e o mês trocados (09/12/2026 ficou 12 de Setembro): troca-se;
 *  - a data do cabeçalho do bloco prevalece; linhas sem data herdam a do bloco; anos errados (2025, 2027) → 2026;
 *  - a mesma requisição repetida em dias seguidos (passou para o despacho do dia seguinte) conta uma vez (a última);
 *  - «REQUISICOES PARA HOJE» é uma lista de propostas, não um despacho.
 * Resultado: para cada linha, a despesa existente em Lançamentos (mesmo valor, data próxima, fornecedor parecido) ou
 * uma despesa nova; a data da saída bancária vem do débito no extracto (mesma conta e valor) ou, sem extracto, fica a
 * data do despacho como provisória.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TES_MAPA = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const chave = (v) => texto(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const cent = (v) => Math.round(Number(v) * 100);
  const PALAVRAS_VAZIAS = new Set("de da do das dos e a o para pagamento pag compra levantamento lda sa sarl ei mz mocambique referente ao".split(" "));
  const palavras = (s) => new Set(chave(s).split(" ").filter((w) => w.length > 2 && !PALAVRAS_VAZIAS.has(w) && !/^\d+$/.test(w)));
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

  // Rótulos do mapa (VISTA, BCI-…, ABSA-…) → conta do cadastro: deduzidos das despesas já registadas que a linha do mapa
  // encontra (a conta mais usada por essas despesas), ou escolhidos no ecrã. Não há nº de contas no código.
  const rotulo = (s) => texto(s).toUpperCase().replace(/\s+/g, " ").replace(/\s*-\s*$/, "").trim();

  // ---------- Células ----------
  // grelha: linhas de células {v, f} (SheetJS denso) ou valores simples. Linha i da grelha = linha i+1 do Excel.
  const cel = (g, r, c) => { const x = (g[r] || [])[c]; return x && typeof x === "object" && !(x instanceof Date) ? x : {v: x}; };
  const val = (g, r, c) => cel(g, r, c).v;
  const formula = (g, r, c) => texto(cel(g, r, c).f);
  const iso = (a, m, d) => { const x = new Date(Date.UTC(a, m - 1, d)); return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : ""; };
  // Data de uma célula da coluna A. Número de série (data do Excel) → dia e mês trocados; texto dd/mm/aaaa → tal e qual.
  function dataCelula(v) {
    if (v instanceof Date) return iso(v.getFullYear(), v.getDate(), v.getMonth() + 1) || iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
    if (typeof v === "number" && v > 30000 && v < 60000) {
      const x = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
      const a = x.getUTCFullYear(), m = x.getUTCMonth() + 1, d = x.getUTCDate();
      return iso(a, d, m) || iso(a, m, d);
    }
    const m = texto(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? iso(+m[3], +m[2], +m[1]) : "";
  }
  const corrigirAno = (d) => (d && d.slice(0, 4) !== "2026" && /^20(25|27)$/.test(d.slice(0, 4)) ? "2026" + d.slice(4) : d);

  // ---------- Leitura ----------
  function lerMapa(g) {
    const blocos = [];
    let b = null;
    const novo = (linha, cab) => { const m = texto(cab).match(/(\d{2}\/\d{2}\/\d{4})/); b = {linha, cabecalho: texto(cab), data: m ? dataCelula(m[1]) : "", propostas: /^REQUISICOES PARA HOJE/i.test(texto(cab)), linhas: [], saldos: [], fechado: false}; blocos.push(b); };
    for (let r = 0; r < g.length; r++) {
      const a = val(g, r, 0), au = texto(a).toUpperCase();
      if (/^REQUISI[CÇ][AÃO]O?\/PEDIDO|^REQUISICOES PARA HOJE/.test(au)) { novo(r + 1, a); continue; }
      // Bloco sem cabeçalho: uma data com valor depois de um bloco fechado
      if ((!b || b.fechado) && dataCelula(a) && typeof val(g, r, 1) === "number") novo(r + 1, "");
      if (!b) continue;
      if (au === "DATA" || au === "CONTA") continue;
      if (au === "TOTAL") { b.fechado = true; continue; }
      if (au === "SALDOS") {
        b.fechado = true;
        for (r++; r < g.length; r++) {
          const c = texto(val(g, r, 0)), cu = c.toUpperCase();
          if (!c || cu === "TOTAL" || /^REQUISI/.test(cu)) { r--; break; }
          b.saldos.push({linha: r + 1, conta: c, inicial: val(g, r, 1), saidas: val(g, r, 2), remanescente: val(g, r, 3), formulaSaidas: formula(g, r, 2), nota: texto(val(g, r, 4))});
        }
        continue;
      }
      if (b.fechado) continue;
      const v = val(g, r, 1), quem = texto(val(g, r, 2)), desc = texto(val(g, r, 3));
      if (v === undefined || v === null || v === "") { if (!quem && !desc) continue; }
      b.linhas.push({linha: r + 1, a, dataLinha: dataCelula(a), valor: typeof v === "number" ? v : Number(texto(v).replace(/\s/g, "").replace(",", ".")), formulaValor: formula(g, r, 1),
        quem, desc, colunaE: texto(val(g, r, 4))});
    }
    // Conta de cada linha: fórmula das SAÍDAS, senão coluna E (se for uma conta), senão coluna A (blocos antigos)
    let dataAnterior = "";
    const todosRotulos = new Set(blocos.flatMap((x) => x.saldos.map((s) => rotulo(s.conta))));
    for (const bl of blocos) {
      const porRef = new Map();
      for (const s of bl.saldos) for (const m of s.formulaSaidas.matchAll(/B(\d+)/g)) porRef.set(+m[1], s.conta);
      const rotulosSaldos = new Set(bl.saldos.map((s) => rotulo(s.conta)));
      const datas = bl.linhas.map((l) => l.dataLinha).filter(Boolean).sort();
      const dataBloco = corrigirAno(bl.data || moda(datas) || dataAnterior);
      for (const l of bl.linhas) {
        const e = rotulo(l.colunaE), a = typeof l.a === "string" && !dataCelula(l.a) ? rotulo(l.a) : "";
        l.contaMapa = porRef.has(l.linha) ? rotulo(porRef.get(l.linha)) : e && (rotulosSaldos.has(e) || todosRotulos.has(e) || /VISTA|BCI|ABSA|ACCESS|MPESA|\(\d{4}\)/.test(e)) ? e : a;
        l.origemConta = porRef.has(l.linha) ? "saldos" : l.contaMapa ? (l.contaMapa === e ? "coluna" : "coluna A") : "";
        const d = bl.data || l.dataLinha;
        l.data = corrigirAno(d || dataBloco);
        l.notas = [];
        if (!d) l.notas.push(dataBloco ? "data do bloco" : "sem data");
        if (d && corrigirAno(d) !== d) l.notas.push("ano corrigido (" + d.slice(0, 4) + ")");
        if (l.formulaValor && /[A-Z]\d/.test(l.formulaValor)) l.notas.push("valor por fórmula");
      }
      if (dataBloco) dataAnterior = dataBloco;
      bl.dataEfectiva = dataBloco;
    }
    return blocos;
  }
  function moda(lista) { const c = new Map(); let m = "", n = 0; for (const x of lista) { const k = (c.get(x) || 0) + 1; c.set(x, k); if (k > n) { n = k; m = x; } } return m; }

  // ---------- Contas ----------
  function resolverConta(rot, contas, mapa = {}) {
    const r = rotulo(rot);
    if (!r) return null;
    const alvo = mapa[r];
    if (!alvo) return null;
    const c = (contas || []).find((x) => texto(x.ID_Conta) === alvo || chave(x.Designacao_Conta) === chave(alvo));
    return c ? {idConta: texto(c.ID_Conta), designacao: texto(c.Designacao_Conta), numero: texto(c.Numero_Conta), banco: texto(c.Banco), idEmpresa: texto(c.ID_Empresa)} : null;
  }

  // ---------- Cruzamento ----------
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const isoDe = (v) => { if (typeof v === "number" && v > 30000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10); const m = texto(v).match(/^(\d{4})-(\d{2})-(\d{2})/) || texto(v).match(/^(\d{2})\/(\d{2})\/(\d{4})/); return !m ? "" : m[1].length === 4 ? m[1] + "-" + m[2] + "-" + m[3] : m[3] + "-" + m[2] + "-" + m[1]; };
  function referencia(l) {
    const t = l.quem + " " + l.desc;
    const ch = t.match(/(?:cheque|chq|cq)\.?\s*(?:n[º°o.]*\s*)?(\d{5,})/i);
    if (ch) return {meio: "Cheque", referencia: ch[1]};
    if (/\b(trf|transf|transferencia|transferência|mtr)\b/i.test(t)) return {meio: "Transferência", referencia: ""};
    return {meio: "", referencia: ""};
  }

  /* plano(blocos, {registos, contas, empresas, movimentos, mapaContas})
   * registos: despesas da base no formato do site (idDocumento, valor, data, dataDespacho, dataSaida, fornecedor,
   * descricao, despacho, estado, banco/conta/idConta). Devolve as linhas com a situação de cada uma e os pedidos. */
  function plano(blocos, {registos = [], contas = [], empresas = [], movimentos = [], mapaContas = {}, hoje = new Date().toISOString().slice(0, 10)} = {}) {
    const linhas = [];
    for (const b of blocos) for (const l of b.linhas) linhas.push({...l, bloco: b.linha, cabecalho: b.cabecalho, propostas: b.propostas});
    // Situação inicial
    for (const l of linhas) {
      l.situacao = l.propostas ? "proposta" : !(Number.isFinite(l.valor) && l.valor > 0) ? "sem valor" : !l.data ? "sem data" : "";
    }
    // Repetidas: mesmo valor e texto em blocos diferentes até 14 dias → conta a última
    const validas = linhas.filter((l) => !l.situacao).sort((a, b) => a.data.localeCompare(b.data) || a.linha - b.linha);
    const vistos = new Map();
    for (const l of validas) {
      const k = cent(l.valor) + "|" + chave(l.quem) + "|" + chave(l.desc);
      const ant = vistos.get(k);
      if (ant && ant.bloco !== l.bloco && dias(l.data, ant.data) <= 14) { ant.situacao = "repetida"; ant.repetidaDe = l.linha; }
      vistos.set(k, l);
    }
    // Emparelhar com as despesas da base: valor igual; data (despacho, requisição ou saída) a ≤45 dias ou fornecedor parecido
    const porValor = new Map();
    registos.forEach((r, i) => { const v = cent(r.valor); if (v > 0) porValor.set(v, (porValor.get(v) || []).concat([i])); });
    const cand = [];
    const aEmparelhar = linhas.filter((l) => !l.situacao);
    aEmparelhar.forEach((l, j) => {
      const p1 = palavras(l.quem + " " + l.desc);
      for (const i of porValor.get(cent(l.valor)) || []) {
        const r = registos[i];
        const ds = [r.dataDespacho, r.data, r.dataSaida].map(isoDe).filter(Boolean);
        const gap = ds.length ? Math.min(...ds.map((d) => Math.abs(dias(d, l.data)))) : 999;
        let sim = 0; const p2 = palavras(r.fornecedor + " " + r.descricao); for (const w of p1) if (p2.has(w)) sim++;
        if (gap <= 10 || (sim >= 1 && gap <= 60) || sim >= 2) cand.push({pontos: 100 - Math.min(gap, 60) + 15 * sim, j, i, gap, sim});
      }
    });
    cand.sort((a, b) => b.pontos - a.pontos || a.gap - b.gap);
    const usadaL = new Set(), usadaR = new Set();
    for (const c of cand) {
      if (usadaL.has(c.j) || usadaR.has(c.i)) continue;
      usadaL.add(c.j); usadaR.add(c.i);
      const l = aEmparelhar[c.j], r = registos[c.i];
      Object.assign(l, {situacao: "existente", despesa: r, diasDiferenca: c.gap, fornecedorIgual: c.sim > 0, confirmar: !c.sim && c.gap > 3});
    }
    for (const l of aEmparelhar) if (!l.situacao) l.situacao = "nova";
    // Conta de cada rótulo: a escolhida no ecrã; senão a conta mais usada pelas despesas já registadas que o rótulo
    // encontrou (pelo menos 3 e 60% delas)
    const porRotulo = new Map();
    for (const l of aEmparelhar) {
      if (l.situacao !== "existente" || !l.contaMapa) continue;
      const r = l.despesa, c = (contas || []).find((x) => (texto(r.idConta) && texto(x.ID_Conta) === texto(r.idConta)) || (texto(r.banco) && chave(x.Designacao_Conta) === chave(r.banco)));
      const m = porRotulo.get(l.contaMapa) || new Map();
      const k = c ? texto(c.ID_Conta) : "";
      m.set(k, (m.get(k) || 0) + 1); porRotulo.set(l.contaMapa, m);
    }
    const deduzidas = {};
    porRotulo.forEach((m, rot) => {
      let melhor = "", n = 0, tot = 0;
      m.forEach((q, k) => { tot += q; if (k && q > n) { n = q; melhor = k; } });
      if (melhor && n >= 3 && n / tot >= 0.6) deduzidas[rot] = melhor;
    });
    const mapaFinal = {...deduzidas, ...mapaContas};
    for (const l of linhas) l.conta = resolverConta(l.contaMapa, contas, mapaFinal);
    // Saída bancária: débito no extracto da mesma conta e valor, de 3 dias antes a 30 dias depois do despacho
    const debitos = new Map();
    for (const m of movimentos) {
      const v = Number(m.Valor);
      if (!(v < 0) || !texto(m.ID_Conta)) continue;
      const k = texto(m.ID_Conta) + "|" + cent(-v);
      debitos.set(k, (debitos.get(k) || []).concat([{id: texto(m.ID_Movimento), data: isoDe(m.Data_Movimento), descricao: texto(m.Descricao)}]));
    }
    const movUsado = new Set();
    for (const l of linhas.filter((x) => x.situacao === "nova").sort((a, b) => a.data.localeCompare(b.data))) {
      const ref = referencia(l);
      Object.assign(l, ref);
      if (!l.conta) { l.saida = l.data; l.origemSaida = "provisória (sem conta)"; continue; }
      const op = (debitos.get(l.conta.idConta + "|" + cent(l.valor)) || []).filter((m) => m.data && !movUsado.has(m.id) && dias(m.data, l.data) >= -3 && dias(m.data, l.data) <= 30)
        .sort((a, b) => Math.abs(dias(a.data, l.data)) - Math.abs(dias(b.data, l.data)));
      if (op.length) { movUsado.add(op[0].id); l.saida = op[0].data; l.origemSaida = "extracto"; l.movimento = op[0]; }
      else { l.saida = l.data; l.origemSaida = "provisória"; }
    }
    // Pedidos
    // Empresa: nomeada no texto da linha; senão a dona da conta
    const empresaDoTexto = (l) => { const t = chave(l.quem + " " + l.desc + " " + l.colunaE); return /metrobus/.test(t) ? "Metrobus" : /indigena/.test(t) ? "Indigena" : /inhambane/.test(t) ? "Hotel Inhambane" : /cometal/.test(t) ? "Cometal" : ""; };
    const idEmpresaDe = (nome) => texto((empresas.find((e) => chave(e.Nome_Empresa ?? e.nome) === chave(nome)) || {}).ID_Empresa ?? (empresas.find((e) => chave(e.nome) === chave(nome)) || {}).id);
    const nomeEmpresa = (id) => texto((empresas.find((e) => texto(e.ID_Empresa ?? e.id) === id) || {}).Nome_Empresa ?? (empresas.find((e) => texto(e.id) === id) || {}).nome);
    const idMapa = (l) => "MAPA|" + l.data + "|" + cent(l.valor) + "|" + chave(l.quem).slice(0, 30) + "|" + l.linha;
    const novas = [], pagamentos = [], actualizar = [], historico = [];
    const agora = hoje + "T00:00:00";
    let k = 0;
    for (const l of linhas.sort((a, b) => (a.data || "").localeCompare(b.data || "") || a.linha - b.linha)) {
      const idLinha = idMapa(l);
      const h = {ID_Mapa: idLinha, Linha: l.linha, Data: l.data, Fornecedor: l.quem, Descricao: l.desc, Valor: Number.isFinite(l.valor) ? l.valor : "", Conta_Mapa: l.contaMapa,
        ID_Conta: l.conta?.idConta || "", Situacao: l.situacao, ID_Despesa: "", Nr_Despacho: "", Data_Saida: "", Origem_Saida: "", ID_Movimento: "", Notas: l.notas.concat(l.repetidaDe ? ["repetida na linha " + l.repetidaDe] : []).join("; ")};
      if (l.situacao === "existente") {
        const r = l.despesa;
        h.ID_Despesa = texto(r.idDocumento); h.Nr_Despacho = texto(r.despacho);
        const campos = {};
        if (!texto(r.despacho)) { campos["Nr de Despacho"] = "(novo)"; campos["Data de Despacho"] = l.data; }
        else if (!isoDe(r.dataDespacho)) campos["Data de Despacho"] = l.data;
        if (l.conta && !texto(r.idConta) && !texto(r.banco)) Object.assign(campos, {"Nome do Banco": l.conta.designacao, "Nr de Conta": l.conta.numero, ID_Conta: l.conta.idConta});
        if (Object.keys(campos).length) actualizar.push({ID_Despesa: texto(r.idDocumento), ID_Mapa: idLinha, campos});
      } else if (l.situacao === "nova") {
        const id = "mapa-" + l.data.replace(/-/g, "") + "-" + String(l.linha).padStart(5, "0");
        const mes = Number(l.data.slice(5, 7));
        const provisoria = l.origemSaida !== "extracto";
        novas.push({ID_Despesa: id, Data: l.data, Ano: Number(l.data.slice(0, 4)), "Mês": MESES[mes - 1], Empresa: empresaDoTexto(l) || (l.conta ? nomeEmpresa(l.conta.idEmpresa) : ""), ID_Empresa: empresaDoTexto(l) ? idEmpresaDe(empresaDoTexto(l)) : l.conta?.idEmpresa || "",
          Fornecedor: l.quem, "Descrição": l.desc, Valor: l.valor, "Nr de Despacho": "", "Data de Despacho": l.data, "Estado do Despacho": "Finalizado", "Data de Saída": l.saida, Status: "Pago",
          "F. de Pagamento": l.meio, "Ref. Pagamento": l.referencia, "Nome do Banco": l.conta?.designacao || "", "Nr de Conta": l.conta?.numero || "", ID_Conta: l.conta?.idConta || "",
          Valor_Pago: l.valor, Valor_Pendente: 0, Moeda: "MZN", Data_Registo: agora, Data_Actualizacao: agora, Referencia_Externa: idLinha,
          Obs: "Importado do Mapa de Despachos (linha " + l.linha + ")" + (provisoria ? "; data de saída provisória (data do despacho)" : "; saída confirmada no extracto")});
        pagamentos.push({ID_Pagamento: "MAPA|" + id, ID_Despesa: id, Data_Pagamento: l.saida, ID_Conta: l.conta?.idConta || "", Meio_Pagamento: l.meio, Referencia_Transaccao: l.referencia,
          Moeda: "MZN", Valor_Pagamento: l.valor, Estado_Pagamento: "Confirmado", Data_Registo: agora, Observacoes: "Mapa de Despachos linha " + l.linha + (provisoria ? " · data provisória" : " · extracto " + (l.movimento?.data || ""))});
        Object.assign(h, {ID_Despesa: id, Data_Saida: l.saida, Origem_Saida: l.origemSaida, ID_Movimento: l.movimento?.id || ""});
        k++;
      }
      historico.push(h);
    }
    // Saldos diários
    const saldos = [];
    for (const b of blocos) for (const s of b.saldos) {
      const c = resolverConta(s.conta, contas, mapaFinal), num = (v) => (typeof v === "number" ? Math.round(v * 100) / 100 : "");
      if (!b.dataEfectiva || typeof s.inicial !== "number") continue;
      saldos.push({ID_Saldo: b.dataEfectiva + "|" + rotulo(s.conta) + "|" + s.linha, Data: b.dataEfectiva, Conta_Mapa: rotulo(s.conta), ID_Conta: c?.idConta || "",
        Saldo_Inicial: num(s.inicial), Saidas: num(s.saidas) || 0, Remanescente: num(s.remanescente), Nota: s.nota, Linha: s.linha});
    }
    const conta = (sit) => linhas.filter((l) => l.situacao === sit);
    const soma = (ls) => Math.round(ls.reduce((s, l) => s + (Number.isFinite(l.valor) ? l.valor : 0), 0) * 100) / 100;
    const semConta = conta("nova").filter((l) => !l.conta);
    const rotulos = new Map();
    for (const l of linhas) if (l.contaMapa) rotulos.set(l.contaMapa, (rotulos.get(l.contaMapa) || 0) + 1);
    for (const s of saldos) if (!rotulos.has(s.Conta_Mapa)) rotulos.set(s.Conta_Mapa, 0);
    const datas = linhas.map((l) => l.data).filter(Boolean).sort();
    return {
      linhas, novas, pagamentos, actualizar, historico, saldos,
      resumo: {blocos: blocos.length, linhas: linhas.length, de: datas[0] || "", ate: datas[datas.length - 1] || "",
        existentes: conta("existente").length, valorExistentes: soma(conta("existente")), novas: conta("nova").length, valorNovas: soma(conta("nova")),
        repetidas: conta("repetida").length, propostas: conta("proposta").length, semValor: conta("sem valor").length + conta("sem data").length,
        semConta: semConta.length, saidaExtracto: conta("nova").filter((l) => l.origemSaida === "extracto").length,
        saidaProvisoria: conta("nova").filter((l) => l.origemSaida !== "extracto").length, actualizar: actualizar.length, saldos: saldos.length},
      rotulos: [...rotulos].map(([r, n]) => ({rotulo: r, linhas: n, conta: resolverConta(r, contas, mapaFinal), deduzida: mapaContas[r] === undefined && !!deduzidas[r]})).sort((a, b) => b.linhas - a.linhas),
    };
  }

  /* Despachos agrupados do histórico do mapa: cada dia do mapa com duas ou mais despesas (já existentes ou importadas) é
   * um despacho agrupado; um dia com uma só despesa fica como despacho espontâneo. Cada despesa mantém o seu nº de
   * despacho em Lançamentos; o despacho do dia recebe um nº próprio (atribuído pelo Office Script).
   * historico: tbl_MapaDespachos; registos: despesas do site; agrupadas: Set de ID_Despesa já em despachos agrupados;
   * existentes: Set de ID_Despacho já criados. */
  function despachosDoHistorico(historico, {registos = [], contas = [], agrupadas = new Set(), existentes = new Set()} = {}) {
    const porId = new Map(registos.map((r) => [texto(r.idDocumento), r]));
    const porDia = new Map();
    for (const h of historico || []) {
      const sit = texto(h.Situacao), id = texto(h.ID_Despesa), dia = isoDe(h.Data);
      if ((sit !== "existente" && sit !== "nova") || !id || !dia) continue;
      porDia.set(dia, (porDia.get(dia) || []).concat([h]));
    }
    const out = [];
    for (const [dia, hs] of [...porDia].sort((a, b) => a[0].localeCompare(b[0]))) {
      const idDesp = "MAPA|" + dia;
      const unicas = hs.filter((h, i) => hs.findIndex((x) => texto(x.ID_Despesa) === texto(h.ID_Despesa)) === i);
      if (unicas.length < 2 || existentes.has(idDesp)) continue;
      const linhas = unicas.filter((h) => !agrupadas.has(texto(h.ID_Despesa))).sort((a, b) => Number(a.Linha) - Number(b.Linha)).map((h) => {
        const r = porId.get(texto(h.ID_Despesa)) || {};
        const idConta = texto(r.idConta) || texto(h.ID_Conta), c = (contas || []).find((x) => texto(x.ID_Conta) === idConta);
        const pago = chave(r.estado) === "pago" || (!r.estado && texto(h.Situacao) === "nova");
        const saida = isoDe(r.dataSaida) || isoDe(h.Data_Saida);
        return {ID_Despesa: texto(h.ID_Despesa), Nr: texto(r.nr), Requisicao: texto(r.requisicao), Empresa: texto(r.empresa), Fornecedor: texto(r.fornecedor) || texto(h.Fornecedor),
          Tipo_Custo: texto(r.tipoCusto), Valor: Number(r.valor) || Number(h.Valor) || 0, Estado_Linha: pago ? "Paga" : "Aprovada",
          ID_Conta: pago ? idConta : "", Conta: pago && c ? texto(c.Designacao_Conta) : pago ? texto(r.banco) : "", Banco: pago && c ? texto(c.Banco) : "", Nr_Conta: pago && c ? texto(c.Numero_Conta) : "",
          Meio_Pagamento: pago ? texto(r.meio) : "", Referencia: pago ? texto(r.referencia) : "", Data_Desembolso: pago ? dia : "", Data_Saida: pago ? saida || dia : "",
          Motivo: "Nº de despacho da despesa: " + (texto(r.despacho) || texto(h.Nr_Despacho) || "—")};
      });
      if (linhas.length < 2) continue;
      out.push({ID_Despacho: idDesp, Data_Despacho: dia, Descricao: "Mapa de Despachos " + dia.slice(8, 10) + "/" + dia.slice(5, 7) + "/" + dia.slice(0, 4), linhas});
    }
    return out;
  }

  return Object.freeze({despachosDoHistorico, lerMapa, plano, resolverConta, dataCelula, rotulo, referencia});
});
