(function(){
"use strict";
let url="",token="",generation=0;const cache=new Map(), pending=new Map();
function configurar(u,t){u=String(u||"").trim();t=String(t||"").trim();if(u){let p;try{p=new URL(u)}catch{throw Error("Introduza o endereço HTTPS do fluxo RH, não o e-mail.");}if(p.protocol!=="https:"||p.username||p.password)throw Error("Introduza um endpoint HTTPS válido.");if(!t&&!p.searchParams.get("sig"))throw Error("Introduza um endereço HTTPS assinado (sig=) ou um token Microsoft Entra autorizado.");}url=u;token=t;generation++;cache.clear();pending.clear();}
async function consultar({ano,mes,empresa},forcar=false){
 if(!url)throw Error("Configure a integração RH em Conectar base de dados.");
 if(!Number.isInteger(ano)||ano<2000||!Number.isInteger(mes)||mes<1||mes>12||!String(empresa||"").trim())throw Error("Seleccione ano, mês e empresa.");
 const key=JSON.stringify([ano,mes,empresa]),g=generation;
 if(!forcar&&cache.has(key))return cache.get(key);
 if(pending.has(key))return pending.get(key);
 const p=(async()=>{const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...(token?{"Authorization":"Bearer "+token}:{})},body:JSON.stringify({action:"conciliacao_salarios",ano,mes,empresa}),cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(110000)});
 if(!r.ok)throw Error("Consulta RH recusada ou indisponível (HTTP "+r.status+").");
 const b=await r.json();if(g!==generation)throw Error("Ligação RH alterada.");
 if(b.ok!==true||!Array.isArray(b.salarios))throw Error("Resposta salarial inválida.");
 const ids=new Set(), norm=v=>String(v??"").trim().toLowerCase();
 for(const s of b.salarios){if(!s.id_lancamento||ids.has(String(s.id_lancamento))||norm(s.empresa)!==norm(empresa)||!Number.isFinite(Number(s.salario_liquido))||norm(s.estado)!=="finalizado")throw Error("Resposta RH com lançamento inválido, duplicado ou fora da empresa.");ids.add(String(s.id_lancamento));}
 const data={salarios:b.salarios,actualizado:new Date()};cache.set(key,data);return data;})();
 pending.set(key,p);try{return await p}finally{if(pending.get(key)===p)pending.delete(key);}
}
window.TES_SALARIOS_API=Object.freeze({configurar,consultar,ligado:()=>!!url,limpar:()=>configurar("","")});
})();
