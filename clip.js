/* Cosmic Chess clips: draws a game on a canvas frame by frame and saves it as an MP4 video. */
const CosmicClip = (() => {
  'use strict';
  const FPS = 30, RATE = 48000;
  const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
  const SHAPES = { tall: [1080, 1920], square: [1080, 1080], wide: [1920, 1080] };
  const STEP = { slow: 1.8, normal: 1.1, fast: 0.6 }; // seconds a move stays on screen
  const INTRO = 1.4, OUTRO = 3.4, SLIDE = 0.24;
  const MARK_COLOR = {
    spectacular: '#3ccfa6', brilliant: '#1fb5c4', great: '#5a7dff', best: '#58a83a', excellent: '#7cbd45', good: '#8b9a70',
    book: '#a47b58', forced: '#858aa8', inaccuracy: '#e3b11f', mistake: '#ee8526', blunder: '#e2423a', catastrophe: '#7a0d13',
  };
  const BOOK_PATH = 'M1.5 3.2C3.6 2.3 5.8 2.4 7.5 4v9.6c-1.7-1.4-3.9-1.6-6-.8zM14.5 3.2c-2.1-.9-4.3-.8-6 .8v9.6c1.7-1.4 3.9-1.6 6-.8z';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  const aborted = () => new DOMException('Cancelled', 'AbortError');

  // ---------------- Timeline ----------------
  // Seconds at which each move starts, and the total length. Rated highlights stay up a little longer.
  function timeline(plies, speed) {
    const step = STEP[speed] || STEP.normal, starts = [];
    let t = INTRO;
    plies.forEach((p, i) => {
      starts.push(t);
      const big = { spectacular: 0.6, brilliant: 0.6, great: 0.35, mistake: 0.35, blunder: 0.6, catastrophe: 0.6 }[p.mark] || 0;
      t += step * (1 + big) + (i === plies.length - 1 ? 1.2 : 0);
    });
    return { starts, outro: t, total: t + OUTRO };
  }

  // ---------------- Drawing ----------------
  // game: { boards: [squares after 0, 1, 2… moves], plies: [{ from, to, slides, check, san, no, color, mark, cp, clock, kind }],
  //         startCheck, names, elos, clocks, title, sub, result: { title, sub, acc } }
  // look: { theme, shape, flipped, marks: { cls: { sym, label } }, art(type, color) -> svg text, C }
  async function scene(game, look) {
    const { theme: T, C } = look, V = T.video;
    const [W, H] = SHAPES[look.shape];
    const rated = game.plies.some(p => p.mark), hasEval = game.plies.some(p => p.cp != null);
    const L = layout(look.shape, W, H, hasEval);
    const time = timeline(game.plies, look.speed);

    // Every piece once, at board size and at the small "captured" size.
    const load = (svg, size, glow) => new Promise((ok, bad) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const x = c.getContext('2d');
        // Small black pieces get a light edge so they show up on the dark background.
        if (glow) { x.shadowColor = 'rgba(235,230,245,0.95)'; x.shadowBlur = 3; x.drawImage(img, 0, 0, size, size); }
        x.drawImage(img, 0, 0, size, size);
        ok(c);
      };
      img.onerror = () => bad(new Error('A chess piece could not be drawn.'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
    const big = {}, small = {}, sq = L.board / 8, pSize = Math.round(sq * 0.88);
    await Promise.all([0, 1].flatMap(color => [1, 2, 3, 4, 5, 6].map(async type => {
      const code = (color << 3) | type, svg = look.art(type, color);
      [big[code], small[code]] = await Promise.all([load(svg, pSize), load(svg, 34, color === 1)]);
    })));

    const xy = s => { const d = look.flipped ? 63 - s : s; return [L.bx + (d & 7) * sq, L.by + (d >> 3) * sq]; };
    const base = document.createElement('canvas');
    base.width = W; base.height = H;
    paintBase(base.getContext('2d'));

    function font(ctx, size, weight = 400) { ctx.font = `${weight} ${size}px ${FONT}`; }
    // Text that never runs past `max`: cut with an ellipsis. Returns the drawn width.
    function text(ctx, str, x, y, max = Infinity) {
      let s = String(str);
      if (ctx.measureText(s).width > max) {
        while (s && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
        s += '…';
      }
      ctx.fillText(s, x, y);
      return ctx.measureText(s).width;
    }
    function round(ctx, x, y, w, h, r, fill) {
      ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
    }

    function paintBase(ctx) {
      const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
      V.bg.forEach((c, i) => g.addColorStop(i / (V.bg.length - 1), c));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      if (V.stars) {
        let seed = 7;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 130; i++) {
          ctx.fillStyle = `rgba(225,230,255,${0.12 + rnd() * 0.5})`;
          ctx.beginPath(); ctx.arc(rnd() * W, rnd() * H, 0.8 + rnd() * 1.7, 0, 7); ctx.fill();
        }
      }
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 50; ctx.shadowOffsetY = 14;
      ctx.fillStyle = T.dark; ctx.fillRect(L.bx, L.by, L.board, L.board);
      ctx.restore();
      ctx.textBaseline = 'alphabetic';
      for (let s = 0; s < 64; s++) {
        const [x, y] = xy(s), dark = ((s >> 3) + (s & 7)) & 1, d = look.flipped ? 63 - s : s;
        ctx.fillStyle = dark ? T.dark : T.light;
        ctx.fillRect(x, y, sq, sq);
        ctx.fillStyle = dark ? T.light : T.dark;
        font(ctx, Math.round(sq * 0.18), 700);
        if ((d & 7) === 0) { ctx.textAlign = 'left'; ctx.fillText(8 - (s >> 3), x + sq * 0.05, y + sq * 0.2); }
        if (d >> 3 === 7) { ctx.textAlign = 'right'; ctx.fillText('abcdefgh'[s & 7], x + sq * 0.95, y + sq * 0.94); }
      }
      if (L.title) {
        ctx.textAlign = L.title.align;
        ctx.fillStyle = V.text; font(ctx, L.title.size, 700);
        text(ctx, game.title, L.title.x, L.title.y, L.title.max);
        ctx.fillStyle = V.muted; font(ctx, Math.round(L.title.size * 0.58));
        if (game.sub) text(ctx, game.sub, L.title.x, L.title.y + L.title.size * 1.05, L.title.max);
      }
    }

    function badge(ctx, cls, cx, cy, r, ring) {
      if (r < 1) return;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7);
      ctx.fillStyle = MARK_COLOR[cls]; ctx.fill();
      if (ring) { ctx.lineWidth = r * 0.12; ctx.strokeStyle = '#fff'; ctx.stroke(); }
      ctx.fillStyle = '#fff';
      if (cls === 'book') {
        ctx.save(); ctx.translate(cx - r * 0.64, cy - r * 0.64); ctx.scale(r * 0.08, r * 0.08);
        ctx.fill(new Path2D(BOOK_PATH)); ctx.restore();
        return;
      }
      const sym = look.marks[cls].sym;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      font(ctx, r * (sym.length > 2 ? 0.95 : 1.2), 800);
      ctx.fillText(sym, cx, cy + r * 0.06, r * 1.7);
      ctx.textBaseline = 'alphabetic';
    }

    const countOf = b => { const n = {}; for (const p of b) if (p) n[p] = (n[p] || 0) + 1; return n; };
    const startCount = countOf(game.boards[0]);
    function bar(ctx, color, y, k) {
      const h = L.barH, x = L.bx, r = x + L.board, side = k < game.plies.length ? game.plies[k].color : -1;
      round(ctx, x, y, h, h, h * 0.22, color === 0 ? V.avatarW : V.avatarB);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; font(ctx, h * 0.4, 800);
      ctx.fillText((game.names[color].replace(/[^\p{L}\p{N}]/gu, '') || '?').slice(0, 2), x + h / 2, y + h * 0.64);
      let right = r;
      const clocks = k > 0 ? game.plies[k - 1].clocks : game.clocks;
      if (clocks && clocks[color]) {
        font(ctx, h * 0.42, 700);
        const w = ctx.measureText(clocks[color]).width + h * 0.44, on = side === color;
        round(ctx, r - w, y + h * 0.12, w, h * 0.76, h * 0.16, on ? V.text : V.chip);
        ctx.fillStyle = on ? V.bg[V.bg.length - 1] : V.text; ctx.textAlign = 'center';
        ctx.fillText(clocks[color], r - w / 2, y + h * 0.65);
        right -= w + 16;
      }
      ctx.textAlign = 'left'; ctx.fillStyle = V.text; font(ctx, h * 0.38, 700);
      const nx = x + h * 1.2, elo = game.elos[color];
      const w = text(ctx, game.names[color], nx, y + h * 0.4, right - nx - (elo ? h * 1.1 : 0));
      if (elo) { ctx.fillStyle = V.muted; font(ctx, h * 0.32, 600); text(ctx, elo, nx + w + h * 0.16, y + h * 0.4, h * 0.95); }
      // Captured pieces and material lead
      const now = countOf(game.boards[k]), VALUE = [0, 1, 3, 3, 5, 9, 0], opp = (color ^ 1) << 3;
      const taken = [1, 2, 3, 4, 5, 6].map(t => [t, Math.max(0, (startCount[opp | t] || 0) - (now[opp | t] || 0))]).filter(e => e[1]);
      const compact = taken.reduce((a, e) => a + e[1], 0) > 15;
      let cx = nx - 5, lead = 0;
      const cy = y + h * 0.52;
      font(ctx, h * 0.26, 700); ctx.fillStyle = V.muted;
      for (const [t, n] of taken) {
        for (let i = 0; i < (compact ? 1 : n); i++) { ctx.drawImage(small[opp | t], cx, cy); cx += 21; }
        cx += 8;
        if (compact) { cx += 8; ctx.fillText('×' + n, cx, cy + 25); cx += ctx.measureText('×' + n).width + 8; }
      }
      for (let t = 1; t <= 5; t++) lead += VALUE[t] * ((now[(color << 3) | t] || 0) - (now[opp | t] || 0));
      if (lead > 0) ctx.fillText('+' + lead, cx + (taken.length ? 10 : 5), cy + 25);
    }

    function evalBar(ctx, cp) {
      const [x, y, w, h] = [L.ex, L.by, L.ew, L.board];
      const pct = Math.abs(cp) > 90000 ? (cp > 0 ? 100 : 0) : 50 + 50 * Math.tanh(cp / 500);
      const f = clamp(pct, 2, 98) / 100;
      ctx.save();
      ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.clip();
      ctx.fillStyle = '#23243a'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#f1eefa'; ctx.fillRect(x, look.flipped ? y : y + h * (1 - f), w, h * f);
      ctx.restore();
    }

    function caption(ctx, k) {
      const c = L.caption;
      if (!c || !k) return;
      const p = game.plies[k - 1], label = p.mark ? look.marks[p.mark].label : '';
      const str = `${p.no}${p.color ? '…' : '.'} ${p.san}`, r = c.size * 0.5;
      font(ctx, c.size, 800);
      const w = Math.min(ctx.measureText(str).width, c.max - (label ? r * 2.6 : 0)), all = w + (label ? r * 2.6 : 0);
      let x = c.align === 'center' ? c.x - all / 2 : c.x;
      if (label) { badge(ctx, p.mark, x + r, c.y - c.size * 0.34, r); x += r * 2.6; }
      ctx.textAlign = 'left'; ctx.fillStyle = V.text; font(ctx, c.size, 800);
      text(ctx, str, x, c.y, w + 1);
      if (label) {
        ctx.textAlign = c.align; ctx.fillStyle = V.muted; font(ctx, c.size * 0.55, 600);
        text(ctx, label, c.align === 'center' ? c.x : x, c.y + c.size * 0.86, c.max);
      }
    }

    function moveList(ctx, k) {
      const m = L.moves;
      if (!m || !k) return;
      const off = game.plies[0].color; // Black may move first on a custom board
      const row = i => (i + off) >> 1, last = row(k - 1), first = Math.max(0, last - m.rows + 1);
      const colW = (m.w - 84) / 2;
      for (let i = 0; i < k; i++) {
        const r = row(i);
        if (r < first) continue;
        const p = game.plies[i], y = m.y + (r - first) * m.h, x = m.x + 84 + (p.color ? colW : 0);
        if (i === k - 1) round(ctx, x - 6, y, colW - 6, m.h - 6, 10, V.chip);
        ctx.textAlign = 'left'; font(ctx, 28); ctx.fillStyle = V.muted;
        if (!p.color || i === 0) ctx.fillText(p.no + '.', m.x, y + m.h * 0.6);
        let tx = x + 8;
        if (p.mark) { badge(ctx, p.mark, tx + 15, y + m.h * 0.45, 15); tx += 42; }
        ctx.textAlign = 'left'; ctx.fillStyle = V.text; font(ctx, 30, i === k - 1 ? 700 : 500);
        text(ctx, p.san, tx, y + m.h * 0.62, x + colW - 16 - tx);
      }
    }

    function outro(ctx, a) {
      if (a <= 0) return;
      const R = game.result, bw = L.board * 0.8, bh = L.board * (R.acc ? 0.46 : 0.3);
      const x = L.bx + (L.board - bw) / 2, y = L.by + (L.board - bh) / 2 + (1 - a) * 30, u = L.board / 100, cx = x + bw / 2;
      ctx.save();
      ctx.globalAlpha = a * 0.45; ctx.fillStyle = '#000'; ctx.fillRect(L.bx, L.by, L.board, L.board);
      ctx.globalAlpha = a;
      round(ctx, x, y, bw, bh, 3 * u, V.card);
      ctx.lineWidth = 2; ctx.strokeStyle = V.muted; ctx.globalAlpha = a * 0.5; ctx.stroke(); ctx.globalAlpha = a;
      ctx.textAlign = 'center'; ctx.fillStyle = V.text; font(ctx, 6.4 * u, 800);
      text(ctx, R.title, cx, y + 13 * u, bw - 8 * u);
      ctx.fillStyle = V.muted; font(ctx, 3.8 * u, 500);
      text(ctx, R.sub, cx, y + 20 * u, bw - 8 * u);
      if (R.acc) {
        font(ctx, 3 * u, 600); ctx.fillText('Accuracy', cx, y + 33 * u);
        [0, 1].forEach(c => {
          const ax = cx + (c ? 1 : -1) * bw * 0.29;
          ctx.fillStyle = V.text; font(ctx, 6.4 * u, 800); ctx.fillText(R.acc[c], ax, y + 34 * u);
          ctx.fillStyle = V.muted; font(ctx, 2.9 * u, 500); text(ctx, game.names[c], ax, y + 39.5 * u, bw * 0.38);
        });
      }
      ctx.restore();
    }

    // What the video shows at time t. `key` stays the same while nothing on screen changes.
    function at(t) {
      let k = 0;
      while (k < time.starts.length && time.starts[k] <= t + 1e-6) k++;
      const age = k ? t - time.starts[k - 1] : t, out = clamp((t - time.outro) / 0.35, 0, 1);
      const moving = k > 0 && age < 0.6;
      return { k, age, out, key: moving || (out > 0 && out < 1) ? null : `${k}/${out}` };
    }

    function draw(ctx, s) {
      const { k, age } = s, ply = k ? game.plies[k - 1] : null;
      const p = ease(age / SLIDE);
      ctx.drawImage(base, 0, 0);
      if (ply) {
        ctx.fillStyle = T.last;
        for (const q of [ply.from, ply.to]) { const [x, y] = xy(q); ctx.fillRect(x, y, sq, sq); }
      }
      const check = ply ? ply.check : game.startCheck;
      if (check >= 0) {
        const [x, y] = xy(check), g = ctx.createRadialGradient(x + sq / 2, y + sq / 2, 0, x + sq / 2, y + sq / 2, sq * 0.7);
        g.addColorStop(0, 'rgba(255,60,60,0.95)'); g.addColorStop(0.45, 'rgba(255,60,60,0.5)'); g.addColorStop(0.75, 'rgba(255,60,60,0)');
        ctx.fillStyle = g; ctx.fillRect(x, y, sq, sq);
      }
      const slides = new Map(ply && p < 1 ? ply.slides : []), later = [];
      const put = (code, x, y) => {
        ctx.save();
        ctx.shadowColor = 'rgba(10,6,25,0.4)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 4;
        ctx.drawImage(big[code], x + (sq - pSize) / 2, y + (sq - pSize) / 2);
        ctx.restore();
      };
      const board = game.boards[k];
      for (let q = 0; q < 64; q++) {
        if (!board[q]) continue;
        if (slides.has(q)) { later.push(q); continue; }
        put(board[q], ...xy(q));
      }
      // The piece being taken stays until the capturing piece arrives.
      if (ply && p < 0.75 && game.boards[k - 1][ply.to]) put(game.boards[k - 1][ply.to], ...xy(ply.to));
      for (const q of later) {
        const [x0, y0] = xy(slides.get(q)), [x1, y1] = xy(q);
        // A pawn stays a pawn until it lands on its promotion square.
        put(game.boards[k - 1][slides.get(q)] || board[q], x0 + (x1 - x0) * p, y0 + (y1 - y0) * p);
      }
      if (ply && ply.mark) {
        const b = clamp((age - SLIDE) / 0.3, 0, 1), pop = b < 1 ? Math.sin(b * Math.PI * 0.62) / Math.sin(0.62 * Math.PI) : 1;
        const [x, y] = xy(ply.to);
        badge(ctx, ply.mark, clamp(x + sq * 0.84, L.bx, L.bx + L.board - sq * 0.2), Math.max(y + sq * 0.16, L.by + sq * 0.2), sq * 0.19 * pop, true);
      }
      if (hasEval) {
        const cur = ply ? ply.cp : 0, prev = k > 1 ? game.plies[k - 2].cp : 0;
        evalBar(ctx, prev + (cur - prev) * ease(age / 0.5));
      }
      bar(ctx, look.flipped ? 0 : 1, L.by - L.barGap - L.barH, k);
      bar(ctx, look.flipped ? 1 : 0, L.by + L.board + L.barGap, k);
      moveList(ctx, k);
      caption(ctx, k);
      outro(ctx, s.out);
    }

    return { W, H, time, rated, at, draw, plies: game.plies };
  }

  function layout(shape, W, H, hasEval) {
    const L = {};
    if (shape === 'tall') {
      Object.assign(L, { ew: 30, barH: 92, barGap: 18 });
      const ev = hasEval ? L.ew + 14 : 0;
      L.board = Math.floor((W - 60 - ev) / 8) * 8;
      L.bx = Math.round((W - L.board - ev) / 2) + ev; L.by = 440;
      L.title = { x: W / 2, y: 170, size: 58, align: 'center', max: W - 100 };
      L.caption = { x: W / 2, y: L.by + L.board + 250, size: 92, align: 'center', max: W - 100 };
    } else {
      Object.assign(L, { ew: 26, barH: 80, barGap: 14, board: 864 });
      const ev = hasEval ? L.ew + 12 : 0;
      L.by = (H - L.board) / 2;
      L.bx = (shape === 'wide' ? 90 : Math.round((W - L.board - ev) / 2)) + ev;
      if (shape === 'wide') {
        const x = L.bx + L.board + 80, w = W - x - 80;
        L.title = { x, y: 82, size: 44, align: 'left', max: w };
        L.moves = { x, y: 170, w, h: 58, rows: 11 };
        L.caption = { x, y: 910, size: 72, align: 'left', max: w };
      }
    }
    L.ex = L.bx - L.ew - 12;
    return L;
  }

  // ---------------- Sound ----------------
  function soundTrack(sc) {
    const out = new Float32Array(Math.ceil(sc.time.total * RATE));
    sc.plies.forEach((p, i) => {
      const f = { move: 340, cap: 210, check: 560, end: 260 }[p.kind], len = p.kind === 'end' ? 0.5 : 0.13;
      const from = Math.round((sc.time.starts[i] + 0.12) * RATE), n = Math.round(len * RATE);
      for (let j = 0; j < n && from + j < out.length; j++) {
        const t = j / RATE;
        const amp = t < 0.006 ? 0.0001 * Math.pow(5000, t / 0.006) : 0.5 * Math.pow(0.0002, (t - 0.006) / (len - 0.006));
        out[from + j] += amp * (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * f * t));
      }
    });
    return out;
  }

  async function encodeSound(sc, signal) {
    const config = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 1, bitrate: 128000 };
    try {
      if (typeof AudioEncoder === 'undefined' || !(await AudioEncoder.isConfigSupported(config)).supported) return null;
      const pcm = soundTrack(sc), packets = [];
      let desc = null, failed = null;
      const enc = new AudioEncoder({
        output: (c, meta) => {
          if (meta && meta.decoderConfig && meta.decoderConfig.description) desc = bytesOf(meta.decoderConfig.description);
          const data = new Uint8Array(c.byteLength);
          c.copyTo(data); packets.push(data);
        },
        error: e => { failed = e; },
      });
      enc.configure(config);
      for (let i = 0; i < pcm.length && !failed; i += RATE) {
        if (signal && signal.aborted) { enc.close(); throw aborted(); }
        const part = pcm.slice(i, i + RATE);
        const a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: part.length, numberOfChannels: 1,
          timestamp: Math.round((i / RATE) * 1e6), data: part });
        enc.encode(a); a.close();
      }
      if (!failed) { await enc.flush(); enc.close(); }
      return failed || !desc || !packets.length ? null : { packets, desc };
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      return null; // no AAC encoder here: the clip is made without sound
    }
  }

  // ---------------- Video ----------------
  const bytesOf = b => (b instanceof ArrayBuffer ? new Uint8Array(b.slice(0)) : new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  // Lets the page repaint and react between frames. Unlike a timer it isn't slowed down in the background.
  const breathe = () => new Promise(r => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });

  async function videoConfigs(W, H) {
    if (typeof VideoEncoder === 'undefined') return [];
    const list = [];
    for (const hardwareAcceleration of ['no-preference', 'prefer-software']) {
      for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
        const cfg = { codec, width: W, height: H, bitrate: 7_000_000, framerate: FPS, hardwareAcceleration, avc: { format: 'avc' } };
        try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) list.push(cfg); } catch { /* not this one */ }
      }
    }
    return list;
  }

  async function encodeVideo(sc, canvas, config, onProgress, signal) {
    const total = Math.round(sc.time.total * FPS), frames = [], us = 1e6 / FPS;
    let meta = null, failed = null;
    const enc = new VideoEncoder({
      output: (c, m) => {
        if (m && m.decoderConfig && m.decoderConfig.description) {
          meta = { avcC: bytesOf(m.decoderConfig.description), color: m.decoderConfig.colorSpace || null };
        }
        const data = new Uint8Array(c.byteLength);
        c.copyTo(data);
        frames.push({ data, key: c.type === 'key', n: Math.round(c.timestamp / us) });
      },
      error: e => { failed = e; },
    });
    try {
      enc.configure(config);
      canvas.width = sc.W; canvas.height = sc.H;
      const ctx = canvas.getContext('2d', { alpha: false });
      let shown = null;
      for (let i = 0; i < total; i++) {
        if (signal && signal.aborted) throw aborted();
        if (failed) throw failed;
        const s = sc.at(i / FPS);
        if (!s.key || s.key !== shown) { sc.draw(ctx, s); shown = s.key; }
        const f = new VideoFrame(canvas, { timestamp: Math.round(i * us), duration: Math.round(us), alpha: 'discard' });
        enc.encode(f, { keyFrame: i % (FPS * 2) === 0 });
        f.close();
        if (i % 6 === 0) { onProgress(i / total); await breathe(); }
        while (enc.encodeQueueSize > 10 && !failed && !(signal && signal.aborted)) await breathe();
      }
      await enc.flush();
      if (failed) throw failed;
      if (!meta || frames.length !== total || frames.some((f, i) => f.n !== i)) throw new Error('The video encoder skipped frames.');
      return { frames, meta };
    } finally {
      if (enc.state !== 'closed') enc.close();
    }
  }

  // Renders the whole clip. Returns { blob, sound }.
  async function make(sc, { canvas, sound = true, onProgress = () => {}, signal } = {}) {
    const configs = await videoConfigs(sc.W, sc.H);
    if (!configs.length) throw new Error('This browser can\'t make MP4 videos. Use the Cosmic Chess app, or an up-to-date Chrome or Edge.');
    const audio = sound ? await encodeSound(sc, signal) : null;
    let err;
    for (const cfg of configs) {
      try {
        const v = await encodeVideo(sc, canvas, cfg, onProgress, signal);
        return { blob: writeMp4(v, audio, sc.W, sc.H), sound: !!audio };
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        err = e; // try the next encoder
      }
    }
    throw err;
  }

  // ---------------- MP4 file ----------------
  const u16 = n => [(n >> 8) & 255, n & 255];
  const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const str = s => Array.from(s, c => c.charCodeAt(0));
  const zeros = n => new Array(n).fill(0);
  function box(type, ...parts) {
    const size = parts.reduce((a, p) => a + p.length, 8), out = new Uint8Array(size);
    out.set(u32(size)); out.set(str(type), 4);
    let at = 8;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  const full = (type, version, flags, ...parts) => box(type, [version, ...u32(flags).slice(1)], ...parts);
  const table = rows => { const out = new Uint8Array(rows.length * 4 * (rows[0] ? rows[0].length : 0)); let at = 0; for (const r of rows) for (const v of r) { out.set(u32(v), at); at += 4; } return out; };
  const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

  function writeMp4(video, audio, W, H) {
    const VT = FPS * 512; // time units per second of the video track
    const tracks = [{
      id: 1, kind: 'vide', samples: video.frames.map(f => f.data), scale: VT, delta: 512, perChunk: FPS,
      sync: video.frames.flatMap((f, i) => (f.key ? [[i + 1]] : [])),
      entry: () => {
        const c = video.meta.color, P = { bt709: 1, bt470bg: 5, smpte170m: 6, 'iec61966-2-1': 13, rgb: 0 };
        const colr = c && c.matrix in P && c.primaries in P && c.transfer in P
          ? box('colr', str('nclx'), u16(P[c.primaries]), u16(P[c.transfer]), u16(P[c.matrix]), [c.fullRange ? 128 : 0]) : [];
        return box('avc1', zeros(6), u16(1), zeros(16), u16(W), u16(H), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), [255, 255],
          box('avcC', video.meta.avcC), colr);
      },
    }];
    if (audio) {
      tracks.push({
        id: 2, kind: 'soun', samples: audio.packets, scale: RATE, delta: 1024, perChunk: Math.round(RATE / 1024),
        entry: () => {
          const d = audio.desc, tag = (t, body) => [t, 0x80, 0x80, 0x80, body.length, ...body];
          const dec = tag(4, [0x40, 0x15, 0, 0, 0, ...u32(128000), ...u32(128000), ...tag(5, [...d])]);
          return box('mp4a', zeros(6), u16(1), zeros(8), u16(1), u16(16), zeros(4), u32(RATE * 65536),
            full('esds', 0, 0, tag(3, [...u16(0), 0, ...dec, ...tag(6, [2])])));
        },
      });
    }
    // One second of video, then one of sound, and so on, so players can read the file in order.
    const chunks = [];
    for (const t of tracks) {
      t.offsets = [];
      for (let i = 0; i < t.samples.length; i += t.perChunk) chunks.push({ t, n: i / t.perChunk, samples: t.samples.slice(i, i + t.perChunk) });
    }
    chunks.sort((a, b) => a.n - b.n || a.t.id - b.t.id);
    const place = start => {
      let at = start;
      for (const t of tracks) t.offsets = [];
      for (const c of chunks) { c.t.offsets.push([at]); for (const s of c.samples) at += s.length; }
      return at - start;
    };
    const secs = t => (t.samples.length * t.delta) / t.scale;
    const moov = () => box('moov',
      full('mvhd', 0, 0, zeros(8), u32(1000), u32(Math.round(Math.max(...tracks.map(secs)) * 1000)), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(tracks.length + 1)),
      ...tracks.map(t => {
        const n = t.samples.length, lastN = n % t.perChunk, isV = t.kind === 'vide';
        const stsc = [[1, Math.min(n, t.perChunk), 1]];
        if (lastN && n > t.perChunk) stsc.push([t.offsets.length, lastN, 1]);
        return box('trak',
          full('tkhd', 0, 3, zeros(8), u32(t.id), zeros(4), u32(Math.round(secs(t) * 1000)), zeros(8), u16(0), u16(0), u16(isV ? 0 : 0x100), u16(0), MATRIX,
            u32(isV ? W * 65536 : 0), u32(isV ? H * 65536 : 0)),
          box('mdia',
            full('mdhd', 0, 0, zeros(8), u32(t.scale), u32(n * t.delta), u16(0x55c4), u16(0)),
            full('hdlr', 0, 0, zeros(4), str(t.kind), zeros(12), str('Cosmic Chess\0')),
            box('minf',
              isV ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4)),
              box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
              box('stbl',
                full('stsd', 0, 0, u32(1), t.entry()),
                full('stts', 0, 0, u32(1), u32(n), u32(t.delta)),
                full('stsc', 0, 0, u32(stsc.length), table(stsc)),
                full('stsz', 0, 0, u32(0), u32(n), table(t.samples.map(s => [s.length]))),
                full('stco', 0, 0, u32(t.offsets.length), table(t.offsets)),
                t.sync ? full('stss', 0, 0, u32(t.sync.length), table(t.sync)) : []))));
      }));
    const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
    place(0);
    const head = ftyp.length + moov().length + 8, size = place(head);
    return new Blob([ftyp, moov(), new Uint8Array([...u32(size + 8), ...str('mdat')]), ...chunks.flatMap(c => c.samples)], { type: 'video/mp4' });
  }

  return { SHAPES, timeline, scene, make };
})();
