// O Office Scripts compila para ES5 sem downlevelIteration: um for…of sobre Set ou Map não itera (zero voltas,
// sem erro). Foi o que deixou a soma dos débitos salariais a 0. Guarda: nenhum for…of sobre variáveis Set/Map.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

test("TesourariaBaseMae.ts não itera Set/Map com for…of", () => {
  const src = fs.readFileSync(__dirname + "/../office-scripts/TesourariaBaseMae.ts", "utf8");
  // Declarações (nome → posição, é Set/Map?) e, para cada for…of, a declaração mais próxima antes dele com esse nome
  const decl = [];
  for (const m of src.matchAll(/\b(?:const|let)\s+([^;]+?);/g))
    for (const d of m[1].split(/,(?![^(<\[]*[)>\]])/)) { const x = d.match(/^\s*([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*(.*)$/s); if (x) decl.push({nome: x[1], pos: m.index, colecao: /^new\s+(Set|Map)\b/.test(x[2].trim())}); }
  // Parâmetros de funções (e de arrow functions tipadas) também declaram nomes
  for (const m of src.matchAll(/\bfunction\s+\w+\s*\(([^)]*)\)/g))
    for (const x of m[1].matchAll(/([A-Za-z_]\w*)\s*:\s*([^,]+)/g)) decl.push({nome: x[1], pos: m.index, colecao: /^\s*(Set|Map)\b/.test(x[2])});
  decl.sort((a, b) => a.pos - b.pos);
  const colecoes = new Set(decl.filter((d) => d.colecao).map((d) => d.nome));
  const maus = [...src.matchAll(/for\s*\(\s*(?:const|let)\s+[\w\[\], ]+\s+of\s+([A-Za-z_]\w*)\s*\)/g)]
    .filter((m) => { const d = decl.filter((x) => x.nome === m[1] && x.pos < m.index).pop(); return d && d.colecao; })
    .map((m) => m[1] + " (linha " + src.slice(0, m.index).split("\n").length + ")");
  assert.deepEqual(maus, [], "use Array.from(...) ou forEach");
  assert.ok(colecoes.has("movIds"), "a guarda encontra as colecções declaradas");
});
