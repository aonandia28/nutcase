// Terrain: beach ground, live prints, craters, clods, stones, marram grass. World space: add `group` at the origin, never move it.
//   create(ctx, opts) opts: { wash:0 (1 = own wash film and foam; leave 0 when the sea module draws it), grass:1 (density), trails:true, clear:[{x,z,r}] no-grass circles }
//   height(x,z)                      base.html sand() including craters (exact)          shoreX(z)
//   crater(x,z,r,depth)              same ring of 14 and same values as base.html: craters[i].set(x,z,1.7*size,0.75*size)
//   addCrater(x,z,r,depth=0.44*r)    same thing with a default depth
//   addScorch(x,z,r,k=1)             soot only, no relief. Ring of 12
//   addFootprint(x,z,yaw,{side:1|-1,depth:0..1})   yaw as rotation.y of a man facing +z. Ring of 700. Visible within about 20 m of the eye
//   addTrack(x0,z0,x1,z1,width=0.4)  one tread strip
//   setHole({x0,x1,z0,z1} | null)    no ground, grass, stones or clods inside (a floor lower than the sand). Default null
//   reset()                          clears craters, scorch, live prints
//   uniforms                         uTint (vec3 sand albedo multiplier), uDamp (0..1 how dark damp sand gets), uRelief (normal strength), uWash
//   update(dt, s)                    reads s.cam, s.wind, s.t (all optional)
import * as THREE from 'three';

const { sin, cos, exp, hypot, min, max, floor, PI } = Math, NC = 14, NS = 12, CH = 8, NZ = 46, NX = 15, X0 = -48;
const clamp = (v, a, b) => min(b, max(a, v)), sm = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const shoreX = z => -8 - 2.5 * sin(z * 0.045) - 1.2 * sin(z * 0.11 + 1);
const rng = a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

const GLSL_H = `
uniform vec4 crat[${NC}];
float shore(float z){return -8.-2.5*sin(z*.045)-1.2*sin(z*.11+1.);}
float sandH(vec2 p){float s=p.x-shore(p.y);float h=s*.055+9.*smoothstep(25.,47.,s)+.45*smoothstep(9.,24.,s)*(sin(p.x*.5+p.y*.3)+sin(p.y*.4))*.5+.05*sin(p.x*.9+sin(p.y*.6)*2.);
for(int i=0;i<${NC};i++){float d=length(p-crat[i].xy)/crat[i].z;if(d<2.5)h+=crat[i].w*(.42*exp(-(d-1.15)*(d-1.15)*9.)-exp(-d*d*2.4));}return h;}`;

const FRAG_HEAD = `
varying vec3 vW; uniform vec4 scor[${NS}]; uniform sampler2D tSandA,tSandN,tGrain,tRip,tTramp,tDebA,tDebN,tSoilA,tSoilN,tMacro,tLive;
uniform vec4 uWin,uHole; uniform vec3 uTint; uniform float uDamp,uRelief,uWash,uTime;
vec3 gN; float gRough,gAO;
vec2 sl(vec3 t){vec2 n=t.xy*2.-1.;return n/sqrt(max(.08,1.-dot(n,n)));}
float dsm(float a,float b,float v){float k=clamp((v-a)/(b-a),0.,1.);return 6.*k*(1.-k)/(b-a);}
vec3 ground(){
  if(vW.x>uHole.x&&vW.x<uHole.y&&vW.z>uHole.z&&vW.z<uHole.w)discard; vec2 p=vW.xz; vec3 V=cameraPosition-vW; float dist=length(V); V/=dist; float z=p.y,s=p.x-shore(z);
  // slope of sand(x,z), analytic
  float ds=.1125*cos(z*.045)+.132*cos(z*.11+1.),w1=.225*smoothstep(9.,24.,s),wv=sin(p.x*.5+z*.3)+sin(z*.4),dh=.055+9.*dsm(25.,47.,s)+.225*dsm(9.,24.,s)*wv,c4=.05*cos(p.x*.9+sin(z*.6)*2.);
  vec2 g=vec2(dh+w1*.5*cos(p.x*.5+z*.3)+c4*.9, dh*ds+w1*(.3*cos(p.x*.5+z*.3)+.4*cos(z*.4))+c4*1.2*cos(z*.6));
  vec4 m1=texture2D(tMacro,p/41.),m2=texture2D(tMacro,vec2(p.y,-p.x)/9.3); float n1=m1.r,n2=m2.g,burn=0.,bowl=0.,soot=0.;
  for(int i=0;i<${NC};i++){vec2 q=p-crat[i].xy;float r=crat[i].z,d2=dot(q,q)/(r*r);if(d2<9.){float d=sqrt(d2)+1e-4,e=exp(-(d-1.15)*(d-1.15)*9.),b=exp(-d2*2.4);if(d<2.5)g+=q/(d*r*r)*crat[i].w*(-7.56*(d-1.15)*e+4.8*d*b);
    float a=texture2D(tMacro,normalize(q)*.17+crat[i].xy*.13).g*smoothstep(.7,1.4,d)+.5*(1.-smoothstep(.7,1.4,d)), f=clamp(crat[i].w*3.,0.,1.); // rays of thrown soil
    burn=max(burn,f*(1.-smoothstep(.95+a*.5,1.45+a*1.5,d+(n2-.5)*.45))); bowl=max(bowl,f*(1.-smoothstep(.35,.95,d))); soot=max(soot,f*.75*(1.-smoothstep(.3,2.9,d-(a-.5)*1.4)));}}
  for(int i=0;i<${NS};i++){vec2 q=p-scor[i].xy;float d=length(q)/scor[i].z;if(d<1.5){float a=texture2D(tMacro,normalize(q+1e-4)*.17+scor[i].xy*.13).g;a=mix(n2,a,smoothstep(.25,.75,d));soot=max(soot,scor[i].w*(1.-smoothstep(.1,1.05,d-(a-.5)*.9+(n2-.5)*.35)));}}
  float flat_=1.-smoothstep(.25,.6,length(g)), dry=smoothstep(4.,8.,s+(n1-.5)*4.+(n2-.5)*1.6), clean=1.-burn;
  float tram=smoothstep(3.,7.,s)*(1.-smoothstep(24.,33.,s))*smoothstep(.34,.56,texture2D(tMacro,p/23.+.37).r+.1)*clean;
  float rip=max(smoothstep(.42,.62,n1)*smoothstep(-6.,1.,s)*(1.-smoothstep(4.,9.,s))*.9, smoothstep(.5,.7,m1.g)*smoothstep(7.,12.,s)*.75)*flat_*clean*(1.-tram*.85);
#if STEPS > 0
  if(dist<7.&&tram>.02){float k=tram*.055*(1.-smoothstep(4.5,7.,dist)),y=0.;vec2 o=vec2(0.),st=-V.xz/max(V.y,.3)*k/float(STEPS);vec2 dx=dFdx(p)*.25,dy=dFdy(p)*.25;for(int i=0;i<STEPS;i++){float h=1.-textureGrad(tTramp,(p+o)*.25,dx,dy).b;if(y>=h)break;o+=st;y+=1./float(STEPS);}p+=o;}
#endif
  mat2 R=mat2(.7986,.6018,-.6018,.7986); vec2 ua=p/2.4,ub=R*p/3.7; float bl=smoothstep(.38,.62,m2.r);
  vec3 na=texture2D(tSandN,ua).xyz,nb=texture2D(tSandN,ub).xyz,A=mix(texture2D(tSandA,ua).rgb,texture2D(tSandA,ub).rgb,bl);
  vec2 S=mix(sl(na),sl(nb)*R,bl)*(1.-.45*(1.-dry)); float H=mix(na.b,nb.b,bl);
  float near=1.-smoothstep(3.,15.,dist); vec3 gr=texture2D(tGrain,p/.42).xyz; S+=sl(gr)*.42*near*(.45+.55*dry); A*=1.+(gr.b-.5)*.34*near;
  vec2 rp=p+vec2(n1-.5,texture2D(tMacro,p/47.+.61).r-.5)*.55; vec3 rn=texture2D(tRip,rp/3.).xyz; S=mix(S,S*.6+sl(rn)*1.15,rip); H=mix(H,rn.b,rip*.7);
  vec3 tn=texture2D(tTramp,p*.25).xyz; S+=sl(tn)*tram*1.1; float cav=(tn.b-.62)*tram;
  A*=uTint*(.86+.3*n1)*(.95+.1*m2.r); A=mix(A,A*vec3(1.05,.99,.9),m1.g*.5); A*=1.+clamp(cav,-.5,.2)*.75; gAO=mix(.72,1.,smoothstep(.1,.55,H))*(1.+min(cav,0.)*.8);
  gRough=.93;
  vec2 dx=dFdx(vW.xz),dy=dFdy(vW.xz);
  // tide line: pebbles, shell bits, weed stain
  float line=s-8.6-(n1-.5)*4.-(m2.r-.5)*1.4, wr=exp(-line*line*1.1), dm=(max(wr*.95,smoothstep(.62,.8,m1.g*.55+n2*.45)*.62*smoothstep(-8.,2.,s)*(1.-smoothstep(22.,30.,s))))*clean;
  A*=1.-.42*exp(-line*line*5.)*smoothstep(.4,.7,n2);
  if(dm>.04){vec2 u=p/1.9;vec3 dn=textureGrad(tDebN,u,dx/1.9,dy/1.9).xyz;float k=smoothstep(0.,.2,dn.b+dm*1.15-1.02);A=mix(A,textureGrad(tDebA,u,dx/1.9,dy/1.9).rgb,k);S=mix(S,sl(dn)*.9,k);gRough=mix(gRough,.72,k);}
  // blasted soil
  if(burn>.01){vec2 u=R*p/1.7;vec3 sn=textureGrad(tSoilN,u,R*dx/1.7,R*dy/1.7).xyz;float k=smoothstep(0.,.35,sn.b*.7+burn*1.7-.85);vec3 B=textureGrad(tSoilA,u,R*dx/1.7,R*dy/1.7).rgb;
    float stp=smoothstep(.45,1.1,length(g));if(stp>.01){vec2 gd=normalize(g),td=vec2(-gd.y,gd.x),us=vec2(dot(p,td),vW.y*1.25)/1.7;vec2 ex=vec2(dot(dx,td),dFdx(vW.y)*1.25)/1.7,ey=vec2(dot(dy,td),dFdy(vW.y)*1.25)/1.7;B=mix(B,textureGrad(tSoilA,us,ex,ey).rgb,stp);vec3 s2=textureGrad(tSoilN,us,ex,ey).xyz;sn=mix(sn,vec3(.5+(R*(td*(s2.x*2.-1.)+gd*(s2.y*2.-1.)))*.5,s2.z),stp);}A=mix(A,B*(1.-.35*bowl)*(.7+.6*sn.b),k);S=mix(S,(sl(sn)*R)*1.25,k);gRough=mix(gRough,.95-.3*bowl,k);gAO*=mix(1.,.6+.4*sn.b,k);}
  A*=1.-soot*.62*(.75+.5*(1.-H)); 
  // live prints
  vec2 lu=(vW.xz-uWin.xy)/uWin.z; vec2 le=min(lu,1.-lu); float lf=smoothstep(0.,.06,min(le.x,le.y))*(1.-smoothstep(12.,22.,dist));
  if(lf>.01){float e=1./uWin.w,l0=textureLod(tLive,lu,0.).r,lx=textureLod(tLive,lu+vec2(e,0.),0.).r-textureLod(tLive,lu-vec2(e,0.),0.).r,ly=textureLod(tLive,lu+vec2(0.,e),0.).r-textureLod(tLive,lu-vec2(0.,e),0.).r;S-=vec2(lx,ly)*.052/(2.*e*uWin.z)*lf*1.25;float q=(l0-.502)*lf;A*=1.+clamp(q*1.1,-.42,.12);gAO*=1.+min(q,0.)*.5;}
  // damp sand: water fills the pores, so it is darker, a bit more saturated and smoother
  float damp=(1.-dry)*clean,wt=max(damp,bowl*.5); vec3 D=pow(A,vec3(1.06,1.1,1.16))*.55; A=mix(A,D,wt*uDamp); gRough=mix(gRough,.45+.1*(1.-H),damp); S*=1.-.35*damp;
  if(uWash>0.){float ph=uTime*.55+sin(z*.21)*1.3+n1*3.,fr=1.4+1.9*sin(ph)+(m2.r-.5)*1.6,film=(1.-smoothstep(fr-.1,fr+.05,s)),wet=1.-smoothstep(3.2,4.6,s+(n2-.5)*1.2);float mir=max(film,wet*.8)*uWash;gRough=mix(gRough,.07,mir);S*=1.-.88*mir;g*=1.-.3*mir;float foam=uWash*film*(smoothstep(.45,.9,texture2D(tMacro,p/2.6+vec2(uTime*.02,0.)).b+exp(-(fr-s)*3.)*.6-.12*(fr-s)));A=mix(A,vec3(.8),clamp(foam,0.,.85));gRough=mix(gRough,.6,foam);}
  gN=normalize(vec3(S.x*uRelief-g.x,1.,S.y*uRelief-g.y)); return max(A,vec3(.004));
}`;

function chunkGeo(n) { // one CH x CH tile, y of the attribute = 1 on the skirt
  const v = [], id = [], q = n + 3; for (let j = -1; j <= n + 1; j++) for (let i = -1; i <= n + 1; i++) { const k = i < 0 || j < 0 || i > n || j > n; v.push(clamp(i, 0, n) / n * CH, k ? 1 : 0, clamp(j, 0, n) / n * CH); }
  for (let j = 0; j < q - 1; j++) for (let i = 0; i < q - 1; i++) { const a = j * q + i; id.push(a, a + q, a + 1, a + 1, a + q, a + q + 1); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(id); const o = new THREE.InstancedBufferAttribute(new Float32Array(NX * NZ * 2), 2); o.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aOff', o); g.instanceCount = 0; return g;
}

export async function create(ctx, opts = {}) {
  const tier = ctx.tier ?? 1, dir = (ctx.base ?? '/') + 'assets/terrain/', T = async (f, srgb) => { const t = await ctx.tex(dir + f + '.webp', { srgb: !!srgb, repeat: 1 }); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = tier ? 8 : 4; t.needsUpdate = true; return t; };
  const [sandA, sandN, grain, rip, tramp, debA, debN, soilA, soilN, macro, boot, marram] = await Promise.all([T('sand_a', 1), T('sand_n'), T('grain_n'), T('ripple_n'), T('tramp_n'), T('debris_a', 1), T('debris_n'), T('soil_a', 1), T('soil_n'), T('macro'), T('boot_h'), T('marram', 1)]);
  marram.wrapS = marram.wrapT = boot.wrapS = boot.wrapT = THREE.ClampToEdgeWrapping;
  const group = new THREE.Group(); group.name = 'terrain'; const r = ctx.renderer;

  // ---------- height, the same as base.html
  const craters = Array.from({ length: NC }, () => new THREE.Vector4(0, 9999, 1, 0)), scorch = Array.from({ length: NS }, () => new THREE.Vector4(0, 9999, 1, 0)); let ci = 0, si = 0;
  function height(x, z) { const s = x - shoreX(z); let h = s * 0.055 + 9 * sm(25, 47, s) + 0.45 * sm(9, 24, s) * (sin(x * 0.5 + z * 0.3) + sin(z * 0.4)) * 0.5 + 0.05 * sin(x * 0.9 + sin(z * 0.6) * 2); for (const c of craters) { const d = hypot(x - c.x, z - c.y) / c.z; if (d < 2.5) h += c.w * (0.42 * exp(-((d - 1.15) ** 2) * 9) - exp(-d * d * 2.4)); } return h; }

  // ---------- live prints: a height map of the 40 m around the eye
  const WS = tier ? 40 : 28, RES = tier > 1 ? 2048 : tier ? 1536 : 1024, live = new THREE.WebGLRenderTarget(RES, RES, { depthBuffer: false, generateMipmaps: false }), MAXP = 2400;
  const pg = new THREE.InstancedBufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0], 3)); pg.setIndex([0, 1, 2, 0, 2, 3]);
  const pa = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4), pb = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4); pa.setUsage(THREE.DynamicDrawUsage); pb.setUsage(THREE.DynamicDrawUsage); pg.setAttribute('a', pa); pg.setAttribute('b', pb);
  const uWin = { value: new THREE.Vector4(1e6, 1e6, WS, RES) }, pm = new THREE.ShaderMaterial({ uniforms: { uWin, tBoot: { value: boot } }, side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'attribute vec4 a,b;uniform vec4 uWin;varying vec2 q,w;varying vec3 k;void main(){q=position.xy;k=vec3(b.z,b.w,b.x);w=vec2(q.x*b.x,a.w+q.y*b.y);vec2 f=vec2(sin(a.z),cos(a.z)),r=vec2(f.y,-f.x),p=a.xy+r*q.x*b.x+f*q.y*b.y;gl_Position=vec4((p-uWin.xy)/uWin.z*2.-1.,0.,1.);}',
    fragmentShader: `uniform sampler2D tBoot;varying vec2 q,w;varying vec3 k;void main(){float h,a;if(abs(k.y)<1.5){h=texture2D(tBoot,vec2(q.x*k.y+.5,.5-q.y)).r-.5;a=clamp(abs(h)*4.4,0.,1.);}
      else{float x=abs(q.x)*2.,e=1.-smoothstep(.62,.78,x),t=smoothstep(.2,.5,abs(fract(w.y/.13)-.5)*2.);h=-e*(.17+.2*t)+.16*smoothstep(.66,.82,x)*(1.-smoothstep(.84,1.,x));a=1.-smoothstep(.86,1.,x);}gl_FragColor=vec4(.502+h*k.x,0.,0.,a);}` });
  const pmesh = new THREE.Mesh(pg, pm); pmesh.frustumCulled = false; const pscene = new THREE.Scene(), pcam = new THREE.Camera(); pscene.add(pmesh);
  const prints = []; let pi = 0, pend = [], full = true;
  const statics = new Map(), cellOf = c => { // trails that were there before the battle, the same every time
    let l = statics.get(c); if (l) return l; l = []; statics.set(c, l); if (opts.trails === false) return l; const R = rng(c * 7919 + 13);
    for (let k = 0; k < 3; k++) { let z = (c + R()) * 8, x = shoreX(z) + 1 + R() * 5, yaw = PI / 2 + (R() - .5) * 1.1 + (R() < .25 ? PI : 0), n = 16 + R() * 18 | 0, d = .55 + R() * .45; const st = .66 + R() * .2; for (let i = 0; i < n; i++) { const s = i % 2 ? 1 : -1; x += sin(yaw) * st; z += cos(yaw) * st; yaw += (R() - .5) * .14; if (x - shoreX(z) > 1) l.push([x + cos(yaw) * s * .1, z - sin(yaw) * s * .1, yaw + s * -.1 + (R() - .5) * .1, 0, .21, .4, d * (.75 + R() * .35), s]); } }
    for (let i = 0; i < 8; i++) { const z = c * 8 + i, f = q => shoreX(q) + 13.2 + 1.3 * sin(q * .09), dx = f(z + 1) - f(z), a = Math.atan2(dx, 1); for (const o of [-.95, .95]) l.push([f(z + .5) + cos(a) * o, z + .5 - sin(a) * o, a, z, .5, hypot(dx, 1) + .02, .8, 2]); } return l; };
  function flush() {
    let n = 0; const put = p => { if (n >= MAXP) return; const i = n++ * 4; for (let k = 0; k < 4; k++) { pa.array[i + k] = p[k]; pb.array[i + k] = p[4 + k]; } }, w = uWin.value;
    if (full) { for (let c = floor(w.y / 8) - 3, e = floor((w.y + WS) / 8) + 3; c <= e; c++) for (const p of cellOf(c)) if (p[0] > w.x - 1 && p[0] < w.x + WS + 1 && p[1] > w.y - 1 && p[1] < w.y + WS + 1) put(p); for (const p of prints) put(p); } else for (const p of pend) put(p);
    pend.length = 0; pa.needsUpdate = pb.needsUpdate = true; pg.instanceCount = n; const old = r.getRenderTarget(), ac = r.autoClear, cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha(); r.autoClear = false; r.setRenderTarget(live); if (full) { r.setClearColor(new THREE.Color().setRGB(.502, 0, 0, THREE.LinearSRGBColorSpace), 1); r.clear(true, false, false); } if (n) r.render(pscene, pcam); r.setRenderTarget(old); r.setClearColor(cc, ca); r.autoClear = ac; full = false;
  }
  const addPrint = p => { prints.length < 700 ? prints.push(p) : (prints[pi] = p, pi = (pi + 1) % 700); pend.push(p); if (pend.length > 500) { full = true; pend.length = 0; } };

  // ---------- ground
  const v = value => ({ value }), uniforms = { crat: v(craters), scor: v(scorch), tSandA: v(sandA), tSandN: v(sandN), tGrain: v(grain), tRip: v(rip), tTramp: v(tramp), tDebA: v(debA), tDebN: v(debN), tSoilA: v(soilA), tSoilN: v(soilN), tMacro: v(macro), tLive: v(live.texture), uWin, uHole: v(new THREE.Vector4(1, -1, 1, -1)), uTint: v(new THREE.Vector3(1, 1, 1)), uDamp: v(1), uRelief: v(1), uWash: v(+(opts.wash || 0)), uTime: v(0) };
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }); mat.defines = { ...mat.defines, STEPS: [0, 7, 12][tier] ?? 7 };
  mat.onBeforeCompile = s => { Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aOff;varying vec3 vW;' + GLSL_H).replace('#include <beginnormal_vertex>', 'vec3 objectNormal=vec3(0.,1.,0.);').replace('#include <begin_vertex>', 'vec3 transformed=vec3(position.x+aOff.x,0.,position.z+aOff.y);transformed.y=sandH(transformed.xz)-position.y*.35;vW=transformed;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + GLSL_H.replace(/float sandH[\s\S]*$/, '') + FRAG_HEAD).replace('#include <map_fragment>', 'diffuseColor.rgb=ground();').replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gRough;').replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);').replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=gAO;reflectedLight.directDiffuse*=mix(1.,gAO,.5);reflectedLight.indirectSpecular*=gAO;'); };
  mat.customProgramCacheKey = () => 'terrain' + tier;
  const lods = [64, 32, 16, 8].map((n, i) => { const m = new THREE.Mesh(chunkGeo(tier ? n : n / (i ? 1 : 2)), mat); m.frustumCulled = false; m.receiveShadow = true; m.name = 'sand' + i; group.add(m); return m; });
  const box = new THREE.Box3(), fr = new THREE.Frustum(), M = new THREE.Matrix4(), cnt = [0, 0, 0, 0];
  function tiles(cam) {
    cam.updateMatrixWorld(); fr.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); cnt.fill(0); const e = cam.matrixWorld.elements, ex = e[12], ez = e[14], z0 = (floor(ez / CH) - NZ / 2) * CH;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const x = X0 + i * CH, z = z0 + j * CH; box.min.set(x, x < -4 ? -4 : x < 16 ? -1.8 : 0, z); box.max.set(x + CH, x < 8 ? 2.2 : x < 24 ? 8 : 13.5, z + CH); if (!fr.intersectsBox(box)) continue;
      const d = hypot(max(x - ex, 0, ex - x - CH), max(z - ez, 0, ez - z - CH)), l = d < 7 ? 0 : d < 24 ? 1 : d < 60 ? 2 : 3, a = lods[l].geometry.attributes.aOff, k = cnt[l]++ * 2; a.array[k] = x; a.array[k + 1] = z; }
    for (let l = 0; l < 4; l++) { const g = lods[l].geometry; g.instanceCount = cnt[l]; g.attributes.aOff.needsUpdate = true; lods[l].visible = cnt[l] > 0; }
  }

  // ---------- clods thrown out of craters, and beach stones
  const lump = det => { const cg = new THREE.IcosahedronGeometry(1, det), P = cg.attributes.position, tv = new THREE.Vector3(); for (let i = 0; i < P.count; i++) { tv.fromBufferAttribute(P, i); const k = 1 + .2 * sin(tv.x * 3.1 + 1) * cos(tv.y * 2.7 + 2) + .13 * sin(tv.z * 6.3 + tv.x * 4.7) + .11 * sin(tv.y * 11 + tv.z * 9 + tv.x * 7) + (det ? .09 * Math.round(2 * sin(tv.x * 5 + tv.z * 4 + tv.y * 6)) : 0); P.setXYZ(i, tv.x * k, tv.y * k * .72, tv.z * k * .88); }
  { const uv = cg.attributes.uv; for (let i = 0; i < P.count; i += 3) { const f = [0, 1, 2].map(j => new THREE.Vector3().fromBufferAttribute(P, i + j)), n = f[1].clone().sub(f[0]).cross(f[2].clone().sub(f[0])), ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z); f.forEach((q, j) => ax > ay && ax > az ? uv.setXY(i + j, q.z * .11, q.y * .11) : ay > az ? uv.setXY(i + j, q.x * .11 + .3, q.z * .11) : uv.setXY(i + j, q.x * .11, q.y * .11 + .6)); } cg.deleteAttribute('normal'); const key = new Map(), acc = new Float32Array(P.count * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), id = i => { const k = [P.getX(i), P.getY(i), P.getZ(i)].map(q => q.toFixed(3)).join(); if (!key.has(k)) key.set(k, i); return key.get(k); };
    for (let i = 0; i < P.count; i += 3) { a.fromBufferAttribute(P, i); b.fromBufferAttribute(P, i + 1).sub(a); c.fromBufferAttribute(P, i + 2).sub(a); b.cross(c); for (let j = 0; j < 3; j++) { const k = id(i + j) * 3; acc[k] += b.x; acc[k + 1] += b.y; acc[k + 2] += b.z; } } const nn = new Float32Array(P.count * 3); for (let i = 0; i < P.count; i++) { const k = id(i) * 3; tv.set(acc[k], acc[k + 1], acc[k + 2]).normalize().toArray(nn, i * 3); } cg.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); } return cg; }, cg = lump(tier ? 2 : 1);
  const PER = tier ? 40 : 26, clodM = new THREE.MeshStandardMaterial({ map: soilA, roughness: .95 }), clods = new THREE.InstancedMesh(cg, clodM, NC * PER), Q = new THREE.Quaternion(), E = new THREE.Euler(), sc = new THREE.Vector3(), po = new THREE.Vector3(), col = new THREE.Color(); clods.castShadow = clods.receiveShadow = true; clods.frustumCulled = false; group.add(clods);
  const stoneM = new THREE.MeshStandardMaterial({ map: debA, roughness: .8 }), NST = tier ? 420 : 200, stones = new THREE.InstancedMesh(lump(0), stoneM, NST); stones.receiveShadow = true; stones.castShadow = tier > 1; stones.frustumCulled = false; group.add(stones);
  const inHole = (x, z, m = 0) => { const h = uniforms.uHole.value; return h.y > h.x && x > h.x - m && x < h.y + m && z > h.z - m && z < h.w + m; };
  function placeClods() { let n = 0; craters.forEach((c, i) => { if (c.w <= 0) return; const R = rng((c.x * 131 + c.y * 977) | 0); for (let k = 0; k < PER; k++) { const a = R() * PI * 2, d = c.z * (.72 + R() ** 1.7 * 1.7), x = c.x + sin(a) * d, z = c.y + cos(a) * d, s = (.03 + R() ** 2.5 * .13) * min(1.4, c.z / 1.6); po.set(x, height(x, z) + s * .12, z); M.compose(po, Q.setFromEuler(E.set(R() * 6, R() * 6, R() * 6)), sc.set(s * (.8 + R() * .5), inHole(x, z, .1) ? 0 : s, s)); clods.setMatrixAt(n, M); clods.setColorAt(n++, col.setScalar(.45 + R() * .6)); } }); clods.count = n; clods.visible = n > 0; clods.instanceMatrix.needsUpdate = true; if (clods.instanceColor) clods.instanceColor.needsUpdate = true; }

  // ---------- marram grass
  function tuftGeo(planes, seg) { const p = [], u = [], nn = [], id = []; for (let k = 0; k < planes; k++) { const a = k / planes * PI, c = cos(a), s = sin(a), o = (k % 2 ? 1 : -1) * .07; for (let j = 0; j <= seg; j++) for (const q of [-1, 1]) { const t = j / seg, b = o + o * 2.4 * t * t, x = q * .5; p.push(x * c + b * s, t, x * s - b * c); u.push(q * .5 + .5, 1 - t); nn.push(x * c * .9, 1, x * s * .9); } const f = k * (seg + 1) * 2; for (let j = 0; j < seg; j++) { const i = f + j * 2; id.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setIndex(id); return g; }
  const gu = { uTime: uniforms.uTime, uWind: v(new THREE.Vector3(1.2, 0, .4)), uSun: v(new THREE.Vector3(0, 1, 0)), uSunC: v(new THREE.Color(0, 0, 0)) };
  const sway = s => { Object.assign(s.uniforms, gu); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;uniform vec3 uWind;varying float vT;').replace('#include <uv_vertex>', '#include <uv_vertex>\n{float k=floor(fract(sin(dot(instanceMatrix[3].xz,vec2(12.9,78.2)))*4375.5)*4.);vec2 q=vec2((uv.x*.94+.03+k)*.25,uv.y);\n#ifdef USE_MAP\nvMapUv=q;\n#endif\n}').replace('#include <project_vertex>', `vT=position.y;{vec3 b=instanceMatrix[3].xyz;float t=position.y*position.y,w=length(uWind.xz)+.001,ph=dot(b.xz,uWind.xz/w)*.55;float gust=.5+.5*sin(uTime*1.15-ph)*sin(uTime*.43-ph*.31+1.7);float am=t*(.05+.075*w*gust+.018*sin(uTime*5.3+b.x*7.+b.z*5.)*w);vec3 d=vec3(uWind.x/w,0.,uWind.z/w)*am;d.y=-.5*am*am;transformed+=transpose(mat3(instanceMatrix))*d/dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz)*length(instanceMatrix[1].xyz);}\n#include <project_vertex>`); };
  const grassM = new THREE.MeshStandardMaterial({ map: marram, alphaTest: .42, side: THREE.DoubleSide, roughness: .72 }); grassM.onBeforeCompile = s => { sway(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSun,uSunC;varying float vT;').replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;')
    .replace('#include <alphatest_fragment>', 'diffuseColor.a*=1.+max(0.,.5*log2(max(1e-6,max(dot(dFdx(vMapUv*vec2(1024.,512.)),dFdx(vMapUv*vec2(1024.,512.))),dot(dFdy(vMapUv*vec2(1024.,512.)),dFdy(vMapUv*vec2(1024.,512.)))))))*.1;\n#include <alphatest_fragment>')
    .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=.35+.65*vT;reflectedLight.directDiffuse*=.45+.55*vT;reflectedLight.directDiffuse+=diffuseColor.rgb*uSunC*pow(max(0.,dot(normalize(vViewPosition),-(viewMatrix*vec4(uSun,0.)).xyz)),3.)*.16*vT;'); };
  const grassD = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: marram, alphaTest: .42, side: THREE.DoubleSide }); grassD.onBeforeCompile = sway;
  const GN = [tier ? 620 : 240, tier ? 3000 : 900], grass = [tuftGeo(4, 4), tuftGeo(2, 2)].map((g, i) => { const m = new THREE.InstancedMesh(g, grassM, GN[i]); m.customDepthMaterial = grassD; m.castShadow = !i && tier > 0; m.receiveShadow = true; m.frustumCulled = false; group.add(m); return m; });
  const clear = opts.clear || [{ x: 14, z: 0, r: 7 }], dens = opts.grass ?? 1; let dirty = true, gx = 1e9, gz = 1e9;
  function plant(ex, ez) { gx = ex; gz = ez; const k = [0, 0]; let ns = 0; const c0 = floor(ez / 8);
    for (let o = 0; o < 19; o++) { const c = c0 + (o % 2 ? -1 : 1) * (o + 1 >> 1), R = rng(c * 104729 + 5);
      for (let i = 0; i < 330; i++) { const z = (c + R()) * 8, s = 21 + R() ** .85 * 34, x = shoreX(z) + s, q = R(), a = R() * 6.3, h = R(), t = R(), n = .5 + .5 * sin(x * .55 + sin(z * .31) * 2) * cos(z * .47 + sin(x * .23) * 2); if (q > dens * sm(20.5, 33, s) * (.12 + 1.1 * n * n) + (n > .8 ? .1 * dens : 0)) continue;
        if (inHole(x, z, .4) || clear.some(b => hypot(x - b.x, z - b.z) < b.r) || craters.some(b => b.w > 0 && hypot(x - b.x, z - b.y) < b.z * 1.35)) continue; const l = hypot(x - ex, z - ez) < 26 && k[0] < GN[0] ? 0 : 1; if (k[l] >= GN[l]) continue; const H = (.55 + .6 * h) * (.75 + .35 * n), W = H * (.85 + .5 * t);
        po.set(x, height(x, z) - .04, z); M.compose(po, Q.setFromEuler(E.set((h - .5) * .2, a, (t - .5) * .2)), sc.set(W, H, W)); const m = grass[l]; m.setMatrixAt(k[l], M); m.setColorAt(k[l]++, col.setRGB(1.05 + .4 * t, 1 + .24 * h, .95 + .3 * q)); }
      for (let i = 0; i < 24 && ns < NST; i++) { const z = (c + R()) * 8, w = R() < .7, x = shoreX(z) + (w ? 8.4 + (R() - .5) * 2.4 : 1 + R() * 26), s = .012 + R() ** 4 * .06; po.set(x, height(x, z) + s * .1, z); M.compose(po, Q.setFromEuler(E.set(R() - .5, R() * 6, R() - .5)), sc.set(s * 1.3, inHole(x, z, .1) ? 0 : s * .8, s)); stones.setMatrixAt(ns, M); stones.setColorAt(ns++, col.setScalar(.8 + R() * .9)); } }
    grass.forEach((m, i) => { m.count = k[i]; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }); stones.count = ns; stones.instanceMatrix.needsUpdate = true; if (stones.instanceColor) stones.instanceColor.needsUpdate = true; }

  const eye = new THREE.Vector3(), fwd = new THREE.Vector3(), sd = new THREE.Vector3();
  function update(dt, s = {}) {
    const cam = ctx.camera; uniforms.uTime.value = s.t ?? uniforms.uTime.value + dt; cam.updateWorldMatrix(true, false); eye.setFromMatrixPosition(cam.matrixWorld); const e = cam.matrixWorld.elements; fwd.set(-e[8], 0, -e[10]); fwd.lengthSq() > .01 ? fwd.normalize() : fwd.set(-1, 0, 0);
    if (s.wind) gu.uWind.value.copy(s.wind); const n = hypot(gu.uWind.value.x, gu.uWind.value.z); if (n > 3) gu.uWind.value.multiplyScalar(3 / n); // sway is tuned for 0..3
    if (ctx.sun) { gu.uSun.value.copy(ctx.sun.position); if (ctx.sun.target) gu.uSun.value.sub(sd.copy(ctx.sun.target.position)); gu.uSun.value.normalize(); gu.uSunC.value.copy(ctx.sun.color).multiplyScalar(ctx.sun.intensity); }
    const w = uWin.value, cx = eye.x + fwd.x * WS * .3 - WS / 2, cz = eye.z + fwd.z * WS * .3 - WS / 2; if (hypot(cx - w.x, cz - w.y) > 5) { const px = WS / RES; w.x = floor(cx / px) * px; w.y = floor(cz / px) * px; full = true; }
    if (full || pend.length) flush(); if (dirty) { placeClods(); plant(eye.x, eye.z); dirty = false; } else if (hypot(eye.x - gx, eye.z - gz) > 6) plant(eye.x, eye.z); tiles(cam);
  }
  function crater(x, z, rr, depth = rr * .44) { craters[ci].set(x, z, rr, depth); ci = (ci + 1) % NC; dirty = true; }
  return { group, update, height, shoreX, uniforms, crater, addCrater: crater, addScorch(x, z, rr, k = 1) { scorch[si].set(x, z, rr, k); si = (si + 1) % NS; }, addFootprint(x, z, yaw = 0, o = {}) { addPrint([x, z, yaw, 0, .21, .4, o.depth ?? .8, (o.side ?? 1) < 0 ? -1 : 1]); }, addTrack(x0, z0, x1, z1, wd = .4) { addPrint([(x0 + x1) / 2, (z0 + z1) / 2, Math.atan2(x1 - x0, z1 - z0), 0, wd * 1.28, hypot(x1 - x0, z1 - z0) + .02, .8, 2]); },
    setHole(h) { h ? uniforms.uHole.value.set(h.x0, h.x1, h.z0, h.z1) : uniforms.uHole.value.set(1, -1, 1, -1); dirty = true; },
    reset() { for (const c of [...craters, ...scorch]) c.set(0, 9999, 1, 0); prints.length = pend.length = 0; pi = ci = si = 0; full = dirty = true; }, dispose() { live.dispose(); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); } };
}
