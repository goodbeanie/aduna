// Old sign-up links ended in #signup.
if(location.hash==='#signup') location.replace('/register');

// If you're already signed in, the buttons just open the app.
try{
  if(localStorage.getItem('aduna_in')||localStorage.getItem('aduna_token')){ // aduna_token: people who signed in before cookies existed
    // /login, not /: with the flag but no cookie, "/" would come straight back here, and /login lets the app sort it out
    document.querySelectorAll('a.go').forEach(function(a){a.textContent='Open Aduna';a.setAttribute('href','/login');});
    document.querySelectorAll('a.login').forEach(function(a){a.style.display='none'});
  }
}catch(e){}

// Click a theme under the headline to try it on this page. Same seeds as the app's themes (client/src/themes.js).
// A pick is remembered in the same place the app keeps its theme, so sign-up and the app open in it. People who are already signed in keep the theme they saved in the app.
(function () {
  var THEMES = {
    zen: [1, '#1d1a17', '#ecd5b6'], 'zen-light': [0, '#f6f0e4', '#6f5233'], parchment: [0, '#fbf8f1', '#1c1812'],
    ocean: [0, '#f3f8fb', '#1f5f8b'], forest: [0, '#f4f8f1', '#2f6b45'], rose: [0, '#fcf4f4', '#b4435a'], lavender: [0, '#f7f4fc', '#6a4fb3'],
    sunset: [0, '#fdf5ec', '#c2551d'], charcoal: [1, '#2a2a2d', '#e8e4da'], midnight: [1, '#161b2a', '#7aa2ff'],
    evergreen: [1, '#17221d', '#6fcf97'], plum: [1, '#241a2b', '#d68cf0'], ember: [1, '#271c17', '#f09a5a'],
    'g-glass': [1, '#0f1424', '#a5b4ff'] // Glass: dark, with frosted-glass cards (landing.css html.glass). Same id as the app's Glass theme (themes.js), so the pick carries into sign-up.
  }; // [dark, background, accent]; noir is the page's own look, so it just clears the overrides
  var NAMES = ['--cream', '--fg', '--muted', '--line', '--accent', '--on-accent', '--band', '--band-fg', '--band-muted',
    '--d-bg', '--d-bg2', '--d-bg3', '--d-field', '--d-line', '--d-text', '--d-muted', '--d-sel', '--d-head'];
  var root = document.documentElement;
  var meta = document.querySelector('meta[name="theme-color"]');
  var metaOrig = meta && meta.getAttribute('content');

  function rgb(h) { h = h.replace('#', ''); return [0, 2, 4].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
  function hex(a) { return '#' + a.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
  function mix(a, b, t) { var A = rgb(a), B = rgb(b); return hex(A.map(function (v, i) { return v + (B[i] - v) * t; })); }
  function lum(h) { var c = rgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function readable(bg) { return contrast(bg, '#14110d') >= contrast(bg, '#fbf8f1') ? '#14110d' : '#fbf8f1'; }

  function apply(id) {
    var t = THEMES[id], v = {};
    if (t) {
      var dark = !!t[0], bg = t[1], ac = t[2], k = dark ? '#ffffff' : '#000000';
      var fg = mix(bg, k, dark ? 0.97 : 0.93), band = dark ? mix(bg, '#000000', 0.38) : ac, bandFg = dark ? fg : readable(ac);
      v = {
        '--cream': bg, '--fg': fg, '--muted': mix(bg, k, dark ? 0.55 : 0.52), '--line': mix(bg, k, dark ? 0.13 : 0.11),
        '--accent': ac, '--on-accent': readable(ac), '--band': band, '--band-fg': bandFg, '--band-muted': mix(band, bandFg, 0.65),
        '--d-bg': dark ? mix(bg, '#000000', 0.1) : mix(bg, '#ffffff', 0.55),
        '--d-bg2': dark ? mix(bg, '#000000', 0.26) : mix(bg, k, 0.04), '--d-bg3': dark ? mix(bg, '#000000', 0.42) : mix(bg, k, 0.09),
        '--d-field': mix(bg, k, dark ? 0.07 : 0.05), '--d-line': mix(bg, k, dark ? 0.16 : 0.12), '--d-text': mix(bg, k, dark ? 0.88 : 0.84),
        '--d-muted': mix(bg, k, dark ? 0.58 : 0.55), '--d-sel': mix(bg, k, dark ? 0.14 : 0.1), '--d-head': fg
      };
    }
    NAMES.forEach(function (n) { if (v[n]) root.style.setProperty(n, v[n]); else root.style.removeProperty(n); });
    root.style.colorScheme = t ? (t[0] ? 'dark' : 'light') : '';
    root.classList.toggle('lt', !!t && !t[0]);
    root.classList.toggle('glass', id === 'g-glass');
    if (meta) meta.setAttribute('content', t ? t[1] : metaOrig);
    document.querySelectorAll('.sw[data-theme]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-theme') === id)); });
  }

  var KEY = 'aduna-theme'; // the app's own key (themes.js STORE): { id, custom, serverThemes }
  function signedIn() { try { return !!(localStorage.getItem('aduna_in') || localStorage.getItem('aduna_token')); } catch (e) { return false; } }
  function remember(id) {
    if (signedIn()) return;
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!s || typeof s !== 'object') s = {};
      s.id = id; // keeps a custom theme and the server-theme switch if the browser already had them
      if (id === 'noir') delete s.id; // the app has no Noir, so the app keeps its own default
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch (e) { /* storage blocked: the pick still applies to this page */ }
  }

  // someone who picked a look before sees it here too; anything this page cannot draw (gradient, custom, device) leaves the default
  var saved = null;
  try { saved = (JSON.parse(localStorage.getItem(KEY) || 'null') || {}).id; } catch (e) { /* ignore */ }
  var start = saved && THEMES[saved] ? saved : 'noir';
  apply(start);

  document.querySelectorAll('.sw[data-theme]').forEach(function (b) {
    b.addEventListener('click', function () { var id = b.getAttribute('data-theme'); apply(id); remember(id); });
  });
})();

// Member goal: the hero card shows how many people have joined and how far that is toward the goal.
// The numbers come from GET /api/public/members ({ count, goal }). If they can't be fetched the card just states the goal (class "off").
(function () {
  var card = document.getElementById('goal');
  if (!card) return;
  var n = document.getElementById('goal-n'), target = document.getElementById('goal-target'), fill = document.getElementById('goal-fill'),
    track = document.getElementById('goal-track'), note = document.getElementById('goal-note');
  function fmt(v) { try { return v.toLocaleString(); } catch (e) { return String(v); } }

  function show(count, goal) {
    var pct = Math.min(100, count / goal * 100);
    target.textContent = fmt(goal);
    track.setAttribute('aria-valuemax', String(goal));
    track.setAttribute('aria-valuenow', String(Math.min(count, goal)));
    fill.style.width = (count > 0 ? Math.max(pct, 1.5) : 0) + '%'; // a sliver for the first few, so the bar is never mistaken for empty
    note.textContent = count >= goal ? 'We made it. Thank you for gathering with us.' : fmt(goal - count) + ' more to reach ' + fmt(goal) + '. Come be one of them.';
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || count < 2) { n.textContent = fmt(count); return; }
    var t0 = null;
    (function step(t) {
      if (t0 === null) t0 = t;
      var p = Math.min(1, (t - t0) / 900);
      n.textContent = fmt(Math.round(count * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(step);
    })(performance.now());
  }

  if (!window.fetch) { card.classList.add('off'); return; }
  fetch('/api/public/members', { headers: { Accept: 'application/json' } })
    .then(function (r) { if (!r.ok) throw new Error('members ' + r.status); return r.json(); })
    .then(function (d) {
      var count = Math.floor(Number(d && d.count)), goal = Math.floor(Number(d && d.goal));
      if (!isFinite(count) || count < 0) throw new Error('bad count');
      if (!(goal > 0)) goal = 1000;
      show(count, goal);
    })
    .catch(function () { card.classList.add('off'); });
})();

// The boards lean a little toward the pointer. Skipped on touch screens and when motion is reduced.
(function () {
  var stages = document.querySelectorAll('.stage');
  if (!stages.length || !window.matchMedia) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || matchMedia('(pointer: coarse)').matches) return;
  var tx = 0, ty = 0, x = 0, y = 0, raf = 0;
  function tick() {
    x += (tx - x) * 0.08;
    y += (ty - y) * 0.08;
    stages.forEach(function (s) {
      s.style.setProperty('--mx', x.toFixed(3));
      s.style.setProperty('--my', y.toFixed(3));
    });
    raf = Math.abs(tx - x) > 0.002 || Math.abs(ty - y) > 0.002 ? requestAnimationFrame(tick) : 0;
  }
  window.addEventListener('pointermove', function (e) {
    tx = e.clientX / window.innerWidth * 2 - 1;
    ty = e.clientY / window.innerHeight * 2 - 1;
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: true });
})();
