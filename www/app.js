/* PART 1 OF 2 */
const KEY = 'chessElo.v1';
const DKEY = 'chessElo.daily.v1';
const SKEY = 'chessElo.settings.v1';
const BOT_LEVELS = [100, 200, 400, 600, 800, 1000, 1200, 1500, 1800, 2000];

function defaultData() {
  return { rating: 100, peak: 100, wins: 0, losses: 0, draws: 0, history: [] };
}
function loadData() {
  try {
    const s = localStorage.getItem(KEY);
    if (s) return Object.assign(defaultData(), JSON.parse(s));
  } catch (e) {}
  return defaultData();
}
function saveData() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
}
let data = loadData();

function botForRating(r) {
  let best = BOT_LEVELS[0];
  for (const lvl of BOT_LEVELS) {
    if (Math.abs(lvl - r) < Math.abs(best - r)) best = lvl;
  }
  return best;
}

/* ===== SETTINGS ===== */
const BOARDS = {
  green:  ['Green',  '#eeeed2', '#769656'],
  wood:   ['Wood',   '#f0d9b5', '#b58863'],
  walnut: ['Walnut', '#d8b88a', '#7a4b27'],
  blue:   ['Ocean',  '#dee3e6', '#8ca2ad'],
  slate:  ['Slate',  '#d9d9d9', '#6f7f8f']
};

function defaultSettings() {
  return { mode: 'dark', board: 'green', pieces: 'classic', dots: true, autoQueen: false };
}
function loadSettings() {
  try {
    const s = localStorage.getItem(SKEY);
    if (s) return Object.assign(defaultSettings(), JSON.parse(s));
  } catch (e) {}
  return defaultSettings();
}
function saveSettings() {
  try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (e) {}
}
let settings = loadSettings();

function applySettings() {
  const b = BOARDS[settings.board] || BOARDS.green;
  const root = document.documentElement;
  root.style.setProperty('--sq-light', b[1]);
  root.style.setProperty('--sq-dark', b[2]);
  document.body.classList.toggle('light', settings.mode === 'light');
  document.body.setAttribute('data-pieces', settings.pieces);
}
applySettings();

/* ===== TIME CONTROLS ===== */
const MIN = 60000;
const DAY = 86400000;

function tcClock(cat, catName, label, minutes, incSeconds) {
  return { cat: cat, catName: catName, label: label, base: minutes * MIN, inc: incSeconds * 1000, daily: false };
}
function tcDaily(label, days) {
  return { cat: 'daily', catName: 'Daily', label: label, daily: true, perMove: days * DAY };
}

const MODES = [
  { id: 'bullet', name: 'Bullet', icon: '\u26A1', desc: 'Lightning fast, under 3 minutes',
    tcs: [tcClock('bullet', 'Bullet', '1+0', 1, 0), tcClock('bullet', 'Bullet', '2+1', 2, 1)] },
  { id: 'blitz', name: 'Blitz', icon: '\uD83D\uDD25', desc: '3 to 5 minutes',
    tcs: [tcClock('blitz', 'Blitz', '3+0', 3, 0), tcClock('blitz', 'Blitz', '3+2', 3, 2), tcClock('blitz', 'Blitz', '5+0', 5, 0)] },
  { id: 'rapid', name: 'Rapid', icon: '\u23F1\uFE0F', desc: '10 to 15 minutes',
    tcs: [tcClock('rapid', 'Rapid', '10+0', 10, 0), tcClock('rapid', 'Rapid', '10+5', 10, 5), tcClock('rapid', 'Rapid', '15+10', 15, 10)] },
  { id: 'daily', name: 'Daily', icon: '\u2600\uFE0F', desc: 'Long time per move. Close the app and come back.',
    tcs: [tcDaily('1 day/move', 1), tcDaily('3 days/move', 3)] }
];

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 10000) {
    const s = ms / 1000;
    return '0:' + (s < 10 ? '0' : '') + s.toFixed(1);
  }
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return m + ':' + (sec < 10 ? '0' : '') + sec;
}

function fmtDaily(ms) {
  ms = Math.max(0, ms);
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (d > 0) return d + 'd ' + h + 'h';
  if (h > 0) return h + 'h ' + m + 'm';
  return m + 'm';
}

/* ===== ELEMENTS ===== */
const $ = id => document.getElementById(id);
const boardEl = $('board');
const statusEl = $('status');
const movesEl = $('moves');
const GLYPH = { k: '\u265A\uFE0E', q: '\u265B\uFE0E', r: '\u265C\uFE0E', b: '\u265D\uFE0E', n: '\u265E\uFE0E', p: '\u265F\uFE0E' };
const FILES = 'abcdefgh';

$('engineHome').textContent = 'Script started. Loading chess library\u2026';

if (typeof ChessLib === 'undefined') {
  throw new Error('chess.bundle.js did not load (ChessLib missing)');
}

const game = new ChessLib.Chess();
const PLAYER = 'w';
let selected = null;
let legal = [];
let busy = false;
let gameOver = true;
let gameId = 0;
let lastAnimLen = 0;
let current = { rated: false, botElo: 800, tc: null };
let clock = { w: 0, b: 0, turnStart: 0, running: false };
let dailyDeadline = 0;

/* ===== SETTINGS SCREEN ===== */
function fillSelect(id, pairs) {
  const s = $(id);
  s.innerHTML = '';
  pairs.forEach(p => {
    const o = document.createElement('option');
    o.value = p[0];
    o.textContent = p[1];
    s.appendChild(o);
  });
}

function renderPreview() {
  const el = $('preview');
  el.innerHTML = '';
  const cells = [['k', 'b'], ['q', 'b'], ['n', 'b'], ['p', 'b'], ['p', 'w'], ['n', 'w'], ['q', 'w'], ['k', 'w']];
  cells.forEach((c, i) => {
    const d = document.createElement('div');
    d.className = 'sq ' + (((i % 4) + Math.floor(i / 4)) % 2 === 0 ? 'light' : 'dark');
    const s = document.createElement('span');
    s.className = c[1];
    s.textContent = GLYPH[c[0]];
    d.appendChild(s);
    el.appendChild(d);
  });
}

function syncSettingsUi() {
  $('setMode').value = settings.mode;
  $('setBoard').value = settings.board;
  $('setPieces').value = settings.pieces;
  $('setDots').value = settings.dots ? 'yes' : 'no';
  $('setAuto').value = settings.autoQueen ? 'yes' : 'no';
  renderPreview();
}

function initSettingsUi() {
  fillSelect('setMode', [['dark', 'Dark'], ['light', 'Light']]);
  fillSelect('setBoard', Object.keys(BOARDS).map(k => [k, BOARDS[k][0]]));
  fillSelect('setPieces', [['classic', 'Classic'], ['bold', 'Bold'], ['soft', 'Soft']]);
  fillSelect('setDots', [['yes', 'Show'], ['no', 'Hide']]);
  fillSelect('setAuto', [['no', 'Ask me'], ['yes', 'Always queen']]);
  syncSettingsUi();
  ['setMode', 'setBoard', 'setPieces', 'setDots', 'setAuto'].forEach(id => {
    $(id).addEventListener('change', () => {
      settings = {
        mode: $('setMode').value,
        board: $('setBoard').value,
        pieces: $('setPieces').value,
        dots: $('setDots').value === 'yes',
        autoQueen: $('setAuto').value === 'yes'
      };
      saveSettings();
      applySettings();
      renderPreview();
    });
  });
}

/* ===== DAILY SAVE ===== */
function saveDaily() {
  if (!current.tc || !current.tc.daily) return;
  try {
    localStorage.setItem(DKEY, JSON.stringify({
      pgn: game.pgn(),
      rated: current.rated,
      botElo: current.botElo,
      tc: current.tc,
      deadline: dailyDeadline
    }));
  } catch (e) {}
}
function loadDaily() {
  try {
    const s = localStorage.getItem(DKEY);
    if (s) return JSON.parse(s);
  } catch (e) {}
  return null;
}
function clearDaily() {
  try { localStorage.removeItem(DKEY); } catch (e) {}
}

/* ===== SCREENS ===== */
function show(name) {
  $('home').classList.toggle('hidden', name !== 'home');
  $('gameScreen').classList.toggle('hidden', name !== 'game');
  $('statsScreen').classList.toggle('hidden', name !== 'stats');
  $('historyScreen').classList.toggle('hidden', name !== 'history');
  $('modesScreen').classList.toggle('hidden', name !== 'modes');
  $('settingsScreen').classList.toggle('hidden', name !== 'settings');
  window.scrollTo(0, 0);
}

function renderHome() {
  $('homeRating').textContent = data.rating;
  $('homePeak').textContent = data.peak;
  $('homeW').textContent = data.wins;
  $('homeD').textContent = data.draws;
  $('homeL').textContent = data.losses;
  $('ratedSub').textContent = 'Rated vs Bot ' + botForRating(data.rating) + ' \u00b7 pick a time control';
  const d = loadDaily();
  $('dailyCard').classList.toggle('hidden', !d);
  if (d) {
    $('dailyInfo').textContent = 'vs Bot ' + d.botElo + ' \u00b7 ' + (d.rated ? 'Rated' : 'Practice') + ' \u00b7 ' + d.tc.label;
  }
}

function showModal(html, buttons) {
  const box = $('overlayBox');
  box.innerHTML = html;
  const wrap = document.createElement('div');
  wrap.className = 'btns';
  buttons.forEach(b => {
    const btn = document.createElement('button');
    btn.textContent = b.label;
    if (b.cls) btn.className = b.cls;
    btn.addEventListener('click', () => {
      $('overlay').classList.add('hidden');
      if (b.fn) b.fn();
    });
    wrap.appendChild(btn);
  });
  box.appendChild(wrap);
  $('overlay').classList.remove('hidden');
}

/* ===== GAME MODES SCREEN ===== */
function renderModes() {
  const sel = $('oppSelect');
  sel.options[0].text = 'Rated \u00b7 Bot ' + botForRating(data.rating) + ' (matched to your Elo)';
  const practice = sel.value !== 'rated';
  const body = $('modesBody');
  body.innerHTML = '';

  MODES.forEach(m => {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<div style="font-size:1.1rem;font-weight:bold;">' + m.icon + ' ' + m.name + '</div>' +
                     '<div class="label" style="margin-bottom:10px;">' + m.desc + '</div>';
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginTop = '0';
    m.tcs.forEach(tc => {
      const b = document.createElement('button');
      b.textContent = tc.label;
      b.addEventListener('click', () => launch(tc));
      row.appendChild(b);
    });
    card.appendChild(row);
    body.appendChild(card);
  });

  if (practice) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<div style="font-size:1.1rem;font-weight:bold;">\u265F No clock</div>' +
                     '<div class="label" style="margin-bottom:10px;">Relaxed practice, no timer</div>';
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginTop = '0';
    const b = document.createElement('button');
    b.textContent = 'Play without clock';
    b.className = 'grey';
    b.addEventListener('click', () => launch(null));
    row.appendChild(b);
    card.appendChild(row);
    body.appendChild(card);
  }
}

function launch(tc) {
  const sel = $('oppSelect').value;
  const rated = sel === 'rated';
  const botElo = rated ? botForRating(data.rating) : parseInt(sel.slice(1), 10);
  if (tc && tc.daily && loadDaily()) {
    showModal('<h2>Daily game in progress</h2><p>Finish or resign your current daily game before starting a new one.</p>', [
      { label: 'Resume it', fn: resumeDaily },
      { label: 'Cancel', cls: 'grey' }
    ]);
    return;
  }
  startGame(rated, botElo, tc);
}

/* ===== STATISTICS ===== */
function ratingChartSvg() {
  const h = data.history;
  const W = 320, H = 160, padL = 34, padR = 12, padT = 12, padB = 12;
  const first = h[0];
  const points = [first.rating - first.change].concat(h.map(g => g.rating));
  const n = points.length;
  const lo = Math.min.apply(null, points) - 5;
  const hi = Math.max.apply(null, points) + 5;
  const x = i => padL + (n === 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);

  let line = '';
  points.forEach((v, i) => { line += x(i).toFixed(1) + ',' + y(v).toFixed(1) + ' '; });
  const lastX = x(n - 1).toFixed(1);
  const lastY = y(points[n - 1]).toFixed(1);

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg">' +
    '<line x1="' + padL + '" y1="' + y(hi).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y(hi).toFixed(1) + '" stroke="#888" stroke-width="1" opacity="0.5"/>' +
    '<line x1="' + padL + '" y1="' + y(lo).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y(lo).toFixed(1) + '" stroke="#888" stroke-width="1" opacity="0.5"/>' +
    '<text x="2" y="' + (y(hi) + 4).toFixed(1) + '" fill="#999" font-size="11">' + Math.round(hi) + '</text>' +
    '<text x="2" y="' + (y(lo) + 4).toFixed(1) + '" fill="#999" font-size="11">' + Math.round(lo) + '</text>' +
    '<polyline points="' + line + '" fill="none" stroke="#81b64c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<circle cx="' + lastX + '" cy="' + lastY + '" r="4.5" fill="#81b64c"/>' +
    '</svg>';
}

function tcStatsHtml() {
  const rows = {};
  data.history.forEach(g => {
    const k = g.tc || 'early';
    if (!rows[k]) rows[k] = { w: 0, d: 0, l: 0 };
    if (g.result === 'win') rows[k].w++;
    else if (g.result === 'loss') rows[k].l++;
    else rows[k].d++;
  });
  const cats = [['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['daily', 'Daily'], ['early', 'Earlier games (no clock)']];
  let html = '<div class="label" style="margin:0 0 6px 4px;">Games by time control (rated)</div>';
  cats.forEach(c => {
    const r = rows[c[0]] || { w: 0, d: 0, l: 0 };
    const n = r.w + r.d + r.l;
    if (c[0] === 'early' && !n) return;
    html += '<div class="hitem"><div class="left"><b>' + c[1] + '</b></div>' +
            '<div class="right">' + n + ' game' + (n === 1 ? '' : 's') +
            '<span>' + r.w + 'W \u00b7 ' + r.d + 'D \u00b7 ' + r.l + 'L</span></div></div>';
  });
  return html;
}

function renderStats() {
  const total = data.wins + data.losses + data.draws;
  const pct = total ? Math.round((data.wins / total) * 100) : 0;
  let html = '<div class="grid">' +
    '<div class="cell"><b>' + data.rating + '</b><span class="label">Current Elo</span></div>' +
    '<div class="cell"><b>' + data.peak + '</b><span class="label">Highest Elo</span></div>' +
    '<div class="cell"><b>' + total + '</b><span class="label">Total games</span></div>' +
    '<div class="cell"><b>' + pct + '%</b><span class="label">Win rate</span></div>' +
    '<div class="cell"><b class="pos">' + data.wins + '</b><span class="label">Wins</span></div>' +
    '<div class="cell"><b class="neg">' + data.losses + '</b><span class="label">Losses</span></div>' +
    '<div class="cell"><b>' + data.draws + '</b><span class="label">Draws</span></div>' +
    '<div class="cell"><b>' + (data.history.length ? data.history[data.history.length - 1].moves : 0) + '</b><span class="label">Moves in last game</span></div>' +
    '</div>';

  html += '<div class="label" style="margin:0 0 6px 4px;">Rating progression</div>';
  if (data.history.length) {
    html += '<div class="chartwrap">' + ratingChartSvg() + '</div>';
  } else {
    html += '<div class="chartwrap"><div class="empty">Play a rated game to see your graph.</div></div>';
  }
  html += tcStatsHtml();
  html += '<button id="resetAll" class="red" style="width:100%;margin-top:14px;">Reset all data</button>';

  $('statsBody').innerHTML = html;
  $('resetAll').addEventListener('click', () => {
    showModal('<h2>Reset everything?</h2><p>Your rating, record and history will be erased. This cannot be undone.</p>', [
      { label: 'Yes, erase all', cls: 'red', fn: () => {
          data = defaultData();
          saveData();
          clearDaily();
          renderHome();
          renderStats();
        } },
      { label: 'Cancel', cls: 'grey' }
    ]);
  });
}

function renderHistory() {
  const body = $('historyBody');
  if (!data.history.length) {
    body.innerHTML = '<div class="empty">No rated games yet. Your results will appear here.</div>';
    return;
  }
  let html = '';
  data.history.slice().reverse().slice(0, 100).forEach(g => {
    const word = g.result === 'win' ? 'Win' : g.result === 'loss' ? 'Loss' : 'Draw';
    const cls = g.result === 'win' ? 'pos' : g.result === 'loss' ? 'neg' : '';
    const sign = g.change > 0 ? '+' : '';
    const date = new Date(g.t).toLocaleDateString();
    const tcTxt = g.tc ? cap(g.tc) + ' ' + g.tcLabel : 'No clock';
    html += '<div class="hitem">' +
      '<div class="left"><b class="' + cls + '">' + word + '</b><span>vs Bot ' + g.botElo + ' \u00b7 ' + tcTxt + ' \u00b7 ' + g.moves + ' moves \u00b7 ' + date + '</span></div>' +
      '<div class="right">' + sign + g.change + '<span>' + g.rating + '</span></div>' +
      '</div>';
  });
  body.innerHTML = html;
}

/* ===== ENGINE ===== */
let worker = null;
let listeners = [];
let searchChain = Promise.resolve();

function onLine(line) { listeners.slice().forEach(f => f(line)); }

function waitFor(prefix) {
  return new Promise(resolve => {
    const f = line => {
      if (line.startsWith(prefix)) {
        listeners = listeners.filter(x => x !== f);
        resolve(line);
      }
    };
    listeners.push(f);
  });
}

function send(cmd) { worker.postMessage(cmd); }

function setEngineText(t) { $('engineHome').textContent = t; }

async function initEngine() {
  setEngineText('Engine: starting\u2026');
  try {
    worker = new Worker('engine.js');
  } catch (e) {
    setEngineText('Engine failed to start: ' + e.message);
    return false;
  }
  worker.onerror = e => setEngineText('Engine error: ' + (e.message || 'could not load engine.js'));
  worker.onmessage = e => {
    const line = typeof e.data === 'string' ? e.data : '';
    if (line) onLine(line);
  };
  const timeout = ms => new Promise(res => setTimeout(() => res('timeout'), ms));

  const p1 = waitFor('uciok');
  send('uci');
  if ((await Promise.race([p1, timeout(20000)])) === 'timeout') {
    setEngineText('Engine did not respond (timeout).');
    return false;
  }
  send('setoption name MultiPV value 6');
  const p2 = waitFor('readyok');
  send('isready');
  if ((await Promise.race([p2, timeout(20000)])) === 'timeout') {
    setEngineText('Engine did not become ready (timeout).');
    return false;
  }
  setEngineText('Engine: Stockfish ready (offline)');
  return true;
}

async function doThink(fen, depth, movetime) {
  const infos = {};
  const collector = line => {
    if (!line.startsWith('info') || line.indexOf(' pv ') < 0) return;
    const m = /depth (\d+).*? multipv (\d+) score (cp|mate) (-?\d+).*? pv (\S+)/.exec(line);
    if (!m) return;
    const d = parseInt(m[1], 10);
    const k = m[2];
    let score = parseInt(m[4], 10);
    if (m[3] === 'mate') score = (score > 0 ? 1 : -1) * (10000 - Math.abs(score));
    if (!infos[k] || d >= infos[k].depth) infos[k] = { depth: d, score: score, move: m[5] };
  };
  listeners.push(collector);
  send('position fen ' + fen);
  const p = waitFor('bestmove');
  send('go depth ' + depth + ' movetime ' + Math.round(movetime));
  const bm = await p;
  listeners = listeners.filter(x => x !== collector);
  return { infos: infos, best: bm.split(' ')[1] };
}

function think(fen, depth, movetime) {
  const p = searchChain.then(() => doThink(fen, depth, movetime));
  searchChain = p.catch(() => {});
  return p;
}

const enginePromise = initEngine();

/* ===== BOT STRENGTH ===== */
function depthForElo(elo) {
  if (elo < 300) return 1;
  if (elo < 700) return 2;
  if (elo < 1100) return 3;
  if (elo < 1500) return 4;
  if (elo < 1900) return 6;
  return 9;
}
function randomChanceForElo(elo) { return elo < 600 ? (600 - elo) / 1500 : 0; }
function temperatureForElo(elo) { return Math.max(5, 600 * Math.exp(-elo / 500)); }

function randomLegalUci() {
  const ms = game.moves({ verbose: true });
  const m = ms[Math.floor(Math.random() * ms.length)];
  return m.from + m.to + (m.promotion || '');
}

function chooseMove(result, elo) {
  if (Math.random() < randomChanceForElo(elo)) return randomLegalUci();
  const cands = Object.values(result.infos);
  if (!cands.length) return result.best;
  const clamp = s => Math.max(-800, Math.min(800, s));
  const scores = cands.map(c => clamp(c.score));
  const top = Math.max.apply(null, scores);
  const T = temperatureForElo(elo);
  const weights = scores.map(s => Math.exp(-(top - s) / T));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= weights[i];
    if (r <= 0) return cands[i].move;
  }
  return cands[0].move;
}

function playUci(uci) {
  try {
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
  } catch (e) {
    const u = randomLegalUci();
    game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion:
