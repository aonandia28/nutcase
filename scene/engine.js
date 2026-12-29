// Engine: loader, world shape, HDR render pipeline, dynamic resolution. Owner: engine.
//   const eng = createEngine({ canvas, tier, base, look })   -> { renderer, scene, camera, sun, flash, ctx, loader, pipe, warm(), render(dt), adapt(rawSeconds), mem(), dispose() }
//   eng.loader.expect({path: bytes})  total for the progress bar;  eng.loader.on(p => 0..1, bytes, total)
//   eng.pipe.set(grade)       grade keys: see GRADE below (light.setLook() returns one of these)
//   eng.pipe.fx.focus/blur (depth of field), .rigNear (meters around the eye that get no motion blur), .hurt, .trip, .rush
//   eng.pipe.out = (hdrTarget, t) => {}  replaces bloom and the final pass
//   eng.pipe.fx.cover     0..1: how much particles may hide in the aim area (middle band of the screen), 1 = no limit
//   eng.pipe.fogGLSL(code)    volumetrics hook: body of `float dust(vec3 w, float T)`, density multiplier at a world point
// Stages (forest, treehouse, table, band, beach, ...), one in memory at a time:
//   eng.stage(name, { files: ['assets/x/a.glb', ...], sizes: {path: bytes}?, async build(ctx) -> { update(dt,s)?, dispose()? } })
//   await eng.go(name, { cover(), uncover(), progress(p,bytes,total), next: 'name to fetch in the background afterwards' })
//     cover (eyelids, fade) -> free the old stage -> load -> build -> warm (all shaders and textures) -> uncover. A second go() waits for the first.
//     Whatever build() adds to scene or camera belongs to the stage and is freed with it: geometry, materials, textures, bone textures, files not in the next stage's list.
//     Things not reachable from the scene graph (render targets, PMREM, audio buffers): ctx.own(thing with dispose()) or return dispose().
//   eng.prefetch(name)  downloads a stage's bytes only (no decode, no GPU memory)
// Frame: shadow map -> scene (HDR, MSAA, depth) -> half size: AO + sun shafts + distance -> layer 1 (particles, half size, soft against this frame's depth)
//        -> motion blur, depth of field, AO, shafts, particles -> bloom pyramid -> final (sharpen, tone map, grade, grain, upscale to the canvas)
// Particles: object.layers.set(1), blending One / OneMinusSrcAlpha, premultiplied output. Read ctx.depth.tex .b = distance from the eye in meters at gl_FragCoord.xy / ctx.depth.size.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const { sin, exp, hypot, min, max, floor } = Math, clamp = (v, a, b) => min(b, max(a, v)), sm = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

// ---------- world shape, the same formula as base.html
export function makeWorld() {
  const N = 14, craters = Array.from({ length: N }, () => new THREE.Vector4(0, 9999, 1, 0)); let at = 0;
  const shoreX = z => -8 - 2.5 * sin(z * 0.045) - 1.2 * sin(z * 0.11 + 1);
  const smooth = (x, z) => { const s = x - shoreX(z); return s * 0.055 + 9 * sm(25, 47, s) + 0.45 * sm(9, 24, s) * (sin(x * 0.5 + z * 0.3) + sin(z * 0.4)) * 0.5 + 0.05 * sin(x * 0.9 + sin(z * 0.6) * 2); };
  const sand = (x, z) => { let h = smooth(x, z); for (const c of craters) { const d = hypot(x - c.x, z - c.y) / c.z; if (d < 2.5) h += c.w * (0.42 * exp(-((d - 1.15) ** 2) * 9) - exp(-d * d * 2.4)); } return h; };
  return { shoreX, smooth, sand, craters, crater(x, z, r, depth) { craters[at = (at + 1) % N].set(x, z, r, depth); }, reset() { for (const c of craters) c.set(0, 9999, 1, 0); } };
}

// Models come as .glb, or (TEXT_MODELS, set by tools/unglb.mjs) as plain glTF: name.gltf.json with the geometry as base64 and the textures as .webp files beside it. Ask for 'x.glb' in both cases.
const TEXT_MODELS = true, model = p => p.replace(/\.gltf\.json$/, '.glb'), bare = p => p.replace(/\.(glb|gltf\.json)$/, '.model');
// ---------- loader: counts real bytes, every file fetched and parsed once
export class Loader {
  constructor({ base = '/', cap = 2048, lanes = 4 } = {}) { this.base = base; this.cap = cap; this.files = new Map(); this.sizes = {}; this.got = new Map(); this.free = lanes; this.queue = []; this.subs = []; this.failed = []; this.gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); this.parse = Promise.resolve(); this.raw = new Map(); this.hero = /\/?(mg|hands|sergeant|squirrel|paws|wizard|hawk|light)\//; }
  key(p) { return (p.startsWith(this.base) ? p.slice(this.base.length) : p).replace(/^\//, ''); }
  url(p) { return /^(https?:|blob:|data:)/.test(p) ? p : p.startsWith('/') ? this.base.replace(/\/$/, '') + (p.startsWith(this.base) && this.base !== '/' ? p.slice(this.base.length - 1) : p) : this.base + p; }
  expect(sizes) { Object.assign(this.sizes, sizes); this.tell(); }
  on(f) { this.subs.push(f); }
  tell() { let a = 0, b = 0; for (const k in this.sizes) b += this.sizes[k]; for (const [k, v] of this.got) { a += v.n; if (!(k in this.sizes)) b += v.total || v.n; } this.done = a; this.total = b; for (const f of this.subs) f(b ? min(1, a / b) : 0, a, b); }
  async lane(job) { if (this.free > 0) this.free--; else await new Promise(r => this.queue.push(r)); try { return await job(); } finally { const n = this.queue.shift(); n ? n() : this.free++; } }
  // bytes ahead of time: kept compressed until the file is asked for
  prefetch(p) { const k = this.key(p); if (this.raw.has(k) || [...this.files.keys()].some(f => bare(this.key(f)).startsWith(bare(k)))) return this.raw.get(k); const j = this.pull(p); this.raw.set(k, j); j.catch(() => this.raw.delete(k)); return j; }
  async bytes(p) { const k = this.key(p), j = this.raw.get(k); if (j) { this.raw.delete(k); return j; } return this.pull(p); }
  // drop every cached file whose path is not in keep; returns what was dropped so the caller can free GPU memory
  release(keep = []) { const K = keep.map(k => bare(this.key(k))), out = []; for (const [key, v] of this.files) if (!K.some(k => bare(this.key(key)).startsWith(k))) { this.files.delete(key); out.push(v); } return out; }
  pull(p) { return this.lane(async () => {
    const key = this.key(p), k = { n: 0, total: 0 }, r = await fetch(this.url(p)); if (!r.ok) throw Error(r.status + ' ' + p); this.got.set(key, k); k.total = +r.headers.get('content-length') || 0;
    if (!r.body?.getReader) { const b = await r.arrayBuffer(); k.n = b.byteLength; this.tell(); return b; }
    const rd = r.body.getReader(), parts = []; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); k.n += value.length; this.tell(); }
    const out = new Uint8Array(k.n); let o = 0; for (const q of parts) { out.set(q, o); o += q.length; } k.total = k.n; this.tell(); return out.buffer; }); }
  keep(key, make) { if (!this.files.has(key)) this.files.set(key, make().catch(e => { this.files.delete(key); this.failed.push(key); throw e; })); return this.files.get(key); }
  // a .gltf.json and its pictures, put together in memory as one binary model
  async gather(p) { const dir = p.replace(/[^/]*$/, ''), j = JSON.parse(new TextDecoder().decode(await this.bytes(p.replace(/\.glb$/, '.gltf.json')))), b0 = j.buffers[0], txt = atob(b0.uri.slice(b0.uri.indexOf(',') + 1)), bin = new Uint8Array(txt.length); for (let i = 0; i < txt.length; i++) bin[i] = txt.charCodeAt(i); delete b0.uri;
    const parts = [bin], pad = n => (4 - n % 4) % 4; let n = bin.length + pad(bin.length); const pics = await Promise.all((j.images || []).map(i => this.bytes(dir + i.uri))); (j.images || []).forEach((i, k) => { const u = new Uint8Array(pics[k]); (j.bufferViews ??= []).push({ buffer: 0, byteOffset: n, byteLength: u.length }); delete i.uri; i.mimeType = 'image/webp'; i.bufferView = j.bufferViews.length - 1; parts.push(u); n += u.length + pad(u.length); }); b0.byteLength = n;
    const J = new TextEncoder().encode(JSON.stringify(j)), jl = J.length + pad(J.length), out = new Uint8Array(28 + jl + n), v = new DataView(out.buffer); v.setUint32(0, 0x46546C67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true); v.setUint32(12, jl, true); v.setUint32(16, 0x4E4F534A, true); out.fill(32, 20, 20 + jl); out.set(J, 20); v.setUint32(20 + jl, n, true); v.setUint32(24 + jl, 0x004E4942, true); let o = 28 + jl; for (const q of parts) { out.set(q, o); o += q.length + pad(q.length); } return out.buffer; }
  glb(p) { p = model(this.key(p)); return this.keep(p, async () => { const b = await (TEXT_MODELS ? this.gather(p) : this.bytes(p)), job = this.parse.then(() => this.gltf.parseAsync(b, this.url(p).replace(/[^/]*$/, ''))); this.parse = job.catch(() => {}); const g = await job, seen = new Set(); g.scene.traverse(o => { for (const m of o.material ? [o.material].flat() : []) for (const k in m) if (m[k]?.isTexture && !seen.has(m[k].source)) { seen.add(m[k].source); this.shrink(m[k], this.limit(p, k)); m[k].anisotropy = max(m[k].anisotropy, 4); } }); return g; }); }
  tex(p, o = {}) { p = this.key(p); return this.keep(p + JSON.stringify(o), async () => { const b = await this.bytes(p), type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[p.split('.').pop().toLowerCase()] || 'image/png', u = URL.createObjectURL(new Blob([b], { type })), img = new Image(); img.src = u; await img.decode(); URL.revokeObjectURL(u); const t = new THREE.Texture(img); t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.setScalar(o.repeat); } t.anisotropy = 4; t.needsUpdate = true; this.shrink(t, this.limit(p, '')); return t; }); }
  audio(p) { p = this.key(p); return this.keep(p, () => this.bytes(p)); }
  // memory rule: only what fills the screen keeps full size; roughness, metal and AO live with half of that
  limit(p, slot) { if (this.cap > 2048 || this.free4k) return this.cap; if (/(ripple|tramp|debris|soil|brk|hess|bag|ruined|burnt|marram|macro|boot)_?[a-z]*\.webp|_m\.webp/.test(p)) return min(this.cap, 512); const hero = this.hero.test(p), c = hero ? this.cap : min(this.cap, 1024); return /rough|metal|ao|emissive/i.test(slot) || /_(orm|arm|rough|ao|mask)\b|_(orm|arm)[._]/i.test(p) ? max(512, c / 2) : c; }
  shrink(t, cap = this.cap) { const i = t.image, w = i?.width || 0, h = i?.height || 0, k = cap / max(w, h); if (!w || k >= 1 || i.data) return; const c = document.createElement('canvas'); c.width = max(1, w * k | 0); c.height = max(1, h * k | 0); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height); i.close?.(); t.source.data = c; t.needsUpdate = true; }
}

// ---------- quality tiers. dpr: canvas pixels, scale: scene pixels against the canvas
export const TIERS = [
  { dpr: 1.5, samples: 0, shadow: 1024, ao: 6, vol: 10, blur: 6, mips: 4, texCap: 1024, floor: 0.6, men: 14, shadowEvery: 2 },
  { dpr: 1.75, samples: 4, shadow: 1536, ao: 9, vol: 16, blur: 9, mips: 5, texCap: 2048, floor: 0.55, men: 22, shadowEvery: 1 },
  { dpr: 2, samples: 4, shadow: 3072, ao: 16, vol: 32, blur: 16, mips: 6, texCap: 2048, floor: 0.75, men: 28, shadowEvery: 1 },
];
export function pickTier() { const mob = /iPhone|iPad|Android|Mobile/.test(navigator.userAgent), mem = navigator.deviceMemory || (mob ? 4 : 8); return mob ? (mem < 4 ? 0 : 1) : 1; /* tier 2 needs files that are not shipped */ }

export const GRADE = { exposure: 1, tone: 'agx', bloom: 0.16, bloomRadius: 0.7, threshold: 1, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], tint: [1, 1, 1], saturation: 1, contrast: 1, grain: 0.03, vignette: 0.8, sharpen: 0.35, ao: 1, aoRadius: 0.55, dens: 0.004, beam: [1, 0.85, 0.65], beamDir: 5, motion: 0.2, ca: 0.4, lut: null, lutMix: 1 };

// look B2: scanned, film-real materials under golden storm light. Laid over light's preset b
export const B2 = { exposure: 0.8, bloom: 0.2, threshold: 1.25, lift: [0, 0.004, 0.012], gamma: [1.03, 1.03, 1.04], gain: [1.03, 1, 0.96], saturation: 1.08, contrast: 1.18, grain: 0.028, vignette: 0.45, sharpen: 0.4, ao: 1, dens: 0.0022, beam: [1.5, 0.95, 0.5] };

const VS = 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}';
const HEAD = `varying vec2 u;uniform mat4 iP,iV,P,last;uniform vec2 px;uniform float asp,T;float ign(vec2 p){return fract(52.9829*fract(dot(p,vec2(.06711,.00584))));}
#define SAFE(c) ((c).r<6e4&&(c).g<6e4&&(c).b<6e4&&(c).r>=0.&&(c).g>=0.&&(c).b>=0.?min(c,vec3(64.)):vec3(0.))
`;
const quad = (uniforms, fragmentShader, defines = {}, blend) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader, defines, depthTest: false, depthWrite: false, toneMapped: false, ...(blend ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true } : {}) }));
const rt = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...o });

class Pipeline {
  constructor(eng) {
    this.eng = eng; const Q = eng.q; this.grade = { ...GRADE }; this.scale = 1; this.w = this.h = 4; this.fx = { focus: 5, blur: 0, rigNear: 0, cover: 1, hurt: 0, trip: 0, rush: 0 }; this.on = { ao: true, vol: true, motion: true }; this.n = 0;
    this.main = rt({ depthBuffer: true, samples: Q.samples }); this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); this.soft = rt({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.part = rt(); this.full = rt(); this.mips = Array.from({ length: Q.mips }, () => rt());
    const v = x => ({ value: x }), M4 = () => v(new THREE.Matrix4()); this.u = { iP: M4(), iV: M4(), P: M4(), last: M4(), px: v(new THREE.Vector2()), asp: v(1), T: v(0), tC: v(this.main.texture), tD: v(this.main.depthTexture), tS: v(this.soft.texture), tF: v(this.part.texture), tH: v(this.full.texture), tB: v(null), tQ: v(null), shM: v(null), shX: M4(), SL: v(new THREE.Vector3()), dens: v(0), beam: v(new THREE.Vector3()), beamDir: v(5), aoK: v(1), cover: v(1), aoR: v(0.5), focus: v(5), blur: v(0), rig: v(0), mot: v(0.3), rad: v(0.7), thr: v(1), step: v(new THREE.Vector2()), k: v(1), expo: v(1), bloomK: v(0.1), lift: v(new THREE.Vector3()), gam: v(new THREE.Vector3(1, 1, 1)), gain: v(new THREE.Vector3(1, 1, 1)), tint: v(new THREE.Vector3(1, 1, 1)), sat: v(1), con: v(1), grain: v(0), vig: v(0), shp: v(0), ca: v(0), hurt: v(0), trip: v(0), out: v(new THREE.Vector2()), lut: v(null), lutK: v(1) };
    this.dust = 'return .75+.5*sin(w.x*.8+T*.3)*sin(w.y*.9-T*.2)*sin(w.z*.7);'; this.build();
  }
  fogGLSL(code) { this.dust = code; this.build(); }
  build() {
    const Q = this.eng.q, u = this.u; for (const k of ['qSoft', 'qMix', 'qDown', 'qUp', 'qEnd']) this[k]?.material.dispose();
    this.qSoft = quad(u, `#include <packing>
${HEAD}uniform sampler2D tD,shM;uniform mat4 shX;uniform vec3 SL;uniform float dens,beamDir,aoR;
vec3 at(vec2 q){vec4 v=iP*vec4(vec3(q,textureLod(tD,q,0.).r)*2.-1.,1.);return v.xyz/v.w;}
float sunAt(vec3 w){vec3 q=(shX*vec4(w,1.)).xyz;if(q.x<0.||q.x>1.||q.y<0.||q.y>1.||q.z>1.)return 1.;return step(q.z-.0012,unpackRGBAToDepth(textureLod(shM,q.xy,0.)));}
float dust(vec3 w,float T){${this.dust}}
void main(){vec3 p=at(u);float dist=length(p),j=ign(gl_FragCoord.xy);vec3 n=normalize(cross(dFdx(p),dFdy(p)));float ao=0.;
if(dist>.3&&dist<60.){float r=clamp(aoR*P[1][1]/-p.z*.5,.004,.14);for(int i=0;i<AO;i++){float a=(float(i)+j)*2.4,q=(float(i)+.5)/float(AO);vec3 s=at(u+vec2(cos(a)/asp,sin(a))*r*q)-p;float l=length(s)+1e-4;ao+=max(dot(s/l,n)-.12,0.)*smoothstep(aoR*2.2,aoR*.4,l);}ao=ao/float(AO)*smoothstep(60.,35.,dist);}
float sum=0.;vec3 rd=normalize((iV*vec4(p,0.)).xyz);if(dens>0.&&dist>.3){vec3 o=iV[3].xyz;float st=min(dist,44.)/float(VOL);for(int i=0;i<VOL;i++){vec3 w=o+rd*(float(i)+j)*st;sum+=sunAt(w)*max(0.,dust(w,T))*st;}sum*=.22+1.25*pow(max(dot(rd,SL),0.),beamDir);}
gl_FragColor=vec4(sum*dens,clamp(1.-ao*2.6,0.,1.),min(dist,4000.),1.);}`, { AO: Q.ao, VOL: Q.vol });
    this.qMix = quad(u, `${HEAD}uniform sampler2D tC,tD,tS,tF;uniform vec3 beam;uniform float focus,blur,rig,mot,aoK,cover;
void main(){vec4 v4=iP*vec4(vec3(u,textureLod(tD,u,0.).r)*2.-1.,1.);vec3 p=v4.xyz/v4.w;float d=length(p),dc=min(d,4000.);vec2 sh=vec2(0.);float ws=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 s=textureLod(tS,u+vec2(x,y)*px*2.,0.).rgb;float w=1./(.02+abs(s.b-dc)/max(dc,.1));sh+=s.rg*w;ws+=w;}sh/=ws;
vec4 b=last*iV*vec4(p,1.);vec2 v=(u-(b.xy/b.w*.5+.5))*mot;float vl=length(v);v*=min(1.,.010/max(vl,1e-5));if(d<rig)v=vec2(0.);float coc=blur*clamp(abs(d-focus)/max(d,.2),0.,1.)*.02,j=ign(gl_FragCoord.xy);
int K=TAPS;if(coc<1e-5&&length(v/px)<.5){v=vec2(0.);K=1;}vec3 c=vec3(0.);float n=0.;for(int i=0;i<TAPS;i++){if(i>=K)break;float a=(float(i)+j)*2.4,q=sqrt((float(i)+.5)/float(TAPS));vec2 o=v*((float(i)+j)/float(TAPS)-.5)+vec2(cos(a)/asp,sin(a))*q*coc;vec3 s=textureLod(tC,u+o,0.).rgb;s=SAFE(s);float w=1./(1.+max(s.r,s.g)*.15);c+=s*w;n+=w;}c/=n;
float ao=mix(1.,sh.g,aoK);c*=mix(vec3(ao),vec3(1.)-(1.-ao)*vec3(.78,.86,.92),.5);c+=beam*sh.r;vec2 hp=px*2.,g=fract(u/hp-.5);vec2 b0=(floor(u/hp-.5)+.5)*hp;vec4 f=vec4(0.);float fw=0.;for(int y=0;y<2;y++)for(int x=0;x<2;x++){vec2 q=b0+vec2(x,y)*hp;float w=((x==0?1.-g.x:g.x)*(y==0?1.-g.y:g.y)+.02)/(.01+abs(textureLod(tS,q,0.).b-dc)/max(dc,.1));f+=textureLod(tF,q,0.)*w;fw+=w;}f/=fw;if(cover<1.){vec2 e=(u-vec2(.5,.47))/vec2(.62,.17);float cap=mix(cover,1.,smoothstep(.55,1.25,length(e)));f*=min(1.,cap/max(f.a,1e-4));}f.rgb=SAFE(f.rgb);c=c*(1.-clamp(f.a,0.,1.))+f.rgb;gl_FragColor=vec4(c,1.);}`, { TAPS: Q.blur });
    this.qDown = quad(u, `${HEAD}uniform sampler2D tB;uniform vec2 step;uniform float thr,k;vec3 g(vec2 o){vec3 c=textureLod(tB,u+o*step,0.).rgb;return SAFE(c);}
void main(){vec3 c=g(vec2(0.))*.25+(g(vec2(-1.,-1.))+g(vec2(1.,-1.))+g(vec2(-1.,1.))+g(vec2(1.,1.)))*.125+(g(vec2(-2.,0.))+g(vec2(2.,0.))+g(vec2(0.,2.))+g(vec2(0.,-2.)))*.0625;if(k>.5){c=min(c,vec3(24.));float l=max(c.r,max(c.g,c.b));float s=clamp(l-thr*.5,0.,thr);s=s*s/(2.*thr+1e-4);c*=max(s,l-thr)/max(l,1e-4);}gl_FragColor=vec4(c,1.);}`);
    this.qUp = quad(u, `${HEAD}uniform sampler2D tB;uniform vec2 step;uniform float k;void main(){vec3 c=vec3(0.);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)c+=textureLod(tB,u+vec2(x,y)*step,0.).rgb*(x==0?2.:1.)*(y==0?2.:1.);gl_FragColor=vec4(c/16.*k,1.);}`, {}, true);
    const tm = THREE.ShaderChunk.tonemapping_pars_fragment.replaceAll('toneMappingExposure', 'expo');
    this.qEnd = quad(u, `precision highp sampler3D;
${tm}
${HEAD}uniform sampler2D tH,tQ;uniform sampler3D lut;uniform vec3 lift,gam,gain,tint;uniform vec2 out_;uniform float bloomK,sat,con,grain,vig,shp,ca,hurt,trip,lutK;
vec3 t(vec2 q){vec3 c=textureLod(tH,q,0.).rgb;return c/(1.+max(c.r,max(c.g,c.b)));}
void main(){vec2 d=u-.5;if(trip>0.){float a=trip*trip*.9*sin(T*1.3)*(1.-length(d));d=mat2(cos(a),-sin(a),sin(a),cos(a))*d;d*=1.-.22*trip*sin(length(d)*9.-T*5.);d+=trip*.035*vec2(sin(d.y*17.+T*4.),cos(d.x*15.-T*3.));}vec2 q=clamp(1.-abs(1.-abs(d+.5)),.002,.998);
vec2 cv=d*dot(d,d)*ca*.02;vec3 c=t(q);c.r=mix(c.r,t(q-cv).r,step(1e-6,ca));c.b=mix(c.b,t(q+cv).b,step(1e-6,ca));
vec3 a=t(q+vec2(px.x,0.)),b=t(q-vec2(px.x,0.)),e=t(q+vec2(0.,px.y)),f=t(q-vec2(0.,px.y)),lo=min(c,min(min(a,b),min(e,f))),hi=max(c,max(max(a,b),max(e,f)));c=clamp(c+(c*4.-a-b-e-f)*shp*.5,lo*.94,min(hi*1.06,vec3(.995)));
c=c/max(1.-max(c.r,max(c.g,c.b)),.004);c+=textureLod(tQ,q,0.).rgb*bloomK;c*=tint;c*=1.-smoothstep(.12,.95,dot(d,d)*2.)*vig;
#ifdef ACES
c=ACESFilmicToneMapping(c);
#else
c=AgXToneMapping(c);
#endif
c=clamp(c,0.,1.);c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,_step(c));
c=pow(max(c*gain+lift*(1.-c),0.),1./gam);c=(c-.5)*con+.5;float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,sat);
#ifdef LUT
c=mix(c,texture(lut,clamp(c,0.,1.)*(1.-1./LUT)+.5/LUT).rgb,lutK);
#endif
c=mix(c,vec3(l*1.2,.02,0.),hurt*clamp(.15+dot(d,d)*1.6,0.,1.));float g=fract(sin(dot(gl_FragCoord.xy+fract(T)*61.,vec2(12.9898,78.233)))*43758.5)-.5;c+=g*grain*(1.-.6*l);c+=(ign(gl_FragCoord.xy)-.5)/255.;gl_FragColor=vec4(c,1.);}`.replace('_step(c)', 'step(vec3(.0031308),c)').replace('uniform vec2 out_;', '').replaceAll('step(1e-6,ca)', '(ca>0.?1.:0.)'), { ...(this.grade.tone === 'aces' ? { ACES: 1 } : {}), ...(this.grade.lut ? { LUT: this.grade.lut.image.width.toFixed(1) } : {}) });
  }
  set(g = {}) { const a = this.grade.tone, b = this.grade.lut; for (const k in g) if (k in GRADE && g[k] !== undefined) this.grade[k] = g[k]; if (a !== this.grade.tone || b !== this.grade.lut) this.build(); return this.grade; }
  size(W, H) { this.W = W; this.H = H; const w = max(4, floor(W * this.scale / 2) * 2), h = max(4, floor(H * this.scale / 2) * 2); if (w === this.w && h === this.h) return; this.w = w; this.h = h; this.main.setSize(w, h); this.full.setSize(w, h); this.soft.setSize(w >> 1, h >> 1); this.part.setSize(w >> 1, h >> 1); this.mips.forEach((m, i) => m.setSize(max(2, w >> (i + 1)), max(2, h >> (i + 1)))); this.u.px.value.set(1 / w, 1 / h); this.u.asp.value = w / h; this.eng.ctx.depth.size.set(w >> 1, h >> 1); this.eng.ctx.color.size.set(w, h); }
  render(dt) {
    const { eng, u, grade: g, fx } = this, r = eng.renderer, { scene, camera, sun, q } = eng, s = this.u; this.n++; r.info.reset(); u.T.value = (u.T.value + dt) % 1000;
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld(); r.shadowMap.autoUpdate = false; if (this.n % q.shadowEvery === 0 || this.n < 4) r.shadowMap.needsUpdate = true;
    camera.layers.set(0); r.setRenderTarget(this.main); r.render(scene, camera); s.shM.value = sun.shadow.map?.texture ?? null; s.shX.value.copy(sun.shadow.matrix); s.SL.value.copy(sun.position).sub(sun.target.position).normalize();
    s.P.value.copy(camera.projectionMatrix); s.iP.value.copy(camera.projectionMatrixInverse); s.iV.value.copy(camera.matrixWorld); if (!this.warm) { s.last.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.warm = 1; }
    s.dens.value = this.on.vol && s.shM.value ? g.dens : 0; s.beam.value.fromArray(g.beam); s.beamDir.value = g.beamDir; s.aoK.value = this.on.ao ? g.ao : 0; s.aoR.value = g.aoRadius; s.cover.value = fx.cover ?? 1; s.focus.value = fx.focus; s.blur.value = fx.blur; s.rig.value = max(0.3, fx.rigNear); s.mot.value = this.on.motion ? g.motion : 0;
    r.setRenderTarget(this.soft); this.qSoft.render(r); eng.ctx.depth.value = eng.ctx.depth.tex = this.soft.texture;
    { const bg = scene.background, env = scene.matrixWorldAutoUpdate, c = r.getClearAlpha(); scene.background = null; scene.matrixWorldAutoUpdate = false; camera.layers.set(1); r.getClearColor(this.cc ??= new THREE.Color()); r.setClearColor(0, 0); r.setRenderTarget(this.part); r.clear(true, false, false); r.render(scene, camera); r.setClearColor(this.cc, c); scene.background = bg; scene.matrixWorldAutoUpdate = env; camera.layers.enableAll(); }
    r.setRenderTarget(this.full); this.qMix.render(r); s.last.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.out) { const c = eng.ctx.color; c.value = c.tex = this.full.texture; c.viewProj.copy(s.last.value); r.setRenderTarget(null); this.out(this.full, u.T.value); return; } // another finisher takes over from the HDR picture
    let src = this.full; s.thr.value = g.threshold; const auto = r.autoClear; this.mips.forEach((m, i) => { s.tB.value = src.texture; s.step.value.set(1 / src.width, 1 / src.height); s.k.value = i ? 0 : 1; r.setRenderTarget(m); this.qDown.render(r); src = m; });
    r.autoClear = false; s.k.value = g.bloomRadius; for (let i = this.mips.length - 1; i > 0; i--) { const a = this.mips[i]; s.tB.value = a.texture; s.step.value.set(1 / a.width, 1 / a.height); r.setRenderTarget(this.mips[i - 1]); this.qUp.render(r); } r.autoClear = auto;
    s.tQ.value = this.mips[0].texture; s.tB.value = null; s.expo.value = g.exposure * eng.exposure; s.bloomK.value = g.bloom; s.lift.value.fromArray(g.lift); s.gam.value.fromArray(g.gamma); s.gain.value.fromArray(g.gain); s.tint.value.fromArray(g.tint); s.sat.value = g.saturation; s.con.value = g.contrast; s.grain.value = g.grain; s.vig.value = g.vignette; s.shp.value = g.sharpen; s.ca.value = g.ca + fx.rush; s.hurt.value = fx.hurt; s.trip.value = fx.trip; s.lut.value = g.lut; s.lutK.value = g.lutMix;
    r.setRenderTarget(null); this.qEnd.render(r); const c = eng.ctx.color; c.value = c.tex = this.full.texture; c.viewProj.copy(s.last.value);
  }
}

// free a tree for good. spare: Set of geometries, materials and texture sources that must live on
const texturesOf = m => { const o = []; for (const k in m) if (m[k]?.isTexture) o.push(m[k]); for (const k in m.uniforms || {}) { const v = m.uniforms[k]?.value; for (const t of Array.isArray(v) ? v : [v]) if (t?.isTexture) o.push(t); } return o; };
const survey = (root, set = new Set()) => { root?.traverse?.(o => { if (o.geometry) set.add(o.geometry); for (const m of [o.material, o.customDepthMaterial, o.customDistanceMaterial].flat()) if (m) { set.add(m); for (const t of texturesOf(m)) set.add(t.source); } }); return set; };
export function disposeTree(root, spare = new Set()) {
  const seen = new Set(), tex = t => { if (seen.has(t) || spare.has(t.source) || t.isRenderTargetTexture) return; seen.add(t); t.dispose(); const d = t.source.data; if (d?.close) d.close(); else if (d instanceof HTMLCanvasElement) d.width = d.height = 0; };
  root.traverse?.(o => { if (o.geometry && !spare.has(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh || o.isBatchedMesh || o.isReflector) o.dispose?.(); o.skeleton?.dispose(); if (o.isLight && o.shadow?.map) { o.shadow.map.dispose(); o.shadow.map = null; } for (const m of [o.material, o.customDepthMaterial, o.customDistanceMaterial].flat()) if (m && !seen.has(m) && !spare.has(m)) { seen.add(m); texturesOf(m).forEach(tex); m.dispose(); } });
}

export function createEngine({ canvas, renderer: given = null, tier = pickTier(), base = '/', look = 'a', keep = false } = {}) {
  const q = { ...TIERS[tier] }, renderer = given || new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: keep });
  // with a renderer given from outside: attach() before the first draw, detach() puts its settings back
  let was = null; const attach = () => { was ??= { tm: renderer.toneMapping, ex: renderer.toneMappingExposure, au: renderer.shadowMap.autoUpdate, ar: renderer.info.autoReset, pr: renderer.getPixelRatio() }; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.info.autoReset = false; }, detach = () => { if (!was) return; renderer.toneMapping = was.tm; renderer.toneMappingExposure = was.ex; renderer.shadowMap.autoUpdate = was.au; renderer.info.autoReset = was.ar; renderer.setPixelRatio(was.pr); renderer.setRenderTarget(null); was = null; eng.noteOff?.(); }; if (!given) attach(); if (!keep && !given) renderer.debug.checkShaderErrors = false;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.05, 900), sun = new THREE.DirectionalLight(0xffffff, 3), flash = new THREE.PointLight(0xffb060, 0, 60, 1.6), world = makeWorld(); scene.add(camera, sun, sun.target, flash); flash.layers.enableAll(); sun.layers.enableAll();
  sun.castShadow = true; sun.shadow.mapSize.setScalar(q.shadow); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.035; Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 140 });
  const loader = new Loader({ base, cap: q.texCap, lanes: tier ? 4 : 2 }), eng = { attach, detach, renderer, scene, camera, sun, flash, world, loader, q, tier, exposure: 1 };
  loader.free4k = tier > 1;
  const buf = () => ({ tex: null, value: null, size: new THREE.Vector2(4, 4), near: 0.05, far: 900, viewProj: new THREE.Matrix4() });
  eng.ctx = { THREE, glb: p => loader.glb(p), tex: (p, o) => loader.tex(p, o), audio: p => loader.audio(p), scene, camera, renderer, sun, flash, height: world.sand, shoreX: world.shoreX, craters: world.craters, base, tier, look, depth: buf(), color: buf(), FX_LAYER: 1, mods: {}, fx: {} };
  const pipe = eng.pipe = new Pipeline(eng), sunDir = new THREE.Vector3(), c = new THREE.Vector3();
  eng.resize = (w = innerWidth || 402, h = innerHeight || 874) => { const d = min(devicePixelRatio || 1, q.dpr); renderer.setPixelRatio(d); renderer.setSize(w, h, false); pipe.size(floor(w * d), floor(h * d)); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  // shadow box around a point, moved in whole texels so edges do not crawl
  eng.fitShadow = (p, span = 26) => { sunDir.copy(sun.position).sub(sun.target.position).normalize(); const k = sun.shadow.camera; if (k.right !== span) { k.left = k.bottom = -span; k.right = k.top = span; k.updateProjectionMatrix(); } const s = span * 2 / q.shadow * 8; sun.target.position.set(floor(p.x / s) * s, floor(p.y / s) * s, floor(p.z / s) * s); sun.position.copy(sun.target.position).addScaledVector(sunDir, 70); };
  // draw everything once, small and unculled, so no shader or texture is built during play
  eng.warm = async () => { renderer.setRenderTarget(pipe.main); await Promise.race([renderer.compileAsync(scene, camera).catch(() => {}), new Promise(r => setTimeout(r, 15000))]); const back = []; scene.traverse(o => { back.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; for (const m of o.material ? [o.material].flat() : []) for (const k in m) if (m[k]?.isTexture && m[k].image && !m[k].isRenderTargetTexture) try { renderer.initTexture(m[k]); } catch {} }); const s = pipe.scale; pipe.scale = 0.1; pipe.size(pipe.W, pipe.H); pipe.render(0); pipe.scale = s; pipe.size(pipe.W, pipe.H); for (const [o, v, f] of back) { o.visible = v; o.frustumCulled = f; } renderer.setRenderTarget(null); pipe.warm = 0; };
  // dynamic resolution: call with the real frame time. Goes down when a second runs under ~36 fps, up only with clear room, and leaves a 30 fps system cap alone
  const A = eng.dyn = { sum: 0, n: 0, prev: 0, flat: 0, good: 0, wait: 0, capped: false, ms: 0, skip: 30 };
  eng.adapt = raw => { if (raw > 0.15 || A.capped) return; if (A.skip-- > 0) return; A.sum += raw; if (++A.n < 40) return; const ms = A.ms = A.sum / A.n * 1000; A.sum = A.n = 0; const set = v => { pipe.scale = clamp(v, q.floor, 1); pipe.size(pipe.W, pipe.H); A.skip = 4; };
    if (ms > 28) { A.good = 0; A.wait = 12; A.flat = A.prev && ms > A.prev * 0.96 ? A.flat + 1 : 0; A.prev = ms; if (A.flat >= 3 && ms < 35) { A.capped = true; pipe.on.vol = pipe.on.motion = true; return set(1); } if (pipe.scale > q.floor + 0.01) set(pipe.scale * (ms > 45 ? 0.8 : 0.9)); else if (pipe.on.motion) pipe.on.motion = false; else if (pipe.on.vol) pipe.on.vol = false; else q.shadowEvery = 2; }
    else { A.prev = A.flat = 0; if (A.wait > 0) A.wait--; else if (ms < 19 && ++A.good > 2 && pipe.scale < 1) { A.good = 0; A.wait = 4; set(pipe.scale + 0.05); } } };
  eng.mem = () => { const seen = new Set(); let b = 0; const add = t => { if (!t?.isTexture || seen.has(t.source)) return; seen.add(t.source); const i = t.image; if (i?.width) b += i.width * i.height * 4 * (t.generateMipmaps ? 1.33 : 1); }; scene.traverse(o => { for (const m of o.material ? [o.material].flat() : []) { for (const k in m) add(m[k]); for (const k in m.uniforms || {}) add(m.uniforms[k].value); } }); return Math.round(b / 1048576); };
  // Graphics objects made while a stage lives are noted; what modules or three forgot (PMREM targets) is deleted after eng.free(). Off when the page keeps its own list (it has then replaced gl.createTexture)
  const gl = renderer.getContext(), KIND = ['Texture', 'Renderbuffer', 'Framebuffer']; let made = null, old = []; const note = () => { if (made || !given || Object.hasOwn(gl, 'createTexture')) return; made = {}; for (const k of KIND) { const set = made[k] = new Set(), f = gl['create' + k]; gl['create' + k] = function () { const o = f.call(gl); set.add(o); return o; }; } }, noteOff = () => { if (!made) return; for (const k of KIND) delete gl['create' + k]; old.push(made); made = null; };
  const sweep = () => { if (!old.length) return; for (const m of old.splice(0)) for (const k of KIND) for (const o of m[k]) if (gl['is' + k](o)) gl['delete' + k](o); renderer.resetState(); };
  // ---------- stages
  const stages = {}; let live = null, own = [], line = Promise.resolve(); eng.ctx.own = x => (own.push(x), x); eng.stage = (n, d) => { stages[n] = d; }; eng.prefetch = n => Promise.allSettled((stages[n]?.files || []).map(f => loader.prefetch(f)));
  eng.free = async (keep = []) => { if (!live) return; const { api, added, name } = live; live = null; eng.current = null; try { api?.dispose?.(); } catch (e) { console.warn('dispose ' + name, e); }
    const spare = new Set(), kept = [...loader.files].filter(([k]) => keep.some(f => bare(loader.key(k)).startsWith(bare(loader.key(f))))); for (const [, v] of kept) { const g = await v.catch(() => null); if (g?.scene) survey(g.scene, spare); else if (g?.isTexture) spare.add(g.source); } for (const c of [...scene.children, ...camera.children]) if (!added.includes(c)) survey(c, spare);
    for (const o of added) { disposeTree(o, spare); o.removeFromParent(); } for (const x of own.splice(0)) try { x.dispose?.(); } catch {} for (const v of loader.release(keep)) { const g = await v.catch(() => null); if (g?.scene) disposeTree(g.scene, spare); else if (g?.isTexture && !spare.has(g.source)) { g.dispose(); g.source.data?.close?.(); } }
    if (scene.environment && !spare.has(scene.environment.source)) scene.environment.dispose(); if (scene.background?.isTexture) scene.background.dispose(); scene.environment = scene.background = scene.fog = null; pipe.out = null; pipe.set({ ...GRADE }); Object.assign(pipe.fx, { focus: 5, blur: 0, rigNear: 0, cover: 1, hurt: 0, trip: 0, rush: 0 }); eng.exposure = 1; flash.intensity = 0; world.reset(); eng.ctx.mods = {}; eng.ctx.height = world.sand; eng.ctx.shoreX = world.shoreX; renderer.renderLists.dispose(); if (!made) sweep(); gl.flush(); };
  eng.go = (name, o = {}) => line = line.catch(() => {}).then(async () => { const d = stages[name]; if (!d) throw Error('no stage ' + name); await o.cover?.(); await eng.free(d.files); eng.busy = true; note(); const off = o.progress && (loader.on(o.progress), () => loader.subs.splice(loader.subs.indexOf(o.progress), 1)); loader.got.clear(); loader.sizes = {}; loader.expect(d.sizes || {});
    try { await Promise.allSettled((d.files || []).map(f => loader.prefetch(f))); const was = new Set([...scene.children, ...camera.children]); live = { name, added: [], api: null }; const mark = () => { live.added = [...scene.children, ...camera.children].filter(c => !was.has(c)); }; try { live.api = await d.build(eng.ctx); } finally { mark(); } scene.traverse(c => { if (c.isLight) c.layers.enableAll(); }); await eng.warm(); mark(); eng.current = name; } finally { eng.busy = false; off?.(); } A.skip = 30; A.sum = A.n = 0; pipe.warm = 0; await o.uncover?.(); if (o.next) eng.prefetch(o.next); return live.api; });
  eng.noteOff = noteOff;
  eng.update = (dt, s) => live?.api?.update?.(dt, s);
  // free the pipeline's own targets too (they come back by themselves at the next render)
  eng.sleep = () => { for (const t of [pipe.main, pipe.soft, pipe.part, pipe.full, ...pipe.mips]) t.dispose(); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } };
  eng.render = dt => pipe.render(dt); eng.dispose = () => renderer.dispose();
  if (!given) canvas?.addEventListener('webglcontextlost', e => e.preventDefault()); if (!given) canvas?.addEventListener('webglcontextrestored', () => location.reload());
  return eng;
}
