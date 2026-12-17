/* Página de carregamento: cobre o site enquanto a Tesouraria se liga ao Power Automate (consulta das despesas e
 * leitura da base mãe). Só desaparece quando as duas ligações respondem; se uma falhar mostra o erro real e permite
 * tentar de novo, abrir «Conectar base de dados» ou continuar sem essas funções. app.js chama window.TES_CARGA(passo, estado, detalhe). */
(function () {
  "use strict";
  const PASSOS = [["despesas", "Despesas (consulta do Power Automate)"], ["base", "Base mãe (extractos, conciliações, contas)"], ["rh", "RH — salários (empresas e meses)"]];
  // O RH é opcional: «nao» (endereço não configurado neste navegador) não impede a Tesouraria de abrir.
  const feito = (k) => estado[k]?.e === "ok" || (k === "rh" && estado[k]?.e === "nao");
  const estado = {};
  let el = null, dispensado = false, pronto = false, inicio = 0, relogio = null;
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  function criar() {
    if (el) return el;
    el = document.createElement("div");
    el.id = "tes-carregamento"; el.className = "tes-carga"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "tes-carga-tit");
    document.body.appendChild(el);
    el.addEventListener("click", (e) => {
      const a = e.target.closest("[data-carga]"); if (!a) return;
      const acc = a.dataset.carga;
      if (acc === "repetir") {
        if (estado.despesas?.e === "erro") document.getElementById("connect-form")?.requestSubmit();
        else { if (estado.base?.e === "erro") window.TES_CONTEXTO?.recarregarBase?.(); if (estado.rh?.e === "erro") window.TES_RH_CARGA?.(); }
      } else if (acc === "ligacao") { dispensado = true; desenhar(); document.getElementById("connect-db")?.click(); }
      else if (acc === "continuar") { dispensado = true; desenhar(); }
    });
    return el;
  }
  function desenhar() {
    const algum = PASSOS.some(([k]) => estado[k]);
    const tudoOk = PASSOS.every(([k]) => feito(k));
    const erro = PASSOS.some(([k]) => estado[k]?.e === "erro");
    if (!algum || tudoOk || dispensado) { if (el) el.hidden = true; document.body.classList.remove("tes-a-carregar"); if (tudoOk || dispensado) { clearInterval(relogio); relogio = null; } return; }
    criar().hidden = false; document.body.classList.add("tes-a-carregar");
    const seg = Math.round((Date.now() - inicio) / 1000);
    const icone = (e) => e === "nao" ? '<span class="tes-carga-i" aria-hidden="true">–</span>' : e === "ok" ? '<span class="tes-carga-i ok" aria-hidden="true">✓</span>' : e === "erro" ? '<span class="tes-carga-i erro" aria-hidden="true">✗</span>' : e === "a" ? '<span class="tes-carga-spin" aria-hidden="true"></span>' : '<span class="tes-carga-i" aria-hidden="true">·</span>';
    const texto = (e) => e === "nao" ? "não configurado neste navegador (opcional)" : e === "ok" ? "ligado" : e === "erro" ? "falhou" : e === "a" ? "a carregar…" : "à espera";
    el.innerHTML = '<div class="tes-carga-caixa"><div class="tes-carga-marca">S</div><h2 id="tes-carga-tit">' + (erro ? "Não foi possível ligar tudo" : "A ligar a Tesouraria ao Power Automate") + '</h2>'
      + '<p class="tes-carga-sub">' + (erro ? "Corrija o problema indicado e tente de novo." : "A base tem muitos registos: pode demorar até 2 minutos. " + seg + " s") + '</p><ul class="tes-carga-lista">'
      + PASSOS.map(([k, nome]) => { const s = estado[k] || {}; return '<li class="' + (s.e || "") + '">' + icone(s.e) + '<div><strong>' + esc(nome) + '</strong> <span>' + texto(s.e) + (s.e === "ok" && s.d ? " · " + esc(s.d) : "") + '</span>' + (s.e === "erro" && s.d ? '<p class="tes-carga-erro">' + esc(s.d) + '</p>' : "") + '</div></li>'; }).join("")
      + '</ul>' + (erro ? '<div class="tes-carga-accoes"><button type="button" class="btn btn-primary" data-carga="repetir">Tentar de novo</button><button type="button" class="btn" data-carga="ligacao">Conectar base de dados</button><button type="button" class="text-btn" data-carga="continuar">Continuar sem estas funções</button></div>' : "") + '</div>';
  }
  window.TES_CARGA = function (passo, e, detalhe) {
    if (!PASSOS.some(([k]) => k === passo)) return;
    // Depois da primeira ligação completa, as releituras da base (após cada gravação) correm sem cobrir o site;
    // uma nova ligação (consulta das despesas) volta a mostrar a página de carregamento.
    if (pronto && passo !== "despesas") return;
    if (passo === "despesas" && e === "a") pronto = false;
    if (e === "a" && !PASSOS.some(([k]) => estado[k]?.e === "a")) { inicio = Date.now(); dispensado = false; if (passo === "despesas") { delete estado.base; delete estado.rh; } }
    estado[passo] = {e, d: detalhe || ""};
    if (PASSOS.every(([k]) => feito(k))) pronto = true;
    // Com as despesas ligadas, verificar também a ligação ao RH (em paralelo com a base mãe)
    if (passo === "despesas" && e === "ok") setTimeout(() => window.TES_RH_CARGA ? window.TES_RH_CARGA() : window.TES_CARGA("rh", "nao"), 0);
    if (!relogio) relogio = setInterval(() => { if (PASSOS.some(([k]) => estado[k]?.e === "a")) desenhar(); }, 1000);
    desenhar();
  };
})();
