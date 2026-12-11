(function(){
"use strict";
let url="",token="",generation=0,catalogoCache=null;const cache=new Map(), pending=new Map();
function configurar(u,t){u=String(u||"").trim();t=String(t||"").trim();if(u){let p;try{p=new URL(u)}catch{throw Error("Introduza o endereço HTTPS do fluxo RH, não o e-mail.");}if(p.protocol!=="https:"||p.username||p.password)throw Error("Introduza um endpoint HTTPS válido.");if(!t&&!p.searchParams.get("sig"))throw Error("Introduza um endereço HTTPS assinado (sig=) ou um token Microsoft Entra autorizado.");}url=u;token=t;generation++;catalogoCache=null;cache.clear();pending.clear();}
async function pedidoRH(payload){
 if(!url)throw Error("Configure a integração RH em Conectar base de dados.");
 const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...(token?{"Authorization":"Bearer "+token}:{})},body:JSON.stringify(payload),cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(110000)});
 let b;try{b=await r.json()}catch{}
 if(!r.ok||b?.ok!==true){
  const mensagens=["Acção ou período inválido.","Empresa não autorizada ou não indicada.","Consulta desactivada. Configure autenticação e acesso antes de activar.","Falha na execução do Office Script. Verifique a ligação, o ficheiro e o script.","Período ou empresa inválida. Indique uma empresa autorizada."];
  const detalhe=mensagens.includes(b?.erro)? " — "+b.erro:"";
  throw Error("Consulta RH recusada ou indisponível (HTTP "+r.status+")."+detalhe+(r.status===400&&payload.action==="catalogo_salarios"?" Confirme se o fluxo está actualizado para a versão 9.":""));
 }
 return b;
}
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
window.TES_SALARIOS_API=Object.freeze({configurar,consultar,catalogo,ligado:()=>!!url,limpar:()=>configurar("","")});
})();
