// ── Slide-out notepad ───────────────────────────────────────────────────────
// A tab on the right edge of the window. Click it and a notepad slides out
// over whatever tab is showing. Saves as you type. It is one notepad for the
// whole app, the same whichever profile is active.

import { store } from './store.js';

const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);

let data = { text: '', open: false };
let saveTimer = null;

function persist(){
  clearTimeout(saveTimer);
  const status = $('notesStatus');
  if(status) status.textContent = 'Saving…';
  saveTimer = setTimeout(() => {
    store.notes = data;
    invoke('save_notes', { data })
      .then(() => { if(status) status.textContent = 'Saved'; })
      .catch(e => { if(status) status.textContent = 'Not saved: ' + e; });
  }, 500);
}

function paintCount(){
  const c = $('notesCount');
  if(c) c.textContent = (data.text || '').length.toLocaleString() + ' characters';
}

function setOpen(open, focus){
  data.open = !!open;
  document.body.classList.toggle('notes-open', data.open);
  const h = $('notesHandle');
  if(h) h.title = data.open ? 'Hide notes' : 'Show notes';
  if(data.open && focus) setTimeout(() => { const t = $('notesText'); if(t) t.focus(); }, 220);
  persist();
}

export function initNotes(){
  const d = store.notes || {};
  data = { text: typeof d.text === 'string' ? d.text : '', open: !!d.open };

  const ta = $('notesText');
  if(!ta) return;
  ta.value = data.text;
  paintCount();
  document.body.classList.toggle('notes-open', data.open);

  $('notesHandle').addEventListener('click', () => setOpen(!data.open, true));
  $('notesClose').addEventListener('click', () => setOpen(false));
  ta.addEventListener('input', () => { data.text = ta.value; paintCount(); persist(); });
  ta.addEventListener('keydown', e => { if(e.key === 'Escape'){ e.preventDefault(); setOpen(false); } });
}
