// The fall inside the weird tree, drawn by the new engine. The game (fallStep) stays the boss: path, bumps, camera, lines, eyelids.
// Loads while he runs to the tree; the swap happens in the dark of the tree's mouth. If anything fails the game draws its old shaft.
// init(g) g: { renderer, camera, scene, G, W, ST, flash, resize, beach(), forest() }. After leaving, `freeing` resolves when the memory is free: the next stage awaits it.
import * as THREE from 'three'; import { GRADE } from './scene/engine.js'; import { engine, strays } from './shared.js';
const base = new URL('./', import.meta.url).href, wait = ms => new Promise(r => setTimeout(r, ms));
export function init(g) {
  const { G, W, ST, renderer } = g, old = g.camera, log = [], note = (k, e) => { if (log.some(l => l.startsWith(k + ':'))) return; const s = k + ': ' + String(e?.stack || e?.message || e).slice(0, 260); log.push(s); console.warn('[fall] ' + s); };
  const TF = { on: false, state: 'idle', log, freeing: null }; let eng = null, js = null, F = null, first = null, busy = null, kids = null, S = { t: 0, y: 0, off: null, hits: 0, cam: new THREE.Vector3() };
  const key0 = THREE.Material.prototype.customProgramCacheKey; let tag = ''; THREE.Material.prototype.customProgramCacheKey = function () { return key0.call(this) + tag; };
  const inFall = () => G.mode === 'fall' && ST.on && ST.kind === 'fall';
  TF.fetch = () => first ??= (async () => {
    const [size, fall, soldier] = await Promise.all([fetch(base + 'fall-files.json').then(r => { if (!r.ok) throw Error('no file list'); return r.json(); }), import('./scene/fall.js'), import('./scene/soldier.js')]); js = { fall, soldier }; eng = engine(renderer);
    eng.stage('fall', { files: Object.keys(size), sizes: size, async build(ctx) { ctx.look = 'fall'; await wait(0); try { ctx.mods.soldier = await soldier.create(ctx); } catch (e) { note('soldier', e); } await wait(0); F = ctx.mods.fall = await fall.create(ctx); eng.scene.add(F.group); return { dispose() { F?.dispose(); F = null; } }; } }); await eng.prefetch('fall');
  })().catch(e => { first = null; note('fetch', e); throw e; });
  let cover = null; const veil = k => { if (!cover) { cover = document.createElement('div'); cover.style.cssText = 'position:fixed;inset:0;z-index:1;background:#050403;pointer-events:none;opacity:0'; document.getElementById('c').after(cover); } cover.style.transition = k ? 'none' : 'opacity .35s'; cover.style.opacity = k ? 1 : 0; };
  function enter() { TF.state = 'loading'; veil(true); const t0 = performance.now(); let dead = false, timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(Error('too slow')), 45000); });
    const go = (async () => { await TF.fetch(); if (dead) throw Error('late'); const b = g.beach(); if (b?.on) b.leave(); await b?.freeing; await g.forest()?.freeing; await wait(30); if (dead || !inFall()) throw Error('left'); strays(); tag = '#fall'; eng.attach(); TF.resize(); await eng.go('fall'); if (dead) throw Error('late'); kids = new Set([...eng.scene.children, ...eng.camera.children]); })(); go.catch(() => {});
    busy = Promise.race([go, late]).then(() => { TF.on = true; TF.landed = false; TF.state = 'ready'; document.body.classList.add('infall'); TF.loadMs = Math.round(performance.now() - t0); eng.pipe.fx.rigNear = 0.3; TF.update(1 / 60); eng.pipe.warm = 0; }).catch(e => { dead = true; TF.on = false; TF.state = 'failed'; note('enter', e); off(); }).finally(() => { clearTimeout(timer); busy = null; veil(false); }); }
  function off() { tag = ''; document.body.classList.remove('infall'); if (eng) { strays(kids); eng.sleep(); eng.detach(); TF.freeing = eng.free([]).catch(e => note('free', e)); } g.resize(); }
  TF.leave = () => { if (!TF.on) return; TF.on = false; TF.state = 'idle'; off(); };
  // before the game's tick: true = hold it. The shaft starts only when it can be seen
  TF.hold = () => { if (W.tree && G.mode !== 'fall' && !ST.on && !first && TF.state !== 'failed') TF.fetch().catch(() => { TF.state = 'failed'; }); if (inFall() && TF.state === 'idle' && !window.__oldFall) enter(); return TF.state === 'loading'; };
  TF.update = dt => { if (!TF.on || !F) return; if (!inFall()) return TF.leave(); const t = ST.t, c = eng.camera; c.position.copy(old.position); c.quaternion.copy(old.quaternion); if (c.fov !== old.fov || c.aspect !== old.aspect) { c.fov = old.fov; c.aspect = old.aspect; c.updateProjectionMatrix(); }
    try { F.camera(c, t, dt); c.updateMatrixWorld(true); S.t = t; S.y = -3 - 13.5 * t - 0.4 * t * t; S.off = ST.off; S.hits = ST.hits; S.cam.copy(c.position); F.update(dt, S); F.sun(eng, t); if (F.landed && !TF.landed) { TF.landed = true; g.thump?.(); } } catch (e) { note('update', e); } eng.flash.color.copy(g.flash.color); eng.flash.position.copy(g.flash.position); eng.flash.intensity = F.landed ? 2.2 : 2.6; eng.pipe.set({ ...GRADE, ...F.grade(t) }); eng.exposure = 1; };
  TF.puff = (x, y, z, o) => { if (o.vx === undefined) F?.puff(x, y, z, o); }; // the bump sparks come from the module
  TF.frame = dt => { if (TF.state === 'loading') return true; if (!TF.on) return false; if (!inFall()) { TF.leave(); return false; } eng.render(dt); return true; };
  TF.resize = () => eng?.resize(innerWidth || 390, innerHeight || 844); TF.adapt = raw => eng.adapt(raw);
  TF.info = () => ({ state: TF.state, on: TF.on, loadMs: TF.loadMs, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, mem: eng?.mem?.(), log }); return TF;
}
