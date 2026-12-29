// Set dressing of the beach: obstacles, wire, wrecks, soldier litter, rocks, driftwood, ruins on the dunes, the old tree.
// create(ctx, opts) -> { group, update(dt,s), follow(z0), setTree(x,z), setGlow(0..1), tree: Vector3, settle(), counts }
//   opts: { tree:[x,z] default [4,-66], density 0..1 (drops small litter), only:[names] }
// One BatchedMesh per material (6 draws, 6 more in the shadow pass) + 1 draw of contact shadows + the glow in the tree. Every item has 3 LODs
// and is culled on its own. The layout is a fixed list, no randomness between runs. Items follow ctx.height(x,z), so they sink into new craters.
// follow(z0): call every frame of the run. The dressing is one 170 m stretch (z -115..55) that wraps along the beach around the runner; the tree and ruins stay,
// the headlands keep their distance. Items that would wrap into the run lane step aside. follow(0) = the gun view.
// Shadows are cast by the next coarser LOD, and litter casts none beyond 14 m.
// Kept clear: the run lane (x 0..10, z < 0) and a lane of fire straight out of the slit (|z| < 1.6 from the bunker to the water).
// To swap a scan: rebuild assets/props/props.glb with the same mesh name ("name.material.lod"), the layout stays.
import * as THREE from 'three';

// name, x, z, yaw, scale, sink (m), extra: tilt x, tilt z, tint
const L = [], P = (n, x, z, r = 0, s = 1, y = 0, tx = 0, tz = 0, c = 1) => L.push([n, x, z, r, s, y, tx, tz, c]);
const D = Math.PI / 180;

// ---- A. what the gunner sees. He is at (12.5, 0) looking to -x; +z is the left of the picture.
// near left: a position given up in a hurry. wire torn open, a pack, a helmet, spilled crates
P('wire_a', 4.6, 3.9, 78 * D, 1, .04); P('wire_b', 5.3, 7.1, 101 * D, 1.05, .02, .05); P('wire_a', 4.5, 10.6, 83 * D, 1, .06); P('wire_b', 5.2, 14.1, 96 * D, 1); P('wire_a', 4.7, 17.6, 85 * D, 1.05);
P('crate_open', 7.1, 3.15, 203 * D, 1, .03, .02, -.05); P('crate_long', 7.9, 4.5, 68 * D, 1, .05, 0, .06); P('crate_box', 7.2, 4.35, 14 * D, 1, .02); P('jerrycan', 6.65, 3.75, 40 * D, 1, .02); P('jerrycan', 6.35, 3.4, 100 * D, 1, -.07, Math.PI / 2 - .1);
P('pack', 5.9, 2.45, 150 * D, 1, .03, .1); P('helmet', 6.35, 2.1, 20 * D, 1, .015, .35, .1); P('board_a', 6.2, 5.2, 30 * D, 1, .02); P('board_b', 7.0, 5.4, 110 * D); P('sandbags', 8.9, 5.3, 82 * D, 1, .03); P('sandbags', 8.7, 6.7, 97 * D, 1.05, .05);
// left middle: the burnt truck, stopped on its way up from the water, and what fell off it
P('truck', -1.4, 7.4, -24 * D, 1, .2, .03, .02); P('tyre', 1.2, 5.3, .4, 1.15, -.1, Math.PI / 2 - .08); P('drum', 1.9, 9.1, 0, 1, .06, .06, .1, .8); P('drum', 1.3, 10.0, 1.2, 1, -.26, Math.PI / 2, 0, .7); P('board_a', .7, 4.6, 70 * D, 1, .03, 0, .05, .6); P('timber_heap', 2.6, 11.8, 20 * D, .9, .08, 0, 0, .75); P('crate_closed', .7, 9.8, 33 * D, 1, .04, .1); P('jerrycan', .4, 5.0, 1, 1, .03, .05);
// the obstacle belt: hedgehogs staggered in two ranks down to the tide, stepping back from the lane of fire
P('hedgehog', -3.1, 2.75, .3, 1.02, .1); P('hedgehog', -6.1, 4.6, 1.5, 1, .16, .06); P('hedgehog', -4.4, 11.3, 2.2, 1.05, .1); P('hedgehog', -7.3, 9.2, .9, 1, .2, 0, .08); P('hedgehog', -5.2, 16.2, 1.9, 1, .12); P('hedgehog', -8.2, 14.6, .1, 1.04, .22);
P('hedgehog', -3.0, -2.75, 1.1, 1.08, .1); P('hedgehog', -5.7, -4.9, 2.6, 1, .15, 0, .07); P('hedgehog', -2.9, -7.6, .4, 1, .1); P('hedgehog', -6.6, -9.3, 1.8, 1.03, .18, .05); P('hedgehog', -3.2, -12.4, 2.9, 1, .08); P('hedgehog', -6.4, -15.2, .7, 1.05, .14);
P('kelp_b', -6.0, 4.3, .5, .55, -.02); P('kelp_b', -5.6, -4.7, 2, .5, -.02);
// right middle: low wire in front of the obstacles, a gate, a stump of a post, a man's things on the sand
P('wire_b', -.7, -3.9, 80 * D, 1.05, .05); P('wire_a', -.9, -7.5, 97 * D, 1, .03); P('stake_c', -.5, -2.15, 2.2, 1, .05, .12, .1); P('timber_heap', -2.4, -5.0, 2.3, .7, .1, 0, 0, .7); P('kelp_b', 1.7, -2.5, .8, .5, -.01, 0, 0, .8); P('board_a', 2.6, -3.3, 2.5, 1, .03, 0, 0, .85); P('pebbles', 3.7, -2.0, .7, 1.4); P('helmet', 3.1, -2.15, 1.1, 1, .03, 2.8, .25); P('pebbles', 5.4, -3.0, 2.2, 1.2); P('wire_b', -1.4, -12.2, 80 * D, 1.05, .05); P('helmet', -2.2, -1.9, 2, 1, .02, 2.9, .2); P('pack', -4.4, -2.2, .4, 1, .05, -.2); P('board_b', -3.6, -2.6, 1.2); P('stake_c', -4.6, -6.7, .6, 1, 0, .05); P('gate', -5.1, -12.3, -82 * D, 1, .15, -.05, .03);
// the water's edge: raked stakes and ramps pointing out to sea, the drowned carrier, a groyne leading the eye out
P('ramp', -9.3, 5.6, 6 * D, 1, .1); P('ramp', -9.6, -6.4, -8 * D, 1, .12); P('ramp', -9.2, 18.6, 10 * D, 1, .1); P('ramp', -10.2, -19.5, -4 * D, 1.05, .12);
[[-13.2, 3.1, 0], [-13.8, 6.8, 1], [-13.0, 10.4, 0], [-13.6, 14.0, 2], [-13.2, 17.6, 1], [-14.0, -3.4, 1], [-13.4, -6.2, 0], [-14.2, -14.6, 0], [-13.5, -17.8, 1], [-14.4, -21.2, 0], [-16.6, 5.0, 1], [-16.9, 12.2, 0], [-17.2, -5.0, 0], [-17.4, -16.4, 2]].forEach(([x, z, k], i) => P('stake_' + 'abc'[k], x, z, (i * 73 % 360) * D * .2 + Math.PI, 1, .1 + (i % 3) * .12, (i % 4 - 1.5) * .05, .1));
P('carrier', -8.9, -10.9, 200 * D, 1, .34, .1, .05); P('groyne', -10.5, 21.5, 4 * D, 1.05, .15); P('groyne', -18.6, 22.0, 2 * D, 1.05, .5); P('groyne', -10.8, -25.5, -5 * D, 1.05, .15); P('groyne', -18.9, -25.0, -2 * D, 1.05, .5);
P('rock_coast', -10.6, 12.2, .8, 1.25, .2); P('rock_a', -11.9, 13.4, 2, .55, .25); P('rock_flat', -9.4, 11.4, 1, .8, .12); P('rock_coast', -9.9, -17.0, 2.4, 1.1, .2); P('rock_c', -11.6, -16.0, .3, .6, .3); P('driftwood_a', -6.4, 1.9 + 5.2, 1.9, .9, .06); P('driftwood_b', -7.6, -2.9, .5, 1, .04); P('driftwood_a', -7.4, -20.6, -.6, 1, .08);
// tide wrack: weed, pebbles and boards along one wandering line
for (let i = 0; i < 26; i++) { const z = 26 - i * 2.1 + (i * 37 % 10) * .11; P(i % 3 ? 'kelp_a' : 'kelp_b', 'shore', z, i * 2.4, .45 + (i * 29 % 10) * .05, -.01, 0, 0, .75 + (i % 4) * .1); if (i % 4 === 1) P('pebbles', 'shore', z + .9, i, 1.1); if (i % 7 === 3) P('board_' + 'ab'[i & 1], 'shore', z + .4, i * 1.3, 1, .02); }
// behind and beside the bunker, seen when he turns or runs out: poles, traps, stores
P('pole_a', 14.5, 13.5, 95 * D, 1, .1); P('pole_b', 15.2, -9.5, 60 * D, 1, .1); P('tetra', 9.4, 13.2, .6, 1, .1); P('tetra', 9.0, 16.4, 2.4, 1, .12); P('tetra', 9.6, 19.8, 1.2, 1.05, .1); P('tetra', 11.7, -4.6, 1.1, 1, .1); P('tetra', 12.1, -7.5, 2.7, 1.05, .12); P('drum', 11.2, 4.4, 0, 1, .04, 0, 0, .9); P('drum', 11.6, 5.1, 2, 1, .03, 0, 0, .75);

// ---- B. the run, z from -10 to -240: both sides of the lane dressed, gates of things to run between, something new every 12 m or so
const RUN = [ // z, side pieces: [name, x, dz, yaw, scale, sink, tx, tz, tint]
  [-16, [['hedgehog', -1.6, 0, .5, 1, .1], ['sandbags', 11.3, 1, 1.7, 1, .04], ['crate_long', 11.6, -1, .4, 1, .05], ['fence', 13.5, -2, 88 * D, 1, .02]]],
  [-28, [['tetra', -1.8, 0, .7, 1, .1], ['tetra', -2.4, -3.2, 2.1, 1, .15], ['wire_a', 11.4, -1, 86 * D, 1, .04], ['wire_b', 11.8, -4.5, 95 * D, 1, .04], ['pack', 10.5, 1.4, 2.6, 1, .03], ['stump', 15, -3, 1, 1.1, .1]]],
  [-41, [['pole_a', 12.6, 0, 80 * D, 1, .1], ['timber_heap', -2.6, -1, 1, 1, .08], ['hedgehog', -3.8, 3, 1.4, 1, .12], ['hedgehog', -5.6, -3, 2.4, 1.05, .15], ['drum', 11.2, -3, 0, 1, .06, .05, .12, .8]]],
  [-54, [['gate', -3.2, 0, -70 * D, 1, .15, -.06], ['kelp_a', -5, 2, 0, .6, -.01], ['rock_coast', 12.8, -1, 2, 1.1, .2], ['rock_b', 14.6, -2.6, 1, .8, .3], ['helmet', 10.7, 2, 1, 1, .02, .4], ['driftwood_a', -7, -5, .8, 1, .06]]]];
const B = [ // three more verses, repeated down the beach with their own shifts
  [['truck', 15, -13, 118 * D, 1, .22, .02, .04], ['tyre', 11.8, -9.5, 0, 1.15, -.1, Math.PI / 2 - .1], ['hedgehog', -2.4, 2, 1, 1, .1], ['hedgehog', -4.9, -2.5, 2, 1.04, .14], ['wire_b', -1.9, 6.5, 92 * D, 1, .04], ['pole_b', 14.2, 12, 100 * D, 1, .1], ['ramp', -9.4, 1, .1, 1, .1], ['stake_a', -13.3, 5, 3, 1, .1, .05], ['stake_b', -13.6, -5, 3, 1, .1]],
  [['tooth', 11.2, 4, .2, 1, .1], ['tooth', 11.5, 1.6, .5, 1, .12], ['tooth', 11.1, -.9, .1, 1.04, .1], ['tooth', 11.6, -3.4, .8, 1, .16], ['groyne', -10.4, 0, .03, 1.05, .15], ['groyne', -18.5, .3, 0, 1.05, .5], ['rock_coast', -4.6, 5, 1, 1.2, .2], ['rock_flat', -3.3, 3.8, 2, .9, .12], ['driftwood_b', -2.8, -3, 1.4, 1, .04], ['crate_closed', 10.8, -7, .5, 1, .04]],
  [['fence', 12.2, 3, 86 * D, 1, .02], ['fence', 12.4, -1.1, 92 * D, 1, .02], ['fence', 12.1, -5.2, 85 * D, 1, .02], ['carrier', -8.6, -2, 20 * D, 1, .36, -.09, .06], ['timber_heap', 11, 8, 2, .9, .08], ['tetra', -2.1, 5.5, 1, 1, .1], ['tetra', -2.8, 9, 2, 1, .12], ['jerrycan', 10.9, 6.2, 1, 1, -.07, 1.47], ['pole_a', 13.6, -9, 84 * D, 1, .1]]];
for (const [z, l] of RUN) for (const [n, x, dz, ...r] of l) P(n, x, z + dz, ...r);
for (let i = 0; i < 9; i++) for (const [n, x, dz, r, ...q] of B[i % 3]) P(n, x + (x > 0 ? 1 : -1) * (i * 7 % 3) * .4, -78 - i * 19 + dz, r + (i / 3 | 0) * .5 * (n === 'truck' || n === 'groyne' || n === 'fence' ? .15 : 1), ...q);
for (let i = 0; i < 7; i++) for (const [n, x, dz, r, ...q] of B[(i + 1) % 3]) P(n, x, 38 + i * 19 + dz, r, ...q); // up the beach the other way
for (let i = 0; i < 40; i++) P(i % 3 ? 'kelp_a' : 'kelp_b', 'shore', -32 - i * 5.3, i * 1.7, .6 + (i % 5) * .08, -.01, 0, 0, .8);
// low rocks and pebbles that break up open sand, never in the lanes
[[3.2, 15.4], [-.8, 13.6], [8.7, 9.6], [13, 9], [-8.3, -13], [12.6, -19], [11.4, -36], [-3.3, -47], [13.4, -63], [-4, -70]].forEach(([x, z], i) => P(i % 2 ? 'pebbles' : 'rock_flat', x, z, i * 1.9, i % 2 ? 1.6 : .55 + i * .03, i % 2 ? 0 : .1));

// ---- C. far things: ruined village along the dune top, broken headlands closing the bay at both ends
[['house_a', 31, -58, 97], ['house_b', 29, -74, 75], ['church', 37, -92, 104], ['house_b', 30, -108, 120, 1.05], ['house_a', 33, -126, 82], ['house_b', 31, -146, 98], ['house_a', 32, -166, 110], ['house_b', 32, 48, 260], ['house_a', 35, 66, 282], ['church', 38, 92, 268]].forEach(([n, x, z, r, s = 1], i) => P(n, x, z, -r * D, s, .9, 0, 0, [.72, .62, .78][i % 3]));
P('pole_a', 25, -48, 1.5, 1.05, .2); P('pole_a', 25.5, -84, 1.7, 1.05, .2); P('pole_a', 25, -118, 1.5, 1.05, .2); P('pole_a', 25, 32, 1.6, 1.05, .2);
for (const s of [-1, 1]) for (let i = 0; i < 9; i++) P(i % 3 === 2 ? 'cliff_b' : 'cliff_a', 26 - i * 15.5, s * (258 - Math.sin(i * .9) * 14 - i * 3), (s > 0 ? Math.PI : 0) + (i % 4 - 1.5) * .28, (i % 3 === 2 ? 9 : 2.6) * (1 - i * .055) * (1 + (i % 2) * .25), 'far', 0, 0, .8);

[['house_a', 32, -190, 95], ['house_b', 30, -212, 118], ['church', 38, -238, 84], ['house_b', 31, -262, 102], ['house_a', 33, -288, 76], ['house_b', 30, -316, 110], ['house_a', 34, -348, 92]].forEach(([n, x, z, r], i) => P(n, x, z, -r * D, 1, .9, 0, 0, [.66, .76, .7][i % 3]));
const FAR = /^(house|church|cliff|tree)/, SMALL = /^(kelp|pebbles|helmet|board|jerrycan|pack|crate|tyre)/, FLAT = /^(kelp|pebbles|wire|fence|cliff|house|church|groyne|board)/, MATS = ['nature', 'clutter', 'rust', 'burnt', 'timber', 'masonry'];

export async function create(ctx, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/props/', group = new THREE.Group(), tier = ctx.tier ?? 1, h = ctx.height, shoreX = ctx.shoreX || (z => -8 - 2.5 * Math.sin(z * .045) - 1.2 * Math.sin(z * .11 + 1)); group.name = 'props';
  const mats = {}, wet = { value: .12 }, [gltf] = await Promise.all([ctx.glb(base + 'props.glb'), ...MATS.map(async n => {
    const t = async (k, srgb) => { const x = await ctx.tex(base + n + '_' + k + '.webp', { srgb }); x.flipY = false; x.wrapS = x.wrapT = THREE.RepeatWrapping; x.anisotropy = 4; x.needsUpdate = true; return x; }, [c, nn, a] = await Promise.all([t('c', true), t('n'), t('arm')]);
    const m = mats[n] = new THREE.MeshStandardMaterial({ map: c, normalMap: nn, roughnessMap: a, metalnessMap: a, metalness: n === 'rust' || n === 'burnt' ? .75 : 1, roughness: 1, vertexColors: true, side: n === 'clutter' ? THREE.DoubleSide : THREE.FrontSide }); m.name = 'props_' + n;
    m.onBeforeCompile = s => { s.uniforms.uWetY = wet; // everything near the waterline is soaked: darker and glossier, with a ragged edge
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPW;').replace('#include <project_vertex>', '#include <project_vertex>\n{vec4 q=vec4(transformed,1.);\n#ifdef USE_BATCHING\nq=batchingMatrix*q;\n#endif\nvPW=(modelMatrix*q).xyz;}');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPW;uniform float uWetY;').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nfloat wk=1.-smoothstep(uWetY+.15,uWetY+.95,vPW.y+.22*sin(vPW.x*5.+vPW.z*3.)*sin(vPW.z*7.));diffuseColor.rgb*=mix(1.,.52,wk);roughnessFactor=mix(roughnessFactor,min(roughnessFactor,.28),wk*.85);'); };
    m.customProgramCacheKey = () => 'props-wet';
  })]);

  // ---- geometry: plain float attributes so that every mesh fits one batch per material
  const lib = {}; gltf.scene.updateMatrixWorld(true); const js = gltf.parser.json;
  for (const [o, a] of gltf.parser.associations) {
    if (!o.isMesh || a.nodes === undefined) continue; const [nm, mat, l] = js.nodes[a.nodes].name.split('.'), [name, k] = nm.split('~'), g = new THREE.BufferGeometry(), src = o.geometry, n = src.attributes.position.count;
    for (const [at, s] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) { const A = src.attributes[at], f = new Float32Array(n * s); for (let i = 0; i < n; i++) for (let j = 0; j < s; j++) f[i * s + j] = A ? A.getComponent(i, j) : 1; g.setAttribute(at, new THREE.BufferAttribute(f, s)); }
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index.array), 1)); g.applyMatrix4(o.matrixWorld); g.computeBoundingSphere(); ((lib[name] ??= {})[mat] ??= [])[+(k ?? l)] = g;
  }
  // stakes, poles and the like keep their feet in the sand by themselves; footprint radius drives the contact shadow
  const R = {}, foot = {}, wide = {}; for (const n in lib) { const b = new THREE.Box3(); let r = 0; for (const m in lib[n]) { const g = lib[n][m][0]; g.computeBoundingBox(); b.union(g.boundingBox); r = Math.max(r, g.boundingSphere.radius + g.boundingSphere.center.length() * .5); } R[n] = r; wide[n] = [Math.max(-b.min.x, b.max.x), Math.max(-b.min.z, b.max.z)]; foot[n] = [Math.min(2.6, (b.max.x - b.min.x) * .5), Math.min(1.7, (b.max.z - b.min.z) * .5), (b.max.x + b.min.x) / 2, (b.max.z + b.min.z) / 2]; }

  const tree = new THREE.Vector3(), items = [], T = opts.tree || [4, -66]; P('tree', T[0], T[1], 0, 1, .1); const treeRow = L.pop(), dens = opts.density ?? (tier ? 1 : .6);
  const list = [...L, treeRow].filter(([n, , z], i) => lib[n] && (FAR.test(n) || (z > -115 && z <= 55)) && (!opts.only || opts.only.includes(n)) && (dens >= 1 || !SMALL.test(n) || i * .618 % 1 < dens));
  const batch = {}, gid = {}, count = {}; for (const [n] of list) for (const m in lib[n]) count[m] = (count[m] || 0) + 1;
  for (const m of MATS) { if (!count[m]) continue; let v = 0, i = 0; const used = Object.keys(lib).filter(n => lib[n][m] && list.some(q => q[0] === n)); for (const n of used) for (const g of lib[n][m]) { v += g.attributes.position.count; i += g.index.count; }
    const b = batch[m] = new THREE.BatchedMesh(count[m], v, i, mats[m]); b.name = 'props_' + m; b.sortObjects = false; b.castShadow = b.receiveShadow = true; b.frustumCulled = false; for (const n of used) (gid[n] ??= {})[m] = lib[n][m].map(g => b.addGeometry(g)); group.add(b); }

  const e = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion(), qs = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), nrm = new THREE.Vector3(), M = new THREE.Matrix4(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  const blobN = list.filter(([n]) => !FLAT.test(n)).length, blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, uniforms: {}, // soft occlusion where things meet the sand
    vertexShader: 'varying vec2 u;varying float d;void main(){u=uv*2.-1.;vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.);d=-p.z;gl_Position=projectionMatrix*p;}', fragmentShader: 'varying vec2 u;varying float d;void main(){float r=dot(u,u);float a=.62*pow(max(0.,1.-r),1.6)*(1.-smoothstep(35.,60.,d));if(a<.01)discard;gl_FragColor=vec4(.035,.03,.028,a);}' }), Math.max(1, blobN)); blob.frustumCulled = false; blob.renderOrder = 1; blob.name = 'props_contact'; group.add(blob); let bi = 0;

  function place(it) {
    const [n, , , r, s, y, tx, tz] = it.d, x = it.x, z = it.z, far = y === 'far', g = far ? (it.fy ??= Math.max(-3.5, h(x, z) - 2)) : h(x, z); it.y = g; const a = it.r > 2 ? 1.2 : .4;
    if (far || FAR.test(n)) qs.identity(); else { nrm.set(h(x - a, z) - h(x + a, z), 2 * a, h(x, z - a) - h(x, z + a)).normalize(); qs.setFromUnitVectors(up, nrm); if (/^(stake|pole)/.test(n)) qs.slerp(q.identity(), .7); }
    q.setFromEuler(e.set(tx, r, tz)).premultiply(qs); pos.set(x, g - (far ? 0 : y), z); it.p.copy(pos); M.compose(pos, q, sc.setScalar(s)); for (const m in it.id) batch[m].setMatrixAt(it.id[m], M);
    if (it.b >= 0) { const f = foot[n], c = Math.cos(r), k = Math.sin(r), lying = Math.abs(tx) > 1; pos.set(x + (f[2] * c + f[3] * k) * s, 0, z + (-f[2] * k + f[3] * c) * s); pos.y = h(pos.x, pos.z) + .025; q.setFromEuler(e.set(0, r, 0)).premultiply(qs); M.compose(pos, q, sc.set((f[0] * 1.15 + .12) * s, 1, ((lying ? f[0] : f[1]) * 1.15 + .12) * s)); blob.setMatrixAt(it.b, M); blob.instanceMatrix.needsUpdate = true; }
  }
  for (const d of list) {
    const [n, x, z, , s, , , , c] = d, it = { d, on: true, x: x === 'shore' ? shoreX(z) + 2.1 + .5 * Math.sin(z * 1.7) : x, z, r: R[n] * s, p: new THREE.Vector3(), id: {}, l: 0, y: 0, b: FLAT.test(n) || n === 'tree' ? -1 : bi++, live: !FAR.test(n) };
    for (const m in lib[n]) { it.id[m] = batch[m].addInstance(gid[n][m][0]); const k = c * (.92 + (items.length * 37 % 17) / 100); batch[m].setColorAt(it.id[m], col.setRGB(k, k, k)); }
    place(it); items.push(it);
  }
  blob.count = bi;

  // the light in the hollow of the tree
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.9), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { t: { value: 0 }, k: { value: opts.glow ?? .8 } }, vertexShader: 'varying vec2 u;void main(){u=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec2 u;uniform float t,k;void main(){float a=atan(u.y,u.x),r=length(u),w=.5+.5*sin(a*3.+r*9.-t*1.7+sin(a*2.+t)*1.3);vec3 c=mix(vec3(1.,.42,.12),vec3(.35,.5,1.),w);float m=smoothstep(1.,.0,r);m*=m;gl_FragColor=vec4(c*m*m*(.35+.65*w)*k*1.3,1.);}' })); glow.name = 'props_glow'; group.add(glow);
  const treeIt = items.find(i => i.d[0] === 'tree');
  function setTree(x, z) { if (!treeIt) return; treeIt.x = x; treeIt.z = z; place(treeIt); tree.copy(treeIt.p); glow.position.set(x, tree.y + 1.9, z - .35); clear(); }
  // nothing may stand between the runner and the tree
  function clear() { items.forEach(show); }
  function show(it) { if (it === treeIt) return; const v = !(Math.hypot(it.x - tree.x, it.z - tree.z) < 6.5 + it.r * .4) || it.d[0].startsWith('kelp'); if (v !== it.on) { it.on = v; for (const m in it.id) batch[m].setVisibleAt(it.id[m], v && !it.off); } }
  if (treeIt) setTree(T[0], T[1]); else glow.visible = false;

  // ---- wrapping along the run
  const LOW = /^(kelp|pebbles|board|helmet)/, homeX = (it, z) => {
    const [n, x, , r, s] = it.d; if (x === 'shore') return shoreX(z) + 2.1 + .5 * Math.sin(z * 1.7); if (z === it.d[2] || LOW.test(n)) return x;
    const w = (Math.abs(wide[n][0] * Math.cos(r)) + Math.abs(wide[n][1] * Math.sin(r))) * s; if (x + w < -.3 || x - w > 10.4) return x; return x < 4 ? -.4 - w : Math.max(x + 6.5, 10.6 + w); };
  function follow(z0) {
    let n = 0; for (const it of items) { const name = it.d[0], z1 = it.d[2]; if (it === treeIt) continue;
      if (name.startsWith('cliff')) { const z = z1 + z0 * .85; if (Math.abs(z - it.z) > .02) { it.z = z; place(it); } continue; } if (!it.live) continue;
      const z = z1 + 170 * Math.round((z0 - 30 - z1) / 170); if (z === it.z || n >= 16) continue; n++; it.z = z; it.x = homeX(it, z); place(it); show(it); } }
  // the shadow pass draws one LOD coarser and leaves far litter out
  for (const m in batch) { const b = batch[m], mine = items.filter(i => i.id[m] !== undefined), pre = b.onBeforeShadow;
    b.onBeforeShadow = function (...a) {
      for (const it of mine) { const g = gid[it.d[0]][m]; if (g.length > 1 && it.l < 2) b.setGeometryIdAt(it.id[m], g[Math.min(it.l + 1, g.length - 1)]); if (it.quiet) b.setVisibleAt(it.id[m], false); }
      b._visibilityChanged = true; pre.apply(this, a);
      for (const it of mine) { const g = gid[it.d[0]][m]; if (g.length > 1 && it.l < 2) b.setGeometryIdAt(it.id[m], g[Math.min(it.l, g.length - 1)]); if (it.quiet) b.setVisibleAt(it.id[m], it.on !== false && !it.off); }
      b._visibilityChanged = true; }; }

  // ---- LOD and settling into craters, one eighth of the list per frame
  const K = [.65, 1, 1.6][tier] ?? 1, eye = new THREE.Vector3(); let turn = 0;
  function step(it) {
    const d = it.p.distanceTo(eye) - it.r, l = d < (3 + it.r * 3) * K ? 0 : d < (6 + it.r * 9) * K ? 1 : 2, off = SMALL.test(it.d[0]) && d > (16 + it.r * 70) * K;
    if (l !== it.l) { it.l = l; for (const m in it.id) { const g = gid[it.d[0]][m]; batch[m].setGeometryIdAt(it.id[m], g[Math.min(l, g.length - 1)]); } }
    it.quiet = (SMALL.test(it.d[0]) && d > 14) || it.d[0].startsWith('kelp') || it.d[0].startsWith('cliff');
    if (off !== it.off) { it.off = off; for (const m in it.id) batch[m].setVisibleAt(it.id[m], !off && it.on !== false); }
    if (it.live && d < 60 && Math.abs(h(it.x, it.z) - it.y) > .03) place(it);
  }
  const settle = () => { for (const it of items) place(it); }, setGlow = k => { glow.material.uniforms.k.value = k; };
  ctx.camera?.getWorldPosition(eye); items.forEach(step);
  return { group, tree, follow, items, setTree, setGlow, settle, counts: { items: items.length, batches: Object.keys(batch).length }, materials: mats, update(dt, s) { if (s?.cam) eye.copy(s.cam); else ctx.camera?.getWorldPosition(eye); glow.material.uniforms.t.value += dt; for (let i = turn; i < items.length; i += 8) step(items[i]); turn = (turn + 1) % 8; } };
}
