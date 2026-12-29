/* The forest hawk, first boss. Red-tailed pattern, 98 bones, every flight feather on its own bone. Same scale as the old one: 6.5 m span, 3 m long.
 create(ctx) -> {
   group                 add to the scene. The module places it: origin = H.p (chest), nose along H.v, banks into turns.
   update(dt, H, s)      H = the game's own state { p, v, mode, t, hp } (mode 'circle' | 'warn' | 'dive' | 'leave' | 'gun'); s = { target: Vector3 the hawk is after (G.p, or the gun seat; default ctx.camera) }.
                         Everything is read from H, nothing is written to it: soar, power flight, stoop, then the talon strike by itself inside 9 m of the target.
                         In 'gun' mode the dive is H.t % 9 > 6.2, as in base.html. A drop in H.hp plays hit(), hp <= 0 plays die(), hp back above 0 resets.
   hit()                 flinch, open beak, 5 loose feathers. die(): limp tumble with a trail of feathers; keep moving H.p as dreamStep does, do NOT rotate the group yourself.
   shed(n)               n loose feathers. reset().
   anchors               { beak, talonL, talonR } Object3D. state: current pose name. pose: live numbers, for tests. force: name to lock a state ('soar','power','stoop','strike','leave','dead') or null.
   feathers              InstancedMesh of loose feathers. It must sit in world space, so add `feathers` to the scene as well (group.parent gets it automatically on the first update).
   dispose() } */
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
const { sin, cos, min, max, abs, PI, exp } = Math, D = PI / 180, clamp = (x, a, b) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const POSE = { //    fold elev amp  freq fan  tailP legs toes jaw  pitch finger rate
  soar:   { fold: .04, elev: .13, amp: 0,   freq: 1.5, fan: 1.45, tail: 0,    legs: 0, toes: 0, jaw: 0,   pitch: 0,    finger: .15, puff: 0, rate: 3 },
  power:  { fold: .10, elev: .08, amp: .72, freq: 2.1, fan: .95,  tail: .06,  legs: 0, toes: 0, jaw: .15, pitch: .10,  finger: .10, puff: 0, rate: 5 },
  leave:  { fold: .08, elev: .16, amp: .82, freq: 2.3, fan: 1.1,  tail: .10,  legs: .25, toes: .3, jaw: .3, pitch: .16, finger: .12, puff: 0, rate: 5 },
  stoop:  { fold: .66, elev: .05, amp: 0,   freq: 1,   fan: .32,  tail: 0,    legs: .12, toes: 0, jaw: .1, pitch: 0,    finger: .02, puff: 0, rate: 5 },
  strike: { fold: .12, elev: .78, amp: .10, freq: 3,   fan: 1.9,  tail: .62, legs: 1, toes: 1, jaw: 1,   pitch: -.75, finger: .22, puff: 1, rate: 9 },
  dead:   { fold: .42, elev: .35, amp: .28, freq: 1.3, fan: .8,   tail: .2,   legs: .5, toes: .4, jaw: .8, pitch: 0,   finger: .3,  puff: 1, rate: 4 } };
export async function create(ctx, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/hawk/', V3 = THREE.Vector3, Q = THREE.Quaternion;
  const [G, col, nor] = await Promise.all([ctx.glb(base + 'hawk.glb'), ctx.tex(base + 'hawk_col.webp', { srgb: true }), ctx.tex(base + 'hawk_n.webp', {})]);
  for (const t of [col, nor]) { t.flipY = false; t.anisotropy = 4; t.needsUpdate = true; }
  const ex = G.scene.userData, U = { uT: { value: 0 }, uFlexL: { value: 0 }, uFlexR: { value: 0 }, uFlut: { value: .012 }, uPuff: { value: 0 } };
  const mat = new THREE.MeshStandardMaterial({ map: col, normalMap: nor, normalScale: new THREE.Vector2(.8, -.8), roughness: 1, metalness: 0, vertexColors: true, alphaTest: .42, color: new THREE.Color(1.22, 1.16, 1.10) });
  // light through the vanes, wet eyes, horn gloss, alpha that keeps its coverage at a distance
  const light = s => { s.fragmentShader = s.fragmentShader
    .replace('#include <map_fragment>', '#include <map_fragment>\n { vec2 q = vMapUv * vec2(2048.0, 1024.0); float lod = max(0.0, 0.5 * log2(max(dot(dFdx(q), dFdx(q)), dot(dFdy(q), dFdy(q))))); diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.30 * lod)); }')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.74, 0.05, vAux.z);')
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      { vec3 thru = diffuseColor.rgb * (0.35 + 1.1 * diffuseColor.rgb) * vec3(1.25, 0.95, 0.66) * vAux.y;
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.directDiffuse += directionalLights[0].color * thru * 0.30 * saturate(dot(-normal, directionalLights[0].direction));
        #endif
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
          reflectedLight.indirectDiffuse += getIBLIrradiance(-geometryNormal) * thru * 0.28;
        #endif
        float eye = step(0.97, vAux.z); totalEmissiveRadiance += diffuseColor.rgb * eye * 0.05; }`)
    .replace('#include <common>', '#include <common>\nvarying vec4 vAux;'); };
  mat.onBeforeCompile = s => { Object.assign(s.uniforms, U); light(s);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 _aux; varying vec4 vAux; uniform float uT, uFlexL, uFlexR, uFlut, uPuff;')
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        { vAux = _aux; float s = _aux.w < 0.0 ? -1.0 : 1.0, x = _aux.x; vec3 up = objectNormal * s; float side = position.x > 0.0 ? uFlexL : uFlexR;
          transformed += up * (x * x * side + x * uFlut * sin(uT * 41.0 + abs(_aux.w) * 17.0 + x * 3.0)) + objectNormal * uPuff * 0.02 * step(0.005, x) * step(x, 0.03); }`); };
  mat.customProgramCacheKey = () => 'hawk';
  const group = new THREE.Group(), rig = clone(G.scene), bone = {}; let skin; rig.traverse(o => { if (o.isBone) bone[o.name] = o; if (o.isSkinnedMesh) skin = o; }); skin.material = mat; skin.castShadow = true; skin.receiveShadow = true; skin.frustumCulled = false; group.add(rig);
  // position.x is quantised: tell left from right by its middle
  const rest = {}; for (const k in bone) rest[k] = bone[k].position.clone();
  const anchor = (b, p) => { const o = new THREE.Object3D(); o.position.set(...p); bone[b].add(o); return o; }, anchors = { beak: anchor('head', [0, -.1, .5]), talonL: anchor('fooL', [0, -.03, .2]), talonR: anchor('fooR', [0, -.03, .2]) };
  const AX = new V3(1, 0, 0), AY = new V3(0, 1, 0), AZ = new V3(0, 0, 1), q1 = new Q(), q2 = new Q(), q3 = new Q(), qi = new Q(), v1 = new V3(), v2 = new V3(), M = new THREE.Matrix4(), Zero = new V3();
  // wing bones: absolute yaw from the parts list, bend and twist in body axes
  const place = (b, yaw, pyaw, bend, tw) => { b.quaternion.setFromAxisAngle(AY, -pyaw).multiply(q1.setFromAxisAngle(AZ, bend)).multiply(q2.setFromAxisAngle(AX, tw)).multiply(q3.setFromAxisAngle(AY, yaw)); };
  const A = ex.angles, ARM = ex.arm, FA = [76, -80, 86], P = { ...POSE.soar }, api = {}; let name = 'soar', ph = 0, T = 0, wob = 0, flinch = 0, dead = 0, hp = null, lastHit = -9, bank = 0, pitch = 0, burst = 0, nextBurst = 3, spin = new V3(), pv = new V3(), first = true, shedT = 0;
  const toe = []; for (const sd of ['L', 'R']) for (let i = 0; i < 4; i++) { const a = A[`toe${i}${sd}`] * D; toe.push([bone[`toe${i}${sd}`], bone[`tip${i}${sd}`], new V3(cos(a), 0, -sin(a)), i === 3]); }
  const L = { p: new V3(), yaw: 0, pit: 0 };
  function pose(dt) {
    const W = 2 * PI * P.freq; ph += dt * W; const amp = P.amp;
    for (const [sd, sg] of [['L', 1], ['R', -1]]) {
      const lag = dead ? sg * 1.1 : 0, c = sin(ph + lag), c2 = sin(ph - .75 + lag), up = max(0, cos(ph - .2 + lag)) * amp;      // wrist folds on the way up
      const f = clamp(P.fold + up * .42 + flinch * .35 + (dead ? .2 * sin(T * 3.1 + sg) : 0), 0, 1), h = lerp(ARM[0], FA[0], f), u = lerp(ARM[1], FA[1], f), n = lerp(ARM[2], FA[2], f);
      const yh = (h - ARM[0]) * D * sg, yu = (u - ARM[1]) * D * sg, yn = (n - ARM[2]) * D * sg, e = P.elev + amp * c * .78 + flinch * .25, droop = -.06 - .10 * P.fold;
      place(bone['hum' + sd], yh, 0, e * sg, amp * c2 * .18); place(bone['uln' + sd], yu, yh, (amp * c2 * .30 + droop * .5) * sg, 0); place(bone['han' + sd], yn, yu, (amp * c2 * .42 + droop + P.elev * .22) * sg, amp * cos(ph + lag) * -.25);
      const flex = P.finger - amp * cos(ph - .15 + lag) * .30; U['uFlex' + sd].value += (flex - U['uFlex' + sd].value) * min(1, dt * 18);
      for (let i = 0; i < 10; i++) { const k = 'P' + i + sd, a = lerp(A[k], 93 - i * .7, f ** .8), spread = (1 - f) * (P.finger - .1) * 4 * (i > 4 ? i - 4 : 0) * -.5; place(bone[k], (a + spread - A[k]) * D * sg, yn, sg * (P.finger * .05 * max(0, i - 4) * (1 - f)), 0); }
      for (let i = 0; i < 16; i++) { const k = 'S' + i + sd, a = lerp(A[k], 97 - i * .5, f); place(bone[k], (a - A[k]) * D * sg, yu, 0, 0); }
      const l = P.legs, tw = dead ? sin(T * 5 + sg * 2) * .4 : 0; bone['tib' + sd].quaternion.setFromAxisAngle(AX, lerp(1.18, -1.28, l) + tw).multiply(q1.setFromAxisAngle(AZ, sg * .16 * l)); bone['tar' + sd].quaternion.setFromAxisAngle(AX, lerp(.30, .10, l)); bone['foo' + sd].quaternion.setFromAxisAngle(AX, lerp(.75, -.30, l));
    }
    for (const [a, b, ax, hal] of toe) { const o = P.toes; a.quaternion.setFromAxisAngle(ax, lerp(.75, hal ? -.35 : -.22, o)); b.quaternion.setFromAxisAngle(ax, lerp(1.0, .22, o)); }
    for (let i = 0; i < 12; i++) { const k = 'T' + i, a = A[k]; bone[k].quaternion.setFromAxisAngle(AY, -a * (P.fan - 1) * D).multiply(q1.setFromAxisAngle(AZ, a * -.004 * P.fan)); }
    bone.tail.quaternion.setFromAxisAngle(AX, -P.tail).multiply(q1.setFromAxisAngle(AZ, -bank * .35 + (dead ? sin(T * 4) * .3 : .03 * sin(T * 1.3))));
    bone.body.position.y = rest.body.y - amp * sin(ph - .4) * .075; bone.jaw.quaternion.setFromAxisAngle(AX, .52 * max(P.jaw, flinch) * (dead ? 1 : .85 + .15 * sin(T * 31)));
    U.uFlut.value = .008 + .02 * P.puff + .012 * (name === 'stoop') + .02 * flinch; U.uPuff.value = P.puff * .6 + flinch; U.uT.value = T % 600;
  }
  function gaze(dt, tgt) { // the head stays level and locks on; the body moves under it
    let y = 0, p = 0; if (dead) { y = .5 * sin(T * 2.3); p = .6; } else { if (tgt) { group.updateMatrixWorld(); v1.copy(tgt); group.worldToLocal(v1).sub(rest.head); const d = Math.hypot(v1.x, v1.z); y = Math.atan2(v1.x, v1.z); p = -Math.atan2(v1.y, d); if (abs(y) > 2) y = Math.sign(y) * max(0, 3.1 - abs(y)) * .9; } }
    const k = 1 - exp(-7 * dt); L.yaw += (clamp(y, -1.25, 1.25) - L.yaw) * k; L.pit += (clamp(p, -.7, 1.15) - L.pit) * k; const roll = clamp(bank * .75, -.7, .7);
    bone.neck.quaternion.setFromAxisAngle(AY, L.yaw * .42).multiply(q1.setFromAxisAngle(AX, L.pit * .42)).multiply(q2.setFromAxisAngle(AZ, -roll * .4)); bone.head.quaternion.setFromAxisAngle(AY, L.yaw * .58).multiply(q1.setFromAxisAngle(AX, L.pit * .58)).multiply(q2.setFromAxisAngle(AZ, -roll * .6));
  }
  // ---- loose feathers
  const NF = opts.feathers ?? 56, fg = new THREE.PlaneGeometry(1, 1, 4, 2); { const p = fg.attributes.position, aux = new Float32Array(p.count * 4); for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, -.10 * x * x * 4 - .5 * y * y); aux[i * 4 + 1] = 1; } fg.setAttribute('_aux', new THREE.BufferAttribute(aux, 4)); fg.computeVertexNormals(); }
  const regs = ['c1', 'c2', 'u1', 'b2', 'b0', 'c0', 'p1', 's1', 't0'].map(k => ex.reg[k]), rg = new Float32Array(NF * 4), fm = mat.clone(); fm.vertexColors = false; fm.side = THREE.DoubleSide; fm.color.set(0xffffff);
  fm.onBeforeCompile = s => { light(s); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 _aux; attribute vec4 aReg; varying vec4 vAux;').replace('#include <uv_vertex>', '#include <uv_vertex>\n vAux = _aux; vMapUv = aReg.xy + vec2(uv.x, 1.0 - uv.y) * aReg.zw; vNormalMapUv = vMapUv;'); }; fm.customProgramCacheKey = () => 'hawk-loose';
  const feathers = new THREE.InstancedMesh(fg, fm, NF); fg.setAttribute('aReg', new THREE.InstancedBufferAttribute(rg, 4)); feathers.frustumCulled = false; feathers.visible = false;
  const fl = Array.from({ length: NF }, () => ({ on: 0, p: new V3(), v: new V3(), s: 1, w: .4, a: 0, b: 0, k: 1 })); M.makeScale(0, 0, 0); for (let i = 0; i < NF; i++) feathers.setMatrixAt(i, M); let fi = 0;
  const E = new THREE.Euler(), sc = new V3(), R = Math.random, rr = () => R() * 2 - 1;
  function shed(n = 5, big = .12) { for (let i = 0; i < n; i++) { const f = fl[fi], r = R() < big ? 6 + (R() * 3 | 0) : R() * 6 | 0; rg.set(regs[r], fi * 4); f.on = 7 + R() * 3; f.s = r > 5 ? .8 + R() * .3 : .17 + R() * .16; f.w = r > 5 ? .2 : .46; f.p.copy(group.position).add(v1.set(rr() * .5, rr() * .35, rr() * .5)); f.v.copy(pv).multiplyScalar(.35).add(v1.set(rr() * 3, rr() * 2 + .6, rr() * 3)); f.a = R() * 6.3; f.b = R() * 6.3; f.k = .7 + R() * .8; fi = (fi + 1) % NF; } fg.attributes.aReg.needsUpdate = true; feathers.visible = true; }
  function drift(dt) { let any = false; if (!feathers.visible) return; for (let i = 0; i < NF; i++) { const f = fl[i]; if (f.on <= 0) continue; f.on -= dt; any = true; f.b += dt * 2.6 * f.k; const sw = sin(f.b), g = ctx.height ? ctx.height(f.p.x, f.p.z) + .03 : -1e9, down = f.p.y <= g;
    if (!down) { const k = exp(-2.2 * dt); f.v.multiplyScalar(k); f.v.y -= (1 - k) * (.75 + .45 * abs(cos(f.b))); f.p.addScaledVector(f.v, dt); f.p.x += cos(f.a) * sw * dt * 1.1; f.p.z += sin(f.a) * sw * dt * 1.1; f.a += dt * .8 * f.k; } else f.p.y = g;
    E.set(-PI / 2 + (down ? 0 : sw * .7), 0, f.a, 'YXZ'); q1.setFromEuler(E); const z = f.on <= 0 ? 0 : f.s * min(1, f.on * 2); M.compose(f.p, q1, sc.set(z, z * f.w, z)); feathers.setMatrixAt(i, M); } feathers.instanceMatrix.needsUpdate = true; feathers.visible = any; }

  Object.assign(api, { group, feathers, anchors, pose: P, force: null, material: mat, get state() { return name; }, shed,
    hit() { if (T - lastHit < .08 || dead) return; lastHit = T; flinch = 1; wob = (R() < .5 ? -1 : 1) * (.5 + .4 * R()); shed(5); },
    die() { if (dead) return; dead = 1; spin.set(2.4, 1.1 * (R() < .5 ? -1 : 1), 2.0); flinch = 1; shed(22, .3); },
    reset() { dead = flinch = wob = 0; first = true; hp = null; for (const f of fl) f.on = min(f.on, .01); Object.assign(P, POSE.soar); },
    update(dt, H, s = {}) {
      T += dt; H ||= {}; const pos = H.p, vel = H.v; if (pos) group.position.copy(pos); if (group.parent && feathers.parent !== group.parent) group.parent.add(feathers);
      if (H.hp !== undefined) { if (hp !== null) { if (H.hp <= 0 && hp > 0) api.die(); else if (H.hp < hp) api.hit(); else if (H.hp > 0 && dead) api.reset(); } hp = H.hp; }
      const tgt = s.target || (ctx.camera && ctx.camera.getWorldPosition(v2)), d = tgt ? tgt.distanceTo(group.position) : 99;
      const diving = H.mode === 'gun' ? H.t % 9 > 6.2 : H.mode === 'dive';
      const want = api.force || (dead ? 'dead' : diving ? (d < 9 ? 'strike' : 'stoop') : H.mode === 'warn' ? 'power' : H.mode === 'leave' ? 'leave' : 'soar'); name = want; if (want === 'dead' && !dead) dead = 1;
      const to = POSE[want], k = 1 - exp(-to.rate * dt); for (const q in to) if (q !== 'rate') P[q] += (to[q] - P[q]) * k;
      if (want === 'soar') { if ((nextBurst -= dt) < 0) { burst = 1.6; nextBurst = 5 + R() * 5; } burst -= dt; P.amp += ((burst > 0 ? .5 : 0) - P.amp) * min(1, dt * 4); } if (want === 'strike' && d < 1.6) P.toes += (0 - P.toes) * min(1, dt * 25);
      flinch *= exp(-4.5 * dt); wob *= exp(-3.5 * dt);
      if (dead) { if (!api.still) { q1.setFromEuler(E.set(spin.x * dt, spin.y * dt, spin.z * dt, 'XYZ')); group.quaternion.multiply(q1); } if ((shedT -= dt) < 0) { shedT = .09 + R() * .1; shed(1, .3); } }
      else if (vel && vel.lengthSq() > .1) {
        v1.copy(vel).sub(pv).divideScalar(max(dt, 1e-3)); const sp = vel.length(), rx = -vel.z / sp, rz = vel.x / sp; const lat = first ? 0 : v1.x * rx + v1.z * rz; /* + = towards its own right */ bank += (clamp(lat / 14, -1.05, 1.05) - bank) * (1 - exp(-3 * dt)); pitch += (P.pitch - pitch) * (1 - exp(-8 * dt));
        v1.copy(vel); if (want === 'strike' && tgt) v1.normalize().add(v2.copy(tgt).sub(group.position).normalize().setY(-.15)); M.lookAt(v1, Zero, AY); qi.setFromRotationMatrix(M).multiply(q1.setFromAxisAngle(AZ, bank + wob)).multiply(q2.setFromAxisAngle(AX, pitch - flinch * .25)); first ? group.quaternion.copy(qi) : group.quaternion.slerp(qi, 1 - exp(-9 * dt)); pv.copy(vel); first = false; }
      pose(dt); gaze(dt, tgt && d < 60 ? (s.target || ctx.camera.getWorldPosition(v2)) : null); drift(dt);
    },
    dispose() { group.removeFromParent(); feathers.removeFromParent(); skin.geometry.dispose(); fg.dispose(); mat.dispose(); fm.dispose(); feathers.dispose(); col.dispose(); nor.dispose(); } });
  pose(0); return api;
}
