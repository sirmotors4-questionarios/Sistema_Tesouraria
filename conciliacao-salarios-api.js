(function(){
"use strict";
let url="",token="",generation=0,catalogoCache=null;const cache=new Map(), pending=new Map();
function configurar(u,t){u=String(u||"").trim();t=String(t||"").trim();if(u){let p;try{p=new URL(u)}catch{throw Error("Introduza o endereço HTTPS do fluxo RH, não o e-mail.");}if(p.protocol!=="https:"||p.username||p.password)throw Error("Introduza um endpoint HTTPS válido.");if(!t&&!p.searchParams.get("sig"))throw Error("Introduza um endereço HTTPS assinado (sig=) ou um token Microsoft Entra autorizado.");}url=u;token=t;generation++;catalogoCache=null;cache.clear();pending.clear();}
async function pedidoRH(payload){
 if(!url)throw Error("Configure a integração RH em Conectar base de dados.");
 const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...(token?{"Authorization":"Bearer "+token}:{})},body:JSON.stringify(payload),cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(110000)});
 let b;const raw=await r.text();try{b=JSON.parse(raw)}catch{}
 if(!r.ok||b?.ok!==true){
  const known={RH_ACCAO_INVALIDA:"Acção desconhecida.",RH_PERIODO_INVALIDO:"Indique empresa, ano e mês válidos.",RH_TABELA_AUSENTE:"Tabela tbl_lançamento não encontrada.",RH_COLUNAS_AUSENTES:"Colunas obrigatórias em falta no RH.",RH_LANCAMENTO_INVALIDO:"Existem lançamentos finalizados com ID duplicado/ausente, código ausente ou valor inválido. Corrija no RH antes de conciliar.",RH_TOTAL_INVALIDO:"Total salarial fora dos limites numéricos."};
  const safe=["Acção ou período inválido.","Empresa não autorizada ou não indicada.","Consulta desactivada. Configure autenticação e acesso antes de activar.","Falha na execução do Office Script. Verifique a ligação, o ficheiro e o script.","Período ou empresa inválida. Indique uma empresa autorizada.","Lista de empresas autorizadas inválida.",...Object.values(known)];
  const msg=typeof b?.erro==="string"?b.erro:raw.startsWith("Erro: ")?raw.slice(6).split(" | Diagnostico: ")[0].trim():"";
  const code=Object.hasOwn(known,b?.codigo_erro)?b.codigo_erro:Object.keys(known).find(k=>known[k]===msg)||(msg.startsWith("Colunas em falta: ")? "RH_COLUNAS_AUSENTES":"");
  let d=b?.diagnostico;if(!d&&raw.includes(" | Diagnostico: "))try{d=JSON.parse(raw.split(" | Diagnostico: ")[1])}catch{}
  const counts=["linhas","autorizadas","excluidas_empresa","periodo_invalido","finalizados","outros","sem_empresa"].filter(k=>Number.isSafeInteger(d?.[k])&&d[k]>=0).map(k=>k+": "+d[k]).join(" · ");
  // Erro não catalogado: mostra o código RH_… e a mensagem do script limpa (sem endereços, e-mails, NIB/contas, valores longos)
  const codigoNovo=!code&&/^RH_[A-Z0-9_]{2,40}$/.test(String(b?.codigo_erro||""))?String(b.codigo_erro):"";
  const limpa=String(msg||"").replace(/https?:\/\/\S+/g,"[endereço]").replace(/[\w.+-]+@[\w.-]+/g,"[e-mail]").replace(/\d{9,}/g,"[nº]").replace(/\s+/g," ").trim().slice(0,200);
  const texto=code?code+" — "+known[code]:safe.includes(msg)?msg:(codigoNovo||limpa)?"Recusado pelo RH"+(codigoNovo?" ("+codigoNovo+")":"")+(limpa?": "+limpa:"")+".":"Resposta recusada ou sem diagnóstico reconhecido.";
  throw Error(payload.action+" (HTTP "+r.status+"): "+texto+(counts?" · "+counts:""));
 }
 return b;
}
async function testar(){const g=generation;await pedidoRH({action:"testar_ligacao",ano:0,mes:0,empresa:""});if(g!==generation)throw Error("Ligação RH alterada.");}
async function catalogo(forcar=false){
 if(!forcar&&catalogoCache)return catalogoCache;
 const g=generation,b=await pedidoRH({action:"catalogo_salarios",ano:0,mes:0,empresa:""});
 if(g!==generation)throw Error("Ligação RH alterada.");
 if(!Array.isArray(b.periodos))throw Error("A API não devolveu o catálogo de períodos. Actualize o fluxo e o Office Script RH.");
 if(b.periodos.some(p=>!String(p.empresa||"").trim()||!Number.isInteger(p.ano)||p.ano<2000||p.ano>2099||!Number.isInteger(p.mes)||p.mes<1||p.mes>12))throw Error("Catálogo de períodos inválido.");
 catalogoCache=b.periodos;return catalogoCache;
}
async function consultar({ano,mes,empresa},forcar=false){
 if(!url)throw Error("Configure a integração RH em Conectar base de dados.");
 if(!Number.isInteger(ano)||ano<2000||!Number.isInteger(mes)||mes<1||mes>12||!String(empresa||"").trim())throw Error("Seleccione ano, mês e empresa.");
 const key=JSON.stringify([ano,mes,empresa]),g=generation;
 if(!forcar&&cache.has(key))return cache.get(key);
 if(pending.has(key))return pending.get(key);
 const p=(async()=>{const b=await pedidoRH({action:"conciliacao_salarios",ano,mes,empresa});if(g!==generation)throw Error("Ligação RH alterada.");
 if(b.ok!==true||!Array.isArray(b.salarios))throw Error("Resposta salarial inválida.");
 const ids=new Set(), norm=v=>String(v??"").trim().toLowerCase();
 for(const s of b.salarios){if(!s.id_lancamento||ids.has(String(s.id_lancamento))||norm(s.empresa)!==norm(empresa)||!Number.isFinite(Number(s.salario_liquido))||norm(s.estado)!=="finalizado")throw Error("Resposta RH com lançamento inválido, duplicado ou fora da empresa.");ids.add(String(s.id_lancamento));}
 const data={salarios:b.salarios,actualizado:new Date()};cache.set(key,data);return data;})();
 pending.set(key,p);try{return await p}finally{if(pending.get(key)===p)pending.delete(key);}
}
window.TES_SALARIOS_API=Object.freeze({configurar,consultar,catalogo,testar,ligado:()=>!!url,limpar:()=>configurar("","")});
})();
