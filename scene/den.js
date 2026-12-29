// The squirrel's home: hollow, bed, shelves, lantern; the acorn; the gun nest of the woods; bushes.
// create(ctx, opts) -> {
//   den        Group, already at (0, HY, 0). Same hollow, door (centre 0,HY,0, radius .62), floor (HY-.72), bed (.36, 1.62) as base.html; the lamp hangs at (-.36, HY+.68, 1.45), a bit further in, so that a phone sees it
//   setOn(b)   show or hide the den and its lamp light (the light stays in the scene at intensity 0, so nothing recompiles)
//   stash(n)   acorns in the pile at the left, 0..90 (base.html: 22 + best/2)      lampAt  Vector3, world
//   acorn      { make(lod 0|1|2) -> Mesh, geometry:[g0,g1,g2], material }. one mesh, nut and cap together, same size, origin and tip-down pose as nutGeo+capGeo.
//              lod 0 (3.5k) in the paws or the menu, 1 (430) pickups, 2 (130) piles and far. InstancedMesh(geometry[1], material, n) replaces nutMesh+capMesh
//   nest       Group for nest.position / rotation.y as in base.html (origin on the ground, you face -z). nest.userData.mount = Object3D at (0,.78,.35) for the gun
//   bushes([[x,z,yaw,scale,kind 0|1]...]) -> Group, instanced, near and far versions chosen in update; knee high to 1 m, no collision
//   uniforms   { uDoor, uLamp, uBounce, uAmb : Color }   door light, lantern, light thrown back by the floor, fill
//   update(dt, s), dispose() }
// opts: { HY (default ctx.forest?.HY or from the forest height), fires: 7, on: true }
// Light in the den is baked per vertex (door sky with real shadows, lantern, one bounce, occlusion) and scaled live by the uniforms; the real sun adds its shaft.
import * as THREE from 'three';
const { sin, cos, PI, sqrt, min, max, floor, hypot } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export async function create(ctx, opts = {}) {
  const B = ctx.base ?? '/', height = (x, z) => 0.6 * sin(x * 0.07) + 0.5 * sin(z * 0.09 + 1) + 0.22 * sin((x + z) * 0.17), HY = opts.HY ?? ctx.mods?.forest?.HY ?? height(0, 2.2) - .35 + 6.4, FLOOR = HY - .72;
  const tex = async (p, srgb) => { const t = await ctx.tex(B + 'assets/' + p + '.webp', { srgb }); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true; return t; };
  const [gltf, woodC, woodN, denC, denN, denA, leavesC, mossC, mossN, litC, litN, oakC, oakN, webT] = await Promise.all([ctx.glb(B + 'assets/den/den.glb'), tex('den/wood_c', 1), tex('den/wood_n'), tex('den/den_c', 1), tex('den/den_n'), tex('den/den_arm'), tex('forest/leaves', 1), tex('forest/moss_a', 1), tex('forest/moss_n'), tex('forest/litter_a', 1), tex('forest/litter_n'), tex('forest/oak_a', 1), tex('forest/oak_n'), tex('den/web')]);
  const U = { uDoor: { value: new THREE.Color(5.2, 4.1, 2.6) }, uLamp: { value: new THREE.Color(6, 2.9, 1.05) }, uBounce: { value: new THREE.Color(1.25, .74, .37) }, uAmb: { value: new THREE.Color(.19, .13, .10) }, uLampP: { value: V(-.36, HY + .68, 1.45) }, uDoorP: { value: V(0, HY, -.1) }, uFl: { value: 1 } };
  // forest normal maps keep height in blue: rebuild z
  const flatN = m => { m.normalFix = true; return m; };
  const baked = (m, o = {}) => { const fix = m.normalFix; m.onBeforeCompile = s => { Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 bake;varying vec4 vBk;varying vec3 vBW;').replace('#include <project_vertex>', '#include <project_vertex>\nvBk=bake;vBW=(modelMatrix*vec4(transformed,1.)).xyz;');
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vBk;varying vec3 vBW;uniform vec3 uDoor,uLamp,uBounce,uAmb,uLampP,uDoorP;uniform float uFl;');
    if (fix) f = f.replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0', 'vec3(texture2D(normalMap,vNormalMapUv).xy*2.-1.,.8)'));
    // the scene's point lights are already in the bake
    f = f.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('( NUM_POINT_LIGHTS > 0 )', '( 0 > 1 )').replace('( NUM_HEMI_LIGHTS > 0 )', '( 0 > 1 )')).replace('#include <lights_fragment_maps>', '');
    f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      vec3 bG=normalize(vNormal)${m.side === THREE.DoubleSide ? '*faceDirection' : ''},bL=normalize((viewMatrix*vec4(uLampP-vBW,0.)).xyz),bD=normalize((viewMatrix*vec4(uDoorP-vBW,0.)).xyz);
      float kD=clamp((dot(normal,bD)+.35)/(max(dot(bG,bD),0.)+.35),.25,2.1),kL=clamp((dot(normal,bL)+.2)/(max(dot(bG,bL),0.)+.2),.2,2.2),kU=clamp(1.+dot(normal-bG,(viewMatrix*vec4(0.,-1.,0.,0.)).xyz)*.7,.4,1.7);vec4 b2=vec4(vBk.xyz*vBk.xyz,vBk.w);
      vec3 E=uDoor*b2.x*kD+uLamp*uFl*b2.y*kL+uBounce*b2.z*kU+uAmb*b2.w;E*=mix(1.,.3,smoothstep(.72,1.12,vBW.y-uDoorP.y));reflectedLight.directDiffuse+=E*diffuseColor.rgb*(1.-metalnessFactor*.85);
      vec3 vv=normalize(vViewPosition);float g=mix(140.,6.,sqrt(roughnessFactor)),sp=(1.-roughnessFactor)*(.6+g*.02);vec3 F=mix(vec3(.045),diffuseColor.rgb,metalnessFactor);
      reflectedLight.directSpecular+=F*sp*(uDoor*b2.x*2.2*pow(max(dot(normal,normalize(bD+vv)),0.),g)+uLamp*uFl*b2.y*2.2*pow(max(dot(normal,normalize(bL+vv)),0.),g)+.35*E*metalnessFactor);
      reflectedLight.indirectDiffuse*=.0;reflectedLight.indirectSpecular*=b2.w*b2.w*.12;${o.end || ''}`); s.fragmentShader = f; }; const key = 'den' + (fix ? 'F' : '') + (o.key || '') + m.side; m.customProgramCacheKey = () => key; return m; };
  const S = o => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9, metalness: 0, ...o }), n2 = k => new THREE.Vector2(k, k);
  const atlasO = { map: denC, normalMap: denN, roughnessMap: denA, metalnessMap: denA, roughness: 1, metalness: 1, alphaTest: .5, side: THREE.DoubleSide };
  const M = { wood: baked(S({ map: woodC, normalMap: woodN, normalScale: n2(1.5), roughness: .74, color: new THREE.Color(.80, .62, .47) })), atlas: baked(S(atlasO)), leaves: baked(S({ map: leavesC, alphaTest: .45, side: THREE.DoubleSide, roughness: .6 }), { key: 'L' }), moss: baked(flatN(S({ map: mossC, normalMap: mossN, normalScale: n2(1.4) }))), litter: baked(flatN(S({ map: litC, normalMap: litN, normalScale: n2(1.3), roughness: .8 }))),
    web: baked(S({ color: 0xffffff, map: webT, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexColors: false }), { key: 'W', end: 'diffuseColor.a=diffuse.r*sampledDiffuseColor.r*.62;reflectedLight.directDiffuse*=1.5/max(sampledDiffuseColor.r,.05);' }), glass: new THREE.MeshPhysicalMaterial({ color: 0xffd9a0, transparent: true, opacity: .24, roughness: .04, envMapIntensity: 2.6, depthWrite: false, emissive: 0xff8a2a, emissiveIntensity: .10 }) };
  const O = { oak: flatN(S({ map: oakC, normalMap: oakN, normalScale: n2(1.4) })), wood: S({ map: woodC, normalMap: woodN, normalScale: n2(1.3), roughness: .8 }), atlas: S(atlasO), moss: flatN(S({ map: mossC, normalMap: mossN })), leaves: S({ map: leavesC, alphaTest: .45, side: THREE.DoubleSide, roughness: .7 }) }; // the same in daylight
  for (const k of ['oak', 'moss']) { O[k].onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0', 'vec3(texture2D(normalMap,vNormalMapUv).xy*2.-1.,.8)')); }; O[k].customProgramCacheKey = () => 'denFix'; }

  const G = {}, js = gltf.parser.json; gltf.scene.updateMatrixWorld(true);
  for (const [o, a] of gltf.parser.associations) { if (!o.isMesh || a.nodes === undefined) continue; const [nm, mat, l] = js.nodes[a.nodes].name.split('.'), [name, k] = nm.split('~'), src = o.geometry, g = new THREE.BufferGeometry(), n = src.attributes.position.count;
    const take = (at, s) => { const A = src.attributes[at], f = new Float32Array(n * s); for (let i = 0; i < n; i++) for (let j = 0; j < s; j++) f[i * s + j] = A.getComponent(i, j); return f; };
    for (const [at, s] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) if (src.attributes[at]) g.setAttribute(at, new THREE.BufferAttribute(take(at, s), s));
    if (src.attributes.uv1) { const p = take('uv1', 2), q = take('uv2', 2), f = new Float32Array(n * 4); for (let i = 0; i < n; i++) { f[i * 4] = p[i * 2]; f[i * 4 + 1] = p[i * 2 + 1]; f[i * 4 + 2] = q[i * 2]; f[i * 4 + 3] = q[i * 2 + 1]; } g.setAttribute('bake', new THREE.BufferAttribute(f, 4)); }
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index.array), 1)); g.applyMatrix4(o.matrixWorld); g.computeBoundingSphere(); ((G[name] ??= {})[mat] ??= [])[+(k ?? l)] = g; }

  // ---------- the den
  const group = new THREE.Group(), den = new THREE.Group(); den.name = 'den'; den.position.y = HY; group.add(den);
  for (const m in G.den) { const o = new THREE.Mesh(G.den[m][0], M[m]); o.name = 'den_' + m; o.receiveShadow = m !== 'glass'; o.castShadow = m === 'atlas' || m === 'leaves' || m === 'moss'; if (m === 'web') o.renderOrder = 4; if (m === 'glass') o.renderOrder = 5; den.add(o); }
  const lampAt = U.uLampP.value, lamp = new THREE.PointLight(0xffa04a, 2.6, 5, 1.6); lamp.position.copy(lampAt); group.add(lamp);
  const nF = opts.fires ?? 7, fly = new THREE.InstancedMesh(new THREE.SphereGeometry(.0095, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 5, 1.4) }), nF); fly.frustumCulled = false; den.add(fly);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(.95, .95), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: U, vertexShader: 'varying vec2 u;void main(){u=uv*2.-1.;vec4 p=modelViewMatrix*vec4(0.,0.,0.,1.);p.xy+=position.xy;gl_Position=projectionMatrix*p;}', fragmentShader: 'varying vec2 u;uniform float uFl;void main(){float r=length(u);gl_FragColor=vec4(vec3(1.,.5,.16)*(.10*pow(max(0.,1.-r),2.5)+.55*exp(-r*r*70.))*uFl,1.);}' })); halo.position.set(-.36, .68, 1.45); halo.renderOrder = 6; den.add(halo);
  // dust turning in the light of the door and the lamp
  const ND = 150, dp = new Float32Array(ND * 4); for (let i = 0; i < ND; i++) { const h = k => { const x = sin(i * 127.1 + k * 311.7) * 43758.5453; return x - floor(x); }; dp.set([(h(1) - .5) * 2.1, (h(2) - .42) * 1.5, .55 + h(3) * 2.2, h(4)], i * 4); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ND * 3), 3)); dg.setAttribute('a', new THREE.BufferAttribute(dp, 4)); const uT = { value: 0 }, dust = new THREE.Points(dg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U, uT }, vertexShader: 'attribute vec4 a;uniform float uT,uFl;uniform vec3 uDoor,uLamp;varying vec3 c;void main(){vec3 p=a.xyz+vec3(sin(uT*.13+a.w*40.),sin(uT*.09+a.w*70.)*.7,cos(uT*.11+a.w*90.))*.14;p.y=mod(p.y-uT*.006*(1.+a.w)+.7,1.55)-.65;float d=exp(-dot(p.xy*vec2(1.,.8)+vec2(0.,p.z*.18),p.xy*vec2(1.,.8)+vec2(0.,p.z*.18))*2.6)*smoothstep(2.9,.6,p.z);vec3 l=p-vec3(-.36,.68,1.45);c=(uDoor*d*.05+uLamp*uFl*.004/(dot(l,l)+.03))*(.5+.5*sin(uT*(.6+a.w)+a.w*50.));vec4 q=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*q;gl_PointSize=clamp((2.+5.*a.w)*1.4/max(.3,-q.z),1.,9.);}', fragmentShader: 'varying vec3 c;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(c*pow(max(0.,1.-r),1.5),1.);}' })); dust.frustumCulled = false; dust.renderOrder = 7; den.add(dust);

  // ---------- acorns
  const geometry = G.acorn.atlas, material = new THREE.MeshPhysicalMaterial({ ...atlasO, vertexColors: true, clearcoat: .35, clearcoatRoughness: .3 }), make = (l = 0) => { const m = new THREE.Mesh(geometry[l], material); m.castShadow = m.receiveShadow = true; return m; };
  const PILE = 90, piles = [1, 2].map(l => { const g = geometry[l].clone(); g.setAttribute('bake', new THREE.InstancedBufferAttribute(new Float32Array(PILE * 4), 4)); const m = new THREE.InstancedMesh(g, M.atlas, PILE); m.name = 'den_stash' + l; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; den.add(m); return m; }); // round ones on the side we see, simple ones behind
  const H = (i, k) => { const x = sin(i * 91.7 + k * 47.3) * 9631.7; return x - floor(x); }, mm = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = V();
  function stash(n) { n = min(PILE, n | 0); let i = 0; const c = [0, 0]; for (let L = 0; i < n && L < 9; L++) { const R = .44 - L * .055, k = max(1, Math.round(26 * (R / .44) ** 2)); for (let j = 0; j < k && i < n; j++, i++) { const a = j * 2.4, r = R * sqrt((j + .5) / k), x = -.62 + cos(a) * r, y = -.62 + L * .095, z = 1.28 + sin(a) * r * .9; mm.compose(V(x, y, z), q.setFromEuler(e.set(H(i, 1) * 6, H(i, 2) * 6, H(i, 3) * 6)), sc.setScalar(.40 + .06 * H(i, 4))); const w = z > 1.36 || L > 5 ? 0 : 1, o = c[w]++; piles[w].setMatrixAt(o, mm);
      const d2 = x * x + y * y + z * z, open = .25 + .75 * r / R, lp = hypot(x + .36, y - .68, z - 1.45); piles[w].geometry.attributes.bake.setXYZW(o, sqrt(min(1, .55 * z / d2 / sqrt(d2) * open * .75)), sqrt(min(1, .10 / (lp * lp) * open)), sqrt(.30 * open), .35 + .45 * r / R); } } piles.forEach((m, k) => { m.count = c[k]; m.instanceMatrix.needsUpdate = m.geometry.attributes.bake.needsUpdate = true; }); }
  stash(opts.stash ?? 30);

  // ---------- the gun nest, bushes
  const nest = new THREE.Group(); nest.name = 'nest'; for (const m in G.nest) { const o = new THREE.Mesh(G.nest[m][0], O[m]); o.castShadow = o.receiveShadow = true; nest.add(o); } const mount = new THREE.Object3D(); mount.position.set(0, .78, .35); nest.add(mount); nest.userData.mount = mount;
  { const im = new THREE.InstancedMesh(geometry[2], material, 26); for (let i = 0; i < 26; i++) { mm.compose(V(.9 + (H(i, 5) - .5) * .2, .19 + H(i, 6) * .15, .12 + H(i, 7) * .74), q.setFromEuler(e.set(H(i, 8) * 6, H(i, 9) * 6, 0)), sc.setScalar(.5)); im.setMatrixAt(i, mm); } im.castShadow = im.receiveShadow = true; nest.add(im); }
  for (const b of ['bush_a', 'bush_b']) for (const g of G[b].leaves) { const p = g.attributes.position, n = g.attributes.normal, v = V(); for (let i = 0; i < p.count; i++) { v.set(p.getX(i), p.getY(i) - .25, p.getZ(i)).normalize(); v.y += .35; v.normalize(); n.setXYZ(i, v.x, v.y, v.z); } } // round shading, no card edges
  const fields = [], eye = V();
  function bushes(list) { const gr = new THREE.Group(); gr.name = 'bushes'; const f = { list: list.map(([x, z, r = 0, s = 1, k = 0]) => ({ k, p: V(x, height(x, z), z), m: new THREE.Matrix4().compose(V(x, height(x, z) - .03, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r, 0)), V(s, s * (.9 + .2 * H(x, z)), s)) })), im: [], at: V(1e9) };
    for (let k = 0; k < 2; k++) for (let l = 0; l < 2; l++) for (const m of ['leaves', 'oak']) { const c = f.list.filter(b => b.k === k).length; if (!c || (l && m === 'oak')) continue; const im = new THREE.InstancedMesh(G['bush_' + 'ab'[k]][m][l], O[m], c); im.count = 0; im.frustumCulled = false; im.castShadow = !l && m === 'leaves'; im.receiveShadow = true; gr.add(im); f.im.push([k, l, im]); } fields.push(f); return gr; }

  let on = opts.on !== false; const setOn = b => { on = b; den.visible = b; if (!b) lamp.intensity = 0; }; setOn(on);
  return { group, den, nest, bushes, stash, setOn, lampAt, lamp, uniforms: U, materials: { ...M, day: O }, HY, FLOOR, acorn: { make, geometry, material },
    update(dt, s) {
      const T = uT.value += dt; if (on) { const g = 1 + .12 * sin(T * 3.1) + .06 * sin(T * 7.7); U.uFl.value = g; lamp.intensity = 4.2 * g; for (let i = 0; i < nF; i++) fly.setMatrixAt(i, mm.makeTranslation(-.36 + .038 * sin(T * (1 + i * .23) + i * 2), .65 + .055 * sin(T * (.8 + i * .2) + i * 3), 1.45 + .038 * cos(T * (1.2 + i * .17) + i))); fly.instanceMatrix.needsUpdate = true; }
      if (fields.length) { if (s?.cam) eye.copy(s.cam); else ctx.camera?.getWorldPosition(eye); for (const f of fields) { if (f.at.distanceToSquared(eye) < 1) continue; f.at.copy(eye); for (const [k, l, im] of f.im) { let n = 0; for (const b of f.list) { const d = b.p.distanceTo(eye); if (b.k === k && d < 60 && (d > 13 ? 1 : 0) === l) im.setMatrixAt(n++, b.m); } im.count = n; im.instanceMatrix.needsUpdate = true; } } } },
    dispose() { for (const n in G) for (const m in G[n]) G[n][m].forEach(g => g.dispose()); for (const m of [...Object.values(M), ...Object.values(O), material]) m.dispose(); piles.forEach(m => m.geometry.dispose()); dg.dispose(); lamp.dispose(); for (const t of [woodC, woodN, denC, denN, denA, webT]) t.dispose(); } };
}
