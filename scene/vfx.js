/* Visual effects. Owner: vfx. Sheets in assets/vfx are our own 3D fluid simulations (src/vfx).
4 draw calls in all: smoke/fire/dust/water sprites (one sorted, premultiplied batch), streaks + glows + flashes + refraction, debris, brass.
boom(x,y,z,size=1,{wet,air})    ground burst (sand column + fireball + smoke + dust ring + sparks + embers + clods), water column, or air burst
puff(x,y,z,o)                   same options as puff() in base.html: vx vy vz life a b al g dr spin add c
smoke(x,y,z,o)                  black smoke puff, same options, rate limited so callers may call it every frame
muzzle(pos,dir,k=1)             flash: side jet + front star + glow + sparks + gas. k 0.4 for rifles
tracer(from,dir,{speed,len,color})   flies until it meets the sand or the water, or 320 m
impact(x,y,z,'sand'|'water'|'metal'|'concrete'|'flesh', normal?)   'flesh' is cloth dust, no gore
shell(pos,vel)                  brass case that bounces on the sand
fire(x,y,z,{size=1,smoke=true,life=Infinity}) -> { pos:Vector3, k (0..1), stop() }    flames, embers, heat haze, own smoke column
plume(x,y,z,{size=10,life=Infinity,dark=1}) -> { pos, k, stop() }     tall looping column of black smoke, one sprite
haze(x,y,z,size,life)           hot air shimmer only
reset()                         clears everything
stats { sprites, streaks }      live counts
Light: the sprites carry light from 4 sides + front, and use ctx.sun (color, intensity, direction) and scene.fog.color (sky fill, `ambient` scales it). */
import * as THREE from 'three';
const { sin, cos, PI, min, max, pow, sqrt, hypot, floor, abs } = Math, R = Math.random, R2 = () => R() * 2 - 1, clamp = (v, a, b) => min(b, max(a, v)), ss = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
// limits: sprites, floats per sprite, streaks, floats per streak, clods, cases
const NS = 420, SF = 36, NT = 640, TF = 16, ND = 90, NB = 56, GRAV = 9.8;

const COMMON = `uniform sampler2D tDepth;uniform float uDepth;varying float vDist;
float sceneDist(){return uDepth>.5?texelFetch(tDepth,ivec2(gl_FragCoord.xy),0).b:1e5;}
`;
const SV = `attribute vec4 s0,s1,s2,s3,s4,s5,s6,s7,s8;uniform vec3 uSun;uniform vec4 uBl[2];varying vec3 vIn;varying vec2 vDom;varying vec4 vRA,vRB,vCell,vCol;varying vec4 vK;varying vec3 vL;varying vec4 vE;varying float vDist;
#include <common>
#include <fog_pars_vertex>
void main(){vec2 q=position.xy;vec2 d=s2.xy+s2.zw*q;float sc=s1.x,fl=s1.y;vec3 toC=normalize(cameraPosition-s0.xyz),X,Y;
vec3 cr=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),cu=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
if(s8.w<.5){Y=normalize(mix(vec3(0.,1.,0.),cu,.25*abs(toC.y)));X=normalize(cross(Y,toC));}else{float c=cos(s0.w),s=sin(s0.w);X=cr*c+cu*s;Y=cu*c-cr*s;}
X*=fl;vec3 w=s0.xyz+X*d.x*sc+Y*d.y*sc+vec3(s8.x,0.,s8.z)*d.y*d.y*sc;vIn=vec3(0.);for(int i=0;i<2;i++){vec3 r=w-uBl[i].xyz;vIn+=vec3(1.,.42,.12)*abs(uBl[i].w)/(1.+dot(r,r)*.15);}vL=vec3(dot(uSun,X),dot(uSun,Y),dot(uSun,toC));
vDom=d;vRA=s3;vRB=s4;vCell=s5;vCol=vec4(s6.rgb,s1.z);vK=vec4(s6.w,s1.w,s7.z,s7.w);vE=vec4(s7.xy,1.-s8.w,s8.y);
vec4 mvPosition=viewMatrix*vec4(w,1.);vDist=length(mvPosition.xyz);gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`;
const SFR = `precision highp float;uniform sampler2D tA,tB,tM;uniform vec3 uSunC,uAmb,uGround;uniform float uFire;varying vec3 vIn;varying vec2 vDom;varying vec4 vRA,vRB,vCell,vCol,vK,vE;varying vec3 vL;
#include <common>
#include <fog_pars_fragment>
${COMMON}
// one frame: rgb of A and B come back multiplied by alpha
void frame(vec2 p,vec4 r,vec2 cell,out vec4 a,out vec2 b){vec2 u=(p-r.xy)/r.zw,c=clamp(u,.006,.994);vec2 e=step(abs(u-.5),vec2(.5));vec2 t=cell+vec2(c.x,1.-c.y)*vE.xy;a=texture2D(tA,t);a.a*=e.x*e.y;b=texture2D(tB,t).rg*a.a;a.rgb*=a.a;}
void main(){float t=vK.x;vec2 u=clamp((vDom-vRA.xy)/vRA.zw,.02,.98);vec2 m=texture2D(tM,vCell.xy+vec2(u.x,1.-u.y)*vE.xy).rg*2.-1.;m=sign(m)*m*m*.16;m*=step(.012,abs(m)*40.);
vec4 a,a2;vec2 b,b2;frame(vDom-m*t,vRA,vCell.xy,a,b);frame(vDom+m*(1.-t),vRB,vCell.zw,a2,b2);a=mix(a,a2,t);b=mix(b,b2,t);float al=a.a;if(al<.004)discard;a.rgb/=al;b/=al;
al=clamp((al-vK.w)/(1.-vK.w),0.,1.);if(vE.z>.5)al*=smoothstep(0.,.075,vDom.y-.03*a.g);
float sd=sceneDist();al*=clamp((sd-vDist)/vK.z,0.,1.)*smoothstep(.25,1.6,vDist);{float hot=smoothstep(.25,.7,a.b*1.25*vK.y),cap=mix(vE.w,1.,hot);float q=al*vCol.a;al=q*pow(1.+pow(q/cap,6.),-1./6.);}if(al<.003)discard; // soft limit, see k.cap in update()
vec3 L=vL,w=L*L;float back=pow(1.-min(al,.97),1.4)*1.5+.10*a.g;
float lit=w.x*(L.x>0.?a.r:b.r)+w.y*(L.y>0.?a.g:.12*a.g)+w.z*(L.z>0.?b.g:back);
vec3 alb=vCol.rgb,ms=mix(vec3(1.),alb,.35); // light that bounced inside takes the smoke color
vec3 c=alb*(uSunC*lit*.40+uAmb*(.28+.72*a.g)*mix(ms,vec3(1.),a.g)+uGround*(1.-a.g)*.5+vIn*(1.15-.8*a.g));
// fire: the deep folds stay yellow, the lobes that face the open air cool to orange, then to soot
float h=a.b*1.25*vK.y;h*=mix(1.42,.86,smoothstep(.15,.8,.6*a.g+.4*b.g));h*=smoothstep(.04,.44,h);
vec3 em=vec3(h*h,h*h*h*.54,pow(h,5.)*.05)*1.25;c*=1.-.9*smoothstep(.08,.5,h);
c+=em*uFire;c=clamp(c,vec3(0.),vec3(80.));
gl_FragColor=vec4(c,1.);
#include <fog_fragment>
gl_FragColor=vec4(gl_FragColor.rgb*al,al);}`;
const TV = `attribute vec4 a0,a1,a2,a3;varying vec2 q;varying vec4 vC,vP;varying float vDist,vT;varying vec4 vLast;uniform mat4 uLast;
#include <common>
#include <fog_pars_vertex>
void main(){q=position.xy;vT=a3.x;vC=a2;vP=a3;vec3 w;vec3 cr=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),cu=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);vec2 e=q*2.-1.;
if(vT<.5||(vT>2.5&&vT<3.5)){w=mix(a0.xyz,a1.xyz,q.x);vec3 tc=cameraPosition-w;float d=length(tc),wd=a0.w;if(vT<.5){float m=max(wd,d*.0011);vC*=wd/m;wd=m;}vec3 ax=a1.xyz-a0.xyz,sd=cross(ax,tc);float l=length(sd);sd=l>1e-5?sd/l:cr;w+=sd*e.y*wd*(vT<.5?1.:a3.z);}
else if(vT>3.5&&vT<4.5)w=a0.xyz+vec3(e.x,0.,e.y)*a0.w;
else{float c=cos(a1.x),s=sin(a1.x);w=a0.xyz+((cr*c+cu*s)*e.x+(cu*c-cr*s)*e.y*(vT>4.5&&vT<5.5?a1.y:1.))*a0.w;}
vec4 mvPosition=viewMatrix*vec4(w,1.);vDist=length(mvPosition.xyz);gl_Position=projectionMatrix*mvPosition;vLast=uLast*vec4(w,1.);
#include <fog_vertex>
}`;
const TFR = `precision highp float;uniform sampler2D tF,tCol;uniform float uCol,uT;uniform vec3 uSunC,uAmb;varying vec2 q;varying vec4 vC,vP,vLast;varying float vT;
#include <common>
#include <fog_pars_fragment>
${COMMON}
void main(){vec2 e=q*2.-1.;float r=length(e),sd=sceneDist(),soft=clamp((sd-vDist)/max(vP.w,.02),0.,1.);if(soft<=0.)discard;vec3 c=vec3(0.);float a=0.;
if(vT<.5){float y=max(0.,1.-e.y*e.y);float k=y*y*smoothstep(0.,.75,q.x)*smoothstep(1.,.93,q.x);if(vC.a>0.){a=k*vC.a;c=vC.rgb*(uSunC*.3+uAmb)*a;}else c=(vC.rgb+vC.rgb.r*vec3(.25,.3,.35)*pow(y,6.))*k;}
else if(vT<1.5||(vT>3.5&&vT<4.5)){float k=max(0.,1.-r);k*=k;c=vC.rgb*(k*.45+k*k*k*k*2.2);}
else if(vT<3.5){vec2 t=vec2(floor(mod(vP.y,4.)),vT<2.5?1.:0.);vec2 g=clamp(q,.01,.99);float m=texture2D(tF,(t+vec2(g.x,g.y))*vec2(.25,.5)).r;c=vC.rgb*(vec3(1.,.42,.12)*m*m+vec3(1.,.8,.5)*m*m*m*m*2.5);}
else{if(uCol<.5)discard;vec2 u=vLast.xy/vLast.w*.5+.5,o;if(vT<5.5){float k=smoothstep(1.,.3,abs(e.x))*smoothstep(1.,.2,abs(e.y));float t=uT;vec2 p=e*vec2(5.,4.)+vP.yy;o=vec2(sin(p.y*2.1-t*9.+sin(p.x*1.7+t*3.))+.6*sin(p.y*5.3-t*15.+p.x*2.),.5*cos(p.y*3.1-t*11.+p.x*1.3))*k*vC.a*.004;a=k;}
else{float k=smoothstep(.45,.8,r)*smoothstep(1.,.8,r);o=e/max(r,.01)*k*vC.a*-.03;a=k;}
// only the difference is added, so nothing opaque or stale is ever painted. Gain under .5: the picture feeds back into itself
if(vLast.w<.1||any(greaterThan(abs(u-.5),vec2(.5))))discard;vec3 s0=min(texture2D(tCol,u).rgb,vec3(4.)),s1=min(texture2D(tCol,clamp(u+o*min(1.,14./vDist),.002,.998)).rgb,vec3(4.));c=clamp((s1-s0)*.4,-.16*s0,.16*s0+.01)*a*soft;gl_FragColor=vec4(c,0.);return;}
c*=soft*smoothstep(.02,.3,vDist);a*=soft;gl_FragColor=vec4(c/max(a,1e-3),1.);
if(a>0.){
#include <fog_fragment>
gl_FragColor=vec4(gl_FragColor.rgb*a,a);}else{
#ifdef USE_FOG
gl_FragColor=vec4(c*exp(-vDist*.004),0.);
#else
gl_FragColor=vec4(c,0.);
#endif
}}`;

function brassGeo() { // bottlenecked case with rim, groove, shoulder and dark mouth; axis x, 63 mm
  const p = [[0, 0], [0, 4.9], [.4, 6], [1.3, 6], [1.7, 5.2], [2.6, 5.2], [3.4, 5.95], [48, 5.7], [53, 4.3], [62.6, 4.25], [63, 4], [62.4, 3.7], [54, 3.7]].map(([y, r]) => new THREE.Vector2(r / 1000, y / 1000 - .0315)), g = new THREE.LatheGeometry(p, 14), n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const j = i % p.length, k = j >= 11 ? .08 : j === 0 || j === 4 || j === 5 ? .55 : 1, ny = g.attributes.position.getY(i); c[i * 3] = k * (ny > .012 ? .92 : 1); c[i * 3 + 1] = k * (ny > .012 ? .86 : 1); c[i * 3 + 2] = k * (ny > .012 ? .88 : 1); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g.rotateZ(-PI / 2);
}
function clodGeo() { const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = .7 + .22 * sin(v.x * 3.1 + 1) * cos(v.y * 2.7) + .16 * sin(v.z * 5.3 + v.x * 4) + .1 * sin(v.y * 9 + v.z * 7), f = max(abs(v.x), abs(v.z) * .8); v.multiplyScalar(n * (f > .72 ? .8 / f * .95 : 1)); v.y *= .72; p.setXYZ(i, v.x, v.y, v.z); } g.computeVertexNormals(); return g; }

export async function create(ctx, opts = {}) {
  const base = (ctx.base ?? '/') + 'assets/vfx/', low = ctx.tier === 0, TL = new THREE.TextureLoader(), load = async (f, mip) => { const t = await TL.loadAsync(base + f); t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = mip; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.needsUpdate = true; return t; };
  const [tA, tB, tM, tF, sheets] = await Promise.all([load(low ? 'a_half.webp' : ctx.tier === 2 ? 'a.webp' : 'a_mid.webp', true), load(ctx.tier === 2 ? 'b.webp' : 'b_half.webp', true), load('m.webp', false), load('muzzle.webp', true), fetch(base + 'sheets.json').then(r => r.json())]);
  for (const k in sheets) { const s = sheets[k]; s.ay = k === 'puff' ? 0.45 : 0; s.big = s.rects.map(r => max(r[2], r[3])); }
  const group = new THREE.Group(), layer = ctx.FX_LAYER ?? (ctx.depth ? 1 : 0), H = (x, z) => ctx.height ? ctx.height(x, z) : 0, wind = new THREE.Vector3(1.3, 0, 0.5);
  const depth = ctx.depth && 'value' in ctx.depth ? ctx.depth : { value: null }, color = ctx.color && 'value' in ctx.color ? ctx.color : { value: null };
  const U = { tDepth: depth, uDepth: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunC: { value: new THREE.Color() }, uAmb: { value: new THREE.Color(.3, .33, .38) }, uGround: { value: new THREE.Color() }, uBl: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uT: { value: 0 }, uFire: { value: 7 } };
  const mat = (u, vs, fs) => new THREE.ShaderMaterial({ uniforms: { ...U, ...u, ...(THREE.UniformsLib.fog.lgt ? { lgt: THREE.UniformsLib.fog.lgt } : {}), fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 1000 }, fogDensity: { value: 0 } }, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, fog: true, toneMapped: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide });
  const batch = (n, stride, names, m, order) => { const g = new THREE.InstancedBufferGeometry(), arr = new Float32Array(n * stride), ib = new THREE.InstancedInterleavedBuffer(arr, stride).setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); names.forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, 4, i * 4))); g.instanceCount = 0; const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; o.layers.set(layer); o.castShadow = o.receiveShadow = false; o.raycast = () => {}; group.add(o); return { g, arr, ib, stride, o, put(count) { g.instanceCount = count; o.visible = count > 0; ib.clearUpdateRanges(); if (count) { ib.addUpdateRange(0, count * stride); ib.needsUpdate = true; } } }; };
  const SB = batch(NS, SF, ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'], mat({ tA: { value: tA }, tB: { value: tB }, tM: { value: tM } }, SV, SFR), 20);
  const TB = batch(NT, TF, ['a0', 'a1', 'a2', 'a3'], mat({ tF: { value: tF }, tCol: color, uCol: { value: 0 }, uLast: { value: new THREE.Matrix4() } }, TV, TFR), 21), tu = TB.o.material.uniforms;

  // ---------- sprites
  const sp = Array.from({ length: NS }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), c: new THREE.Color(), d: 0 })), order = sp.slice(); let sAt = 0;
  // sh sheet, sc meters per domain unit (or a -> b: measured size in meters), dur, f0/f1 part of the sheet played
  let grp = 0, grpN = 0; // sprites of one blast share a group: they do not compete with each other for cover
  function sprite(sh, x, y, z, o) {
    let k; for (let i = 0; i < NS; i++) { k = sp[sAt = (sAt + 1) % NS]; if (!k.on) break; }
    k.on = true; k.cap = -1; k.grp = grp; k.sh = sheets[sh]; k.p.set(x, y, z); k.v.set(o.vx || 0, o.vy || 0, o.vz || 0); k.t = -(o.delay || 0); k.life = o.life || k.sh.dur; k.sc = o.sc || 1; k.grow = o.grow || 0; k.a = o.a || 0; k.b = o.b || 0; k.al = o.al ?? 1; k.heat = o.heat || 0; k.cool = o.cool || 0; k.g = o.g || 0; k.dr = o.dr || 0; k.w = o.wind ?? 0; k.f0 = o.f0 || 0; k.f1 = o.f1 ?? 1; k.r = o.r ?? (sh === 'puff' ? R() * 6.28 : 0); k.rv = o.rv || 0; k.flip = o.flip || (R() < .5 ? -1 : 1); k.sph = o.sph ?? (sh === 'puff' ? 1 : 0); k.soft = o.soft || 0; k.bias = o.bias || 0; k.fin = o.fin ?? 0.03; k.fout = o.fout ?? 0.35; k.er = o.er ?? 0.25; k.shear = o.shear || 0; k.own = o.own || null; k.ph = o.ph || 0; k.c.setRGB(...(o.c || SAND)); return k;
  }
  // ---------- streaks, glows, flashes, refraction
  const st = Array.from({ length: NT }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Vector3(), c: [0, 0, 0] })); let tAt = 0;
  function streak(type, x, y, z, o) {
    let k; for (let i = 0; i < NT; i++) { k = st[tAt = (tAt + 1) % NT]; if (!k.on) break; }
    k.on = true; k.type = type; k.p.set(x, y, z); k.v.set(o.vx || 0, o.vy || 0, o.vz || 0); k.q.set(o.qx || 0, o.qy || 0, o.qz || 0); k.t = -(o.delay || 0); k.life = o.life || .1; k.w = o.w || .02; k.w1 = o.w1 ?? k.w; k.len = o.len ?? .02; k.g = o.g || 0; k.dr = o.dr || 0; k.al = o.al || 0; k.tile = o.tile || 0; k.soft = o.soft || .1; k.r = o.r || 0; k.asp = o.asp || 1; k.bounce = o.bounce || 0; k.max = o.max || 0; k.trav = 0; k.flick = o.flick || 0; k.pw = o.pw || 1; k.wob = o.wob || 0; k.own = o.own || null; const c = o.c || HOT; k.c[0] = c[0]; k.c[1] = c[1]; k.c[2] = c[2]; return k;
  }
  const SAND = [.42, .33, .22], WETSAND = [.2, .155, .105], SOOT = [.135, .125, .115], WATER = [.86, .92, .95], HOT = [30, 13, 3.4], Y = new THREE.Vector3(0, 1, 0), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), s1 = new THREE.Vector3(), m1 = new THREE.Matrix4(), c1 = new THREE.Color(), zero = new THREE.Matrix4().makeScale(0, 0, 0);

  // ---------- solid bits
  const solid = (g, m, n) => { const o = new THREE.InstancedMesh(g, m, n); o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.frustumCulled = false; for (let i = 0; i < n; i++) o.setMatrixAt(i, zero); o.castShadow = false; o.receiveShadow = true; o.visible = false; o.raycast = () => {}; group.add(o); return { o, at: 0, live: 0, it: Array.from({ length: n }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), ax: new THREE.Vector3(1, 0, 0), s: new THREE.Vector3(1, 1, 1) })) }; };
  const clods = solid(clodGeo(), new THREE.MeshStandardMaterial({ roughness: .96, metalness: 0 }), ND), brass = solid(brassGeo(), new THREE.MeshStandardMaterial({ color: 0xd9a050, metalness: 1, roughness: .27, vertexColors: true, envMapIntensity: 1.3 }), NB); for (let i = 0; i < ND; i++) clods.o.setColorAt(i, c1.setRGB(.3, .24, .16));
  function drop(S, x, y, z, vx, vy, vz, sc, life, o = {}) { const i = S.at = (S.at + 1) % S.it.length, k = S.it[i]; k.on = true; k.p.set(x, y, z); k.v.set(vx, vy, vz); k.t = 0; k.life = life; k.s.set(sc * (.7 + R() * .6), sc * (.7 + R() * .6), sc * (.7 + R() * .6)); if (o.even) k.s.setScalar(sc); k.ax.set(R2(), R2(), R2()).normalize(); k.w = o.w ?? (4 + R() * 14); k.trail = o.trail || 0; k.tt = 0; k.rest = 0; k.bnc = o.bounce ?? .25; k.low = o.low ?? sc * .4; k.q.setFromAxisAngle(k.ax, R() * 6); if (o.c) { S.o.setColorAt(i, c1.setRGB(...o.c)); S.o.instanceColor.needsUpdate = true; } return k; }

  function sparks(x, y, z, n, sp0, up, life, o = {}) { for (let i = 0; i < n; i++) { const a = R() * 6.283, e = R(), s = sp0 * (.3 + R() * .9), h = sqrt(1 - e * e); streak(0, x, y, z, { vx: cos(a) * h * s + (o.nx || 0) * s, vy: (e * up + .1) * s, vz: sin(a) * h * s + (o.nz || 0) * s, life: life * (.4 + R() * .9), w: o.w || .014, len: .03, g: -9, dr: o.dr ?? 1.6, bounce: .4, c: [34, 14 + R() * 6, 3 + R() * 3], pw: 1.6 }); } }
  function embers(x, y, z, n, r, size) { for (let i = 0; i < n; i++) streak(0, x + R2() * r, y + R() * r, z + R2() * r, { vx: R2() * 3.4 * size, vy: 2.5 + R() * 5 * size, vz: R2() * 3.4 * size, life: 1.6 + R() * 2.6, w: .018 + R() * .02, len: .016, g: .25, dr: .9, wob: 2.4, flick: 1, c: [20, 6.4, 1.3], delay: .1 + R() * .3 }); }

  const blasts = [0, 1].map(() => ({ t: 9, s: 0, p: new THREE.Vector3() })); let blAt = 0;
  function boom(...a) { grp = ++grpN; try { burst(...a); } finally { grp = 0; } }
  function burst(x, y, z, size = 1, o = {}) {
    const wet = o.wet, air = o.air, B = blasts[blAt = (blAt + 1) % 2]; B.t = 0; B.s = wet ? size * .35 : size; B.p.set(x, (air ? y : wet ? 0 : H(x, z)) + 1.6 * size, z); const g = air ? y : wet ? 0 : H(x, z), s = size, rt = sqrt(s), far = ctx.camera ? hypot(ctx.camera.position.x - x, ctx.camera.position.z - z) : 20, q = (low ? .55 : 1) * (far > 90 ? .5 : 1), wx = wind.x, wz = wind.z;
    streak(1, x, g + 1 * s, z, { w: 11 * s, w1: 7 * s, life: .1, c: [13, 8, 3.6], soft: 3 * s, pw: 1.5 }); streak(1, x, g + 1.4 * s, z, { w: 9 * s, w1: 13 * s, life: .7 * rt, c: [.28, .11, .027], soft: 4 * s, pw: 1.4 });
    if (!air) streak(4, x, g + .3, z, { w: 9 * s, w1: 11 * s, life: .55 * rt, c: wet ? [.8, .4, .18] : [2.2, .9, .26], soft: 1.2, pw: 1.5 });
    streak(6, x, g + 1 * s, z, { w: 1 * s, w1: min(6, 6 * s), life: .2, al: 1.3, soft: 1, pw: .8 });
    if (air) {
      const a0 = R() * 6; for (let i = 0; i < 3; i++) { const a = a0 + i * 2.1, r = i ? .55 * s : 0; sprite('puff', x + cos(a) * r, y + R2() * .5 * s, z + sin(a) * r, { sc: (i ? 5 : 7) * s, grow: .25, life: (1.9 + i * .5) * rt, heat: 1.15, c: SOOT, dr: 1.4, vx: cos(a) * 3 * s, vy: 1.2 + R(), vz: sin(a) * 3 * s, wind: .8, fout: .6, er: .5, soft: 1, bias: i ? 0 : .5 }); }
      sprite('puff', x, y, z, { sc: 8 * s, grow: .5, life: 6, f0: .35, al: .5, c: [.1, .095, .09], wind: 1, vy: .5, fin: .25, fout: .75, er: .4, soft: 2 }); sparks(x, y, z, 26 * q | 0, 26 * rt, .6, .9, { w: .022 }); embers(x, y, z, 14 * q | 0, .8 * s, s);
      for (let i = 0; i < 7 * q; i++) { const a = R() * 6.28, h = 5 + R() * 9; drop(clods, x, y, z, cos(a) * h * rt, R2() * 6 + 3, sin(a) * h * rt, .07 + R() * .12 * s, 3, { c: [.05, .05, .05], trail: i < 5 ? 2 : 0 }); }
      return;
    }
    if (wet) {
      sprite('water', x, -.12, z, { sc: 16 * s, life: 3.1 * rt, al: 1.7, c: WATER, wind: .25, fout: .3, er: .2, soft: .8 * s, shear: .06 }); sprite('water', x + R2() * .4, -.12, z + R2() * .4, { sc: 11 * s, life: 2.5 * rt, delay: .05, al: 1.5, c: WATER, fout: .35, er: .25, soft: .6, bias: .8 });
      sprite('boom', x, -.2, z, { sc: 5.5 * s, life: 1.5 * rt, heat: 1, c: [.4, .42, .43], al: .75, bias: -.5, fout: .5, er: .5, soft: .6 });
      for (let i = 0; i < 7 * q; i++) { const a = i / 7 * 6.283 + R() * .5, v = (4 + R() * 2.5) * s; sprite('puff', x + cos(a) * s, .35, z + sin(a) * s, { a: 1.2 * s, b: (3.6 + R()) * s, life: 1.8 + R() * .9, vx: cos(a) * v, vy: .8, vz: sin(a) * v, dr: 1.9, g: -.3, al: .42, c: WATER, f0: .3, wind: .6, fout: .8, er: .3, soft: .8 }); }
      for (let i = 0; i < 44 * q; i++) { const a = R() * 6.28, h = (1 + R() * 3.5) * rt; streak(0, x + R2() * .5 * s, .2, z + R2() * .5 * s, { vx: cos(a) * h, vy: (5 + R() * 9) * rt, vz: sin(a) * h, life: 1.2 + R() * 1.2, w: .022 + R() * .035, len: .035, g: -9.8, dr: .25, al: .8, c: [.95, 1, 1.05] }); }
      sprite('puff', x, 2.6 * s, z, { a: 4 * s, b: 9 * s, life: 4.5, delay: .7, f0: .4, al: .2, c: WATER, g: -.1, wind: 1, fin: .3, fout: .8, soft: 2 }); return;
    }
    // sand: dark wet jets at the back, the fireball in the middle, a low skirt of dry sand in front
    sprite('dirt', x, g - .12, z, { sc: 17 * s, life: 4.6 * rt, al: 2.2, c: WETSAND, wind: .5, fout: .4, er: .4, soft: .5 * s, bias: -.6 * s, shear: .1 }); sprite('dirt', x + R2() * .3, g - .1, z + R2() * .3, { sc: 11 * s, life: 4 * rt, delay: .035, al: 1.5, c: SAND, wind: .4, fout: .5, er: .4, soft: .5 * s, bias: 1.1 * s });
    sprite('boom', x, g - .1, z, { sc: 9.2 * s, life: 5.6 * rt, heat: 1.15, cool: 1.75, grow: .25, c: SOOT, wind: .7, fout: .42, er: .5, soft: .6 * s, bias: .3 * s, shear: .12 });
    for (let i = 0, n = 13 * q | 0; i < n; i++) { const a = (i + R() * .7) / n * 6.283, v = (8.5 + R() * 3.5) * s; sprite('puff', x + cos(a) * 1.1 * s, g + .3 * s, z + sin(a) * 1.1 * s, { a: .9 * s, b: (3.1 + R() * 1.3) * s, life: 1.9 + R() * 1.3, vx: cos(a) * v, vy: .35 + R() * .5, vz: sin(a) * v, dr: 2.5, al: .75, c: SAND, f0: .28, wind: .8, fin: .02, fout: .85, er: .35, soft: .7 * s, hug: 1 }).hug = .3 * s; }
    sprite('puff', x, g + 3.4 * s, z, { a: 4.5 * s, b: 10 * s, life: 10, delay: 1.3, f0: .4, al: .7, c: [.16, .145, .13], vy: .5, wind: 1, fin: .3, fout: .75, er: .4, soft: 2 }); sprite('puff', x + R2() * s, g + 1.3 * s, z + R2() * s, { a: 5.5 * s, b: 10 * s, life: 8, delay: .7, f0: .55, al: .3, c: [.3, .245, .175], vy: .15, wind: .9, fin: .3, fout: .7, er: .3, soft: 2, bias: -1.5 });
    sparks(x, g + .4, z, 26 * q | 0, 24 * rt, 1.5, .8, { w: .02 }); embers(x, g + 1, z, 22 * q | 0, 1.2 * s, s);
    for (let i = 0; i < 60 * q; i++) { const a = R() * 6.28, h = (1.5 + R() * 6) * rt; streak(0, x, g + .3, z, { vx: cos(a) * h, vy: (5 + R() * 10) * rt, vz: sin(a) * h, life: 1 + R() * 1.3, w: .018 + R() * .04, len: .03, g: -9.8, dr: .3, al: .85, c: [.13, .1, .07], max: 2 }); }
    for (let i = 0; i < 16 * q; i++) { const a = R() * 6.28, h = (2 + R() * 6.5) * rt, big = R() * R(); drop(clods, x + cos(a) * .6 * s, g + .4, z + sin(a) * .6 * s, cos(a) * h, (5.5 + R() * 8.5) * rt, sin(a) * h, (.045 + big * .2) * rt, 5 + R() * 3, { c: R() < .75 ? [.16, .12, .08] : [.33, .32, .3], trail: i < 6 ? 1 : 0, bounce: .18 }); }
    const T = ctx.mods?.terrain; if (T?.addScorch) try { T.addScorch(x, z, 2.6 * s, 1); } catch { /* terrain without scorch marks */ }
  }

  function puff(x, y, z, o = {}) {
    const a = o.a || .1, b = o.b || 1, life = o.life || 1, al = o.al ?? .5, c = o.c || [.8, .8, .8];
    if (o.add) { const m = max(c[0], c[1], c[2]);
      if (max(a, b) < .3) return streak(0, x, y, z, { vx: o.vx, vy: o.vy, vz: o.vz, life, w: max(a, b) * .22, len: .02, g: o.g, dr: o.dr ?? 1, c: c.map(v => v * al * 2.4), pw: 1.3 });
      if (life > .3 && b > .8 && m > 2) return sprite('puff', x, y, z, { a: a * 1.2, b: b * 1.25, life: life * 1.5, vx: o.vx, vy: o.vy, vz: o.vz, g: o.g, dr: o.dr ?? 1, heat: 1.05, c: SOOT, al, f0: .1, f1: .8, soft: .5, fout: .6, er: .4 });
      return streak(1, x, y, z, { vx: o.vx, vy: o.vy, vz: o.vz, life, w: max(a, b) * 1.1, w1: b, dr: o.dr ?? 1, g: o.g, c: c.map(v => v * al), soft: .3 }); }
    return sprite('puff', x, y, z, { vx: o.vx, vy: o.vy, vz: o.vz, life, a: a * 1.15, b: b * 1.25, al: min(1, al * 1.1), g: o.g, dr: o.dr ?? 1, rv: R2() * (o.spin ?? .6) * .5, c: c.map(v => min(v, .95)), f0: .22, fout: .8, er: .2, soft: clamp(b * .35, .06, 1.5), wind: life > 1.5 ? .5 : .15, fin: .05 });
  }
  let smT = 0; const smP = new THREE.Vector3(1e9, 0, 0);
  function smoke(x, y, z, o = {}) { const near = hypot(x - smP.x, y - smP.y, z - smP.z); if (time - smT < .09 && near < 4.5) return; smT = time; smP.set(x, y, z); sprite('puff', x, y, z, { a: o.a || 1, b: o.b || 4.5, life: o.life || 3, vx: o.vx ?? R2() * .5, vy: o.vy ?? 1.3 + R(), vz: o.vz ?? R2() * .5, al: o.al ?? .8, c: o.c || SOOT, g: o.g ?? .15, dr: .5, wind: .8, f0: .15, fin: .06, fout: .8, er: .35, heat: o.heat ?? 0, rv: R2() * .2, soft: .8 }); }

  let shotN = 0;
  function muzzle(p, d, k = 1) {
    const x = p.x, y = p.y, z = p.z, L = (.85 + R() * .5) * k, t = R() * 4 | 0; shotN++;
    streak(3, x - d.x * .06 * L, y - d.y * .06 * L, z - d.z * .06 * L, { qx: d.x * L, qy: d.y * L, qz: d.z * L, w: L * .5, asp: 1, life: .042, tile: t, c: [12, 10.5, 9], soft: .05, pw: .7 }); streak(2, x + d.x * .08 * k, y + d.y * .08 * k, z + d.z * .08 * k, { w: (.3 + R() * .16) * k, life: .036, r: R() * 6.28, tile: R() * 4 | 0, c: [10, 8.5, 7], soft: .05, pw: .7 });
    streak(1, x + d.x * .15, y + d.y * .15, z + d.z * .15, { w: .8 * k, life: .05, c: [2, 1, .36], soft: .5 }); if (k > .7) streak(1, x + d.x * .3, y, z + d.z * .3, { w: 2.6 * k, life: .06, c: [.25, .13, .05], soft: 1 });
    for (let i = 0, n = k > .7 ? 4 : 2; i < n; i++) { const v = 9 + R() * 16; streak(0, x, y, z, { vx: d.x * v + R2() * 3, vy: d.y * v + R2() * 3, vz: d.z * v + R2() * 3, life: .05 + R() * .16, w: .004, len: .02, g: -6, dr: 4, c: [30, 13, 4] }); }
    if (k > .7 ? shotN % 2 === 0 : R() < .35) { const v = 3 + R() * 2; sprite('puff', x + d.x * .25 * k, y + d.y * .25 * k, z + d.z * .25 * k, { a: .16 * k, b: (.8 + R() * .5) * k, life: .75 + R() * .5, vx: d.x * v, vy: d.y * v + .35, vz: d.z * v, dr: 4.5, g: .4, al: .17, c: [.55, .53, .5], f0: .2, wind: .5, fout: .9, er: .1, soft: .25 }); }
  }
  function tracer(p, d, o = {}) { const v = o.speed || 260; streak(0, p.x + d.x * 1.5, p.y + d.y * 1.5, p.z + d.z * 1.5, { vx: d.x * v, vy: d.y * v, vz: d.z * v, life: 1.25, w: .026, len: (o.len || 5.5) / v, g: -4, c: o.color || [38, 15, 3.6], max: 1, soft: .3, pw: .1 }); }

  function impact(x, y, z, kind = 'sand', n) {
    if (x?.isVector3) { n = z; kind = typeof y === 'string' ? y : kind; ({ x, y, z } = x); if (typeof n === 'string') { kind = n; n = null; } } const nx = n?.x || 0, nz = n?.z || 0;
    if (kind === 'sand') { const s = .8 + R() * .7; sprite('dirt', x, y - .03, z, { sc: 2.5 * s, life: .95, c: SAND, fout: .5, er: .4, soft: .12, wind: .3, f0: .1, f1: .8 }); sprite('puff', x, y + .15, z, { a: .3, b: 1.25 * s, life: 1.3, vy: .7, dr: 2, al: .4, c: SAND, f0: .25, wind: .7, fout: .85, soft: .3 }); for (let i = 0; i < 7; i++) streak(0, x, y + .03, z, { vx: R2() * 1.7, vy: 2 + R() * 4.5, vz: R2() * 1.7, life: .4 + R() * .5, w: .007 + R() * .008, len: .03, g: -9.8, al: .8, c: [.2, .16, .11], max: 2 }); }
    else if (kind === 'water') { const s = .8 + R() * .7; sprite('water', x, y - .03, z, { sc: 2.7 * s, life: .95, c: WATER, fout: .35, er: .3, soft: .1, f1: .85 }); sprite('puff', x, y + .15, z, { a: .3, b: .95, life: .7, vy: .5, al: .28, c: WATER, f0: .3, soft: .25, fout: .8 }); for (let i = 0; i < 8; i++) streak(0, x, y + .03, z, { vx: R2() * 1.3, vy: 2 + R() * 3.6, vz: R2() * 1.3, life: .4 + R() * .5, w: .008 + R() * .01, len: .03, g: -9.8, al: .9, c: [.95, 1, 1.05], max: 2 }); }
    else if (kind === 'metal') { streak(1, x, y, z, { w: .5, life: .07, c: [14, 8, 3.5], soft: .3 }); streak(2, x, y, z, { w: .2, life: .05, r: R() * 6, tile: R() * 4 | 0, c: [18, 14, 10], soft: .1 }); sparks(x, y, z, 13, 10, .9, .42, { w: .006, nx, nz, dr: 2.4 }); sprite('puff', x, y, z, { a: .1, b: .5, life: .6, vx: nx, vy: .5, vz: nz, al: .3, c: [.4, .39, .37], f0: .25, soft: .15, fout: .9 }); }
    else if (kind === 'concrete') { const C = [.5, .48, .45]; sprite('puff', x, y, z, { a: .15, b: 1.1, life: 1.2, vx: nx * 2.2, vy: .4, vz: nz * 2.2, dr: 3, al: .6, c: C, f0: .2, wind: .4, soft: .25, fout: .85 }); sparks(x, y, z, 3, 7, .8, .2, { w: .005, nx, nz }); for (let i = 0; i < 5; i++) drop(clods, x, y, z, nx * (1 + R() * 3) + R2() * 1.6, 1 + R() * 2.6, nz * (1 + R() * 3) + R2() * 1.6, .008 + R() * .02, 3, { c: C }); }
    else sprite('puff', x, y, z, { a: .2, b: .85, life: .7, vx: R2() * .6, vy: .3, vz: R2() * .6, dr: 2, al: .4, c: [.34, .3, .25], f0: .25, soft: .2, fout: .85 });
  }
  function shell(p, v) { const k = drop(brass, p.x, p.y, p.z, v?.x ?? 1.4, v?.y ?? 1.8, v?.z ?? .3, 1, 9, { even: 1, w: 18 + R() * 16, bounce: .34, low: .006 }); if (v) { v1.set(1, 0, 0); v2.set(-v.z, 0, v.x).normalize(); if (v2.lengthSq() > .1) k.q.setFromUnitVectors(v1, v2); } if (R() < .5) sprite('puff', p.x, p.y, p.z, { a: .02, b: .16, life: .5, vx: (v?.x || 0) * .4, vy: .3, vz: (v?.z || 0) * .4, al: .16, c: [.6, .6, .6], soft: .05, f0: .3, fout: .9 }); }

  // ---------- things that keep burning
  const burn = [];
  function keep(kind, x, y, z, o) { const e = { kind, pos: new THREE.Vector3(x, y, z), k: 1, t: 0, dying: 0, life: o.life ?? Infinity, size: o.size ?? 1, em: 0, items: [], stop() { e.dying ||= 1e-3; } }; burn.push(e); return e; }
  function plume(x, y, z, o = {}) { const s = o.size ?? 10, e = keep('plume', x, y, z, { ...o, size: s }), d = o.dark ?? 1, C = [.12 / d, .112 / d, .104 / d]; e.items.push(sprite('plume', x, y, z, { sc: s, life: 1e9, c: C, heat: o.heat ?? .75, own: e, shear: .42, soft: s * .08, ph: R(), fin: 0, al: o.al ?? 1, bias: -.5 })); return e; }
  function fire(x, y, z, o = {}) {
    const s = o.size ?? 1, e = keep('fire', x, y, z, o), f = (dx, sc, b, sp) => { const k = sprite('fire', x + dx, y - .05 * s, z, { sc, life: 1e9, c: SOOT, heat: 1.75, own: e, ph: R(), soft: .25 * s, shear: .15, bias: b, al: 1.7 }); k.rate = sp; k.off = dx; e.items.push(k); };
    f(0, 5 * s, .3, 1); f(.45 * s, 3.4 * s, .6, 1.17); f(-.5 * s, 3 * s, .5, .92); if (o.smoke !== false) { const k = sprite('plume', x, y + .5 * s, z, { sc: 6.5 * s, life: 1e9, c: SOOT, heat: .35, own: e, shear: .42, soft: .5 * s, ph: R(), al: .92, bias: -.7 }); k.off = 0; k.lift = .5 * s; e.items.push(k); }
    for (const [type, w, c, h] of [[1, 3.4 * s, [.5, .19, .045], .8 * s], [4, 3.8 * s, [1.1, .42, .1], .12]]) { const k = streak(type, x, y + h, z, { life: 1e9, w, c, soft: s, own: e, flick: .5 }); k.lift = h; e.items.push(k); } const k = streak(5, x, y + 2.7 * s, z, { life: 1e9, w: 1.3 * s, asp: 1.7, al: 1, soft: .5, own: e, tile: R() * 9 }); k.lift = 2.7 * s; e.items.push(k); return e;
  }
  const haze = (x, y, z, size = 1, life = 1) => streak(5, x, y, z, { life, w: size, asp: 1.5, al: 1, soft: .5, tile: R() * 9 });
  function reset() { for (const k of sp) k.on = false; for (const k of st) k.on = false; for (const S of [clods, brass]) for (const k of S.it) k.on = false; burn.length = 0; }

  const big = Array.from({ length: 72 }, () => ({ k: null, x: 0, y: 0, z: 0, r: 0, w: 0, c: 0 })); let time = 0; const stats = { sprites: 0, streaks: 0 }, api = { ambient: 1, sunK: 1 }, far = (a, b) => b.d - a.d;
  function rectOf(k, i, out, at, ay) { const r = k.sh.rects[i]; out[at] = r[0] - .5; out[at + 1] = r[1] - ay; out[at + 2] = r[2]; out[at + 3] = r[3]; }

  // last frame's picture is usable only if its camera matrix is a real one and changed little since (no cut)
  const vp = new THREE.Matrix4(); function fresh(m) { tu.uLast.value.copy(m); const e = m.elements; if (abs(e[15]) < 1e-6 || (e[3] === 0 && e[7] === 0 && e[11] === 0)) return false; const c = ctx.camera; vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); let d = 0; for (const i of [3, 7, 11]) d += abs(vp.elements[i] - e[i]); return d < .25 && abs(vp.elements[15] - e[15]) < 2; }
  let lgtOn = false;
  function update(dt, s) {
    // The light module's fog data must be in the uniforms before the first compile (three caches the uniform list), so it is bound at creation.
    // If light was created after us, bind now under a new define to force a new program.
    if (!lgtOn && THREE.UniformsLib.fog.lgt) { lgtOn = true; for (const m of [SB.o.material, TB.o.material]) if (!m.uniforms.lgt) { m.uniforms.lgt = THREE.UniformsLib.fog.lgt; m.defines = { ...m.defines, LGT_LATE: 1 }; m.needsUpdate = true; } }
    time += dt; if (s?.wind) wind.set(s.wind.x || 0, 0, s.wind.z || 0); if (wind.lengthSq() < .04) wind.set(1.1, 0, .4); const cam = ctx.camera.position, sun = ctx.sun;
    U.uDepth.value = depth.value ? 1 : 0; tu.uCol.value = color.value && color.viewProj && fresh(color.viewProj) ? 1 : 0; U.uT.value = time;
    if (sun) { U.uSun.value.copy(sun.position); if (sun.target) U.uSun.value.sub(sun.target.position); U.uSun.value.normalize(); U.uSunC.value.copy(sun.color).multiplyScalar(sun.intensity * api.sunK); } const fc = ctx.scene?.fog?.color; if (fc) U.uAmb.value.copy(fc).multiplyScalar(min(api.ambient, 1.25)); // capped: above that dark smoke turns to pale haze else U.uAmb.value.setRGB(.42, .46, .52).multiplyScalar(api.ambient); { const a = U.uAmb.value, sc = U.uSunC.value, m = (sc.r + sc.g + sc.b) * .008; a.r = max(a.r, m * .8, .05); a.g = max(a.g, m * .95, .06); a.b = max(a.b, m * 1.15, .075); } U.uGround.value.copy(U.uSunC.value).multiplyScalar(.3183 * max(.05, U.uSun.value.y)).add(U.uAmb.value).multiply(c1.setRGB(.42, .33, .22));
    // keepers
    for (let i = burn.length; i--;) { const e = burn[i]; e.t += dt; if (e.t > e.life) e.dying ||= 1e-3; if (e.dying) { e.dying += dt; e.k = max(0, 1 - e.dying / 2.5); if (!e.k) { for (const k of e.items) if (k.own === e) { k.on = false; k.own = null; } burn.splice(i, 1); continue; } }
      for (const k of e.items) { if (k.own !== e) continue; k.p.set(e.pos.x + (k.off || 0), e.pos.y + (k.lift || 0), e.pos.z); }
      if (e.kind === 'fire') { e.em += dt * 9 * e.k; while (e.em > 1) { e.em--; streak(0, e.pos.x + R2() * .5 * e.size, e.pos.y + .5 * e.size * R(), e.pos.z + R2() * .4 * e.size, { vx: R2() * .5 + wind.x * .3, vy: 1.6 + R() * 2.2, vz: R2() * .5 + wind.z * .3, life: .9 + R() * 1.6, w: .008 + R() * .01, len: .02, g: .3, dr: .4, wob: 3.5, flick: 1, c: [18, 6, 1.2] }); } } }
    for (let i = 0; i < 2; i++) { const b = blasts[i]; b.t += dt; const e = b.t < .15 ? 1 : Math.exp(-(b.t - .15) * 1.25); U.uBl.value[i].set(b.p.x, b.p.y + b.t * .8, b.p.z, e < .02 ? 0 : 1.7 * b.s * e * (.9 + .1 * sin(b.t * 31))); }
    // sprites
    let n = 0; const wx = wind.x, wz = wind.z, wl = hypot(wx, wz) || 1;
    for (let i = 0; i < NS; i++) { const k = sp[i]; if (!k.on) continue; k.t += dt; if (k.t < 0) continue; if (k.t >= k.life) { k.on = false; continue; }
      if (!k.own) { const f = Math.exp(-k.dr * dt); k.v.x *= f; k.v.y = k.v.y * f + k.g * dt; k.v.z *= f; const wk = k.w * min(1, k.t * .8); k.p.x += (k.v.x + wx * wk) * dt; k.p.y += k.v.y * dt; k.p.z += (k.v.z + wz * wk) * dt; if (k.hug) k.p.y = max(k.p.y, H(k.p.x, k.p.z) + k.hug); k.r += k.rv * dt; } k.d = hypot(k.p.x - cam.x, k.p.y - cam.y, k.p.z - cam.z) - k.bias; n++; }
    order.sort((a, b) => (a.on && a.t >= 0 ? 0 : 1) - (b.on && b.t >= 0 ? 0 : 1) || far(a, b)); const A = SB.arr; let w = 0, open = 1;
    // cover limit: the nearest big cloud on a spot stays dense and keeps its shape, those behind it give way, so that together they hide at most about 85%
    let nb = 0; for (let i = 0; i < n && nb < 72; i++) { const k = order[i]; if (!k.on || k.t < 0) break; const S = k.sh, d = max(.6, k.d + k.bias), rad = (k.a ? k.a + (k.b - k.a) * k.t / k.life : k.sc * .55) * .5; if (rad / d < .035) continue; const cy = k.p.y + (k.sph ? 0 : rad), o = big[nb++]; o.k = k; o.x = (k.p.x - cam.x) / d; o.y = (cy - cam.y) / d; o.z = (k.p.z - cam.z) / d; o.r = rad / d; o.w = min(1, k.al) * min(1, 2.2 * (1 - k.t / k.life)); }
    for (let i = nb; i--;) { const a = big[i]; let open = 1; for (let j = i + 1; j < nb; j++) { const b = big[j]; if (b.k.grp && b.k.grp === a.k.grp && !(a.k.a && b.k.a)) continue; const q = hypot(a.x - b.x, a.y - b.y, a.z - b.z) / (a.r + b.r); if (q < .75) open *= 1 - b.c * b.w * min(1, 1.6 - q * 2.1) * min(1, (b.r * b.r) / (a.r * a.r)); } a.c = clamp(1 - .15 / open, .1, a.k.a ? .6 : .82); a.k.cap = a.k.cap < 0 ? a.c : a.k.cap + (a.c - a.k.cap) * min(1, dt * 7); }
    for (let i = 0; i < n; i++) { const k = order[i]; if (!k.on || k.t < 0) break; const S = k.sh, u = k.t / k.life; let fr, i0, i1, al = k.al, er = 0, sc;
      if (S.loop) { fr = ((k.t * (k.rate || 1) / S.dur + k.ph) % 1) * S.n; i0 = floor(fr) % S.n; i1 = (i0 + 1) % S.n; al *= k.own ? k.own.k : 1; } else { const e = k.f0 + (k.f1 - k.f0) * u; fr = k.a ? e * (S.n - 1.001) : pow(e, 1 / (k.cool || S.pw)) * (S.n - 1.001); i0 = floor(fr); i1 = min(S.n - 1, i0 + 1); al *= min(1, k.fin ? u / k.fin : 1); const o = u > 1 - k.fout ? (u - 1 + k.fout) / k.fout : 0; al *= 1 - o * o * (3 - 2 * o); er = o * k.er; }
      if (al < .004) continue; const t = fr - floor(fr); if (k.a) { const big = S.big[i0] + (S.big[i1] - S.big[i0]) * t; sc = (k.a + (k.b - k.a) * (1 - (1 - u) * (1 - u))) / big; } else sc = k.sc * (1 + k.grow * u);
      // big clouds thin out when many overlap on screen, and when the eye is about to enter one
      { const ds = max(.5, k.d + k.bias), z = sc * (k.a ? 1 : .62) * (k.a ? S.big[i0] : 1) / ds; if (z > .12) { const old = S.loop ? .6 : ss(.12, .4, u); al *= 1 - (k.a ? .92 : .8) * old * ss(k.a ? .35 : .8, k.a ? 1.3 : 1.9, z);
        if (k.a && sc * S.big[i0] > .35) al *= ss(.5, 2.5, ds);
        // a shell right in front of the eye may fill the view for a moment, then all view-filling layers together may hide at most 60%
        if (z > .75) { const lim = max(.03, 1 - .4 / open), a = min(1, al), f = max(old * ss(.75, 1.1, z), 0); if (a > lim) al = a + (lim - a) * f; open *= 1 - min(1, al) * f; } } }
      const j = w * SF; A[j] = k.p.x; A[j + 1] = k.p.y; A[j + 2] = k.p.z; A[j + 3] = k.r; A[j + 4] = sc; A[j + 5] = k.flip; A[j + 6] = al; A[j + 7] = k.heat * (k.cool ? 1 + .85 * u : 1); rectOf(k, i0, A, j + 12, S.ay); rectOf(k, i1, A, j + 16, S.ay);
      const x0 = min(A[j + 12], A[j + 16]), y0 = min(A[j + 13], A[j + 17]); A[j + 8] = x0; A[j + 9] = y0; A[j + 10] = max(A[j + 12] + A[j + 14], A[j + 16] + A[j + 18]) - x0; A[j + 11] = max(A[j + 13] + A[j + 15], A[j + 17] + A[j + 19]) - y0;
      A[j + 20] = S.x + (i0 % S.cols) * S.cw; A[j + 21] = S.y + floor(i0 / S.cols) * S.ch; A[j + 22] = S.x + (i1 % S.cols) * S.cw; A[j + 23] = S.y + floor(i1 / S.cols) * S.ch; A[j + 24] = k.c.r; A[j + 25] = k.c.g; A[j + 26] = k.c.b; A[j + 27] = t; A[j + 28] = S.cw; A[j + 29] = S.ch; A[j + 30] = max(.04, k.soft || .3); A[j + 31] = er;
      const sh = k.shear * (S.loop ? min(1.6, wl / 2) : u); A[j + 32] = wx / wl * sh; A[j + 33] = k.cap < 0 ? .88 : k.cap; A[j + 34] = wz / wl * sh; A[j + 35] = k.sph; w++; }
    SB.put(w); stats.sprites = w;
    // streaks
    const B = TB.arr; w = 0;
    for (let i = 0; i < NT; i++) { const k = st[i]; if (!k.on) continue; k.t += dt; if (k.t < 0) continue; if (k.t >= k.life + (k.life < .1 ? .012 : 0)) { k.on = false; continue; } const u = clamp(k.t / k.life, 0, 1), ty = k.type; let f = k.pw === 1 ? 1 - u : pow(1 - u, k.pw); if (ty > 1.5 && ty < 3.5) f = 1 - u * .6; if (k.own) f = k.own.k; if (k.flick) f *= k.flick === 1 ? .55 + .45 * sin(k.t * 21 + i) : 1 - k.flick * .35 * (.5 + .5 * sin(k.t * 13 + i) * sin(k.t * 7.3 + i * 2));
      if (ty === 0) { const e = Math.exp(-k.dr * dt); k.v.x *= e; k.v.y = k.v.y * e + k.g * dt; k.v.z *= e; if (k.wob) { k.v.x += (wx * .5 + sin(k.t * 3.1 + i) * 1.3) * k.wob * dt * .4; k.v.y += cos(k.t * 4.3 + i * 1.7) * k.wob * dt; k.v.z += (wz * .5 + cos(k.t * 2.7 + i) * 1.3) * k.wob * dt * .4; } k.p.addScaledVector(k.v, dt); if (k.max === 1) k.trav += dt * 260;
        if (k.v.y < 0 && (k.max || k.bounce)) { const g = max(H(k.p.x, k.p.z), k.max ? 0 : -9); if (k.p.y < g) { if (k.max) { k.on = false; continue; } k.p.y = g + .01; k.v.y *= -k.bounce; k.v.x *= .6; k.v.z *= .6; } } }
      else if (!k.own) k.p.addScaledVector(k.v, dt);
      const j = w * TF, wd = k.w + (k.w1 - k.w) * (ty === 6 ? 1 - (1 - u) * (1 - u) : u); B[j] = k.p.x; B[j + 1] = k.p.y; B[j + 2] = k.p.z; B[j + 3] = wd; B[j + 5] = k.asp; B[j + 6] = 0; B[j + 4] = k.r;
      if (ty === 0) { const L = min(k.len, k.t + .004); B[j] = k.p.x - k.v.x * L; B[j + 1] = k.p.y - k.v.y * L; B[j + 2] = k.p.z - k.v.z * L; B[j + 4] = k.p.x; B[j + 5] = k.p.y; B[j + 6] = k.p.z; } else if (ty === 3) { B[j + 4] = k.p.x + k.q.x; B[j + 5] = k.p.y + k.q.y; B[j + 6] = k.p.z + k.q.z; }
      const lit = ty === 0 && k.al > 0; B[j + 7] = 0; B[j + 8] = k.c[0] * (lit ? 1 : f); B[j + 9] = k.c[1] * (lit ? 1 : f * (.6 + .4 * f)); B[j + 10] = k.c[2] * (lit ? 1 : f * f); B[j + 11] = k.al * (lit ? min(1, (1 - u) * 3) : f); B[j + 12] = ty; B[j + 13] = k.tile; B[j + 14] = k.asp; B[j + 15] = k.soft; w++; }
    TB.put(w); stats.streaks = w;
    // solids
    for (const S of [clods, brass]) { let live = 0, dirty = false; for (let i = 0; i < S.it.length; i++) { const k = S.it[i]; if (!k.on) continue; dirty = true; k.t += dt; if (k.t > k.life) { k.on = false; S.o.setMatrixAt(i, zero); continue; } live++;
        if (!k.rest) { k.v.y -= GRAV * dt; k.p.addScaledVector(k.v, dt); q1.setFromAxisAngle(k.ax, k.w * dt); k.q.premultiply(q1); const g = H(k.p.x, k.p.z) + k.low; if (k.p.y < g) { k.p.y = g; if (g < -.05) { if (S === clods && k.s.x > .05) impact(k.p.x, 0, k.p.z, 'water'); k.on = false; S.o.setMatrixAt(i, zero); continue; } if (abs(k.v.y) < .7) { k.rest = 1; v1.set(1, 0, 0).applyQuaternion(k.q); v2.set(v1.x, 0, v1.z).normalize(); if (S === brass && v2.lengthSq() > .5) k.q.premultiply(q2.setFromUnitVectors(v1, v2)); } k.v.y *= -k.bnc; k.v.x *= .45; k.v.z *= .45; k.w *= .5; k.trail = 0; }
          if (k.trail && (k.tt += dt) > .055 && k.t < 1.3) { k.tt = 0; sprite('puff', k.p.x, k.p.y, k.p.z, { a: .2 + k.s.x, b: .75 + k.s.x * 2, life: .9 + R() * .5, al: .45 * (1 - k.t * .6), c: k.trail === 2 ? SOOT : [.24, .19, .135], f0: .25, wind: .6, fout: .85, er: .2, soft: .2 }); } }
        const sk = min(1, (k.life - k.t) * 2); S.o.setMatrixAt(i, m1.compose(k.p, k.q, s1.copy(k.s).multiplyScalar(sk))); } S.o.visible = live > 0; if (dirty) S.o.instanceMatrix.needsUpdate = true; }
  }
  Object.assign(api, { group, update, boom, puff, smoke, muzzle, tracer, impact, shell, fire, plume, haze, reset, stats, sheets, materials: { sprites: SB.o.material, streaks: TB.o.material, brass: brass.o.material, clods: clods.o.material } });
  for (const [f, t, a] of opts.demo || []) { const go = () => api[f](...a.map(q => Array.isArray(q) ? new THREE.Vector3(...q) : q)); if (!t) go(); else (api.queue ??= []).push([t, go]); } if (api.queue) { const u0 = api.update; api.update = (dt, s) => { for (const q of api.queue) if (q[1] && time >= q[0]) { q[1](); q[1] = null; } u0(dt, s); }; }
  return api;
}
