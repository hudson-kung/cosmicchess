/* Cosmic Chess: the connection between two players in a party.
 *
 * Messages travel through free public MQTT relays, which need no account and work behind any router. Two relays are used
 * at once, so a party goes on when one of them is down. Everything is encrypted with a key made from the party's code,
 * so the relays never see names, moves or the code itself.
 *
 * CosmicNet.host(code, on) opens a party and CosmicNet.join(code, on) joins one. Both return { send(message), close() }.
 * Messages arrive once each and in order, also when the connection drops for a while. `on` holds what to call:
 *   ready()    the party can be joined (host)
 *   up()       the other player is here. The host gets another up() if someone takes over the seat of a player who is gone.
 *   down()     nothing has been heard from the other player for a while
 *   back()     they are back, and no message was lost
 *   message(m)
 *   left()     the other player closed the connection. Nothing else is called after it.
 *   fail(why)  it is over: 'offline', 'nobody', 'full' or 'gone'. Nothing else is called after it.
 */
'use strict';

const CosmicNet = (() => {
  const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without I, O, 0 and 1, which look alike
  const CODE_LENGTH = 6, MAX_PACKET = 200000;
  // In seconds: between signs of life, between tries to get a message through, when a player counts as gone quiet,
  // when a guest gives up on a host, and how long to look for a relay and for the party.
  const BEAT = 8, AGAIN = 3, QUIET = 25, GONE = 240, NO_RELAY = 15, NO_PARTY = 10;

  const randomText = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => LETTERS[x % LETTERS.length]).join('');
  const newCode = () => randomText(CODE_LENGTH);
  // A code as typed or pasted, tidied up. '' if it can't be one.
  const readCode = text => { const c = String(text).toUpperCase().replace(/[^A-Z0-9]/g, ''); return c.length === CODE_LENGTH && [...c].every(x => LETTERS.includes(x)) ? c : ''; };

  // Calls fn every second. A worker keeps time, because browsers slow down the timers of a page that isn't on screen.
  function everySecond(fn) {
    try {
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' })), w = new Worker(url);
      w.onmessage = fn;
      return () => { w.terminate(); URL.revokeObjectURL(url); };
    } catch {
      const t = setInterval(fn, 1000);
      return () => clearInterval(t);
    }
  }

  // ---- Just enough of MQTT 3.1.1 to listen to one topic and send to another. Comes back by itself when it drops. ----
  const utf8 = new TextEncoder();
  const text = s => { const b = utf8.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  function packet(type, head, body = []) {
    const size = [];
    let n = head.length + body.length;
    do { const d = n % 128; n = Math.floor(n / 128); size.push(n ? d | 128 : d); } while (n);
    const out = new Uint8Array(1 + size.length + head.length + body.length);
    out.set([type, ...size, ...head]);
    out.set(body, 1 + size.length + head.length);
    return out;
  }
  function relay(url, topic, { open, data }) {
    let ws = null, up = false, closed = false, tries = 0, timer = 0, age = 0;
    const connect = () => {
      let got = new Uint8Array(0);
      const mine = ws = new WebSocket(url, 'mqtt');
      age = 0;
      mine.binaryType = 'arraybuffer';
      mine.onopen = () => mine.send(packet(0x10, [...text('MQTT'), 4, 2, 0, 60, ...text('cc' + randomText(16))]));
      mine.onmessage = e => {
        if (closed || mine !== ws || !(e.data instanceof ArrayBuffer)) return;
        const add = new Uint8Array(e.data), all = new Uint8Array(got.length + add.length);
        all.set(got); all.set(add, got.length);
        let at = 0;
        for (;;) { // one message can hold several packets, or a part of one
          let size = 0, k = at + 1, shift = 1;
          while (k < all.length && k < at + 5) { size += (all[k] & 127) * shift; shift *= 128; if (!(all[k++] & 128)) { shift = 0; break; } }
          if (shift && k >= at + 5 || size > MAX_PACKET) { mine.close(); return; }
          if (shift || all.length < k + size) break;
          const type = all[at] >> 4, body = all.subarray(k, k + size);
          if (type === 2) { if (body[1]) mine.close(); else mine.send(packet(0x82, [0, 1, ...text(topic), 0])); }
          else if (type === 9) { up = true; tries = 0; open(); }
          else if (type === 3) data(body.slice(2 + (body[0] << 8) + body[1]));
          at = k + size;
          if (closed) return;
        }
        got = all.slice(at);
      };
      mine.onclose = () => {
        if (closed || mine !== ws) return;
        up = false;
        timer = setTimeout(connect, Math.min(1000 * 2 ** tries++, 15000));
      };
    };
    connect();
    return {
      isUp: () => up,
      publish(to, bytes) { if (up && ws.readyState === 1) ws.send(packet(0x30, text(to), bytes)); },
      tick() { // each second: stay connected, and give up on a connection that never gets going
        age++;
        if (up && age % 30 === 0 && ws.readyState === 1) ws.send(new Uint8Array([0xC0, 0]));
        if (!up && age === 12 && ws.readyState < 2) ws.close();
      },
      close() { closed = true; clearTimeout(timer); const w = ws; setTimeout(() => w.close(), 300); }, // the goodbye goes out first
    };
  }

  // The topic a party uses and the key it encrypts with, both from its code.
  async function secrets(code) {
    const base = await crypto.subtle.importKey('raw', utf8.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8.encode('cosmic chess party'), iterations: 300000 }, base, 512));
    const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { key, topic: 'cosmicchess/' + Array.from(bits.slice(32, 48), b => b.toString(16).padStart(2, '0')).join('') };
  }

  // ---- A party ----
  // Packets, before encryption: { f: from, to, s: the session's id } and one of
  //   join: 1       a guest asking for the seat, until the host answers
  //   full: 1       the host's no
  //   bye: 1        the last one
  //   a, b          a is the number of the last message received, b holds [number, message] for all that weren't confirmed yet.
  function party(code, isHost, on) {
    const me = randomText(16);
    let key = null, topic = '', closed = false, relays = [], ready = false, age = 0, relayAge = 0;
    let link = null; // { peer, s, up, quiet, idle, sent, got, out: [[number, message]], bye: a goodbye, encrypted ahead of time }
    const queue = []; // decrypting takes a moment: packets wait their turn, so they stay in order
    let busy = false;

    const seal = async p => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8.encode(JSON.stringify(p))));
      const out = new Uint8Array(12 + data.length);
      out.set(iv); out.set(data, 12);
      return out;
    };
    const shout = bytes => { for (const r of relays) r.publish(topic + (isHost ? '/g' : '/h'), bytes); };
    const post = async p => { const bytes = await seal(p); if (!closed) shout(bytes); };
    const talk = () => { if (link) { link.beat = 0; post({ f: me, to: link.peer, s: link.s, a: link.got, b: link.out }); } };

    const start = (peer, s) => {
      const mine = link = { peer, s, up: false, quiet: false, idle: 0, beat: 0, sent: 0, got: 0, out: [], bye: null };
      seal({ f: me, to: peer, s, bye: 1 }).then(b => { mine.bye = b; });
    };
    const stop = then => { if (closed) return; shut(); then(); };

    function take(p) {
      if (isHost && p.join) {
        if (link && link.peer === p.f && link.s === p.s) { talk(); return; }
        if (link && !link.quiet) { post({ f: me, to: p.f, s: p.s, full: 1 }); return; }
        start(p.f, p.s);
        link.up = true;
        talk();
        on.up();
        return;
      }
      if (!link || p.to !== me || p.s !== link.s || (link.up && p.f !== link.peer)) return;
      if (p.full) { if (!link.up) stop(() => on.fail('full')); return; }
      if (p.bye) { stop(() => on.left()); return; }
      if (!Array.isArray(p.b) || !Number.isInteger(p.a)) return;
      const mine = link;
      mine.idle = 0;
      if (!mine.up) { mine.up = true; mine.peer = p.f; seal({ f: me, to: p.f, s: mine.s, bye: 1 }).then(b => { mine.bye = b; }); on.up(); }
      if (closed || mine !== link) return;
      if (mine.quiet) { mine.quiet = false; on.back(); }
      mine.out = mine.out.filter(([n]) => n > p.a);
      let news = false;
      for (const e of p.b) {
        if (closed || mine !== link) return;
        if (!Array.isArray(e)) continue;
        news = true;
        if (e[0] !== mine.got + 1) continue;
        mine.got++;
        if (e[1] && typeof e[1] === 'object') on.message(e[1]);
      }
      if (news && !closed && mine === link) talk(); // confirms them, also when they came for a second time
    }
    async function work() {
      if (busy) return;
      busy = true;
      while (queue.length && !closed) {
        const bytes = queue.shift();
        let p = null;
        try { p = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12)))); } catch { /* not ours */ }
        if (!closed && p && typeof p.f === 'string' && typeof p.s === 'string' && p.f.length < 40 && p.s.length < 40) {
          try { take(p); } catch (e) { console.error(e); }
        }
      }
      busy = false;
    }

    const quit = everySecond(() => {
      if (closed) return;
      for (const r of relays) r.tick();
      const online = relays.some(r => r.isUp());
      if (!ready && ++relayAge > NO_RELAY) { stop(() => on.fail('offline')); return; }
      if (!link) return;
      if (!link.up) { // a guest looking for the party
        if (online && age++ % 2 === 0) post({ f: me, to: '', s: link.s, join: 1 });
        if (age > NO_PARTY) stop(() => on.fail('nobody'));
        return;
      }
      link.idle++; link.beat++;
      if (link.beat >= (link.out.length ? AGAIN : BEAT)) talk();
      if (!link.quiet && link.idle >= QUIET) { link.quiet = true; on.down(); }
      else if (!isHost && link.idle >= GONE) stop(() => on.fail('gone'));
    });
    secrets(code).then(s => {
      if (closed) return;
      ({ key, topic } = s);
      if (!isHost) start('', randomText(16));
      relays = RELAYS.map(url => relay(url, topic + (isHost ? '/h' : '/g'), {
        open() {
          const first = !ready;
          ready = true;
          if (isHost && first) on.ready();
          else if (link && !link.up) post({ f: me, to: '', s: link.s, join: 1 });
          else talk();
        },
        data(bytes) { if (bytes.length > 28 && queue.length < 200) { queue.push(bytes); work(); } },
      }));
    }).catch(() => stop(() => on.fail('offline')));

    function shut() {
      if (closed) return;
      closed = true;
      quit();
      for (const r of relays) r.close();
    }
    return {
      send(m) { if (closed || !link || !link.up) return; link.out.push([++link.sent, m]); talk(); },
      close() { if (!closed && link && link.up && link.bye) shout(link.bye); shut(); },
    };
  }

  return { host: (code, on) => party(code, true, on), join: (code, on) => party(code, false, on), newCode, readCode, CODE_LENGTH };
})();
