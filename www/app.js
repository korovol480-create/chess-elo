/* ================= SAVED DATA ================= */
const KEY = 'chessElo.v1';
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

/* ================= ELEMENTS ================= */
const $ = id => document.getElementById(id);
const boardEl = $('board');
const statusEl = $('status');
const movesEl = $('moves');
const GLYPH = { k: '\u265A\uFE0E', q: '\u265B\uFE0E', r: '\u265C\uFE0E', b: '\u265D\uFE0E', n: '\u265E\uFE0E', p: '\u265F\uFE0E' };
const FILES = 'abcdefgh';

$('engineHome').textContent = 'Script started. Loading chess library…';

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
let current = { rated: false, botElo: 800 };

/* ================= SCREENS ================= */
function show(name) {
  $('home').classList.toggle('hidden', name !== 'home');
  $('gameScreen').classList.toggle('hidden', name !== 'game');
}

function renderHome() {
  $('homeRating').textContent = data.rating;
  $('homePeak').textContent = data.peak;
  $('homeW').textContent = data.wins;
  $('homeD').textContent = data.draws;
  $('homeL').textContent = data.losses;
  $('ratedSub').textContent = 'vs Bot ' + botForRating(data.rating);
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

/* ================= ENGINE ================= */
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
  setEngineText('Engine: starting…');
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

async function doThink(fen, depth) {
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
  send('go depth ' + depth);
  const bm = await p;
  listeners = listeners.filter(x => x !== collector);
  return { infos: infos, best: bm.split(' ')[1] };
}

// Searches run one at a time so an old search never mixes with a new one
function think(fen, depth) {
  const p = searchChain.then(() => doThink(fen, depth));
  searchChain = p.catch(() => {});
  return p;
}

const enginePromise = initEngine();

/* ================= BOT STRENGTH ================= */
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
    game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });
  }
}

async function botTurn() {
  const myId = gameId;
  busy = true;
  render();
  const ok = await enginePromise;
  if (myId !== gameId) return;
  if (!ok) { busy = false; render(); return; }

  const elo = current.botElo;
  const started = Date.now();
  const result = await think(game.fen(), depthForElo(elo));
  if (myId !== gameId) return;
  const uci = chooseMove(result, elo);

  const wait = 400 - (Date.now() - started);
  if (wait > 0) await new Promise(res => setTimeout(res, wait));
  if (myId !== gameId) return;

  playUci(uci);
  busy = false;
  render();
  if (game.isGameOver()) endFromBoard();
}

/* ================= GAME FLOW ================= */
function startGame(rated, botElo) {
  gameId++;
  game.reset();
  selected = null;
  legal = [];
  busy = false;
  gameOver = false;
  current = { rated: rated, botElo: botElo };
  searchChain = searchChain.then(async () => {
    if (await enginePromise) send('ucinewgame');
  }).catch(() => {});
  $('botName').textContent = 'Bot ' + botElo + (rated ? '  ·  Rated' : '  ·  Practice');
  $('undo').classList.toggle('hidden', rated);
  show('game');
  render();
}

function endFromBoard() {
  if (game.isCheckmate()) {
    finishGame(game.turn() === PLAYER ? 'loss' : 'win', 'Checkmate');
  } else if (game.isStalemate()) {
    finishGame('draw', 'Stalemate');
  } else if (game.isThreefoldRepetition()) {
    finishGame('draw', 'Threefold repetition');
  } else if (game.isInsufficientMaterial()) {
    finishGame('draw', 'Not enough material');
  } else {
    finishGame('draw', 'Draw (50-move rule)');
  }
}

function ratingChange(outcome) {
  if (outcome === 'win') return 8 + Math.floor(Math.random() * 3);
  if (outcome === 'loss') return -(8 + Math.floor(Math.random() * 3));
  if (current.botElo > data.rating + 50) return 1;
  if (current.botElo < data.rating - 50) return -1;
  return 0;
}

function finishGame(outcome, reason) {
  if (gameOver) return;
  gameOver = true;
  busy = false;
  gameId++;

  const before = data.rating;
  let change = 0;
  if (current.rated) {
    data.rating = Math.max(100, before + ratingChange(outcome));
    change = data.rating - before;
    if (data.rating > data.peak) data.peak = data.rating;
    if (outcome === 'win') data.wins++;
    else if (outcome === 'loss') data.losses++;
    else data.draws++;
    data.history.push({
      t: Date.now(),
      result: outcome,
      botElo: current.botElo,
      change: change,
      rating: data.rating,
      moves: game.history().length
    });
    if (data.history.length > 500) data.history.shift();
    saveData();
  }
  render();

  const title = outcome === 'win' ? 'You won!' : outcome === 'loss' ? 'You lost' : 'Draw';
  let html = '<h2>' + title + '</h2><p>' + reason + '</p>';
  if (current.rated) {
    const cls = change > 0 ? 'pos' : change < 0 ? 'neg' : '';
    html += '<div class="delta">Rating: ' + before + ' → ' + data.rating +
            ' <span class="' + cls + '">(' + (change > 0 ? '+' : '') + change + ')</span></div>';
  } else {
    html += '<p>Practice game – rating unchanged.</p>';
  }
  const again = current.rated
    ? { label: 'Play again', fn: () => { renderHome(); startGame(true, botForRating(data.rating)); } }
    : { label: 'Play again', fn: () => startGame(false, current.botElo) };
  showModal(html, [
    again,
    { label: 'Home', cls: 'grey', fn: () => { renderHome(); show('home'); } }
  ]);
}

/* ================= BOARD ================= */
function findKing(color) {
  const rows = game.board();
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) {
      const p = rows[r][c];
      if (p && p.type === 'k' && p.color === color) return p.square;
    }
  return null;
}

function render() {
  boardEl.innerHTML = '';
  const rows = game.board();
  const hist = game.history({ verbose: true });
  const last = hist.length ? hist[hist.length - 1] : null;
  const kingInCheck = game.inCheck() ? findKing(game.turn()) : null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sqName = FILES[c] + (8 - r);
      const piece = rows[r][c];
      const el = document.createElement('div');
      el.className = 'sq ' + ((r + c) % 2 === 0 ? 'light' : 'dark');

      if (last && (sqName === last.from || sqName === last.to)) el.classList.add('last');
      if (sqName === kingInCheck) el.classList.add('check');
      if (sqName === selected) el.classList.add('sel');

      const target = legal.find(m => m.to === sqName);
      if (target) {
        el.classList.add('dot');
        if (piece || target.flags.includes('e')) el.classList.add('cap');
      }
      if (piece) {
        const span = document.createElement('span');
        span.className = piece.color;
        span.textContent = GLYPH[piece.type];
        el.appendChild(span);
      }
      el.addEventListener('click', () => onTap(sqName));
      boardEl.appendChild(el);
    }
  }
  updateStatus();
  updateMoves();
}

function onTap(sq) {
  if (busy || gameOver || game.turn() !== PLAYER) return;

  if (selected) {
    const move = legal.find(m => m.to === sq);
    if (move) {
      game.move({ from: selected, to: sq, promotion: 'q' });
      selected = null;
      legal = [];
      render();
      if (game.isGameOver()) endFromBoard();
      else botTurn();
      return;
    }
  }
  const piece = game.get(sq);
  if (piece && piece.color === game.turn()) {
    selected = sq;
    legal = game.moves({ square: sq, verbose: true });
  } else {
    selected = null;
    legal = [];
  }
  render();
}

function updateStatus() {
  if (gameOver) {
    statusEl.textContent = 'Game over';
  } else if (busy) {
    statusEl.textContent = 'Bot is thinking…';
  } else {
    statusEl.textContent = 'Your move (White)' + (game.inCheck() ? ' – check!' : '');
  }
}

function updateMoves() {
  const h = game.history();
  let out = '';
  for (let i = 0; i < h.length; i += 2) {
    out += (i / 2 + 1) + '. ' + h[i] + ' ' + (h[i + 1] || '') + '  ';
  }
  movesEl.textContent = out;
}

/* ================= BUTTONS ================= */
$('playRated').addEventListener('click', () => startGame(true, botForRating(data.rating)));
$('playPractice').addEventListener('click', () => startGame(false, parseInt($('practiceElo').value, 10)));

$('undo').addEventListener('click', () => {
  if (busy || gameOver) return;
  game.undo();
  if (game.turn() !== PLAYER && game.history().length > 0) game.undo();
  selected = null;
  legal = [];
  render();
});

$('resign').addEventListener('click', () => {
  if (gameOver) return;
  showModal('<h2>Resign?</h2><p>' + (current.rated ? 'This counts as a loss.' : 'Practice game – no rating change.') + '</p>', [
    { label: 'Yes, resign', cls: 'red', fn: () => finishGame('loss', 'You resigned') },
    { label: 'Keep playing', cls: 'grey' }
  ]);
});

$('menu').addEventListener('click', () => {
  if (gameOver) { renderHome(); show('home'); return; }
  if (current.rated) {
    showModal('<h2>Leave game?</h2><p>Leaving a rated game counts as a resignation.</p>', [
      { label: 'Resign and leave', cls: 'red', fn: () => { finishGame('loss', 'You resigned'); } },
      { label: 'Keep playing', cls: 'grey' }
    ]);
  } else {
    gameId++;
    gameOver = true;
    busy = false;
    renderHome();
    show('home');
  }
});

renderHome();
show('home');
