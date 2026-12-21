/* PART 2 OF 2 */

function botThinkTime() {
  const tc = current.tc;
  if (tc && !tc.daily) {
    const left = remaining('b');
    return Math.max(80, Math.min(3000, left / 30 + tc.inc * 0.7));
  }
  return 3000;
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
  const result = await think(game.fen(), depthForElo(elo), botThinkTime());
  if (myId !== gameId) return;
  const uci = chooseMove(result, elo);

  const minDelay = (current.tc && current.tc.cat === 'bullet') ? 150 : 400;
  const wait = minDelay - (Date.now() - started);
  if (wait > 0) await new Promise(res => setTimeout(res, wait));
  if (myId !== gameId) return;

  playUci(uci);
  afterMove('b');
  busy = false;
  render();
  if (game.isGameOver()) endFromBoard();
}

/* ===== DRAW OFFER ===== */
async function offerDraw() {
  if (busy || gameOver || game.turn() !== PLAYER) return;
  if (game.history().length < 20) {
    showModal('<h2>Draw declined</h2><p>The bot wants to play on. Try again after move 10.</p>', [{ label: 'OK' }]);
    return;
  }
  const myId = gameId;
  busy = true;
  render();
  const ok = await enginePromise;
  if (myId !== gameId) return;
  if (!ok) { busy = false; render(); return; }
  const result = await think(game.fen(), 8, 800);
  if (myId !== gameId) return;
  busy = false;
  render();
  const first = result.infos['1'];
  const botScore = first ? -first.score : 0;
  const accept = botScore <= 30 || (current.botElo < 600 && Math.random() < 0.4);
  if (accept) {
    finishGame('draw', 'Draw agreed');
  } else {
    showModal('<h2>Draw declined</h2><p>The bot thinks it is doing fine. Play on!</p>', [{ label: 'OK' }]);
  }
}

/* ===== CLOCKS ===== */
function remaining(color) {
  let ms = clock[color];
  if (clock.running && !gameOver && game.turn() === color) ms -= Date.now() - clock.turnStart;
  return Math.max(0, ms);
}

function afterMove(mover) {
  const tc = current.tc;
  if (!tc) return;
  if (tc.daily) {
    if (mover === 'b') dailyDeadline = Date.now() + tc.perMove;
    saveDaily();
    return;
  }
  const now = Date.now();
  const plies = game.history().length;
  if (clock.running) clock[mover] = clock[mover] - (now - clock.turnStart) + tc.inc;
  clock.turnStart = now;
  clock.running = plies >= 2;
}

function updateClocks() {
  const tc = current.tc;
  if (!tc) return;
  const top = $('clockTop');
  const bottom = $('clockBottom');
  if (tc.daily) {
    if (gameOver) bottom.textContent = '\u2014';
    else if (game.turn() === PLAYER) bottom.textContent = fmtDaily(dailyDeadline - Date.now()) + ' left';
    else bottom.textContent = 'Bot to move';
    bottom.classList.remove('active', 'low');
    return;
  }
  const rw = remaining('w');
  const rb = remaining('b');
  top.textContent = fmtClock(rb);
  bottom.textContent = fmtClock(rw);
  const live = clock.running && !gameOver;
  top.classList.toggle('active', live && game.turn() === 'b');
  bottom.classList.toggle('active', live && game.turn() === 'w');
  top.classList.toggle('low', rb < 10000);
  bottom.classList.toggle('low', rw < 10000);
}

setInterval(function () {
  if (gameOver || !current.tc) return;
  const tc = current.tc;
  if (tc.daily) {
    if (game.turn() === PLAYER && Date.now() > dailyDeadline) {
      finishGame('loss', 'You ran out of time');
      return;
    }
  } else if (clock.running) {
    if (remaining('w') <= 0) { clock.w = 0; finishGame('loss', 'You ran out of time'); return; }
    if (remaining('b') <= 0) { clock.b = 0; finishGame('win', 'Bot ran out of time'); return; }
  }
  updateClocks();
}, 100);

/* ===== GAME FLOW ===== */
function setupGameUi() {
  const tc = current.tc;
  const label = tc ? tc.catName + ' ' + tc.label : 'No clock';
  $('botName').textContent = (current.rated ? 'Rated' : 'Practice') + '  \u00b7  ' + label;
  $('nameTop').textContent = 'Bot ' + current.botElo;
  $('nameBottom').textContent = 'You' + (current.rated ? ' (' + data.rating + ')' : '');
  $('undo').classList.toggle('hidden', current.rated);
  $('clockTop').classList.toggle('hidden', !tc || tc.daily);
  $('clockBottom').classList.toggle('hidden', !tc);
  $('clockTop').classList.remove('active', 'low');
  $('clockBottom').classList.remove('active', 'low');
}

function startGame(rated, botElo, tc) {
  gameId++;
  game.reset();
  selected = null;
  legal = [];
  busy = false;
  gameOver = false;
  lastAnimLen = 0;
  current = { rated: rated, botElo: botElo, tc: tc || null };
  clock = { w: 0, b: 0, turnStart: Date.now(), running: false };
  if (tc && !tc.daily) { clock.w = tc.base; clock.b = tc.base; }
  if (tc && tc.daily) dailyDeadline = Date.now() + tc.perMove;
  searchChain = searchChain.then(async () => {
    if (await enginePromise) send('ucinewgame');
  }).catch(() => {});
  setupGameUi();
  if (tc && tc.daily) saveDaily();
  show('game');
  render();
}

function resumeDaily() {
  const d = loadDaily();
  if (!d) return;
  gameId++;
  game.reset();
  if (d.pgn) game.loadPgn(d.pgn);
  selected = null;
  legal = [];
  busy = false;
  gameOver = false;
  lastAnimLen = game.history().length;
  current = { rated: d.rated, botElo: d.botElo, tc: d.tc };
  dailyDeadline = d.deadline;
  setupGameUi();
  show('game');
  render();
  if (game.isGameOver()) { endFromBoard(); return; }
  if (game.turn() !== PLAYER) botTurn();
  else if (Date.now() > dailyDeadline) finishGame('loss', 'You ran out of time');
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
  if (current.tc && current.tc.daily) clearDaily();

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
      moves: game.history().length,
      tc: current.tc ? current.tc.cat : null,
      tcLabel: current.tc ? current.tc.label : null
    });
    if (data.history.length > 500) data.history.shift();
    saveData();
  }
  render();

  const title = outcome === 'win' ? 'You won!' : outcome === 'loss' ? 'You lost' : 'Draw';
  let html = '<h2>' + title + '</h2><p>' + reason + '</p>';
  if (current.rated) {
    const cls = change > 0 ? 'pos' : change < 0 ? 'neg' : '';
    html += '<div class="delta">Rating: ' + before + ' \u2192 ' + data.rating +
            ' <span class="' + cls + '">(' + (change > 0 ? '+' : '') + change + ')</span></div>';
  } else {
    html += '<p>Practice game \u2013 rating unchanged.</p>';
  }
  const wasRated = current.rated;
  const botElo = current.botElo;
  const tcCopy = current.tc;
  const again = { label: 'Play again', fn: () => {
    renderHome();
    startGame(wasRated, wasRated ? botForRating(data.rating) : botElo, tcCopy);
  } };
  showModal(html, [
    again,
    { label: 'Game modes', cls: 'grey', fn: () => { renderModes(); show('modes'); } },
    { label: 'Home', cls: 'grey', fn: () => { renderHome(); show('home'); } }
  ]);
}

/* ===== BOARD ===== */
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
  const animate = hist.length !== lastAnimLen;
  lastAnimLen = hist.length;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sqName = FILES[c] + (8 - r);
      const piece = rows[r][c];
      const el = document.createElement('div');
      el.className = 'sq ' + ((r + c) % 2 === 0 ? 'light' : 'dark');

      if (last && (sqName === last.from || sqName === last.to)) el.classList.add('last');
      if (sqName === selected) el.classList.add('sel');
      if (sqName === kingInCheck) el.classList.add('check');

      const target = legal.find(m => m.to === sqName);
      if (target && settings.dots) {
        el.classList.add('dot');
        if (piece || target.flags.includes('e')) el.classList.add('cap');
      }
      if (piece) {
        const span = document.createElement('span');
        span.className = piece.color;
        if (animate && last && sqName === last.to) span.classList.add('pop');
        span.textContent = GLYPH[piece.type];
        el.appendChild(span);
      }
      el.addEventListener('click', () => onTap(sqName));
      boardEl.appendChild(el);
    }
  }
  updateStatus();
  updateMoves();
  updateClocks();
}

function makeMove(from, to, promo) {
  game.move({ from: from, to: to, promotion: promo });
  afterMove('w');
  selected = null;
  legal = [];
  render();
  if (game.isGameOver()) endFromBoard();
  else botTurn();
}

function askPromotion(from, to) {
  const opts = [
    ['q', '\u265B\uFE0E Queen'],
    ['r', '\u265C\uFE0E Rook'],
    ['b', '\u265D\uFE0E Bishop'],
    ['n', '\u265E\uFE0E Knight']
  ];
  const btns = opts.map(o => ({ label: o[1], fn: () => makeMove(from, to, o[0]) }));
  btns.push({ label: 'Cancel', cls: 'grey' });
  showModal('<h2>Promote pawn</h2><p>Choose a piece</p>', btns);
}

function onTap(sq) {
  if (busy || gameOver || game.turn() !== PLAYER) return;

  if (selected) {
    const move = legal.find(m => m.to === sq);
    if (move) {
      const isPromo = move.flags.indexOf('p') >= 0;
      if (isPromo && !settings.autoQueen) {
        askPromotion(selected, sq);
      } else {
        makeMove(selected, sq, 'q');
      }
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
    statusEl.textContent = 'Bot is thinking\u2026';
  } else {
    statusEl.textContent = 'Your move (White)' + (game.inCheck() ? ' \u2013 check!' : '');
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

/* ===== BUTTONS ===== */
$('openModes').addEventListener('click', () => { renderModes(); show('modes'); });
$('oppSelect').addEventListener('change', renderModes);
$('resumeDaily').addEventListener('click', resumeDaily);
$('openStats').addEventListener('click', () => { renderStats(); show('stats'); });
$('openHistory').addEventListener('click', () => { renderHistory(); show('history'); });
$('openSettings').addEventListener('click', () => { syncSettingsUi(); show('settings'); });
document.querySelectorAll('.backBtn').forEach(b => {
  b.addEventListener('click', () => { renderHome(); show('home'); });
});

$('drawBtn').addEventListener('click', offerDraw);

$('undo').addEventListener('click', () => {
  if (busy || gameOver) return;
  game.undo();
  if (game.turn() !== PLAYER && game.history().length > 0) game.undo();
  selected = null;
  legal = [];
  if (current.tc && !current.tc.daily) {
    clock.turnStart = Date.now();
    clock.running = game.history().length >= 2;
  }
  if (current.tc && current.tc.daily) saveDaily();
  render();
});

$('resign').addEventListener('click', () => {
  if (gameOver) return;
  showModal('<h2>Resign?</h2><p>' + (current.rated ? 'This counts as a loss.' : 'Practice game \u2013 no rating change.') + '</p>', [
    { label: 'Yes, resign', cls: 'red', fn: () => finishGame('loss', 'You resigned') },
    { label: 'Keep playing', cls: 'grey' }
  ]);
});

$('menu').addEventListener('click', () => {
  if (gameOver) { renderHome(); show('home'); return; }
  if (current.tc && current.tc.daily) {
    saveDaily();
    gameId++;
    busy = false;
    gameOver = true;
    renderHome();
    show('home');
    return;
  }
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

// END OF PART 2
