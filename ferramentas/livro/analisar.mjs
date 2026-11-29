// Roda o Stockfish nos lances 13+ de cada lado da amostra e conta: melhor / 2º / 3º / outro, e a perda em centipeões.
// Uso: node analisar.mjs <tipo> [profundidade=10] [processos=8]     (lê/escreve em ~/chess-livro-dados)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.join(os.homedir(), 'chess-livro-dados');
const DEPTH = Number(process.argv[3] || 10), PROCS = Number(process.argv[4] || 8), CLASS = process.argv[2];
const FROM_PLY = 24, MULTIPV = 8, DECIDED = 800;   // ignora posições já decididas (|avaliação| > 8 peões)

if (process.env.CHILD !== undefined) {
  const k = Number(process.env.CHILD);
  const items = JSON.parse(fs.readFileSync(path.join(DIR, 'amostra-' + CLASS + '.json'), 'utf8')).filter((_, i) => i % PROCS === k);
  const sf = createRequire(import.meta.url)('stockfish')('lite-single', onLine);
  let lines = {}, done = null;
  function onLine(l) {
    const m = l.match(/^info depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+).* pv (\S+)/);
    if (m) { const v = +m[4]; lines[m[2]] = { d: +m[1], cp: m[3] === 'mate' ? (v > 0 ? 10000 - v : -10000 - v) : v, mv: m[5] }; }
    else if (l.startsWith('bestmove') && done) done();
  }
  const ask = (moves, extra = '') => new Promise((res) => {
    lines = {}; done = res;
    sf.processCommand('position startpos' + (moves.length ? ' moves ' + moves.join(' ') : ''));
    sf.processCommand('go depth ' + DEPTH + extra);
  });
  sf.processCommand('uci'); sf.processCommand('setoption name MultiPV value ' + MULTIPV); sf.processCommand('setoption name Hash value 16');
  // resultado por faixa: [melhor, 2º, 3º, outro dentro dos 8, fora dos 8, perda<25, 25..120, >120, n]
  const R = {};
  for (const it of items) {
    const r = (R[it.band] ||= Array(9).fill(0));
    for (let p = FROM_PLY + (it.white ? 0 : 1); p < it.moves.length; p += 2) {
      await ask(it.moves.slice(0, p));
      const L = Object.values(lines).sort((a, b) => b.cp - a.cp);
      if (!L.length || Math.abs(L[0].cp) > DECIDED) continue;
      const idx = L.findIndex((x) => x.mv === it.moves[p]);
      r[8]++;
      let loss;
      if (idx < 0) {   // fora dos 8 melhores: mede só esse lance (searchmoves) para saber a perda de verdade
        sf.processCommand('setoption name MultiPV value 1');
        await ask(it.moves.slice(0, p), ' searchmoves ' + it.moves[p]);
        sf.processCommand('setoption name MultiPV value ' + MULTIPV);
        r[4]++;
        loss = lines['1'] ? L[0].cp - lines['1'].cp : 1000;
      } else {
        r[Math.min(idx, 3)]++;
        loss = L[0].cp - L[idx].cp;
      }
      r[loss < 25 ? 5 : loss <= 120 ? 6 : 7]++;
    }
  }
  fs.writeFileSync(path.join(DIR, `analise-${CLASS}-${k}.json`), JSON.stringify(R));
  sf.terminate(); process.exit(0);
} else {
  const me = fileURLToPath(import.meta.url);
  const t0 = Date.now();
  await Promise.all([...Array(PROCS)].map((_, k) => new Promise((res) => fork(me, process.argv.slice(2), { env: { ...process.env, CHILD: k } }).on('exit', res))));
  const T = {};
  for (let k = 0; k < PROCS; k++) {
    const R = JSON.parse(fs.readFileSync(path.join(DIR, `analise-${CLASS}-${k}.json`), 'utf8'));
    for (const [b, r] of Object.entries(R)) { const t = (T[b] ||= Array(9).fill(0)); r.forEach((x, i) => (t[i] += x)); }
  }
  fs.writeFileSync(path.join(DIR, 'analise-' + CLASS + '.json'), JSON.stringify(T));
  console.log('minutos', ((Date.now() - t0) / 60000).toFixed(1));
}
