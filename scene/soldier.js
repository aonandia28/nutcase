/* soldier: the friendly infantryman.
   create(ctx, opts) -> { group, spawn, update, setWet, rifle(), men }
   spawn({ seed = 0, variant, rifle = true, gear }) -> man
     variant 0-2 picks the face (and matching hands); default from seed. gear: list of 'pack','roll','shovel','canteen' (default from seed; pack and roll belong together)
     man.root                          Object3D, origin at the feet, facing +z. Add it to the scene yourself, or leave it in module.group (default parent)
     man.setClip(name, fade)           same as play(name, { fade })
     man.play(name, { fade, speed })   Idle Run Sprint Wade Aim Fire Crouch HitFall FallBack Dead + the rest of mocap.js
     man.move(mps, {wade,crouch}), aim(yaw,pitch), fire(), hit(), look(yaw,pitch), upper(name)   passed on to the mocap controller
     man.die(dirX, dirZ), man.reset(), man.dispose()
     man.setLod(0 near | 1 far | null = automatic by distance)
   update(dt, s)   animates all men, picks the model by distance to s.cam (far beyond opts.lod metres, default 13)
   setWet(0..1)    how wet the cloth, boots and helmet are (default .35)
   rifle()         -> Mesh, one free rifle: origin at the grip, muzzle +z, up +y, metres (uses the soldier material)
   One man = one draw call (rifle and gear are merged into the skin). Needs scene/mocap.js: uses ctx.mods.mocap or loads it. */
import * as THREE from 'three';
const rnd = s => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

export async function create(ctx, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/soldier/', group = new THREE.Group(), men = new Set(); group.name = 'soldiers';
  const [near, far, weave, mocap] = await Promise.all([ctx.glb(base + 'soldier.glb'), ctx.glb(base + 'soldier-far.glb'), ctx.tex(base + 'weave.webp', { repeat: true }), ctx.mods?.mocap ?? import('./mocap.js').then(m => m.create(ctx))]);
  const RH = 'mixamorigRightHand', wetU = { value: opts.wet ?? .35 };

  // ---- read a GLB back to plain metres in the bind pose, so that parts can be merged into one skin
  function parts(g) {
    const out = {}; g.scene.updateMatrixWorld(true); let bones, inv;
    g.scene.traverse(o => { if (!o.isMesh) return; const G = o.geometry, n = G.attributes.position.count, M = new THREE.Matrix4(), v = new THREE.Vector3(), P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), J = new Uint8Array(n * 4), W = new Float32Array(n * 4);
      if (o.isSkinnedMesh) { const h = o.skeleton.bones.findIndex(b => b.name === 'mixamorigHips'), hp = o.skeleton.bones[h].position; M.makeTranslation(hp.x, hp.y, hp.z).multiply(o.skeleton.boneInverses[h]); /* undo the quantization */
        if (!bones) { bones = o.skeleton.bones.map(b => b.name); const Q = M.clone().invert(); inv = o.skeleton.boneInverses.map(b => b.clone().multiply(Q)); } } else M.copy(o.matrixWorld);
      const nm = new THREE.Matrix3().getNormalMatrix(M), a = G.attributes;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(a.position, i).applyMatrix4(M).toArray(P, i * 3); v.fromBufferAttribute(a.normal, i).applyMatrix3(nm).normalize().toArray(N, i * 3); U[i * 2] = a.uv.getX(i); U[i * 2 + 1] = a.uv.getY(i);
        if (a.skinIndex) for (let k = 0; k < 4; k++) { J[i * 4 + k] = bones.indexOf(o.skeleton.bones[a.skinIndex.getComponent(i, k)].name); W[i * 4 + k] = a.skinWeight.getComponent(i, k); } }
      out[o.name] = { P, N, U, J, W, I: G.index.array, skin: !!o.isSkinnedMesh, mat: o.material }; });
    return { out, bones, inv };
  }
  const A = parts(near), B = parts(far);
  for (const L of [A, B]) { // the rifle goes into the right hand, where mocap wants it
    const r = L.out.rifle, h = L.bones.indexOf(RH), M = L.inv[h].clone().invert().multiply(mocap.rifleInHand), nm = new THREE.Matrix3().setFromMatrix4(M), v = new THREE.Vector3(); if (!r) continue; r.raw = { P: r.P.slice(), N: r.N.slice() };
    for (let i = 0; i < r.P.length; i += 3) { v.fromArray(r.P, i).applyMatrix4(M).toArray(r.P, i); v.fromArray(r.N, i).applyMatrix3(nm).normalize().toArray(r.N, i); }
    for (let i = 0; i < r.J.length; i += 4) { r.J[i] = h; r.W[i] = 1; }
  }
  const cache = {};
  function geometry(L, tag, list, face) {
    const key = tag + list.join() + face; if (cache[key]) return cache[key]; const ps = list.map(n => L.out[n]).filter(Boolean), g = new THREE.BufferGeometry();
    const cat = (k, T, m) => { const a = new T(ps.reduce((s, p) => s + p[k].length, 0)); let o = 0; for (const p of ps) { a.set(p[k], o); o += p[k].length; } return m ? m(a) : a; };
    const U = cat('U', Float32Array); for (let i = 0; i < U.length; i += 2) { const x = U[i] * 2048, y = U[i + 1] * 2048; if (x > 1023 && y < 513) U[i + 1] += face * .25; else if (x > 1022 && x < 1266 && y > 1538 && y < 1694) U[i] += face * 250 / 2048; }
    g.setAttribute('position', new THREE.BufferAttribute(cat('P', Float32Array), 3)); g.setAttribute('normal', new THREE.BufferAttribute(cat('N', Float32Array, a => Int8Array.from(a, x => Math.round(x * 127))), 3, true)); g.setAttribute('uv', new THREE.BufferAttribute(Uint16Array.from(U, x => Math.max(0, Math.min(65535, Math.round(x * 65535)))), 2, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(cat('J', Uint8Array), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(cat('W', Float32Array, a => { const w = Uint8Array.from(a, x => Math.round(x * 255)); for (let i = 0; i < w.length; i += 4) w[i] += 255 - w[i] - w[i + 1] - w[i + 2] - w[i + 3]; return w; }), 4, true));
    const I = []; let o = 0; for (const p of ps) { for (const i of p.I) I.push(i + o); o += p.P.length / 3; } g.setIndex(I);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .9, 0), 1.9); g.boundingBox = new THREE.Box3(new THREE.Vector3(-1.2, -.2, -1.2), new THREE.Vector3(1.2, 2.2, 1.2)); return cache[key] = g;
  }

  // ---- material: the baked maps, a woven cloth detail close up, and water
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.colorSpace = THREE.NoColorSpace; weave.anisotropy = 4;
  function material(src, detail) {
    const m = src.clone(); m.aoMapIntensity = 1; m.envMapIntensity = 1; for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = detail ? 4 : 2;
    m.onBeforeCompile = s => { s.uniforms.uWet = wetU; s.uniforms.uWeave = { value: weave };
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet; uniform sampler2D uWeave; float vCloth;')
        .replace('#include <map_fragment>', `vec4 texC = texture2D( map, vMapUv ); vCloth = clamp( texC.a * 2. - 1., 0., 1. ); texC.a = 1.; ${detail ? 'vec3 wv = texture2D( uWeave, vMapUv * 46. ).rgb; texC.rgb *= mix( 1., .62 + .76 * wv.b, vCloth );' : ''} texC.rgb *= 1. - uWet * .34 * vCloth; diffuseColor *= texC;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp( roughnessFactor * ( 1. - uWet * mix( .38, .14, vCloth ) ), .07, 1. );')
        .replace('#include <normal_fragment_maps>', detail ? THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale; mapN.xy += ( wv.xy * 2. - 1. ) * .55 * vCloth;') : '#include <normal_fragment_maps>'); };
    m.customProgramCacheKey = () => 'soldier' + (detail ? 1 : 0); return m;
  }
  const mats = [0, 1, 2, 3].map(i => { const c = new THREE.Color().setRGB(...[[1, 1, 1], [.90, .91, .88], [1.05, 1.02, .97], [.95, .97, 1.0]][i]); return [A, B].map((L, k) => { const m = material(L.out[k ? 'soldier-far' : 'soldier'].mat, !k); m.color.copy(c); return m; }); });

  const proto = (() => { const n = new THREE.Group(), src = near.scene.getObjectByName('mixamorigHips'); n.add(src.clone(true)); n.traverse(o => { if (o.isMesh) o.removeFromParent(); }); return n; })(), tmp = new THREE.Vector3();

  function spawn(o = {}) {
    const seed = o.seed ?? men.size, face = (o.variant ?? Math.floor(rnd(seed + 3) * 3)) % 3, gear = o.gear ?? ['pack', 'roll', ...(rnd(seed + 17) < .6 ? ['shovel'] : []), ...(rnd(seed + 23) < .8 ? ['canteen'] : [])], gun = o.rifle === false ? [] : ['rifle'];
    const root = new THREE.Group(), body = proto.clone(true), bone = {}; root.name = 'soldier'; root.add(body); root.scale.setScalar(.965 + .07 * rnd(seed + 31)); body.traverse(b => { bone[b.name] = b; });
    // fingers closed around the rifle: the clips have no finger tracks
    if (gun.length) for (const [S, k] of [['Left', -1], ['Right', 1]]) { for (const [f, a, b] of [['Index', S === 'Right' ? .95 : 1.0, 1.25], ['Middle', 1.28, 1.45]]) { bone[`mixamorig${S}Hand${f}1`].rotation.z = k * a; bone[`mixamorig${S}Hand${f}2`].rotation.z = k * b; } tmp.set(.69, -k * .47, k * .55).normalize(); bone[`mixamorig${S}HandThumb1`].quaternion.setFromAxisAngle(tmp, .92); bone[`mixamorig${S}HandThumb2`].quaternion.setFromAxisAngle(tmp, .95); }
    root.updateMatrixWorld(true);
    const mesh = [A, B].map((L, k) => { const m = new THREE.SkinnedMesh(geometry(L, k ? 'f' : 'n', k ? ['soldier-far', ...gun] : ['soldier', ...gear, ...gun], face), mats[Math.floor(rnd(seed + 41) * 4)][k]); m.bind(new THREE.Skeleton(L.bones.map(n => bone[n]), L.inv), new THREE.Matrix4()); m.bindMode = 'attached'; m.boundingSphere = m.geometry.boundingSphere.clone(); m.castShadow = m.receiveShadow = true; m.visible = !k; root.add(m); return m; });
    const c = mocap.controller(root, { seed, manual: true }), hold = new THREE.Object3D(); if (gun.length) c.attachRifle(hold); let lod = null, cur = 0;
    const man = { root, mesh, rig: c, variant: face, clips: mocap.clips, get dead() { return c.dead; }, bones: c.bones,
      play(n, p) { c.play(n, p); return man; }, setClip(n, fade = .18) { return man.play(n, { fade }); }, setLod(k) { lod = k; return man; },
      die(x = 0, z = 0) { c.die(x, z); return man; }, reset() { c.reset(); return man; },
      _tick(dt, cam) { if (!root.parent || !root.visible) return; const d = cam ? root.getWorldPosition(tmp).distanceTo(cam) : 0, L = lod ?? (d > (opts.lod ?? 13) * (cur ? .92 : 1.08) ? 1 : 0); if (L !== cur) { cur = L; mesh[0].visible = !L; mesh[1].visible = !!L; } c.near = d < 26; c.update(dt); },
      dispose() { c.dispose(); men.delete(man); root.removeFromParent(); for (const m of mesh) m.skeleton.dispose(); } };
    for (const k of ['move', 'aim', 'fire', 'hit', 'look', 'upper']) man[k] = (...a) => { c[k](...a); return man; };
    men.add(man); if (o.parent !== null) (o.parent || group).add(root); return man;
  }
  const api = { group, spawn, men, mocap, setWet(k) { wetU.value = k; }, update(dt, s) { const cam = s?.cam ?? ctx.camera?.position; for (const m of men) m._tick(dt, cam); },
    rifle() { const r = A.out.rifle, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(r.raw.P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(r.raw.N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(r.U, 2)); g.setIndex(Array.from(r.I)); const m = new THREE.Mesh(g, mats[0][0]); m.castShadow = true; return m; } };
  // opts.demo: [{ clip, mps, upper, x, z, yaw, seed, variant, lod, t }] for test pictures
  for (const d of opts.demo ?? []) { const m = spawn(d); m.root.position.set(d.x ?? 0, 0, d.z ?? 0); m.root.rotation.y = d.yaw ?? 0; if (d.lod !== undefined) m.setLod(d.lod); if (d.mps !== undefined) m.move(d.mps, d); else m.play(d.clip ?? 'Idle', { fade: 0 }); if (d.upper) m.upper(d.upper); for (let i = 0; i < (d.t ?? .5) * 30; i++) m._tick(1 / 30, ctx.camera?.position); }
  return api;
}
