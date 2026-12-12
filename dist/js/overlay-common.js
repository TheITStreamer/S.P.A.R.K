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
let since = 0;
// SPARK's launch id, from the first reply. A different one later means SPARK
// restarted: its event numbers began again from zero, so this page reloads to
// start fresh instead of waiting for numbers above the old count.
let boot = null;
let toolFilter = null; // set before calling startPolling()

export function setTool(tool){ toolFilter = tool; }

export function on(type, fn){ handlers[type] = fn; }

export function startPolling(){
  poll();
}

async function poll(){
  // master gets unfiltered; per-tool pages filter by tool name
  const toolParam = toolFilter && toolFilter !== 'master' ? '&tool=' + toolFilter : '';
  const url = '/events?since=' + since + toolParam;
  try{
    const res = await fetch(url, { cache:'no-store' });
    if(!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if(data.boot != null){
      if(boot != null && data.boot !== boot){ location.reload(); return; }
      boot = data.boot;
    }
    if(data.snapshot && since === 0 && handlers['_snapshot']){
      handlers['_snapshot'](data.snapshot);
    }
    (data.events||[]).forEach(ev=>{
      // Long-poll is at-least-once: if a response is lost client-side after the
      // server sent it, the retry re-delivers the same events. Skip anything we
      // already processed so one-shot events (wheel spins etc.) never replay.
      if(ev._id){
        if(ev._id <= since) return;
        since = ev._id;
      }
      const h = handlers[ev.type];
      if(h) h(ev);
    });
    if((!data.events || data.events.length === 0) && typeof data.latest === 'number'){
      since = Math.max(since, data.latest);
    }
    setTimeout(poll, 0);
  }catch(e){
    console.warn('overlay poll error:', e);
    setTimeout(poll, 800);
  }
}
