// One engine and one set of light shaders for the forest and the beach (both only exist once per page).
import * as THREE from 'three'; import { createEngine, pickTier } from './scene/engine.js';
const C = THREE.ShaderChunk, base = new URL('./', import.meta.url).href; let eng = null, lit = null;
let own = null;
export const engine = renderer => { if (!eng) { eng = createEngine({ renderer, tier: window.__tier ?? pickTier(), base, look: 'b' }); own = [new Set(eng.scene.children), new Set(eng.camera.children)]; } return eng; };
// things spawned after a stage was built (boats, loose feathers) are not on the engine's list: take out everything that was not there from the start, or is not in `keep`
export function strays(keep = null) { let n = 0; [eng.scene, eng.camera].forEach((root, i) => { for (const o of [...root.children]) { if (own[i].has(o) || keep?.has(o)) continue; n++; o.removeFromParent(); o.traverse(k => { k.geometry?.dispose(); k.skeleton?.dispose(); if (k.isInstancedMesh) k.dispose(); for (const m of k.material ? [k.material].flat() : []) { for (const t of [...Object.values(m), ...Object.values(m.uniforms || {}).map(u => u?.value)]) if (t?.isTexture && !t.isRenderTargetTexture) t.dispose(); m.dispose(); } }); } }); return n; }
// importing light.js rewrites three's chunks: keep both sets, leave the ones in use alone
export const light = () => lit ??= (async () => { const P0 = { ...C }; let js, P1; try { js = await import('./scene/light.js'); } finally { P1 = { ...C }; Object.assign(C, P0); } return { js, P0, P1 }; })().catch(e => { lit = null; throw e; });

// graphics memory made while a stage runs: textures that modules generate and never dispose are deleted when it ends
export function recorder(renderer) { const gl = renderer.getContext(), KIND = ['Texture', 'Renderbuffer', 'Framebuffer']; let made = null; return {
  start() { if (made) return; made = {}; for (const k of KIND) { const set = made[k] = new Set(), f = gl['create' + k]; gl['create' + k] = function () { const o = f.call(gl); set.add(o); return o; }; } },
  stop() { const m = made; made = null; if (m) for (const k of KIND) delete gl['create' + k]; return m; },
  sweep(m) { if (!m) return; for (const k of KIND) for (const o of m[k]) if (gl['is' + k](o)) gl['delete' + k](o); renderer.resetState(); } }; }
// files that stay loaded for the next stage: off the graphics card, three sends them again
export async function parkFiles() { for (const [, v] of eng.loader.files) { const f = await v.catch(() => null), drop = t => { if (t?.isTexture) t.dispose(); }; drop(f); f?.scene?.traverse(o => { o.skeleton?.dispose(); for (const m of o.material ? [o.material].flat() : []) for (const k in m) drop(m[k]); }); } }
