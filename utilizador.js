/* Utilizador da sessão: nome ou e-mail guardado neste navegador e enviado em cada gravação para a base mãe
 * (fica em tbl_ConciliacaoBancaria.Utilizador e no registo tbl_log). O site não tem login: é a identificação declarada
 * por quem trabalha neste navegador; pede-se na primeira gravação e pode mudar-se no chip «Utilizador». */
(function () {
  "use strict";
  const CHAVE = "tes.utilizador.v1";
  const ler = () => { try { return localStorage.getItem(CHAVE) || ""; } catch { return ""; } };
  const gravar = (v) => { try { localStorage.setItem(CHAVE, v); } catch { /* sem armazenamento: só nesta página */ } actual = v; desenhar(); };
  let actual = ler();
  function pedir(motivo) {
    const v = (window.prompt((motivo ? motivo + "\n\n" : "") + "Indique o seu nome ou e-mail. Fica registado em cada gravação (auditoria).", actual) || "").trim();
    if (v.length >= 2) gravar(v.slice(0, 80));
    return actual;
  }
  function desenhar() {
    let el = document.getElementById("tes-utilizador");
    const alvo = document.querySelector("#conciliacao .section-top");
    if (!el && alvo) {
      el = document.createElement("button"); el.type = "button"; el.id = "tes-utilizador"; el.className = "tes-utilizador";
      el.addEventListener("click", () => pedir("")); alvo.appendChild(el);
    }
    if (el) { el.textContent = "Utilizador: " + (actual || "não indicado"); el.title = "Quem grava conciliações, fechos e anulações (clique para mudar)"; el.classList.toggle("falta", !actual); }
  }
  window.TES_UTILIZADOR = Object.freeze({
    nome: () => (actual = actual || ler()),
    // Para operações que gravam: devolve o utilizador, pedindo-o se ainda não foi indicado
    obter: (operacao) => (!operacao || operacao === "base.consultar" ? "" : (actual = actual || ler()) || pedir("Antes de gravar na base mãe:")),
    mudar: () => pedir(""),
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", desenhar); else desenhar();
})();
