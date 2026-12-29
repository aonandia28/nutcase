/* enemy.js : crowds of skinned men drawn with InstancedMesh and a baked bone animation texture. Three levels: near 9k triangles, mid 3.4k, far 1.1k.
   MODULE  create(ctx, opts) -> the crowd below plus  spawn({ seed, variant }) -> man { root, play(name,{fade,speed}), die(dirX,dirZ), reset(), dispose(), hitFlash(k), moveSpeed(mps), muzzle(v), joint(name,v), done() } | null when the pool is empty
             root is an empty Object3D (feet, faces +z): add it to the scene or to a boat, move and turn it, set root.visible. It is read every update().
   SQUAD   create(ctx, { squad: true }) or createSquad(ctx, { count: 14 }) : the same thing with the friendly soldier (assets/enemy/squad.glb + the textures of assets/soldier/soldier.glb)
   CROWD   createCrowd(ctx, { count, model, materialFrom, clips, near, mid, maxNear, maxMid, shadow }) -> Promise<crowd>
     count   how many men (28)
     model   glb path under ctx.base; needs skinned meshes named near, mid, far (missing levels fall back to the next one)
     materialFrom   glb path whose material (textures) is used instead of the model's own
     clips   array of glb paths or AnimationClips (default assets/mocap/clips.glb), added to the clips in the model
     near, mid   metres up to which the near and mid meshes are used (9 and 28 for a 60 degree lens, scaled for zoom); maxNear 4, maxMid 14
     Kit: the model carries 4 to 6 fixed combinations (Armature.extras.combos). Each has its own index range, so what a man does not wear costs nothing.
   crowd.group                       add to the scene once
   crowd.update(dt, state)           call once per frame, before render
   crowd.clips                       { name: { duration, loop, speed } }  speed = ground speed in m/s at rate 1
   per man, i = 0..count-1:
     position(i, x, y, z)   feet      yaw(i, radians)   0 faces +z       lean(i, pitch, roll) optional
     clip(i, name, { fade=.18, rate, phase, loop, hold, restart })   same name again is a no-op unless restart:true ; one-shots hold their last frame
     speed(i, mps)          sets the clip rate so the feet do not slide
     visible(i, bool)       hitFlash(i, 0..1 = 1)   fades by itself in 0.12 s
     tint(i, r, g, b)       multiplies the albedo ; scale(i, s) ; combo(i, k) which kit he wears (seeded by default)
     fall(i, dirX, dirZ)    dir = where the bullet goes. Picks a fall, turns and slides it clear of other fallen men, lays him along the slope, drops his weapon,
                            and sinks him into the sand from 5 to 7.6 s. Meanwhile the height and visibility of his root are ignored. The next clip() ends it.
     done(i)                true when a one-shot has finished
     joint(i, 'Head'|'RightHand'|..., outVec3)  world position, for hit tests and muzzle flashes ; muzzle(i, outVec3)
   crowd.man(i)                      small object with the same setters without the index: m.position(x,y,z) ...
   crowd.stats                       { near, mid, far, shadow, tris } of the last frame
   crowd.uniforms                    crowdLift.value (sky bounce, 1.7), crowdWet.value (wet sand colour, w = amount)
   crowd.materials                   the MeshStandardMaterials, for looks                                                              */
import * as THREE from 'three';

const FPS = 30, HEAD = /* glsl */`
attribute vec4 skinIndex; attribute vec4 skinWeight; attribute vec4 iAnim; attribute vec4 iTint; attribute float _kit;
uniform highp sampler2D boneAnim; uniform vec2 boneAnimSize; varying vec4 vCrowd;
vec4 bRow(float b, float k, float row) { return textureLod(boneAnim, vec2((b * 3.0 + k + 0.5) / boneAnimSize.x, (row + 0.5) / boneAnimSize.y), 0.0); }
void bAdd(inout vec4 a, inout vec4 b, inout vec4 c, float j, float w, float row) { if (w < 0.004) return; a += w * bRow(j, 0.0, row); b += w * bRow(j, 1.0, row); c += w * bRow(j, 2.0, row); }
void bPose(inout vec4 a, inout vec4 b, inout vec4 c, float row, float w) {
  bAdd(a, b, c, skinIndex.x, skinWeight.x * w, row); bAdd(a, b, c, skinIndex.y, skinWeight.y * w, row);
#ifndef CROWD_FAR
  bAdd(a, b, c, skinIndex.z, skinWeight.z * w, row); bAdd(a, b, c, skinIndex.w, skinWeight.w * w, row);
#endif
}
`, BASE = /* glsl */`
  vec4 cA = vec4(0.0), cB = vec4(0.0), cC = vec4(0.0);
#ifdef CROWD_FAR
  float cN = 1.0 / max(0.01, skinWeight.x + skinWeight.y);
#else
  float cN = 1.0 / max(0.01, skinWeight.x + skinWeight.y + skinWeight.z + skinWeight.w);
#endif
  bPose(cA, cB, cC, iAnim.x, (1.0 - iAnim.z) * cN); if (iAnim.z > 0.001) bPose(cA, cB, cC, iAnim.y, iAnim.z * cN);
  vCrowd = vec4(iTint.rgb, iAnim.w); if (((int(iTint.a) >> int(_kit + 0.5)) & 1) == 0) { cA = cB = cC = vec4(0.0); } // the weapon he let go of
`, NORMAL = /* glsl */`
  objectNormal = vec3(dot(cA.xyz, objectNormal), dot(cB.xyz, objectNormal), dot(cC.xyz, objectNormal));
#ifdef USE_TANGENT
  objectTangent = vec3(dot(cA.xyz, objectTangent), dot(cB.xyz, objectTangent), dot(cC.xyz, objectTangent));
#endif
`, SKIN = /* glsl */`
  { vec4 p = vec4(transformed, 1.0); transformed = vec3(dot(cA, p), dot(cB, p), dot(cC, p)); }
`, FACE = /* glsl */`#include <uv_vertex>
  { vec2 q = uv * 2048.0, d = vec2(0.0); float f = float(int(iTint.a) >> 20); // three faces, with hands to match, in one texture
    if (q.x > 1023.0 && q.y < 513.0) d.y = f * 0.25; else if (q.x > 1022.0 && q.x < 1266.0 && q.y > 1538.0 && q.y < 1694.0) d.x = f * 250.0 / 2048.0;
${['Map', 'NormalMap', 'RoughnessMap', 'MetalnessMap', 'AoMap'].map(n => `#ifdef USE_${n.toUpperCase()}\n    v${n}Uv += d;\n#endif`).join('\n')}
  }`;

function patch(mat, U, level, depth, squad) {
  mat.defines = { ...mat.defines, ...(level === 2 ? { CROWD_FAR: 1 } : {}) };
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U); if (depth) s.vertexShader = s.vertexShader.replace(/#ifdef USE_DISPLACEMENTMAP[\s\S]*?#endif/, '');
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + HEAD).replace('#include <skinnormal_vertex>', NORMAL).replace('#include <skinning_vertex>', SKIN);
    s.vertexShader = depth ? s.vertexShader.replace('#include <begin_vertex>', BASE + '\n#include <begin_vertex>') : s.vertexShader.replace('#include <skinbase_vertex>', BASE); // the depth shader has skinbase inside an #ifdef
    if (depth) return; if (squad) s.vertexShader = s.vertexShader.replace('#include <uv_vertex>', FACE);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vCrowd; uniform vec4 crowdWet; uniform float crowdLift;')
      .replace('#include <color_fragment>', `${level ? '' : `
  vec2 cW = vMapUv * 1536.0 * 1.9; float cF = 1.0 - smoothstep(0.45, 1.4, max(fwidth(cW.x), fwidth(cW.y))); // twill thread, fades out before it can shimmer
  ${squad ? 'cF *= clamp(diffuseColor.a * 2.0 - 1.0, 0.0, 1.0); // this texture keeps a cloth mask in alpha' : ''}
  diffuseColor.rgb *= 1.0 + 0.10 * cF * (sin(cW.x + cW.y) * 0.6 + sin(cW.x * 0.5 - cW.y * 1.5) * 0.4);`}
#include <color_fragment>
  diffuseColor.rgb *= vCrowd.rgb;
#ifdef USE_COLOR_ALPHA
  float cWet = smoothstep(0.12, 0.62, (1.0 - vColor.a) * (0.75 + 1.6 * dot(diffuseColor.rgb, vec3(1.0)))); // sea and sand up to the thighs
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 0.6, crowdWet.rgb * vColor.g, 0.55), cWet * crowdWet.a);
#endif
  diffuseColor.a = 1.0;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef USE_COLOR_ALPHA\n  roughnessFactor = mix(roughnessFactor, 0.42, cWet * crowdWet.a);\n#endif')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n  reflectedLight.indirectDiffuse *= crowdLift * (1.0 + 1.6 * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0)); // sky bounce, and the pale fuzz wool shows at its edges')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vCrowd.w * vec3(1.0, 0.72, 0.42) * (0.05 + 0.7 * pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.0));');
  };
  mat.customProgramCacheKey = () => 'crowd' + level + (depth ? 'D' : '') + (squad ? 'S' : ''); return mat;
}

// samples every clip at 30 fps into one RGBA16F texture: a row is a frame, a bone is 3 texels (3x4 matrix). Rows are filtered, so frames interpolate for free.
function bake(root, skeleton, clips, opts) {
  const bones = skeleton.bones, n = bones.length, info = {}, mixer = new THREE.AnimationMixer(root); let rows = 0;
  for (const c of clips) { const x = c.userData || {}, loop = opts.loop ? opts.loop(c.name) : 'loop' in x ? x.loop : !/die|death|fall|dead|hit|fire|reload|throw|dive|get_?up|jump/i.test(c.name), f = Math.max(2, Math.round(c.duration * FPS) + 1); info[c.name] = { clip: c, row: rows, frames: f, duration: Math.max(c.duration, 1e-3), loop, speed: 0, meta: x }; rows += f; }
  const W = n * 3, data = new Float32Array(W * rows * 4), m = new THREE.Matrix4(), pos = new Float32Array(rows * n * 3), hand = new Float32Array(rows * 16), rh = bones.findIndex(b => /right_?hand$/i.test(b.name)), inv = root.matrixWorld.clone().invert();
  const hips = bones.findIndex(b => /hips|pelvis/i.test(b.name)), short = b => b.name.replace(/^mixamorig:?/, ''), foot = s => { let i = bones.findIndex(b => new RegExp('^' + s + '.*foot', 'i').test(short(b))); return i >= 0 ? i : bones.findIndex(b => new RegExp('foot.*[._]?' + s[0] + '$', 'i').test(short(b))); }, feet = [foot('left'), foot('right')];
  for (const c of clips) {
    const q = info[c.name], a = mixer.clipAction(c); a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; a.reset().play(); let x0, z0, dx = 0, dz = 0;
    const at = t => { a.paused = false; a.enabled = true; a.time = Math.min(t, Math.max(0, c.duration - 1e-4)); mixer.update(0); root.updateMatrixWorld(true); }, h = new THREE.Vector3(), hip = () => h.setFromMatrixPosition(bones[hips].matrixWorld).applyMatrix4(inv);
    if (q.loop && hips >= 0) { at(0); hip(); x0 = h.x; z0 = h.z; at(c.duration); hip(); dx = h.x - x0; dz = h.z - z0; } // remove travel from loops: the game moves the man
    for (let f = 0; f < q.frames; f++) { const k = f / (q.frames - 1); at(k * c.duration);
      for (let b = 0; b < n; b++) { m.multiplyMatrices(inv, bones[b].matrixWorld); const e = m.elements, o3 = ((q.row + f) * n + b) * 3; e[12] -= dx * k; e[14] -= dz * k; pos[o3] = e[12]; pos[o3 + 1] = e[13]; pos[o3 + 2] = e[14]; if (b === rh) m.toArray(hand, (q.row + f) * 16); m.multiply(skeleton.boneInverses[b]); const o = ((q.row + f) * W + b * 3) * 4; for (let r = 0; r < 3; r++) for (let cc = 0; cc < 4; cc++) data[o + r * 4 + cc] = e[cc * 4 + r]; } }
    a.stop(); mixer.uncacheAction(c);
    const travel = Math.hypot(dx, dz) / q.duration; q.speed = travel;
    if (q.loop && travel < 0.3 && feet[0] >= 0 && feet[1] >= 0) { // in place: speed of the lowest foot, taken over the frames where it is on the ground
      const v = []; for (let f = 0; f < q.frames - 1; f++) { const y = feet.map(b => pos[((q.row + f) * n + b) * 3 + 1]), b = feet[y[0] < y[1] ? 0 : 1], o = ((q.row + f) * n + b) * 3; v.push(Math.hypot(pos[o + n * 3] - pos[o], pos[o + n * 3 + 2] - pos[o + 2]) * (q.frames - 1) / q.duration); }
      v.sort((a, b) => a - b); q.speed = v[v.length >> 1] || 0; if (q.speed < 0.4) q.speed = 0; } if ('speed' in q.meta) q.speed = q.meta.speed;
  }
  const half = new Uint16Array(data.length); for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const tex = new THREE.DataTexture(half, W, rows, THREE.RGBAFormat, THREE.HalfFloatType); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  return { tex, info, pos, hand, n, W, rows };
}

export const KIT = { lames: 1, cover: 2, mask: 3, face1: 4, face2: 5, scarf: 6, pack: 7, small: 8, bags: 9, strap: 10, shovel: 11, radio: 12, rifle: 13, smg: 14, brow: 15 };
const ALL = 0xffff, GUN = 1 << KIT.rifle | 1 << KIT.smg, SHADE = 1 | 1 << KIT.lames | 1 << KIT.pack | 1 << KIT.rifle; // SHADE: the kit that is big enough to matter in a shadow

export async function createCrowd(ctx, opts = {}) {
  const { count = 28, near = 9, mid = 28, maxNear = 4, maxMid = 14, shadow = true, squad = false } = opts, base = ctx.base ?? '/', load = p => ctx.glb(base + p), sources = [];
  const clipsOf = g => g.animations.map((c, i) => { c.userData = { ...(g.parser?.json.animations?.[i]?.extras), ...c.userData }; return c; });
  const [gltf, dress, ...more] = await Promise.all([load(opts.model || 'assets/enemy/enemy.glb'), opts.materialFrom ? load(opts.materialFrom) : null, ...(opts.clips || ['assets/mocap/clips.glb']).map(c => typeof c === 'string' ? load(c).then(g => (sources.push(g), clipsOf(g))) : [c])]), root = gltf.scene;
  const byName = new Map([...clipsOf(gltf), ...more.flat()].filter(c => !opts.only || opts.only.includes(c.name)).map(c => [c.name, c]));
  root.updateMatrixWorld(true); const skinned = []; let combos, look; root.traverse(o => { if (o.isSkinnedMesh) skinned.push(o); combos = combos || o.userData.combos; }); dress?.scene.traverse(o => { look = look || (o.isMesh && o.material); });
  const sk = skinned[0].skeleton, keep = sk.bones.map(b => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  const B = bake(root, sk, [...byName.values()], opts); for (const [b, p, q, s] of keep) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); }
  const tag = (o, re) => re.test(o.name) || (o.parent && re.test(o.parent.name)), LV = [/near|lod0/i, /mid|lod1/i, /far|lod2/i].map(re => skinned.filter(o => tag(o, re)));
  if (!LV[0].length) LV[0] = skinned.filter(o => !LV[1].includes(o) && !LV[2].includes(o)); if (!LV[2].length) LV[2] = LV[1].length ? LV[1] : LV[0]; if (!LV[1].length) LV[1] = LV[2];
  // the packer quantizes each level with its own scale, hidden in that level's inverse bind matrices: bring them all to the first one's space
  const fixed = new Map(), D0 = sk.boneInverses[0].clone().invert(); for (const o of skinned) { const C = D0.clone().multiply(o.skeleton.boneInverses[0]), e = C.elements; if (Math.abs(e[0] - 1) + Math.abs(e[12]) + Math.abs(e[13]) + Math.abs(e[14]) < 1e-5) continue; const p = o.geometry.attributes.position, a = new Float32Array(p.count * 3), v = new THREE.Vector3(), g = new THREE.BufferGeometry(); for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(C).toArray(a, i * 3); for (const k in o.geometry.attributes) g.setAttribute(k, o.geometry.attributes[k]); g.setIndex(o.geometry.index); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); fixed.set(o, { name: o.name, parent: o.parent, material: o.material, skeleton: o.skeleton, geometry: g }); }
  LV.forEach((l, i) => { LV[i] = l.map(o => fixed.get(o) || o); });
  const kitted = !!combos && !!LV[0][0].geometry.attributes._kit; if (!kitted) combos = [ALL];
  const U = { boneAnim: { value: B.tex }, boneAnimSize: { value: new THREE.Vector2(B.W, B.rows) }, crowdWet: { value: new THREE.Vector4(0.105, 0.082, 0.055, opts.wet ?? 1) }, crowdLift: { value: opts.lift ?? 1.7 } }, group = new THREE.Group(); group.name = squad ? 'squad' : 'crowd';
  const dyn = (n, k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * k), k); a.setUsage(THREE.DynamicDrawUsage); return a; };

  // ---- one slot = level x kit combination: shared vertices, own index, own instances. A slot without men this frame draws nothing
  const materials = []; let gunSlot = null;
  const slot = (geo, index, mat) => { const g = new THREE.BufferGeometry(), b = { m: dyn(count, 16), anim: dyn(count, 4), tint: dyn(count, 4), n: 0, tris: index.count / 3 }; for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(index); g.setAttribute('iAnim', b.anim); g.setAttribute('iTint', b.tint);
    const im = b.mesh = new THREE.InstancedMesh(g, mat, count); im.instanceMatrix = b.m; im.count = 0; im.frustumCulled = false; im.receiveShadow = true; group.add(im); return b; };
  const indexOf = (geo, mask) => { const I = geo.index, K = geo.attributes._kit; if (!K || mask === ALL) return I; const out = []; for (let i = 0; i < I.count; i += 3) if (mask >> Math.round(K.getX(I.getX(i))) & 1) out.push(I.getX(i), I.getX(i + 1), I.getX(i + 2)); return new THREE.BufferAttribute(new Uint16Array(out), 1); };
  const slots = LV.map((list, l) => { const mats = list.map(s => { const m = patch((look || s.material).clone(), U, l, false, squad); m.vertexColors = !!s.geometry.attributes.color; m.transparent = false; m.alphaTest = 0; materials.push(m); return m; });
    if (l === 1 && kitted) gunSlot = slot(list[0].geometry, indexOf(list[0].geometry, GUN), mats[0]);
    return combos.map(mask => list.map((s, k) => slot(s.geometry, indexOf(s.geometry, mask), mats[k]))); });
  // shadows: one draw of the far mesh. Its count is 0 outside the shadow pass
  const shades = shadow ? LV[2].map((s, k) => { const b = slot(s.geometry, indexOf(s.geometry, kitted ? SHADE : ALL), slots[2][0][k].mesh.material), im = b.mesh; b.shade = im.castShadow = true; im.receiveShadow = false; im.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), U, 2, true); im.onBeforeShadow = () => { im.count = b.n; }; im.onAfterShadow = () => { im.count = 0; }; return b; }) : [];
  const all = [...slots.flat(2), ...shades, ...(gunSlot ? [gunSlot] : [])];

  // ---- the men
  const seed = i => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); }, first = opts.start || (B.info.Run ? 'Run' : Object.keys(B.info)[0]), v3 = () => new THREE.Vector3(), m4 = () => new THREE.Matrix4();
  const vary = (m, i) => { const g = squad ? 0.9 + 0.16 * seed(i) : 0.78 + 0.34 * seed(i), w = (seed(i + 50) - 0.5) * (squad ? 0.06 : 0.12); m.s = 0.96 + 0.08 * seed(i + 90); m.tint = [g * (1 + w), g, g * (1 - w)]; m.base = 0.95 + 0.1 * seed(i + 33); m.combo = Math.abs(Math.floor(i)) % combos.length; m.face = squad ? Math.floor(seed(i + 3) * 3) % 3 : 0; return m; };
  const men = Array.from({ length: count }, (_, i) => vary({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, on: true, in: false, d: 0, root: null, flash: 0, a: { c: B.info[first], t: seed(i + 7) * B.info[first].duration, hold: false }, b: null, w: 1, fade: 1, rate: 1,
    gun: 0, let: 0, gp: v3(), gq: new THREE.Quaternion(), gr: new THREE.Quaternion(), gt: v3(), dead: false, dt: 0, tw: 0, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, nx: 0, nz: 0, sink: 0, spot: null }, i));
  const rowOf = s => { const k = s.t / s.c.duration; return s.c.row + (s.c.loop && !s.hold ? k - Math.floor(k) : Math.min(1, Math.max(0, k))) * (s.c.frames - 1); };
  const E = new THREE.Euler(0, 0, 0, 'YXZ'), Q = new THREE.Quaternion(), P = v3(), S = v3(), UP = new THREE.Vector3(0, 1, 0), M = m4(), T1 = m4(), PV = m4(), FR = new THREE.Frustum(), SP = new THREE.Sphere(v3(), 1.4), CP = v3();
  const matrix = m => { if (!m.root) { E.set(m.pitch, m.yaw, m.roll); M.makeRotationFromEuler(E); } else M.copy(m.root.matrixWorld);
    if (m.dead) { const k = Math.min(1, m.dt / 0.9), f = k * (2 - k); M.setPosition(0, 0, 0).premultiply(T1.makeRotationFromQuaternion(Q.setFromUnitVectors(UP, P.set(m.nx * f, 1, m.nz * f).normalize()))).multiply(T1.makeRotationY(m.tw * f)); }
    return M.setPosition(m.x, m.y, m.z).scale(S.setScalar(m.s)); };
  const boneIx = new Map(), findBone = name => { if (!boneIx.has(name)) { let i = sk.bones.findIndex(b => b.name === name); if (i < 0) i = sk.bones.findIndex(b => b.name.toLowerCase().replace(/^mixamorig:?/, '').replace(/[^a-z0-9]/g, '') === name.toLowerCase()); boneIx.set(name, i); } return boneIx.get(name); };

  // ---- a falling man lets go of his weapon: the weapon alone, moved so that the hand of a fixed frame carries it to the ground
  let hold; for (const f of sources) f.scene?.traverse(o => { hold = hold || o.userData?.rifleInHand; }); hold = hold || { q: [-0.36031, 0.39841, 0.62559, -0.56576], p: [-0.07804, -0.02732, 0.04048] };
  const rih = m4().compose(new THREE.Vector3(...hold.p), new THREE.Quaternion(...hold.q), new THREE.Vector3(1, 1, 1)), GI = rih.clone().invert().multiply(m4().fromArray(B.hand, B.info[first].row * 16).invert()), H1 = m4(), W1 = m4(), vX = v3(), vY = v3(), vZ = v3();
  const ground = (x, z, or) => { const h = ctx.height ? ctx.height(x, z) : or; return Math.abs(h - or) < 1.2 ? h : or; };
  const release = m => { H1.fromArray(B.hand, Math.round(rowOf(m.a)) * 16); W1.multiplyMatrices(matrix(m), H1).multiply(rih).decompose(m.gp, m.gq, S);
    vZ.set(0, 0, 1).applyQuaternion(m.gq); vZ.y = 0; if (vZ.lengthSq() < 0.05) vZ.set(Math.sin(m.x * 9), 0, Math.cos(m.z * 9)); vZ.normalize(); vX.set(1, 0, 0).applyQuaternion(m.gq); vX.set(0, vX.y < 0 ? -1 : 1, 0); vY.crossVectors(vZ, vX); m.gr.setFromRotationMatrix(W1.makeBasis(vX, vY, vZ)); // on its side
    m.gt.set(m.gp.x - m.x, 0, m.gp.z - m.z).normalize().multiplyScalar(0.22).add(m.gp); m.gt.y = ground(m.gt.x, m.gt.z, m.y) + 0.028; m.gun = 1e-4; };

  // ---- where he may lie: circles round feet, hips and head at the end of the clip, against those of the men already down
  const ends = {}, spots = (name, yaw, x, z) => (ends[name] = ends[name] || ['LeftFoot', 'RightFoot', 'Hips', 'Head'].map(n => { const c = B.info[name], o = ((c.row + c.frames - 1) * B.n + findBone(n)) * 3; return [B.pos[o], B.pos[o + 2]]; })).map(([a, b]) => [x + a * Math.cos(yaw) + b * Math.sin(yaw), z - a * Math.sin(yaw) + b * Math.cos(yaw)]);
  let falls = 0;

  // ---- writing instances
  const row = (b, m, w, mask) => { const a = b.anim.array, t = b.tint.array, o = b.n++ * 4; a[o] = rowOf(m.a); a[o + 1] = m.b ? rowOf(m.b) : 0; a[o + 2] = w; a[o + 3] = m.flash; t[o] = m.tint[0]; t[o + 1] = m.tint[1]; t[o + 2] = m.tint[2]; t[o + 3] = mask; };
  const put = (list, m) => { matrix(m); const w = m.b ? 1 - m.w * m.w * (3 - 2 * m.w) : 0, mask = (m.gun > 0 ? ALL & ~GUN : ALL) + m.face * 1048576; for (const b of list) { M.toArray(b.m.array, b.n * 16); row(b, m, w, mask); } };
  const putGun = m => { const b = gunSlot, f = Math.min(1, m.gun / 0.36), a = b.anim.array, t = b.tint.array, o = b.n * 4; P.lerpVectors(m.gp, m.gt, f); P.y = m.gp.y + (m.gt.y - m.gp.y) * f * f - m.sink; Q.slerpQuaternions(m.gq, m.gr, f * (2 - f)); W1.compose(P, Q, S.setScalar(m.s)).multiply(GI).toArray(b.m.array, b.n++ * 16);
    a[o] = B.info[first].row; a[o + 1] = a[o + 2] = a[o + 3] = 0; t[o] = t[o + 1] = t[o + 2] = 0.9; t[o + 3] = combos[m.combo] & GUN; };
  const cmp = (a, b) => (b.in - a.in) || a.d - b.d, stats = { near: 0, mid: 0, far: 0, shadow: 0, tris: 0 }, order = [], NOPT = {};

  const api = { group, clips: B.info, materials, stats, count, texture: B.tex, uniforms: U, bones: sk.bones.map(b => b.name),
    position(i, x, y, z) { const m = men[i]; if (x.isVector3) { m.x = x.x; m.y = x.y; m.z = x.z; } else { m.x = x; m.y = y; m.z = z; } },
    yaw(i, a) { men[i].yaw = a; }, lean(i, p, r = 0) { men[i].pitch = p; men[i].roll = r; }, scale(i, s) { men[i].s = s; }, visible(i, v) { men[i].on = v; },
    hitFlash(i, v = 1) { men[i].flash = v; }, combo(i, k) { men[i].combo = k % combos.length; }, tint(i, r, g, b) { const t = men[i].tint; t[0] = r; t[1] = g; t[2] = b; },
    clip(i, name, o = NOPT) { const c = B.info[name], m = men[i]; if (!c) { console.warn('crowd: no clip', name); return; } if (o.rate !== undefined) m.rate = o.rate; if (m.a.c === c && !o.restart) return;
      const f = o.fade ?? 0.18; m.b = f > 0 ? m.a : null; m.fade = f; m.w = f > 0 ? 0 : 1; m.a = { c, hold: o.loop === false || !!o.hold, t: (o.phase ?? (c.loop ? seed(i + 7) : 0)) * c.duration };
      m.gun = 0; m.dead = false; m.sink = 0; m.spot = null; m.let = kitted && c.meta.rifle === false && /fall|dead/i.test(name) ? (c.duration < 0.1 ? 1e-3 : 0.16 + 0.2 * seed(i + 61)) : 0; },
    speed(i, v) { const m = men[i], c = m.a.c; if (c.speed) m.rate = v / (c.speed * m.s * m.base); },
    fall(i, dx = 0, dz = 0) { const m = men[i]; if (m.root) { m.root.updateWorldMatrix(true, false); const e = m.root.matrixWorld.elements; m.x = e[12]; m.y = e[13]; m.z = e[14]; } m.dead = false; matrix(m);
      const e = M.elements, yaw = Math.atan2(e[8], e[10]), ahead = e[8] * dx + e[10] * dz, k = ++falls, names = (ahead > 0 ? ['HitFall', 'FallSide', 'HitFall'] : ['FallBack', 'FallSide', 'FallBack', 'HitFall']).filter(n => B.info[n]); if (!names.length) return;
      const name = names[k % names.length], tw0 = (((k * 0.382) % 1) - 0.5) * 2.2, down = men.filter(o => o !== m && o.on && o.dead && o.dt < 7 && Math.hypot(o.x1 - m.x, o.z1 - m.z) < 5.5); let best = 1e9, bx = 0, bz = 0, bt = tw0;
      for (let a = 0; a < (down.length ? 41 : 1); a++) for (let t = 0; t < (a ? 4 : 1); t++) { const r = 0.4 * Math.ceil(a / 8), q = a * 0.785 + k, ox = r * Math.cos(q), oz = r * Math.sin(q), tw = tw0 + (t % 2 ? 1 : -1) * Math.ceil(t / 2) * 0.8; let c = r + Math.abs(tw - tw0) * 0.1; if (c >= best) continue;
        for (const s of spots(name, yaw + tw, m.x + ox, m.z + oz)) for (const o of down) for (const p of o.spot) c += Math.max(0, 0.8 - Math.hypot(s[0] - p[0], s[1] - p[1])) * 12; if (c < best) { best = c; bx = ox; bz = oz; bt = tw; } }
      const { x, y, z } = m; api.clip(i, name, { fade: 0.1, rate: 0.9 + 0.25 * ((k * 0.618) % 1), restart: true }); m.flash = 1; m.dead = true; m.dt = 0; m.tw = bt; m.x0 = x; m.y0 = y; m.z0 = z; m.x1 = x + bx; m.z1 = z + bz; m.spot = spots(name, yaw + bt, m.x1, m.z1);
      m.y1 = y + ground(m.x1, m.z1, y) - ground(x, z, y); const [cx, cz] = m.spot[2], lim = v => Math.max(-0.35, Math.min(0.35, v / 1.2)); m.nx = lim(ground(cx - 0.6, cz, y) - ground(cx + 0.6, cz, y)); m.nz = lim(ground(cx, cz - 0.6, y) - ground(cx, cz + 0.6, y)); },
    done(i) { const s = men[i].a; return (!s.c.loop || s.hold) && s.t >= s.c.duration; },
    joint(i, name, out) { const b = findBone(name), m = men[i]; if (b < 0) return null; const r = rowOf(m.a), f = Math.min(m.a.c.row + m.a.c.frames - 2, Math.floor(r)), k = r - f, o = (f * B.n + b) * 3, p = o + B.n * 3; out.set(B.pos[o] + (B.pos[p] - B.pos[o]) * k, B.pos[o + 1] + (B.pos[p + 1] - B.pos[o + 1]) * k, B.pos[o + 2] + (B.pos[p + 2] - B.pos[o + 2]) * k);
      if (m.root && !m.dead) { const e = m.root.matrixWorld.elements; m.x = e[12]; m.y = e[13]; m.z = e[14]; } return out.applyMatrix4(matrix(m)); },
    muzzle(i, out) { return api.joint(i, 'Muzzle', out) || api.joint(i, 'RightHand', out); },
    man(i) { return men[i].api || (men[i].api = Object.fromEntries(['position', 'yaw', 'lean', 'scale', 'visible', 'hitFlash', 'tint', 'combo', 'clip', 'speed', 'fall', 'done', 'joint', 'muzzle'].map(k => [k, (...a) => api[k](i, ...a)]))); },
    vary(i, s) { vary(men[i], s); }, bind(i, o) { men[i].root = o; },
    update(dt) {
      const cam = opts.camera || ctx.camera; cam.updateMatrixWorld(); PV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); FR.setFromProjectionMatrix(PV); CP.setFromMatrixPosition(cam.matrixWorld);
      const zoom = 1.732 / cam.projectionMatrix.elements[5]; order.length = 0; // lens factor: a tele lens needs the near mesh from further away
      for (let i = 0; i < count; i++) { const m = men[i]; if (!m.on) continue; const r = m.rate * m.base; m.a.t += dt * r; if (m.b) { m.b.t += dt * r; m.w += dt / m.fade; if (m.w >= 1) { m.w = 1; m.b = null; } } if (m.flash > 0) m.flash = Math.max(0, m.flash - dt / 0.12);
        if (m.dead) { m.dt += dt; const k = Math.min(1, m.dt / 0.9), f = k * (2 - k), q = Math.min(1, Math.max(0, (m.dt - 5) / 2.6)); if (q >= 1) continue; m.sink = q * q * (3 - 2 * q) * 0.62; m.x = m.x0 + (m.x1 - m.x0) * f; m.z = m.z0 + (m.z1 - m.z0) * f; m.y = m.y0 + (m.y1 - m.y0) * f - m.sink; }
        if (m.root) { let p = m.root, v = true; while (p) { v = v && p.visible; p = p.parent; } if (!v && !(m.dead && m.dt > 4)) continue; m.root.updateWorldMatrix(true, false); if (!m.dead) { const e = m.root.matrixWorld.elements; m.x = e[12]; m.y = e[13]; m.z = e[14]; } }
        if (m.let > 0 && (m.let -= dt) <= 0) release(m); else if (m.gun > 0) m.gun += dt;
        m.d = Math.hypot(m.x - CP.x, m.y + 0.9 - CP.y, m.z - CP.z) * zoom; SP.center.set(m.x, m.y + 0.9, m.z); m.in = FR.intersectsSphere(SP); order.push(m); }
      order.sort(cmp); for (const b of all) b.n = 0; stats.near = stats.mid = stats.far = stats.shadow = stats.tris = 0;
      for (const m of order) { if (m.in) { const l = m.d < near && stats.near < maxNear ? 0 : m.d < mid && stats.mid < maxMid ? 1 : 2; stats[l === 0 ? 'near' : l === 1 ? 'mid' : 'far']++; put(slots[l][m.combo], m); if (m.gun > 0 && gunSlot) putGun(m); } if (shadow) { put(shades, m); stats.shadow++; } }
      for (const b of all) { stats.tris += b.n * b.tris; b.mesh.count = b.shade ? 0 : b.n; if (b.n) for (const a of [b.m, b.anim, b.tint]) { a.clearUpdateRanges(); a.addUpdateRange(0, b.n * a.itemSize); a.needsUpdate = true; } }
    },
    dispose() { B.tex.dispose(); for (const { mesh: im } of all) { im.geometry.dispose(); im.material.dispose(); im.customDepthMaterial?.dispose(); im.dispose(); } } };
  return api;
}

// adds spawn() to a crowd: a pool of men that follow Object3D roots
export function pool(c) {
  const free = []; for (let i = c.count - 1; i >= 0; i--) { c.visible(i, false); free.push(i); }
  const pick = (...n) => n.find(x => c.clips[x]);
  c.spawn = ({ seed, variant } = {}) => { if (!free.length) return null; const i = free.pop(), root = new THREE.Object3D(); let live = true; root.name = 'man' + i; c.bind(i, root); c.vary(i, seed ?? i); c.visible(i, true); c.clip(i, pick('Idle', 'Run'), { fade: 0, rate: 1, restart: true });
    const man = { root, index: i, variant,
      play(name, o = {}) { let k = c.clips[name] ? name : { Sprint: 'Run', Wade: 'Run' }[name] || name; if (i % 2 && c.clips[k + '2']) k += '2'; c.clip(i, k, { fade: o.fade, rate: o.speed ?? 1, restart: o.restart }); },
      moveSpeed(v) { c.speed(i, v); }, hitFlash(k) { c.hitFlash(i, k); }, muzzle(v) { return c.muzzle(i, v); }, joint(n, v) { return c.joint(i, n, v); }, done() { return c.done(i); },
      die(dx = 0, dz = 0) { c.fall(i, dx, dz); }, // dir = where the bullet goes: from behind he falls on his face
      reset() { c.hitFlash(i, 0); c.clip(i, pick('Run', 'Idle'), { fade: 0, rate: 1, restart: true }); },
      dispose() { if (!live) return; live = false; c.visible(i, false); c.bind(i, null); root.removeFromParent(); free.push(i); } }; return man; };
  return c;
}
export const createSquad = (ctx, o = {}) => createCrowd(ctx, { count: 14, model: 'assets/enemy/squad.glb', materialFrom: 'assets/soldier/soldier.glb', ...o, squad: true }).then(pool);

// module contract. opts.demo lays the men out on the beach for pictures.
export async function create(ctx, opts = {}) {
  if (opts.squad) return createSquad(ctx, opts);
  const c = await createCrowd(ctx, opts);
  if (!opts.demo) return pool(c);
  const names = opts.demo === true ? Object.keys(c.clips) : opts.demo, w = opts.cols || 7, g = opts.gap || 1.6, j = opts.jit ?? 0.35;
  for (let i = 0; i < c.count; i++) { const x = (i % w - (w - 1) / 2) * g + j * Math.sin(i * 9.1), z = -Math.floor(i / w) * g * 1.3 + j * Math.cos(i * 5.3); c.position(i, x, ctx.height(x, z), z); c.yaw(i, opts.yaw || 0); c.clip(i, names[i % names.length], { fade: 0, phase: opts.phase, restart: true }); }
  return c;
}
