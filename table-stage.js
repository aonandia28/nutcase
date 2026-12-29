// The wizard's table, drawn by the new engine: scene/study.js (room, board, drink) and scene/wizard.js. The game (tableStep) stays the boss: rules, timing, lines, camera, eyelids.
// Its bytes load during the fall; the swap happens behind closed eyelids. If anything fails the game draws its old table.
// init(g) g: { renderer, camera, G, W, ST, C, cup, turnTo, resize, fall(), forest(), beach() }. After leaving, `freeing` resolves when the memory is free.
import * as THREE from 'three'; import { GRADE } from './scene/engine.js'; import { engine, strays } from './shared.js';
const base = new URL('./', import.meta.url).href, wait = ms => new Promise(r => setTimeout(r, ms)), { min, max, sin } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), ease = (t, a, b) => { const k = min(1, max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
const LOOK = { exposure: 1.08, tone: 'agx', bloom: .22, bloomRadius: .7, threshold: 1.05, lift: [0, 0, .004], gamma: [1, 1, 1.02], gain: [1.02, 1, .98], saturation: 1.02, contrast: 1.09, grain: .02, vignette: .8, sharpen: .35, ao: 1, aoRadius: .3, dens: .004, beam: [.5, .4, 1.1], motion: .1, ca: .3 };
export function init(g) {
  const { G, W, ST, C, renderer } = g, old = g.camera, log = [], note = (k, e) => { if (log.some(l => l.startsWith(k + ':'))) return; const s = k + ': ' + String(e?.stack || e?.message || e).slice(0, 260); log.push(s); console.warn('[table] ' + s); };
  const TS = { on: false, state: 'idle', log, freeing: null }; let eng = null, js = null, first = null, kids = null, wiz = null, room = null, ghost = null, lamps = [], cup = null, mood = '', doneT = 0, was = null, win = null; const twin = new Map(), eye = V(), S = { cam: eye, t: 0, dt: 0 };
  const key0 = THREE.Material.prototype.customProgramCacheKey; let tag = ''; THREE.Material.prototype.customProgramCacheKey = function () { return key0.call(this) + tag; };
  const here = () => (G.mode === 'table' || G.mode === 'pause') && ST.on && ST.kind === 'table';
  TS.fetch = () => first ??= (async () => {
    const [size, study, wizard] = await Promise.all([fetch(base + 'table-files.json').then(r => { if (!r.ok) throw Error('no file list'); return r.json(); }), import('./scene/study.js'), import('./scene/wizard.js')]); js = { study, wizard }; eng = engine(renderer);
    eng.stage('table', { files: Object.keys(size), sizes: size, async build(ctx) {
      ctx.look = 'table'; room = ctx.mods.study = await js.study.create(ctx); eng.scene.add(room.group); await wait(0); wiz = ctx.mods.wizard = await js.wizard.create(ctx, { env: room.env, envK: 1 }); wiz.group.position.set(0, 0, -.86); eng.scene.add(wiz.group);
      lamps = room.lights.map(l => { const p = new THREE.PointLight(l.color, l.intensity, 0, 2); p.position.copy(l.pos); p.userData.k = l.intensity; eng.scene.add(p); return p; }); cup = room.cup; cup.visible = false; eng.scene.add(cup);
      ghost = room.disc(1); { const m = ghost.material; ghost.material = m.clone(); ghost.material.onBeforeCompile = m.onBeforeCompile; ghost.material.customProgramCacheKey = m.customProgramCacheKey; } Object.assign(ghost.material, { transparent: true, opacity: .62 }); ghost.visible = false; eng.scene.add(ghost); wiz.key.dir.set(.30, -.04, .95).normalize(); wiz.key2.dir.set(-.75, .55, -.35).normalize();
      return { dispose() { room?.dispose?.(); room?.env?.dispose?.(); wiz = room = ghost = cup = null; lamps = []; twin.clear(); } }; } }); await eng.prefetch('table');
  })().catch(e => { first = null; note('fetch', e); throw e; });
  let cover = null; const veil = k => { if (!cover) { cover = document.createElement('div'); cover.style.cssText = 'position:fixed;inset:0;z-index:1;background:#050403;pointer-events:none;opacity:0'; document.getElementById('c').after(cover); } cover.style.transition = k ? 'none' : 'opacity .35s'; cover.style.opacity = k ? 1 : 0; };
  function enter() { TS.state = 'loading'; veil(true); const t0 = performance.now(); let dead = false, timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(Error('too slow')), 45000); });
    const go = (async () => { await TS.fetch(); if (dead) throw Error('late'); for (const o of [g.fall(), g.beach(), g.forest()]) { if (o?.on) o.leave(); await o?.freeing; } await wait(30); if (dead || !here()) throw Error('left'); strays(); tag = '#table'; eng.attach(); TS.resize(); await eng.go('table'); if (dead) throw Error('late'); kids = new Set([...eng.scene.children, ...eng.camera.children]); })(); go.catch(() => {});
    Promise.race([go, late]).then(() => { if (!here()) throw Error('left'); TS.on = true; TS.state = 'ready'; TS.loadMs = Math.round(performance.now() - t0); mood = ''; was = win = null; doneT = 0; TS.update(1 / 60); eng.pipe.warm = 0; }).catch(e => { dead = true; TS.on = false; TS.state = here() ? 'failed' : 'idle'; note('enter', e); off(); }).finally(() => { clearTimeout(timer); veil(false); }); }
  function off() { tag = ''; if (eng) { Object.assign(eng.pipe.fx, { blur: 0, trip: 0 }); strays(kids); eng.sleep(); eng.detach(); TS.freeing = eng.free([]).catch(e => note('free', e)); } g.resize(); }
  TS.leave = () => { if (!TS.on) return; TS.on = false; TS.state = 'idle'; for (const d of C.discs) if (d.held) { d.held = d.rest = false; } off(); };
  TS.hold = () => { if (G.mode === 'fall' && ST.on && ST.t > 1 && !first && TS.state === 'idle') TS.fetch().catch(() => {}); if (here() && TS.state === 'idle' && !window.__oldTable) enter(); if (!here() && TS.state === 'failed') TS.state = 'idle'; return TS.state === 'loading'; };

  // ---------- the wizard plays along
  TS.say = (s, ms) => { if (wiz) wiz.say(s || '', (ms || 3200) / 1000); };
  TS.dropped = who => { const d = C.discs.at(-1); if (!wiz || who !== 2 || !d) return; d.rest = d.held = true; C.busy += .62; const at = V(d.m.position.x, d.m.position.y, 0); let o = twin.get(d); if (!o) { o = room.disc(2); eng.scene.add(o); twin.set(d, o); } wiz.carry(o, at, .62, () => { if (d.held) d.held = d.rest = false; }); };
  function act(dt) { // which face fits what just happened
    if (C.done !== was) { was = C.done; doneT = 0; if (C.done) room.glow(C.done.who === 1 ? 1 : C.done.who === 2 ? -.6 : .2); } doneT += dt; const t = ST.t; let m = 'calm';
    if (ST.sip) m = 'greet'; else if (C.done) m = C.done.who === 1 ? (!C.win || doneT < 1.7 ? 'shocked' : cup?.visible && doneT > 4.2 ? 'offer' : 'gracious') : C.done.who === 2 ? (doneT < 3.5 ? 'smug' : 'laugh') : 'laugh'; else if (t < 7.5) m = 'greet'; else if (C.turn === 2) m = 'think'; else if (C.discs.length > 2 && C.discs.at(-1).i >= 0 && C.busy > .1) m = 'smug';
    if (m !== mood) wiz.mood(mood = m); }
  TS.update = dt => { if (!TS.on) return; if (!here()) return TS.leave(); const c = eng.camera; c.position.copy(old.position); c.quaternion.copy(old.quaternion); if (c.fov !== old.fov || c.aspect !== old.aspect) { c.fov = old.fov; c.aspect = old.aspect; c.updateProjectionMatrix(); } c.updateMatrixWorld(true); eye.copy(c.position); S.t = ST.t; S.dt = dt;
    try {
      act(dt); const live = new Set(C.discs); for (const [d, o] of twin) if (!live.has(d)) { o.removeFromParent(); twin.delete(d); }
      for (const d of C.discs) { let o = twin.get(d); if (!o) { o = room.disc(d.m.material === C.mat[2] ? 2 : 1); eng.scene.add(o); twin.set(d, o); } if (!d.held) { o.position.copy(d.m.position); o.rotation.z += (0 - o.rotation.z) * min(1, dt * 12); o.scale.copy(d.m.scale); } }
      if (C.win !== win) { win = C.win; room.highlight(win?.cells ? C.discs.filter(d => win.cells.includes(d.i)).map(d => twin.get(d)) : null); }
      ghost.visible = C.ghost.visible; ghost.position.copy(C.ghost.position); const u = g.cup(); cup.visible = u.visible; cup.position.copy(u.position); cup.rotation.copy(u.rotation); const k = ST.sip ? ST.sip - 1 : 0; room.setDrink(1 - .95 * ease(k, 1.4, 2.6), k > 1.4 ? 'drunk' : u.visible ? 'offer' : 'calm'); wiz.present(u.visible && !ST.sip ? cup : null);
      room.update(dt, S); wiz.update(dt, S); const f = 1 + .05 * sin(ST.t * 11) * sin(ST.t * 6.1) + .03 * sin(ST.t * 17.3); lamps.forEach((l, i) => { l.intensity = l.userData.k * (i < 2 ? f : 1); }); wiz.key.color.setRGB(1, .77, .54).multiplyScalar(1.75 * f);
    } catch (e) { note('update', e); }
    const s = eng.sun; s.color.setRGB(1, .72, .44); s.intensity = .75; s.position.set(.75, 2.35, 1.5); s.target.position.set(0, 1.1, -.55); s.target.updateMatrixWorld(); eng.fitShadow(s.target.position, 1.7); eng.flash.intensity = 0;
    Object.assign(eng.pipe.fx, { focus: 1.35, blur: max(W.blur * 1.6, .05), trip: W.trip || 0 }); eng.pipe.set({ ...GRADE, ...LOOK }); eng.exposure = 1; };
  TS.frame = dt => { if (TS.state === 'loading') return true; if (!TS.on) return false; if (!here()) { TS.leave(); return false; } eng.render(dt); return true; };
  TS.resize = () => eng?.resize(innerWidth || 390, innerHeight || 844); TS.adapt = raw => eng.adapt(raw);
  TS.info = () => ({ state: TS.state, on: TS.on, loadMs: TS.loadMs, mood, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, mem: eng?.mem?.(), log }); return TS;
}
