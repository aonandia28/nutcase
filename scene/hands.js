// HANDS: first-person gloved arms, rifle and shoulder launcher (visual props). Files: assets/hands/{arm,rifle,launcher}.glb
// create(ctx, opts)  opts: { pose:'grip', wet:0..1 (rain sheen), armTint:1.6 (glove and sleeve brightness), rig:{pos:[0,-.255,-.13], rx:.085, s:.92} } the resting transform of the camera rig that carries mg + hands.
// returns {
//   group            same local frame as mg.group (barrel -z, grips x +-0.075 z -0.334). Everything else is posed in view space through opts.rig.
//   setPose(name, instant)  'grip' (spade grips) | 'launcher' | 'rifle' (low ready) | 'run' (sprint, rifle across the body). Old pose drops out of view, the new one comes up (0.45 s).
//   update(dt, s)    reads s.fire, s.kick, s.shake, s.ax, s.ay, s.jam, optional s.phase (stride, PI per step) and s.speed (0..1, default 1)
//   fire(reload)     launcher: recoil, rocket leaves the tube, left hand loads the next in `reload` s (default 1.35, under 0.6 = quick refill without the hand). rifle: one recoil.
//   stumble(seconds) trip: weapon drops and rolls, left hand reaches out, recovers (default 0.9)
//   muzzle, back     Object3D at the front of the current weapon and at the launcher's rear bell (for flash and back-blast)
//   setWet(0..1), busy() true while swapping or loading, materials {arm,rifle,launcher,rocket}, dispose() }
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
const RIG = {"FL":0.26,"UL":0.28,"bones":[{"name":"upper","parent":-1,"pos":[0.0,0.0,0.54],"axis":null},{"name":"fore","parent":0,"pos":[0.0,0.0,0.26],"axis":null},{"name":"hand","parent":1,"pos":[0.0,0.0,0.0],"axis":null},{"name":"thumb-metacarpal","parent":2,"pos":[-0.02803,-0.01916,-0.03596],"axis":[-0.0733,0.8622,-0.5012]},{"name":"thumb-phalanx-proximal","parent":3,"pos":[-0.04496,-0.03431,-0.05922],"axis":[0.1528,0.8665,-0.4752]},{"name":"thumb-phalanx-distal","parent":4,"pos":[-0.06691,-0.04371,-0.08312],"axis":[-0.0537,0.8893,-0.4541]},{"name":"index-finger-phalanx-proximal","parent":2,"pos":[-0.02355,-0.00732,-0.08855],"axis":[0.9979,0.0641,0.0128]},{"name":"index-finger-phalanx-intermediate","parent":6,"pos":[-0.02202,-0.01055,-0.13375],"axis":[0.9987,0.0104,0.0508]},{"name":"index-finger-phalanx-distal","parent":7,"pos":[-0.02069,-0.01277,-0.15792],"axis":[0.9946,-0.0171,0.1027]},{"name":"middle-finger-phalanx-proximal","parent":2,"pos":[-0.00173,-0.00254,-0.09165],"axis":[0.9949,-0.0134,0.0995]},{"name":"middle-finger-phalanx-intermediate","parent":9,"pos":[0.00264,-0.00702,-0.13812],"axis":[0.9895,-0.03,0.1415]},{"name":"middle-finger-phalanx-distal","parent":10,"pos":[0.00569,-0.00979,-0.16536],"axis":[0.9865,-0.1004,0.1295]},{"name":"ring-finger-phalanx-proximal","parent":2,"pos":[0.01747,-0.00653,-0.08469],"axis":[0.9668,-0.0898,0.2391]},{"name":"ring-finger-phalanx-intermediate","parent":12,"pos":[0.02676,-0.01088,-0.12631],"axis":[0.9468,-0.1523,0.2835]},{"name":"ring-finger-phalanx-distal","parent":13,"pos":[0.03319,-0.01417,-0.15189],"axis":[0.9651,-0.1711,0.1983]},{"name":"pinky-finger-phalanx-proximal","parent":2,"pos":[0.03505,-0.01369,-0.0739],"axis":[0.9446,-0.2247,0.2394]},{"name":"pinky-finger-phalanx-intermediate","parent":15,"pos":[0.04237,-0.01812,-0.1074],"axis":[0.8951,-0.2841,0.3437]},{"name":"pinky-finger-phalanx-distal","parent":16,"pos":[0.04895,-0.02097,-0.1264],"axis":[0.9237,-0.2912,0.2491]}],"tips":[[-0.0779,-0.04891,-0.09168],[-0.01943,-0.01216,-0.16942],[0.0073,-0.00876,-0.17741],[0.03552,-0.01494,-0.16357],[0.05193,-0.02176,-0.13791]]};
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), ease = (x, a = 0, b = 1) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }, damp = (k, dt) => 1 - Math.exp(-k * dt);
const B = RIG.bones, IX = Object.fromEntries(B.map((b, i) => [b.name, i])), HAND = IX.hand, X = V(1, 0, 0), FWD = V(0, 0, -1);
const FING = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'].map((f, k) => ({ j: (k ? ['proximal', 'intermediate', 'distal'].map(s => `${f}-phalanx-${s}`) : ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal']).map(n => IX[n]), tip: V(...RIG.tips[k]) }));
FING.forEach(f => { f.ax = f.j.map(i => V(...B[i].axis).normalize()); f.p = f.j.map(i => V(...B[i].pos)); });
const RAD = [[0.013, 0.012, 0.0105], [0.0112, 0.0102, 0.0092], [0.0114, 0.0104, 0.0094], [0.0108, 0.0098, 0.009], [0.0096, 0.0088, 0.0082]];

// distance from p to a weapon part, in hand space: [ax,ay,az, bx,by,bz, r] capsules
const seg = (p, c) => { const a = V(c[0], c[1], c[2]), d = V(c[3], c[4], c[5]).sub(a), t = clamp(p.clone().sub(a).dot(d) / Math.max(1e-9, d.lengthSq()), 0, 1); return p.distanceTo(a.addScaledVector(d, t)) - c[6]; };
// close the fingers of a right hand around capsules (hand space) until they touch
function grasp(caps, { opp = 0.5, spread = 0, open = 0, over = {} } = {}) {
  const out = []; for (let k = 0; k < 5; k++) {
    const f = FING[k], a = [0, 0, 0], max = k ? [1.45, 1.75, 1.05] : [0.55, 0.75, 1.0], lock = [0, 0, 0], q0 = new THREE.Quaternion();
    if (k) q0.setFromAxisAngle(V(0, 1, 0), spread * (2.4 - k)); else q0.setFromAxisAngle(FWD, -opp);
    const fk = () => { const P = [f.p[0].clone()], q = q0.clone(); for (let j = 0; j < 3; j++) { q.multiply(new THREE.Quaternion().setFromAxisAngle(f.ax[j], -a[j])); P.push((j < 2 ? f.p[j + 1] : f.tip).clone().sub(f.p[j]).applyQuaternion(q).add(P[j])); } return P; };
    const hit = j => { const P = fk(); for (const t of j ? [0.35, 0.65, 1] : k ? [0.55, 0.8, 1] : [0.8, 1]) { const p = P[j].clone().lerp(P[j + 1], t); for (const c of caps) if (seg(p, c) < RAD[k][j] - 0.0012) return true; } return false; };
    if (over[k]) over[k].forEach((v, j) => { a[j] = v; }); else {
      for (let n = 0; n < 160; n++) { let moved = 0; for (let j = 0; j < 3; j++) { if (lock[j]) continue; const st = (j === 1 ? 0.03 : j ? 0.018 : 0.02), was = a[j]; if (was + st > max[j]) { lock[j] = 1; continue; } a[j] += st; let bad = -1; for (let m = j; m < 3; m++) if (hit(m)) { bad = m; break; } if (bad >= 0) { a[j] = was; for (let m = 0; m <= bad; m++) lock[m] = 1; if (bad > j) lock[j] = 1; } else moved = 1; } if (!moved) break; }
      if (open) for (let j = 0; j < 3; j++) a[j] *= 1 - open; }
    out.push({ q0, a });
  }
  return out;
}
// socket: where the wrist goes to hold a bar. All in the weapon frame as if the hand were the right one.
// P point on the bar axis, th direction of the thumb side along the bar, palm direction the palm faces, r radius, skew rotation of the bar across the palm
function hold(P, th, palm, r, o = {}) {
  const y = palm.clone().negate().normalize(), x = th.clone().negate(); x.addScaledVector(y, -x.dot(y)).normalize(); const z = V().crossVectors(x, y), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), o.skew || 0)), an = V(o.ax ?? 0.002, -(0.0215 + r), o.az ?? -0.074), pos = P.clone().sub(an.clone().applyQuaternion(q)), iq = q.clone().invert();
  const toH = p => p.clone().sub(pos).applyQuaternion(iq), caps = (o.caps || [[...P.clone().addScaledVector(th, 0.09).toArray(), ...P.clone().addScaledVector(th, -0.09).toArray(), r]]).map(c => [...toH(V(c[0], c[1], c[2])).toArray(), ...toH(V(c[3], c[4], c[5])).toArray(), c[6]]);
  return { pos, q, f: grasp(caps, o) };
}
const mirP = p => p.clone().setX(-p.x);

export async function create(ctx, opts = {}) {
  const base = ctx.base ?? '/', load = n => ctx.glb(`${base}assets/hands/${n}.glb`), [ga, gr, gl] = await Promise.all(['arm', 'rifle', 'launcher'].map(load)), rc = { pos: [0, -0.255, -0.13], rx: 0.085, s: 0.92, ...(opts.rig || {}) };
  const group = new THREE.Group(), view = new THREE.Group(), materials = {}; group.name = 'hands'; group.add(view);
  const rigM = new THREE.Matrix4().compose(V(...rc.pos), new THREE.Quaternion().setFromAxisAngle(X, rc.rx), V(rc.s, rc.s, rc.s)); rigM.clone().invert().decompose(view.position, view.quaternion, view.scale);
  const own = (o, n) => o.traverse(m => { if (!m.isMesh) return; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; const M = materials[n] ||= m.material.clone(); m.material = M; for (const t of [M.map, M.normalMap, M.roughnessMap, M.aoMap]) if (t) t.anisotropy = 8; });
  // weapons, posed in view space
  const mkW = () => { const g = new THREE.Group(); view.add(g); return g; }, rifle = mkW(), launcher = mkW(), rocket = new THREE.Group(); launcher.add(rocket);
  { const o = gr.scene.clone(true); own(o, 'rifle'); rifle.add(o); const l = gl.scene.clone(true), k = l.getObjectByName('rocket'); k.removeFromParent(); own(l, 'launcher'); own(k, 'rocket'); launcher.add(l); rocket.add(k); }
  const muzzle = new THREE.Object3D(), back = new THREE.Object3D(); back.position.set(0, 0, 0.33); launcher.add(back); rifle.add(muzzle);
  // arms: one right arm, the left one is its mirror
  const arms = [1, -1].map(s => {
    const root = new THREE.Group(); root.scale.x = s; view.add(root); const o = SkeletonUtils.clone(ga.scene); own(o, 'arm'); root.add(o); const b = B.map(x => o.getObjectByName(x.name) || o.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(x.name)));
    return { s, root, b, pos: V(), q: new THREE.Quaternion(), f: FING.map(() => ({ q0: new THREE.Quaternion(), a: [0, 0, 0] })), sh: V(0.19, -0.27, 0.12), el: V(0.55, -1, 0.15) };
  });

  // ---------- sockets. index 0 = right hand, 1 = left hand (mirrored space)
  const up = V(0, 1, 0), mg = { r: 0.0195, y: -0.030, z: -0.334 };
  const spade = () => { const P = V(0.075, mg.y, mg.z); return hold(P, V(-0.06, 1, -0.05).normalize(), V(-1, 0, 0.06), mg.r, { skew: 0.24, opp: 0.10, over: { 0: [0.02, 0.10, 0.22] }, caps: [[0.075, -0.08, mg.z, 0.075, 0.05, mg.z, mg.r]] }); };
  const G0 = spade(), sock = {
    grip: [G0, G0],
    // rifle: right hand round the wrist of the stock, finger along the guard; left palm under the fore-end
    rifle: [hold(V(0.0, -0.014, 0.045), V(0, 0.72, -0.69).normalize(), V(-0.86, 0.45, 0.05), 0.0215, { skew: 0.0, opp: 0.45, az: -0.068, over: { 1: [0.62, 0.55, 0.25] }, caps: [[0, -0.022, 0.0, 0, -0.030, 0.09, 0.022], [0, -0.005, 0.0, 0, -0.012, 0.09, 0.018]] }),
      hold(V(0, 0.016, -0.300), V(0, 0, -1), V(0.22, 0.97, 0), 0.0275, { skew: 0.80, opp: 0.25, az: -0.070, caps: [[0, 0.010, -0.42, 0, 0.006, -0.18, 0.0245], [0, 0.034, -0.42, 0, 0.034, -0.18, 0.0225]] })],
    launcher: [hold(V(0, -0.118, -0.192), V(0, 1, -0.2).normalize(), V(-1, 0, -0.10), 0.0195, { skew: 0.10, opp: 0.35, over: { 1: [0.42, 0.72, 0.42] }, caps: [[0, -0.05, -0.197, 0, -0.17, -0.18, 0.019]] }),
      hold(V(0, -0.115, -0.441), V(0, 1, 0), V(-0.97, 0, -0.24), 0.0195, { skew: 0.10, opp: 0.35, caps: [[0, -0.05, -0.44, 0, -0.17, -0.444, 0.019]] })],
    rocket: hold(V(0, 0, -0.80), V(0.0, 0.1, -1).normalize(), V(-0.50, 0.86, 0), 0.0445, { skew: -0.25, opp: 0.1, az: -0.072, caps: [[0, 0, -1.0, 0, 0, -0.6, 0.044]] }),
    brace: { pos: V(0.16, -0.20, -0.36), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.35, 0.2)), f: grasp([], { opp: 0.1, spread: 0.07, over: { 0: [0.05, 0.1, 0.1], 1: [0.12, 0.2, 0.12], 2: [0.1, 0.22, 0.12], 3: [0.14, 0.25, 0.14], 4: [0.16, 0.25, 0.14] } }) }
  };

  // ---------- state
  let cur = 'grip', next = null, swap = 1, t = 0, phase = 0, jolt = 0, load_ = 9, loadT = 1.35, armed = true, trip = 9, tripT = 0.9, fireK = 0, runK = 0; const spr = { k: 0, v: 0 }, lag = { x: 0, y: 0, ax: null, ay: 0 };
  const weapon = { p: V(), e: new THREE.Euler(0, 0, 0, 'YXZ'), q: new THREE.Quaternion(), m: new THREE.Matrix4() }, one = V(1, 1, 1), tp = V(), tq = new THREE.Quaternion(), tm = new THREE.Matrix4(), ts = V(), D = V(), Yv = V(), Zv = V(), Xv = V(), S = V(), E = V(), H = V(), F = V(), qU = new THREE.Quaternion(), qF = new THREE.Quaternion(), qa = new THREE.Quaternion(), wp = V(), wq = new THREE.Quaternion();
  const isL = n => n === 'launcher', isR = n => n === 'rifle' || n === 'run', kind = n => (isR(n) ? 'rifle' : n);
  const look = (q, dir, y) => { Zv.copy(dir).negate().normalize(); Xv.crossVectors(y, Zv).normalize(); Yv.crossVectors(Zv, Xv); return q.setFromRotationMatrix(tm.makeBasis(Xv, Yv, Zv)); };
  const UL = RIG.UL, FL = RIG.FL, REACH = (UL + FL) * 0.985;

  // wrist target of arm a from a socket on a transform given in view space
  function toArm(a, sk, p, q, s, outP, outQ) {
    if (a.s < 0) { tp.set(-p.x, p.y, p.z); tq.set(q.x, -q.y, -q.z, q.w); } else { tp.copy(p); tq.copy(q); }
    outP.copy(sk.pos).multiplyScalar(s).applyQuaternion(tq).add(tp); outQ.copy(tq).multiply(sk.q);
  }
  function solve(a, k) {
    // two-bone reach. A shoulder is never in view, so it may slide forward when the target is far
    S.copy(a.sh); F.set(0, 0, 1).applyQuaternion(a.q); D.copy(a.pos).sub(S); let d = D.length(); if (d > REACH) { S.addScaledVector(D, (d - REACH) / d); d = REACH; } D.copy(a.pos).sub(S).normalize(); d = clamp(d, 0.12, REACH);
    const c = clamp((UL * UL + d * d - FL * FL) / (2 * UL * d), -1, 1); ts.copy(a.pos).addScaledVector(F, FL).sub(S).normalize().multiplyScalar(0.9).addScaledVector(a.el, 0.45); H.copy(ts).addScaledVector(D, -ts.dot(D)).normalize(); E.copy(S).addScaledVector(D, UL * c).addScaledVector(H, UL * Math.sqrt(1 - c * c));
    // a wrist bends about 40 degrees at most: past that the whole arm swings round instead
    ts.copy(E).sub(a.pos).normalize(); const w = Math.acos(clamp(ts.dot(F), -1, 1)); if (w > 0.66) { const k2 = 0.66 / w, sn = Math.sin(w); D.copy(F).multiplyScalar(Math.sin((1 - k2) * w) / sn).addScaledVector(ts, Math.sin(k2 * w) / sn).multiplyScalar(FL).add(a.pos); S.add(D).sub(E); E.copy(D); }
    H.set(0, 1, 0).applyQuaternion(a.q); D.copy(a.pos).sub(E).normalize(); H.addScaledVector(D, -H.dot(D)); if (H.lengthSq() < 1e-4) H.set(0, 1, 0); H.normalize(); look(qF, D, H); ts.copy(H); D.copy(E).sub(S).normalize(); ts.addScaledVector(D, -ts.dot(D)).normalize(); look(qU, D, ts);
    a.b[0].position.copy(S); a.b[0].quaternion.copy(qU); a.b[1].quaternion.copy(qU).invert().multiply(qF); a.b[HAND].quaternion.copy(qF).invert().multiply(a.q);
    for (let i = 0; i < 5; i++) { const f = FING[i], g = a.f[i]; for (let j = 0; j < 3; j++) { qa.setFromAxisAngle(f.ax[j], -(g.a[j] + (i ? k * (j === 0 ? 0.03 : 0.045) : 0))); const b = a.b[f.j[j]]; j ? b.quaternion.copy(qa) : b.quaternion.copy(g.q0).multiply(qa); } }
  }
  const fingers = (a, f, k) => { for (let i = 0; i < 5; i++) { a.f[i].q0.slerp(f[i].q0, k); for (let j = 0; j < 3; j++) a.f[i].a[j] += (f[i].a[j] - a.f[i].a[j]) * k; } };
  const n1 = x => Math.sin(x) * 0.6 + Math.sin(x * 2.17 + 1.3) * 0.3 + Math.sin(x * 4.31 + 0.4) * 0.1;

  function show(n) { rifle.visible = isR(n); launcher.visible = isL(n); if (isL(n)) { launcher.add(muzzle); muzzle.position.set(0, 0, -0.95); } else { rifle.add(muzzle); muzzle.position.set(0, 0.05, -0.76); } const f = isL(n) ? sock.launcher : isR(n) ? sock.rifle : sock.grip; arms.forEach((a, i) => fingers(a, f[i].f, 1)); }

  const api = {
    group, muzzle, back, materials, arms, sock, parts: { rifle, launcher, rocket, view },
    get pose() { return next || cur; }, busy: () => swap < 1 || load_ < 1,
    setPose(n, instant) { if (!['grip', 'rifle', 'launcher', 'run'].includes(n)) return; if (instant) { cur = n; next = null; swap = 1; runK = n === 'run' ? 1 : 0; load_ = 9; armed = true; trip = 9; spr.k = spr.v = 0; show(n); return; } if (n === (next || cur)) return; if (kind(n) === kind(cur) && !next) { cur = n; return; } next = n; if (swap >= 1) swap = 0; else if (swap > 0.42) swap = 1 - swap; },
    fire(reload = 1.35) { const n = next || cur; if (isL(n)) { spr.v += 5.2; armed = false; load_ = 0; loadT = Math.max(0.12, reload); } else if (isR(n)) spr.v += 2.2; else fireK = 1; },
    stumble(s = 0.9) { trip = 0; tripT = s; },
    setWet(k) { for (const n in materials) { const m = materials[n], c = n === 'arm' ? 0.22 : 0.10; m.roughness = 1 - k * (n === 'arm' ? 0.38 : 0.5); m.color.setScalar((n === 'arm' ? opts.armTint ?? 1.6 : 1.15) * (1 - k * c)); } },
    update(dt, s = {}) {
      dt = Math.min(dt, 0.05); t += dt; const shake = s.shake || 0, sp = s.speed ?? 1;
      if (swap < 1) { swap = Math.min(1, swap + dt / 0.45); if (next && swap >= 0.42) { cur = next; next = null; show(cur); armed = true; load_ = 9; } }
      const down = swap < 0.42 ? ease(swap, 0, 0.42) : 1 - ease(swap, 0.42, 1), D0 = down * down * (swap < 0.42 ? 1 : 1.0);
      runK += ((cur === 'run' ? 1 : 0) - runK) * damp(6, dt); if (s.phase !== undefined) phase = s.phase; else phase += dt * 11.4 * sp * Math.max(runK, 0.0);
      for (let i = 0; i < 2; i++) { spr.v += (-spr.k * 260 - spr.v * 21) * dt / 2; spr.k += spr.v * dt / 2; }
      fireK += ((s.fire || s.kick > 0.3 ? 1 : 0) - fireK) * damp(s.fire ? 30 : 9, dt); jolt = fireK * n1(t * 88);
      if (lag.ax === null) { lag.ax = s.ax || 0; lag.ay = s.ay || 0; } const vx = clamp(((s.ax || 0) - lag.ax) / Math.max(dt, 1e-3), -3, 3), vy = clamp(((s.ay || 0) - lag.ay) / Math.max(dt, 1e-3), -3, 3); lag.ax = s.ax || 0; lag.ay = s.ay || 0; lag.x += (vx - lag.x) * damp(8, dt); lag.y += (vy - lag.y) * damp(8, dt);
      if (trip < 1) trip = Math.min(1, trip + dt / tripT); const tr = trip < 1 ? ease(trip, 0, 0.22) * (1 - ease(trip, 0.5, 1)) : 0;
      let ld = 9; if (load_ < 1) { load_ = Math.min(1, load_ + dt / loadT); ld = load_; if (load_ >= 1) armed = true; }
      const br = Math.sin(t * 1.55), br2 = Math.sin(t * 0.83 + 1), sh = shake * shake * 0.012;
      const wx = sh * n1(t * 61), wy = sh * n1(t * 73 + 2);
      if (cur === 'grip') {
        // the gun is the parent: sockets sit on its grips, only the arms behind them move
        rigM.decompose(wp, wq, ts); const drop = D0;
        arms.forEach((a, i) => { const j = n1(t * 88 + i * 2.1) * fireK, sk = sock.grip[i]; toArm(a, sk, wp, wq, rc.s, a.pos, a.q); a.pos.y -= drop * 0.42; a.pos.z += drop * 0.16; a.pos.x += drop * 0.05; if (drop) { qa.setFromAxisAngle(X, -0.7 * drop); a.q.premultiply(qa); }
          a.sh.set(0.215 + 0.004 * j, -0.300 + 0.006 * j + 0.004 * br, 0.10 + 0.010 * fireK * (0.6 + 0.4 * n1(t * 88 + i))); a.el.set(0.85 + 0.05 * j, -0.75 + 0.08 * n1(t * 71 + i) * fireK, 0.1);
          fingers(a, sk.f, damp(18, dt)); const th = a.f[0]; th.a[1] += (0.16 * fireK) * damp(30, dt); th.a[2] += 0.10 * fireK * damp(30, dt); solve(a, 0.6 * fireK + 0.25 * drop * -4); });
        return;
      }
      if (isL(cur)) {
        const k = spr.k, q = ld < 1 && loadT >= 0.6 ? ease(ld, 0.02, 0.26) * (1 - ease(ld, 0.76, 1)) : 0, bump = ld < 1 ? Math.exp(-(((ld - 0.72) / 0.035) ** 2)) : 0;
        weapon.p.set(0.165 + 0.006 * lag.x + wx + 0.030 * q, -0.150 + 0.0035 * br + 0.10 * k + wy - 0.085 * q - D0 * 0.62, -0.125 + 0.36 * k + 0.30 * q + 0.02 * bump + D0 * 0.05);
        weapon.e.set(0.045 + 0.55 * k + 0.004 * br2 - 0.012 * lag.y + 0.20 * q - 0.02 * bump + D0 * 0.5, 0.105 - 0.014 * lag.x + 0.24 * q, -0.03 * q + 0.10 * k + 0.02 * lag.x); weapon.q.setFromEuler(weapon.e);
        launcher.position.copy(weapon.p); launcher.quaternion.copy(weapon.q);
        // the next rocket: up from below left, lined up, pushed home
        let hand = 0; if (ld < 1 && loadT >= 0.6) { const up_ = ease(ld, 0.26, 0.50), in_ = ease(ld, 0.52, 0.72); rocket.visible = ld > 0.27; rocket.position.set(-0.20 * (1 - up_), -0.46 * (1 - up_), -0.34 * (1 - in_) + 0.10 * (1 - up_)); rocket.rotation.set(-0.5 * (1 - up_), 0.3 * (1 - up_), 0.5 * (1 - in_)); hand = ease(ld, 0.03, 0.22) * (1 - ease(ld, 0.76, 0.95)); }
        else { rocket.visible = armed || ld > 0.7; rocket.position.set(0, 0, ld < 1 ? -0.2 * (1 - ease(ld, 0.7, 1)) : 0); rocket.rotation.set(0, 0, 0); }
        arms.forEach((a, i) => { toArm(a, sock.launcher[i], weapon.p, weapon.q, 1, a.pos, a.q); let f = sock.launcher[i].f; a.sh.set(i ? 0.20 : 0.24, -0.26 - D0 * 0.4, 0.10); a.el.set(i ? 0.5 : 0.8, -1, 0.05);
          if (i && hand > 0) { rocket.updateMatrix(); tm.compose(weapon.p, weapon.q, one).multiply(rocket.matrix).decompose(wp, wq, ts); toArm(a, sock.rocket, wp, wq, 1, S, qF); a.pos.lerp(S, hand); a.pos.y -= 0.16 * Math.sin(Math.PI * hand) * (hand < 1 ? 1 : 0); a.q.slerp(qF, hand); if (hand > 0.5) f = sock.rocket.f; }
          fingers(a, f, damp(14, dt)); solve(a, 0.3 * Math.max(0, k * 6)); });
        return;
      }
      // rifle: low ready <-> sprint, blended by runK
      const r = runK, c = Math.sin(phase), c2 = Math.cos(phase * 2), st = Math.abs(c), k = spr.k, foot = Math.exp(-6 * ((phase / Math.PI) % 1));
      weapon.p.set(0.105 + r * (0.010 + 0.024 * c) + 0.006 * lag.x + wx, -0.225 + 0.004 * br * (1 - r) + r * (-0.012 + 0.020 * c2 - 0.014 * foot) + 0.05 * k + wy - 0.24 * tr - D0 * 0.5, -0.300 + r * (0.012 * Math.cos(phase) - 0.01) + 0.45 * k + 0.05 * tr + D0 * 0.06);
      weapon.e.set(0.10 + 0.004 * br2 + r * (0.20 + 0.045 * c2 + 0.03 * foot) + 0.7 * k - 0.45 * tr - D0 * 0.8, 0.16 + r * (0.34 + 0.065 * c) - 0.012 * lag.x + 0.35 * tr, 0.05 + r * (0.16 - 0.075 * c) + 0.75 * tr + 0.02 * lag.x); weapon.q.setFromEuler(weapon.e);
      rifle.position.copy(weapon.p); rifle.quaternion.copy(weapon.q);
      arms.forEach((a, i) => { const sk = sock.rifle[i]; toArm(a, sk, weapon.p, weapon.q, 1, a.pos, a.q); a.sh.set(0.20 + 0.012 * r * c * (i ? -1 : 1), -0.27 + 0.012 * r * st - D0 * 0.3, 0.10 + 0.02 * r * c * (i ? 1 : -1)); a.el.set(0.9 + 0.12 * r * c, i ? -0.9 : -0.35, 0.1); let f = sk.f; if (i && tr > 0) { a.pos.lerp(sock.brace.pos, tr); a.q.slerp(sock.brace.q, tr); if (tr > 0.3) f = sock.brace.f; } fingers(a, f, damp(14, dt)); solve(a, 0.4 * r * foot); });
    },
    dispose() { for (const n in materials) materials[n].dispose(); }
  };
  api.setWet(opts.wet || 0); api.setPose(opts.pose || 'grip', true); api.update(0.016, {}); return api;
}
