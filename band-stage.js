// The band in the clearing, drawn by the new engine. The game keeps everything that matters: the music, the maker, the buttons, spells, camera and lines (bandStep). This file reads the game's own objects every tick.
// Loads behind the closed eyelids at the start of the scene. If anything fails the game draws its old band. init(g): see hooks-band.js. After leaving, `freeing` resolves when the memory is free.
import * as THREE from 'three'; import { GRADE } from './scene/engine.js'; import { engine, strays } from './shared.js';
const base = new URL('./', import.meta.url).href, wait = ms => new Promise(r => setTimeout(r, ms)), IDS = ['drums', 'cymbals', 'guitar', 'singer', 'bass', 'trumpet', 'bells'], { min, abs, PI } = Math;
export const LOOK = { bloom: .55, threshold: .9, saturation: 1.06, contrast: 1.05, vignette: .32 };
export function init(g) {
  const { G, W, ST, B, crew, renderer } = g, old = g.camera, log = [], note = (k, e) => { if (log.some(l => l.startsWith(k + ':'))) return; const s = k + ': ' + String(e?.stack || e?.message || e).slice(0, 260); log.push(s); console.warn('[band] ' + s); };
  const BS = { on: false, state: 'idle', log, freeing: null }; let eng = null, js = null, stage = null, band = null, sparks = null, first = null, busy = null, kids = null, css = null, hands = null;
  const key0 = THREE.Material.prototype.customProgramCacheKey; let tag = ''; THREE.Material.prototype.customProgramCacheKey = function () { return key0.call(this) + tag; };
  const inBand = () => ST.on && ST.kind === 'band', here = () => inBand() && !window.__oldBand, zero = () => 0;
  const S = { b: 0, spb: .5, level: zero, pitch: () => .5, count: zero, heads: 1, float: 0, spin: 0, look: new THREE.Vector3(), hit: (id, k, part) => { try { stage.hit(id, k, part); } catch (e) { note('hit', e); } } }, T = { t: 0, beat: 0, level: {}, on: {}, spell: null };
  BS.fetch = () => first ??= (async () => {
    const [size, st, bd, sq, wh] = await Promise.all([fetch(base + 'band-files.json').then(r => { if (!r.ok) throw Error('no file list'); return r.json(); }), import('./scene/stage.js'), import('./scene/band.js'), import('./scene/squirrel.js'), import('./scene/wandhands.js')]); js = { st, bd, sq, wh }; eng = engine(renderer);
    eng.stage('band', { files: Object.keys(size), sizes: size, build }); await eng.prefetch?.('band');
  })().catch(e => { first = null; note('fetch', e); throw e; });
  async function build(ctx) {
    await wait(0); stage = ctx.mods.stage = await js.st.create(ctx); if (!stage.group.parent) eng.scene.add(stage.group); stage.enter(); await wait(0);
    const sqm = await js.sq.create(ctx, { mid: true, midShells: eng.tier > 1 ? 5 : eng.tier ? 4 : 3 }); await wait(0); band = ctx.mods.band = await js.bd.create(ctx, { squirrel: sqm, stage }); eng.scene.add(band.group); for (const id of IDS) { band.prepare(id); await wait(0); }
    sparks = makeSparks(); eng.scene.add(sparks.points); for (const id of IDS) if (crew[id]?.sq) band.summon(id, true).on = crew[id].on;
    for (const id of IDS) band.players[id].rig.visible = true; /* the engine warms what it can see: update() hides the ones who are not here yet */ try { hands = await js.wh.create(ctx); eng.camera.add(hands.group); } catch (e) { note('hands', e); }
    return { dispose() { try { stage?.leave(); band?.dispose(); stage?.dispose?.(); sparks?.dispose(); hands?.dispose(); hands?.group.removeFromParent(); } catch (e) { note('dispose', e); } stage = band = sparks = hands = null; } };
  }
  // ---------- the wizard's hands: the game moves its own old pair, the new pair follows them
  function moveHands(M) { const w = g.wand?.(); if (!hands || !w) return; [hands.L, hands.R].forEach((o, i) => { const h = w[i]; o.visible = h.visible; o.position.copy(h.position); o.quaternion.copy(h.quaternion); o.scale.set(h.scale.x * (i ? 1 : -1), h.scale.y, h.scale.z); }); hands.sway(1 - abs(Math.sin(S.b * PI)), B.flick); }

  // ---------- magic dust: takes the game's own puff() calls
  function makeSparks(N = 900) {
    const g0 = new THREE.BufferGeometry(), pos = new Float32Array(N * 3), col = new Float32Array(N * 4), P = [], geo = (k, a, n) => g0.setAttribute(k, new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage)); geo('position', pos, 3); geo('col', col, 4); g0.setDrawRange(0, 0); const h = { value: 800 };
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { h }, vertexShader: 'attribute vec4 col;varying vec3 c;uniform float h;void main(){c=col.rgb;vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;gl_PointSize=clamp(col.a*h*projectionMatrix[1][1]/max(.1,-v.z),1.5,90.);}', fragmentShader: 'varying vec3 c;void main(){vec2 p=gl_PointCoord*2.-1.;float r=dot(p,p);float s=exp(-r*6.)+.35*exp(-abs(p.x)*14.-abs(p.y)*2.6)+.35*exp(-abs(p.y)*14.-abs(p.x)*2.6);gl_FragColor=vec4(c*s*(1.-smoothstep(.7,1.,r)),1.);}' }), points = new THREE.Points(g0, m); points.frustumCulled = false; points.renderOrder = 8;
    return { points, add(x, y, z, o) { if (P.length >= N) P.shift(); P.push({ x, y, z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, l: o.life || 1, t: 0, a: o.a ?? .05, b: o.b ?? .02, g: o.g || 0, d: o.dr ?? .6, k: (o.al ?? 1) * (o.add ? .5 : .12), c: o.c || [1, 1, 1] }); },
      update(dt) { h.value = renderer.domElement.height * 1.1; let n = 0; for (let i = 0; i < P.length; i++) { const q = P[i]; q.t += dt; if (q.t >= q.l) continue; P[n] = q; const f = Math.exp(-q.d * dt), u = q.t / q.l, w = q.k * min(1, u * 8) * (1 - u); q.vy += q.g * dt; q.vx *= f; q.vy *= f; q.vz *= f; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; pos[n * 3] = q.x; pos[n * 3 + 1] = q.y; pos[n * 3 + 2] = q.z; col[n * 4] = q.c[0] * w; col[n * 4 + 1] = q.c[1] * w; col[n * 4 + 2] = q.c[2] * w; col[n * 4 + 3] = q.a + (q.b - q.a) * u; n++; } P.length = n; g0.setDrawRange(0, n); g0.attributes.position.needsUpdate = g0.attributes.col.needsUpdate = true; }, dispose() { g0.dispose(); m.dispose(); } };
  }

  // ---------- start and end
  let cover = null; const veil = k => { if (!cover) { cover = document.createElement('div'); cover.style.cssText = 'position:fixed;inset:0;z-index:1;background:#050608;pointer-events:none;opacity:0'; document.getElementById('c').after(cover); } cover.style.transition = k ? 'none' : 'opacity .5s'; cover.style.opacity = k ? 1 : 0; };
  function enter() { BS.state = 'loading'; veil(true); const t0 = performance.now(); let dead = false, timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(Error('too slow')), 60000); });
    const go = (async () => { await BS.fetch(); if (dead) throw Error('late'); for (const o of g.others()) { /* a scene that is still loading must end first: its clean-up would delete our textures */ for (let i = 0; o?.state === 'loading' && i < 400; i++) await wait(50); if (o?.on) o.leave?.(); await o?.freeing; } await BS.freeing; await wait(30); if (dead || !inBand()) throw Error('left'); strays(); tag = '#band'; eng.attach(); BS.resize(); await eng.go('band'); if (dead) throw Error('late'); kids = new Set([...eng.scene.children, ...eng.camera.children]); })(); go.catch(() => {});
    busy = Promise.race([go, late]).then(() => { BS.on = true; BS.state = 'ready'; BS.loadMs = Math.round(performance.now() - t0); if (!css && js.st.tileCSS) { css = document.createElement('style'); css.textContent = js.st.tileCSS(base); document.head.append(css); } BS.update(1 / 60); eng.pipe.warm = 0; }).catch(e => { dead = true; BS.on = false; const left = !inBand(); BS.state = left ? 'idle' : 'failed'; if (!left) note('enter', e); off(); }).finally(() => { clearTimeout(timer); busy = null; veil(false); }); }
  function off() { tag = ''; css?.remove(); css = null; if (eng) { strays(kids); eng.sleep(); eng.detach(); BS.freeing = eng.free([]).catch(e => note('free', e)); } g.resize(); }
  BS.leave = () => { if (!BS.on) return; BS.on = false; BS.state = 'idle'; off(); };
  // before the game's tick: true = hold it (his eyes are still shut)
  BS.hold = () => { if (ST.on && ST.kind === 'table' && !first && !window.__oldBand && BS.state !== 'failed') BS.fetch().catch(() => { BS.state = 'failed'; }); if (here() && BS.state === 'idle' && !busy) enter(); return BS.state === 'loading'; };
  // the old squirrels are not built any more while we draw: the game gets a puppet with the same strings
  BS.puppet = o => { const n = () => new THREE.Object3D(); return { root: n(), body: n(), head: n(), tail: n(), arms: [], lids: [], mouth: n(), id: o.id, o: { size: 1, play() {} }, puppet: true }; };
  BS.puff = (x, y, z, o) => sparks?.add(x, y, z, o);
  BS.update = dt => { if (!BS.on) return; if (!inBand()) return BS.leave(); const c = eng.camera, M = g.band(); c.position.copy(old.position); c.quaternion.copy(old.quaternion); if (c.fov !== old.fov || c.aspect !== old.aspect) { c.fov = old.fov; c.aspect = old.aspect; c.updateProjectionMatrix(); } c.updateMatrixWorld(true);
    try { T.t += dt; S.b = M?.playing ? M.position() : T.t * 2; S.spb = M ? 60 / M.bpm : .5; S.level = M ? id => M.level(id) : zero; S.pitch = M ? id => M.pitch(id) : () => .5; S.count = M ? id => M.count(id) : zero; S.heads = B.heads; S.float = B.float; S.spin = B.spin * (1 - Math.exp(-2 * dt)); S.look.copy(c.position);
      for (const id of IDS) { const k = crew[id], p = band.players[id]; if (k?.sq) { if (!p.shown) band.summon(id); p.on = k.on; } else if (p.shown) { p.shown = false; } p.rig.visible = p.shown; stage.orb(id, !p.shown); T.on[id] = p.shown && p.on; T.level[id] = T.on[id] ? S.level(id) : 0; }
      T.beat = S.b; T.spell = B.spell === 0 ? 'Disco' : null; band.update(dt, S); stage.update(dt, T); sparks.update(dt); moveHands(); } catch (e) { note('update', e); }
    const fx = eng.pipe.fx; fx.blur = W.blur * .55; fx.focus = 5; fx.trip = W.trip; fx.rigNear = .6; fx.hurt = 0; eng.pipe.set({ ...GRADE, ...LOOK, ...(stage.grade || {}) }); eng.exposure = 1; };
  BS.frame = dt => { if (BS.state === 'loading') return true; if (!BS.on) return false; if (!inBand()) { BS.leave(); return false; } eng.render(dt); return true; };
  BS.resize = () => eng?.resize(innerWidth || 390, innerHeight || 844); BS.adapt = raw => eng.adapt(raw);
  BS.info = () => ({ state: BS.state, on: BS.on, loadMs: BS.loadMs, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, tex: renderer.info.memory.textures, geo: renderer.info.memory.geometries, scale: eng?.pipe.scale, shown: band ? IDS.filter(i => band.players[i]?.shown).join(' ') : '', log }); BS.mods = () => ({ band, stage }); return BS;
}
