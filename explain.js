// Puts rated moves into words for the game review: what a move did, what was wrong with it and what was better.
// Every claim is checked on the board or comes from the engine's scores. Moves are marked **like this**.
const CosmicExplain = (() => {
  const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king', a: 'amazon', h: 'knightrider', m: 'mega knight',
    g: 'mega pawn', e: 'mega bishop', t: 'mega rook', w: 'mega queen', j: 'mega king', s: 'super pawn' };
  const color = side => (side ? 'Black' : 'White');
  const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const an = word => (/^[aeiou]/.test(word) ? 'an ' : 'a ') + word;

  // C is the engine for the board's own size.
  function tools(C) {
    const name = t => NAMES[C.PIECE_CHARS[t]] || 'piece';
    const typeAt = (pos, sq) => C.typeOf(pos.board[C.bodyOf(pos.board, sq)[0]]);
    const mover = (pos, m) => C.typeOf(pos.board[C.moveFrom(m)]);
    const landing = (pos, m) => C.bigBody(C.moveTo(m), C.spanOf(mover(pos, m)));
    // The pieces a move takes: [{ t, sq }], the most valuable first.
    function takes(pos, m) {
      if (!(C.moveFlags(m) & C.F_CAP)) return [];
      if (C.moveFlags(m) & C.F_EP) return [{ t: C.PAWN, sq: C.moveTo(m) }];
      const seen = new Map();
      for (const q of landing(pos, m)) if (pos.board[q]) seen.set(C.bodyOf(pos.board, q)[0], typeAt(pos, q));
      return [...seen].map(([sq, t]) => ({ t, sq })).sort((a, b) => C.VAL[b.t] - C.VAL[a.t]);
    }
    const worth = got => got.reduce((n, x) => n + C.VAL[x.t], 0);
    // The best capture for the side to move that wins something: { m, gain, got }, or null.
    function grab(pos, legal = pos.legalMoves()) {
      let best = null;
      for (const m of legal) {
        if (!(C.moveFlags(m) & C.F_CAP)) continue;
        const got = takes(pos, m).filter(x => !C.isKing(x.t));
        if (!got.length) continue;
        const gain = C.see(pos, m);
        if (gain >= 80 && (!best || gain > best.gain)) best = { m, gain, got };
      }
      return best;
    }
    const passed = (pos, fn) => { pos.makeNull(); try { return fn(); } finally { pos.undoNull(); } };
    const after = (pos, m, fn) => { pos.makeMove(m); try { return fn(); } finally { pos.undoMove(); } };
    const mates = (pos, m) => after(pos, m, () => pos.inCheck() && !pos.legalMoves().length);
    // Pieces worth more than a pawn that the side to move could win: square -> type.
    function targets(pos, only = () => true) {
      const found = new Map();
      for (const m of pos.legalMoves()) {
        if (!(C.moveFlags(m) & C.F_CAP) || !only(m)) continue;
        for (const { t, sq } of takes(pos, m)) if (!C.isKing(t) && C.VAL[t] >= 300 && !found.has(sq) && C.see(pos, m) >= 150) found.set(sq, t);
      }
      return found;
    }

    /**
     * What a move does, as phrases that follow 'it': { strong, soft }. `strong` ones win or save something.
     * `prev` is what the opponent's last move took and where, to tell a recapture from a win.
     */
    function describe(pos, m, prev) {
      const strong = [], soft = [], us = pos.side, t = mover(pos, m), flags = C.moveFlags(m), promo = C.movePromo(m), to = C.moveTo(m);
      if (mates(pos, m)) return { strong: ['is checkmate'], soft };
      const got = takes(pos, m).filter(x => !C.isKing(x.t)), what = list(got.map(x => name(x.t)));
      const inCheck = pos.inCheck(), gain = got.length ? C.see(pos, m) : 0;
      if (got.length) {
        const back = prev && prev.value && got.some(x => x.sq === prev.sq);
        if (back) soft.push(`takes back the ${what}`);
        else if (gain >= worth(got) - 50) strong.push(`wins the ${what}`);
        else if (gain >= 80) strong.push(`wins the ${what} for the ${name(t)}`);
        else if (Math.abs(gain) < 80 && got.length === 1 && Math.abs(C.VAL[got[0].t] - C.VAL[t]) < 80) soft.push(got[0].t === t ? `offers a trade of ${name(t)}s` : `trades the ${name(t)} for the ${what}`);
        else soft.push(`takes the ${what}`);
      }
      if (promo) strong.push(`promotes to ${an(name(promo))}`);
      // What the opponent was threatening before the move.
      const danger = inCheck ? null : passed(pos, () => grab(pos));
      const mateThreat = inCheck ? 0 : passed(pos, () => pos.legalMoves().find(r => mates(pos, r)) || 0);
      const mateSan = mateThreat && passed(pos, () => pos.san(mateThreat));
      const hadTargets = targets(pos);
      const next = after(pos, m, () => {
        const legal = pos.legalMoves(), check = pos.inCheck(), loss = grab(pos, legal);
        const spot = C.bigBody(to, C.spanOf(promo && C.spanOf(t) > 1 ? 1 : t)), mine = q => spot.includes(q);
        const safe = !legal.some(r => C.moveFlags(r) & C.F_CAP && takes(pos, r).some(x => mine(x.sq)) && C.see(pos, r) >= 80);
        const mated = !!mateThreat && legal.some(r => mates(pos, r));
        const [byIt, byOthers] = passed(pos, () => [targets(pos, r => mine(C.moveFrom(r))), targets(pos, r => !mine(C.moveFrom(r)))]);
        return { check, loss, safe, mated, byIt, byOthers };
      });
      if (mateThreat && !next.mated) strong.push(`stops the threat of **${mateSan}**`);
      const hit = next.safe ? [...next.byIt.values()] : [];
      if (next.check && hit.length) strong.push(`gives check and attacks the ${list(hit.map(name))}`);
      else if (hit.length > 1) strong.push(`attacks the ${list(hit.map(name))} at the same time`);
      else if (hit.length && ![...next.byIt.keys()].some(q => hadTargets.has(q))) soft.push(`attacks the ${name(hit[0])}`);
      const opened = [...next.byOthers].filter(([q]) => !hadTargets.has(q) && !next.byIt.has(q));
      if (opened.length) strong.push(`opens an attack on the ${list(opened.map(x => name(x[1])))}`);
      if (danger && danger.gain >= 150 && !next.loss) {
        const lost = danger.got[0];
        if (!got.length || gain < 80) strong.push(`saves the ${name(lost.t)}${lost.sq === C.moveFrom(m) ? '' : ` on ${C.sqName(lost.sq)}`}`);
      }
      if (flags & C.F_CASTLE) soft.push('castles, which gets the king to safety');
      if (next.check && !hit.length) soft.push('gives check');
      if (inCheck && !got.length && !next.check) soft.push(C.isKing(t) ? 'steps out of check' : 'blocks the check');
      // Plain moves: only said when there is nothing more to say.
      if (!strong.length && !soft.length) {
        const row = Math.floor(to / C.W), col = to % C.W, home = us ? 0 : C.H - 1, normal = C.W === 8 && C.H === 8;
        if (normal && pos.fullmove <= 15 && (t === C.KNIGHT || t === C.BISHOP) && Math.floor(C.moveFrom(m) / 8) === home && row !== home) soft.push(`develops the ${name(t)}`);
        else if (normal && pos.fullmove <= 10 && t === C.PAWN && (col === 3 || col === 4) && (row === 3 || row === 4)) soft.push('takes space in the center');
        else if (t === C.PAWN) {
          let free = true;
          for (let r = row + (us ? 1 : -1); r >= 0 && r < C.H; r += us ? 1 : -1) for (const c of [col - 1, col, col + 1]) {
            if (c >= 0 && c < C.W && pos.board[r * C.W + c] === C.mkPiece(us ^ 1, C.PAWN)) free = false;
          }
          if (free) soft.push('pushes a pawn that no enemy pawn can stop');
        } else if (t === C.ROOK && ![...Array(C.H).keys()].some(r => C.typeOf(pos.board[r * C.W + col]) === C.PAWN)) soft.push('puts the rook on an open file');
      }
      return { strong, soft };
    }
    return { name, takes, worth, grab, describe, mates, after };
  }

  // How a position looks for one side, from its score in centipawns.
  const standing = cp => (cp >= 500 ? 'winning' : cp >= 150 ? 'clearly better' : cp >= 60 ? 'slightly better' : cp > -60 ? 'about equal'
    : cp > -150 ? 'slightly worse' : cp > -500 ? 'clearly worse' : 'losing');
  const both = a => a.join(a.some(x => x.includes(' and ')) ? ', and ' : ' and '); // up to two phrases
  const say = d => both([...d.strong, ...d.soft].slice(0, 2));

  /**
   * Explains move j of a line { startFen, uci, san, analysis } that was rated `mk` (see rateMove in app.js).
   * Returns { text, better, best, reply }: what the move did, why another was better ('' if none was), and the
   * better move and the answer that punishes this one, as { uci, san } or null.
   */
  function explain(Main, line, j, mk) {
    const pos = Main.position(line.startFen), C = pos.E, T = tools(C);
    const { cls } = mk, A = line.analysis[j], B = line.analysis[j + 1], bound = C.MATE_BOUND;
    let prev = null;
    for (let k = 0; k < j; k++) {
      const m = pos.moveFromUci(line.uci[k]);
      if (k === j - 1) prev = { sq: C.moveTo(m), value: T.worth(T.takes(pos, m)) };
      pos.makeMove(m);
    }
    const m = pos.moveFromUci(line.uci[j]), us = color(pos.side), them = color(pos.side ^ 1), did = T.describe(pos, m, prev);
    const out = { text: '', better: '', best: null, reply: null };
    if (did.strong[0] === 'is checkmate') { out.text = 'Checkmate!'; return out; }
    const mine = T.takes(pos, m), bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(cls);
    const moves = n => (n === 1 ? 'mate next move' : `a forced mate in ${n}`);
    const mateSeen = B.score > bound, forced = Math.max(B.score, -mk.played), won = Math.max(-B.score, mk.played);
    const matesIn = won > bound ? Math.ceil((100000 - won) / 2) : 0; // for the player, after this move
    const matedIn = forced > bound ? Math.ceil((100000 - forced) / 2) : 0;

    if (!bad) {
      const bits = [];
      if (cls === 'book') bits.push('A well-known opening move.');
      else if (cls === 'forced') bits.push('The only legal move.');
      else if (cls === 'brilliant') {
        const loss = T.after(pos, m, () => T.grab(pos));
        bits.push(!loss ? 'A sacrifice that works.' : `A sacrifice: ${them} can take the ${T.name(loss.got[0].t)}, but ${mk.played > bound ? 'it leads to checkmate' : `${us} is ${standing(mk.played)} anyway`}.`);
      } else if (cls === 'great' && mk.second != null) {
        bits.push(mk.second < -bound ? 'The only good move: anything else gets mated.' : mk.bestS > bound && mk.second <= bound ? 'The only move that forces mate.'
          : standing(mk.second) === standing(mk.played) ? 'Clearly the strongest move here.' : `The only good move: with anything else ${us} would be ${standing(mk.second)}.`);
      }
      const words = say(did);
      if (words) bits.push(`It ${words}.`);
      if (matesIn && cls !== 'book') bits.push(`${us} now has ${moves(matesIn)}.`);
      if (!bits.length) bits.push(cls === 'good' ? 'A solid move, though not the most precise.' : cls === 'excellent' ? 'Almost as good as the best move.' : `The strongest move here. ${us} is ${standing(mk.played)}.`);
      out.text = bits.join(' ');
    } else {
      const bits = [];
      pos.makeMove(m);
      const r = B.best ? pos.moveFromUci(B.best) : 0;
      if (r) {
        const san = pos.san(r), got = T.takes(pos, r), gain = got.length ? C.see(pos, r) - T.worth(mine) : 0;
        const why = T.describe(pos, r, mine.length ? { sq: C.moveTo(m), value: T.worth(mine) } : null);
        out.reply = { uci: B.best, san };
        if (T.mates(pos, r)) bits.push(`It allows **${san}**, which is checkmate.`);
        else if (matedIn && mk.bestS >= -bound) bits.push(`It allows ${moves(matedIn)}${mateSeen ? `, starting with **${san}**` : ''}.`);
        else if (gain >= 80) {
          const moved = got.some(x => x.sq === C.moveTo(m)), what = list(got.map(x => T.name(x.t)));
          bits.push(moved ? `The ${what} can be taken there: **${san}** wins it${mine.length ? ` for the ${list(mine.map(x => T.name(x.t)))}` : ''}.`
            : `It lets ${them} play **${san}**, which wins the ${what}${mine.length ? `, more than the ${list(mine.map(x => T.name(x.t)))} is worth` : ''}.`);
        } else {
          // A capture that only evens out what this move took isn't a win, and saving a piece doesn't punish anything.
          const strong = why.strong.filter(s => !/^(saves|stops) /.test(s) && (!got.length || !s.startsWith('wins ')));
          if (strong.length) bits.push(`${them} can answer **${san}**, which ${both(strong.slice(0, 2))}.`);
        }
      }
      pos.undoMove();
      if (mk.bestS > bound && mk.played <= bound) bits.push(`${us} had ${moves(Math.ceil((100000 - mk.bestS) / 2))} and missed it.`);
      if (Math.abs(mk.bestS) <= bound && Math.abs(mk.played) <= bound) {
        const was = standing(mk.bestS), is = standing(mk.played), cost = (mk.bestS - mk.played) / 100;
        if (was !== is) bits.push(`${us} goes from ${was} to ${is}.`);
        else if (cost >= 0.3) bits.push(`${us} is still ${is}, but this throws away about ${cost < 0.75 ? 'half a pawn' : cost < 1.25 ? 'a pawn' : cost.toFixed(1) + ' pawns'}.`);
      }
      if (!bits.length) bits.push(`It makes things harder for ${us}.`);
      out.text = bits.join(' ');
    }

    if (mk.bestSan && mk.bestUci && (bad || cls === 'good')) {
      const b = pos.moveFromUci(mk.bestUci), d = T.describe(pos, b, prev), words = say(d);
      out.best = { uci: mk.bestUci, san: mk.bestSan };
      const bits = [];
      if (d.strong[0] === 'is checkmate') bits.push('is checkmate on the spot');
      else {
        if (words) bits.push(words);
        if (mk.bestS > bound) bits.push(`leads to ${moves(Math.ceil((100000 - mk.bestS) / 2))}`);
        else if (!d.strong.length && mk.bestS >= -bound) bits.push(`${bad ? 'keeps' : 'leaves'} ${us} ${standing(mk.bestS)}`);
        else if (!bits.length) bits.push('holds out longest');
      }
      out.better = `**${mk.bestSan}** ${bits.length > 1 ? bits.join(', and ') : bits[0]}.`;
    }
    return out;
  }

  return { explain };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { CosmicExplain };
