// Shared overlay long-poll client.
// Each overlay page imports this and registers handlers for event types.

// Imported fonts. Every overlay that polls also gets the user's custom fonts,
// so a font chosen in SPARK renders the same in OBS without each overlay page
// having to know anything about it. The stylesheet is generated per request and
// sent no-store; the font files it points at are content-hashed and cached
// hard, which is what keeps OBS from serving a stale copy.
(function attachFontCss(){
  if(typeof document === 'undefined') return;
  if(document.getElementById('spark-fonts-css')) return;
  const l = document.createElement('link');
  l.id  = 'spark-fonts-css';
  l.rel = 'stylesheet';
  l.href = '/fonts.css';
  document.head.appendChild(l);
})();

// Room for shadows. A Master Overlay box can be given extra room on every side
// (?pad=<px>) so drop shadows are not cut off at the box edge. The page is then
// bigger than the box, so the body is shrunk back to the box and made the frame
// that fixed-position content fills; anything past it, like a shadow, still
// shows in the extra room.
(function applyPad(){
  if(typeof document === 'undefined') return;
  let p = 0;
  try{ p = parseInt(new URLSearchParams(location.search).get('pad'), 10) || 0; }catch(e){}
  if(!(p > 0 && p <= 200)) return;
  if(document.getElementById('spark-pad-css')) return;
  const s = document.createElement('style');
  s.id = 'spark-pad-css';
  s.textContent = 'html{overflow:hidden!important}'
    + 'body{position:fixed!important;left:' + p + 'px!important;top:' + p + 'px!important;right:' + p + 'px!important;bottom:' + p + 'px!important;'
    + 'width:auto!important;height:auto!important;margin:0!important;overflow:visible!important;transform:translate(0,0)}';
  (document.head || document.documentElement).appendChild(s);
})();

const handlers = {};
let anyHandler = null;
let hiddenHandler = null;
let since = 0;
// SPARK's launch id, from the first reply. A different one later means SPARK
// restarted: its event numbers began again from zero, so this page reloads to
// start fresh instead of waiting for numbers above the old count.
let boot = null;
let toolFilter = null; // set before calling startPolling()
// False until the first reply. What that reply carries has already happened, so
// one-off moments in it (a spin, a pop-up, a check-in) are not shown again when
// a page is opened or refreshed; how things stand now comes with it as the
// snapshot. Types named in replayOnLoad are the exception.
let primed = false;
let replay = [];

export function setTool(tool){ toolFilter = tool; }

export function on(type, fn){ handlers[type] = fn; }

// Event types still wanted from before the page opened, such as the chat
// messages that were on screen. Call before startPolling().
export function replayOnLoad(types){ replay = types; }

// Every new event, whatever its type. The Master Overlay uses it to pass
// events on to the tools inside it.
export function onAny(fn){ anyHandler = fn; }

// Overlays switched off on stream. SPARK sends { tool: true } for every tool
// that is off, both with each reply from /events and as an "overlay-hidden"
// event when it changes. A tool page hides itself while its tool is off. The
// Master page hides the boxes itself, so it takes the list through onHidden.
export function onHidden(fn){ hiddenHandler = fn; }

// A page inside SPARK's own window (a tab's live preview) always shows, so the
// streamer can still see and style an overlay that is off on stream. Those
// pages sit in a frame from another origin, which cannot be read.
function inSparkPreview(){
  try{
    if(window.parent === window) return false;
    void window.parent.location.href;
    return false;
  }catch(e){ return true; }
}

let hiddenNow = null;
function applyHidden(map){
  const m = (map && typeof map === 'object') ? map : {};
  if(toolFilter === 'master'){
    if(hiddenHandler){ try{ hiddenHandler(m); }catch(e){} }
    return;
  }
  const off = m[toolFilter] === true && !inSparkPreview();
  if(off === hiddenNow) return;
  hiddenNow = off;
  if(typeof document === 'undefined') return;
  let s = document.getElementById('spark-hidden-css');
  if(off){
    if(!s){
      s = document.createElement('style');
      s.id = 'spark-hidden-css';
      s.textContent = 'html{visibility:hidden!important}';
      (document.head || document.documentElement).appendChild(s);
    }
  } else if(s){
    s.remove();
  }
}

// Browsers allow only 6 open connections to one server, and every overlay page
// holds one open while it waits for events. Inside a Master Overlay, a tool
// page therefore does not wait on its own: it asks once for its starting
// state, then takes its events from the Master page, which already receives
// everything on its one connection (window.__sparkHub, in master.html).
function findHub(){
  try{
    if(window.parent === window) return null;
    const h = window.parent.__sparkHub;
    return h && typeof h.subscribe === 'function' ? h : null;
  }catch(e){ return null; }
}

export function startPolling(){
  const hub = toolFilter && toolFilter !== 'master' ? findHub() : null;
  if(hub) startViaHub(hub);
  else poll();
}

// One event: skipped if already seen, otherwise handed to its handler.
function deliver(ev){
  // Long-poll is at-least-once: if a response is lost client-side after the
  // server sent it, the retry re-delivers the same events. Skip anything we
  // already processed so one-shot events (wheel spins etc.) never replay.
  if(ev._id){
    if(ev._id <= since) return;
    since = ev._id;
  }
  if(anyHandler){ try{ anyHandler(ev); }catch(e){} }
  if(ev.type === 'overlay-hidden') applyHidden(ev.hidden);
  const h = handlers[ev.type];
  if(h) h(ev);
}

// Handles one reply from /events. Returns false when the page is reloading.
function handleReply(data){
  if(data.boot != null){
    if(boot != null && data.boot !== boot){ location.reload(); return false; }
    boot = data.boot;
  }
  if(data.hidden !== undefined) applyHidden(data.hidden);
  if(!primed){
    primed = true;
    if(data.snapshot && handlers['_snapshot']) handlers['_snapshot'](data.snapshot);
    (data.events||[]).forEach(ev => {
      // The Master page's list is for the tools inside it. Each of those has
      // its own starting point and skips what is older.
      if(anyHandler){ try{ anyHandler(ev); }catch(e){} }
      if(replay.includes(ev.type) && handlers[ev.type]) handlers[ev.type](ev);
      if(ev._id > since) since = ev._id;
    });
    if(typeof data.latest === 'number') since = Math.max(since, data.latest);
    return true;
  }
  (data.events||[]).forEach(deliver);
  if((!data.events || data.events.length === 0) && typeof data.latest === 'number'){
    since = Math.max(since, data.latest);
  }
  return true;
}

function eventsUrl(){
  // master gets unfiltered; per-tool pages filter by tool name
  const toolParam = toolFilter && toolFilter !== 'master' ? '&tool=' + toolFilter : '';
  return '/events?since=' + since + toolParam;
}

async function poll(){
  try{
    const res = await fetch(eventsUrl(), { cache:'no-store' });
    if(!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if(!handleReply(data)) return;
    // With nothing sent yet there is no event number to wait from, and SPARK
    // answers straight away.
    setTimeout(poll, since === 0 ? 1000 : 0);
  }catch(e){
    console.warn('overlay poll error:', e);
    setTimeout(poll, 800);
  }
}

// The first request (since=0) is answered straight away, so it never holds a
// connection. After it, events come from the Master page.
async function startViaHub(hub){
  try{
    const res = await fetch(eventsUrl(), { cache:'no-store' });
    if(!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if(!handleReply(data)) return;
  }catch(e){
    console.warn('overlay start error:', e);
    setTimeout(() => startViaHub(hub), 800);
    return;
  }
  let off = null;
  try{ off = hub.subscribe(toolFilter, since, deliver); }
  catch(e){ poll(); return; }
  window.addEventListener('pagehide', () => { try{ if(off) off(); }catch(e){} });
}
