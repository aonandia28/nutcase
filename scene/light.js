/* Sky, sun, environment light, cascaded shadows, height fog, bunker light. Owner: light.
IMPORT THIS MODULE BEFORE ANY MATERIAL IS COMPILED: importing it patches THREE.ShaderChunk, so every built-in lit material
gets, with no work by its owner: height fog with sun glow (materials with fog = true), 2 shadow cascades, drifting cloud
shadows, and bunker light (inside the room box the outdoor sky light is cut and replaced by light from the slit and floor bounce).
Custom ShaderMaterials: use fog: true, spread THREE.UniformsLib.fog into uniforms (UniformsUtils.merge is fine), include
<fog_pars_vertex> <fog_vertex> (needs mvPosition) <fog_pars_fragment> <fog_fragment>. All output is linear HDR.

const L = await create(ctx, { look: 'a' | 'b' | 'c' | lookObject | 'forest' | 'den', room })
L.group               sky dome (follows the camera) + drifting pollen or dust where the look has it
L.setLook(k)          -> grade object (exposure, tone, bloom, ... see INTEGRATION.md). Also setPreset(k). First use of a look loads its sky:
                      await L.ready(k) to be sure it is in. L.preloadAll() loads the three.
L.update(dt, s)       moves the cascades with ctx.camera, clouds, fog drift
L.setRoom({ min, max, face:[nx,nz], slit:{ x, y:[lo,hi], z, w } } | null)  interior in world space, one opening facing outward along `face`. Default for
                      a, b, c: gunner room at x 12.5; forest: none; den: L.denRoom(HY) with HY from scene/forest.js
L.setInside(k)        0..1, strength of the bunker light (0 after the bunker blows)
L.setFill([r,g,b], reach) soft card above and behind the eye, lights only things within `reach` meters (hands, gun). Per look by default
L.flash(pos, color, k)  one short outdoor flash that lights the fog (explosions), costs nothing extra
L.sunDir, L.sunColor, L.fogUniform, L.look (current preset data), L.skyTex, L.skyUniforms, SKY_GLSL (vec3 lSky(vec3 dir)) for reflections
Look object fields read when given (all optional): id, exposure, sun:{dir,color,intensity,shadow}, grade (only if it has the engine's
shape, i.e. a `tone` field). Its fog, sky and env are NOT read: ours are measured from the sky picture so that they match it.
The visible light shafts are drawn by the engine from ctx.sun.shadow.map. After setLook/setRoom in the forest and den call eng.pipe.fogGLSL(L.dust) (null on the beach: skip) so they break up like the leaves.                                      */
import * as THREE from 'three';

const N = 18, U = new Float32Array(N * 4), fogUniform = { value: U }, set = (i, x, y, z, w) => { U[i * 4] = x; U[i * 4 + 1] = y; U[i * 4 + 2] = z; if (w !== undefined) U[i * 4 + 3] = w; };
// 0 sunDir,density | 1 fog away,falloff | 2 fog sun,base y | 3 tight glow rgb,max opacity | 4 room min,inside | 5 room max,ambient left inside
// 6 slit centre,half h | 7 slit light,half w | 8 floor bounce pos,area | 9 bounce rgb,mist | 10 cloud ox,oz,scale,strength | 11 mist ox,oz,_,lobe | 12 flash pos,k | 13 flash rgb | 14 near fill rgb,reach m | 15 leaf gobo scale,strength,softness,canopy y | 16 gobo sway x,z,leaf glow,_ | 17 gobo leak rgb,_
const DECL = `
#ifndef LGT_U
#define LGT_U
uniform vec4 lgt[${N}];
float lHash(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
float lNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(lHash(i),lHash(i+vec2(1.,0.)),f.x),mix(lHash(i+vec2(0.,1.)),lHash(i+1.),f.x),f.y);}
#endif
`;
const GOBO = `
#ifndef LGT_GOBO
#define LGT_GOBO
float lGobo(vec3 p){vec2 q=p.xz+lgt[0].xz/max(lgt[0].y,.2)*(lgt[15].w-p.y);float g=sin(q.x*.9+1.3*sin(q.y*.6))*sin(q.y*1.05+1.1*sin(q.x*.7+2.));float o=smoothstep(.12,.62,g),v=0.;
  vec2 s=q*lgt[15].x+lgt[16].xy;for(int k=0;k<2;k++){vec2 c=floor(s),f=s-c;for(int j=0;j<4;j++){vec2 e=vec2(float(j&1),float(j>>1))-step(f,vec2(.5));vec2 h=vec2(lHash(c+e),lHash(c+e+19.7));float d=length(e+.5+(h-.5)*.7-f),R=.16+.34*h.x;v=max(v,(1.-smoothstep(R*lgt[15].z,R,d))*(.45+.55*h.y));}s=s*.47+vec2(5.3,1.7)-lgt[16].yx*.6;}
  return mix(1.,.05+.95*max(v*(.35+.65*o),o*.75*(.4+.6*v)+.12*o),lgt[15].y);}
#endif
`;
const FOGCOL = `
#ifndef LGT_FOGCOL
#define LGT_FOGCOL
vec3 lFogCol(vec3 d){float c=max(dot(d,lgt[0].xyz),0.);vec2 h=normalize(lgt[0].xz),e=normalize(d.xz+1e-5);float az=.5+.5*dot(h,e);
  return mix(lgt[1].rgb,lgt[2].rgb,pow(az,lgt[11].w))+lgt[3].rgb*pow(c,28.);}
#endif
`;
const FOG_FN = `
vec3 lApplyFog(vec3 c,vec3 w){float dist=length(w);vec3 d=w/max(dist,1e-4);float b=lgt[1].w,h=max(cameraPosition.y-lgt[2].w,-4.),k=b*w.y;
  float i=abs(k)<1e-3?1.-.5*k:(1.-exp(-k))/k;float od=lgt[0].w*exp(-b*h)*max(dist-3.,0.)*i;
  vec3 p=cameraPosition+w;float m=lNoise(p.xz*.045+lgt[11].xy)*.65+lNoise(p.xz*.13+lgt[11].xy*2.3)*.35;od*=mix(1.,.25+1.5*m,lgt[9].w*exp(-max(p.y-lgt[2].w,0.)*.35));
  float f=min(1.-exp(-od),lgt[3].w);vec3 col=lFogCol(d);
  vec3 q=lgt[12].xyz-cameraPosition;float t=clamp(dot(q,d),0.,dist);float r=length(q-d*t);col+=lgt[13].rgb*lgt[12].w/(1.+r*r*.03);
  return mix(c,col,f);}
`;
const C = THREE.ShaderChunk, WOFF = '(vec4(mvPosition.xyz,0.)*viewMatrix).xyz';
if (!C.__lightPatched) {
  C.__lightPatched = '1';
  C.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying float vFogDepth;\n\tvarying vec3 vFogW;\n#endif\n';
  C.fog_vertex = `#ifdef USE_FOG\n\tvFogDepth = - mvPosition.z;\n\tvFogW = ${WOFF};\n#endif\n`;
  C.fog_pars_fragment = `#ifdef USE_FOG\n\tuniform vec3 fogColor;\n\tvarying float vFogDepth;\n\tvarying vec3 vFogW;\n\t#ifdef FOG_EXP2\n\tuniform float fogDensity;\n\t#else\n\tuniform float fogNear;\n\tuniform float fogFar;\n\t#endif\n${DECL}${FOGCOL}${FOG_FN}#define LGT_PARS\n#endif\n`;
  // fog belongs before tone mapping: do it there when the shader has that chunk, else in fog_fragment
  C.tonemapping_fragment = `#if defined( USE_FOG ) && defined( LGT_PARS )\n\tgl_FragColor.rgb = lApplyFog( gl_FragColor.rgb, vFogW );\n\t#define LGT_DONE\n#endif\n` + C.tonemapping_fragment;
  C.fog_fragment = `#if defined( USE_FOG ) && defined( LGT_PARS ) && ! defined( LGT_DONE )\n\tgl_FragColor.rgb = lApplyFog( gl_FragColor.rgb, vFogW );\n#endif\n`;
  C.lights_pars_begin = DECL + `
${GOBO}
#ifndef LGT_ROOM
#define LGT_ROOM
float lCloud(vec3 p){vec2 q=(p.xz-lgt[0].xz/max(lgt[0].y,.15)*p.y)*lgt[10].z+lgt[10].xy;float n=lNoise(q)*.62+lNoise(q*2.7+7.)*.28+lNoise(q*6.1)*.1;return 1.-lgt[10].w*smoothstep(.42,.66,n);}
float lInside(vec3 p){vec3 a=lgt[4].xyz-p,b=p-lgt[5].xyz;vec3 m=max(a,b);return lgt[4].w*(1.-smoothstep(-.02,.12,max(m.x,max(m.y,m.z))));}
vec3 lSlitE(vec3 p,vec3 n){vec3 r=lgt[6].xyz-p;float A=4.*lgt[6].w*lgt[7].w;vec2 T=vec2(-lgt[17].y,lgt[17].x);float tz=dot(r.xz,T);r.xz-=T*clamp(tz,-lgt[7].w*.6,lgt[7].w*.6);float d2=dot(r,r);vec3 l=r/sqrt(d2+1e-4);
  float nl=max(dot(n,l)*.8+.2,0.),cs=max(dot(l.xz,lgt[17].xy),.12);vec3 E=lgt[7].rgb*(A*nl*cs/(d2*3.14159+A));
  vec3 q=lgt[8].xyz-p;float e2=dot(q,q);E+=lgt[9].rgb*(lgt[8].w*max(dot(n,q/sqrt(e2+1e-4))*.75+.25,0.)/(e2*3.14159+lgt[8].w));return E*3.14159;}
float lSlitSpec(vec3 p,vec3 r,float ro){vec2 N=lgt[17].xy,T=vec2(-N.y,N.x);float rn=dot(r.xz,N);if(rn<.01)return 0.;float t=dot(lgt[6].xz-p.xz,N)/rn;vec3 h=p+r*t-lgt[6].xyz;float s=.04+ro*abs(t)*.9;
  return (1.-smoothstep(lgt[6].w-s*.5,lgt[6].w+s,abs(h.y)))*(1.-smoothstep(lgt[7].w-s*.5,lgt[7].w+s,abs(dot(h.xz,T))))*min(1.,lgt[6].w/(s*.7));}
#endif
` + C.lights_pars_begin;
  const old = `		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;`;
  let s = C.lights_fragment_begin; if (!s.includes(old)) console.error('light.js: three version changed, cascades off');
  const gs = k => `getShadow( directionalShadowMap[ ${k} ], directionalLightShadows[ ${k} ].shadowMapSize, directionalLightShadows[ ${k} ].shadowIntensity, directionalLightShadows[ ${k} ].shadowBias, directionalLightShadows[ ${k} ].shadowRadius, vDirectionalShadowCoord[ ${k} ] )`;
  s = s.replace(old, `		#if NUM_DIR_LIGHT_SHADOWS == 2
			#if UNROLLED_LOOP_INDEX == 0
			if ( receiveShadow ) { vec2 lc = abs( vDirectionalShadowCoord[ 0 ].xy - .5 ); float lf = smoothstep( .43, .49, max( lc.x, lc.y ) ); float ls = 1.; if ( lf < 1. ) ls = ${gs(0)}; if ( lf > 0. ) ls = mix( ls, ${gs(1)}, lf ); directLight.color *= ls; }
			#endif
		#else
${old}
		#endif`);
  const at = s.indexOf('for ( int i = 0; i < NUM_DIR_LIGHTS'), re = '		RE_Direct( directLight, geometryPosition', j = s.indexOf(re, at), e = s.indexOf(';', j) + 1;
  s = s.slice(0, j) + `		#if UNROLLED_LOOP_INDEX == 0
		if ( lgt[ 10 ].w > 0. ) directLight.color *= lCloud( cameraPosition + ( vec4( geometryPosition, 0. ) * viewMatrix ).xyz );
		if ( lgt[ 15 ].y > 0. ) directLight.color *= lGobo( cameraPosition + ( vec4( geometryPosition, 0. ) * viewMatrix ).xyz );
		#endif
		#if ! ( NUM_DIR_LIGHT_SHADOWS == 2 && UNROLLED_LOOP_INDEX == 1 )
` + s.slice(j, e) + '\n		#endif' + s.slice(e);
  C.lights_fragment_begin = s;
  C.lights_fragment_maps += `
#if defined( RE_IndirectDiffuse )
{ vec3 lp = cameraPosition + ( vec4( geometryPosition, 0. ) * viewMatrix ).xyz; float li = lInside( lp );
  if ( li > 0. ) { vec3 ln = ( vec4( geometryNormal, 0. ) * viewMatrix ).xyz; vec3 lE = lSlitE( lp, ln ); irradiance *= 1. - li * ( 1. - lgt[ 5 ].w );
    #if defined( RE_IndirectSpecular )
    iblIrradiance = mix( iblIrradiance, iblIrradiance * lgt[ 5 ].w + lE, li );
    vec3 lr = ( vec4( reflect( - geometryViewDir, geometryNormal ), 0. ) * viewMatrix ).xyz; float lv = lSlitSpec( lp, lr, material.roughness );
    radiance = mix( radiance, radiance * max( lv, lgt[ 5 ].w ) + lE * .12, li );
    #else
    irradiance += lE * li;
    #endif
  }
  float lf = 1. - smoothstep( lgt[ 14 ].w * .55, lgt[ 14 ].w, length( geometryPosition ) );
  if ( lf > 0. ) { float lw = .3 + .7 * max( dot( geometryNormal, vec3( -.32, .74, .59 ) ), 0. );
    #if defined( RE_IndirectSpecular )
    iblIrradiance += lgt[ 14 ].rgb * ( lw * lf * 3.14159 );
    vec3 lv2 = reflect( - geometryViewDir, geometryNormal ); float ls2 = .08 + .5 * material.roughness;
    radiance += lgt[ 14 ].rgb * lf * ( .25 + 1.5 * smoothstep( .62 - ls2, .62 + ls2, dot( lv2, vec3( -.32, .74, .59 ) ) ) );
    #else
    irradiance += lgt[ 14 ].rgb * ( lw * lf * 3.14159 );
    #endif
  } }
#endif
`;
  for (const k of ['fog', 'lights']) THREE.UniformsLib[k].lgt = fogUniform;
  for (const k in THREE.ShaderLib) { const u = THREE.ShaderLib[k].uniforms; if (u && (u.fogColor || u.directionalLights)) u.lgt = fogUniform; }
}

// ---------- the three presets. Angles in degrees: az 180 = straight out to sea, more = to the right of the gunner
export const PRESETS = {
  a: { sky: 'sky_a.webp', skyAz: 0.468, az: 218, el: 38, gain: 0.92, tint: [0.95, 1, 1.05], sun: [1, 0.965, 0.92], sunI: 1.15, env: 1.0, envTint: [1, 1, 1], fill: [0.16, 0.17, 0.18], shadow: 0.62, radius: 3.2,
    dens: 0.0075, fall: 0.045, away: [0.37, 0.395, 0.42], fogSun: [0.5, 0.505, 0.505], glow: [0.1, 0.095, 0.085], max: 0.97, lobe: 2, mist: 0.75, cloud: 0.25, haze: 5, disk: 0,
    grade: { exposure: 0.85, tone: 'agx', bloom: 0.18, bloomRadius: 0.6, threshold: 1.1, lift: [0.012, 0.016, 0.022], gamma: [1, 1, 1], gain: [1.02, 1.0, 0.97], saturation: 0.66, contrast: 1.1, tint: [1, 1, 1], grain: 0.055, vignette: 0.28, sharpen: 0.35, ao: 1.0, dens: 0.0025, beam: [0.6, 0.66, 0.72], beamDir: 3 } },
  b: { sky: 'sky_b.webp', skyAz: 0.616, az: 212, el: 16, gain: 0.29, tint: [1, 1, 1], sun: [1, 0.76, 0.48], sunI: 5.6, env: 1.75, envTint: [0.92, 0.95, 1.14], fill: [0.24, 0.25, 0.28], shadow: 1, radius: 1.6,
    dens: 0.0026, fall: 0.04, away: [0.10, 0.145, 0.215], fogSun: [0.66, 0.42, 0.21], glow: [0.5, 0.27, 0.1], max: 0.86, lobe: 12, mist: 0.6, cloud: 0.72, haze: 3, disk: 26,
    grade: { exposure: 0.95, tone: 'agx', bloom: 0.3, bloomRadius: 0.75, threshold: 1.0, lift: [0.008, 0.014, 0.034], gamma: [1, 1, 1.02], gain: [1.02, 1.0, 0.97], saturation: 1.16, contrast: 1.06, tint: [1, 1, 1], grain: 0.015, vignette: 0.2, sharpen: 0.2, ao: 0.8, dens: 0.005, beam: [1.7, 1.05, 0.5], beamDir: 6 } },
  c: { sky: 'sky_c.webp', skyAz: 0.641, az: 186, el: 6, gain: 0.09, tint: [0.88, 1.06, 1.02], sun: [1, 0.5, 0.2], sunI: 3.2, env: 2.3, envTint: [0.62, 0.78, 1.3], fill: [0.12, 0.11, 0.2], shadow: 1, radius: 2,
    dens: 0.0038, fall: 0.05, away: [0.06, 0.042, 0.1], fogSun: [0.52, 0.2, 0.1], glow: [0.6, 0.28, 0.08], max: 0.96, lobe: 9, mist: 0.8, cloud: 0.35, haze: 2.4, disk: 18,
    grade: { exposure: 1.0, tone: 'agx', bloom: 0.24, bloomRadius: 0.8, threshold: 1.1, lift: [0.03, 0.022, 0.06], gamma: [1, 1, 1.02], gain: [1.02, 1.0, 0.97], saturation: 1.06, contrast: 1.05, tint: [1, 1, 1], grain: 0.03, vignette: 0.32, sharpen: 0.0, ao: 0.9, dens: 0.006, beam: [1.5, 0.55, 0.22], beamDir: 5 } },
  // golden morning under the trees. Sun azimuth is the forest's own clearing (SUN0 in scene/forest.js)
  forest: { sky: 'sky_forest.webp', skyAz: 0.616, az: 242.3, el: 31, gain: 0.75, tint: [1, 1, 1], sun: [1, 0.79, 0.5], sunI: 9, env: 0.85, envTint: [0.8, 0.98, 1.12], canopy: 0.8, fill: [0.05, 0.06, 0.06], shadow: 1, radius: 1.8, near: 15, ahead: 10, roomAmb: 0.12,
    dens: 0.0095, fall: 0.09, away: [0.05, 0.08, 0.08], fogSun: [0.40, 0.27, 0.12], glow: [0.34, 0.2, 0.075], max: 0.93, lobe: 6, mist: 0.95, cloud: 0, haze: 13, disk: 20, gobo: [1.1, 0.75, 0.55, 13], motes: { n: 420, box: [14, 6, 14], size: 0.011, col: [1.6, 1.15, 0.6] },
    grade: { exposure: 0.95, tone: 'agx', bloom: 0.26, bloomRadius: 0.8, threshold: 1.1, lift: [0, 0.006, 0.012], gamma: [1.03, 1.03, 1.03], gain: [1.03, 1, 0.96], saturation: 1.12, contrast: 1.12, tint: [1, 1, 1], grain: 0.018, vignette: 0.4, sharpen: 0.35, ao: 1, dens: 0.0062, beam: [1.6, 1.05, 0.48], beamDir: 3 } },
  // inside the hollow tree at dawn: one shaft through the round door, warm bounce off the floor, blue-green light from outside
  den: { sky: 'sky_forest.webp', skyAz: 0.616, az: 250, el: 24, gain: 0.75, tint: [1, 1, 1], sun: [1, 0.72, 0.42], sunI: 11, env: 0.85, envTint: [0.8, 0.98, 1.12], canopy: 0.7, fill: [0.05, 0.045, 0.04], shadow: 1, radius: 1.6, near: 5, ahead: 1, roomAmb: 0.1, bounce: 0.5,
    dens: 0.012, fall: 0.10, away: [0.07, 0.1, 0.1], fogSun: [0.45, 0.3, 0.14], glow: [0.35, 0.2, 0.08], max: 0.93, lobe: 5, mist: 0.9, cloud: 0, haze: 13, disk: 20, gobo: [1.6, 0.35, 0.5, 13], indoor: true, motes: { n: 170, box: [3.4, 2.4, 3.6], size: 0.0035, col: [2, 1.4, 0.75] },
    grade: { exposure: 1.1, tone: 'agx', bloom: 0.32, bloomRadius: 0.85, threshold: 1.0, lift: [0.008, 0.005, 0.004], gamma: [1.05, 1.04, 1.02], gain: [1.04, 1, 0.94], saturation: 1.08, contrast: 1.08, tint: [1, 1, 1], grain: 0.018, vignette: 0.45, sharpen: 0.3, ao: 1, dens: 0.075, beam: [1.6, 1.0, 0.5], beamDir: 2 } },
};

export const SKY_GLSL = DECL + FOGCOL + `
uniform sampler2D skyMap;uniform vec4 skyA;uniform vec4 skyB;uniform vec3 skyTint;
float lFbm(vec2 p){return lNoise(p)*.5+lNoise(p*2.1+3.)*.27+lNoise(p*4.3+9.)*.15+lNoise(p*8.9)*.08;}
vec3 lTap(vec2 uv){vec3 t=pow(textureLod(skyMap,uv,0.).rgb,vec3(2.2));return 2.*t/max(1.-t,.02);}
vec3 lSky(vec3 d){float el=asin(clamp(d.y,-1.,1.))*57.29578,u=atan(d.z,d.x)*.1591549+skyA.x;float ec=max(el,.35);
  vec2 cp=d.xz/max(d.y+.12,.05);                                  // flat cloud plane: detail shrinks toward the horizon like real clouds
  float n=lFbm(cp*5.+skyA.z*vec2(1.,.3)),n2=lFbm(cp*13.-skyA.z*.7);float k=smoothstep(1.,9.,el);
  vec2 w=(vec2(n,n2)-.5)*vec2(.0045,.009)*k;float ph=fract(skyA.w),q=fract(skyA.w+.5);   // slow two-phase drift
  vec2 uv=vec2(u,(90.-ec)/96.)+w;vec3 c=mix(lTap(uv+vec2(ph*.012,0.)),lTap(uv+vec2(q*.012,0.)),abs(ph*2.-1.));
  c*=skyTint*skyA.y;float l=dot(c,vec3(.21,.72,.07));c*=1.+(n*.6+n2*.4-.5)*.62*k*smoothstep(4.,1.,l);
  float a=acos(clamp(dot(d,lgt[0].xyz),-1.,1.))*57.29578;c+=skyB.rgb*(smoothstep(.62,.42,a)+.045*exp(-a*.55));
  return mix(c,lFogCol(d),exp(-max(el-.2,0.)/skyB.w)*lgt[3].w);}
`;

const D = Math.PI / 180, TAU = Math.PI * 2;
export async function create(ctx, opts = {}) {
  const { scene, camera, renderer, sun } = ctx, base = ctx.base ?? '/', tier = ctx.tier ?? 1, group = new THREE.Group(); group.name = 'light';
  const skyU = { skyMap: { value: null }, skyA: { value: new THREE.Vector4() }, skyB: { value: new THREE.Vector4() }, skyTint: { value: new THREE.Vector3(1, 1, 1) }, lgt: fogUniform };
  const VS = 'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*mat3(modelMatrix)*position,1.);gl_Position=p.xyww;gl_Position.z=p.w*.999999;}';
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: VS, side: THREE.BackSide, depthWrite: false, fog: false,
    fragmentShader: 'varying vec3 vD;' + SKY_GLSL + 'void main(){gl_FragColor=vec4(lSky(normalize(vD)),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }));
  sky.frustumCulled = false; sky.renderOrder = 900; sky.name = 'sky'; group.add(sky);   // drawn after opaque things: hidden pixels cost nothing
  // environment: the same sky, clipped highlights (the sun is a real light), sea and sand below the horizon
  const envU = { ...skyU, ground: { value: new THREE.Vector3() }, envTint: { value: new THREE.Vector3(1, 1, 1) }, canopy: { value: 0 } }, envScene = new THREE.Scene(), envMesh = new THREE.Mesh(new THREE.SphereGeometry(5, 48, 32), new THREE.ShaderMaterial({ uniforms: envU, side: THREE.BackSide, fog: false, toneMapped: false,
    vertexShader: 'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 vD;uniform vec3 ground,envTint;uniform float canopy;' + SKY_GLSL + 'void main(){vec3 d=normalize(vD);vec3 s=min(lSky(vec3(d.x,max(d.y,.01),d.z)),vec3(7.));vec3 g=ground*mix(vec3(.10,.15,.17),vec3(.42,.36,.28),smoothstep(-.5,.1,d.x));if(canopy>0.){vec2 q=d.xz/(d.y+.35)*3.2;float m=smoothstep(.36,.58,lFbm(q)+.12)*canopy*smoothstep(.0,.25,d.y);float b=max(dot(d,lgt[0].xyz),0.);s=mix(s,vec3(.07,.085,.025)+vec3(.85,.48,.10)*pow(b,3.),m);}gl_FragColor=vec4(mix(g,s,smoothstep(-.06,.02,d.y))*envTint,1.);}' })); envScene.add(envMesh);
  const pm = new THREE.PMREMGenerator(renderer), envs = {}, texs = {}, loader = new THREE.TextureLoader();
  const load = k => texs[k] ??= loader.loadAsync(base + 'assets/light/' + PRESETS[k].sky).then(t => { t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.flipY = false; t.needsUpdate = true; return t; });

  // shadows: ctx.sun is the near cascade, `far` carries only a second map
  const size = tier === 0 ? 1024 : tier === 1 ? 1536 : 2048, NEAR = 11, FAR = 58; sun.castShadow = true; sun.shadow.mapSize.set(size, size); scene.add(sun, sun.target);
  const far = new THREE.DirectionalLight(0xffffff, 0); far.castShadow = tier > 0 || opts.cascades === true; far.shadow.mapSize.set(Math.min(size, 1024), Math.min(size, 1024)); far.shadow.autoUpdate = false; far.name = 'farCascade'; far.layers.enableAll(); if (far.castShadow) scene.add(far, far.target);
  const box = (l, h) => { const c = l.shadow.camera; c.left = c.bottom = -h; c.right = c.top = h; c.near = 1; c.far = 260; c.updateProjectionMatrix(); }; box(sun, far.castShadow ? NEAR : 26); box(far, FAR);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; far.shadow.bias = -0.0008; far.shadow.normalBias = 0.12;
  const sunDir = new THREE.Vector3(0, 1, 0), sunColor = new THREE.Color(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), f = new THREE.Vector3(), p = new THREE.Vector3(), lastFar = new THREE.Vector3(1e9, 0, 0), UP = new THREE.Vector3(0, 1, 0); let frame = 0;
  const place = (l, half, ahead) => { if (l.shadow.camera.right !== half) box(l, half); f.set(0, 0, -1).applyQuaternion(camera.quaternion); f.y = 0; f.normalize(); p.copy(camera.position).addScaledVector(f, ahead);
    const px = half * 2 / size, u = Math.round(p.dot(ax) / px) * px, v = Math.round(p.dot(ay) / px) * px, w = p.dot(sunDir); p.copy(ax).multiplyScalar(u).addScaledVector(ay, v).addScaledVector(sunDir, w); l.target.position.copy(p); l.position.copy(p).addScaledVector(sunDir, 130); l.target.updateMatrixWorld(); l.updateMatrixWorld(); };

  // pollen and dust: one draw, wrapped around the eye, lit only where the leaf pattern lets the sun through
  let motes = null; const makeMotes = m => { if (motes) { group.remove(motes); motes.geometry.dispose(); motes.material.dispose(); motes = null; } if (!m) return; const a = new Float32Array(m.n * 3); let h = 0x9e37; for (let i = 0; i < a.length; i++) { h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d) + 0x6D2B79F5 | 0; a[i] = ((h ^ h >>> 13) >>> 0) / 4294967296; }
    const u = { lgt: fogUniform, bx: { value: new THREE.Vector3(...m.box) }, col: { value: new THREE.Vector3(...m.col) }, tm: { value: 0 }, sz: { value: m.size }, vh: { value: 800 } };
    motes = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(a, 3)), new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: 'uniform vec3 bx;uniform float tm,sz,vh;varying float vA;' + DECL + GOBO + `void main(){vec3 r=fract(position*vec3(7.13,5.31,9.77)),w=position*bx+vec3(tm*.10+.35*sin(tm*.31+r.x*40.),-tm*.025+.22*sin(tm*.43+r.y*40.),tm*.05+.3*cos(tm*.27+r.z*40.));w=cameraPosition+mod(w-cameraPosition,bx)-bx*.5;
        vec4 mv=viewMatrix*vec4(w,1.);gl_Position=projectionMatrix*mv;float d=-mv.z,s=sz*(.5+r.x*1.3)*projectionMatrix[1][1]*vh/max(d,.05);gl_PointSize=clamp(s,1.3,14.);vec3 e=normalize(w-cameraPosition),k=abs((w-cameraPosition)/bx)*2.;
        vA=min(s*s*.6,1.)*(.12+2.2*pow(max(dot(e,lgt[0].xyz),0.),3.))*smoothstep(.12,.5,lGobo(w))*(1.-smoothstep(.7,1.,max(k.x,max(k.y,k.z))))*smoothstep(.1,.5,d)*(.6+.4*sin(tm*2.+r.y*50.));}`,
      fragmentShader: 'uniform vec3 col;varying float vA;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(col*vA*smoothstep(1.,.25,d),1.);}' })); motes.frustumCulled = false; motes.renderOrder = 940; motes.name = 'motes'; motes.castShadow = false;
    motes.tick = () => { u.tm.value = tc; u.vh.value = (renderer.getRenderTarget()?.height ?? renderer.domElement.height) * .5; }; group.add(motes); };
  // body of the engine's dust(vec3 w, float T): same large pattern as lGobo, so shafts line up with the sun patches
  const F = x => Number(x).toFixed(4), dustOf = P => P.indoor ? (room ? `if(w.x<${F(room.min[0])}||w.x>${F(room.max[0])}||w.y<${F(room.min[1])}||w.z<${F(room.min[2])}||w.z>${F(room.max[2])}||w.y>${F(room.max[1])})return .015;return .8+.45*sin(w.x*3.1+T*.15+sin(w.z*2.7-T*.1)*1.3)*sin(w.y*4.1-T*.11);` : 'return .2;') : P.gobo ? `vec2 q=w.xz+vec2(${F(sunDir.x / sunDir.y)},${F(sunDir.z / sunDir.y)})*(${F(P.gobo[3])}-w.y);float g=sin(q.x*.9+1.3*sin(q.y*.6))*sin(q.y*1.05+1.1*sin(q.x*.7+2.));float m=.75+.35*sin(w.x*.8+T*.12+sin(w.z*.9-T*.09)*1.4)*sin(w.y*1.3-T*.07+w.z*.5);return mix(1.,.03+3.*pow(smoothstep(.1,.85,g),1.6)*(.55+.45*sin(q.x*3.7+sin(q.y*2.9)*1.2)),${F(P.gobo[1])})*m*exp(-max(w.y,0.)*.05);` : null;

  let room = null, inside = 1, P = PRESETS.a, key = 'a', tc = 0, flashK = 0;
  const light = () => { if (!room) { U[19] = 0; return; } const { min: a, max: b, slit: s } = room, n = room.face || [-1, 0], S = P.fogSun, A = P.away, T = P.envTint, hw = s.w ?? (s.z[1] - s.z[0]) / 2, hh = (s.y[1] - s.y[0]) / 2, cx = s.x, cy = (s.y[0] + s.y[1]) / 2, cz = Array.isArray(s.z) ? (s.z[0] + s.z[1]) / 2 : s.z;
    set(4, a[0], a[1], a[2], inside); set(5, b[0], b[1], b[2], P.roomAmb ?? 0.2); set(6, cx, cy, cz, hh); set(7, (S[0] * 0.6 + A[0] * 1.2 + 0.1) * T[0], (S[1] * 0.6 + A[1] * 1.2 + 0.1) * T[1], (S[2] * 0.6 + A[2] * 1.2 + 0.1) * T[2], hw); U[68] = n[0]; U[69] = n[1];
    // where the sun through the opening lands (floor or a wall) becomes a warm bounce light
    const into = sunDir.x * n[0] + sunDir.z * n[1], hit = (o, d, lo, hi) => Math.abs(d) < 1e-3 ? 1e9 : ((d < 0 ? hi : lo) - o) / -d, t = Math.max(0.1, Math.min((cy - a[1]) / Math.max(sunDir.y, 0.02), hit(cx, sunDir.x, a[0], b[0]) > 0.05 ? hit(cx, sunDir.x, a[0], b[0]) : 1e9, hit(cz, sunDir.z, a[2], b[2]) > 0.05 ? hit(cz, sunDir.z, a[2], b[2]) : 1e9)), I = P.sunI * Math.max(into, 0) * (P.bounce ?? 0.2);
    set(8, cx - sunDir.x * t, Math.max(cy - sunDir.y * t, a[1] + 0.05), cz - sunDir.z * t, Math.min(4 * hh * hw, 3)); set(9, P.sun[0] * I, P.sun[1] * I * 0.92, P.sun[2] * I * 0.8); };
  const apply = tex => { const az = P.az * D, el = P.el * D; sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)); if (P.dir) sunDir.copy(P.dir).normalize();
    ax.crossVectors(UP, sunDir).normalize(); ay.crossVectors(sunDir, ax).normalize(); sunColor.setRGB(...P.sun); sun.color.copy(sunColor); sun.intensity = P.sunI; sun.shadow.intensity = far.shadow.intensity = P.shadow; sun.shadow.radius = P.radius; far.shadow.radius = 1; lastFar.x = 1e9;
    skyU.skyMap.value = tex; skyU.skyA.value.set(P.skyAz - Math.atan2(sunDir.z, sunDir.x) / TAU, P.gain, 0, 0); skyU.skyB.value.set(P.sun[0] * P.disk, P.sun[1] * P.disk, P.sun[2] * P.disk, P.haze); skyU.skyTint.value.set(...P.tint);
    set(0, sunDir.x, sunDir.y, sunDir.z, P.dens); set(1, ...P.away, P.fall); set(2, ...P.fogSun, 0); set(3, ...P.glow, P.max); U[39] = P.mist; set(10, 0, 0, 0.021, P.cloud); set(11, 0, 0, 0, P.lobe); set(14, ...P.fill, P.fillReach ?? 2.6); set(15, ...(P.gobo || [1, 0, .5, 10])); api.dust = dustOf(P); makeMotes(P.motes);
    if (!scene.fog?.isFog) scene.fog = new THREE.Fog(0, 1, 1000); scene.fog.color.setRGB(...P.away); light(); U[39] = P.mist;
    if (!envs[key]) { envU.envTint.value.set(...P.envTint); envU.canopy.value = P.canopy ?? 0; const disk = skyU.skyB.value.clone(); skyU.skyB.value.set(0, 0, 0, P.haze); envU.ground.value.set(P.sun[0] * P.sunI * sunDir.y * 0.32 + 0.55 * P.gain, P.sun[1] * P.sunI * sunDir.y * 0.32 + 0.55 * P.gain, P.sun[2] * P.sunI * sunDir.y * 0.32 + 0.58 * P.gain); envs[key] = pm.fromScene(envScene, 0.02, 0.1, 20).texture; pm.dispose(); skyU.skyB.value.copy(disk); }
    scene.environment = envs[key]; scene.environmentIntensity = P.env; scene.background = null; };
  const api = { group, sunDir, sunColor, fogUniform, skyUniforms: skyU, SKY_GLSL, PRESETS, get look() { return P; }, get skyTex() { return skyU.skyMap.value; },
    setLook(l) { const o = typeof l === 'object' && l ? l : null, k = String(o ? o.id ?? o.name ?? 'b' : l ?? 'b').toLowerCase(); key = PRESETS[k] ? k : PRESETS[k[0]] ? k[0] : 'b'; P = { ...PRESETS[key] };
      if (o?.sun) { if (o.sun.dir) { P.dir = new THREE.Vector3().fromArray(o.sun.dir.toArray?.() ?? o.sun.dir); delete envs[key]; } if (o.sun.color !== undefined) { const c = new THREE.Color(o.sun.color); P.sun = [c.r, c.g, c.b]; } P.sunI = o.sun.intensity ?? P.sunI; } if (o?.sun?.shadow !== undefined) P.shadow = o.sun.shadow;
      const now = key; api.pending = load(key).then(t => { if (now === key) apply(t); }); return { ...P.grade, ...(o?.grade?.tone ? o.grade : {}), ...(o?.exposure ? { exposure: o.exposure } : {}) }; },
    ready: k => (k && k !== key ? load(k) : api.pending), preloadAll: () => Promise.all(['a', 'b', 'c'].map(load)),
    setRoom(r) { room = r; light(); U[39] = P.mist; api.dust = dustOf(P); }, setInside(k) { inside = k; U[19] = room ? k : 0; },
    setFill(c, m = 2.6) { set(14, ...c, m); },
    flash(q, c, k = 1) { set(12, q.x, q.y, q.z); set(13, ...(c?.isColor ? [c.r, c.g, c.b] : c || [3, 1.6, 0.6])); flashK = k; },
    update(dt) { tc += dt; sky.position.set(0, 0, 0); skyU.skyA.value.z = tc * 0.012; skyU.skyA.value.w = tc / 90; U[40] = tc * 0.016; U[41] = tc * 0.006; U[44] = tc * 0.03; U[45] = tc * 0.012; U[64] = 0.10 * Math.sin(tc * 0.9) + 0.05 * Math.sin(tc * 2.3); U[65] = 0.08 * Math.sin(tc * 0.7 + 1); flashK *= Math.exp(-dt * 7); U[51] = flashK;
      place(sun, P.near ?? (far.castShadow ? NEAR : 26), P.ahead ?? (far.castShadow ? 7 : 16));
      if (far.castShadow && (frame++ % 3 === 0 || lastFar.distanceToSquared(camera.position) > 9)) { place(far, FAR, 44); far.shadow.needsUpdate = true; lastFar.copy(camera.position); }
      motes?.tick(); } };
  api.setPreset = api.setLook; const g0 = ctx.height ? ctx.height(12.5, 0) : 0;
  room = opts.room === undefined ? { min: [11.0, g0 - 0.4, -2.2], max: [15.4, g0 + 2.7, 2.2], slit: { x: 11.0, y: [g0 + 1.1, g0 + 1.95], z: [-1.6, 1.6] } } : opts.room;
  api.denRoom = HY => ({ min: [-1.75, HY - 0.95, 0.25], max: [1.75, HY + 2.2, 4.1], face: [0, -1], slit: { x: 0, y: [HY - 0.56, HY + 0.56], z: 0.25, w: 0.56 } });
  api.dispose = () => { for (const k in envs) envs[k].dispose(); for (const k in texs) texs[k].then(t => t.dispose()); pm.dispose(); makeMotes(null); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); far.removeFromParent(); far.target.removeFromParent(); far.dispose(); };
  if (opts.room === undefined && /^(forest|den)$/.test(String(opts.look))) room = null;
  api.grade = api.setLook(opts.look ?? ctx.look ?? 'a'); await api.pending; api.update(0); return api;
}
