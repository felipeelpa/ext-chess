// Coleta aberturas do Chess.com por tipo de partida (bullet/blitz/rapid/daily) e faixa de rating (API pública, sem login).
// Uso: node --max-old-space-size=8192 coletar.mjs [horasMax] [alvoPorFaixa]   (retoma sozinho de ~/chess-livro-dados/)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chess } from 'chess.js';

const BANDS = [800, 1000, 1200, 1400, 1600, 1800, 1950, 2100, 2250, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3050, 3100, 3150, 3200];
const CLS = ['bullet', 'blitz', 'rapid', 'daily'];
const MAX_H = Number(process.argv[2] || 10);
const TARGET = Number(process.argv[3] || 10000);   // lados de partida por tipo e faixa (cada partida dá um lado branco e um preto)
const PLIES = 24, PER_USER = 40, MONTHS = 6, DELAY = 120, DRY_WINDOW = 2500;
const DIR = path.join(os.homedir(), 'chess-livro-dados') + path.sep;   // fora do OneDrive (arquivos grandes)
const META = DIR + 'meta2.json';
fs.mkdirSync(DIR, { recursive: true });

const bandOf = (r) => (r < 700 ? -1 : BANDS.reduce((b, x, i) => (Math.abs(x - r) < Math.abs(BANDS[b] - r) ? i : b), 0));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19) + ' ' + a.join(' '));
const per = (f) => Object.fromEntries(CLS.map((c) => [c, BANDS.map(() => f())]));

// meta: tudo menos as contagens (que ficam num arquivo por tipo, grandes demais para um só)
let S = { sides: per(() => 0), dry: per(() => false), gained: per(() => 0), seen: [], games: [], queue: BANDS.map(() => []), seeded: false, users: 0 };
const counts = Object.fromEntries(CLS.map((c) => [c, BANDS.map(() => ({}))]));
if (fs.existsSync(META)) {
  S = JSON.parse(fs.readFileSync(META, 'utf8'));
  for (const c of CLS) { const f = DIR + 'estado2-' + c + '.json'; if (fs.existsSync(f)) counts[c] = JSON.parse(fs.readFileSync(f, 'utf8')); }
  log('retomado:', S.users, 'jogadores');
}
const seen = new Set(S.seen), games = new Set(S.games);
function save() {
  S.seen = [...seen]; S.games = [...games];
  for (const c of CLS) { fs.writeFileSync(DIR + 'estado2-' + c + '.tmp', JSON.stringify(counts[c])); fs.renameSync(DIR + 'estado2-' + c + '.tmp', DIR + 'estado2-' + c + '.json'); }
  fs.writeFileSync(META + '.tmp', JSON.stringify(S)); fs.renameSync(META + '.tmp', META);   // meta por último: só vale se as contagens já estão gravadas
}

async function get(p) {
  for (let t = 0; t < 6; t++) {
    try {
      const r = await fetch('https://api.chess.com/pub/' + p, { headers: { 'User-Agent': 'chess-opening-research' } });
      if (r.status === 404 || r.status === 410) return null;
      if (r.status === 429) { await sleep(30000 * (t + 1)); continue; }
      if (!r.ok) { await sleep(5000); continue; }
      await sleep(DELAY);
      return await r.json();
    } catch { await sleep(5000); }
  }
  return null;
}

function enqueue(user, b) { if (b < 0 || seen.has(user)) return; seen.add(user); S.queue[b].push(user); }

async function seed() {
  const lb = await get('leaderboards');
  for (const k of ['live_bullet', 'live_blitz', 'live_rapid', 'daily']) for (const p of (lb && lb[k]) || []) enqueue(p.username.toLowerCase(), bandOf(p.score));
  const gm = await get('titled/GM');
  for (const u of ((gm && gm.players) || []).sort(() => Math.random() - 0.5).slice(0, 400)) enqueue(u, bandOf(2600));
  for (const c of ['BR', 'US', 'IN', 'DE', 'ES', 'RU']) {
    const j = await get('country/' + c + '/players');
    for (const u of ((j && j.players) || []).sort(() => Math.random() - 0.5).slice(0, 300)) enqueue(u, bandOf(1200));
  }
  S.seeded = true; log('sementes:', S.queue.map((q) => q.length).join(','));
}

const full = (c, b) => S.sides[c][b] >= TARGET;
const active = (c, b) => !full(c, b) && !S.dry[c][b];
function addGame(g) {
  const c = g.time_class;
  if (!CLS.includes(c)) return false;
  const id = g.url.split('/').pop();
  if (games.has(id)) return false;
  const body = (g.pgn || '').replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '').replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
  const bw = bandOf(g.white.rating), bb = bandOf(g.black.rating);
  const needW = bw >= 0 && !full(c, bw), needB = bb >= 0 && !full(c, bb);
  if (!needW && !needB) return false;
  const c2 = new Chess();
  for (let i = 0; i < PLIES && i < body.length; i++) {
    const white = i % 2 === 0, b = white ? bw : bb;
    const key = c2.fen().split(' ').slice(0, 4).join(' ');
    let m;
    try { m = c2.move(body[i]); } catch { break; }
    if (!m) break;
    if (white ? needW : needB) {
      const t = (counts[c][b][key] ||= {});
      const u = m.from + m.to + (m.promotion || '');
      t[u] = (t[u] || 0) + 1;
    }
  }
  if (needW) { S.sides[c][bw]++; S.gained[c][bw]++; }
  if (needB) { S.sides[c][bb]++; S.gained[c][bb]++; }
  games.add(id);
  return true;
}

async function crawl(user) {
  const arc = await get('player/' + user + '/games/archives');
  if (!arc || !arc.archives) return;
  let got = 0;
  for (const url of arc.archives.slice(-MONTHS).reverse()) {
    if (got >= PER_USER) break;
    const j = await get(url.replace('https://api.chess.com/pub/', ''));
    for (const g of ((j && j.games) || []).reverse()) {
      if (got >= PER_USER) break;
      if (!g.rated || g.rules !== 'chess' || !CLS.includes(g.time_class) || !g.pgn || g.pgn.includes('[SetUp')) continue;
      const mine = g.white.username.toLowerCase() === user ? g.white : g.black;
      const opp = mine === g.white ? g.black : g.white;
      enqueue(opp.username.toLowerCase(), bandOf(opp.rating));
      if (addGame(g)) got++;
    }
  }
}

// faixa com menor preenchimento médio entre os tipos que ainda precisam de jogos
function pickUser() {
  let best = -1, ratio = 2;
  for (let b = 0; b < BANDS.length; b++) {
    const a = CLS.filter((c) => active(c, b));
    if (!a.length || !S.queue[b].length) continue;
    const r = a.reduce((s, c) => s + S.sides[c][b], 0) / a.length / TARGET;
    if (r < ratio) { ratio = r; best = b; }
  }
  return best < 0 ? null : S.queue[best].shift();
}

const t0 = Date.now();
if (!S.seeded) await seed();
let lastCheck = S.users;
while (Date.now() - t0 < MAX_H * 3600e3) {
  const u = pickUser();
  if (!u) { log('sem jogadores na fila'); break; }
  await crawl(u);
  S.users++;
  if (S.users % 25 === 0) log('jogadores', S.users, '|', CLS.map((c) => c + ':' + S.sides[c].join(',')).join(' | '));
  if (S.users % 200 === 0) save();
  if (S.users - lastCheck >= DRY_WINDOW) {   // faixa que não anda em 2500 jogadores está "seca" (sem gente suficiente)
    for (const c of CLS) S.gained[c].forEach((g, b) => { if (!full(c, b) && g < 50) S.dry[c][b] = true; });
    S.gained = per(() => 0); lastCheck = S.users;
  }
  if (BANDS.every((_, b) => CLS.every((c) => !active(c, b)))) { log('tudo cheio ou seco'); break; }
}
save();
log('fim.', CLS.map((c) => c + ': ' + BANDS.map((b, i) => b + ':' + S.sides[c][i]).join(' ')).join(' || '));
