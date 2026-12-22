import { store, toolBlocked, toolEnabled, liveSet, isIgnored } from './store.js';
import { $, esc, flash, initDrag, renderOverlayBar, maskBlocked } from './utils.js';
import { pickTilesHtml } from './kit.js';
import { commandOwnerOutside } from './commands-tab.js';
import { drawWheel, winningIndex, angleForIndex, THEMES, defaultThemeNames } from './wheel.js';
import { playSound as playAudioFile } from './audio.js';
import { uiAlert, uiConfirm, uiPrompt, undoToast, toast } from './ui.js';

const { invoke } = window.__TAURI__.core;

const COLORS_DEFAULT = THEMES['Neon'];

let state = {
  items:[], fullItems:[], themeName:'Neon', customColors:null,
  angle:0, spinning:false, removeWinner:true,
};
let lists = {};
let activeListName = null;
let pendingRemoval = null;
let queue = [];
let winnerAudio = null;
let spinAudio = null;
let soundSettings = { enabled:false, path:null };
let spinSoundSettings = { enabled:false, path:null };
let announceSettings = { enabled:false, message:'🎉 The wheel landed on {winner}!' };
let overlaySettings = { winnerSeconds:5 };
let redeemSettings = { usePoints:true, anyReward:false, rewardId:'' };

// ── Chat commands ─────────────────────────────────────────────────────────────
//   !wheel              lists what is on the wheel, numbered, with each chance
//   !chance 5           one entry's chance, by its number in that list
//   !setchance 5 2%     sets entry 5 to 2%; the others share what is left and
//                       keep their sizes compared with each other
//   !addwheel Pizza     adds an entry
//   !remove 5           takes entry 5 off the wheel
// Each command has its own name, on/off switch and who-can-use-it ticks.
const ROLES = [
  { v:'broadcaster', l:'Broadcaster' },
  { v:'mod',         l:'Mods' },
  { v:'vip',         l:'VIPs' },
  { v:'sub',         l:'Subscribers' },
  { v:'follower',    l:'Followers' },
  { v:'viewer',      l:'Viewers' },
];
const EVERYONE = { broadcaster:true, mod:true, vip:true, sub:true, follower:true, viewer:true };
const MODS     = { broadcaster:true, mod:true, vip:false, sub:false, follower:false, viewer:false };
const CMD_INFO = {
  list:   { label:'List the wheel',   example:'',          what:'Posts every entry with its number and chance.' },
  chance: { label:'Check a chance',   example:' 5',        what:'Replies with one entry\'s chance, picked by its number.' },
  set:    { label:'Set a chance',     example:' 5 2%',     what:'Sets an entry\'s chance. The others share what is left.' },
  add:    { label:'Add to the wheel', example:' Pizza',    what:'Adds an entry to the wheel.' },
  remove: { label:'Remove from the wheel', example:' 5',   what:'Takes an entry off the wheel, picked by its number.' },
};
const CMD_KEYS = ['list','chance','set','add','remove'];
function defaultChatCmds(){
  return {
    cooldown: 10,
    list:   { word:'wheel',     enabled:false, roles:{ ...EVERYONE }, announce:false, color:'primary' },
    chance: { word:'chance',    enabled:false, roles:{ ...EVERYONE } },
    set:    { word:'setchance', enabled:false, roles:{ ...MODS } },
    add:    { word:'addwheel',  enabled:false, roles:{ ...MODS } },
    remove: { word:'remove',    enabled:false, roles:{ ...MODS } },
  };
}
let chatCmds = defaultChatCmds();
const cmdLastUsed = {};   // command key -> time it last ran
const MAX_WEIGHT = 1e9, MIN_WEIGHT = 1e-9;

const canvas = ()=> $('wCanvas');
const ctx    = ()=> canvas().getContext('2d');

function colors(){ return state.customColors?.length ? state.customColors : (THEMES[state.themeName]||THEMES['Neon']); }

// The full list is the master copy that "Reset to full list" restores from.
// Manual edits — reorder, weight, add — belong in it, while an item taken off
// by a spin does not, which is the whole point of Reset. So rather than
// overwriting one with the other, the two are kept in step: slots holding a
// name that is still on the wheel take the next wheel item (so the order and
// weights follow the wheel), slots holding a spun-off winner keep their place,
// and names the full list has never seen are appended.
function syncFull(){
  const known     = new Set(state.fullItems.map(f=>f.name));
  const liveNames = new Set(state.items.map(i=>i.name));
  const ordered   = state.items.filter(i=>known.has(i.name)).map(x=>({...x}));
  let k = 0;
  const out = state.fullItems.map(f =>
    (liveNames.has(f.name) && ordered[k]) ? ordered[k++] : {...f});
  state.items.filter(i=>!known.has(i.name)).forEach(i=>out.push({...i}));
  state.fullItems = out;
}

// ── Import from file ───────────────────────────────────────────────────────────
// .txt: one entry per line. .csv: entry in the first column, optional weight in
// the second (a whole number, 1 or more; anything else counts as 1). A first
// row whose second column is not a number, such as "name,weight", is taken as
// a header and skipped. Blank lines and lines starting with # are ignored.

function splitCsvLine(line){
  const out = []; let cur = '', q = false;
  for(let i = 0; i < line.length; i++){
    const ch = line[i];
    if(q){
      if(ch === '"' && line[i+1] === '"'){ cur += '"'; i++; }
      else if(ch === '"') q = false;
      else cur += ch;
    } else if(ch === '"') q = true;
    else if(ch === ',' || ch === ';' || ch === '\t'){ out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim());
}

function parseWheelFile(text, isCsv){
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)
    .map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const items = [];
  lines.forEach((line, i) => {
    if(!isCsv){ items.push({ name: line.slice(0, 120), weight: 1 }); return; }
    const cols = splitCsvLine(line);
    const name = (cols[0] || '').slice(0, 120);
    const wRaw = (cols[1] || '').trim();
    if(i === 0 && wRaw && !/^\d+$/.test(wRaw)) return;   // header row
    if(!name) return;
    const w = parseInt(wRaw, 10);
    items.push({ name, weight: w >= 1 ? Math.min(w, MAX_WEIGHT) : 1 });
  });
  return items;
}

// Replace / Add / Cancel. A shared ui.js dialog only has two buttons, and
// Cancel must never quietly mean one of the other two.
function askReplaceOrAdd(count, file){
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'spk-dlg-scrim';
    wrap.style.zIndex = '9000';
    wrap.innerHTML = '<div class="spk-dlg" role="dialog" aria-modal="true">'
      + '<div class="spk-dlg-title">Import ' + count + ' entr' + (count === 1 ? 'y' : 'ies') + '</div>'
      + '<div class="spk-dlg-msg">From ' + esc(file) + '. Replace what is on the wheel now, or add these to it?</div>'
      + '<div class="spk-dlg-btns">'
      + '<button type="button" class="btn-sm btn-ghost" data-v="">Cancel</button>'
      + '<button type="button" class="btn-sm" data-v="add">Add to wheel</button>'
      + '<button type="button" class="btn-sm btn-gold" data-v="replace">Replace wheel</button>'
      + '</div></div>';
    const done = v => { document.removeEventListener('keydown', onKey, true); wrap.remove(); resolve(v); };
    const onKey = e => { if(e.key === 'Escape'){ e.preventDefault(); done(''); } };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('mousedown', e => { if(e.target === wrap) done(''); });
    wrap.querySelectorAll('button[data-v]').forEach(b => b.addEventListener('click', () => done(b.dataset.v)));
    document.body.appendChild(wrap);
  });
}

async function importFromFile(){
  if(state.spinning){ toast('Wait for the spin to finish first.', 'warn'); return; }
  let path;
  try{
    path = await window.__TAURI__.dialog.open({ multiple:false, filters:[{ name:'Wheel list', extensions:['txt','csv'] }] });
  }catch(e){ toast('Could not open the file picker: ' + e, 'err'); return; }
  if(!path) return;
  let text;
  try{ text = await window.__TAURI__.fs.readTextFile(path); }
  catch(e){ uiAlert('Could not read that file.\n\n' + e); return; }
  const file = String(path).split(/[\\/]/).pop();
  const items = parseWheelFile(text, /\.csv$/i.test(file));
  if(!items.length){ uiAlert('No entries found in ' + file + '.'); return; }
  const choice = await askReplaceOrAdd(items.length, file);
  if(!choice) return;
  if(choice === 'replace'){
    state.items = items.map(x => ({ ...x }));
    state.fullItems = items.map(x => ({ ...x }));
    pendingRemoval = null;
    $('wheelWinner').innerHTML = '';
  } else {
    items.forEach(x => state.items.push({ ...x }));
    syncFull();
  }
  render();
  toast((choice === 'replace' ? 'Wheel replaced with ' : 'Added ') + items.length + ' entr' + (items.length === 1 ? 'y' : 'ies') + ' from ' + file + '.', 'ok');
}

// ── Persist ────────────────────────────────────────────────────────────────────
let saveTimer = null;
function persist(){
  store.wheel = Object.assign(store.wheel || {}, { chatCmds });
  if(activeListName && lists[activeListName]){
    lists[activeListName].items = state.items;
    lists[activeListName].fullItems = state.fullItems;
    lists[activeListName].themeName = state.themeName;
    lists[activeListName].customColors = state.customColors;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(()=>{
    invoke('save_wheel',{ data:{
      lists, activeListName,
      activeState:{ items:state.items, fullItems:state.fullItems, themeName:state.themeName,
        customColors:state.customColors, removeWinner:state.removeWinner },
      sound: soundSettings, spinSound: spinSoundSettings, announce: announceSettings,
      overlaySettings, redeem: redeemSettings, chatCmds,
    }});
    pushOverlay(); // debounced with the save — render() fires persist() constantly
  },120);
}

async function pushOverlay(){
  await invoke('wheel_overlay_update',{ wheel:{ items:state.items, colors:colors() }});
}

// ── Render ─────────────────────────────────────────────────────────────────────
function draw(){ drawWheel(ctx(), canvas().width, state.items, colors(), state.angle); }

function render(){
  draw();
  renderItemList();
  renderThemePreview();
  $('wSpinBtn').disabled = state.spinning || state.items.length===0;
  $('wFullListNote').textContent = state.fullItems.length
    ? `Full list has ${state.fullItems.length} item(s); ${state.items.length} on wheel.`:'';
  persist();
}

// Chance of each item as a percentage. Items without an explicit weight count as 1.
function chances(){
  const tw = state.items.reduce((s,it)=>s+(it.weight||1),0) || 1;
  return state.items.map(it=>((it.weight||1)/tw)*100);
}
function pctText(p){
  if(p>=99.95 && p<100) return '99.9';
  if(p>=10 || Math.abs(p-Math.round(p))<0.05) return String(Math.round(p));
  if(p>=1) return p.toFixed(1);
  if(p>=0.1) return p.toFixed(1);
  return p.toFixed(2);
}

function renderItemList(){
  const el = $('wItemList'); if(!el) return;
  if(!state.items.length){ el.innerHTML='<div class="hint">Wheel is empty.</div>'; return; }
  const cols = colors(), pcts = chances();
  el.innerHTML = state.items.map((it,i)=>{
    const pct=pctText(pcts[i]);
    return `<div class="item-row" data-i="${i}">
      <span class="tag" title="Number used by the chat commands">${i+1}</span>
      <span class="drag-handle" data-i="${i}">⠿</span>
      <span class="swatch" style="background:${cols[i%cols.length]}"></span>
      <span class="item-name">${esc(it.name)}</span>
      <span class="pct">${pct}%</span>
      <button class="mini" data-act="dec" data-i="${i}">−</button>
      <button class="mini" data-act="inc" data-i="${i}">+</button>
      <button class="mini del" data-act="del" data-i="${i}">✕</button>
    </div>`;
  }).join('');
  initDrag(el,(src,dest)=>{
    const moved=state.items.splice(src,1)[0];
    state.items.splice(dest,0,moved);
    syncFull();
    render();
  });
}

// ── Style tiles ────────────────────────────────────────────────────────────────
function swatchHtml(cols){
  return `<span class="pick-sample" style="display:flex;height:26px;padding:0;border-radius:6px;overflow:hidden">${
    cols.slice(0,8).map(c=>`<span style="flex:1;background:${esc(c)}"></span>`).join('')}</span>`;
}
function themeTilesHtml(){
  const tiles = defaultThemeNames().map(n=>({ id:n, name:n, sampleHtml:swatchHtml(THEMES[n]), on:!state.customColors?.length && state.themeName===n }));
  if(state.customColors?.length) tiles.push({ id:'__custom', name:'Your own', sampleHtml:swatchHtml(state.customColors), on:true });
  return pickTilesHtml(tiles);
}
function renderThemePreview(){
  const el=$('wThemeTiles'); if(!el) return;
  el.innerHTML=themeTilesHtml();
}

// ── Command-triggered actions ────────────────────────────────────────────────
// Fired by the Commands tab's "Trigger a SPARK tool" action. Same shape in
// every tab: check the tool id, honour the Settings toggle silently (the
// command has already replied in chat, so a second "tool is off" message would
// just be noise), then do the thing.
window.addEventListener('spark-action', e => {
  const d = e.detail || {};
  if(d.tool !== 'wheel' || !toolEnabled('wheel')) return;
  if(d.action === 'spin') doSpin(d.user || '');
});

// ── Spin ───────────────────────────────────────────────────────────────────────
function doSpin(redeemer){
  if(state.spinning||state.items.length===0) return;
  if(pendingRemoval!==null){
    if(state.removeWinner){
      const idx=state.items.findIndex(it=>it.name===pendingRemoval);
      if(idx>-1) state.items.splice(idx,1);
    }
    pendingRemoval=null;
    if(state.items.length===0){ render(); return; }
  }
  state.spinning=true; $('wSpinBtn').disabled=true;
  $('wheelWinner').innerHTML='';

  const finalAngle = Math.random()*2*Math.PI;
  const targetIdx  = winningIndex(state.items, finalAngle);
  const winnerName = state.items[targetIdx].name;
  const ws = overlaySettings.winnerSeconds||5;

  // The overlay must spin the SAME wheel the winner was computed on. If a
  // pending winner was just removed above, the overlay still shows the old
  // items (the update normally rides the debounced persist AFTER the spin
  // ends) — so push the current items first, then fire the spin.
  // Fire the sound at the same moment the overlay is told to spin so the SFX
  // lines up with the overlay animation (not the earlier in-app tick).
  pushOverlay()
    .catch(()=>{})
    .then(()=>{
      invoke('wheel_overlay_spin',{ finalAngle, winner:winnerName, winnerSeconds:ws });
      playSpinSound();
    });
  animateTo(finalAngle,()=>{
    pendingRemoval = winnerName;
    liveSet('wheelWinner', winnerName);   // powers {wheelwinner} in the Commands tab
    $('wheelWinner').innerHTML = esc(winnerName)+(redeemer?`<small>spun by ${esc(redeemer)}</small>`:'');
    playSound();
    announceWinner(winnerName, redeemer);
    state.spinning=false;
    render();
    if(queue.length) setTimeout(processQueue,5000);
  });
}

function animateTo(finalAngle, done){
  const turns=5+Math.floor(Math.random()*3);
  let target=finalAngle;
  while(target<state.angle+turns*2*Math.PI) target+=2*Math.PI;
  const startA=state.angle, delta=target-startA, dur=4200, t0=performance.now();
  function frame(now){
    const t=Math.min((now-t0)/dur,1), eased=1-Math.pow(1-t,4);
    state.angle=startA+delta*eased;
    draw();
    if(t<1) requestAnimationFrame(frame); else done();
  }
  requestAnimationFrame(frame);
}

function processQueue(){
  if(state.spinning||queue.length===0) return;
  doSpin(queue.shift());
}

// force: Test buttons bypass the app-wide concurrent-sound cap so a click
// always makes a noise, even mid-spin.
function playSound(force){
  if(!soundSettings.enabled||!soundSettings.path) return;
  winnerAudio = playAudioFile(soundSettings.path, {
    force: !!force,
    onError: (m)=> showSoundWarn(m || 'Sound file missing or incompatible.'),
  });
}
function showSoundWarn(m){ const w=$('wSoundWarn'); if(w){ w.textContent='⚠ '+m; w.style.display='block'; }}

// Spin SFX — plays once when a spin starts, stopped when the wheel lands.
function playSpinSound(){
  stopSpinSound();
  if(!spinSoundSettings.enabled||!spinSoundSettings.path) return;
  // Sustained: it plays for the length of the spin and is stopped on landing,
  // so it's exempt from the concurrent cap rather than hogging a slot.
  spinAudio = playAudioFile(spinSoundSettings.path, {
    loop: false, force: true,
    onError: (m)=>{ const w=$('wSpinSoundWarn'); if(w){ w.textContent='⚠ '+(m || 'Spin sound missing or incompatible.'); w.style.display='block'; }},
  });
}
function stopSpinSound(){
  if(spinAudio){ spinAudio.stop(); spinAudio=null; }
}

// Post the winner to Twitch chat if enabled. {winner} and {spinner} are substituted.
function announceWinner(winnerName, redeemer){
  if(!announceSettings.enabled) return;
  if(!store.twitch.connected){ return; }
  let msg = (announceSettings.message||'').replace(/\{winner\}/gi, winnerName).replace(/\{spinner\}/gi, redeemer||'').replace(/\s+/g,' ').trim();
  if(!msg) return;
  const w=$('wAnnounceWarn'); if(w) w.style.display='none';
  invoke('twitch_send_chat_message',{ message: msg }).catch(e=>{
    if(w){ w.textContent='⚠ Chat: '+e; w.style.display='block'; }
  });
}

// ── Chat commands ──────────────────────────────────────────────────────────────
const SAY_MAX = 500;   // Twitch's limit for one chat message or announcement

function say(text){
  if(!text || !store.twitch.connected) return;
  invoke('twitch_send_chat_message', { message: text }).catch(()=>{});
}

// Long lists are split at the " | " between entries, never inside one.
function sendList(text, parts){
  const chunks = [];
  let cur = text;
  parts.forEach(p=>{
    const add = (cur.endsWith(': ') ? '' : ' | ') + p;
    if((cur + add).length > SAY_MAX && cur.length){ chunks.push(cur); cur = p; }
    else cur += add;
  });
  if(cur) chunks.push(cur);
  const c = chatCmds.list;
  chunks.forEach(m=>{
    const msg = m.slice(0, SAY_MAX);
    if(c.announce) invoke('twitch_send_announcement', { message: msg, color: c.color || 'primary' }).catch(()=>{});
    else say(msg);
  });
}

async function allowed(roles, d){
  const r = roles || {};
  if(d.is_broadcaster) return true;
  if(d.is_mod && r.mod) return true;
  if(d.is_vip && r.vip) return true;
  if(d.is_sub && r.sub) return true;
  if(r.viewer) return true;
  if(r.follower){
    if(d.is_mod || d.is_sub || d.is_vip) return true;
    try{ return await invoke('twitch_check_follower', { userId: d.user_id, broadcasterId: store.twitch.userId }); }
    catch(e){ return false; }
  }
  return false;
}

// A winner waiting to come off the wheel goes now, so the numbers viewers
// see stay the same through the next spin.
function settlePending(){
  if(pendingRemoval===null) return;
  if(state.removeWinner){
    const idx=state.items.findIndex(it=>it.name===pendingRemoval);
    if(idx>-1) state.items.splice(idx,1);
  }
  pendingRemoval=null;
}

// Number from chat ("5", "#5") to an item index, or -1.
function itemIndex(arg){
  const n = parseInt(String(arg||'').replace(/^#/,''),10);
  return (n>=1 && n<=state.items.length) ? n-1 : -1;
}

// The reply for a number that is not on the wheel, naming the range left.
function rangeReply(who, doing){
  const n = state.items.length;
  if(!n) return `@${who} the wheel is empty.`;
  const list = chatCmds.list.enabled ? `, or use !${chatCmds.list.word} to see all options remaining` : '';
  if(n === 1) return `@${who} only 1 option remains. Use 1 ${doing}${list}.`;
  return `@${who} only ${n} options remain. Try picking between 1 and ${n} ${doing}${list}.`;
}

// Sets one item's chance and leaves the rest in proportion to each other.
function setChance(i, pct){
  const others = state.items.reduce((s,it,j)=>j===i?s:s+(it.weight||1),0);
  const w = pct/(100-pct)*others;
  state.items[i].weight = Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, w));
}

async function onWheelChat(d){
  const raw = String(d.message||'').trim();
  if(!raw.startsWith('!')) return;
  const parts = raw.split(/\s+/);
  const word = parts[0].slice(1).toLowerCase();
  const key = CMD_KEYS.find(k=>chatCmds[k].enabled && chatCmds[k].word===word);
  if(!key) return;
  const who = d.display || d.username || '';
  if(isIgnored(d.username)) return;
  if(toolBlocked('wheel', who)) return;
  if(!(await allowed(chatCmds[key].roles, d))) return;
  const isMod = !!(d.is_mod || d.is_broadcaster);
  const now = Date.now();
  const cd = Math.max(0, Number(chatCmds.cooldown)||0)*1000;
  if(!isMod && now-(cmdLastUsed[key]||0) < cd) return;
  cmdLastUsed[key] = now;

  if(key==='list'){
    settlePending(); render();
    if(!state.items.length){ say('The wheel is empty.'); return; }
    const pcts = chances();
    sendList('Wheel: ', state.items.map((it,i)=>`${i+1}. ${it.name} ${pctText(pcts[i])}%`));
    return;
  }
  if(key==='chance'){
    settlePending(); render();
    const i = itemIndex(parts[1]);
    if(i<0){ say(parts[1] ? rangeReply(who, 'to see the chance') : `@${who} usage: !${word} <number>, like !${word} 1`); return; }
    say(`@${who} ${i+1}. ${state.items[i].name} has a ${pctText(chances()[i])}% chance.`);
    return;
  }
  if(key==='set'){
    if(state.spinning){ say(`@${who} wait for the spin to finish.`); return; }
    settlePending();
    const i = itemIndex(parts[1]);
    const p = parseFloat(String(parts[2]||'').replace('%',''));
    if(parts[1] && /^#?\d+$/.test(parts[1]) && i<0){ render(); say(rangeReply(who, 'to set a chance')); return; }
    if(i<0 || !Number.isFinite(p)){ render(); say(`@${who} usage: !${word} <number> <percent>, like !${word} 5 2%`); return; }
    if(state.items.length<2){ render(); say(`@${who} there is only one entry, so it is always 100%.`); return; }
    if(p<=0 || p>=100){ render(); say(`@${who} pick a percent between 0 and 100, like 2% or 50%.`); return; }
    setChance(i, Math.max(0.01, Math.min(99.99, p)));
    syncFull(); render();
    say(`@${who} ${i+1}. ${state.items[i].name} is now ${pctText(chances()[i])}%.`);
    return;
  }
  if(key==='add'){
    if(state.spinning){ say(`@${who} wait for the spin to finish.`); return; }
    const text = raw.slice(parts[0].length).trim().slice(0,120);
    if(!text){ say(`@${who} usage: !${word} <entry>`); return; }
    if(maskBlocked(text).hit){ say(`@${who} that can't go on the wheel.`); return; }
    settlePending();
    if(state.items.some(it=>it.name.toLowerCase()===text.toLowerCase())){ render(); say(`@${who} ${text} is already on the wheel.`); return; }
    state.items.push({ name:text, weight:1 });
    syncFull(); render();
    say(`@${who} added ${text} to the wheel as number ${state.items.length}.`);
    return;
  }
  if(key==='remove'){
    if(state.spinning){ say(`@${who} wait for the spin to finish.`); return; }
    settlePending();
    const i = itemIndex(parts[1]);
    if(i<0){ render(); say(parts[1] ? rangeReply(who, 'to remove one') : `@${who} usage: !${word} <number>, like !${word} 1`); return; }
    // Taken off on purpose, so it leaves the full list too, the same as ✕ in SPARK.
    const gone = state.items[i].name;
    state.items.splice(i,1);
    state.fullItems = state.fullItems.filter(x=>x.name!==gone);
    syncFull(); render();
    const left = state.items.length;
    say(`@${who} removed ${i+1}. ${gone} from the wheel. ${left} option${left===1?'':'s'} remain${left===1?'s':''}.`);
  }
}

// '' when the name is fine, otherwise the reason it is not.
function cmdWordProblem(raw, selfKey){
  const w = String(raw||'').trim().replace(/^!+/,'').toLowerCase();
  if(!w) return 'Give the command a name.';
  if(!/^[a-z0-9]+$/.test(w)) return 'Use one word with letters and numbers only. No spaces or symbols.';
  const clash = CMD_KEYS.find(k=>k!==selfKey && chatCmds[k].word===w);
  if(clash) return `!${w} is already the "${CMD_INFO[clash].label}" command.`;
  let owner='';
  try{ owner = commandOwnerOutside('!'+w, 'wheel'); }catch(e){ owner=''; }
  if(owner) return `!${w} is already used by ${owner}. Pick a different name.`;
  return '';
}

function chatCmdsHtml(){
  const c = chatCmds;
  const block = k => {
    const x = c[k], info = CMD_INFO[k];
    return `<div class="wc-block" style="padding:8px 0;border-top:1px solid var(--row-line)">
      <label class="checkrow" style="margin:0"><input type="checkbox" data-wc="${k}" data-wf="enabled"${x.enabled?' checked':''}> <strong>${info.label}</strong></label>
      <div class="hint" style="margin:2px 0 0">${info.what} Example: <code>!${esc(x.word)}${esc(info.example)}</code></div>
      <div class="row mt"><label style="flex:1" for="wc_${k}_word">Command</label><span style="color:var(--muted)">!</span><input type="text" id="wc_${k}_word" data-wc="${k}" data-wf="word" value="${esc(x.word)}" maxlength="25" style="width:130px"></div>
      <div class="warn" id="wc_${k}_warn" style="display:none"></div>
      <div class="row mt" style="flex-wrap:wrap;gap:2px 12px">${ROLES.map(r=>`<label class="checkrow" style="margin:0"><input type="checkbox" data-wc="${k}" data-wrole="${r.v}"${x.roles[r.v]?' checked':''}${r.v==='broadcaster'?' disabled':''}> ${r.l}</label>`).join('')}</div>
      ${k==='list' ? `<label class="checkrow mt"><input type="checkbox" data-wc="list" data-wf="announce"${x.announce?' checked':''}> Post it as an announcement</label>
      <div class="row mt"${x.announce?'':' hidden'} id="wc_list_colorrow"><label style="flex:1" for="wc_list_color">Announcement colour</label>
        <select id="wc_list_color" data-wc="list" data-wf="color">${[['primary','Your channel colour'],['blue','Blue'],['green','Green'],['orange','Orange'],['purple','Purple']].map(([v,l])=>`<option value="${v}"${x.color===v?' selected':''}>${l}</option>`).join('')}</select></div>` : ''}
    </div>`;
  };
  return `<div class="hint" style="margin:0 0 6px">Numbers match the list on the left. A long list is split over several messages.</div>
    ${CMD_KEYS.map(block).join('')}
    <div class="row mt" style="border-top:1px solid var(--row-line);padding-top:8px"><label style="flex:1" for="wcCooldown">Wait between uses (seconds)</label><input type="number" id="wcCooldown" value="${esc(String(c.cooldown))}" min="0" max="600" style="width:70px"></div>
    <div class="hint">Mods and you skip the wait.</div>`;
}

function buildChatCmds(){
  const el=$('wChatCmds'); if(!el) return;
  el.innerHTML=chatCmdsHtml();
}

function wireChatCmds(){
  const el=$('wChatCmds'); if(!el) return;
  el.addEventListener('change',e=>{
    const t=e.target;
    if(t.id==='wcCooldown'){
      let v=parseInt(t.value,10); if(!Number.isFinite(v)||v<0) v=0; if(v>600) v=600;
      t.value=v; chatCmds.cooldown=v; persist(); return;
    }
    const k=t.dataset.wc; if(!k||!chatCmds[k]) return;
    const x=chatCmds[k];
    if(t.dataset.wrole){ x.roles[t.dataset.wrole]=t.checked; persist(); return; }
    const f=t.dataset.wf;
    if(f==='enabled'){
      if(t.checked){
        const why=cmdWordProblem(x.word,k);
        if(why){ t.checked=false; uiAlert(why); return; }
      }
      x.enabled=t.checked;
    } else if(f==='word'){
      const warn=$('wc_'+k+'_warn');
      const why=cmdWordProblem(t.value,k);
      if(why){ warn.textContent='⚠ '+why; warn.style.display='block'; t.value=x.word; return; }
      warn.style.display='none';
      x.word=t.value.trim().replace(/^!+/,'').toLowerCase();
      persist(); buildChatCmds(); return;
    } else if(f==='announce'){
      x.announce=t.checked;
      const row=$('wc_list_colorrow'); if(row) row.hidden=!t.checked;
    } else if(f==='color'){
      x.color=t.value;
    }
    persist();
  });
}

// ── Saved lists ────────────────────────────────────────────────────────────────
function refreshListSelect(){
  const sel=$('wListSelect'); if(!sel) return;
  const names=Object.keys(lists);
  sel.innerHTML=names.length?names.map(n=>`<option ${n===activeListName?'selected':''}>${esc(n)}</option>`)
    .join(''):'<option value="">(no saved lists)</option>';
  const tag=$('wActiveListTag'); if(tag) tag.textContent=activeListName||'no list';
}
function loadList(name){
  const L=lists[name]; if(!L) return;
  activeListName=name;
  state.items=(L.items||[]).map(x=>({...x}));
  state.fullItems=(L.fullItems||L.items||[]).map(x=>({...x}));
  state.themeName=L.themeName||'Neon';
  state.customColors=L.customColors||null;
  pendingRemoval=null; $('wheelWinner').innerHTML='';
  const bi=$('wBulkInput'); if(bi) bi.value='';
  refreshListSelect(); render();
}

// ── Build left column HTML ─────────────────────────────────────────────────────
function buildLeftColumn(){
  const el=$('wheelLeft'); if(!el) return;
  el.innerHTML=`
  <div class="card">
    <h2>Saved Lists</h2>
    <div class="row"><select id="wListSelect" style="flex:1"></select><button class="btn-sm" id="wLoadBtn">Load</button></div>
    <div class="row mt"><input type="text" id="wNewListName" placeholder="New list name…" style="flex:1"><button class="btn-sm btn-gold" id="wSaveBtn">Save</button></div>
    <div class="row mt"><button class="btn-sm btn-ghost" id="wRenameBtn">Rename</button><button class="btn-sm btn-ghost" id="wDeleteBtn">Delete</button><span class="spacer"></span><span class="tag" id="wActiveListTag">no list</span></div>
  </div>
  <div class="card">
    <h2>Subjects</h2>
    <label for="wBulkInput">Bulk add (one per line)</label>
    <textarea id="wBulkInput" placeholder="Math&#10;History&#10;Science"></textarea>
    <div class="row mt"><button class="btn-sm btn-gold" id="wSetBtn">Set wheel from list</button><button class="btn-sm" id="wAppendBtn">Append</button><button class="btn-sm btn-ghost" id="wImportBtn" title="Load entries from a .txt or .csv file">Import file…</button></div>
    <div class="hint">Import: a .txt file with one entry per line, or a .csv with the entry in the first column and an optional weight in the second, such as a giveaway's number of entries.</div>
    <div class="row mt"><input type="text" id="wQuickAdd" placeholder="Add one subject…" style="flex:1"><button class="btn-sm" id="wQuickAddBtn">Add</button></div>
    <div id="wItemList" style="margin-top:10px"></div>
    <div class="row mt"><button class="btn-sm btn-ghost" id="wResetBtn">Reset to full list</button><label class="checkrow" style="margin:0"><input type="checkbox" id="wRemoveWinner" checked> Remove winner</label></div>
    <div class="hint" id="wFullListNote"></div>
  </div>
  <div class="card">
    <h2>Style</h2>
    <div class="hint" style="margin:0 0 10px">Pick the wheel's colours. The preview on the right changes with it.</div>
    <div id="wThemeTiles"></div>
    <button type="button" class="btn-sm mt" id="wCustomise" aria-expanded="false">Customise every setting</button>
    <div id="wCustomBox" hidden>
      <label class="mt" for="wCustomColors">Your own colours, separated by commas (at least 2)</label>
      <div class="row"><input type="text" id="wCustomColors" placeholder="#ff5d73,#ffc83d,…" style="flex:1"><button class="btn-sm" id="wCustomBtn">Use</button></div>
    </div>
  </div>
  <div class="card">
    <h2>Chat commands</h2>
    <div id="wChatCmds"></div>
  </div>
  <div class="card">
    <h2>Winner Sound</h2>
    <label class="checkrow" style="margin-top:0"><input type="checkbox" id="wSoundEnabled"> Play sound on win</label>
    <div class="row mt"><button class="btn-sm" id="wPickSound">Choose MP3…</button><button class="btn-sm btn-ghost" id="wTestSound">Test</button><button class="btn-sm btn-ghost" id="wClearSound">Clear</button></div>
    <div class="hint" id="wSoundPath">No file selected.</div>
    <div class="warn" id="wSoundWarn" style="display:none"></div>
  </div>
  <div class="card">
    <h2>Spin Sound</h2>
    <label class="checkrow" style="margin-top:0"><input type="checkbox" id="wSpinSoundEnabled"> Play sound while spinning</label>
    <div class="row mt"><button class="btn-sm" id="wPickSpinSound">Choose MP3…</button><button class="btn-sm btn-ghost" id="wTestSpinSound">Test</button><button class="btn-sm btn-ghost" id="wClearSpinSound">Clear</button></div>
    <div class="hint" id="wSpinSoundPath">No file selected.</div>
    <div class="warn" id="wSpinSoundWarn" style="display:none"></div>
  </div>
  <div class="card">
    <h2>Announce Winner in Chat</h2>
    <label class="checkrow" style="margin-top:0"><input type="checkbox" id="wAnnounceEnabled"> Post winner to Twitch chat</label>
    <label for="wAnnounceMsg" style="margin-top:8px">Message: <code>{winner}</code> = winner, <code>{spinner}</code> = who redeemed</label>
    <input type="text" id="wAnnounceMsg" placeholder="🎉 The wheel landed on {winner}!" style="width:100%">
    <div class="hint">Requires Twitch connected (Settings). Sends as your channel.</div>
    <div class="warn" id="wAnnounceWarn" style="display:none"></div>
  </div>
  <div class="card">
    <h2>OBS Overlay <span class="tip-q" tabindex="0" title="Wheel shows up late in OBS, but on time in Meld or a normal browser? OBS slows down the timers of browser sources. Fix: right-click your OBS shortcut, open Properties, and add a space then --disable-background-timer-throttling to the end of Target, after the closing quote. Then open OBS from that shortcut.">?</span></h2>
    <label for="wWinnerSecs">Show winner for (seconds)</label>
    <input type="number" id="wWinnerSecs" min="1" max="60" value="5" style="width:80px">
  </div>
  <div class="card">
    <h2>Twitch: spin on redeem</h2>
    <label class="checkrow"><input type="checkbox" id="wUsePoints" checked> Channel point redeems</label>
    <div id="wRewardPick" class="mt">
      <div class="row"><select id="wRewardSelect" style="flex:1"></select><button class="btn-sm" id="wRefreshRewards">⟳</button></div>
      <label class="checkrow"><input type="checkbox" id="wAnyReward"> Any redeem triggers spin</label>
    </div>
    <div class="row mt"><button class="btn-sm btn-twitch" id="wListenBtn">Start listening</button><button class="btn-sm btn-ghost" id="wStopBtn">Stop</button></div>
    <div class="warn" id="wTwWarn" style="display:none"></div>
  </div>`;
  wireWheelEvents();
  wireChatCmds();
}

// What was in the Bulk add box when it was last put on the wheel.
let bulkUsed='';

function wireWheelEvents(){
  // lists
  $('wSaveBtn').addEventListener('click',()=>{
    let name=$('wNewListName').value.trim()||activeListName;
    if(!name){uiAlert('Enter a list name.');return;}
    // Names typed but not yet put on the wheel go on it now, so the list that is
    // saved is the one on the wheel. Names already used by Set or Append are
    // left out, or saving would undo chances changed since.
    const typed=$('wBulkInput').value===bulkUsed?[]:$('wBulkInput').value.split('\n').map(s=>s.trim()).filter(Boolean);
    if(typed.length){
      if(state.spinning){toast('Wait for the spin to finish first.','warn');return;}
      state.items=typed.map(n=>({name:n,weight:1}));
      state.fullItems=state.items.map(x=>({...x}));
      bulkUsed=$('wBulkInput').value;
      pendingRemoval=null;$('wheelWinner').innerHTML='';
    }
    const si=state.items.map(x=>({...x}));
    const sf=(state.fullItems.length?state.fullItems:state.items).map(x=>({...x}));
    lists[name]={items:si,fullItems:sf,themeName:state.themeName,customColors:state.customColors};
    activeListName=name;$('wNewListName').value='';
    refreshListSelect();if(typed.length) render(); else persist();flash($('wSaveBtn'),'Saved ✓');
  });
  $('wLoadBtn').addEventListener('click',()=>{ const n=$('wListSelect').value; if(n&&lists[n]) loadList(n); });
  $('wRenameBtn').addEventListener('click',async()=>{
    if(!activeListName){uiAlert('Load a list first.');return;}
    const nn=await uiPrompt('Rename to:',activeListName); if(!nn?.trim()) return;
    lists[nn.trim()]=lists[activeListName]; if(nn.trim()!==activeListName) delete lists[activeListName];
    activeListName=nn.trim(); refreshListSelect(); persist();
  });
  $('wDeleteBtn').addEventListener('click',async()=>{
    if(!activeListName||!(await uiConfirm(`Delete "${activeListName}"?`, { okText:'Delete', danger:true }))) return;
    delete lists[activeListName]; activeListName=null; refreshListSelect(); persist();
  });
  // subjects
  $('wSetBtn').addEventListener('click',()=>{
    const lines=$('wBulkInput').value.split('\n').map(s=>s.trim()).filter(Boolean);
    if(lines.length<2){uiAlert('Enter at least 2 subjects.');return;}
    state.items=lines.map(n=>({name:n,weight:1}));
    state.fullItems=state.items.map(x=>({...x}));
    bulkUsed=$('wBulkInput').value;
    pendingRemoval=null;$('wheelWinner').innerHTML='';render();
  });
  $('wAppendBtn').addEventListener('click',()=>{
    $('wBulkInput').value.split('\n').map(s=>s.trim()).filter(Boolean).forEach(n=>{
      state.items.push({name:n,weight:1});
    }); bulkUsed=$('wBulkInput').value; syncFull(); render();
  });
  $('wImportBtn').addEventListener('click', importFromFile);
  $('wQuickAddBtn').addEventListener('click',quickAdd);
  $('wQuickAdd').addEventListener('keydown',e=>{ if(e.key==='Enter') quickAdd(); });
  function quickAdd(){ const v=$('wQuickAdd').value.trim();if(!v)return;state.items.push({name:v,weight:1});syncFull();$('wQuickAdd').value='';render(); }
  $('wResetBtn').addEventListener('click',()=>{
    if(!state.fullItems.length){uiAlert('No full list saved yet.');return;}
    state.items=state.fullItems.map(x=>({...x}));pendingRemoval=null;$('wheelWinner').innerHTML='';render();
  });
  $('wRemoveWinner').addEventListener('change',e=>{ state.removeWinner=e.target.checked;persist(); });
  $('wItemList').addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b||state.spinning)return;
    const i=+b.dataset.i,act=b.dataset.act;
    // Snap to exactly 1 when doubling/halving crosses it, so an item can
    // always get back to equal odds (a chance set from chat rarely lands on a
    // power of two).
    if(act==='inc'){
      const old=state.items[i].weight||1;
      let w=Math.min(MAX_WEIGHT,old*2);
      if(old<1&&w>1) w=1;
      state.items[i].weight=w;
    } else if(act==='dec'){
      const old=state.items[i].weight||1;
      let w=Math.max(MIN_WEIGHT,old/2);
      if(old>1&&w<1) w=1;
      state.items[i].weight=w;
    }
    else if(act==='del'){
      // Removing an item by hand is a decision, so it leaves the full list too.
      // Reset brings back spin winners, not items you took off on purpose.
      const gone=state.items[i].name;
      state.items.splice(i,1);
      state.fullItems=state.fullItems.filter(x=>x.name!==gone);
    }
    syncFull();
    render();
  });
  // style
  $('wThemeTiles').addEventListener('click',e=>{
    const b=e.target.closest?e.target.closest('[data-pick]'):null;
    if(!b||b.dataset.pick==='__custom'||!THEMES[b.dataset.pick]) return;
    state.themeName=b.dataset.pick; state.customColors=null; render();
  });
  $('wCustomise').addEventListener('click',()=>{
    const box=$('wCustomBox'), open=box.hidden;
    box.hidden=!open;
    $('wCustomise').setAttribute('aria-expanded',String(open));
    $('wCustomise').textContent=open?'Hide the detailed settings':'Customise every setting';
    if(open && !$('wCustomColors').value) $('wCustomColors').value=colors().join(',');
  });
  $('wCustomBtn').addEventListener('click',()=>{
    const raw=$('wCustomColors').value.split(',').map(s=>s.trim()).filter(s=>/^#?[0-9a-fA-F]{6}$/.test(s)).map(s=>s.startsWith('#')?s:'#'+s);
    if(raw.length<2){uiAlert('Enter at least 2 hex colours.');return;}
    state.customColors=raw;render();
  });
  // sound
  const dialog=window.__TAURI__.dialog;
  $('wPickSound').addEventListener('click',async()=>{
    const f=await dialog.open({multiple:false,filters:[{name:'Audio',extensions:['mp3','wav','ogg','m4a']}]});
    if(!f)return; soundSettings.path=f;soundSettings.enabled=true;$('wSoundEnabled').checked=true;
    $('wSoundPath').textContent=f;$('wSoundWarn').style.display='none';persist();
  });
  $('wClearSound').addEventListener('click',()=>{ soundSettings.path=null;soundSettings.enabled=false;$('wSoundEnabled').checked=false;$('wSoundPath').textContent='No file selected.';persist(); });
  $('wTestSound').addEventListener('click',()=>{ const p=soundSettings.path;soundSettings.enabled=true;playSound(true);soundSettings.enabled=!!p; });
  $('wSoundEnabled').addEventListener('change',e=>{ soundSettings.enabled=e.target.checked;persist(); });
  // spin sound
  $('wPickSpinSound').addEventListener('click',async()=>{
    const f=await dialog.open({multiple:false,filters:[{name:'Audio',extensions:['mp3','wav','ogg','m4a']}]});
    if(!f)return; spinSoundSettings.path=f;spinSoundSettings.enabled=true;$('wSpinSoundEnabled').checked=true;
    $('wSpinSoundPath').textContent=f;$('wSpinSoundWarn').style.display='none';persist();
  });
  $('wClearSpinSound').addEventListener('click',()=>{ spinSoundSettings.path=null;spinSoundSettings.enabled=false;$('wSpinSoundEnabled').checked=false;$('wSpinSoundPath').textContent='No file selected.';persist(); });
  $('wTestSpinSound').addEventListener('click',()=>{ const en=spinSoundSettings.enabled;spinSoundSettings.enabled=true;playSpinSound();spinSoundSettings.enabled=en; });
  $('wSpinSoundEnabled').addEventListener('change',e=>{ spinSoundSettings.enabled=e.target.checked;persist(); });
  // announce winner in chat
  $('wAnnounceEnabled').addEventListener('change',e=>{ announceSettings.enabled=e.target.checked;persist(); });
  $('wAnnounceMsg').addEventListener('input',e=>{ announceSettings.message=e.target.value;persist(); });
  // overlay settings
  $('wWinnerSecs').addEventListener('change',e=>{ let v=parseInt(e.target.value);if(isNaN(v)||v<1)v=1;if(v>60)v=60;e.target.value=v;overlaySettings.winnerSeconds=v;persist(); });
  // spin
  $('wSpinBtn').addEventListener('click',()=>doSpin());
  // twitch redeems
  $('wListenBtn').addEventListener('click',async()=>{
    try{ await invoke('twitch_connect_eventsub'); }catch(e){ const w=$('wTwWarn');w.textContent='⚠ '+e;w.style.display='block'; }
  });
  $('wStopBtn').addEventListener('click',()=>invoke('twitch_disconnect'));
  $('wRefreshRewards').addEventListener('click',loadRewards);
  $('wAnyReward').addEventListener('change',e=>{
    $('wRewardSelect').disabled=e.target.checked;
    redeemSettings.anyReward=e.target.checked; persist();
  });
  $('wUsePoints').addEventListener('change',e=>{ redeemSettings.usePoints=e.target.checked; persist(); });
  $('wRewardSelect').addEventListener('change',e=>{ redeemSettings.rewardId=e.target.value; persist(); });
  // overlay url bar
  renderOverlayBar('wOverlayMode','wOverlayUrl','wCopyUrl','wheel',store.overlayUrls);
  // redeem listener
  window.addEventListener('spark-redeem',e=>{
    const d=e.detail;
    if(!$('wUsePoints').checked) return;
    if(!$('wAnyReward').checked){
      // Only a reward you picked spins the wheel.
      if(!redeemSettings.rewardId || d.reward_id!==redeemSettings.rewardId) return;
    }
    if(toolBlocked('wheel', d.user_name)) return;
    queue.push(d.user_name||'someone');
    processQueue();
  });
}

async function loadRewards(){
  try{
    const r=await invoke('twitch_get_rewards');
    const sel=$('wRewardSelect');
    const list=r.rewards||[];
    sel.innerHTML=`<option value="">${list.length?'(pick a reward)':'(no rewards)'}</option>`
      +list.map(rw=>`<option value="${rw.id}">${esc(rw.title)} (${rw.cost})</option>`).join('');
    // Show the saved pick. If that reward no longer exists the saved id is
    // kept: it may belong to a reward that comes back.
    if(redeemSettings.rewardId && [...sel.options].some(o=>o.value===redeemSettings.rewardId)){
      sel.value=redeemSettings.rewardId;
    }
    sel.disabled=redeemSettings.anyReward;
  }catch(e){ const w=$('wTwWarn');if(w){w.textContent='⚠ '+e;w.style.display='block';} }
}

// The wheel fills the preview column: as wide as it is, less room for the
// winner line above and the Spin button and URL bar below.
function sizeCanvas(){
  const c=canvas(); if(!c) return;
  const col=c.closest('.right-col');
  const cw=col ? col.clientWidth-48 : window.innerWidth-650;
  const ch=col ? col.clientHeight-270 : window.innerHeight-220;
  if(cw<=0 || ch<=0) return;   // tab hidden: keep the last size
  const s=Math.round(Math.max(320,Math.min(1000,cw,ch)));
  if(c.width===s) return;
  c.width=s;c.height=s;
  const ptr=$('wPointer'); if(ptr) ptr.style.top=(Math.max(56,s*0.16)-26)+'px';
  draw();
}
window.addEventListener('resize',sizeCanvas);

export async function initWheel(){
  buildLeftColumn();
  // restore saved state
  const d=store.wheel;
  lists=d.lists||{};
  soundSettings=Object.assign({enabled:false,path:null},d.sound||{});
  spinSoundSettings=Object.assign({enabled:false,path:null},d.spinSound||{});
  announceSettings=Object.assign({enabled:false,message:'🎉 The wheel landed on {winner}!'},d.announce||{});
  overlaySettings=Object.assign({winnerSeconds:5},d.overlaySettings||{});
  redeemSettings=Object.assign({usePoints:true,anyReward:false,rewardId:''},d.redeem||{});
  const dc=defaultChatCmds(), sc=d.chatCmds||{};
  chatCmds={ cooldown: Number.isFinite(Number(sc.cooldown)) ? Number(sc.cooldown) : dc.cooldown };
  CMD_KEYS.forEach(k=>{
    chatCmds[k]=Object.assign({}, dc[k], sc[k]||{});
    chatCmds[k].roles=Object.assign({}, dc[k].roles, (sc[k]&&sc[k].roles)||{}, { broadcaster:true });
  });
  store.wheel=Object.assign(store.wheel||{}, { chatCmds });
  buildChatCmds();
  window.addEventListener('spark-chat', e=>{ onWheelChat(e.detail||{}); });
  $('wUsePoints').checked=redeemSettings.usePoints;
  $('wAnyReward').checked=redeemSettings.anyReward;
  $('wRewardSelect').disabled=redeemSettings.anyReward;
  if(d.activeState?.items?.length){
    state.items=d.activeState.items;state.fullItems=d.activeState.fullItems||[];
    state.themeName=d.activeState.themeName||'Neon';state.customColors=d.activeState.customColors||null;
    state.removeWinner=d.activeState.removeWinner!==false;
    activeListName=d.activeListName||null;
  }
  $('wRemoveWinner').checked=state.removeWinner;
  $('wSoundEnabled').checked=soundSettings.enabled;
  $('wSoundPath').textContent=soundSettings.path||'No file selected.';
  $('wSpinSoundEnabled').checked=spinSoundSettings.enabled;
  $('wSpinSoundPath').textContent=spinSoundSettings.path||'No file selected.';
  $('wAnnounceEnabled').checked=announceSettings.enabled;
  $('wAnnounceMsg').value=announceSettings.message||'';
  $('wWinnerSecs').value=overlaySettings.winnerSeconds;
  refreshListSelect();
  sizeCanvas();
  const col=canvas() && canvas().closest('.right-col');
  if(col) new ResizeObserver(sizeCanvas).observe(col);   // also fires when the tab is first shown
  render();
  if(store.twitch.connected) loadRewards();
  window.addEventListener('spark-twitch-status', e=>{ if(e.detail?.connected) loadRewards(); });
}
