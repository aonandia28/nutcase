// SEA: ocean, breakers, wash, wakes, spray. 2 draw calls (one mesh + one Points). World space, still water y = 0 at x = shoreX(z).
// create(ctx,{tier}) -> { group, update(dt, s),
//   surface(x,z,t?) / waveHeight(x,z,t?)  water height for floating things (t defaults to the sea's own clock, which follows s.t)
//   normalAt(x,z,out:Vector3)             water normal, to pitch and roll boats
//   addWake(x,z,vx,vz,width=3,k=1)        call every frame for each moving hull: foam trail + bow and stern waves
//   addSplash(x,z,size=1)                 ring + foam + spray column (shell or bomb in the water)
//   ring(x,z,size=1)                      ring + foam + a small crown only (when vfx draws its own column)
//   swashS(z,t?)                          s = x - shoreX(z) of the moving wash edge
//   uniforms: deep, shallow, foamC (albedo colors), glow (crest scatter color), chop (ripple strength), foamK (foam amount), mist (spray tint multiplier) }
// The wash film and the wet-sand sheen are drawn on top of sand(x,z) up to s = +9; terrain only paints static damp sand.
// GLSL waves() and JS waves() below are the same maths: change both together.
import * as THREE from 'three';
const { sin, cos, exp, min, max, floor, sqrt, abs, PI, random } = Math, sat = v => v < 0 ? 0 : v > 1 ? 1 : v, mix = (a, b, k) => a + (b - a) * k, ss = (a, b, v) => { const k = sat((v - a) / (b - a)); return k * k * (3 - 2 * k); };
export const shoreX = z => -8 - 2.5 * sin(z * 0.045) - 1.2 * sin(z * 0.11 + 1);
const sandS = (s, x, z) => s * 0.055 + 0.05 * sin(x * 0.9 + sin(z * 0.6) * 2) + (s > 9 ? 0.225 * ss(9, 24, s) * (sin(x * 0.5 + z * 0.3) + sin(z * 0.4)) : 0);
// open sea: dirX, dirZ, wavelength, amplitude (all roll toward the beach)
const G = [[0.97, 0.24, 31, 0.34], [0.93, -0.37, 19, 0.22], [0.8, 0.6, 12, 0.13], [0.72, -0.69, 7.3, 0.06], [0.99, 0.1, 4.7, 0.035]].map(([a, b, l, h]) => { const k = 2 * PI / l; return [a * k, b * k, sqrt(9.8 * k), h]; });
const TW = 6.5; // seconds between breakers
const o = { dx: 0, y: 0, R: 0 }; // result of waves()
function waves(s, z, t) {
  const k0 = floor(t / TW); let dx = 0, y = 0, R = -3;
  for (let k = 0; k < 4; k++) {
    const id = k0 - k, h = 0.5 + 0.5 * sin(id * 2.399), nz = sin(z * 0.07 + id * 2.1) + 0.6 * sin(z * 0.17 + id * 4.7), a = max(t - id * TW - 0.35 * nz, 0), ac = min(a, 16.1), sc = -52 + 5 * ac - 0.11 * ac * ac;
    const Hk = (1.05 + 0.55 * h) * (0.85 + 0.15 * sin(z * 0.05 + id * 3)), d = sc + 14.5 - 1.6 * sin(z * 0.045 + id * 2.7) - 0.9 * sin(z * 0.13 + id * 1.3), brk = ss(2.4, 4.5, d);
    const H = Hk * mix(0.15 + 0.85 * ss(-52, -20, sc), 0.55 * Math.pow(sat(-sc / 11), 0.7) + 0.05, brk) * ss(0, 3, a) * (1 - ss(16, 17.5, a)), st = ss(-7, 0, d), q = s - sc, L = q < 0 ? mix(4.5, 2.6, st) : mix(mix(4.5, 1, st), 0.65, brk), e = exp(-min(abs(q / L), 20)), c = 2 * e / (1 + e * e);
    y += H * c * c;
    const tau = a - 15.2; if (tau > 0) { const Rk = 3.2 + 3 * h + 0.7 * nz, r = tau < 2.4 ? mix(-1, Rk, sin(tau / 2.4 * PI / 2)) : mix(Rk, -1.5, min(1, ((tau - 2.4) / 4) ** 2)); R = max(R, r + 0.3 * sin(z * 0.37 + id * 1.7) + 0.13 * sin(z * 0.9 + id)); }
  }
  o.dx = dx; o.y = y; o.R = R; return o;
}
const COMMON = `uniform float uT;float shoreX(float z){return -8.-2.5*sin(z*.045)-1.2*sin(z*.11+1.);}`;
const VERT = COMMON + `
uniform sampler2D tSim;uniform vec4 simR;uniform vec4 G[5];
varying vec3 vSN,vSW;varying vec2 vG;varying vec4 vA,vB;
float gR,gW,gU,gFoam,gFace,gCrest,gLip;
float sandS(float s,float x,float z){return s*.055+.05*sin(x*.9+sin(z*.6)*2.)+.225*smoothstep(9.,24.,s)*(sin(x*.5+z*.3)+sin(z*.4));}
vec2 bez(vec2 a,vec2 b,vec2 c,float u){return mix(mix(a,b,u),mix(b,c,u),u);}
vec2 waves(float s,float z,float t){
 float k0=floor(t/${TW});vec2 D=vec2(0.);gR=-3.;gW=1.2;gU=0.;gFoam=0.;gFace=0.;gLip=0.;
 for(int k=0;k<4;k++){
  float id=k0-float(k),h=.5+.5*sin(id*2.399),nz=sin(z*.07+id*2.1)+.6*sin(z*.17+id*4.7),a=max(t-id*${TW}-.35*nz,0.),ac=min(a,16.1),sc=-52.+5.*ac-.11*ac*ac;
  float Hk=(1.05+.55*h)*(.85+.15*sin(z*.05+id*3.)),d=sc+14.5-1.6*sin(z*.045+id*2.7)-.9*sin(z*.13+id*1.3),brk=smoothstep(2.4,4.5,d),live=smoothstep(0.,3.,a)*(1.-smoothstep(16.,17.5,a));
  float H=Hk*mix(.15+.85*smoothstep(-52.,-20.,sc),.55*pow(clamp(-sc/11.,0.,1.),.7)+.05,brk)*live,st=smoothstep(-7.,0.,d),q=s-sc;
  float L=q<0.?mix(4.5,2.6,st):mix(mix(4.5,1.,st),.65,brk),e=exp(-min(abs(q/L),20.)),c=2.*e/(1.+e*e),y=H*c*c;
  float w=2.1*H,p=q/max(w,.01),bl=smoothstep(-.3,.9,d)*(1.-smoothstep(2.9,4.3,d));
  if(p>0.&&p<1.&&bl>0.){float u=clamp(d/3.1,.05,1.);vec2 T=vec2(1.5*H*u,H*(1.-.93*u*u)),hol=vec2(-.12*H,.46*H),P;
   if(p<.42){float v=p/.42;P=vec2(T.x*v,mix(H,T.y,v*v));}
   else if(p<.7)P=bez(T,vec2(T.x*.42,mix(T.y,H*.93,.8)),hol,(p-.42)/.28);
   else P=bez(hol,vec2(-.02*w,.02*H),vec2(w,0.),(p-.7)/.3);
   D.x+=bl*(P.x-q);y=mix(y,P.y,bl);gLip=max(gLip,bl*smoothstep(.16,.36,p)*(1.-smoothstep(.46,.6,p)));}
  float b2=smoothstep(2.5,4.,d)*live;
  y*=1.+b2*.42*(sin(z*2.1+id*3.+t*1.3)*sin(q*2.7-z*.8+id)+.6*sin(z*3.7-q*3.3-t*2.1))*smoothstep(-5.,-.5,q);
  D.y+=y;
  gFoam=max(gFoam,b2*(q<0.?mix(1.,.9,smoothstep(4.,9.,d))*exp(q/6.5):1.-smoothstep(L*1.3,L*2.6,q)));
  gFoam=max(gFoam,.55*smoothstep(-2.5,.5,d)*exp(-q*q*(q>0.?14.:3.))*live);
  gFace=max(gFace,live*st*smoothstep(.15,1.,y/max(Hk,.1))*(q>-1.2?1.:exp(q+1.2)));
  float tau=a-15.2;if(tau>0.){float Rk=3.2+3.*h+.7*nz,wob=.3*sin(z*.37+id*1.7)+.13*sin(z*.9+id),r=(tau<2.4?mix(-1.,Rk,sin(tau/2.4*1.5708)):mix(Rk,-1.5,min(1.,(tau-2.4)*(tau-2.4)/16.)))+wob;
   if(r>gR){gR=r;gU=1.-smoothstep(1.6,3.,tau);}gW=max(gW,tau<2.4?r:Rk+wob-.3*(tau-2.4));}
 }return D;}
vec3 surf(float s,float z0,float cell,float t){
 float x0=s+shoreX(z0),off=mix(.12,1.,smoothstep(-8.,-48.,s));vec3 P=vec3(x0,0.,z0);
 for(int i=0;i<5;i++){vec4 g=G[i];float k=length(g.xy),f=g.w*off*(1.-smoothstep(.16,.42,cell*k/6.2832)),ph=dot(g.xy,vec2(x0,z0))-g.z*t;P.y+=f*cos(ph);P.xz-=g.xy/k*f*sin(ph)*.9;}
 gCrest=P.y;vec2 D=waves(s,z0,t);P.x+=D.x;P.y+=D.y;
 vec2 suv=(vec2(x0,z0)-simR.xy)*simR.z;if(suv.x>0.&&suv.x<1.&&suv.y>0.&&suv.y<1.)P.y+=(texture2D(tSim,suv).g-.50196)*1.6;
 float e=gR-s,sd=sandS(s+D.x,P.x,P.z),th=e>0.?.02+.05*clamp(e/3.,0.,1.)+.09*gU*exp(-(e-.45)*(e-.45)*3.):.014;
 if(s>-7.)P.y=max(P.y,sd+th*smoothstep(-7.,-4.,s));return P;}
`;
const VMAIN = `float S=position.x,Z=position.z+uZ,C=position.y;
 vec3 Pz=surf(S,Z+.18,C,uT),Px=surf(S+.05,Z,C,uT),P0=surf(S,Z,C,uT);
 vec3 objectNormal=normalize(cross(Pz-P0,Px-P0));if(P0.x+1e3!=P0.x+1e3)objectNormal=vec3(0.,1.,0.);
 vSN=objectNormal;vSW=P0;vG=vec2(S,Z);vA=vec4(gFoam,gFace,gCrest,gLip);vB=vec4(gR-S,gW-S,P0.y-sandS(S,P0.x,P0.z),gU);`;
const FRAG = COMMON + `
uniform sampler2D tRip,tFoam,tSim;uniform vec4 simR;uniform vec3 deep,shallow,foamC,glow;uniform float chop,foamK;
varying vec3 vSN,vSW;varying vec2 vG;varying vec4 vA,vB;float sF,sAl,sWet,sBub;vec3 sN;`;
// surface description: replaces the diffuse / roughness / normal steps of MeshStandardMaterial
const FMAP = `
 float dist=length(vViewPosition),s=vG.x;vec2 g=vG,wx=vec2(vSW.x,vG.y);
 vec3 r1=texture2D(tRip,g/8.7-uT*vec2(.055,.012)).xyz,r2=texture2D(tRip,g.yx/vec2(3.3,-3.3)+uT*vec2(.02,-.09)).yxz,r3=texture2D(tRip,g/57.+vec2(-uT*.013,.37)).xyz;r2.y=1.-r2.y;
 vec4 fo=texture2D(tFoam,g/6.3+vec2(-.004*uT,0.)+(r1.xy-.5)*.018);vec3 fp=texture2D(tFoam,wx/23.+.3).rgb;vec3 fine=texture2D(tFoam,g/1.45).rgb;
 vec2 suv=(wx-simR.xy)*simR.z;float wk=all(greaterThan(suv,vec2(0.)))&&all(lessThan(suv,vec2(1.)))?texture2D(tSim,suv).r:0.;
 float open_=smoothstep(-14.,-30.,s),e=vB.x+(fp.b-.5)*.55+(fo.b-.5)*.18,wet=vB.y+(fp.b-.5)*1.1;
 if(e<0.&&wet<0.)discard;
 float cov=vA.x;                                             // breakers
 cov=max(cov,(.30+.34*fp.b)*smoothstep(-27.,-15.,s)*(1.-smoothstep(-1.5,1.5,s)));  // lacing left in the surf zone
 cov=max(cov,.95*smoothstep(.58,.92,r3.z*.42+fp.b*.3+vA.z*.6)*open_);              // whitecaps on open crests
 cov=max(cov,wk);
 if(s>-2.5){float sw=smoothstep(-2.5,0.,s);cov=mix(cov,max(cov*.5,.26+.30*fp.b+.25*vB.w),sw);cov=max(cov,sw*(1.-smoothstep(.04,.5+.7*vB.w,e))*(.75+.3*vB.w));}
 cov=clamp(cov*foamK,0.,1.);
 float la=mix(fo.r,fine.r,.28),lo=1.-cov*1.12;sF=cov<.02?0.:smoothstep(lo,lo+.24,la);sF=max(sF,vA.w*smoothstep(.15,.6,fine.r+.25));
 sBub=mix(fine.g,.6,smoothstep(12.,45.,dist));
 sWet=e<0.?1.:0.;float dp=max(vB.z,0.);
 float dep=sat_(dp/1.6);vec3 body=mix(shallow,deep,smoothstep(0.,1.,dep)*smoothstep(-4.,-30.,s)*.6+.4*smoothstep(-20.,-60.,s));
 sAl=1.-exp(-dp*5.);sAl=max(sAl,.16);
 if(sWet>.5){sF=smoothstep(.93,.99,fo.r)*.5*smoothstep(1.5,.0,wet)*step(.0,wet);sAl=.30*smoothstep(0.,1.3,wet);body=vec3(.035,.03,.022);}
 vec3 fc=foamC*mix(.66,1.08,sBub)*mix(.82,1.04,r1.z)*mix(.8,1.,smoothstep(0.,.5,sF));
 diffuseColor=vec4(mix(body,fc,sF),1.);sAl=mix(sAl,.98,sF);
 float ck=chop*(sWet>.5?.10:mix(.32,1.,smoothstep(.02,.5,dp)));
 vec2 sl=((r1.xy-.50196)*1.0+(r2.xy-.50196)*.75)*ck+(r3.xy-.50196)*ck*1.5*open_;
 sN=normalize(vSN+vec3(-sl.x,0.,-sl.y)*(1.+.5*sF)+vec3((fine.g-.55)*.9,0.,(fo.g-.55)*.9)*sF);
 vec3 vv=normalize(cameraPosition-vSW);float nv=dot(sN,vv);if(nv<.03)sN=normalize(sN+vv*(.03-nv));`;
export async function create(ctx, opts = {}) {
  const base = ctx.base ?? '/', tier = opts.tier ?? ctx.tier ?? 1, A = base + 'assets/sea/', scene = ctx.scene, cam = ctx.camera;
  const [tRip, tFoam, tSpray] = await Promise.all(['ripples', 'foam', 'spray'].map(n => ctx.tex(A + n + '.webp', { repeat: 1 }))); tRip.anisotropy = tFoam.anisotropy = 4;
  const group = new THREE.Group(); group.name = 'sea';
  // ---------------------------------------------------------------- wake and ring field: small wave equation on the CPU
  const N = 160, CELL = 0.9, SX = -132; let simZ = 0, simAcc = 0, calm = 0; const F = new Float32Array(N * N), Hh = new Float32Array(N * N), Hv = new Float32Array(N * N), Fb = new Float32Array(N * N), px = new Uint8Array(N * N * 2).fill(0); for (let i = 1; i < px.length; i += 2) px[i] = 128;
  const tSim = new THREE.DataTexture(px, N, N, THREE.RGFormat, THREE.UnsignedByteType); tSim.minFilter = tSim.magFilter = THREE.LinearFilter; tSim.needsUpdate = true;
  const z0Of = z => (floor(z / CELL) - N / 2) * CELL; simZ = z0Of(cam.position.z);
  function splat(x, z, r, foam, vel, hgt = 0) { const cx = (x - SX) / CELL - 0.5, cz = (z - simZ) / CELL - 0.5, R = r / CELL + 1; if (cx < 2 || cz < 2 || cx > N - 3 || cz > N - 3) return; calm = 0; for (let j = max(1, floor(cz - R)); j <= min(N - 2, cz + R); j++) for (let i = max(1, floor(cx - R)); i <= min(N - 2, cx + R); i++) { const d = ((i - cx) ** 2 + (j - cz) ** 2) / (R * R); if (d > 1) continue; const w = (1 - d) * (1 - d), k = j * N + i; F[k] = max(F[k], min(1, foam * min(1, w * 1.8))); Hv[k] += vel * w; Hh[k] += hgt * w; } }
  function simStep() {
    if (calm > 260) return false; calm++;
    for (let j = 1; j < N - 1; j++) for (let k = j * N + 1, e = j * N + N - 1; k < e; k++) { Hv[k] = (Hv[k] + 0.03 * (Hh[k - 1] + Hh[k + 1] + Hh[k - N] + Hh[k + N] - 4 * Hh[k])) * 0.986; Fb[k] = (F[k] * 0.92 + 0.02 * (F[k - 1] + F[k + 1] + F[k - N] + F[k + N])) * 0.9945 - 0.0006; }
    for (let j = 1; j < N - 1; j++) for (let k = j * N + 1, e = j * N + N - 1; k < e; k++) { const f = Fb[k]; F[k] = f < 0 ? 0 : f; const h = Hh[k] = (Hh[k] + Hv[k]) * 0.997; px[k * 2] = F[k] * 255; px[k * 2 + 1] = max(0, min(255, 128 + h * 159)); }
    return true;
  }
  function scroll(cz) { const want = z0Of(cz), n = Math.round((want - simZ) / CELL); if (abs(n) < 16) return; simZ += n * CELL; for (const a of [F, Hh, Hv]) { if (abs(n) >= N) { a.fill(0); continue; } if (n > 0) { a.copyWithin(0, n * N); a.fill(0, (N - n) * N); } else { a.copyWithin(-n * N, 0, (N + n) * N); a.fill(0, 0, -n * N); } } for (let k = 0; k < N * N; k++) { px[k * 2] = F[k] * 255; px[k * 2 + 1] = max(0, min(255, 128 + Hh[k] * 159)); } calm = 0; tSim.needsUpdate = true; }
  // ---------------------------------------------------------------- the water sheet: rows follow the shoreline, dense where waves break
  const q = opts.q ?? (tier >= 2 ? 0.8 : tier < 1 ? 1.6 : 1), gr = tier >= 2 ? 1.05 : tier < 1 ? 1.1 : 1.065, sv = [], zv = [], DZ = 0.5 * q;
  for (let s = 9.6; s > 0; s -= 0.32 * q) sv.push(s); for (let s = 0; s > -8; s -= 0.25 * q) sv.push(s); for (let s = -8; s > -19; s -= 0.115 * q) sv.push(s); for (let s = -19, d = 0.16 * q; s > -950; s -= d, d *= gr) sv.push(s);
  { const half = []; for (let z = 0, d = DZ; z < 950; z += d) { half.push(z); if (z > 20) d *= gr; } zv.push(...half.slice(1).reverse().map(z => -z), ...half); }
  const ns = sv.length, nz = zv.length, pos = new Float32Array(ns * nz * 3), idx = new Uint32Array((ns - 1) * (nz - 1) * 6);
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < ns; i++, k += 3) { pos[k] = sv[i]; pos[k + 1] = max(i ? sv[i - 1] - sv[i] : 0, j ? zv[j] - zv[j - 1] : 0); pos[k + 2] = zv[j]; }
  for (let i = 0, k = 0; i < ns - 1; i++) for (let j = 0; j < nz - 1; j++) { const a = j * ns + i, b = a + 1, c = a + ns, d = c + 1; idx.set([a, b, c, b, d, c], k); k += 6; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const uniforms = { uT: { value: 0 }, uZ: { value: 0 }, tSim: { value: tSim }, simR: { value: new THREE.Vector4(SX, simZ, 1 / (N * CELL), 0) }, G: { value: G.map(g => new THREE.Vector4(...g)) }, tRip: { value: tRip }, tFoam: { value: tFoam }, deep: { value: new THREE.Color(0.010, 0.034, 0.038) }, shallow: { value: new THREE.Color(0.040, 0.064, 0.054) }, foamC: { value: new THREE.Color(0.86, 0.88, 0.87) }, glow: { value: new THREE.Color(0.026, 0.098, 0.082) }, chop: { value: 0.62 }, foamK: { value: 1 }, mist: { value: new THREE.Color(1, 1, 1) } };
  const mat = new THREE.MeshStandardMaterial({ transparent: true, premultipliedAlpha: true, roughness: 0.1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }); mat.customProgramCacheKey = () => 'sea';
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uZ;' + VERT).replace('#include <beginnormal_vertex>', VMAIN).replace('#include <begin_vertex>', 'vec3 transformed=P0;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n#define sat_(x) clamp(x,0.,1.)\n' + FRAG)
      .replace('#include <map_fragment>', FMAP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=sWet>.5?mix(.34,.16,smoothstep(0.,2.5,wet)):mix(.07+.17*smoothstep(15.,160.,dist),.85,sF);')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(sN,0.)).xyz);')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor=vec3(.021);material.specularF90=mix(1.,.15,sF);')
      .replace('#include <opaque_fragment>', `
 vec3 sunL=vec3(0.),sunD=vec3(0.,1.,0.);
 #if NUM_DIR_LIGHTS>0
 sunL=directionalLights[0].color;sunD=(vec4(directionalLights[0].direction,0.)*viewMatrix).xyz;
 #endif
 vec3 amb=reflectedLight.indirectDiffuse/max(diffuseColor.rgb,vec3(.004));
 float thin=sat_(vA.y*1.1+max(vA.z,0.)*.9*open_),back=pow(sat_(dot(-vv,normalize(vec3(sunD.x,sunD.y*.35,sunD.z)))),3.);
 vec3 sss=glow*thin*(1.-sF)*(amb*1.5+sunL*(.10+.55*back))*(sWet>.5?0.:1.);
 float fres=.02+.98*pow(1.-sat_(dot(sN,vv)),5.);sAl=max(sAl,.7*fres*(1.-sWet)+sWet*.85*fres*smoothstep(0.,1.3,wet));
 vec3 sp=totalSpecular*(sWet>.5?.8*smoothstep(0.,1.3,wet):smoothstep(0.,.25,e));
 vec3 wrap=foamC*sF*(sunL*.055+amb*.12)*(.6+.4*sBub);
 gl_FragColor=vec4(totalDiffuse+wrap+sss+sp/max(sAl,.05),sAl);`);
  };
  const sea = new THREE.Mesh(geo, mat); sea.frustumCulled = false; sea.receiveShadow = true; sea.renderOrder = -1; sea.name = 'seaSheet'; group.add(sea);
  // ---------------------------------------------------------------- spray
  const NP = tier < 1 ? 180 : 420, P = Array.from({ length: NP }, () => ({ l: 0, L: 1, x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, a: 0, b: 0, al: 0, s: 0, g: 9 })), pp = new Float32Array(NP * 3), pa = new Float32Array(NP * 4); let head = 0;
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pp, 3).setUsage(THREE.DynamicDrawUsage)); pg.setAttribute('d', new THREE.BufferAttribute(pa, 4).setUsage(THREE.DynamicDrawUsage));
  const pu = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, L: { value: new THREE.Color() }, H: { value: 800 } }]); pu.map.value = tSpray;
  const spray = new THREE.Points(pg, new THREE.ShaderMaterial({ uniforms: pu, transparent: true, depthWrite: false, fog: true, vertexShader: `attribute vec4 d;uniform float H;varying vec3 vD;
#include <fog_pars_vertex>
void main(){vD=d.yzw;vec4 mvPosition=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;gl_PointSize=d.y<.004?0.:min(d.x*H*projectionMatrix[1][1]*.5/max(-mvPosition.z,.1),500.);
#include <fog_vertex>
}`, fragmentShader: `uniform sampler2D map;uniform vec3 L;varying vec3 vD;
#include <common>
#include <fog_pars_fragment>
void main(){vec2 c=gl_PointCoord-.5;float a=vD.z,cs=cos(a),sn=sin(a);c=mat2(cs,sn,-sn,cs)*c;if(max(abs(c.x),abs(c.y))>.495)discard;float s=floor(vD.y+.5);float m=texture2D(map,(c+.5+vec2(mod(s,2.),floor(s/2.)))*.5).g;gl_FragColor=vec4(L*(.8+.35*m),m*vD.x);if(gl_FragColor.a<.004)discard;
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
}` })); spray.frustumCulled = false; spray.renderOrder = 2; spray.name = 'seaSpray'; group.add(spray);
  function emit(x, y, z, vx, vy, vz, a, b, al, L, g = 9) { const p = P[head]; head = (head + 1) % NP; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.a = a; p.b = b; p.al = al; p.l = p.L = L; p.s = floor(random() * 4); p.r = random() * 6; p.g = g; }
  let T = 0, em = 0; const R2 = () => random() * 2 - 1;
  function breakSpray(dt, wind) {
    em += dt * (tier < 1 ? 45 : 110); const cz = cam.position.z;
    while (em > 1) { em--; const z = cz + R2() * R2() * 60 + R2() * 12, k0 = floor(T / TW), id = k0 - 1 - floor(random() * 2), nz = sin(z * 0.07 + id * 2.1) + 0.6 * sin(z * 0.17 + id * 4.7), a = T - id * TW - 0.35 * nz; if (a < 4 || a > 15.4) continue;
      const sc = -52 + 5 * a - 0.11 * a * a, d = sc + 14.5 - 1.6 * sin(z * 0.045 + id * 2.7) - 0.9 * sin(z * 0.13 + id * 1.3), x = sc + shoreX(z), v = 5 - 0.22 * a, H = (1.05 + 0.55 * (0.5 + 0.5 * sin(id * 2.399)));
      if (d > 2.3 && d < 4.6) { const u = random(); emit(x + 1.3 * H + R2() * 0.4, 0.15 + random() * 0.4, z, v * 0.7 + random() * 1.4, 1.6 + u * 3.2, R2() * 0.8, 0.5, 1.5 + u * 1.2, 0.75, 0.65 + u * 0.55, 8); }
      else if (d > -2.2 && d < 2.3) { if (random() < 0.45) emit(x + 0.2, H * 0.97, z, v * 0.4 + wind.x, 0.5 + random() * 0.8, wind.z + R2() * 0.3, 0.25, 1.3, 0.34, 0.7 + random() * 0.4, 2.5); }
      else if (d >= 4.6 && random() < 0.5) emit(x + 0.5, 0.3 + random() * 0.25, z, v + random(), 0.7 + random() * 1.3, R2() * 0.5, 0.3, 0.95, 0.5, 0.5 + random() * 0.3, 8); }
  }
  function column(x, z, k, n) { const y = surface(x, z), q = sqrt(k); for (let i = 0; i < n; i++) { const u = random(), an = random() * 6.28, r = random(), low = i % 3 === 0, w = low ? 2.6 : 0.35 + r * 1.1; emit(x + cos(an) * r * k * 0.5, y + u * k * 0.3, z + sin(an) * r * k * 0.5, cos(an) * w * q, (low ? 1.2 + u * 2 : 2.5 + u * 8.5) * q, sin(an) * w * q, 0.7 * k, (low ? 2.8 : 1.7 + random()) * k, low ? 0.75 : 1.3, (low ? 1.2 : 0.9 + u * 0.9) * q, 9); } }
  // ---------------------------------------------------------------- queries
  function surface(x, z, t = T) {
    let y = 0, px0 = x, pz0 = z, s = x - shoreX(z); const off = mix(0.12, 1, ss(8, 48, -s));
    for (let it = 0; it < 2; it++) { let dx = 0, dz = 0; y = 0; for (let i = 0; i < 5; i++) { const g = G[i], k = Math.hypot(g[0], g[1]), ph = g[0] * px0 + g[1] * pz0 - g[2] * t, f = g[3] * off; y += f * cos(ph); dx -= g[0] / k * f * sin(ph) * 0.9; dz -= g[1] / k * f * sin(ph) * 0.9; } px0 = x - dx; pz0 = z - dz; }
    s = px0 - shoreX(pz0); waves(s, pz0, t); y += o.y; const e = o.R - s;
    const i = floor((x - SX) / CELL), j = floor((z - simZ) / CELL); if (i > 0 && j > 0 && i < N && j < N) y += Hh[j * N + i];
    return s > -7 ? max(y, sandS(s, x, z) + (e > 0 ? 0.02 + 0.05 * sat(e / 3) : 0)) : y;
  }
  const normalAt = (x, z, out) => out.set(surface(x - 1, z) - surface(x + 1, z), 2, surface(x, z - 1) - surface(x, z + 1)).normalize();
  const ring = (x, z, k = 1) => { splat(x, z, 1.3 * k, 1, 0, -0.55 * min(1.6, k)); column(x, z, k * 0.45, 5); };
  const api = {
    group, uniforms, surface, waveHeight: surface, normalAt, ring, swashS: (z, t = T) => waves(0, z, t).R,
    addWake(x, z, vx, vz, width = 3, k = 1) { const v = Math.hypot(vx, vz); if (v < 0.3) return; const ux = vx / v, uz = vz / v, p = min(1, v / 8) * k; splat(x, z, width * 0.5, 0.92 * p, -0.005 * p); splat(x + ux * width * 1.2, z + uz * width * 1.2, width * 0.45, 0.45 * p, 0.008 * p);
      if (random() < 0.5 * p) { const sd = random() < 0.5 ? -1 : 1; emit(x + ux * width * 1.5 - uz * sd * width * 0.5, 0.3, z + uz * width * 1.5 + ux * sd * width * 0.5, vx * 0.5 - uz * sd * 2.2, 1.6 + random() * 1.6, vz * 0.5 + ux * sd * 2.2, 0.4, 1.6, 0.6, 0.7, 7); } },
    addSplash(x, z, k = 1) { splat(x, z, 1.8 * k, 1, 0, -0.8 * min(1.8, k)); column(x, z, k, min(110, floor(60 + 25 * k))); },
    update(dt, s) {
      if (s && s.t !== undefined) T = s.t; else T += dt; const cz = cam.position.z; scroll(cz);
      simAcc += dt; let n = 0; while (simAcc >= 1 / 30 && n < 2) { simAcc -= 1 / 30; n++; if (simStep()) tSim.needsUpdate = true; } if (simAcc > 0.1) simAcc = 0;
      uniforms.uT.value = T; uniforms.uZ.value = floor(cz / DZ) * DZ; uniforms.simR.value.y = simZ;
      breakSpray(dt, s && s.wind || W0);
      for (let i = 0, k = 0; i < NP; i++, k += 4) { const p = P[i]; if (p.l > 0) { p.l -= dt; p.vy -= p.g * dt; const dr = 1 - 0.8 * dt; p.vx *= dr; p.vz *= dr; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; const u = 1 - max(0, p.l) / p.L; pp[i * 3] = p.x; pp[i * 3 + 1] = p.y; pp[i * 3 + 2] = p.z; pa[k] = mix(p.a, p.b, sqrt(u)); pa[k + 1] = p.al * min(1, u * 9) * (1 - u) * (1 - u * 0.4); pa[k + 2] = p.s; pa[k + 3] = p.r; } else pa[k + 1] = 0; }
      pg.attributes.position.needsUpdate = pg.attributes.d.needsUpdate = true; ctx.renderer.getDrawingBufferSize(sz); pu.H.value = sz.y;
      const L = pu.L.value; L.set(0.4, 0.42, 0.44); if (scene.fog) L.copy(scene.fog.color); if (ctx.sun) { const c = ctx.sun.color, k = ctx.sun.intensity * 0.12, m = (c.r + c.g + c.b) / 3; L.r += (c.r + m) * 0.5 * k; L.g += (c.g + m) * 0.5 * k; L.b += (c.b + m) * 0.5 * k; } L.multiply(uniforms.mist.value);
    } };
  const W0 = new THREE.Vector3(-1.2, 0, 0.6), sz = new THREE.Vector2(); return api;
}
