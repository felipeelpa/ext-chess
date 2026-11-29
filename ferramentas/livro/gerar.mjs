// Transforma ~/chess-livro-dados/estado2-<tipo>.json em src/livro/<tipo>/<rating>.json (um arquivo por tipo e faixa).
// Uso: node gerar.mjs [minPosicao=5] [minLance=2]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BANDS = [800, 1000, 1200, 1400, 1600, 1800, 1950, 2100, 2250, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3050, 3100, 3150, 3200];
const CLS = ['bullet', 'blitz', 'rapid', 'daily'];
const MIN_POS = Number(process.argv[2] || 5), MIN_MOVE = Number(process.argv[3] || 2);
const DIR = path.join(os.homedir(), 'chess-livro-dados');
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'meta2.json'), 'utf8'));

for (const c of CLS) {
  const counts = JSON.parse(fs.readFileSync(path.join(DIR, 'estado2-' + c + '.json'), 'utf8'));
  const out = fileURLToPath(new URL('../../src/livro/' + c + '/', import.meta.url));
  fs.mkdirSync(out, { recursive: true });
  BANDS.forEach((band, i) => {
    const book = {};
    for (const [pos, moves] of Object.entries(counts[i])) {
      const list = Object.entries(moves).filter(([, n]) => n >= MIN_MOVE).sort((a, b) => b[1] - a[1]);
      if (list.reduce((s, [, n]) => s + n, 0) >= MIN_POS) book[pos] = list.map(([m, n]) => m + ':' + n).join(' ');
    }
    const txt = JSON.stringify(book);
    fs.writeFileSync(out + band + '.json', txt);
    console.log(c, band, 'lados', meta.sides[c][i], 'posições', Object.keys(book).length, 'KB', Math.round(txt.length / 1024));
  });
}
