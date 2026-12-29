/* sound: recorded battle sound for the beach bunker. Drop-in for the `sound` object of base.html, plus 3D.
   const snd = await create(ctx, { ac?, listen=true })   No gesture needed: files load and decode early; audio starts at the first tap, or at start().
   Old calls, same arguments: start() shot() boom(k,{pos,wet}?) ting() whistle() thud() drone(v,f) hiss(f,len,vol) tone(type,from,to,len,vol,at) nut() jump() land() step() screech() hit()
     hiss()/tone() stay synthetic for menus and story, but the battle ones are recognised by their numbers and play recordings (table HISS).
     sound.ac, sound.out, sound.noise exist, so makeBand(ac, loud) and loud.connect(out) keep working: use snd.ac / snd.out.
   New:
     play(name, {pos:Vector3|[x,y,z], gain=1, rate=1, delay=0, id})  one-shots: shot boom boom_far boom_water rifle mg_far crack ric debris splash wave rocket whistle ting step hit cloth door bolt collapse ring sarge1..3 (no voice: door, cloth)
         wind sea battle = beds, on until scene('off').   heli plane boat breath = running loops: call every frame with pos and an id per vehicle; it fades out 0.4 s after the last call.
     scene('beach'|'forest'|'off')   beds: beach = sea, wind, distant battle, score; forest = wind only (default)
     setIntensity(0..1)  score and battle rise as the beach is overrun      setBunker(0..1)  1 = inside (concrete echo, sea and sky dulled), 0 = open beach
     load('beach') -> Promise: decode the battle sounds before they are needed (call it when the beach starts loading). scene('beach') does it too, but the first second may be silent.
     Leaving the beach (scene('forest'|'off')) fades the beds and frees every battle sound 3 s later.   dispose() stops all, frees all, closes the audio context.   memory() -> decoded MB now
     setVolume(0..1)  setMusic(0..1)
     update(dt, s)   s.cam and s.mode ('gun'|'sarge' = inside, 'flee' = outside); without s it uses ctx.camera and changes nothing else. */
const F = { shot: 6, boom: 4, far: 3, rifle: 3, crack: 3, ric: 4, debris: 3, brass: 5, step: 6, cloth: 4, splash: 2, wave: 2, mg_far: 2 };
const ONE = ['mg_start', 'mg_tail', 'boom_water', 'rocket', 'collapse', 'door', 'bolt', 'ring', 'dive'], BED = ['sea', 'wind', 'battle', 'score_low', 'score_high'], RUN = ['heli', 'plane', 'boat', 'breath'];
const file = (k, i) => (k === 'shot' ? 'mg_shot' : k) + i;
// name: [files, gain, metres at full level, how much it varies in pitch, bunker echo]
const P = { rifle: ['rifle', .5, 9, .07, .25], mg_far: ['mg_far', .5, 14, .06, .2], crack: ['crack', .4, 6, .12, .3], ric: ['ric', .28, 7, .16, .35], debris: ['debris', .4, 6, .1, .4], splash: ['splash', .4, 7, .1, .1], wave: ['wave', .35, 14, .06, .1],
  boom_far: ['far', .8, 40, .1, .3], boom_water: ['boom_water', .85, 13, .08, .3], rocket: ['rocket', .8, 6, .04, .5], ting: ['brass', .16, 3, .1, .55], step: ['step', .24, 3, .09, .12], cloth: ['cloth', .2, 3, .08, .2],
  door: ['door', .75, 4, .03, .7], bolt: ['bolt', .3, 3, .04, .45], collapse: ['collapse', 1, 12, 0, .5], ring: ['ring', .1, 9, 0, 0], sarge1: ['door', .75, 4, .03, .7], sarge2: ['cloth', .3, 3, .1, .3], sarge3: ['cloth', .3, 3, .1, .3] };
const HISS = { '700,0.8': s => s.play('rocket'), '2200,0.05': s => s.play('rifle', { gain: .3, pan: 1 }), '480,0.1': s => s.foot(0), '1100,0.1': s => s.foot(1), '900,0.08': s => s.play('bolt'), '300,0.4': s => s.play('door'), '90,1.4': s => s.play('collapse') };
const LOOPG = { heli: [.75, 16], plane: [.7, 26], boat: [.42, 9], breath: [.3, 3] };

// Memory: mp3 bytes stay in RAM (2.5 MB); sounds are decoded per place and freed again. LOW sounds have nothing above 11 kHz worth keeping, so they decode at half rate.
const CORE = ['step', 'cloth', 'door', 'bolt', 'splash', 'wind', 'plane', 'crack', 'ring'], LOW = /^(score|battle|sea|wind|far|mg_far|heli|plane|boat|wave|mg_tail|collapse)/;
export async function create(ctx = {}, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/sound/', { max, min, random, exp, hypot, cos, PI } = Math, cl = (x, a = 0, b = 1) => max(a, min(b, x));
  const names = [...ONE, ...BED, ...RUN]; for (const k in F) for (let i = 1; i <= F[k]; i++) names.push(file(k, i));
  const meta = await fetch(base + 'sounds.json').then(r => r.json()).catch(() => ({})), B = {}, last = {};
  let timer = 0, ac = null, out, world, worldLp, gunBus, amb, music, echo, field, duck, beds = {}, voices = 0, place = 'forest', heat = 0, inside = 0, vol = 1, mus = 1, run = 0, stunned = -99, next = 0, lastShot = -9, firing = false, t0 = null, dr = null; const ears = [], live = new Map(), L = { x: 0, y: 0, z: 0 };
  const OC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext, raw = {}, jobs = {}; let want = false, freeT = 0, dead = false;
  const kind = n => n.replace(/\d+$/, ''), isCore = n => CORE.includes(kind(n)), decoder = low => { if (low) try { return new OC(1, 1, 22050); } catch { /* old Safari */ } return new OC(1, 1, 44100); };
  const ready = Promise.all(names.map(async n => { try { const r = await fetch(base + n + '.mp3'); if (!r.ok) throw r.status; raw[n] = await r.arrayBuffer(); } catch (e) { console.warn('sound: ' + n, e); } })).then(() => { if (ac) load('core'); if (want) load('beach'); });
  const keep = n => !dead && (isCore(n) || want || !!opts.ac);
  async function one(n) { if (B[n] || !raw[n] || !keep(n)) return; try { const b = await new Promise((y, x) => decoder(LOW.test(n)).decodeAudioData(raw[n].slice(0), y, x)); if (!keep(n)) return; // left the beach meanwhile
    const d = b.getChannelData(0); let i = 0; if (!meta[n]?.loop) while (i < 4000 && Math.abs(d[i]) < .004) i++; b.head = max(0, i / b.sampleRate - .001); B[n] = b; } catch (e) { console.warn('sound: ' + n, e); } } // MP3 decoders disagree about the silence at the head, so find where the sound begins
  function load(set) { if (set === 'beach') { want = true; clearTimeout(freeT); } return jobs[set] ??= (async () => { await ready; const q = names.filter(n => (set === 'beach' || isCore(n)) && !B[n]); await Promise.all([0, 1, 2].map(async () => { while (q.length) { const n = q.shift(); await one(n); if (BED.includes(n) && ac) startBeds(); } })); })().finally(() => { delete jobs[set]; }); }
  function free() { for (const n in beds) if (beds[n].s && !isCore(n)) { beds[n].s.stop(); beds[n].disconnect(); delete beds[n]; } for (const [k, v] of live) if (!isCore(v.n)) { v.s.stop(); v.g.disconnect(); v.p?.disconnect(); live.delete(k); } for (const n in B) if (!isCore(n)) delete B[n]; }
  const G = (v, to) => { const g = ac.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
  const glide = (p, v, s = .3) => p.setTargetAtTime(v, ac.currentTime, s);
  const pick = k => { if (!F[k]) return k; let i; do i = 1 + (random() * F[k] | 0); while (i === last[k] && F[k] > 1); last[k] = i; return file(k, i); };
  function space(len, damp, early) { const n = len * ac.sampleRate | 0, b = ac.createBuffer(2, n, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let lp = 0; for (let i = 0; i < n; i++) { const t = i / n, k = .9 * exp(-damp * t) + .02; lp += k * (random() * 2 - 1 - lp); d[i] = lp * 10 ** (-3 * t); } for (const [t, g] of early) d[(t + c * .0013) * ac.sampleRate | 0] += g; } const v = ac.createConvolver(); v.buffer = b; return v; }

  function build(given) {
    ac = given || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); sound.ac = ac;
    const clip = ac.createWaveShaper(), cv = new Float32Array(2049); for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = Math.abs(x); cv[i] = Math.sign(x) * (a < .7 ? a : .7 + .27 * Math.tanh((a - .7) / .27)); } clip.curve = cv; clip.connect(ac.destination);
    const lim = ac.createDynamicsCompressor(); lim.threshold.value = -14; lim.knee.value = 8; lim.ratio.value = 8; lim.attack.value = .002; lim.release.value = .16; lim.connect(clip);
    out = sound.out = G(.5 * vol, lim); duck = G(1, out); worldLp = ac.createBiquadFilter(); worldLp.frequency.value = 20000; worldLp.connect(out); world = G(1, worldLp); gunBus = G(1, out); amb = G(1, worldLp); music = G(mus, duck);
    const room = space(.95, 3, [[.006, .5], [.011, -.4], [.017, .35], [.026, -.25]]), open = space(2.2, 6, [[.09, .1], [.17, .07]]); echo = G(1, room); room.connect(G(1, out)); field = G(.35, open); open.connect(out);
    const nb = sound.noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = random() * 2 - 1;
  }
  function voice(n, to, { gain = 1, rate = 1, at = 0, offset = 0, len, lp, send = 0, pan, pos, near = 5 }) {
    const b = B[n]; if (ac && !b && !isCore(n)) load('beach'); if (!ac || !b || voices > 36) return null; const t = ac.currentTime + at, s = ac.createBufferSource(), g = G(gain, null); s.buffer = b; s.playbackRate.value = rate; let h = g; s.connect(g);
    if (lp && lp < 15000) { const f = ac.createBiquadFilter(); f.frequency.value = lp; h.connect(f); h = f; }
    if (send) { const e = G(send, inside > .3 ? echo : field); h.connect(e); }
    if (pos) { const p = ac.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = near; p.rolloffFactor = 1.1; put(p, pos); h.connect(p); h = p; } else if (pan && ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = (random() - .5) * 1.4 * pan; h.connect(p); h = p; }
    h.connect(to); if (len) { g.gain.setValueAtTime(gain, t + len * .7); g.gain.linearRampToValueAtTime(0, t + len); s.start(t, b.head + offset, len * rate + .05); } else s.start(t, b.head + offset); voices++; s.onended = () => { voices--; h.disconnect(); g.disconnect(); }; return { s, g };
  }
  const put = (p, q) => { const x = q.x ?? q[0], y = q.y ?? q[1], z = q.z ?? q[2]; if (![x, y, z].every(Number.isFinite)) return; if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); };
  const far = q => q ? hypot((q.x ?? q[0]) - L.x, (q.y ?? q[1]) - L.y, (q.z ?? q[2]) - L.z) : 0, dull = d => max(600, 20000 * exp(-d / 42));
  function dip(to, hold, back) { const p = duck.gain, q = amb.gain, t = ac.currentTime; for (const [a, k] of [[p, to], [q, to * .8 + .1]]) { a.cancelScheduledValues(t); a.setTargetAtTime(k, t, .02); a.setTargetAtTime(1, t + hold, back); } }
  // every bed starts on the same clock, so the score layers stay in step
  function startBeds() { for (const n of BED) { if (beds[n] || !B[n]) continue; const s = ac.createBufferSource(), g = G(0, n.startsWith('score') ? music : amb), m = meta[n]?.loop; s.buffer = B[n]; s.loop = true; if (m) { s.loopStart = m[0]; s.loopEnd = m[1]; } s.connect(g); t0 ??= ac.currentTime; const t = ac.currentTime + .05, L = m ? m[1] - m[0] : B[n].duration; s.start(t, (m ? m[0] : 0) + (t - t0) % L); g.s = s; beds[n] = g; } mixBeds(); }
  function mixBeds() { if (!ac) return; const b = place === 'beach', i = heat, up = cl((i - .15) / .75), s = up * up * (3 - 2 * up); const set = (n, v) => beds[n] && glide(beds[n].gain, v, 1.1);
    set('sea', b ? .5 - .14 * i : 0); set('wind', place === 'off' ? 0 : b ? .28 : .16); set('battle', b ? .32 + .4 * i : 0); set('score_low', b ? .26 + .12 * i : 0); set('score_high', b ? .6 * s : 0); }
  function mixRoom() { if (!ac) return; glide(echo.gain, .25 + .75 * inside, .15); glide(field.gain, .5 - .3 * inside, .15); if (ac.currentTime > stunned + 1.6) glide(worldLp.frequency, 20000 - 12500 * inside, .2); }
  function loop(n, { pos, gain = 1, rate = 1, id = n }) {
    if (ac && !B[n] && !isCore(n)) load('beach'); if (!ac || !B[n]) return; const k = n + id, [lv, near] = LOOPG[n], d = far(pos); let v = live.get(k);
    if (!v) { let same = 0; for (const o of live.values()) same += o.n === n; if (same >= 4) return; const s = ac.createBufferSource(), g = G(0), f = ac.createBiquadFilter(), m = meta[n]?.loop; s.buffer = B[n]; s.loop = true; if (m) { s.loopStart = m[0]; s.loopEnd = m[1]; } s.connect(f).connect(g); let p = null; if (pos) { p = ac.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = near; p.rolloffFactor = 1.15; g.connect(p).connect(world); } else g.connect(n === 'breath' ? out : world); s.start(0, (m ? m[0] : 0) + random() * (meta[n]?.dur || 1) * .9); live.set(k, v = { n, s, g, f, p, d, base: .96 + random() * .08 }); }
    if (v.p) put(v.p, pos); const dt = max(.008, ac.currentTime - (v.t ?? ac.currentTime - .02)), close = cl((v.d - d) / dt / 343, -.18, .18); v.dop = (v.dop ?? 0) + (close - (v.dop ?? 0)) * min(1, dt * 5); v.d = d; v.t = ac.currentTime; // closing speed bends the pitch
    glide(v.g.gain, lv * gain, .09); glide(v.f.frequency, max(900, dull(d * .8)), .1); glide(v.s.playbackRate, v.base * rate / (1 - v.dop), .08);
  }
  function tick() {
    if (!ac) return; const t = ac.currentTime; if (firing && t - lastShot > .13) { firing = false; voice('mg_tail', gunBus, { gain: .34, at: max(0, next - t), rate: .94 + random() * .08 }); glide(duck.gain, 1, .5); glide(amb.gain, 1, .5); }
    for (const [k, v] of live) if (t - v.t > .4) { glide(v.g.gain, 0, .12); if (v.t > 0 && t - v.t > 1) { v.s.stop(); v.g.disconnect(); v.p?.disconnect(); live.delete(k); } }
    if (run > .02) { run *= .985; if (run > .25) loop('breath', { gain: cl(run) }); }
  }

  const sound = {
    ready, ac: null, out: null, noise: null,
    start() { if (dead) return; try { if (!ac) { build(); load('core'); if (want) { load('beach'); startBeds(); } mixRoom(); timer = setInterval(tick, 40); } if (ac.state !== 'running') ac.resume(); } catch (e) { console.warn('sound', e); ac = null; } },
    shot() { if (!ac) return; const t = ac.currentTime; if (!firing) { firing = true; next = t; voice('mg_start', gunBus, { gain: .62, send: .4 }); glide(duck.gain, .55, .04); glide(amb.gain, .5, .04); next = t + .1; } // later rounds sit on an even grid, so frame rate cannot make the gun gallop
      else { const at = max(t, min(next, t + .06)); voice(pick('shot'), gunBus, { gain: .5 + .08 * random(), rate: .975 + .05 * random(), at: at - t, send: .32 }); next = at + .075; } lastShot = t; },
    boom(k = 1, o = {}) { if (!ac) return; const p = o.pos, d = p ? far(p) : (1 - cl(k)) * 70, size = p ? k : 1, n = d < 24 || size > 1.6 && d < 38, at = min(.5, d / 343) + (o.delay || 0), g = cl(.45 + .55 * size, .3, 1.25), lp = dull(d * .75);
      const w = { pos: p, near: 12, at, rate: (.93 + random() * .14) / (1 + .08 * max(0, size - 1)), lp, send: .3, pan: p ? 0 : cl(d / 30) }, fall = p ? 1 : 1 / (1 + max(0, d - 6) / 13);
      if (o.wet) voice('boom_water', world, { ...w, gain: .9 * g * fall }); else voice(pick('boom'), world, { ...w, gain: (n ? 1 : .55) * g * fall }); if (d > 18) voice(pick('far'), world, { ...w, near: 40, lp: 1600, gain: .6 * g * (p ? 1 : cl(1.3 - d / 90, .3, 1)) });
      if (n && !o.wet && random() < .7) voice(pick('debris'), world, { ...w, gain: .28 * fall, at: at + .5 + random() * .4 }); if (d < 34) dip(cl(d / 40, .25, .85), .25, .7); if (d < 7.5 && size > .8) sound.stun(cl(1.15 - d / 9)); },
    stun(k = 1) { const t = ac?.currentTime; if (!ac || t < stunned + 5) return; stunned = t; const f = worldLp.frequency; f.cancelScheduledValues(t); f.setTargetAtTime(20000 - 19100 * k, t + .12, .04); f.setTargetAtTime(20000 - 12500 * inside, t + 1.5, .7); voice('ring', out, { gain: .11 * k, at: .1 }); },
    play(name, o = {}) {
      if (!ac) return; if (name === 'shot') return sound.shot(); if (name === 'boom') return sound.boom(o.gain ?? 1, o); if (name === 'whistle') return sound.whistle(o); if (name === 'hit') return sound.hit(); if (name in LOOPG) return loop(name, o); if (BED.includes(name)) { if (place !== 'beach' && name !== 'wind') sound.scene('beach'); return; }
      const q = P[name]; if (!q) return; const [f, g, near, vary, send] = q, d = far(o.pos); if (d > near * 28) return; voice(pick(f), world, { gain: g * (o.gain ?? 1), rate: (o.rate ?? 1) * (1 - vary + random() * vary * 2), at: (o.delay || 0) + min(.5, d / 343), lp: o.pos ? dull(d) : 0, send, pos: o.pos, near, pan: o.pan });
    },
    load, memory() { let m = 0; for (const n in B) m += B[n].length * B[n].numberOfChannels * 4; return m / 1e6; },
    dispose() { dead = true; want = false; clearTimeout(freeT); clearInterval(timer); for (const [t, e, f] of ears) t.removeEventListener(e, f); free(); for (const n in beds) beds[n].s?.stop(); beds = {}; for (const n in B) delete B[n]; for (const n in raw) delete raw[n]; dr = null; live.clear(); if (ac && !opts.ac) ac.close(); ac = sound.ac = sound.out = sound.noise = null; },
    scene(n) { place = n; if (n === 'beach') load('beach'); else { run = 0; if (want && !opts.ac) { want = false; clearTimeout(freeT); freeT = setTimeout(free, 3000); } } mixBeds(); }, setIntensity(v) { v = cl(+v || 0); if (Math.abs(v - heat) < .01 && v && v < 1 || v === heat) return; heat = v; mixBeds(); }, setBunker(v) { v = cl(+v || 0); if (v === inside) return; inside = v; mixRoom(); },
    setVolume(v) { vol = cl(v); if (ac) glide(out.gain, .5 * vol, .05); }, setMusic(v) { mus = cl(v); if (ac) glide(music.gain, mus, .1); },
    update(dt, s) {
      if (!ac) return; const c = ctx.camera, e = c?.matrixWorld?.elements, p = s?.cam || (e && { x: e[12], y: e[13], z: e[14] }); if (p) { L.x = p.x; L.y = p.y; L.z = p.z; }
      if (e) { const a = ac.listener; if (a.positionX) { a.positionX.value = L.x; a.positionY.value = L.y; a.positionZ.value = L.z; a.forwardX.value = -e[8]; a.forwardY.value = -e[9]; a.forwardZ.value = -e[10]; a.upX.value = e[4]; a.upY.value = e[5]; a.upZ.value = e[6]; } else { a.setPosition(L.x, L.y, L.z); a.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); } }
      if (s?.mode) sound.setBunker(s.mode === 'flee' ? 0 : 1); if (opts.ac) tick();
    },
    // the calls base.html already makes
    foot(wet) { run = min(1, run + .09); sound.play('step', { gain: 1.1 }); if (wet) sound.play('splash', { gain: .3, rate: 1.3 }); if (random() < .3) sound.play('cloth', { gain: .5 }); },
    step() { sound.play('step', { gain: .7 }); }, jump() { sound.play('cloth'); }, land() { sound.play('step', { gain: 1.7, rate: .72 }); sound.play('cloth', { gain: .7 }); }, ting() { sound.play('ting', { delay: .32 + random() * .3 }); },
    whistle(o = {}) { voice('dive', world, { gain: .5 * (o.gain ?? 1), offset: 2.75, rate: 1, pos: o.pos, near: 25, send: .2 }); }, dive(o = {}) { voice('dive', world, { gain: .6 * (o.gain ?? 1), pos: o.pos, near: 30, send: .2 }); },
    hit() { sound.play('crack', { gain: 1.3 }); sound.play('door', { gain: .7, rate: .55 }); sound.play('cloth'); sound.stun(.6); },
    drone(v, f = 92) { if (!ac || !B.plane) return; if (!dr) { if (!(v > .005)) return; const s = ac.createBufferSource(), g = G(0, world), m = meta.plane?.loop; s.buffer = B.plane; s.loop = true; if (m) { s.loopStart = m[0]; s.loopEnd = m[1]; } s.connect(g); s.start(0, .2); dr = { s, g }; } glide(dr.g.gain, place === 'beach' ? max(0, v - .03) * 3 : v * 2, .12); glide(dr.s.playbackRate, f / 90, .1); },
    thud() { for (const t of [0, .24]) sound.tone('sine', 60, 36, .22, .7, t); },
    hiss(freq, len, v) { if (!ac) return; const h = HISS[freq + ',' + len]; if (h) return h(sound); const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = G(v, out), t = ac.currentTime; s.buffer = sound.noise; f.type = 'bandpass'; f.frequency.value = freq; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + len); s.connect(f).connect(g); s.start(t, random()); s.stop(t + len); },
    tone(type, from, to, len, v, at = 0) { if (!ac) return; const o = ac.createOscillator(), g = G(0, out), t = ac.currentTime + at; o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len); g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(v, t + .015); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(g); o.start(t); o.stop(t + len); },
    nut() { sound.tone('triangle', 660, 990, .11, .28); sound.tone('triangle', 990, 1480, .14, .2, .07); }, screech() { sound.tone('sawtooth', 2700, 1500, .75, .13); sound.tone('square', 2760, 1450, .7, .05, .03); },
  };
  if (opts.ac) { want = true; await ready; await load('beach'); build(opts.ac); startBeds(); mixRoom(); }
  else if (opts.listen !== false) { const go = () => sound.start(), vis = () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); }; ears.push([globalThis, 'pointerup', go], [globalThis, 'touchend', go], [globalThis, 'keydown', go], [document, 'visibilitychange', vis]); for (const [t, e, f] of ears) t.addEventListener(e, f, { passive: true }); }
  return sound;
}
