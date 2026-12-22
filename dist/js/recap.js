// ── End-of-stream recap ─────────────────────────────────────────────────────
// Collects what happened while live (new followers, subs, bits, raids, songs
// played, who chatted most) and, when the stream ends, shows it in a pop-up
// with a Copy for Discord button, optionally thanks everyone in chat, and
// keeps it in a history of past streams.
//
// A stream that drops and comes back within the resume window (app.js) counts
// as the same stream, so a blip does not split one recap into two.

import { store, isIgnored } from './store.js';
import { $, esc } from './utils.js';
import { toast, uiConfirm } from './ui.js';

const { invoke } = window.__TAURI__.core;

const HISTORY_MAX = 50;
const CHAT_MAX_LEN = 480;

let cfg = {};
let current = null;     // the stream being recorded
let history = [];       // finished recaps, newest first
let saveTimer = null;

function defaultCfg(){
  return {
    popup: true,
    chat: true,
    chatOpening: 'GG and thank you all for hanging out today!',
    topChatters: 5,
  };
}

function persist(){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    store.recaps = { cfg, current, history };
    invoke('save_recaps', { data: store.recaps }).catch(() => {});
  }, 1000);
}

function blank(startedAt){
  return {
    id: 'r' + Date.now().toString(36),
    startedAt: startedAt || Date.now(),
    endedAt: 0,
    followers: [],     // names
    subs: [],          // { name, amount }
    bits: [],          // { name, amount }
    raids: [],         // { name, viewers }
    songs: [],         // { title, artist, requester }
    chatters: {},      // login -> { name, count }
    messages: 0,
  };
}

// Events can arrive before SPARK has seen the stream start (opened mid-stream),
// so recording starts on whichever comes first.
// Right after a stream ends, late chat is not recorded (the recap is done).
// Long after, activity means a new stream SPARK did not see start.
const AFTER_END_QUIET_MS = 10 * 60 * 1000;
function cur(){
  if(current && current.endedAt){
    if(Date.now() - current.endedAt < AFTER_END_QUIET_MS) return null;
    current = null;
  }
  if(!current) current = blank(Date.now());
  current.lastAt = Date.now();
  return current;
}

// ── Recording ────────────────────────────────────────────────────────────────

function onGoal(e){
  const d = e.detail || {};
  if(d._test) return;
  const c = cur(); if(!c) return;
  const name = d.user_name || 'Anonymous';
  const amount = Number(d.amount) || 0;
  if(d.kind === 'follow'){ if(!c.followers.includes(name)) c.followers.push(name); }
  else if(d.kind === 'sub') c.subs.push({ name, amount: amount || 1 });
  else if(d.kind === 'bits') c.bits.push({ name, amount });
  else if(d.kind === 'raid') c.raids.push({ name, viewers: amount });
  else return;
  persist();
}

function onChat(e){
  const d = e.detail || {};
  if(d._test || d.is_broadcaster) return;
  const login = String(d.username || '').toLowerCase();
  if(!login || isIgnored(login)) return;
  const c = cur(); if(!c) return;
  c.messages++;
  const row = c.chatters[login] || (c.chatters[login] = { name: d.display || d.username, count: 0 });
  row.count++;
  persist();
}

function onSong(e){
  const d = e.detail || {};
  const c = cur(); if(!c) return;
  c.songs.push({ title: d.title || '', artist: d.artist || '', requester: d.requester || '' });
  persist();
}

function hasContent(r){
  return !!(r && (r.messages || r.followers.length || r.subs.length || r.bits.length || r.raids.length || r.songs.length));
}

// Files a stream SPARK never saw end (it was closed at the time) under past
// recaps, ending at the last thing recorded. Nothing pops up or goes to chat.
// Chat recorded while offline is not a stream and is not filed.
function closeQuietly(){
  if(!current || current.endedAt || !current.live) return;
  current.endedAt = current.lastAt || Date.now();
  if(!hasContent(current)) return;
  const done = JSON.parse(JSON.stringify(current));
  history = [done].concat(history.filter(h => h.id !== done.id)).slice(0, HISTORY_MAX);
  persist();
  renderCard();
}

function onStreamStart(e){
  const started = Date.parse((e.detail && e.detail.startedAt) || '') || Date.now();
  // What was recorded since this stream began (chat arriving before SPARK
  // knew it was live) belongs to it.
  if(current && !current.endedAt && current.startedAt >= started - 60000) current.startedAt = started;
  else { closeQuietly(); current = blank(started); }
  current.live = true;
  persist();
}

function onStream(e){
  const d = e.detail || {};
  if(d.live){
    // Came back inside the resume window: keep recording the same stream.
    if(d.resumed && current && current.endedAt){ current.endedAt = 0; persist(); }
    return;
  }
  if(!current || current.endedAt) return;
  current.endedAt = Date.now();
  // A stream that drops and comes back ends more than once; chat is thanked
  // the first time only.
  const thank = cfg.chat && !current.thanked;
  if(thank) current.thanked = true;
  const done = JSON.parse(JSON.stringify(current));
  // A resumed stream updates its own history entry instead of adding another.
  history = [done].concat(history.filter(h => h.id !== done.id)).slice(0, HISTORY_MAX);
  persist();
  if(thank) sayThanks(done);
  if(cfg.popup) showRecap(done);
}

// ── Summaries ────────────────────────────────────────────────────────────────

function fmtDuration(ms){
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

function fmtDay(ts){
  return new Date(ts).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function topChatters(r){
  return Object.values(r.chatters || {}).sort((a, b) => b.count - a.count).slice(0, Math.max(1, Number(cfg.topChatters) || 5));
}

function sumBy(arr, key){ return arr.reduce((t, x) => t + (Number(x[key]) || 0), 0); }

// Groups repeat entries ("Bob" gifting twice) into one name with a total.
function grouped(arr, key){
  const m = new Map();
  arr.forEach(x => m.set(x.name, (m.get(x.name) || 0) + (Number(x[key]) || 0)));
  return [...m.entries()].map(([name, total]) => ({ name, total }));
}

function joinNames(names, max){
  if(names.length <= max) return names.join(', ');
  return names.slice(0, max).join(', ') + ' and ' + (names.length - max) + ' more';
}

function sayThanks(r){
  const parts = [String(cfg.chatOpening || '').trim()];
  if(r.followers.length) parts.push(`Welcome to our new follower${r.followers.length === 1 ? '' : 's'} ${joinNames(r.followers, 8)}!`);
  const subs = grouped(r.subs, 'amount');
  if(subs.length) parts.push(`Thank you for the subs ${joinNames(subs.map(s => s.name), 6)}!`);
  const bits = grouped(r.bits, 'amount');
  if(bits.length) parts.push(`Thanks for the bits ${joinNames(bits.map(b => b.name), 6)}!`);
  if(r.raids.length) parts.push(`Thank you for the raid ${joinNames(r.raids.map(x => x.name), 4)}!`);
  let msg = parts.filter(Boolean).join(' ');
  if(msg.length > CHAT_MAX_LEN) msg = msg.slice(0, CHAT_MAX_LEN - 1) + '…';
  if(msg) invoke('twitch_send_chat_message', { message: msg }).catch(() => {});
}

function discordText(r){
  const lines = [];
  lines.push(`**Stream recap: ${fmtDay(r.startedAt)}** (${fmtDuration((r.endedAt || Date.now()) - r.startedAt)})`);
  if(r.followers.length) lines.push(`**New followers (${r.followers.length}):** ${r.followers.join(', ')}`);
  const subs = grouped(r.subs, 'amount');
  if(subs.length) lines.push(`**Subs (${sumBy(r.subs, 'amount')}):** ${subs.map(s => s.total > 1 ? `${s.name} (${s.total})` : s.name).join(', ')}`);
  const bits = grouped(r.bits, 'amount');
  if(bits.length) lines.push(`**Bits (${sumBy(r.bits, 'amount')}):** ${bits.map(b => `${b.name} (${b.total})`).join(', ')}`);
  if(r.raids.length) lines.push(`**Raids:** ${r.raids.map(x => `${x.name} (${x.viewers})`).join(', ')}`);
  const top = topChatters(r);
  if(top.length) lines.push(`**Top chatters:** ${top.map(t => `${t.name} (${t.count})`).join(', ')}`);
  if(r.songs.length){
    lines.push(`**Song requests played (${r.songs.length}):**`);
    r.songs.forEach(s => lines.push(`- ${s.title}${s.artist ? ' by ' + s.artist : ''}${s.requester ? ' (req. ' + s.requester + ')' : ''}`));
  }
  lines.push(`${r.messages} chat message${r.messages === 1 ? '' : 's'} from ${Object.keys(r.chatters || {}).length} people.`);
  return lines.join('\n');
}

// ── Pop-up ───────────────────────────────────────────────────────────────────

function section(title, body){
  return `<div class="rc-sec"><div class="rc-sec-title">${esc(title)}</div><div class="rc-sec-body">${body}</div></div>`;
}

function listOrNone(items){
  return items.length ? items.map(esc).join(', ') : '<span class="rc-none">None this stream</span>';
}

function showRecap(r){
  closeModal();
  const subs = grouped(r.subs, 'amount');
  const bits = grouped(r.bits, 'amount');
  const top = topChatters(r);
  const wrap = document.createElement('div');
  wrap.className = 'rc-scrim';
  wrap.id = 'rcModal';
  wrap.innerHTML = `
    <div class="rc-box">
      <div class="rc-head">
        <div><div class="rc-title">Stream recap</div><div class="rc-sub">${esc(fmtDay(r.startedAt))} · ${esc(fmtDuration((r.endedAt || Date.now()) - r.startedAt))}${r.endedAt ? '' : ' so far'}</div></div>
        <button type="button" class="rc-x" title="Close">&#x2715;</button>
      </div>
      <div class="rc-stats">
        <div><b>${r.followers.length}</b><span>followers</span></div>
        <div><b>${sumBy(r.subs, 'amount')}</b><span>subs</span></div>
        <div><b>${sumBy(r.bits, 'amount')}</b><span>bits</span></div>
        <div><b>${r.raids.length}</b><span>raids</span></div>
        <div><b>${r.messages}</b><span>messages</span></div>
      </div>
      <div class="rc-body">
        ${section('New followers', listOrNone(r.followers))}
        ${section('Subs', listOrNone(subs.map(s => s.total > 1 ? `${s.name} (${s.total})` : s.name)))}
        ${section('Bits', listOrNone(bits.map(b => `${b.name} (${b.total})`)))}
        ${section('Raids', listOrNone(r.raids.map(x => `${x.name} (${x.viewers} viewers)`)))}
        ${section('Top chatters', listOrNone(top.map(t => `${t.name} (${t.count})`)))}
        ${section('Song requests played', r.songs.length
          ? '<ol class="rc-songs">' + r.songs.map(s => `<li>${esc(s.title)}${s.artist ? ' <span class="rc-none">by ' + esc(s.artist) + '</span>' : ''}${s.requester ? ' <span class="rc-none">· ' + esc(s.requester) + '</span>' : ''}</li>`).join('') + '</ol>'
          : '<span class="rc-none">None this stream</span>')}
      </div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px">
        <button type="button" class="btn-sm btn-gold" id="rcCopy">Copy for Discord</button>
        <button type="button" class="btn-sm btn-ghost" id="rcClose">Close</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelector('.rc-x').addEventListener('click', closeModal);
  wrap.querySelector('#rcClose').addEventListener('click', closeModal);
  wrap.addEventListener('mousedown', e => { if(e.target === wrap) closeModal(); });
  wrap.querySelector('#rcCopy').addEventListener('click', () => {
    navigator.clipboard.writeText(discordText(r))
      .then(() => toast('Recap copied. Paste it into Discord.', 'ok', 2500))
      .catch(e => toast('Could not copy: ' + e, 'err'));
  });
}

function closeModal(){
  const m = document.getElementById('rcModal');
  if(m) m.remove();
}

function showHistory(){
  closeModal();
  const wrap = document.createElement('div');
  wrap.className = 'rc-scrim';
  wrap.id = 'rcModal';
  const rows = history.map(h => `
    <div class="rc-hrow" data-rid="${esc(h.id)}">
      <div style="flex:1;min-width:0">
        <div style="font-weight:600">${esc(fmtDay(h.startedAt))}</div>
        <div class="rc-none">${esc(fmtDuration((h.endedAt || h.startedAt) - h.startedAt))} · ${h.followers.length} followers · ${sumBy(h.subs, 'amount')} subs · ${sumBy(h.bits, 'amount')} bits · ${h.raids.length} raids</div>
      </div>
      <button type="button" class="btn-sm" data-ropen="${esc(h.id)}">Open</button>
      <button type="button" class="btn-sm del" data-rdel="${esc(h.id)}" title="Delete this recap">&times;</button>
    </div>`).join('');
  wrap.innerHTML = `
    <div class="rc-box">
      <div class="rc-head"><div class="rc-title">Past stream recaps</div><button type="button" class="rc-x" title="Close">&#x2715;</button></div>
      <div class="rc-body">${rows || '<div class="hint">No recaps yet. One is saved each time a stream ends.</div>'}</div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelector('.rc-x').addEventListener('click', closeModal);
  wrap.addEventListener('mousedown', e => { if(e.target === wrap) closeModal(); });
  wrap.querySelectorAll('[data-ropen]').forEach(b => b.addEventListener('click', () => {
    const h = history.find(x => x.id === b.dataset.ropen); if(h) showRecap(h);
  }));
  wrap.querySelectorAll('[data-rdel]').forEach(b => b.addEventListener('click', async () => {
    if(!(await uiConfirm('Delete this recap?', { okText: 'Delete', danger: true }))) return;
    history = history.filter(x => x.id !== b.dataset.rdel);
    persist(); renderCard(); showHistory();
  }));
}

// ── Settings card (top of the Credits tab) ──────────────────────────────────

function renderCard(){
  let host = $('recapCard');
  const left = $('creditsLeft');
  if(!left) return;
  if(!host){
    host = document.createElement('div');
    host.id = 'recapCard';
    host.className = 'card';
    left.prepend(host);
  }
  host.innerHTML = `
    <h2>End-of-stream recap</h2>
    <div class="hint" style="margin-top:0">When your stream ends, SPARK sums up new followers, subs, bits, raids, song requests played and your top chatters.</div>
    <label class="checkrow"><input type="checkbox" id="rcOptPopup" ${cfg.popup ? 'checked' : ''}> Show the recap in SPARK when I go offline</label>
    <label class="checkrow"><input type="checkbox" id="rcOptChat" ${cfg.chat ? 'checked' : ''}> Post a thank-you in chat</label>
    <div id="rcChatOpts" style="${cfg.chat ? '' : 'display:none'}">
      <input type="text" id="rcOpening" value="${esc(cfg.chatOpening || '')}" placeholder="Opening line" style="width:100%;margin-top:6px" maxlength="200">
      <div class="hint">SPARK adds the names after this line: new followers, subs, bits and raiders.</div>
    </div>
    <div class="row mt" style="gap:8px">
      <button type="button" class="btn-sm" id="rcNow">Recap so far</button>
      <button type="button" class="btn-sm btn-ghost" id="rcHist">Past recaps (${history.length})</button>
    </div>`;
  $('rcOptPopup').addEventListener('change', e => { cfg.popup = e.target.checked; persist(); });
  $('rcOptChat').addEventListener('change', e => { cfg.chat = e.target.checked; $('rcChatOpts').style.display = cfg.chat ? '' : 'none'; persist(); });
  $('rcOpening').addEventListener('change', e => { cfg.chatOpening = e.target.value.trim(); persist(); });
  $('rcNow').addEventListener('click', () => {
    if(!current || current.endedAt){ toast('Nothing recorded yet. Recording starts when you go live.', 'warn'); return; }
    showRecap(current);
  });
  $('rcHist').addEventListener('click', showHistory);
}

export function initRecap(){
  const d = store.recaps || {};
  cfg = Object.assign(defaultCfg(), d.cfg || {});
  current = d.current || null;
  history = Array.isArray(d.history) ? d.history : [];
  renderCard();
  window.addEventListener('spark-goal', onGoal);
  window.addEventListener('spark-chat', onChat);
  window.addEventListener('spark-song-played', onSong);
  window.addEventListener('spark-stream-start', onStreamStart);
  window.addEventListener('spark-stream', onStream);
  window.addEventListener('spark-stream-missed-end', closeQuietly);
}
