/* Cosmic Chess clips: draws a game on a canvas frame by frame and saves it as an MP4 video. */
const CosmicClip = (() => {
  'use strict';
  const RATE = 48000;
  const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
  const SHAPES = { tall: [1080, 1920], square: [1080, 1080], wide: [1920, 1080] };
  const STEP = { slow: 1.8, normal: 1.1, fast: 0.6 }; // seconds a move stays on screen
  const INTRO = 1.4, OUTRO = 3.4;
  const TAU = Math.PI * 2;
  // A rating marker: a coloured circle with a white shape that has a dark lower edge. The shapes are in a 100x100 box.
  function drawMark(ctx, mark, x, y, r) {
    const shape = new Path2D(mark.path);
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = mark.color; ctx.fill();
    ctx.save(); ctx.translate(x - r, y - r); ctx.scale(r / 50, r / 50);
    ctx.translate(0, 2.8); ctx.fillStyle = `rgba(0,0,0,${mark.shade})`; ctx.fill(shape);
    ctx.translate(0, -2.8); ctx.fillStyle = '#fff'; ctx.fill(shape); ctx.restore();
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  // Slow start, fast middle, slow finish: how the pieces and the camera move.
  const glide = p => { p = clamp(p, 0, 1); return p < 0.5 ? 8 * p ** 4 : 1 - 8 * (1 - p) ** 4; };
  const wobble = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }; // repeatable "random" 0–1
  const aborted = () => new DOMException('Cancelled', 'AbortError');

  // ---------------- Timeline ----------------
  // When each move starts and lands. With music (`bpm`) every piece lands on a beat, the first one on the drop.
  // Rated highlights stay up longer, great and brilliant moves most of all; in an edit the last move also gets a slow, dramatic slide.
  function timeline(plies, { speed = 'normal', bpm = 0, edit = false, montage = false, ending = true } = {}) {
    const beat = 60 / (bpm || 1);
    // Normal speed is the 1, 2 or 4 beats closest to a second; slow and fast are twice and half that.
    const normal = beat * Math.pow(2, Math.round(Math.log2(1 / beat))), step = bpm
      ? normal * { slow: 2, normal: 1, fast: 0.5 }[speed] : STEP[speed] || STEP.normal;
    // Extra seconds before the next move. With music this becomes an even number of beats, so the rest stays in time.
    const HOLD = { spectacular: 2.6, brilliant: 2.6, great: 1.2 };
    const extra = mark => {
      if (HOLD[mark]) return bpm ? 2 * beat * Math.max(1, Math.round(HOLD[mark] / beat / 2)) : HOLD[mark];
      const bad = { mistake: 0.5, miss: 0.5, blunder: 1, catastrophe: 1 }[mark] || 0;
      return bpm ? (bad === 1 ? 2 * beat : 0) : bad * 0.6 * step;
    };
    const starts = [], lands = [], slides = [], n = plies.length, drop = bpm ? (montage ? 2 * Math.ceil(1.3 / beat) : 4) * beat : montage ? 2.9 : INTRO + 0.3;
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
    const outro = n ? done + Math.max(rest, bpm ? Math.max(4 * beat, montage ? 2.4 : 1.8) : montage ? 2.5 : 2.2) : drop;
    // Without the end screen the clip stays on the last position a little longer, then fades to black.
    return { starts, lands, slides, drop, beat: bpm ? beat : 0, outro: ending ? outro : Infinity, total: outro + (ending ? OUTRO : 1), ending };
  }

  // How black the picture is at time t, 0 to 1: the fade that closes a clip without an end screen.
  const closing = (time, t) => (time.ending ? 0 : clamp((t - time.total + 0.6) / 0.5, 0, 1));
  function fadeToBlack(ctx, a) {
    if (!a) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = a; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.globalAlpha = 1;
  }

  // ---------------- Mega pieces ----------------
  // One stands on 2 by 2 squares: its bottom left one holds code 9 (knight), 13 (pawn), 14 (cracked knight) or 15 (cracked pawn),
  // and the others 10 to 12 (bottom right, top left, top right).
  const MEGA = 9, TYPES = [1, 2, 3, 4, 5, 6, 7, 8, MEGA, 13, 14, 15];
  const isPart = code => (code & 15) > MEGA && (code & 15) < 13, isMega = code => (code & 15) >= MEGA && !isPart(code);
  const isMegaPawn = code => (code & 15) === 13 || (code & 15) === 15, canCrack = code => (code & 15) === MEGA || (code & 15) === 13;
  const bigBody = (s, W) => [s, s + 1, s - W, s - W + 1];
  // All squares of the piece on square s, its own place first.
  const bodyOf = (board, s, W) => { const part = isPart(board[s]) ? (board[s] & 15) - MEGA : 0; return isMega(board[s]) || part ? bigBody(s - (part & 1) + (part >> 1) * W, W) : [s]; };
  // What a move does to the board: the squares it leaves, the ones it lands on, and the pieces it takes and
  // the mega pieces it only cracks (then it goes back to where it was), both as [place, code]. show: what to look at once it has landed.
  function moveArea(game, i) {
    const p = game.plies[i], before = game.boards[i], W = game.cols, on = isMega(before[p.from]) ? bigBody(p.to, W) : [p.to];
    const took = [...new Set(on.filter(s => before[s]).map(s => bodyOf(before, s, W)[0]))].map(s => [s, before[s]]);
    const after = game.boards[i + 1], hurt = took.filter(([, code]) => canCrack(code)), whole = on.filter(s => after[s] && !isPart(after[s])).map(s => [s, after[s]]);
    return { off: bodyOf(before, p.from, W), on, took: took.filter(([, code]) => !canCrack(code)), hurt, show: hurt.length ? hurt.map(([s]) => [s, after[s]]) : whole };
  }

  const NOTHING = { took: [], hurt: [], on: [], off: [], show: [] };
  // After move k has cracked a mega piece: how far the piece that did it still is from its own square (1 to 0), and how the mega piece shakes.
  const comeBack = (time, k, since) => { const span = Math.min(0.26, k < time.starts.length ? time.starts[k] - time.lands[k - 1] : 1); return since > 0 && since < span ? 1 - glide(since / span) : 0; };
  const shake = since => (since > 0 && since < 0.4 ? 0.09 * Math.sin(since * 70) * Math.exp(-since * 8) : 0);

  // ---------------- Attacked pieces ----------------
  // Every enemy piece that the piece on square `at` attacks, as the squares on the way there: [at, …, target].
  function attacksFrom(board, at, W) {
    const H = board.length / W, piece = board[at], color = piece >> 4, type = piece & 15, row = Math.floor(at / W), col = at % W, found = [];
    const look = (dr, dc, far) => {
      const path = [at];
      for (let i = 1; i <= far; i++) {
        const r = row + dr * i, c = col + dc * i;
        if (r < 0 || r >= H || c < 0 || c >= W) return;
        path.push(r * W + c);
        const hit = board[r * W + c];
        if (!hit) continue;
        if (hit >> 4 === color) return;
        found.push(path);
        return;
      }
    };
    const straight = [[0, 1], [0, -1], [1, 0], [-1, 0]], diagonal = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const jumps = [[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]];
    if (isMega(piece)) { // everything it would land on
      const step = Math.min(2, color ? H - 1 - row : row - 1) * (color ? 1 : -1);
      for (const [dr, dc] of isMegaPawn(piece) ? (step ? [[step, 2], [step, -2]] : []) : jumps.map(jump => jump.map(d => Math.sign(d) * (Math.abs(d) === 2 ? 12 : 4)))) {
        const r = row + dr, c = col + dc;
        if (r < 1 || r >= H || c < 0 || c > W - 2) continue;
        const on = bigBody(r * W + c, W).filter(s => board[s]);
        if (!on.some(s => board[s] >> 4 === color)) found.push(...on.map(s => [at, s]));
      }
    }
    const steps = { 1: [[color ? 1 : -1, 1], [color ? 1 : -1, -1]], 3: diagonal, 4: straight, 5: straight.concat(diagonal), 6: straight.concat(diagonal), 7: straight.concat(diagonal), 2: jumps, 8: jumps }[type] || [];
    for (const [dr, dc] of steps) look(dr, dc, [3, 4, 5, 7, 8].includes(type) ? Infinity : 1);
    if (type === 7) for (const [dr, dc] of jumps) look(dr, dc, 1); // an amazon is a knight too
    return found;
  }
  // The squares a move attacks: with the piece that moved (both, for castling), and with any piece it moved out of the way of.
  function strikes(board, ply, W, { on, off, hurt }) {
    const stayed = hurt.length > 0, left = stayed ? [] : off;
    const moved = stayed ? [ply.from] : [...new Set([...ply.slides.map(([to]) => to), ...on])].filter(s => board[s] && !isPart(board[s])), found = moved.flatMap(s => attacksFrom(board, s, W));
    board.forEach((p, s) => {
      if (p && p >> 4 === ply.color && !moved.includes(s)) found.push(...attacksFrom(board, s, W).filter(path => path.slice(1, -1).some(q => left.includes(q))));
    });
    return [...new Set(found.flatMap(path => bodyOf(board, path[path.length - 1], W)))];
  }
  // The red squares. mid(square) is the middle of a square, sq the size of one.
  function drawStrikes(ctx, list, mid, sq, alpha) {
    if (!list.length || alpha <= 0) return;
    ctx.globalAlpha = 0.46 * alpha; ctx.fillStyle = '#ff3a30';
    for (const s of list) { const [x, y] = mid(s); ctx.fillRect(x - sq / 2, y - sq / 2, sq, sq); }
    ctx.globalAlpha = 1;
  }
  // They appear as the piece lands and fade as the next one sets off.
  const strikeIn = since => clamp(since / 0.12, 0, 1);
  const strikeOut = (since, slide) => 1 - clamp((since + slide) / Math.min(0.2, slide * 0.6), 0, 1);

  // ---------------- Drawing ----------------
  // game: { cols, rows: the size of the board, boards: [squares after 0, 1, 2… moves], plies: [{ from, to, slides, check, san, no, color, mark, cp, clock, kind }],
  //         startCheck, names, elos, clocks, title, result: { title, sub, acc, winner } }
  // look: { theme, shape, flipped, speed, bpm, edit, montage, attacks: red squares under what a move attacks, marks: { cls: { color, path, shade, label } }, art(type, color) -> svg text, pieces: their colours }
  async function scene(game, look) {
    if (look.montage) return montage(game, look);
    const { theme: T, edit } = look, V = T.video;
    const [W, H] = SHAPES[look.shape];
    const rated = game.plies.some(p => p.mark), hasEval = game.plies.some(p => p.cp != null);
    const L = layout(look.shape, W, H, hasEval), { cols, rows } = game, squares = cols * rows;
    // The room for the board is a square (L.board). One that isn't is drawn as big as fits, in the middle of it.
    const sq = Math.floor(L.board / Math.max(cols, rows)), left = L.bx + (L.board - cols * sq) / 2, top = L.by + (L.board - rows * sq) / 2;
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
    const big = {}, small = {}, pSize = Math.round(sq * 0.88);
    const SHARP = edit ? 1.6 : 1, PAD = Math.min(14, Math.round(sq * 0.13)); // pieces are kept larger than drawn, for when the camera is close
    await Promise.all([0, 1].flatMap(color => TYPES.map(async type => {
      const code = (color << 4) | type, svg = look.art(type, color), size = isMega(type) ? 2 : 1;
      [big[code], small[code]] = await Promise.all([load(svg, Math.round((pSize + 2 * PAD) * SHARP * size), { pad: PAD * SHARP * size }), load(svg, 34, { glow: color === 1 })]);
    })));

    const areas = game.plies.map((p, i) => moveArea(game, i));
    const struck = game.plies.map((p, i) => (look.attacks ? strikes(game.boards[i + 1], p, game.cols, areas[i]) : []));
    const xy = s => { const d = look.flipped ? squares - 1 - s : s; return [left + (d % cols) * sq, top + Math.floor(d / cols) * sq]; };
    // Where a piece on square s is drawn. A mega piece's middle is the corner where its four squares meet.
    const seat = (code, s) => { const [x, y] = xy(s), o = isMega(code) ? (look.flipped ? -sq / 2 : sq / 2) : 0; return [x + o, y - o]; };
    const topRight = i => (areas[i].on.length > 1 && !look.flipped ? game.plies[i].to - cols + 1 : game.plies[i].to); // on screen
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
      ctx.fillStyle = T.dark; ctx.fillRect(left, top, cols * sq, rows * sq);
      ctx.restore();
      ctx.textBaseline = 'alphabetic';
      for (let s = 0; s < squares; s++) {
        const [x, y] = xy(s), row = Math.floor(s / cols), col = s % cols, dark = (rows - row + col) & 1, d = look.flipped ? squares - 1 - s : s;
        ctx.fillStyle = dark ? T.dark : T.light;
        ctx.fillRect(x, y, sq, sq);
        ctx.fillStyle = dark ? T.light : T.dark;
        font(ctx, Math.round(sq * 0.18), 700);
        if (d % cols === 0) { ctx.textAlign = 'left'; ctx.fillText(rows - row, x + sq * 0.05, y + sq * 0.2); }
        if (d >= squares - cols) { ctx.textAlign = 'right'; ctx.fillText(String.fromCharCode(97 + col), x + sq * 0.95, y + sq * 0.94); }
      }
      if (L.title) {
        ctx.textAlign = L.title.align;
        ctx.fillStyle = V.text; font(ctx, L.title.size, 700);
        text(ctx, game.title, L.title.x, L.title.y, L.title.max);
      }
    }

    function badge(ctx, cls, x, y, r, raised) {
      if (r < 1) return;
      if (raised) { // a soft shadow, for a marker that sits on the board
        ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = r * 0.35; ctx.shadowOffsetY = r * 0.12;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.restore();
      }
      drawMark(ctx, look.marks[cls], x, y, r);
    }

    const countOf = b => { const n = {}; for (const p of b) if (p && !isPart(p)) n[p] = (n[p] || 0) + 1; return n; };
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
      const now = countOf(game.boards[k]), VALUE = [0, 1, 3, 3, 5, 9, 0, 12, 5, 12, 0, 0, 0, 4, 6, 2], opp = (color ^ 1) << 4;
      const left = (n, t) => (n[opp | t] || 0) + (n[opp | { 9: 14, 13: 15 }[t]] || 0); // a cracked one isn't taken yet
      const taken = [1, 2, 3, 13, 8, 4, 5, MEGA, 7, 6].map(t => [t, Math.max(0, left(startCount, t) - left(now, t))]).filter(e => e[1]);
      const compact = taken.reduce((a, e) => a + e[1], 0) > 15;
      let cx = nx - 5, lead = 0;
      const cy = y + h * 0.52;
      font(ctx, h * 0.26, 700); ctx.fillStyle = V.muted;
      for (const [t, n] of taken) {
        for (let i = 0; i < (compact ? 1 : n); i++) { ctx.drawImage(small[opp | t], cx, cy); cx += 21; }
        cx += 8;
        if (compact) { cx += 8; ctx.fillText('×' + n, cx, cy + 25); cx += ctx.measureText('×' + n).width + 8; }
      }
      for (const t of TYPES) lead += VALUE[t] * ((now[(color << 4) | t] || 0) - (now[opp | t] || 0));
      if (lead > 0) ctx.fillText('+' + lead, cx + (taken.length ? 10 : 5), cy + 25);
    }

    function evalBar(ctx, cp) {
      const [x, y, w, h] = [left - (L.bx - L.ex), top, L.ew, rows * sq];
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
      ctx.globalAlpha = a * 0.45; ctx.fillStyle = '#000'; ctx.fillRect(left, top, cols * sq, rows * sq);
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
      return { t, k, slide, p: k ? glide(1 + since / slide) : 1, since, out, key: !edit && still && !closing(time, t) && (out === 0 || out === 1) ? `${k}/${out}` : null };
    }

    // ---- Edit effects ----
    const HYPE = { spectacular: 1, brilliant: 1, great: 0.55, mistake: 0.45, miss: 0.45, blunder: 1, catastrophe: 1 };
    const BAD = { mistake: 1, miss: 1, blunder: 1, catastrophe: 1 };
    // How strongly each move hits, 0 to 1: a quiet move, a capture, a check, a highlight, the last move.
    const power = game.plies.map((p, i) => Math.max(HYPE[p.mark] || 0, p.kind === 'check' ? 0.4 : 0, p.kind === 'cap' ? 0.3 : 0.06,
      i === game.plies.length - 1 ? 1 : 0));
    const views = [{ z: 1, x: L.board / 2, y: L.board / 2 }, ...game.plies.map((p, i) => {
      const [x, y] = seat(game.boards[i][p.from], p.to), f = power[i];
      const view = { z: i === game.plies.length - 1 ? 1.6 : 1.06 + f * 0.36, x: x - L.bx + sq / 2, y: y - L.by + sq / 2 };
      if (!struck[i].length) return view;
      // Everything under attack stays in the picture.
      const pts = [...areas[i].on, ...struck[i]].map(xy), [x0, x1, y0, y1] = [0, 1].flatMap(c => [Math.min(...pts.map(q => q[c])), Math.max(...pts.map(q => q[c]))]);
      return { z: clamp(L.board / (Math.max(x1 - x0, y1 - y0) + sq * 1.6), 1, view.z), x: (x0 + x1 + sq) / 2 - L.bx, y: (y0 + y1 + sq) / 2 - L.by };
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
        for (const q of [...areas[k - 1].off, ...areas[k - 1].on]) { const [x, y] = xy(q); ctx.fillRect(x, y, sq, sq); }
      }
      const check = !ply ? game.startCheck : moving ? -1 : ply.check;
      if (check >= 0) {
        const [x, y] = xy(check), g = ctx.createRadialGradient(x + sq / 2, y + sq / 2, 0, x + sq / 2, y + sq / 2, sq * 0.7);
        g.addColorStop(0, 'rgba(255,60,60,0.95)'); g.addColorStop(0.45, 'rgba(255,60,60,0.5)'); g.addColorStop(0.75, 'rgba(255,60,60,0)');
        ctx.fillStyle = g; ctx.fillRect(x, y, sq, sq);
      }
      const mid = q => xy(q).map(v => v + sq / 2);
      if (k > 1 && since < 0) drawStrikes(ctx, struck[k - 2], mid, sq, strikeOut(since, slide));
      if (ply && since > 0) drawStrikes(ctx, struck[k - 1], mid, sq, strikeIn(since));
      const { took, hurt, on } = ply ? areas[k - 1] : NOTHING, hit = hurt.length > 0, back = hit ? comeBack(time, k, since) : 0;
      const slides = new Map(moving && !hit ? ply.slides : []), before = k ? game.boards[k - 1] : null, board = game.boards[k];
      const away = q => (hit ? q === ply.from && (moving || back > 0) : moving && (slides.has(q) || on.includes(q)));
      const put = (code, x, y, grow = 1) => {
        const d = (pSize + 2 * PAD) * grow * (isMega(code) ? 2 : 1), o = (sq - d) / 2;
        ctx.drawImage(big[code], x + o, y + o, d, d);
      };
      for (let q = 0; q < squares; q++) if (board[q] && !isPart(board[q]) && !away(q)) {
        const [x, y] = seat(board[q], q), struckNow = hit && hurt.some(h => h[0] === q);
        put(struckNow && moving ? before[q] : board[q], x + (struckNow ? sq * shake(since) : 0), y);
      }
      // A piece being taken stays until the capturing piece arrives.
      if (moving && p < 0.86) for (const [q, code] of took) put(code, ...seat(code, q));
      if (edit && since > 0 && since < 0.7) for (const [q, code] of took) shatter(ctx, ply, q, code, since);
      for (const [q, from] of slides) {
        const code = before[from] || board[q], [x0, y0] = seat(code, from), [x1, y1] = seat(code, q); // a pawn stays a pawn until it promotes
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
      if (hit && away(ply.from)) { // it runs into the mega piece and goes back
        const code = before[ply.from], [x0, y0] = seat(code, ply.from), [x1, y1] = seat(code, ply.to), e = 0.8 * (moving ? p : back);
        put(code, x0 + (x1 - x0) * e, y0 + (y1 - y0) * e);
      }
      if (edit && ply && since > 0 && since < 0.5 && power[k - 1] >= 0.3) {
        const big = isMega(before[ply.from]), [x, y] = seat(before[ply.from], ply.to), f = since / 0.5;
        ctx.beginPath(); ctx.arc(x + sq / 2, y + sq / 2, sq * ((big ? 0.95 : 0.45) + 1.5 * ease(f)), 0, 7);
        ctx.lineWidth = sq * 0.13 * (1 - f); ctx.strokeStyle = ply.mark && HYPE[ply.mark] ? look.marks[ply.mark].color : '#fff';
        ctx.globalAlpha = 0.85 * (1 - f); ctx.stroke(); ctx.globalAlpha = 1;
      }
      if (ply && ply.mark && since > 0) {
        const b = clamp(since / 0.3, 0, 1), pop = b < 1 ? Math.sin(b * Math.PI * 0.62) / Math.sin(0.62 * Math.PI) : 1;
        const [x, y] = xy(topRight(k - 1));
        badge(ctx, ply.mark, clamp(x + sq * 0.84, left, left + cols * sq - sq * 0.2), Math.max(y + sq * 0.16, top + sq * 0.2), sq * 0.19 * pop, true);
      }
    }

    // Bits of the captured piece flying off.
    function shatter(ctx, ply, at, code, since) {
      const [x, y] = seat(code, at), f = since / 0.7, colors = look.pieces[code >> 4 ? 'b' : 'w'];
      for (let i = 0; i < 20; i++) {
        const a = wobble(at * 31 + i) * TAU, v = sq * (0.8 + 2.4 * wobble(ply.from * 17 + i * 3)), size = sq * (0.05 + 0.09 * wobble(i * 7 + 1));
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
      ctx.fillStyle = last && game.mate ? '#fff' : look.marks[ply.mark].color; ctx.fillText(word, 0, 0);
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
        ctx.shadowColor = ply && HYPE[ply.mark] && since > 0 ? look.marks[ply.mark].color : V.glow; ctx.shadowBlur = 30 + 60 * beat;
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
      if (!s.wide) fadeToBlack(ctx, closing(time, s.t));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    const sound = {
      seconds: time.total, drop: time.drop, lands: time.lands, kinds: game.plies.map(p => p.kind),
    };
    return { W, H, fps: edit ? 60 : 30, time, sound, at, draw, plies: game.plies };
  }

  // ---------------- Montage style ----------------
  // The whole frame is the board, which the camera chases the pieces across. Squares glow in the colour of the
  // move's rating, and on a big move everything else goes dark while that one piece pulses with the music.
  // It opens on a split screen with both players and ends on the result. Same shape of result as scene().
  const VIVID = {
    spectacular: '#38ffc0', brilliant: '#19e3d6', great: '#3f9bff', best: '#6fdc1e', excellent: '#8fe04a', good: '#a9d673',
    book: '#c99b6c', forced: '#9aa6c9', inaccuracy: '#ffc31f', mistake: '#ff8b1c', miss: '#ff6a55', blunder: '#ff3434', catastrophe: '#d3001f',
  };
  const PLAIN = '#a9d673', GOLD = '#ffd34d', DANGER = '#ff2b2b';
  const WIDE = '"Arial Black", "Segoe UI Black", "Segoe UI", system-ui, sans-serif';

  // A colour (#rrggbb) made darker: 1 leaves it alone, 0 is black.
  const dim = (hex, by) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * by).toString(16).padStart(2, '0')).join('');

  async function montage(game, look) {
    const [W, H] = SHAPES[look.shape], T = look.theme, time = timeline(game.plies, look), n = game.plies.length;
    const { cols, rows } = game, squares = cols * rows, most = Math.max(cols, rows);
    const U = Math.min(W, H) / 100, beat = time.beat || 0.5, SQ = Math.min(200, Math.floor(2600 / most)); // SQ: pixels per square in the stored pictures
    const canvas = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), c); return c; };
    const load = (svg, size) => new Promise((ok, bad) => {
      const img = new Image();
      img.onload = () => ok(canvas(size, size, x => {
        x.shadowColor = 'rgba(0,0,0,0.4)'; x.shadowBlur = size * 0.02; x.shadowOffsetY = size * 0.014;
        x.drawImage(img, size * 0.05, size * 0.05, size * 0.9, size * 0.9);
      }));
      img.onerror = () => bad(new Error('A chess piece could not be drawn.'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
    const art = {}, kings = [];
    await Promise.all([0, 1].flatMap(color => TYPES.map(async type => { art[(color << 4) | type] = await load(look.art(type, color), isMega(type) ? 600 : 300); }))
      .concat([0, 1].map(async color => { kings[color] = await load(look.art(6, color), 700); })));

    const spot = s => { const d = look.flipped ? squares - 1 - s : s; return [d % cols + 0.5, Math.floor(d / cols) + 0.5]; }; // the middle of a square, in squares
    const sizeOf = code => (isMega(code) ? 2 : 1);
    const seat = (code, s) => { const [x, y] = spot(s), o = isMega(code) ? (look.flipped ? -0.5 : 0.5) : 0; return [x + o, y - o]; }; // the middle of a piece
    const paintBoard = (light, dark) => canvas(cols * SQ, rows * SQ, x => {
      for (let s = 0; s < squares; s++) {
        const [c, r] = spot(s);
        x.fillStyle = (rows - Math.floor(s / cols) + s % cols) & 1 ? dark : light; x.fillRect((c - 0.5) * SQ, (r - 0.5) * SQ, SQ, SQ);
      }
    });
    const dayBoard = paintBoard(T.light, T.dark), nightBoard = paintBoard(dim(T.light, 0.58), dim(T.dark, 0.12));
    // A soft square of light, one for each colour.
    const glows = {};
    const glow = color => glows[color] || (glows[color] = canvas(300, 300, x => {
      x.shadowColor = color; x.shadowOffsetX = 1000; x.fillStyle = color;
      for (const b of [70, 40]) { x.shadowBlur = b; x.fillRect(-900, 100, 100, 100); }
    }));
    const fogs = {};
    const fog = color => fogs[color] || (fogs[color] = canvas(256, 256, x => {
      const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, color); g.addColorStop(0.35, color + '99'); g.addColorStop(1, color + '00');
      x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    }));
    const edges = canvas(Math.round(W / 4), Math.round(H / 4), (x, c) => {
      const g = x.createRadialGradient(c.width / 2, c.height / 2, Math.min(c.width, c.height) * 0.42, c.width / 2, c.height / 2, Math.hypot(c.width, c.height) * 0.56);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.6)');
      x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
    });
    // The starting position, out of focus, for behind the players.
    const sharp = canvas(800, 800, x => {
      const z = 800 / Math.min(cols, rows, 8); // the middle of the board, filling the picture
      x.translate(400 - cols * z / 2, 400 - rows * z / 2);
      x.drawImage(dayBoard, 0, 0, cols * z, rows * z);
      game.boards[0].forEach((p, s) => { if (p && !isPart(p)) { const [c, r] = seat(p, s), g = sizeOf(p); x.drawImage(art[p], (c - g / 2) * z, (r - g / 2) * z, g * z, g * z); } });
    });
    const backdrop = canvas(800, 800, x => { x.drawImage(sharp, 0, 0); x.filter = 'blur(7px)'; x.drawImage(sharp, 0, 0); });

    // ---- What happens on each move ----
    const last = n - 1, STAR = { spectacular: 1, brilliant: 1, great: 1 }, OOPS = { mistake: 0.6, miss: 0.6, blunder: 1, catastrophe: 1 };
    const acts = game.plies.map((p, i) => {
      const mover = game.boards[i][p.from], [fx, fy] = seat(mover, p.from), [tx, ty] = seat(mover, p.to), area = moveArea(game, i), { on, off, took, hurt, show } = area;
      return { p, on, off, hurt, show, size: sizeOf(mover), fx, fy, tx, ty, struck: look.attacks ? strikes(game.boards[i + 1], p, game.cols, area) : [], star: !!STAR[p.mark] || i === last, color: p.mark ? VIVID[p.mark] : i === last ? GOLD : PLAIN,
        lit: !p.mark && i === last ? GOLD : (T.video.lit || {})[p.mark || 'plain'] || VIVID[p.mark] || PLAIN,
        took: took.length ? took : null, land: time.lands[i], start: time.starts[i], slide: time.slides[i] };
    });
    const COLS = { tall: 4.7, square: 5.2, wide: 8.9 }[look.shape];
    // Where the camera looks for a move: both of its squares in the picture, closer to where it lands.
    const views = acts.map(a => {
      // With attacks shown, everything under attack is in the picture too.
      const pts = [...(a.size > 1 ? [...a.off, ...a.on].map(spot) : [[a.fx, a.fy], [a.tx, a.ty]]), ...a.struck.map(spot)], [x0, x1, y0, y1] = [0, 1].flatMap(c => [Math.min(...pts.map(q => q[c])), Math.max(...pts.map(q => q[c]))]);
      const z = Math.min(W / Math.max(COLS, x1 - x0 + 2.4), H / Math.max(4.6, y1 - y0 + 2.4));
      const fit = (v, half, n) => (half - 0.6 < n + 0.6 - half ? clamp(v, half - 0.6, n + 0.6 - half) : n / 2);
      const [x, y] = a.struck.length ? [(x0 + x1) / 2, (y0 + y1) / 2] : [a.tx * 0.6 + a.fx * 0.4, a.ty * 0.6 + a.fy * 0.4];
      return { z, x: fit(x, W / 2 / z, cols), y: fit(y, H / 2 / z, rows) };
    });
    const start = { z: Math.min(Math.min(W, H) / Math.min(8.2, Math.max(4.2, most + 0.2)), Math.max(W / (cols + 0.2), H / (rows + 0.2))), x: cols / 2, y: rows / 2 };
    const leave = acts.map((a, i) => (i ? Math.max(acts[i - 1].land + 0.12, a.start - (acts[i - 1].star ? 0.12 : 0.3)) : a.start - 0.35));

    function at(t) {
      let k = 0;
      while (k < n && acts[k].start <= t + 1e-6) k++;
      const a = k ? acts[k - 1] : null, since = a ? t - a.land : 9;
      return { t, k, since, slide: a ? a.slide : 1, p: a ? glide(1 + since / a.slide) : 1, out: clamp((t - time.outro) / 0.35, 0, 1), key: null };
    }

    // How dark it is: full while a big move is held, and rising while the last piece flies in.
    function night(t) {
      let d = 0;
      acts.forEach((a, i) => {
        if (!a.star) return;
        const end = i < last ? leave[i + 1] + 0.1 : Infinity;
        if (t >= a.land) d = Math.max(d, clamp((end - t) / 0.12, 0, 1));
        else if (i === last && i && t > a.start) d = Math.max(d, 0.85 * clamp((t - a.start) / 0.2, 0, 1));
      });
      return d;
    }

    function camera(t, a, since, held) {
      let i = 0;
      while (i < n && leave[i] <= t) i++;
      const from = i > 1 ? views[i - 2] : start, to = i ? views[i - 1] : start;
      const e = i ? glide((t - leave[i - 1]) / Math.max(0.2, acts[i - 1].land + 0.04 - leave[i - 1])) : 1;
      const c = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z * Math.pow(to.z / from.z, e), r: 0 };
      c.x += 0.07 * Math.sin(t * 0.9); c.y += 0.07 * Math.sin(t * 0.7 + 1); c.r = 0.008 * Math.sin(t * 0.6);
      if (!a) return c;
      if (since > 0) c.z *= 1 + (a.took || a.hurt.length ? 0.07 : 0.03) * Math.exp(-since * 7);
      if (since <= 0 && a === acts[last] && n > 1) { // pull back and tip over while the last piece flies
        const f = Math.sin(Math.PI * clamp(1 + since / a.slide, 0, 1));
        c.z *= 1 - 0.2 * f; c.r += 0.12 * f;
      }
      if (since > 0 && held > 0) { // move in on the piece, a little closer on every beat
        const b = since / beat, q = b - Math.floor(b), h = held * clamp(since / 0.05, 0, 1) * (a.struck.length ? 0.2 : 1); // attacked pieces need the room
        c.x += (a.tx - c.x) * 0.75 * h; c.y += (a.ty - c.y) * 0.6 * h;
        c.z *= 1 + h * (0.34 + 0.15 * ease(q)); c.r += h * (Math.floor(b) % 2 ? -1 : 1) * 0.035 * (1 - 0.6 * q);
      }
      return c;
    }

    const caps = (ctx, size, weight = 900) => { ctx.font = `${weight} ${size}px ${WIDE}`; };
    // Text shrunk to fit `max` (to half its size at most, then cut short), drawn around x.
    function fitted(ctx, str, x, y, size, max) {
      caps(ctx, size);
      caps(ctx, size * clamp(max / (ctx.measureText(str).width || 1), 0.5, 1));
      if (ctx.measureText(str).width > max + 1) {
        const all = Array.from(str);
        while (all.length > 1 && ctx.measureText(all.join('') + '…').width > max) all.pop();
        str = all.join('') + '…';
      }
      ctx.fillText(str, x, y);
    }

    function badge(ctx, a, x, y, r, shine) {
      if (r < 1) return;
      ctx.drawImage(fog(a.color), x - r * 2.4, y - r * 2.4, r * 4.8, r * 4.8);
      drawMark(ctx, look.marks[a.p.mark], x, y, r);
      if (shine > 0) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.lineWidth = r * 0.1; ctx.strokeStyle = `rgba(255,255,255,${shine})`; ctx.stroke(); }
    }

    function dust(ctx, t, alpha) {
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 34; i++) {
        const v = 0.02 + 0.05 * wobble(i + 40), y = 1 - ((wobble(i) + t * v) % 1), x = wobble(i + 80) + 0.03 * Math.sin(t * 0.8 + i);
        ctx.globalAlpha = alpha * (0.25 + 0.75 * wobble(i + 120));
        ctx.beginPath(); ctx.arc(x * W, y * H, U * (0.12 + 0.28 * wobble(i + 160)), 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function play(ctx, s) {
      const { t, k, p, since } = s, a = k ? acts[k - 1] : null, moving = a && p < 1, board = game.boards[k];
      const dark = night(t), held = a && a.star && since > 0 ? dark : 0, c = camera(t, a, since, held), z = c.z;
      const b = held ? since / beat : 0, q = b - Math.floor(b), kick = held ? Math.exp(-q * 3.6) : 0;
      // From squares to the screen, for things that must stay upright or inside the picture.
      const cos = Math.cos(c.r), sin = Math.sin(c.r);
      const put = (x, y) => { const X = (x - c.x) * z, Y = (y - c.y) * z; return [W / 2 + X * cos - Y * sin, H / 2 + X * sin + Y * cos]; };
      const world = () => { ctx.setTransform(z * cos, z * sin, -z * sin, z * cos, W / 2 - z * (c.x * cos - c.y * sin), H / 2 - z * (c.x * sin + c.y * cos)); };
      const screen = () => ctx.setTransform(1, 0, 0, 1, 0, 0);
      const square = (x, y, color, alpha, halo, size = 1) => {
        if (alpha <= 0) return;
        if (halo > 0) { ctx.globalAlpha = Math.min(1, alpha * halo); ctx.drawImage(glow(color), x - 1.5 * size, y - 1.5 * size, 3 * size, 3 * size); }
        ctx.globalAlpha = Math.min(1, alpha); ctx.fillStyle = color; ctx.fillRect(x - size / 2, y - size / 2, size, size);
        ctx.globalAlpha = 1;
      };
      const piece = (code, x, y, grow = 1, turn = 0) => {
        const size = grow * sizeOf(code);
        ctx.save(); ctx.translate(x, y); if (turn) ctx.rotate(turn);
        ctx.drawImage(art[code], -size / 2, -size / 2, size, size); ctx.restore();
      };

      screen();
      ctx.fillStyle = dim(T.dark, 0.47); ctx.fillRect(0, 0, W, H);
      if (dark) { ctx.globalAlpha = dark; ctx.fillStyle = '#08090b'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      world();
      ctx.drawImage(dayBoard, 0, 0, cols, rows);
      if (dark) { ctx.globalAlpha = dark; ctx.drawImage(nightBoard, 0, 0, cols, rows); ctx.globalAlpha = 1; }

      // The move before stays lit until this one lands.
      const old = k > 1 ? acts[k - 2] : null, fade = old ? clamp(1 - (since + 0.05) / 0.25, 0, 1) : 0;
      if (old) square(old.tx, old.ty, old.lit, 0.75 * fade, 0.5, old.size);
      if (a) {
        square(a.fx, a.fy, a.lit, 0.5 * clamp((since + a.slide) / 0.15, 0, 1) * (held ? 0.3 : 1), 0.4, a.size);
        if (since > -0.12) {
          square(a.tx, a.ty, a.lit, clamp((since + 0.12) / 0.12, 0, 1) * 0.95, 0.9, a.size);
          square(a.tx, a.ty, '#ffffff', 0.75 * Math.exp(-Math.max(0, since) * 7) * (since > 0 ? 1 : 0), 0, a.size);
        }
      }
      const check = !a ? game.startCheck : moving ? -1 : a.p.check;
      if (check >= 0) { const [x, y] = spot(check); square(x, y, DANGER, 0.8 + 0.2 * Math.cos(since * 9), 1); }

      if (old && since < 0) drawStrikes(ctx, old.struck, spot, 1, strikeOut(since, a.slide));
      const hit = a && a.hurt.length > 0, back = hit ? comeBack(time, k, since) : 0;
      const slides = new Map(moving && !hit ? a.p.slides : []), before = k ? game.boards[k - 1] : null;
      const away = i => (hit ? i === a.p.from && (moving || back > 0) : moving && (slides.has(i) || a.on.includes(i)));
      for (let i = 0; i < squares; i++) if (board[i] && !isPart(board[i]) && !away(i)) {
        const [x, y] = seat(board[i], i), struckNow = hit && a.hurt.some(h => h[0] === i);
        piece(struckNow && moving ? before[i] : board[i], x + (struckNow ? shake(since) : 0), y);
      }
      if (moving && p < 0.86 && a.took) for (const [q, code] of a.took) piece(code, ...seat(code, q));
      if (a && a.took && since > -0.05 && since < 0.6) { // what it captured is knocked away
        const f = clamp((since + 0.05) / 0.65, 0, 1), dx = a.tx - a.fx, dy = a.ty - a.fy, len = Math.hypot(dx, dy) || 1, e = ease(f) * 1.5;
        ctx.globalAlpha = 1 - f;
        for (const [q, code] of a.took) { const [x, y] = seat(code, q); piece(code, x + (dx / len) * e, y + (dy / len) * e + f * f * 0.5, 1 - 0.25 * f, (dx < 0 ? -1 : 1) * f * 2.6); }
        ctx.globalAlpha = 1;
      }
      if (hit && away(a.p.from)) { // it runs into the mega piece and goes back
        const code = before[a.p.from], e = 0.8 * (moving ? p : back);
        piece(code, a.fx + (a.tx - a.fx) * e, a.fy + (a.ty - a.fy) * e);
      }
      const final = a === acts[last] && n > 1;
      for (const [to, from] of slides) {
        const code = before[from] || board[to], [x0, y0] = seat(code, from), [x1, y1] = seat(code, to), turn = final && to === a.p.to ? TAU * p : 0;
        for (let g = 4; g; g--) { // a faint trail
          const e = glide(1 + since / a.slide - g * 0.05);
          if (p - e < 0.015) continue;
          ctx.globalAlpha = 0.2 * (1 - g / 5);
          piece(code, x0 + (x1 - x0) * e, y0 + (y1 - y0) * e, 1, final && to === a.p.to ? TAU * e : 0);
        }
        ctx.globalAlpha = 1;
        piece(code, x0 + (x1 - x0) * p, y0 + (y1 - y0) * p, 1 + (final ? 0.4 : 0.12) * Math.sin(Math.PI * p), turn);
      }

      screen();
      if (a && since > 0 && OOPS[a.p.mark] && !held) { // mistakes stain the whole picture
        ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.75 * OOPS[a.p.mark] * Math.exp(-since * 2.4);
        ctx.fillStyle = a.color; ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      }
      if (dark) {
        ctx.globalAlpha = 0.42 * dark; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      }
      // Attacked pieces, bright even in the dark.
      if (a && since > 0 && a.struck.length) {
        world();
        ctx.globalAlpha = dark * strikeIn(since); // their squares and the pieces themselves come out of the dark
        if (dark) for (const q of a.struck) { const [x, y] = spot(q), d = look.flipped ? squares - 1 - q : q; ctx.drawImage(dayBoard, (d % cols) * SQ, Math.floor(d / cols) * SQ, SQ, SQ, x - 0.5, y - 0.5, 1, 1); }
        drawStrikes(ctx, a.struck, spot, 1, strikeIn(since));
        ctx.globalAlpha = strikeIn(since);
        for (const q of a.struck) if (!isPart(board[q])) piece(board[q], ...seat(board[q], q));
        ctx.globalAlpha = 1;
        screen();
      }
      if (held) {
        const [x, y] = put(a.tx, a.ty), R = Math.hypot(W, H);
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = held * (0.03 + 0.36 * kick); ctx.fillStyle = a.color; ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = held * (0.22 + 0.55 * kick); ctx.drawImage(fog(a.color), x - R * 0.5, y - R * 0.5, R, R);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
        world(); // the star of the show, back at full brightness
        square(a.tx, a.ty, a.color, held, 0.8 + 0.2 * kick, a.size);
        square(a.tx, a.ty, '#ffffff', 0.5 * kick * held, 0, a.size);
        ctx.globalAlpha = held; for (const [q, code] of a.show) piece(code, ...seat(code, q), 1 + 0.1 * kick); ctx.globalAlpha = 1;
        screen();
      }

      // Sparks thrown out by captures and rated moves.
      if (a && since > 0 && (a.took || a.hurt.length || a.star || a.p.mark)) {
        const f = (held ? q * beat : since) / 0.75, many = a.star ? 26 : a.took || a.hurt.length ? 20 : 10;
        if (f < 1) {
          const [x, y] = put(a.tx, a.ty);
          for (let i = 0; i < many; i++) {
            const w = wobble(k * 31 + i + Math.floor(b) * 7) * TAU, d = z * (0.45 + 1.25 * wobble(k * 17 + i * 3)) * ease(f);
            ctx.globalAlpha = (1 - f) * 0.95; ctx.fillStyle = i % 3 ? a.color : '#fff';
            ctx.beginPath(); ctx.arc(x + Math.cos(w) * d, y + Math.sin(w) * d + z * 0.25 * f * f, z * (0.018 + 0.035 * wobble(i * 7)) * (1 - 0.5 * f), 0, 7); ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }

      const corner = (o, r) => { const [x, y] = put(o.tx + o.size / 2 - 0.02, o.ty - o.size / 2 + 0.02); return [clamp(x, r * 1.2, W - r * 1.2), clamp(y, r * 1.2, H - r * 1.2)]; };
      if (old && old.p.mark && fade > 0) { const r = z * 0.2 * fade; badge(ctx, old, ...corner(old, r), r, 0); }
      if (a && a.p.mark && since > 0) {
        const f = clamp(since / 0.28, 0, 1), pop = f < 1 ? Math.sin(f * Math.PI * 0.62) / Math.sin(0.62 * Math.PI) : 1, r = z * (a.star ? 0.24 : 0.2) * pop * (1 + 0.12 * kick);
        const [x, y] = corner(a, r), ring = held ? q : since / 0.45;
        if (ring < 1) {
          ctx.beginPath(); ctx.arc(x, y, r * (1.1 + 1.5 * ease(ring)), 0, 7);
          ctx.lineWidth = r * 0.22 * (1 - ring) + 1; ctx.strokeStyle = held ? '#fff' : a.color; ctx.globalAlpha = 0.9 * (1 - ring); ctx.stroke(); ctx.globalAlpha = 1;
        }
        badge(ctx, a, x, y, r, held ? kick : 0);
      }
      dust(ctx, t, 0.35 + 0.55 * dark);
      ctx.drawImage(edges, 0, 0, W, H);

      if (a && a.star && since > 0 && since < 0.7) { // the flash as it lands
        const [x, y] = put(a.tx, a.ty), R = Math.hypot(W, H) * 1.3, f = Math.exp(-since * 8);
        ctx.globalAlpha = f; ctx.drawImage(fog('#ffffff'), x - R / 2, y - R / 2, R, R);
        ctx.globalAlpha = 0.55 * f * f; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      }
      const next = k < n ? acts[k] : null; // and a softer one back to daylight
      if (held && next) { const f = clamp(1 - Math.abs(t - leave[k]) / 0.14, 0, 1); ctx.globalAlpha = 0.6 * f; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    }

    function behind(ctx, t, shade) {
      const R = Math.hypot(W, H) * 1.12;
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(0.42 - 0.05 * t); ctx.scale(1 + 0.02 * t, 1 + 0.02 * t);
      ctx.imageSmoothingQuality = 'high'; ctx.drawImage(backdrop, -R / 2, -R / 2, R, R); ctx.restore();
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
    }

    // The two players, side by side. u: 0 to 1 as they arrive, v: 0 to 1 as they leave.
    const tall = H > W * 1.3, size = tall ? W * 0.52 : Math.min(W * 0.4, H * 0.5), midY = H * (tall ? 0.47 : 0.55), topY = H * (tall ? 0.15 : 0.13);
    function versus(ctx, t, u, v) {
      ctx.save();
      ctx.globalAlpha = 1 - v;
      for (const c of [0, 1]) {
        const x = W * (c ? 0.75 : 0.25), dir = c ? 1 : -1, tint = c ? '#2d6cff' : '#19e3d6';
        ctx.save();
        ctx.beginPath(); ctx.rect(c ? W / 2 : 0, 0, W / 2, H); ctx.clip();
        ctx.translate(dir * v * v * W * 0.5, 0);
        behind(ctx, t, c ? 'rgba(10,11,16,0.8)' : T.dark + '6b');
        const R = size * 1.5;
        ctx.globalAlpha = (1 - v) * 0.8 * u; ctx.drawImage(fog(tint), x - R / 2, midY - R / 2, R, R); ctx.globalAlpha = 1 - v;
        const e = ease(u), s = size * (0.94 + 0.02 * t);
        ctx.drawImage(kings[c], x - s / 2, midY - s / 2 + (1 - e) * H * 0.55, s, s);
        ctx.fillStyle = c ? '#b9bac2' : '#fff'; ctx.textAlign = 'center'; ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = U * 2;
        const words = game.names[c].toUpperCase().trim().split(/\s+/), cut = Math.ceil(words.length / 2);
        const lines = words.length > 1 ? [words.slice(0, cut).join(' '), words.slice(cut).join(' ')] : words, y0 = topY - (1 - e) * H * 0.3;
        lines.forEach((l, i) => fitted(ctx, l, x, y0 + i * U * 7, U * 6.4, W / 2 - U * 6));
        const elo = String(game.elos[c] || '');
        if (elo) fitted(ctx, /^-?\d+$/.test(elo) ? elo + ' ELO' : elo.toUpperCase(), x, y0 + lines.length * U * 7 - U * 1.6, U * 3.4, W / 2 - U * 6);
        ctx.restore();
      }
      ctx.fillStyle = '#fff'; ctx.globalAlpha = (1 - v) * 0.9;
      const line = H * ease(u); ctx.fillRect(W / 2 - U * 0.25, (H - line) / 2, U * 0.5, line);
      ctx.restore();
    }

    // The result, after the last big moment. e: seconds since it began.
    function result(ctx, t, e) {
      const R = game.result, won = R.winner, color = won < 0 || won == null ? '#9aa6c9' : acts[last] ? acts[last].color : GOLD, u = ease(clamp((e - 0.15) / 0.5, 0, 1));
      ctx.save();
      behind(ctx, e, 'rgba(8,9,12,0.84)');
      const cy = H * (tall ? 0.36 : 0.3), s = Math.min(W, H) * (tall ? 0.6 : 0.42) * (0.9 + 0.1 * u + 0.015 * e), F = s * 2.1;
      ctx.globalAlpha = 0.75; ctx.drawImage(fog(color), W / 2 - F / 2, cy - F / 2, F, F); ctx.globalAlpha = 1;
      if (won >= 0) ctx.drawImage(kings[won], W / 2 - s / 2, cy - s / 2, s, s);
      else for (const c of [0, 1]) ctx.drawImage(kings[c], W / 2 - s * (c ? 0 : 0.9), cy - s * 0.45, s * 0.9, s * 0.9);
      dust(ctx, t, 0.8);
      ctx.globalAlpha = u; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.shadowColor = color; ctx.shadowBlur = U * 4;
      const y = H * (tall ? 0.6 : 0.64) + (1 - u) * U * 6;
      fitted(ctx, R.title.toUpperCase(), W / 2, y, U * 9, W * 0.88);
      ctx.shadowBlur = 0; ctx.fillStyle = '#c9cad3'; fitted(ctx, R.sub.toUpperCase(), W / 2, y + U * 6, U * 3.2, W * 0.88);
      if (R.acc) {
        ctx.fillStyle = '#9a9ba6'; fitted(ctx, 'ACCURACY', W / 2, y + U * 16.5, U * 2.6, W * 0.3);
        [0, 1].forEach(c => {
          const x = W / 2 + (c ? 1 : -1) * Math.min(W * 0.3, U * 34);
          ctx.fillStyle = '#fff'; fitted(ctx, String(R.acc[c]), x, y + U * 17.5, U * 7, W * 0.3);
          ctx.fillStyle = '#9a9ba6'; fitted(ctx, game.names[c].toUpperCase(), x, y + U * 21.5, U * 2.6, W * 0.32);
        });
      }
      ctx.restore();
      const flash = clamp(1 - e / 0.45, 0, 1);
      if (flash) { ctx.globalAlpha = flash; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      const end = clamp((e - (time.total - time.outro - 0.5)) / 0.45, 0, 1);
      if (end) { ctx.globalAlpha = end; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    }

    const opened = n ? leave[0] : time.drop; // when the players give way to the board
    function draw(ctx, s) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.textBaseline = 'alphabetic';
      if (s.wide) { versus(ctx, 1.5, 1, 0); return; } // the still picture in the clip window
      if (s.t >= time.outro) { result(ctx, s.t, s.t - time.outro); return; }
      if (s.t > opened - 0.4) play(ctx, s);
      if (s.t < opened) versus(ctx, s.t, clamp(s.t / 0.7, 0, 1), clamp((s.t - opened + 0.4) / 0.4, 0, 1));
      const up = clamp((time.outro - s.t) / 0.15, 0, 1);
      if (up < 1) { ctx.globalAlpha = 1 - up; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      fadeToBlack(ctx, closing(time, s.t));
    }
    const sound = { seconds: time.total, drop: time.drop, lands: time.lands, kinds: game.plies.map(p => p.kind) };
    return { W, H, fps: 60, time, sound, at, draw, plies: game.plies };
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
