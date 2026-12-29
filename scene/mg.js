// MG: first-person mounted heavy machine gun (visual prop). Files: assets/mg/mg.glb
// Local frame = makeGun() in base.html: barrel along -z, bore y 0.012, muzzle z -1.95, grips at x +-0.075, z -0.334, +y up. Rig: (0,-0.3,0.02), rot x 0.115, scale 0.92.
// create(ctx, opts) opts: { tripod:true, belt:true, casings:'auto' (own brass only if the vfx module has no shell()) , wet:0..1 (rain beads and wet sheen), jacketGlow:true }
//   env, fillA, fillB: view-model fill light, only on the gun, fixed to the eye (cool sky from upper left, warm sand bounce from the right) so it never goes black against the sun; live in uniforms.uEnv/uFillA/uFillB, set all to 1,0,0 for a gun seen from outside
// returns { group, update(dt,s), muzzle, eject, gripL, gripR (Object3D, for hands), sightFront, sightRear,
//   fire()        one shot: bolt, belt, barrel recoil, casing.   fire(rate) keeps firing at rate rounds/s until fire(0)
//   setHeat(0..1) barrel glow (also read from s.heat),  setAim(yaw,pitch) tripod stays put under the turning gun (also s.ax, s.ay)
//   openCover(0..1) feed cover (also opens a crack while s.jam > 0),  setWet(0..1),  setBelt(bool),  materials {gun,mount,belt,barrel}, uniforms, dispose() }
import * as THREE from 'three';
const PITCH = 0.0235, ROUNDS = 20, LINKS = 34, SHELLS = 14, STRIP = 0.012;
const PIV = { cover: [0, 0.074, -0.888], trigger: [0, 0.031, -0.42] };
const PATH = [[-0.136, -0.078], [-0.166, -0.082], [-0.198, -0.078], [-0.217, -0.056], [-0.218, -0.018], [-0.208, 0.022], [-0.180, 0.052], [-0.146, 0.060], [-0.115, 0.050], [-0.088, 0.034], [-0.05, 0.031], [0, 0.031], [0.055, 0.031], [0.090, 0.024], [0.114, 0.002], [0.122, -0.034], [0.120, -0.074], [0.124, -0.112], [0.121, -0.15], [0.123, -0.2], [0.121, -0.26]];

const HEAD_V = 'varying vec3 vMgP; varying vec3 vMgN; uniform mat4 uFix;\n', HEAD_F = `varying vec3 vMgP; varying vec3 vMgN; uniform float uHeat, uWet, uT, uEnv; uniform vec3 uFillA, uFillB; uniform mat3 normalMatrix;
float mgH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 mgBead(vec2 p, float s, float keep){ vec2 q = p / s, c = floor(q), f = fract(q); float r = mgH(c + 7.1); vec2 o = vec2(mgH(c), mgH(c + 3.7)) * 0.5 + 0.25; float R = 0.10 + 0.17 * r; vec2 d = (f - o) / R; float l = dot(d, d); return (mgH(c + 11.3) < keep && l < 1.0) ? vec3(d, 1.0 - l) : vec3(0.0); }
vec3 mgHot(float t){ return vec3(0.11, 0.002, 0.0) * smoothstep(0.0, 0.4, t) + vec3(0.26, 0.018, 0.0) * smoothstep(0.3, 0.75, t) + vec3(0.36, 0.085, 0.006) * smoothstep(0.65, 1.0, t); }\n`;

export async function create(ctx, opts = {}) {
  const o = { tripod: true, belt: true, casings: 'auto', wet: 0, jacketGlow: true, env: 1.5, fillA: [0.55, 0.68, 0.9], fillB: [0.62, 0.42, 0.24], ...opts };
  const src = (await ctx.glb((ctx.base ?? '/') + 'assets/mg/mg.glb')).scene, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const uniforms = { uHeat: { value: 0 }, uWet: { value: o.wet }, uT: { value: 0 }, uEnv: { value: o.env }, uFillA: { value: new THREE.Color(...o.fillA) }, uFillB: { value: new THREE.Color(...o.fillB) } }, part = {}, mats = {};
  src.updateMatrixWorld(true);

  // one patched material per atlas; kind 1 = barrel, 2 = jacket (glow on the inner skin only)
  function patch(base, kind, fix) {
    const m = base.clone(); m.envMapIntensity = 1; for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 4;
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, uniforms, { uFix: { value: fix } });
      s.vertexShader = HEAD_V + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nvMgP = (instanceMatrix * uFix * vec4(position, 1.0)).xyz; vMgN = mat3(instanceMatrix) * objectNormal;\n#else\nvMgP = (uFix * vec4(position, 1.0)).xyz; vMgN = objectNormal;\n#endif');
      s.fragmentShader = HEAD_F + s.fragmentShader
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          float mgW = 0.0;
          if (uWet > 0.001) { vec3 gN = normalize(vMgN); float up = smoothstep(0.1, 0.75, gN.y), px = length(fwidth(vMgP)); vec3 b = mgBead(vMgP.xz, 0.0062, 0.45 * uWet) * (1.0 - smoothstep(0.0009, 0.002, px)); vec3 b2 = mgBead(vMgP.xz + 0.31, 0.0031, 0.5 * uWet) * (1.0 - smoothstep(0.0005, 0.001, px)); if (b.z <= 0.0) b = b2; b *= up;
            normal = normalize(normal + normalMatrix * vec3(b.x, 0.0, b.y) * 0.32); mgW = b.z; }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, max(0.14, roughnessFactor * 0.55), uWet * (0.55 + 0.45 * smoothstep(-0.2, 0.7, vMgN.y)));')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - 0.22 * uWet;')
        .replace('#include <lights_physical_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.12, smoothstep(0.0, 0.3, mgW));\n#include <lights_physical_fragment>')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= uEnv; reflectedLight.indirectSpecular *= uEnv;
          { IncidentLight fl; fl.visible = true; float occ = 1.0;
            #ifdef USE_AOMAP
            occ = mix(0.25, 1.0, texture2D(aoMap, vAoMapUv).r);
            #endif
            fl.color = uFillA * occ; fl.direction = normalize(vec3(-0.45, 0.85, 0.42)); RE_Direct(fl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
            fl.color = uFillB * occ; fl.direction = normalize(vec3(0.80, 0.35, 0.55)); RE_Direct(fl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight); }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + (kind ? `{ float z = -vMgP.z, h = pow(clamp((uHeat - 0.28) / 0.72, 0.0, 1.0), 1.4) * smoothstep(0.80, 1.10, z) * (1.0 - 0.8 * smoothstep(1.45, 1.90, z)); h *= 0.93 + 0.07 * sin(z * 37.0 + uT * 2.3);
          ${kind === 1 ? 'float face = 0.55 + 0.45 * clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0); totalEmissiveRadiance += mgHot(h) * face * 1.7;' : 'vec2 rd = vMgP.xy - vec2(0.0, 0.012); float inn = gl_FrontFacing ? 0.0 : step(length(rd), 0.0475); totalEmissiveRadiance += mgHot(h) * (inn * 0.35 + 0.01); '} }` : ''));
    };
    m.customProgramCacheKey = () => 'mg' + kind; return m;
  }
  const caster = new Set(['body', 'cover', 'jacket', 'barrel', 'mount', 'ammobox']);
  const group = new THREE.Group(), gun = new THREE.Group(), upper = new THREE.Group(), slide = new THREE.Group(), stand = new THREE.Group(); group.name = 'mg'; group.add(gun, stand); gun.add(upper); upper.add(slide);
  const raw = {}; src.traverse(n => { if (n.isMesh) raw[n.name] = n; });
  for (const n of ['body', 'cover', 'bolt', 'trigger', 'jacket', 'barrel', 'mount', 'tripod', 'ammobox']) {
    const r = raw[n]; if (!r) continue; const at = r.material.name, kind = n === 'barrel' ? 1 : n === 'jacket' && o.jacketGlow ? 2 : 0;
    const mat = kind ? patch(r.material, kind, r.matrixWorld.clone()) : null, me = new THREE.Mesh(r.geometry, mat); r.matrixWorld.decompose(me.position, me.quaternion, me.scale);
    if (!kind) me.material = patch(r.material, 0, r.matrixWorld.clone());
    me.castShadow = caster.has(n); me.receiveShadow = true; if (n === 'jacket') me.material.side = THREE.DoubleSide; me.name = n; const g = part[n] = new THREE.Group(); g.name = n; g.add(me);
    if (PIV[n]) { g.position.set(...PIV[n]); me.position.sub(g.position); }
    g.userData.home = g.position.clone(); mats[n] = me.material; (at, n === 'tripod' ? stand : n === 'mount' || n === 'ammobox' ? gun : n === 'barrel' ? slide : upper).add(g);
  }
  if (part.tripod) { stand.position.set(0, -0.25, -0.72); part.tripod.position.set(0, 0.25, 0.72); stand.visible = o.tripod; }

  // ---------- belt: brass and cloth pockets on one path, instanced
  const curve = new THREE.CatmullRomCurve3(PATH.map(p => V(p[0], p[1], 0)), false, 'centripetal'), LEN = curve.getLength(), NL = 320, lut = new Float32Array((NL + 1) * 3), stripS = [0];
  curve.arcLengthDivisions = 400; { const a = V(), t = V(); for (let i = 0; i <= NL; i++) { curve.getPointAt(i / NL, a); curve.getTangentAt(i / NL, t); lut.set([a.x, a.y, Math.atan2(t.y, t.x)], i * 3); if (a.x < STRIP && a.y > 0) stripS[0] = i / NL * LEN; } }
  const plain = r => { const g = r.geometry.clone(), p = r.geometry.attributes.position, n = r.geometry.attributes.normal, u = r.geometry.attributes.uv, f = (a, k) => { const b = new Float32Array(a.count * k); for (let i = 0; i < a.count; i++) for (let j = 0; j < k; j++) b[i * k + j] = a.getComponent(i, j); return new THREE.BufferAttribute(b, k); }; g.setAttribute('position', f(p, 3)); g.setAttribute('normal', f(n, 3)); g.setAttribute('uv', f(u, 2)); g.applyMatrix4(r.matrixWorld); return g; };
  const gR = plain(raw.round), gL = plain(raw.link), beltM = mats.belt = patch(raw.round.material, 0, new THREE.Matrix4()); const linkM = mats.link = beltM; linkM.side = THREE.DoubleSide;
  const rounds = new THREE.InstancedMesh(gR, beltM, ROUNDS + 5), links = new THREE.InstancedMesh(gL, linkM, LINKS), belt = new THREE.Group(); belt.position.z = -0.785; belt.add(rounds, links); gun.add(belt); belt.visible = o.belt;
  const gS = gR.clone(); { const p = gR.attributes.position, ix = gR.index.array, keep = []; for (let i = 0; i < ix.length; i += 3) if (p.getZ(ix[i]) > -0.0243 && p.getZ(ix[i + 1]) > -0.0243 && p.getZ(ix[i + 2]) > -0.0243) keep.push(ix[i], ix[i + 1], ix[i + 2]); gS.setIndex(keep); }
  const shells = new THREE.InstancedMesh(gS, beltM, SHELLS), sh = Array.from({ length: SHELLS }, () => ({ t: 9, p: V(), v: V(), r: V(), w: V() })); gun.add(shells); let shI = 0;
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = V(), S = V(1, 1, 1), C = new THREE.Color(), hid = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const m of [rounds, links, shells]) { m.frustumCulled = false; m.castShadow = m === rounds; m.receiveShadow = true; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); }
  const rnd = i => { const x = Math.sin(i * 127.1 + 3.3) * 43758.5; return x - Math.floor(x); };
  for (let i = 0; i < ROUNDS + 5; i++) rounds.setColorAt(i, C.setRGB(0.86 + 0.14 * rnd(i), 0.84 + 0.14 * rnd(i + 50), 0.80 + 0.16 * rnd(i + 90)));
  for (let i = 0; i < LINKS; i++) links.setColorAt(i, C.setScalar(0.82 + 0.18 * rnd(i + 20))); for (let i = 0; i < SHELLS; i++) shells.setMatrixAt(i, hid);
  let shot = 0, feed = 0, buzz = 0;                       // shot: belt target in rounds, feed: eased position
  const place = (mesh, i, s, roll, k, flat = 1) => { const f = Math.min(1, Math.max(0, s / LEN)) * NL, a = Math.min(NL - 1, f | 0), t = f - a, j = a * 3; let x = lut[j] + (lut[j + 3] - lut[j]) * t, y = lut[j + 1] + (lut[j + 4] - lut[j + 1]) * t, an = lut[j + 2], bn = lut[j + 5]; if (bn - an > 3) an += 6.2832; else if (an - bn > 3) bn += 6.2832; an += (bn - an) * t;
    const free = s < stripS[0] ? Math.sin(Math.PI * Math.min(1, s / stripS[0])) : Math.min(1, (s - stripS[0]) * 5), w = buzz * free * 0.0035; x += w * Math.sin(uniforms.uT.value * 83 + s * 61); y += w * Math.sin(uniforms.uT.value * 97 + s * 47);
    if (s > stripS[0] + 0.1) x += (s - stripS[0] - 0.1) * 0.05 * Math.sin(uniforms.uT.value * 2.1);
    Q.setFromEuler(E.set(0, 0, an + roll)); mesh.setMatrixAt(i, M.compose(P.set(x, y, (rnd(i + 7) - 0.5) * 0.0012), Q, S.set(k, k * flat, k))); };
  function drawBelt() {
    const ph = feed % 1, base = Math.floor(feed);
    for (let i = 0; i < ROUNDS; i++) { const s = (i + ph) * PITCH; if (s > stripS[0]) rounds.setMatrixAt(i, hid); else place(rounds, i, s, rnd(i - base + 400) * 6, i ? 1 : Math.max(0.001, ph)); }
    for (let i = 0; i < LINKS; i++) { const s = (i + ph) * PITCH; if (s > LEN) links.setMatrixAt(i, hid); else place(links, i, s, 0, i ? 1 : Math.max(0.001, ph), s > stripS[0] ? 0.42 + 0.2 * rnd(i - base + 77) : 1); }
    rounds.instanceMatrix.needsUpdate = links.instanceMatrix.needsUpdate = true;
  }
  for (let i = 0; i < 5; i++) { Q.setFromEuler(E.set(0, (rnd(i) - 0.5) * 0.05, rnd(i) * 6)); rounds.setMatrixAt(ROUNDS + i, M.compose(P.set(-0.213 + i * 0.0205, -0.099, 0.001 * i), Q, S.setScalar(1))); } // layer below in the box
  rounds.instanceColor.needsUpdate = links.instanceColor.needsUpdate = true;

  const anchor = (n, x, y, z, to = gun) => { const a = new THREE.Object3D(); a.name = n; a.position.set(x, y, z); to.add(a); return a; };
  const muzzle = anchor('muzzle', 0, 0.012, -1.96, slide), eject = anchor('eject', 0.075, 0.02, -0.70), gripL = anchor('gripL', -0.075, -0.012, -0.334), gripR = anchor('gripR', 0.075, -0.012, -0.334), sightFront = anchor('sightFront', 0, 0.1285, -1.506), sightRear = anchor('sightRear', 0, 0.1275, -0.484);

  let bolt = 9, rate = 0, acc = 0, heat = 0, yaw = 0, pitch = 0, cover = 0, coverTo = 0, press = 0, fed = false;
  function one() {
    bolt = 0; shot++; buzz = 1; press = 1;
    if (o.casings === true || (o.casings === 'auto' && !ctx.mods?.vfx?.shell)) { const c = sh[shI++ % SHELLS], a = rnd(shot), b = rnd(shot + 33), d = rnd(shot + 71); c.t = 0; c.p.copy(eject.position); c.v.set(1.1 + a * 0.7, 0.9 + b * 0.8, 0.25 + d * 0.5); c.r.set(0, 0, 0); c.w.set(8 + a * 14, b * 20 - 10, d * 18 - 9); }
  }
  const api = {
    group, muzzle, eject, gripL, gripR, sightFront, sightRear, materials: mats, uniforms, parts: part,
    fire(r) { if (r === undefined) one(); else { rate = Math.max(0, r); if (!rate) acc = 0; } },
    setHeat(h) { heat = Math.min(1, Math.max(0, h)); }, setAim(y, p) { yaw = y; pitch = p; }, openCover(k) { coverTo = k; }, setWet(k) { uniforms.uWet.value = k; }, setBelt(b) { belt.visible = b; },
    update(dt, s = {}) {
      const T = uniforms.uT.value = (uniforms.uT.value + dt) % 1000; if (s.heat !== undefined) heat = s.heat; if (s.ax !== undefined) { yaw = s.ax; pitch = s.ay || 0; }
      uniforms.uHeat.value += (heat - uniforms.uHeat.value) * Math.min(1, dt * 6);
      if (rate) { acc += dt * rate; while (acc >= 1) { acc--; one(); } }
      if (bolt < 1 || !fed) {
        bolt += dt; const b = bolt < 0.022 ? bolt / 0.022 : Math.max(0, 1 - (bolt - 0.022) / 0.05); part.bolt.position.z = part.bolt.userData.home.z + 0.088 * b;
        slide.position.z = 0.011 * (bolt < 0.015 ? bolt / 0.015 : Math.max(0, 1 - (bolt - 0.015) / 0.05)); }
      press += ((bolt < 0.14 || s.fire ? 1 : 0) - press) * Math.min(1, dt * 25); part.trigger.position.z = part.trigger.userData.home.z - 0.005 * press;
      buzz *= Math.exp(-dt * 7);
      const jam = s.jam > 0 ? 0.32 + 0.03 * Math.sin(T * 9) : 0; cover += (Math.max(coverTo, jam) - cover) * Math.min(1, dt * 9); part.cover.rotation.x = -cover * 1.25 - buzz * 0.0035 * (0.5 + 0.5 * Math.sin(T * 120)); // hinge at the front, the rear end lifts
      upper.position.y = buzz * 0.0008 * Math.sin(T * 140);
      stand.rotation.set(Math.max(-0.3, Math.min(0.3, -pitch)), -yaw, 0, 'YXZ');
      if (feed !== shot || buzz > 0.01 || !fed) { feed = shot - feed < 0.004 ? shot : feed + (shot - feed) * Math.min(1, dt * 26); drawBelt(); fed = true; }
      let live = false; for (let i = 0; i < SHELLS; i++) { const c = sh[i]; if (c.t > 1) continue; live = true; c.t += dt; if (c.t > 0.9) { c.t = 9; shells.setMatrixAt(i, hid); continue; } c.v.y -= 9.8 * dt; c.p.addScaledVector(c.v, dt); c.r.addScaledVector(c.w, dt); shells.setMatrixAt(i, M.compose(c.p, Q.setFromEuler(E.set(c.r.x, c.r.y, c.r.z)), S.setScalar(0.91))); }
      if (live) shells.instanceMatrix.needsUpdate = true; shells.visible = live;
    },
    dispose() { for (const m of [gR, gL, gS]) m.dispose(); for (const m of new Set(Object.values(mats))) m.dispose(); rounds.dispose(); links.dispose(); shells.dispose(); }
  };
  api.update(0, {}); return api;
}
