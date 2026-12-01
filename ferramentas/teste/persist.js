// Persistência: o que o usuário muda no painel tem que voltar igual depois de recarregar a página.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const SRC = process.argv[2];
const code = fs.readFileSync(SRC + '\\content.js', 'utf8');
const lite = fs.readFileSync(SRC + '\\chess-lite.js', 'utf8');
const i18n = fs.readFileSync(SRC + '/i18n.js', 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const live = new Set();
const killAll = () => { for (const t of live) { clearTimeout(t); clearInterval(t); } live.clear(); };
const store = {};   // o "disco" do navegador: sobrevive às recargas
let fail = 0;
const check = (n, ok, x) => { if (!ok) fail++; console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok || x === undefined ? '' : '  -> ' + x)); };

const MAP={P:'wp',N:'wn',B:'wb',R:'wr',Q:'wq',K:'wk',p:'bp',n:'bn',b:'bb',r:'br',q:'bq',k:'bk'};
function pieces(){let h='';'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'.split('/').forEach((row,i)=>{let f=0;for(const ch of row){if(ch>='1'&&ch<='8'){f+=+ch;continue;}h+='<div class="piece '+MAP[ch]+' square-'+(f+1)+(8-i)+'"></div>';f++;}});return h;}
async function load() {
  const dom = new JSDOM('<body><div class="board" id="b">'+pieces()+'</div><div class="clock-component clock-bottom"><span class="clock-time-monospace">5:00</span></div></body>',
    { url: 'https://www.chess.com/game/live/123', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  win.chrome = {
    runtime: { id: 't', getURL: x => x, lastError: null, onMessage: { addListener() {} } },
    storage: { local: {
      get: (k, cb) => setTimeout(() => cb(JSON.parse(JSON.stringify(store))), 5),
      set: (o) => { Object.assign(store, JSON.parse(JSON.stringify(o))); },
    }, onChanged: { addListener() {} } },
  };
  const blobs = new Map(); let bn = 0;
  win.Blob = class { constructor(p) { this.t = p.join(''); } };
  win.URL.createObjectURL = (b) => { const u = 'blob:f' + (++bn); blobs.set(u, b.t); return u; };
  win.Worker = class {
    terminate() {}
    postMessage(m) {
      const say = s => setTimeout(() => this.onmessage && this.onmessage({ data: s }), 5);
      if (m === 'uci') say('uciok'); if (m === 'isready') say('readyok');
    }
  };
  win.fetch = async () => ({ ok: false, json: async () => ({}), text: async () => '// fake engine' });
  win.eval(lite);
  win.eval(i18n);
  win.eval(code);
  await sleep(1500);
  return win;
}
const st = win => {
  const d = win.document;
  return {
    style: d.querySelector('#cpp-style-select').value,
    depth: d.querySelector('#cpp-depth-select').value,
  };
};
const setv = (win, sel, v) => { const e = win.document.querySelector(sel); e.value = v; e.dispatchEvent(new win.Event('change', { bubbles: true })); };

(async () => {
  let w = await load();
  console.log('1ª carga', JSON.stringify(st(w)));
  setv(w, '#cpp-style-select', 'defensive');
  setv(w, '#cpp-depth-select', '7');
  await sleep(100);
  killAll(); w.close();
  w = await load();
  const s = st(w);
  console.log('2ª carga', JSON.stringify(s));
  check('estilo volta', s.style === 'defensive', s.style);
  check('profundidade volta', s.depth === '7', s.depth);
  killAll(); w.close();
  console.log(fail ? fail + ' falha(s)' : 'Tudo OK');
  process.exit(fail ? 1 : 0);
})();
