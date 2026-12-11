(function(root){
"use strict";
const norm=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
const cents=v=>Math.round(Number(v)*100);
function sugerir(salarios,movimentos){
 const rows=salarios.filter(s=>Number.isFinite(Number(s.salario_liquido))&&cents(s.salario_liquido)>0);
 const ms=movimentos.filter(m=>Number(m.valor)<0);
 const grupos=[], usados=new Set(), pagos=new Set();
 const add=(tipo,ss,mm)=>{grupos.push({tipo,salarios:ss,movimentos:mm,valor:ss.reduce((n,s)=>n+cents(s.salario_liquido),0)/100});ss.forEach(s=>pagos.add(s.id_lancamento));mm.forEach(m=>usados.add(m.id));};
 const bulk=m=>/\b(bulk|lote|ficheiro|batch)\b/.test(norm(m.descricao));
 const unit=m=>!bulk(m)&&/sal[aá]r|vencimento|ordenado|payroll/.test(norm(m.descricao));
 // Somente candidatos explicitamente salariais; todos exigem revisão humana.
 for(const s of rows){
  if(pagos.has(s.id_lancamento))continue;
  const nome=norm(s.nome), nib=String(s.nib||"").replace(/\D/g,"");
  const candidatos=ms.filter(m=>!usados.has(m.id)&&!bulk(m)&&cents(-m.valor)===cents(s.salario_liquido)&&((nome.length>=8&&norm(m.descricao).includes(nome))||(nib.length>=10&&String(m.descricao).replace(/\D/g,"").includes(nib))));
  if(candidatos.length===1&&rows.filter(x=>cents(x.salario_liquido)===cents(s.salario_liquido)&&((nome.length>=8&&norm(x.nome)===nome)||(nib.length>=10&&String(x.nib||"").replace(/\D/g,"")===nib))).length===1)add("Unitário identificado",[s],candidatos);
 }
 const by=new Map();for(const s of rows.filter(s=>!pagos.has(s.id_lancamento))){const k=cents(s.salario_liquido);if(!by.has(k))by.set(k,[]);by.get(k).push(s);}
 for(const [k,ss] of by){const mm=ms.filter(m=>!usados.has(m.id)&&unit(m)&&cents(-m.valor)===k);if(mm.length===ss.length)add(ss.length===1?"Unitário por valor":"Unitário colectivo",ss,mm);}
 const restantes=rows.filter(s=>!pagos.has(s.id_lancamento)),total=restantes.reduce((n,s)=>n+cents(s.salario_liquido),0);
 const bm=ms.filter(m=>!usados.has(m.id)&&bulk(m)&&cents(-m.valor)===total);
 if(total>0&&bm.length===1)add("Bulk remanescente",restantes,bm);
 return {grupos,pendentes:rows.filter(s=>!pagos.has(s.id_lancamento)),movimentosPendentes:ms.filter(m=>!usados.has(m.id))};
}
const api={sugerir};if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.TES_SALARIOS_CORE=api;
})(typeof window!=="undefined"?window:globalThis);
