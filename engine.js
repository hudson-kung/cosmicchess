/*
 * Cosmic Chess engine: full rules, move generation, SAN, and an alpha-beta bot.
 * Everything lives inside CosmicChessModule() so the same source can run on the
 * page and inside a Web Worker (built from a Blob, so it also works from file://).
 *
 * One module plays on one size of board, W squares wide and H high (8 by 8 unless told otherwise).
 * `sized(w, h)` and `forFen(fen)` give the module for another size. They all share one memory of searched positions.
 */
function CosmicChessModule(wide, high, shared) {
  'use strict';

  const W = wide || 8, H = high || 8, N = W * H, MAX_SIDE = 26; // one file for each letter

  const WHITE = 0, BLACK = 1;
  const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  const AMAZON = 7; // moves like a queen and like a knight
  const RIDER = 8; // the knightrider: makes a knight's jump again and again in one direction, until something is in the way
  // Mega pieces stand on 2 by 2 squares and super pieces on 4 by 4. They move all at once, take everything they land on, and are
  // taken whole by a capture on any of their squares. The bottom left square holds the piece's code and gives its place in moves.
  // The others hold a part code, counted from there to the right and then up: 9 + 1 to 3 for a mega piece, 32 + 1 to 15 for a super one.
  // MEGA is the mega knight. It makes a knight's move at its own size: 4 squares one way and 2 to the side, over anything.
  // On a board of 8 rows or columns or fewer that hardly ever fits, so there it can also make a small knight's move, 2 and 1, with its whole body.
  // Mega bishops, rooks and queens slide like the small ones, one square at a time, until they land on something. Diagonally they
  // can also go in steps of their own size, which takes them between two pieces that only touch at the corners. A mega king
  // slides at most 2 squares. It is a king like any other, in check when any of its squares is attacked, but it can't castle.
  // Mega and super pawns go their own length forward, or twice that when they still stand on the first two rows of their own size, and take diagonally,
  // their own length forward and to the side. With fewer rows left they go as far as those. On the last row they turn into a piece
  // on each square there.
  const MEGA = 9, MEGA_PAWN = 13, MEGA_BISHOP = 14, MEGA_ROOK = 15, MEGA_QUEEN = 16, MEGA_KING = 17, SUPER_PAWN = 18, SUPER_PART = 32;
  const TYPES = 48, SPAN = new Uint8Array(64).fill(1), PART = new Uint8Array(64); // by type: how many squares wide a piece is, and which part of it
  for (let t = MEGA; t <= MEGA_KING; t++) { SPAN[t] = 2; if (t < MEGA_PAWN) PART[t] = t - MEGA; }
  for (let i = 0; i < 16; i++) { SPAN[i ? SUPER_PART + i : SUPER_PAWN] = 4; PART[SUPER_PART + i] = i; }
  const isBig = t => SPAN[t] > 1;
  const isPart = t => PART[t] > 0; // one of the squares that only belongs to a big piece
  const isKing = t => t === KING || t === MEGA_KING;
  const isBigPawn = t => t === MEGA_PAWN || t === SUPER_PAWN;
  const F_CAP = 1, F_EP = 2, F_CASTLE = 4, F_DOUBLE = 8, F_BIG = 16; // F_BIG: a mega piece moves or is taken
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const PIECE_CHARS = ' pnbrqkahm???getwjs'; // by type
  const FILES = 'abcdefghijklmnopqrstuvwxyz';

  const mkPiece = (color, type) => (color << 6) | type;
  const colorOf = p => p >> 6;
  const typeOf = p => p & 63;
  const partOf = (piece, i) => (i ? mkPiece(colorOf(piece), (SPAN[typeOf(piece)] === 4 ? SUPER_PART : MEGA) + i) : piece); // what each square of a piece holds

  const moveFrom = m => m & 1023;
  const moveTo = m => (m >> 10) & 1023;
  const movePromo = m => (m >> 20) & 7;
  const moveFlags = m => m >> 23;
  const encode = (from, to, promo, flags) => from | (to << 10) | (promo << 20) | (flags << 23);

  // The row (0 at the top, Black's side) and column of each square.
  const ROW = new Uint8Array(N), COL = new Uint8Array(N);
  for (let sq = 0; sq < N; sq++) { ROW[sq] = (sq / W) | 0; COL[sq] = sq % W; }

  const sqName = sq => FILES[COL[sq]] + (H - ROW[sq]);
  const sqFromName = n => {
    const c = n.charCodeAt(0) - 97, r = H - parseInt(n.slice(1), 10);
    return r >= 0 && r < H && c >= 0 && c < W ? r * W + c : -1;
  };
  // The squares of a piece `n` wide whose bottom left square is `sq`, and of whatever stands on `sq` (its own place first).
  const bigBody = (sq, n = 2) => {
    const body = [];
    for (let i = 0; i < n * n; i++) body.push(sq - ((i / n) | 0) * W + i % n);
    return body;
  };
  const placeOf = (board, sq) => { const t = typeOf(board[sq]), n = SPAN[t], part = PART[t]; return sq - part % n + ((part / n) | 0) * W; };
  const bodyOf = (board, sq) => bigBody(placeOf(board, sq), SPAN[typeOf(board[sq])]);
  // Does a piece `n` wide at `at` stand on `sq`?
  const covers = (at, n, sq) => { const up = ROW[at] - ROW[sq], over = COL[sq] - COL[at]; return up >= 0 && up < n && over >= 0 && over < n; };
  // The flags of a capture of whatever stands on `sq`, by a piece on one square.
  const capture = (board, sq) => (isBig(typeOf(board[sq])) ? F_CAP | F_BIG : F_CAP);
  // 'a10b11q' -> ['a10', 'b11', 'q']
  const uciParts = uci => /^([a-z]\d+)([a-z]\d+)([a-z]?)$/.exec(uci).slice(1);

  // ---- Precomputed attack tables (square 0 = the top left corner, a8 on a normal board) ----
  const KNIGHT_T = [], KING_T = [], RAYS = [], RIDER_RAYS = [];
  const BIG_JUMPS = []; // where a mega knight can land from a square
  const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]; // 0-3 rook, 4-7 bishop
  const KN_OFF = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const onBoard = (r, c) => r >= 0 && r < H && c >= 0 && c < W;
  for (let sq = 0; sq < N; sq++) {
    const r = ROW[sq], c = COL[sq];
    KNIGHT_T[sq] = [];
    for (const [dr, dc] of KN_OFF) if (onBoard(r + dr, c + dc)) KNIGHT_T[sq].push((r + dr) * W + c + dc);
    KING_T[sq] = [];
    const line = ([dr, dc]) => {
      const ray = [];
      let rr = r + dr, cc = c + dc;
      while (onBoard(rr, cc)) { ray.push(rr * W + cc); rr += dr; cc += dc; }
      return ray;
    };
    for (const [dr, dc] of DIRS) if (onBoard(r + dr, c + dc)) KING_T[sq].push((r + dr) * W + c + dc);
    RAYS[sq] = DIRS.map(line);
    RIDER_RAYS[sq] = KN_OFF.map(line);
  }

  const BIG_OFF = [...KN_OFF.map(offset => offset.map(d => d * 2)), ...(Math.min(W, H) <= 8 ? KN_OFF : [])];
  const fits = (r, c, n = 2) => r >= n - 1 && r < H && c >= 0 && c <= W - n; // is there room for a piece `n` wide?
  for (let sq = 0; sq < N; sq++) {
    const r = ROW[sq], c = COL[sq];
    BIG_JUMPS[sq] = fits(r, c) ? BIG_OFF.filter(([dr, dc]) => fits(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * W + c + dc) : [];
  }
  // The directions a big piece slides in ([first, last) of DIRS) and how far.
  const SLIDES = { [MEGA_BISHOP]: [4, 8, MAX_SIDE], [MEGA_ROOK]: [0, 4, MAX_SIDE], [MEGA_QUEEN]: [0, 8, MAX_SIDE], [MEGA_KING]: [0, 8, 2] };

  // Big pawns, `n` wide, by bottom left square, worked out when first needed. room: rows left to go. steps: [where it lands,
  // squares that must be empty], nearest first. takes: where it lands when it captures.
  const PAWN_PLANS = new Map();
  function pawnPlan(color, sq, n) {
    const key = ((sq * 2 + color) << 3) | n, known = PAWN_PLANS.get(key);
    if (known) return known;
    const r = ROW[sq], c = COL[sq], dir = color === WHITE ? -1 : 1, room = color === WHITE ? r - n + 1 : H - 1 - r, plan = { room, steps: [], takes: [] };
    if (room) {
      const front = color === WHITE ? r - n + 1 : r, step = Math.min(n, room), first = color === WHITE ? r >= H - 1 - n : r < 2 * n;
      for (const far of first && room > 2 * n ? [step, 2 * n] : [step]) {
        const path = [];
        for (let i = 1; i <= far; i++) for (let j = 0; j < n; j++) path.push((front + dir * i) * W + c + j);
        plan.steps.push([sq + dir * far * W, path]);
      }
      for (const dc of [-n, n]) if (fits(r + dir * step, c + dc, n)) plan.takes.push((r + dir * step) * W + c + dc);
    }
    PAWN_PLANS.set(key, plan);
    return plan;
  }

  // Castling rights: 1 = white O-O, 2 = white O-O-O, 4 = black O-O, 8 = black O-O-O
  // The king starts right of the middle and the rooks in the corners. It moves two squares towards a rook
  // that is at least three away, and the rook lands on its other side, on any width of board.
  const HOME = [(H - 1) * W + (W >> 1), W >> 1]; // where each colour's king starts
  const CASTLE_ROOKS = [0, 1].map(c => { const row = c === WHITE ? (H - 1) * W : 0; return [row + W - 1, row]; }); // [king's side, queen's side]
  const CASTLES = [W - 1 - (W >> 1) >= 3, (W >> 1) >= 3];
  const CASTLE_MASK = new Array(N).fill(15);
  for (const c of [WHITE, BLACK]) {
    CASTLE_MASK[HOME[c]] &= ~(c === WHITE ? 3 : 12);
    CASTLE_ROOKS[c].forEach((sq, side) => { CASTLE_MASK[sq] &= ~((c === WHITE ? 1 : 4) << side); });
  }

  // ---- Zobrist hashing (two 32-bit halves) ----
  let seed = 0x2545F491;
  function rnd32() {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) | 0;
  }
  const ZP_LO = new Int32Array(128 * N), ZP_HI = new Int32Array(128 * N);
  const keysFor = (types, first) => { for (const color of [WHITE, BLACK]) for (let t = first; t < types; t++) for (let sq = 0, i = mkPiece(color, t) * N; sq < N; sq++, i++) { ZP_LO[i] = rnd32(); ZP_HI[i] = rnd32(); } };
  keysFor(16, 0);
  const ZC_LO = new Int32Array(16), ZC_HI = new Int32Array(16);
  for (let i = 0; i < 16; i++) { ZC_LO[i] = rnd32(); ZC_HI[i] = rnd32(); }
  const ZE_LO = new Int32Array(W), ZE_HI = new Int32Array(W);
  for (let i = 0; i < W; i++) { ZE_LO[i] = rnd32(); ZE_HI[i] = rnd32(); }
  const ZS_LO = rnd32(), ZS_HI = rnd32();
  keysFor(TYPES, 16);

  // The size of the board in a FEN as [width, height], or null if it isn't a board this app can use.
  function sizeOf(fen) {
    const rows = String(fen).trim().split(/\s+/)[0].split('/');
    const wide = rows.map(row => (row.match(/\d+|\D/g) || []).reduce((n, x) => n + (/\d/.test(x) ? +x : 1), 0));
    return rows.length <= MAX_SIDE && wide[0] >= 1 && wide[0] <= MAX_SIDE && wide.every(w => w === wide[0]) ? [wide[0], rows.length] : null;
  }

  class Position {
    constructor(fen) { this.load(fen || START_FEN); }

    load(fen) {
      const parts = fen.trim().split(/\s+/);
      const b = new Int8Array(N), size = sizeOf(fen);
      if (!size || size[0] !== W || size[1] !== H) throw new Error('Bad FEN: ' + fen);
      let sq = 0;
      for (const x of parts[0].match(/\d+|[^\d/]/g)) { // a number is that many empty squares, 10 or more on a wide board
        if (/\d/.test(x)) { sq += +x; continue; }
        const lower = x.toLowerCase();
        const t = PIECE_CHARS.indexOf(lower);
        if (t <= 0) throw new Error('Bad FEN: ' + fen);
        b[sq++] = mkPiece(x === lower ? BLACK : WHITE, t);
      }
      // A mega piece is four letters and a super piece sixteen. Reading from the top left, the first one left over is always the top left of the next.
      const big = [];
      b.forEach((p, i) => { if (isBig(typeOf(p))) big.push(i); });
      this.megas = big.length > 0;
      const left = new Set(big);
      for (const i of big) {
        if (!left.has(i)) continue;
        const piece = b[i], n = SPAN[typeOf(piece)], body = COL[i] <= W - n && ROW[i] <= H - n ? bigBody(i + (n - 1) * W, n) : [];
        if (!body.length || !body.every(q => left.has(q) && b[q] === piece)) throw new Error('Bad FEN: ' + fen);
        body.forEach((q, part) => { left.delete(q); b[q] = partOf(piece, part); });
      }
      this.board = b;
      this.W = W; this.H = H;
      this.E = api; // the module this position belongs to
      this.side = parts[1] === 'b' ? BLACK : WHITE;
      const cs = parts[2] || '-';
      this.castling = (cs.includes('K') ? 1 : 0) | (cs.includes('Q') ? 2 : 0) |
        (cs.includes('k') ? 4 : 0) | (cs.includes('q') ? 8 : 0);
      this.ep = parts[3] && parts[3] !== '-' ? sqFromName(parts[3]) : -1;
      this.halfmove = parseInt(parts[4] || '0', 10) || 0;
      this.fullmove = parseInt(parts[5] || '1', 10) || 1;
      // kingSq is the king that check and checkmate apply to. Custom boards may give a side no king or
      // several: then it is -1 and that side can't be in check. Spare kings are captured like any other
      // piece until one is left, and a side without a king loses when all its pieces are captured.
      this.kingSq = [this.findKing(WHITE), this.findKing(BLACK)];
      this.riders = b.some(p => typeOf(p) === RIDER); // most games have none, and then nothing looks for their attacks
      this.stack = [];
      this.computeHash();
    }

    // The square of `side`'s king if it has exactly one, else -1.
    findKing(side) {
      const k = mkPiece(side, KING), mega = mkPiece(side, MEGA_KING);
      let at = -1;
      for (let i = 0; i < N; i++) if (this.board[i] === k || this.board[i] === mega) { if (at >= 0) return -1; at = i; }
      return at;
    }

    hasPieces(side) {
      for (let i = 0; i < N; i++) if (this.board[i] && colorOf(this.board[i]) === side) return true;
      return false;
    }

    // Allows castling wherever a side's only king and a rook stand on their starting squares.
    grantCastling() {
      this.castling = 0;
      for (const c of [WHITE, BLACK]) {
        if (this.findKing(c) !== HOME[c] || typeOf(this.board[HOME[c]]) !== KING) continue;
        CASTLE_ROOKS[c].forEach((sq, side) => { if (CASTLES[side] && this.board[sq] === mkPiece(c, ROOK)) this.castling |= (c === WHITE ? 1 : 4) << side; });
      }
    }

    computeHash() {
      let lo = 0, hi = 0;
      for (let sq = 0; sq < N; sq++) {
        const p = this.board[sq];
        if (p) { lo ^= ZP_LO[p * N + sq]; hi ^= ZP_HI[p * N + sq]; }
      }
      lo ^= ZC_LO[this.castling]; hi ^= ZC_HI[this.castling];
      if (this.ep >= 0) { lo ^= ZE_LO[COL[this.ep]]; hi ^= ZE_HI[COL[this.ep]]; }
      if (this.side === BLACK) { lo ^= ZS_LO; hi ^= ZS_HI; }
      this.hlo = lo; this.hhi = hi;
    }

    fen() {
      let s = '';
      for (let r = 0; r < H; r++) {
        let empty = 0;
        for (let c = 0; c < W; c++) {
          const p = this.board[r * W + c];
          if (!p) { empty++; continue; }
          if (empty) { s += empty; empty = 0; }
          const ch = PIECE_CHARS[typeOf(isPart(typeOf(p)) ? this.board[placeOf(this.board, r * W + c)] : p)];
          s += colorOf(p) === WHITE ? ch.toUpperCase() : ch;
        }
        if (empty) s += empty;
        if (r < H - 1) s += '/';
      }
      let cs = '';
      if (this.castling & 1) cs += 'K';
      if (this.castling & 2) cs += 'Q';
      if (this.castling & 4) cs += 'k';
      if (this.castling & 8) cs += 'q';
      return `${s} ${this.side === WHITE ? 'w' : 'b'} ${cs || '-'} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.halfmove} ${this.fullmove}`;
    }

    isAttacked(sq, by) {
      if (sq < 0) return false; // a side without a single king is never in check
      const b = this.board, r = ROW[sq], c = COL[sq];
      const pr = by === WHITE ? r + 1 : r - 1;
      if (pr >= 0 && pr < H) {
        const pp = mkPiece(by, PAWN);
        if (c > 0 && b[pr * W + c - 1] === pp) return true;
        if (c < W - 1 && b[pr * W + c + 1] === pp) return true;
      }
      const kn = mkPiece(by, KNIGHT), am = mkPiece(by, AMAZON);
      const kt = KNIGHT_T[sq];
      for (let i = 0; i < kt.length; i++) { const p = b[kt[i]]; if (p === kn || p === am) return true; }
      if (this.riders) {
        const rd = mkPiece(by, RIDER), lines = RIDER_RAYS[sq];
        for (let d = 0; d < 8; d++) {
          const ray = lines[d];
          for (let i = 0; i < ray.length; i++) {
            const p = b[ray[i]];
            if (p) { if (p === rd) return true; break; }
          }
        }
      }
      if (this.megas) {
        for (let at = 0; at < N; at++) {
          const p = b[at], t = typeOf(p);
          if (t >= MEGA && t <= SUPER_PAWN && !isPart(t) && colorOf(p) === by && this.bigHits(at, sq)) return true;
        }
      }
      const kg = mkPiece(by, KING);
      const gt = KING_T[sq];
      for (let i = 0; i < gt.length; i++) if (b[gt[i]] === kg) return true;
      const R = mkPiece(by, ROOK), B = mkPiece(by, BISHOP), Q = mkPiece(by, QUEEN);
      const rays = RAYS[sq];
      for (let d = 0; d < 8; d++) {
        const ray = rays[d];
        for (let i = 0; i < ray.length; i++) {
          const p = b[ray[i]];
          if (p) {
            if (p === Q || p === am || p === (d < 4 ? R : B)) return true;
            break;
          }
        }
      }
      return false;
    }

    // Does `side` have a piece in the n by n squares with this bottom left one? Then its big pieces can't land there.
    ownIn(sq, side, n = 2) {
      const b = this.board;
      for (let up = 0; up < n; up++) for (let q = sq - up * W, end = q + n; q < end; q++) if (b[q] && colorOf(b[q]) === side) return true;
      return false;
    }

    // What is in the way of the big piece at `at` if it slides to `to`: 0 nothing, 1 only pieces it can take, 2 one of its own side.
    inWay(at, to, n) {
      const b = this.board, us = colorOf(b[at]);
      let found = 0;
      for (let up = 0; up < n; up++) for (let q = to - up * W, end = q + n; q < end; q++) {
        if (!b[q] || covers(at, n, q)) continue;
        if (colorOf(b[q]) === us) return 2;
        found = 1;
      }
      return found;
    }
    // Everywhere the sliding big piece at `at` can go, as [where it lands, does it take something].
    bigSlides(at) {
      const t = typeOf(this.board[at]), n = SPAN[t], [d0, d1, far] = SLIDES[t], found = [], r = ROW[at], c = COL[at];
      for (let d = d0; d < d1; d++) {
        const [dr, dc] = DIRS[d];
        let last = 0; // how far it got in steps of one
        for (let step = 1; step <= (d < 4 ? 1 : n); step += n - 1) {
          for (let i = step; i <= far && fits(r + dr * i, c + dc * i, n); i += step) {
            const to = at + (dr * W + dc) * i, way = this.inWay(at, to, n);
            if (way < 2 && (step === 1 || i > last)) found.push([to, way === 1]);
            if (way < 2 && step === 1) last = i;
            if (way) break;
          }
        }
      }
      return found;
    }
    // Could the big piece at `at` take something on `sq`?
    bigHits(at, sq) {
      const p = this.board[at], t = typeOf(p), n = SPAN[t], by = colorOf(p);
      if (!SLIDES[t]) return (t === MEGA ? BIG_JUMPS[at] : pawnPlan(by, at, n).takes).some(to => covers(to, n, sq) && !this.ownIn(to, by, n));
      const [d0, d1, far] = SLIDES[t], r = ROW[at], c = COL[at], up = r - ROW[sq], over = COL[sq] - c;
      for (let d = d0; d < d1; d++) {
        const [dr, dc] = DIRS[d];
        if (dr ? (dr < 0 ? up < 1 : up > n - 2) : up < 0 || up >= n) continue; // the other way
        if (dc ? (dc > 0 ? over < 1 : over > n - 2) : over < 0 || over >= n) continue;
        for (let step = 1; step <= (d < 4 ? 1 : n); step += n - 1) {
          for (let i = step; i <= far && fits(r + dr * i, c + dc * i, n); i += step) {
            const to = at + (dr * W + dc) * i, way = this.inWay(at, to, n);
            if (way === 2) break;
            if (covers(to, n, sq)) return true;
            if (way) break;
          }
        }
      }
      return false;
    }

    // Is the king of `side` attacked, on any of its squares?
    inCheck(side = this.side) {
      const k = this.kingSq[side];
      if (k < 0) return false;
      return typeOf(this.board[k]) === MEGA_KING ? bigBody(k).some(q => this.isAttacked(q, side ^ 1)) : this.isAttacked(k, side ^ 1);
    }

    makeMove(m) {
      const from = m & 1023, to = (m >> 10) & 1023, promo = (m >> 20) & 7, flags = m >> 23;
      if (flags & F_BIG) { this.makeBig(m); return; }
      const b = this.board, us = this.side, them = us ^ 1;
      const piece = b[from];
      let capSq = to, captured = b[to];
      if (flags & F_EP) { capSq = to + (us === WHITE ? W : -W); captured = b[capSq]; }
      this.stack.push({ m, captured, castling: this.castling, ep: this.ep, halfmove: this.halfmove, hlo: this.hlo, hhi: this.hhi, k0: this.kingSq[0], k1: this.kingSq[1] });
      let lo = this.hlo, hi = this.hhi;
      lo ^= ZC_LO[this.castling]; hi ^= ZC_HI[this.castling];
      if (this.ep >= 0) { lo ^= ZE_LO[COL[this.ep]]; hi ^= ZE_HI[COL[this.ep]]; }
      if (captured) { b[capSq] = 0; lo ^= ZP_LO[captured * N + capSq]; hi ^= ZP_HI[captured * N + capSq]; }
      b[from] = 0; lo ^= ZP_LO[piece * N + from]; hi ^= ZP_HI[piece * N + from];
      const placed = promo ? mkPiece(us, promo) : piece;
      b[to] = placed; lo ^= ZP_LO[placed * N + to]; hi ^= ZP_HI[placed * N + to];
      if (this.kingSq[us] === from) this.kingSq[us] = to;
      if (typeOf(captured) === KING) this.kingSq[them] = this.findKing(them); // a spare king was taken
      if (flags & F_CASTLE) {
        const side = to > from ? 0 : 1, rf = CASTLE_ROOKS[us][side], rt = side ? to + 1 : to - 1;
        const rook = b[rf];
        b[rf] = 0; b[rt] = rook;
        lo ^= ZP_LO[rook * N + rf] ^ ZP_LO[rook * N + rt];
        hi ^= ZP_HI[rook * N + rf] ^ ZP_HI[rook * N + rt];
      }
      this.castling &= CASTLE_MASK[from] & CASTLE_MASK[to];
      this.ep = -1;
      if (flags & F_DOUBLE) {
        const c = COL[to], ep = mkPiece(them, PAWN);
        if ((c > 0 && b[to - 1] === ep) || (c < W - 1 && b[to + 1] === ep)) this.ep = (from + to) >> 1;
      }
      lo ^= ZC_LO[this.castling]; hi ^= ZC_HI[this.castling];
      if (this.ep >= 0) { lo ^= ZE_LO[COL[this.ep]]; hi ^= ZE_HI[COL[this.ep]]; }
      this.halfmove = typeOf(piece) === PAWN || captured ? 0 : this.halfmove + 1;
      if (us === BLACK) this.fullmove++;
      this.side = them;
      lo ^= ZS_LO; hi ^= ZS_HI;
      this.hlo = lo; this.hhi = hi;
    }

    // A move with a big piece in it: one that moves, or one that is taken. `was` lists every square it changes, as it was.
    makeBig(m) {
      const from = moveFrom(m), to = moveTo(m), promo = movePromo(m), b = this.board, us = this.side, them = us ^ 1;
      const piece = b[from], n = SPAN[typeOf(piece)], land = bigBody(to, n), was = [];
      this.stack.push({ m, was, castling: this.castling, ep: this.ep, halfmove: this.halfmove, hlo: this.hlo, hhi: this.hhi, k0: this.kingSq[0], k1: this.kingSq[1] });
      const set = (q, p) => { was.push([q, b[q]]); b[q] = p; };
      const struck = new Set(land.filter(q => b[q] && colorOf(b[q]) === them).map(q => placeOf(b, q)));
      for (const s of struck) {
        if (isKing(typeOf(b[s]))) this.kingSq[them] = -2; // a spare king was taken: look again below
        for (const q of bodyOf(b, s)) set(q, 0);
      }
      for (const q of bigBody(from, n)) set(q, 0);
      if (promo) { for (const q of land) if (ROW[q] === (us === WHITE ? 0 : H - 1)) set(q, mkPiece(us, promo)); }
      else land.forEach((q, part) => set(q, partOf(piece, part)));
      if (this.kingSq[us] === from) this.kingSq[us] = to;
      if (this.kingSq[them] === -2) this.kingSq[them] = this.findKing(them);
      for (const [q] of was) this.castling &= CASTLE_MASK[q];
      this.ep = -1;
      this.halfmove = typeOf(piece) === PAWN || isBigPawn(typeOf(piece)) || struck.size ? 0 : this.halfmove + 1;
      if (us === BLACK) this.fullmove++;
      this.side = them;
      this.computeHash();
    }

    undoMove() {
      const u = this.stack.pop();
      if (u.isNull) { this.side ^= 1; this.ep = u.ep; this.halfmove = u.halfmove; this.hlo = u.hlo; this.hhi = u.hhi; return; }
      const m = u.m, from = m & 1023, to = (m >> 10) & 1023, promo = (m >> 20) & 7, flags = m >> 23;
      this.side ^= 1;
      const us = this.side, b = this.board;
      const orig = promo ? mkPiece(us, PAWN) : b[to];
      if (u.was) for (let i = u.was.length - 1; i >= 0; i--) b[u.was[i][0]] = u.was[i][1];
      else {
        b[from] = orig;
        if (flags & F_EP) { b[to] = 0; b[to + (us === WHITE ? W : -W)] = u.captured; }
        else b[to] = u.captured;
      }
      this.kingSq[0] = u.k0; this.kingSq[1] = u.k1;
      if (flags & F_CASTLE) {
        const side = to > from ? 0 : 1, rf = CASTLE_ROOKS[us][side], rt = side ? to + 1 : to - 1;
        b[rf] = b[rt]; b[rt] = 0;
      }
      this.castling = u.castling; this.ep = u.ep; this.halfmove = u.halfmove;
      this.hlo = u.hlo; this.hhi = u.hhi;
      if (us === BLACK) this.fullmove--;
    }

    makeNull() {
      this.stack.push({ isNull: true, ep: this.ep, halfmove: this.halfmove, hlo: this.hlo, hhi: this.hhi });
      let lo = this.hlo, hi = this.hhi;
      if (this.ep >= 0) { lo ^= ZE_LO[COL[this.ep]]; hi ^= ZE_HI[COL[this.ep]]; }
      this.ep = -1;
      this.halfmove++;
      this.side ^= 1;
      this.hlo = lo ^ ZS_LO; this.hhi = hi ^ ZS_HI;
    }
    undoNull() { this.undoMove(); }

    // Pseudo-legal moves. capturesOnly also includes queen promotions.
    genMoves(capturesOnly) {
      const moves = [], b = this.board, us = this.side, them = us ^ 1;
      const addPromos = (from, to, flags, queenOnly) => {
        moves.push(encode(from, to, QUEEN, flags));
        if (!queenOnly) {
          moves.push(encode(from, to, KNIGHT, flags));
          moves.push(encode(from, to, ROOK, flags));
          moves.push(encode(from, to, BISHOP, flags));
        }
      };
      for (let sq = 0; sq < N; sq++) {
        const p = b[sq];
        if (!p || colorOf(p) !== us) continue;
        const t = typeOf(p);
        if (t === PAWN) {
          const dir = us === WHITE ? -W : W;
          const r = ROW[sq], c = COL[sq];
          const promoRow = us === WHITE ? 1 : H - 2, startRow = us === WHITE ? H - 2 : 1;
          const to = sq + dir;
          if (to < 0 || to >= N) continue; // placed on its last row in the editor: it can't move
          if (!b[to]) {
            if (r === promoRow) addPromos(sq, to, 0, capturesOnly);
            else if (!capturesOnly) {
              moves.push(encode(sq, to, 0, 0));
              if (r === startRow && H > 4 && !b[to + dir]) moves.push(encode(sq, to + dir, 0, F_DOUBLE));
            }
          }
          for (let dc = -1; dc <= 1; dc += 2) {
            const cc = c + dc;
            if (cc < 0 || cc >= W) continue;
            const t2 = to + dc, tp = b[t2];
            if (tp && colorOf(tp) === them) {
              const flags = capture(b, t2);
              if (r === promoRow) addPromos(sq, t2, flags, false);
              else moves.push(encode(sq, t2, 0, flags));
            } else if (t2 === this.ep) moves.push(encode(sq, t2, 0, F_CAP | F_EP));
          }
        } else if (t === KNIGHT || t === KING) {
          const tg = t === KNIGHT ? KNIGHT_T[sq] : KING_T[sq];
          for (let i = 0; i < tg.length; i++) {
            const to = tg[i], tp = b[to];
            if (!tp) { if (!capturesOnly) moves.push(encode(sq, to, 0, 0)); }
            else if (colorOf(tp) === them) moves.push(encode(sq, to, 0, capture(b, to)));
          }
          if (t === KING && !capturesOnly) this.genCastles(sq, moves);
        } else if (isPart(t)) { // moves along with the rest of its piece
        } else if (isBig(t)) {
          const n = SPAN[t], plan = isBigPawn(t) && pawnPlan(us, sq, n), go = (to, flags) => {
            if (plan && !pawnPlan(us, to, n).room) addPromos(sq, to, flags, capturesOnly && !(flags & F_CAP));
            else if (!capturesOnly || flags & F_CAP) moves.push(encode(sq, to, 0, flags));
          };
          if (SLIDES[t]) for (const [to, takes] of this.bigSlides(sq)) go(to, takes ? F_CAP | F_BIG : F_BIG);
          else {
            for (const [to, path] of plan ? plan.steps : []) if (path.every(q => !b[q])) go(to, F_BIG);
            for (const to of plan ? plan.takes : BIG_JUMPS[sq]) {
              if (this.ownIn(to, us, n)) continue;
              if (this.ownIn(to, them, n)) go(to, F_CAP | F_BIG);
              else if (!plan) go(to, F_BIG);
            }
          }
        } else {
          if (t === AMAZON) {
            const tg = KNIGHT_T[sq];
            for (let i = 0; i < tg.length; i++) {
              const to = tg[i], tp = b[to];
              if (!tp) { if (!capturesOnly) moves.push(encode(sq, to, 0, 0)); }
              else if (colorOf(tp) === them) moves.push(encode(sq, to, 0, capture(b, to)));
            }
          }
          const rays = t === RIDER ? RIDER_RAYS[sq] : RAYS[sq], d0 = t === BISHOP ? 4 : 0, d1 = t === ROOK ? 4 : 8;
          for (let d = d0; d < d1; d++) {
            const ray = rays[d];
            for (let i = 0; i < ray.length; i++) {
              const to = ray[i], tp = b[to];
              if (!tp) { if (!capturesOnly) moves.push(encode(sq, to, 0, 0)); continue; }
              if (colorOf(tp) === them) moves.push(encode(sq, to, 0, capture(b, to)));
              break;
            }
          }
        }
      }
      return moves;
    }

    genCastles(sq, moves) {
      const b = this.board, us = this.side, them = us ^ 1, cr = this.castling;
      if (sq !== HOME[us] || !(cr & (us === WHITE ? 3 : 12))) return;
      const rook = mkPiece(us, ROOK);
      for (let side = 0; side < 2; side++) {
        const at = CASTLE_ROOKS[us][side], step = side ? -1 : 1;
        if (!CASTLES[side] || !(cr & ((us === WHITE ? 1 : 4) << side)) || b[at] !== rook) continue;
        let clear = true;
        for (let s = sq + step; s !== at; s += step) if (b[s]) { clear = false; break; }
        if (clear && !this.isAttacked(sq, them) && !this.isAttacked(sq + step, them) && !this.isAttacked(sq + 2 * step, them)) {
          moves.push(encode(sq, sq + 2 * step, 0, F_CASTLE));
        }
      }
    }

    legalMoves() {
      const out = [], pseudo = this.genMoves(false);
      for (const m of pseudo) {
        this.makeMove(m);
        if (!this.inCheck(this.side ^ 1)) out.push(m);
        this.undoMove();
      }
      return out;
    }

    isRepetition(times) {
      let count = 0;
      const st = this.stack, n = st.length, lim = Math.min(this.halfmove, n);
      for (let i = 2; i <= lim; i += 2) {
        const e = st[n - i];
        if (e.hlo === this.hlo && e.hhi === this.hhi && ++count >= times) return true;
      }
      return false;
    }

    // Only counts a mega knight that has room to jump.
    hasNonPawn(side) {
      const b = this.board;
      for (let sq = 0; sq < N; sq++) {
        const p = b[sq];
        if (p && colorOf(p) === side) { const t = typeOf(p); if (t !== PAWN && !isKing(t) && !isPart(t) && !isBigPawn(t) && (t !== MEGA || BIG_JUMPS[sq].length)) return true; }
      }
      return false;
    }

    insufficientMaterial() {
      if (this.kingSq[0] < 0 || this.kingSq[1] < 0) return false; // won by captures, not only by mate
      const b = this.board;
      let minors = 0, bishops = [];
      for (let sq = 0; sq < N; sq++) {
        const t = typeOf(b[sq]);
        if (t === PAWN || t === ROOK || t === QUEEN || (t >= AMAZON && !isPart(t))) return false;
        if (t === KNIGHT || t === BISHOP) minors++;
        if (t === BISHOP) bishops.push({ color: colorOf(b[sq]), shade: (ROW[sq] + COL[sq]) & 1 });
      }
      if (minors <= 1) return true;
      if (minors === 2 && bishops.length === 2 && bishops[0].color !== bishops[1].color && bishops[0].shade === bishops[1].shade) return true;
      return false;
    }

    // Full game status, for the UI.
    status() {
      const legal = this.legalMoves();
      const check = this.inCheck();
      if (!legal.length) {
        if (check) return { over: true, result: this.side === WHITE ? '0-1' : '1-0', reason: 'checkmate', winner: this.side ^ 1, check };
        if (!this.hasPieces(this.side)) {
          return { over: true, result: this.side === WHITE ? '0-1' : '1-0', reason: 'capturing everything', winner: this.side ^ 1, check };
        }
        return { over: true, result: '½-½', reason: 'stalemate', winner: -1, check };
      }
      if (this.insufficientMaterial()) return { over: true, result: '½-½', reason: 'insufficient material', winner: -1, check };
      if (this.halfmove >= 100) return { over: true, result: '½-½', reason: '50-move rule', winner: -1, check };
      if (this.isRepetition(2)) return { over: true, result: '½-½', reason: 'threefold repetition', winner: -1, check };
      return { over: false, check, legal };
    }

    san(m, legal) {
      legal = legal || this.legalMoves();
      const from = moveFrom(m), to = moveTo(m), promo = movePromo(m), flags = moveFlags(m);
      const t = typeOf(this.board[from]);
      let s;
      if (flags & F_CASTLE) s = to > from ? 'O-O' : 'O-O-O';
      else if (t === PAWN) {
        s = (flags & F_CAP ? FILES[COL[from]] + 'x' : '') + sqName(to);
        if (promo) s += '=' + 'NBRQ'[promo - 2];
      } else {
        s = PIECE_CHARS[t].toUpperCase();
        const others = legal.filter(o => o !== m && moveTo(o) === to && moveFrom(o) !== from && typeOf(this.board[moveFrom(o)]) === t);
        if (others.length) {
          const sameFile = others.some(o => COL[moveFrom(o)] === COL[from]);
          const sameRank = others.some(o => ROW[moveFrom(o)] === ROW[from]);
          if (!sameFile && FILES[COL[from]] !== 'x') s += FILES[COL[from]]; // 'Nxg7' would read as a capture
          else if (!sameRank) s += H - ROW[from];
          else s += sqName(from);
        }
        if (flags & F_CAP) s += 'x';
        s += sqName(to);
        if (promo) s += '=' + 'NBRQ'[promo - 2]; // a big pawn
      }
      this.makeMove(m);
      if (this.inCheck()) s += this.legalMoves().length ? '+' : '#';
      this.undoMove();
      return s;
    }

    moveFromUci(uci) {
      const [a, z, p] = uciParts(uci), from = sqFromName(a), to = sqFromName(z), promo = p ? PIECE_CHARS.indexOf(p) : 0;
      return this.legalMoves().find(m => moveFrom(m) === from && moveTo(m) === to && movePromo(m) === promo) || 0;
    }
  }

  const toUci = m => sqName(moveFrom(m)) + sqName(moveTo(m)) + (movePromo(m) ? PIECE_CHARS[movePromo(m)] : '');

  function perft(pos, depth) {
    if (depth === 0) return 1;
    let n = 0;
    for (const m of pos.genMoves(false)) {
      pos.makeMove(m);
      if (!pos.inCheck(pos.side ^ 1)) n += perft(pos, depth - 1);
      pos.undoMove();
    }
    return n;
  }

  // ---- Evaluation ----
  // The other squares of a big piece count for nothing, so adding up a board counts each one once.
  // VAL: plain piece values, used for move ordering and by the app (sacrifice detection).
  // The big ones are what they turned out to be worth in games between bots, not the points the app counts for them: bots that
  // believe those give up too much for a big piece and lose far more games.
  const SPARE_KING = 400; // worth of a king that can be captured
  const BIG_VAL = { [MEGA]: 600, [MEGA_PAWN]: 400, [MEGA_BISHOP]: 300, [MEGA_ROOK]: 400, [MEGA_QUEEN]: 600, [SUPER_PAWN]: 250 };
  const values = (list, king, more = {}) => { const all = [...list, ...new Array(TYPES - list.length).fill(0)]; Object.assign(all, BIG_VAL, more); all[KING] = all[MEGA_KING] = king; return all; };
  const VAL = values([0, 100, 320, 330, 500, 900, 0, 1300, 500], 0);
  const VICTIM = values(VAL.slice(0, MEGA), SPARE_KING);
  const SEE_VAL = values(VAL.slice(0, MEGA), 20000);
  // Separate middlegame / endgame values; the score blends them by how much material is left.
  const MG_VAL = values([0, 82, 337, 365, 477, 1025, 0, 1420, 490], 0, { [MEGA_PAWN]: 360 });
  const EG_VAL = values([0, 94, 281, 297, 512, 936, 0, 1290, 480], 0, { [MEGA_PAWN]: 420 });
  const PHASE = [0, 0, 1, 1, 2, 4, 0, 5, 2, 3, 0, 0, 0, 1, 2, 3, 5, 0, 2];
  // A big pawn's bonus by how many steps it is from the last row, where it becomes two queens or more.
  const MEGA_RUN_MG = [0, 170, 70, 25], MEGA_RUN_EG = [0, 330, 150, 60];
  const PST = [null,
    [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
      0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
    [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
      -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
    [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
      -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
    [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
    [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
      0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  ];
  for (let t = 1; t < PST.length; t++) PST[t] = Int16Array.from(PST[t]);
  PST[AMAZON] = PST[QUEEN];
  PST[RIDER] = PST[BISHOP];
  const KING_MG = [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20];
  const KING_EG = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];
  const PAWN_EG_ROW = [0, 30, 20, 12, 6, 2, 0, 0];          // endgame: advanced pawns are worth more
  const PASSED_MG = [0, 5, 10, 15, 25, 45, 70];             // passed pawn bonus by ranks advanced
  const PASSED_EG = [0, 10, 18, 30, 55, 90, 140];
  const MOB_BASE = [0, 0, 4, 7, 7, 14, 0, 19, 6];              // mobility: squares a piece can reach
  const MOB_MG = [0, 0, 4, 5, 2, 1, 0, 1, 5];
  const MOB_EG = [0, 0, 4, 5, 4, 2, 0, 2, 5];
  const ATT_W = [0, 0, 2, 2, 3, 5, 0, 6, 3];                   // weight of attacks near the enemy king

  // The tables above are for 8 by 8. On another size, each square uses the values of the one in the same
  // place there. `along` turns a distance from one end into 0 to 7, the same way from both ends.
  const along = (i, n) => (n < 2 ? 3 : i <= (n - 1) / 2 ? Math.round(i * 7 / (n - 1)) : 7 - Math.round((n - 1 - i) * 7 / (n - 1)));
  // For pawns the start and last rows matter most, so those stay exact and the rows between are spread out.
  const pawnRow = r => (r <= 0 ? 0 : r >= H - 1 ? 7 : H <= 3 ? 1 : 1 + Math.round((r - 1) * 5 / (H - 3)));
  const TABLE_SQ = [new Uint8Array(N), new Uint8Array(N)], PAWN_SQ = [new Uint8Array(N), new Uint8Array(N)]; // by colour
  const centerDist = new Uint8Array(N), centerDist8 = new Uint8Array(N); // steps from the middle; the same, on the scale of an 8 by 8 board
  for (let sq = 0; sq < N; sq++) {
    const r = ROW[sq], c = COL[sq], c8 = along(c, W), off = (i, n) => Math.max(((n + 1) >> 1) - 1 - i, i - (n >> 1));
    TABLE_SQ[WHITE][sq] = along(r, H) * 8 + c8; TABLE_SQ[BLACK][sq] = along(H - 1 - r, H) * 8 + c8;
    PAWN_SQ[WHITE][sq] = pawnRow(r) * 8 + c8; PAWN_SQ[BLACK][sq] = pawnRow(H - 1 - r) * 8 + c8;
    centerDist[sq] = off(r, H) + off(c, W);
    centerDist8[sq] = Math.round(centerDist[sq] * 6 / Math.max(1, off(0, H) + off(0, W)));
  }
  const kingDist = (a, b) => Math.abs(ROW[a] - ROW[b]) + Math.abs(COL[a] - COL[b]);
  const cheb = (a, b) => Math.max(Math.abs(ROW[a] - ROW[b]), Math.abs(COL[a] - COL[b]));
  const toKing = (k, sq) => (k < 0 ? 4 : cheb(k, sq)); // a middling distance when there is no one king
  // Endgame piece-square values: every piece but the rook likes the centre.
  const EG_PST = [];
  for (let t = 0; t <= RIDER; t++) {
    EG_PST.push(new Int16Array(N));
    for (let sq = 0; sq < N; sq++) {
      EG_PST[t][sq] = t === KNIGHT ? (3 - centerDist8[sq]) * 5 : (t === BISHOP || t === QUEEN || t === AMAZON || t === RIDER) ? (3 - centerDist8[sq]) * 3 : 0;
    }
  }

  // Scratch buffers reused by evaluate().
  // pawnAtt / kingZone hold a stamp: a square is marked when it equals the current evaluation's stamp,
  // which avoids clearing the arrays on every call.
  const pawnAtt = [new Int32Array(N), new Int32Array(N)];
  const kingZone = [new Int32Array(N), new Int32Array(N)];
  let evalStamp = 0;
  const pawnsOnFile = [new Int8Array(W), new Int8Array(W)];
  const whiteMaxRow = new Int8Array(W), blackMinRow = new Int8Array(W);
  const E_BISHOPS = new Int32Array(2), E_MAT = new Int32Array(2), E_PAWNS = new Int32Array(2), E_QUEENS = new Int32Array(2);
  const E_ATT = new Int32Array(2), E_ATTACKERS = new Int32Array(2);

  function evaluate(pos) {
    const b = pos.board;
    let mg = 0, eg = 0, phase = 0, heavy = 0, minors = 0;
    const bishops = E_BISHOPS, mat = E_MAT, pawns = E_PAWNS, queens = E_QUEENS;
    bishops[0] = bishops[1] = mat[0] = mat[1] = pawns[0] = pawns[1] = queens[0] = queens[1] = 0;
    const stamp = ++evalStamp;
    const oneKingEach = pos.kingSq[0] >= 0 && pos.kingSq[1] >= 0;
    // A mega king counts as standing on its square nearest its own side, so that both colours score alike.
    const mega = k => k >= 0 && typeOf(b[k]) === MEGA_KING, king0 = pos.kingSq[0], king1 = pos.kingSq[1] - (mega(pos.kingSq[1]) ? W : 0);
    let bShade = -1, sameShade = false;
    const pa0 = pawnAtt[0], pa1 = pawnAtt[1], pf0 = pawnsOnFile[0], pf1 = pawnsOnFile[1];
    for (let f = 0; f < W; f++) { pf0[f] = 0; pf1[f] = 0; whiteMaxRow[f] = -1; blackMinRow[f] = H; }

    // Pass 1: material, game phase, pawn files and pawn attacks.
    for (let sq = 0; sq < N; sq++) {
      const p = b[sq];
      if (!p) continue;
      const t = typeOf(p), col = colorOf(p);
      if (isPart(t)) continue;
      if (isKing(t)) { if (pos.kingSq[col] < 0) mat[col] += SPARE_KING; if (t === MEGA_KING) heavy++; continue; } // a mega king can win on its own
      phase += PHASE[t];
      mat[col] += VAL[t];
      if (t === PAWN) {
        pawns[col]++; heavy++;
        const r = ROW[sq], c = COL[sq];
        if (col === WHITE) {
          pf0[c]++; if (r > whiteMaxRow[c]) whiteMaxRow[c] = r;
          if (c > 0) pa0[sq - W - 1] = stamp;
          if (c < W - 1) pa0[sq - W + 1] = stamp;
        } else {
          pf1[c]++; if (r < blackMinRow[c]) blackMinRow[c] = r;
          if (c > 0) pa1[sq + W - 1] = stamp;
          if (c < W - 1) pa1[sq + W + 1] = stamp;
        }
      } else if (t === ROOK || t === QUEEN || t >= AMAZON) { heavy++; if (t === QUEEN || t === AMAZON || t === MEGA_QUEEN) queens[col]++; }
      else {
        minors++;
        if (t === BISHOP) {
          bishops[col]++;
          const shade = (ROW[sq] + COL[sq]) & 1;
          sameShade = bShade === shade; bShade = shade;
        }
      }
    }
    if (oneKingEach && !heavy && minors <= 1) return 0;
    if (oneKingEach && !heavy && minors === 2 && bishops[0] === 1 && bishops[1] === 1 && sameShade) return 0;

    for (let col = 0; col < 2; col++) {
      const kz = kingZone[col], k = pos.kingSq[col];
      if (k < 0) continue;
      for (const q of bodyOf(b, k)) {
        kz[q] = stamp;
        const kt = KING_T[q];
        for (let i = 0; i < kt.length; i++) kz[kt[i]] = stamp;
      }
    }
    const att = E_ATT, attackers = E_ATTACKERS;
    att[0] = att[1] = attackers[0] = attackers[1] = 0;

    // Pass 2: piece-square values, pawn structure, mobility, rooks, king shelter.
    for (let sq = 0; sq < N; sq++) {
      const p = b[sq];
      if (!p) continue;
      const t = typeOf(p), col = colorOf(p), sign = col === WHITE ? 1 : -1;
      const idx = t === PAWN ? PAWN_SQ[col][sq] : TABLE_SQ[col][sq], r = ROW[sq], c = COL[sq];
      if (t === PAWN) {
        mg += sign * (MG_VAL[PAWN] + PST[PAWN][idx]);
        eg += sign * (EG_VAL[PAWN] + PAWN_EG_ROW[idx >> 3]);
        const own = col === WHITE ? pf0 : pf1;
        if (own[c] > 1) { mg -= sign * 5; eg -= sign * 12; }
        if ((c === 0 || !own[c - 1]) && (c === W - 1 || !own[c + 1])) { mg -= sign * 10; eg -= sign * 12; }
        const f0 = c > 0 ? c - 1 : 0, f1 = c < W - 1 ? c + 1 : c;
        let passed = idx > 7; // not when stuck on the last row
        if (col === WHITE) { for (let f = f0; f <= f1; f++) if (blackMinRow[f] < r) { passed = false; break; } }
        else { for (let f = f0; f <= f1; f++) if (whiteMaxRow[f] > r) { passed = false; break; } }
        if (passed) {
          const rr = 7 - (idx >> 3); // ranks advanced
          const front = col === WHITE ? sq - W : sq + W;
          mg += sign * PASSED_MG[rr];
          let e = PASSED_EG[rr] + (((toKing(col ? king0 : king1, front) * 5 - toKing(col ? king1 : king0, front) * 2) * rr / 3) | 0);
          if (b[front]) e -= (PASSED_EG[rr] / 3) | 0;
          eg += sign * e;
        }
      } else if (isKing(t) && pos.kingSq[col] < 0) {
        const v = SPARE_KING + (3 - centerDist8[t === MEGA_KING && col === BLACK ? sq - W : sq]) * 8;
        mg += sign * v; eg += sign * v;
      } else if (isKing(t)) {
        const at = t === MEGA_KING && col === BLACK ? TABLE_SQ[col][sq - W] : idx;
        mg += sign * KING_MG[at]; eg += sign * KING_EG[at];
        if (t === KING && ((col === WHITE && r >= H - 2) || (col === BLACK && r <= 1))) {
          const ownP = mkPiece(col, PAWN), step = col === WHITE ? -W : W;
          for (let f = Math.max(0, c - 1); f <= Math.min(W - 1, c + 1); f++) {
            const one = sq + step + (f - c), two = one + step;
            if (b[one] === ownP) continue;
            mg -= sign * (two >= 0 && two < N && b[two] === ownP ? 8 : 20);
          }
        }
      } else if (t >= MEGA) {
        if (isPart(t)) continue;
        const n = SPAN[t], plan = isBigPawn(t) && pawnPlan(col, sq, n), body = bigBody(sq, n);
        const enemyPA = col === WHITE ? pa1 : pa0, ekz = kingZone[col ^ 1];
        const landings = SLIDES[t] ? pos.bigSlides(sq).map(slide => slide[0]) : (plan ? plan.takes : BIG_JUMPS[sq]).filter(to => !pos.ownIn(to, col, n));
        let mob = 0, hits = 0, place = 0;
        for (const q of body) place += (3 - centerDist8[q]) * 2;
        for (const to of landings) {
          let safe = true;
          for (const q of bigBody(to, n)) { if (enemyPA[q] === stamp) safe = false; if (ekz[q] === stamp) hits++; }
          if (safe) mob++;
        }
        if (plan) {
          const steps = Math.ceil(plan.room / n), free = steps > 0 && plan.steps[0][1].every(q => !b[q]), much = (free ? 1 : 0.5) * n / 2;
          mg += sign * (((MEGA_RUN_MG[steps] || 0) * much | 0) - (free ? 0 : 20));
          eg += sign * (((MEGA_RUN_EG[steps] || 0) * much | 0) - (free ? 0 : 20));
        }
        const base = plan ? 1 : { [MEGA]: 3, [MEGA_BISHOP]: 5, [MEGA_ROOK]: 6, [MEGA_QUEEN]: 11 }[t];
        mg += sign * (MG_VAL[t] + place + 3 * (mob - base));
        eg += sign * (EG_VAL[t] + place + 3 * (mob - base));
        if (hits) { att[col] += Math.min(hits, 6) * 2; attackers[col]++; }
      } else {
        mg += sign * (MG_VAL[t] + PST[t][idx]);
        eg += sign * (EG_VAL[t] + EG_PST[t][sq]);
        const enemyPA = col === WHITE ? pa1 : pa0, ekz = kingZone[col ^ 1];
        let mob = 0, hits = 0;
        if (t === KNIGHT || t === AMAZON) {
          const kt = KNIGHT_T[sq];
          for (let i = 0; i < kt.length; i++) {
            const to = kt[i], q = b[to];
            if (q && colorOf(q) === col) continue;
            if (enemyPA[to] !== stamp) mob++;
            if (ekz[to] === stamp) hits++;
          }
        }
        if (t !== KNIGHT) {
          const rays = t === RIDER ? RIDER_RAYS[sq] : RAYS[sq], d0 = t === BISHOP ? 4 : 0, d1 = t === ROOK ? 4 : 8;
          for (let d = d0; d < d1; d++) {
            const ray = rays[d];
            for (let i = 0; i < ray.length; i++) {
              const to = ray[i], q = b[to];
              if (q && colorOf(q) === col) break;
              if (enemyPA[to] !== stamp) mob++;
              if (ekz[to] === stamp) hits++;
              if (q) break;
            }
          }
        }
        mg += sign * MOB_MG[t] * (mob - MOB_BASE[t]);
        eg += sign * MOB_EG[t] * (mob - MOB_BASE[t]);
        if (hits) { att[col] += hits * ATT_W[t]; attackers[col]++; }
        if (t === ROOK) {
          const ownF = (col === WHITE ? pf0 : pf1)[c], oppF = (col === WHITE ? pf1 : pf0)[c];
          if (!ownF) { if (!oppF) { mg += sign * 25; eg += sign * 10; } else { mg += sign * 12; eg += sign * 6; } }
          if ((col === WHITE && r === 1) || (col === BLACK && r === H - 2)) { mg += sign * 10; eg += sign * 20; }
        }
      }
    }
    // King safety: several pieces (with a queen) bearing down on the king's squares.
    for (let col = 0; col < 2; col++) {
      if (attackers[col] >= 2 && queens[col]) {
        const u = att[col];
        mg += (col === WHITE ? 1 : -1) * Math.min(500, (u * u / 2) | 0);
      }
    }
    if (bishops[0] >= 2) { mg += 30; eg += 50; }
    if (bishops[1] >= 2) { mg -= 30; eg -= 50; }
    if (phase > 24) phase = 24;
    let s = ((mg * phase + eg * (24 - phase)) / 24) | 0;

    const diff = mat[0] - mat[1];
    if (diff && oneKingEach) {
      const w = diff > 0 ? WHITE : BLACK;
      // Without pawns, a small material edge (rook v bishop etc.) is usually a draw.
      if (pawns[w] === 0 && Math.abs(diff) < 400) s = (s / 4) | 0;
      // Mop-up: help the stronger side drive a bare king to the edge and deliver mate.
      else if (Math.abs(diff) >= 300 && phase <= 8 && pawns[w ^ 1] === 0) {
        const bonus = 10 * centerDist[w ? king0 : king1] + 4 * (W + H - 2 - kingDist(king0, king1));
        s += w === WHITE ? bonus : -bonus;
      }
    }
    return (pos.side === WHITE ? s : -s) + 10; // +10: having the move is worth a little
  }

  // ---- Static exchange evaluation: material won or lost by a capture sequence on one square ----
  function cheapestAttackerSq(pos, sq, by) {
    const b = pos.board, r = ROW[sq], c = COL[sq];
    const pr = by === WHITE ? r + 1 : r - 1;
    if (pr >= 0 && pr < H) {
      const pp = mkPiece(by, PAWN);
      if (c > 0 && b[pr * W + c - 1] === pp) return pr * W + c - 1;
      if (c < W - 1 && b[pr * W + c + 1] === pp) return pr * W + c + 1;
    }
    const kn = mkPiece(by, KNIGHT), kt = KNIGHT_T[sq];
    for (let i = 0; i < kt.length; i++) if (b[kt[i]] === kn) return kt[i];
    let best = -1, bestV = 1e9;
    const am = mkPiece(by, AMAZON);
    for (let i = 0; i < kt.length; i++) if (b[kt[i]] === am) { best = kt[i]; bestV = SEE_VAL[AMAZON]; break; }
    for (let d = 0; pos.riders && d < 8; d++) {
      const at = RIDER_RAYS[sq][d].find(s => b[s]);
      if (at !== undefined && b[at] === mkPiece(by, RIDER) && SEE_VAL[RIDER] < bestV) { best = at; bestV = SEE_VAL[RIDER]; }
    }
    for (let d = 0; d < 8; d++) {
      const ray = RAYS[sq][d];
      for (let i = 0; i < ray.length; i++) {
        const p = b[ray[i]];
        if (!p) continue;
        if (colorOf(p) === by) {
          const t = typeOf(p);
          const ok = t === QUEEN || t === AMAZON || (d < 4 ? t === ROOK : t === BISHOP) || (t === KING && i === 0);
          if (ok && SEE_VAL[t] < bestV) { best = ray[i]; bestV = SEE_VAL[t]; }
        }
        break;
      }
    }
    return best;
  }
  const seeVal = (pos, p) => (isKing(typeOf(p)) && pos.kingSq[colorOf(p)] < 0 ? SPARE_KING : SEE_VAL[typeOf(p)]);
  // What a move takes, by the given piece values. A big piece can take several pieces at once.
  function taken(pos, m, worth) {
    const b = pos.board, to = moveTo(m), flags = moveFlags(m);
    if (!(flags & F_BIG)) return worth[flags & F_EP ? PAWN : typeOf(b[to])];
    let sum = 0;
    for (const s of new Set(landing(pos, m).map(q => placeOf(b, q)))) sum += isKing(typeOf(b[s])) && worth === SEE_VAL ? seeVal(pos, b[s]) : worth[typeOf(b[s])];
    return sum;
  }
  // The squares a move lands on.
  const landing = (pos, m) => bigBody(moveTo(m), SPAN[typeOf(pos.board[moveFrom(m)])]);
  // see() with big pieces on the board, by playing the captures out: the cheapest piece takes back each time, if that pays.
  function seeBig(pos, m) {
    const gain = taken(pos, m, SEE_VAL), on = landing(pos, m);
    let back = 0, least = Infinity, lost = 0;
    pos.makeMove(m);
    for (const r of pos.genMoves(true)) {
      if (!(moveFlags(r) & F_CAP)) continue;
      const v = SEE_VAL[typeOf(pos.board[moveFrom(r)])];
      if (v < least && landing(pos, r).some(q => on.includes(q))) { back = r; least = v; }
    }
    if (back) lost = Math.max(0, seeBig(pos, back));
    pos.undoMove();
    return gain - lost;
  }
  const SEE_GAIN = new Int32Array(40), SEE_REMOVED = new Int32Array(80);
  function see(pos, m) {
    if (pos.megas) return seeBig(pos, m);
    const b = pos.board, from = moveFrom(m), to = moveTo(m), flags = moveFlags(m), promo = movePromo(m);
    let nRem = 0;
    const remove = s => { SEE_REMOVED[nRem++] = s; SEE_REMOVED[nRem++] = b[s]; b[s] = 0; };
    SEE_GAIN[0] = flags & F_EP ? SEE_VAL[PAWN] : seeVal(pos, b[to]);
    let onSquare = promo ? SEE_VAL[promo] : seeVal(pos, b[from]);
    remove(from);
    if (flags & F_EP) remove(to + (pos.side === WHITE ? W : -W));
    let side = pos.side ^ 1, d = 0;
    for (;;) {
      const s = cheapestAttackerSq(pos, to, side);
      if (s < 0 || d >= 38) break;
      d++;
      SEE_GAIN[d] = onSquare - SEE_GAIN[d - 1];
      if (Math.max(-SEE_GAIN[d - 1], SEE_GAIN[d]) < 0) break;
      onSquare = seeVal(pos, b[s]);
      remove(s);
      side ^= 1;
    }
    for (let k = d; k > 0; k--) SEE_GAIN[k - 1] = -Math.max(-SEE_GAIN[k - 1], SEE_GAIN[k]);
    for (let i = nRem - 2; i >= 0; i -= 2) b[SEE_REMOVED[i]] = SEE_REMOVED[i + 1];
    return SEE_GAIN[0];
  }

  // ---- Search ----
  const MATE = 100000, INF = 1000000, MATE_BOUND = MATE - 1000, MAX_PLY = 100;
  const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  // The memory is shared between board sizes and wiped when another size starts using it.
  const table = shared || { user: null, key: new Int32Array(TT_SIZE), move: new Int32Array(TT_SIZE), score: new Int32Array(TT_SIZE),
    depth: new Int8Array(TT_SIZE), flag: new Uint8Array(TT_SIZE), modules: new Map(), histories: [] };
  const ttKey = table.key, ttMove = table.move, ttScore = table.score, ttDepth = table.depth, ttFlag = table.flag; // flag 0 = empty, 1 exact, 2 lower, 3 upper
  const killers = [];
  for (let i = 0; i < 128; i++) killers.push([0, 0]);
  const history = new Int32Array(128 * N);
  table.histories = [table.histories[0], ...table.histories.slice(1).slice(-4), history].filter(Boolean);
  const LMR = [];
  for (let d = 0; d < 64; d++) {
    LMR.push(new Int8Array(64));
    for (let n = 1; n < 64; n++) LMR[d][n] = d && n ? Math.floor(0.8 + Math.log(d) * Math.log(n) / 2.4) : 0;
  }
  const LMP_LIMIT = [0, 6, 9, 14, 21];

  const S = { nodes: 0, deadline: 0, stop: false, rootBest: 0, rootScore: 0, exclude: 0, qMax: MAX_PLY, extMax: MAX_PLY };

  // Custom boards can hold huge armies, where capture and check sequences branch so much that even a
  // one-move search never finishes. With 8 or more queens, or more than 20 pieces besides pawns, those
  // sequences are cut short; ordinary games (16 at most) search exactly as before.
  function setLimits(pos) {
    if (table.user !== api) { if (table.user) ttFlag.fill(0); table.user = api; }
    let queens = 0, pieces = 0;
    for (let sq = 0; sq < N; sq++) {
      const t = typeOf(pos.board[sq]);
      if (t === QUEEN || t === AMAZON) queens++;
      if (t > PAWN && !isPart(t)) pieces++;
    }
    const level = queens >= 14 || pieces > 30 ? 2 : queens >= 8 || pieces > 20 ? 1 : 0;
    S.qMax = [MAX_PLY, 3, 1][level];
    S.extMax = [MAX_PLY, 4, 2][level];
  }

  // Last resort when time runs out before a one-move search is done: the best move by a static look,
  // counting what the opponent's best capture wins back.
  function quickPick(pos, legal, exclude) {
    let best = 0, score = -INF;
    for (const m of legal) {
      if (m === exclude) continue;
      pos.makeMove(m);
      let s = -evaluate(pos), loss = 0;
      const replies = pos.genMoves(true);
      if ((pos.inCheck() && !pos.legalMoves().length) || !pos.hasPieces(pos.side)) s = MATE - 1;
      else for (const r of replies) if (moveFlags(r) & F_CAP) loss = Math.max(loss, see(pos, r));
      pos.undoMove();
      if (s - loss > score) { score = s - loss; best = m; }
    }
    return { best, score };
  }

  function clearTT() { ttFlag.fill(0); table.histories.forEach(h => h.fill(0)); }

  function addHistory(i, bonus) {
    history[i] += bonus - ((history[i] * Math.abs(bonus)) / 16384 | 0);
  }

  function orderScore(pos, m, ttm, ply) {
    if (m === ttm) return 10000000;
    const flags = moveFlags(m), promo = movePromo(m);
    if (flags & F_CAP) {
      const prize = taken(pos, m, VICTIM);
      const attacker = typeOf(pos.board[moveFrom(m)]);
      const mvvlva = prize * 10 - VAL[attacker] / 10 + (promo === QUEEN ? 9000 : 0);
      if (VAL[attacker] <= prize || promo === QUEEN) return 2000000 + mvvlva;
      const s = see(pos, m);
      return s >= 0 ? 2000000 + mvvlva : -1000000 + s; // losing captures go after the quiet moves
    }
    if (promo === QUEEN) return 1900000;
    const k = killers[ply];
    if (m === k[0]) return 1800000;
    if (m === k[1]) return 1700000;
    return history[pos.board[moveFrom(m)] * N + moveTo(m)];
  }

  function pickNext(moves, scores, i) {
    let best = i;
    for (let j = i + 1; j < moves.length; j++) if (scores[j] > scores[best]) best = j;
    if (best !== i) {
      const tm = moves[i]; moves[i] = moves[best]; moves[best] = tm;
      const ts = scores[i]; scores[i] = scores[best]; scores[best] = ts;
    }
    return moves[i];
  }

  const CLOCK_EVERY = N > 100 ? 127 : 2047; // positions between looks at the clock; big boards take longer over each one
  function timeUp() {
    if ((++S.nodes & CLOCK_EVERY) === 0 && Date.now() > S.deadline) S.stop = true;
    return S.stop;
  }

  function quiesce(pos, alpha, beta, ply, qd = 0) {
    if (timeUp()) return 0;
    if (ply >= MAX_PLY - 1 || qd >= S.qMax) return evaluate(pos);
    const inCheck = pos.inCheck();
    let stand = -INF;
    if (!inCheck) {
      stand = evaluate(pos);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
    }
    // In check every move is searched (escapes); otherwise only captures and queen promotions.
    const moves = pos.genMoves(!inCheck);
    const scores = moves.map(m => (moveFlags(m) & F_CAP ? taken(pos, m, VICTIM) * 10 - VAL[typeOf(pos.board[moveFrom(m)])] / 10 : 0));
    let legal = 0, best = stand;
    for (let i = 0; i < moves.length; i++) {
      const m = pickNext(moves, scores, i);
      if (!inCheck && !movePromo(m)) {
        const prize = taken(pos, m, VICTIM);
        if (stand + prize + 200 <= alpha) continue;                       // can't raise alpha
        if (VAL[typeOf(pos.board[moveFrom(m)])] > prize && see(pos, m) < 0) continue; // loses material
      }
      pos.makeMove(m);
      if (pos.inCheck(pos.side ^ 1)) { pos.undoMove(); continue; }
      legal++;
      const s = -quiesce(pos, -beta, -alpha, ply + 1, qd + 1);
      pos.undoMove();
      if (S.stop) return 0;
      if (s > best) best = s;
      if (s >= beta) return s;
      if (s > alpha) alpha = s;
    }
    if (inCheck && !legal) return -MATE + ply;
    return best;
  }

  function negamax(pos, depth, alpha, beta, ply, allowNull) {
    if (timeUp()) return 0;
    const pvNode = beta - alpha > 1;
    if (ply > 0) {
      if (pos.halfmove >= 100 || pos.isRepetition(1)) return 0;
      alpha = Math.max(alpha, -MATE + ply);
      beta = Math.min(beta, MATE - ply - 1);
      if (alpha >= beta) return alpha;
    }
    const inCheck = pos.inCheck();
    if (inCheck && ply < S.extMax) depth++;
    if (depth <= 0 || ply >= MAX_PLY - 1) return quiesce(pos, alpha, beta, ply);

    const idx = pos.hlo & TT_MASK;
    let ttm = 0;
    if (ttFlag[idx] && ttKey[idx] === pos.hhi) {
      ttm = ttMove[idx];
      if (ply > 0 && !pvNode && ttDepth[idx] >= depth) {
        let s = ttScore[idx];
        if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
        const f = ttFlag[idx];
        if (f === 1 || (f === 2 && s >= beta) || (f === 3 && s <= alpha)) return s;
      }
    }

    const staticEval = inCheck ? -INF : evaluate(pos);
    if (!pvNode && !inCheck && Math.abs(beta) < MATE_BOUND) {
      // Reverse futility: so far above beta that a shallow search won't change the verdict.
      if (depth <= 6 && staticEval - 90 * depth >= beta) return staticEval;
      // Null move: if passing still beats beta, this position is good enough to cut.
      if (allowNull && depth >= 3 && staticEval >= beta && pos.hasNonPawn(pos.side)) {
        const R = 3 + ((depth / 6) | 0) + Math.min(3, ((staticEval - beta) / 200) | 0);
        pos.makeNull();
        const s = -negamax(pos, depth - 1 - R, -beta, -beta + 1, ply + 1, false);
        pos.undoNull();
        if (S.stop) return 0;
        if (s >= beta) return s >= MATE_BOUND ? beta : s;
      }
    }
    // No stored best move to try first: search a little shallower.
    if (depth >= 4 && !ttm) depth--;

    const moves = pos.genMoves(false);
    const scores = moves.map(m => orderScore(pos, m, ttm, ply));
    const futile = !pvNode && !inCheck && depth <= 3 && Math.abs(alpha) < MATE_BOUND && staticEval + 100 + 120 * depth <= alpha;
    const k = killers[ply];
    const origAlpha = alpha, quiets = [];
    let best = -INF, bestMove = 0, legal = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = pickNext(moves, scores, i);
      if (ply === 0 && m === S.exclude) continue;
      const flags = moveFlags(m), promo = movePromo(m);
      const quiet = !(flags & F_CAP) && !promo;
      if (ply > 0 && best > -MATE_BOUND && !inCheck) {
        // Late move pruning: at shallow depth, quiet moves this far down the list rarely matter.
        if (quiet && !pvNode && depth <= 4 && legal >= LMP_LIMIT[depth]) continue;
        // Captures that lose material are skipped near the leaves.
        if (!quiet && !pvNode && depth <= 3 && scores[i] < 0 && scores[i] + 1000000 < -100 * depth) continue;
      }
      pos.makeMove(m);
      if (pos.inCheck(pos.side ^ 1)) { pos.undoMove(); continue; }
      legal++;
      const givesCheck = pos.inCheck();
      if (futile && quiet && !givesCheck && legal > 1) { pos.undoMove(); continue; }
      const hIdx = pos.board[moveTo(m)] * N + moveTo(m);
      let s;
      if (legal === 1) s = -negamax(pos, depth - 1, -beta, -alpha, ply + 1, true);
      else {
        let r = 0;
        if (depth >= 3 && quiet && !givesCheck && !inCheck) {
          r = LMR[Math.min(depth, 63)][Math.min(legal, 63)];
          if (pvNode) r--;
          if (m === k[0] || m === k[1]) r--;
          const h = history[hIdx];
          if (h > 4000) r--; else if (h < -4000) r++;
          r = Math.max(0, Math.min(r, depth - 2));
        }
        s = -negamax(pos, depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && r > 0) s = -negamax(pos, depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && s < beta) s = -negamax(pos, depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.undoMove();
      if (S.stop) return 0;
      if (s > best) { best = s; bestMove = m; }
      if (s > alpha) {
        alpha = s;
        if (ply === 0) { S.rootBest = m; S.rootScore = s; }
        if (alpha >= beta) {
          if (quiet) {
            if (k[0] !== m) { k[1] = k[0]; k[0] = m; }
            const bonus = Math.min(depth * depth, 1200);
            addHistory(pos.board[moveFrom(m)] * N + moveTo(m), bonus);
            for (const q of quiets) addHistory(pos.board[moveFrom(q)] * N + moveTo(q), -bonus);
          }
          break;
        }
      }
      if (quiet) quiets.push(m);
    }
    if (!legal) return inCheck || !pos.hasPieces(pos.side) ? -MATE + ply : 0;

    let store = best;
    if (store > MATE_BOUND) store += ply; else if (store < -MATE_BOUND) store -= ply;
    ttKey[idx] = pos.hhi; ttMove[idx] = bestMove; ttScore[idx] = store;
    ttDepth[idx] = depth; ttFlag[idx] = best <= origAlpha ? 3 : best >= beta ? 2 : 1;
    return best;
  }

  /**
   * Iterative deepening with aspiration windows. Returns { best, score, depth }.
   * softMs: don't start a new depth after this long; S.deadline is the hard stop.
   */
  function iterate(pos, maxDepth, softMs, start) {
    let best = 0, score = 0, reached = 0;
    for (let d = 1; d <= maxDepth; d++) {
      let delta = 30, lo = -INF, hi = INF;
      if (d >= 5 && Math.abs(score) < MATE_BOUND) { lo = score - delta; hi = score + delta; }
      let s;
      for (;;) {
        S.rootBest = 0;
        s = negamax(pos, d, lo, hi, 0, true);
        if (S.stop) break;
        if (s <= lo) { lo = delta > 500 ? -INF : lo - delta; delta *= 2; continue; }
        if (s >= hi) { if (S.rootBest) best = S.rootBest; hi = delta > 500 ? INF : hi + delta; delta *= 2; continue; }
        break;
      }
      if (S.stop) {
        // A move that beat the previous best during the unfinished depth is still trusted.
        if (S.rootBest) { best = S.rootBest; score = S.rootScore; }
        break;
      }
      if (S.rootBest) best = S.rootBest;
      if (!best) break;
      score = s; reached = d;
      if (Math.abs(s) > MATE_BOUND) break;
      if (Date.now() - start > softMs) break;
    }
    return { best, score, depth: reached };
  }

  // Tiny opening book so the stronger bots don't play the same game every time.
  const BOOK = {
    '': ['e2e4', 'd2d4', 'c2c4', 'g1f3'],
    'e2e4': ['e7e5', 'c7c5', 'e7e6', 'c7c6'],
    'd2d4': ['d7d5', 'g8f6'],
    'c2c4': ['e7e5', 'g8f6', 'c7c5'],
    'g1f3': ['d7d5', 'g8f6'],
    'e2e4 e7e5': ['g1f3'],
    'e2e4 e7e5 g1f3': ['b8c6'],
    'e2e4 e7e5 g1f3 b8c6': ['f1b5', 'f1c4', 'd2d4'],
    'e2e4 c7c5': ['g1f3', 'b1c3'],
    'e2e4 c7c5 g1f3': ['d7d6', 'b8c6', 'e7e6'],
    'e2e4 e7e6': ['d2d4'],
    'e2e4 e7e6 d2d4': ['d7d5'],
    'e2e4 c7c6': ['d2d4'],
    'e2e4 c7c6 d2d4': ['d7d5'],
    'd2d4 d7d5': ['c2c4', 'g1f3'],
    'd2d4 d7d5 c2c4': ['e7e6', 'c7c6'],
    'd2d4 g8f6': ['c2c4', 'g1f3'],
    'd2d4 g8f6 c2c4': ['e7e6', 'g7g6'],
  };

  /**
   * Pick a move for the side to move.
   * opts: { depth, timeMs, noise (centipawns of random error), randomChance, useBook, bookLine,
   *         worst (play the lowest-scoring move instead of the best) }
   * Returns { move, uci, score, depth, nodes } or null when there is no legal move.
   */
  function think(pos, opts) {
    opts = opts || {};
    const legal = pos.legalMoves();
    if (!legal.length) return null;
    const start = Date.now();
    const result = (m, score, depth) => ({ move: m, uci: toUci(m), score, depth, nodes: S.nodes, ms: Date.now() - start });
    S.nodes = 0; S.stop = false; S.exclude = 0;
    setLimits(pos);
    S.deadline = start + (opts.timeMs || 1000);

    if (opts.useBook && opts.bookLine != null) {
      const choices = (BOOK[opts.bookLine] || []).map(u => legal.find(m => toUci(m) === u)).filter(Boolean);
      if (choices.length) return result(choices[(Math.random() * choices.length) | 0], 0, 0);
    }
    if (legal.length === 1) return result(legal[0], 0, 0);
    if (opts.randomChance && Math.random() < opts.randomChance) return result(legal[(Math.random() * legal.length) | 0], 0, 0);

    for (const k of killers) { k[0] = 0; k[1] = 0; }

    if (opts.worst) {
      // Anti-bot: search every root move and play the one that scores lowest for itself,
      // i.e. the move the opponent can punish hardest. Ties are broken at random.
      let worst = [], worstScore = INF;
      for (const m of legal) {
        pos.makeMove(m);
        const s = -negamax(pos, (opts.depth || 3) - 1, -INF, INF, 1, true);
        pos.undoMove();
        if (S.stop) break;
        if (s < worstScore) { worstScore = s; worst = [m]; }
        else if (s === worstScore) worst.push(m);
      }
      if (!worst.length) return result(legal[(Math.random() * legal.length) | 0], 0, 0);
      return result(worst[(Math.random() * worst.length) | 0], worstScore, opts.depth || 3);
    }

    if (opts.noise) {
      // Weak bots: shallow fixed-depth search with random error on every root move.
      let best = legal[0], bestScore = -INF;
      for (const m of legal) {
        pos.makeMove(m);
        let s = -negamax(pos, (opts.depth || 1) - 1, -INF, INF, 1, true);
        pos.undoMove();
        if (S.stop) break;
        s += (Math.random() * 2 - 1) * opts.noise;
        if (s > bestScore) { bestScore = s; best = m; }
      }
      if (bestScore === -INF) { const q = quickPick(pos, legal, 0); return result(q.best, q.score, 0); }
      return result(best, Math.round(bestScore), opts.depth || 1);
    }

    // Strong bots: iterative deepening until time runs out.
    const it = iterate(pos, Math.min(opts.depth || 64, MAX_PLY - 10), (opts.timeMs || 1000) * 0.5, start);
    if (it.best && legal.includes(it.best)) return result(it.best, it.score, it.depth);
    const q = quickPick(pos, legal, 0);
    return result(q.best, q.score, 0);
  }

  // Search for a score (side to move's view) and best move, optionally skipping one root move.
  function searchScore(pos, timeMs, maxDepth, exclude) {
    S.nodes = 0; S.stop = false; S.exclude = exclude || 0;
    setLimits(pos);
    const start = Date.now();
    S.deadline = start + timeMs;
    for (const k of killers) { k[0] = 0; k[1] = 0; }
    const it = iterate(pos, Math.min(maxDepth, MAX_PLY - 10), timeMs, start);
    S.exclude = 0;
    return it.best ? { best: it.best, score: it.score, depth: it.depth } : quickPick(pos, pos.legalMoves(), exclude || 0);
  }

  // The analysis of a position where the game is already over, or null if there is something to search.
  function settled(pos, legal) {
    if (!legal.length) return { score: pos.inCheck() || !pos.hasPieces(pos.side) ? -MATE : 0, best: null, second: null, legalCount: 0 };
    if (pos.insufficientMaterial() || pos.halfmove >= 100 || pos.isRepetition(2)) {
      return { score: 0, best: null, second: null, legalCount: legal.length, drawn: true };
    }
    return null;
  }

  /**
   * Analyse a position for move classification.
   * Returns { score, best, second, alt, legalCount }: score of the best move and of the second-best move
   * (alt), both from the side to move's point of view (centipawns; ±(MATE - n) for mates).
   */
  function analyze(pos, opts) {
    opts = opts || {};
    const legal = pos.legalMoves(), over = settled(pos, legal);
    if (over) return over;
    const depth = opts.depth || 14;
    const a = searchScore(pos, opts.timeMs || 400, depth, 0);
    let second = null, alt = null;
    if (legal.length > 1 && a.best) {
      const b = searchScore(pos, opts.secondMs || 220, depth, a.best);
      if (b.best) { second = b.score; alt = toUci(b.best); }
    }
    return { score: a.score, best: a.best ? toUci(a.best) : null, second, alt, legalCount: legal.length };
  }

  /**
   * A closer look at a move that was played next to another one (usually the best). Both get the same
   * search to the same depth, so the difference between them is real and not down to timing.
   * Returns { played, other }: their scores from the side to move's point of view.
   */
  function compare(pos, played, other, timeMs) {
    const after = (uci, ms, depth) => {
      pos.makeMove(pos.moveFromUci(uci));
      const over = !pos.legalMoves().length || pos.insufficientMaterial() || pos.halfmove >= 100 || pos.isRepetition(2);
      const r = over ? analyze(pos) : searchScore(pos, ms, depth, 0);
      pos.undoMove();
      return { score: -r.score, depth: !over && Math.abs(r.score) < MATE_BOUND && r.depth || 20 };
    };
    const a = after(played, timeMs, 20), b = after(other, timeMs * 2, a.depth);
    return { played: a.score, other: b.score };
  }

  // What a move gives away: the most the opponent can win by capturing a piece (not a pawn) next,
  // less whatever the move itself took. `at` is the square of that piece.
  function givesUp(pos, m) {
    const promo = movePromo(m), mover = typeOf(pos.board[moveFrom(m)]);
    const gain = taken(pos, m, VICTIM) + (promo ? SPAN[mover] * VAL[promo] - VAL[mover] : 0);
    let most = 0, at = -1;
    pos.makeMove(m);
    for (const r of pos.legalMoves()) {
      const t = typeOf(pos.board[moveTo(r)]);
      if (moveFlags(r) & F_BIG ? !(moveFlags(r) & F_CAP) : t === 0 || t === PAWN || t === KING) continue;
      const v = see(pos, r);
      if (v > most) { most = v; at = landing(pos, r).some(q => placeOf(pos.board, q) === moveTo(m)) ? moveTo(m) : moveTo(r); }
    }
    pos.undoMove();
    return { net: most - gain, at };
  }

  /**
   * Material offered by a sacrifice, or 0 if the move isn't one. Either the piece that moves is offered
   * (the exchange or a piece for two pawns, at least), or another piece is left to be taken (a whole piece or more). A piece that
   * was lost whatever you played is not a sacrifice.
   */
  function sacrifice(pos, m) {
    const { net, at } = givesUp(pos, m), least = at === moveTo(m) ? 115 : 300;
    if (net < least) return 0;
    const legal = pos.legalMoves();
    return legal.length > 150 || legal.some(o => o !== m && givesUp(pos, o).net <= net - least) ? net : 0;
  }

  // Well-known openings and gambits, for marking book moves (the bots only use BOOK above).
  // They are matched by position, so reaching one by another order of moves counts too.
  const OPENINGS = `
    e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3
    e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1
    e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6 b5c6 d7c6 d4e5 d6f5 d1d8 e8d8
    e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 d2d3 f8c5
    e2e4 e7e5 g1f3 b8c6 f1b5 d7d6 d2d4
    e2e4 e7e5 g1f3 b8c6 f1b5 f8c5 c2c3
    e2e4 e7e5 g1f3 b8c6 f1b5 f7f5 b1c3
    e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4
    e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1
    e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4
    e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1 g8f6 d2d3
    e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3 g8f6
    e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5 c4b5 c7c6 d5c6 b7c6
    e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8e7 e1g1 e8g8
    e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5
    e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d4 e5d4 e1g1
    e2e4 e7e5 g1f3 b8c6 f1c4 f8e7 d2d4
    e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 b1c3 f8b4 d4c6 b7c6 f1d3
    e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5 d8e7
    e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5 c1e3 d8f6 c2c3
    e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4 g8f6
    e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 c2c3
    e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4
    e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4
    e2e4 e7e5 g1f3 b8c6 c2c3 g8f6 d2d4
    e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3
    e2e4 e7e5 g1f3 g8f6 f3e5 b8c6
    e2e4 e7e5 g1f3 g8f6 d2d4 f6e4 f1d3 d7d5 f3e5
    e2e4 e7e5 g1f3 g8f6 b1c3 b8c6
    e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4 g8f6 b1c3
    e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7 f1c4
    e2e4 e7e5 g1f3 d7d6 f1c4
    e2e4 e7e5 f1c4 g8f6 d2d3 c7c6
    e2e4 e7e5 f1c4 b8c6 g1f3
    e2e4 e7e5 f1c4 f8c5 g1f3
    e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4
    e2e4 e7e5 b1c3 g8f6 f1c4 b8c6
    e2e4 e7e5 b1c3 b8c6 f1c4
    e2e4 e7e5 b1c3 b8c6 f2f4
    e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4 f3e5
    e2e4 e7e5 f2f4 e5f4 g1f3 d7d6
    e2e4 e7e5 f2f4 e5f4 g1f3 d7d5 e4d5 g8f6
    e2e4 e7e5 f2f4 e5f4 g1f3 g8f6
    e2e4 e7e5 f2f4 e5f4 f1c4
    e2e4 e7e5 f2f4 f8c5 g1f3 d7d6
    e2e4 e7e5 f2f4 d7d5 e4d5 e5e4
    e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3
    e2e4 e7e5 d2d4 e5d4 c2c3 d4c3 f1c4
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1g5 e7e6 f2f4
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5 d4b3
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f1e2 e7e5
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f1c4 e7e6
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7 f2f3 e8g8 d1d2 b8c6
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6 c1g5 e7e6
    e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e6
    e2e4 c7c5 g1f3 d7d6 f1b5 c8d7
    e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6
    e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g7g6 b1c3 f8g7 c1e3
    e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 e7e6 b1c3 d8c7
    e2e4 c7c5 g1f3 b8c6 f1b5 g7g6 e1g1 f8g7
    e2e4 c7c5 g1f3 b8c6 f1b5 e7e6
    e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6 f1d3
    e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3
    e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 g8f6 b1c3 d7d6
    e2e4 c7c5 g1f3 g7g6 d2d4 c5d4 f3d4
    e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 d2d3 d7d6
    e2e4 c7c5 b1c3 b8c6 f2f4 g7g6 g1f3 f8g7
    e2e4 c7c5 c2c3 d7d5 e4d5 d8d5 d2d4 g8f6
    e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4
    e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 b8c6 g1f3
    e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3 g8e7
    e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7 e4e5 f6d7
    e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5 f6d7 f2f4 c7c5
    e2e4 e7e6 d2d4 d7d5 b1c3 d5e4 c3e4 b8d7
    e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7
    e2e4 e7e6 d2d4 d7d5 b1d2 c7c5 e4d5
    e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6
    e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3 g8f6
    e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6
    e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 b8d7
    e2e4 c7c6 d2d4 d7d5 b1d2 d5e4 d2e4
    e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2
    e2e4 c7c6 d2d4 d7d5 e4e5 c6c5
    e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4 g8f6 b1c3
    e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3 b8c6
    e2e4 c7c6 b1c3 d7d5 g1f3 c8g4
    e2e4 c7c6 g1f3 d7d5 b1c3
    e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3
    e2e4 d7d5 e4d5 d8d5 b1c3 d5d6 d2d4
    e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 d2d4
    e2e4 d7d5 e4d5 g8f6 d2d4 f6d5
    e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4
    e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6
    e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f2f4 f8g7 g1f3
    e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7 f1e2 e8g8
    e2e4 g7g6 d2d4 f8g7 b1c3 d7d6
    e2e4 b8c6 d2d4 d7d5
    e2e4 b7b6 d2d4 c8b7 f1d3
    d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3
    d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5 c1g5 c7c6
    d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3 f8e7 c1f4
    d2d4 d7d5 c2c4 e7e6 b1c3 c7c5 c4d5 e6d5 g1f3 b8c6 g2g3
    d2d4 d7d5 c2c4 e7e6 b1c3 c7c6
    d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3 f8e7 f1g2 e8g8 e1g1
    d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5
    d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7 f1d3
    d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 c1g5
    d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 e2e3
    d2d4 d7d5 c2c4 c7c6 b1c3 g8f6
    d2d4 d7d5 c2c4 c7c6 c4d5 c6d5 b1c3
    d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5 e1g1 a7a6
    d2d4 d7d5 c2c4 d5c4 e2e4 e7e5
    d2d4 d7d5 c2c4 d5c4 e2e3
    d2d4 d7d5 c2c4 e7e5 d4e5 d5d4
    d2d4 d7d5 c2c4 b8c6
    d2d4 d7d5 g1f3 g8f6 c2c4 e7e6
    d2d4 d7d5 g1f3 g8f6 c1f4 c7c5 e2e3 b8c6 c2c3
    d2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5
    d2d4 d7d5 g1f3 e7e6
    d2d4 d7d5 g1f3 c7c5
    d2d4 d7d5 c1f4 g8f6 e2e3 c7c5 c2c3
    d2d4 d7d5 c1f4 g8f6 g1f3
    d2d4 d7d5 c1f4 c7c5 e2e3
    d2d4 d7d5 b1c3 g8f6 c1f4
    d2d4 d7d5 b1c3 g8f6 c1g5
    d2d4 d7d5 e2e4 d5e4 b1c3 g8f6 f2f3
    d2d4 d7d5 e2e3 g8f6 f1d3
    d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2 e8g8 a2a3 b4c3 c2c3
    d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5 g1f3 c7c5
    d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 g1f3
    d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 a2a3 b4c3
    d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 c1g5
    d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8b7 f1g2 f8e7 e1g1
    d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8a6
    d2d4 g8f6 c2c4 e7e6 g1f3 f8b4 c1d2
    d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 g2g3
    d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2
    d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 e1g1 b8c6
    d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f2f3 e8g8 c1e3
    d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7
    d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 g1f3 f8g7
    d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 g2g3 e8g8
    d2d4 g8f6 c2c4 g7g6 g2g3 f8g7 f1g2
    d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6
    d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6
    d2d4 g8f6 c2c4 e7e5 d4e5 f6g4
    d2d4 g8f6 c2c4 d7d6
    d2d4 g8f6 c2c4 c7c6
    d2d4 g8f6 g1f3 g7g6 c1f4 f8g7 e2e3
    d2d4 g8f6 g1f3 g7g6 c2c4 f8g7
    d2d4 g8f6 g1f3 g7g6 g2g3 f8g7
    d2d4 g8f6 g1f3 e7e6 c1g5
    d2d4 g8f6 g1f3 e7e6 c1f4
    d2d4 g8f6 g1f3 e7e6 e2e3
    d2d4 g8f6 g1f3 d7d5
    d2d4 g8f6 c1f4 g7g6 e2e3 f8g7
    d2d4 g8f6 c1f4 e7e6 e2e3
    d2d4 g8f6 c1g5 f6e4 g5f4
    d2d4 g8f6 c1g5 e7e6 e2e4
    d2d4 g8f6 c1g5 d7d5
    d2d4 g8f6 b1c3 d7d5
    d2d4 f7f5 c2c4 g8f6 g2g3 e7e6 f1g2
    d2d4 f7f5 g2g3 g8f6 f1g2
    d2d4 f7f5 g1f3 g8f6
    d2d4 e7e6 c2c4 f7f5
    d2d4 e7e6 c2c4 g8f6
    d2d4 e7e6 e2e4 d7d5
    d2d4 e7e6 g1f3 g8f6
    d2d4 d7d6 e2e4 g8f6
    d2d4 d7d6 g1f3 g8f6
    d2d4 g7g6 c2c4 f8g7
    d2d4 g7g6 e2e4 f8g7
    d2d4 c7c5 d4d5
    d2d4 c7c6 e2e4 d7d5
    d2d4 c7c6 c2c4 d7d5
    c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3
    c2c4 e7e5 g2g3 g8f6 f1g2 d7d5 c4d5 f6d5
    c2c4 e7e5 b1c3 b8c6
    c2c4 e7e5 b1c3 f8b4
    c2c4 g8f6 b1c3 e7e5
    c2c4 g8f6 b1c3 e7e6 e2e4
    c2c4 g8f6 b1c3 g7g6 e2e4
    c2c4 g8f6 g1f3 g7g6
    c2c4 g8f6 g2g3
    c2c4 c7c5 g1f3 g8f6 b1c3 b8c6
    c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7
    c2c4 e7e6 g1f3 d7d5
    c2c4 e7e6 b1c3 d7d5 d2d4
    c2c4 c7c6 e2e4 d7d5
    c2c4 c7c6 d2d4 d7d5
    c2c4 g7g6 d2d4
    g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1 f8e7 d2d3
    g1f3 d7d5 g2g3 g8f6 f1g2 c7c6 e1g1 c8g4
    g1f3 d7d5 g2g3 g8f6 f1g2 g7g6
    g1f3 d7d5 c2c4 e7e6 g2g3
    g1f3 d7d5 c2c4 d5d4
    g1f3 d7d5 c2c4 c7c6
    g1f3 d7d5 d2d4 g8f6
    g1f3 g8f6 c2c4 g7g6 b1c3 f8g7
    g1f3 g8f6 c2c4 e7e6
    g1f3 g8f6 c2c4 c7c5
    g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8
    g1f3 g8f6 g2g3 d7d5
    g1f3 g8f6 d2d4 d7d5
    g1f3 c7c5 c2c4
    g1f3 c7c5 e2e4
    g1f3 g7g6
    f2f4 d7d5 g1f3 g8f6
    f2f4 e7e5 f4e5 d7d6 e5d6 f8d6
    b2b3 e7e5 c1b2 b8c6 e2e3
    b2b3 d7d5 c1b2
    g2g3 d7d5 f1g2 g8f6
    g2g3 e7e5 f1g2
    b1c3 d7d5 e2e4
    b2b4 e7e5 c1b2
    b2b4 d7d5 c1b2`;
  let known = null;
  const placeKey = pos => pos.fen().split(' ', 3).join(' ');
  function isBookMove(line, uci) {
    const moves = line ? line.split(' ') : [];
    if (moves.length > 20) return false;
    const play = (list, each) => {
      const pos = new Position(START_FEN);
      for (const u of list) { pos.makeMove(pos.moveFromUci(u)); if (each) each(pos); }
      return pos;
    };
    if (!known) {
      known = new Set();
      for (const l of OPENINGS.trim().split(/\s*\n\s*/)) play(l.split(' '), pos => known.add(placeKey(pos)));
    }
    return known.has(placeKey(play(moves.concat(uci))));
  }

  // Both armies lined up to fit this size, as an array of squares: the normal starting position on 8 by 8.
  // Wider boards get more knights and bishops; boards too low for pawns get fewer pieces, so nobody starts in check.
  function lineUp() {
    const b = new Array(N).fill(0), mid = W >> 1;
    const both = (r, c, t) => { b[(H - 1 - r) * W + c] = mkPiece(WHITE, t); b[r * W + c] = mkPiece(BLACK, t); };
    if (H < 3) { // a strip: White at one end and Black at the other
      if (W < 4) return b;
      [KING, ROOK].forEach((t, i) => { b[(H - 1) * W + i] = mkPiece(WHITE, t); b[W - 1 - i] = mkPiece(BLACK, t); });
      return b;
    }
    const wing = i => (i === 0 ? ROOK : H < 4 ? 0 : i % 2 ? KNIGHT : BISHOP); // i squares in from the edge
    for (let c = 0; c < W; c++) {
      const t = c === mid ? KING : c === mid - 1 ? QUEEN : wing(c < mid ? c : W - 1 - c);
      if (t) both(0, c, t);
      if (H > 3) both(1, c, PAWN);
    }
    return b;
  }

  // The module for another size of board. The last few sizes used are kept.
  function sized(w, h) {
    if (w === W && h === H) return api;
    if (w === table.main.W && h === table.main.H) return table.main;
    const key = w + 'x' + h, kept = table.modules, found = kept.get(key) || CosmicChessModule(w, h, table);
    kept.delete(key); kept.set(key, found);
    if (kept.size > 4) kept.delete(kept.keys().next().value);
    return found;
  }
  function forFen(fen) {
    const size = sizeOf(fen);
    if (!size) throw new Error('Bad FEN: ' + fen);
    return sized(size[0], size[1]);
  }

  const api = {
    W, H, MAX_SIDE, sized, forFen, sizeOf, position: fen => new (forFen(fen).Position)(fen), uciParts, lineUp,
    MATE_BOUND, VAL, VICTIM, analyze, settled, compare, sacrifice, isBookMove, see,
    WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, AMAZON, RIDER, MEGA, MEGA_PAWN, MEGA_BISHOP, MEGA_ROOK, MEGA_QUEEN, MEGA_KING, SUPER_PAWN, F_CAP, F_EP, F_CASTLE,
    START_FEN, Position, think, perft, evaluate, clearTT, toUci, sqName, sqFromName,
    moveFrom, moveTo, movePromo, moveFlags, mkPiece, colorOf, typeOf, bodyOf, bigBody, isBig, isPart, isKing, isBigPawn, partOf, spanOf: t => SPAN[t], PIECE_CHARS,
  };
  if (!shared) table.main = api;
  return api;
}

// Runs inside the Web Worker.
function cosmicWorkerMain(main) {
  self.onmessage = e => {
    const d = e.data;
    if (d.type === 'clear') { main.clearTT(); return; }
    try {
      const C = main.forFen(d.startFen); // the engine for this size of board
      const pos = new C.Position(d.startFen);
      for (const u of d.moves) {
        const m = pos.moveFromUci(u);
        if (!m) throw new Error('Illegal move in history: ' + u);
        pos.makeMove(m);
      }
      if (d.type === 'analyze') {
        self.postMessage({ id: d.id, result: C.analyze(pos, d.opts) });
        return;
      }
      if (d.type === 'compare') {
        self.postMessage({ id: d.id, result: C.compare(pos, d.played, d.other, d.timeMs) });
        return;
      }
      const r = C.think(pos, d.opts);
      self.postMessage({ id: d.id, result: r && { uci: r.uci, score: r.score, depth: r.depth, nodes: r.nodes, ms: r.ms } });
    } catch (err) {
      self.postMessage({ id: d.id, error: String(err && err.message || err) });
    }
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { CosmicChessModule };
