// Lê ~/chess-livro-dados/analise-<tipo>.json e imprime a tabela de percentuais e as linhas do ERROR_TABLES do content.js.
// Faixas com poucas jogadas medidas (< MIN_N) copiam a faixa medida logo abaixo; 3100 = metade de 3000 e 3200 = 0 (como antes).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BANDS = [800, 1000, 1200, 1400, 1600, 1800, 1950, 2100, 2250, 2400, 2500, 2600, 2700, 2800, 2900, 3000];
const MIN_N = 400;
const f3 = (x) => +x.toFixed(3);
for (const c of ['bullet', 'blitz', 'rapid', 'daily']) {
  const T = JSON.parse(fs.readFileSync(path.join(os.homedir(), 'chess-livro-dados', `analise-${c}.json`), 'utf8'));
  const rows = []; let prev = null;
  console.log(`\n=== ${c} ===\nrating   n   verde laranja vermelho`);
  for (const b of BANDS) {
    const r = T[b], ok = r && r[8] >= MIN_N;
    const row = ok ? [b, f3(r[6] / (r[5] + r[6])), 120, f3(r[7] / r[8])] : prev && [b, prev[1], 120, prev[3]];
    if (!row) continue;
    prev = row; rows.push(row);
    const red = row[3], orange = (1 - red) * row[1], green = 1 - red - orange;
    console.log(String(b).padEnd(6), String(r ? r[8] : 0).padStart(6), (green * 100).toFixed(0).padStart(5) + '%', (orange * 100).toFixed(0).padStart(6) + '%', (red * 100).toFixed(0).padStart(7) + '%', ok ? '' : '(copiado)');
  }
  const last = rows[rows.length - 1];
  rows.push([3100, f3(last[1] / 2), 120, f3(last[3] / 2)], [3200, 0, 0, 0]);
  fs.writeFileSync(path.join(os.homedir(), 'chess-livro-dados', `linhas-${c}.js`), '[\n' + rows.map((r) => `        [${r.join(', ')}]`).join(',\n') + '\n    ]');
}
