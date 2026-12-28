// Runs Stockfish, a separate chess program, and passes moves back and forth in its text language (UCI).
const { spawn } = require('child_process');
const os = require('os');

const FEN = /^[pnbrqkPNBRQK1-8/]{8,72} [wb] (-|[KQkq]{1,4}) (-|[a-h][1-8]) \d{1,4} \d{1,5}$/;
// Stockfish itself must never be sent another size of board: it would read it wrongly.
const eightByEight = fen => { const rows = fen.split(' ')[0].split('/'); return rows.length === 8 && rows.every(r => [...r].reduce((n, x) => n + (+x || 1), 0) === 8); };
const MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const MATE = 100000; // how engine.js scores checkmate
const mateScore = n => (n > 0 ? MATE - 2 * n + 1 : -MATE - 2 * n); // mate in n moves, from the side to move's view
const IDLE = 5 * 60 * 1000; // closes Stockfish after this long without a move, to free its memory

// `threads` is how many processor cores it may use, `hash` its memory in MB.
function createStockfish(exe, { threads, hash }) {
  let proc = null, ready = null, job = null, epoch = 0, game = null, shown = 1, idle = null, queue = Promise.resolve();
  const send = line => { if (proc) proc.stdin.write(line + '\n'); };

  function quit() {
    clearTimeout(idle);
    epoch++;
    const p = proc;
    proc = ready = game = null;
    if (p) p.kill();
    if (job) job.done({ error: 'start' });
  }

  function start() {
    if (ready) return ready;
    ready = new Promise((ok, fail) => {
      const p = proc = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      let text = '', refused = false;
      const gone = () => {
        if (proc !== p) return;
        proc = ready = game = null;
        const error = refused ? 'board' : 'start';
        fail(new Error(error));
        if (job) job.done({ error });
      };
      p.on('error', gone);
      p.on('exit', gone);
      p.stdin.on('error', () => {}); // the program ended; `exit` deals with it
      p.stdout.setEncoding('utf8');
      p.stdout.on('data', chunk => {
        const lines = (text + chunk).split(/\r?\n/);
        text = lines.pop();
        for (const line of lines) {
          if (line === 'readyok') ok();
          else if (line.includes('CRITICAL ERROR')) refused = true; // a board it can't play, such as one without kings
          else if (job && line.startsWith('info ')) {
            const m = / depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+)( (?:lower|upper)bound)?.*? pv (\S+)/.exec(line);
            if (!m) continue;
            // Scores come in sets, best move first. A set counts once it is complete and holds no rough
            // limits (lowerbound, upperbound), which appear when the time runs out halfway.
            if (m[2] === '1') job.set = [];
            job.set.push(m[5] ? null : { uci: m[6], score: m[3] === 'cp' ? +m[4] : mateScore(+m[4]), depth: +m[1] });
            if (job.set.length === job.want && job.set.every(Boolean)) job.lines = job.set;
          } else if (job && line.startsWith('bestmove ')) {
            const uci = line.split(' ')[1];
            const lines = job.lines, top = lines[0] || { score: 0, depth: 0 };
            job.done(MOVE.test(uci) ? { uci, score: top.score, depth: top.depth, lines } : { error: 'board' });
          }
        }
      });
      shown = 1;
      send(`setoption name Threads value ${threads}`);
      send(`setoption name Hash value ${hash}`);
      send('isready');
    });
    ready.catch(() => {});
    return ready;
  }

  async function run(req, asked) {
    if (asked !== epoch) return null; // cancelled while it waited
    clearTimeout(idle);
    try { await start(); } catch (e) { return { error: e.message }; }
    if (asked !== epoch) return null;
    const result = await new Promise(done => {
      const late = setTimeout(() => { if (proc) proc.kill(); }, req.ms + 10000);
      job = { lines: [], set: [], want: req.lines, done: r => { clearTimeout(late); job = null; done(r); } };
      if (game !== req.game) { game = req.game; send('ucinewgame'); }
      if (shown !== req.lines) { shown = req.lines; send(`setoption name MultiPV value ${shown}`); }
      send(`position fen ${req.fen}${req.moves.length ? ' moves ' + req.moves.join(' ') : ''}`);
      send(`go movetime ${req.ms}`);
    });
    idle = setTimeout(quit, IDLE);
    return asked === epoch ? result : null;
  }

  return {
    // req: { game: a name for the game, fen: its starting position, moves: ['e2e4', …], ms: thinking time,
    // lines: how many of the best moves to score (1 or 2) }.
    // Gives { uci, score, depth, lines: [{ uci, score, depth }, …] }, { error: 'board' or 'start' }, or null if it was cancelled.
    go(req) {
      const ok = req && FEN.test(req.fen) && eightByEight(req.fen) && Array.isArray(req.moves) && req.moves.length < 3000 && req.moves.every(m => MOVE.test(m));
      if (!ok) return Promise.resolve({ error: 'board' });
      const job = { game: String(req.game), fen: req.fen, moves: req.moves.slice(), lines: req.lines === 2 ? 2 : 1, ms: Math.max(50, Math.min(20000, Math.round(+req.ms) || 1000)) };
      const asked = epoch;
      return (queue = queue.then(() => run(job, asked)));
    },
    stop() { epoch++; if (job) send('stop'); },
    quit,
  };
}

// One Stockfish plays. Others rate moves: number 0 rates the game being played, 1 to 4 a game for a clip.
function createStockfishTeam(exe) {
  const cores = os.cpus().length, share = (part, most) => Math.max(1, Math.min(most, Math.floor(cores / part)));
  // About half of the computer at most, so the app stays quick.
  const player = createStockfish(exe, { threads: share(3, 4), hash: 256 });
  const raters = [0, 1, 2, 3, 4].map(i => createStockfish(exe, i ? { threads: 1, hash: 32 } : { threads: share(6, 2), hash: 128 }));
  return { player, rater: i => raters[i], quit: () => [player, ...raters].forEach(s => s.quit()) };
}

module.exports = { createStockfish, createStockfishTeam };
