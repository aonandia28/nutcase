// The beach bunker: scanned board-formed concrete, sandbags, timber, net, props, ruin and flying chunks.
// create(ctx, opts) -> { group, update(dt,s), setState('whole'|'burning'|'ruined'), blow(), reset(), shake(k),
//   dustAnchors: Vector3[] (local, on the ceiling and lintel), fireAnchors: Vector3[] (local), lantern: Vector3 (local),
//   uniforms: { wet 0-1, ao (exponent), lan (lantern strength), char 0-1, ember 0-1, bounce } }
// group: origin on the sand under the gunner, slit toward -x, gunner eye at y 1.5. The bench positions it.
// update reads s.t, s.wind, s.kick (muzzle flash lights the room), s.shake (a hard knock drops dust), all optional.
// opts: { state, cutaway } cutaway hides the roof net, for pictures only.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HEAD = `
uniform float uAo, uWet, uChar, uEmber, uTime, uBounce; uniform vec4 uLan, uFlash;
vec3 pointGlow(vec4 l, vec3 col, vec3 n, float r2) { vec3 d = (viewMatrix * vec4(l.xyz, 1.)).xyz + vViewPosition; float q = dot(d, d); return col * l.w * max(dot(n, d) * inversesqrt(q) * .8 + .2, 0.) / (q + r2); }
float hash3(vec3 p) { return fract(sin(dot(floor(p), vec3(12.9, 78.2, 37.7))) * 43758.5); }
`;
// room light: baked sky irradiance on everything indirect, then lantern and muzzle flash
const LIT = `
{ float k = pow(max(occ, 0.), uAo); reflectedLight.indirectDiffuse *= k; reflectedLight.indirectSpecular *= k * k; float room = 1. - smoothstep(.25, .8, occ);
  reflectedLight.indirectDiffuse += BRDF_Lambert(diffuseColor.rgb) * (room * uBounce * vec3(1., .93, .84) + pointGlow(uLan, vec3(1., .50, .19), normal, .02) * room + pointGlow(uFlash, vec3(1., .66, .34), normal, .15) * room); }`;

export async function create(ctx, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/bunker/', V = (x, y, z) => new THREE.Vector3(x, y, z), group = new THREE.Group(); group.name = 'bunker';
  const tex = (n, srgb, rep = true) => ctx.tex(base + n + '.webp', { srgb }).then(t => { t.flipY = false; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.needsUpdate = true; return t; });
  const names = ['conc_c', 'conc_n', 'brk_c', 'brk_n', 'whole_n', 'whole_t', 'whole_m', 'ruined_n', 'ruined_t', 'ruined_m', 'props_c', 'props_n', 'props_m', 'hess_c', 'hess_n', 'bag_m', 'net', 'wood_c', 'wood_n', 'rust_c'];
  const [G1, G2, ...tx] = await Promise.all([ctx.glb(base + 'bunker.glb'), ctx.glb(base + 'ruin.glb'), ...names.map(n => tex(n, /_c$|_t$|^net$/.test(n), !/^(whole|ruined|props|bag)_/.test(n)))]);
  const T = Object.fromEntries(names.map((n, i) => [n, tx[i]]));
  // plain float copies: no quantisation offsets to carry into instancing, batching and wind
  const geo = (g, n) => { let m; g.scene.updateMatrixWorld(true); g.scene.traverse(o => { if (o.isMesh && o.name === n) m = o; }); const out = new THREE.BufferGeometry(); out.setIndex(m.geometry.index.clone());
    for (const k in m.geometry.attributes) { const a = m.geometry.attributes[k], q = k === 'color' ? 3 : a.itemSize, f = new Float32Array(a.count * q); for (let i = 0; i < a.count; i++) for (let j = 0; j < q; j++) f[i * q + j] = a.getComponent(i, j); out.setAttribute(k, new THREE.BufferAttribute(f, q)); }
    return out.applyMatrix4(m.matrixWorld); };
  const u = { uAo: { value: 0.58 }, uWet: { value: opts.wet ?? 0.75 }, uChar: { value: 0 }, uEmber: { value: 0 }, uTime: { value: 0 }, uBounce: { value: 0.13 }, uLan: { value: new THREE.Vector4(0, 0, 0, 0.55) }, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) }, uWind: { value: V(0.5, 0, 0.25) } };
  const wire = (m, key, fn) => { m.customProgramCacheKey = () => 'bunker-' + key; m.onBeforeCompile = s => { Object.assign(s.uniforms, u, m.userData.u || {}); s.fragmentShader = s.fragmentShader.replace('#include <normal_pars_fragment>', '#include <normal_pars_fragment>\n#ifndef BK\n#define BK\n#endif').replace('void main() {', HEAD + 'void main() { float occ = 1.;'); fn(s); s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', LIT); }; return m; };
  const std = o => new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...o });
  const rep = (s, a, b) => { s.fragmentShader = s.fragmentShader.replace(a, b); }, vert = (s, pars, main) => { s.vertexShader = s.vertexShader.replace('void main() {', pars + '\nvoid main() {\n' + main); };

  // ---------- concrete: tiled scan + torn aggregate where it is chipped + unique normal, stains and light
  const concrete = (k, chunk) => { const m = std({ map: T.conc_c, normalMap: T.conc_n }); m.userData.u = { uBC: { value: T.brk_c }, uBN: { value: T.brk_n }, ...(chunk ? {} : { uN: { value: T[k + '_n'] }, uT: { value: T[k + '_t'] }, uM: { value: T[k + '_m'] } }) };
    return wire(m, 'conc' + (chunk ? 'c' : ''), s => {
      vert(s, chunk ? 'attribute vec3 color; varying float vB, vS;' : 'attribute vec2 uv1; varying vec2 vAt; varying float vUp;', chunk ? 'vB = color.r; vS = color.g;' : 'vAt = uv1; vUp = normal.y;');
      rep(s, 'void main() {', `uniform sampler2D uBC, uBN; ${chunk ? 'varying float vB, vS;' : 'uniform sampler2D uN, uT, uM; varying vec2 vAt; varying float vUp;'}\nvoid main() {`);
      rep(s, '#include <map_fragment>', `
        vec3 mk = ${chunk ? 'vec3(1., vB, 0.)' : 'texture2D(uM, vAt).rgb'}; occ = mk.r; vec2 tu = vMapUv; vec3 c = texture2D(map, tu).rgb, ag = texture2D(uBC, tu * 4.1).rgb; ag = mix(ag, vec3(dot(ag, vec3(.34))), .45) * .92;
        float big = texture2D(map, tu.yx * .21 + .37).g; c *= mix(1., big / .27, .45);
        vec2 bdN = vec2(0.); ${chunk ? '' : `
        { // shuttering: 16 cm boards, butt joints, a little step from board to board, tie holes
          float on = 1. - smoothstep(.55, .75, vUp); float bu = tu.x * 1.6 / .163, id = floor(bu), f = fract(bu), h1 = hash3(vec3(id, 3., 1.)), h2 = hash3(vec3(id, 9., 5.)); float bv = tu.y * 1.6 / 2.3 + h1 * 5.; float seg = floor(bv), fv = fract(bv); h2 = hash3(vec3(id, seg, 2.));
          float w1 = max(fwidth(bu), .022), w2 = max(fwidth(bv), .0022), e = min(f, 1. - f), l1 = 1. - smoothstep(.0, w1 * 1.6, e), l2 = (1. - smoothstep(0., w2 * 1.6, min(fv, 1. - fv))); float k1 = min(1., .035 / w1), k2 = min(1., .0035 / w2);
          c *= 1. + on * ((h2 - .5) * .15 - .30 * max(l1 * k1, l2 * k2)); bdN = on * vec2((f < .5 ? -1. : 1.) * l1 * k1 * .55 + (h1 - .5) * .10, (h2 - .5) * .07 + (fv < .5 ? -1. : 1.) * l2 * k2 * .4);
          vec2 tq = fract(vec2(tu.x * 1.6 / .978 + .25, tu.y * 1.6 / 1.15)) - .5, tm2 = tq * vec2(.978, 1.15); float td = length(tm2); float hole = on * (1. - smoothstep(.011, .015, td)); c *= 1. - .78 * hole; c *= 1. - .18 * on * (1. - smoothstep(.015, .035, td)); bdN += on * tm2 / max(td, .001) * smoothstep(.008, .013, td) * (1. - smoothstep(.013, .018, td)) * .6; }`}
        float br = smoothstep(.34, .60, mk.g + (ag.g - .28) * .55); vec3 tint = ${chunk ? 'mix(vec3(.82, .82, .81), vec3(.96), br)' : 'texture2D(uT, vAt).rgb * 2.'};
        ${chunk ? 'ag = max(ag * 1.7 - .22, .05); ag = mix(ag, vec3(dot(ag, vec3(.34))), .8) * vec3(.88, .87, .85) * mix(.66, 1.05, smoothstep(.15, .4, big));' : ''} c = mix(c, ag * vec3(1.02, 1., .97), br); float wet = mk.b * uWet; c *= tint * mix(1., .70, wet);
        float ch = uChar * smoothstep(.2, .8, .55 + .5 * (big / .27 - 1.) + .4 * (1. - occ)); c *= mix(1., .16, ch); ${chunk ? 'c = mix(vec3(.10, .052, .030), c, step(.5, vS));' : ''} diffuseColor.rgb *= c;`);
      rep(s, '#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.95 - .10 * smoothstep(.2, .4, c.g), .33, wet * (1. - br * .6));');
      rep(s, '#include <normal_fragment_maps>', `
        vec3 dn = mix(texture2D(normalMap, tu).xyz * 2. - 1., (texture2D(uBN, tu * 4.1).xyz * 2. - 1.) * 1.25, br); dn.y = -dn.y; dn.xy *= mix(1.25, .7, wet * (1. - br)); dn.xy += bdN * (1. - br);
        ${chunk ? 'vec3 nb = normal;' : 'vec3 un = texture2D(uN, vAt).xyz * 2. - 1.; un.y = -un.y; mat3 ta = getTangentFrame(-vViewPosition, normal, vAt); vec3 nb = normalize(ta * un);'}
        normal = normalize(nb + tbn[0] * dn.x + tbn[1] * dn.y);`);
      rep(s, '#include <emissivemap_fragment>', chunk ? '' : 'totalEmissiveRadiance += vec3(1.8, .32, .04) * uEmber * br * smoothstep(.30, .37, ag.r) * smoothstep(1.18, 1.42, big / .27) * (.7 + .3 * sin(uTime * 2.3 + vMapUv.x * 9.));'); }); };
  // ---------- vertex-lit things (timber, props, steel)
  const baked = (key, o, extra = '', em = '') => wire(std(o), key, s => { vert(s, 'attribute vec3 color; varying float vO;', 'vO = color.r;'); rep(s, 'void main() {', 'varying float vO;\nvoid main() {'); rep(s, '#include <map_fragment>', '#include <map_fragment>\nocc = vO * vO; diffuseColor.rgb *= mix(1., .12, uChar);' + extra); if (em) rep(s, '#include <emissivemap_fragment>', em); });
  const EMB = 'totalEmissiveRadiance += vec3(2.4, .42, .05) * uEmber * smoothstep(.62, .20, texture2D(map, vMapUv).r * 4.) * smoothstep(.22, .30, texture2D(map, vMapUv * .13 + .2).r) * (.75 + .25 * sin(uTime * 3. + vMapUv.y * 7.));';
  const woodM = baked('wood', { map: T.wood_c, normalMap: T.wood_n, normalScale: new THREE.Vector2(1.3, -1.3), roughness: 0.86 }, '', EMB);
  const propM = baked('props', { map: T.props_c, normalMap: T.props_n, normalScale: new THREE.Vector2(1, -1), roughnessMap: T.props_m, metalnessMap: T.props_m, metalness: 1 });
  const rustM = wire(std({ map: T.rust_c, roughness: 0.88, metalness: 0.2 }), 'rust', s => rep(s, '#include <map_fragment>', '#include <map_fragment>\nocc = .7; diffuseColor.rgb *= .85;'));
  // ---------- sandbags
  const bagM = std({ map: T.hess_c, normalMap: T.hess_n }); bagM.userData.u = { uB: { value: T.bag_m }, uC: { value: T.conc_c } };
  wire(bagM, 'bag', s => { vert(s, 'attribute vec2 uv1; attribute vec2 iao; varying vec2 vAt, vI;', 'vAt = uv1; vI = iao;'); rep(s, 'void main() {', 'uniform sampler2D uB, uC; varying vec2 vAt, vI;\nvoid main() {');
    rep(s, '#include <map_fragment>', '#include <map_fragment>\nvec3 bm = texture2D(uB, vAt).rgb; float ba = min(bm.b * 1.25, 1.); occ = ba * vI.x; float spot = texture2D(uC, vMapUv * .21 + vI.y * 7.).g / .27; float lm = dot(diffuseColor.rgb, vec3(.34)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lm) * vec3(1.06, 1., .86), .42) * mix(.40, 1., ba) * mix(1., spot, 1.35) * .92 * mix(1., .66, uWet * .7) * mix(1., .14, uChar);');
    rep(s, '#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.97, .74, uWet * .6);');
    rep(s, '#include <normal_fragment_maps>', 'vec3 wv = texture2D(normalMap, vMapUv).xyz * 2. - 1.; wv.xy *= .9 * (1. - smoothstep(2., 9., length(vViewPosition))); wv.y = -wv.y; vec3 un; un.xy = bm.xy * 2. - 1.; un.z = sqrt(max(1. - dot(un.xy, un.xy), .05)); un.y = -un.y; mat3 ta = getTangentFrame(-vViewPosition, normal, vAt); normal = normalize(normalize(ta * un) + tbn[0] * wv.x + tbn[1] * wv.y);'); });
  let sd = 5; const R = () => ((sd = (sd * 16807) % 2147483647) / 2147483647), r2 = () => R() * 2 - 1, H = Math.PI / 2;
  const bags = []; const bag = (x, y, z, ry, ao, keep = 0) => bags.push({ x, y, z, ry: ry + r2() * 0.07, rx: r2() * 0.04, rz: r2() * 0.05, s: 0.94 + R() * 0.1, ao, keep, k: Math.floor(R() * 3), c: R(), flip: R() < 0.5 });
  for (let i = -3; i <= 3; i++) bag(-1.70 + r2() * 0.02, 0.715, i * 0.575 + r2() * 0.015, H, 0.62); for (const z of [-2.32, 2.32]) bag(-1.71, 0.715, z, H, 0.62); for (const z of [-2.5, -1.95, 1.98, 2.52]) bag(-1.71, 0.82, z, H, 0.55);
  for (let r = 0; r < 4; r++) for (let i = 0; i < 10; i++) if (r < 2 || R() < (r < 3 ? 0.85 : 0.4)) bag(-2.28 - (3 - r) * 0.07 + r2() * 0.03, -0.16 + r * 0.108, -2.75 + i * 0.61 + (r % 2) * 0.3 + r2() * 0.03, H, 0.75, R() < 0.55 ? 1 : 0);
  for (let r = 0; r < 4; r++) for (const z of [-2.15, 0.02]) { bag(3.22 + r2() * 0.03, -0.13 + r * 0.117, z + (r % 2) * 0.05, r % 2 ? H : 0.05, 0.7, r < 3 ? 1 : 0); if (r < 2) bag(3.62, -0.13 + r * 0.117, z, H, 0.8, r < 2 ? 1 : 0); }
  for (let r = 0; r < 3; r++) bag(-0.98, r * 0.108, 1.5 - (r % 2) * 0.06, H, 0.2);
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = V(), S = V(), C = new THREE.Color(); const bagI = [0, 1, 2].map(k => { const L = bags.filter(b => b.k === k), g = geo(G1, 'bag' + k), ia = new Float32Array(L.length * 2); L.forEach((b, i) => { ia[i * 2] = b.ao; ia[i * 2 + 1] = b.c; }); g.setAttribute('iao', new THREE.InstancedBufferAttribute(ia, 2)); const im = new THREE.InstancedMesh(g, bagM, L.length); im.userData.L = L; L.forEach((b, i) => im.setColorAt(i, C.setHSL(0.095 + b.c * 0.035, 0.16 + 0.2 * ((b.c * 7) % 1), 0.66 + 0.28 * ((b.c * 13) % 1)))); return im; });
  const layBags = ruined => { bagI.forEach(im => { im.userData.L.forEach((b, i) => { const gone = ruined && !b.keep, x = b.x + (ruined ? (b.c - 0.6) * 0.7 : 0), z = b.z + (ruined ? ((b.c * 5) % 1 - 0.5) * 0.5 : 0); E.set(b.rx + (ruined ? (b.c * 9 % 1 - 0.5) * 0.7 : 0), b.ry + (b.flip ? Math.PI : 0) + (ruined ? (b.c * 3 % 1 - 0.5) * 1.6 : 0), b.rz, 'YXZ'); M4.compose(P.set(x, b.y, z), Q.setFromEuler(E), S.setScalar(gone ? 0 : b.s)); im.setMatrixAt(i, M4); }); im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); }); };
  // ---------- camouflage: alpha-cut scan cloth that sways and lets the sun through
  const SWAY = 'attribute vec3 color; uniform float uTime; uniform vec3 uWind; varying vec3 vCol;', MOVE = `#include <begin_vertex>
    { vCol = color; float w = color.r, g = .55 + .45 * sin(uTime * .9 + position.z * .8) * sin(uTime * .53 + position.x); vec3 q = position; float a = uTime * 2.1 + q.z * 2.3 + q.x * 1.7, l = length(uWind);
      transformed += w * (uWind * .055 * g + vec3(.030 * sin(a), .012 * sin(a * 1.31 + 1.), .034 * cos(a * .83)) * (.35 + .4 * l) + vec3(.008, .004, .008) * sin(a * 3.7 + q.y * 14.) * l); }`;
  const cloth = (m, key, map) => wire(m, key, s => { s.vertexShader = s.vertexShader.replace('void main() {', SWAY + '\nvoid main() {').replace('#include <begin_vertex>', MOVE); rep(s, 'void main() {', 'varying vec3 vCol;\nvoid main() {'); rep(s, '#include <map_fragment>', map + '\nocc = .85; diffuseColor.rgb *= mix(1., .15, uChar);'); rep(s, '#include <lights_fragment_end>', `#include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
      reflectedLight.directDiffuse += directLight.color * max(-dot(normal, directLight.direction), 0.) * .45 * BRDF_Lambert(diffuseColor.rgb) * vec3(1.2, 1.05, .6);
    #endif`); });
  const netM = cloth(std({ map: T.net, side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.95 }), 'net', 'vec4 nt = texture2D(map, vMapUv); float fa = nt.a; fa = (fa - .42) / max(fwidth(fa), .02) + .5; diffuseColor *= vec4(nt.rgb * 1.15, clamp(fa, 0., 1.));');
  const stripM = cloth(std({ map: T.hess_c, side: THREE.DoubleSide, roughness: 0.96 }), 'strip', 'float hc = texture2D(map, vMapUv).g / .29; hc = mix(1., hc, .8); vec3 pc = vCol.b < .2 ? vec3(.105, .115, .052) : vCol.b < .5 ? vec3(.155, .135, .070) : vCol.b < .8 ? vec3(.062, .075, .036) : vec3(.200, .160, .090); diffuseColor.rgb *= pc * hc;');

  const mesh = (g, m, cast = true, recv = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = recv; return o; };
  const whole = new THREE.Group(), ruin = new THREE.Group(), concM = concrete('whole'), ruinM = concrete('ruined'); group.add(whole, ruin);
  const BX = (x0, x1, y0, y1, z0, z1) => [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0], castG = L => mergeGeometries(L.map(b => new THREE.BoxGeometry(b[3], b[4], b[5]).translate(b[0], b[1], b[2]))), caster = mesh(castG([BX(-1.88, -1.32, -0.6, 0.66, -3.12, 3.12), BX(-1.56, -1.32, 2.72, 2.9, -3.1, 3.1), BX(-0.98, 2.8, -0.6, 2.9, -3.12, -2.7), BX(-0.98, 2.8, -0.6, 2.9, 2.7, 3.12), BX(2.43, 2.82, -0.6, 2.9, -3.1, -1.83), BX(2.43, 2.82, -0.6, 2.9, -0.52, 3.1), BX(2.43, 2.82, 2.12, 2.9, -2, -0.4), BX(-2.03, 2.95, 2.88, 3.33, -3.3, 3.3)]), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), true, false); whole.add(caster);
  const shell = mesh(geo(G1, 'whole'), concM, false), net = mesh(geo(G1, 'net'), netM), strips = mesh(geo(G1, 'strips'), stripM); if (opts.cutaway) net.visible = strips.visible = false;
  whole.add(shell, mesh(geo(G1, 'timber'), woodM), mesh(geo(G1, 'props'), propM, false), mesh(geo(G1, 'rebar'), rustM, false), net, strips);
  bagI.forEach(b => { b.castShadow = b.receiveShadow = true; group.add(b); });
  ruin.add(mesh(geo(G2, 'ruined'), ruinM), mesh(geo(G2, 'timber_ruined'), woodM), mesh(geo(G2, 'rebar_ruined'), rustM));
  // spent brass on the ledge, the boards and the floor to the gunner's right
  const brassM = wire(std({ color: 0xc9953f, metalness: 1, roughness: 0.32 }), 'brass', s => { vert(s, 'attribute vec3 color; varying float vO;', 'vO = color.r;'); rep(s, 'void main() {', 'varying float vO;\nvoid main() {'); rep(s, '#include <map_fragment>', 'occ = .42; diffuseColor.rgb *= vO * .92;'); });
  const nb = 84, brass = new THREE.InstancedMesh(geo(G1, 'case'), brassM, nb); for (let i = 0; i < nb; i++) { const led = i < 32, x = led ? -1.475 + R() * 0.20 : -0.95 + R() * R() * 2.2, z = led ? r2() * 0.95 - 0.12 : -0.15 - R() * 1.25 + r2() * 0.2, y = led ? 0.807 - Math.max(0, -1.25 - x) * 0.171 : z > -0.52 && x > -0.8 ? 0.078 : 0.008; E.set(r2() * 0.1, R() * 6.28, H + r2() * 0.09, 'YXZ'); M4.compose(P.set(x, y, z), Q.setFromEuler(E), S.setScalar(1)); brass.setMatrixAt(i, M4); brass.setColorAt(i, C.setHSL(0.10, 0.3 * R(), 0.62 + 0.38 * R())); } brass.receiveShadow = true; whole.add(brass);
  // lantern flame
  const lantern = V(2.16, 1.255 + 0.098, 0.98), flame = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 10).scale(1, 2.1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 3.6, 0.9) })); flame.position.copy(lantern); whole.add(flame);

  // ---------- falling grit and motes: one Points draw
  const np = 220, pp = new Float32Array(np * 3), pa = new Float32Array(np), pv = new Float32Array(np * 3), pl = new Float32Array(np), pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pp, 3)); pg.setAttribute('al', new THREE.BufferAttribute(pa, 1)); for (let i = 0; i < 70; i++) { pp[i * 3] = -1.6 + R() * 3.6; pp[i * 3 + 1] = 0.4 + R() * 2.1; pp[i * 3 + 2] = r2() * 1.9; }
  const dust = new THREE.Points(pg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { px: { value: 900 }, col: { value: new THREE.Color(0.55, 0.50, 0.42) } }, vertexShader: 'attribute float al; uniform float px; varying float a; void main() { vec4 m = modelViewMatrix * vec4(position, 1.); a = min(al, 1.) * smoothstep(.15, .5, -m.z); gl_Position = projectionMatrix * m; gl_PointSize = clamp((al > 1. ? .010 : .004) * px / -m.z, 1., 14.); }', fragmentShader: 'uniform vec3 col; varying float a; void main() { float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(col, a * smoothstep(1., .3, d)); }' })); dust.frustumCulled = false; group.add(dust);
  const dustAnchors = [[-1.35, 2.6, -0.5], [-1.35, 2.6, 0.45], [-1.0, 2.7, 0.1], [-0.4, 2.62, -0.9], [0.1, 2.62, 0.8], [0.7, 2.5, 0], [1.3, 2.62, -0.7], [1.9, 2.6, 0.5], [-1.0, 2.6, 1.6], [0.5, 2.6, -1.8]].map(a => V(...a)), fireAnchors = [[-1.5, 0.9, 0.5], [-1.7, 1.9, -0.8], [0.3, 0.6, 0.6], [1.4, 0.7, 1.4], [-0.4, 0.5, 1.5], [2.6, 1.2, -1.1]].map(a => V(...a)); let grit = 70;
  const puff = (a, o) => ctx.fx?.puff?.(group.position.x + a.x + r2() * 0.15, group.position.y + a.y, group.position.z + a.z + r2() * 0.15, o);
  function shake(k = 1) { if (state !== 'whole' && state !== 'burning') return; const n = Math.min(110, 20 + k * 70 | 0); for (let q = 0; q < n; q++) { const i = grit; grit = grit + 1 >= np ? 70 : grit + 1; const a = dustAnchors[Math.floor(R() * dustAnchors.length)]; pp[i * 3] = a.x + r2() * 0.35; pp[i * 3 + 1] = a.y; pp[i * 3 + 2] = a.z + r2() * 0.5; pv[i * 3] = r2() * 0.12; pv[i * 3 + 1] = -R() * 0.8; pv[i * 3 + 2] = r2() * 0.12; pl[i] = 1.2 + R() * 0.5; pa[i] = 1.01 + R(); }
    for (const a of dustAnchors) if (R() < 0.35 + k * 0.5) puff(a, { vx: r2() * 0.15, vy: -0.7, vz: r2() * 0.15, life: 1.4, a: 0.05, b: 0.4 + 0.2 * k, al: 0.22, g: -0.9, c: [0.42, 0.39, 0.34] }); }

  // ---------- 26 broken pieces, 60 in flight, one batched draw
  const cg = Array.from({ length: 26 }, (_, i) => geo(G2, 'chunk' + String(i).padStart(2, '0'))), chunkM = concrete('whole', true), nc = 60, chunks = new THREE.BatchedMesh(nc, cg.reduce((n, g) => n + g.attributes.position.count, 0), cg.reduce((n, g) => n + g.index.count, 0), chunkM); chunks.castShadow = chunks.receiveShadow = true; chunks.frustumCulled = false; chunks.visible = false; group.add(chunks);
  const ids = cg.map(g => { g.computeBoundingSphere(); return [chunks.addGeometry(g), g.boundingSphere.radius]; }), fly = Array.from({ length: nc }, (_, i) => ({ id: chunks.addInstance(ids[i % 26][0]), r: ids[i % 26][1], p: V(), v: V(), w: V(), q: new THREE.Quaternion(), on: false }));
  function launch() { chunks.visible = true; for (const c of fly) { const a = R() * 6.28, sp = 2 + R() * 7; c.p.set(r2() * 1.9, 1.6 + R() * 1.6, r2() * 2.2); c.v.set(Math.cos(a) * sp - 2, 3.5 + R() * 9.5, Math.sin(a) * sp).multiplyScalar(c.r > 0.35 ? 0.62 : 1); c.w.set(r2(), r2(), r2()).multiplyScalar(9 / (1 + c.r * 5)); c.q.setFromEuler(E.set(R() * 6, R() * 6, R() * 6)); c.on = true; } }
  const dq = new THREE.Quaternion(); function stepChunks(dt) { for (const c of fly) { if (!c.on) continue; c.v.y -= 9.8 * dt; c.p.addScaledVector(c.v, dt); const wx = group.position.x + c.p.x, wz = group.position.z + c.p.z, fl = (ctx.height?.(wx, wz) ?? 0) - group.position.y + c.r * 0.42; const l = c.w.length(); if (l > 1e-3) c.q.premultiply(dq.setFromAxisAngle(P.copy(c.w).divideScalar(l), l * dt));
    if (c.p.y < fl) { c.p.y = fl; if (Math.abs(c.v.y) > 2.2 && c.r > 0.1) ctx.fx?.puff?.(wx, group.position.y + fl, wz, { vy: 0.8, life: 0.9, a: 0.1, b: 0.4 + c.r, al: 0.35, c: [0.42, 0.37, 0.3] }); c.v.y *= -0.24; c.v.x *= 0.5; c.v.z *= 0.5; c.w.multiplyScalar(0.45); if (c.v.lengthSq() < 0.12) c.on = false; } if (c.on && c.r > 0.2 && R() < dt * 9) ctx.fx?.puff?.(wx, group.position.y + c.p.y, wz, { vx: c.v.x * 0.15, vy: c.v.y * 0.15, vz: c.v.z * 0.15, life: 1.1, a: 0.12, b: 0.35 + c.r, al: 0.3, dr: 1, c: [0.40, 0.37, 0.32] }); chunks.setMatrixAt(c.id, M4.compose(c.p, c.q, S.setScalar(1))); } }

  let state = 'whole', tm = 0, sinceState = 0, smoke = 0, lastShake = 0;
  function setState(n) { state = n; sinceState = 0; const r = n === 'ruined'; whole.visible = !r; ruin.visible = r; layBags(r); u.uChar.value = r ? 0.75 : 0; u.uEmber.value = r ? 1 : 0; if (n === 'whole') chunks.visible = false; }
  const api = { group, setState, shake, dustAnchors, fireAnchors, lantern, uniforms: { wet: u.uWet, ao: u.uAo, lan: { get value() { return lan; }, set value(v) { lan = v; } }, char: u.uChar, ember: u.uEmber, bounce: u.uBounce }, blow() { setState('ruined'); launch(); }, reset() { setState('whole'); }, get state() { return state; },
    update(dt, s = {}) {
      dt = Math.min(dt, 0.05); tm += dt; sinceState += dt; u.uTime.value = tm; const g = group.position; if (s.wind) u.uWind.value.copy(s.wind).clampLength(0, 2.5);
      const fl = 1 + 0.10 * Math.sin(tm * 11) * Math.sin(tm * 7.3) + 0.05 * Math.sin(tm * 23), kk = state === 'ruined' ? 0 : lan * fl; u.uLan.value.set(g.x + lantern.x - 0.05, g.y + lantern.y + 0.03, g.z + lantern.z, kk); flame.scale.set(1, fl, 1); u.uFlash.value.set(g.x - 2.0, g.y + 1.3, g.z, state === 'ruined' ? 0 : 5 * Math.max(0, s.kick || 0) ** 2);
      const sh = s.shake || 0; if (sh > 0.45 && sh > lastShake + 0.12) shake(sh); lastShake = sh; const inRoom = state !== 'ruined'; dust.visible = inRoom;
      if (inRoom) { for (let i = 0; i < 70; i++) { pp[i * 3] += dt * 0.03 * Math.sin(tm * 0.4 + i); pp[i * 3 + 1] += dt * 0.018 * Math.sin(tm * 0.3 + i * 2.1); pp[i * 3 + 2] += dt * 0.03 * Math.cos(tm * 0.35 + i * 1.3); pa[i] = 0.20 + 0.18 * Math.sin(tm * 0.8 + i * 5); }
        for (let i = 70; i < np; i++) if (pl[i] > 0) { pl[i] -= dt; pv[i * 3 + 1] -= 6.5 * dt; for (let j = 0; j < 3; j++) pp[i * 3 + j] += pv[i * 3 + j] * dt; if (pl[i] <= 0 || pp[i * 3 + 1] < 0.02) { pl[i] = 0; pa[i] = 0; } } pg.attributes.position.needsUpdate = pg.attributes.al.needsUpdate = true; }
      if (state === 'burning') { u.uChar.value = Math.min(0.6, sinceState * 0.25); u.uEmber.value = Math.min(1, sinceState * 0.4); }
      if (state !== 'whole' && sinceState < 40 && (smoke -= dt) < 0) { smoke = 0.09; const a = fireAnchors[Math.floor(R() * fireAnchors.length)]; if (R() < 0.6) puff(a, { vx: 0.2, vy: 1.8, life: 0.7, a: 0.25, b: 0.75, al: 0.7, add: 1, c: [3.2, 1.1, 0.24] }); puff(a, { vx: 0.6, vy: 2.2, life: 3, a: 0.5, b: 2.6, al: 0.45, dr: 0.3, c: [0.06, 0.055, 0.05] }); }
      if (chunks.visible) stepChunks(dt); } };
  let lan = 0.55; setState(opts.state || 'whole'); if (opts.blow) { api.blow(); } return api;
}
