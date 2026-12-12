// ── Live preview stage ───────────────────────────────────────────────────────
// Shows a tab's real overlay pages on a 1920 × 1080 picture of the stream, the
// usual canvas size in streaming software, scaled to fill the space beside the
// settings.
//
//   Whole screen  the full stream picture. Each overlay is drawn as a browser
//                 source of its size, in its corner, at true scale.
//   Close-up      the first overlay alone, scaled up to fill the space. An
//                 overlay that covers the whole screen is shown at twice the
//                 size instead, centred on the spot the tab gives as focus.
//
// The overlay pages load in iframes only while the stage is on screen. Each one
// holds a connection to the overlay server, which has a fixed number of workers
// shared with the streaming software, so a stage on a hidden tab lets its pages go.
//
// createStage(host, {
//   title       heading above the picture
//   sources()   [{ url, full } | { url, w, h, anchor }], each optionally with
//               id (given to its iframe) and onload(iframe)
//                 full    the page covers the whole 1920 × 1080 screen
//                 w, h    browser source size (defaults for the size boxes)
//                 anchor  two letters, up-down then left-right: t/c/b and
//                         l/c/r, e.g. 'bl' bottom left, 'tc' top centre;
//                         'c' alone is the middle of the screen
//   sizeKey     when set, the first source's size can be changed in the bar
//               and is remembered under this name
//   focus()     { x, y } on the 1920 × 1080 screen for a full-screen Close-up
//   empty()     text to show over the picture when there is nothing to see
//   toolsHtml   extra buttons for the bar; the caller wires them
// }) → { refresh(), reload(), el }
//   refresh()  re-reads everything; reloads pages only if an address changed
//   reload()   reloads every page

const W = 1920, H = 1080, ZOOM = 2, EDGE = 20;
const MODE_KEY = 'spark_stage_mode';
const BG_KEY = 'spark_stage_bg';
const SIZE_KEY = 'spark_stage_sizes';

function readPref(key, fallback, allowed){
  try{ const v = localStorage.getItem(key); return allowed.includes(v) ? v : fallback; }
  catch(e){ return fallback; }
}
function writePref(key, v){ try{ localStorage.setItem(key, v); }catch(e){} }
function readSizes(){
  try{ return JSON.parse(localStorage.getItem(SIZE_KEY) || '{}') || {}; }
  catch(e){ return {}; }
}

function clampSize(v, max, fallback){
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 40 ? Math.min(n, max) : fallback;
}

// Where a source of w × h sits on the screen for its anchor.
function place(src){
  if(src.full) return { x:0, y:0, w:W, h:H };
  const w = src.w, h = src.h;
  const a = src.anchor === 'c' ? 'cc' : (src.anchor || 'bl');
  const x = a[1] === 'c' ? (W - w) / 2 : a[1] === 'r' ? W - w - EDGE : EDGE;
  const y = a[0] === 'c' ? (H - h) / 2 : a[0] === 'b' ? H - h - EDGE : EDGE;
  return { x:Math.max(0, x), y:Math.max(0, y), w, h };
}

// Every stage shares the same mode and background, so a change on one tab
// is waiting on the next.
const stages = new Set();

export function createStage(host, opts){
  const o = Object.assign({ title:'Live preview', sources:()=>[], focus:()=>({ x:W/2, y:H/2 }), empty:()=>'', toolsHtml:'', sizeKey:'' }, opts || {});
  host.classList.add('stg');
  host.innerHTML = `
    <div class="stg-bar">
      <span class="stg-title"><span class="stg-name"></span> <span class="stg-size"></span></span>
      ${o.toolsHtml}
      <div class="stg-seg" role="group" aria-label="Preview size">
        <button type="button" data-mode="fit">Whole screen</button>
        <button type="button" data-mode="zoom">Close-up</button>
      </div>
      <div class="stg-seg" role="group" aria-label="Preview background">
        <button type="button" data-bg="grid">Checker</button>
        <button type="button" data-bg="dark">Dark</button>
      </div>
    </div>
    ${o.sizeKey ? `<div class="stg-src">
      <span>Size of this browser source in your streaming software</span>
      <input type="number" class="stg-w" min="40" max="${W}" aria-label="Width in pixels"> ×
      <input type="number" class="stg-h" min="40" max="${H}" aria-label="Height in pixels"> px
    </div>` : ''}
    <div class="stg-area">
      <div class="stg-screen">
        <div class="stg-layer"></div>
        <div class="stg-empty"></div>
      </div>
    </div>`;
  host.querySelector('.stg-name').textContent = o.title;

  const area = host.querySelector('.stg-area');
  const screen = host.querySelector('.stg-screen');
  const layer = host.querySelector('.stg-layer');
  const emptyEl = host.querySelector('.stg-empty');
  const wIn = host.querySelector('.stg-w'), hIn = host.querySelector('.stg-h');
  let visible = false;
  let loaded = '';

  // Sources with the remembered size applied to the first one.
  function sources(){
    const list = (o.sources() || []).filter(s => s && s.url).map(s => Object.assign({}, s));
    const srcRow = host.querySelector('.stg-src');
    if(srcRow) srcRow.hidden = !(list[0] && !list[0].full);
    if(o.sizeKey && list[0] && !list[0].full){
      const saved = readSizes()[o.sizeKey] || {};
      list[0].w = clampSize(saved.w, W, list[0].w || 400);
      list[0].h = clampSize(saved.h, H, list[0].h || 300);
      if(wIn && document.activeElement !== wIn) wIn.value = list[0].w;
      if(hIn && document.activeElement !== hIn) hIn.value = list[0].h;
    }
    list.forEach(s => { if(!s.full){ s.w = clampSize(s.w, W, 400); s.h = clampSize(s.h, H, 300); } });
    return list;
  }

  function paintButtons(){
    const mode = readPref(MODE_KEY, 'fit', ['fit', 'zoom']);
    const bg = readPref(BG_KEY, 'grid', ['grid', 'dark']);
    host.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    host.querySelectorAll('[data-bg]').forEach(b => b.classList.toggle('on', b.dataset.bg === bg));
    screen.classList.toggle('transparency-grid', bg === 'grid');
    screen.classList.toggle('stg-dark', bg === 'dark');
    return mode;
  }

  // Builds one box per source the first time, or when the addresses change.
  function load(list){
    const key = visible ? list.map(s => s.url).join('\n') : '';
    if(key === loaded) return;
    loaded = key;
    layer.innerHTML = '';
    if(!visible) return;
    list.forEach(s => {
      const box = document.createElement('div');
      box.className = 'stg-src-box';
      const f = document.createElement('iframe');
      f.title = 'Overlay preview';
      f.setAttribute('tabindex', '-1');
      if(s.id) f.id = s.id;
      if(s.onload) f.addEventListener('load', () => s.onload(f));
      f.src = s.url;
      box.appendChild(f);
      const edge = document.createElement('div');
      edge.className = 'stg-edge';
      layer.appendChild(box);
      layer.appendChild(edge);
    });
  }

  function layout(){
    const mode = paintButtons();
    const list = sources();
    load(list);
    const aw = area.clientWidth, ah = area.clientHeight;
    const msg = o.empty() || '';
    emptyEl.textContent = msg;
    emptyEl.style.display = msg ? '' : 'none';
    if(!aw || !ah || !visible) return;

    const boxes = layer.querySelectorAll('.stg-src-box');
    const edges = layer.querySelectorAll('.stg-edge');
    const first = list[0];
    const closeOne = mode === 'zoom' && first && !first.full;

    let sw, sh, scale, ox = 0, oy = 0;
    if(closeOne){
      // The first source alone, as big as fits.
      scale = Math.min(aw / first.w, ah / first.h, 4);
      sw = first.w * scale; sh = first.h * scale;
    } else {
      sw = Math.max(1, Math.min(aw, ah * W / H));
      sh = sw * H / W;
      scale = sw / W;
      if(mode === 'zoom'){
        scale *= ZOOM;
        const f = o.focus() || {};
        const fx = Number.isFinite(f.x) ? f.x : W / 2;
        const fy = Number.isFinite(f.y) ? f.y : H / 2;
        ox = Math.min(0, Math.max(sw - W * scale, sw / 2 - fx * scale));
        oy = Math.min(0, Math.max(sh - H * scale, sh / 2 - fy * scale));
      }
    }
    screen.style.width = sw + 'px';
    screen.style.height = sh + 'px';
    host.querySelector('.stg-size').textContent = closeOne
      ? `· close-up, ${first.w} × ${first.h}`
      : mode === 'zoom' ? '· close-up, 2×' : '· 1920 × 1080 stream';

    list.forEach((s, i) => {
      const box = boxes[i], edge = edges[i];
      if(!box) return;
      const r = closeOne ? { x:0, y:0, w:s.w, h:s.h } : place(s);
      const hide = closeOne && i > 0;
      box.style.display = edge.style.display = hide ? 'none' : '';
      box.style.width = r.w + 'px';
      box.style.height = r.h + 'px';
      box.style.transform = `translate(${ox + r.x * scale}px,${oy + r.y * scale}px) scale(${scale})`;
      // A dashed outline shows the edge of a browser source on the full picture.
      const showEdge = !s.full && !closeOne;
      edge.style.display = showEdge && !hide ? '' : 'none';
      edge.style.left = (ox + r.x * scale) + 'px';
      edge.style.top = (oy + r.y * scale) + 'px';
      edge.style.width = (r.w * scale) + 'px';
      edge.style.height = (r.h * scale) + 'px';
    });
  }

  host.addEventListener('click', e => {
    const b = e.target.closest ? e.target.closest('button') : null;
    if(!b) return;
    if(b.dataset.mode) writePref(MODE_KEY, b.dataset.mode);
    else if(b.dataset.bg) writePref(BG_KEY, b.dataset.bg);
    else return;
    stages.forEach(s => s.refresh());
  });

  // The size is saved as it is typed, so clicking away, tabbing out or
  // pressing Enter all keep it. A box left empty or too small keeps the last
  // good value and shows it again when the box is left.
  if(wIn && hIn){
    const saveSize = (redraw) => {
      const all = readSizes();
      const prev = all[o.sizeKey] || {};
      const w = Math.round(Number(wIn.value)), h = Math.round(Number(hIn.value));
      all[o.sizeKey] = {
        w: w >= 40 ? Math.min(w, W) : prev.w,
        h: h >= 40 ? Math.min(h, H) : prev.h,
      };
      try{ localStorage.setItem(SIZE_KEY, JSON.stringify(all)); }catch(e){}
      if(redraw) layout();
    };
    [wIn, hIn].forEach(inp => {
      inp.addEventListener('input', () => saveSize(true));
      inp.addEventListener('change', () => saveSize(true));
      inp.addEventListener('blur', () => { saveSize(false); setTimeout(layout, 0); });
    });
  }

  new ResizeObserver(layout).observe(area);
  new IntersectionObserver(entries => {
    visible = entries.some(en => en.isIntersecting);
    layout();
  }).observe(area);

  const api = {
    el: host,
    refresh: layout,
    reload(){ loaded = '\u0000'; layout(); },
  };
  stages.add(api);
  layout();
  return api;
}
