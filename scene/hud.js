// Nutcase beach HUD.
// It drives the SAME ids as base.html and never replaces them, so the game code keeps working untouched:
//   hud danger arrow nuts n lives pause toast dot heatbar heat streak feed award tier stick knob fire off swap line talk say menu
// In the game (ids already on the page) it adopts them: call create() once after the DOM is there. It then only watches.
// In a test page it builds the same markup itself.
//
//   const hud = await create(ctx, { skin:'a'|'b'|'c', safe:[top,bottom], css:false, speakers:{talk,say} })
//   hud.root                       the #hud element (already in the page)
//   hud.setSkin('a'|'b'|'c')       film-real war | animated feature | painterly graphic
//   hud.set({score,streak,heat,jam,reload,lives,wave,weapon})   any subset. heat 0-1, reload 0-1 (1 = ready), weapon 0 gun, 1 rocket
//   hud.pop(n,label,big)  hud.tier(points,line,mad)  hud.award(title,sub)  hud.toast(text,ms)  hud.wave(n)
//   hud.hit(kill)                  hit marker
//   hud.hurt(rad)                  a hit came from this side: 0 ahead, + clockwise (right)
//   hud.threat(rad|null)           arrow to the nearest threat
//   hud.say(speaker,line,ms)       subtitle; say('', '') clears.   hud.line(text) big centre text ('RUN!'); line('') clears
//   hud.pause(points)  hud.over(why,points,best)  hud.resume()     pictures of the menus; the game has its own functions
//   hud.update(dt,s)               only in a test page: follows s.heat, s.jam, s.fire, s.mode
//   hud.dispose()
const HTML = `<div id="hud"><div id="danger" style="opacity:0"></div><div id="arrow" style="opacity:0"><b></b></div><div id="nuts"><span id="n">0</span><small>points</small></div><div id="lives" aria-label="Lives"><i></i><i></i><i></i></div><button id="pause" aria-label="Pause"><svg viewBox="0 0 18 18"><path d="M3 1h4v16H3zM11 1h4v16h-4z"/></svg></button><div id="toast"></div><div id="dot"></div><div id="heatbar"><b id="heat"></b></div><div id="streak">0 streak</div><div id="feed"></div><div id="award"></div><div id="tier"></div><div id="stick" role="application" aria-label="Aim"><b id="knob"></b></div><button id="fire">Fire</button><button id="off" hidden>Leave gun</button><button id="swap">Rockets</button></div><div id="line"></div><div id="talk"></div><div id="say"></div><div id="menu" hidden><h1 id="ttl"></h1><p id="msg"></p><button id="go">Keep running</button><div id="lvl" role="group" aria-label="Difficulty" hidden><button aria-pressed="false">Easy</button><button aria-pressed="true">Medium</button><button aria-pressed="false">Hard</button></div><div id="chap" hidden><span>Jump to</span><button>Beach</button><button>Tree</button><button>Connect 4</button><button>Band</button></div><button id="home" hidden>Back to the den</button></div>`;
const ARC = '<svg viewBox="-104 -104 208 208"><path d="M-46 -88A99 99 0 0 1 46 -88L38 -82A90 90 0 0 0 -38 -82Z" fill="var(--accent)" stroke="rgb(var(--ink)/.45)" stroke-width="1.5"/></svg>';

export async function create(ctx = {}, opts = {}) {
  const $ = id => document.getElementById(id), body = document.body, own = !$('hud'), seen = [], timers = {};
  if (opts.css !== false && !document.querySelector('style[data-hud]')) { // fetched and inlined, so it does not depend on the server's MIME type
    const base = ctx.base ?? '/', e = document.createElement('style'); e.dataset.hud = 1; e.textContent = (await (await fetch(opts.css || base + 'scene/hud.css')).text()).replaceAll('../assets/', base + 'assets/'); document.head.append(e);
  }
  if (own) { const t = document.createElement('template'); t.innerHTML = HTML; body.append(t.content); body.classList.add('war', 'gunning'); }
  const root = $('hud'), watch = (el, o, f) => { if (!el) return; const m = new MutationObserver(f); m.observe(el, o); seen.push(m); f(); };
  const later = (k, ms, f) => { clearTimeout(timers[k]); timers[k] = setTimeout(f, ms); };
  const kids = { childList: true, characterData: true, subtree: true }, cls = { attributes: true, attributeFilter: ['class'] };

  const reload = document.createElement('div'); reload.id = 'reload'; reload.append(document.createElement('b')); $('heatbar').after(reload);
  const hurts = [0, 1, 2].map(() => { const e = document.createElement('div'); e.className = 'hurt'; e.innerHTML = ARC; root.append(e); return e; }); let hi = 0;
  if (opts.safe) { body.style.setProperty('--st', opts.safe[0] + 'px'); body.style.setProperty('--sb', opts.safe[1] + 'px'); }
  const setSkin = k => { body.dataset.skin = k; }; setSkin(opts.skin || ctx.look || 'a');

  // The game drops .war 1 s after a death and then shows the menu, so the title says which menu this is.
  const screen = () => { const t = $('ttl').textContent, m = !$('menu').hidden, over = m && t === 'Or was it?', war = body.classList.contains('war') && !body.classList.contains('story');
    const on = war || over; if (body.classList.contains('hx') !== on) body.classList.toggle('hx', on); };
  watch(body, cls, screen); watch($('menu'), { attributes: true, attributeFilter: ['hidden'] }, screen); watch($('ttl'), kids, screen);

  // "They got into the bunker. You wake up a squirrel again. 4300 points. Best 5200." -> the number gets its own line
  watch($('msg'), kids, () => { const e = $('msg'); if (e.firstElementChild) return; const m = e.textContent.match(/^(.*?)\s*(\d[\d,]*) (points.*)$/s); if (!m) return;
    const mk = (c, t) => { const s = document.createElement('span'); s.className = c; s.textContent = t; return s; };
    e.replaceChildren(m[1] + ' ', mk('pts', (+m[2].replace(/,/g, '')).toLocaleString('en-US')), ' ', mk('rest', m[3])); });

  watch($('swap'), kids, () => { body.dataset.weapon = $('swap').textContent === 'Rockets' ? 'gun' : 'rocket'; });
  watch($('streak'), kids, () => $('streak').toggleAttribute('data-zero', !(parseInt($('streak').textContent) > 0)));
  watch($('feed'), { childList: true }, () => { for (const e of $('feed').children) if (/^Wave \d+$/.test(e.textContent)) e.classList.add('wave'); });
  const who = { talk: 'Sergeant', say: 'Sergeant', ...opts.speakers };
  for (const id of ['talk', 'say']) watch($(id), kids, () => { const e = $(id), w = who[id]; w && e.textContent ? e.dataset.speaker = w : delete e.dataset.speaker; });
  watch($('line'), kids, () => { const e = $('line'), s = e.textContent.length; e.toggleAttribute('data-short', s > 0 && s < 6); if (s && body.classList.contains('hx')) e.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(.98)', offset: .6 }, { transform: 'none' }], { duration: 260, easing: 'ease-out' }); });
  let last = $('n').textContent;
  watch($('n'), kids, () => { const e = $('n'); if (e.textContent === last) return; last = e.textContent; e.animate([{ transform: 'scale(1.1)' }, { transform: 'none' }], { duration: 180, easing: 'ease-out' }); });
  const killMark = () => { $('dot').classList.add('kill'); later('kill', 170, () => $('dot').classList.remove('kill')); };
  watch($('tier'), cls, () => { if ($('tier').classList.contains('on') && body.classList.contains('hx')) killMark(); });
  // heat is written by the game every frame, so only touch the DOM when a threshold is crossed
  let hs = -1, peak = 0;
  const heatState = h => { peak = h >= .995 ? 1 : h < .2 ? 0 : peak; const n = (h > .04 ? 1 : 0) + (h > .72 ? 2 : 0) + (peak ? 4 : 0); if (n === hs) return; hs = n; const b = $('heatbar'); b.toggleAttribute('data-warm', !!(n & 1)); b.toggleAttribute('data-hot', !!(n & 6)); b.toggleAttribute('data-jam', !!(n & 4)); };
  watch($('heat'), { attributes: true, attributeFilter: ['style'] }, () => heatState(parseFloat($('heat').style.transform.slice(7)) || 0));

  const replay = (e, c) => { e.className = ''; void e.offsetWidth; e.className = c; }, two = (e, b, s) => { const t = document.createElement('b'); t.textContent = b; e.replaceChildren(t, s); };
  let score = 0, wave = 0, mode = '', firing = false, heatWas = -1;
  const api = {
    root, setSkin,
    set(o) {
      if (o.score != null && o.score !== score) { score = o.score; $('n').textContent = score; }
      if (o.streak != null) { const t = o.streak + ' streak'; if ($('streak').textContent !== t) $('streak').textContent = t; }
      if (o.lives != null) [...$('lives').children].forEach((e, i) => { const c = i < o.lives ? '' : 'off'; if (e.className !== c) e.className = c; });
      if (o.heat != null) { const h = Math.round(Math.min(1, Math.max(0, o.heat)) * 200) / 200; if (h !== heatWas) { heatWas = h; $('heat').style.transform = `scaleX(${h})`; } }
      if (o.reload != null) { reload.firstChild.style.transform = `scaleX(${o.reload})`; reload.toggleAttribute('data-on', o.reload < 1); }
      if (o.weapon != null) { const t = o.weapon ? 'Machine gun' : 'Rockets'; if ($('swap').textContent !== t) $('swap').textContent = t; }
      if (o.wave != null && o.wave !== wave) { wave = o.wave; if (wave > 0) api.wave(wave); }
    },
    pop(n, label, big) { const e = document.createElement('div'); e.className = big ? 'big' : ''; const s = document.createElement('span'); s.textContent = label; two(e, n ? '+' + n : '', s); $('feed').prepend(e); while ($('feed').children.length > 5) $('feed').lastChild.remove(); setTimeout(() => e.remove(), 1700); },
    wave(n) { api.pop(0, 'Wave ' + n, true); },
    tier(p, line, mad) { two($('tier'), '+' + p, line); replay($('tier'), mad ? 'on mad' : 'on'); },
    award(t, s) { two($('award'), t, s || ''); replay($('award'), 'on'); },
    toast(s, ms = 1100) { $('toast').textContent = s; $('toast').style.opacity = s ? 1 : 0; later('toast', ms, () => { $('toast').style.opacity = 0; }); },
    hit(kill) { if (kill) return killMark(); $('dot').classList.add('hit'); later('hit', 70, () => $('dot').classList.remove('hit')); },
    hurt(a = 0) { const e = hurts[hi++ % 3], r = `rotate(${a}rad)`; e.getAnimations().forEach(x => x.cancel()); e.animate([{ opacity: 0, transform: r + ' scale(1.18)' }, { opacity: 1, transform: r, offset: .07 }, { opacity: 1, transform: r, offset: .5 }, { opacity: 0, transform: r }], { duration: 1500, easing: 'ease-out' }); },
    threat(a) { $('arrow').style.opacity = a == null ? 0 : 1; if (a != null) $('arrow').style.transform = `rotate(${a}rad)`; },
    say(name, s, ms = 3200) { const e = $('talk'); if (s) { who.talk = name; e.textContent = s; } e.style.opacity = s ? 1 : 0; clearTimeout(timers.say); if (s && ms) later('say', ms, () => { e.style.opacity = 0; }); },
    line(s) { if (s) $('line').textContent = s; $('line').style.opacity = s ? 1 : 0; },
    pause(p = score) { $('ttl').textContent = 'Paused'; $('msg').textContent = p + ' points so far'; $('go').textContent = 'Keep running'; $('lvl').hidden = $('chap').hidden = true; $('home').hidden = false; $('menu').hidden = false; },
    over(why, p = score, best = 'New best!') { $('ttl').textContent = 'Or was it?'; $('msg').textContent = `${why} You wake up a squirrel again. ${p} points. ${best}`; $('go').textContent = 'Run'; $('lvl').hidden = $('chap').hidden = false; $('home').hidden = true; $('menu').hidden = false; },
    resume() { $('menu').hidden = true; },
    update(dt, s) {
      if (!own || !s) return; if (s.heat != null) api.set(s);
      const f = !!s.fire; if (f !== firing) { firing = f; $('fire').className = f ? 'on' : ''; }
      if (s.mode && s.mode !== mode) { mode = s.mode; const g = mode === 'gun'; body.classList.toggle('gunning', g); root.style.opacity = g ? 1 : 0; }
    },
    dispose() { seen.forEach(m => m.disconnect()); Object.values(timers).forEach(clearTimeout); reload.remove(); hurts.forEach(e => e.remove()); body.classList.remove('hx'); if (own) for (const id of ['hud', 'line', 'talk', 'say', 'menu']) $(id).remove(); }
  };
  try { await Promise.race([document.fonts.load('700 20px Hud' + body.dataset.skin.toUpperCase()), new Promise(r => setTimeout(r, 2500))]); } catch {}
  return api;
}
