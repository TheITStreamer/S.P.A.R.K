import { store, toolBlocked, toolEnabled, liveSet, isIgnored } from './store.js';
import { $, esc, flash, renderOverlayBar } from './utils.js';
import { pickTilesHtml } from './kit.js';
import { createStage } from './stage.js';
import { uiAlert, uiConfirm, uiPrompt, toast } from './ui.js';
import { fontOptionsHtml } from './fonts.js';
import { openCreateReward, rewardLabel } from './rewards.js';
import { playSound as playAudioFile } from './audio.js';
import { commandOwnerOutside } from './commands-tab.js';

const { invoke } = window.__TAURI__.core;

// ── Data ───────────────────────────────────────────────────────────────────────
// Several giveaways can exist at once. Each one's name is also its chat
// command: viewers type !<name> to enter it.
//
// An entrant's entries come from three places, counted separately so each has
// its own limit:
//   chat    typing !<name>, up to the giveaway's max per viewer
//   redeem  channel point rewards, each reward worth its own number of entries
//   manual  added by hand in SPARK or by a mod with !<name> add
// A viewer's chance in the draw is their total.

const NAME_RE = /^[a-z0-9]+$/;

function defaultLook(){
  return {
    preset:'classic',
    font:'',
    draw:{ title:'Drawing a winner', bg:'#000000', bgOpacity:70, borderColor:'#ffc83d', borderWidth:3, radius:16, textColor:'#ffffff', titleColor:'#ffc83d', fontSize:32, width:340 },
    winner:{ title:'🎉 Winner 🎉', titleColor:'#ffc83d', nameColor:'#ffffff', glow:true, glowColor:'#ffc83d', titleSize:16, nameSize:48, showBox:false, bg:'#000000', bgOpacity:70, borderColor:'#ffc83d', borderWidth:0, radius:16 },
    notice:{ enabled:false, text:'{user} entered the giveaway!', position:'bottom', seconds:3, bg:'#000000', bgOpacity:75, textColor:'#ffffff', borderColor:'#ffc83d', borderWidth:2, radius:99, fontSize:20 },
  };
}

// The entry reply SPARK used to start with, which is swapped for the new one
// so existing setups get the entry count too.
const OLD_ACCEPTED = '@<<username>> you\'re in the giveaway! Good luck!';
const NEW_ACCEPTED = '@<<username>> your entry is in! You have {entries} entries in !{giveaway}. Good luck!';

function defaultShared(){
  return {
    showEntryCount:true, winnerSeconds:8,
    confirmEntries:true,
    chatEnabled:false,
    chatMsgAccepted:    NEW_ACCEPTED,
    chatMsgNotEligible: '@<<username>> you\'re not eligible to enter.',
    chatMsgRedeemFail:  '@<<username>> that redeem didn\'t count: {reason}. {refund}',
    chatMsgManual:      'Added {user} to !{giveaway} ({entries} entries).',
    chatMsgEntries:     '@<<username>> you have {entries} entries in !{giveaway}.',
    chatMsgNoEntries:   '@<<username>> you haven\'t entered !{giveaway} yet.',
    sounds: {
      drumroll: { enabled:false, path:'', volume:100 },
      fanfare:  { enabled:false, path:'', volume:100 },
    },
    look: defaultLook(),
  };
}

function newGiveaway(name){
  return {
    id: 'ga' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    keepEntries:false, removeWinner:true,
    allowViewer:true, allowFollower:true, allowSubscriber:true, allowVip:true,
    multiEntry:false, maxEntries:3, cooldownSecs:60,
    redeems:[],          // [{ rewardId, entries }]
    redeemMax:0,         // most entries one viewer can get from redeems; 0 = no limit
    entrants:[],         // [{ login, display, userId, chat, redeem, manual }]
  };
}

let giveaways = [];
let activeId = null;
let shared = defaultShared();
const openIds = new Set();     // giveaways taking entries right now; never saved
const winnersById = {};        // id -> [{ name, at }] this session, newest first
const cooldowns = {};          // giveawayId:login -> time of last chat entry
let rewardsCache = [];         // from twitch_get_rewards

function active(){ return giveaways.find(g => g.id === activeId) || giveaways[0]; }
function byName(n){ const k = String(n || '').toLowerCase(); return giveaways.find(g => g.name === k); }
function isOpen(g){ return !!g && openIds.has(g.id); }
function total(e){ return (e.chat || 0) + (e.redeem || 0) + (e.manual || 0); }
function totalEntries(g){ return g.entrants.reduce((s, e) => s + total(e), 0); }

function mergeDeep(base, over){
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if(!over || typeof over !== 'object') return out;
  Object.keys(over).forEach(k => {
    const b = base[k], o = over[k];
    out[k] = (b && typeof b === 'object' && !Array.isArray(b) && o && typeof o === 'object' && !Array.isArray(o))
      ? mergeDeep(b, o) : o;
  });
  return out;
}

function cleanName(raw){ return String(raw || '').trim().replace(/^!+/, '').toLowerCase(); }

// '' when the name is fine, otherwise the reason it is not.
function nameProblem(raw, selfId){
  const n = cleanName(raw);
  if(!n) return 'Give the giveaway a name.';
  if(!NAME_RE.test(n)) return 'Use one word with letters and numbers only. No spaces or symbols.';
  if(n === 'draw') return '"draw" is the command that draws a winner. Pick a different name.';
  if(giveaways.some(g => g.name === n && g.id !== selfId)) return `There is already a giveaway called ${n}.`;
  let owner = '';
  try{ owner = commandOwnerOutside('!' + n, 'giveaway'); }catch(e){ owner = ''; }
  if(owner) return `!${n} is already used by ${owner}. Pick a different name.`;
  return '';
}

// Older saves held one giveaway as { cfg, open, entrants }.
function load(d){
  d = d || {};
  if(Array.isArray(d.giveaways) && d.giveaways.length){
    giveaways = d.giveaways.map(g => {
      const x = Object.assign(newGiveaway(cleanName(g.name) || 'giveaway'), g);
      x.name = cleanName(x.name) || 'giveaway';
      x.redeems = Array.isArray(x.redeems) ? x.redeems.filter(r => r && r.rewardId) : [];
      x.entrants = (x.keepEntries && Array.isArray(x.entrants)) ? x.entrants.filter(e => e && e.login) : [];
      delete x.open;
      return x;
    });
    activeId = d.activeId;
    shared = mergeDeep(defaultShared(), d.shared || {});
  } else {
    const c = d.cfg || {};
    let n = cleanName(c.entryWord) || 'giveaway';
    if(!NAME_RE.test(n)) n = 'giveaway';
    const g = newGiveaway(n);
    ['allowViewer','allowFollower','allowSubscriber','allowVip','multiEntry','maxEntries','cooldownSecs'].forEach(k => {
      if(c[k] !== undefined) g[k] = c[k];
    });
    giveaways = [g];
    activeId = g.id;
    shared = defaultShared();
    ['showEntryCount','winnerSeconds','chatEnabled','chatMsgAccepted','chatMsgNotEligible'].forEach(k => {
      if(c[k] !== undefined) shared[k] = c[k];
    });
  }
  if(!giveaways.some(g => g.id === activeId)) activeId = giveaways[0].id;
  if(shared.chatMsgAccepted === OLD_ACCEPTED) shared.chatMsgAccepted = NEW_ACCEPTED;
  if(/\{chance\}/i.test(shared.chatMsgEntries || '')) shared.chatMsgEntries = defaultShared().chatMsgEntries;
}

function serialize(){
  return {
    version:2,
    activeId,
    shared,
    giveaways: giveaways.map(g => ({ ...g, entrants: g.keepEntries ? g.entrants : [] })),
  };
}

// ── Persist ────────────────────────────────────────────────────────────────────
let saveTimer = null;
function persist(){
  store.giveaway = serialize();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    invoke('save_giveaway', { data: store.giveaway }).catch(e => toast('Could not save the giveaway: ' + e, 'err'));
  }, 300);
  pushOverlay();
}

function pushOverlay(){
  const g = active();
  invoke('giveaway_overlay_update', { state:{
    open: isOpen(g),
    entrantCount: g ? g.entrants.length : 0,
    showCount: !!shared.showEntryCount,
    name: g ? g.name : '',
    look: shared.look,
  }}).catch(() => {});
}

// ── Chat replies ───────────────────────────────────────────────────────────────
function fill(template, v){
  const n = Number(v.entries);
  return String(template || '')
    .replace(/\{entries\}\s+entries/gi, v.entries == null ? '' : `${v.entries} ${n === 1 ? 'entry' : 'entries'}`)
    .replace(/<<username>>/g, v.user || '')
    .replace(/\{user\}/gi, v.user || '')
    .replace(/\{entries\}/gi, v.entries == null ? '' : String(v.entries))
    .replace(/\{giveaway\}/gi, v.giveaway || '')
    .replace(/\{reason\}/gi, v.reason || '')
    .replace(/\{refund\}/gi, v.refund || '')
    .replace(/\s+/g, ' ').trim();
}
function say(template, v, always){
  if((!shared.chatEnabled && !always) || !template) return;
  const msg = fill(template, v);
  if(msg) invoke('twitch_send_chat_message', { message: msg }).catch(() => {});
}

function showNotice(g, e){
  if(!shared.look.notice.enabled) return;
  invoke('giveaway_overlay_entry', { name: e.display, entries: total(e), giveaway: g.name }).catch(() => {});
}

// ── Entrants ───────────────────────────────────────────────────────────────────
function findEntrant(g, login){ return g.entrants.find(e => e.login === login); }

function getEntrant(g, login, display, userId){
  let e = findEntrant(g, login);
  if(!e){
    e = { login, display: display || login, userId: userId || '', chat:0, redeem:0, manual:0 };
    g.entrants.push(e);
  } else {
    if(display) e.display = display;
    if(userId && !e.userId) e.userId = userId;
  }
  return e;
}

function changed(g){
  persist();
  if(g.id === activeId){ renderEntrantList(); renderChips(); }
  else renderChips();
}

// ── Chat entry ─────────────────────────────────────────────────────────────────
// The awaited follower lookup yields, so two quick messages from one viewer
// could both pass the checks. One entry at a time per viewer per giveaway.
const entering = new Set();

async function eligible(g, d){
  if(d.is_mod || d.is_broadcaster) return true;
  if(g.allowViewer) return true;
  if(g.allowSubscriber && d.is_sub) return true;
  if(g.allowVip && d.is_vip) return true;
  if(g.allowFollower){
    try{ return await invoke('twitch_check_follower', { userId: d.user_id, broadcasterId: store.twitch.userId }); }
    catch(e){ return false; }
  }
  return false;
}

async function chatEnter(g, d){
  if(!isOpen(g)) return;
  const login = String(d.username || '').toLowerCase();
  if(!login) return;
  const key = g.id + ':' + login;
  if(entering.has(key)) return;
  entering.add(key);
  try{
    if(!(await eligible(g, d))){ say(shared.chatMsgNotEligible, { user: d.display, giveaway: g.name }); return; }
    if(!isOpen(g)) return;
    const e0 = findEntrant(g, login);
    const had = e0 ? (e0.chat || 0) : 0;
    const cap = g.multiEntry ? Math.max(1, Number(g.maxEntries) || 1) : 1;
    if(had >= cap) return;
    const now = Date.now();
    if(had > 0 && now - (cooldowns[key] || 0) < (Number(g.cooldownSecs) || 0) * 1000) return;
    cooldowns[key] = now;
    const e = getEntrant(g, login, d.display, d.user_id);
    e.chat = had + 1;
    changed(g);
    say(shared.chatMsgAccepted, { user: e.display, entries: total(e), giveaway: g.name }, shared.confirmEntries !== false);
    showNotice(g, e);
  } finally {
    entering.delete(key);
  }
}

// ── Manual entries ─────────────────────────────────────────────────────────────
function addManual(g, rawName, count){
  const display = String(rawName || '').trim().replace(/^@+/, '').slice(0, 50);
  const login = display.toLowerCase();
  if(!login || /\s/.test(login)) return null;
  const n = Math.max(1, Math.min(1000, Math.floor(Number(count) || 1)));
  const e = getEntrant(g, login, findEntrant(g, login) ? '' : display, '');
  e.manual = (e.manual || 0) + n;
  changed(g);
  showNotice(g, e);
  return e;
}

// ── Channel point entries ──────────────────────────────────────────────────────
// A redeem SPARK cannot use is refunded, which Twitch only allows for rewards
// SPARK created with "wait in the request queue" on. Any other reward has
// already been marked done by Twitch, so its points cannot be given back.
function rewardInfo(id){ return rewardsCache.find(r => r.id === id); }
function canSettle(id){
  const r = rewardInfo(id);
  return !!(r && r.manageable && !r.skip_queue);
}

async function settle(d, status){
  if(!canSettle(d.reward_id) || !d.redemption_id) return false;
  try{
    await invoke('twitch_update_redemption', { rewardId: d.reward_id, redemptionId: d.redemption_id, status });
    return true;
  }catch(e){
    toast(`Giveaway: could not ${status === 'CANCELED' ? 'refund' : 'complete'} a redeem from ${d.user_name || 'a viewer'}. Twitch said: ${e}`, 'err');
    return false;
  }
}

async function redeemFailed(g, d, reason){
  const refunded = await settle(d, 'CANCELED');
  say(shared.chatMsgRedeemFail, {
    user: d.user_name || d.user_login, giveaway: g.name, reason,
    refund: refunded ? 'Your points are back.' : '',
  });
}

async function onRedeem(d){
  const g = giveaways.find(x => (x.redeems || []).some(r => r.rewardId === d.reward_id));
  if(!g) return;
  const tier = g.redeems.find(r => r.rewardId === d.reward_id);
  const login = String(d.user_login || d.user_name || '').toLowerCase();
  if(!login) return;
  if(!toolEnabled('giveaway')){ toolBlocked('giveaway', d.user_name); await settle(d, 'CANCELED'); return; }
  if(isIgnored(login)){ await settle(d, 'CANCELED'); return; }
  if(!isOpen(g)){ await redeemFailed(g, d, `!${g.name} is not open`); return; }
  const add = Math.max(1, Math.floor(Number(tier.entries) || 1));
  const e0 = findEntrant(g, login);
  const had = e0 ? (e0.redeem || 0) : 0;
  const max = Math.floor(Number(g.redeemMax) || 0);
  if(max > 0 && had + add > max){
    await redeemFailed(g, d, `that would go over the limit of ${max} entries from channel points`);
    return;
  }
  const e = getEntrant(g, login, d.user_name, d.user_id);
  e.redeem = had + add;
  changed(g);
  say(shared.chatMsgAccepted, { user: e.display, entries: total(e), giveaway: g.name }, shared.confirmEntries !== false);
  showNotice(g, e);
  settle(d, 'FULFILLED');
}

async function loadRewards(){
  try{
    const r = await invoke('twitch_get_rewards');
    rewardsCache = (r && r.rewards) || [];
  }catch(e){
    rewardsCache = [];
  }
  renderRedeemList();
}

// ── Draw sounds ────────────────────────────────────────────────────────────────
// The drumroll plays from the start of the draw and stops when the winner
// shows; the fanfare plays as the winner shows. DRAW_MS is how long the
// overlay's draw runs before the winner appears (its name ticks for 3.9 s,
// then the last name holds for 1.2 s).
const DRAW_MS = 5115;
let drumAudio = null, fanfareTimer = null;

function soundWarn(which, m){
  const w = $('gaSoundWarn_' + which);
  if(w){ w.textContent = '⚠ ' + (m || 'Sound file missing or incompatible.'); w.style.display = 'block'; }
}
function playDrawSound(which, force){
  const snd = shared.sounds[which];
  if(!snd || !snd.path || (!snd.enabled && !force)) return null;
  return playAudioFile(snd.path, {
    volume: snd.volume, force: which === 'drumroll' || !!force,
    onError: m => soundWarn(which, m),
  });
}
function stopDrum(){ if(drumAudio){ drumAudio.stop(); drumAudio = null; } }
function drawSounds(){
  stopDrum(); clearTimeout(fanfareTimer);
  drumAudio = playDrawSound('drumroll');
  fanfareTimer = setTimeout(() => { stopDrum(); playDrawSound('fanfare'); }, DRAW_MS);
}

// ── Draw ───────────────────────────────────────────────────────────────────────
// Returns the winner's name, or '' when there was nobody to draw.
function draw(g){
  g = g || active();
  if(!g || !g.entrants.length){
    if(g && g.id === activeId) flashWinner('No entrants yet!', 2000);
    return '';
  }
  const all = g.entrants.reduce((s, e) => s + total(e), 0);
  let r = Math.random() * all, winner = g.entrants[g.entrants.length - 1];
  for(const e of g.entrants){ r -= total(e); if(r < 0){ winner = e; break; } }
  const names = [...new Set(g.entrants.map(e => e.display))];
  const secs = Number(shared.winnerSeconds) || 8;
  if(g.id !== activeId){ activeId = g.id; buildLeft(); }
  pushOverlay();
  invoke('giveaway_overlay_draw', { winner: winner.display, entries: names, winnerSeconds: secs }).catch(() => {});
  drawSounds();
  flashWinner('Winner: ' + winner.display, secs * 1000);
  liveSet('giveawayWinner', winner.display);   // powers {giveawaywinner}
  const list = winnersById[g.id] || (winnersById[g.id] = []);
  list.unshift({ name: winner.display, at: Date.now() });
  if(list.length > 20) list.pop();
  if(g.removeWinner) g.entrants = g.entrants.filter(e => e !== winner);
  changed(g);
  renderWinnerHistory();
  return winner.display;
}

let winnerHideTimer = null;
function flashWinner(text, ms){
  const win = $('gaWinner'); if(!win) return;
  win.textContent = text; win.style.display = 'block';
  clearTimeout(winnerHideTimer);
  winnerHideTimer = setTimeout(() => { win.style.display = 'none'; }, ms);
}

function setOpen(g, v){
  if(!g) return;
  if(v) openIds.add(g.id); else openIds.delete(g.id);
  pushOverlay();
  renderChips(); renderStatus();
}

// ── Chat commands ──────────────────────────────────────────────────────────────
//   !<name>                      enter
//   !<name> open | close         mods
//   !<name> add <user> [count]   mods: add entries by hand
//   !<name> entries              anyone: how many entries they have
//   !draw <name>                 mods; plain !draw when only one giveaway has entrants
function onChat(d){
  const raw = String(d.message || '').trim();
  if(!raw.startsWith('!')) return;
  const parts = raw.split(/\s+/);
  const cmd = parts[0].slice(1).toLowerCase();
  const sub = (parts[1] || '').toLowerCase();
  const isMod = !!(d.is_mod || d.is_broadcaster);
  const who = d.display || d.username;

  if(cmd === 'draw'){
    if(!isMod) return;
    if(toolBlocked('giveaway', who)) return;
    if(sub){
      const g = byName(sub);
      if(!g){ say('@<<username>> there is no giveaway called {giveaway}.', { user: who, giveaway: sub }); return; }
      draw(g);
      return;
    }
    const withEntries = giveaways.filter(g => g.entrants.length);
    if(giveaways.length === 1 || withEntries.length === 1) draw(withEntries[0] || giveaways[0]);
    else if(!withEntries.length) say('@<<username>> nobody has entered a giveaway yet.', { user: who });
    else say('@<<username>> which one? ' + withEntries.map(g => '!draw ' + g.name).join(' or '), { user: who });
    return;
  }

  const g = byName(cmd);
  if(!g) return;
  if(toolBlocked('giveaway', who)) return;

  if(parts.length === 1){
    if(isIgnored(d.username)) return;
    chatEnter(g, d);
    return;
  }
  if(sub === 'entries'){
    const login = String(d.username || '').toLowerCase();
    const key = 'entries:' + g.id + ':' + login;
    const now = Date.now();
    if(!isMod && now - (cooldowns[key] || 0) < 10000) return;
    cooldowns[key] = now;
    const e = findEntrant(g, login);
    if(!e || !total(e)){ say(shared.chatMsgNoEntries, { user: who, giveaway: g.name }, true); return; }
    say(shared.chatMsgEntries, { user: who, giveaway: g.name, entries: total(e) }, true);
    return;
  }
  if(!isMod) return;
  if(sub === 'open') setOpen(g, true);
  else if(sub === 'close') setOpen(g, false);
  else if(sub === 'add'){
    const target = parts[2];
    if(!target){ say('@<<username>> usage: !{giveaway} add <name> [entries]', { user: who, giveaway: g.name }); return; }
    const e = addManual(g, target, parts[3]);
    if(e) say(shared.chatMsgManual, { user: e.display, entries: total(e), giveaway: g.name });
  }
}

// Commands tab: "Trigger a SPARK tool" -> Giveaway. Works on the giveaway
// picked in the Giveaway tab.
window.addEventListener('spark-action', e => {
  const d = e.detail || {};
  if(d.tool !== 'giveaway' || !toolEnabled('giveaway')) return;
  const g = active();
  if(d.action === 'open')       setOpen(g, true);
  else if(d.action === 'close') setOpen(g, false);
  else if(d.action === 'draw')  draw(g);
});

// ── Export ─────────────────────────────────────────────────────────────────────
function csvCell(v){
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

async function exportEntrants(){
  const g = active();
  if(!g.entrants.length){ toast('There are no entrants to export yet.', 'warn'); return; }
  const day = new Date().toISOString().slice(0, 10);
  let path;
  try{
    path = await window.__TAURI__.dialog.save({
      defaultPath: `SPARK-${g.name}-entrants-${day}.csv`,
      filters: [{ name:'CSV (names and entries)', extensions:['csv'] }, { name:'Text (one name per line)', extensions:['txt'] }],
    });
  }catch(e){ toast('Could not open the save window: ' + e, 'err'); return; }
  if(!path) return;
  let text;
  if(/\.txt$/i.test(path)){
    text = g.entrants.map(e => e.display).join('\r\n') + '\r\n';
  } else {
    const rows = [['Name', 'Entries', 'From chat', 'From channel points', 'Added by hand']]
      .concat(g.entrants.map(e => [e.display, total(e), e.chat || 0, e.redeem || 0, e.manual || 0]));
    // The byte-order mark makes Excel read the file as UTF-8 (emoji, accents).
    text = '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  try{
    await window.__TAURI__.fs.writeTextFile(path, text);
    toast(`Exported ${g.entrants.length} entrant${g.entrants.length === 1 ? '' : 's'}.`, 'ok');
  }catch(e){
    toast('Could not export: ' + (e && e.message ? e.message : e), 'err');
  }
}

// ── Style presets ──────────────────────────────────────────────────────────────
// A preset sets the colours and shapes of the draw box, the winner and the
// entry notice. Wording, sizes and position are left alone.
const PRESETS = [
  { id:'classic', name:'Classic',
    draw:{ bg:'#000000', bgOpacity:70, borderColor:'#ffc83d', borderWidth:3, radius:16, textColor:'#ffffff', titleColor:'#ffc83d' },
    winner:{ titleColor:'#ffc83d', nameColor:'#ffffff', glow:true, glowColor:'#ffc83d', showBox:false },
    notice:{ bg:'#000000', bgOpacity:75, textColor:'#ffffff', borderColor:'#ffc83d', borderWidth:2, radius:99 } },
  { id:'glass', name:'Glass',
    draw:{ bg:'#141620', bgOpacity:80, borderColor:'#3a3f52', borderWidth:1, radius:14, textColor:'#eef0f6', titleColor:'#c4b9ff' },
    winner:{ titleColor:'#c4b9ff', nameColor:'#ffffff', glow:true, glowColor:'#9d8cff', showBox:true, bg:'#141620', bgOpacity:80, borderColor:'#3a3f52', borderWidth:1, radius:14 },
    notice:{ bg:'#141620', bgOpacity:80, textColor:'#eef0f6', borderColor:'#3a3f52', borderWidth:1, radius:12 } },
  { id:'bold', name:'Bold',
    draw:{ bg:'#9d8cff', bgOpacity:100, borderColor:'#0d0f15', borderWidth:0, radius:16, textColor:'#0d0f15', titleColor:'#0d0f15' },
    winner:{ titleColor:'#0d0f15', nameColor:'#0d0f15', glow:false, glowColor:'#ffffff', showBox:true, bg:'#9d8cff', bgOpacity:100, borderColor:'#0d0f15', borderWidth:0, radius:16 },
    notice:{ bg:'#9d8cff', bgOpacity:100, textColor:'#0d0f15', borderColor:'#0d0f15', borderWidth:0, radius:99 } },
  { id:'minimal', name:'Minimal',
    draw:{ bg:'#000000', bgOpacity:35, borderColor:'#ffffff', borderWidth:0, radius:0, textColor:'#ffffff', titleColor:'#ffffff' },
    winner:{ titleColor:'#ffffff', nameColor:'#ffffff', glow:false, glowColor:'#ffffff', showBox:false },
    notice:{ bg:'#000000', bgOpacity:35, textColor:'#ffffff', borderColor:'#ffffff', borderWidth:0, radius:0 } },
  { id:'paper', name:'Paper',
    draw:{ bg:'#f6f1e3', bgOpacity:100, borderColor:'#2b2418', borderWidth:0, radius:6, textColor:'#2b2418', titleColor:'#8a5a12' },
    winner:{ titleColor:'#8a5a12', nameColor:'#2b2418', glow:false, glowColor:'#ffffff', showBox:true, bg:'#f6f1e3', bgOpacity:100, borderColor:'#2b2418', borderWidth:0, radius:6 },
    notice:{ bg:'#f6f1e3', bgOpacity:100, textColor:'#2b2418', borderColor:'#2b2418', borderWidth:0, radius:6 } },
];

function presetMatches(p){
  const L = shared.look;
  return ['draw', 'winner', 'notice'].every(part =>
    Object.keys(p[part]).every(k => String(L[part][k]).toLowerCase() === String(p[part][k]).toLowerCase()));
}

function applyPreset(p){
  ['draw', 'winner', 'notice'].forEach(part => Object.assign(shared.look[part], p[part]));
  shared.look.preset = p.id;
  persist(); buildLeft();
}

function rgba(hex, pct){
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if(!m) return 'transparent';
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(100, Number(pct) || 0)) / 100})`;
}

function sampleHtml(dr, wn){
  const border = Number(dr.borderWidth) ? `1px solid ${dr.borderColor}` : '0';
  const r = Math.min(Number(dr.radius) || 0, 10);
  const glow = wn.glow ? `text-shadow:0 0 6px ${wn.glowColor}` : '';
  return `<span class="pick-sample" style="background:${rgba(dr.bg, dr.bgOpacity)};color:${dr.textColor};border:${border};border-radius:${r}px;text-align:center">`
    + `<span style="color:${dr.titleColor};font-size:.5rem;letter-spacing:.1em">DRAWING</span><br>`
    + `<b style="color:${wn.nameColor};${glow}">CoolViewer42</b></span>`;
}

function presetsHtml(){
  const L = shared.look;
  const tiles = PRESETS.map(p => ({ id:p.id, name:p.name, sampleHtml:sampleHtml(p.draw, Object.assign({}, L.winner, p.winner)), on:presetMatches(p) }));
  if(!tiles.some(t => t.on)) tiles.push({ id:'custom', name:'Your own', sampleHtml:sampleHtml(L.draw, L.winner), on:true });
  return pickTilesHtml(tiles);
}

// ── Detailed look settings ─────────────────────────────────────────────────────
const LOOK_FIELDS = {
  draw: [
    { key:'title', label:'Heading', type:'text', ph:'Leave empty for no heading' },
    { key:'titleColor', label:'Heading colour', type:'color' },
    { key:'textColor', label:'Name colour', type:'color' },
    { key:'fontSize', label:'Name size (px)', type:'number', min:10, max:120 },
    { key:'width', label:'Box width (px)', type:'number', min:120, max:1800 },
    { key:'bg', label:'Background colour', type:'color' },
    { key:'bgOpacity', label:'Background opacity %', type:'number', min:0, max:100 },
    { key:'borderColor', label:'Border colour', type:'color' },
    { key:'borderWidth', label:'Border width (px)', type:'number', min:0, max:20 },
    { key:'radius', label:'Corner rounding (px)', type:'number', min:0, max:200 },
  ],
  winner: [
    { key:'title', label:'Heading', type:'text', ph:'Leave empty for no heading' },
    { key:'titleColor', label:'Heading colour', type:'color' },
    { key:'titleSize', label:'Heading size (px)', type:'number', min:8, max:80 },
    { key:'nameColor', label:'Name colour', type:'color' },
    { key:'nameSize', label:'Name size (px)', type:'number', min:12, max:200 },
    { key:'glow', label:'Glow behind the name', type:'check' },
    { key:'glowColor', label:'Glow colour', type:'color', showIf:b => b.glow },
    { key:'showBox', label:'Put the winner in a box', type:'check' },
    { key:'bg', label:'Background colour', type:'color', showIf:b => b.showBox },
    { key:'bgOpacity', label:'Background opacity %', type:'number', min:0, max:100, showIf:b => b.showBox },
    { key:'borderColor', label:'Border colour', type:'color', showIf:b => b.showBox },
    { key:'borderWidth', label:'Border width (px)', type:'number', min:0, max:20, showIf:b => b.showBox },
    { key:'radius', label:'Corner rounding (px)', type:'number', min:0, max:200, showIf:b => b.showBox },
  ],
  notice: [
    { key:'position', label:'Where it shows', type:'select', options:[['top','Top'],['middle','Middle'],['bottom','Bottom']] },
    { key:'seconds', label:'Shows for (seconds)', type:'number', min:1, max:30 },
    { key:'fontSize', label:'Text size (px)', type:'number', min:8, max:120 },
    { key:'textColor', label:'Text colour', type:'color' },
    { key:'bg', label:'Background colour', type:'color' },
    { key:'bgOpacity', label:'Background opacity %', type:'number', min:0, max:100 },
    { key:'borderColor', label:'Border colour', type:'color' },
    { key:'borderWidth', label:'Border width (px)', type:'number', min:0, max:20 },
    { key:'radius', label:'Corner rounding (px)', type:'number', min:0, max:200 },
  ],
};

function lookFieldsHtml(part){
  const box = shared.look[part];
  return LOOK_FIELDS[part].filter(f => !f.showIf || f.showIf(box)).map(f => {
    const id = `gaL_${part}_${f.key}`;
    if(f.type === 'check'){
      return `<label class="checkrow"><input type="checkbox" id="${id}" data-part="${part}" data-key="${f.key}" data-type="check"${box[f.key] ? ' checked' : ''}> ${f.label}</label>`;
    }
    let input;
    if(f.type === 'color') input = `<input type="color" id="${id}" data-part="${part}" data-key="${f.key}" data-type="color" value="${esc(box[f.key] || '#ffffff')}">`;
    else if(f.type === 'number') input = `<input type="number" id="${id}" data-part="${part}" data-key="${f.key}" data-type="number" value="${esc(String(box[f.key]))}" min="${f.min}" max="${f.max}" style="width:80px">`;
    else if(f.type === 'select') input = `<select id="${id}" data-part="${part}" data-key="${f.key}" data-type="select">${f.options.map(([v, l]) => `<option value="${v}"${box[f.key] === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    else input = `<input type="text" id="${id}" data-part="${part}" data-key="${f.key}" data-type="text" value="${esc(box[f.key] || '')}" placeholder="${esc(f.ph || '')}" style="flex:1;min-width:0" maxlength="80">`;
    return `<div class="row mt"><label style="flex:1" for="${id}">${f.label}</label>${input}</div>`;
  }).join('');
}

// ── Live preview ───────────────────────────────────────────────────────────────
let stage = null;
function initStage(){
  const host = $('gaStage'); if(!host || stage) return;
  stage = createStage(host, {
    title: 'Live preview',
    sizeKey: 'giveaway',
    toolsHtml: `<button type="button" class="btn-sm btn-ghost" id="gaTestDraw">Test draw</button>
      <button type="button" class="btn-sm btn-ghost" id="gaTestNotice">Test entry notice</button>`,
    sources: () => [{ url:(store.overlayUrls || {}).giveaway || '', w:600, h:600, anchor:'c', id:'gaPreviewFrame' }],
  });
  const test = kind => {
    const f = $('gaPreviewFrame');
    if(!f || !f.contentWindow){ toast('The preview is still loading. Try again in a moment.', 'warn'); return; }
    try{ f.contentWindow.postMessage({ type:'spark-ga-test', kind, look: shared.look, giveaway: active().name }, '*'); }catch(e){}
  };
  $('gaTestDraw').addEventListener('click', () => test('draw'));
  $('gaTestNotice').addEventListener('click', () => test('notice'));
}

// ── Render ─────────────────────────────────────────────────────────────────────
function renderChips(){
  const el = $('gaChips'); if(!el) return;
  el.innerHTML = giveaways.map(g => {
    const on = g.id === activeId;
    return `<button type="button" class="btn-sm ${on ? 'btn-gold' : 'btn-ghost'}" data-gaid="${esc(g.id)}" aria-pressed="${on}">!${esc(g.name)}`
      + ` <span class="tag">${isOpen(g) ? 'open' : 'closed'} · ${g.entrants.length}</span></button>`;
  }).join('');
}

function renderStatus(){
  const g = active();
  const pill = $('gaStatusPill'); if(!pill) return;
  const open = isOpen(g);
  pill.textContent = open ? 'OPEN' : 'CLOSED';
  pill.className = 'status-pill ' + (open ? 'pill-open' : 'pill-closed');
  const ob = $('gaOpenBtn'), cb = $('gaCloseBtn');
  if(ob) ob.disabled = open;
  if(cb) cb.disabled = !open;
}

function renderWinnerHistory(){
  const el = $('gaWinnerHistory'); if(!el) return;
  const list = winnersById[activeId] || [];
  if(!list.length){ el.innerHTML = ''; return; }
  const t = ms => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  el.innerHTML = '<div class="hint" style="margin-top:10px;font-weight:600;font-size:.78rem">Winners this session</div>'
    + list.map(w => `<div style="display:flex;gap:8px;font-size:.82rem;padding:2px 0"><span class="tag">${t(w.at)}</span><span>${esc(w.name)}</span></div>`).join('');
}

function renderEntrantList(){
  const g = active();
  const el = $('gaEntrantList'); if(!el) return;
  const cnt = $('gaEntrantCount');
  if(cnt) cnt.textContent = g.entrants.length + (g.entrants.length === 1 ? ' person' : ' people') + ' · ' + totalEntries(g) + ' entries';
  if(!g.entrants.length){ el.innerHTML = '<div class="hint">No entrants yet.</div>'; return; }
  const all = totalEntries(g) || 1;
  el.innerHTML = g.entrants.map((e, i) => {
    const bits = [];
    if(e.chat) bits.push('chat ' + e.chat);
    if(e.redeem) bits.push('points ' + e.redeem);
    if(e.manual) bits.push('added ' + e.manual);
    const pct = total(e) / all * 100;
    return `<div class="entrant-row">
      <span class="entrant-count">${i + 1}</span>
      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(e.display)}</span>
      <span class="hint" style="margin:0;font-size:.72rem">${esc(bits.join(' · '))}</span>
      <span class="tag" title="Chance to win">${total(e)} · ${pct >= 1 ? pct.toFixed(0) : pct.toFixed(1)}%</span>
      <button type="button" class="btn-sm btn-ghost" data-login="${esc(e.login)}" aria-label="Remove ${esc(e.display)}">✕</button>
    </div>`;
  }).join('');
}

function renderRedeemList(){
  const el = $('gaRedeemList'); if(!el) return;
  const g = active();
  if(!g.redeems.length){ el.innerHTML = '<div class="hint">No rewards linked yet.</div>'; return; }
  const optionsFor = sel => {
    const known = rewardsCache.some(r => r.id === sel);
    return (known ? '' : `<option value="${esc(sel)}" selected>${sel ? 'Reward not found on Twitch' : 'Pick a reward…'}</option>`)
      + rewardsCache.map(r => `<option value="${esc(r.id)}"${r.id === sel ? ' selected' : ''}>${esc(rewardLabel(r))} (${esc(String(r.cost))})</option>`).join('');
  };
  el.innerHTML = g.redeems.map((r, i) => {
    const info = rewardInfo(r.rewardId);
    const note = !info ? '' : (info.manageable && !info.skip_queue) ? 'Points come back if it can\'t be used.' : 'Points can\'t be given back for this reward.';
    return `<div class="row mt" style="gap:6px;flex-wrap:wrap">
      <select data-ri="${i}" data-rf="rewardId" style="flex:1;min-width:140px" aria-label="Reward">${optionsFor(r.rewardId)}</select>
      <input type="number" data-ri="${i}" data-rf="entries" value="${esc(String(r.entries))}" min="1" max="1000" style="width:70px" aria-label="Entries for this reward">
      <span class="hint" style="margin:0">entries</span>
      <button type="button" class="btn-sm btn-ghost" data-rdel="${i}" aria-label="Remove this reward">✕</button>
    </div>${note ? `<div class="hint" style="margin-top:2px">${note}</div>` : ''}`;
  }).join('');
}

// ── Build UI ───────────────────────────────────────────────────────────────────
const CUSTOM_KEY = 'spark_giveaway_custom';
function customOpen(){ try{ return localStorage.getItem(CUSTOM_KEY) === '1'; }catch(e){ return false; } }

function buildLeft(){
  const el = $('giveawayLeft'); if(!el) return;
  const scroller = el.parentElement;
  const keepScroll = scroller ? scroller.scrollTop : 0;
  const g = active();
  const L = shared.look;
  const open = customOpen();
  el.innerHTML = `
  <div class="card">
    <h2><span style="flex:1">Giveaways</span><button type="button" class="btn-sm btn-ghost" id="gaNewBtn">+ New giveaway</button></h2>
    <div class="row" id="gaChips" style="flex-wrap:wrap;gap:6px"></div>
    <div class="row mt" style="align-items:center"><strong style="flex:1">!${esc(g.name)}</strong><span class="status-pill pill-closed" id="gaStatusPill">CLOSED</span></div>
    <div class="row mt">
      <button type="button" class="btn-green full" id="gaOpenBtn">Open</button>
      <button type="button" class="btn-accent full" id="gaCloseBtn">Close</button>
      <button type="button" class="btn-gold full" id="gaDrawBtn">Draw winner</button>
    </div>
    <div class="ok" id="gaWinner" style="display:none;font-size:1.1rem;text-align:center;margin-top:8px"></div>
    <div class="hint mt">Viewers type <code>!${esc(g.name)}</code> to enter and <code>!${esc(g.name)} entries</code> to see how many they have. Mods can use <code>!${esc(g.name)} open</code>, <code>!${esc(g.name)} close</code>, <code>!${esc(g.name)} add name 3</code> and <code>!draw ${esc(g.name)}</code>.</div>
    <div id="gaWinnerHistory"></div>
  </div>
  <div class="card">
    <h2><span style="flex:1">Entrants</span>
      <button type="button" class="btn-sm btn-ghost" id="gaExportBtn">Export…</button>
      <button type="button" class="btn-sm btn-ghost" id="gaClearBtn">Clear all</button></h2>
    <div class="row">
      <input type="text" id="gaManualName" placeholder="Add someone by name" maxlength="50" style="flex:1;min-width:0" aria-label="Name to add">
      <input type="number" id="gaManualCount" value="1" min="1" max="1000" style="width:64px" aria-label="Entries to add">
      <button type="button" class="btn-sm btn-gold" id="gaManualAdd">Add</button>
    </div>
    <div class="hint mt" id="gaEntrantCount"></div>
    <div id="gaEntrantList" class="mt"></div>
  </div>
  <div class="card">
    <h2>Style</h2>
    <div class="hint" style="margin:0 0 10px">Pick a look for the draw and the winner. The preview on the right changes with it.</div>
    <div id="gaPresets">${presetsHtml()}</div>
    <label class="checkrow mt"><input type="checkbox" id="gaNoticeOn"${L.notice.enabled ? ' checked' : ''}> Show a notice on screen when someone enters</label>
    <div class="row mt"${L.notice.enabled ? '' : ' hidden'} id="gaNoticeTextRow"><input type="text" id="gaNoticeText" value="${esc(L.notice.text)}" maxlength="120" style="flex:1;min-width:0" aria-label="Entry notice text"></div>
    <div class="hint"${L.notice.enabled ? '' : ' hidden'} id="gaNoticeHint"><code>{user}</code> who entered, <code>{entries}</code> their entries, <code>{giveaway}</code> the giveaway name</div>
    <label class="checkrow mt"><input type="checkbox" id="gaShowCount"${shared.showEntryCount ? ' checked' : ''}> Show how many have entered while it's open</label>
    <div class="row mt"><label style="flex:1" for="gaWinnerSecs">Show the winner for (seconds)</label><input type="number" id="gaWinnerSecs" value="${esc(String(shared.winnerSeconds))}" min="1" max="60" style="width:70px"></div>
    <button type="button" class="btn-sm mt" id="gaCustomise" aria-expanded="${open}">${open ? 'Hide the detailed settings' : 'Customise every setting'}</button>
    <div id="gaCustomBox"${open ? '' : ' hidden'}>
      <h3 class="tk-sub">Draw box</h3>
      ${lookFieldsHtml('draw')}
      <h3 class="tk-sub">Winner</h3>
      ${lookFieldsHtml('winner')}
      <h3 class="tk-sub">Entry notice</h3>
      ${lookFieldsHtml('notice')}
      <h3 class="tk-sub">Whole overlay</h3>
      <div class="row mt"><label style="flex:1" for="gaFont">Font</label>
        <select id="gaFont" style="min-width:160px">${fontOptionsHtml(L.font, { blank:'Default (Georgia)' })}</select>
      </div>
    </div>
  </div>
  <div class="card">
    <h2>This giveaway</h2>
    <div class="row"><label style="flex:1" for="gaName">Name and chat command</label><span style="color:var(--muted)">!</span><input type="text" id="gaName" value="${esc(g.name)}" maxlength="25" style="width:140px"></div>
    <div class="hint">One word, letters and numbers only.</div>
    <div class="warn" id="gaNameWarn" style="display:none"></div>
    <label class="checkrow mt"><input type="checkbox" id="gaKeep"${g.keepEntries ? ' checked' : ''}> Keep entries between streams</label>
    <div class="hint">Entries stay until you clear them, even when SPARK closes.</div>
    <label class="checkrow mt"><input type="checkbox" id="gaRemoveWinner"${g.removeWinner ? ' checked' : ''}> Take the winner out of the list after a draw</label>
    <button type="button" class="btn-sm btn-ghost mt" id="gaDeleteBtn"${giveaways.length < 2 ? ' disabled title="You need at least one giveaway"' : ''}>Delete this giveaway</button>
  </div>
  <div class="card">
    <h2>Entry rules</h2>
    <label>Who can enter with <code>!${esc(g.name)}</code></label>
    <label class="checkrow"><input type="checkbox" id="gaAllowViewer"${g.allowViewer ? ' checked' : ''}> Viewers</label>
    <label class="checkrow"><input type="checkbox" id="gaAllowFollower"${g.allowFollower ? ' checked' : ''}> Followers</label>
    <label class="checkrow"><input type="checkbox" id="gaAllowSub"${g.allowSubscriber ? ' checked' : ''}> Subscribers</label>
    <label class="checkrow"><input type="checkbox" id="gaAllowVip"${g.allowVip !== false ? ' checked' : ''}> VIPs</label>
    <hr class="sep">
    <label class="checkrow"><input type="checkbox" id="gaMultiEntry"${g.multiEntry ? ' checked' : ''}> Let viewers enter more than once from chat</label>
    <div id="gaMultiOpts"${g.multiEntry ? '' : ' hidden'}>
      <div class="row mt"><label style="flex:1" for="gaMaxEntries">Most entries from chat per viewer</label><input type="number" id="gaMaxEntries" value="${esc(String(g.maxEntries))}" min="1" max="100" style="width:70px"></div>
      <div class="row mt"><label style="flex:1" for="gaCooldown">Wait between entries (seconds)</label><input type="number" id="gaCooldown" value="${esc(String(g.cooldownSecs))}" min="0" style="width:70px"></div>
    </div>
  </div>
  <div class="card">
    <h2>Channel point entries</h2>
    <div class="hint" style="margin:0 0 6px">Link rewards and choose how many entries each one gives. Anyone who can redeem a reward gets its entries, whatever the rules above say.</div>
    <div id="gaRedeemList"></div>
    <div class="row mt" style="flex-wrap:wrap;gap:6px">
      <button type="button" class="btn-sm" id="gaAddRedeem">+ Link a reward</button>
      <button type="button" class="btn-sm btn-ghost" id="gaNewReward">+ New reward</button>
      <button type="button" class="btn-sm btn-ghost" id="gaRefreshRewards" aria-label="Reload rewards from Twitch">⟳</button>
    </div>
    <div class="row mt"><label style="flex:1" for="gaRedeemMax">Most entries from channel points per viewer</label><input type="number" id="gaRedeemMax" value="${esc(String(g.redeemMax || 0))}" min="0" style="width:70px"></div>
    <div class="hint">0 means no limit. A redeem that would go over it, or comes in while the giveaway is closed, doesn't count. Rewards made with <strong>+ New reward</strong> here give the points back when that happens.</div>
  </div>
  <div class="card">
    <h2>Chat replies</h2>
    <label class="checkrow"><input type="checkbox" id="gaConfirm"${shared.confirmEntries !== false ? ' checked' : ''}> Confirm each entry in chat</label>
    <label class="mt" for="gaChatAccepted">Entry accepted</label>
    <input type="text" id="gaChatAccepted" value="${esc(shared.chatMsgAccepted || '')}" style="width:100%;font-size:.82rem">
    <hr class="sep">
    <label class="checkrow"><input type="checkbox" id="gaChatEnabled"${shared.chatEnabled ? ' checked' : ''}> Send the other replies below</label>
    <label class="mt" for="gaChatNotEligible">Not allowed to enter</label>
    <input type="text" id="gaChatNotEligible" value="${esc(shared.chatMsgNotEligible || '')}" style="width:100%;font-size:.82rem">
    <label class="mt" for="gaChatRedeemFail">Channel point redeem didn't count</label>
    <input type="text" id="gaChatRedeemFail" value="${esc(shared.chatMsgRedeemFail || '')}" style="width:100%;font-size:.82rem">
    <label class="mt" for="gaChatManual">Mod added someone</label>
    <input type="text" id="gaChatManual" value="${esc(shared.chatMsgManual || '')}" style="width:100%;font-size:.82rem">
    <label class="mt" for="gaChatEntries">Reply to <code>!${esc(g.name)} entries</code></label>
    <input type="text" id="gaChatEntries" value="${esc(shared.chatMsgEntries || '')}" style="width:100%;font-size:.82rem">
    <label class="mt" for="gaChatNoEntries">Reply to <code>!${esc(g.name)} entries</code> when they haven't entered</label>
    <input type="text" id="gaChatNoEntries" value="${esc(shared.chatMsgNoEntries || '')}" style="width:100%;font-size:.82rem">
    <div class="hint">These two always reply, even with chat messages off, because the viewer asked.</div>
    <div class="hint mt"><code>&lt;&lt;username&gt;&gt;</code> or <code>{user}</code> the viewer, <code>{entries}</code> their entries, <code>{giveaway}</code> the giveaway, <code>{reason}</code> why a redeem didn't count, <code>{refund}</code> says their points are back when they are.</div>
    <button type="button" class="btn-sm btn-gold full mt" id="gaSaveChatSettings">Save chat replies</button>
  </div>
  <div class="card">
    <h2>Sounds</h2>
    <div class="hint" style="margin:0 0 6px">Optional. Played by SPARK on your computer, the same way as the Wheel's sounds.</div>
    ${soundRowHtml('drumroll', 'While it\'s picking', 'Plays when the draw starts and stops when the winner shows, about 5 seconds later.')}
    ${soundRowHtml('fanfare', 'When the winner shows', '')}
  </div>`;
  wireLeft();
  wireSounds();
  renderChips(); renderStatus(); renderEntrantList(); renderWinnerHistory(); renderRedeemList();
  if(scroller) scroller.scrollTop = keepScroll;
}

function soundRowHtml(which, label, hint){
  const snd = shared.sounds[which];
  return `<div style="padding:6px 0">
    <label class="checkrow" style="margin:0"><input type="checkbox" id="gaSnd_${which}"${snd.enabled ? ' checked' : ''}> <strong>${label}</strong></label>
    ${hint ? `<div class="hint" style="margin:2px 0 0">${hint}</div>` : ''}
    <div class="row mt" style="flex-wrap:wrap;gap:6px">
      <button type="button" class="btn-sm" data-snd-pick="${which}">Choose MP3…</button>
      <button type="button" class="btn-sm btn-ghost" data-snd-test="${which}">Test</button>
      <button type="button" class="btn-sm btn-ghost" data-snd-clear="${which}">Clear</button>
      <label for="gaSndVol_${which}" style="margin:0 0 0 auto">Volume</label>
      <input type="number" id="gaSndVol_${which}" value="${esc(String(snd.volume))}" min="0" max="100" style="width:64px">
    </div>
    <div class="hint" style="word-break:break-all">${esc(snd.path || 'No file selected.')}</div>
    <div class="warn" id="gaSoundWarn_${which}" style="display:none"></div>
  </div>`;
}

function wireSounds(){
  const card = $('gaSnd_drumroll') && $('gaSnd_drumroll').closest('.card');
  if(!card) return;
  ['drumroll', 'fanfare'].forEach(which => {
    const snd = shared.sounds[which];
    $('gaSnd_' + which).addEventListener('change', e => { snd.enabled = e.target.checked; persist(); });
    $('gaSndVol_' + which).addEventListener('change', e => {
      const v = Math.max(0, Math.min(100, Math.round(Number(e.target.value))));
      snd.volume = Number.isFinite(v) ? v : 100; e.target.value = snd.volume; persist();
    });
  });
  card.addEventListener('click', async e => {
    const b = e.target.closest ? e.target.closest('button') : null;
    if(!b) return;
    if(b.dataset.sndPick){
      const which = b.dataset.sndPick;
      let f;
      try{ f = await window.__TAURI__.dialog.open({ multiple:false, filters:[{ name:'Audio', extensions:['mp3','wav','ogg','m4a'] }] }); }
      catch(err){ toast('Could not open the file picker: ' + err, 'err'); return; }
      if(!f) return;
      shared.sounds[which].path = f;
      shared.sounds[which].enabled = true;
      persist(); buildLeft();
    } else if(b.dataset.sndTest){
      const which = b.dataset.sndTest;
      if(!shared.sounds[which].path){ toast('Choose an MP3 first.', 'warn'); return; }
      const w = $('gaSoundWarn_' + which); if(w) w.style.display = 'none';
      if(which === 'drumroll'){ stopDrum(); drumAudio = playDrawSound('drumroll', true); setTimeout(stopDrum, DRAW_MS); }
      else playDrawSound('fanfare', true);
    } else if(b.dataset.sndClear){
      const which = b.dataset.sndClear;
      shared.sounds[which].path = '';
      shared.sounds[which].enabled = false;
      persist(); buildLeft();
    }
  });
}

function wireLeft(){
  const g = active();
  const num = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

  $('gaChips').addEventListener('click', e => {
    const b = e.target.closest ? e.target.closest('[data-gaid]') : null;
    if(!b || b.dataset.gaid === activeId) return;
    activeId = b.dataset.gaid;
    persist(); buildLeft();
  });
  $('gaNewBtn').addEventListener('click', async () => {
    const raw = await uiPrompt('Name for the new giveaway. Viewers type it after ! to enter, so use one word with letters and numbers only.', '');
    if(raw == null) return;
    const why = nameProblem(raw, null);
    if(why){ uiAlert(why); return; }
    const ng = newGiveaway(cleanName(raw));
    giveaways.push(ng);
    activeId = ng.id;
    persist(); buildLeft();
  });
  $('gaOpenBtn').addEventListener('click', () => setOpen(g, true));
  $('gaCloseBtn').addEventListener('click', () => setOpen(g, false));
  $('gaDrawBtn').addEventListener('click', () => draw(g));

  // Entrants
  $('gaExportBtn').addEventListener('click', exportEntrants);
  $('gaClearBtn').addEventListener('click', async () => {
    if(!g.entrants.length) return;
    if(!(await uiConfirm(`Clear all ${g.entrants.length} entrants from !${g.name}?`, { okText:'Clear', danger:true }))) return;
    g.entrants = [];
    Object.keys(cooldowns).forEach(k => { if(k.startsWith(g.id + ':')) delete cooldowns[k]; });
    changed(g);
  });
  const manualAdd = () => {
    const name = $('gaManualName').value.trim().replace(/^@+/, '');
    if(!name){ return; }
    if(/\s/.test(name)){ uiAlert('Twitch names have no spaces.'); return; }
    if(addManual(g, name, $('gaManualCount').value)){ $('gaManualName').value = ''; $('gaManualName').focus(); }
  };
  $('gaManualAdd').addEventListener('click', manualAdd);
  $('gaManualName').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); manualAdd(); } });
  $('gaEntrantList').addEventListener('click', e => {
    const b = e.target.closest ? e.target.closest('button[data-login]') : null;
    if(!b) return;
    g.entrants = g.entrants.filter(x => x.login !== b.dataset.login);
    changed(g);
  });

  // Style
  $('gaPresets').addEventListener('click', e => {
    const b = e.target.closest ? e.target.closest('[data-pick]') : null;
    const p = b && PRESETS.find(x => x.id === b.dataset.pick);
    if(p) applyPreset(p);
  });
  $('gaNoticeOn').addEventListener('change', e => {
    shared.look.notice.enabled = e.target.checked;
    ['gaNoticeTextRow', 'gaNoticeHint'].forEach(id => { $(id).hidden = !e.target.checked; });
    persist();
  });
  $('gaNoticeText').addEventListener('input', e => { shared.look.notice.text = e.target.value; persist(); });
  $('gaShowCount').addEventListener('change', e => { shared.showEntryCount = e.target.checked; persist(); });
  $('gaWinnerSecs').addEventListener('change', e => { shared.winnerSeconds = num(e.target.value, 1, 60, 8); e.target.value = shared.winnerSeconds; persist(); });
  $('gaCustomise').addEventListener('click', () => {
    try{ localStorage.setItem(CUSTOM_KEY, customOpen() ? '0' : '1'); }catch(e){}
    buildLeft();
  });
  $('gaCustomBox').addEventListener('input', onLookInput);
  $('gaCustomBox').addEventListener('change', onLookInput);
  $('gaFont').addEventListener('change', e => { shared.look.font = e.target.value; persist(); });

  // This giveaway
  $('gaName').addEventListener('change', e => {
    const warn = $('gaNameWarn');
    const why = nameProblem(e.target.value, g.id);
    if(why){ warn.textContent = '⚠ ' + why; warn.style.display = 'block'; e.target.value = g.name; return; }
    warn.style.display = 'none';
    g.name = cleanName(e.target.value);
    persist(); buildLeft();
  });
  $('gaKeep').addEventListener('change', e => { g.keepEntries = e.target.checked; persist(); });
  $('gaRemoveWinner').addEventListener('change', e => { g.removeWinner = e.target.checked; persist(); });
  $('gaDeleteBtn').addEventListener('click', async () => {
    if(giveaways.length < 2) return;
    if(!(await uiConfirm(`Delete the !${g.name} giveaway and its ${g.entrants.length} entrants?`, { okText:'Delete', danger:true }))) return;
    openIds.delete(g.id);
    delete winnersById[g.id];
    giveaways = giveaways.filter(x => x.id !== g.id);
    activeId = giveaways[0].id;
    persist(); buildLeft();
  });

  // Entry rules
  $('gaAllowViewer').addEventListener('change', e => { g.allowViewer = e.target.checked; persist(); });
  $('gaAllowFollower').addEventListener('change', e => { g.allowFollower = e.target.checked; persist(); });
  $('gaAllowSub').addEventListener('change', e => { g.allowSubscriber = e.target.checked; persist(); });
  $('gaAllowVip').addEventListener('change', e => { g.allowVip = e.target.checked; persist(); });
  $('gaMultiEntry').addEventListener('change', e => { g.multiEntry = e.target.checked; $('gaMultiOpts').hidden = !e.target.checked; persist(); });
  $('gaMaxEntries').addEventListener('change', e => { g.maxEntries = num(e.target.value, 1, 100, 3); e.target.value = g.maxEntries; persist(); });
  $('gaCooldown').addEventListener('change', e => { g.cooldownSecs = num(e.target.value, 0, 86400, 60); e.target.value = g.cooldownSecs; persist(); });

  // Channel point entries
  $('gaRedeemList').addEventListener('change', e => {
    const t = e.target;
    if(t.dataset.ri === undefined) return;
    const r = g.redeems[+t.dataset.ri]; if(!r) return;
    if(t.dataset.rf === 'rewardId'){
      const other = giveaways.find(x => x !== g && x.redeems.some(y => y.rewardId === t.value));
      if(other){ uiAlert(`That reward already gives entries to !${other.name}. A reward can only feed one giveaway.`); t.value = r.rewardId; return; }
      if(g.redeems.some((y, j) => j !== +t.dataset.ri && y.rewardId === t.value)){ uiAlert('That reward is already linked above.'); t.value = r.rewardId; return; }
      r.rewardId = t.value;
      renderRedeemList();
    } else {
      r.entries = num(t.value, 1, 1000, 1); t.value = r.entries;
    }
    persist();
  });
  $('gaRedeemList').addEventListener('click', e => {
    const b = e.target.closest ? e.target.closest('[data-rdel]') : null;
    if(!b) return;
    g.redeems.splice(+b.dataset.rdel, 1);
    persist(); renderRedeemList();
  });
  $('gaAddRedeem').addEventListener('click', () => {
    if(!rewardsCache.length) toast('No rewards loaded yet. Connect Twitch in Settings, then press ⟳.', 'warn');
    g.redeems.push({ rewardId:'', entries:1 });
    persist(); renderRedeemList();
  });
  $('gaNewReward').addEventListener('click', async () => {
    const rw = await openCreateReward({ skipQueue:false });
    if(!rw) return;
    await loadRewards();
    g.redeems.push({ rewardId: rw.id, entries:1 });
    persist(); renderRedeemList();
    toast(`Created "${rw.title}". Set how many entries it gives.`, 'ok');
  });
  $('gaRefreshRewards').addEventListener('click', loadRewards);
  $('gaRedeemMax').addEventListener('change', e => { g.redeemMax = num(e.target.value, 0, 100000, 0); e.target.value = g.redeemMax; persist(); });

  // Chat replies
  $('gaChatEnabled').addEventListener('change', e => { shared.chatEnabled = e.target.checked; persist(); });
  $('gaConfirm').addEventListener('change', e => { shared.confirmEntries = e.target.checked; persist(); });
  $('gaSaveChatSettings').addEventListener('click', () => {
    shared.chatEnabled        = $('gaChatEnabled').checked;
    shared.confirmEntries     = $('gaConfirm').checked;
    shared.chatMsgAccepted    = $('gaChatAccepted').value;
    shared.chatMsgNotEligible = $('gaChatNotEligible').value;
    shared.chatMsgRedeemFail  = $('gaChatRedeemFail').value;
    shared.chatMsgManual      = $('gaChatManual').value;
    shared.chatMsgEntries     = $('gaChatEntries').value;
    shared.chatMsgNoEntries   = $('gaChatNoEntries').value;
    persist(); flash($('gaSaveChatSettings'), 'Saved!');
  });
}

function onLookInput(e){
  const t = e.target;
  const part = t.dataset.part, key = t.dataset.key, type = t.dataset.type;
  if(!part || !key) return;
  if((type === 'number' || type === 'check' || type === 'select') && e.type === 'input') return;
  const f = LOOK_FIELDS[part].find(x => x.key === key);
  let v;
  if(type === 'check') v = t.checked;
  else if(type === 'number'){
    const n = Number(t.value);
    v = Number.isFinite(n) ? Math.max(f.min, Math.min(f.max, n)) : shared.look[part][key];
    t.value = v;
  }
  else v = t.value;
  shared.look[part][key] = v;
  persist();
  // Ticking a box shows or hides the settings that go with it.
  if(type === 'check') buildLeft();
  else {
    const tiles = $('gaPresets'); if(tiles) tiles.innerHTML = presetsHtml();
  }
}

// ── Init ───────────────────────────────────────────────────────────────────────
export async function initGiveaway(){
  load(store.giveaway);
  store.giveaway = serialize();
  buildLeft();
  initStage();
  renderOverlayBar('gaOverlayMode', 'gaOverlayUrl', 'gaCopyUrl', 'giveaway', store.overlayUrls);
  pushOverlay();
  window.addEventListener('spark-chat', e => onChat(e.detail || {}));
  window.addEventListener('spark-redeem', e => { onRedeem(e.detail || {}); });
  if(store.twitch.connected) loadRewards();
  window.addEventListener('spark-twitch-status', e => { if(e.detail && e.detail.connected) loadRewards(); });
}

// ── Home widget ────────────────────────────────────────────────────────────────
// Read and press from the Home tab. Same functions as the buttons here.
export function giveawayHomeList(){ return giveaways.map(g => ({ id: g.id, name: g.name })); }
export function giveawayHomeState(id){
  const g = giveaways.find(x => x.id === id); if(!g) return null;
  const w = (winnersById[g.id] || [])[0];
  return { id: g.id, name: g.name, open: isOpen(g), people: g.entrants.length, entries: totalEntries(g), lastWinner: w ? w.name : '' };
}
// Returns the winner's name for a draw ('' when there was nobody to draw).
export function giveawayHomeAction(id, act){
  const g = giveaways.find(x => x.id === id); if(!g) return '';
  if(act === 'open') setOpen(g, true);
  else if(act === 'close') setOpen(g, false);
  else if(act === 'draw') return draw(g) || '';
  return '';
}
