/* Cosmic Chess music: the song list, finding the beat in a song, and the sound mix for clips. */
function CosmicMusicModule() {
  'use strict';
  const RATE = 48000, TAU = Math.PI * 2;

  // Songs that come with the app, stored in songs/<id>.js. `first` is the time of the first beat, and `from` is the beat
  // the first move of a clip lands on, a drop. `seconds` leaves out the fade or silence at the end.
  // `loop` is how many beats to go back when a clip outlasts the song, for songs with a long quiet intro.
  const TRACKS = [
    { id: 'raya', name: 'Montagem Raya', note: 'Brazilian phonk', bpm: 110, first: 0, from: 9.27, seconds: 96.55, rms: 0.5 },
    { id: 'rugada', name: 'Montagem Rugada', note: 'Brazilian phonk', bpm: 130, first: 0.17, from: 8.01, seconds: 89.25, rms: 0.333 },
    { id: 'lenta', name: 'Montagem Camera Lenta', note: 'Brazilian phonk', bpm: 130, first: 0.12, from: 81.8, seconds: 162.58, loop: 288, rms: 0.29 },
    { id: 'delirio', name: 'Montagem Delirio', note: 'Super slowed', bpm: 91, first: 0.26, from: 22, seconds: 116.97, loop: 144, rms: 0.49 },
    { id: 'lua', name: 'Lua Na Praca', note: 'Brazilian phonk', bpm: 132, first: 0.012, from: 15, seconds: 80.467, loop: 144, rms: 0.114 },
    { id: 'smezir', name: 'Smezir 2', note: 'Super slowed', bpm: 91.954, first: 0.145, from: 21, seconds: 261.2, loop: 352, rms: 0.452 },
    { id: 'xonada', name: 'Montagem Xonada', note: 'Brazilian phonk', bpm: 130, first: 0.451, from: 16, seconds: 60.44, loop: 96, rms: 0.474 },
  ];

  const noise = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  const make = (sec, fn) => { const o = new Float32Array(Math.round(sec * RATE)); for (let i = 0; i < o.length; i++) o[i] = fn(i / RATE, i); return o; };
  // Standard two-pole filter, run over a buffer in place.
  function filter(buf, type, freq, q = 0.7) {
    const w = (TAU * Math.min(freq, RATE * 0.45)) / RATE, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
    const [b0, b1, b2] = type === 'low' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : type === 'high' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [al, 0, -al];
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i], y = (b0 * x + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - al) * y2) / a0;
      x2 = x1; x1 = x; y2 = y1; y1 = y; buf[i] = y;
    }
    return buf;
  }
  function level(buf, peak) {
    let m = 0;
    for (const v of buf) m = Math.max(m, Math.abs(v));
    if (m) for (let i = 0; i < buf.length; i++) buf[i] *= peak / m;
    return buf;
  }

  // ---------------- Sound effects ----------------
  // The crash and deep boom under a big moment.
  function kit() {
    const n = noise(4242);
    let ph = 0;
    const crash = level(filter(make(1.7, t => n() * Math.exp(-t / 0.5)), 'high', 4200), 0.34);
    ph = 0;
    const boom = level(make(1.5, t => {
      ph += (TAU * (30 + 75 * Math.exp(-t / 0.09))) / RATE;
      return Math.tanh(Math.sin(ph) * 2.6) * Math.exp(-t / 0.42) * Math.min(1, (1.5 - t) / 0.05);
    }), 0.95);
    return { crash, boom };
  }
  function add(dst, src, at, gain) {
    let i = Math.round(at * RATE), j = 0;
    if (i < 0) { j = -i; i = 0; }
    for (const end = Math.min(src.length - j, dst.length - i), i0 = i, j0 = j, n = Math.max(0, end); i < i0 + n; i++) dst[i] += src[j0 + i - i0] * gain;
  }

  // ---------------- Songs ----------------
  // Finds the tempo, where the beats fall, and the loudest stretch (usually the drop).
  function study(L, R) {
    const hop = 480, fps = RATE / hop, n = Math.floor(L.length / hop), flux = new Float32Array(n), loud = new Float32Array(n);
    let lp = 0, p1 = 0, p2 = 0;
    for (let k = 0; k < n; k++) {
      let e1 = 0, e2 = 0;
      for (let i = k * hop; i < (k + 1) * hop; i++) {
        const x = (L[i] + R[i]) / 2;
        lp += 0.02 * (x - lp);
        e1 += lp * lp; e2 += x * x;
      }
      loud[k] = e2 / hop;
      const a = Math.log(1e-6 + e1 / hop), b = Math.log(1e-6 + e2 / hop);
      flux[k] = k ? Math.max(0, a - p1) + 0.6 * Math.max(0, b - p2) : 0;
      p1 = a; p2 = b;
    }
    const mean = flux.reduce((a, v) => a + v, 0) / (n || 1);
    for (let k = 0; k < n; k++) flux[k] -= mean;
    const comb = (bpm, phase, upTo) => {
      const per = (60 / bpm) * fps;
      let s = 0, c = 0;
      for (let x = phase * per; x < upTo - 1; x += per) { const i = x | 0, f = x - i; s += flux[i] * (1 - f) + flux[i + 1] * f; c++; }
      return c ? s / Math.sqrt(c) : 0;
    };
    let best = { s: -Infinity, bpm: 130, phase: 0 };
    const search = (from, to, by, phases, upTo) => {
      for (let bpm = from; bpm <= to; bpm += by) {
        for (let p = 0; p < phases; p++) {
          const s = comb(bpm, p / phases, upTo) * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 130) / 0.7, 2));
          if (s > best.s) best = { s, bpm, phase: p / phases };
        }
      }
    };
    const short = Math.min(n, Math.round(20 * fps));
    search(75, 180, 0.5, 24, short);
    const rough = best.bpm;
    best.s = -Infinity;
    search(rough - 0.6, rough + 0.6, 0.05, 48, Math.min(n, Math.round(75 * fps)));
    const rough2 = best.bpm;
    best.s = -Infinity;
    search(rough2 - 0.06, rough2 + 0.06, 0.01, 64, n);
    // The loudest 15 seconds
    const win = Math.min(n, Math.round(15 * fps));
    let sum = 0, top = -1, at = 0;
    for (let k = 0; k < n; k++) {
      sum += loud[k];
      if (k >= win) sum -= loud[k - win];
      if (k >= win - 1 && sum > top * 1.02) { top = sum; at = k - win + 1; }
    }
    return { bpm: Math.round(best.bpm * 100) / 100, first: (best.phase * 60) / best.bpm, peak: at / fps, rms: Math.sqrt(Math.max(1e-9, top / win)) };
  }

  // Cuts `seconds` out of a song so that one of its beats, the first at or after `from`, falls exactly on `drop`.
  function cutSong(song, seconds, drop, from) {
    const beat = 60 / song.bpm, on = song.first + Math.ceil((from - song.first) / beat - 1e-6) * beat;
    const len = Math.ceil(seconds * RATE), total = song.L.length, gain = Math.min(3, 0.29 / song.rms);
    const start = Math.round((on - drop) * RATE), fade = 0.25 * RATE;
    // A clip longer than the song goes back a whole number of bars, so the beat carries on.
    const beats = Math.floor(total / RATE / beat), loop = Math.round((song.loop || (beats >= 4 ? beats - (beats % 4) : beats || 1)) * beat * RATE), edge = 0.004 * RATE;
    return [song.L, song.R].map(src => {
      const o = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const j = start + i, over = j - total;
        if (j < 0) continue;
        const k = over < 0 ? j : Math.min(total - 1, Math.max(0, total - loop) + (over % loop));
        const seam = over < 0 ? -over : Math.min(over % loop, loop - (over % loop)); // no click where it goes back
        o[i] = src[k] * gain * Math.min(1, i / fade, seam / edge);
      }
      return o;
    });
  }

  // ---------------- The clip's sound ----------------
  // pieces: whether pieces and big moments make a sound of their own. music: [L, R] or null. lands/kinds: when each piece lands and what it does. hits: big moments [{ t, big }].
  // Returns [L, R].
  function mix({ seconds, music, lands, kinds, pieces, hits = [] }) {
    const len = Math.ceil(seconds * RATE), L = new Float32Array(len), R = new Float32Array(len);
    if (music) {
      const fadeAt = (seconds - 1.6) * RATE;
      for (let i = 0; i < len; i++) {
        const g = i > fadeAt ? Math.max(0, 1 - (i - fadeAt) / (1.55 * RATE)) : 1;
        L[i] = (music[0][i] || 0) * g; R[i] = (music[1][i] || 0) * g;
      }
    }
    const fx = new Float32Array(len);
    if (pieces) {
      const tone = kind => {
        const f = { move: 340, cap: 210, check: 560, end: 260 }[kind], sec = kind === 'end' ? 0.5 : 0.13;
        return make(sec, t => (t < 0.006 ? 0.0001 * Math.pow(5000, t / 0.006) : 0.5 * Math.pow(0.0002, (t - 0.006) / (sec - 0.006))) *
          (2 / Math.PI) * Math.asin(Math.sin(TAU * f * t)));
      };
      const tones = Object.fromEntries(['move', 'cap', 'check', 'end'].map(k => [k, tone(k)]));
      lands.forEach((t, i) => add(fx, tones[kinds[i]], t - 0.02, music ? 0.75 : 1));
    }
    if (pieces && hits.length) {
      const K = kit();
      for (const h of hits) { add(fx, K.boom, h.t, h.big ? 0.85 : 0.5); add(fx, K.crash, h.t, h.big ? 0.8 : 0.4); }
    }
    for (let i = 0; i < len; i++) {
      for (const ch of [L, R]) { // leave quiet parts alone, round off anything too loud
        const x = ch[i] + fx[i], a = Math.abs(x);
        ch[i] = a < 0.7 ? x : Math.sign(x) * (0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27));
      }
    }
    return [L, R];
  }

  // The whole sound of a clip. job: { seconds, drop, song and from (or no song), …what mix() needs }.
  function soundtrack(job) {
    const music = job.song ? cutSong(job.song, job.seconds, job.drop, job.from) : null;
    return mix(Object.assign({}, job, { music }));
  }

  return { RATE, TRACKS, study, cutSong, mix, soundtrack };
}
const CosmicMusic = CosmicMusicModule();
