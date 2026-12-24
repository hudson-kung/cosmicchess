/* Cosmic Chess music: original phonk-style beats made in code, and the sound mix for clips.
   Everything is plain arithmetic on sample arrays, so there are no sound files and no licences to worry about. */
function CosmicMusicModule() {
  'use strict';
  const RATE = 48000, TAU = Math.PI * 2;

  // Patterns are in 16th notes, 16 to a bar. Melodies and bass are in semitones above the track's root note.
  const steps = s => s.trim().split(/[\s|]+/).map(x => (x === '.' ? null : +x));
  const TRACKS = [
    { id: 'midnight', name: 'Midnight Drift', note: 'Drift phonk', bpm: 130, root: 37, drive: 3.2, wet: 0.22, pad: 0.35,
      kick: [0, 4, 8, 12], clap: [4, 12], hat: [2, 6, 10, 14], open: true, bass: [2, 6, 10, 14], bassLen: 1.7, chords: [0, 0, -4, -2],
      a: '0 . 0 . 3 . 0 . -2 . 0 . 5 . 3 . | 0 . 0 . 3 . 0 . 7 . 6 . 5 . 3 .',
      b: '12 . 12 . 10 . 7 . 8 . 7 . 5 . 3 . | 0 . 3 . 5 . 3 . 1 . 0 . -2 . -4 .' },
    { id: 'cowbell', name: 'Cowbell Checkmate', note: 'Aggressive', bpm: 150, root: 34, drive: 5, wet: 0.14, pad: 0,
      kick: [0, 4, 8, 12], clap: [4, 12], hat: [0, 2, 3, 6, 8, 10, 11, 14], open: true, bass: [0, 3, 6, 10, 14], bassLen: 1.6, chords: [0, 0, 1, -2],
      a: '0 0 . 0 . 3 . 0 . 0 . 1 . 0 -2 . | 0 0 . 0 . 3 . 6 . 5 . 3 . 1 0 .',
      b: '12 12 . 12 . 10 . 12 . 8 . 7 . 5 3 . | 0 0 . 0 . 1 . 3 . 5 . 6 . 7 8 .' },
    { id: 'knight', name: 'Dark Knight', note: 'Memphis, heavy 808', bpm: 140, root: 33, drive: 2.6, wet: 0.3, pad: 0.55,
      kick: [0, 3, 10], clap: [8], hat: [0, 2, 4, 6, 8, 10, 12, 13, 14, 15], open: false, bass: [0, 3, 10], bassLen: 5, chords: [0, 0, 3, -2],
      a: '0 . . 3 . . 2 . 0 . . . -4 . . . | 0 . . 3 . . 7 . 5 . 3 . 2 . . .',
      b: '12 . . 10 . . 8 . 7 . . . 3 . . . | 5 . . 3 . . 2 . 0 . -1 . 0 . . .' },
    { id: 'gambito', name: 'Gambito', note: 'Brazilian funk', bpm: 132, root: 36, drive: 5.5, wet: 0.12, pad: 0,
      kick: [0, 3, 8, 11], clap: [4, 7, 12, 14], hat: [2, 6, 10, 14], open: false, bass: [0, 3, 6, 8, 11], bassLen: 1.8, chords: [0, 0, 0, 1],
      a: '0 . . 0 . . 1 . 0 . . 0 . . -2 . | 0 . . 0 . . 3 . 1 . . 0 . . 1 .',
      b: '7 . . 7 . . 8 . 7 . . 5 . . 3 . | 1 . . 1 . . 3 . 1 . . 0 . -1 0 .' },
    { id: 'blitz', name: 'Tokyo Blitz', note: 'Fast house phonk', bpm: 160, root: 38, drive: 3.6, wet: 0.2, pad: 0.3,
      kick: [0, 4, 8, 12], clap: [4, 12], hat: [2, 6, 10, 14], open: true, bass: [2, 3, 6, 7, 10, 11, 14, 15], bassLen: 0.9, chords: [0, -4, 3, -2],
      a: '0 . 7 . 12 . 7 . 10 . 7 . 8 . 7 . | 0 . 7 . 12 . 7 . 15 . 14 . 12 . 10 .',
      b: '12 12 . 10 . 7 . 8 . 8 . 7 . 5 . 3 | 12 12 . 14 . 15 . 14 . 12 . 10 . 8 . 7' },
    { id: 'endgame', name: 'Endgame', note: 'Slowed + reverb', bpm: 110, root: 32, drive: 2.4, wet: 0.5, pad: 0.75,
      kick: [0, 6, 8, 14], clap: [4, 12], hat: [2, 6, 10, 14], open: true, bass: [0, 6, 10], bassLen: 3.4, chords: [0, -4, 3, -2],
      a: '0 . . . 3 . . . 7 . . . 5 . 3 . | 0 . . . 3 . . . 8 . . . 7 . 5 .',
      b: '12 . . . 10 . . . 8 . . . 7 . 5 . | 3 . . . 5 . . . 2 . . . 0 . . .' },
  ].map(t => Object.assign(t, { a: steps(t.a), b: steps(t.b) }));

  const hz = midi => 440 * Math.pow(2, (midi - 69) / 12);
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

  // ---------------- Instruments ----------------
  // Two square waves a wonky fifth apart: the drum-machine cowbell. Built from sine partials so high notes stay clean.
  function cowbell(midi, drive) {
    const f = hz(midi), out = new Float32Array(Math.round(0.42 * RATE));
    for (const [fr, g] of [[f, 1], [f * 1.482, 0.8]]) {
      for (let h = 1; h * fr < 14000 && h < 16; h += 2) {
        const w = (TAU * h * fr) / RATE;
        for (let i = 0; i < out.length; i++) out[i] += (g / h) * Math.sin(w * i);
      }
    }
    filter(out, 'band', f * 1.9, 0.6);
    level(out, 1);
    for (let i = 0; i < out.length; i++) {
      const t = i / RATE;
      out[i] = Math.tanh(out[i] * drive) * (0.55 * Math.exp(-t / 0.03) + 0.45 * Math.exp(-t / 0.11)) * Math.min(1, t / 0.0008);
    }
    return level(out, 0.62);
  }
  function bass808(midi, sec, drive) {
    const f = hz(midi);
    let ph = 0;
    return level(filter(make(sec, t => {
      ph += (TAU * f * (1 + 1.6 * Math.exp(-t / 0.018))) / RATE;
      const env = Math.min(1, t / 0.002) * Math.exp(-t / (sec * 0.75)) * Math.min(1, (sec - t) / 0.02);
      return Math.tanh((Math.sin(ph) + 0.25 * Math.sin(2 * ph + 0.4)) * drive * (0.35 + 0.65 * env)) * env;
    }), 'low', 2600), 0.72);
  }
  function kit() {
    const n = noise(4242);
    let ph = 0;
    const kick = level(make(0.36, t => {
      ph += (TAU * (47 + 210 * Math.exp(-t / 0.022))) / RATE;
      return Math.tanh(Math.sin(ph) * 3.2) * Math.exp(-t / 0.13) * Math.min(1, (0.36 - t) / 0.02) + (t < 0.003 ? n() * 0.5 : 0);
    }), 0.98);
    const clap = level(filter(make(0.3, t => {
      const burst = [0, 0.011, 0.023].reduce((a, s) => a + (t >= s ? Math.exp(-(t - s) / 0.006) : 0), 0);
      return n() * (burst * 0.8 + (t > 0.023 ? Math.exp(-(t - 0.023) / 0.07) : 0));
    }), 'band', 1700, 0.8), 0.66);
    const hat = level(filter(make(0.07, t => n() * Math.exp(-t / 0.014)), 'high', 8200), 0.32);
    const open = level(filter(make(0.24, t => n() * Math.exp(-t / 0.075)), 'high', 7200), 0.34);
    const crash = level(filter(make(1.7, t => n() * Math.exp(-t / 0.5)), 'high', 4200), 0.34);
    ph = 0;
    const boom = level(make(1.5, t => {
      ph += (TAU * (30 + 75 * Math.exp(-t / 0.09))) / RATE;
      return Math.tanh(Math.sin(ph) * 2.6) * Math.exp(-t / 0.42) * Math.min(1, (1.5 - t) / 0.05);
    }), 0.95);
    return { kick, clap, hat, open, crash, boom };
  }
  function riser(sec) {
    const n = noise(99);
    let lp = 0, bp = 0;
    return level(make(sec, t => {
      const p = t / sec, f = 2 * Math.sin((Math.PI * (300 + 7000 * p * p)) / RATE);
      lp += f * bp; const hp = n() - lp - 0.5 * bp; bp += f * hp;
      return bp * p * p;
    }), 0.4);
  }

  function add(dst, src, at, gain) {
    let i = Math.round(at * RATE), j = 0;
    if (i < 0) { j = -i; i = 0; }
    for (const end = Math.min(src.length - j, dst.length - i), i0 = i, j0 = j, n = Math.max(0, end); i < i0 + n; i++) dst[i] += src[j0 + i - i0] * gain;
  }

  // Dense echo that turns the dry melody into a room. `spread` keeps left and right different.
  function reverb(src, spread) {
    const out = new Float32Array(src.length);
    for (const [ms, fb] of [[29.7, 0.8], [37.1, 0.78], [41.1, 0.76], [43.7, 0.74]]) {
      const n = Math.round(((ms + spread) / 1000) * RATE), buf = new Float32Array(n);
      let p = 0, damp = 0;
      for (let i = 0; i < src.length; i++) {
        const y = buf[p];
        damp += 0.45 * (y - damp);
        buf[p] = src[i] + damp * fb;
        out[i] += y * 0.25;
        if (++p === n) p = 0;
      }
    }
    for (const ms of [5, 1.7]) {
      const n = Math.round(((ms + spread * 0.1) / 1000) * RATE), buf = new Float32Array(n);
      let p = 0;
      for (let i = 0; i < out.length; i++) {
        const y = buf[p], x = out[i] + y * 0.7;
        buf[p] = x; out[i] = y - 0.7 * x;
        if (++p === n) p = 0;
      }
    }
    return out;
  }

  // ---------------- Playing a track ----------------
  // `seconds` of music with the beat dropping at `drop`. Returns [left, right].
  function render(track, seconds, drop) {
    const len = Math.ceil(seconds * RATE), beat = 60 / track.bpm, six = beat / 4, bar = beat * 4;
    const drums = new Float32Array(len), low = new Float32Array(len), bell = new Float32Array(len), pad = new Float32Array(len);
    const K = kit(), cache = new Map(), kicks = [];
    const memo = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };
    const bells = track.root + 36;
    const bars = Math.ceil((seconds - drop) / bar);
    for (let b = -Math.ceil(drop / bar); b < bars; b++) {
      const t0 = drop + b * bar, phrase = Math.floor(b / 4), intro = b < 0;
      const tune = !intro && phrase % 2 === 1 ? track.b : track.a, chord = track.chords[((b % 4) + 4) % 4];
      const fill = !intro && b % 4 === 3;
      for (let s = 0; s < 16; s++) {
        const t = t0 + s * six;
        if (t >= seconds) break;
        const semi = tune[((((b % 2) + 2) % 2) * 16 + s) % tune.length];
        if (semi != null) {
          const up = !intro && phrase % 4 === 2 ? 12 : 0;
          add(bell, memo('c' + (semi + up), () => cowbell(bells + semi + up, track.drive)), t, intro ? 0.45 : up ? 0.75 : 0.9);
        }
        if (intro) continue;
        const rolling = fill && s >= 12;
        if (track.kick.includes(s) && !rolling) { add(drums, K.kick, t, 0.9); kicks.push(Math.round(t * RATE)); }
        if (track.clap.includes(s) || rolling) add(drums, K.clap, t, rolling ? 0.45 + (s - 12) * 0.14 : 0.85);
        if (track.hat.includes(s)) add(drums, track.open && s % 4 === 2 ? K.open : K.hat, t, 0.9);
        else if (track.open) add(drums, K.hat, t, 0.4);
        if (track.bass.includes(s)) {
          const sec = track.bassLen * six;
          add(low, memo('b' + chord, () => bass808(track.root + chord, sec, track.drive)), t, 0.85);
        }
      }
      if (!intro && b % 8 === 0) add(drums, K.crash, t0, 0.8);
      if (track.pad) {
        const chordBuf = memo('p' + chord, () => {
          const o = new Float32Array(Math.round(bar * RATE));
          for (const n of [0, 7, 12, 15]) {
            for (const d of [-0.07, 0.06]) {
              const inc = hz(track.root + 24 + chord + n + d) / RATE;
              let ph = (n * 0.13 + d + 1) % 1;
              for (let i = 0; i < o.length; i++) { o[i] += ph * 2 - 1; ph += inc; if (ph >= 1) ph -= 1; }
            }
          }
          filter(filter(o, 'low', 650), 'high', 140);
          level(o, 0.4);
          const edge = 0.03 * RATE;
          for (let i = 0; i < o.length; i++) o[i] *= Math.min(1, i / edge, (o.length - i) / edge);
          return o;
        });
        add(pad, chordBuf, t0, track.pad * (intro ? 1.3 : 1));
      }
    }
    add(drums, riser(Math.min(drop, bar)), drop - Math.min(drop, bar), 0.8);
    if (drop < seconds) add(drums, K.boom, drop, 0.7);
    // The melody comes in muffled and opens up on the drop.
    const cut = Math.min(len, Math.round(drop * RATE));
    bell.set(filter(bell.slice(0, cut), 'low', 1500));

    // Everything but the drums dips on each kick, which gives the pumping feel.
    let next = 0, since = 1e9;
    const melody = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      if (i === kicks[next]) { since = 0; next++; } else since++;
      const duck = 1 - 0.72 * Math.exp(-since / (0.085 * RATE));
      low[i] *= 1 - 0.9 * Math.exp(-since / (0.05 * RATE));
      melody[i] = (bell[i] * 0.74 + pad[i]) * duck;
    }
    const wetL = reverb(melody, 0), wetR = reverb(melody, 1.3);
    const L = new Float32Array(len), R = new Float32Array(len), wet = track.wet * 1.5;
    for (let i = 0; i < len; i++) {
      const mid = drums[i] * 0.85 + low[i] * 0.72 + melody[i];
      L[i] = Math.tanh((mid + wetL[i] * wet) * 1.05) * 0.82;
      R[i] = Math.tanh((mid + wetR[i] * wet) * 1.05) * 0.82;
    }
    return [L, R];
  }

  // ---------------- Your own song ----------------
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
    const len = Math.ceil(seconds * RATE), total = song.L.length, gain = Math.min(3, 0.2 / song.rms);
    const start = Math.round((on - drop) * RATE), fade = 0.25 * RATE;
    return [song.L, song.R].map(src => {
      const o = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const j = start + i;
        if (j >= 0) o[i] = src[j % total] * gain * Math.min(1, i / fade); // a short song starts again
      }
      return o;
    });
  }

  // ---------------- The clip's sound ----------------
  // music: [L, R] or null. lands/kinds: when each piece lands and what it does. hits: big moments [{ t, big }].
  // hush: [from, to], a moment of silence before the last move. Returns [L, R].
  function mix({ seconds, music, lands, kinds, pieces, hits = [], hush }) {
    const len = Math.ceil(seconds * RATE), L = new Float32Array(len), R = new Float32Array(len);
    if (music) {
      const fadeAt = (seconds - 1.6) * RATE, ramp = 0.03 * RATE;
      const [h0, h1] = hush ? hush.map(t => t * RATE) : [Infinity, Infinity];
      for (let i = 0; i < len; i++) {
        let g = i > fadeAt ? Math.max(0, 1 - (i - fadeAt) / (1.55 * RATE)) : 1;
        if (i > h0 && i < h1) g *= Math.max(0, 1 - (i - h0) / ramp);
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
    if (hits.length) {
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

  // The whole sound of a clip. job: { seconds, drop, track (id) or song + from, …what mix() needs }.
  function soundtrack(job) {
    const track = TRACKS.find(t => t.id === job.track);
    const music = job.song ? cutSong(job.song, job.seconds, job.drop, job.from) : track ? render(track, job.seconds, job.drop) : null;
    return mix(Object.assign({}, job, { music }));
  }

  return { RATE, TRACKS, render, study, cutSong, mix, soundtrack };
}
const CosmicMusic = CosmicMusicModule();
