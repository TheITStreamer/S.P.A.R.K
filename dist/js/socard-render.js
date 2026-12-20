/* Shoutout card: the look and the markup, shared by the Commands overlay and
 * the live preview in the Commands tab, so both always draw the same card.
 *
 * Plain script (no modules) so the overlay can load it with <script src>.
 * Everything is exposed on window.SparkSoCard:
 *   STYLES          the style list: id, name and its default colours and font
 *   build(ev)       returns the card element for one shoutout
 *   ensureFont(n)   loads a Google font once
 *
 * ev: { style, name, avatar, message, game, art, gameLabel, badge,
 *       acc, card, ink, font, radius, avatarShape, artOpacity, glow, scale }
 * Empty colour / font values fall back to the style's own.
 */
(function () {
  'use strict';

  var STYLES = [
    { id:'pastel',   name:'Pastel',     acc:'#d8a8f5', card:'#9db3f0', ink:'#ffffff', font:'Poppins',          radius:1.3, avatar:'circle' },
    { id:'glass',    name:'Glass',      acc:'#8be9fd', card:'#1b1830', ink:'#ffffff', font:'Inter',            radius:1.2, avatar:'circle' },
    { id:'neon',     name:'Neon',       acc:'#ff2bd6', card:'#0b0a18', ink:'#ffffff', font:'Orbitron',         radius:0.8, avatar:'circle' },
    { id:'bold',     name:'Bold',       acc:'#ff5d73', card:'#ffd23f', ink:'#111111', font:'Archivo Black',    radius:0.6, avatar:'rounded' },
    { id:'paper',    name:'Paper',      acc:'#3b82f6', card:'#ffffff', ink:'#1f2937', font:'Nunito',           radius:1.0, avatar:'circle' },
    { id:'minimal',  name:'Minimal',    acc:'#ffffff', card:'#000000', ink:'#ffffff', font:'Inter',            radius:1.0, avatar:'circle' },
    { id:'arcade',   name:'Arcade',     acc:'#00e5ff', card:'#120a3a', ink:'#ffffff', font:'Press Start 2P',   radius:0,   avatar:'square' },
    { id:'comic',    name:'Comic',      acc:'#e11d48', card:'#ffe14d', ink:'#111111', font:'Bangers',          radius:0.4, avatar:'circle' },
    { id:'holo',     name:'Holo',       acc:'#a78bfa', card:'#12101f', ink:'#ffffff', font:'Poppins',          radius:1.2, avatar:'circle' },
    { id:'ticket',   name:'Ticket',     acc:'#f97316', card:'#fff7ed', ink:'#431407', font:'Rubik',            radius:0.9, avatar:'rounded' },
    { id:'polaroid', name:'Polaroid',   acc:'#ef4444', card:'#fafafa', ink:'#262626', font:'Caveat',           radius:0.3, avatar:'square' },
    { id:'banner',   name:'Banner',     acc:'#22d3ee', card:'#0f172a', ink:'#ffffff', font:'Montserrat',       radius:0.8, avatar:'circle' },
    { id:'cozy',     name:'Cozy',       acc:'#c2703d', card:'#f6e7d3', ink:'#4a2c1a', font:'Quicksand',        radius:1.6, avatar:'circle' },
    { id:'midnight', name:'Midnight',   acc:'#e8c26b', card:'#0d1b2a', ink:'#f8f1df', font:'Cinzel',           radius:0.5, avatar:'circle' },
  ];

  var CSS = [
    '.soc{--s:1;--acc:#d8a8f5;--card:#9db3f0;--ink:#fff;--rad:1.2em;--artop:.6;',
    '  font-size:calc(16px * var(--s));font-family:var(--font),"Segoe UI",system-ui,sans-serif;color:var(--ink);',
    '  position:relative;width:18em;box-sizing:border-box;text-align:center;line-height:1.25}',
    '.soc *{box-sizing:border-box}',
    '.soc-av{position:relative;z-index:2;width:9em;height:9em;margin:0 auto -3.4em;border-radius:50%;overflow:hidden;',
    '  border:.3em solid var(--acc);background:#2a2440;box-shadow:0 .4em 1.2em rgba(0,0,0,.35)}',
    '.soc-av img{display:block;width:100%;height:100%;object-fit:cover}',
    '.soc.av-rounded .soc-av{border-radius:1.4em}',
    '.soc.av-square .soc-av{border-radius:.15em}',
    '.soc-panel{position:relative;border-radius:var(--rad);background:var(--card);padding:4em 1.2em 0;overflow:hidden;',
    '  box-shadow:0 .6em 2em rgba(0,0,0,.35)}',
    '.soc-name{font-size:1.75em;font-weight:800;letter-spacing:.02em;overflow-wrap:anywhere}',
    '.soc-msg{font-size:1.05em;margin:.45em 0 1em;opacity:.95;overflow-wrap:anywhere;white-space:pre-wrap}',
    '.soc-msg:empty{display:none}',
    '.soc-badge{display:inline-block;font-size:.8em;font-weight:800;padding:.3em .9em;border-radius:999px;',
    '  background:var(--acc);color:var(--card);margin:0 0 1em}',
    '.soc-game{position:relative;margin:0 -1.2em;padding:.75em 1em .85em;overflow:hidden;color:#fff}',
    '.soc-game::before{content:"";position:absolute;inset:0;background:var(--art,none) center 30%/cover no-repeat;opacity:var(--artop)}',
    '.soc-game::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.7),rgba(0,0,0,.3))}',
    '.soc-game>*{position:relative;z-index:1}',
    '.soc-gk{font-size:.7em;font-weight:800;letter-spacing:.16em;text-transform:uppercase;opacity:.85}',
    '.soc-gv{font-size:1.25em;font-weight:700;overflow-wrap:anywhere}',
    '.soc.no-game .soc-panel{padding-bottom:.6em}',
    '.soc.glow .soc-panel{box-shadow:0 0 1.6em var(--acc),0 .6em 2em rgba(0,0,0,.35)}',
    '.soc.glow .soc-av{box-shadow:0 0 1.4em var(--acc)}',

    /* Pastel: soft two-colour gradient, glowing name. */
    '.s-pastel .soc-panel{background:linear-gradient(165deg,var(--card),var(--acc))}',
    '.s-pastel .soc-name,.s-pastel .soc-msg{text-shadow:0 .08em .4em rgba(0,0,0,.3)}',
    '.s-pastel .soc-badge{background:rgba(0,0,0,.28);color:#fff}',
    '.s-pastel .soc-av{border-color:rgba(255,255,255,.85)}',

    /* Glass: frosted, see-through panel. */
    '.s-glass .soc-panel{background:color-mix(in srgb,var(--card) 55%,transparent);backdrop-filter:blur(16px);',
    '  border:1px solid rgba(255,255,255,.22)}',
    '.s-glass .soc-name{color:var(--acc)}',

    /* Neon: dark panel, glowing outline and text. */
    '.s-neon .soc-panel{border:.15em solid var(--acc);box-shadow:0 0 1.2em var(--acc),inset 0 0 1.2em color-mix(in srgb,var(--acc) 35%,transparent)}',
    '.s-neon .soc-name{color:var(--acc);text-shadow:0 0 .3em var(--acc),0 0 .9em var(--acc)}',
    '.s-neon .soc-av{box-shadow:0 0 1.2em var(--acc)}',
    '.s-neon .soc-game{border-top:.1em solid var(--acc)}',

    /* Bold: chunky blocks, black outline and a hard offset shadow. */
    '.s-bold .soc-panel{border:.22em solid #000;box-shadow:.45em .45em 0 #000}',
    '.s-bold .soc-av{border:.25em solid #000;box-shadow:.3em .3em 0 #000}',
    '.s-bold .soc-name{text-transform:uppercase;font-size:1.6em}',
    '.s-bold .soc-badge{color:#000;border:.15em solid #000}',
    '.s-bold .soc-game{border-top:.22em solid #000}',

    /* Paper: clean white card with a soft lift. */
    '.s-paper .soc-panel{box-shadow:0 .8em 2.4em rgba(0,0,0,.25)}',
    '.s-paper .soc-av{border-color:#fff}',
    '.s-paper .soc-name{color:var(--acc)}',
    '.s-paper .soc-badge{color:#fff}',

    /* Minimal: no card at all, just picture and words with a shadow. */
    '.s-minimal .soc-panel{background:none;box-shadow:none;overflow:visible}',
    '.s-minimal .soc-name,.s-minimal .soc-msg{text-shadow:0 .1em .5em rgba(0,0,0,.9),0 0 .15em rgba(0,0,0,.9)}',
    '.s-minimal .soc-game{margin:0 auto;border-radius:999px;display:inline-block;padding:.45em 1.2em}',
    '.s-minimal .soc-av{border-width:.2em}',

    /* Arcade: pixel font, stepped border, scanlines. */
    '.s-arcade .soc-panel{border-radius:0;box-shadow:0 0 0 .25em var(--acc),0 0 0 .5em #000,.6em .6em 0 .5em rgba(0,0,0,.4)}',
    '.s-arcade .soc-panel::after{content:"";position:absolute;inset:0;pointer-events:none;',
    '  background:repeating-linear-gradient(to bottom,rgba(255,255,255,.06) 0 2px,transparent 2px 4px)}',
    '.s-arcade .soc-name{font-size:1.15em;line-height:1.5;color:var(--acc);text-shadow:.12em .12em 0 #000}',
    '.s-arcade .soc-msg{font-size:.7em;line-height:1.7}',
    '.s-arcade .soc-gk{font-size:.55em}',
    '.s-arcade .soc-gv{font-size:.8em;line-height:1.6}',
    '.s-arcade .soc-badge{font-size:.6em;border-radius:0}',
    '.s-arcade .soc-av{border-radius:0;image-rendering:pixelated}',

    /* Comic: halftone dots, ink outline, a slight tilt. */
    '.s-comic .soc-panel{border:.22em solid #111;rotate:-2deg;',
    '  background:radial-gradient(circle,rgba(0,0,0,.14) 1.5px,transparent 1.6px) 0 0/10px 10px,var(--card)}',
    '.s-comic .soc-name{font-size:2.2em;letter-spacing:.05em;color:var(--acc);-webkit-text-stroke:.04em #111;text-shadow:.06em .06em 0 #111}',
    '.s-comic .soc-av{border:.25em solid #111;rotate:3deg}',
    '.s-comic .soc-game{border-top:.22em solid #111}',
    '.s-comic .soc-gv{font-size:1.5em;letter-spacing:.04em}',

    /* Holo: a moving rainbow edge. */
    '.s-holo .soc-panel{border:.2em solid transparent;',
    '  background:linear-gradient(var(--card),var(--card)) padding-box,',
    '  linear-gradient(90deg,#ff6ec4,#7873f5,#4adede,#b8f55a,#ffd36e,#ff6ec4) 0 0/300% 100% border-box;',
    '  animation:socHolo 4s linear infinite}',
    '.s-holo .soc-name{background:linear-gradient(90deg,#ff6ec4,#7873f5,#4adede,#ff6ec4) 0 0/300% 100%;',
    '  -webkit-background-clip:text;background-clip:text;color:transparent;animation:socHolo 4s linear infinite}',
    '@keyframes socHolo{to{background-position:300% 0}}',

    /* Ticket: sideways, picture stub on the left, dashed tear line. */
    '.s-ticket{display:flex;width:30em;text-align:left;align-items:stretch}',
    '.s-ticket .soc-av{margin:0;width:9em;height:auto;min-height:9em;border:none;border-radius:var(--rad) 0 0 var(--rad);box-shadow:none}',
    '.s-ticket .soc-panel{flex:1;padding:1em 1.2em 0;border-radius:0 var(--rad) var(--rad) 0;border-left:.18em dashed var(--acc)}',
    '.s-ticket .soc-name{color:var(--acc)}',
    '.s-ticket .soc-game{margin:0 -1.2em}',
    '.s-ticket .soc-badge{color:#fff}',

    /* Polaroid: a photo print with a handwritten caption. */
    '.s-polaroid{width:17em;rotate:-2.5deg;background:var(--card);padding:.8em .8em 0;border-radius:var(--rad);',
    '  box-shadow:0 .8em 2em rgba(0,0,0,.4);overflow:hidden}',
    '.s-polaroid .soc-av{margin:0 0 .5em;width:100%;height:15.4em;border:none;border-radius:.1em;box-shadow:none}',
    '.s-polaroid .soc-panel{background:none;box-shadow:none;padding:0 0 .2em;overflow:visible;border-radius:0}',
    '.s-polaroid .soc-name{font-size:2.3em;font-weight:700}',
    '.s-polaroid .soc-msg{font-size:1.35em;margin-top:.1em}',
    '.s-polaroid .soc-badge{color:#fff}',
    '.s-polaroid .soc-game{margin:0 -.8em}',
    '.s-polaroid.glow{box-shadow:0 0 1.6em var(--acc),0 .8em 2em rgba(0,0,0,.4)}',

    /* Banner: a wide lower-third strip with the game on the right. */
    '.s-banner{display:flex;align-items:center;width:38em;text-align:left}',
    '.s-banner .soc-av{margin:0 -2.2em 0 0;width:7.5em;height:7.5em;flex-shrink:0}',
    '.s-banner .soc-panel{flex:1;min-height:6em;padding:.9em 12em .9em 3em;border-radius:var(--rad);',
    '  background:linear-gradient(90deg,var(--card) 60%,color-mix(in srgb,var(--card) 70%,var(--acc)))}',
    '.s-banner .soc-name{color:var(--acc)}',
    '.s-banner .soc-msg{margin:.2em 0 0}',
    '.s-banner .soc-badge{margin:.4em 0 0}',
    '.s-banner .soc-game{position:absolute;top:0;right:0;bottom:0;width:11em;margin:0;display:flex;flex-direction:column;justify-content:center;text-align:center}',

    /* Cozy: warm, round and soft. */
    '.s-cozy .soc-panel{box-shadow:0 .5em 1.6em rgba(74,44,26,.35);border:.15em solid color-mix(in srgb,var(--acc) 40%,transparent)}',
    '.s-cozy .soc-av{border-color:var(--card);box-shadow:0 0 0 .25em var(--acc)}',
    '.s-cozy .soc-name{color:var(--acc)}',
    '.s-cozy .soc-badge{color:#fff}',

    /* Midnight: dark and formal, with a thin gold frame. */
    '.s-midnight .soc-panel{border:.08em solid var(--acc);outline:.08em solid color-mix(in srgb,var(--acc) 50%,transparent);outline-offset:-.5em}',
    '.s-midnight .soc-name{color:var(--acc);letter-spacing:.08em;font-weight:700}',
    '.s-midnight .soc-av{border-width:.15em}',
    '.s-midnight .soc-gk{color:var(--acc)}',
  ].join('\n');

  function injectCss() {
    if (document.getElementById('spark-socard-css')) return;
    var st = document.createElement('style');
    st.id = 'spark-socard-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  var loaded = {};
  var SYSTEM = { 'Segoe UI': 1, 'Arial': 1, 'Georgia': 1, 'Verdana': 1, 'Tahoma': 1, 'Impact': 1 };
  function ensureFont(name) {
    if (!name || SYSTEM[name] || loaded[name]) return;
    loaded[name] = 1;
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(name).replace(/%20/g, '+') + ':wght@400;700;800&display=swap';
    (document.head || document.documentElement).appendChild(l);
  }

  function styleOf(id) {
    for (var i = 0; i < STYLES.length; i++) if (STYLES[i].id === id) return STYLES[i];
    return STYLES[0];
  }
  function hex(v) { return /^#[0-9a-f]{3,8}$/i.test(String(v || '')) ? v : ''; }
  function safeUrl(u) { return /^(https?:\/\/|data:image\/)/i.test(String(u || '')) ? String(u) : ''; }
  function num(v, lo, hi, d) { v = Number(v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; }

  function build(ev) {
    injectCss();
    ev = ev || {};
    var st = styleOf(ev.style);
    var font = ev.font || st.font;
    ensureFont(font);

    var root = document.createElement('div');
    var shape = /^(circle|rounded|square)$/.test(ev.avatarShape || '') ? ev.avatarShape : st.avatar;
    root.className = 'soc s-' + st.id + ' av-' + shape + (ev.glow ? ' glow' : '') + (ev.game ? '' : ' no-game');
    root.style.setProperty('--acc', hex(ev.acc) || st.acc);
    root.style.setProperty('--card', hex(ev.card) || st.card);
    root.style.setProperty('--ink', hex(ev.ink) || st.ink);
    root.style.setProperty('--font', '"' + String(font).replace(/["\\]/g, '') + '"');
    root.style.setProperty('--rad', num(ev.radius == null ? st.radius : ev.radius, 0, 3, st.radius) + 'em');
    root.style.setProperty('--s', String(num(ev.scale, 0.5, 2, 1)));
    root.style.setProperty('--artop', String(num(ev.artOpacity, 0, 1, 0.6)));

    var av = document.createElement('div');
    av.className = 'soc-av';
    var src = safeUrl(ev.avatar);
    if (src) {
      var img = document.createElement('img');
      img.alt = '';
      img.src = src;
      img.onerror = function () { img.remove(); };
      av.appendChild(img);
    }
    root.appendChild(av);

    var panel = document.createElement('div');
    panel.className = 'soc-panel';
    var nm = document.createElement('div');
    nm.className = 'soc-name';
    nm.textContent = ev.name || '';
    panel.appendChild(nm);
    var msg = document.createElement('div');
    msg.className = 'soc-msg';
    msg.textContent = ev.message || '';
    panel.appendChild(msg);
    if (ev.badge) {
      var b = document.createElement('div');
      b.className = 'soc-badge';
      b.textContent = ev.badge;
      panel.appendChild(b);
    }
    if (ev.game) {
      var g = document.createElement('div');
      g.className = 'soc-game';
      var art = safeUrl(ev.art);
      if (art) g.style.setProperty('--art', 'url("' + art.replace(/["\\\n]/g, '') + '")');
      var gk = document.createElement('div');
      gk.className = 'soc-gk';
      gk.textContent = ev.gameLabel == null ? 'Last seen streaming' : ev.gameLabel;
      var gv = document.createElement('div');
      gv.className = 'soc-gv';
      gv.textContent = ev.game;
      if (gk.textContent) g.appendChild(gk);
      g.appendChild(gv);
      panel.appendChild(g);
    }
    root.appendChild(panel);
    return root;
  }

  window.SparkSoCard = { STYLES: STYLES, build: build, ensureFont: ensureFont, styleOf: styleOf };
})();
