/* Aircraft for the beach. Original designs, no real insignia.
 create(ctx) -> { group, update(dt, s), spawnHeli(o), spawnPlane(o), spawnBomb(), materials, dispose() }
 spawnHeli({seed, spin=1}) / spawnPlane({seed, spin=1}) -> craft. Nose +z, y up, real metres, added to `group` (world space):
   root            Object3D you move and bank. Origin = middle of the cabin (heli) or the wing root (plane), NOT the ground; extras.ground gives the skid/wheel height.
   setSpin(k)      0 = stopped blades you can count, 1 = blur disc. Eases by itself.
   hurt(k) / setDamage(k)  0..1: bullet holes first, then scorched, burnt paint with glowing rims.
   breakApart(part, vel?)  heli: 'tail' | 'rotor' | 'tailrotor'. plane: 'wingL' (+x) | 'wingR' (-x) | 'tail' | 'prop'. 'all' = every part. Returns the loose Object3D[]; they fall, bounce once and settle on ctx.height by themselves.
   anchors         Object3D by name, parented to root. heli: smoke, exhaust, tailbreak, rocketL, rocketR, gunL, gunR, seatL, nose, cockpit, tailrotor, ground. plane: smoke, exhaustL, exhaustR, gunL, gunR, bomb, tailgun, nose, wingbreakL, wingbreakR, tailbreak, ground.
   dropBomb()      plane only: hides the slung bomb, returns its world position (Vector3). Then spawnBomb().root goes there.
   reset(), dispose()
 spawnBomb() -> { root, hurt(){}, dispose() } nose +z.
 materials: { heli, plane, glass }: templates; colour/roughness/envMapIntensity changes reach crafts spawned later, craft.mat is the live one. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const LODD = 24;
export async function create(ctx, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/air/', hi = (opts.hi ?? ctx.tier >= 2), group = new THREE.Group(), live = new Set(), loose = [], V = () => new THREE.Vector3();
  const aniso = 4, tex = async (n, srgb) => { const t = await ctx.tex(base + n, { srgb }); t.flipY = false; t.anisotropy = aniso; t.needsUpdate = true; return t; };
  async function kit(name) {
    const [g, lod, col, nor, orm] = await Promise.all([ctx.glb(base + name + '.glb'), ctx.glb(base + name + '_lod.glb').catch(() => null), tex(name + (hi ? '_col_2k.webp' : '_col.webp'), true), tex(name + '_n.webp'), tex(name + '_orm.webp')]);
    const ex = g.scene.userData, read = G => { const o = {}; if (!G) return o; G.scene.updateMatrixWorld(true); G.scene.traverse(m => { if (!m.isMesh) return; let n = m, k = m.name; while (n && !/^(body|tail|rotor|blades|tailrotor|prop|wingL|wingR|bomb|glass_\w+)$/.test(n.name)) n = n.parent; if (n) k = n.name;
      const s = m.geometry, d = new THREE.BufferGeometry(); for (const a of ['position', 'normal', 'uv']) { const q = s.attributes[a], f = new Float32Array(q.count * q.itemSize); for (let i = 0; i < q.count; i++) for (let j = 0; j < q.itemSize; j++) f[i * q.itemSize + j] = q.getComponent(i, j); d.setAttribute(a, new THREE.BufferAttribute(f, q.itemSize)); }
      d.setIndex(new THREE.BufferAttribute(new (s.attributes.position.count > 65535 ? Uint32Array : Uint16Array)(s.index.array), 1)); d.applyMatrix4(m.matrixWorld); o[k] = d; }); return o; };
    const mat = new THREE.MeshStandardMaterial({ map: col, normalMap: nor, aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 }); mat.normalScale.set(1, -1);
    return { name, ex, full: read(g), lod: read(lod), mat };
  }
  const [heli, plane, dr, dp] = await Promise.all([kit('heli'), kit('plane').catch(e => (console.log('plane', e.message), null)), tex('disc_rotor.webp', true), tex('disc_prop.webp', true)]);
  const glass = new THREE.MeshStandardMaterial({ color: 0x141b1c, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.42, depthWrite: false, envMapIntensity: 1.6 });
  const discM = t => new THREE.MeshLambertMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const DM = { rotor: discM(dr), prop: discM(dp) };
  // damage lives in the colour map's alpha: the level at which each texel burns
  function damaged(src) {
    const m = src.clone(); m.uniforms = { uDamage: { value: 0 }, uGlow: { value: 1 } };
    m.onBeforeCompile = s => { Object.assign(s.uniforms, m.uniforms);
      s.fragmentShader = 'uniform float uDamage, uGlow;\n' + s.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          float dT = diffuseColor.a - 0.10 * (dot(diffuseColor.rgb, vec3(0.6)) - 0.12); diffuseColor.a = 1.0;
          float dS = smoothstep(-0.22, 0.10, uDamage - dT) * step(0.001, uDamage), dC = smoothstep(-0.03, 0.03, uDamage - dT) * step(0.001, uDamage), dR = smoothstep(0.0, 0.012, uDamage - dT) * (1.0 - smoothstep(0.012, 0.045, uDamage - dT));
          diffuseColor.rgb *= 1.0 - 0.72 * dS; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.013, 0.011, 0.010) + 0.25 * diffuseColor.rgb, dC * 0.85); dC = max(dC, dS * 0.6);`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.93, dC);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor *= 1.0 - dC;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.1, 0.2, 0.02) * dR * uGlow * smoothstep(0.75, 1.0, uDamage);'); };
    m.customProgramCacheKey = () => 'air-dmg'; return m;
  }
  const cone = (R, up, axis) => { const g = new THREE.CircleGeometry(R, 40); if (axis === 'y') g.rotateX(-Math.PI / 2).translate(0, up, 0); if (axis === 'x') g.rotateY(Math.PI / 2); return g; };
  const cache = new Map(), once = (k, f) => cache.get(k) || (cache.set(k, f()), cache.get(k));
  const local = (g, o) => g.clone().translate(-o[0], -o[1], -o[2]);

  function spawn(K, spinners, breakable, o = {}) {
    const root = new THREE.Group(), mat = damaged(K.mat), E = K.ex, anchors = {}, parts = {}, off = new Set(), A = K.name; let dmg = 0, spin = o.spin ?? 1, want = spin, far = false, angle = (o.seed ?? live.size * 0.37) * 7 % 6.28;
    const add = (g, m, p = root) => { const x = new THREE.Mesh(g, m); x.castShadow = m === mat; x.receiveShadow = m === mat; p.add(x); return x; };
    for (const k in E) if (Array.isArray(E[k])) { const a = anchors[k] = new THREE.Object3D(); a.position.fromArray(E[k]); root.add(a); }
    const hull = lod => { const set = lod && K.lod.body ? K.lod : K.full, ks = ['body', ...breakable.filter(b => !off.has(b) && set[b])]; return once(A + lod + ks, () => mergeGeometries(ks.map(k => set[k]))); };
    const pane = () => { const ks = Object.keys(K.full).filter(k => k.startsWith('glass_') && !off.has(k.slice(6))); return once(A + ks, () => mergeGeometries(ks.map(k => K.full[k]))); };
    const body = add(hull(false), mat), win = add(pane(), glass); win.renderOrder = 2;
    const bomb = K.full.bomb && add(K.full.bomb, mat), rot = [];
    for (const s of spinners) { const c = E[s.at], h = new THREE.Group(); h.position.fromArray(c); root.add(h); const r = { ...s, h, solid: [], disc: null }; for (const n of s.solid) if (K.full[n]) r.solid.push(add(once(A + n, () => local(K.full[n], c)), mat, h)); for (const n of s.hub || []) if (K.full[n]) add(once(A + n, () => local(K.full[n], c)), mat, h);
      const d = new THREE.Object3D(); h.add(d); r.disc = add(once(A + 'disc' + s.at, () => cone(s.R, s.up || 0, s.axis)), s.mat, d); r.disc.renderOrder = 3; r.disc.castShadow = false; rot.push(r); }
    const me = { root, anchors, mat, extras: E,
      setSpin(k) { want = k; }, hurt(k) { dmg = k; mat.uniforms.uDamage.value = k <= 0 ? 0 : 0.1 + 0.9 * k; }, setDamage(k) { me.hurt(k); },
      get damage() { return dmg; },
      breakApart(p = 'tail', vel) {
        const out = []; if (p === 'all') { for (const q of [...breakable, ...rot.map(r => r.name)]) out.push(...me.breakApart(q, vel)); return out; }
        if (off.has(p)) return out; root.updateMatrixWorld(true); let ob, c;
        const r = rot.find(r => r.name === p);
        if (r) { off.add(p); ob = new THREE.Group(); c = E[r.at]; for (const x of r.h.children) if (x.isMesh) { const y = x.clone(); y.visible = true; ob.add(y); } r.h.visible = false; }
        else if (breakable.includes(p)) { off.add(p); c = E[{ tail: 'tailbreak', wingL: 'wingbreakL', wingR: 'wingbreakR' }[p]]; ob = new THREE.Group(); ob.add(new THREE.Mesh(once(A + 'L' + p, () => local(K.full[p], c)), mat)); if (K.full['glass_' + p]) ob.add(new THREE.Mesh(once(A + 'G' + p, () => local(K.full['glass_' + p], c)), glass));
          body.geometry = hull(far); win.geometry = pane(); if (p === 'tail' && A === 'heli') { const t = rot.find(r => r.name === 'tailrotor'); if (t && !off.has('tailrotor')) { off.add('tailrotor'); t.h.visible = false; const q = t.solid[0]?.clone(); if (q) { q.visible = true; q.position.fromArray(E.tailrotor).sub(V().fromArray(c)); ob.add(q); } } } }
        else return out;
        root.localToWorld(ob.position.fromArray(c)); root.getWorldQuaternion(ob.quaternion); ob.traverse(x => { if (x.isMesh) x.castShadow = true; }); group.add(ob);
        const h = (out.length + loose.length) * 2.4 + angle, side = p === 'wingL' ? 1 : p === 'wingR' ? -1 : 0, v = V().set(side * 5, r ? 7 : 1.5, r ? 2 : -3).applyQuaternion(ob.quaternion); if (vel) v.add(vel);
        const box = new THREE.Box3().setFromObject(ob), rad = Math.min(1.2, box.getSize(V()).toArray().sort((a, b) => a - b)[0] / 2);
        loose.push({ ob, v, w: V().set(Math.sin(h), Math.cos(h * 1.7), Math.sin(h * 2.3)).multiplyScalar(r ? 4 : 1.8).add(V().set(0, r ? 9 : 0, side * 3)), rad, n: 0, owner: me }); out.push(ob); return out;
      },
      dropBomb() { if (!bomb || !bomb.visible) return null; bomb.visible = false; return anchors.bomb.getWorldPosition(V()); },
      reset() { off.clear(); for (const l of loose.filter(l => l.owner === me)) { l.ob.removeFromParent(); loose.splice(loose.indexOf(l), 1); } body.geometry = hull(far); win.geometry = pane(); for (const r of rot) r.h.visible = true; if (bomb) bomb.visible = true; me.hurt(0); spin = want = 1; },
      dispose() { me.reset(); root.removeFromParent(); live.delete(me); mat.dispose(); },
      _up(dt, cam) {
        spin += (want - spin) * Math.min(1, dt * 1.6); angle += dt;
        if (cam) { const d = cam.distanceTo(root.position), f = far ? d > LODD - 4 : d > LODD; if (f !== far) { far = f; body.geometry = hull(far); } }
        for (const r of rot) { const blur = THREE.MathUtils.smoothstep(spin, 0.25, 0.6); for (const x of r.solid) x.visible = blur < 0.6; r.disc.visible = blur > 0.05; const sp = blur < 0.6 ? spin * 30 : r.beat; r.h.rotation[r.axis] += sp * dt * (r.dir || 1); }
      } };
    live.add(me); group.add(root); return me;
  }
  const q = new THREE.Quaternion(), ax = V(), here = V(), own = ctx.camera && (() => ctx.camera.getWorldPosition(here));
  const api = { group, materials: { heli: heli.mat, plane: plane?.mat, glass }, crafts: live, loose,
    spawnHeli: o => spawn(heli, [{ name: 'rotor', at: 'rotor', solid: ['blades'], hub: ['rotor'], R: 6.15, up: 0.12, axis: 'y', mat: DM.rotor, beat: 8.5 }, { name: 'tailrotor', at: 'tailrotor', solid: ['tailrotor'], R: 1.3, axis: 'x', mat: DM.rotor, beat: 13 }], ['tail'], o),
    spawnPlane: o => spawn(plane, [{ name: 'prop', at: 'prop', solid: ['blades'], hub: ['prop'], R: 1.72, axis: 'z', mat: DM.prop, beat: 9 }], ['wingL', 'wingR', 'tail'], o),
    spawnBomb() { const root = new THREE.Group(), m = new THREE.Mesh(once('bombL', () => local(plane.full.bomb, plane.ex.bomb)), plane.mat0 ||= damaged(plane.mat)); m.castShadow = true; root.add(m); group.add(root); return { root, hurt() {}, dispose() { root.removeFromParent(); } }; },
    update(dt, s = {}) {
      const cam = s.cam || own?.(); for (const c of live) c._up(dt, cam);
      for (const l of loose) { if (l.n > 2) continue; l.v.y -= 9.8 * dt; l.v.multiplyScalar(1 - 0.12 * dt); l.ob.position.addScaledVector(l.v, dt); const w = l.w.length(); if (w > 1e-3) l.ob.quaternion.premultiply(q.setFromAxisAngle(ax.copy(l.w).divideScalar(w), w * dt)); const p = l.ob.position, g = ctx.height(p.x, p.z) + l.rad * 0.6; if (p.y < g) { p.y = g; l.n++; l.v.y = Math.abs(l.v.y) * 0.25; l.v.x *= 0.45; l.v.z *= 0.45; l.w.multiplyScalar(0.3); if (l.n > 2) l.v.set(0, 0, 0); } }
    },
    dispose() { for (const c of [...live]) c.dispose(); for (const g of cache.values()) g.dispose(); for (const K of [heli, plane]) if (K) for (const t of ['map', 'normalMap', 'aoMap']) K.mat[t].dispose(); } };
  if (opts.demo) { const c = opts.demo === 'plane' ? api.spawnPlane({ spin: opts.spin }) : api.spawnHeli({ spin: opts.spin }); c.root.position.y = opts.y ?? 2; if (opts.rot) c.root.rotation.set(...opts.rot); if (opts.damage) c.hurt(opts.damage); if (opts.break) for (const b of opts.break) c.breakApart(b); if (opts.solo) c.root.position.y = opts.y; api.demo = c; }
  return api;
}
