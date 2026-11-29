// Sorteia partidas do Chess.com por faixa de rating e guarda os lances (até o 30º) de UM dos lados.
// Uso: node amostra.mjs <bullet|blitz|rapid|daily> [porFaixa=100]   -> ~/chess-livro-dados/amostra-<tipo>.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chess } from 'chess.js';

const BANDS = [800, 1000, 1200, 1400, 1600, 1800, 1950, 2100, 2250, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3050, 3100, 3150, 3200];
const CLASS = process.argv[2], N = Number(process.argv[3] || 100), PLIES = 60, PER_USER = 6;
const DIR = path.join(os.homedir(), 'chess-livro-dados');
const bandOf = (r) => (r < 700 ? -1 : BANDS.reduce((b, x, i) => (Math.abs(x - r) < Math.abs(BANDS[b] - r) ? i : b), 0));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Jogadores já vistos na coleta anterior, por faixa não sabemos: recomeça das sementes públicas
async function get(p) {
  for (let t = 0; t < 5; t++) {
    try {
      const r = await fetch('https://api.chess.com/pub/' + p, { headers: { 'User-Agent': 'chess-opening-research' } });
      if (r.status === 404 || r.status === 410) return null;
      if (r.status === 429) { await sleep(30000 * (t + 1)); continue; }
      if (!r.ok) { await sleep(5000); continue; }
      await sleep(120);
      return await r.json();
    } catch { await sleep(5000); }
  }
  return null;
}

const out = [], count = BANDS.map(() => 0), queue = BANDS.map(() => []), seen = new Set(), games = new Set();
const enqueue = (u, b) => { if (b >= 0 && !seen.has(u)) { seen.add(u); queue[b].push(u); } };

const lb = await get('leaderboards');
for (const k of [CLASS === 'daily' ? 'daily' : 'live_' + CLASS]) for (const p of (lb && lb[k]) || []) enqueue(p.username.toLowerCase(), bandOf(p.score));
const gm = await get('titled/GM');
for (const u of ((gm && gm.players) || []).sort(() => Math.random() - 0.5).slice(0, 300)) enqueue(u, bandOf(2600));
for (const c of ['BR', 'US', 'IN', 'DE', 'ES', 'RU']) {
  const j = await get('country/' + c + '/players');
  for (const u of ((j && j.players) || []).sort(() => Math.random() - 0.5).slice(0, 200)) enqueue(u, bandOf(1200));
}

function toUci(g) {
  const body = g.pgn.replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '').replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
  const ch = new Chess(), uci = [];
  for (let i = 0; i < PLIES && i < body.length; i++) {
    let m; try { m = ch.move(body[i]); } catch { break; }
    if (!m) break;
    uci.push(m.from + m.to + (m.promotion || ''));
  }
  return uci;
}

let idle = 0;
while (count.some((c) => c < N) && idle < 400) {
  let b = -1;
  for (let i = 0; i < BANDS.length; i++) if (count[i] < N && queue[i].length && (b < 0 || count[i] < count[b])) b = i;
  if (b < 0) break;
  const user = queue[b].shift();
  const arc = await get('player/' + user + '/games/archives');
  let got = 0;
  for (const url of ((arc && arc.archives) || []).slice(-3).reverse()) {
    if (got >= PER_USER) break;
    const j = await get(url.replace('https://api.chess.com/pub/', ''));
    for (const g of ((j && j.games) || []).reverse()) {
      if (got >= PER_USER) break;
      if (!g.rated || g.rules !== 'chess' || g.time_class !== CLASS || !g.pgn || g.pgn.includes('[SetUp')) continue;
      const id = g.url.split('/').pop();
      if (games.has(id)) continue;
      const mine = g.white.username.toLowerCase() === user ? g.white : g.black;
      const opp = mine === g.white ? g.black : g.white;
      enqueue(opp.username.toLowerCase(), bandOf(opp.rating));
      const mb = bandOf(mine.rating);
      if (mb < 0 || count[mb] >= N) continue;
      const moves = toUci(g);
      if (moves.length < 30) continue;   // partida curta demais para ter meio-jogo
      games.add(id); count[mb]++; got++;
      out.push({ band: BANDS[mb], white: mine === g.white, moves });
    }
  }
  idle = got ? 0 : idle + 1;
  if (out.length % 100 < 3) console.log(out.length, count.join(','));
}
fs.writeFileSync(path.join(DIR, 'amostra-' + CLASS + '.json'), JSON.stringify(out));
console.log('fim', out.length, 'lados;', BANDS.map((b, i) => b + ':' + count[i]).join(' '));
