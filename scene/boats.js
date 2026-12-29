// BOATS: landing craft (1 draw call each + shadow) and two warships on the horizon (2 draw calls + 1 for smoke and gun flashes).
// create(ctx,{ships=true, autoFx=true, haze=.5}) -> { group (warships), spawn(o), update(dt,s), salvo(ship 0|1), ships:[{root,muzzles,funnels}], prewarm(n), uniforms:{tint,haze} }
// spawn({z, x=0, number=100..999, ramp=0, hurt=0}) -> boat, reused from a pool after dispose():
//   root        Group. Bow +z, waterline at y 0, real metres (10.9 x 3.3). The caller moves root; added to the scene by the caller or by spawn's `parent`.
//   ramp(0..1)  = setRamp. Target; the ramp falls with weight, bounces, and stops on the sand (ctx.height). rampSnap(v) sets it at once.
//   hurt(0..1)  = setDamage. Bullet holes, then char and embers spreading from the engine box. Fire and smoke start above 0.45.
//   sink(t?)    no argument: starts and plays by itself. With a number: shows second t (scrub). Breaks in two at 0.35 s, wreckage floats, settles on the sea bed.
//               While sinking the boat keeps its own height and heel, so a caller that also lowers root does no harm.
//   seats[12]   Vector3 in ROOT space for the feet of the crew (live: they follow pitch and heave). Rows front to back, port and starboard. gunners[2], helm: same.
//   anchors     { sprayL, sprayR, wake, engine, well, helmFire, smoke, rampTip, exit } Object3D, use getWorldPosition(). spray = bow at the waterline, wake = stern.
//   dispose()   back to the pool.
import * as THREE from 'three';
const { sin, cos, min, max, abs, PI, exp, random, atan2, asin, hypot } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (v, a, b) => min(b, max(a, v)), ease = (t, a, b) => { const k = clamp((t - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const HINGE = [0, .43, 5.24], RL = 1.72, TILT = -.13, NAMES = ['aft', 'fore', 'ramp', 'cabL', 'cabR', 'deb0', 'deb1', 'deb2', 'deb3', 'deb4', 'deb5', 'deb6', 'deb7', 'deb8'], SRC = { cabL: 'cable', cabR: 'cable', deb7: 'deb1', deb8: 'deb2' }, OFF = { cable: 8 };
for (let i = 0; i < 7; i++) OFF['deb' + i] = 11 + 3 * i;
// where the wreckage surfaces: x, z, spin, delay, how deep it floats
const DEB = [[1.9, -.9, .5, .4, -.01], [-2.4, .3, -.8, .5, -.02], [.6, 1.3, 1.1, .7, -.02], [-1.2, -2.0, .3, 1.6, .02], [2.7, 1.6, -.5, 1.2, -.12], [-.4, -.6, .4, .6, -.02], [3.1, -2.4, .9, 1.9, .0], [-3.2, -1.4, 1.3, .9, -.02], [-2.0, 2.4, -1.0, .8, -.02]];

export async function create(ctx, opts = {}) {
  const base = ctx.base ?? '/', A = base + 'assets/boats/', { ships: wantShips = true, autoFx = true, haze = .5 } = opts;
  const [gl, det, dig, cr, de, meta] = await Promise.all([ctx.glb(A + 'boat.glb'), ctx.tex(A + 'detail.webp', { repeat: 1 }), ctx.tex(A + 'digits.webp', {}), wantShips && ctx.glb(A + 'cruiser.glb'), wantShips && ctx.glb(A + 'destroyer.glb'), wantShips && fetch(A + 'ships.json').then(r => r.json())]);
  gl.scene.updateMatrixWorld(true); const src = {}; let mat0; gl.scene.traverse(o => { if (o.isMesh) { src[o.name] = o; mat0 ||= o.material; } });
  const flat = (o, dx = 0) => { const g = o.geometry, n = g.attributes.position.count, p = new Float32Array(n * 3), q = new Float32Array(n * 3), u = new Float32Array(n * 2), v = V(), nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld); for (let i = 0; i < n; i++) { v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(o.matrixWorld); p.set([v.x - dx, v.y, v.z], i * 3); v.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(nm).normalize(); q.set([v.x, v.y, v.z], i * 3); u.set([g.attributes.uv.getX(i), g.attributes.uv.getY(i)], i * 2); } return { p, q, u, n, ix: g.index.array }; };
  function merge(lo) {
    const L = NAMES.map((nm, b) => { const s = SRC[nm] || nm; return { b, ...flat(lo && src[s + '_lo'] || src[s], OFF[s] || 0) }; }), n = L.reduce((a, l) => a + l.n, 0), m = L.reduce((a, l) => a + l.ix.length, 0), g = new THREE.BufferGeometry(), at = (k, s, T = Float32Array) => { const a = new THREE.BufferAttribute(new T(n * s), s); g.setAttribute(k, a); return a.array; };
    const p = at('position', 3), q = at('normal', 3), u = at('uv', 2), bp = at('bp', 3), si = at('skinIndex', 4, Uint8Array), sw = at('skinWeight', 4, Uint8Array); g.attributes.skinWeight.normalized = true; const ix = n > 65535 ? new Uint32Array(m) : new Uint16Array(m); let o = 0, k = 0;
    for (const l of L) { p.set(l.p, o * 3); q.set(l.q, o * 3); u.set(l.u, o * 2); bp.set(l.p, o * 3); for (let i = 0; i < l.n; i++) { si[(o + i) * 4] = l.b; sw[(o + i) * 4] = 255; if (l.b > 2) bp[(o + i) * 3 + 1] += 20 + l.b; } for (let i = 0; i < l.ix.length; i++) ix[k + i] = l.ix[i] + o; o += l.n; k += l.ix.length; }
    g.setIndex(new THREE.BufferAttribute(ix, 1)); g.boundingSphere = new THREE.Sphere(V(0, .8, 0), 9); g.boundingBox = new THREE.Box3(V(-4.5, -3, -7), V(4.5, 4, 8)); return g;
  }
  const hiG = merge(false), loG = merge(true), aniso = ctx.tier ? 4 : 2; for (const t of [mat0.map, mat0.normalMap, mat0.roughnessMap]) if (t) t.anisotropy = aniso;
  const shared = { tint: { value: new THREE.Color(1, 1, 1) }, haze: { value: haze }, fogC: { value: new THREE.Color(.6, .65, .68) }, uT: { value: 0 } };
  function material() {
    const u = { uChar: { value: 0 }, uEmber: { value: 0 }, uHole: { value: 0 }, uWet: { value: .35 }, uNum: { value: V(1, 0, 4) }, uSeed: { value: 0 }, uDet: { value: det }, uDig: { value: dig }, uT: shared.uT, uTint: shared.tint };
    const m = new THREE.MeshStandardMaterial({ map: mat0.map, normalMap: mat0.normalMap, roughnessMap: mat0.roughnessMap, metalnessMap: mat0.metalnessMap, roughness: 1, metalness: 1, normalScale: new THREE.Vector2(1.5, 1.5) }); m.name = 'boat'; m.userData.u = u; m.customProgramCacheKey = () => 'boat1';
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 bp; varying vec3 vB, vBn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvB = bp; vBn = normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vB, vBn; uniform float uChar, uEmber, uHole, uWet, uT, uSeed; uniform vec3 uNum, uTint; uniform sampler2D uDet, uDig;
float bh(vec2 p){ p = fract(p * vec2(.1031, .1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.31); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec3 an = abs(vBn); vec2 duv = an.x > .62 ? vB.zy : an.y > .62 ? vB.xz : vB.xy; vec4 dA = texture2D(uDet, duv * 1.25), dB = texture2D(uDet, duv * .17 + uSeed * .137);
float body = step(vB.y, 3.), nz = dB.r, vd = length(vViewPosition), nearK = 1. - smoothstep(9., 30., vd);
diffuseColor.rgb *= uTint * (1. + (dA.r - .5) * .9 * (.35 + .65 * nearK)) * (.86 + .28 * nz);
// hull number, worn with the paint under it
if (body > .5 && an.x > .6 && abs(vB.x) > 1.18 && vB.z > 3.26 && vB.z < 4.70) { float w = vB.x > 0. ? 4.70 - vB.z : vB.z - 3.26; vec2 q = vec2(w / .48, (vB.y - .56 - (vB.z - 3.9) * .10) / .56); float i = floor(q.x), d = i < .5 ? uNum.x : i < 1.5 ? uNum.y : uNum.z;
  if (q.y > 0. && q.y < 1.) { float g = texture2D(uDig, vec2((d + clamp(fract(q.x), .02, .98)) / 10., q.y)).r, rst = smoothstep(1.15, 1.7, diffuseColor.r / max(diffuseColor.b, .004)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.60, .60, .56) * (.75 + .4 * dA.r), g * .88 * (1. - rst * .85) * smoothstep(.22, .42, dA.r + nz * .25)); } }
// bullet holes
float hole = 0., rim = 0.; if (uHole > .01 && an.y < .7 && body > .5) { vec2 c = duv / .36, id = floor(c), f = fract(c) - .5; float h1 = bh(id + uSeed * 7.), h2 = bh(id.yx + 19.7 + uSeed), h3 = bh(id * 1.7 + 5.1); if (h3 < uHole * .5) { float r = length(f - (vec2(h1, h2) - .5) * .7) * .36, R = .007 + .009 * h1; hole = 1. - smoothstep(R * .8, R, r); rim = (1. - smoothstep(R * 1.4, R * 2.3, r)) * (1. - hole); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .6, 1. - smoothstep(R * 2., R * 5., r)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.36, .34, .32), rim * .6); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.004), hole); } }
// fire damage grows out from the engine box
float ch = 0., emb = 0.; if (uChar > .001 && body > .5) { float dd = length((vB - vec3(0., 1.1, -1.9)) * vec3(.9, .75, .72)) - uChar * 5.6 + .6, nn = (nz - .5) * 3.2 + (dA.r - .5) * 1.3; ch = smoothstep(.45, -.55, dd + nn) * smoothstep(-.1, .45, vB.y + .3 * nz); emb = smoothstep(.75, .0, abs(dd + nn + .55)) * smoothstep(.62, .84, nz * .55 + texture2D(uDet, duv * .43).r * .6) * smoothstep(.55, .95, ch);
  float ash = smoothstep(.58, .8, nz * .6 + dA.r * .5) * step(.5, an.y); diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * vec3(.42, .27, .17), mix(vec3(.016, .0145, .013) * (.6 + 1.6 * dA.r * nz * 1.6), vec3(.15, .145, .14), ash * .8) + diffuseColor.rgb * .10, smoothstep(.25, .8, ch)), ch); }
// wet band above the waterline, spray over the bow, puddles
float wl = body * smoothstep(.50, .20, vB.y + (nz - .5) * .55 + (dA.r - .5) * .12), sp = body * smoothstep(.52, .70, nz * .65 + .35 * dA.r + (uWet - .35) * .8 + smoothstep(-2., 5., vB.z) * .10), wet = clamp(max(wl, sp * (.45 + .55 * step(.6, vBn.y))) + step(.9, uWet), 0., 1.) * (1. - ch * .8); wet = max(wet, 1. - body);
diffuseColor.rgb *= mix(1., .52, wet);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor + (dA.r - .5) * .22, .95, ch); roughnessFactor = clamp(mix(roughnessFactor, .13 + .16 * dA.r, wet * .85), .06, 1.); roughnessFactor = mix(roughnessFactor, .4, rim);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor * (1. - ch), .8, rim) * (1. - hole);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ vec3 dn = vec3((dA.gb - .5) * 2., 1.); dn.xy *= nearK * (1.15 + 1.6 * ch) * (1. - wet * .55); normal = normalize(getTangentFrame(-vViewPosition, normal, duv) * dn); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(2.6, .38, .035) * emb * uEmber * (.65 + .35 * sin(uT * 7. + nz * 40.));');
    };
    return m;
  }

  // ---------- one boat
  const pool = [], live = new Set(), rq = new THREE.Quaternion(), rq2 = new THREE.Quaternion(), rm = new THREE.Matrix4(), rm2 = new THREE.Matrix4(), re = new THREE.Euler(), one = V(1, 1, 1), va = V(), vb = V(), vc = V(), ZAX = V(0, 0, 1), XAX = V(1, 0, 0);
  const crewAt = []; for (let r = 0; r < 6; r++) for (const s of [1, -1]) crewAt.push(V(s * (.52 + .06 * sin(r * 2.3 + s)), r === 0 ? .20 : .10, 4.15 - r * .92 + .1 * sin(r * 5 + s * 2)));
  let serial = 0; const nums = [214, 507, 368, 142, 639, 481, 756, 923, 275, 830, 394, 618];
  function build() {
    const root = new THREE.Group(), inner = new THREE.Group(), bones = NAMES.map(n => { const b = new THREE.Bone(); b.name = n; inner.add(b); return b; }), rest = NAMES.map((n, i) => i === 2 ? V(...HINGE) : i === 0 ? V(0, 0, -2.4) : i === 1 ? V(0, 0, 2) : V()), skel = new THREE.Skeleton(bones, rest.map(p => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z))), mat = material(), u = mat.userData.u;
    const mk = g => { const m = new THREE.SkinnedMesh(g, mat); m.bind(skel, new THREE.Matrix4()); m.boundingSphere = g.boundingSphere; m.boundingBox = g.boundingBox; m.castShadow = m.receiveShadow = true; inner.add(m); return m; }, hi = mk(hiG), lo = mk(loG); root.add(inner); root.name = 'landing craft';
    const an = {}, put = (k, x, y, z, p = inner) => { const o = an[k] = new THREE.Object3D(); o.position.set(x, y, z); p.add(o); }, rel = (k, x, y, z, i) => put(k, x - rest[i].x, y - rest[i].y, z - rest[i].z, bones[i]);
    rel('sprayL', 1.25, .05, 4.9, 1); rel('sprayR', -1.25, .05, 4.9, 1); rel('wake', 0, 0, -5.6, 0); rel('engine', 0, 1.0, -2.3, 0); rel('well', .3, .3, .6, 1); rel('helmFire', .75, 1.0, -1.8, 0); rel('smoke', 0, 1.7, -2.2, 0); put('rampTip', 0, RL * cos(TILT), RL * sin(TILT), bones[2]); rel('exit', 0, 0, 7.4, 1);
    const b = { root, inner, mesh: hi, lod: lo, seats: crewAt.map(v => v.clone()), gunners: [V(.62, .3, -3.95), V(-.62, .3, -3.95)], helm: V(.8, .24, -2.0), anchors: an, material: mat }; const seat0 = [...crewAt, ...b.gunners.map(v => v.clone()), b.helm.clone()], seatL = [...b.seats, ...b.gunners, b.helm];
    let rT = 0, rV = 0, rP = 0, hurtV = 0, char = 0, st = -1, auto = false, yaw = 0, bed = -3, px = 0, pz = 0, spd = 0, pitch = 0, roll = 0, heave = 0, sideS = 1, fxT = 0, first = true;
    const sea = () => ctx.mods?.sea, H = (x, z) => { const m = sea(); try { return m?.surface ? m.surface(x, z) || 0 : .05 * sin(x * .4 + shared.uT.value * 1.3) + .04 * sin(z * .5 + shared.uT.value * .9); } catch { return 0; } };
    function pieces(t) { // t = seconds since the hit, or < 0
      const s = max(0, t), br = ease(s, .3, 1.1), g = br * (1 - exp(-s * .28)), B = bones, w = shared.uT.value;
      B[0].position.set(rest[0].x, .22 * sin(min(PI, s * 3)) * exp(-s) - .30 * g, rest[0].z - 1.0 * g); B[0].rotation.set(-.30 * g - .05 * br, .10 * g * sideS, .34 * g * sideS); // stern goes down first
      B[1].position.set(rest[1].x + .55 * g * sideS, .30 * sin(min(PI, s * 3.2)) * exp(-s * .9) - .62 * g, rest[1].z + .75 * g); B[1].rotation.set(-.27 * g, -.22 * g * sideS, -.62 * g * sideS); // bow lifts and rolls away
      for (let i = 0; i < DEB.length; i++) { const [x, z, sp, dl, dp] = DEB[i], k = s - dl, b = B[5 + i]; if (k <= 0) { b.scale.setScalar(.0001); b.position.set(0, -.5, -.6); continue; } b.scale.setScalar(1); const out = 1 - exp(-k * 1.5), T = .75, up = k < T * 2 ? max(0, 2.6 * k - 1.75 * k * k) : 0, dr = k * .05; b.position.set((x * out * (1 + dr)) * 1.15, up + dp + .05 * sin(w * 1.7 + i * 2.1) * out, -.5 + z * out * (1 + dr)); const tum = exp(-k * 1.3); b.rotation.set(.10 * sin(w * 1.3 + i) + tum * 4 * sin(i * 3 + 1), sp * k * .22 + i, .10 * sin(w * 1.1 + i * 1.7) + tum * 3 * sin(i * 5 + 2)); }
    }
    function ramp3() { // ramp bone rides on the bow piece; it stops where its tip meets sand or sea bed
      const F = bones[1], R = bones[2], l = va.set(HINGE[0], HINGE[1], HINGE[2]).sub(rest[1]).applyQuaternion(F.quaternion).add(F.position); R.position.copy(l); let open = PI / 2 - TILT + .30;
      if (ctx.height && rP > .3) { inner.updateWorldMatrix(true, false); vb.copy(l).applyMatrix4(inner.matrixWorld); vc.set(0, 0, 1).transformDirection(inner.matrixWorld); let gy = max(ctx.height(vb.x + vc.x * 1.6, vb.z + vc.z * 1.6) + .05, vb.y - 1.25); open = PI / 2 - TILT + asin(clamp((vb.y - gy) / RL, -.25, .75)); }
      R.quaternion.copy(F.quaternion).multiply(rq.setFromAxisAngle(XAX, rP * open));
      for (const s of [1, -1]) { const c = bones[s > 0 ? 3 : 4]; va.set(s * 1.2, 1.93, 4.55).sub(rest[1]).applyQuaternion(F.quaternion).add(F.position); vb.set(s * 1.115, 1.64 * cos(TILT) - .02 * sin(TILT), 1.64 * sin(TILT) + .02).applyQuaternion(R.quaternion).add(R.position).sub(va); const L = vb.length(); c.position.copy(va); c.quaternion.setFromUnitVectors(ZAX, vb.divideScalar(L)); c.scale.set(1, 1, st > .5 ? .0001 : L); }
    }
    const pf = { life: .7, a: .6, b: 1.9, al: .85, add: 1, vy: 1.6, vx: .2, c: [7, 2.6, .6] }, ps = { life: 4.2, a: .8, b: 4.6, al: .62, dr: .3, vy: 1.9, vx: .5, c: [.06, .058, .055] };
    Object.assign(b, {
      setRamp(v) { rT = clamp(v, 0, 1); }, rampSnap(v) { rT = rP = clamp(v, 0, 1); rV = 0; }, setDamage(v) { hurtV = clamp(v, 0, 1); },
      sink(t) { if (st < 0) { root.updateWorldMatrix(true, false); vc.set(0, 0, 1).transformDirection(root.matrixWorld); yaw = atan2(vc.x, vc.z); va.setFromMatrixPosition(root.matrixWorld); bed = ctx.height ? ctx.height(va.x, va.z) : -3; sideS = (b.number & 1) ? 1 : -1; st = 0; } if (t === undefined) auto = true; else { st = max(0, t); auto = false; } },
      dispose() { if (!live.has(b)) return; live.delete(b); root.removeFromParent(); pool.push(b); },
      reset(o) { rT = rP = clamp(o.ramp || 0, 0, 1); rV = 0; hurtV = char = clamp(o.hurt || 0, 0, 1); st = -1; auto = false; first = true; spd = pitch = roll = heave = 0; b.number = o.number ?? nums[serial % nums.length]; const n = b.number; u.uNum.value.set(Math.floor(n / 100) % 10, Math.floor(n / 10) % 10, n % 10); u.uSeed.value = (serial * 3.71) % 11; serial++; inner.matrixAutoUpdate = true; inner.position.set(0, 0, 0); inner.rotation.set(0, 0, 0); root.position.set(o.x || 0, 0, o.z || 0); root.rotation.set(0, 0, 0); for (const k of bones) { k.scale.setScalar(1); k.rotation.set(0, 0, 0); } u.uChar.value = u.uEmber.value = 0; u.uWet.value = .35; pieces(-1); ramp3(); },
      update(dt, s) {
        root.updateWorldMatrix(true, false); va.setFromMatrixPosition(root.matrixWorld); const X = va.x, Z = va.z; const cam = s?.cam || ctx.camera.position, far = cam.distanceToSquared(va) > (ctx.tier > 1 ? 1100 : 700); hi.visible = !far; lo.visible = far;
        if (first) { px = X; pz = Z; first = false; } const v = dt > 0 ? min(14, hypot(X - px, Z - pz) / dt) : 0; px = X; pz = Z; spd += (v - spd) * min(1, dt * 3);
        // ramp: falls under its own weight, one bounce
        if (rP !== rT || rV) { rV += (rT > rP ? 9 : -5) * dt; rV = clamp(rV, -1.2, 5); rP += rV * dt; if ((rV > 0 && rP >= rT)) { rP = rT; rV = rV > .7 ? -rV * .22 : 0; } else if (rV < 0 && rP <= rT && rT < .5) { rP = rT; rV = 0; } rP = clamp(rP, 0, 1); }
        if (auto) st += dt; char += (max(hurtV, st > 0 ? ease(st, 0, 2.5) : 0) - char) * min(1, dt * 1.6); u.uHole.value = hurtV; u.uChar.value = ease(char, .3, 1); u.uEmber.value = ease(char, .35, .7) * (st > 0 ? 1 - ease(st, 7, 14) : 1); 
        if (st < 0) {
          vc.set(0, 0, 1).transformDirection(root.matrixWorld); const hb = H(X + vc.x * 4, Z + vc.z * 4), hs = H(X - vc.x * 4, Z - vc.z * 4), hl = H(X + vc.z * 1.4, Z - vc.x * 1.4), hr = H(X - vc.z * 1.4, Z + vc.x * 1.4), k = min(1, dt * 4), pl = min(1, spd / 9), w = shared.uT.value + b.number;
          const gb = ctx.height ? ctx.height(X + vc.x * 4.4, Z + vc.z * 4.4) + .28 - va.y : -9; // bow resting on the beach
          pitch += (-atan2(hb - hs, 8) * .7 - .055 * pl + .012 * sin(w * 2.3) * pl - pitch) * k; roll += (atan2(hl - hr, 2.8) * .35 + .02 * sin(w * 1.1) - roll) * k; heave += (max(.05 * pl + .03 * pl * sin(w * 3.1), min(.5, gb * .6)) - heave) * k; inner.position.y = heave; inner.rotation.set(pitch, 0, roll);
        } else { // own pose, whatever the caller does with root: settle on the bed, or go under where it is deep
          const deep = min(bed + .42, .05), go = ease(st, .6, bed < -1.6 ? 12 : 7), y = bed < -1.6 ? -2.6 * go : deep * go * .9; u.uWet.value = .35 + .3 * go; re.set(.05 * go, yaw, (.10 * go + .02 * sin(st * 1.6) * (1 - go)) * sideS, 'YXZ'); rm2.compose(va.set(X, y, Z), rq2.setFromEuler(re), one); rm.copy(root.matrixWorld).invert().multiply(rm2).decompose(inner.position, inner.quaternion, inner.scale); pieces(st);
        }
        ramp3(); inner.updateMatrix(); for (let i = 0; i < seatL.length; i++) seatL[i].copy(seat0[i]).applyMatrix4(inner.matrix);
        if (autoFx && ctx.fx?.puff && char > .45 && (st < 0 || st < 16)) { fxT -= dt; if (fxT < 0) { fxT = .07; const q = random(), a = q < .5 ? an.engine : q < .75 ? an.helmFire : an.well; a.getWorldPosition(va); if (va.y > -.1) { const k = ease(char, .4, .9) * (st > 0 ? 1 - ease(st, 8, 16) : 1), jx = random() - .5, jz = random() - .5; if (random() < k) { pf.b = 1 + 1.4 * k; ctx.fx.puff(va.x + jx * 1.1, va.y, va.z + jz * 1.1, pf); } if (random() < .5) { ps.b = 2.5 + 3 * k; an.smoke.getWorldPosition(va); ctx.fx.puff(va.x + jx, max(.6, va.y + .4), va.z + jz, ps); } } } }
      },
    });
    b.ramp = b.setRamp; b.hurt = b.setDamage; return b;
  }
  function spawn(o = {}) { const b = pool.pop() || build(); b.reset(o); live.add(b); (o.parent || null)?.add(b.root); return b; }

  // ---------- warships: real size, own haze (scene fog would swallow them), smoke and gun flashes in one draw
  const group = new THREE.Group(); group.name = 'warships'; const ships = []; let fxM = null;
  if (wantShips) {
    const sm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .62, metalness: .0, fog: false }); sm.onBeforeCompile = s => { s.uniforms.uHz = shared.haze; s.uniforms.uFc = shared.fogC; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vHy;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHy = (modelMatrix * vec4(position, 1.)).y;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHy; uniform float uHz; uniform vec3 uFc;').replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, uFc, clamp(uHz + .28 * exp(-max(vHy, 0.) * .16), 0., 1.));\n#include <opaque_fragment>'); }; sm.customProgramCacheKey = () => 'ship1';
    [[cr, 'cruiser', -600, 105, 2.72], [de, 'destroyer', -400, -100, .42]].forEach(([g, k, x, z, ry]) => { const o = g.scene; o.updateMatrixWorld(true); let m; o.traverse(q => q.isMesh && (m = q)); const geo = m.geometry.clone(); if (!m.matrixWorld.equals(new THREE.Matrix4())) { const P = geo.attributes.position, a = new Float32Array(P.count * 3), v = V(); for (let i = 0; i < P.count; i++) v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld).toArray(a, i * 3); geo.setAttribute('position', new THREE.BufferAttribute(a, 3)); geo.computeBoundingSphere(); } const root = new THREE.Mesh(geo, sm); root.position.set(x, 0, z); root.rotation.y = ry; root.name = k; group.add(root); ships.push({ root, z0: z, muzzles: meta[k].muzzles.map(p => V(...p)), funnels: meta[k].funnels.map(p => V(...p)), next: 3 + ships.length * 4, turret: 0 }); });
    const NP = 14, list = []; ships.forEach((s, i) => { s.funnels.forEach((f, j) => { for (let k = 0; k < NP; k++) list.push([i, 0, f, k / NP, j]); }); for (let k = 0; k < 3; k++) list.push([i, 1, s.muzzles[0], 0, k]); });
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = list.length; const aP = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3), aK = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 4), 4); list.forEach(([i, kind, , ph, j], n) => { aK.setXYZW(n, kind, ph, (n * .618) % 1, 9); }); g.setAttribute('aP', aP); g.setAttribute('aK', aK);
    fxM = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { uT: shared.uT, uFc: shared.fogC, uHz: shared.haze, uDet: { value: det } },
      vertexShader: `attribute vec3 aP; attribute vec4 aK; uniform float uT; varying vec2 vU; varying vec4 vK; void main(){ vec3 p = aP; float s, l; if (aK.x < .5) { l = fract(uT * .018 + aK.y); s = 2.4 + 20. * pow(l, .8); p += vec3(4. * l + 9. * sin(aK.z * 40. + l * 3.) * l, 5. * sqrt(l) + 24. * l, 95. * l); } else { l = clamp(aK.w / 5., 0., 1.); s = aK.w < .22 ? 6. + aK.w * 34. : 5. + 16. * sqrt(l); if (aK.w >= .22) p += vec3(3. * aK.w, 1.2 * aK.w, 4. * aK.w); } vU = position.xy; vK = vec4(aK.x, l, aK.z, aK.w); vec4 v = viewMatrix * vec4(p, 1.); v.xy += position.xy * s; gl_Position = projectionMatrix * v; }`,
      fragmentShader: `uniform sampler2D uDet; uniform vec3 uFc; uniform float uHz; varying vec2 vU; varying vec4 vK; void main(){ float r = length(vU), n = texture2D(uDet, vU * .11 + vK.z * vec2(3.1, 7.7)).r, n2 = texture2D(uDet, vU * .27 + vK.z * 5.).r; float d = smoothstep(1., .15, r + (n - .5) * 1.1 + (n2 - .5) * .5); vec3 dark = mix(vec3(.05, .052, .056), uFc, clamp(uHz + .1 + vK.y * .3, 0., .95));
if (vK.x < .5) { float a = d * .55 * smoothstep(0., .04, vK.y) * pow(1. - vK.y, 1.4); gl_FragColor = vec4(dark * a, a); }
else if (vK.w < .22) { float k = 1. - vK.w / .22, c = exp(-r * r * 5.) ; gl_FragColor = vec4(vec3(26., 11., 3.) * c * k * smoothstep(1., .6, r), 0.); }
else if (vK.w < 5.) { float a = d * .75 * (1. - vK.y); gl_FragColor = vec4(mix(vec3(.30, .27, .24), uFc, uHz) * a, a); } else discard; }` })); fxM.frustumCulled = false; fxM.renderOrder = -1; fxM.name = 'ship smoke'; group.add(fxM); fxM.userData = { aP, aK, list };
    const place = () => { group.updateMatrixWorld(true); list.forEach(([i, kind, f], n) => { if (!kind) { va.copy(f).applyMatrix4(ships[i].root.matrixWorld); aP.setXYZ(n, va.x, va.y, va.z); } }); aP.needsUpdate = true; }; place();
  }
  function salvo(i) { const s = ships[i]; if (!s) return; const { aP, aK, list } = fxM.userData, per = i ? 1 : 3; s.turret = (s.turret + 1) % (s.muzzles.length / per); let k = 0; list.forEach(([j, kind], n) => { if (j !== i || !kind) return; const m = s.muzzles[s.turret * per + min(k, per - 1)]; va.copy(m).applyMatrix4(s.root.matrixWorld); if (!i) va.y += 0; aP.setXYZ(n, va.x, va.y, va.z); aK.setW(n, k === 0 || per > 1 ? 0 : 9); k++; }); aP.needsUpdate = true; }
  function update(dt, s) {
    shared.uT.value = s?.t ?? shared.uT.value + dt; for (const b of live) b.update(dt, s);
    if (ships.length) { const f = ctx.scene.fog; if (f) shared.fogC.value.copy(f.color); const { aK, list } = fxM.userData; for (let n = 0; n < list.length; n++) if (list[n][1]) aK.setW(n, min(9, aK.getW(n) + dt)); aK.needsUpdate = true; for (let i = 0; i < 2; i++) { const q = ships[i]; q.root.position.y = .25 * sin(shared.uT.value * .35 + i * 2); q.root.rotation.z = .008 * sin(shared.uT.value * .5 + i); if ((q.next -= dt) < 0) { q.next = 4 + 6 * random(); salvo(i); } } }
  }
  if (opts.demo) { // pictures: opts.demo = [{x,z,ry,ramp,hurt,sink,number}]
    for (const d of opts.demo) { const b = spawn({ number: d.number }); group.add(b.root); b.root.position.set(d.x || 0, d.y || 0, d.z || 0); b.root.rotation.y = d.ry || 0; b.rampSnap(d.ramp || 0); b.setDamage(d.hurt || 0); if (d.sink !== undefined) b.sink(d.sink); }
  }
  return { group, spawn, update, salvo, ships, uniforms: shared, prewarm(n = 4) { const a = []; for (let i = 0; i < n; i++) a.push(spawn()); a.forEach(b => b.dispose()); } };
}
