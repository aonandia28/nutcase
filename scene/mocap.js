/* mocap: motion capture clips and the animation controller for every man with a Mixamo-named skeleton.
   create(ctx, opts) -> {
     clips   { name: AnimationClip }   tracks are named mixamorig*, for the skeleton in assets/soldier/SKELETON.md
     meta    { name: { loop, speed (m/s at rate 1), dur, rifle (both hands hold it), phase (left foot in front, 0-1), source, note } }
     retarget(clip | name, root) -> AnimationClip   any humanoid: Mixamo, Rigify DEF-, or plain names, T- or A-pose. root = the cloned model, still in its bind pose. Cached per model source.
     controller(root, { seed=0, rifle=null, ik=true, gaits }) -> man
     update(dt)                        advances all controllers (or call man.update(dt) yourself: pass { manual:true })
     rifleInHand                       Matrix4 of the rifle in the right hand bone. Rifle model: origin at the pistol grip, barrel +z, up +y, metres
   }
   man:
     play(name, { fade=.18, speed=1, restart=false, then })   whole body. One-shots hold the last frame, or go on to clip `then`
     move(mps, { wade, crouch, fade })   picks Idle / Wade / CrouchRun / Run / Sprint, matches the feet to the ground speed and keeps the step phase across fades
     upper(name | null, { fade, then })  arms, spine and head from another clip while the legs go on ('Aim', 'Reload', 'Shout', ...)
     aim(yaw, pitch)                     radians off the man's front, used while the upper body is in Aim or Fire
     fire()                              aims if needed, one recoil; returns to Aim
     hit()                               flinch layered over whatever the legs do
     die(dirX, dirZ)                     world direction of the push; picks a fall, holds the body ; `dead` flag ; reset()
     attachRifle(object3D), dropRifle(scene) ; look(yaw, pitch) head ; near = true/false (false: no IK, half update rate) ; dispose()
   For other modules: gltf.parser.json.animations[i].extras = meta. For a baked crowd, nodes 'Armature'.extras.rifleInHand { q, p } is the rifle in the RightHand bone.
   Loops: only where meta.loop. Clips stay in place, except HitFall, FallBack, FallSide and Dive, which travel inside the clip. meta.rifle false: hands are empty, hide or drop the rifle.
   Clips: Idle Idle2 Aim Fire Reload Crouch | Run Run2 Sprint Sprint2 Wade CrouchRun | Hit Stumble HitFall FallBack FallSide Dead DeadProne GetUp Dive | Shout WaveOut PointOut (no rifle, sergeant) */
import * as THREE from 'three';
const { Quaternion: Q, Vector3: V, Matrix4: M4 } = THREE, PI = Math.PI, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), ALIAS = {
  hips: 'Hips', pelvis: 'Hips', spine: 'Spine', spine001: 'Spine', spine1: 'Spine1', spine002: 'Spine1', spine2: 'Spine2', spine003: 'Spine2', chest: 'Spine1', upperchest: 'Spine2', neck: 'Neck', head: 'Head' };
for (const [S, l] of [['Left', 'l'], ['Right', 'r']]) for (const [b, ...n] of [['Shoulder', 'shoulder', 'clavicle'], ['Arm', 'arm', 'upperarm'], ['ForeArm', 'forearm', 'lowerarm'], ['Hand', 'hand'], ['UpLeg', 'upleg', 'thigh', 'upperleg'], ['Leg', 'leg', 'shin', 'calf', 'lowerleg'], ['Foot', 'foot'], ['ToeBase', 'toebase', 'toe', 'toes', 'ball']]) for (const x of n) for (const k of [S.toLowerCase() + x, x + l, l + x]) ALIAS[k] ??= S + b;
export const boneKey = n => ALIAS[n.replace(/^mixamorig\d*:?|^DEF-?|^Bip01_?/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase()];
const UP = /Spine|Neck|Head|Shoulder|Arm|Hand/, rnd = s => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

export async function create(ctx, opts = {}) {
  const g = await ctx.glb((ctx.base ?? '/') + 'assets/mocap/clips.glb'), J = g.parser.json, clips = {}, meta = {}, src = {}, men = new Set();
  for (const c of g.animations) clips[c.name] = c; for (const a of J.animations) meta[a.name] = a.extras;
  g.scene.updateMatrixWorld(true); g.scene.traverse(o => { const k = boneKey(o.name); if (k) src[k] = o; });
  const names = Object.keys(src), par = {}; for (const k of names) par[k] = boneKey(src[k].parent.name); // parents come first
  const rx = J.nodes.find(n => n.extras?.rifleInHand).extras, rQ = new Q(...rx.rifleInHand.q), rP = new V(...rx.rifleInHand.p), rifleInHand = new M4().compose(rP, rQ, new V(1, 1, 1)), fore = new V(...rx.leftWrist), hipH = src.Hips.position.y;
  const wp = o => o.getWorldPosition(new V()), wq = o => o.getWorldQuaternion(new Q()), NEXT = { Arm: 'ForeArm', ForeArm: 'Hand', UpLeg: 'Leg', Leg: 'Foot' };

  // ---- how a model differs from the clip skeleton: rest rotations, and the arm and leg directions if it stands in an A-pose
  function rig(root) {
    if (root.userData.mocapRig) return root.userData.mocapRig;
    const bone = {}, rest = {}, all = []; let same = true; root.updateMatrixWorld(true); const R = wq(root).invert();
    root.traverse(o => { if (!o.isBone && !boneKey(o.name)) return; const k = boneKey(o.name); if (k && !bone[k] && !o.isMesh) { bone[k] = o; } });
    if (!bone.Hips) throw new Error('mocap: no hips bone in ' + root.name);
    for (const k of names) { const b = bone[k]; if (!b) { same = false; continue; } const q = R.clone().multiply(wq(b)), s = k.match(/^(Left|Right)(.+)/), n = s && NEXT[s[2]] && s[1] + NEXT[s[2]]; let al = new Q();
      if (n && bone[n]) { const d = wp(bone[n]).sub(wp(b)).normalize().applyQuaternion(R), e = src[n].position.clone().normalize(); al.setFromUnitVectors(d, e); } else if (s?.[2] === 'Hand' && rest[s[1] + 'ForeArm']) al.copy(rest[s[1] + 'ForeArm'].al);
      rest[k] = { q, al, off: al.clone().multiply(q) }; if (q.angleTo(new Q()) > .01 || al.angle?.() > .01 || b.name !== src[k].name || (k !== 'Hips' && b.position.distanceTo(src[k].position) > .004)) same = false; }
    const H = root.worldToLocal(wp(bone.Hips)), inv = root.matrixWorld.clone().invert(), pm = inv.multiply(bone.Hips.parent.matrixWorld).invert();
    return root.userData.mocapRig = { bone, rest, same, scale: H.y / hipH, hipParentInv: pm, cache: {}, id: Object.keys(bone).length };
  }
  function retarget(clip, root) {
    const c = typeof clip === 'string' ? clips[clip] : clip, r = rig(root); if (r.cache[c.name]) return r.cache[c.name]; if (r.same) return r.cache[c.name] = c;
    const n = Math.round(c.duration * 30) + 1, T = new Float32Array(n), ks = names.filter(k => r.bone[k]), out = {}, hp = new Float32Array(n * 3), G = {}, tr = {}, v = new V(), q = new Q();
    for (const t of c.tracks) { const [b, p] = t.name.split('.'); (tr[boneKey(b)] ??= {})[p] = t.createInterpolant(); }
    for (const k of names) G[k] = new Q(); for (const k of ks) out[k] = new Float32Array(n * 4);
    // world rotation of a target bone's parent: walk up through bones the clip does not drive (they keep their rest rotation)
    const fixed = {}; for (const k of ks) { const f = new Q(); let o = r.bone[k].parent, up = null; while (o && o !== root) { const kk = boneKey(o.name); if (kk && r.bone[kk] === o) { up = kk; break; } f.premultiply(o.quaternion); o = o.parent; } fixed[k] = { up, f }; }
    const TG = {}; for (const k of ks) TG[k] = new Q();
    for (let i = 0; i < n; i++) { const t = T[i] = Math.min(i / 30, c.duration);
      for (const k of names) { const a = tr[k]?.quaternion?.evaluate(t); a ? G[k].fromArray(a).normalize() : G[k].identity(); if (par[k]) G[k].premultiply(G[par[k]]); }
      for (const k of ks) { TG[k].copy(G[k]).multiply(r.rest[k].off); const f = fixed[k]; q.copy(f.f); if (f.up) q.premultiply(TG[f.up]); q.invert().multiply(TG[k]); const o = out[k]; if (i && o[i * 4 - 4] * q.x + o[i * 4 - 3] * q.y + o[i * 4 - 2] * q.z + o[i * 4 - 1] * q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w); q.toArray(o, i * 4); }
      v.fromArray(tr.Hips.position.evaluate(t)).multiplyScalar(r.scale).applyMatrix4(r.hipParentInv).toArray(hp, i * 3); }
    const tracks = ks.map(k => new THREE.QuaternionKeyframeTrack(r.bone[k].name + '.quaternion', T, out[k])); tracks.push(new THREE.VectorKeyframeTrack(r.bone.Hips.name + '.position', T, hp));
    return r.cache[c.name] = new THREE.AnimationClip(c.name, c.duration, tracks);
  }
  // each clip is split in legs and torso, so that the two can play different things
  const split = (c, r) => (r.parts ??= {})[c.name] ??= [0, 1].map(u => new THREE.AnimationClip(c.name + (u ? '^' : '_'), c.duration, c.tracks.filter(t => UP.test(boneKey(t.name.split('.')[0])) === !!u)));

  const q1 = new Q(), q2 = new Q(), q3 = new Q(), qr = new Q(), v1 = new V(), v2 = new V(), v3 = new V(), v4 = new V(), v5 = new V(), m1 = new M4(), E = new THREE.Euler(), AIMS = { Aim: 1, Fire: 1 };
  const setWorld = (b, q) => { b.parent.getWorldQuaternion(q3).invert(); b.quaternion.copy(q3.multiply(q)); b.updateWorldMatrix(false, false); };
  const swing = (b, from, to) => { q1.setFromUnitVectors(from.normalize(), to.normalize()); b.getWorldQuaternion(q2).premultiply(q1); setWorld(b, q2); };
  /** two-bone IK in world space: turns a and b so that c lands on t, blended by w */
  function ik(a, b, c, t, w) { if (w < .02) return; const A = a.getWorldPosition(v1), B = b.getWorldPosition(v2), C = c.getWorldPosition(v3), T = v4.copy(C).lerp(t, w), l1 = A.distanceTo(B), l2 = B.distanceTo(C), d = clamp(A.distanceTo(T), .08, (l1 + l2) * .998);
    T.sub(A).normalize(); const h = v5.copy(B).sub(A); h.addScaledVector(T, -h.dot(T)); if (h.lengthSq() < 1e-6) h.set(0, -1, 0); h.normalize(); const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    const K = new V().copy(A).addScaledVector(T, x).addScaledVector(h, y), En = new V().copy(A).addScaledVector(T, d); swing(a, B.sub(A), K.clone().sub(A)); b.getWorldPosition(v2); c.getWorldPosition(v3); swing(b, v3.sub(v2), En.sub(v2)); }

  function controller(root, o = {}) {
    const r = rig(root), mix = new THREE.AnimationMixer(root), S = o.seed ?? 0, F = n => rnd(S * 7.31 + n), b = r.bone, ch = [{ acts: new Map() }, { acts: new Map() }], gaits = o.gaits || { run: F(1) < .55 ? 'Run' : 'Run2', sprint: F(2) < .6 ? 'Sprint' : 'Sprint2', idle: F(3) < .7 ? 'Idle' : 'Idle2' };
    const jit = .95 + .1 * F(4), nod = (F(5) - .5) * .10, tilt = (F(6) - .5) * .07, ph0 = F(7) * 40; let t = ph0, legs = '', up = null, uw = 0, ay = 0, ap = 0, ly = 0, lp = 0, hitT = 9, hitS = 1, rifle = null, rw = 0, skip = 0, acc = 0, aimT = 0, wq0 = null;
    const aimHips = new Q().fromArray(clips.Aim.tracks.find(x => /Hips\.quat/.test(x.name)).values, 0);
    // three's mixer skips bones whose clip value did not change, so what post() adds must be taken off again before each update
    const held = ['Spine', 'Spine1', 'Spine2', 'Head', 'LeftArm', 'LeftForeArm'].filter(k => b[k]).map(k => ({ b: b[k], q: b[k].quaternion.clone() }));
    const act = (u, name) => { let a = ch[u].acts.get(name); if (!a) { const c = clips[name]; if (!c) { console.warn('mocap: no clip', name); return null; } a = mix.clipAction(split(retarget(c, root), r)[u]); a.setLoop(meta[name].loop ? THREE.LoopRepeat : THREE.LoopOnce); a.clampWhenFinished = true; a.nm = name; ch[u].acts.set(name, a); } return a; };
    // the weights are eased here, not by the mixer: they always sum to 1, so a fade that is cut short by another one never dips to the T-pose
    function go(u, name, { fade = .18, speed = 1, restart = false, phase } = {}) { const c = ch[u], a = act(u, name); if (!a) return; if (c.cur === a && !restart) { a.timeScale = speed; return; } const fresh = c.cur !== a; if (c.cur === a && restart) { a.time = 0; a.paused = false; a.enabled = true; a.play(); a.timeScale = speed; return; }
      for (const x of c.acts.values()) x.w0 = x.isRunning() || x.w > 0 ? x.w || 0 : 0; if (fresh && !(a.w > .05 && meta[name].loop)) { a.reset(); a.time = meta[name].loop ? (phase ?? F(8)) * a.getClip().duration : 0; } a.enabled = true; a.paused = false; a.timeScale = speed; a.play(); a.w ??= 0; c.cur = a; c.fade = Math.max(fade, 1e-3); c.f = 0; if (fade <= 0) c.f = 1; }
    const phase = () => { const a = ch[0].cur; return a && meta[a.nm].phase !== undefined ? a.time / a.getClip().duration - meta[a.nm].phase : null; };
    const man = { root, mixer: mix, bones: b, near: true, dead: false, get clip() { return legs; }, get upperClip() { return up; }, get time() { return ch[0].cur?.time ?? 0; },
      play(name, p = {}) { if (AIMS[name] && p.legsKeep) return man.upper(name, p); legs = name; man.then = p.then; const s = (p.speed ?? 1) * (meta[name]?.loop ? jit : 1); go(0, name, { ...p, speed: s }); if (!up) go(1, name, { ...p, speed: s, phase: undefined }), sync(); return man; },
      move(mps, p = {}) { const M = p.wade ? 'Wade' : p.crouch ? (mps < .3 ? 'Crouch' : 'CrouchRun') : mps < .25 ? gaits.idle : mps < (legs === gaits.sprint ? 4.2 : 4.7) ? gaits.run : gaits.sprint, m = meta[M], leg = r.scale * (root.scale.y || 1);
        const s = m.speed ? clamp(mps / (m.speed * leg), .45, 1.9) : jit; if (M !== legs) { const f = phase(), pp = f === null || m.phase === undefined ? undefined : (((f + m.phase) % 1) + 1) % 1; const fd = p.fade ?? (M === 'Wade' || legs === 'Wade' ? .45 : .3); legs = M; man.then = null; go(0, M, { fade: fd, speed: s, phase: pp }); if (!up) { go(1, M, { fade: fd, speed: s, phase: pp }); sync(); } } else for (const c of ch) if (c.cur?.nm === M) c.cur.timeScale = s; return man; },
      upper(name, p = {}) { if (name === up && !p.restart) return man; up = name; man.upThen = p.then; go(1, name || legs, { fade: .16, ...p }); if (!name) { ch[1].cur.timeScale = ch[0].cur.timeScale; sync(); } return man; },
      aim(y, p = 0) { ay = clamp(y, -1.2, 1.2); ap = clamp(p, -.8, .8); if (!up) man.upper('Aim'); return man; },
      fire() { if (man.dead) return; aimT = 1.2; man.upper('Fire', { fade: .05, restart: true, then: 'Aim' }); return man; },
      hit(k = 1) { hitT = 0; hitS = k * (F(t) < .5 ? -1 : 1); return man; }, look(y, p = 0) { ly = y; lp = p; return man; },
      die(dx = 0, dz = 0) { if (man.dead) return; man.dead = true; up = null; v1.set(0, 0, 1).transformDirection(root.matrixWorld); const f = v1.x * dx + v1.z * dz, s = Math.abs(v1.x * dz - v1.z * dx); man.play(s > Math.abs(f) * 1.6 ? 'FallSide' : f > 0 ? 'HitFall' : 'FallBack', { fade: .14, speed: .92 + .2 * F(9) }); return man; },
      reset() { man.dead = false; up = null; uw = 0; hitT = 9; for (const e of held) e.b.quaternion.copy(e.q); mix.stopAllAction(); for (const c of ch) { c.cur = null; for (const a of c.acts.values()) a.w = 0; } man.play(gaits.idle, { fade: 0 }); if (rifle && rifle.parent !== b.RightHand) man.attachRifle(rifle); return man; },
      attachRifle(obj) { rifle = obj; b.RightHand.add(obj); q1.copy(r.rest.RightHand.off).invert(); obj.position.copy(rP).applyQuaternion(q1); obj.quaternion.copy(q1).multiply(rQ); const s = b.RightHand.getWorldScale(v1).x / (root.getWorldScale(v2).x || 1); obj.position.divideScalar(s); obj.scale.setScalar(1 / s); return man; },
      dropRifle(to) { if (rifle && rifle.parent) (to || root.parent).attach(rifle); return rifle; },
      update(dt) { if (!man.near) { acc += dt; if (skip ^= 1) return; dt = acc; acc = 0; } t += dt;
        for (const c of ch) if (c.cur) { if (c.f < 1) c.f = Math.min(1, c.f + dt / c.fade); const e = c.f * c.f * (3 - 2 * c.f); for (const a of c.acts.values()) { a.w = a === c.cur ? (a.w0 || 0) + (1 - (a.w0 || 0)) * e : (a.w0 || 0) * (1 - e); if (a === c.cur && c.f >= 1) a.w = 1; if (a.w < 1e-3 && a !== c.cur) { if (a.enabled) { a.stop(); a.enabled = false; } } else a.setEffectiveWeight(a.w); } }
        for (const e of held) e.b.quaternion.copy(e.q); mix.update(dt); for (const e of held) e.q.copy(e.b.quaternion); const L = ch[0].cur, U = ch[1].cur; if (up && AIMS[up] && aimT > 0 && (aimT -= dt) <= 0 && man.autoLower) man.upper(null);
        if (up && !meta[up].loop && U && U.time >= U.getClip().duration - 1e-3) man.upper(man.upThen || null, { restart: true }); if (L && man.then && !meta[L.nm].loop && L.time >= L.getClip().duration - 1e-3) { const n = man.then; man.then = null; man.play(n); }
        post(dt); } };
    function sync() { const a = ch[0].cur, c = ch[1].cur; if (a && c && a.nm === c.nm) { c.time = a.time; c.timeScale = a.timeScale; } }
    const addW = (k, x, y, z) => { const B = b[k]; if (!B) return; root.getWorldQuaternion(qr); q1.setFromEuler(E.set(x, y, z)); q2.copy(qr).multiply(q1).multiply(q3.copy(qr).invert()); B.getWorldQuaternion(q1); q1.premultiply(q2); setWorld(B, q1); };
    function post(dt) {
      const aimOn = up && AIMS[up] || AIMS[legs] ? 1 : 0; uw += (aimOn - uw) * Math.min(1, dt * 9); if (man.dead) uw = 0; root.updateWorldMatrix(true, false); if (!man.near && uw < .01) return; b.Hips.updateWorldMatrix(false, true);
      if (uw > .01) { // the torso keeps its aim in the man's own frame, whatever the hips do below it
        root.getWorldQuaternion(qr); b.Hips.getWorldQuaternion(q1); q2.copy(qr).multiply(aimHips).multiply(r.rest.Hips.off); q2.multiply(q1.invert()); /* world turn that puts the hips where Aim had them */ E.set(-ap, ay, 0, 'YXZ'); q1.setFromEuler(E); E.order = 'XYZ'; q3.copy(qr).multiply(q1).multiply(wq0 = (wq0 || new Q()).copy(qr).invert()); q2.premultiply(q3); q1.identity().slerp(q2, uw); b.Spine.getWorldQuaternion(q2).premultiply(q1); setWorld(b.Spine, q2); b.Spine.updateWorldMatrix(false, true); }
      if (man.dead || !man.near) return;
      addW('Spine1', nod, 0, tilt); if (hitT < .6) { hitT += dt; const h = Math.exp(-hitT * 7) * Math.sin(Math.min(hitT * 16, PI * 2)); addW('Spine', -.22 * h, .28 * h * hitS, 0); addW('Spine2', -.22 * h, .34 * h * hitS, 0); addW('Head', .25 * h, -.2 * h * hitS, 0); }
      const k = 1 - uw; addW('Head', lp + k * .05 * Math.sin(t * .9 + ph0), k * (ly + .16 * Math.sin(t * .53) * Math.sin(t * .31 + 1)), 0); b.Spine1.updateWorldMatrix(false, true);
      const U = ch[1].cur, want = rifle && rifle.parent === b.RightHand && U && meta[U.nm].rifle && U.nm !== 'Reload' ? 1 : 0; rw += (want - rw) * Math.min(1, dt * 10); if (o.ik !== false && rw > .02 && rifle) { rifle.updateWorldMatrix(false, false); const s = root.getWorldScale(v1).x; v1.setFromMatrixPosition(rifle.matrixWorld); rifle.getWorldQuaternion(q1); const T = man._t ||= new V(); T.copy(fore).multiplyScalar(s).applyQuaternion(q1).add(v1); ik(b.LeftArm, b.LeftForeArm, b.LeftHand, T, rw); }
    }
    man.dispose = () => { mix.stopAllAction(); mix.uncacheRoot(root); men.delete(man); }; man.play(gaits.idle, { fade: 0 }); if (o.rifle) man.attachRifle(o.rifle); if (!o.manual) men.add(man); return man;
  }
  const api = { clips, meta, retarget, controller, rifleInHand, update(dt) { for (const m of men) m.update(dt); } };
  if (opts.demo) await demo(ctx, api, opts); return api;
}

// opts.demo: a line of men for tests. { demo:[{ clip, upper, mps, t }], model, gap }
async function demo(ctx, api, o) {
  const { clone } = await import('three/addons/utils/SkeletonUtils.js'), g = await ctx.glb(o.model || '/assets/soldier/soldier.glb'), grp = api.group = new THREE.Group(), n = o.demo.length, per = o.per || n, mat = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: .6 });
  o.demo.forEach((d, i) => { const m = clone(g.scene), h = new THREE.Group(); h.add(m); h.position.set((i % per - (per - 1) / 2) * (o.gap || 1.2), 0, -Math.floor(i / per) * (o.row || 2)); h.rotation.y = d.yaw ?? o.yaw ?? 0; m.traverse(x => { if (x.isMesh) { x.castShadow = true; x.frustumCulled = false; } }); grp.add(h);
    const rf = new THREE.Group(), bx = (x, y, z, a, b, c) => { const e = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), mat); e.position.set(x, y, z); e.castShadow = true; rf.add(e); }; bx(0, .045, .12, .04, .05, .62); bx(0, .06, .55, .018, .018, .5); bx(0, 0, -.2, .035, .1, .24); bx(0, -.03, 0, .03, .09, .035);
    const r = api.controller(m, { seed: d.seed ?? i, ik: o.ik }); if (!d.bare && api.meta[d.upper || d.clip || 'Run'].rifle) r.attachRifle(rf); if (d.mps !== undefined) r.move(d.mps, d); else r.play(d.clip, { fade: 0 }); if (d.upper) r.upper(d.upper, { fade: 0 }); if (d.aim) r.aim(...d.aim); if (d.t !== undefined) { for (let k = 0; k < Math.round(d.t * 30); k++) r.update(1 / 30); r.update = () => {}; } });
}
