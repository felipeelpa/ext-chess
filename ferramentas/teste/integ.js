const fs = require('fs');
const { JSDOM } = require('jsdom');

const SRC = process.argv[2];
const code = fs.readFileSync(SRC + '\/content.js', 'utf8');

const errors = [];
const results = [];
let fail = 0;
const check = (name, ok, extra) => {
  if (!ok) fail++;
  results.push((ok ? 'OK   ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  -> ' + extra));
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const MAP = { P: 'wp', N: 'wn', B: 'wb', R: 'wr', Q: 'wq', K: 'wk', p: 'bp', n: 'bn', b: 'bb', r: 'br', q: 'bq', k: 'bk' };
function piecesHtml(fen) {
  let h = '';
  fen.split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      h += `<div class="piece ${MAP[ch]} square-${f + 1}${8 - i}"></div>`;
      f++;
    }
  });
  return h;
}

const dom = new JSDOM(`<body><div class="board" id="b">${piecesHtml('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')}</div>
<div class="clock-component clock-bottom"><span class="clock-time-monospace">5:00</span></div>
<div class="board-layout-bottom"><div class="user-username-component">felipe</div></div>
<button id="resign" aria-label="Abandonar partida">Abandonar</button></body>`,
  { url: 'https://www.chess.com/game/live/123', runScripts: 'outside-only', pretendToBeVisual: true });
const win = dom.window;
const doc = win.document;

win.addEventListener('error', e => errors.push('window.error: ' + e.message));
const origConsoleError = console.error;
win.console.error = (...a) => errors.push('console.error: ' + a.join(' '));

// ---- stubs do ambiente da extensão ----
let saved = null;
let listener = null;
let storageListener = null;
let rateStore;
let savedLang = null;
win.chrome = {
  runtime: { id: 'teste', getURL: x => x, lastError: null, onMessage: { addListener: fn => { listener = fn; } } },
  storage: { local: {
    get: (k, cb) => cb({ cppSettings: { depth: 5, autoMove: true, pace: 'fast' }, cppRate: rateStore }),
    set: (o) => { if (o.cppRate) rateStore = JSON.parse(JSON.stringify(o.cppRate)); if (o.cppSettings) saved = o.cppSettings; if (o.cppLang) savedLang = o.cppLang; },
  }, onChanged: { addListener: fn => { storageListener = fn; } } },
};
let engineScore = { type: 'cp', value: 80 };   // placar que o motor simulado devolve (vez de quem joga)
let engineMute = false;
const workers = [];
let reviewEngines = 0;
const blobTexts = new Map();
let blobN = 0;
win.Blob = class { constructor(parts) { this.text = parts.join(''); } };
win.URL.createObjectURL = (b) => { const u = 'blob:fake' + (++blobN); blobTexts.set(u, b.text); return u; };

win.Worker = class {
  constructor(url) {
    this.posted = []; workers.push(this);
  }
  terminate() {}
  postMessage(m) {
    this.posted.push(m);
    if (m === 'setoption name Threads value 2') {   // motor separado da revisão de partida
      reviewEngines++;
      const idx = workers.indexOf(this);
      if (idx >= 0) workers.splice(idx, 1);
    }
    const say = (s) => setTimeout(() => this.onmessage && this.onmessage({ data: s }), 5);
    if (m === 'uci') say('uciok');
    if (m === 'isready') say('readyok');
    if (typeof m === 'string' && m.startsWith('go depth') && !engineMute) {
      const d = m.split(' ')[2];
      this.lastGo = m;
      say(`info depth ${d} multipv 1 score ${engineScore.type} ${engineScore.value} nodes 1 pv e2e4 e7e5`);
      say(`info depth ${d} multipv 2 score cp ${engineScore.type === 'cp' && engineScore.value !== 80 ? engineScore.value - 60 : 20} nodes 1 pv d2d4 d7d5`);
      say(`info depth ${d} multipv 3 score cp ${engineScore.type === 'cp' && engineScore.value !== 80 ? engineScore.value - 90 : 10} nodes 1 pv g1f3 g8f6`);
      setTimeout(() => this.stopped || (this.onmessage && this.onmessage({ data: 'bestmove e2e4' })), 40);
    }
    if (m === 'stop') { this.stopped = false; }
  }
};
let apiResults = ['win', 'win', 'win', 'win', 'checkmated'];   // resultados do histórico (mais novo primeiro)
let apiCalls = 0;
let siteGameOk = false;  // o endereço interno do site devolve a partida?
win.fetch = async (u) => {
  if (String(u).includes('/callback/')) {
    if (!siteGameOk || !String(u).includes('/callback/live/game/123')) return { ok: false, json: async () => ({}) };
    const Ch = win.CPPChess;
    const moves = Ch.replay(Ch.parsePgn('1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8#').sans).moves;
    return { ok: true, json: async () => ({ game: { moveList: Ch.encodeMoveList(moves), isFinished: true, type: 'chess', pgnHeaders: { White: 'Felipe', Black: 'outro' } }, players: {} }) };
  }
  if (String(u).includes('api.chess.com')) {
    apiCalls++;
    if (String(u).endsWith('/archives')) return { json: async () => ({ archives: ['https://api.chess.com/pub/player/felipe/games/2026/10', 'https://api.chess.com/pub/player/felipe/games/2026/11'] }) };
    const month = String(u).endsWith('/11');
    const list = month ? apiResults : ['checkmated', 'checkmated'];
    const MORPHY = '[White "Felipe"]\n[Black "outro"]\n\n1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0';
    const extra = month ? [{ url: 'https://www.chess.com/game/live/123', end_time: 1, rules: 'chess', pgn: MORPHY, accuracies: { white: 92.7, black: 70.1 }, white: { username: 'Felipe', result: 'win' }, black: { username: 'outro', result: 'checkmated' } }] : [];
    return { json: async () => ({ games: extra.concat(list.map((r, i) => ({ end_time: (month ? 2000 : 1000) - i, rules: 'chess',
      white: { username: i % 2 ? 'outro' : 'Felipe', result: i % 2 ? 'lose' : r }, black: { username: i % 2 ? 'Felipe' : 'outro', result: i % 2 ? r : 'lose' } }))) }) };
  }
  return { text: async () => '// fake engine' };
};
doc.elementFromPoint = () => doc.getElementById('b');
if (!win.PointerEvent) win.PointerEvent = win.MouseEvent;

win.eval(fs.readFileSync(SRC + '\\chess-lite.js', 'utf8'));   // regras do xadrez (carregadas antes, como no manifesto)
win.eval(fs.readFileSync(SRC + '\\i18n.js', 'utf8'));   // idiomas (antes do content.js, como no manifesto)
win.eval(code);

(async () => {
  // Painel aparece sozinho (~1,5 s) e carrega as configurações salvas
  await sleep(2600);
  let panel = doc.getElementById('chess-position-panel');
  check('painel criado', !!panel);
  check('painel abre minimizado', panel.classList.contains('cpp-minimized') && panel.querySelector('.cpp-minimize').textContent === '+');
  panel.querySelector('.cpp-minimize').click();   // os testes seguintes usam o painel expandido
  const sel = doc.getElementById('cpp-depth-select');
  check('select tem automática + 20 profundidades', sel && sel.options.length === 21, sel && sel.options.length);
  check('opção mostra rating', sel && /Prof\. 8\s+≈ 2100/.test(sel.options[8].textContent), sel && sel.options[8].textContent);
  check('configuração salva carregada: profundidade 5', sel && sel.value === '5', sel && sel.value);
  check('painel tem linha de status', !!doc.querySelector('.cpp-engine-status'));
  const englishWords = /\b(Best move|Analyzing|Thinking|Ready|Guide|Minimize|Close|Auto-move|Loading|Starting|Green|Orange|Depth|Playing|Done)\b/;
  const panelText = doc.getElementById('chess-position-panel').textContent + doc.getElementById('chess-position-panel').innerHTML;
  check('nenhum texto em inglês no painel', !englishWords.test(panelText), (panelText.match(englishWords) || [])[0]);
  check('textos em português no painel', /Legenda/.test(panelText) && /Melhor lance|Analisando/.test(panelText));
  check('botões em português', /title="Minimizar"/.test(doc.getElementById('chess-position-panel').innerHTML) && /title="Fechar"/.test(doc.getElementById('chess-position-panel').innerHTML));
  check('dica de rating exibida', /1600/.test(doc.getElementById('cpp-depth-hint').textContent), doc.getElementById('cpp-depth-hint').textContent);

  const w = workers[0];
  check('motor iniciado', !!w);
  check('usa profundidade 5 no go', w.posted.some(m => m.startsWith('go depth 5 ')), w.posted.filter(m => /go/.test(m)).join('|'));
  check('manda FEN inicial', w.posted.some(m => m === 'position fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
  check('setas desenhadas', doc.querySelectorAll('.cpp-best-move-arrow').length === 1);
  const status = doc.querySelector('.cpp-engine-status');

  // Barra de avaliação (o motor simulado responde +0,8 para as brancas)
  const fillH = parseFloat(doc.getElementById('cpp-evalbar-fill').style.height);
  check('barra de avaliação criada', !!doc.getElementById('cpp-evalbar'));
  check('barra: brancas ≈ 57% com +0,8', fillH > 56 && fillH < 58.5, fillH);
  check('barra: número 0.8', doc.getElementById('cpp-evalbar-label').textContent === '0.8', doc.getElementById('cpp-evalbar-label').textContent);
  check('resumo: +0.8 e "Você está na frente"', doc.getElementById('cpp-mini-score').textContent === '+0.8' && /Você está na frente/.test(doc.getElementById('cpp-mini-text').textContent),
    doc.getElementById('cpp-mini-score').textContent + ' / ' + doc.getElementById('cpp-mini-text').textContent);
  doc.querySelector('.cpp-minimize').click();
  check('minimizar mantém a barra no painel', doc.getElementById('chess-position-panel').classList.contains('cpp-minimized') && !!doc.getElementById('cpp-evalbar') && !!doc.getElementById('cpp-mini-score'));
  doc.querySelector('.cpp-minimize').click();
  check('texto da legenda da barra', /Barra lateral/.test(doc.getElementById('chess-position-panel').textContent));


  // Lance feito no tabuleiro: seta antiga some, nova análise com vez das pretas
  w.posted.length = 0;
  doc.getElementById('b').innerHTML = piecesHtml('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR') +
    '<div class="highlight square-52"></div><div class="highlight square-54"></div>';
  await sleep(650);
  check('seta some ao mudar a posição',
    doc.querySelectorAll('.cpp-best-move-arrow').length === 0 ||
    w.posted.some(m => m.startsWith('position fen')));
  await sleep(900);
  check('reanalisa posição nova (vez das pretas)', w.posted.some(m => m === 'position fen rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'), w.posted.filter(m => /position/.test(m)).join('|'));

  // Trocar profundidade no select: salva e reanalisa
  w.posted.length = 0;
  sel.value = '8';
  sel.dispatchEvent(new win.Event('change'));
  await sleep(600);
  check('profundidade salva = 8', saved && saved.depth === 8, JSON.stringify(saved));
  check('configurações antigas (jogada automática, ritmo) não são mais salvas', saved && !('autoMove' in saved) && !('pace' in saved) && !('humanMode' in saved), JSON.stringify(saved));
  check('reanalisa com go depth 8', w.posted.some(m => m.startsWith('go depth 8 ')), w.posted.join('|'));
  check('dica atualizada p/ prof. 8', /2100/.test(doc.getElementById('cpp-depth-hint').textContent));


  // Fechar e reabrir: limpa tudo e a análise automática volta
  listener({ action: 'togglePanel' }, null, () => {});
  check('painel fechado remove painel', !doc.getElementById('chess-position-panel'));
  check('painel fechado remove setas', doc.querySelectorAll('.cpp-best-move-arrow').length === 0);
  w.posted.length = 0;
  listener({ action: 'togglePanel' }, null, () => {});
  await sleep(1200);
  check('reaberto cria painel', !!doc.getElementById('chess-position-panel'));
  check('reaberto analisa de novo', w.posted.some(m => m.startsWith('go depth')), w.posted.join('|'));
  check('reaberto mantém config (prof. 8)', doc.getElementById('cpp-depth-select').value === '8');

  // ======== Auxiliares ========
  const statusText = () => doc.querySelector('.cpp-engine-status').textContent;
  const setDepth = (v) => { const s = doc.getElementById('cpp-depth-select'); s.value = String(v); s.dispatchEvent(new win.Event('change')); };
  const w2 = workers[0];
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const newGame = async () => {   // volta à posição inicial = partida nova
    doc.getElementById('b').innerHTML = piecesHtml(START);
    await sleep(1600);
  };
  const setBoard = (fen, hl) => {
    doc.getElementById('b').innerHTML = piecesHtml(fen) + hl.map(s => `<div class="highlight square-${s}"></div>`).join('');
  };

  // Trocar a profundidade DURANTE a busca (motor ainda pensando)
  doc.getElementById('b').innerHTML = piecesHtml('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R') +
    '<div class="highlight square-76"></div><div class="highlight square-63"></div>';
  await sleep(700);   // o intervalo de 500 ms já viu a nova posição e a busca começou
  w2.posted.length = 0;
  setDepth(10);
  await sleep(900);
  check('troca de profundidade durante a busca reinicia com a nova', w2.posted.some(m => m.startsWith('go depth 10 ')), w2.posted.join('|'));

  // T) Precisão da partida: reproduz a partida pela API, avalia com o motor e mostra as precisões
  const revBtn = doc.getElementById('cpp-review-btn');
  check('T: botão "Calcular precisão desta partida" existe', !!revBtn && /Calcular precisão/.test(revBtn.textContent));
  reviewEngines = 0;
  revBtn.click();
  await sleep(600);
  check('T: mostra andamento (Buscando/Analisando)', /Buscando|Analisando|Aguardando/.test(doc.getElementById('cpp-review-status').textContent), doc.getElementById('cpp-review-status').textContent);
  await sleep(9000);
  const revText = doc.getElementById('cpp-review-result').textContent;
  check('T: criou um motor separado para a revisão', reviewEngines > 0, reviewEngines);
  check('T: mostra a precisão dos dois lados', /Você: \d+,\d%\s+·\s+Adversário: \d+,\d%/.test(revText), revText);
  check('T: mostra as contagens de gafes, erros e imprecisões', /gafes/.test(revText) && /erros/.test(revText) && /imprecisões/.test(revText), revText);
  check('T: mostra o número do site quando existe (92,7)', /Número do site: você 92,7\s+·\s+adversário 70,1/.test(revText), revText);
  check('T: status final "Pronto"', /Pronto/.test(doc.getElementById('cpp-review-status').textContent), doc.getElementById('cpp-review-status').textContent);
  check('T: resumo também vai para o painel recolhido', /Precisão: você/.test(doc.getElementById('cpp-mini-text').textContent), doc.getElementById('cpp-mini-text').textContent);
  check('T: botão volta a ficar disponível', revBtn.disabled === false);

  // T1) Pelo endereço interno do site: não espera o histórico e funciona logo ao fim da partida
  siteGameOk = true;
  apiCalls = 0;
  doc.getElementById('cpp-review-result').textContent = '';
  revBtn.click();
  await sleep(9000);
  check('T1: calcula direto da lista de lances do site, sem consultar o histórico', /Você: \d+,\d%/.test(doc.getElementById('cpp-review-result').textContent) && apiCalls === 0, apiCalls + ' / ' + doc.getElementById('cpp-review-status').textContent);
  siteGameOk = false;   // se o site não responder, usa o histórico como reserva (testes seguintes)

  // T2) Sem nome no jogador de baixo: acha o seu nome pelo link da barra lateral do site
  doc.querySelector('.board-layout-bottom').remove();
  const sideLink = doc.createElement('a');
  sideLink.setAttribute('href', 'https://www.chess.com/member/felipe');
  sideLink.textContent = 'felipe';
  sideLink.getBoundingClientRect = () => ({ left: 40, top: 800, width: 100, height: 20, right: 140, bottom: 820 });
  doc.body.appendChild(sideLink);
  doc.getElementById('cpp-review-result').textContent = '';
  doc.getElementById('cpp-review-btn').click();
  await sleep(9500);
  check('T2: acha o nome pelo link do site e calcula', /Você: \d+,\d%/.test(doc.getElementById('cpp-review-result').textContent), doc.getElementById('cpp-review-status').textContent);
  // só o adversário aparece na página: a partida é achada pelo histórico dele
  sideLink.setAttribute('href', 'https://www.chess.com/member/outro');
  doc.getElementById('cpp-review-result').textContent = '';
  doc.getElementById('cpp-review-btn').click();
  await sleep(9500);
  check('T2: com o nome do adversário também acha a partida', /Você: \d+,\d%/.test(doc.getElementById('cpp-review-result').textContent), doc.getElementById('cpp-review-status').textContent);
  sideLink.remove();
  doc.body.insertAdjacentHTML('afterbegin', '<div class="board-layout-bottom"><div class="user-username-component">felipe</div></div>');

  // R) Recolhido: encaixa no espaço vazio da lateral esquerda (e volta ao expandir)
  const boardEl = doc.getElementById('b');
  const pnl = doc.getElementById('chess-position-panel');
  const minBtn = pnl.querySelector('.cpp-minimize');
  if (pnl.classList.contains('cpp-minimized')) minBtn.click();   // o painel recriado abre minimizado
  pnl.style.top = '80px';
  boardEl.getBoundingClientRect = () => ({ left: 420, top: 95, width: 700, height: 700, right: 1120, bottom: 795 });
  minBtn.click();
  check('R: recolhido vai para a lateral esquerda (sem cobrir o tabuleiro)', pnl.classList.contains('cpp-docked') && pnl.style.left === '8px' && parseInt(pnl.style.top) === 290, pnl.style.left + ' / ' + pnl.style.top);
  check('R: largura cabe dentro da barra lateral (até 218 px, com margem)', parseInt(pnl.style.left) + parseInt(pnl.style.width) <= 218, pnl.style.left + ' + ' + pnl.style.width);
  const hdr = pnl.querySelector('.cpp-header');
  hdr.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 400 }));
  doc.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: 500, clientY: 100 }));
  doc.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));
  check('R: recolhido é fixo (não arrasta)', pnl.style.left === '8px' && parseInt(pnl.style.top) === 290, pnl.style.left + ' / ' + pnl.style.top);
  await sleep(1200);
  check('R: continua dentro da lateral depois de um tempo', pnl.classList.contains('cpp-docked') && parseInt(pnl.style.left) + parseInt(pnl.style.width) <= 218);
  minBtn.click();
  check('R: expandir tira o encaixe e fixa o painel na lateral (de cima a baixo)', !pnl.classList.contains('cpp-docked') && pnl.classList.contains('cpp-pinned') && pnl.style.left === '' && pnl.style.width === '', pnl.className + ' / ' + pnl.style.left);
  const cssText = require('fs').readFileSync(SRC + '\\content.css', 'utf8');
  check('R: CSS do expandido fixa topo e rodapé (top/bottom)', /cpp-pinned\s*\{[^}]*top:\s*8px !important;[^}]*bottom:\s*8px !important/.test(cssText));
  hdr.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 40 }));
  doc.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: 700, clientY: 300 }));
  doc.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));
  check('R: expandido também é fixo (não arrasta)', pnl.style.left === '' && pnl.style.top === '', pnl.style.left + ' / ' + pnl.style.top);
  boardEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });
  minBtn.click();
  check('R: fixado (padrão) encaixa na lateral mesmo sem espaço medido', pnl.classList.contains('cpp-docked'));
  minBtn.click();
  await sleep(700);
  check('R: fixado (padrão): o expandido fica fixo na lateral', pnl.classList.contains('cpp-pinned') && !pnl.classList.contains('cpp-docked'), pnl.className);

  // R2) Tela "Jogar": há outro .board pequeno no começo da página; o encaixe usa o tabuleiro principal (o maior)
  doc.body.insertAdjacentHTML('afterbegin', '<div class="board" id="decoy"></div>');
  doc.getElementById('decoy').getBoundingClientRect = () => ({ left: 0, top: 0, width: 60, height: 60, right: 60, bottom: 60 });
  boardEl.getBoundingClientRect = () => ({ left: 420, top: 95, width: 700, height: 700, right: 1120, bottom: 795 });
  if (!pnl.classList.contains('cpp-minimized')) minBtn.click();
  await sleep(1200);
  check('R2: com outro .board pequeno na página, o recolhido continua encaixado na lateral', pnl.classList.contains('cpp-docked') && pnl.style.left === '8px', pnl.className + ' / ' + pnl.style.left);
  doc.getElementById('decoy').remove();
  const blk = (sel) => { const a = cssText.indexOf(sel + ' {'); return a < 0 ? '' : cssText.slice(a, cssText.indexOf('}', a)); };
  check('R2: texto do painel recolhido tem altura fixa (3 linhas) ', blk('.cpp-mini-text').includes('height: 48px'));
  boardEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });

  // PIN) Tachinha: fixo na lateral <-> solto e arrastável (a escolha fica salva)
  const pinBtn = pnl.querySelector('.cpp-pin');
  boardEl.getBoundingClientRect = () => ({ left: 420, top: 95, width: 700, height: 700, right: 1120, bottom: 795 });
  if (!pnl.classList.contains('cpp-minimized')) minBtn.click();
  await sleep(700);
  check('PIN: padrão é fixo: tachinha acesa e painel encaixado na lateral', !!pinBtn && pinBtn.classList.contains('on') && pnl.classList.contains('cpp-docked'), pnl.className);
  pinBtn.click();
  await sleep(300);
  check('PIN: solto: sai da lateral, tachinha apagada e escolha salva', !pnl.classList.contains('cpp-docked') && !pnl.classList.contains('cpp-pinned') && pnl.style.left === '' && !pinBtn.classList.contains('on') && saved && saved.pinned === false, pnl.className + ' / ' + (saved && saved.pinned));
  hdr.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 40 }));
  doc.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: 500, clientY: 300 }));
  doc.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));
  check('PIN: solto pode ser arrastado para qualquer lugar', parseInt(pnl.style.left) >= 400 && parseInt(pnl.style.top) >= 200, pnl.style.left + ' / ' + pnl.style.top);
  const leftSolto = pnl.style.left;
  await sleep(1300);
  check('PIN: solto não volta sozinho para a lateral', !pnl.classList.contains('cpp-docked') && pnl.style.left === leftSolto, pnl.className + ' / ' + pnl.style.left);
  minBtn.click();
  await sleep(700);
  check('PIN: solto e expandido continua solto', !pnl.classList.contains('cpp-pinned') && !pnl.classList.contains('cpp-docked'), pnl.className);
  pinBtn.click();
  await sleep(300);
  check('PIN: fixar de novo leva o painel (expandido) para a lateral e salva', pnl.classList.contains('cpp-pinned') && pinBtn.classList.contains('on') && saved && saved.pinned === true, pnl.className + ' / ' + (saved && saved.pinned));
  minBtn.click();
  await sleep(300);
  check('PIN: fixo e recolhido volta ao encaixe da lateral', pnl.classList.contains('cpp-docked'), pnl.className);
  // PIN2) Recolhido fica numa altura FIXA da lateral, mesmo que o menu do site mude de altura de uma página para outra
  doc.body.insertAdjacentHTML('afterbegin', '<aside id="sbx"><a id="m1">Jogar</a><a id="m2">Avaliação</a><a id="m3">Pesquisar</a><a id="m4">Treinar</a><a id="m5">Pular</a></aside>');
  const rc = (l, t2, w, h) => () => ({ left: l, top: t2, width: w, height: h, right: l + w, bottom: t2 + h });
  doc.getElementById('sbx').getBoundingClientRect = rc(0, 0, 200, 700);
  doc.getElementById('m1').getBoundingClientRect = rc(10, 100, 180, 40);
  doc.getElementById('m2').getBoundingClientRect = rc(10, 150, 180, 40);
  doc.getElementById('m3').getBoundingClientRect = rc(10, 600, 180, 40);
  // como no Chess.com: item do "Mais" fechado (tem posição, mas é invisível) e link "pular" fora da tela
  doc.getElementById('m4').getBoundingClientRect = rc(10, 220, 180, 160);
  doc.getElementById('m4').checkVisibility = () => false;
  doc.getElementById('m5').getBoundingClientRect = rc(-999, 1, 32, 500);
  await sleep(1200);
  check('PIN2: sem o item "Mais" na lateral: altura fixa (290 px)', pnl.classList.contains('cpp-docked') && pnl.style.top === '290px', pnl.className + ' / ' + pnl.style.top);
  doc.getElementById('sbx').insertAdjacentHTML('beforeend', '<a id="mm">Mais</a>');
  doc.getElementById('mm').getBoundingClientRect = rc(10, 210, 180, 40);
  await sleep(1200);
  check('PIN2: com o "Mais" na lateral: logo abaixo dele (250 + 10)', pnl.style.top === '260px', pnl.style.top);
  doc.getElementById('m2').getBoundingClientRect = rc(10, 150, 180, 120);   // promoção/menu abaixo do Mais muda de tamanho
  await sleep(1200);
  check('PIN2: o que vem depois do "Mais" não muda a posição', pnl.style.top === '260px', pnl.style.top);
  doc.getElementById('sbx').remove();
  boardEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });

  // Auxiliares dos testes de fim de partida
  const vis = (el) => { el.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40 }); return el; };
  const clicks = { nb: 0, rm: 0, art: 0 };
  let gameNo = 200;
  const newGameUrl = () => win.history.pushState({}, '', '/game/live/' + (++gameNo));
  const showGameOver = () => {
    doc.body.insertAdjacentHTML('beforeend', '<div class="game-over-modal" id="gom"><a id="art" href="/article/view/how-chess-games-can-end-8-ways-explained#resignation">Por Desistência</a><button id="gr">Game Review</button><button id="nb">Novo 10 min</button><button id="rm">Revanche</button></div>');
    ['gom', 'art', 'gr', 'nb', 'rm'].forEach(i => vis(doc.getElementById(i)));
    doc.getElementById('nb').addEventListener('click', () => clicks.nb++);
    doc.getElementById('rm').addEventListener('click', () => clicks.rm++);
    doc.getElementById('art').addEventListener('click', (e) => { e.preventDefault(); clicks.art++; });
  };
  const realRandom = win.Math.random;
  newGameUrl();

  // Q) Lista "Agressividade": Agressivo, Defensivo, Automático
  const styleSel = doc.getElementById('cpp-style-select');
  check('Q: lista "Agressividade" com 3 itens (Agressivo, Defensivo, Automático)', !!styleSel && Array.from(styleSel.options).map(o => o.textContent).join(',') === 'Agressivo,Defensivo,Automático' && /Agressividade/.test(doc.querySelector('label[for="cpp-style-select"]').textContent), styleSel && Array.from(styleSel.options).map(o => o.textContent).join(','));
  check('Q: padrão é Automático', styleSel.value === 'auto', styleSel.value);
  styleSel.value = 'aggressive'; styleSel.dispatchEvent(new win.Event('change'));
  await sleep(300);
  check('Q: escolha é salva', saved && saved.style === 'aggressive', JSON.stringify(saved));
  check('Q: dica do estilo aparece', /capturar/.test(doc.getElementById('cpp-style-hint').textContent), doc.getElementById('cpp-style-hint').textContent);
  styleSel.value = 'auto'; styleSel.dispatchEvent(new win.Event('change'));
  await sleep(300);

  // P) Profundidade automática: usa o histórico (4 vitórias seguidas => profundidade 2; derrota => 11)
  await newGame();
  const depthSelP = doc.getElementById('cpp-depth-select');
  check('P: opção "Automática" é a primeira da lista', /Automática/.test(depthSelP.options[0].textContent) && depthSelP.options[0].value === '0', depthSelP.options[0].textContent);
  const wP = workers[workers.length - 1];
  wP.posted.length = 0;
  engineScore = { type: 'cp', value: 0 };
  depthSelP.value = '0'; depthSelP.dispatchEvent(new win.Event('change'));
  await sleep(2500);
  check('P: salvou profundidade automática (0)', saved && saved.depth === 0, JSON.stringify(saved));
  check('P: buscou o histórico na API', apiCalls >= 3, apiCalls);
  check('P: 4 vitórias seguidas => profundidade 2', wP.posted.some(m => m.startsWith('go depth 2 ')), wP.posted.filter(m => /^go/.test(m)).join('|'));
  check('P: painel mostra o histórico (VVVV) e a profundidade', /Prof\. 2/.test(doc.getElementById('cpp-depth-hint').textContent) && /VVVV/.test(doc.getElementById('cpp-depth-hint').textContent), doc.getElementById('cpp-depth-hint').textContent);
  apiResults = ['checkmated', 'win', 'win'];
  setBoard('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR', [53, 54]);
  await sleep(800);
  await newGame();             // partida nova: busca o histórico de novo
  wP.posted.length = 0;
  await sleep(3000);
  const wP2 = workers[workers.length - 1];
  check('P: depois de uma derrota sobe a profundidade (11)', workers.some(w => w.posted.some(m => m.startsWith('go depth 11 '))), workers.map(w => w.posted.filter(m => /^go/.test(m)).slice(-1)[0]).join('|'));
  depthSelP.value = '8'; depthSelP.dispatchEvent(new win.Event('change'));
  await sleep(300);
  check('P: voltar para profundidade fixa funciona', saved && saved.depth === 8, JSON.stringify(saved));
  setDepth(8);

  // M1) Mate em 1 na tela, motor (simulado) indicando outro lance: a seta verde é o mate (Dg1-g8#)
  await newGame();
  setDepth(1);
  engineScore = { type: 'cp', value: 30 };
  setBoard('k7/8/1K6/8/8/8/8/6Q1', [28, 18]);
  await sleep(4000);
  check('M1: mate em 1: a seta verde mostra o mate (#1)', Array.from(doc.querySelectorAll('.cpp-score-label')).some(l => l.textContent === '#1'), Array.from(doc.querySelectorAll('.cpp-score-label')).map(l => l.textContent).join(','));
  setDepth(8);

  // F) Partida nova com o tabuleiro recriado pela página (mesma posição inicial, agora de pretas):
  //    precisa reanalisar e voltar a desenhar as setas
  await newGame();
  await sleep(1500);
  const w3 = workers[workers.length - 1];
  check('F: antes da troca há setas', doc.querySelectorAll('.cpp-best-move-arrow').length >= 1);
  w3.posted.length = 0;
  const oldB = doc.getElementById('b');
  const newB = doc.createElement('div');
  newB.className = 'board flipped'; newB.id = 'b';
  newB.innerHTML = piecesHtml(START);
  oldB.replaceWith(newB);
  newB.addEventListener('mouseup', () => boardClicks++);
  await sleep(1800);
  check('F: tabuleiro recriado reanalisa', w3.posted.some(m => m.startsWith('go depth')), w3.posted.join('|'));
  check('F: setas voltam depois da troca', doc.querySelectorAll('.cpp-best-move-arrow').length >= 1);

  // G) Painel removido pela página (sem o usuário fechar) volta sozinho
  doc.getElementById('chess-position-panel').remove();
  await sleep(1500);
  check('G: painel removido pela página é recriado', !!doc.getElementById('chess-position-panel'));

  // H) Tabuleiro incompleto (início de partida montando, sem o rei preto): NÃO manda ao motor; completo: manda
  await newGame();
  await sleep(1200);
  let wH = workers[workers.length - 1];
  wH.posted.length = 0;
  doc.getElementById('b').innerHTML = piecesHtml('rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
  await sleep(1500);
  check('H: sem rei preto não manda posição ao motor', !wH.posted.some(m => m.startsWith('position fen')), wH.posted.join('|'));
  doc.getElementById('b').innerHTML = piecesHtml(START);
  await sleep(1500);
  check('H: tabuleiro completo volta a analisar', wH.posted.some(m => m.startsWith('go depth')), wH.posted.join('|'));

  // I) Motor morre (erro no worker): sobe outro e volta a analisar
  const nBefore = workers.length;
  wH.onerror && wH.onerror(new win.Event('error'));
  await sleep(3500);
  for (let i = errors.length - 1; i >= 0; i--) if (/Erro no motor Stockfish/.test(errors[i])) errors.splice(i, 1);  // erro provocado de propósito
  check('I: motor com erro é recriado', workers.length > nBefore, `${nBefore} -> ${workers.length}`);
  const wI = workers[workers.length - 1];
  setBoard('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR', [36, 52]);
  await sleep(2500);
  check('I: depois de recriar, analisa a posição nova', wI.posted.some(m => m.startsWith('go depth')), wI.posted.join('|'));

  // J) Motor mudo (aceita o comando e não responde mais): em ~15 s é recriado
  const nJ = workers.length;
  engineMute = true;
  setBoard('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR', [53, 54]);
  await sleep(17000);
  engineMute = false;
  check('J: motor mudo é recriado', workers.length > nJ, `${nJ} -> ${workers.length}`);
  await sleep(3500);
  const wJ = workers[workers.length - 1];
  check('J: depois disso volta a analisar', wJ.posted.some(m => m.startsWith('go depth')), wJ.posted.join('|'));

  // K) Falha ao carregar o motor (fetch com erro): tenta de novo sozinho e volta a analisar
  await newGame();
  await sleep(1200);
  const RealWorker = win.Worker;
  win.Worker = function () { throw new Error('não foi possível criar o worker (simulado)'); };
  const nK = workers.length;
  workers[workers.length - 1].onerror(new win.Event('error'));   // derruba o motor
  await sleep(2500);
  check('K: com falha ao carregar, mostra aviso e tenta de novo', /Falha ao carregar|Reiniciando|Carregando/.test(statusText()), statusText());
  win.Worker = RealWorker;
  await sleep(4500);
  check('K: motor volta sozinho depois da falha', workers.length > nK, nK + ' -> ' + workers.length);
  check('K: motor volta a ficar pronto', /Pronto|Pensando|Conclu/.test(statusText()), statusText());
  for (let i = errors.length - 1; i >= 0; i--) if (/Erro no motor Stockfish/.test(errors[i])) errors.splice(i, 1);

  const pnX = doc.getElementById('chess-position-panel');
  // Y) Interruptor geral (ícone da extensão): desliga tudo e volta ao ligar
  const clicksAntes = clicks.nb;
  storageListener({ cppEnabled: { newValue: false } }, 'local');
  await sleep(500);
  check('Y: desligada: painel some', !doc.getElementById('chess-position-panel'));
  win.Math.random = () => 0;
  win.history.pushState({}, '', '/game/live/' + (++gameNo));
  showGameOver();
  await sleep(7000);
  win.Math.random = realRandom;
  check('Y: desligada: não clica em nada e o painel não volta', clicks.nb === clicksAntes && clicks.art === 0 && !doc.getElementById('chess-position-panel'), clicks.nb + '/' + clicksAntes);
  doc.getElementById('gom').remove();
  storageListener({ cppEnabled: { newValue: true } }, 'local');
  await sleep(2500);
  check('Y: ligada de novo: o painel volta', !!doc.getElementById('chess-position-panel'));
  const pnY = doc.getElementById('chess-position-panel');
  if (pnY && !pnY.classList.contains('cpp-minimized')) pnY.querySelector('.cpp-minimize').click();

  // C) Botão "Pague-me um café" no rodapé do painel (recolhido e expandido)
  { const cf = doc.querySelector('#chess-position-panel > .cpp-coffee');
    check('C: botão do café no rodapé do painel, abrindo donate.html em nova aba', !!cf && /donate.html$/.test(cf.getAttribute('href')) && cf.target === '_blank' && /café/i.test(cf.textContent), cf && cf.outerHTML.slice(0, 120)); }

  // H) Interruptor das setas: desliga só as setas; barra de avaliação e marcações continuam; religar traz as setas de volta
  { const sw = doc.getElementById('cpp-hints-switch');
    const fillH = () => doc.getElementById('cpp-evalbar-fill').style.height;
    check('H: interruptor visível, ligado por padrão, texto "Ligado", sem "Dicas"', !!sw && sw.getAttribute('aria-checked') === 'true' && /Ligado/.test(doc.querySelector('.cpp-hints-row').textContent) && !/Dicas/.test(doc.querySelector('.cpp-hints-row').textContent));
    const arrowsBefore = doc.querySelectorAll('.cpp-best-move-arrow').length, barBefore = fillH();
    sw.click(); await sleep(1500);
    check('H: desligado: sem setas e salvo', doc.querySelectorAll('.cpp-best-move-arrow').length === 0 && sw.getAttribute('aria-checked') === 'false' && saved && saved.hints === false, JSON.stringify(saved));
    check('H: desligado: a barra de avaliação continua', fillH() === barBefore && fillH() !== '0%' && !/desligad/i.test(doc.getElementById('cpp-mini-text').textContent), fillH() + ' / ' + doc.getElementById('cpp-mini-text').textContent);
    sw.click(); await sleep(1500);
    check('H: ligado de novo: as setas voltam na hora', sw.getAttribute('aria-checked') === 'true' && doc.querySelectorAll('.cpp-best-move-arrow').length > 0 && saved.hints === true, 'antes ' + arrowsBefore + ' / agora ' + doc.querySelectorAll('.cpp-best-move-arrow').length); }

  // R) Pedido de avaliação: 3ª partida mostra; "Mais tarde" volta após mais 10; "não exibir" encerra
  rateStore = undefined; { const c = doc.getElementById('cpp-rate'); if (c) c.remove(); }
  await sleep(2500);
  const endGame = async () => { showGameOver(); await sleep(2600); doc.getElementById('gom').remove(); await sleep(2600); };
  await endGame(); await endGame();
  check('R: 1ª e 2ª partidas: sem cartão', !doc.getElementById('cpp-rate'));
  await endGame();
  check('R: 3ª partida: cartão aparece com os botões', !!doc.getElementById('cpp-rate') && !!doc.querySelector('#cpp-rate .cpp-rate-go') && !!doc.querySelector('#cpp-rate input[type=checkbox]'));
  check('R: ao mostrar já agenda o próximo para a 10ª (vale mesmo se a pessoa ignorar o cartão)', rateStore && rateStore.nextAt === 10 && !rateStore.never, JSON.stringify(rateStore));
  doc.querySelector('#cpp-rate .cpp-rate-later').click(); await sleep(200);
  check('R: "Mais tarde": fecha e mantém a 10ª partida', !doc.getElementById('cpp-rate') && rateStore.nextAt === 10 && !rateStore.never, JSON.stringify(rateStore));
  rateStore.games = 8; await endGame();
  check('R: 9ª partida: sem cartão', !doc.getElementById('cpp-rate'));
  await endGame();
  check('R: 10ª partida (7 depois da 3ª): cartão volta', !!doc.getElementById('cpp-rate') && rateStore.nextAt === 20, JSON.stringify(rateStore));
  doc.getElementById('cpp-rate').remove();   // ignorou o cartão, sem clicar em nada
  rateStore.games = 19; await endGame();
  check('R: 20ª partida: volta de novo (a cada 10), mesmo sem clicar em nada', !!doc.getElementById('cpp-rate') && rateStore.nextAt === 30, JSON.stringify(rateStore));
  doc.querySelector('#cpp-rate input').checked = true;
  doc.querySelector('#cpp-rate .cpp-rate-later').click(); await sleep(200);
  check('R: caixa "não exibir" marcada: fecha e grava never', !doc.getElementById('cpp-rate') && rateStore && rateStore.never === true, JSON.stringify(rateStore));
  await endGame(); await endGame(); await endGame();
  check('R: depois de "não exibir": nunca mais aparece', !doc.getElementById('cpp-rate'));

  // I) Idiomas: trocar no painel traduz tudo na hora; voltar ao português restaura
  const langOf = () => doc.getElementById('cpp-lang-select');
  const panelTxt = () => doc.getElementById('chess-position-panel').textContent;
  check('I: seletor de idioma no painel com 7 idiomas', !!langOf() && langOf().options.length === 7 && langOf().value === 'pt', langOf() && langOf().options.length + '/' + langOf().value);
  const setLangUI = async (code) => { langOf().value = code; langOf().dispatchEvent(new win.Event('change')); await sleep(500); };
  await setLangUI('en');
  check('I: inglês: título e rótulos traduzidos', doc.querySelector('.cpp-title').textContent === 'Chess Analyzer Pro' && /Depth/.test(panelTxt()) && !/Profundidade/.test(panelTxt()), doc.querySelector('.cpp-title').textContent);
  check('I: inglês: seletor continua em inglês e salvou a escolha', langOf().value === 'en' && savedLang === 'en', langOf().value + '/' + savedLang);
  await setLangUI('ru');
  check('I: russo: painel traduzido', doc.querySelector('.cpp-title').textContent === 'Шахматный анализатор Pro' && /Глубина/.test(panelTxt()), doc.querySelector('.cpp-title').textContent);
  await setLangUI('zh');
  check('I: chinês: painel traduzido', doc.querySelector('.cpp-title').textContent === '国际象棋分析器 Pro' && /搜索深度/.test(panelTxt()), doc.querySelector('.cpp-title').textContent);
  for (const [c, re] of [['es', /Profundidad/], ['fr', /Profondeur/], ['it', /Profondità/]]) {
    await setLangUI(c);
    check(`I: ${c}: painel traduzido`, re.test(panelTxt()) && !/Profundidade/.test(panelTxt()), c);
  }
  await setLangUI('pt');
  check('I: de volta ao português: tudo restaurado', doc.querySelector('.cpp-title').textContent === 'Analisador de Xadrez Pro' && /Profundidade/.test(panelTxt()), doc.querySelector('.cpp-title').textContent);
  { const pnI = doc.getElementById('chess-position-panel'); if (pnI && !pnI.classList.contains('cpp-minimized')) pnI.querySelector('.cpp-minimize').click(); }

  // L) Extensão recarregada com a página aberta (contexto invalidado): avisa para apertar F5 e para tudo
  win.chrome.runtime.id = undefined;
  await sleep(1500);
  check('L: extensão recarregada: pede F5', /F5/.test(statusText()), statusText() + ' | painéis=' + doc.querySelectorAll('#chess-position-panel').length + ' | status=' + Array.from(doc.querySelectorAll('.cpp-engine-status')).map(e => e.textContent).join('/'));
  check('L: sem setas depois de invalidar', doc.querySelectorAll('.cpp-best-move-arrow').length === 0);
  win.chrome.runtime.id = 'teste';

  console.log(results.join('\n'));
  console.log('\nErros capturados na página: ' + errors.length);
  errors.forEach(e => console.log('  ' + e));
  console.log(fail || errors.length ? `\n${fail} falha(s), ${errors.length} erro(s)` : '\nTudo OK');
  process.exit(fail || errors.length ? 1 : 0);
})();
