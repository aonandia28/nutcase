// scene/feel.js: camera and weapon feel. Pure math: no assets, no DOM, no three import, no Math.random.
// It only ever produces OFFSETS. It never writes to the state you pass in, so aim, timers and hits stay with the game.
//
// BENCH (INTEGRATION.md): await create(ctx, opts), then
//   kick(k)   one machine gun shot at 1, a rocket from 1.3 up      shake(k)   trauma 0..1, same scale as the old W.shake
//   apply(camera, dt, s)     after the camera is placed. Runs update() and adds the result. s.mode 'gun' | 'sarge' | 'flee' (both cutscenes: handheld)
//                            or 'run' (first person sprint). If s.rig (camera child holding gun and hands, already posed) is set, it gets the gun motion too.
// GAME: const feel = createFeel({ seed, intensity, breath })     sync
//   update(dt, state)        once a frame, after the game tick and before posing the camera
//     state { mode: 'gun' | 'run' | 'cut' | 'off',
//             yaw, pitch     the game's own aim in radians (gun: W.face + W.ax, W.ay; run: G.yaw, 0)
//             fire           is he shooting
//             speed, phase, air, steer, down     run: W.speed, G.phase, W.vy !== 0, -1..1, W.down
//             rumble         0..1 steady tremor (surge: r)          handheld   0..1 cutscene operator (cut) }
//   Events, any time before update:
//     shot('mg' | 'rocket')     explosion(dist, size, dx, dz) -> seconds until the pressure wave arrives (dx, dz: blast minus player, world)
//     nearMiss(side -1 left..1 right, closeness 0..1)     hurt(side)     land(speed m/s)     jump()     hit('body' | 'armor' | 'kill' | 'vehicle')
//     jolt({ x, y, z, pitch, yaw, roll, fov })  one-off camera jolt, values are the peaks it reaches     reset()  on mount, dismount, scene cut
//   Results, valid until the next update (camera space: x right, y up, z back; radians, meters, degrees of fov):
//     cam { x, y, z, pitch, yaw, roll, fov }    gun { x, y, z, pitch, yaw, roll, bolt 0..1 }
//     post { vignette, blur, desat, duck } 0..1     marker { alpha, scale, kill, spread }
//     events [{ type: 'foot', side, speed } | { type: 'impact' } | { type: 'blast', force }]   this frame only
//   addTo(camera, baseFov)       adds cam to a camera that has just been posed (euler or lookAt). The FOV kick goes into the projection matrix only; camera.fov keeps its own value
//   addToGun(object, pivot)      adds gun to a camera child that has just been posed; pivot [x,y,z] is the cradle, in camera space
//   reticle(camera, yaw, pitch, out)   where the true aim sits on screen, in NDC. Put the dot there (see feel.md)
//   viewDt(dt)                   visual clock with hit-stop. Give it to mixers and vfx ONLY, never to the game tick
//   intensity                    0..1, live: motion comfort slider (0 = no shake, sway, bob or jolt)

const { min, max, abs, sin, cos, exp, sqrt, atan2, floor, tanh, PI } = Math;
const clamp = (v, a, b) => min(b, max(a, v)), lerp = (a, b, t) => a + (b - a) * t, sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const num = (v, d = 0) => Number.isFinite(v) ? v : d, wrap = a => a - 2 * PI * Math.round(a / (2 * PI)), soft = (v, l) => l * tanh(v / l);
const fade = (v, to, k, dt) => { v = to + (v - to) * exp(-k * dt); return abs(v - to) < 1e-7 ? to : v; };

export const TUNE = {
  // springs: [stiffness rad/s, damping ratio]
  spring: { bolt: [48, 0.5], push: [9, 0.8], camFast: [46, 0.5], fov: [26, 0.7], sway: [17, 0.62], blast: [12, 0.28], land: [15, 0.62], step: [38, 0.6], fall: [40, 0.9] },
  // peaks of one shot. slow* is the mean it settles at in a long burst
  mg: { z: 0.026, pitch: 0.011, yaw: 0.005, roll: 0.008, camPitch: 0.0042, camYaw: 0.0016, camRoll: 0.0034, camZ: 0.004, fov: 0.55, slowZ: 0.016, slowPitch: 0.010, slowYaw: 0.005, first: 1.45, rate: 1 / 0.075 },
  rocket: { z: 0.11, pitch: 0.075, yaw: 0.012, roll: 0.03, camPitch: 0.02, camYaw: 0.004, camRoll: 0.014, camZ: 0.03, fov: 3, trauma: 0.42 },
  sway: { yaw: 0.055, pitch: 0.045, slide: 0.1, roll: 0.55 },
  breath: { hz: 0.27, gunY: 0.0034, gunX: 0.0026, camPitch: 0.0011, camYaw: 0.0007, tired: 2.4 },
  shake: { decay: 1.3, pitch: 0.055, yaw: 0.042, roll: 0.07, pos: 0.035, hz: 11 },
  blast: { roll: 0.045, pitch: 0.03, push: 0.07, fov: 3.2, sound: 343 },
  suppress: { add: 0.3, hold: 0.45, decay: 0.55, pitch: 0.008, yaw: 0.006, roll: 0.012 },
  run: { full: 7.6, up: 0.034, side: 0.022, roll: 0.0095, yaw: 0.009, pitch: 0.006, mean: 0.045, late: 0.42, jolt: 0.012, steer: 0.03 },
  land: { dip: 0.15, pitch: 0.045, ref: 6.4 },
  fall: { drop: 0.92, pitch: 0.3, roll: 0.46, yaw: 0.07, hitAt: 0.18 },
  hand: { pitch: 0.011, yaw: 0.013, roll: 0.008, pos: 0.014 },
  stop: { body: 0, armor: 0, kill: 0.045, vehicle: 0.08, gap: 0.35 },
  limit: { rot: 0.1, pos: 0.12, fov: 6 },
};

// ---------- a damped spring solved exactly, not stepped: it cannot blow up and gives the same answer at any frame rate
export class Spring {
  constructor([w, z]) { this.w = w; this.z = min(z, 1); this.x = 0; this.v = 0; const s = sqrt(1 - this.z * this.z); this.peak = 1 / w * (s > 1e-2 ? exp(-this.z / s * atan2(s, this.z)) : exp(-1)); }
  hit(peak) { this.v += peak / this.peak; } // a jolt that would, alone, reach this peak
  hitAgo(peak, ago) { const x = this.x, v = this.v; this.x = 0; this.v = peak / this.peak; this.step(ago); this.x += x; this.v += v; } // the same jolt, but it landed `ago` seconds before the end of this frame
  push(v) { this.v += v; }
  step(dt, to = 0, from = to) { // the target slides from -> to in a straight line during dt
    if (!(dt > 0)) return this.x;
    const { w, z } = this, tv = (to - from) / dt, lag = 2 * z * tv / w, a = this.x - from + lag, b = this.v - tv, d = exp(-z * w * dt); let e, ev;
    if (z > 0.9999) { const c = b + w * a; e = (a + c * dt) * d; ev = (b - w * c * dt) * d; }
    else { const q = w * sqrt(1 - z * z), c = cos(q * dt), s = sin(q * dt), k = (b + z * w * a) / q; e = (a * c + k * s) * d; ev = (b * c - (z * w * k + q * a) * s) * d; }
    this.x = e + to - lag; this.v = ev + tv; if (!to && abs(this.x) < 1e-9 && abs(this.v) < 1e-9) this.x = this.v = 0; return this.x;
  }
  zero() { this.x = this.v = 0; }
}
// smooth noise in about -1..1, a function of time only, so it looks the same at any frame rate
const hash = n => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); return ((n ^ (n >>> 15)) >>> 0) / 2147483648 - 1; };
export const noise = (t, ch) => { const i = floor(t), f = t - i, g = hash((i & 0xffff) + ch * 65537 + 1), h = hash(((i + 1) & 0xffff) + ch * 65537 + 1); return 2 * lerp(g * f, h * (f - 1), f * f * f * (f * (f * 6 - 15) + 10)); };
const rough = (t, ch) => noise(t, ch) + 0.45 * noise(t * 2.3 + 17, ch + 40);

export function createFeel(opts = {}) {
  const T = opts.tune || TUNE, S = T.spring, mk = k => new Spring(S[k]);
  const g = { z: mk('bolt'), pitch: mk('bolt'), yaw: mk('bolt'), roll: mk('bolt'), sz: mk('push'), sp: mk('push'), sy: mk('push') };
  const c = { z: mk('camFast'), pitch: mk('camFast'), yaw: mk('camFast'), roll: mk('camFast'), fov: mk('fov') };
  const b = { x: mk('blast'), z: mk('blast'), pitch: mk('blast'), roll: mk('blast'), fov: mk('blast') };
  const l = { y: mk('land'), pitch: mk('land'), roll: mk('land'), step: mk('step'), gun: mk('land') };
  const sw = { yaw: mk('sway'), pitch: mk('sway') }, fall = { k: mk('fall'), r: mk('fall') }, free = [g, c, b, l].flatMap(o => Object.values(o)), all = [...free, ...Object.values(sw), ...Object.values(fall)];
  const cam = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, fov: 0 }, gun = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, bolt: 0 }, post = { vignette: 0, blur: 0, desat: 0, duck: 0 }, marker = { alpha: 0, scale: 1, kill: false, spread: 0 };
  let seed = 1, t = 0, breathT = 0, trauma = 0, sup = 0, supHold = 0, duck = 0, blurK = 0, tired = 0, still = 1, wRun = 0, wGun = 0, wCut = 0, rum = 0, amp = 0, steer = 0, quiet = 9, fresh = true, py = 0, pp = 0, foot = null, own = 0, downWas = 0, lieWas = 0, tipWas = 0, markT = 9, markPop = 0, stopT = 0, stopGap = 0, behind = 0;
  const waves = [], events = [], st = {}, rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return hash(seed); };
  const addTrauma = v => { trauma = min(1, sqrt(trauma * trauma + v * v)); }, lateShake = (v, ago) => { trauma = min(1, trauma + T.shake.decay * ago); addTrauma(v); trauma = max(0, trauma - T.shake.decay * ago); };

  const api = {
    cam, gun, post, marker, events, tune: T, intensity: opts.intensity ?? 1, breath: opts.breath ?? 1,
    get trauma() { return trauma; }, get suppression() { return sup; }, get behind() { return behind; },
    reset() { all.forEach(s => s.zero()); waves.length = events.length = 0; seed = (opts.seed ?? 7) | 0; trauma = sup = supHold = duck = blurK = tired = rum = amp = steer = wRun = wGun = wCut = downWas = lieWas = tipWas = stopT = stopGap = behind = 0; still = 1; quiet = markT = 9; fresh = true; foot = null; for (const o of [cam, gun, post]) for (const k in o) o[k] = 0; marker.alpha = 0; },
    kick(k = 1) { if (num(k) > 0) api.shot(k >= 1.3 ? 'rocket' : 'mg', k >= 1.3 ? 1 : k); },
    shake(k) { addTrauma(clamp(num(k), 0, 1)); },
    jolt(o) { c.z.hit(num(o.z)); c.pitch.hit(num(o.pitch)); c.yaw.hit(num(o.yaw)); c.roll.hit(num(o.roll)); c.fov.hit(num(o.fov)); b.x.hit(num(o.x)); l.y.hit(num(o.y)); },
    shot(kind = 'mg', gain = 1) {
      const rocket = kind === 'rocket', k = rocket ? T.rocket : T.mg, a = gain * (rocket ? 1 : (quiet > 0.35 ? k.first : 1) * (1 + 0.16 * rnd())), r1 = rnd() * gain, r2 = rnd() * gain; quiet = 0;
      g.z.hit(k.z * a); g.pitch.hit(k.pitch * a); g.yaw.hit(k.yaw * r1); g.roll.hit(k.roll * r2); c.pitch.hit(k.camPitch * a); c.yaw.hit(k.camYaw * r1); c.roll.hit(k.camRoll * r2); c.z.hit(k.camZ * a); c.fov.hit(k.fov * a);
      if (rocket) return addTrauma(k.trauma); const w2 = S.push[0] ** 2 / k.rate * gain; g.sz.push(k.slowZ * w2); g.sp.push(k.slowPitch * w2); g.sy.push(k.slowYaw * w2 * (0.35 + r1)); // a steady train of jolts settles at the slow* mean
    },
    explosion(dist, size = 1, dx = 0, dz = 0) {
      dist = max(0, num(dist, 60)); size = max(0, num(size, 1)); const wait = min(0.35, dist / T.blast.sound), force = min(1.15, 1.05 * size / (1 + (dist / 16) ** 1.5)), d = sqrt(dx * dx + dz * dz) || 1;
      if (waves.length > 23) waves.shift(); waves.push({ wait, force, dx: dx / d, dz: dz / d }); return wait;
    },
    nearMiss(s = 0, close = 1) { const k = clamp(num(close, 1), 0, 1), q = T.suppress; s = clamp(num(s) || rnd(), -1, 1); sup = min(1, sup + q.add * k); supHold = q.hold; c.pitch.hit(-q.pitch * k); c.yaw.hit(q.yaw * s * k); c.roll.hit(q.roll * s * k); g.roll.hit(0.014 * s * k); blurK = max(blurK, 0.18 * k); }, // flinch away from the crack
    hurt(s = 0) { s = clamp(num(s) || rnd(), -1, 1); addTrauma(0.75); c.roll.hit(0.05 * s); c.pitch.hit(-0.03); b.x.hit(-0.05 * s); c.fov.hit(-2.5); sup = min(1, sup + 0.6); supHold = 0.8; blurK = max(blurK, 0.6); duck = max(duck, 0.5); },
    land(v = T.land.ref) { const k = clamp(abs(num(v)) / T.land.ref, 0, 1.6), q = T.land; if (k < 0.15) return; l.y.hit(-q.dip * k); l.pitch.hit(-q.pitch * k); l.roll.hit(0.012 * k * rnd()); l.gun.hit(-0.05 * k); addTrauma(0.16 * k); },
    jump() { l.y.hit(-0.03); l.pitch.hit(0.012); l.gun.hit(-0.025); },
    hit(kind = 'body') {
      const s = T.stop[kind] || 0; if (s && stopGap <= 0) { stopT = s; stopGap = T.stop.gap; }
      const kill = kind === 'kill' || kind === 'vehicle'; if (marker.kill && markT < 0.18 && !kill) return; // a body hit never wipes a fresh kill mark
      markPop = kill ? 0.9 : kind === 'armor' ? 0.25 : markT < 0.25 ? 0.28 : 0.55; marker.kill = kill; markT = 0;
    },
    viewDt(dt) { // freezes for a few hundredths, then runs a little fast until the visual clock has caught up. It never loses time
      dt = max(0, num(dt)); stopGap = max(0, stopGap - dt); const f = min(stopT, dt); stopT -= f; const held = f * 0.94; behind += held; const back = min(behind, (dt - f) * 0.4); behind -= back; if (behind < 1e-9) behind = 0; return dt - held + back;
    },

    update(dt, s = {}) {
      dt = clamp(num(dt), 0, 0.1); events.length = 0; if (!dt) return api; t += dt; const K = clamp(num(api.intensity, 1), 0, 1), mode = s.mode || 'off';
      wGun = fade(wGun, mode === 'gun' ? 1 : 0, 9, dt); wRun = fade(wRun, mode === 'run' ? 1 : 0, 7, dt); wCut = fade(wCut, mode === 'cut' ? clamp(num(s.handheld, 1), 0, 1) : 0, 5, dt); rum = fade(rum, clamp(num(s.rumble), 0, 1), 3, dt); quiet += dt;
      for (const o of free) o.step(dt); // recoil and jolts
      trauma = max(0, trauma - T.shake.decay * dt); blurK = max(0, blurK - 2.2 * dt); duck = max(0, duck - 0.45 * dt); if (supHold > 0) supHold -= dt; else sup = max(0, sup - T.suppress.decay * dt);
      // pressure waves that arrive during this frame. What happens inside a frame is advanced by the rest of that frame, so 30 and 120 fps agree
      const yaw = num(s.yaw), pitch = num(s.pitch);
      for (let i = waves.length; i--;) {
        const w = waves[i]; w.wait -= dt; if (w.wait > 1e-9) continue; waves.splice(i, 1);
        const f = w.force, f2 = f * f, q = T.blast, right = w.dx * cos(yaw) - w.dz * sin(yaw), ahead = -w.dx * sin(yaw) - w.dz * cos(yaw), ago = clamp(-w.wait, 0, dt); lateShake(min(1, f), ago); b.x.hitAgo(-q.push * f2 * right, ago); b.z.hitAgo(q.push * f2 * ahead, ago); b.pitch.hitAgo(q.pitch * f2 * ahead, ago); b.roll.hitAgo(q.roll * f2 * (abs(right) > 0.12 ? right : 0.5 * rnd()), ago); b.fov.hitAgo(-q.fov * f2, ago);
        blurK = max(blurK, 0.75 * f2 - 2.2 * ago); duck = max(duck, clamp(f * 1.3 - 0.45, 0, 1) - 0.45 * ago); events.push({ type: 'blast', force: f });
      }
      // the gun drags behind the aim: x is how far the lagging angle trails the real one
      const dy = wrap(yaw - py), dp = pitch - pp;
      if (fresh || abs(dy) > 0.45 || abs(dp) > 0.45) { sw.yaw.zero(); sw.pitch.zero(); } else { sw.yaw.step(dt, dy, 0); sw.yaw.x -= dy; sw.pitch.step(dt, dp, 0); sw.pitch.x -= dp; }
      py = yaw; pp = pitch; fresh = false; const active = wGun + wRun, lagY = soft(sw.yaw.x, T.sway.yaw) * active, lagP = soft(sw.pitch.x, T.sway.pitch) * active;
      // breathing: deeper after a sprint, held while firing
      const run01 = clamp(num(s.speed) / T.run.full, 0, 1.3), running = mode === 'run', B = T.breath; tired = fade(tired, running ? min(1, run01) : 0, running ? 0.25 : 0.12, dt); still = fade(still, s.fire ? 0.25 : 1, s.fire ? 8 : 1.6, dt); breathT = (breathT + dt * B.hz * (1 + 0.7 * tired)) % 1000;
      const bk = api.breath * still * (1 + (B.tired - 1) * tired) * active, bp = breathT * 2 * PI, lung = sin(bp) + 0.22 * sin(2 * bp + 0.6), drift = noise(t * 0.55, 3);
      // running: the body is lowest just after the foot lands, highest in flight
      const R = T.run; amp = fade(amp, running && !s.air ? run01 * (1 - 0.8 * sstep(0.2, 0.9, num(s.down))) : 0, 9, dt); steer = fade(steer, running ? clamp(num(s.steer), -1, 1) : 0, 5, dt);
      if (running) { const before = own; own = s.phase === undefined ? own + (s.air ? 0 : dt * num(s.speed) * 1.5) : num(s.phase); const i = floor(own / PI + 1e-9); if (foot !== null && i !== foot && !s.air) { l.step.hitAgo(-R.jolt * run01, own > before ? clamp((own - i * PI) / (own - before), 0, 1) * dt : 0); events.push({ type: 'foot', side: i & 1 ? 1 : -1, speed: num(s.speed) }); } foot = i; } else foot = null;
      const p = own, up = -cos(2 * (p - R.late)), sway = sin(p - 0.2), late = sin(p - 0.75);
      // knocked down: falls in a fifth of a second, gets up in two pushes. Timed by the game's own W.down (1 -> 0 at 0.9 a second)
      const down = running ? clamp(num(s.down), 0, 1) : 0, F = T.fall, ft = down > 0 ? (1 - down) / 0.9 : 9, was = downWas > 0 && downWas >= down ? (1 - downWas) / 0.9 : 0; downWas = down;
      const lie = down > 0 ? sstep(0, F.hitAt, ft) * (1 - 0.45 * sstep(0.32, 0.54, ft) - 0.55 * sstep(0.54, 0.84, ft)) : 0, tip = down > 0 ? sstep(0, F.hitAt * 0.8, ft) * (1 - sstep(0.3, 0.8, ft)) : 0; fall.k.step(dt, lie, lieWas); fall.r.step(dt, tip, tipWas); lieWas = lie; tipWas = tip;
      if (down > 0 && was < F.hitAt && ft >= F.hitAt) { const ago = min(dt, ft - F.hitAt); l.y.hitAgo(-0.05, ago); l.pitch.hitAgo(-0.03, ago); lateShake(0.5, ago); blurK = max(blurK, 0.35 - 2.2 * ago); events.push({ type: 'impact' }); }
      // shake: trauma falls in a straight line, what you see is its square
      const H = T.shake, sh = trauma * trauma, a = sh + 0.05 * rum, n = t * H.hz;
      const nerves = sup * sup;
      // cutscene operator: slow drift, small corrections, a hint of tremor
      const D = T.hand, hn = (ch, k) => wCut ? wCut * (noise(t * 0.42 + 9, ch) + 0.42 * noise(t * 1.3, ch + 1) + 0.09 * k * noise(t * 6.5, ch + 2)) : 0, N = (hz, ch) => nerves ? nerves * noise(t * hz, ch) : 0, Z = (x, ch) => a ? a * rough(x, ch) : 0;

      // ---------- add it all up. Stacked jolts bend towards a ceiling instead of whipping the view
      const J = T.limit, q = T.sway, kk = lerp(0.5, 1, K); // comfort at 0 keeps half the gun's recoil: a gun that does not move reads as broken
      cam.pitch = K * (soft(c.pitch.x + b.pitch.x + l.pitch.x + H.pitch * Z(n, 1) + 0.004 * N(5, 21), J.rot) + B.camPitch * bk * lung + amp * R.pitch * cos(2 * p - 0.3) + D.pitch * hn(50, 1)) - F.pitch * fall.r.x * lerp(0.35, 1, K);
      cam.yaw = K * (soft(c.yaw.x + H.yaw * Z(n, 2) + 0.004 * N(5, 22), J.rot) + B.camYaw * bk * drift + amp * R.yaw * sway + D.yaw * hn(55, 1) + F.yaw * fall.r.x);
      cam.roll = K * (soft(c.roll.x + b.roll.x + l.roll.x + H.roll * Z(n * 0.8, 4), J.rot) - amp * R.roll * late - R.steer * steer * wRun + D.roll * hn(60, 0.5)) + F.roll * fall.r.x * lerp(0.2, 1, K);
      cam.x = K * (soft(b.x.x + H.pos * Z(n, 5), J.pos) + amp * R.side * sway + D.pos * hn(65, 1));
      cam.y = K * (soft(H.pos * Z(n, 6), J.pos) + soft(l.y.x + l.step.x, 0.32) + amp * R.up * up + D.pos * hn(70, 1) + 0.0016 * bk * lung) + amp * R.mean - F.drop * fall.k.x;
      cam.z = K * soft(c.z.x + b.z.x, J.pos); cam.fov = K * soft(c.fov.x + b.fov.x, J.fov);
      gun.x = K * (-q.slide * lagY + B.gunX * bk * drift + amp * 0.013 * sway + 0.0018 * wGun * N(9, 25) + 0.02 * steer * wRun);
      gun.y = K * (q.slide * lagP + B.gunY * bk * lung - amp * 0.012 * up + l.gun.x - 0.35 * l.step.x + 0.0018 * wGun * N(9, 26)) - 0.12 * fall.k.x;
      gun.z = kk * (g.z.x + g.sz.x) + K * 0.006 * amp * cos(2 * p);
      gun.pitch = kk * (g.pitch.x + g.sp.x) + K * (lagP + 0.0022 * bk * lung + amp * 0.028 * cos(2 * p - 0.9) + 0.6 * l.pitch.x);
      gun.yaw = kk * (g.yaw.x + g.sy.x) + K * (lagY + amp * 0.03 * late);
      gun.roll = kk * g.roll.x + K * (-q.roll * lagY - amp * 0.02 * late - 0.05 * steer * wRun) + 0.25 * fall.r.x; gun.bolt = clamp(g.z.x / T.mg.z, 0, 1);

      markT += dt; const kl = marker.kill, hold = kl ? 0.22 : 0.09, out = kl ? 0.26 : 0.12, pop = exp(-markT * (kl ? 16 : 26)); marker.alpha = 1 - sstep(hold, hold + out, markT); marker.scale = 1 + markPop * pop; marker.spread = markPop * (1 - pop) * 0.4; // appears at once and big, snaps to size
      post.vignette = clamp(0.55 * nerves + 0.3 * sh + 0.25 * duck, 0, 1); post.blur = blurK * blurK; post.desat = clamp(0.35 * nerves + 0.35 * duck, 0, 1); post.duck = duck; return api;
    },

    apply(camera, dt, s = {}, rig = s.rig, pivot = s.pivot) { // the bench call. Assumes the camera (and rig) were placed afresh this frame
      Object.assign(st, s); st.mode = s.mode === 'sarge' || s.mode === 'flee' ? 'cut' : s.mode || 'gun'; st.yaw = num(s.yaw, num(s.ax)); st.pitch = num(s.pitch, num(s.ay)); api.update(dt, st);
      api.addTo(camera); if (rig) api.addToGun(rig, pivot); return api;
    },
    addTo(camera, baseFov = camera.fov) { // the offset is turned into world space by the camera's own rotation
      const ps = camera.position, { x, y, z, w } = camera.quaternion, a = cam, tx = 2 * (y * a.z - z * a.y), ty = 2 * (z * a.x - x * a.z), tz = 2 * (x * a.y - y * a.x); ps.x += a.x + w * tx + y * tz - z * ty; ps.y += a.y + w * ty + z * tx - x * tz; ps.z += a.z + w * tz + x * ty - y * tx;
      camera.rotateY(a.yaw); camera.rotateX(a.pitch); camera.rotateZ(a.roll); camera.fov = clamp(baseFov + a.fov, 20, 110); camera.updateProjectionMatrix(); camera.fov = baseFov; return camera; // the kick lives in the projection matrix only, so code that eases camera.fov never feeds on it
    },
    addToGun(o, pivot) {
      const px = pivot ? pivot[0] : 0, py = pivot ? pivot[1] : -0.3, pz = pivot ? pivot[2] : -0.65, sx = sin(gun.pitch), cx = cos(gun.pitch), sy = sin(gun.yaw), cy = cos(gun.yaw), sz = sin(gun.roll), cz = cos(gun.roll); let x = o.position.x - px, y = o.position.y - py, z = o.position.z - pz, u;
      u = x * cz - y * sz; y = x * sz + y * cz; x = u; u = y * cx - z * sx; z = y * sx + z * cx; y = u; u = x * cy + z * sy; z = z * cy - x * sy; x = u;
      o.position.set(px + x + gun.x, py + y + gun.y, pz + z + gun.z); o.rotation.x += gun.pitch; o.rotation.y += gun.yaw; o.rotation.z += gun.roll; return o;
    },
    reticle(camera, yaw, pitch, out = { x: 0, y: 0 }) {
      camera.updateMatrixWorld(); const e = camera.matrixWorld.elements, P = camera.projectionMatrix.elements, dx = -sin(yaw) * cos(pitch), dy = sin(pitch), dz = -cos(yaw) * cos(pitch), vz = -(e[8] * dx + e[9] * dy + e[10] * dz);
      if (vz < 0.05) { out.x = out.y = 0; return out; } out.x = (e[0] * dx + e[1] * dy + e[2] * dz) / vz * P[0]; out.y = (e[4] * dx + e[5] * dy + e[6] * dz) / vz * P[5]; return out;
    },
  };
  api.reset(); return api;
}

export async function create(ctx, opts = {}) { const f = createFeel(opts); if (ctx?.THREE) f.group = new ctx.THREE.Group(); return f; }
