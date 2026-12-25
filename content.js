(() => {
  'use strict';
  if (window.__chessAnalyzerLoaded) return;
  window.__chessAnalyzerLoaded = true;

  const api = typeof browser !== 'undefined' ? browser : chrome;

  const DEFAULTS = {
    enabled: true,
    arrows: true,
    hosts: ['localhost'],
    depth: 12,
    multipv: 3,
    boardSel: 'wc-chess-board, chess-board, .board',
    highlightSel: '.highlight'
  };

  const CLASSES = {
    brilliant:  { name: 'Brilliant', sym: '!!', color: '#1baca6' },
    great:      { name: 'Great',     sym: '!',  color: '#5c8bb0' },
    best:       { name: 'Best',      sym: '★',  color: '#7fa650' },
    excellent:  { name: 'Excellent', sym: '✓',  color: '#96bc4b' },
    good:       { name: 'Good',      sym: '•',  color: '#a3a98f' },
    inaccuracy: { name: 'Inaccuracy', sym: '?!', color: '#f7c631' },
    mistake:    { name: 'Mistake',   sym: '?',  color: '#e58f2a' },
    blunder:    { name: 'Blunder',   sym: '??', color: '#ca3431' }
  };
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const START_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

  let cfg = null;
  let running = false;
  let boardEl = null;
  let observer = null;
  let pollTimer = null;
  let debounceTimer = null;
  let ui = null;
  let badgeEl = null;
  let overlayEl = null;
  let arrowPlayed = null;   // { from, to, color }
  let arrowSugg = [];       // [{ from, to, color, first }]

  let last = null;         // { pieces, fen, stm }
  let token = 0;
  let stats = newStats();
  let lastLabel = { w: null, b: null };
  const results = new Map(); // fen -> { mover, cls, text, loss, to }

  function newStats() {
    const s = { w: {}, b: {} };
    for (const c of Object.keys(CLASSES)) { s.w[c] = 0; s.b[c] = 0; }
    return s;
  }

  // ---------- config ----------
  function hostMatches(list) {
    const host = location.host.toLowerCase();
    const hostname = location.hostname.toLowerCase();
    return list.some((raw) => {
      const p = String(raw).trim().toLowerCase();
      if (!p) return false;
      if (p.startsWith('*.')) {
        const base = p.slice(2);
        return hostname === base || hostname.endsWith('.' + base);
      }
      return p === host || p === hostname;
    });
  }

  async function loadConfig() {
    const stored = await api.storage.local.get(Object.keys(DEFAULTS));
    return Object.assign({}, DEFAULTS, stored);
  }

  async function refresh() {
    cfg = await loadConfig();
    const shouldRun = cfg.enabled && hostMatches(cfg.hosts || []);
    if (shouldRun && !running) start();
    else if (!shouldRun && running) stop();
    else if (running) { analyzeCurrent(true); }
  }

  api.storage.onChanged.addListener(() => { refresh(); });

  // ---------- start / stop ----------
  function start() {
    running = true;
    buildUI();
    setStatus('Looking for the board…');
    pollTimer = setInterval(findBoard, 1000);
    findBoard();
  }

  function stop() {
    running = false;
    clearInterval(pollTimer);
    clearTimeout(debounceTimer);
    if (observer) observer.disconnect();
    observer = null;
    boardEl = null;
    last = null;
    removeBadge();
    if (overlayEl) { overlayEl.remove(); overlayEl = null; }
    arrowPlayed = null; arrowSugg = [];
    if (ui) ui.host.remove();
    ui = null;
  }

  function findBoard() {
    if (!running) return;
    let el = null;
    try { el = document.querySelector(cfg.boardSel); } catch (e) { setStatus('Invalid board selector'); return; }
    if (el === boardEl) return;
    if (observer) observer.disconnect();
    boardEl = el;
    last = null;
    if (!boardEl) { setStatus('Board not found (check the selector)'); return; }
    observer = new MutationObserver(scheduleRead);
    observer.observe(boardEl, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    setStatus('Board found');
    scheduleRead();
  }

  function scheduleRead() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(onBoardChange, 250);
  }

  // ---------- reading the board ----------
  function sqName(fileNum, rank) { return 'abcdefgh'[fileNum - 1] + rank; }

  function readPieces() {
    if (!boardEl) return null;
    const pieces = {};
    boardEl.querySelectorAll('.piece').forEach((p) => {
      let t = null, sq = null;
      p.classList.forEach((c) => {
        if (/^[wb][pnbrqk]$/.test(c)) t = c;
        const m = /^square-([1-8])([1-8])$/.exec(c);
        if (m) sq = sqName(+m[1], m[2]);
      });
      if (t && sq) pieces[sq] = t;
    });
    const vals = Object.values(pieces);
    if (!vals.includes('wk') || !vals.includes('bk')) return null;
    return pieces;
  }

  function stmFromHighlights(pieces) {
    let color = null;
    try {
      boardEl.querySelectorAll(cfg.highlightSel).forEach((h) => {
        h.classList.forEach((c) => {
          const m = /^square-([1-8])([1-8])$/.exec(c);
          if (m) {
            const p = pieces[sqName(+m[1], m[2])];
            if (p) color = p[0];
          }
        });
      });
    } catch (e) { /* ignore */ }
    if (!color) return 'w';
    return color === 'w' ? 'b' : 'w';
  }

  function boardPart(pieces) {
    const rows = [];
    for (let r = 8; r >= 1; r--) {
      let row = '', empty = 0;
      for (let f = 1; f <= 8; f++) {
        const p = pieces[sqName(f, r)];
        if (!p) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += p[0] === 'w' ? p[1].toUpperCase() : p[1];
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join('/');
  }

  function makeFen(pieces, stm) {
    let castle = '';
    if (pieces.e1 === 'wk' && pieces.h1 === 'wr') castle += 'K';
    if (pieces.e1 === 'wk' && pieces.a1 === 'wr') castle += 'Q';
    if (pieces.e8 === 'bk' && pieces.h8 === 'br') castle += 'k';
    if (pieces.e8 === 'bk' && pieces.a8 === 'br') castle += 'q';
    return boardPart(pieces) + ' ' + stm + ' ' + (castle || '-') + ' - 0 1';
  }

  function deriveMove(prev, next) {
    const added = { w: [], b: [] };
    const removedEmpty = { w: [], b: [] };
    const squares = new Set([...Object.keys(prev), ...Object.keys(next)]);
    squares.forEach((sq) => {
      const a = prev[sq], b = next[sq];
      if (a === b) return;
      if (b) added[b[0]].push(sq);
      if (a && !b) removedEmpty[a[0]].push(sq);
    });
    let mover = null;
    if (added.w.length && !added.b.length) mover = 'w';
    else if (added.b.length && !added.w.length) mover = 'b';
    if (!mover) return null;
    const adds = added[mover], froms = removedEmpty[mover];
    if (adds.length === 1 && froms.length === 1) {
      return { mover, from: froms[0], to: adds[0] };
    }
    if (adds.length === 2 && froms.length === 2) { // castling
      const kFrom = froms.find((s) => prev[s][1] === 'k');
      const kTo = adds.find((s) => next[s][1] === 'k');
      if (kFrom && kTo) return { mover, from: kFrom, to: kTo };
    }
    return null;
  }

  // ---------- engine ----------
  function wp(cp) { return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); }

  function engine(fen) {
    return api.runtime.sendMessage({ type: 'analyze', fen, depth: +cfg.depth || 12, multipv: +cfg.multipv || 3 });
  }

  function uciLabel(uci, pieces) {
    const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4];
    const p = pieces[from];
    if (!p) return uci;
    const t = p[1];
    if (t === 'k' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) return to[0] === 'g' ? 'O-O' : 'O-O-O';
    const cap = !!pieces[to] || (t === 'p' && from[0] !== to[0]);
    let s;
    if (t === 'p') s = cap ? from[0] + 'x' + to : to;
    else s = t.toUpperCase() + (cap ? 'x' : '') + to;
    if (promo) s += '=' + promo.toUpperCase();
    return s;
  }

  function evalText(cp, mate, stm) {
    const w = stm === 'w' ? 1 : -1;
    if (mate !== null && mate !== undefined) {
      if (mate === 0) return '#';
      return (mate * w > 0 ? '+M' : '-M') + Math.abs(mate);
    }
    const v = (cp * w) / 100;
    return (v > 0 ? '+' : '') + v.toFixed(1);
  }

  // ---------- handling position changes ----------
  async function onBoardChange() {
    if (!running) return;
    const pieces = readPieces();
    if (!pieces) return;

    const prev = last;
    let move = null;
    if (prev && boardPart(prev.pieces) !== boardPart(pieces)) move = deriveMove(prev.pieces, pieces);

    let stm;
    if (move) stm = move.mover === 'w' ? 'b' : 'w';
    else stm = stmFromHighlights(pieces);

    const fen = makeFen(pieces, stm);
    if (prev && prev.fen === fen) return;

    if (boardPart(pieces) === START_BOARD) {
      stats = newStats();
      lastLabel = { w: null, b: null };
      results.clear();
    }

    const snap = { pieces, fen, stm };
    last = snap;
    const myToken = ++token;

    removeBadge();
    arrowPlayed = null; arrowSugg = [];
    drawArrows();
    renderSides();

    // classify the move (runs in parallel with the position analysis)
    if (move && prev) {
      const known = results.get(fen);
      if (known) showResult(known);
      else classifyMove(prev, snap, move).catch(() => {});
    }

    setStatus('Thinking…');
    try {
      const lines = await engine(fen);
      if (myToken !== token) return;
      renderSuggestions(lines, snap);
      setStatus('Done · depth ' + (lines[0] ? lines[0].depth : '?'));
    } catch (e) {
      if (myToken !== token) return;
      setStatus('Engine error: ' + (e && e.message ? e.message : e));
    }
  }

  function analyzeCurrent() {
    if (last) { last = null; token++; scheduleRead(); }
  }

  async function classifyMove(prev, snap, move) {
    const prevFen = makeFen(prev.pieces, move.mover);
    const [before, after] = await Promise.all([engine(prevFen), engine(snap.fen)]);
    if (!before.length) return;

    const wpBest = wp(before[0].cp);
    const wpAfter = after.length ? 100 - wp(after[0].cp) : 50;
    const playedFT = move.from + move.to;
    const bestUci = before[0].pv[0] || '';
    const isBest = bestUci.slice(0, 4) === playedFT;
    const loss = isBest ? 0 : Math.max(0, wpBest - wpAfter);

    // piece sacrifice check
    const movedPiece = prev.pieces[move.from];
    const cap = prev.pieces[move.to] ? VAL[prev.pieces[move.to][1]] : 0;
    let netLoss = 0, targetVal = 0;
    if (after.length && after[0].pv.length) {
      const reply = after[0].pv[0];
      const target = snap.pieces[reply.slice(2, 4)];
      targetVal = target && target[0] === move.mover ? VAL[target[1]] : 0;
      let recaptured = 0;
      const re = after[0].pv[1];
      if (re && re.slice(2, 4) === reply.slice(2, 4)) {
        const replier = snap.pieces[reply.slice(0, 2)];
        recaptured = replier ? VAL[replier[1]] : 0;
      }
      netLoss = targetVal - cap - recaptured;
    }

    let cls;
    if (loss <= 2 && netLoss >= 2 && targetVal >= 3 && wpAfter >= 45 && wpBest <= 92 && movedPiece) {
      cls = 'brilliant';
    } else if ((isBest || loss <= 1) && before.length > 1 && wpBest - wp(before[1].cp) >= 15 && wpBest < 97) {
      cls = 'great';
    } else if (isBest) cls = 'best';
    else if (loss <= 2) cls = 'excellent';
    else if (loss <= 5) cls = 'good';
    else if (loss <= 10) cls = 'inaccuracy';
    else if (loss <= 20) cls = 'mistake';
    else cls = 'blunder';

    const res = {
      mover: move.mover, cls, loss,
      text: uciLabel(playedFT, prev.pieces),
      from: move.from,
      to: move.to
    };
    results.set(snap.fen, res);
    stats[move.mover][cls]++;
    lastLabel[move.mover] = res;
    if (last && last.fen === snap.fen) showResult(res);
    else renderSides();
  }

  function showResult(res) {
    lastLabel[res.mover] = res;
    renderSides();
    showBadge(res.cls, res.to);
    arrowPlayed = { from: res.from, to: res.to, color: CLASSES[res.cls].color };
    drawArrows();
  }

  // ---------- arrows ----------
  function sqCenter(sq) {
    const f = 'abcdefgh'.indexOf(sq[0]);
    const r = +sq[1] - 1;
    const flipped = boardEl.classList.contains('flipped');
    return { x: ((flipped ? 7 - f : f) + 0.5) * 100, y: ((flipped ? r : 7 - r) + 0.5) * 100 };
  }

  function arrowSvg(from, to, color, width, opacity) {
    const a = sqCenter(from), b = sqCenter(to);
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (!len) return '';
    const ux = dx / len, uy = dy / len;
    const head = 36, half = width * 1.35;
    const sx = a.x + ux * 14, sy = a.y + uy * 14;           // start a bit away from the square's center
    const ex = b.x - ux * head, ey = b.y - uy * head;       // where the arrow shaft ends
    const px = -uy, py = ux;
    const pts = [
      [b.x, b.y],
      [ex + px * half, ey + py * half],
      [ex - px * half, ey - py * half]
    ].map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    return '<g opacity="' + opacity + '">' +
      '<line x1="' + sx.toFixed(1) + '" y1="' + sy.toFixed(1) + '" x2="' + ex.toFixed(1) + '" y2="' + ey.toFixed(1) +
      '" stroke="' + color + '" stroke-width="' + width + '" stroke-linecap="round"/>' +
      '<polygon points="' + pts + '" fill="' + color + '"/></g>';
  }

  function ensureOverlay() {
    if (overlayEl && overlayEl.parentElement === boardEl) return overlayEl;
    if (overlayEl) overlayEl.remove();
    if (getComputedStyle(boardEl).position === 'static') boardEl.style.position = 'relative';
    overlayEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    overlayEl.setAttribute('viewBox', '0 0 800 800');
    overlayEl.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:99990;';
    boardEl.appendChild(overlayEl);
    return overlayEl;
  }

  function drawArrows() {
    if (!boardEl) return;
    if (!cfg.arrows) { if (overlayEl) overlayEl.innerHTML = ''; return; }
    const svg = ensureOverlay();
    let html = '';
    // weaker lines first so the best one is drawn on top
    for (let i = arrowSugg.length - 1; i >= 0; i--) {
      const s = arrowSugg[i];
      html += arrowSvg(s.from, s.to, s.color, s.first ? 16 : 11, s.first ? 0.85 : 0.6);
    }
    if (arrowPlayed) html += arrowSvg(arrowPlayed.from, arrowPlayed.to, arrowPlayed.color, 20, 0.6);
    svg.innerHTML = html;
  }

  function suggColor(diff) {
    if (diff <= 2) return '#7fa650';   // green: best or nearly best
    if (diff <= 8) return '#f7c631';   // yellow: fine
    if (diff <= 20) return '#e58f2a';  // orange: weaker
    return '#ca3431';                  // red: bad
  }

  // ---------- badge on the board ----------
  function removeBadge() { if (badgeEl) { badgeEl.remove(); badgeEl = null; } }

  function showBadge(cls, sq) {
    removeBadge();
    if (!boardEl) return;
    if (getComputedStyle(boardEl).position === 'static') boardEl.style.position = 'relative';
    const rect = boardEl.getBoundingClientRect();
    const size = rect.width / 8;
    const f = 'abcdefgh'.indexOf(sq[0]);
    const r = +sq[1] - 1;
    const flipped = boardEl.classList.contains('flipped');
    const x = (flipped ? 7 - f : f) * size;
    const y = (flipped ? r : 7 - r) * size;
    const d = Math.max(18, size * 0.42);
    const c = CLASSES[cls];
    badgeEl = document.createElement('div');
    badgeEl.textContent = c.sym;
    badgeEl.style.cssText =
      'position:absolute;z-index:99999;pointer-events:none;border-radius:50%;' +
      'display:flex;align-items:center;justify-content:center;color:#fff;font:700 ' + (d * 0.5) + 'px/1 sans-serif;' +
      'box-shadow:0 1px 4px rgba(0,0,0,.5);width:' + d + 'px;height:' + d + 'px;background:' + c.color + ';' +
      'left:' + (x + size - d * 0.75) + 'px;top:' + (y - d * 0.25) + 'px;';
    boardEl.appendChild(badgeEl);
  }

  // ---------- side panel ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function buildUI() {
    const host = document.createElement('div');
    host.id = 'chess-analyzer-host';
    host.style.cssText = 'all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .p{font:13px/1.35 system-ui,sans-serif;width:300px;background:#262421;color:#eee;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.5);overflow:hidden}
        .h{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#1c1b19;cursor:pointer;user-select:none}
        .h b{flex:1}
        .ev{background:#fff;color:#000;border-radius:4px;padding:1px 6px;font-weight:700;font-size:12px}
        .b{padding:8px 10px}
        .st{font-size:11px;color:#9a9a96;margin-bottom:6px}
        .cols{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px}
        .col{background:#1c1b19;border-radius:8px;padding:6px 8px}
        .col.act{outline:1px solid #7fa650}
        .nm{font-weight:700;margin-bottom:4px}
        .lab{min-height:20px;margin-bottom:4px;font-weight:600}
        .chip{display:inline-flex;align-items:center;gap:3px;font-size:11px;margin:1px 3px 1px 0;opacity:.35}
        .chip.on{opacity:1}
        .dot{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;color:#fff;font-size:9px;font-weight:700}
        .t{font-size:11px;color:#9a9a96;margin:4px 0}
        .mv{display:grid;grid-template-columns:54px 1fr 48px;align-items:center;gap:6px;margin:3px 0}
        .bar{height:8px;background:#444;border-radius:4px;overflow:hidden}
        .bar i{display:block;height:100%;background:#7fa650}
        .pc{text-align:right;font-variant-numeric:tabular-nums}
        .hid .b{display:none}
      </style>
      <div class="p" id="p">
        <div class="h" id="h"><b>♞ Chess Analyzer</b><span class="ev" id="ev">0.0</span><span id="tg">▾</span></div>
        <div class="b">
          <div class="st" id="st"></div>
          <div class="cols"><div class="col" id="cw"></div><div class="col" id="cb"></div></div>
          <div class="t" id="sh">Best moves</div>
          <div id="sg"></div>
          <div class="t">Arrows: green = best move, yellow = fine, orange/red = weak. The thick translucent one is the move that was played (its color is the move's rating).</div>
        </div>
      </div>`;
    document.documentElement.appendChild(host);
    const els = {
      p: root.getElementById('p'), st: root.getElementById('st'), ev: root.getElementById('ev'),
      cw: root.getElementById('cw'), cb: root.getElementById('cb'),
      sh: root.getElementById('sh'), sg: root.getElementById('sg'), tg: root.getElementById('tg')
    };
    root.getElementById('h').addEventListener('click', () => {
      els.p.classList.toggle('hid');
      els.tg.textContent = els.p.classList.contains('hid') ? '▸' : '▾';
    });
    ui = { host, root, els };
    renderSides();
  }

  function setStatus(t) { if (ui) ui.els.st.textContent = t; }

  function sideHtml(color) {
    const name = color === 'w' ? 'White' : 'Black';
    const l = lastLabel[color];
    const lab = l
      ? `<span style="color:${CLASSES[l.cls].color}">${esc(l.text)} — ${CLASSES[l.cls].name}</span>`
      : '<span style="color:#777">—</span>';
    let chips = '';
    for (const [k, c] of Object.entries(CLASSES)) {
      const n = stats[color][k];
      chips += `<span class="chip ${n ? 'on' : ''}" title="${c.name}"><span class="dot" style="background:${c.color}">${c.sym}</span>${n}</span>`;
    }
    return `<div class="nm">${name}</div><div class="lab">${lab}</div><div>${chips}</div>`;
  }

  function renderSides() {
    if (!ui) return;
    ui.els.cw.innerHTML = sideHtml('w');
    ui.els.cb.innerHTML = sideHtml('b');
    const stm = last ? last.stm : 'w';
    ui.els.cw.classList.toggle('act', stm === 'w');
    ui.els.cb.classList.toggle('act', stm === 'b');
  }

  function renderSuggestions(lines, snap) {
    if (!ui) return;
    ui.els.sh.textContent = 'Best moves — ' + (snap.stm === 'w' ? 'White' : 'Black') + ' (win chance)';
    if (lines[0]) ui.els.ev.textContent = evalText(lines[0].cp, lines[0].mate, snap.stm);
    if (!lines.length || !lines[0].pv.length) {
      ui.els.sg.innerHTML = '<div class="t">No legal moves (game over)</div>';
      arrowSugg = []; drawArrows();
      return;
    }
    const best = wp(lines[0].cp);
    arrowSugg = lines.filter((ln) => ln.pv.length).map((ln, i) => ({
      from: ln.pv[0].slice(0, 2),
      to: ln.pv[0].slice(2, 4),
      color: suggColor(best - wp(ln.cp)),
      first: i === 0
    }));
    drawArrows();
    ui.els.sg.innerHTML = lines.map((ln) => {
      const pct = wp(ln.cp);
      return `<div class="mv"><b>${esc(uciLabel(ln.pv[0], snap.pieces))}</b>` +
        `<div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>` +
        `<span class="pc">${pct.toFixed(1)}%</span></div>`;
    }).join('');
  }

  refresh();
})();
