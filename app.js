/* Cosmic Chess UI: board rendering, input, bots, game flow. */
(() => {
  'use strict';
  const C = CosmicChessModule();
  const { WHITE, BLACK, PAWN, KING, AMAZON, RIDER, MEGA, MEGA_PAWN, MEGA_BISHOP, MEGA_ROOK, MEGA_QUEEN, MEGA_KING, SUPER_PAWN } = C;
  const $ = id => document.getElementById(id);

  // Ratings are on the same scale as the Custom bot: each fixed bot uses the same settings
  // as Custom at that rating. Quasar and Cosmo think longer than Custom's top setting;
  // Cosmo's 3600 is a chosen label, not a measured rating.
  // Stockfish is a separate program that only the desktop app can run, so elsewhere it isn't in the list.
  const STOCKFISH = (window.cosmicNative && window.cosmicNative.stockfish) || null;
  const BOTS = [
    // Anti-bot: always plays the move its search rates worst for itself.
    { name: 'Aura Loss Alfred', initials: 'AL', color: '#5b5f7a', level: 0, elo: 1,
      desc: 'Always plays the worst move it can find.',
      opts: { worst: true, depth: 3, timeMs: 3000 } },
    { name: 'Pip', initials: 'Pi', color: '#4caf7a', level: 1, elo: 400, desc: 'Just learned how the pieces move.',
      opts: { depth: 1, noise: 250, randomChance: 0.35, timeMs: 2000 } },
    { name: 'Comet', initials: 'Co', color: '#4f9dff', level: 2, elo: 950, desc: 'Quick and careless. Misses tactics.',
      opts: { depth: 2, noise: 110, randomChance: 0.05, timeMs: 3000 } },
    { name: 'Orbit', initials: 'Or', color: '#a77bff', level: 3, elo: 1500, desc: 'A steady club player.',
      opts: { depth: 3, noise: 35, timeMs: 4000, useBook: true } },
    { name: 'Nebula', initials: 'Ne', color: '#ff8a5c', level: 4, elo: 2100, desc: 'Sharp tactician. Punishes mistakes.',
      opts: { depth: 7, timeMs: 1000, useBook: true } },
    { name: 'Quasar', initials: 'Qu', color: '#ff4f86', level: 5, elo: 2350, desc: 'Thinks deep. Bring your best game.',
      opts: { timeMs: 2500, useBook: true } },
    // Super bot: no random moves, no opening book, no deliberate errors. It always plays the move
    // its own search rates best, with far more thinking time than the others.
    { name: 'Cosmo', initials: 'Cm', color: '#c98a00', img: 'avatars/cosmo.webp', level: 5, elo: 3600, super: true,
      desc: 'Always plays its best move. Thinks up to 7 seconds.',
      opts: { timeMs: 7000 } },
    ...(STOCKFISH ? [{ name: 'Stockfish', initials: 'SF', color: '#2f7d4f', level: 5, elo: 3650,
      desc: 'The strongest chess engine in the world.', opts: { stockfish: true, timeMs: 2000 } }] : []),
  ];
  // Custom bot: the player picks a rating and it is turned into engine settings.
  // Up to 1700 the bot searches shallowly with random error and some random moves;
  // above that it plays its real best move with more and more thinking time.
  const CUSTOM = { name: 'Custom', initials: 'Cu', color: '#22a39a', level: 3, custom: true,
    desc: 'Pick its rating, from 100 to 3500.', opts: {} };
  BOTS.push(CUSTOM);
  // Whoever you are matched with in Matchmaking. seatRival() gives it a name and a rating for each game; it is on no list of bots.
  const RIVAL = { name: 'Rival', initials: '?', color: '#8b7bff', level: 3, elo: 1000, rival: true, desc: '', opts: {} };
  BOTS.push(RIVAL);
  const ELO_MIN = 100, ELO_MAX = 3500;
  const ELO_WEAK = [ // [rating, randomChance, depth, noise]
    [100, 0.65, 1, 450], [400, 0.35, 1, 260], [700, 0.15, 2, 160],
    [1000, 0.05, 2, 100], [1300, 0.02, 3, 55], [1700, 0, 3, 18],
  ];
  const ELO_STRONG = [ // [rating, maxDepth, timeMs]
    [1700, 4, 350], [1900, 5, 600], [2100, 7, 1000], [2250, 9, 1800], [2400, 64, 3000],
    [3600, 64, 7000], // Cosmo, just past the top of the slider
  ];
  function eloSettings(elo) {
    const lerp = (table, col) => {
      for (let i = 0; i < table.length - 1; i++) {
        const [e0] = table[i], [e1] = table[i + 1];
        if (elo < e1) {
          const t = (elo - e0) / (e1 - e0);
          return col === 2 && table === ELO_WEAK ? table[i][2] : table[i][col] + t * (table[i + 1][col] - table[i][col]);
        }
      }
      return table[table.length - 1][col];
    };
    if (elo < 1700) {
      return { randomChance: lerp(ELO_WEAK, 1), depth: lerp(ELO_WEAK, 2), noise: Math.round(lerp(ELO_WEAK, 3)),
        timeMs: 4000, useBook: elo >= 1200 };
    }
    const lower = ELO_STRONG.filter(r => r[0] <= elo).pop();
    return { depth: lower[1], timeMs: Math.round(lerp(ELO_STRONG, 2)), useBook: true };
  }
  const eloTier = e => e < 600 ? 'Beginner' : e < 1000 ? 'Casual' : e < 1400 ? 'Intermediate'
    : e < 1800 ? 'Club player' : e < 2100 ? 'Advanced' : 'Expert';
  function setCustomElo(elo) {
    elo = Math.max(ELO_MIN, Math.min(ELO_MAX, Math.round(elo) || ELO_MIN));
    CUSTOM.elo = elo;
    CUSTOM.name = `Custom ${elo}`;
    CUSTOM.level = Math.max(1, Math.min(5, Math.round((elo - ELO_MIN) / 500) + 1));
    CUSTOM.opts = eloSettings(elo);
  }

  const HINT_OPTS = { depth: 7, timeMs: 900 };
  // ---- Piece artwork: hand-made SVG pieces (100x100 box) ----
  // Each is a few solid shapes that merge into one outline, with `over` drawn on top: shadows under a rim (pc-shade), cuts and eyes (pc-cut).
  const FOOT = '<path d="M28 75h44c6 2 9 6 9 11v2a3.5 3.5 0 0 1-3.5 3.5h-55A3.5 3.5 0 0 1 19 88v-2c0-5 3-9 9-11z"/>';
  const FOOT_SHADE = '<path class="pc-shade" d="M19.6 84h60.8c.4 1 .6 1.6.6 2.4V88a3.5 3.5 0 0 1-3.5 3.5h-55A3.5 3.5 0 0 1 19 88v-1.6c0-.8.2-1.4.6-2.4z"/>';
  const rim = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}"/>`;
  // The queen's crown, with four round tips, and the plain dome it stands on. Both sets use them.
  const CROWN = 'M16.9 41.4L29.6 74H70.4L83.1 41.4L83 35.5L80.5 34.5L76.3 38.4L65.8 49.5L65 24.5L63.5 18H60L57 24.5L50 44L43 24.5L40 18H36.5L35 24.5L34.2 49.5L23.7 38.4L19.5 34.5L17 35.5z';
  const TIPS = [[17.8, 33.7], [38.2, 17.2], [61.8, 17.2], [82.2, 33.7]];
  const DOME = 'M20.2 91V85C20.2 77 23 73.7 30 73C43 71.7 57 71.7 70 73C77 73.7 79.8 77 79.8 85V91z';
  // Resizes and moves a path that only uses M, L, C, Q and Z with whole points.
  const place = (path, scale, dx, dy) => path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${+(x * scale + dx).toFixed(2)} ${+(y * scale + dy).toFixed(2)}`);
  // The amazon: a smaller crown on the same dome, in front of a knight's head.
  const AMAZON_CROWN = 'M19 65L28.5 78L71.5 78L81 65L81.5 60.5L76.5 62.5L66.2 69L65.6 51L63.5 46L57.5 46L55.6 51.5L50 63.5L44.4 51.5L42.5 46L36.5 46L34.4 51L33.8 69L23.5 62.5L18.5 60.5z';
  const AMAZON_TIPS = [[19.5, 59], [39.2, 45], [60.8, 45], [80.5, 59]];
  const AMAZON_DOME = 'M21 91L21 86.5C21 79 23.5 76.4 30 75.8C43 74.6 57 74.6 70 75.8C76.5 76.4 79 79 79 86.5L79 91z';
  // Knights' heads, one for each set. The amazon and the knightrider use them too.
  const HORSE = 'M31 77C31 65 49 61 50 47C45 51 39 51 34 53C31 59 24 61 19 57C14 53 15 47 18.5 42C22 36 23 31 28 25.5C29 20 30 15 31 9.5C37 11 42 14.5 45 18.5C65 20 78 36 77 60C76.8 67 76 72 74 77z';
  const HORSE_SHADE = 'M45 18.5C65 20 78 36 77 60C76.8 67 76 72 74 75L63 75C70 56 66 32 45 18.5z';
  const HORSE_BOOK = 'M30 13C32 15 34 18 35 21.5L42 21.5C43 18 46 15 48.5 13C49.5 15.5 50.5 18 50.5 21.5C75 22 87.5 45 87.5 88L33 88C33 76 43 72 49 64C52 59 52.5 53 52 47C46 55 38 58 33 63C30 66 29 70 25.5 71L23.5 68C20 70 15 68 13 64C11 58 14 53 17 48C22 40 24 32 28.5 27C29.5 22 28 17 30 13z';
  const MODERN_SHAPES = [
    null,
    // pawn
    { solid: '<path d="M42 50C42 62 37 69 28 77H72C63 69 58 62 58 50z"/>' + FOOT + rim(33, 46, 34, 8.5) + '<circle cx="50" cy="33" r="15.5"/>',
      over: '<path class="pc-shade" d="M42 54.5h16c.1 2 .4 3.6.8 5.2-5 1.8-12.6 1.8-17.6 0 .4-1.6.7-3.2.8-5.2z"/>' + FOOT_SHADE },
    // knight
    { solid: FOOT + `<path d="${HORSE}"/>`,
      over: `<path class="pc-shade" d="${HORSE_SHADE}"/>` + FOOT_SHADE +
        '<circle class="pc-cut" cx="36.5" cy="32.5" r="3.4"/><circle class="pc-cut" cx="22" cy="50" r="1.9"/>' },
    // bishop
    { solid: '<path d="M42 60C42 68 37 73 29 77H71C63 73 58 68 58 60z"/>' + FOOT + '<circle cx="50" cy="13.5" r="6.2"/>' +
        '<path d="M50 16C62 23 71 34 71 45C71 53 66 58 59 59H41C34 58 29 53 29 45C29 34 38 23 50 16z"/>' + rim(32, 56, 36, 8.5),
      over: '<path class="pc-shade" d="M42 64.5h16c.3 1.6.8 3 1.5 4.2-5.4 1.5-13.6 1.5-19 0 .7-1.2 1.2-2.6 1.5-4.2z"/>' + FOOT_SHADE + '<path class="pc-slit" d="M60.5 27.5L51 40"/>' },
    // rook
    { solid: '<path d="M33 36H67L71 77H29z"/>' + FOOT +
        '<path d="M26.5 14h9a2.5 2.5 0 0 1 2.5 2.5V23h6.5v-6.5A2.5 2.5 0 0 1 47 14h6a2.5 2.5 0 0 1 2.5 2.5V23H62v-6.5a2.5 2.5 0 0 1 2.5-2.5h9a2.5 2.5 0 0 1 2.5 2.5V35a6 6 0 0 1-6 6H30a6 6 0 0 1-6-6V16.5a2.5 2.5 0 0 1 2.5-2.5z"/>',
      over: '<path class="pc-shade" d="M32.5 41h35l.6 6H31.9z"/>' + FOOT_SHADE },
    // queen
    { solid: `<path d="${CROWN}"/>` + TIPS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="8.3"/>`).join('') + `<path d="${DOME}"/>`,
      over: TIPS.map(([x, y]) => `<path class="pc-shade" d="M${x + 2.5} ${y - 7.9}A8.3 8.3 0 0 1 ${x + 2.5} ${y + 7.9}C${x - 0.5} ${y + 4} ${x + 5.5} ${y - 2} ${x + 2.5} ${y - 7.9}z"/>`).join('') +
        '<path class="pc-shade" d="M83.1 41.4L70.4 74H50C64 69 72 56 77.5 39zM43 24.5L50 44L40.5 25.5zM65 24.5L65.8 49.5L61.5 25.5zM23.7 38.4L34.2 49.5L20.5 41z"/>' +
        '<path class="pc-shade" d="M20.2 84.5H79.8V91H20.2z"/><path class="pc-rim" d="M24 75.5C27 73.5 28 73.2 30 73C43 71.7 57 71.7 70 73C72 73.2 73 73.5 76 75.5"/>' },
    // king
    { solid: '<path d="M28 60H72C69 68 69 72 73 77H27C31 72 31 68 28 60z"/>' + FOOT +
        '<path d="M46 5.5h8a1.5 1.5 0 0 1 1.5 1.5v4.5H60a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4.5V32h-11V20.5H40a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5h4.5V7A1.5 1.5 0 0 1 46 5.5z"/>' +
        '<path d="M50 34C55 25 69 22 78 30C88 40 81 52 73.5 61a6 6 0 0 1-4.5 3H31a6 6 0 0 1-4.5-3C19 52 12 40 22 30C31 22 45 25 50 34z"/>',
      over: '<path class="pc-shade" d="M29.3 64h41.4c-.6 1.8-1 3.4-1 5H30.3c0-1.6-.4-3.2-1-5z"/>' + FOOT_SHADE + '<path class="pc-slit" d="M50 38V52"/>' },
    // amazon: `back` is drawn first, with an outline of its own
    { back: { solid: `<path d="${place(HORSE, 0.97, -4.5, -2.5)}"/>`,
        over: `<path class="pc-shade" d="${place(HORSE_SHADE, 0.97, -4.5, -2.5)}"/><circle class="pc-cut" cx="31" cy="29" r="3.4"/>` },
      solid: `<path d="${AMAZON_CROWN}"/>` + AMAZON_TIPS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7"/>`).join('') + `<path d="${AMAZON_DOME}"/>`,
      over: AMAZON_TIPS.map(([x, y]) => `<path class="pc-shade" d="M${x + 2.2} ${y - 6.7}A7 7 0 0 1 ${x + 2.2} ${y + 6.7}C${x - 0.4} ${y + 3.4} ${x + 4.7} ${y - 1.7} ${x + 2.2} ${y - 6.7}z"/>`).join('') +
        '<path class="pc-shade" d="M81 65L71.5 78H55C66 74 73 68 76.5 62.5zM21 85.5H79V91H21z"/><path class="pc-rim" d="M24.8 77.8C26.3 76.4 28 76 30 75.8C43 74.6 57 74.6 70 75.8C72 76 73.7 76.4 75.2 77.8"/>' },
    // knightrider: a small horse in front of a big one
    { back: { solid: `<path d="${place(HORSE, 0.98, -6, -3)}"/>`,
        over: `<path class="pc-shade" d="${place(HORSE_SHADE, 0.98, -6, -3)}"/><circle class="pc-cut" cx="29.5" cy="28.5" r="3.3"/>` },
      solid: FOOT + `<path d="${place(HORSE, 0.72, 23.5, 21.5)}"/>`,
      over: `<path class="pc-shade" d="${place(HORSE_SHADE, 0.72, 23.5, 21.5)}"/>` + FOOT_SHADE + '<circle class="pc-cut" cx="49.8" cy="45" r="2.9"/><circle class="pc-cut" cx="39.6" cy="57.6" r="1.6"/>' },
  ];
  // The classic set: flat black and white, as printed in chess books. `w` and `b` are the details only one colour has.
  const CROWN_BAND = '<path class="pc-fill" d="M22.5 67C38 60.5 62 60.5 77.5 67V85C62 92.5 38 92.5 22.5 85z"/>' +
    '<path class="pc-line" d="M23.5 75C38 68.5 62 68.5 76.5 75M23.5 83.5C38 77 62 77 76.5 83.5"/>';
  const CLASSIC_SHAPES = [
    null,
    // pawn
    { solid: '<path class="pc-fill" d="M50 13.5C44 13.5 40 18 40 23.5C40 26 41 28.5 42.5 30.5C37 33 33.5 38 33.5 43.5C33.5 48.5 36 52.5 40 55.5C28 60 21 72 21 88H79C79 72 72 60 60 55.5C64 52.5 66.5 48.5 66.5 43.5C66.5 38 63 33 57.5 30.5C59 28.5 60 26 60 23.5C60 18 56 13.5 50 13.5z"/>' },
    // knight
    { solid: `<path class="pc-fill" d="${HORSE_BOOK}"/>` +
        '<ellipse class="pc-cut" cx="32.5" cy="34" rx="2.6" ry="4.4" transform="rotate(25 32.5 34)"/><circle class="pc-cut" cx="20.5" cy="57.5" r="2.5"/>',
      w: '<path class="pc-line" d="M52 47C53.5 44.5 54.5 42 55 38.5"/><circle class="pc-cut" cx="25" cy="64" r="1.7"/>',
      b: '<path class="pc-line" style="stroke-width:4.5" d="M57 27.5C72 32 81.5 52 82 85"/>' },
    // bishop
    { solid: '<path class="pc-fill" d="M50 77C46 82 40 80 28 80.5C18 81 10 84 10 87.5C10 92 18 90 28 89C38 88 44 90 50 85.5C56 90 62 88 72 89C82 90 90 92 90 87.5C90 84 82 81 72 80.5C60 80 54 82 50 77z"/>' +
        '<path class="pc-fill" d="M37.5 58H62.5C64 62 69 65 69 70C69 74 60 77 50 77C40 77 31 74 31 70C31 65 36 62 37.5 58z"/><circle class="pc-fill" cx="50" cy="15" r="6.5"/>' +
        '<path class="pc-fill" d="M50 22C42 27 28 33 28 46C28 52 32 56 37.5 58H62.5C68 56 72 52 72 46C72 33 58 27 50 22z"/>' +
        '<path class="pc-line" d="M43 40H57M50 32.5V47.5M33 68H67"/>',
      b: '<path class="pc-line" d="M38 58.5H62"/>' },
    // rook
    { solid: '<path class="pc-fill" d="M20.5 27V13.5H32V19H43V13.5H57V19H68V13.5H79.5V27L71.5 34V64L77 69.5V79H23V69.5L28.5 64V34z"/><path class="pc-fill" d="M16 79H84V89H16z"/>',
      w: '<path class="pc-line" d="M20.5 27H79.5M28.5 34H71.5M28.5 64H71.5M23 69.5H77"/>',
      b: '<path class="pc-line" d="M23 27H77M30.5 34H69.5M30.5 64H69.5M25.5 70H74.5M21 79H79"/>' },
    // queen
    { solid: `${TIPS.map(([x, y]) => `<circle class="pc-fill" cx="${x}" cy="${y}" r="7.6"/>`).join('')}<path class="pc-fill" d="${CROWN}"/>` +
        TIPS.map(([x, y]) => `<circle class="pc-in" cx="${x}" cy="${y}" r="5.9"/>`).join('') + `<path class="pc-fill" d="${DOME}"/>`,
      b: '<path class="pc-line" d="M25 78.5C27 76.5 29 76 32 75.8C44 74.8 56 74.8 68 75.8C71 76 73 76.5 75 78.5"/>' },
    // king
    { solid: '<path class="pc-edge" d="M50 6V24M42 12.5H58"/><path class="pc-fill" d="M50 53C50 53 59 40 59 31.5C59 25.5 55 22 50 22C45 22 41 25.5 41 31.5C41 40 50 53 50 53z"/>' +
        '<path class="pc-fill" d="M50 64V52C46 41 36 31.5 25 32C13 32.5 6 41 7 50C8 59 17 62 22.5 67zM50 64V52C54 41 64 31.5 75 32C87 32.5 94 41 93 50C92 59 83 62 77.5 67z"/>' + CROWN_BAND,
      b: '<path class="pc-line" d="M50 60V52C46 43 36.5 35.5 25.5 36C16 36.5 10.5 43 11.3 49.5C12 55.5 18.5 58.5 24 63M50 60V52C54 43 63.5 35.5 74.5 36C84 36.5 89.5 43 88.7 49.5C88 55.5 81.5 58.5 76 63M23.5 67C38 61 62 61 76.5 67"/>' },
    // amazon
    { solid: `<path class="pc-fill" d="${place(HORSE_BOOK, 0.88, -3.5, -5)}"/><ellipse class="pc-cut" cx="25.1" cy="24.9" rx="2.4" ry="4.1" transform="rotate(25 25.1 24.9)"/>` +
        AMAZON_TIPS.map(([x, y]) => `<circle class="pc-fill" cx="${x}" cy="${y}" r="6.7"/>`).join('') + `<path class="pc-fill" d="${AMAZON_CROWN}"/>` +
        AMAZON_TIPS.map(([x, y]) => `<circle class="pc-in" cx="${x}" cy="${y}" r="5"/>`).join('') + `<path class="pc-fill" d="${AMAZON_DOME}"/>`,
      b: AMAZON_TIPS.map(([x, y]) => `<circle class="pc-line" style="stroke-width:2.2" cx="${x}" cy="${y}" r="5.8"/>`).join('') +
        '<path class="pc-line" style="stroke-width:2.4" d="M24.5 65.5L36.2 72.3L37 52.2M42 51.8L50 68.3L58 51.8M63 52.2L63.8 72.3L75.5 65.5"/><path class="pc-line" d="M25.5 81C27 79.3 29 78.8 32 78.6C44 77.6 56 77.6 68 78.6C71 78.8 73 79.3 74.5 81"/>' },
    // knightrider
    { solid: `<path class="pc-fill" d="${place(HORSE_BOOK, 0.92, -6, -5)}"/><ellipse class="pc-cut" cx="23.9" cy="26.3" rx="2.5" ry="4.2" transform="rotate(25 23.9 26.3)"/>` +
        `<path class="pc-fill" d="${place(HORSE_BOOK, 0.72, 21, 16)}"/><ellipse class="pc-cut" cx="44.4" cy="40.5" rx="2.1" ry="3.6" transform="rotate(25 44.4 40.5)"/><circle class="pc-cut" cx="35.8" cy="57.4" r="1.9"/>` +
        '<path class="pc-fill" d="M20 89V83C20 79 22 77 26 77H82C86 77 88 79 88 83V89z"/>',
      b: `<path class="pc-line" style="stroke-width:2.4" d="${place(HORSE_BOOK.replace('L33 88', 'M33 88').replace(/z$/, ''), 0.72, 21, 16)}"/>` + '<path class="pc-line" d="M25.5 82H82.5"/>' },
  ];
  // The piece sets. art: what is inside the svg. style: its colours, for the selector `at` and the gradient `id`.
  // chips: [fill colours, edge] for the bits that fly off a captured piece in clips.
  const PIECE_SETS = {
    classic: {
      name: 'Classic',
      art: (type, c) => CLASSIC_SHAPES[type].solid + (CLASSIC_SHAPES[type][c] || ''),
      style: (at, id, c) => {
        const [fill, line] = c === 'w' ? ['#fff', '#000'] : ['#000', '#fff'];
        return `${at} .pc-fill{fill:${fill};stroke:#000;stroke-width:3.4;stroke-linejoin:round}${at} .pc-edge{fill:none;stroke:#000;stroke-width:3.4;stroke-linecap:round}` +
          `${at} .pc-line{fill:none;stroke:${line};stroke-width:3;stroke-linecap:round;stroke-linejoin:round}${at} .pc-cut{fill:${line}}${at} .pc-in{fill:${fill}}`;
      },
      stops: { w: [], b: [] },
      chips: { w: [['#ffffff', '#ececec'], '#000000'], b: [['#000000', '#2c2c2c'], '#ffffff'] },
    },
    modern: {
      name: 'Chess.com',
      art: type => [MODERN_SHAPES[type].back, MODERN_SHAPES[type]].map(p => (p ? `<g class="pc-edge">${p.solid}</g><g class="pc-fill">${p.solid}</g>${p.over}` : '')).join(''),
      style: (at, id, c) => {
        const [edge, shade, cut] = c === 'w' ? ['#6f6c69', '#c9c6c2', '#6a6764'] : ['#262422', '#3a3735', '#d3d0cc'];
        return `${at} .pc-edge{fill:${edge};stroke:${edge};stroke-width:4;stroke-linejoin:round}${at} .pc-fill{fill:url(#${id})}` +
          `${at} .pc-shade{fill:${shade}}${at} .pc-cut{fill:${cut}}${at} .pc-slit{fill:none;stroke:${cut};stroke-width:3.6;stroke-linecap:round}${at} .pc-rim{fill:none;stroke:${edge};stroke-width:2;stroke-linecap:round}`;
      },
      stops: { w: ['#ffffff', '#f8f8f7', '#dedcd9'], b: ['#6b6764', '#595552', '#454240'] }, // lit side to shaded side
      chips: { w: [['#ffffff', '#f8f8f7'], '#6f6c69'], b: [['#6b6764', '#595552'], '#262422'] },
    },
  };
  // Board styles: square and highlight colours for the board, and the backdrop used in video clips.
  // `lit` swaps the colour a square glows in for a kind of move that would blend into the board.
  const THEMES = {
    cosmic: { name: 'Cosmic', light: '#e9e4f5', dark: '#7b6fb0', last: 'rgba(155, 220, 255, 0.45)', prev: 'rgba(155, 220, 255, 0.2)',
      sel: 'rgba(255, 214, 102, 0.6)', dot: 'rgba(30, 20, 70, 0.32)', frame: 'rgba(139, 123, 255, 0.25)',
      video: { glow: '#8f6bff', bg: ['#2a1f5c', '#0e1028', '#0b2536'], stars: true, text: '#eef0ff', muted: '#a4aad2', chip: 'rgba(255,255,255,0.12)',
        card: '#1a1d3f', avatarW: '#8c86b8', avatarB: '#4a3f78' } },
    classical: { name: 'Classical', light: '#f0d9b5', dark: '#b58863', last: 'rgba(170, 190, 30, 0.45)', prev: 'rgba(170, 190, 30, 0.22)',
      sel: 'rgba(60, 120, 50, 0.5)', dot: 'rgba(40, 60, 20, 0.35)', frame: 'rgba(92, 56, 28, 0.95)',
      video: { glow: '#ffa63d', bg: ['#4a2f1c', '#2a1a10', '#1a100a'], text: '#fbf1e0', muted: '#cbb294', chip: 'rgba(255,235,205,0.14)',
        card: '#3a2417', avatarW: '#b58863', avatarB: '#5e4029', lit: { book: '#fff8e6' } } },
    chesscom: { name: 'Chess.com', light: '#ebecd0', dark: '#739552', last: 'rgba(255, 255, 51, 0.5)', prev: 'rgba(255, 255, 51, 0.22)',
      sel: 'rgba(255, 255, 51, 0.5)', dot: 'rgba(0, 0, 0, 0.16)', frame: 'rgba(0, 0, 0, 0.25)',
      video: { glow: '#8fe04a', bg: ['#302e2b', '#302e2b'], text: '#ffffff', muted: '#a9a7a4', chip: 'rgba(255,255,255,0.12)',
        card: '#262421', avatarW: '#81b64c', avatarB: '#5d5a56', lit: { plain: '#fff04a' } } },
    mono: { name: 'Black and white', light: '#f6f5f7', dark: '#7c7a80', last: 'rgba(255, 211, 77, 0.5)', prev: 'rgba(255, 211, 77, 0.22)',
      sel: 'rgba(255, 211, 77, 0.6)', dot: 'rgba(0, 0, 0, 0.26)', frame: 'rgba(255, 255, 255, 0.16)',
      video: { glow: '#d8d8e0', bg: ['#38383c', '#1b1b1e', '#0e0e10'], text: '#ffffff', muted: '#a9a9b0', chip: 'rgba(255,255,255,0.12)',
        card: '#232326', avatarW: '#a2a2a8', avatarB: '#4a4a4f' } },
  };
  const themeVars = T => {
    const v = { light: T.light, dark: T.dark, last: T.last, prev: T.prev, sel: T.sel, dot: T.dot, frame: T.frame };
    return Object.entries(v).map(([k, x]) => [`--${k}`, x]);
  };
  const pieceGradient = (id, stops) => (stops.length ? `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0.25">` +
    stops.map((s, i) => `<stop offset="${[0.2, 0.6, 1][i]}" stop-color="${s}"/>`).join('') + '</linearGradient>' : '');
  const eachPieceStyle = fn => Object.entries(PIECE_SETS).flatMap(([set, S]) => ['w', 'b'].map(c => fn(S, c, `pc-${set}-${c}`))).join('');
  document.body.insertAdjacentHTML('afterbegin', '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>' +
    eachPieceStyle((S, c, id) => pieceGradient(id, S.stops[c])) + '</defs><style>' +
    eachPieceStyle((S, c, id) => S.style('.' + id, id, c)) + '</style></svg>');
  // Mega and super pieces look the same as the normal ones, only bigger.
  const BIG_KIND = { [MEGA_PAWN]: 1, [MEGA]: 2, [MEGA_BISHOP]: 3, [MEGA_ROOK]: 4, [MEGA_QUEEN]: 5, [MEGA_KING]: 6, [SUPER_PAWN]: 1 };
  for (const shapes of [MODERN_SHAPES, CLASSIC_SHAPES]) for (const [big, small] of Object.entries(BIG_KIND)) shapes[big] = shapes[small];
  const pieceSvg = (type, color, set = G.pieces) => {
    const c = color === WHITE ? 'w' : 'b';
    return `<svg class="pc pc-${c} pc-${set}-${c}" data-piece="${type} ${color}" viewBox="0 0 100 100" aria-hidden="true">${PIECE_SETS[set].art(type, c)}</svg>`;
  };
  // The same piece as a stand-alone picture, with its colours written in, for drawing on a video frame.
  const pieceImage = (type, color) => {
    const S = PIECE_SETS[G.pieces], c = color === WHITE ? 'w' : 'b';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100"><defs>' + pieceGradient('g', S.stops[c]) +
      `</defs><style>${S.style('svg', 'g', c)}</style>${S.art(type, c)}</svg>`;
  };
  const PIECE_NAME = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king', 'amazon', 'knightrider', 'mega knight', '', '', '', 'mega pawn', 'mega bishop', 'mega rook', 'mega queen', 'mega king', 'super pawn'];
  const VALUE = [0, 1, 3, 3, 5, 9, 0, 12, 5, 12, 0, 0, 0, 8, 12, 20, 36, 0, 32];
  const BY_VALUE = [PAWN, 2, 3, RIDER, 4, MEGA_PAWN, 5, MEGA, MEGA_BISHOP, AMAZON, MEGA_ROOK, SUPER_PAWN, MEGA_QUEEN, KING, MEGA_KING]; // the order pieces are listed in

  const store = {
    get(k, d) { try { const v = localStorage.getItem('cosmicchess.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('cosmicchess.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
  };

  // Your own bots: a name you typed on top of a real bot, which does the playing.
  // Saved as [{ id, name, base, shown }], where base is the real bot's name and shown is the rating to display
  // (null for the real bot's own). The shown rating is only a label: it never changes how the bot plays.
  const REAL_BOTS = BOTS.filter(b => !b.custom && !b.rival);
  const botKey = b => (b.custom ? 'Custom' : b.rival ? 'rival' : b.mine ? `mine:${b.id}` : b.name); // how a choice of bot is remembered
  const BOT_COLORS = ['#e0567a', '#3f8efc', '#2fa66a', '#d9822b', '#9b5de5', '#1f9fb5', '#c2477f', '#6a7bff'];
  const RATING = /^-?\d{1,6}$/;
  // The initials and colour that stand in for a picture.
  function faceOf(name) {
    const words = name.split(/\s+/), letters = w => Array.from(w);
    const initials = (words.length > 1 ? (letters(words[0])[0] + letters(words[words.length - 1])[0]).toUpperCase() : letters(name).slice(0, 2).join(''));
    const sum = Array.from(name).reduce((n, ch) => n * 31 + ch.codePointAt(0) >>> 0, 7);
    return { initials, color: BOT_COLORS[sum % BOT_COLORS.length] };
  }
  function myBot({ id, name, base, shown }) {
    const real = REAL_BOTS.find(b => b.name === base);
    const own = RATING.test(String(shown ?? '')) ? +shown : null;
    return { mine: true, id, name, base, shown: own, ...faceOf(name),
      level: real.level, elo: own ?? real.elo, super: real.super, desc: `Plays like ${base}.`, opts: real.opts };
  }
  {
    const seen = new Set(), saved = store.get('myBots', []);
    for (const b of Array.isArray(saved) ? saved : []) {
      if (!b || typeof b.name !== 'string' || !b.name.trim() || !b.id || seen.has(b.id) || !REAL_BOTS.some(r => r.name === b.base)) continue;
      seen.add(b.id);
      BOTS.push(myBot(b));
    }
  }

  const G = {
    pos: new C.Position(),
    startFen: C.START_FEN,
    uci: [], san: [],
    playerColor: WHITE,
    botIdx: (() => {
      // The choice is remembered by name; older versions stored a list position instead.
      const old = ['Pip', 'Comet', 'Orbit', 'Nebula', 'Quasar', 'Custom'][store.get('bot', 2)];
      let name = store.get('botName', old || 'Orbit');
      if (name === 'Zenith') name = 'Cosmo'; // renamed
      if (name === 'Blackhole') name = 'Aura Loss Alfred'; // renamed
      const i = BOTS.findIndex(b => botKey(b) === name);
      return i >= 0 ? i : BOTS.findIndex(b => b.name === 'Orbit');
    })(),
    customElo: store.get('elo', 1200),
    colorChoice: store.get('color', 'w'),
    userFlip: false,
    over: null, started: false,
    selected: -1, targets: [], premoves: [], // premoves: [{ from, to }], played one at a time after the opponent's moves
    lastMove: null, hint: null,
    thinking: false, pendingPromo: null,
    soundOn: store.get('sound', true),
    markersOn: store.get('markers', true),
    pieces: Object.hasOwn(PIECE_SETS, store.get('pieces', '')) ? store.get('pieces', '') : 'classic',
    theme: Object.hasOwn(THEMES, store.get('theme', '')) ? store.get('theme', '') : 'cosmic',
    customMarks: store.get('customMarks', false),
    autoArrows: store.get('autoArrows', true), // the arrows a review draws by itself
    guide: store.get('guide', true), // the explanations in a review
    // Bot vs bot: mode is the setup choice; watch holds { [WHITE]: botIndex, [BLACK]: botIndex } during a match.
    mode: store.get('mode', 'play'),
    watchPick: (() => {
      const pick = store.get('watchPick', { w: 'Aura Loss Alfred', b: 'Pip' });
      for (const k of ['w', 'b']) if (pick[k] === 'Blackhole') pick[k] = 'Aura Loss Alfred'; // renamed
      return pick;
    })(),
    speed: store.get('speed', 'normal'),
    watch: null, paused: false,
    evalCp: 0,
    analysis: [], marks: [], gameId: 0, reviewBusy: false, popped: new Set(),
    // Both sides: moves ahead of the shown position (after stepping back), next move first,
    // and the players and result of a game loaded from a PGN.
    future: [], pgn: null, modalCloses: false,
    review: null, // while a finished game is reviewed: how to go back to it (see startReview)
    // Custom starting board: a FEN, or null for the normal one. `edit` is set while the board editor
    // is open: { board, side, tool, before }.
    customFen: null, edit: null,
  };
  // The position new games start from.
  const boardFen = () => (G.mode === 'match' || G.mode === 'puzzle' ? C.START_FEN : G.customFen || C.START_FEN); // a rating only means something on the normal board

  // ---------------- Engine workers (one plays, one reviews moves) ----------------
  let reqSeq = 0;
  function makeEngine() {
    const eng = { w: null, pending: new Map() };
    eng.start = () => {
      try {
        const src = `${CosmicChessModule.toString()}\n(${cosmicWorkerMain.toString()})(CosmicChessModule());`;
        eng.w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
        eng.w.onmessage = e => {
          const cb = eng.pending.get(e.data.id);
          if (!cb) return;
          eng.pending.delete(e.data.id);
          cb(e.data.error ? null : e.data.result, e.data.error);
        };
        eng.w.onerror = () => { eng.w = null; };
      } catch {
        eng.w = null;
      }
    };
    eng.ask = (msg, cb) => {
      const id = msg.id = ++reqSeq;
      eng.pending.set(id, cb);
      if (eng.w) { eng.w.postMessage(msg); return id; }
      // Fallback: search on the page (UI pauses briefly while the bot thinks).
      setTimeout(() => {
        if (!eng.pending.has(id)) return;
        eng.pending.delete(id);
        const pos = C.position(msg.startFen);
        for (const u of msg.moves) pos.makeMove(pos.moveFromUci(u));
        if (msg.type === 'analyze') return cb(pos.E.analyze(pos, msg.opts));
        if (msg.type === 'compare') return cb(pos.E.compare(pos, msg.played, msg.other, msg.timeMs));
        const r = pos.E.think(pos, msg.opts);
        cb(r && { uci: r.uci, score: r.score, depth: r.depth });
      }, 30);
      return id;
    };
    eng.cancel = () => {
      if (eng.pending.size && eng.w) { eng.w.terminate(); eng.start(); }
      eng.pending.clear();
    };
    eng.stop = () => { if (eng.w) eng.w.terminate(); eng.w = null; eng.pending.clear(); };
    eng.clear = () => { if (eng.w) eng.w.postMessage({ type: 'clear' }); else C.clearTT(); };
    eng.start();
    return eng;
  }

  // ---- Stockfish as the judge of moves ----
  // It takes the same requests as the app's own engine and gives the same answers. Its number says which
  // Stockfish to use: 0 for the game on the board, 1 to 4 for a clip. The app's own engine steps in for
  // boards that Stockfish can't play ('*' stands for every board: Stockfish doesn't start).
  const notForStockfish = new Set();
  function makeRater(who) {
    if (!STOCKFISH) return makeEngine();
    let own = null, seq = 0;
    const eng = { w: true, pending: new Map() };
    const usable = fen => !notForStockfish.has('*') && !notForStockfish.has(fen);
    // The analysis of one position (see C.analyze), or null if Stockfish was stopped or can't do it.
    const judge = async (fen, moves, lines, ms, again) => {
      const pos = C.position(fen);
      for (const u of moves) pos.makeMove(pos.moveFromUci(u));
      const legal = pos.legalMoves(), over = pos.E.settled(pos, legal);
      if (over) return over;
      const r = await STOCKFISH.rate(who, { game: 'ratings', fen, moves, lines: Math.min(lines, legal.length), ms }).catch(() => ({ error: 'start' }));
      if (r && r.error === 'start' && again) return judge(fen, moves, lines, ms, false);
      if (r && r.error) notForStockfish.add(r.error === 'board' ? fen : '*');
      if (!r || r.error) return null;
      const [best, next] = r.lines;
      if (!best || !legal.some(m => C.toUci(m) === best.uci)) return null;
      return { score: best.score, best: best.uci, second: next ? next.score : null, alt: next ? next.uci : null, legalCount: legal.length };
    };
    const ask = async ({ type, startFen, moves, played, other, timeMs }) => {
      if (type !== 'compare') return judge(startFen, moves, 2, RATE_MS, true);
      // Each move gets a search of its own, so a trick against either of them isn't missed.
      const a = await judge(startFen, moves.concat(played), 1, timeMs * 1.4, true);
      const b = a && await judge(startFen, moves.concat(other), 1, timeMs * 1.4, true);
      return b && { played: -a.score, other: -b.score };
    };
    eng.ask = (msg, cb) => {
      const id = ++seq;
      eng.pending.set(id, cb);
      const done = (r, err) => { if (eng.pending.delete(id)) cb(r, err); };
      const standIn = () => { if (eng.pending.has(id)) (own = own || makeEngine()).ask(msg, done); };
      if (!usable(msg.startFen)) standIn();
      else ask(msg).then(r => (r ? done(r) : standIn()), standIn);
    };
    eng.cancel = () => {
      if (eng.pending.size) STOCKFISH.stopRating(who, false);
      eng.pending.clear();
      if (own) own.cancel();
    };
    eng.stop = () => {
      eng.pending.clear();
      STOCKFISH.stopRating(who, true);
      if (own) own.stop();
      own = null;
    };
    eng.usesStockfish = () => usable(G.startFen);
    return eng;
  }
  const RATE_MS = 450;
  const botEngine = makeEngine(), reviewEngine = makeRater(0);

  function askEngine(opts, cb) {
    if (opts.stockfish) return askStockfish(opts, cb);
    return botEngine.ask({ startFen: G.startFen, moves: G.uci.slice(), opts }, cb);
  }

  // Stockfish only takes 8 by 8 boards without amazons, knightriders, mega or super pieces, with one king and no more than 8 pawns and 16 pieces a side. On any other, Cosmo plays in its place.
  let stockfishAsk = 0;
  function askStockfish(opts, cb) {
    const ask = ++stockfishAsk;
    const standIn = () => askEngine(BOTS.find(b => b.name === 'Cosmo').opts, cb);
    if (G.standIn) { standIn(); return; }
    STOCKFISH.go({ game: G.histId || G.gameId, fen: G.startFen, moves: G.uci.slice(), ms: opts.timeMs })
      .catch(() => ({ error: 'start' })).then(r => {
        if (ask !== stockfishAsk) return; // cancelled meanwhile
        if (r && r.uci) { cb(r); return; }
        G.standIn = `Stockfish ${r && r.error === 'board' ? 'can\'t play this board' : 'couldn\'t start'}, so Cosmo is playing in its place.`;
        updateStatus();
        standIn();
      });
  }

  function cancelEngine() {
    botEngine.cancel();
    if (STOCKFISH) { stockfishAsk++; STOCKFISH.stop(); }
    G.thinking = false; G.premoves = [];
    G.botToken = (G.botToken || 0) + 1;
  }

  // ---------------- Move review (brilliant … blunder markers) ----------------
  // Every marker is a coloured circle with a white shape on it, in a 100x100 box. Clips draw the same ones.
  // Shapes only use M, L, C, Q and Z with whole points, so `place` can resize and move them.
  const rounded = (r, ...pts) => pts.map(([x, y], i) => { // a shape with straight sides and rounded corners
    const near = ([a, b]) => { const k = r / Math.hypot(a - x, b - y); return `${(x + (a - x) * k).toFixed(2)} ${(y + (b - y) * k).toFixed(2)}`; };
    return `${i ? 'L' : 'M'}${near(pts[(i || pts.length) - 1])}Q${x} ${y} ${near(pts[(i + 1) % pts.length])}`;
  }).join('') + 'Z';
  // An exclamation mark and a question mark, both centred on x = 0.
  const BANG = rounded(2.2, [-7.9, 17.8], [7.9, 17.8], [6.9, 59.6], [-6.9, 59.6]) + rounded(2, [-7.3, 66.8], [7.3, 66.8], [7.3, 81.3], [-7.3, 81.3]);
  const ASK = 'M-17.2 26.5C-13 21 -7 18 -0.5 18C10 18 17.1 24.5 17.1 34C17.1 41 14 45.5 9.5 49.5C5.5 53 3.6 55 3.6 58.5Q3.5 60.2 1.9 60.2L-7.4 60.2Q-9 60.2 -9 58.5' +
    'C-9.1 52 -6.5 47.5 -1.5 43.3C2 40.4 3.8 38.5 3.8 35.5C3.8 32 1.3 30.6 -2 30.6C-5 30.6 -7 31.7 -9.2 33.6Q-10.4 34.6 -11.4 33.5L-17.1 28Q-18 27.2 -17.2 26.5Z' +
    rounded(2, [-9.6, 67], [4, 67], [4, 81.3], [-9.6, 81.3]);
  const row = (path, scale, ...at) => at.map(x => place(path, scale, x, 49.6 * (1 - scale))).join('');
  const PAGE = 'M1.5 3.2C3.6 2.3 5.8 2.4 7.5 4L7.5 13.6C5.8 12.2 3.6 12 1.5 12.8ZM14.5 3.2C12.4 2.3 10.2 2.4 8.5 4L8.5 13.6C10.2 12.2 12.4 12 14.5 12.8Z';
  const THUMB = rounded(1.2, [23.8, 41.8], [33, 41.8], [33, 74], [23.8, 74]) +
    'M38 45C45 40.5 52.5 35 54.8 28C55.9 24 56 17.5 59.4 17.5C62.8 17.5 64.7 23 64.3 30C64 34 62.7 38 61.3 41.3L74.5 41.3C77.5 41.3 78.5 44.5 77 47C78.4 49.5 78 53 76.3 55' +
    'C77.3 58 76.8 61 75 62.7C75.5 65.5 74.8 68 73 69.5C73.5 73 72 75.7 69 75.7C58 75.7 48 75 38 74Z';
  // shade: how dark the edge under the shape is.
  const mark = (color, path, label, phrase, shade = 0.5) => ({ color, path, shade, label, phrase, sym: '<svg viewBox="0 0 100 100" aria-hidden="true">' +
    `<path fill="#000" fill-opacity="${shade}" transform="translate(0 2.8)" d="${path}"/><path fill="#fff" d="${path}"/></svg>` });
  const MARKS = {
    spectacular: mark('#3ccfa6', row(BANG, 0.85, 29, 50, 71), 'Spectacular', 'SPECTACULAR!', 0.3),
    brilliant: mark('#1baaa6', row(BANG, 1, 37.5, 62.5), 'Brilliant', 'brilliant!', 0.25),
    great: mark('#749bbf', row(BANG, 1, 50), 'Great move', 'a great move'),
    best: mark('#81b64c', rounded(4.5, [50, 14], [60, 37], [84.5, 38.3], [65.9, 55.6], [72, 80], [50, 67], [28, 80], [34.1, 55.6], [15.5, 38.3], [40, 37]), 'Best move', 'the best move'),
    excellent: mark('#96bc4b', THUMB, 'Excellent', 'excellent', 0.2),
    good: mark('#77915f', rounded(1.5, [15.5, 50], [24, 41.5], [40.5, 57], [75, 23.8], [85, 33.8], [41.5, 77.5]), 'Good', 'good'),
    book: mark('#a47b58', place(PAGE, 4.7, 12.4, 11), 'Book move', 'a book move', 0.35),
    forced: mark('#858aa8', rounded(2, [20, 43], [50, 43], [50, 27], [80, 50], [50, 73], [50, 57], [20, 57]), 'Forced', 'the only legal move', 0.35),
    inaccuracy: mark('#f7c631', row(ASK, 1, 38) + row(BANG, 1, 68.4), 'Inaccuracy', 'an inaccuracy'),
    mistake: mark('#ffa459', row(ASK, 1, 51.5), 'Mistake', 'a mistake'),
    miss: mark('#ff7769', rounded(3.5, [31.3, 19.5], [50, 38.5], [68.7, 19.5], [80.3, 31], [61, 49.8], [80.3, 68.6], [68.7, 80.2], [50, 61], [31.3, 80.2], [19.7, 68.6], [39, 49.8], [19.7, 31]), 'Miss', 'a miss'),
    blunder: mark('#ca3431', row(ASK, 0.93, 34.3, 66.8), 'Blunder', 'a blunder', 0.25),
    catastrophe: mark('#7a0d13', row(ASK, 0.66, 26.6, 50.3, 74), 'Catastrophe', 'a CATASTROPHE'),
  };
  const BASE_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const reviewOrder = () => (G.customMarks ? ['spectacular', ...BASE_ORDER, 'catastrophe'] : BASE_ORDER);
  // Custom move markers: a move can carry an extra, stronger rating that only shows when the
  // setting is on, so switching it doesn't need the game to be analysed again.
  const markCls = mk => (G.customMarks && mk.extra ? mk.extra : mk.cls);
  const REVIEW_OPTS = { timeMs: 450, secondMs: 250 };
  const badgeHtml = (cls, extra = '') =>
    `<span class="badge ${cls} ${extra}" style="--mark:${MARKS[cls].color}" title="${MARKS[cls].label}">${MARKS[cls].sym}</span>`;
  const winProb = cp => (cp > C.MATE_BOUND ? 1 : cp < -C.MATE_BOUND ? 0 : 1 / (1 + Math.exp(-0.00368208 * cp)));
  const startSide = () => (G.startFen.split(' ')[1] === 'b' ? BLACK : WHITE);
  const sideAt = ply => startSide() ^ (ply & 1);
  // The whole line: the moves played to reach the shown position, then any moves ahead of it.
  const lineUci = () => (G.future.length ? G.uci.concat(G.future.map(f => f.uci)) : G.uci);
  const lineSan = () => (G.future.length ? G.san.concat(G.future.map(f => f.san)) : G.san);

  function resetReview(keepPlies) {
    reviewEngine.cancel();
    G.reviewBusy = false;
    G.analysis.length = Math.min(G.analysis.length, keepPlies + 1);
    G.marks.length = Math.min(G.marks.length, keepPlies);
  }

  // Analyse positions one by one in the background; each move is classified once the
  // positions before and after it are both analysed, and it has had a second look if it needs one.
  function requestReview() {
    if (G.reviewBusy || !reviewEngine.w || !G.started || puzzling()) return; // ratings would give a puzzle away
    const line = lineUci();
    let i = 0, look = null;
    while (i <= line.length && G.analysis[i] && !(i > 0 && !G.marks[i - 1] && (look = secondLook(gameLine(), i - 1)))) i++;
    if (i > line.length) return;
    G.reviewBusy = true;
    const gid = G.gameId, moves = line.slice(0, i), key = moves.join(' ');
    if (look) {
      const after = G.analysis[i];
      reviewEngine.ask(look, r => {
        G.reviewBusy = false;
        after.look = r || null;
        if (gid === G.gameId && G.analysis[i] === after && lineUci().slice(0, i).join(' ') === key) { classify(i - 1); renderReview(); }
        requestReview();
      });
      return;
    }
    reviewEngine.ask({ type: 'analyze', startFen: G.startFen, moves, opts: REVIEW_OPTS }, r => {
      G.reviewBusy = false;
      if (gid !== G.gameId || lineUci().slice(0, i).join(' ') !== key) { requestReview(); return; }
      G.analysis[i] = r || { failed: true };
      if (r) {
        if (i > 0) classify(i - 1);
        if (i === G.uci.length) { G.evalCp = sideAt(i) === WHITE ? r.score : -r.score; renderEval(); }
        renderReview();
      }
      requestReview();
    });
  }

  // Rating works on any line of moves: { startFen, uci, san, analysis }.
  const gameLine = () => ({ startFen: G.startFen, uci: lineUci(), san: lineSan(), analysis: G.analysis });
  function linePosition(line, ply) {
    const p = C.position(line.startFen);
    for (let k = 0; k < ply; k++) p.makeMove(p.moveFromUci(line.uci[k]));
    return p;
  }

  // Material balance (centipawns) for the side making move j, before it moves.
  function materialLead(line, j) {
    const pos = linePosition(line, j);
    let lead = 0;
    for (const p of pos.board) if (p) lead += (C.colorOf(p) === pos.side ? 1 : -1) * pos.E.VAL[C.typeOf(p)];
    return lead;
  }

  const isRecapture = ({ san, uci }, j) => {
    return j > 0 && san[j].includes('x') && san[j - 1].includes('x') && C.uciParts(uci[j])[1] === C.uciParts(uci[j - 1])[1];
  };

  function classify(j) {
    if (G.marks[j]) return;
    const mk = rateMove(gameLine(), j);
    if (mk) G.marks[j] = mk;
  }

  const isBook = (line, j) => line.startFen === C.START_FEN && C.isBookMove(line.uci.slice(0, j).join(' '), line.uci[j]);
  // Material offered by move j (0 if it isn't a sacrifice), worked out once.
  function sacrificeOf(line, j) {
    const B = line.analysis[j + 1];
    if (B.sac == null) { const pos = linePosition(line, j); B.sac = pos.E.sacrifice(pos, pos.moveFromUci(line.uci[j])); }
    return B.sac;
  }

  // The first scores come from separate quick searches, so they can differ by chance. Where that could
  // change a rating, the move gets a second look: a fair side-by-side search against the best other move.
  // Returns the request for the engine, or null if the rating is clear without it.
  function secondLook(line, j) {
    const A = line.analysis[j], B = line.analysis[j + 1], uci = line.uci[j];
    if (!A || !B || A.failed || B.failed || B.look !== undefined) return null;
    const played = -B.score, loss = winProb(A.score) - winProb(played), own = uci === A.best, other = own ? A.alt : A.best;
    let timeMs = 300;
    if (!other || A.legalCount === 1 || played > C.MATE_BOUND || loss > 0.45 || isBook(line, j)) timeMs = 0;
    else if (own) timeMs = loss > 0.04 || winProb(A.score) - winProb(A.second) >= 0.12 ? 300 : 0;
    else if (loss < 0.25 && sacrificeOf(line, j)) timeMs = 600; // a sacrifice takes longer to pay off
    if (!timeMs) { B.look = null; return null; }
    return { type: 'compare', startFen: line.startFen, moves: line.uci.slice(0, j), played: uci, other, timeMs };
  }

  function rateMove(line, j) {
    const A = line.analysis[j], B = line.analysis[j + 1];
    if (!A || !B || A.failed || B.failed || secondLook(line, j)) return null;
    const uci = line.uci[j], own = uci === A.best, look = B.look;
    let bestS = A.score, played = own ? bestS : -B.score, second = A.second, bestUci = A.best;
    if (look) {
      played = look.played;
      bestS = Math.max(look.other, played, A.score > C.MATE_BOUND ? A.score : -Infinity);
      second = own || uci === A.alt ? look.other : Math.max(look.other, second);
      if (own && look.other > played) bestUci = A.alt;
    }
    const loss = Math.max(0, winProb(bestS) - winProb(played));
    const isBest = loss < (own ? 0.01 : 0.004);
    let cls, sac = 0;
    const onlyMove = second != null && winProb(bestS) - winProb(second) >= 0.18;
    // Giving something up only counts when you weren't already well ahead, unless it forces mate.
    const fair = materialLead(line, j) < 300 || (played > C.MATE_BOUND && played >= bestS);
    if (isBook(line, j)) cls = 'book';
    else if (A.legalCount === 1) cls = 'forced';
    // A sacrifice may fall a little short of the engine's first choice: many sound ones do.
    else if (loss <= 0.07 && winProb(played) >= 0.45 && fair && (sac = sacrificeOf(line, j))) cls = 'brilliant';
    else if (isBest && onlyMove && winProb(bestS) >= 0.35 && !isRecapture(line, j)) cls = 'great';
    else if (isBest) cls = 'best';
    else if (loss <= 0.02) cls = 'excellent';
    else if (loss <= 0.05) cls = 'good';
    else if (loss <= 0.10) cls = 'inaccuracy';
    else if (loss <= 0.20) cls = 'mistake';
    else cls = 'blunder';
    // Miss: the chance was there (the other side just slipped up, or there was a forced mate) and it went by,
    // but it only cost the chance: you aren't worse off than before.
    const before = line.analysis[j - 1], had = winProb(bestS), mateMissed = bestS > C.MATE_BOUND && played <= C.MATE_BOUND;
    const gift = before && !before.failed && before.score != null && had - (1 - winProb(before.score)) >= 0.1;
    if ((cls === 'mistake' || cls === 'blunder') && winProb(played) >= 0.4 && (gift || mateMissed)) cls = 'miss';
    // Spectacular: a brilliant sacrifice of a rook or more, the only move that works, or one that
    // starts a forced mate. Catastrophe: a blunder that throws the game away: winning (or level)
    // to lost, walking into a forced mate, or missing a forced mate of your own.
    let extra = null;
    if (cls === 'brilliant' && (sac >= 400 || onlyMove || played > C.MATE_BOUND)) extra = 'spectacular';
    else if (cls === 'blunder' && (loss >= 0.4 || (played < -C.MATE_BOUND && bestS > -C.MATE_BOUND))) extra = 'catastrophe';
    else if (loss > 0.2 && mateMissed && winProb(played) < 0.8) extra = 'catastrophe';
    let bestSan = null;
    if (bestUci && !isBest) {
      const p = linePosition(line, j), bm = p.moveFromUci(bestUci);
      if (bm) bestSan = p.san(bm);
    }
    return { cls, extra, loss, bestSan, bestUci, bestS, played, second, at: Date.now() };
  }

  // The words for a rated move (see explain.js), worked out the first time they are needed.
  function whyOf(j) {
    const mk = G.marks[j];
    if (mk && !mk.why) {
      try { mk.why = CosmicExplain.explain(C, gameLine(), j, mk); } catch { mk.why = { text: '', better: '', best: null, reply: null }; }
    }
    return mk && mk.why;
  }
  const boldMoves = t => escapeHtml(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const REVIEW_SWITCHES = [['arrowsToggle', 'autoArrows'], ['guideToggle', 'guide']];
  const KEY_MARKS = ['brilliant', 'great', 'miss', 'mistake', 'blunder'];
  const isKeyMove = j => !!G.marks[j] && KEY_MARKS.includes(G.marks[j].cls);
  // The arrows of a review: the better move in green, and the answer that punishes the one played in red.
  function reviewArrows() {
    const j = G.uci.length - 1;
    if (!both() || !G.started || !G.markersOn || !G.autoArrows || j < 0 || !G.marks[j]) return [];
    const why = whyOf(j);
    return [why.reply && ['reply', why.reply], why.best && ['better', why.best]].filter(Boolean);
  }
  // An arrow between the middles of two squares. A knight's jump bends: the long way first, then the short one.
  function arrowPoints([x1, y1], [x2, y2], bend) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, w = 0.09, s = 0.3; // starts a little off the middle, and its head ends just before it
    const write = (ox, oy, [ux, uy], [vx, vy], pts) => pts.map(([a, b]) => `${(ox + ux * a + vx * b).toFixed(3)},${(oy + uy * a + vy * b).toFixed(3)}`).join(' ');
    if (bend && Math.abs(dx * dy) === 2) {
      const wide = Math.abs(dx) === 2, u = wide ? [dx / 2, 0] : [0, dy / 2], v = wide ? [0, dy] : [dx, 0], h = 0.48;
      return write(x1, y1, u, v, [[s, -w], [2 + w, -w], [2 + w, h], [2.25, h], [2, 0.9], [1.75, h], [2 - w, h], [2 - w, w], [s, w]]);
    }
    const e = len - 0.1, h = e - 0.42;
    return write(x1, y1, [dx / len, dy / len], [-dy / len, dx / len], [[s, -w], [h, -w], [h, -0.25], [e, 0], [h, 0.25], [h, w], [s, w]]);
  }
  function renderArrows() {
    const { W, H } = G.pos, svg = $('arrows'), shape = (cls, points) => `<polygon class="${cls}" points="${points}"/>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = reviewArrows().map(([cls, { uci, san }]) => {
      const { from, to } = uciSquares(uci), n = spanOfSan(san);
      return shape(cls, arrowPoints(bigMiddle(from, n), bigMiddle(to, n), false));
    }).join('') + [...drawn.arrows.values(), ...(drawing && drawing.to >= 0 && drawing.to !== drawing.from ? [drawing] : [])]
      .map(a => shape('draw-' + a.color, arrowPoints(bigMiddle(a.from, 1), bigMiddle(a.to, 1), true))).join('');
  }

  // ---------------- Your own arrows and highlighted squares ----------------
  // Right-click a square to highlight it, or drag with the right button to draw an arrow. The same again takes it away,
  // and a left click clears them all. Shift, Ctrl and Alt give other colours.
  const drawn = { arrows: new Map(), squares: new Map() }; // 'from-to' -> { from, to, color }, square -> colour
  let drawing = null; // the arrow being drawn: { from, to, color }
  const drawColor = e => (e.shiftKey ? 'green' : e.ctrlKey ? 'red' : e.altKey ? 'blue' : 'orange');
  function clearDrawn() {
    drawing = null;
    if (!drawn.arrows.size && !drawn.squares.size) return false;
    drawn.arrows.clear(); drawn.squares.clear();
    return true;
  }
  function finishDrawing() {
    const { from, to, color } = drawing;
    drawing = null;
    if (to < 0) { renderArrows(); return false; } // let go outside the board
    if (from === to) {
      if (G.premoves.length) return false; // a right click takes premoves back
      if (drawn.squares.get(to) === color) drawn.squares.delete(to); else drawn.squares.set(to, color);
    } else {
      const key = from + '-' + to, was = drawn.arrows.get(key);
      if (was && was.color === color) drawn.arrows.delete(key); else drawn.arrows.set(key, { from, to, color });
    }
    renderSquares();
    return from !== to;
  }

  // Stepping through a game: the last move only, with its explanation and the better move.
  function reviewCard() {
    const j = G.uci.length - 1, mk = G.marks[j], why = G.guide && whyOf(j);
    const next = lineUci().findIndex((u, k) => k > j && isKeyMove(k));
    const more = next < 0 ? '' : `<button type="button" class="small" data-go="${next + 1}">Next key moment ▶</button>`;
    if (j < 0) return (G.guide && lineUci().length ? '<div class="why">Step through the game with ▶ to see each move explained.</div>' : '') + more;
    return coachRow(j, G.guide) + (why && why.text ? `<div class="why">${boldMoves(why.text)}</div>` : '') +
      (why && why.better ? `<div class="why better"><i>Better</i>${boldMoves(why.better)}</div>` : '') + more;
  }
  // The key moments of the game, for the review window.
  function keyMoments() {
    const first = +G.startFen.split(' ')[5] || 1, off = startSide() === BLACK ? 1 : 0, sans = lineSan();
    const rows = sans.map((san, j) => {
      if (!isKeyMove(j)) return '';
      const why = G.guide ? whyOf(j) : { text: '', better: '' }, n = first + ((j + off) >> 1);
      return `<button type="button" class="moment" data-go="${j + 1}">${badgeHtml(markCls(G.marks[j]))}<span><b>${n}${sideAt(j) === BLACK ? '…' : '.'} ${san}</b> ${boldMoves(why.text)}${
        why.better ? `<span class="better"><i>Better</i>${boldMoves(why.better)}</span>` : ''}</span></button>`;
    }).join('');
    return rows && `<h3 class="moments-title">Key moments</h3><div class="moments">${rows}</div>`;
  }

  function coachRow(j, explained) {
    const who = escapeHtml(sideName(sideAt(j)));
    const mk = G.marks[j];
    if (!mk) {
      const pending = G.analysis[j] && G.analysis[j].failed ? '' : ' <span class="muted">· rating…</span>';
      return `<div class="coach-row"><span class="badge pending">…</span><span>${who}: <b>${G.san[j]}</b>${pending}</span></div>`;
    }
    const cls = markCls(mk);
    const better = !explained && mk.bestSan && ['good', 'inaccuracy', 'mistake', 'miss', 'blunder', 'catastrophe'].includes(cls)
      ? ` Best was <b>${mk.bestSan}</b>.` : '';
    return `<div class="coach-row">${badgeHtml(cls)}<span>${who}: <b>${G.san[j]}</b> is ${MARKS[cls].phrase}${MARKS[cls].phrase.endsWith('!') ? '' : '.'}${better}</span></div>`;
  }

  function renderCoach() {
    const n = G.uci.length;
    const review = both() && G.started;
    $('coach').classList.toggle('reviewing', review && G.guide && !!lineUci().length);
    $('coach').innerHTML = puzzling() ? '' : review ? reviewCard() : [n - 2, n - 1].filter(j => j >= 0).map(coachRow).join('');
  }

  function reviewStats(marks = G.marks, sideOf = sideAt) {
    const stats = [{ counts: {}, acc: [] }, { counts: {}, acc: [] }];
    marks.forEach((mk, j) => {
      if (!mk) return;
      const st = stats[sideOf(j)];
      const cls = markCls(mk);
      st.counts[cls] = (st.counts[cls] || 0) + 1;
      const acc = mk.cls === 'book' || mk.cls === 'forced' ? 100
        : 103.1668 * Math.exp(-0.04354 * mk.loss * 100) - 3.1669;
      st.acc.push(Math.max(0, Math.min(100, acc)));
    });
    return stats;
  }

  const avg = a => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '–');

  function renderStats() {
    $('modalPgn').hidden = !lineUci().length; // resigned before any move
    const el = $('modalStats');
    const st = reviewStats();
    // Columns: you then the bot, or White then Black in bot vs bot.
    const byColour = G.watch || both();
    const colA = byColour ? WHITE : G.playerColor, colB = colA ^ 1;
    const you = st[colA], bot = st[colB];
    const headA = byColour ? escapeHtml(sideName(WHITE)) : 'You', headB = byColour ? escapeHtml(sideName(BLACK)) : escapeHtml(foe().name);
    const done = G.marks.filter(Boolean).length;
    const list = el.querySelector('.moments'), scrolled = list ? list.scrollTop : 0;
    $('modalReview').hidden = both() || puzzling() || !lineUci().length;
    el.innerHTML = `<table class="stats"><thead><tr><th></th><th>${headA}</th><th>${headB}</th></tr></thead><tbody>
      <tr class="acc"><td>Accuracy</td><td>${avg(you.acc)}</td><td>${avg(bot.acc)}</td></tr>
      ${reviewOrder().map(c => {
        const a = you.counts[c] || 0, b = bot.counts[c] || 0;
        return `<tr class="${a + b ? '' : 'zero'}"><td>${badgeHtml(c)}${MARKS[c].label}</td><td>${a}</td><td>${b}</td></tr>`;
      }).join('')}</tbody></table>` +
      (done < lineUci().length ? `<div class="stats-note">Reviewing moves… ${done}/${lineUci().length}</div>` : '') + keyMoments();
    if (scrolled) el.querySelector('.moments').scrollTop = scrolled;
  }

  function renderReview() {
    renderSquares();
    renderMoves();
    renderCoach();
    if (!$('modal').hidden) renderStats();
  }

  // ---------------- Helpers ----------------
  const flipped = () => (G.playerColor === BLACK) !== G.userFlip;
  const toDisp = sq => (flipped() ? G.pos.board.length - 1 - sq : sq); // its place on screen: 0 is the top left square
  // The squares of a move written like 'e2e4'.
  const uciSquares = uci => { const [from, to] = C.uciParts(uci).map(G.pos.E.sqFromName); return { from, to }; };
  const spanOfSan = san => C.spanOf(Math.max(1, PIECE_LETTERS.indexOf(san[0]))); // how many squares wide the piece is
  // All the squares a move starts from and lands on: four each for a mega piece, sixteen for a super one.
  const moveSquares = (uci, san) => { const { from, to } = uciSquares(uci), body = sq => G.pos.E.bigBody(sq, spanOfSan(san)); return new Set([...body(from), ...body(to)]); };
  const botColor = () => G.playerColor ^ 1;
  // "Both sides" practice: you move for White and Black, and no bot plays.
  const both = () => G.mode === 'both';
  // Matchmaking: a row of games against bots that get harder when you win and easier when you lose.
  const matching = () => G.mode === 'match';
  // A party: a game against a friend on another computer.
  const online = () => G.mode === 'party';
  // Puzzles: positions with a forced mate for you to find.
  const puzzling = () => G.mode === 'puzzle';
  // Who you play against: a bot, or in a party your friend.
  const foe = () => (online() ? party.friend : matching() ? RIVAL : BOTS[G.botIdx]);
  const playerTurn = () => !G.watch && G.started && !G.over && !G.thinking && !G.premoves.length && (both() || G.pos.side === G.playerColor) && (!online() || party.phase === 'on') && !(puzzling() && puzzle.showing);
  const colorWord = c => (c === WHITE ? 'White' : 'Black');
  const botByName = name => {
    const i = BOTS.findIndex(b => botKey(b) === name);
    return i >= 0 ? i : 0;
  };
  // The bots of a bot-vs-bot match: the running match, or the picks shown on the setup screen.
  const watchBots = () => G.watch || (!G.started && G.mode === 'watch'
    ? { [WHITE]: botByName(G.watchPick.w), [BLACK]: botByName(G.watchPick.b) } : null);
  // Index of the bot playing `color`, or -1 when that side is a person.
  const botIdxFor = color => {
    if (both() || online() || puzzling()) return -1;
    const w = watchBots();
    if (w) return w[color];
    return color === G.playerColor ? -1 : BOTS.indexOf(foe());
  };
  // A bot's avatar: its picture if it has one, otherwise its initials on its colour.
  const avatarHtml = b => (b.img
    ? `<div class="avatar pic" style="background-color:${b.color}"><img src="${b.img}" alt="" draggable="false"></div>`
    : `<div class="avatar" style="background:${b.color}">${escapeHtml(b.initials)}</div>`);
  function setAvatar(el, b) {
    el.className = 'avatar' + (b.img ? ' pic' : '');
    el.style.background = b.color;
    el.innerHTML = b.img ? `<img src="${b.img}" alt="" draggable="false">` : escapeHtml(b.initials);
  }
  const botLabel = b => (b.custom ? `Custom ${b.elo}` : b.name);
  // Name of whoever plays `color`; in bot vs bot the colour is added so Pip vs Pip stays clear.
  const sideName = color => {
    const i = botIdxFor(color);
    if (i < 0) return both() ? (G.pgn ? G.pgn.names[color] : colorWord(color)) : online() && color !== G.playerColor ? party.friend.name : puzzling() && color !== G.playerColor ? 'Defender' : 'You';
    return G.watch ? `${botLabel(BOTS[i])} (${colorWord(color)})` : BOTS[i].name;
  };
  const WATCH_DELAY = { slow: 1800, normal: 700, fast: 150 };
  const escapeHtml = t => String(t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  function sqFromPoint(x, y) {
    const r = $('board').getBoundingClientRect(), { W, H } = G.pos;
    const col = Math.floor(((x - r.left) / r.width) * W);
    const row = Math.floor(((y - r.top) / r.height) * H);
    if (col < 0 || col >= W || row < 0 || row >= H) return -1;
    return toDisp(row * W + col); // toDisp is its own inverse
  }

  // ---------------- Sound ----------------
  // The sound every move makes, from songs/piece.js. Without that file it stays null and the app's own knocks play.
  let actx = null, tock = null;
  function sound(kind) {
    if (!G.soundOn) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const wave = tock || CosmicMusic.moveSound(kind), buf = actx.createBuffer(1, wave.length, CosmicMusic.RATE), src = actx.createBufferSource(), g = actx.createGain();
      buf.copyToChannel(wave, 0);
      src.buffer = buf;
      g.gain.value = 0.55;
      src.connect(g).connect(actx.destination);
      src.start();
    } catch { /* audio not available */ }
  }

  // ---------------- Rendering ----------------
  function renderSquares() {
    const sqEl = $('squares'), { W, H } = G.pos;
    sqEl.innerHTML = '';
    document.documentElement.style.setProperty('--cols', W);
    document.documentElement.style.setProperty('--rows', H);
    const checkSq = (!G.over || G.over.reason === 'checkmate') && G.pos.inCheck() ? G.pos.kingSq[G.pos.side] : -1;
    const megaCheck = checkSq >= 0 && C.typeOf(G.pos.board[checkSq]) === MEGA_KING;
    const span = heldSpan(), dotSet = new Set(span > 1 ? [] : G.targets);
    // Markers stay on both of the last two moves (yours and the bot's), each on the square it landed on.
    const badgeSquares = new Map();
    for (const j of [G.uci.length - 2, G.uci.length - 1]) {
      if (j < 0 || !G.marks[j]) continue;
      const { to } = uciSquares(G.uci[j]);
      const past = spanOfSan(G.san[j]) - 1;
      badgeSquares.set(flipped() ? to : to + past * (1 - W), j); // top right on screen
    }
    const trail = j => (G.uci[j] ? moveSquares(G.uci[j], G.san[j]) : new Set());
    const lastMove = G.lastMove ? trail(G.uci.length - 1) : new Set(), prevMove = trail(G.uci.length - 2);
    const { board: shown, squares: planned } = withPremoves();
    const chosen = G.selected < 0 ? [] : G.pos.E.bodyOf(shown, G.selected);
    const takes = sq => shown[sq] || (G.pos.ep === sq && C.typeOf(shown[G.selected]) === PAWN);
    for (let d = 0; d < W * H; d++) {
      const sq = toDisp(d), r = Math.floor(sq / W), c = sq % W;
      const el = document.createElement('div');
      el.className = 'sq ' + ((H - r + c) & 1 ? 'dark' : 'light'); // a1 is always dark
      el.dataset.sq = sq;
      if (lastMove.has(sq)) el.classList.add('last');
      else if (prevMove.has(sq)) el.classList.add('prev');
      if (planned.has(sq)) el.classList.add('pre');
      if (chosen.includes(sq)) el.classList.add('sel');
      if (G.hint && G.hint.has(sq)) el.classList.add('hint');
      if (sq === checkSq && !megaCheck) el.classList.add('check');
      if (drawn.squares.has(sq)) el.classList.add('drawn', 'draw-' + drawn.squares.get(sq));
      if (dotSet.has(sq)) {
        const dot = document.createElement('div');
        dot.className = 'dot' + (takes(sq) ? ' cap' : '');
        el.appendChild(dot);
      }
      if (badgeSquares.has(sq)) {
        const j = badgeSquares.get(sq);
        el.insertAdjacentHTML('beforeend', badgeHtml(markCls(G.marks[j]), 'board-badge' + (G.popped.has(j) ? '' : ' pop')));
        G.popped.add(j);
      }
      if (d % W === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${H - r}</span>`);
      if (d >= W * (H - 1)) el.insertAdjacentHTML('beforeend', `<span class="coord file">${String.fromCharCode(97 + c)}</span>`);
      sqEl.appendChild(el);
    }
    if (megaCheck) { // one glow behind all four squares
      const [x, y] = bigMiddle(checkSq, 2), glow = document.createElement('div');
      glow.className = 'mega-check';
      glow.style.left = x * 100 / W + '%'; glow.style.top = y * 100 / H + '%';
      sqEl.appendChild(glow);
    }
    renderArrows();
    // A big piece's circles are huge, each in the middle of the squares it would land on. Where it slides one square at a time they
    // are small, or they would cover each other.
    if (span > 1) {
      const slides = slidesBig(shown[G.selected]);
      for (const to of G.targets) {
        const [x, y] = bigMiddle(to, span), dot = document.createElement('div');
        dot.className = 'big-dot' + (slides ? ' small' : '') + (G.pos.E.bigBody(to, span).some(q => shown[q] && !chosen.includes(q)) ? ' cap' : '');
        dot.dataset.to = to;
        dot.style.setProperty('--span', span);
        dot.style.left = x * 100 / W + '%'; dot.style.top = y * 100 / H + '%';
        sqEl.appendChild(dot);
      }
    }
  }
  const heldSpan = () => (G.selected >= 0 ? C.spanOf(C.typeOf(withPremoves().board[G.selected])) : 1); // how many squares wide the chosen piece is
  const slidesBig = p => [MEGA_BISHOP, MEGA_ROOK, MEGA_QUEEN, MEGA_KING].includes(C.typeOf(p));
  // The middle of a piece on screen, in squares from the top left of the board, by its bottom left square and how many squares wide it is.
  const bigMiddle = (sq, n) => { const d = toDisp(sq), W = G.pos.W, x = d % W, y = Math.floor(d / W), half = n / 2; return flipped() ? [x + 1 - half, y + half] : [x + half, y + 1 - half]; };

  const pieceEls = new Map();
  // Puts a piece on its square. A big piece is placed by its bottom left one, and drawn from whichever is top left on screen.
  function placeEl(el, sq) {
    const { W, H } = G.pos, past = (+el.dataset.span || 1) - 1, d = toDisp(flipped() ? sq + past : sq - past * W);
    el.style.left = (d % W) * 100 / W + '%';
    el.style.top = Math.floor(d / W) * 100 / H + '%';
  }

  function renderPieces(anim) {
    const layer = $('pieces');
    layer.innerHTML = '';
    pieceEls.clear();
    const b = withPremoves().board;
    for (let sq = 0; sq < b.length; sq++) {
      const p = b[sq];
      if (!p || C.isPart(C.typeOf(p))) continue; // a big piece is drawn once, not on each square
      const el = document.createElement('div');
      el.className = 'piece ' + (C.colorOf(p) === WHITE ? 'w' : 'b') + (C.isBig(C.typeOf(p)) ? ' mega' : '');
      el.dataset.span = C.spanOf(C.typeOf(p));
      el.style.setProperty('--span', el.dataset.span);
      el.innerHTML = pieceSvg(C.typeOf(p), C.colorOf(p));
      const startSq = anim && anim.has(sq) && p === G.pos.board[sq] ? anim.get(sq) : sq;
      placeEl(el, startSq);
      layer.appendChild(el);
      for (const q of G.pos.E.bodyOf(b, sq)) pieceEls.set(q, el);
      if (startSq !== sq) {
        el.style.zIndex = 5;
        el.getBoundingClientRect(); // flush so the transition runs
        placeEl(el, sq);
      }
    }
    if (drag) { // the piece in your hand stays there while the board is drawn again
      const p = b[drag.sq];
      if (!p || !canHold(p)) drag = null;
      else {
        drag.el = pieceEls.get(drag.sq);
        if (drag.moved) { drag.el.classList.add('dragging'); carry(drag.el, drag.last); }
      }
    }
  }

  function renderBars() {
    const bottomColor = flipped() ? BLACK : WHITE;
    const setBar = (pre, color) => {
      const idx = botIdxFor(color), isPlayer = idx < 0, bot = BOTS[idx];
      const av = $(pre + 'Avatar'), name = $(pre + 'Name');
      if (isPlayer && both() && G.pgn) {
        const n = G.pgn.names[color], elo = G.pgn.elos[color];
        av.className = 'avatar'; av.style.background = color === WHITE ? '#8c86b8' : '#3a335c';
        av.textContent = n.replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || '?';
        name.innerHTML = `<span class="bot-name">${escapeHtml(n)}</span>${elo ? ` <span class="rating" title="Rating">${escapeHtml(elo)}</span>` : ''}` +
          ` <small>${color === WHITE ? 'White' : 'Black'}</small>`;
      } else if (online() && color !== G.playerColor) {
        setAvatar(av, party.friend);
        name.innerHTML = `<span class="bot-name">${escapeHtml(party.friend.name)}</span> <small>${color === WHITE ? 'White' : 'Black'}</small>`;
      } else if (puzzling() && color !== G.playerColor) {
        setAvatar(av, { color: '#5a4a9c', initials: '🧩' });
        name.innerHTML = `Defender <small>${color === WHITE ? 'White' : 'Black'}</small>`;
      } else if (isPlayer) {
        av.className = 'avatar you'; av.style.background = ''; av.textContent = 'You';
        name.innerHTML = `You <small>${color === WHITE ? 'White' : 'Black'}</small>`;
      } else {
        setAvatar(av, bot);
        name.innerHTML = `<span class="bot-name">${bot.custom ? 'Custom bot' : escapeHtml(bot.name)}</span> <span class="rating" title="Rating">${bot.elo}</span>` +
          ` <small>${color === WHITE ? 'White' : 'Black'}</small>`;
      }
      $(pre + 'Captured').innerHTML = capturedHtml(color);
    };
    setBar('bottom', bottomColor);
    setBar('top', bottomColor ^ 1);
    // The thinking dots live in the top bar; move them to whichever bar the bot is in.
    const th = $('thinking');
    const thinker = watchBots() ? G.pos.side : botColor();
    const botBar = bottomColor === thinker ? $('bottomBar') : $('topBar');
    if (th.parentElement !== botBar) botBar.appendChild(th);
    th.classList.toggle('on', G.thinking || (online() && G.started && !G.over && party.phase === 'on' && G.pos.side !== G.playerColor));
  }

  function countPieces(board) {
    const counts = [0, 1].map(() => new Array(PIECE_NAME.length).fill(0));
    for (const p of board) if (p && !C.isPart(C.typeOf(p))) counts[C.colorOf(p)][C.typeOf(p)]++; // a big piece's other squares are not pieces of their own
    return counts;
  }
  let startCounts = { fen: '', counts: null }; // pieces on the board the game started from
  function capturedHtml(color) {
    if (G.edit) return '';
    // Pieces of the opposite colour that `color` has captured, plus material lead.
    const counts = countPieces(G.pos.board);
    if (startCounts.fen !== G.startFen) {
      startCounts = { fen: G.startFen, counts: countPieces(C.position(G.startFen).board) };
    }
    const opp = color ^ 1;
    const taken = counts[opp].map((n, t) => Math.max(0, startCounts.counts[opp][t] - n));
    // Big custom armies: too many to line up, so show one of each with a count.
    const compact = taken.reduce((a, b) => a + b, 0) > 15;
    let html = '';
    for (const t of BY_VALUE) {
      if (compact && taken[t]) html += `${pieceSvg(t, opp)}<span class="times">×${taken[t]}</span>`;
      else html += pieceSvg(t, opp).repeat(taken[t]);
    }
    let mat = 0;
    for (const p of G.pos.board) if (p) mat += (C.colorOf(p) === color ? 1 : -1) * (VALUE[C.typeOf(p)] || 0);
    if (mat > 0) html += `<span class="adv">+${mat}</span>`;
    return html;
  }

  function renderMoves() {
    const ol = $('moves');
    ol.innerHTML = '';
    const blackFirst = G.startFen.split(' ')[1] === 'b', off = blackFirst ? 1 : 0;
    const sans = lineSan();
    const list = blackFirst ? ['…', ...sans] : sans;
    const nav = both() && G.started;
    ol.classList.toggle('navigable', nav);
    for (let i = 0; i < list.length; i += 2) {
      const li = document.createElement('li');
      const n = i / 2 + 1;
      const cell = k => {
        if (k >= list.length) return '<span class="mv"></span>';
        const j = k - off; // index of the move in the line
        if (j < 0) return `<span class="mv">${list[k]}</span>`;
        const mk = G.marks[j];
        const cls = j === G.uci.length - 1 ? ' cur' : j >= G.uci.length ? ' future' : '';
        return `<span class="mv${cls}"${nav ? ` data-ply="${j + 1}"` : ''}>${mk ? badgeHtml(markCls(mk)) : ''}${list[k]}</span>`;
      };
      li.innerHTML = `<span class="num">${n}.</span>` + cell(i) + cell(i + 1);
      ol.appendChild(li);
    }
    const cur = G.future.length && ol.querySelector('.mv.cur');
    if (cur) ol.scrollTop = Math.max(0, cur.offsetTop - ol.offsetTop - ol.clientHeight / 2);
    else if (!G.future.length) ol.scrollTop = ol.scrollHeight;
    else ol.scrollTop = 0;
  }

  function renderEval() {
    const cp = G.evalCp;
    const pct = Math.abs(cp) > 90000 ? (cp > 0 ? 100 : 0) : 50 + 50 * Math.tanh(cp / 500);
    $('evalFill').style.height = Math.max(2, Math.min(98, pct)) + '%';
    $('evalFill').parentElement.classList.toggle('flipped', flipped());
    const num = $('evalNum');
    num.textContent = Math.abs(cp) > C.MATE_BOUND ? 'M' + Math.ceil((100000 - Math.abs(cp)) / 2)
      : (Math.abs(cp) / 100).toFixed(1);
    // Show the number at the end of the bar belonging to the side that is better.
    num.classList.toggle('at-top', (cp >= 0) === flipped());
    num.classList.toggle('dark', cp >= 0);
  }

  function setStatus(text, cls) {
    const s = $('status');
    s.textContent = text;
    s.className = 'status' + (cls ? ' ' + cls : '');
  }

  function updateStatus() {
    const bot = foe(), note = G.standIn ? ' ' + G.standIn : '';
    if (!G.started) {
      return setStatus(G.mode === 'watch' ? 'Pick two bots and press Start match.'
        : both() ? 'Press Start board to move for both sides.'
        : online() ? (party.phase === 'idle' ? 'Open a party, or join one with a code.' : 'Waiting for the other player.')
        : puzzling() ? 'Pick a difficulty and a game stage, then press Start puzzles.'
        : matching() ? (matchOn() ? 'Your next opponent is waiting.' : 'Pick how many games and press Find a match.') : 'Pick a bot and press New game.');
    }
    if (puzzling()) return setStatus(...puzzleStatus());
    if (both()) {
      if (G.over) {
        return setStatus(G.over.winner === -1 ? `Draw by ${G.over.reason}.` : `${colorWord(G.over.winner)} wins by ${G.over.reason}.`, 'good');
      }
      const check = G.pos.inCheck();
      const atEnd = G.pgn && !G.future.length && G.uci.length === G.pgn.plies && G.pgn.end;
      if (atEnd) return setStatus(`End of the game: ${G.pgn.end}. You can keep playing moves from here.`, 'good');
      return setStatus(`${sideName(G.pos.side)} to move${check ? ' (in check!)' : '.'}`, check ? 'alert' : '');
    }
    if (G.watch) {
      if (G.over) {
        return setStatus(G.over.winner === -1 ? `Draw by ${G.over.reason}.` : `${sideName(G.over.winner)} wins by ${G.over.reason}.`, 'good');
      }
      if (G.paused) return setStatus('Paused. Press Resume to continue.');
      return setStatus(`${sideName(G.pos.side)} is thinking…${note}`);
    }
    if (G.over) {
      const msg = G.over.winner === -1 ? `Draw by ${G.over.reason}.`
        : G.over.winner === G.playerColor ? `You win by ${G.over.reason}!` : `${bot.name} wins by ${G.over.reason}.`;
      return setStatus(msg + (online() && partyNews() ? ' ' + partyNews() : ''), G.over.winner === G.playerColor ? 'good' : G.over.winner === -1 ? '' : 'alert');
    }
    if (online() && party.phase !== 'on') return setStatus(partyNews(), 'alert');
    const check = G.pos.inCheck();
    if (G.premoves.length) return setStatus(`${G.premoves.length} premove${G.premoves.length > 1 ? 's' : ''} ready. Click an empty square to cancel.`);
    if (G.thinking) return setStatus(`${bot.name} is thinking…${note}`);
    if (G.pos.side === G.playerColor) return setStatus((check ? 'You are in check!' : 'Your move.') + note, check ? 'alert' : '');
    setStatus(`${bot.name} to move.`);
  }

  function updateButtons() {
    const playerMoves = G.uci.length >= (G.playerColor === startSide() || both() ? 1 : 2);
    // A resignation is final: it can't be taken back with Undo.
    $('undoBtn').disabled = !G.started || !playerMoves || !!(G.over && G.over.reason === 'resignation');
    $('hintBtn').disabled = !playerTurn();
    $('resignBtn').disabled = !G.started || !!G.over;
    // Bot vs bot: Undo, Hint and Resign make way for Pause and Stop.
    // Both sides: no Resign or Pause; Stop goes back to the menu.
    const w = !!G.watch, practice = both() && G.started;
    // Matchmaking: no Hint or Undo, so the estimate is about you. None in a party either.
    const solving = puzzling() && G.started;
    $('hintBtn').hidden = w || matching() || online() || (solving && !!G.over);
    $('undoBtn').hidden = w || practice || matching() || online() || solving; // ◀ steps back instead
    $('resignBtn').hidden = w || practice || solving;
    $('solveBtn').hidden = !solving || !!G.over;
    $('solveBtn').disabled = puzzle.showing;
    if (Date.now() - resignArmed > 3000) $('resignBtn').textContent = resignWord();
    $('navRow').hidden = !practice;
    $('navFirst').disabled = $('navPrev').disabled = !G.uci.length;
    $('navNext').disabled = $('navLast').disabled = !G.future.length;
    $('reviewBtn').disabled = !lineUci().length;
    $('pauseBtn').hidden = !w;
    $('stopBtn').hidden = !w && !practice && !solving;
    $('stopBtn').textContent = G.review ? '✓ Done' : '■ Stop';
    $('stopBtn').title = G.review ? 'Go back to the result' : solving ? 'Go back to the menu' : practice ? 'Clear the board and go back to the menu' : 'Stop the match and go back to the menu';
    document.querySelector('.actions').classList.toggle('watching', w || practice);
    document.querySelector('.actions').classList.toggle('done', solving && !!G.over);
    $('nextBtn').textContent = solving ? 'Next puzzle ▶' : 'Next ▶';
    document.querySelector('.actions').classList.toggle('matching', matching() || online());
    $('nextBtn').hidden = !(G.over && G.awaitNext);
    $('pgnCopyBtn').hidden = !(G.started && lineUci().length);
    document.querySelectorAll('.pgn-out').forEach(x => x.remove()); // left from an earlier position
    $('pauseBtn').textContent = G.paused ? '▶ Resume' : '⏸ Pause';
    $('pauseBtn').disabled = !w || !!G.over;
  }

  function render(anim) {
    // While a game is being played the opponent/colour picker is hidden: the only way out is Resign.
    const inGame = G.started && (!G.over || G.awaitNext);
    $('setupCard').hidden = inGame || !!G.edit;
    $('editCard').hidden = !G.edit;
    $('playCard').hidden = !!G.edit;
    $('boardTools').hidden = inGame || !!G.edit || matching() || puzzling() || (online() && party.phase !== 'idle');
    $('defaultBoardBtn').disabled = !G.customFen;
    document.body.classList.toggle('in-game', inGame);
    document.body.classList.toggle('puzzling', puzzling());
    renderSquares();
    renderPieces(anim);
    renderBars();
    renderMoves();
    renderEval();
    renderCoach();
    updateStatus();
    updateButtons();
    renderMatchBar();
    renderMatchSetup();
    renderPuzzles();
    renderParty();
  }

  // ---------------- Game flow ----------------
  function newGame() {
    clearDrawn();
    dropReview();
    cancelEngine();
    botEngine.clear();
    G.gameId++;
    G.analysis = []; G.marks = []; G.popped = new Set();
    resetReview(0);
    G.paused = false;
    if (G.mode === 'watch') {
      G.watch = { [WHITE]: botByName(G.watchPick.w), [BLACK]: botByName(G.watchPick.b) };
      G.playerColor = WHITE; // board orientation only
    } else if (both()) {
      G.watch = null;
      G.playerColor = WHITE; // board orientation only
    } else if (matching()) {
      G.watch = null;
      if (!matchOn()) startMatch();
      seatRival();
    } else if (online()) {
      G.watch = null;
      G.playerColor = party.color;
    } else if (puzzling()) {
      G.watch = null;
      nextPuzzle();
    } else {
      G.watch = null;
      const choice = G.colorChoice === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : G.colorChoice;
      G.playerColor = choice === 'w' ? WHITE : BLACK;
    }
    G.startFen = online() ? party.fen : puzzling() ? puzzle.fen : boardFen();
    G.pos = C.position(G.startFen);
    if (puzzling()) G.playerColor = G.pos.side;
    G.uci = []; G.san = []; G.future = []; G.pgn = null;
    G.over = null; G.started = true; G.startedAt = new Date(); G.userFlip = false; G.standIn = '';
    G.histId = puzzling() ? null : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; // puzzles are not games to look back on
    G.selected = -1; G.targets = []; G.lastMove = null; G.hint = null; G.evalCp = 0;
    hidePromo();
    $('modal').hidden = true;
    render();
    maybeBotMove();
    requestReview();
  }

  // Which way round the board is on the menu.
  function menuColor() {
    if (matching()) seatRival();
    else if (G.mode !== 'play' && !online()) G.playerColor = WHITE;
    else if (G.colorChoice !== 'r') G.playerColor = G.colorChoice === 'w' ? WHITE : BLACK;
  }

  function goToMenu() {
    clearDrawn();
    dropReview();
    cancelEngine();
    G.gameId++;
    resetReview(0);
    G.analysis = []; G.marks = []; G.popped = new Set();
    G.startFen = boardFen();
    G.pos = C.position(G.startFen);
    G.uci = []; G.san = []; G.future = []; G.pgn = null;
    G.started = false; G.over = null; G.userFlip = false; G.watch = null; G.paused = false; G.histId = null;
    G.selected = -1; G.targets = []; G.lastMove = null; G.hint = null; G.evalCp = 0;
    menuColor();
    hidePromo();
    $('modal').hidden = true;
    render();
  }

  // Castling: [where the rook lands, where it came from], a corner.
  const castledRook = (pos, from, to) => { const row = from - from % pos.W; return to > from ? [to - 1, row + pos.W - 1] : [to + 1, row]; };

  function applyMove(m, animate = true) {
    if (G.future.length) {
      if (G.future[0].uci === G.pos.E.toUci(m)) G.future.shift();
      else {
        G.future = [];
        if (G.pgn) G.pgn.plies = -1; // a new line: the game's ending no longer applies
        resetReview(G.uci.length);
        for (const j of [...G.popped]) if (j >= G.uci.length) G.popped.delete(j);
      }
    }
    const legal = G.pos.legalMoves();
    const san = G.pos.san(m, legal);
    const from = C.moveFrom(m), to = C.moveTo(m), flags = C.moveFlags(m);
    if (online() && !party.quiet && G.pos.side === G.playerColor) say({ t: 'move', game: party.game, ply: G.uci.length, uci: G.pos.E.toUci(m) });
    const anim = new Map([[to, from]]);
    if (flags & C.F_CASTLE) {
      const [at, rook] = castledRook(G.pos, from, to);
      anim.set(at, rook);
    }
    const { W, E } = G.pos, before = G.pos.board.slice();
    if (C.isBig(C.typeOf(before[from])) && C.movePromo(m)) { // its new pieces come from the squares in front
      const n = C.spanOf(C.typeOf(before[from])), front = G.pos.side === WHITE ? -W * (n - 1) : 0;
      for (let side = 0; side < n; side++) anim.set(to + front + side, from + front + side);
    }
    G.pos.makeMove(m);
    G.uci.push(G.pos.E.toUci(m));
    G.san.push(san);
    G.lastMove = { from, to };
    const held = G.selected;
    if (party.quiet) G.premoves = [];
    hidePromo();
    G.selected = -1; G.targets = []; G.hint = null;
    const known = G.analysis[G.uci.length]; // already reviewed (stepping forward through a line)
    if (known && !known.failed) G.evalCp = sideAt(G.uci.length) === WHITE ? known.score : -known.score;
    const st = G.pos.status();
    G.over = st.over ? st : null;
    G.awaitNext = !!G.over && !G.review; // the final position stays up until Next is pressed
    if (G.over) { G.premoves = []; drag = null; }
    saveToHistory();
    if (G.over) recordMatchGame();
    if (puzzling()) puzzleMoved();
    sound(st.over ? 'end' : st.check ? 'check' : flags & C.F_CAP ? 'cap' : flags & C.F_CASTLE ? 'castle' : 'move');
    render(animate ? anim : null);
    if (!G.over && !both() && !G.watch && held >= 0 && held !== from && canHold(withPremoves().board[held])) select(held); // picked up before the opponent moved
    requestReview();
    if (!G.over) { maybeBotMove(); playPremove(); }
  }

  function maybeBotMove() {
    if (G.over) return;
    if (puzzling()) { puzzleReply(); return; }
    const mover = G.pos.side, idx = botIdxFor(mover);
    if (idx < 0) return;
    const bot = BOTS[idx];
    // Two different bots share one engine: wipe its memory so each thinks with only its own search.
    if (G.watch && G.watch[WHITE] !== G.watch[BLACK]) botEngine.clear();
    G.thinking = true;
    const token = G.botToken = (G.botToken || 0) + 1;
    render();
    const startedAt = Date.now();
    const yourMove = G.uci.length - 1; // index of the move you just made, if any
    const opts = Object.assign({}, bot.opts, {
      bookLine: G.startFen === C.START_FEN ? G.uci.join(' ') : null,
    });
    askEngine(opts, (r, err) => {
      if (!r) { G.thinking = false; setStatus('Bot error: ' + (err || 'no move'), 'alert'); return; }
      const go = () => {
        if (!G.thinking || token !== G.botToken) return; // cancelled meanwhile
        const waited = Date.now() - startedAt;
        if (G.watch) {
          // Bot vs bot: hold the move while paused, and space moves out by the chosen speed.
          if (G.paused || waited < WATCH_DELAY[G.speed]) { setTimeout(go, 80); return; }
        } else {
          const mk = yourMove >= 0 ? G.marks[yourMove] : null;
          // With markers on, wait until your move is rated so you can see its marker before the reply.
          const awaitingMark = G.markersOn && yourMove >= 0 && reviewEngine.w && !mk && waited < 3000;
          const tooSoon = waited < 450 || (G.markersOn && mk && Date.now() - mk.at < 800);
          if (awaitingMark || tooSoon) { setTimeout(go, 80); return; }
        }
        G.thinking = false;
        const m = G.pos.moveFromUci(r.uci);
        if (!m) { setStatus('Bot returned an illegal move.', 'alert'); return; }
        // The bar shows Stockfish's own scores when it rates the moves, so other bots leave it alone.
        const judged = reviewEngine.usesStockfish && reviewEngine.usesStockfish() && !bot.opts.stockfish;
        if (r.depth > 0 && !bot.opts.noise && !judged) G.evalCp = mover === WHITE ? r.score : -r.score;
        applyMove(m);
      };
      go();
    });
  }

  function showGameOver() {
    if (!G.over) return;
    const bot = foe();
    const won = G.over.winner === G.playerColor, draw = G.over.winner === -1;
    G.modalCloses = both();
    $('modalAgain').textContent = G.modalCloses ? 'Keep analysing' : !matching() ? 'Rematch' : matchOn() ? `Game ${G.match.games.length + 1} of ${G.match.total}` : 'See my Elo';
    if (G.watch || both()) {
      $('modalIcon').textContent = draw ? '🤝' : '🏆';
      $('modalTitle').textContent = draw ? 'Draw' : `${sideName(G.over.winner)} wins`;
    } else {
      $('modalIcon').textContent = won ? '🏆' : draw ? '🤝' : '🌑';
      $('modalTitle').textContent = won ? 'You win!' : draw ? 'Draw' : `${bot.name} wins`;
    }
    $('modalText').textContent = `${G.over.result} · ${G.over.reason[0].toUpperCase() + G.over.reason.slice(1)}`;
    $('modalAgain').disabled = false;
    renderMatchNews();
    renderRematch();
    $('modal').hidden = false;
    renderStats();
  }

  function undo() {
    if (matching() || online()) return;
    if (both()) { goTo(G.uci.length - 1); return; }
    if ($('undoBtn').disabled) return;
    clearDrawn();
    cancelEngine();
    hidePromo();
    let poppedPlayer = false;
    if (both()) { G.pos.undoMove(); G.uci.pop(); G.san.pop(); poppedPlayer = true; } // one move at a time
    while (G.uci.length && !(poppedPlayer && G.pos.side === G.playerColor)) {
      G.pos.undoMove();
      G.uci.pop(); G.san.pop();
      if (G.pos.side === G.playerColor) poppedPlayer = true;
    }
    G.over = null;
    saveToHistory();
    G.selected = -1; G.targets = []; G.hint = null;
    resetReview(G.uci.length);
    for (const j of [...G.popped]) if (j >= G.uci.length) G.popped.delete(j);
    const a = G.analysis[G.uci.length];
    if (a && !a.failed) G.evalCp = sideAt(G.uci.length) === WHITE ? a.score : -a.score;
    const prev = G.pos.stack[G.pos.stack.length - 1];
    G.lastMove = prev ? { from: C.moveFrom(prev.m), to: C.moveTo(prev.m) } : null;
    $('modal').hidden = true;
    render();
    maybeBotMove();
    requestReview();
  }

  let resignArmed = 0;
  // Without a connection there is nobody to resign to: the game is left unfinished.
  const resignWord = () => (online() && G.started && party.phase !== 'on' ? '⚑ Leave' : '⚑ Resign');
  function resign() {
    if (!G.started || G.over) return;
    if (Date.now() - resignArmed > 3000) {
      resignArmed = Date.now();
      $('resignBtn').textContent = 'Sure?';
      setTimeout(() => { $('resignBtn').textContent = resignWord(); }, 3000);
      return;
    }
    resignArmed = 0;
    $('resignBtn').textContent = resignWord();
    if (online() && party.phase !== 'on') { leaveParty(); goToMenu(); return; }
    if (online()) say({ t: 'resign', game: party.game });
    endGame(botColor(), 'resignation');
  }
  // Ends the game other than by a move on the board.
  function endGame(winner, reason) {
    cancelEngine();
    hidePromo();
    G.selected = -1; G.targets = [];
    G.over = { over: true, winner, result: winner === WHITE ? '1-0' : '0-1', reason };
    G.awaitNext = false;
    saveToHistory();
    recordMatchGame();
    sound('end');
    render();
    showGameOver();
  }

  // ---------------- Both sides: stepping through the line ----------------
  function goTo(ply) {
    if (!both() || !G.started) return;
    ply = Math.max(0, Math.min(ply, lineUci().length));
    if (ply === G.uci.length) return;
    clearDrawn();
    hidePromo();
    if (ply === G.uci.length + 1) { // one step forward: play it like a move, with animation and sound
      applyMove(G.pos.moveFromUci(G.future[0].uci));
      return;
    }
    while (G.uci.length > ply) {
      G.pos.undoMove();
      G.future.unshift({ uci: G.uci.pop(), san: G.san.pop() });
    }
    while (G.uci.length < ply) {
      const f = G.future.shift();
      G.pos.makeMove(G.pos.moveFromUci(f.uci));
      G.uci.push(f.uci); G.san.push(f.san);
    }
    const st = G.pos.status();
    G.over = st.over ? st : null;
    G.awaitNext = !!G.over && !G.review; // the final position stays up until Next is pressed
    G.selected = -1; G.targets = []; G.hint = null;
    const prev = G.pos.stack[G.pos.stack.length - 1];
    G.lastMove = prev ? { from: C.moveFrom(prev.m), to: C.moveTo(prev.m) } : null;
    const a = G.analysis[G.uci.length];
    G.evalCp = a && !a.failed ? (sideAt(G.uci.length) === WHITE ? a.score : -a.score) : 0;
    $('modal').hidden = true;
    render();
    requestReview();
  }

  // ---------------- Reviewing a game that just ended ----------------
  // The board becomes a both-sides board with the whole game on it. G.review keeps what is needed to go back.
  function startReview(ply = 0) {
    if (both() || puzzling() || !G.over || !lineUci().length) return;
    const { text, names } = writePgn(lineSan()), over = G.over, bots = [WHITE, BLACK].map(botIdxFor);
    G.review = { mode: G.mode, over, watch: G.watch, histId: G.histId, uci: G.uci.slice(), san: G.san.slice(), analysis: G.analysis.slice(), marks: G.marks.slice() };
    const end = over.winner === -1 ? `draw by ${over.reason}` : `${names[over.winner]} won by ${over.reason}`;
    G.mode = 'both'; G.watch = null; G.histId = null; G.over = null; G.awaitNext = false; G.premoves = [];
    G.pgn = { names: { [WHITE]: names[WHITE], [BLACK]: names[BLACK] }, elos: { [WHITE]: '', [BLACK]: '' }, result: over.result, plies: G.uci.length, end, event: '', text };
    bots.forEach((i, c) => { if (i >= 0) G.pgn.elos[c] = String(BOTS[i].elo); });
    $('modal').hidden = true;
    const st = G.pos.status(); // over on the board too, unless someone resigned
    G.over = st.over ? st : null;
    if (ply === G.uci.length) render(); else goTo(ply);
  }
  // Puts the kind of game back that was reviewed.
  function dropReview() {
    if (!G.review) return null;
    const back = G.review;
    G.review = null; G.mode = back.mode;
    return back;
  }
  // Back to the end of the game, as it was before the review.
  function endReview() {
    clearDrawn();
    const same = lineUci().join(' ') === G.review.uci.join(' '), back = dropReview();
    hidePromo();
    if (!same) { resetReview(0); G.analysis = back.analysis; G.marks = back.marks; } // other moves were tried
    Object.assign(G, { over: back.over, watch: back.watch, histId: back.histId, uci: back.uci, san: back.san, future: [], pgn: null, selected: -1, targets: [], hint: null, awaitNext: false });
    G.pos = linePosition(gameLine(), G.uci.length);
    G.lastMove = uciSquares(G.uci[G.uci.length - 1]);
    const a = G.analysis[G.uci.length];
    if (a && !a.failed) G.evalCp = sideAt(G.uci.length) === WHITE ? a.score : -a.score;
    render();
    requestReview();
    showGameOver();
  }

  // ---------------- PGN import ----------------
  const PIECE_LETTERS = C.PIECE_CHARS.toUpperCase(); // index = piece type
  function matchSan(pos, tok) {
    const s = tok.replace(/e\.p\.$/, '').replace(/[+#!?]+/g, '');
    const legal = pos.legalMoves();
    if (/^[O0]-[O0](-[O0])?$/i.test(s)) {
      const long = s.length > 3;
      return legal.find(m => (C.moveFlags(m) & C.F_CASTLE) && (C.moveTo(m) < C.moveFrom(m)) === long) || null;
    }
    // An x before a square means it was captured. Only very wide boards have a file called x, and it is then followed by something else.
    const r = s.match(/^([KQRBNAHMGETWJS])?((?!x[a-z]\d)[a-z])?(\d{1,2})?[x:-]?([a-z]\d{1,2})(?:=?([QRBNqrbn]))?$/);
    if (!r) return null;
    const type = r[1] ? PIECE_LETTERS.indexOf(r[1]) : PAWN;
    const promo = (r[5] || '').toLowerCase();
    const cands = legal.filter(m => {
      const [from, to, turned] = C.uciParts(pos.E.toUci(m));
      if (to !== r[4] || C.typeOf(pos.board[C.moveFrom(m)]) !== type) return false;
      if ((r[2] && from[0] !== r[2]) || (r[3] && from.slice(1) !== r[3])) return false;
      return turned === promo || (!promo && turned === 'q'); // no piece named: a queen
    });
    return cands.length === 1 ? cands[0] : null;
  }

  function parsePgn(text) {
    const headers = {};
    const tagRe = /\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]/g;
    let body = text.replace(tagRe, (_, k, v) => { headers[k] = v.replace(/\\(.)/g, '$1'); return ' '; });
    body = body.replace(/\{([^}]*)\}/g, (_, c) => { // comments go, apart from the clock times chess.com puts in them
      const clk = /\[%clk\s+([\d:.]+)\s*\]/.exec(c);
      return clk ? ` @${clk[1]} ` : ' ';
    }).replace(/;[^\n]*/g, ' ');
    for (let prev = ''; prev !== body;) { prev = body; body = body.replace(/\([^()]*\)/g, ' '); } // side lines
    body = body.replace(/\$\d+/g, ' ');
    const fen = headers.FEN || C.START_FEN;
    let pos;
    try { pos = C.position(fen); } catch { return { error: 'The FEN in this PGN is not a valid position.' }; }
    const moves = [];
    for (let tok of body.split(/\s+/)) {
      if (tok[0] === '@') { if (moves.length) moves[moves.length - 1].clk = tok.slice(1); continue; }
      tok = tok.replace(/^\d+\.+/, '');
      if (!tok || /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(tok)) continue;
      const m = matchSan(pos, tok);
      if (!m) {
        const num = Math.floor(moves.length / 2) + 1;
        return { error: `Couldn't read the move "${tok}" (around move ${num}). Check that the whole PGN was pasted.` };
      }
      moves.push({ uci: pos.E.toUci(m), san: pos.san(m, pos.legalMoves()) });
      pos.makeMove(m);
    }
    if (!moves.length) return { error: 'No moves found. Paste the whole PGN, including the move list.' };
    return { headers, fen, moves };
  }

  // Players, ratings and result from a PGN's headers.
  function gameInfo(res) {
    const h = res.headers;
    const clean = v => (v && v !== '?' ? v : '');
    const result = clean(h.Result) && h.Result !== '*' ? h.Result : '';
    return {
      names: { [WHITE]: clean(h.White) || 'White', [BLACK]: clean(h.Black) || 'Black' },
      elos: { [WHITE]: clean(h.WhiteElo), [BLACK]: clean(h.BlackElo) },
      result, plies: res.moves.length,
      end: clean(h.Termination) || (result ? `result ${result}` : ''),
      event: [clean(h.Event), clean(h.Date) && h.Date.replace(/\./g, '-')].filter(Boolean).join(' · '),
    };
  }
  // chess.com links name the account that copied the game: show the board from that side.
  function pgnSide(h) {
    const who = (/[?&]username=([^&\s"]+)/i.exec(h.Link || '') || [])[1];
    return who && who.toLowerCase() === (h.Black || '').toLowerCase() ? BLACK : WHITE;
  }

  function loadPgn() {
    const text = $('pgnInput').value;
    const err = msg => { $('pgnErr').textContent = msg; $('pgnErr').hidden = !msg; };
    if (!text.trim()) return err('Paste a PGN first.');
    const res = parsePgn(text);
    if (res.error) return err(res.error);
    err('');
    newGame(); // a clean both-sides board
    cancelEngine();
    G.gameId++;
    resetReview(0);
    G.analysis = []; G.marks = []; G.popped = new Set();
    G.pgn = Object.assign(gameInfo(res), { text });
    G.histId = null; // someone else's game, not one played here
    G.startFen = res.fen;
    G.pos = C.position(res.fen);
    G.future = res.moves;
    G.playerColor = pgnSide(res.headers);
    G.lastMove = null; G.evalCp = 0;
    render();
    requestReview();
    showReview();
  }

  function showReview() {
    if (!lineUci().length) return;
    $('modalAgain').disabled = false;
    G.modalCloses = true;
    $('modalIcon').textContent = '📊';
    $('modalTitle').textContent = 'Game review';
    const p = G.pgn;
    $('modalText').textContent = p
      ? [`${p.names[WHITE]} vs ${p.names[BLACK]}`, p.result, p.end && p.end !== `result ${p.result}` ? p.end : '', p.event]
        .filter(Boolean).join(' · ')
      : `${lineUci().length} moves`;
    $('modalAgain').textContent = 'Step through moves';
    $('modalMatch').hidden = true;
    $('modal').hidden = false;
    renderStats();
  }

  function hint() {
    if (!playerTurn() || matching() || online()) return;
    if (puzzling()) { puzzleHint(); return; }
    setStatus('Finding a good move…');
    $('hintBtn').disabled = true;
    const ply = G.uci.length;
    askEngine(HINT_OPTS, r => {
      if (!r || G.uci.length !== ply || G.over) { updateStatus(); updateButtons(); return; }
      const san = G.pos.san(G.pos.moveFromUci(r.uci));
      G.hint = moveSquares(r.uci, san);
      renderSquares();
      setStatus(`Hint: try ${san}`, 'good');
      updateButtons();
    });
  }

  // ---------------- Puzzles ----------------
  // They come from puzzles.js. Each is a position where the side to move can force mate, and the moves that do it. Until
  // the last three, your moves are the only ones that mate in time. The defender always holds out as long as it can.
  const LEVELS = { easy: { name: 'Easy', range: 'Mate in 1' }, medium: { name: 'Medium', range: 'Mate in 2' }, hard: { name: 'Hard', range: 'Mate in 3' } };
  // How far into a game the puzzle is, by the number of pieces on the board.
  const STAGES = { early: { name: 'Early game', from: 13 }, mid: { name: 'Midgame', from: 8 }, end: { name: 'Endgame', from: 0 } };
  const stageOf = fen => Object.keys(STAGES).find(k => fen.split(' ')[0].replace(/[^a-z]/gi, '').length >= STAGES[k].from);
  const puzzle = {
    level: Object.hasOwn(LEVELS, store.get('puzzleLevel', '')) ? store.get('puzzleLevel', '') : 'easy',
    stage: Object.hasOwn(STAGES, store.get('puzzleStage', '')) ? store.get('puzzleStage', '') : 'mid',
    fen: '', line: [], mate: 0, wrong: 0, hints: 0, showing: false, note: null, // showing: the solution is being played
  };
  const puzzleStats = () => Object.assign({ easy: 0, medium: 0, hard: 0, streak: 0, best: 0 }, store.get('puzzleStats', {}));
  // Picks a random puzzle of the chosen difficulty and game stage that hasn't come up yet. Once all have, they start again.
  function nextPuzzle() {
    const list = CosmicPuzzles[puzzle.level], key = 'puzzleSeen3.' + puzzle.level;
    const mine = list.map((_, i) => i).filter(i => stageOf(list[i]) === puzzle.stage);
    let seen = store.get(key, []), left = mine.filter(i => !seen.includes(i));
    if (!left.length) {
      const last = seen.filter(i => mine.includes(i)).pop(); // not the same one twice in a row
      seen = seen.filter(i => i === last || !mine.includes(i));
      left = mine.filter(i => i !== last);
    }
    const pick = left[Math.floor(Math.random() * left.length)];
    store.set(key, [...seen, pick]);
    const [fen, line] = list[pick].split('|');
    Object.assign(puzzle, { fen: fen + ' 0 1', line: line.split(' '), wrong: 0, hints: 0, showing: false, note: null });
    puzzle.mate = (puzzle.line.length + 1) / 2;
  }
  const movesLeft = () => puzzle.mate - Math.ceil(G.uci.length / 2);
  function puzzleStatus() {
    if (G.over) return puzzle.showing ? ['That was the solution. Try the next one!', ''] : [puzzle.wrong || puzzle.hints ? 'Checkmate! Puzzle solved.' : 'Checkmate! Solved without a mistake.', 'good'];
    if (puzzle.showing) return ['Showing the solution…', ''];
    if (puzzle.note) return puzzle.note;
    return G.pos.side === G.playerColor ? [`${colorWord(G.playerColor)} to move. Find mate in ${movesLeft()}.`, ''] : ['Right!', 'good'];
  }
  // The quickest mate for the side to move, in at most n of its moves: { mate, m }, or null. Looks at everything, so only for a small n.
  function quickMate(pos, n) {
    for (let k = 1; k <= n; k++) {
      for (const m of pos.legalMoves()) {
        pos.makeMove(m);
        const ok = (k > 1 || pos.inCheck()) && lasts(pos, k - 1);
        pos.undoMove();
        if (ok) return { mate: k, m };
      }
    }
    return null;
  }
  // The side to move is getting mated in at most n more moves: is it, whatever it plays?
  function lasts(pos, n) {
    const replies = pos.legalMoves();
    if (!replies.length) return pos.inCheck();
    return n > 0 && replies.every(r => {
      pos.makeMove(r);
      const ok = !!quickMate(pos, n);
      pos.undoMove();
      return ok;
    });
  }
  // How the defender holds out longest, when mate is at most n moves away.
  function longestDefence(pos, n) {
    let best = null, most = -1;
    for (const r of pos.legalMoves()) {
      pos.makeMove(r);
      const q = quickMate(pos, n), k = q ? q.mate : 99;
      pos.undoMove();
      if (k > most) { most = k; best = r; }
    }
    return best;
  }
  function puzzleMove(m, animate = true) {
    const left = movesLeft(), ply = G.uci.length, uci = G.pos.E.toUci(m);
    let right = uci === puzzle.line[ply];
    if (!right && left <= 3) { // near the end there can be several ways: any that still mates in time will do
      const pos = C.position(G.pos.fen());
      pos.makeMove(pos.moveFromUci(uci));
      right = lasts(pos, left - 1);
      if (right) puzzle.line = [...puzzle.line.slice(0, ply), uci]; // the rest is worked out from here
    }
    if (right) { applyMove(m, animate); return; }
    puzzle.wrong++;
    const stats = puzzleStats();
    stats.streak = 0;
    store.set('puzzleStats', stats);
    puzzle.note = [`${G.pos.san(m)} doesn't force mate in ${movesLeft()}. Try again.`, 'alert'];
    G.selected = -1; G.targets = []; G.hint = null;
    render();
    const board = $('board'); // shake it
    board.classList.remove('wrong');
    board.getBoundingClientRect();
    board.classList.add('wrong');
  }
  // After every move of a puzzle, yours or the defender's.
  function puzzleMoved() {
    puzzle.note = null;
    if (!G.over || puzzle.showing) return;
    const stats = puzzleStats();
    stats[puzzle.level]++;
    if (!puzzle.wrong && !puzzle.hints) { stats.streak++; stats.best = Math.max(stats.best, stats.streak); }
    store.set('puzzleStats', stats);
  }
  // A move of the solution. After a different way to mate than the one in puzzles.js, it is worked out here.
  function puzzleLine(ply) {
    if (!puzzle.line[ply]) {
      const pos = C.position(G.pos.fen()), left = movesLeft();
      puzzle.line[ply] = pos.E.toUci(pos.side === G.playerColor ? quickMate(pos, left).m : longestDefence(pos, left));
    }
    return puzzle.line[ply];
  }
  // The next move of the solution, a moment later: the defender's, and yours too while the solution is shown.
  function puzzleReply() {
    if (G.pos.side === G.playerColor && !puzzle.showing) return;
    const game = G.gameId, ply = G.uci.length;
    setTimeout(() => {
      if (G.gameId !== game || G.uci.length !== ply || G.over) return;
      applyMove(G.pos.moveFromUci(puzzleLine(ply)));
    }, puzzle.showing ? 900 : 500);
  }
  // First which piece to move, then where to.
  function puzzleHint() {
    const uci = puzzleLine(G.uci.length), { from, to } = uciSquares(uci), again = !!G.hint;
    puzzle.hints++;
    G.hint = new Set(again ? [from, to] : [from]);
    puzzle.note = [again ? `Hint: play ${G.pos.san(G.pos.moveFromUci(uci))}` : 'Hint: move the marked piece. Press again to see where.', 'good'];
    renderSquares();
    updateStatus();
  }
  function showSolution() {
    if (!puzzling() || !G.started || G.over || puzzle.showing) return;
    const stats = puzzleStats();
    stats.streak = 0;
    store.set('puzzleStats', stats);
    puzzle.showing = true;
    G.selected = -1; G.targets = []; G.hint = null;
    hidePromo();
    render();
    if (G.pos.side === G.playerColor) puzzleReply(); // otherwise the defender's move is on its way
  }
  function renderPuzzles() {
    const on = puzzling(), bar = $('puzzleBar'), stats = puzzleStats();
    $('puzzleBox').hidden = !on;
    bar.hidden = !on || !G.started;
    if (!on) return;
    const all = Object.keys(LEVELS), at = all.indexOf(puzzle.level);
    $('puzzleMeter').dataset.level = puzzle.level;
    document.querySelectorAll('#stageMeter button').forEach((b, i) => {
      const now = Object.keys(STAGES).indexOf(puzzle.stage);
      b.classList.toggle('fill', i <= now);
      b.classList.toggle('active', i === now);
      b.setAttribute('aria-pressed', i === now);
    });
    document.querySelectorAll('#puzzleMeter button').forEach((b, i) => {
      b.classList.toggle('fill', i <= at);
      b.classList.toggle('active', i === at);
      b.setAttribute('aria-pressed', i === at);
    });
    $('puzzleStats').innerHTML = all.map(k => `<div><b>${stats[k]}</b>${LEVELS[k].name}</div>`).join('') + `<div><b>${stats.best}</b>Best streak</div>`;
    if (!G.started) return;
    const found = Math.ceil(G.uci.length / 2);
    bar.innerHTML = `<b><span class="level ${puzzle.level}">${LEVELS[puzzle.level].name}</span><span class="level stage">${STAGES[puzzle.stage].name}</span> Mate in ${puzzle.mate}<span class="streak" title="Puzzles in a row without a mistake or a hint">🔥 ${stats.streak}</span></b>` +
      `<div class="dots">${Array.from({ length: puzzle.mate }, (_, i) => `<i class="${i < found ? (puzzle.showing ? 'drew' : 'won') : i === found ? 'now' : ''}">${i + 1}</i>`).join('')}</div>`;
  }

  // ---------------- Selection, drag & drop, promotion ----------------
  // A big piece can be picked up by any of its squares.
  function select(sq) {
    const { board: shown } = withPremoves();
    G.selected = G.pos.E.bodyOf(shown, sq)[0];
    G.targets = both() || (G.pos.side === G.playerColor && !G.premoves.length)
      ? [...new Set(G.pos.legalMoves().filter(m => C.moveFrom(m) === G.selected).map(C.moveTo))] : premoveTargets(shown, G.selected);
    renderSquares();
  }
  const canHold = p => !!p && C.colorOf(p) === (both() ? G.pos.side : G.playerColor);

  // Premoves: moves you set up while your opponent is thinking. The board shows them as if they had been played.
  const premoving = () => !G.watch && !both() && !puzzling() && G.started && !G.over && G.pos.side !== G.playerColor && (!online() || party.phase === 'on');
  // The board after your premoves, and the squares they touch.
  function withPremoves() {
    const squares = new Set();
    if (!G.premoves.length) return { board: G.pos.board, squares };
    const { E, W, H } = G.pos, b = G.pos.board.slice();
    for (const { from, to } of G.premoves) {
      const p = b[from], t = C.typeOf(p), color = G.playerColor;
      if (!p || C.colorOf(p) !== color) break; // it was taken
      const off = E.bodyOf(b, from), on = E.bigBody(to, C.spanOf(t)), parts = off.map(q => b[q]);
      for (const q of off) b[q] = 0;
      for (const q of on) if (b[q]) for (const s of E.bodyOf(b, q)) b[s] = 0;
      on.forEach((q, i) => { b[q] = parts[i]; });
      const last = on.filter(q => Math.floor(q / W) === (color === WHITE ? 0 : H - 1));
      if ((t === PAWN || C.isBigPawn(t)) && last.length) { // premoves always promote to a queen
        for (const q of on) b[q] = 0;
        for (const q of last) b[q] = mkPiece(color, 5);
      }
      if (t === KING && Math.abs(to - from) === 2) { const [at, rook] = castledRook(G.pos, from, to); b[at] = b[rook]; b[rook] = 0; }
      for (const q of [...off, ...on]) squares.add(q);
    }
    return { board: b, squares };
  }
  // Everywhere a piece could go once your opponent has moved. Whatever is in the way now may be gone by then, so nothing blocks it.
  function premoveTargets(shown, sq) {
    const color = G.playerColor, body = G.pos.E.bodyOf(shown, sq), found = new Set();
    const look = (fill, keep) => {
      const pos = Object.assign(Object.create(Object.getPrototypeOf(G.pos)), G.pos, { side: color, ep: -1, kingSq: [-1, -1], megas: true, riders: true, stack: [],
        board: shown.map((p, q) => (body.includes(q) ? p : fill(p))) });
      for (const m of pos.genMoves(false)) if (C.moveFrom(m) === sq && keep(C.moveFlags(m))) found.add(C.moveTo(m));
    };
    look(() => 0, f => !(f & C.F_CASTLE)); // on an empty board
    look(() => mkPiece(color ^ 1, 2), f => f & C.F_CAP); // and capturing
    if (C.typeOf(shown[sq]) === KING) look(p => (p && C.colorOf(p) === color ? p : 0), f => f & C.F_CASTLE);
    return [...found];
  }
  function addPremove(from, to) {
    G.premoves.push({ from, to });
    G.selected = -1; G.targets = [];
    render();
    return true;
  }
  function clearPremoves() {
    if (!G.premoves.length) return;
    G.premoves = [];
    G.selected = -1; G.targets = [];
    render();
  }
  // Plays the next premove shortly after your opponent has moved, or drops them all if it isn't legal any more.
  function playPremove() {
    if (!G.premoves.length || G.pos.side !== G.playerColor) return;
    const game = G.gameId, ply = G.uci.length;
    setTimeout(() => {
      if (!G.premoves.length || G.gameId !== game || G.uci.length !== ply || G.over) return;
      if (online() && party.phase !== 'on') { clearPremoves(); return; }
      const { from, to } = G.premoves.shift(), cands = G.pos.legalMoves().filter(m => C.moveFrom(m) === from && C.moveTo(m) === to);
      if (cands.length) applyMove(cands.find(m => C.movePromo(m) === 5) || cands[0], false);
      else { G.premoves = []; G.selected = -1; G.targets = []; render(); }
    }, 200);
  }
  // How far the chosen piece is held from its middle, in squares: a big one stays where you grabbed it.
  function heldOff(e, sq, span) {
    if (span === 1) return [0, 0];
    const r = board.getBoundingClientRect(), size = r.width / G.pos.W, [cx, cy] = bigMiddle(sq, span);
    return [(e.clientX - r.left) / size - cx, (e.clientY - r.top) / size - cy];
  }
  // The target at a point on the screen, or -1: the square there, or for a big piece the nearest circle, if the point is in or close to it.
  // `off` is how far from its middle a big piece is being dragged. Without it this is a click, and one on the piece itself only counts right on a circle.
  function targetAt(x, y, off) {
    if (G.selected < 0) return -1;
    const span = heldSpan();
    if (span === 1) { const sq = sqFromPoint(x, y); return sq >= 0 && G.targets.includes(sq) ? sq : -1; }
    const r = board.getBoundingClientRect(), size = r.width / G.pos.W, [ox, oy] = off || [0, 0];
    const px = (x - r.left) / size - ox, py = (y - r.top) / size - oy, away = to => { const [cx, cy] = bigMiddle(to, span); return Math.hypot(px - cx, py - cy); };
    const onItself = G.pos.E.bodyOf(withPremoves().board, G.selected).includes(sqFromPoint(x, y));
    let best = -1, near = off ? Math.min(0.475 * span, away(G.selected)) : onItself ? 0.3 : 0.475 * span; // let go near where it was: no move
    for (const to of G.targets) {
      const far = away(to);
      if (far < near) { near = far; best = to; }
    }
    return best;
  }
  function deselect() {
    if (G.selected < 0) return;
    G.selected = -1; G.targets = [];
    renderSquares();
  }

  // A move you made on the board. In a puzzle it only counts if it is the right one.
  const playMove = (m, animate) => (puzzling() ? puzzleMove(m, animate) : applyMove(m, animate));
  function tryMove(from, to, animate = true) {
    if (premoving()) return addPremove(from, to);
    if (!playerTurn()) return false;
    const cands = G.pos.legalMoves().filter(m => C.moveFrom(m) === from && C.moveTo(m) === to);
    if (!cands.length) return false;
    if (cands.length > 1) { showPromo(cands, to); return true; }
    playMove(cands[0], animate);
    return true;
  }

  function showPromo(cands, to) {
    const box = $('promo');
    box.innerHTML = '';
    const mover = G.pos.side; // the promotion is chosen before the move is made
    const cls = mover === WHITE ? 'w' : 'b';
    for (const t of [5, 4, 3, 2]) {
      const m = cands.find(c => C.movePromo(c) === t);
      const btn = document.createElement('button');
      btn.className = cls;
      btn.innerHTML = pieceSvg(t, mover);
      btn.setAttribute('aria-label', PIECE_NAME[t]);
      btn.title = ['', '', 'Knight', 'Bishop', 'Rook', 'Queen'][t];
      btn.onclick = e => { e.stopPropagation(); hidePromo(); playMove(m); };
      box.appendChild(btn);
    }
    G.pendingPromo = to;
    box.hidden = false;
    renderPieces();
  }
  function hidePromo() {
    $('promo').hidden = true;
    if (G.pendingPromo != null) { G.pendingPromo = null; G.selected = -1; G.targets = []; }
  }

  // ---------------- Board editor (custom starting positions) ----------------
  const { mkPiece } = C;
  const START_BOARD = C.lineUp();

  // FEN for a hand-made board, w squares wide and h high. Castling is allowed where a side's only king and a rook stand on their usual squares.
  function fenOf(squares, side, w, h) {
    const p = C.position(`${Array(h).fill(w).join('/')} w - - 0 1`);
    p.board = Int8Array.from(squares);
    p.side = side;
    p.grantCastling();
    return p.fen();
  }

  // Why a game can't start from this position, or '' if it can.
  function boardProblem(fen) {
    let p;
    try { p = C.position(fen); } catch { return 'This board can\'t be read.'; }
    const empty = [WHITE, BLACK].filter(c => !p.hasPieces(c));
    if (empty.length) return `${empty.length === 2 ? 'The board is empty' : `${colorWord(empty[0])} has no pieces`}. Each side needs at least one piece to play.`;
    if (p.inCheck(p.side ^ 1)) {
      return `${colorWord(p.side ^ 1)}'s king is already under attack and ${colorWord(p.side)} moves first. Move the king or the attacker, block the attack, or change who moves first.`;
    }
    const st = p.status();
    if (!st.over) return '';
    if (st.reason === 'checkmate') return `${colorWord(p.side)} is already in checkmate here.`;
    if (st.reason === 'stalemate') return `${colorWord(p.side)} moves first but has no legal move.`;
    return 'There are not enough pieces here to win. Add some more.';
  }

  function saveCustomFen(fen) {
    G.customFen = fen === C.START_FEN ? null : fen;
    store.set('customFen', G.customFen);
  }

  function openEditor() {
    if ((G.started && !G.over) || matching() || party.phase !== 'idle') return;
    goToMenu(); // leave a finished game's board behind
    const p = C.position(boardFen());
    // `made` is the board as you last left it by hand: a new size is always worked out from that one, so going smaller and back loses nothing.
    G.edit = { board: Array.from(p.board), side: p.side, tool: 'move', section: 'normal', w: p.W, h: p.H, made: null };
    render();
    renderEditor();
  }
  function closeEditor(save) {
    if (!G.edit) return;
    if (save) {
      const fen = fenOf(G.edit.board, G.edit.side, G.edit.w, G.edit.h);
      if (boardProblem(fen)) return;
      saveCustomFen(fen);
    }
    G.edit = null; editDrag = null;
    goToMenu();
  }
  function resetBoard() {
    if ((G.started && !G.over) || party.phase !== 'idle') return;
    saveCustomFen(C.START_FEN);
    goToMenu();
  }

  // Empties a square of the board being edited, with the rest of the piece if a big piece stands there.
  const clearSquare = sq => { const E = G.edit; for (const q of C.sized(E.w, E.h).bodyOf(E.board, sq)) E.board[q] = 0; };
  // The bottom left square of a big piece placed at a row and column, moved in from the edge if it has to be. -1 if the board is too small.
  const bigPlace = (r, c, n) => { const E = G.edit; return E.w < n || E.h < n ? -1 : Math.max(n - 1, Math.min(E.h - 1, r)) * E.w + Math.max(0, Math.min(E.w - n, c)); };
  // Puts a piece (0 for none) on a square. `grab` is which of its squares a big piece is held by: how far up and right of its bottom left one.
  function putPiece(sq, piece, [up, right] = [0, 0]) {
    const E = G.edit, n = C.spanOf(C.typeOf(piece)), at = bigPlace(Math.floor(sq / E.w) + up, sq % E.w - right, n);
    if (at < 0) return;
    const body = C.sized(E.w, E.h).bigBody(at, n);
    body.forEach(clearSquare);
    body.forEach((q, part) => { E.board[q] = piece && C.partOf(piece, part); });
  }
  const pieceOn = sq => { const E = G.edit; return E.board[C.sized(E.w, E.h).bodyOf(E.board, sq)[0]]; };

  const sameBoard = (a, b) => a.length === b.length && a.every((p, i) => p === b[i]);
  // Changes the size of the board. Armies nobody has touched line up again to fit. Otherwise your pieces stay where they are,
  // counted from the middle column and from their own side's edge.
  function resizeBoard(w, h) {
    const E = G.edit, fit = n => Math.max(1, Math.min(C.MAX_SIDE, Math.round(n) || 1));
    w = fit(w); h = fit(h);
    if (w === E.w && h === E.h) return;
    const from = E.made = E.made || { board: E.board, w: E.w, h: E.h };
    if (sameBoard(from.board, C.sized(from.w, from.h).lineUp())) E.board = C.sized(w, h).lineUp();
    else {
      const over = (w >> 1) - (from.w >> 1);
      E.board = new Array(w * h).fill(0);
      from.board.forEach((p, sq) => {
        if (!p || C.isPart(C.typeOf(p))) return;
        const top = Math.floor(sq / from.w) < from.h / 2, body = C.sized(from.w, from.h).bodyOf(from.board, sq); // a big piece moves as one, or not at all
        const to = body.map(q => [Math.floor(q / from.w) + (top ? 0 : h - from.h), q % from.w + over]);
        if (to.every(([r, c]) => c >= 0 && c < w && r >= 0 && r < h && (h >= from.h || top === r < h / 2))) to.forEach(([r, c], part) => { E.board[r * w + c] = C.partOf(p, part); });
      });
    }
    E.w = w; E.h = h;
  }

  const SECTIONS = { normal: 1, mega: 2, super: 4 }; // how many squares wide the pieces in each are
  function renderEditor() {
    const E = G.edit;
    if (!E) return;
    const fen = fenOf(E.board, E.side, E.w, E.h), counts = countPieces(E.board);
    G.pos = C.position(fen);
    renderSquares();
    renderPieces();
    const span = SECTIONS[E.section];
    for (const [id, color] of [['paletteW', WHITE], ['paletteB', BLACK]]) {
      $(id).innerHTML = BY_VALUE.filter(t => C.spanOf(t) === span).reverse().map(t => {
        const key = mkPiece(color, t), label = `${colorWord(color)} ${PIECE_NAME[t]}`;
        return `<button type="button" data-tool="${key}" class="${E.tool === key ? 'active' : ''}" title="${label}" aria-label="${label}, ${counts[color][t]} on the board"${E.w < span || E.h < span ? ' disabled' : ''}>` +
          `${pieceSvg(t, color)}<span class="n">${counts[color][t]}</span></button>`;
      }).join('');
    }
    document.querySelectorAll('#sectionSeg button').forEach(b => b.classList.toggle('active', b.dataset.section === E.section));
    document.querySelectorAll('#editTools button').forEach(b => b.classList.toggle('active', b.dataset.tool === E.tool));
    document.querySelectorAll('#firstSeg button').forEach(b => b.classList.toggle('active', +b.dataset.side === E.side));
    for (const [id, n] of [['sizeW', E.w], ['sizeH', E.h]]) {
      if (document.activeElement !== $(id)) $(id).value = n; // not while it is being typed
      document.querySelector(`[data-size="${id}"][data-by="-1"]`).disabled = n <= 1;
      document.querySelector(`[data-size="${id}"][data-by="1"]`).disabled = n >= C.MAX_SIDE;
    }
    const problem = boardProblem(fen);
    $('editRules').innerHTML = [WHITE, BLACK].map(c => {
      const kings = counts[c][KING] + counts[c][MEGA_KING];
      if (kings === 1 || !counts[c].some(n => n)) return '';
      return `<div>${kings ? `<b>${colorWord(c)} has ${kings} kings.</b> They can be captured until one is left, then checkmate counts.`
        : `<b>${colorWord(c)} has no king.</b> ${colorWord(c ^ 1)} wins by capturing everything.`}</div>`;
    }).join('');
    $('editMsg').textContent = problem || (E.tool === 'move' ? 'Drag pieces to move them. Drag one off the board to remove it.'
      : E.tool === 'erase' ? 'Click or drag over pieces to remove them.' : 'Click or drag across squares to place this piece.');
    $('editMsg').classList.toggle('bad', !!problem);
    $('editDone').disabled = !!problem;
    $('editDefault').disabled = E.side === WHITE && E.w === C.W && E.h === C.H && sameBoard(E.board, START_BOARD);
    $('editFill').disabled = sameBoard(E.board, C.sized(E.w, E.h).lineUp());
  }

  let editDrag = null;
  function editDown(e) {
    const sq = sqFromPoint(e.clientX, e.clientY), E = G.edit;
    if (sq < 0 || editDrag || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    board.setPointerCapture(e.pointerId);
    if (E.tool === 'move' && e.button === 0) {
      const at = G.pos.E.bodyOf(E.board, sq)[0], grab = [Math.floor(at / E.w) - Math.floor(sq / E.w), sq % E.w - at % E.w];
      if (E.board[sq]) editDrag = { from: sq, el: pieceEls.get(sq), grab, off: heldOff(e, at, C.spanOf(C.typeOf(E.board[at]))) };
      else renderEditor();
      return;
    }
    // Painting: starting on a square that already holds the chosen piece removes instead.
    const tool = e.button === 2 || E.tool === 'erase' ? 0 : +E.tool;
    editDrag = { paint: tool && pieceOn(sq) === tool ? 0 : tool, x: e.clientX, y: e.clientY };
    putPiece(sq, editDrag.paint);
    E.made = null;
    renderEditor();
  }
  function editMove(e) {
    if (!editDrag) return;
    const size = board.getBoundingClientRect().width / G.pos.W;
    if (editDrag.el) {
      editDrag.el.classList.add('dragging');
      carry(editDrag.el, e, editDrag.off);
      return;
    }
    // Fill every square the pointer passed over, even when it moves fast.
    const dx = e.clientX - editDrag.x, dy = e.clientY - editDrag.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (size / 3)));
    let changed = false;
    for (let i = 1; i <= steps; i++) {
      const sq = sqFromPoint(editDrag.x + (dx * i) / steps, editDrag.y + (dy * i) / steps);
      if (sq < 0 || pieceOn(sq) === editDrag.paint) continue;
      if (C.isBig(C.typeOf(editDrag.paint))) { // the next one waits until there is room beside the last
        const n = C.spanOf(C.typeOf(editDrag.paint)), at = bigPlace(Math.floor(sq / G.edit.w), sq % G.edit.w, n);
        if (at < 0 || G.pos.E.bigBody(at, n).some(q => pieceOn(q) === editDrag.paint)) continue;
      }
      putPiece(sq, editDrag.paint);
      G.edit.made = null;
      changed = true;
    }
    editDrag.x = e.clientX; editDrag.y = e.clientY;
    if (changed) renderEditor();
  }
  function editUp(e, cancelled) {
    if (!editDrag) return;
    const d = editDrag, E = G.edit;
    editDrag = null;
    try { board.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.el && !cancelled) {
      const to = sqFromPoint(e.clientX, e.clientY), piece = pieceOn(d.from);
      clearSquare(d.from);
      if (to >= 0) putPiece(to, piece, d.grab);
      if (to !== d.from) E.made = null;
    }
    renderEditor();
  }

  document.querySelector('#editCard').addEventListener('click', e => {
    const btn = e.target.closest('button'), E = G.edit;
    if (!btn || !E) return;
    if (btn.dataset.tool) E.tool = /^\d+$/.test(btn.dataset.tool) ? +btn.dataset.tool : btn.dataset.tool;
    else if (btn.dataset.section) {
      E.section = btn.dataset.section;
      if (typeof E.tool === 'number') E.tool = 'move'; // that piece is in another section
    }
    else if (btn.dataset.side) E.side = +btn.dataset.side;
    else if (btn.dataset.size) resizeBoard(E.w + (btn.dataset.size === 'sizeW' ? +btn.dataset.by : 0), E.h + (btn.dataset.size === 'sizeH' ? +btn.dataset.by : 0));
    else if (btn.id === 'editClear') { E.board = E.board.map(() => 0); E.made = null; }
    else if (btn.id === 'editFill') { E.board = C.sized(E.w, E.h).lineUp(); E.made = null; }
    else if (btn.id === 'editDefault') Object.assign(E, { board: START_BOARD.slice(), side: WHITE, w: C.W, h: C.H, made: null });
    else return;
    renderEditor();
  });
  // The size can be typed too. It applies once it is a size that exists; leaving the box puts the real one back.
  for (const id of ['sizeW', 'sizeH']) {
    $(id).max = C.MAX_SIDE;
    $(id).addEventListener('input', e => {
      const digits = e.target.value.replace(/\D/g, ''), n = +digits;
      e.target.value = digits;
      if (!G.edit || n < 1) return;
      resizeBoard(id === 'sizeW' ? n : G.edit.w, id === 'sizeH' ? n : G.edit.h);
      renderEditor();
    });
    $(id).addEventListener('blur', () => { if (G.edit) $(id).value = id === 'sizeW' ? G.edit.w : G.edit.h; });
    $(id).addEventListener('focus', e => e.target.select());
    $(id).addEventListener('keydown', e => {
      const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (e.key === 'Enter') e.target.blur();
      if (!by || !G.edit) return;
      e.preventDefault();
      resizeBoard(G.edit.w + (id === 'sizeW' ? by : 0), G.edit.h + (id === 'sizeH' ? by : 0));
      renderEditor();
      e.target.value = id === 'sizeW' ? G.edit.w : G.edit.h;
    });
  }
  $('editDone').onclick = () => closeEditor(true);
  $('editCancel').onclick = () => closeEditor(false);
  $('editBoardBtn').onclick = openEditor;
  $('defaultBoardBtn').onclick = resetBoard;

  let drag = null;
  const board = $('board');
  // Moves a piece with the pointer. `off` is how far from its middle it is held.
  function carry(el, e, [ox, oy]) {
    const r = board.getBoundingClientRect(), size = r.width / G.pos.W, half = el.dataset.span / 2;
    el.style.left = (e.clientX - r.left - size * (half + ox)) + 'px';
    el.style.top = (e.clientY - r.top - size * (half + oy)) + 'px';
  }

  let drewArrow = false; // the right button was let go after drawing, so it isn't a click that takes premoves back
  board.addEventListener('pointerdown', e => {
    if (G.edit) { editDown(e); return; }
    drewArrow = false;
    if (e.button === 2 && $('promo').hidden && !drag) {
      const sq = sqFromPoint(e.clientX, e.clientY);
      if (sq < 0) return;
      drawing = { from: sq, to: sq, color: drawColor(e) };
      board.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0 && clearDrawn()) renderSquares();
    if (e.button !== 0 || !$('promo').hidden) return;
    if (!playerTurn() && !premoving()) return;
    const sq = sqFromPoint(e.clientX, e.clientY);
    if (sq < 0) return;
    const target = targetAt(e.clientX, e.clientY);
    if (target >= 0) { tryMove(G.selected, target); return; }
    const shown = withPremoves().board;
    if (canHold(shown[sq])) {
      const wasSelected = G.selected === G.pos.E.bodyOf(shown, sq)[0];
      select(sq);
      const el = pieceEls.get(sq);
      if (el) {
        drag = { sq, el, wasSelected, moved: false, last: e, off: heldOff(e, G.selected, heldSpan()), x0: e.clientX, y0: e.clientY, hover: -1 };
        board.setPointerCapture(e.pointerId);
      }
      e.preventDefault();
    } else if (G.selected >= 0) deselect();
    else clearPremoves();
  });

  board.addEventListener('pointermove', e => {
    if (G.edit) { editMove(e); return; }
    if (drawing) {
      const to = sqFromPoint(e.clientX, e.clientY);
      if (to !== drawing.to) { drawing.to = to; renderArrows(); }
      return;
    }
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
    drag.moved = true; drag.last = e;
    drag.el.classList.add('dragging');
    carry(drag.el, e, drag.off);
    const sq = targetAt(e.clientX, e.clientY, drag.off);
    if (sq !== drag.hover) {
      document.querySelectorAll('.sq.hover').forEach(el => el.classList.remove('hover'));
      if (sq >= 0) {
        for (const q of G.pos.E.bigBody(sq, heldSpan())) document.querySelector(`.sq[data-sq="${q}"]`).classList.add('hover');
      }
      drag.hover = sq;
    }
  });

  function endDrag(e, cancelled) {
    if (G.edit) { editUp(e, cancelled); return; }
    if (drawing) {
      if (cancelled) { drawing = null; renderArrows(); } else drewArrow = finishDrawing();
      return;
    }
    if (!drag) return;
    const d = drag;
    drag = null;
    try { board.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    document.querySelectorAll('.sq.hover').forEach(el => el.classList.remove('hover'));
    const sq = cancelled ? -1 : targetAt(e.clientX, e.clientY, d.off);
    if (d.moved && sq >= 0) {
      d.el.classList.remove('dragging');
      d.el.style.transition = 'none';
      placeEl(d.el, sq);
      if (tryMove(G.selected, sq, false)) return;
    }
    d.el.classList.remove('dragging');
    placeEl(d.el, G.pos.E.bodyOf(withPremoves().board, d.sq)[0]);
    if (!d.moved && d.wasSelected) deselect(); // second click on the same piece toggles it off
  }
  board.addEventListener('pointerup', e => endDrag(e, false));
  board.addEventListener('pointercancel', e => endDrag(e, true));
  board.addEventListener('contextmenu', e => { e.preventDefault(); if (!G.edit && !drewArrow) clearPremoves(); });

  // ---------------- Controls ----------------
  function renderBotList() {
    const box = $('bots');
    box.innerHTML = '';
    BOTS.forEach((b, i) => {
      if (b.rival) return;
      const btn = document.createElement('button');
      btn.className = 'bot' + (b.super ? ' super' : '') + (i === G.botIdx ? ' active' : '');
      const desc = b.custom ? `Pick its rating · ${eloTier(b.elo)}` : b.desc;
      btn.title = `${b.custom ? 'Custom bot' : b.name}: rated ${b.elo}${b.mine ? '' : ` (${eloTier(b.elo)})`}. ${b.desc}`;
      btn.innerHTML = `${avatarHtml(b)}
        <div class="meta"><div class="name"><span class="bot-name">${b.custom ? 'Custom bot' : escapeHtml(b.name)}</span><span class="rating">${b.elo}</span></div><div class="desc">${escapeHtml(desc)}</div></div>
        <div class="lvl">${[1, 2, 3, 4, 5].map(n => `<i class="${n <= b.level ? 'on' : ''}"></i>`).join('')}</div>`;
      btn.onclick = () => {
        G.botIdx = i;
        store.set('botName', botKey(b));
        renderBotList();
        renderBars();
      };
      if (!b.mine) { box.appendChild(btn); return; }
      const row = document.createElement('div'), pen = document.createElement('button');
      row.className = 'bot-row';
      pen.type = 'button'; pen.className = 'bot-edit'; pen.textContent = '✏️';
      pen.title = `Change or delete ${b.name}`;
      pen.setAttribute('aria-label', pen.title);
      pen.onclick = () => openBotMaker(b);
      row.append(btn, pen);
      box.appendChild(row);
    });
    renderSetup();
    $('eloRange').value = CUSTOM.elo;
    if (document.activeElement !== $('eloVal')) $('eloVal').value = CUSTOM.elo; // not while it is being typed
    $('eloTier').textContent = eloTier(CUSTOM.elo);
  }

  setCustomElo(G.customElo);
  $('eloRange').min = ELO_MIN; $('eloRange').max = ELO_MAX;
  $('eloRange').addEventListener('input', e => {
    setCustomElo(+e.target.value);
    $('eloVal').value = CUSTOM.elo;
    $('eloTier').textContent = eloTier(CUSTOM.elo);
  });
  $('eloRange').addEventListener('change', customEloSet);
  // The number itself can be typed, for any rating the slider would skip. Too low or too high becomes the nearest one allowed.
  $('eloVal').addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '');
    if (!e.target.value) return;
    setCustomElo(+e.target.value);
    renderBotList();
    renderBars();
  });
  $('eloVal').addEventListener('change', e => { e.target.value = CUSTOM.elo; customEloSet(true); });
  $('eloVal').addEventListener('blur', e => { e.target.value = CUSTOM.elo; });
  $('eloVal').addEventListener('focus', e => e.target.select());
  $('eloVal').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  function customEloSet(typed) {
    store.set('elo', CUSTOM.elo);
    if (typed !== true) { renderBotList(); renderBars(); } // already done while typing, and a click on a bot must not lose its button
    if (G.started && !G.over && G.uci.length && G.mode === 'play' && BOTS[G.botIdx].custom) {
      setStatus(`Custom bot is now rated ${CUSTOM.elo}. It applies from its next move.`);
    }
  }

  // Setup screen: "You vs bot" shows the bot list and colour choice; "Bot vs bot" shows two bot pickers.
  function renderSetup() {
    const watch = G.mode === 'watch', practice = both(), match = matching(), friend = online(), riddle = puzzling();
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('active', b.dataset.mode === G.mode));
    document.querySelectorAll('#speedSeg button').forEach(b => b.classList.toggle('active', b.dataset.speed === G.speed));
    $('setupTitle').textContent = watch ? 'Choose the bots' : practice ? 'Play both sides' : match ? 'Matchmaking' : friend ? 'Play with a friend' : riddle ? 'Find the mate' : 'Choose your opponent';
    $('bots').hidden = watch || practice || match || friend || riddle;
    $('newBotBtn').hidden = practice || match || friend || riddle;
    $('watchBox').hidden = !watch;
    $('bothNote').hidden = !practice;
    $('pgnBox').hidden = !practice;
    $('playAsBox').hidden = watch || practice || match || riddle;
    $('newGameBtn').textContent = watch ? 'Start match' : riddle ? 'Start puzzles' : practice ? 'Start board' : 'New game';
    renderMatchSetup();
    renderPuzzles();
    renderParty();
    const opts = BOTS.filter(b => !b.rival).map(b => `<option value="${botKey(b)}">${b.custom ? 'Custom bot' : escapeHtml(b.name)} · ${b.elo}</option>`).join('');
    for (const [id, key] of [['whiteBotSel', 'w'], ['blackBotSel', 'b']]) {
      $(id).innerHTML = opts;
      $(id).value = botKey(BOTS[botByName(G.watchPick[key])]);
    }
    const usesCustom = watch ? [G.watchPick.w, G.watchPick.b].includes('Custom') : !practice && !match && !friend && !riddle && BOTS[G.botIdx].custom;
    $('eloBox').hidden = !usesCustom;
  }
  // ---- Making your own bots ----
  let botEdit = null; // the bot being changed, or null for a new one
  function openBotMaker(bot) {
    botEdit = bot || null;
    $('botTitle').textContent = bot ? `Change ${bot.name}` : 'Make your own bot';
    $('botNameInput').value = bot ? bot.name : '';
    $('botBase').innerHTML = REAL_BOTS.map(b => `<option value="${b.name}">${b.name} · ${b.elo}</option>`).join('');
    const now = BOTS[G.botIdx];
    $('botBase').value = bot ? bot.base : now.mine ? now.base : now.custom ? 'Orbit' : now.name;
    $('botRating').value = bot && bot.shown != null ? bot.shown : '';
    $('botDelete').hidden = !bot;
    $('botDelete').textContent = 'Delete';
    $('botDelete').classList.remove('sure');
    $('botSave').textContent = bot ? 'Save' : 'Make bot';
    renderBotMaker();
    $('botModal').hidden = false;
    $('botNameInput').focus();
  }
  function closeBotMaker() { $('botModal').hidden = true; botEdit = null; }
  const typedRating = () => $('botRating').value.replace(/[\s,]/g, '');
  const typedBotName = () => $('botNameInput').value.replace(/\s+/g, ' ').trim();
  function renderBotMaker(err) {
    const base = $('botBase').value, bot = myBot({ id: 'x', name: typedBotName() || '?', base });
    setAvatar($('botPreview'), bot);
    const real = REAL_BOTS.find(b => b.name === base);
    $('botPlays').textContent = real.desc;
    $('botRating').placeholder = `${real.elo} (same as ${base})`;
    $('botErr').textContent = err || '';
  }
  // Saves the list after a change. `gone` is a deleted bot: wherever it was picked, its real bot takes over.
  function saveMyBots(gone) {
    const kept = key => (gone && key === botKey(gone) ? gone.base : key);
    const picked = kept(botKey(BOTS[G.botIdx])), match = G.watch && [WHITE, BLACK].map(c => kept(botKey(BOTS[G.watch[c]])));
    if (gone) BOTS.splice(BOTS.indexOf(gone), 1);
    G.botIdx = botByName(picked);
    if (match) for (const c of [WHITE, BLACK]) G.watch[c] = botByName(match[c]);
    G.watchPick = { w: kept(G.watchPick.w), b: kept(G.watchPick.b) };
    store.set('myBots', BOTS.filter(b => b.mine).map(({ id, name, base, shown }) => ({ id, name, base, shown })));
    store.set('botName', picked);
    store.set('watchPick', G.watchPick);
    closeBotMaker();
    renderBotList();
    render();
  }
  $('newBotBtn').onclick = () => openBotMaker();
  $('botNameInput').addEventListener('input', () => renderBotMaker());
  $('botBase').addEventListener('change', () => renderBotMaker());
  $('botRating').addEventListener('input', () => renderBotMaker());
  $('botCancel').onclick = closeBotMaker;
  $('botForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = typedBotName(), same = BOTS.find(b => b.mine && b !== botEdit && b.name.toLowerCase() === name.toLowerCase());
    if (!name || same) {
      renderBotMaker(same ? `You already have a bot called ${same.name}.` : 'Type a name first.');
      $('botNameInput').focus();
      return;
    }
    const base = $('botBase').value, shown = typedRating() || null;
    if (shown && !RATING.test(shown)) {
      renderBotMaker('The rating has to be a whole number, up to 6 digits.');
      $('botRating').focus();
      return;
    }
    if (botEdit) {
      delete botEdit.super;
      Object.assign(botEdit, myBot({ id: botEdit.id, name, base, shown }));
    } else {
      const bot = myBot({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, base, shown });
      BOTS.push(bot);
      // It is picked straight away: as your opponent, or as White in bot vs bot.
      if (G.mode === 'watch') G.watchPick = Object.assign({}, G.watchPick, { w: botKey(bot) });
      else G.botIdx = BOTS.length - 1;
    }
    saveMyBots();
  });
  $('botDelete').onclick = () => {
    const b = $('botDelete');
    if (b.classList.contains('sure')) { saveMyBots(botEdit); return; }
    b.classList.add('sure');
    b.textContent = 'Really delete?';
  };

  function setWatchPick(key, name) {
    G.watchPick = Object.assign({}, G.watchPick, { [key]: name });
    store.set('watchPick', G.watchPick);
    renderSetup();
    if (!G.started) render();
  }
  $('whiteBotSel').addEventListener('change', e => setWatchPick('w', e.target.value));
  $('blackBotSel').addEventListener('change', e => setWatchPick('b', e.target.value));
  $('swapBtn').onclick = () => {
    G.watchPick = { w: G.watchPick.b, b: G.watchPick.w };
    store.set('watchPick', G.watchPick);
    renderSetup();
    if (!G.started) render();
  };
  document.querySelectorAll('#modeSeg button').forEach(b => {
    b.onclick = () => {
      if ((G.started && !G.over) || party.phase !== 'idle') return;
      leaveParty();
      G.mode = b.dataset.mode;
      store.set('mode', G.mode);
      goToMenu(); // leave a finished game's board behind
      renderSetup();
      render();
    };
  });
  document.querySelectorAll('#speedSeg button').forEach(b => {
    b.onclick = () => { G.speed = b.dataset.speed; store.set('speed', G.speed); renderSetup(); };
  });
  $('pauseBtn').onclick = () => {
    if (!G.watch || G.over) return;
    G.paused = !G.paused;
    updateStatus(); updateButtons();
  };
  $('stopBtn').onclick = () => { if (G.review) endReview(); else goToMenu(); };
  $('solveBtn').onclick = showSolution;
  document.querySelectorAll('#puzzleMeter button').forEach(b => {
    b.onclick = () => { puzzle.level = b.dataset.level; store.set('puzzleLevel', puzzle.level); renderPuzzles(); };
  });
  document.querySelectorAll('#stageMeter button').forEach(b => {
    b.onclick = () => { puzzle.stage = b.dataset.stage; store.set('puzzleStage', puzzle.stage); renderPuzzles(); };
  });

  function renderColorSeg() {
    document.querySelectorAll('#colorSeg button').forEach(b => b.classList.toggle('active', b.dataset.color === G.colorChoice));
  }
  document.querySelectorAll('#colorSeg button').forEach(b => {
    b.onclick = () => {
      G.colorChoice = b.dataset.color;
      store.set('color', G.colorChoice);
      renderColorSeg();
      if (!G.started && G.colorChoice !== 'r') { G.playerColor = G.colorChoice === 'w' ? WHITE : BLACK; render(); }
    };
  });

  function renderSoundBtn() { $('soundBtn').textContent = G.soundOn ? '🔊 Sound' : '🔇 Muted'; }
  function applyMarkersSetting() {
    $('marksToggle').checked = G.markersOn;
    document.body.classList.toggle('no-marks', !G.markersOn);
    $('customMarksToggle').checked = G.customMarks;
    $('customMarksToggle').disabled = !G.markersOn;
    for (const [id, key] of REVIEW_SWITCHES) { $(id).checked = G[key]; $(id).disabled = !G.markersOn; }
  }
  $('marksToggle').addEventListener('change', e => {
    G.markersOn = e.target.checked;
    store.set('markers', G.markersOn);
    applyMarkersSetting();
    renderReview();
  });
  for (const [id, key] of REVIEW_SWITCHES) $(id).addEventListener('change', e => {
    G[key] = e.target.checked;
    store.set(key, G[key]);
    renderReview();
  });
  $('customMarksToggle').addEventListener('change', e => {
    G.customMarks = e.target.checked;
    store.set('customMarks', G.customMarks);
    applyMarkersSetting();
    renderReview();
  });
  applyMarkersSetting();

  $('soundBtn').onclick = () => { G.soundOn = !G.soundOn; store.set('sound', G.soundOn); renderSoundBtn(); };

  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    } catch { /* not allowed here */ }
  }
  $('fsBtn').onclick = toggleFullscreen;
  document.addEventListener('fullscreenchange', () => {
    $('fsBtn').textContent = document.fullscreenElement ? '⤡ Exit fullscreen' : '⛶ Fullscreen';
  });

  $('newGameBtn').onclick = () => { if (!online()) newGame(); else if (party.phase === 'on') askRematch(); else if (party.phase === 'idle') openParty(); };
  $('nextBtn').onclick = () => {
    if (puzzling()) { newGame(); return; }
    G.awaitNext = false; render(); showGameOver(); };
  $('undoBtn').onclick = undo;
  $('hintBtn').onclick = hint;
  $('resignBtn').onclick = resign;
  $('flipBtn').onclick = () => { G.userFlip = !G.userFlip; render(); };
  // End-of-game buttons: Rematch = same bot and colour setting again; Menu = back to the picker.
  $('modalAgain').onclick = () => { if (G.modalCloses) $('modal').hidden = true; else if (matching() && !matchOn()) showMatchResult(); else if (online()) askRematch(); else newGame(); };
  $('navFirst').onclick = () => goTo(0);
  $('navPrev').onclick = () => goTo(G.uci.length - 1);
  $('navNext').onclick = () => goTo(G.uci.length + 1);
  $('navLast').onclick = () => goTo(lineUci().length);
  $('reviewBtn').onclick = showReview;
  $('pgnLoadBtn').onclick = loadPgn;
  $('moves').addEventListener('click', e => {
    const mv = e.target.closest('.mv[data-ply]');
    if (mv) goTo(+mv.dataset.ply);
  });
  $('modalMenu').onclick = () => { dropReview(); if (online()) leaveParty(); goToMenu(); };
  $('modalReview').onclick = () => startReview();
  // Opens the game at a move, from the key moments or the button that jumps to the next one.
  const goToMoment = e => {
    const btn = e.target.closest('[data-go]');
    if (!btn) return;
    if (!both()) { startReview(+btn.dataset.go); return; }
    $('modal').hidden = true;
    goTo(+btn.dataset.go);
  };
  $('modalStats').addEventListener('click', goToMoment);
  $('coach').addEventListener('click', goToMoment);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { $('modal').hidden = true; $('themePop').hidden = $('setPop').hidden = true; if (!clip.job) closeClip(); closeBotMaker(); closeHistory(); $('matchModal').hidden = true; deselect(); clearPremoves(); if (clearDrawn()) renderSquares(); }
    const typing = /^(TEXTAREA|INPUT|SELECT)$/.test((e.target && e.target.type !== 'checkbox' && e.target.tagName) || '');
    if (both() && G.started && !typing && $('modal').hidden && $('clipModal').hidden && $('histModal').hidden) {
      const step = { ArrowLeft: G.uci.length - 1, ArrowRight: G.uci.length + 1, Home: 0, End: lineUci().length }[e.key];
      if (step != null) { e.preventDefault(); goTo(step); }
    }
    if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); }
  });

  // ---------------- Board and piece style ----------------
  function applyTheme() {
    for (const [k, v] of themeVars(THEMES[G.theme])) document.documentElement.style.setProperty(k, v);
    document.querySelectorAll('#themePop button').forEach(b => {
      const on = b.dataset.theme ? b.dataset.theme === G.theme : b.dataset.pieces === G.pieces;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
  }
  $('themePop').innerHTML = '<h3>Board</h3>' + Object.entries(THEMES).map(([id, T]) =>
    `<button type="button" data-theme="${id}" style="${themeVars(T).map(([k, v]) => `${k}:${v}`).join(';')}">
      <span class="mini"><i>${pieceSvg(KING, BLACK)}</i><i>${pieceSvg(5, WHITE)}</i><i>${pieceSvg(2, WHITE)}</i><i>${pieceSvg(PAWN, BLACK)}</i></span>${T.name}</button>`).join('') + '<h3>Pieces</h3>' + Object.entries(PIECE_SETS).map(([id, S]) =>
    `<button type="button" data-pieces="${id}"><span class="mini row">${[[KING, WHITE], [2, BLACK], [5, WHITE], [PAWN, BLACK]].map(([t, c]) => `<i>${pieceSvg(t, c, id)}</i>`).join('')}</span>${S.name}</button>`).join('');
  $('themePop').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.theme) {
      G.theme = b.dataset.theme;
      store.set('theme', G.theme);
    } else {
      G.pieces = b.dataset.pieces;
      store.set('pieces', G.pieces);
      // Swap every piece on the page, except the samples of each set.
      document.querySelectorAll('.pc[data-piece]').forEach(el => {
        if (!el.closest('[data-pieces]')) el.outerHTML = pieceSvg(...el.dataset.piece.split(' ').map(Number));
      });
    }
    applyTheme();
  });
  // The Settings and Board style menus: opening one, or clicking anywhere else, closes the other.
  const MENUS = [['setBtn', 'setPop'], ['themeBtn', 'themePop']];
  for (const [btn, pop] of MENUS) $(btn).onclick = () => { $(pop).hidden = !$(pop).hidden; };
  document.addEventListener('pointerdown', e => {
    const at = e.target.closest('.pop-anchor');
    for (const [, pop] of MENUS) if (!at || !at.contains($(pop))) $(pop).hidden = true;
  });
  applyTheme();

  // ---------------- Clip maker: a PGN becomes a video ----------------
  const clip = Object.assign({ music: 'raya', board: 'mono', speed: 'normal', shape: 'tall', marks: true, effects: false, ending: true, attacks: false }, store.get('clip', {}), {
    side: WHITE, theme: G.theme, // chosen each time the window opens
    game: null, // the parsed PGN
    who: { key: '', names: ['', ''], elos: ['', ''] }, // the players' names and ratings, from the PGN until you change them
    auto: '',   // text filled in from the board, replaced next time unless it was edited
    job: null,  // AbortController while a clip is being made
    done: null, // { blob, url, name }
    rated: { key: '', analysis: [] }, view: 0,
    song: null, // your own song: { name, L, R, seconds, bpm, first, peak, rms, from }
    playing: null, // the music preview: { id, stop }
  });
  // Montage is the newest style, so everyone starts on it once; after that your choice is kept.
  if (!/^(montage|edit|clean)$/.test(clip.look)) clip.look = 'montage';
  clip.style = clip.look;
  // Montage remembers its own board; the other styles start with the one you play on.
  if (!Object.hasOwn(THEMES, clip.board)) clip.board = 'mono';
  const styleBoard = () => (clip.style === 'montage' ? clip.board : G.theme);
  if (clip.music !== 'none' && !CosmicMusic.TRACKS.some(t => t.id === clip.music)) clip.music = 'raya';
  const RATERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) >> 1));
  const mmss = s => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
  const clipKey = res => res.fen + '|' + res.moves.map(m => m.uci).join(' ');

  // The game on the board as a PGN, or '' if no move has been played.
  function currentPgn() {
    const sans = lineSan();
    if (!sans.length) return '';
    if (G.pgn && G.pgn.plies === sans.length) return G.pgn.text;
    return writePgn(sans).text;
  }
  // The game on the board as a PGN, with its players and how it ended (null while it isn't over).
  function writePgn(sans) {
    const bots = [WHITE, BLACK].map(botIdxFor);
    // Stepped back through the line: the result is the one at its end, not at the position shown.
    const end = G.future.length ? linePosition(gameLine(), sans.length).status() : G.over;
    const over = end && end.over ? end : null;
    const d = G.startedAt || new Date(), two = n => String(n).padStart(2, '0');
    const names = bots.map((i, c) => (G.pgn ? G.pgn.names[c] : i >= 0 ? botLabel(BOTS[i]) : both() ? colorWord(c) : online() && c !== G.playerColor ? party.friend.name : puzzling() && c !== G.playerColor ? 'Defender' : 'You'));
    const tags = { Event: 'Cosmic Chess', Site: 'Cosmic Chess', Date: `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}`, Round: '-',
      White: names[WHITE], Black: names[BLACK], Result: !over ? '*' : over.winner === -1 ? '1/2-1/2' : over.result };
    if (G.pgn) for (const c of [WHITE, BLACK]) if (G.pgn.elos[c]) tags[colorWord(c) + 'Elo'] = G.pgn.elos[c];
    bots.forEach((i, c) => { if (i >= 0) tags[colorWord(c) + 'Elo'] = String(BOTS[i].elo); });
    if (over) tags.Termination = over.winner === -1 ? `Drawn by ${over.reason}` : `${names[over.winner]} won by ${over.reason}`;
    if (G.startFen !== C.START_FEN) Object.assign(tags, { SetUp: '1', FEN: G.startFen });
    let n = +G.startFen.split(' ')[5] || 1, side = startSide(), text = '';
    sans.forEach((s, i) => {
      if (side === WHITE || !i) text += `${n}${side === WHITE ? '.' : '...'} `;
      text += s + ' ';
      if (side === BLACK) n++;
      side ^= 1;
    });
    const pgn = Object.entries(tags).map(([k, v]) => `[${k} "${v.replace(/["\\]/g, '\\$&')}"]`).join('\n') + '\n\n' +
      `${text}${tags.Result}`.replace(/(.{1,80})(?: |$)/g, '$1\n').trim();
    return { text: pgn, names, over };
  }

  // Copies the game's PGN. If the clipboard is blocked, shows the text under the button instead.
  async function copyPgn(btn, pgn = currentPgn(), shown = null) { // shown: a text box that already has it
    if (!pgn) return;
    let ok = true;
    try { await navigator.clipboard.writeText(pgn); } catch {
      const t = shown || document.createElement('textarea');
      if (!shown) {
        t.value = pgn; t.readOnly = true; t.rows = 5; t.className = 'pgn-out'; t.setAttribute('aria-label', 'PGN of this game');
        document.querySelectorAll('.pgn-out').forEach(x => x.remove());
        btn.after(t);
      }
      t.focus(); t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      if (ok && !shown) t.remove();
    }
    btn.textContent = ok ? '✓ PGN copied' : 'Press Ctrl+C to copy';
    clearTimeout(btn.timer);
    btn.timer = setTimeout(() => { btn.textContent = '📋 Copy PGN'; }, 2500);
  }
  $('modalPgn').onclick = e => copyPgn(e.currentTarget);
  $('pgnCopyBtn').onclick = e => copyPgn(e.currentTarget);

  // ---------------- Matchmaking ----------------
  // G.match is the run being played, saved after every game so it survives closing the app:
  // { total, games: [{ name, elo, score, reason }], next: { name, elo, color }, step, dir, last }. score is 1, 0.5 or 0.
  // step is how far the next bot's rating moves, dir which way it last moved, last the id of the newest game counted.
  const MATCH_MIN = 3, MATCH_MAX = 50, MATCH_STEP = 300;
  const RIVALS = ['Nova', 'Lyra', 'Vega', 'Rigel', 'Altair', 'Sirius', 'Io', 'Titan', 'Juno', 'Ceres', 'Zephyr', 'Astra', 'Draco', 'Halley', 'Kepler',
    'Cassini', 'Luna', 'Mira', 'Phobos', 'Europa', 'Callisto', 'Triton', 'Antares', 'Andromeda', 'Polaris', 'Eclipse', 'Rhea', 'Oberon', 'Pandora', 'Solstice'];
  const within = (lo, x, hi) => Math.max(lo, Math.min(hi, x));
  const matchElo = x => within(ELO_MIN, Math.round(x / 10) * 10, ELO_MAX);
  const matchOn = () => !!G.match && G.match.games.length < G.match.total;
  const matchPrefs = () => ({ total: within(MATCH_MIN, Math.round(+store.get('matchGames', 5)) || 5, MATCH_MAX),
    first: within(ELO_MIN, Math.round(+store.get('matchFirst', 1000)) || 1000, ELO_MAX) });
  {
    const m = store.get('match', null);
    if (m && Array.isArray(m.games) && m.next && m.next.elo >= ELO_MIN && m.games.length < m.total) G.match = m;
  }

  function newRival(elo, color, met) {
    const fresh = RIVALS.filter(n => !met.includes(n)), pool = fresh.length ? fresh : RIVALS;
    return { name: pool[Math.floor(Math.random() * pool.length)], elo, color };
  }
  function startMatch() {
    const { total, first } = matchPrefs();
    G.match = { total, games: [], next: newRival(first, Math.random() < 0.5 ? WHITE : BLACK, []), step: MATCH_STEP, dir: 0 };
    store.set('match', G.match);
  }
  // Puts the next bot at the board, and you on the other side.
  function seatRival() {
    const { name, elo, color } = matchOn() ? G.match.next : { name: 'Your first bot', elo: matchPrefs().first, color: WHITE };
    const sum = Array.from(name).reduce((n, ch) => n * 31 + ch.charCodeAt(0) >>> 0, 7);
    Object.assign(RIVAL, { name, elo, initials: matchOn() ? name.slice(0, 2) : '?', color: BOT_COLORS[sum % BOT_COLORS.length], opts: eloSettings(elo) });
    G.playerColor = color;
  }
  // Counts the game that just ended, then picks a harder bot after a win and an easier one after a loss.
  // Wins or losses in a row take bigger steps; a turnaround takes smaller ones, closing in on your level.
  function recordMatchGame() {
    const m = G.match;
    if (!matching() || !matchOn() || m.last === G.histId) return;
    const score = G.over.winner === -1 ? 0.5 : G.over.winner === G.playerColor ? 1 : 0, dir = Math.sign(score - 0.5);
    m.games.push({ name: RIVAL.name, elo: RIVAL.elo, score, reason: G.over.reason });
    m.last = G.histId;
    if (dir) {
      if (m.dir) m.step = dir === m.dir ? Math.min(600, m.step * 1.25) : Math.max(50, m.step / 2);
      m.dir = dir;
    }
    if (matchOn()) {
      m.next = newRival(matchElo(RIVAL.elo + dir * m.step), G.playerColor ^ 1, m.games.map(g => g.name));
      store.set('match', m);
      return;
    }
    const res = Object.assign({ at: Date.now(), games: m.games }, estimateElo(m.games));
    store.set('matchResult', res);
    store.set('matchFirst', res.elo); // the next run starts at your level
    store.set('match', null);
  }
  // Your likely rating: how well each rating explains the results, starting from "most players are somewhere around 1200".
  // lo to hi holds the true rating about two times out of three.
  function estimateElo(games) {
    const all = [];
    for (let r = 0; r <= 3800; r += 10) {
      let fit = -((r - 1200) ** 2) / (2 * 600 * 600);
      for (const g of games) {
        const p = 1 / (1 + 10 ** ((g.elo - r) / 400));
        fit += g.score * Math.log(p) + (1 - g.score) * Math.log(1 - p);
      }
      all.push([r, fit]);
    }
    const top = Math.max(...all.map(x => x[1]));
    let w = 0, sum = 0, squares = 0;
    for (const [r, fit] of all) { const k = Math.exp(fit - top); w += k; sum += k * r; squares += k * r * r; }
    const mid = sum / w, sd = Math.sqrt(squares / w - mid * mid);
    return { elo: matchElo(mid), lo: matchElo(mid - sd), hi: matchElo(mid + sd) };
  }

  const matchDots = (games, total, now) => Array.from({ length: total }, (_, i) => {
    const g = games[i], [cls, letter, word] = !g ? [i === now ? 'now' : '', i + 1, i === now ? 'being played' : 'to come']
      : g.score === 1 ? ['won', 'W', 'won'] : g.score ? ['drew', 'D', 'draw'] : ['lost', 'L', 'lost'];
    return `<i class="${cls}" title="Game ${i + 1}: ${word}${g ? ` against ${g.name}, ${g.elo}` : ''}">${letter}</i>`;
  }).join('');
  // Above the moves while you play: which game this is, and how the others went.
  function renderMatchBar() {
    const on = matching() && G.started && !!G.match, bar = $('matchBar');
    bar.hidden = !on;
    if (!on) return;
    const { games, total } = G.match, n = games.length + (G.over ? 0 : 1);
    bar.innerHTML = `<b>Game ${n} of ${total}</b><div class="dots">${matchDots(games, total, G.over ? -1 : n - 1)}</div>`;
  }
  // On the end-of-game card: who comes next.
  function renderMatchNews() {
    const box = $('modalMatch');
    box.hidden = !matching();
    if (box.hidden) return;
    const { games, total, next } = G.match, was = games[games.length - 1].elo;
    const change = next.elo > was ? '<span class="up">▲ harder</span>' : next.elo < was ? '<span class="down">▼ easier</span>'
      : games[games.length - 1].score === 0.5 ? 'same level' : was === ELO_MIN ? 'already the easiest' : 'already the hardest';
    box.innerHTML = `<div class="dots">${matchDots(games, total, -1)}</div>` +
      (matchOn() ? `<div>Next: <b>${next.name}</b> <span class="rating">${next.elo}</span> ${change}</div>` : '<div>That was the last game!</div>');
  }
  function renderMatchSetup() {
    const on = matchOn(), res = store.get('matchResult', null), prefs = matchPrefs();
    $('matchBox').hidden = !matching();
    $('matchDrop').hidden = !matching() || !on;
    if (!matching()) return;
    $('matchFields').hidden = on;
    $('matchGoing').hidden = !on;
    if (document.activeElement !== $('matchGames')) $('matchGames').value = prefs.total;
    if (document.activeElement !== $('matchFirst')) $('matchFirst').value = prefs.first;
    $('matchFewer').disabled = prefs.total <= MATCH_MIN; $('matchMore').disabled = prefs.total >= MATCH_MAX;
    if (on) {
      const { games, total, next } = G.match;
      $('matchGoing').innerHTML = `<div class="dots">${matchDots(games, total, games.length)}</div><div>Next: <b>${next.name}</b> <span class="rating">${next.elo}</span></div>`;
    }
    $('newGameBtn').textContent = !on ? 'Find a match' : `${G.match.games.length ? 'Continue: game' : 'Start game'} ${G.match.games.length + 1} of ${G.match.total}`;
    $('matchLast').hidden = !res;
    if (res) $('matchLast').innerHTML = `📈 Last estimate: <b>${res.elo}</b>`;
  }
  function showMatchResult() {
    const res = store.get('matchResult', null);
    if (!res) return;
    const g = res.games, won = g.filter(x => x.score === 1).length, drew = g.filter(x => x.score === 0.5).length, lost = g.length - won - drew;
    $('matchElo').textContent = res.elo;
    $('matchRange').innerHTML = `<b>${eloTier(res.elo)}</b><br>Most likely ${res.hi === ELO_MAX ? `<b>${res.lo}</b> or higher` : res.lo === ELO_MIN ? `<b>${res.hi}</b> or lower` : `between <b>${res.lo}</b> and <b>${res.hi}</b>`}`;
    $('matchScore').textContent = `${won} won · ${drew} drawn · ${lost} lost`;
    $('matchList').innerHTML = g.map((x, i) => `<li><span class="n">${i + 1}</span><span class="who">${x.name} <span class="rating">${x.elo}</span></span>
      <span class="${x.score === 1 ? 'won' : x.score ? '' : 'lost'}">${x.score === 1 ? 'Won' : x.score ? 'Draw' : 'Lost'} by ${x.reason}</span></li>`).join('');
    $('matchHint').textContent = won === g.length ? 'You won every game, so you may be even stronger. Play again to find out.'
      : lost === g.length ? 'You lost every game, so this is a loose guess. Play again for a closer one.'
        : g.length < 10 ? 'This is a rough guess. Play more games for a closer one.' : 'It is measured against this app\'s bots, so your rating on chess.com may differ.';
    $('modal').hidden = true;
    $('matchModal').hidden = false;
  }

  function setMatchPref(key, box, lo, hi, value) {
    const n = Math.round(+value);
    if (value !== '' && Number.isFinite(n)) store.set(key, within(lo, n, hi));
    box.value = matchPrefs()[key === 'matchGames' ? 'total' : 'first'];
    renderMatchSetup();
    if (!G.started) { menuColor(); render(); }
  }
  const setGames = v => setMatchPref('matchGames', $('matchGames'), MATCH_MIN, MATCH_MAX, v);
  for (const [id, set] of [['matchGames', setGames], ['matchFirst', v => setMatchPref('matchFirst', $('matchFirst'), ELO_MIN, ELO_MAX, v)]]) {
    $(id).addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, ''); });
    $(id).addEventListener('change', e => set(e.target.value));
    $(id).addEventListener('focus', e => e.target.select());
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  }
  $('matchFewer').onclick = () => setGames(matchPrefs().total - 1);
  $('matchMore').onclick = () => setGames(matchPrefs().total + 1);
  $('matchLast').onclick = showMatchResult;
  $('matchDrop').onclick = e => {
    const b = e.currentTarget;
    if (!b.classList.contains('sure')) { // a second click drops the run
      b.classList.add('sure'); b.textContent = 'Really drop this run?';
      b.timer = setTimeout(() => { b.classList.remove('sure'); b.textContent = 'Start over'; }, 3000);
      return;
    }
    clearTimeout(b.timer);
    b.classList.remove('sure'); b.textContent = 'Start over';
    G.match = null;
    store.set('match', null);
    goToMenu();
    renderSetup();
  };
  $('matchMenu').onclick = () => { $('matchModal').hidden = true; goToMenu(); renderSetup(); };
  $('matchAgain').onclick = () => { $('matchModal').hidden = true; newGame(); };

  // ---------------- Party: a game against a friend online ----------------
  // Whoever opens the party hosts it: their app deals the colours and the board, and its record of the game counts
  // when the two differ. Everything the other app sends is checked before it is used.
  // Messages: hello (joining), state (the whole game, from the host), move, resign and again (a rematch).
  const RULES = 9; // both apps need the same number: raise it whenever a piece starts to move differently
  const NOBODY = { name: 'Your friend', initials: '?', color: '#4a4f86', opts: {} };
  const party = {
    phase: 'idle', // idle, opening, waiting, joining, on, or lost while the other player is trying to come back
    host: false, code: '', link: null, friend: NOBODY,
    game: 0, color: WHITE, fen: '', mine: false, theirs: false, // mine, theirs: who asked for a rematch
    gone: '', err: '', // why the party ended, for a game still on screen and for the menu
  };
  const cleanName = n => (typeof n === 'string' ? Array.from(n.replace(/[\p{Cc}\p{Bidi_C}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 20).join('') : '');
  const myName = () => cleanName(store.get('partyName', ''));
  const say = m => { if (party.link) party.link.send(m); };
  const meetFriend = n => { const name = cleanName(n) || NOBODY.name; party.friend = Object.assign({ name, opts: {} }, faceOf(name)); };
  // How the party's game ended and its moves, also while you step through it in a review.
  const ended = () => (G.review ? G.review.over : G.over);
  const played = () => (G.review ? G.review.uci : G.uci);
  const resigned = () => !!ended() && ended().reason === 'resignation';

  function endParty(err = '') {
    if (party.link) party.link.close();
    Object.assign(party, { phase: 'idle', link: null, game: 0, mine: false, theirs: false, err });
  }
  // You leave, from the menu, the end of a game or by closing the app.
  function leaveParty() {
    endParty(); // closing the connection tells the other player
    party.friend = NOBODY; party.gone = '';
  }
  const PARTY_FAILS = {
    offline: 'Can\'t reach the party servers. Check your internet connection and try again.',
    nobody: 'No open party has that code. Check it with your friend, who has to keep their party open.',
    full: 'That party already has two players.',
  };

  // What the connection does to a party, for host and guest alike.
  const partyCalls = own => Object.assign({
    ready() { party.phase = 'waiting'; render(); },
    up() {},
    down() { if (party.phase === 'on') { party.phase = 'lost'; render(); renderRematch(); } },
    back() { if (party.phase === 'lost') { party.phase = 'on'; render(); renderRematch(); } },
    message: hear,
    left() { if (party.game) friendLeft('left'); else { endParty('Your friend left the party.'); render(); } },
    fail(why) { if (party.game) friendLeft('lost'); else { endParty(PARTY_FAILS[why] || PARTY_FAILS.offline); render(); } },
  }, own);

  function openParty() {
    leaveParty();
    goToMenu();
    Object.assign(party, { phase: 'opening', host: true, code: CosmicNet.newCode() });
    party.link = CosmicNet.host(party.code, partyCalls({})); // the other player says hello first
    render();
  }

  function joinParty() {
    if (party.phase !== 'idle') return;
    const code = CosmicNet.readCode($('partyCode').value);
    if (!code) { party.err = `A party code has ${CosmicNet.CODE_LENGTH} letters and numbers.`; renderParty(); $('partyCode').focus(); return; }
    leaveParty();
    goToMenu();
    Object.assign(party, { phase: 'joining', host: false, code });
    party.link = CosmicNet.join(code, partyCalls({ up() { say({ t: 'hello', v: RULES, name: myName() }); } }));
    render();
  }

  // The other player is gone for good. Closing the app in the middle of a game gives it away; a lost connection doesn't.
  function friendLeft(how) {
    const playing = G.started && !ended(), name = party.friend.name;
    endParty(playing || G.started ? '' : `${name} left the party.`);
    party.gone = how === 'left' ? `${name} left.` : `Lost the connection to ${name}.`;
    if (playing && how === 'left') endGame(G.playerColor, 'the other player leaving');
    else render();
    renderRematch();
  }

  function dealGame() { // host: a new game, with the colours swapped after the first
    const first = !party.game;
    party.game++;
    party.color = !first ? party.color ^ 1 : (G.colorChoice === 'r' ? Math.random() < 0.5 : G.colorChoice === 'w') ? WHITE : BLACK;
    if (first) party.fen = boardFen();
    party.mine = party.theirs = false;
    newGame();
  }
  const sendState = () => say({ t: 'state', v: RULES, name: myName(), game: party.game, fen: party.fen, white: party.color === WHITE, moves: played(),
    resigned: resigned() ? ended().winner ^ 1 : null, again: party.mine });

  // The move a text stands for in this position, or 0 if it isn't a legal one.
  const readMove = u => (typeof u === 'string' && /^[a-z]\d{1,2}[a-z]\d{1,2}[a-z]?$/.test(u) ? G.pos.legalMoves().find(m => G.pos.E.toUci(m) === u) || 0 : 0);
  // Plays the moves of a game this app hasn't seen yet. False if they don't fit.
  function catchUp(moves) {
    if (!Array.isArray(moves) || moves.length < played().length || played().some((u, i) => u !== moves[i])) return false;
    while (played().length < moves.length) {
      const m = !G.over && readMove(moves[G.uci.length]);
      if (!m) return false;
      party.quiet = true;
      try { applyMove(m); } finally { party.quiet = false; }
    }
    return true;
  }
  function takeState(s) { // guest
    if (!Number.isInteger(s.game) || s.game < 1 || typeof s.fen !== 'string' || s.fen.length > 2000 || boardProblem(s.fen)) return false;
    const color = s.white ? BLACK : WHITE;
    if (s.game !== party.game || s.fen !== party.fen || color !== party.color || !catchUp(s.moves)) {
      Object.assign(party, { game: s.game, fen: s.fen, color, mine: false, theirs: false });
      newGame();
      if (!catchUp(s.moves)) return false;
    }
    party.theirs = !!s.again;
    if (!ended() && (s.resigned === WHITE || s.resigned === BLACK)) endGame(s.resigned ^ 1, 'resignation');
    return true;
  }

  function hear(m) {
    if ((m.t === 'hello' || m.t === 'state') && m.v !== RULES) {
      if (party.host) { // the other app then sees it too, and leaves
        const { link } = party;
        sendState();
        party.link = null;
        setTimeout(() => link.close(), 3000);
      }
      leaveParty();
      party.err = 'You and your friend have different versions of Cosmic Chess. Update both to the newest one.';
      if (G.started) goToMenu(); else render();
      return;
    }
    if (m.t === 'hello' && party.host) {
      meetFriend(m.name);
      party.phase = 'on';
      if (!party.game) dealGame(); // otherwise they closed the app and came back to a game that is still going
      party.theirs = false;
      sendState();
      render(); renderRematch();
      return;
    }
    if (m.t === 'state' && !party.host) {
      meetFriend(m.name);
      party.phase = 'on';
      if (!takeState(m)) { leaveParty(); party.err = 'The game your friend sent can\'t be read.'; goToMenu(); return; }
      render(); renderRematch();
      return;
    }
    if (party.phase !== 'on' || m.game !== party.game) return;
    if (m.t === 'move') {
      const move = m.ply === played().length && !ended() && G.pos.side !== party.color && readMove(m.uci);
      if (move) applyMove(move);
      else if (party.host) sendState();
    } else if (m.t === 'resign') {
      if (!ended()) endGame(party.color, 'resignation');
    } else if (m.t === 'again' && ended()) {
      party.theirs = true;
      nextRound();
    }
  }

  function askRematch() {
    if (party.phase !== 'on' || !G.over || party.mine) return;
    party.mine = true;
    say({ t: 'again', game: party.game });
    nextRound();
  }
  function nextRound() { // starts once both want it; the guest waits for the host's new board
    if (party.host && party.mine && party.theirs) { dealGame(); sendState(); return; }
    updateStatus(); renderParty(); renderRematch();
  }
  // The end-of-game card's button and what it says about a rematch.
  function renderRematch() {
    if (!online()) return;
    $('modalAgain').textContent = party.mine && party.phase !== 'idle' ? 'Waiting…' : 'Rematch';
    $('modalAgain').disabled = party.mine || party.phase !== 'on';
    const news = partyNews();
    $('modalMatch').hidden = !news;
    $('modalMatch').textContent = news;
  }
  const partyNews = () => (party.phase === 'idle' ? party.gone : party.phase === 'lost' ? `${party.friend.name} lost connection. Waiting for them to come back…`
    : !G.over ? '' : party.theirs ? `${party.friend.name} wants a rematch!` : party.mine ? `Asked ${party.friend.name} for a rematch…` : '');

  function renderParty() {
    const on = online(), { phase } = party, idle = phase === 'idle', together = phase === 'on' || phase === 'lost';
    $('partyBox').hidden = !on;
    $('partyJoinBox').hidden = !on || !idle;
    $('partyLeave').hidden = !on || idle;
    document.querySelectorAll('#modeSeg button').forEach(b => { b.disabled = !idle; });
    if (!on) { $('newGameBtn').hidden = false; $('newGameBtn').disabled = false; return; }
    $('partyFields').hidden = !idle;
    $('playAsBox').hidden = !idle;
    if (document.activeElement !== $('partyName')) $('partyName').value = myName();
    $('partyErr').textContent = idle ? party.err : '';
    $('partyCard').hidden = idle;
    $('partyShare').hidden = phase !== 'waiting';
    $('partyShown').textContent = party.code;
    $('partyNote').textContent = phase === 'opening' ? 'Opening your party…' : phase === 'joining' ? `Joining party ${party.code}…`
      : phase === 'waiting' ? 'Send this code to a friend. The game starts as soon as they join.' : partyNews() || `You're in a party with ${party.friend.name}.`;
    $('newGameBtn').hidden = !idle && !together;
    $('newGameBtn').textContent = together ? 'Rematch' : 'Open a party';
    $('newGameBtn').disabled = together && (phase !== 'on' || party.mine);
    $('partyLeave').textContent = together ? 'Leave party' : 'Cancel';
  }
  $('partyName').addEventListener('input', e => store.set('partyName', cleanName(e.target.value)));
  $('partyName').addEventListener('change', renderParty);
  $('partyCode').addEventListener('input', e => {
    const at = e.target.selectionStart, up = e.target.value.toUpperCase();
    if (up !== e.target.value) { e.target.value = up; e.target.setSelectionRange(at, at); }
    if (party.err) { party.err = ''; renderParty(); }
  });
  $('partyCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinParty(); });
  $('partyJoin').onclick = joinParty;
  $('partyLeave').onclick = () => { leaveParty(); goToMenu(); };
  $('partyCopy').onclick = async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(party.code); } catch {
      const r = document.createRange(); r.selectNodeContents($('partyShown'));
      getSelection().removeAllRanges(); getSelection().addRange(r);
      try { ok = document.execCommand('copy'); } catch { ok = false; }
    }
    $('partyCopy').textContent = ok ? '✓ Copied' : 'Press Ctrl+C';
    clearTimeout($('partyCopy').timer);
    $('partyCopy').timer = setTimeout(() => { $('partyCopy').textContent = '📋 Copy code'; }, 2000);
  };
  addEventListener('pagehide', () => { if (party.phase !== 'idle') leaveParty(); });

  // ---------------- Game history ----------------
  // Every game played here, newest first: { id, at, names: [white, black], you: your colour or null, plies, winner, reason, pgn }.
  // winner is WHITE, BLACK or -1 for a draw; reason is '' while the game isn't finished.
  // A game is saved again after each move, so one you leave or close the app on is kept too.
  const HISTORY_MAX = 300;
  const readHistory = () => {
    const list = store.get('history', []);
    return Array.isArray(list) ? list.filter(g => g && g.id && Array.isArray(g.names) && typeof g.pgn === 'string') : [];
  };
  function saveToHistory() {
    if (!G.histId) return;
    const sans = lineSan(), list = readHistory(), i = list.findIndex(g => g.id === G.histId);
    const { text, names, over } = writePgn(sans);
    if (!sans.length || (!over && sans.length < 2)) { // nothing worth keeping (yet, or after taking moves back)
      if (i >= 0) { list.splice(i, 1); store.set('history', list); }
      return;
    }
    const game = { id: G.histId, at: +G.startedAt, names: [names[WHITE], names[BLACK]], you: G.watch || both() ? null : G.playerColor,
      plies: sans.length, winner: over ? over.winner : -1, reason: over ? over.reason : '', pgn: text };
    if (i >= 0) list[i] = game; else list.unshift(game);
    store.set('history', list.slice(0, HISTORY_MAX));
  }

  const histWhen = at => {
    const d = new Date(at), year = d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', ...year, hour: 'numeric', minute: '2-digit' });
  };
  function historyRow(g) {
    const moves = Math.ceil(g.plies / 2), draw = g.winner < 0;
    const ended = !g.reason ? 'Not finished' : draw ? `Draw by ${g.reason}` : `${g.names[g.winner]} won by ${g.reason}`;
    const tone = !g.reason || draw ? '' : g.you == null ? 'done' : g.winner === g.you ? 'won' : 'lost';
    const player = c => `<span class="${g.reason && g.winner === c ? 'winner' : ''}">${c === WHITE ? '♔' : '♚'} ${escapeHtml(g.names[c])}</span>`;
    return `<li data-id="${escapeHtml(g.id)}"><div class="hist-row">
        <div class="hist-info">
          <div class="hist-names">${player(WHITE)}<i>vs</i>${player(BLACK)}</div>
          <div class="hist-end ${tone}">${escapeHtml(ended)}</div>
          <div class="hist-when">${histWhen(g.at)}</div>
        </div>
        <div class="hist-moves"><b>${moves}</b>${moves === 1 ? 'move' : 'moves'}</div>
        <button type="button" class="small" data-act="pgn" aria-expanded="false">PGN</button>
        <button type="button" class="small hist-del" data-act="delete" title="Delete this game" aria-label="Delete this game">🗑</button>
      </div></li>`;
  }
  function renderHistory() {
    const list = readHistory();
    $('histCount').textContent = list.length ? `${list.length} ${list.length === 1 ? 'game' : 'games'}` : '';
    $('histList').innerHTML = list.map(historyRow).join('');
    $('histEmpty').hidden = !!list.length;
  }
  $('histBtn').onclick = () => { renderHistory(); $('histModal').hidden = false; $('histList').scrollTop = 0; };
  const closeHistory = () => { $('histModal').hidden = true; };
  $('histClose').onclick = closeHistory;
  $('histList').addEventListener('click', e => {
    const btn = e.target.closest('button'), li = btn && btn.closest('li');
    if (!li) return;
    const id = li.dataset.id, act = btn.dataset.act, box = li.querySelector('.hist-pgn');
    if (act === 'delete') {
      if (!btn.classList.contains('armed')) { // a second click deletes
        btn.classList.add('armed'); btn.textContent = 'Delete?';
        setTimeout(() => { btn.classList.remove('armed'); btn.textContent = '🗑'; }, 3000);
        return;
      }
      store.set('history', readHistory().filter(g => g.id !== id));
      if (id === G.histId) G.histId = null; // the game being played: don't bring it back on the next move
      renderHistory();
      return;
    }
    if (act === 'copy') { const shown = box.querySelector('textarea'); copyPgn(btn, shown.value, shown); return; }
    btn.setAttribute('aria-expanded', !box);
    if (box) { box.remove(); return; }
    const game = readHistory().find(g => g.id === id);
    if (!game) return;
    li.insertAdjacentHTML('beforeend', `<div class="hist-pgn"><textarea readonly spellcheck="false" aria-label="PGN"></textarea>
      <button type="button" data-act="copy">📋 Copy PGN</button></div>`);
    const text = li.querySelector('textarea');
    text.value = game.pgn;
    text.style.height = Math.min(text.scrollHeight + 2, 260) + 'px';
    li.scrollIntoView({ block: 'nearest' });
  });

  const clipPlayers = () => ({ names: [WHITE, BLACK].map(c => clip.who.names[c].trim() || colorWord(c)), elos: clip.who.elos.map(e => e.trim()) });

  // Everything the video needs to know about the game. `analysis` is null for a clip without ratings.
  function clipGame(res, analysis) {
    const pos = C.position(res.fen), info = Object.assign(gameInfo(res), clipPlayers()), line = {
      startFen: res.fen, uci: res.moves.map(m => m.uci), san: res.moves.map(m => m.san), analysis: analysis || [],
    };
    const tidy = clk => clk.replace(/^0+:(?=\d\d?:)/, '').replace(/^0(?=\d:)/, '');
    const checkAt = () => (pos.inCheck() ? pos.kingSq[pos.side] : -1);
    const base = +(res.headers.TimeControl || '').split('+')[0];
    let clocks = res.moves.some(m => m.clk) && base ? [mmss(base), mmss(base)] : null;
    const game = { cols: pos.W, rows: pos.H, boards: [Array.from(pos.board)], plies: [], startCheck: checkAt(), names: info.names, elos: info.elos, clocks,
      title: `${info.names[WHITE]} vs ${info.names[BLACK]}` };
    let no = +res.fen.split(' ')[5] || 1, cp = 0;
    const marks = [], sides = [];
    res.moves.forEach((mv, i) => {
      const m = pos.moveFromUci(mv.uci), from = C.moveFrom(m), to = C.moveTo(m), flags = C.moveFlags(m), color = pos.side;
      const slides = [[to, from]];
      if (flags & C.F_CASTLE) slides.push(castledRook(pos, from, to));
      pos.makeMove(m);
      if (mv.clk) { clocks = (clocks || ['', '']).slice(); clocks[color] = tidy(mv.clk); }
      const A = line.analysis[i + 1];
      if (A && !A.failed && A.score != null) cp = pos.side === WHITE ? A.score : -A.score;
      const mk = analysis ? rateMove(line, i) : null;
      marks.push(mk); sides.push(color);
      const check = checkAt(), last = i === res.moves.length - 1;
      game.boards.push(Array.from(pos.board));
      game.plies.push({ from, to, slides, check, san: mv.san, no, color, clocks, mark: mk ? markCls(mk) : null, cp: analysis ? cp : null,
        kind: last && pos.status().over ? 'end' : check >= 0 ? 'check' : flags & C.F_CAP ? 'cap' : flags & C.F_CASTLE ? 'castle' : 'move' });
      if (color === BLACK) no++;
    });
    const st = pos.status();
    game.mate = st.over && st.reason === 'checkmate';
    const score = st.over ? st.result : info.result, winner = score === '1-0' ? WHITE : score === '0-1' ? BLACK : -1;
    const how = st.over ? `by ${st.reason}` : (/\b(?:won|drawn)\s+(.+)/i.exec(info.end) || [])[1] || (info.end.startsWith('result') ? '' : info.end);
    const stats = analysis && reviewStats(marks, j => sides[j]);
    game.result = {
      title: winner >= 0 ? (info.names[winner] === 'You' ? 'You win' : `${info.names[winner]} wins`) : score ? 'Draw' : 'To be continued',
      sub: [score, how].filter(Boolean).join(' · '),
      acc: stats ? [avg(stats[WHITE].acc), avg(stats[BLACK].acc)] : null, winner,
    };
    return game;
  }

  // The chosen music: one of the app's songs, your own, or nothing.
  const songOf = id => (id === 'song' ? clip.song : CosmicMusic.TRACKS.find(t => t.id === id)) || null;
  const clipBpm = () => (songOf(clip.music) || { bpm: 0 }).bpm;
  const clipLook = () => ({ theme: THEMES[clip.theme], shape: clip.shape, speed: clip.speed, bpm: clipBpm(), edit: clip.style !== 'clean', montage: clip.style === 'montage', ending: clip.ending, attacks: clip.attacks,
    flipped: clip.side === BLACK, marks: MARKS,
    art: pieceImage, pieces: PIECE_SETS[G.pieces].chips });

  // Ratings already worked out for this game: by an earlier clip, or because it is on the board.
  function knownRatings(res) {
    const key = clipKey(res);
    if (clip.rated.key !== key) clip.rated = { key, analysis: [] };
    if (G.startFen === res.fen && lineUci().join(' ') === res.moves.map(m => m.uci).join(' ')) {
      G.analysis.forEach((x, i) => { if (x && !x.failed && !clip.rated.analysis[i]) clip.rated.analysis[i] = x; });
    }
    return clip.rated.analysis;
  }

  // Rate every position of the game, several at once.
  function rateGame(res, signal, onProgress) {
    const uci = res.moves.map(m => m.uci), out = knownRatings(res), todo = [];
    for (let i = 0; i <= uci.length; i++) if (!out[i]) todo.push(i);
    const total = uci.length + 1, line = { startFen: res.fen, uci, san: res.moves.map(m => m.san), analysis: out };
    // Second round: the moves that need a closer look, once every position has its first scores.
    let looks = null, looked = 0;
    const findLooks = () => { looks = uci.map((u, j) => ({ j, job: secondLook(line, j) })).filter(l => l.job); looked = looks.length; };
    if (!todo.length) { findLooks(); if (!looks.length) return Promise.resolve(out); }
    return new Promise((ok, bad) => {
      const pool = Array.from({ length: Math.min(RATERS, todo.length || looks.length) }, (_, i) => makeRater(i + 1));
      let busy = 0;
      const stop = () => pool.forEach(e => e.stop());
      signal.addEventListener('abort', () => { stop(); bad(new DOMException('Cancelled', 'AbortError')); }, { once: true });
      const next = eng => {
        if (signal.aborted) return;
        if (!todo.length) {
          if (!looks) {
            if (busy) return;
            findLooks();
            if (looks.length) { pool.forEach(next); return; }
          }
          const l = looks.shift();
          if (!l) { if (!busy) { stop(); ok(out); } return; }
          busy++;
          eng.ask(l.job, r => {
            busy--;
            out[l.j + 1].look = r || null;
            onProgress(0.75 + 0.25 * (looked - looks.length - busy) / looked, total, total);
            next(eng);
          });
          return;
        }
        const i = todo.shift();
        busy++;
        eng.ask({ type: 'analyze', startFen: res.fen, moves: uci.slice(0, i), opts: REVIEW_OPTS }, r => {
          busy--;
          out[i] = r || { failed: true };
          onProgress(0.75 * (total - todo.length - busy) / total, total - todo.length - busy, total);
          next(eng);
        });
      };
      pool.forEach(next);
    });
  }

  // ---- Music ----
  // Runs a CosmicMusic function away from the page, so nothing freezes while a song is made.
  function musicWork(name, args, signal) {
    return new Promise((ok, bad) => {
      let w = null;
      const here = () => { try { ok(CosmicMusic[name](...args)); } catch (e) { bad(e); } };
      try {
        const src = `const M = (${CosmicMusicModule.toString()})();
          onmessage = e => { try { postMessage({ ok: M[e.data.name](...e.data.args) }); } catch (err) { postMessage({ bad: err.message }); } };`;
        w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      } catch { here(); return; }
      w.onmessage = e => { w.terminate(); if (e.data.bad) bad(new Error(e.data.bad)); else ok(e.data.ok); };
      w.onerror = () => { w.terminate(); here(); };
      if (signal) signal.addEventListener('abort', () => { w.terminate(); bad(new DOMException('Cancelled', 'AbortError')); }, { once: true });
      w.postMessage({ name, args });
    });
  }
  const decodeSong = async (raw, seconds) => {
    const a = await new OfflineAudioContext(2, 1, CosmicMusic.RATE).decodeAudioData(raw);
    const L = a.getChannelData(0), R = a.getChannelData(a.numberOfChannels > 1 ? 1 : 0);
    let keep = Math.min(a.length, Math.round((seconds || 600) * CosmicMusic.RATE)); // ten minutes is plenty
    while (keep && Math.abs(L[keep - 1]) < 0.003 && Math.abs(R[keep - 1]) < 0.003) keep--; // silence at the end
    return { L: L.slice(0, keep), R: R.slice(0, keep), seconds: keep / CosmicMusic.RATE };
  };
  // Reads one of the app's songs the first time it is needed.
  function fetchSong(t) {
    return t.ready || (t.ready = new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = `songs/${t.id}.js`; s.onload = ok; s.onerror = () => bad(new Error(`The ${t.name} file is missing.`));
      document.head.append(s);
    }).then(() => decodeSong(Uint8Array.from(atob(window.CosmicSongs[t.id]), c => c.charCodeAt(0)).buffer, t.seconds)).then(pcm => {
      delete window.CosmicSongs[t.id];
      Object.assign(t, pcm);
    }).catch(e => { t.ready = null; throw e; }));
  }
  const piece = { id: 'piece', name: 'piece sound' };
  fetchSong(piece).then(() => {
    const peak = piece.L.reduce((m, v) => Math.max(m, Math.abs(v)), 0), at = piece.L.findIndex(v => Math.abs(v) > peak * 0.05);
    // Without the silence before it, so it plays right as the piece lands.
    if (peak) tock = piece.L.slice(Math.max(0, at - 48)).map(v => (v * 0.95) / peak);
  }).catch(() => {});
  async function musicPick(id) {
    const s = songOf(id);
    if (!s) return {};
    if (!s.L) await fetchSong(s);
    return { song: { L: s.L, R: s.R, bpm: s.bpm, first: s.first, rms: s.rms, loop: s.loop }, from: s.from };
  }

  function stopMusic() {
    if (!clip.playing) return;
    clip.playing.stop();
    clip.playing = null;
    renderMusic();
  }
  // Plays a song from its start time: what you hear first is what the first move lands on.
  async function playMusic(id) {
    stopMusic();
    const me = clip.playing = { id, stop() {} };
    renderMusic();
    try {
      const ctx = actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume();
      const drop = 0.25, pick = await musicPick(id); // a quarter of a second to fade in, so the beat itself is at full volume
      if (clip.playing !== me) return;
      const at = CosmicMusic.nearBeat(pick.song, pick.from);
      const pcm = CosmicMusic.soundtrack(Object.assign({ seconds: drop + Math.min(20, songOf(id).seconds - at), drop, lands: [], kinds: [], pieces: false }, pick));
      const buf = ctx.createBuffer(2, pcm[0].length, CosmicMusic.RATE), src = ctx.createBufferSource();
      pcm.forEach((c, i) => buf.copyToChannel(c, i));
      src.buffer = buf; src.connect(ctx.destination);
      src.onended = () => { if (clip.playing === me) { clip.playing = null; renderMusic(); } };
      const began = ctx.currentTime, tick = setInterval(() => {
        if (clip.playing !== me) clearInterval(tick);
        else if (clip.music === id) $('songHear').textContent = `■ ${mmss(Math.floor(at + Math.max(0, ctx.currentTime - began - drop)))}`;
      }, 100);
      me.stop = () => { src.onended = null; src.stop(); };
      src.start();
    } catch (e) {
      if (clip.playing === me) { clip.playing = null; renderMusic(); }
      clipNote(/missing/.test(e.message) ? e.message : 'The music could not be played here.', true);
    }
  }

  function renderMusic() {
    const row = (id, name, note, copyrighted) => `<div class="tune${clip.music === id ? ' active' : ''}">
      ${id === 'none' ? '<span class="play"></span>' : `<button type="button" class="play" data-play="${id}" aria-label="${clip.playing && clip.playing.id === id ? 'Stop' : 'Play'} ${escapeHtml(name)}">${clip.playing && clip.playing.id === id ? '■' : '▶'}</button>`}
      <button type="button" class="pick" data-tune="${id}" aria-pressed="${clip.music === id}"><b>${escapeHtml(name)}${copyrighted ? ' <i class="tune-tag">Copyrighted</i>' : ''}</b><span>${note}</span></button></div>`;
    const top = $('tunes').scrollTop;
    $('tunes').innerHTML = CosmicMusic.TRACKS.map(t => row(t.id, t.name, `${t.note} · ${Math.round(t.bpm)} BPM`, t.copyrighted)).join('') +
      (clip.song ? row('song', clip.song.name, `Your song · ${Math.round(clip.song.bpm)} BPM`) : '') + row('none', 'No music', '');
    $('tunes').scrollTop = top;
    const s = songOf(clip.music);
    $('songFrom').hidden = !s;
    if (s) {
      $('songRange').max = Math.max(0, Math.floor(s.seconds - 5));
      $('songRange').value = s.from;
      $('songAt').value = clock(s.from);
      $('songReset').hidden = s.from === s.home;
      if (!clip.playing || clip.playing.id !== clip.music) $('songHear').textContent = '▶ Hear it';
      else if (!/^■/.test($('songHear').textContent)) $('songHear').textContent = '■ Stop';
    }
  }

  // Start times: 88.2 seconds is written 1:28.2, and can be typed as either.
  const clock = s => { const t = Math.round(s * 10), r = t % 600; return `${Math.floor(t / 600)}:${String(Math.floor(r / 10)).padStart(2, '0')}${r % 10 ? '.' + (r % 10) : ''}`; };
  function readClock(text) {
    const m = /^(?:(\d{1,3}):)?(\d{1,3}(?:[.,]\d+)?)$/.exec(text.trim());
    if (!m) return null;
    return (m[1] ? +m[1] * 60 : 0) + parseFloat(m[2].replace(',', '.'));
  }
  function setStart(from) {
    const s = songOf(clip.music);
    s.from = Math.min(Math.max(0, from), Math.max(0, Math.floor(s.seconds - 5)));
    if (clip.music !== 'song') {
      const starts = store.get('starts', {});
      if (s.from === s.home) delete starts[s.id]; else starts[s.id] = s.from;
      store.set('starts', starts);
    }
    renderMusic();
  }
  // Takes over a time typed in the box. Returns whether it changed anything.
  function typedStart() {
    const s = songOf(clip.music);
    if (!s || $('songAt').value.trim() === clock(s.from)) return false;
    const t = readClock($('songAt').value);
    if (t === null) { renderMusic(); return false; } // not a time: the old one stays
    setStart(t);
    return true;
  }
  {
    const starts = store.get('starts', {});
    for (const t of CosmicMusic.TRACKS) {
      t.home = t.from;
      if (Number.isFinite(starts[t.id])) t.from = Math.min(Math.max(0, starts[t.id]), Math.floor(t.seconds - 5));
    }
  }

  async function loadSong(file) {
    stopMusic();
    clipNote(`Finding the beat in ${file.name}…`);
    try {
      const pcm = await decodeSong(await file.arrayBuffer());
      if (pcm.seconds < 5) throw new Error('too short');
      const info = await musicWork('study', [pcm.L, pcm.R]);
      clip.song = Object.assign({ name: file.name.replace(/\.[^.]+$/, ''), from: Math.floor(info.peak), home: Math.floor(info.peak) }, pcm, info);
      clip.music = 'song';
      renderClip();
      $('tunes').scrollTop = $('tunes').scrollHeight;
    } catch (e) {
      renderClip();
      clipNote(e.message === 'too short' ? 'That song is too short. Pick one that lasts at least 5 seconds.' : 'That file couldn\'t be read as music. Try an MP3, WAV or M4A file.', true);
    }
  }

  const clipNote = (msg, bad) => { $('clipNote').textContent = msg; $('clipNote').classList.toggle('bad', !!bad); };

  function renderClip() {
    document.querySelectorAll('[data-clip]').forEach(seg => seg.querySelectorAll('button').forEach(b =>
      b.classList.toggle('active', b.dataset.v === String(clip[seg.dataset.clip]))));
    renderMusic();
    $('clipMarks').checked = clip.marks;
    $('clipSound').checked = clip.effects;
    $('clipEnding').checked = clip.ending;
    $('clipAttacks').checked = clip.attacks;
    const busy = !!clip.job, done = !!clip.done;
    $('clipFields').hidden = busy || done;
    $('clipBar').hidden = $('clipCancel').hidden = !busy;
    $('clipGo').hidden = busy || done;
    $('clipGo').disabled = $('clipPlayers').hidden = !clip.game;
    $('clipSave').hidden = $('clipBack').hidden = !done;
    $('clipCanvas').hidden = done; $('clipVideo').hidden = !done;
    if (busy || done) return;
    if (clip.game) {
      const plies = clip.game.moves.length, len = CosmicClip.timeline(clip.game.moves.map(() => ({})), clipLook()).total;
      const known = knownRatings(clip.game).filter(Boolean).length;
      const wait = clip.marks ? Math.ceil(((plies + 1 - known) * 0.75) / RATERS) : 0;
      clipNote(`${plies} moves, about ${mmss(len)} of video.${wait > 2 ? ` Rating the moves first takes around ${wait} seconds.` : ''}`);
    } else clipNote('');
    previewClip();
  }

  // Still picture of the finished layout: the last position of the game.
  async function previewClip() {
    const view = ++clip.view;
    const res = clip.game || { headers: {}, fen: C.START_FEN, moves: [] };
    try {
      const game = clipGame(res, null);
      if (clip.marks) game.plies.forEach(p => { p.cp = 0; }); // keeps room for the eval bar
      const sc = await CosmicClip.scene(game, clipLook());
      if (view !== clip.view || clip.job || clip.done) return;
      const cv = $('clipCanvas');
      cv.width = sc.W; cv.height = sc.H;
      sc.draw(cv.getContext('2d', { alpha: false }), { t: 0, k: res.moves.length, p: 1, slide: 1, since: 9, out: 0, wide: true });
    } catch (e) { if (view === clip.view) clipNote(e.message, true); }
  }

  function readClipPgn() {
    const text = $('clipPgn').value.trim(), res = text ? parsePgn(text) : null;
    clip.game = res && !res.error ? res : null;
    $('clipErr').textContent = (res && res.error) || '';
    $('clipErr').hidden = !(res && res.error);
    if (!clip.game) return;
    clip.side = pgnSide(res.headers);
    // Another game brings its own names; the same one keeps what you typed.
    const info = gameInfo(res), key = [clipKey(res), info.names[WHITE], info.names[BLACK], info.elos[WHITE], info.elos[BLACK]].join('|');
    if (key === clip.who.key) return;
    clip.who = { key, names: [WHITE, BLACK].map(c => (info.names[c] === colorWord(c) ? '' : info.names[c])), elos: [info.elos[WHITE], info.elos[BLACK]] };
    for (const c of [WHITE, BLACK]) { $('clipName' + c).value = clip.who.names[c]; $('clipElo' + c).value = clip.who.elos[c]; }
  }

  function dropClip() {
    if (clip.done) { $('clipVideo').pause(); $('clipVideo').removeAttribute('src'); $('clipVideo').load(); URL.revokeObjectURL(clip.done.url); }
    clip.done = null;
  }

  function openClip(text) {
    $('modal').hidden = true;
    dropClip();
    const box = $('clipPgn'), own = box.value.trim() && box.value !== clip.auto;
    const fill = text || (own ? '' : currentPgn());
    if (fill || !own) box.value = clip.auto = fill;
    readClipPgn();
    // A game taken from the board is shown the way the board is turned.
    if (fill && !text) clip.side = flipped() ? BLACK : WHITE;
    clip.theme = styleBoard();
    $('clipBots').innerHTML = BOTS.filter(b => !b.custom && !b.rival).map(b => `<option value="${escapeHtml(b.name)}">`).join('');
    $('clipModal').hidden = false;
    renderClip();
  }
  function closeClip() {
    if ($('clipModal').hidden) return;
    if (clip.job) clip.job.abort();
    stopMusic();
    dropClip();
    $('clipModal').hidden = true;
  }

  async function createClip() {
    if (!clip.game || clip.job) return;
    stopMusic();
    const job = clip.job = new AbortController(), res = clip.game;
    const progress = v => { $('clipBar').value = v; };
    progress(0);
    renderClip();
    let failed = '';
    try {
      let analysis = null;
      if (clip.marks) {
        clipNote('Rating the moves…');
        analysis = await rateGame(res, job.signal, (v, n, total) => { progress(v * 0.4); clipNote(`Rating the moves… ${n} of ${total}`); });
      }
      const from = clip.marks ? 0.4 : 0;
      const game = clipGame(res, analysis), sc = await CosmicClip.scene(game, clipLook());
      let pcm = null;
      if (clip.music !== 'none' || clip.effects) {
        clipNote('Making the sound…');
        const pick = await musicPick(clip.music);
        pcm = await musicWork('soundtrack', [Object.assign({ pieces: clip.effects, tock }, sc.sound, pick)], job.signal);
      }
      clipNote('Making the video…');
      const out = await CosmicClip.make(sc, { canvas: $('clipCanvas'), pcm, signal: job.signal, onProgress: v => {
        progress(from + v * (1 - from));
        clipNote(`Making the video… ${Math.round(v * 100)}%`);
      } });
      if (job.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const name = `${game.title} chess clip`.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 80) + '.mp4';
      clip.done = { blob: out.blob, url: URL.createObjectURL(out.blob), name };
      const v = $('clipVideo');
      v.src = clip.done.url;
      clipNote(`Your clip is ready: ${mmss(sc.time.total)}, ${(out.blob.size / 1e6).toFixed(1)} MB.` +
        (pcm && !out.sound ? ' It has no sound, because this browser can\'t record it.' : ''));
    } catch (e) {
      if (e.name !== 'AbortError') failed = e.message || 'The video could not be made.';
    }
    clip.job = null;
    if ($('clipModal').hidden) { dropClip(); return; }
    renderClip();
    if (failed) clipNote(failed, true);
    else if (clip.done) $('clipVideo').play().catch(() => { /* waits for the play button */ });
  }

  async function saveClip() {
    const d = clip.done;
    if (!d) return;
    // On claude.ai the page has to ask its host to save a file; everywhere else a normal download works.
    const host = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
    if (host) {
      try { await host.save({ filename: d.name, data: d.blob }); } catch (e) { if (!e || e.code !== 'declined') clipNote(`The video wasn't saved. ${(e && e.message) || ''}`, true); }
      return;
    }
    const a = document.createElement('a');
    a.href = d.url; a.download = d.name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  const saveClipPrefs = () => store.set('clip', { look: clip.style, board: clip.board, music: clip.music === 'song' ? store.get('clip', {}).music || 'raya' : clip.music, speed: clip.speed, shape: clip.shape, marks: clip.marks, effects: clip.effects, ending: clip.ending, attacks: clip.attacks });
  document.querySelectorAll('[data-clip]').forEach(seg => seg.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = seg.dataset.clip, was = clip.style;
    clip[k] = k === 'side' ? +b.dataset.v : b.dataset.v;
    if (k === 'theme' && clip.style === 'montage') clip.board = clip.theme;
    if (k === 'style' && (was === 'montage') !== (clip.style === 'montage')) clip.theme = styleBoard();
    saveClipPrefs();
    renderClip();
  }));
  // Plays a song, or stops it if it was already playing (unless its start was just changed).
  const hearSong = (id, changed) => { if (clip.playing && clip.playing.id === id && !(changed && id === clip.music)) stopMusic(); else playMusic(id); };
  // These buttons read a half-typed start time themselves, so pressing them shouldn't first take the box's focus away.
  for (const id of ['tunes', 'songHear', 'songReset']) $(id).addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  $('tunes').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const typed = typedStart();
    if (b.dataset.play) { hearSong(b.dataset.play, typed); return; }
    clip.music = b.dataset.tune;
    if (clip.playing && clip.playing.id !== clip.music) stopMusic();
    saveClipPrefs();
    renderClip();
  });
  $('songBtn').onclick = () => $('songFile').click();
  $('songFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadSong(f); });
  $('songRange').addEventListener('input', e => { $('songAt').value = clock(+e.target.value); });
  $('songRange').addEventListener('change', e => { setStart(+e.target.value); playMusic(clip.music); });
  $('songAt').addEventListener('focus', e => e.target.select());
  $('songAt').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (typedStart()) playMusic(clip.music); } });
  $('songAt').addEventListener('change', () => { if (typedStart()) playMusic(clip.music); });
  $('songHear').onclick = () => { const typed = typedStart(); hearSong(clip.music, typed); };
  $('songReset').onclick = () => { setStart(songOf(clip.music).home); playMusic(clip.music); };
  $('clipMarks').addEventListener('change', e => { clip.marks = e.target.checked; saveClipPrefs(); renderClip(); });
  $('clipSound').addEventListener('change', e => { clip.effects = e.target.checked; saveClipPrefs(); });
  $('clipEnding').addEventListener('change', e => { clip.ending = e.target.checked; saveClipPrefs(); renderClip(); });
  $('clipAttacks').addEventListener('change', e => { clip.attacks = e.target.checked; saveClipPrefs(); renderClip(); });
  $('clipPgn').addEventListener('input', () => { readClipPgn(); renderClip(); });
  for (const c of [WHITE, BLACK]) {
    $('clipName' + c).addEventListener('input', e => {
      clip.who.names[c] = e.target.value;
      // Naming a bot fills in its rating.
      const bot = BOTS.filter(b => !b.custom && !b.rival && b.name === e.target.value.trim()).pop();
      if (bot) $('clipElo' + c).value = clip.who.elos[c] = String(bot.elo);
      previewClip();
    });
    $('clipElo' + c).addEventListener('input', e => { clip.who.elos[c] = e.target.value; previewClip(); });
  }
  $('clipBtn').onclick = () => openClip();
  $('pgnClipBtn').onclick = () => openClip($('pgnInput').value.trim());
  $('clipClose').onclick = closeClip;
  $('clipCancel').onclick = () => { if (clip.job) clip.job.abort(); };
  $('clipBack').onclick = () => { dropClip(); renderClip(); };
  $('clipGo').onclick = createClip;
  $('clipSave').onclick = saveClip;

  // Debug/testing handle.
  window.cosmicChess = { G, C, applyUci: u => { const m = G.pos.moveFromUci(u); if (m) applyMove(m); return !!m; } };

  {
    const saved = store.get('customFen', null);
    if (typeof saved === 'string' && !boardProblem(saved)) G.customFen = saved;
    G.startFen = boardFen();
    G.pos = C.position(G.startFen);
  }
  renderBotList();
  renderColorSeg();
  renderSoundBtn();
  // Open on the setup screen; the game starts when New game is pressed.
  menuColor();
  render();
})();
