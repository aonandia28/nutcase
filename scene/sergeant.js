/* sergeant: the mustached sergeant of the bunker cutscene, made to be seen from 1 metre.
   create(ctx, opts) -> {
     group                 origin at the feet, facing +z, metres
     play(t)               a number: jump to second t (0-5.3) of the cutscene and let it run (lines at .95, 2.4, 4.35). For stills and for a player without cues.
     play(name, o)         a string: a body clip from mocap.js ('Shout', 'WaveOut', 'PointOut', 'Idle', ...)
     say(cue, seconds)     0 "OH MY GOD, SOLDIER!"  1 "There's too many of them! You need to get out!"  2 "RUN!" : lips, brows, head and arms
     update(dt, s)         s.cam = the eye he looks at. When the group turns visible he runs in; the first say() plants him.
     face                  { jawOpen, shout, blink, browDown, browUp, ooh, ee, close } : add your own 0-1 on top
     setWet(0..1)          sweat and spray on the skin (default .45)
     setKey(k, r, g, b)    strength and colour of the light that falls on him through the slit (default 1.5, warm). 0 outdoors
     man                   the mocap controller, head / hand bones through group.getObjectByName('mixamorig...')
   }
   Files: assets/sergeant/sergeant.glb (head, eyes, mouth, hair, helmet, cigar) on the body of assets/soldier/soldier-parts.glb. Needs scene/mocap.js. */
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
const { Vector3: V, Quaternion: Q, Euler } = THREE, { sin, abs, min, max, exp } = Math, clamp = (x, a = 0, b = 1) => min(b, max(a, x)), smooth = x => (x = clamp(x), x * x * (3 - 2 * x));
const KEYS = ['jawOpen', 'shout', 'ooh', 'ee', 'close'];
// time in seconds, then weights in the order of KEYS
const LINES = [
  { len: 1.4, clip: 'Shout', k: [[0, 0, 0, 0, 0, .3], [.07, .5, 0, .75, 0, 0], [.2, .55, .1, .6, 0, 0], [.27, 0, 0, .1, 0, 1], [.36, .35, .45, 0, .4, 0], [.46, .1, .1, 0, .3, 0], [.55, .3, .95, 0, 0, 0], [.72, .2, .85, 0, 0, 0], [.79, 0, .05, 0, .5, 0], [.87, 0, .2, 0, .8, 0], [.95, .5, .3, .6, 0, 0], [1.05, .1, .15, .1, .4, 0], [1.14, .1, .7, 0, .35, 0], [1.28, 0, .4, .35, .2, 0], [1.4, 0, .1, 0, .2, 0]] },
  { len: 2, clip: 'WaveOut', k: [[0, 0, 0, 0, .3, 0], [.06, .1, .5, 0, .5, 0], [.15, 0, .15, 0, .7, 0], [.24, .2, .1, .9, 0, 0], [.33, 0, 0, .3, 0, 1], [.4, .3, .55, 0, .4, 0], [.5, 0, .25, 0, .8, 0], [.57, .45, .3, .1, 0, 0], [.64, 0, 0, 0, .3, .8], [.72, .2, .85, 0, .2, 0], [.86, 0, 0, 0, 0, 1], [.98, 0, .05, .1, .1, .5], [1.06, .1, .15, .9, 0, 0], [1.15, 0, .2, 0, .5, 0], [1.24, .1, .5, 0, .8, 0], [1.33, 0, .15, .1, .6, 0], [1.41, .2, .2, .7, 0, 0], [1.5, .2, .65, 0, .4, 0], [1.6, 0, .2, 0, .5, 0], [1.68, .35, 1, 0, 0, 0], [1.83, .3, .75, .4, 0, 0], [1.92, 0, .3, 0, .7, 0], [2, 0, .1, 0, .2, 0]] },
  { len: .75, clip: 'PointOut', k: [[0, 0, 0, .3, 0, .2], [.08, .1, .1, .95, 0, 0], [.2, .4, 1.05, 0, 0, 0], [.48, .35, 1, 0, 0, 0], [.6, 0, .4, 0, .7, 0], [.75, 0, .22, 0, .5, 0]] }];
const PIVOT = { L: [0.03419, 1.68729, 0.08971], R: [-0.03328, 1.68675, 0.09043], bite: [0.01989, 1.6127, 0.11749] }; // eye centres and the bite of the cigar, metres in the bind pose (printed by src/sergeant/build.py)
const CUES = [.95, 2.4, 4.35];

export async function create(ctx, opts = {}) {
  const base = ctx.base ?? '/', group = new THREE.Group(); group.name = 'sergeant';
  const [H, S, weave, mocap] = await Promise.all([ctx.glb(base + 'assets/sergeant/sergeant.glb'), ctx.glb(base + 'assets/soldier/soldier-parts.glb'), ctx.tex(base + 'assets/soldier/weave.webp', { repeat: true }), ctx.mods?.mocap ?? import('./mocap.js').then(m => m.create(ctx))]);
  const wet = { value: opts.wet ?? .45 }, body = clone(S.scene), head = H.scene.clone(true); group.add(body); body.updateMatrixWorld(true); head.updateMatrixWorld(true);
  const bone = n => body.getObjectByName('mixamorig' + n), bHead = bone('Head'), bNeck = bone('Neck'), bSp = bone('Spine2'), rest = b => b.getWorldPosition(new V());
  // ---- the body: no head of its own, no pack on his back
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.colorSpace = THREE.NoColorSpace; let cloth;
  for (const n of ['head', 'eyes', 'helmet']) { const o = body.getObjectByName(n); o?.removeFromParent(); }
  body.traverse(o => { if (!o.isMesh) return; o.frustumCulled = false; o.castShadow = o.receiveShadow = true; o.material = cloth ??= clothMat(o.material); if (o.name === 'gear') o.geometry = noPack(o); });
  function noPack(o) { // connected pieces that sit behind the back above the belt go
    const g = o.geometry.clone(), I = g.index.array, p = g.attributes.position, n = p.count, par = Int32Array.from({ length: n }, (_, i) => i), f = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; }, at = new Map(), v = new V(), P = [];
    const h = o.skeleton.bones.findIndex(b => b.name === 'mixamorigHips'), M = new THREE.Matrix4().makeTranslation(o.skeleton.bones[h].position.clone()).multiply(o.skeleton.boneInverses[h]);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, i).applyMatrix4(M); P.push(v.x, v.y, v.z); const k = [v.x, v.y, v.z].map(x => Math.round(x * 2e3)).join(); if (at.has(k)) par[f(i)] = f(at.get(k)); else at.set(k, i); }
    for (let i = 0; i < I.length; i += 3) { par[f(I[i])] = f(I[i + 1]); par[f(I[i + 1])] = f(I[i + 2]); } const B = {};
    for (let i = 0; i < n; i++) { const b = B[f(i)] ??= { z: 0, y: 0, lo: 9, hi: -9, n: 0 }; b.z += P[i * 3 + 2]; b.y += P[i * 3 + 1]; b.lo = min(b.lo, P[i * 3 + 2]); b.hi = max(b.hi, P[i * 3 + 2]); b.n++; }
    g.setIndex(Array.from(I).filter((_, i) => { const b = B[f(I[i - i % 3])]; return !(b.z / b.n < -.14 && b.y / b.n > 1.02); })); return g; }
  function clothMat(src) { const m = src.clone(); m.side = THREE.DoubleSide; for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = 4;
    m.onBeforeCompile = s => { s.uniforms.uWeave = { value: weave }; s.uniforms.uWet = wet; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uWeave; uniform float uWet; float vCloth;')
      .replace('#include <map_fragment>', 'vec4 texC = texture2D( map, vMapUv ); vCloth = clamp( texC.a * 2. - 1., 0., 1. ); vec3 wv = texture2D( uWeave, vMapUv * 46. ).rgb; texC.rgb *= mix( 1., .62 + .76 * wv.b, vCloth ) * ( 1. - uWet * .3 * vCloth ); diffuseColor.rgb *= texC.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp( roughnessFactor * ( 1. - uWet * mix( .35, .12, vCloth ) ), .07, 1. );')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale; mapN.xy += ( wv.xy * 2. - 1. ) * .55 * vCloth;')); }; m.customProgramCacheKey = () => 'sgtcloth'; return m; }

  // ---- skin: light bleeds red past the shadow line (wide for red, narrow for blue), relief is softer in red than in blue
  const skinPatch = m => { m.onBeforeCompile = s => { s.uniforms.uWet = wet;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet; vec3 gSoftN;')
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
        `float nS = dot( gSoftN, directLight.direction ); vec3 wr = vec3( .34, .13, .07 ), nl3 = vec3( mix( dot( geometryNormal, directLight.direction ), nS, .62 ), mix( dot( geometryNormal, directLight.direction ), nS, .28 ), mix( dot( geometryNormal, directLight.direction ), nS, .15 ) );
        vec3 sss = saturate( ( nl3 + wr ) / ( 1. + wr ) ); sss *= sss * ( .35 + .3 * wr ) + .65; reflectedLight.directDiffuse += directLight.color * sss * BRDF_Lambert( material.diffuseColor );`))
      .replace('#include <normal_fragment_maps>', 'gSoftN = normal;\n#include <normal_fragment_maps>')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp( roughnessFactor * ( 1. - .3 * uWet ), .16, 1. );'); }; m.customProgramCacheKey = () => 'sgtskin'; };
  const parts = {}; head.traverse(o => { if (o.isMesh) parts[o.name] = o; }); const hr = rest(bHead), morphed = [], tmpM = new THREE.Matrix4();
  for (const [n, o] of Object.entries(parts)) {
    let m = o; o.material = o.material.clone(); const mt = o.material;
    if (mt.map) mt.map.anisotropy = 4; if (mt.normalMap) mt.normalMap.anisotropy = 4;
    if (n === 'face' || n === 'back') { // skinned to head, neck and chest, so the throat turns inside the collar
      skinPatch(mt); const g = o.geometry, p = g.attributes.position, v = new V(), si = new Uint8Array(p.count * 4), sw = new Float32Array(p.count * 4);
      for (let i = 0; i < p.count; i++) { const y = v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).y - v.z * .25, h = smooth((y - 1.515) / .07), c = 1 - smooth((y - 1.45) / .06); si.set([0, 1, 2, 0], i * 4); sw.set([h * (1 - c), (1 - h) * (1 - c), c, 0], i * 4); }
      const bones = [bHead, bNeck, bSp], g2 = g.clone(); g2.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g2.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      m = new THREE.SkinnedMesh(g2, mt); m.name = n; m.morphTargetDictionary = o.morphTargetDictionary; m.morphTargetInfluences = o.morphTargetInfluences.slice(); body.add(m); m.bind(new THREE.Skeleton(bones, bones.map(b => b.matrixWorld.clone().invert())), o.matrixWorld.clone());
    } else { m = o; const M = o.matrixWorld.clone(); o.removeFromParent(); M.decompose(o.position, o.quaternion, o.scale); o.position.sub(hr); bHead.add(o); }
    m.frustumCulled = false; m.castShadow = !/cornea|ember|mouth|eye/.test(n); m.receiveShadow = true; parts[n] = m; if (m.morphTargetInfluences) morphed.push(m);
  }
  // eyes: only the highlight of the cornea is added on top; the lids shade the ball
  const pivot = (at, list) => { const p = new THREE.Group(); p.position.fromArray(at).sub(hr); bHead.add(p); for (const o of list) { o.position.sub(p.position); p.add(o); } return p; };
  for (const s of 'LR') { const c = parts['cornea' + s], e = parts['eye' + s], at = { value: new V() }; c.material = new THREE.MeshStandardMaterial({ color: 0, roughness: .045, metalness: 0, envMapIntensity: 1.1, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthWrite: false }); c.receiveShadow = false; c.renderOrder = 3;
    const p = parts['gaze' + s] = pivot(PIVOT[s], [e, c]); p.userData.at = at;
    e.material.onBeforeCompile = sh => { sh.uniforms.uLid = lid; sh.uniforms.uAt = at; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vE; uniform vec3 uAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvE = ( modelMatrix * vec4( position, 1. ) ).xyz - uAt;'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vE; uniform vec4 uLid;').replace('#include <map_fragment>', '#include <map_fragment>\n float ly = dot( vE, uLid.xyz ) * 100.; diffuseColor.rgb *= mix( .22, 1., smoothstep( uLid.w, uLid.w - .42, ly ) ) * mix( .6, 1., smoothstep( -.62, -.40, ly ) );'); }; e.material.customProgramCacheKey = () => 'sgteye'; }
  Object.assign(parts.hair.material, { roughness: .5, alphaTest: .36, alphaToCoverage: !!opts.a2c, side: THREE.DoubleSide }); parts.hair.material.map.anisotropy = 8;
  const mouthM = parts.mouth.material; mouthM.vertexColors = true; mouthM.envMapIntensity = .55; mouthM.side = THREE.DoubleSide;
  const cigar = parts.cigarPivot = pivot(PIVOT.bite, [parts.cigar, parts.ember]); parts.ember.material.emissive.setRGB(1, .17, .025); const bite = cigar.position.clone();

  // key light of his own: daylight and gun flashes through the firing slit. It lives in his shaders, so no light is added to the scene and nothing else recompiles
  const key = { value: new THREE.Color(1, .74, .48).multiplyScalar(opts.key ?? 1.5) }, keyDir = { value: new V() }, keyIn = new V(-.62, .34, .71).normalize(), keyed = new Set();
  group.traverse(o => { const m = o.isMesh && o.material; if (!m || keyed.has(m) || /cornea|ember/.test(o.name) || !m.isMeshStandardMaterial) return; keyed.add(m); const was = m.onBeforeCompile, tag = m.customProgramCacheKey?.call(m) ?? '', soft = o.name === 'mouth' ? .35 : 1;
    m.onBeforeCompile = (s, r) => { was?.call(m, s, r); s.uniforms.uKey = key; s.uniforms.uKeyDir = keyDir; s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform vec3 uKey, uKeyDir;\nvoid main() {').replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n { IncidentLight kl; kl.color = uKey * ${soft.toFixed(2)}; kl.direction = uKeyDir; kl.visible = true; RE_Direct( kl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); }`); };
    m.customProgramCacheKey = () => 'sgtkey' + soft + o.name.replace(/[LR]$/, '') + tag.length; });

  // ---- acting
  const man = mocap.controller(body.getObjectByName('Armature') ?? body, { seed: 3, rifle: null, manual: true }); const dict = parts.face.morphTargetDictionary, names = Object.keys(dict), idx = morphed.map(m => names.map(n => m.morphTargetDictionary[n])), w = Object.fromEntries(names.map(n => [n, 0])), face = Object.fromEntries(names.map(n => [n, 0]));
  let T = 0, line = null, lt = 0, ls = 1, shown = false, since = 0, script = -1, blink = 0, nextBlink = 1.1, gx = 0, gy = 0, nextLook = .5, qi = 0, planted = false; const q = new Q(), e = new Euler(), v = new V(), v2 = new V(), out = [0, 0, 0, 0, 0], lid = { value: new THREE.Vector4(0, 1, 0, .62) }, inv = new Q(), prev = new V(), hash = x => { const s = sin(x * 91.7) * 43758.5; return s - Math.floor(s); };
  function sample(t) { const k = line.k; let i = 0; while (i < k.length - 2 && k[i + 1][0] < t) i++; const a = k[i], b = k[i + 1], f = smooth((t - a[0]) / (b[0] - a[0])); for (let j = 0; j < 5; j++) out[j] = a[j + 1] + (b[j + 1] - a[j + 1]) * f; }
  const api = { group, face, man, parts, setWet: x => { wet.value = x; }, setKey(k, r = 1, g = .74, b = .48) { key.value.setRGB(r, g, b).multiplyScalar(k); },
    say(cue, seconds) { line = LINES[cue]; if (!line) return; lt = 0; ls = line.len / clamp(seconds || line.len, line.len * .8, line.len * 1.2); planted = true; man.move(0); man.play(line.clip, { fade: .16, restart: true, then: 'Idle' }); },
    play(x, o) { if (typeof x === 'string') return man.play(x, o); script = -1; line = null; planted = false; since = 0; qi = 0; group.visible = shown = true; man.move(6, { fade: 0 }); script = 0; for (let t = 0; t < x - 1e-4;) { const d = min(1 / 30, x - t); api.update(d, last); t += d; } },
    update(dt, s = {}) { last = s; if (!group.visible) { shown = false; return; }
      if (!shown) { shown = true; since = 0; planted = false; line = null; script = -1; man.move(6, { fade: 0 }); }
      T += dt; since += dt; if (!planted && since > .92) { planted = true; man.move(0, { fade: .2 }); }
      if (script >= 0) { script += dt; while (qi < 3 && script >= CUES[qi]) { const i = qi++; api.say(i, [1.4, 2, .9][i]); } }
      man.update(dt);
      // the voice
      let loud = 0; out.fill(0); if (line) { lt += dt * ls; if (lt < line.len) { sample(lt); loud = clamp(out[0] + out[1] * .9 + out[2] * .4); } else line = null; }
      const a = 1 - exp(-dt * 34), breath = .10 + .09 * sin(T * 5.2);
      KEYS.forEach((k, i) => { w[k] += ((k === 'jawOpen' && !line ? breath : out[i]) - w[k]) * a; }); w.shout *= 1; const calm = 1 - exp(-dt * 9);
      w.browDown += ((line ? .7 + .5 * loud : .75) - w.browDown) * calm; w.browUp += ((qi === 1 || line === LINES[0] ? .25 : .0) - w.browUp) * calm;
      if ((nextBlink -= dt) < 0) { blink = 1; nextBlink = 1.2 + 2.6 * hash(T); } blink = max(0, blink - dt * 6.5); w.blink = sin(Math.PI * min(1, (1 - blink) * 1)) * (blink > 0 ? 1 : 0);
      morphed.forEach((m, j) => { for (let i = 0; i < names.length; i++) if (idx[j][i] !== undefined) m.morphTargetInfluences[idx[j][i]] = clamp(w[names[i]] + face[names[i]] + (names[i] === 'blink' ? .22 * (1 - w.blink) * (1 - .5 * w.browUp) : 0), 0, 1.2); });
      // head on top of the mocap: turns to the eye he shouts at, jabs with the loud syllables
      // the clips lean and step: slide the body so that the head stays over the group's origin, where the camera expects it
      group.updateWorldMatrix(true, true); bHead.getWorldPosition(v); group.worldToLocal(v); v.sub(body.position); const ox = v.x - clamp(v.x, -.05, .05), oz = v.z - clamp(v.z, -.02, .14), k = since < .05 ? 1 : 1 - exp(-dt * 14); body.position.x += (-ox - body.position.x) * k; body.position.z += (-oz - body.position.z) * k;
      group.updateWorldMatrix(true, true); const cam = s.cam ?? ctx.camera?.position; if (cam) { v.copy(cam); bHead.worldToLocal(v); v.y -= .10; const far = v.length(); const yaw = clamp(Math.atan2(v.x, max(.05, v.z)), -.75, .75), pit = clamp(-Math.atan2(v.y, Math.hypot(v.x, v.z)), -.5, .5); if (far > .2) { e.set(pit * .8 + .05 - .10 * loud + .022 * sin(T * 23) * loud, yaw * .85 + .035 * sin(T * 4.4), .05 * sin(T * 3.1) + .02 * sin(T * 17) * loud, 'YXZ'); bHead.quaternion.multiply(q.setFromEuler(e)); } bHead.updateWorldMatrix(false, true); }
      if (cam && ctx.camera) keyDir.value.copy(keyIn).transformDirection(group.matrixWorld).transformDirection(ctx.camera.matrixWorldInverse);
      if ((nextLook -= dt) < 0) { nextLook = .25 + .7 * hash(T + 3); const far = hash(T + 9) > .82 && !line; gx = (hash(T + 1) - .5) * (far ? .5 : .05); gy = (hash(T + 2) - .5) * .05; }
      for (const g of [parts.gazeL, parts.gazeR]) { if (cam) { v.copy(cam); bHead.worldToLocal(v); v.x -= g.position.x * .55; v.y -= g.position.y; v.z -= g.position.z; g.rotation.set(clamp(-Math.atan2(v.y, Math.hypot(v.x, v.z)) + gy, -.32, .32), clamp(Math.atan2(v.x, v.z) + gx, -.55, .55), 0, 'YXZ'); } g.getWorldPosition(g.userData.at.value); }
      bHead.getWorldQuaternion(q); v.set(0, 1, 0).applyQuaternion(q); lid.value.set(v.x, v.y, v.z, .60 - .5 * w.blink - .1 * w.browDown);
      // the cigar rides on the lower lip, the ember glows with his breath
      const jd = w.jawOpen * .9 + w.shout * .8; cigar.position.set(bite.x + .004 * w.shout, bite.y - .016 * jd, bite.z - .003 * jd); cigar.rotation.set(.10 + .30 * jd + .02 * sin(T * 21) * loud, .42 + .1 * w.ooh, 0); parts.ember.material.emissiveIntensity = 1.1 + .7 * sin(T * 2.6) * (loud ? .3 : 1);
    } };
  let last = {}; man.play('Idle', { fade: 0 }); api.update(1 / 60, {}); return api;
}
