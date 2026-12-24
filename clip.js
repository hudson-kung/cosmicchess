/* Cosmic Chess clips: draws a game on a canvas frame by frame and saves it as an MP4 video. */
const CosmicClip = (() => {
  'use strict';
  const RATE = 48000;
  const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
  const SHAPES = { tall: [1080, 1920], square: [1080, 1080], wide: [1920, 1080] };
  const STEP = { slow: 1.8, normal: 1.1, fast: 0.6 }; // seconds a move stays on screen
  const INTRO = 1.4, OUTRO = 3.4;
  const MARK_COLOR = {
    spectacular: '#3ccfa6', brilliant: '#1fb5c4', great: '#5a7dff', best: '#58a83a', excellent: '#7cbd45', good: '#8b9a70',
    book: '#a47b58', forced: '#858aa8', inaccuracy: '#e3b11f', mistake: '#ee8526', blunder: '#e2423a', catastrophe: '#7a0d13',
  };
  const BOOK_PATH = 'M1.5 3.2C3.6 2.3 5.8 2.4 7.5 4v9.6c-1.7-1.4-3.9-1.6-6-.8zM14.5 3.2c-2.1-.9-4.3-.8-6 .8v9.6c1.7-1.4 3.9-1.6 6-.8z';
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  // Slow start, fast middle, slow finish: how the pieces and the camera move.
  const glide = p => { p = clamp(p, 0, 1); return p < 0.5 ? 8 * p ** 4 : 1 - 8 * (1 - p) ** 4; };
  const wobble = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }; // repeatable "random" 0–1
  const aborted = () => new DOMException('Cancelled', 'AbortError');

  // ---------------- Timeline ----------------
  // When each move starts and lands. With music (`bpm`) every piece lands on a beat, the first one on the drop.
  // Rated highlights stay up longer, great and brilliant moves most of all; in an edit the last move also gets a slow, dramatic slide.
  function timeline(plies, { speed = 'normal', bpm = 0, edit = false } = {}) {
    const beat = 60 / (bpm || 1);
    // Normal speed is the 1, 2 or 4 beats closest to a second; slow and fast are twice and half that.
    const normal = beat * Math.pow(2, Math.round(Math.log2(1 / beat))), step = bpm
      ? normal * { slow: 2, normal: 1, fast: 0.5 }[speed] : STEP[speed] || STEP.normal;
    // Extra seconds before the next move. With music this becomes an even number of beats, so the rest stays in time.
    const HOLD = { spectacular: 2.6, brilliant: 2.6, great: 1.2 };
    const extra = mark => {
      if (HOLD[mark]) return bpm ? 2 * beat * Math.max(1, Math.round(HOLD[mark] / beat / 2)) : HOLD[mark];
      const bad = { mistake: 0.5, blunder: 1, catastrophe: 1 }[mark] || 0;
      return bpm ? (bad === 1 ? 2 * beat : 0) : bad * 0.6 * step;
    };
    const starts = [], lands = [], slides = [], n = plies.length, drop = bpm ? 4 * beat : INTRO + 0.3;
    let t = drop;
    plies.forEach((p, i) => {
      const last = i === n - 1;
      if (last && edit && i) t += bpm ? 2 * beat : 0.7;
      const gap = i ? t - lands[i - 1] : t;
      const slide = clamp(gap * 0.62, 0.24, last && edit ? 1.05 : 0.62);
      lands.push(t); slides.push(slide); starts.push(t - slide);
      t += step + extra(p.mark);
    });
    const done = n ? lands[n - 1] : drop, rest = n && HOLD[plies[n - 1].mark] ? step + extra(plies[n - 1].mark) : 0;
    const outro = n ? done + Math.max(rest, bpm ? Math.max(4 * beat, 1.8) : 2.2) : drop;
    return { starts, lands, slides, drop, beat: bpm ? beat : 0, outro, total: outro + OUTRO };
  }

  // ---------------- Drawing ----------------
  // game: { boards: [squares after 0, 1, 2… moves], plies: [{ from, to, slides, check, san, no, color, mark, cp, clock, kind }],
  //         startCheck, names, elos, clocks, title, sub, result: { title, sub, acc } }
  // look: { theme, shape, flipped, speed, bpm, edit, marks: { cls: { sym, label } }, art(type, color) -> svg text }
  async function scene(game, look) {
    const { theme: T, edit } = look, V = T.video;
    const [W, H] = SHAPES[look.shape];
    const rated = game.plies.some(p => p.mark), hasEval = game.plies.some(p => p.cp != null);
    const L = layout(look.shape, W, H, hasEval);
    const time = timeline(game.plies, look);

    // Every piece once, at board size and at the small "captured" size.
    const load = (svg, size, { glow = false, pad = 0 } = {}) => new Promise((ok, bad) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const x = c.getContext('2d');
        // Small black pieces get a light edge so they show up on the dark background.
        if (glow) { x.shadowColor = 'rgba(235,230,245,0.95)'; x.shadowBlur = 3; x.drawImage(img, 0, 0, size, size); }
        else if (pad) { x.shadowColor = 'rgba(10,6,25,0.42)'; x.shadowBlur = 5 * SHARP; x.shadowOffsetY = 4 * SHARP; }
        x.drawImage(img, pad, pad, size - 2 * pad, size - 2 * pad);
        ok(c);
      };
      img.onerror = () => bad(new Error('A chess piece could not be drawn.'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
    const big = {}, small = {}, sq = L.board / 8, pSize = Math.round(sq * 0.88);
    const SHARP = edit ? 1.6 : 1, PAD = 14; // pieces are kept larger than drawn, for when the camera is close
    await Promise.all([0, 1].flatMap(color => [1, 2, 3, 4, 5, 6].map(async type => {
      const code = (color << 3) | type, svg = look.art(type, color);
      [big[code], small[code]] = await Promise.all([load(svg, Math.round((pSize + 2 * PAD) * SHARP), { pad: PAD * SHARP }), load(svg, 34, { glow: color === 1 })]);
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
      ctx.lineWidth = edit ? 5 : 2; ctx.strokeStyle = edit ? V.glow : V.muted; ctx.globalAlpha = a * (edit ? 0.9 : 0.5); ctx.stroke(); ctx.globalAlpha = a;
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
    // k: moves started, p: how far the current piece has travelled, since: seconds after it landed (below 0 while moving).
    function at(t) {
      let k = 0;
      while (k < time.starts.length && time.starts[k] <= t + 1e-6) k++;
      const slide = k ? time.slides[k - 1] : 1, since = k ? t - time.lands[k - 1] : 9;
      const out = clamp((t - time.outro) / 0.35, 0, 1), still = k === 0 || since > 0.6;
      return { t, k, slide, p: k ? glide(1 + since / slide) : 1, since, out, key: !edit && still && (out === 0 || out === 1) ? `${k}/${out}` : null };
    }

    // ---- Edit effects ----
    const HYPE = { spectacular: 1, brilliant: 1, great: 0.55, mistake: 0.45, blunder: 1, catastrophe: 1 };
    const BAD = { mistake: 1, blunder: 1, catastrophe: 1 };
    // How strongly each move hits, 0 to 1: a quiet move, a capture, a check, a highlight, the last move.
    const power = game.plies.map((p, i) => Math.max(HYPE[p.mark] || 0, p.kind === 'check' ? 0.4 : 0, p.kind === 'cap' ? 0.3 : 0.06,
      i === game.plies.length - 1 ? 1 : 0));
    const views = [{ z: 1, x: L.board / 2, y: L.board / 2 }, ...game.plies.map((p, i) => {
      const [x, y] = xy(p.to), f = power[i];
      return { z: i === game.plies.length - 1 ? 1.6 : 1.06 + f * 0.36, x: x - L.bx + sq / 2, y: y - L.by + sq / 2 };
    })];
    // The camera looks at one part of the board and never past its edges.
    function camera(s) {
      const a = views[Math.max(0, s.k - 1)], b = views[s.k], back = s.wide ? 1 : glide(s.out);
      let z = a.z + (b.z - a.z) * s.p;
      if (!s.k) z = 1 + 0.22 * (1 - glide(s.t / Math.max(0.5, time.drop - time.slides[0] || 1)));
      // A kick on landing, then a slow creep in, let go of while the next piece moves.
      const extra = q => 0.05 * Math.exp(-q * 7) + Math.min(0.04, q * 0.02);
      if (s.k && s.since > 0) z += extra(s.since);
      else if (s.k > 1) z += extra(time.starts[s.k - 1] - time.lands[s.k - 2]) * (1 - s.p);
      z += (1 - z) * back;
      const half = L.board / 2 / z, x = a.x + (b.x - a.x) * s.p, y = a.y + (b.y - a.y) * s.p;
      return { z, x: clamp(x, half, L.board - half), y: clamp(y, half, L.board - half) };
    }
    const pulse = t => (time.beat && t >= time.drop - 0.001 ? Math.exp((-6 * ((t - time.drop) % time.beat)) / Math.max(0.4, time.beat)) : 0);
    const shade = document.createElement('canvas');
    if (edit) {
      shade.width = W; shade.height = H;
      const x = shade.getContext('2d'), g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.5, W / 2, H / 2, Math.hypot(W, H) * 0.56);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    }

    function boardLayer(ctx, s) {
      const { k, p, since, slide } = s, ply = k ? game.plies[k - 1] : null, moving = ply && p < 1;
      if (ply) {
        ctx.fillStyle = T.last;
        for (const q of [ply.from, ply.to]) { const [x, y] = xy(q); ctx.fillRect(x, y, sq, sq); }
      }
      const check = !ply ? game.startCheck : moving ? -1 : ply.check;
      if (check >= 0) {
        const [x, y] = xy(check), g = ctx.createRadialGradient(x + sq / 2, y + sq / 2, 0, x + sq / 2, y + sq / 2, sq * 0.7);
        g.addColorStop(0, 'rgba(255,60,60,0.95)'); g.addColorStop(0.45, 'rgba(255,60,60,0.5)'); g.addColorStop(0.75, 'rgba(255,60,60,0)');
        ctx.fillStyle = g; ctx.fillRect(x, y, sq, sq);
      }
      const slides = new Map(moving ? ply.slides : []), before = k ? game.boards[k - 1] : null, board = game.boards[k];
      const put = (code, x, y, grow = 1) => {
        const d = (pSize + 2 * PAD) * grow, o = (sq - d) / 2;
        ctx.drawImage(big[code], x + o, y + o, d, d);
      };
      for (let q = 0; q < 64; q++) if (board[q] && !slides.has(q)) put(board[q], ...xy(q));
      // The piece being taken stays until the capturing piece arrives.
      if (moving && p < 0.86 && before[ply.to]) put(before[ply.to], ...xy(ply.to));
      if (edit && ply && since > 0 && since < 0.7 && before[ply.to]) shatter(ctx, ply, before[ply.to], since);
      for (const [q, from] of slides) {
        const [x0, y0] = xy(from), [x1, y1] = xy(q), code = before[from] || board[q]; // a pawn stays a pawn until it promotes
        const spot = e => [x0 + (x1 - x0) * e, y0 + (y1 - y0) * e];
        if (edit) { // a fading trail behind the piece
          for (let g = 6; g; g--) {
            const e = glide(1 + since / slide - g * 0.045);
            if (p - e < 0.012) continue;
            ctx.globalAlpha = 0.26 * (1 - g / 7);
            put(code, ...spot(e));
          }
          ctx.globalAlpha = 1;
        }
        put(code, ...spot(p), edit ? 1 + 0.14 * Math.sin(Math.PI * p) : 1); // lifts a little on the way
      }
      if (edit && ply && since > 0 && since < 0.5 && power[k - 1] >= 0.3) {
        const [x, y] = xy(ply.to), f = since / 0.5;
        ctx.beginPath(); ctx.arc(x + sq / 2, y + sq / 2, sq * (0.45 + 1.5 * ease(f)), 0, 7);
        ctx.lineWidth = sq * 0.13 * (1 - f); ctx.strokeStyle = ply.mark && HYPE[ply.mark] ? MARK_COLOR[ply.mark] : '#fff';
        ctx.globalAlpha = 0.85 * (1 - f); ctx.stroke(); ctx.globalAlpha = 1;
      }
      if (ply && ply.mark && since > 0) {
        const b = clamp(since / 0.3, 0, 1), pop = b < 1 ? Math.sin(b * Math.PI * 0.62) / Math.sin(0.62 * Math.PI) : 1;
        const [x, y] = xy(ply.to);
        badge(ctx, ply.mark, clamp(x + sq * 0.84, L.bx, L.bx + L.board - sq * 0.2), Math.max(y + sq * 0.16, L.by + sq * 0.2), sq * 0.19 * pop, true);
      }
    }

    // Bits of the captured piece flying off.
    function shatter(ctx, ply, code, since) {
      const [x, y] = xy(ply.to), f = since / 0.7, colors = T[code >> 3 ? 'b' : 'w'];
      for (let i = 0; i < 20; i++) {
        const a = wobble(ply.to * 31 + i) * TAU, v = sq * (0.8 + 2.4 * wobble(ply.from * 17 + i * 3)), size = sq * (0.05 + 0.09 * wobble(i * 7 + 1));
        ctx.save();
        ctx.translate(x + sq / 2 + Math.cos(a) * v * ease(f), y + sq / 2 + Math.sin(a) * v * ease(f) + sq * 1.3 * f * f);
        ctx.rotate(a + f * 9 * (wobble(i) - 0.5));
        ctx.globalAlpha = 1 - f;
        ctx.fillStyle = colors[0][i % 2]; ctx.strokeStyle = colors[1]; ctx.lineWidth = 2;
        ctx.fillRect(-size / 2, -size / 2, size, size); ctx.strokeRect(-size / 2, -size / 2, size, size);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    // Big slanted words over the board on the moments that matter.
    function slam(ctx, s) {
      const ply = s.k ? game.plies[s.k - 1] : null, last = s.k === game.plies.length;
      if (!ply || s.since <= 0) return;
      const word = last && game.mate ? 'CHECKMATE' : HYPE[ply.mark] ? look.marks[ply.mark].label.toUpperCase() : '';
      // Great and brilliant stay up until the next piece moves (or the result appears).
      const held = /^(spectacular|brilliant|great)$/.test(ply.mark), until = (last ? time.outro + 0.35 : time.starts[s.k]) - time.lands[s.k - 1];
      const a = clamp((held ? until : last ? 1.5 : 0.95) - s.since, 0, 0.2) * 5 * (1 - s.out);
      if (!word || a <= 0) return;
      ctx.save();
      ctx.globalAlpha = a * clamp(s.since / 0.06, 0, 1);
      // Keep clear of the square the piece landed on.
      const low = views[s.k].y < L.board * 0.55;
      ctx.translate(L.bx + L.board / 2, L.by + L.board * (low ? 0.86 : 0.2));
      ctx.rotate(-0.05);
      const z = 1 + 1.1 * Math.exp(-s.since * 16) + 0.03 * Math.min(s.since, 1.5);
      ctx.scale(z, z);
      ctx.textAlign = 'center'; ctx.lineJoin = 'round';
      let size = L.board * 0.135;
      ctx.font = `italic 900 ${size}px ${FONT}`;
      size *= Math.min(1, (L.board * 0.86) / ctx.measureText(word).width);
      ctx.font = `italic 900 ${size}px ${FONT}`;
      ctx.lineWidth = size * 0.2; ctx.strokeStyle = 'rgba(8,6,16,0.92)'; ctx.strokeText(word, 0, 0);
      ctx.fillStyle = last && game.mate ? '#fff' : MARK_COLOR[ply.mark]; ctx.fillText(word, 0, 0);
      ctx.restore();
    }

    function draw(ctx, s) {
      const { k, since } = s, ply = k ? game.plies[k - 1] : null, f = ply ? power[k - 1] : 0, hit = edit && ply && since > 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(base, 0, 0);
      if (hit && f >= 0.3) { // shake
        const amp = 24 * f * Math.exp(-since * 9), n = Math.floor(s.t * 30), j = s.t * 30 - n, ax = i => wobble(i) * 2 - 1;
        ctx.translate(amp * (ax(n) * (1 - j) + ax(n + 1) * j), amp * (ax(n + 500) * (1 - j) + ax(n + 501) * j));
      }
      if (edit) {
        const beat = pulse(s.t), c = camera(s);
        ctx.save(); // glow that beats with the music
        ctx.shadowColor = ply && HYPE[ply.mark] && since > 0 ? MARK_COLOR[ply.mark] : V.glow; ctx.shadowBlur = 30 + 60 * beat;
        ctx.globalAlpha = 0.35 + 0.65 * beat; ctx.fillStyle = ctx.shadowColor;
        ctx.fillRect(L.bx - 3, L.by - 3, L.board + 6, L.board + 6);
        ctx.restore();
        ctx.save();
        ctx.beginPath(); ctx.rect(L.bx, L.by, L.board, L.board); ctx.clip();
        ctx.translate(L.bx + L.board / 2, L.by + L.board / 2); ctx.scale(c.z, c.z); ctx.translate(-L.bx - c.x, -L.by - c.y);
        ctx.drawImage(base, L.bx, L.by, L.board, L.board, L.bx, L.by, L.board, L.board);
        boardLayer(ctx, s);
        ctx.restore();
      } else boardLayer(ctx, s);
      if (hasEval) {
        const cur = ply ? ply.cp : 0, prev = k > 1 ? game.plies[k - 2].cp : 0;
        evalBar(ctx, prev + (cur - prev) * glide((since + 0.15) / 0.55));
      }
      bar(ctx, look.flipped ? 0 : 1, L.by - L.barGap - L.barH, k);
      bar(ctx, look.flipped ? 1 : 0, L.by + L.board + L.barGap, k);
      moveList(ctx, k);
      if (L.caption) {
        const z = hit ? 1 + 0.16 * Math.exp(-since * 11) : 1;
        ctx.save();
        ctx.translate(L.caption.x, L.caption.y); ctx.scale(z, z); ctx.translate(-L.caption.x, -L.caption.y);
        caption(ctx, k);
        ctx.restore();
      }
      if (edit) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(shade, 0, 0);
        slam(ctx, s);
        if (hit && f >= 0.45 && since < 0.45) { // flash
          ctx.globalAlpha = 0.6 * f * Math.exp(-since * 11);
          ctx.fillStyle = BAD[ply.mark] ? '#ff2230' : '#fff';
          ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
        }
        if (hit && since < 0.2 && f >= 0.9) { // torn strips
          for (let i = 0; i < 9; i++) {
            const n = Math.floor(s.t * 30) * 13 + i, y = Math.floor(wobble(n) * H), h = Math.floor(12 + wobble(n + 3) * H * 0.05);
            ctx.drawImage(ctx.canvas, 0, y, W, Math.min(h, H - y), (wobble(n + 7) - 0.5) * W * 0.16 * (1 - since / 0.2), y, W, Math.min(h, H - y));
          }
        }
      }
      outro(ctx, s.out);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    // The moments the sound should hit hardest.
    const hits = edit ? game.plies.flatMap((p, i) => (power[i] >= 0.9 ? [{ t: time.lands[i], big: i === game.plies.length - 1 }] : [])) : [];
    const sound = {
      seconds: time.total, drop: time.drop, lands: time.lands, kinds: game.plies.map(p => p.kind), hits,
    };
    return { W, H, fps: edit ? 60 : 30, time, sound, at, draw, plies: game.plies };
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
  // pcm: [left, right] at 48 kHz
  async function encodeSound(pcm, signal) {
    const config = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate: 192000 };
    try {
      if (typeof AudioEncoder === 'undefined' || !(await AudioEncoder.isConfigSupported(config)).supported) return null;
      const packets = [], len = pcm[0].length;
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
      for (let i = 0; i < len && !failed; i += RATE) {
        if (signal && signal.aborted) { enc.close(); throw aborted(); }
        const n = Math.min(RATE, len - i), part = new Float32Array(n * 2);
        part.set(pcm[0].subarray(i, i + n)); part.set(pcm[1].subarray(i, i + n), n);
        const a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2,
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

  async function videoConfigs(W, H, fps) {
    if (typeof VideoEncoder === 'undefined') return [];
    const list = [];
    for (const hardwareAcceleration of ['no-preference', 'prefer-software']) {
      for (const codec of fps > 30 ? ['avc1.64002a', 'avc1.4d002a'] : ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
        const cfg = { codec, width: W, height: H, bitrate: fps > 30 ? 9_000_000 : 7_000_000, framerate: fps, hardwareAcceleration, avc: { format: 'avc' } };
        try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) list.push(cfg); } catch { /* not this one */ }
      }
    }
    return list;
  }

  async function encodeVideo(sc, canvas, config, onProgress, signal) {
    const fps = config.framerate, total = Math.round(sc.time.total * fps), frames = [], us = 1e6 / fps;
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
        const s = sc.at(i / fps);
        if (!s.key || s.key !== shown) { sc.draw(ctx, s); shown = s.key; }
        const f = new VideoFrame(canvas, { timestamp: Math.round(i * us), duration: Math.round(us), alpha: 'discard' });
        enc.encode(f, { keyFrame: i % (fps * 2) === 0 });
        f.close();
        if (i % 6 === 0) { onProgress(i / total); await breathe(); }
        while (enc.encodeQueueSize > 10 && !failed && !(signal && signal.aborted)) await breathe();
      }
      await enc.flush();
      if (failed) throw failed;
      if (!meta || frames.length !== total || frames.some((f, i) => f.n !== i)) throw new Error('The video encoder skipped frames.');
      return { frames, meta, fps };
    } finally {
      if (enc.state !== 'closed') enc.close();
    }
  }

  // Renders the whole clip. pcm: its sound, [left, right], or null. Returns { blob, sound }.
  async function make(sc, { canvas, pcm = null, onProgress = () => {}, signal } = {}) {
    const configs = [...(sc.fps > 30 ? await videoConfigs(sc.W, sc.H, sc.fps) : []), ...await videoConfigs(sc.W, sc.H, 30)];
    if (!configs.length) throw new Error('This browser can\'t make MP4 videos. Use the Cosmic Chess app, or an up-to-date Chrome or Edge.');
    const audio = pcm ? await encodeSound(pcm, signal) : null;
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
    const FPS = video.fps, VT = FPS * 512; // time units per second of the video track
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
          const dec = tag(4, [0x40, 0x15, 0, 0, 0, ...u32(192000), ...u32(192000), ...tag(5, [...d])]);
          return box('mp4a', zeros(6), u16(1), zeros(8), u16(2), u16(16), zeros(4), u32(RATE * 65536),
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
