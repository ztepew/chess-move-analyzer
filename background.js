// Background script: runs Stockfish in a Web Worker and answers analysis requests
// from the content script.
// Put the engine files next to this one and set the .js file name below.
const ENGINE_FILE = 'stockfish-19-lite-single.js';

let worker = null;
let uciOk = false;
let current = null;
const queue = [];
const cache = new Map(); // key -> Promise<lines>

function startEngine() {
  uciOk = false;
  worker = new Worker(ENGINE_FILE);
  worker.onmessage = (e) => handleLine(typeof e.data === 'string' ? e.data : String(e.data));
  worker.onerror = (e) => {
    const msg = 'Could not start the engine (' + ENGINE_FILE + '): ' + (e.message || 'failed to load');
    worker = null;
    uciOk = false;
    if (current) { current.reject(new Error(msg)); current = null; }
    while (queue.length) queue.shift().reject(new Error(msg));
  };
  worker.postMessage('uci');
}

// Turn "mate in N" into a big centipawn value so lines can be compared.
function mateToCp(n) {
  if (n === 0) return -10000;
  return Math.sign(n) * (10000 - Math.abs(n) * 10);
}

function handleLine(line) {
  if (line === 'uciok') { uciOk = true; pump(); return; }
  if (!current) return;

  if (line.startsWith('info') && line.includes(' score ') && !/lowerbound|upperbound/.test(line)) {
    const depth = /\bdepth (\d+)/.exec(line);
    const mpv = /\bmultipv (\d+)/.exec(line);
    const sc = /\bscore (cp|mate) (-?\d+)/.exec(line);
    const pv = / pv (.+)$/.exec(line);
    if (!sc) return;
    const k = mpv ? +mpv[1] : 1;
    const val = +sc[2];
    current.lines[k] = {
      depth: depth ? +depth[1] : 0,
      cp: sc[1] === 'cp' ? val : mateToCp(val),
      mate: sc[1] === 'mate' ? val : null,
      pv: pv ? pv[1].trim().split(/\s+/) : []
    };
    return;
  }

  if (line.startsWith('bestmove')) {
    const job = current;
    current = null;
    const lines = Object.keys(job.lines)
      .map(Number).sort((a, b) => a - b)
      .map((k) => job.lines[k]);
    job.resolve(lines);
    pump();
  }
}

// Start the next queued job if the engine is idle.
function pump() {
  if (!uciOk || current || !queue.length) return;
  const job = queue.shift();
  job.lines = {};
  current = job;
  worker.postMessage('setoption name MultiPV value ' + job.multipv);
  worker.postMessage('position fen ' + job.fen);
  worker.postMessage('go depth ' + job.depth);
}

function analyze(fen, depth, multipv) {
  const key = fen + '|' + depth + '|' + multipv;
  if (cache.has(key)) return cache.get(key);
  const p = new Promise((resolve, reject) => {
    if (!worker) startEngine();
    queue.push({ fen, depth, multipv, resolve, reject, lines: {} });
    pump();
  });
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  if (cache.size > 600) cache.delete(cache.keys().next().value);
  return p;
}

browser.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'analyze') {
    return analyze(msg.fen, msg.depth || 12, msg.multipv || 3);
  }
});
