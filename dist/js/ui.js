// In-app dialogs, toasts and undo bars.
//
// The browser's own alert(), confirm() and prompt() stop every script in the
// window until they are answered. In SPARK that means redeems, timers, auto
// messages and overlay updates all wait behind one forgotten popup. These
// versions return Promises and never block anything else.

function esc(s){
  return String(s == null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Plain text in, line breaks kept. Never HTML.
function textHtml(s){ return esc(s).replace(/\n/g, '<br>'); }

let layer = null;
function ensureLayer(){
  if(layer && document.body.contains(layer)) return layer;
  layer = document.createElement('div');
  layer.id = 'spkUiLayer';
  document.body.appendChild(layer);
  return layer;
}

// One dialog at a time; later calls wait their turn so answers never mix.
let chain = Promise.resolve();
function queued(fn){
  const run = chain.then(fn, fn);
  chain = run.catch(()=>{});
  return run;
}

function openDialog({ message, title, input, defaultValue, okText, cancelText, danger }){
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'spk-dlg-scrim';
    wrap.innerHTML =
      '<div class="spk-dlg" role="dialog" aria-modal="true">'
      + (title ? '<div class="spk-dlg-title">' + esc(title) + '</div>' : '')
      + '<div class="spk-dlg-msg">' + textHtml(message) + '</div>'
      + (input ? '<input type="text" class="spk-dlg-input">' : '')
      + '<div class="spk-dlg-btns">'
      + (cancelText !== null ? '<button type="button" class="btn-sm btn-ghost spk-dlg-cancel">' + esc(cancelText || 'Cancel') + '</button>' : '')
      + '<button type="button" class="btn-sm ' + (danger ? 'spk-dlg-danger' : 'btn-gold') + ' spk-dlg-ok">' + esc(okText || 'OK') + '</button>'
      + '</div></div>';
    ensureLayer().appendChild(wrap);

    const inp = wrap.querySelector('.spk-dlg-input');
    if(inp){ inp.value = defaultValue == null ? '' : String(defaultValue); }
    const ok = wrap.querySelector('.spk-dlg-ok');
    const cancel = wrap.querySelector('.spk-dlg-cancel');

    const done = (val) => {
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if(e.key === 'Escape'){ e.preventDefault(); done(input ? null : (cancelText === null ? undefined : false)); }
      else if(e.key === 'Enter' && (!inp || document.activeElement === inp)){ e.preventDefault(); ok.click(); }
    };
    document.addEventListener('keydown', onKey, true);
    ok.addEventListener('click', () => done(input ? inp.value : true));
    if(cancel) cancel.addEventListener('click', () => done(input ? null : false));
    wrap.addEventListener('mousedown', (e) => { if(e.target === wrap && cancel) cancel.click(); });

    setTimeout(() => { (inp || ok).focus(); if(inp) inp.select(); }, 0);
  });
}

// Information only. Resolves when dismissed.
export function uiAlert(message, opts = {}){
  return queued(() => openDialog({ message, title: opts.title, okText: opts.okText || 'OK', cancelText: null }));
}

// Resolves true (OK) or false (Cancel / Escape / click outside).
export function uiConfirm(message, opts = {}){
  return queued(() => openDialog({
    message, title: opts.title, okText: opts.okText, cancelText: opts.cancelText, danger: !!opts.danger,
  }));
}

// Resolves the typed text, or null when cancelled (same contract as prompt()).
export function uiPrompt(message, defaultValue = '', opts = {}){
  return queued(() => openDialog({
    message, title: opts.title, input: true, defaultValue, okText: opts.okText, cancelText: opts.cancelText,
  }));
}

// Short message in the corner that goes away on its own.
// kind: '' | 'ok' | 'warn' | 'err'
export function toast(message, kind = '', ms = 4500){
  const t = document.createElement('div');
  t.className = 'spk-toast' + (kind ? ' spk-toast-' + kind : '');
  t.innerHTML = '<span class="spk-toast-msg">' + textHtml(message) + '</span><button type="button" class="spk-toast-x" title="Dismiss">&#x2715;</button>';
  ensureLayer().appendChild(t);
  const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 250); };
  t.querySelector('.spk-toast-x').addEventListener('click', close);
  if(ms > 0) setTimeout(close, ms);
  return close;
}

// Does the thing straight away and offers an Undo for a few seconds.
//   onUndo   — puts things back. Called if Undo is clicked.
//   onCommit — the part that cannot be taken back (refunds, deleting from
//              another app). Called only once the Undo window has passed.
export function undoToast(message, { onUndo, onCommit, ms = 6000 } = {}){
  const t = document.createElement('div');
  t.className = 'spk-toast spk-toast-undo';
  t.innerHTML = '<span class="spk-toast-msg">' + textHtml(message) + '</span>'
    + '<button type="button" class="btn-sm btn-gold spk-toast-undo-btn">Undo</button>';
  ensureLayer().appendChild(t);
  let settled = false;
  const finish = (undone) => {
    if(settled) return;
    settled = true;
    t.classList.add('out');
    setTimeout(() => t.remove(), 250);
    try{
      if(undone){ if(onUndo) onUndo(); }
      else if(onCommit){ onCommit(); }
    }catch(e){ toast('Something went wrong: ' + (e && e.message ? e.message : e), 'err'); }
  };
  t.querySelector('.spk-toast-undo-btn').addEventListener('click', () => finish(true));
  setTimeout(() => finish(false), ms);
}
