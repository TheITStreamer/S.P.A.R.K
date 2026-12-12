// ── Stream markers ───────────────────────────────────────────────────────────
// Two quick ways to drop a Twitch stream marker without opening Broadcast:
//
//   !mark [note]   in chat, for the broadcaster and mods. The note becomes the
//                  marker's description. A custom command named !mark in the
//                  Commands tab takes priority over this one.
//   a hotkey       system-wide, so it works while a game has focus. Default
//                  Ctrl+Alt+M, changeable (or turned off) in Settings.
//
// Both use the same twitch_create_stream_marker call as the Broadcast tab.
// Twitch only accepts markers while the stream is live; its error is passed
// back as-is (in chat for !mark, as a message in SPARK for the hotkey).

import { store } from './store.js';
import { $, esc } from './utils.js';
import { toast } from './ui.js';
import { commandExists } from './commands-tab.js';

const { invoke } = window.__TAURI__.core;

const DEFAULT_HOTKEY = 'CommandOrControl+Alt+M';
let registered = '';          // the accelerator currently registered, if any
let lastStatus = { text:'', bad:false };

function gs(){ return window.__TAURI__ && window.__TAURI__.globalShortcut; }

function hotkeyOn(){ return store.settings.markerHotkeyOn !== false; }
function hotkeyValue(){ return store.settings.markerHotkey || DEFAULT_HOTKEY; }

function errText(e){ return String(e && e.message ? e.message : e); }

async function addMarker(description){
  return invoke('twitch_create_stream_marker', { description: String(description || '').slice(0, 140) });
}

// ── !mark ────────────────────────────────────────────────────────────────────

function onChat(e){
  const d = e.detail || {};
  const msg = String(d.message || '').trim();
  const m = msg.match(/^!mark(?:\s+(.*))?$/i);
  if(!m) return;
  if(!(d.is_mod || d.is_broadcaster)) return;
  if(commandExists('!mark')) return;
  const who = d.display || d.username || '';
  const note = (m[1] || '').trim() || ('Marked by ' + who);
  addMarker(note)
    .then(() => invoke('twitch_send_chat_message', { message: 'Stream marker added.' }))
    .catch(err => invoke('twitch_send_chat_message', { message: 'Could not add a marker: ' + errText(err) }).catch(() => {}));
}

// ── Hotkey ───────────────────────────────────────────────────────────────────

async function onHotkey(ev){
  if(ev && ev.state && ev.state !== 'Pressed') return;
  try{
    await addMarker('Hotkey marker');
    toast('Stream marker added.', 'ok', 2500);
  }catch(err){
    toast('Could not add a marker: ' + errText(err), 'err');
  }
}

async function unregisterCurrent(){
  const api = gs();
  if(!api || !registered) return;
  try{ await api.unregister(registered); }catch(e){}
  registered = '';
}

// Registers whatever Settings says. Reports the result in the Settings card,
// because a hotkey another program already owns fails without any other sign.
async function applyHotkey(){
  await unregisterCurrent();
  const api = gs();
  if(!api){ setStatus('Hotkeys are not available in this build.', true); return; }
  if(!hotkeyOn()){ setStatus('Hotkey is off.', false); return; }
  const key = hotkeyValue();
  try{
    await api.register(key, onHotkey);
    registered = key;
    setStatus('Ready. Press ' + prettyKey(key) + ' anywhere to add a marker while live.', false);
  }catch(err){
    setStatus('Could not use ' + prettyKey(key) + '. Another program may already use it. Pick a different one. (' + errText(err) + ')', true);
  }
}

function prettyKey(k){ return String(k || '').replace(/CommandOrControl/g, 'Ctrl'); }

// ── Settings card ────────────────────────────────────────────────────────────

function setStatus(text, bad){
  lastStatus = { text, bad };
  const el = $('mkHotkeyStatus');
  if(!el) return;
  el.textContent = text;
  el.style.color = bad ? 'var(--warn-ink)' : '';
}

function save(){ invoke('save_app_settings', { data: store.settings }).catch(() => {}); }

// Turns a key press into an accelerator string, e.g. "CommandOrControl+Alt+M".
// A modifier on its own is not a hotkey, so it returns '' until a real key
// arrives with at least one modifier held.
function accelFromEvent(e){
  const mods = [];
  if(e.ctrlKey) mods.push('CommandOrControl');
  if(e.altKey) mods.push('Alt');
  if(e.shiftKey) mods.push('Shift');
  const code = e.code || '';
  let key = '';
  if(/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if(/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if(/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if(/^Numpad[0-9]$/.test(code)) key = 'Num' + code.slice(6);
  else if(['Home','End','PageUp','PageDown','Insert','Delete'].includes(code)) key = code;
  if(!key || !mods.length) return '';
  return mods.concat(key).join('+');
}

function renderCard(){
  const host = $('settMarkerCard');
  if(!host) return;
  host.innerHTML = `
    <h2>Stream marker hotkey</h2>
    <div class="hint" style="margin-bottom:10px">Drops a Twitch stream marker from anywhere, even while a game has focus. Mods and you can also type <code>!mark</code> in chat, with an optional note: <code>!mark clutch play</code>.</div>
    <label class="checkrow" style="margin-top:0"><input type="checkbox" id="mkHotkeyOn" ${hotkeyOn() ? 'checked' : ''}> Use a hotkey</label>
    <div class="row mt">
      <input type="text" id="mkHotkey" readonly value="${esc(prettyKey(hotkeyValue()))}" title="Click, then press the keys you want" style="flex:1;cursor:pointer">
      <button type="button" class="btn-sm btn-ghost" id="mkHotkeyReset">Default</button>
    </div>
    <div class="hint">Click the box, then press the keys you want, for example Ctrl+Alt+M. It needs Ctrl, Alt or Shift plus a letter, number or F key.</div>
    <div class="hint" id="mkHotkeyStatus"></div>`;
  setStatus(lastStatus.text, lastStatus.bad);

  $('mkHotkeyOn').addEventListener('change', e => {
    store.settings.markerHotkeyOn = e.target.checked;
    save(); applyHotkey();
  });
  const box = $('mkHotkey');
  box.addEventListener('focus', () => { box.value = 'Press the keys…'; });
  box.addEventListener('blur', () => { box.value = prettyKey(hotkeyValue()); });
  box.addEventListener('keydown', e => {
    e.preventDefault();
    if(e.key === 'Escape'){ box.blur(); return; }
    const accel = accelFromEvent(e);
    if(!accel) return;
    store.settings.markerHotkey = accel;
    save();
    box.blur();
    applyHotkey();
  });
  $('mkHotkeyReset').addEventListener('click', () => {
    delete store.settings.markerHotkey;
    save();
    box.value = prettyKey(hotkeyValue());
    applyHotkey();
  });
}

// ── Init ─────────────────────────────────────────────────────────────────────

export function initMarkers(){
  window.addEventListener('spark-chat', onChat);
  renderCard();
  // Switching profiles reloads the window, which runs this again with the new
  // profile's hotkey, so nothing has to watch for it here.
  applyHotkey().catch(() => {});
}
