// ── Quotes ──────────────────────────────────────────────────────────────────
// Numbered quotes saved from chat or added here.
//
// Chat:
//   !quote            a random quote
//   !quote 12         quote #12
//   !quote chicken    a random quote containing every word given
//   !addquote text    adds a quote (who can is set by the checkboxes)
//   !editquote 12 text   mods and the broadcaster only
//   !delquote 12         mods and the broadcaster only
//
// The game and the date are saved with every quote. The quote format decides
// what gets printed, so adding {game} or {date} to it later works for quotes
// added before.

import { store, toolBlocked, isIgnored } from './store.js';
import { $, esc } from './utils.js';
import { uiConfirm, toast, undoToast } from './ui.js';
import { parseQuotesFile } from './quotes-import.js';

const { invoke } = window.__TAURI__.core;

const ADD_ROLES = [
  { v:'broadcaster', l:'Broadcaster' },
  { v:'mod',         l:'Mods' },
  { v:'vip',         l:'VIPs' },
  { v:'sub',         l:'Subscribers' },
  { v:'follower',    l:'Followers' },
  { v:'viewer',      l:'Viewers' },
];

let list = [];       // [{ n, text, game, date:'YYYY-MM-DD', by, at }]
let nextNum = 1;
let cfg = {};
let saveTimer = null;
let lastQuoteAt = 0;
let filter = '';

const DEFAULT_FORMAT = '#{number}: {quote}';

function defaultCfg(){
  return {
    format:     DEFAULT_FORMAT,
    cooldown:   5,
    addRoles:   { broadcaster:true, mod:true, vip:false, sub:false, follower:false, viewer:false },
  };
}

function persist(){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    store.quotes = { list, nextNum, cfg };
    invoke('save_quotes', { data: store.quotes }).catch(() => {});
  }, 250);
}

function say(msg){
  if(!msg) return;
  invoke('twitch_send_chat_message', { message: msg }).catch(() => {});
}

function todayIso(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function niceDate(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if(!m) return String(iso || '');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Builds the format from the old show-number/game/date switches, so a setup
// saved before the format box existed prints exactly what it did before.
function formatFromSwitches(c){
  let f = (c.showNumber === false ? '' : '#{number}: ') + '{quote}';
  const extra = [];
  if(c.showGame) extra.push('{game}');
  if(c.showDate) extra.push('{date}');
  if(extra.length) f += ' - ' + extra.join(', ');
  return f;
}

// Characters that only separate one detail from the next. When a detail is
// empty (a quote saved with no game), the separator that came with it goes too.
const SEP = '[\\s,;:|/·•\\-–—]*';
const GAP = '\u0000';

// Fills in the quote format. {user} is whoever asked for the quote.
export function formatQuote(q, user){
  const vals = {
    number: String(q.n),
    quote:  String(q.text || ''),
    game:   String(q.game || ''),
    date:   q.date ? niceDate(q.date) : '',
    user:   String(user || ''),
  };
  const fmt = String(cfg.format || '').trim() || DEFAULT_FORMAT;
  let out = fmt.replace(/\{(number|quote|game|date|user)\}/gi, (m, k) => vals[k.toLowerCase()] || GAP);
  if(out.includes(GAP)){
    out = out.replace(new RegExp(GAP + SEP, 'g'), '');
    out = out.replace(/\(\s*\)|\[\s*\]/g, '');
    out = out.replace(new RegExp(SEP + '$'), '');
  }
  out = out.replace(/\s{2,}/g, ' ').trim();
  return out || vals.quote;
}

function pickRandom(arr){ return arr[Math.floor(Math.random() * arr.length)]; }

// Every word given must appear in the quote (case ignored).
function search(words){
  const terms = words.map(w => w.toLowerCase()).filter(Boolean);
  return list.filter(q => {
    const t = String(q.text || '').toLowerCase();
    return terms.every(w => t.includes(w));
  });
}

async function currentGame(){
  try{
    const s = await invoke('twitch_get_stream_info');
    return (s && s.game) ? String(s.game) : '';
  }catch(e){ return ''; }
}

async function canAdd(d){
  const r = cfg.addRoles || {};
  if(d.is_broadcaster) return true;   // the channel owner can always add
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

export function addQuote(text, by, game, date){
  const q = { n: nextNum++, text: String(text).trim(), game: game || '', date: date || todayIso(), by: by || '', at: Date.now() };
  list.push(q);
  persist();
  render();
  return q;
}

// ── Chat ─────────────────────────────────────────────────────────────────────

async function onChat(e){
  const d = e.detail || {};
  const msg = String(d.message || '').trim();
  const m = /^!(quote|addquote|editquote|delquote)(?:\s+([\s\S]*))?$/i.exec(msg);
  if(!m) return;
  if(isIgnored(String(d.username || '').toLowerCase())) return;
  const verb = m[1].toLowerCase();
  const rest = (m[2] || '').trim();
  const who = d.display || d.username || '';
  if(toolBlocked('quotes', who)) return;
  const elevated = d.is_mod || d.is_broadcaster;

  if(verb === 'quote'){
    if(!elevated){
      const cd = Math.max(0, Number(cfg.cooldown) || 0) * 1000;
      if(Date.now() - lastQuoteAt < cd) return;
    }
    lastQuoteAt = Date.now();
    if(!list.length){ say('There are no quotes yet.'); return; }
    let q = null;
    if(!rest){
      q = pickRandom(list);
    } else if(/^#?\d+$/.test(rest)){
      const n = Number(rest.replace('#', ''));
      q = list.find(x => x.n === n);
      if(!q){ say(`There is no quote #${n}.`); return; }
    } else {
      const hits = search(rest.split(/\s+/));
      if(!hits.length){ say(`No quote found with "${rest.slice(0, 60)}".`); return; }
      q = pickRandom(hits);
    }
    say(formatQuote(q, who));
    return;
  }

  if(verb === 'addquote'){
    if(!(await canAdd(d))) return;
    if(!rest){ say(`@${who} usage: !addquote what they said`); return; }
    const q = addQuote(rest.slice(0, 400), who, await currentGame(), todayIso());
    say(`@${who} added quote #${q.n}.`);
    return;
  }

  // Editing and deleting are mods and the broadcaster only.
  if(!elevated) return;
  const em = /^#?(\d+)(?:\s+([\s\S]*))?$/.exec(rest);
  if(!em){ say(`@${who} usage: !${verb} <number>${verb === 'editquote' ? ' <new text>' : ''}`); return; }
  const n = Number(em[1]);
  const q = list.find(x => x.n === n);
  if(!q){ say(`@${who} there is no quote #${n}.`); return; }

  if(verb === 'editquote'){
    const text = (em[2] || '').trim();
    if(!text){ say(`@${who} usage: !editquote ${n} <new text>`); return; }
    q.text = text.slice(0, 400);
    persist(); render();
    say(`@${who} updated quote #${n}.`);
  } else {
    list = list.filter(x => x.n !== n);
    persist(); render();
    say(`@${who} deleted quote #${n}.`);
  }
}

// ── Export ───────────────────────────────────────────────────────────────────

function csvCell(v){
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

async function exportCsv(){
  if(!list.length){ toast('There are no quotes to export yet.', 'warn'); return; }
  try{
    const path = await window.__TAURI__.dialog.save({
      defaultPath: `SPARK-quotes-${todayIso()}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if(!path) return;
    const rows = [['Number', 'Quote', 'Game', 'Date', 'Added by']]
      .concat(list.slice().sort((a, b) => a.n - b.n).map(q => [q.n, q.text, q.game, q.date, q.by]));
    // The byte-order mark makes Excel read the file as UTF-8 (emoji, accents).
    const csv = '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
    await window.__TAURI__.fs.writeTextFile(path, csv);
    toast('Exported ' + list.length + ' quote' + (list.length === 1 ? '' : 's') + '.', 'ok');
  }catch(e){
    toast('Could not export: ' + (e && e.message ? e.message : e), 'err');
  }
}

// ── Import ───────────────────────────────────────────────────────────────────
// Mix It Up's quote export, or a file from Export CSV. Into an empty list the
// file's own numbers are kept, so "quote 206" still means the same quote.

function withNumbers(incoming, startAt){
  const used = new Set();
  let next = startAt;
  const out = [];
  const keep = startAt === null;
  incoming.forEach(q => {
    let n = keep ? q.n : null;
    if(!n || used.has(n)) n = null;
    out.push(Object.assign({}, q, { n }));
    if(n) used.add(n);
  });
  // Anything left without a number goes after the highest one in use.
  if(next === null) next = Math.max(0, ...used) + 1;
  out.forEach(q => { if(!q.n){ while(used.has(next)) next++; q.n = next; used.add(next); next++; } });
  return out;
}

async function importFile(){
  let parsed;
  try{
    const path = await window.__TAURI__.dialog.open({
      multiple: false,
      filters: [{ name: 'Quotes', extensions: ['txt', 'csv', 'tsv'] }],
    });
    if(!path) return;
    parsed = parseQuotesFile(await window.__TAURI__.fs.readTextFile(path));
  }catch(e){
    toast('Could not import: ' + (e && e.message ? e.message : e), 'err', 9000);
    return;
  }
  const incoming = parsed.quotes;
  if(!incoming.length){ toast('That file has no quotes in it.', 'warn'); return; }
  const now = Date.now();
  const stamp = q => Object.assign(q, { at: now, by: q.by || (parsed.format + ' import') });
  const before = list.slice(), beforeNext = nextNum;
  const finish = (msg) => {
    nextNum = list.reduce((m, x) => Math.max(m, x.n + 1), 1);
    persist(); render();
    undoToast(msg, { ms: 10000, onUndo: () => { list = before; nextNum = beforeNext; persist(); render(); } });
  };

  if(!list.length){
    list = withNumbers(incoming, null).map(stamp);
    finish(`Imported ${incoming.length} quotes from ${parsed.format}, numbers kept.`);
    return;
  }
  if(await uiConfirm(`You already have ${list.length} quote${list.length === 1 ? '' : 's'}.\n\nReplace them with the ${incoming.length} from this ${parsed.format} file? Their numbers are kept.`, { okText: 'Replace mine', cancelText: 'Keep mine', danger: true })){
    list = withNumbers(incoming, null).map(stamp);
    finish(`Replaced your quotes with ${incoming.length} from ${parsed.format}.`);
    return;
  }
  if(await uiConfirm(`Add the ${incoming.length} quotes after yours instead? They will be numbered from #${nextNum}.`, { okText: 'Add them', cancelText: 'Cancel' })){
    list = list.concat(withNumbers(incoming, nextNum).map(stamp));
    finish(`Added ${incoming.length} quotes from ${parsed.format}.`);
  }
}

// ── UI ───────────────────────────────────────────────────────────────────────

function renderSettings(){
  const host = $('qtSettings'); if(!host) return;
  const r = cfg.addRoles || {};
  host.innerHTML = `
    <div class="card">
      <h2>When a quote is shown</h2>
      <label for="qtFormat">Quote format</label>
      <input type="text" id="qtFormat" value="${esc(cfg.format)}" placeholder="${esc(DEFAULT_FORMAT)}" maxlength="300">
      <div class="hint" style="line-height:1.7"><code>{number}</code> <code>{quote}</code> <code>{game}</code> <code>{date}</code> <code>{user}</code></div>
      <div class="hint">Example: <span id="qtExample"></span></div>
      <div class="hint">If a quote has no game or date saved, that part is left out along with the comma or dash in front of it.</div>
      <button class="btn-sm btn-ghost mt" id="qtFormatReset">Reset format</button>
      <div class="row mt"><label style="flex:1;margin:0">!quote cooldown (seconds)</label><input type="number" id="qtCooldown" min="0" max="600" value="${Number(cfg.cooldown) || 0}" style="width:80px"></div>
      <div class="hint">Mods and you skip the cooldown.</div>
    </div>
    <div class="card">
      <h2>Who can use !addquote</h2>
      ${ADD_ROLES.map(x => `<label class="checkrow"><input type="checkbox" data-qrole="${x.v}" ${r[x.v] ? 'checked' : ''} ${x.v === 'broadcaster' ? 'checked disabled' : ''}> ${x.l}</label>`).join('')}
      <div class="hint">Only mods and you can use !editquote and !delquote.</div>
    </div>
    <div class="card">
      <h2>Chat commands</h2>
      <div class="hint" style="margin-top:0;line-height:1.8">
        <code>!quote</code> a random quote<br>
        <code>!quote 12</code> quote number 12<br>
        <code>!quote chicken</code> a random quote with that word<br>
        <code>!addquote text</code> add one<br>
        <code>!editquote 12 new text</code> change one<br>
        <code>!delquote 12</code> delete one
      </div>
    </div>`;
  paintExample();

  $('qtFormat').addEventListener('input', e => {
    cfg.format = e.target.value; persist(); paintExample();
  });
  $('qtFormatReset').addEventListener('click', () => {
    cfg.format = DEFAULT_FORMAT; $('qtFormat').value = DEFAULT_FORMAT; persist(); paintExample();
  });
  host.querySelectorAll('[data-qrole]').forEach(cb => cb.addEventListener('change', () => {
    cfg.addRoles = cfg.addRoles || {};
    cfg.addRoles[cb.dataset.qrole] = cb.checked; persist();
  }));
  $('qtCooldown').addEventListener('change', e => {
    cfg.cooldown = Math.max(0, Math.min(600, parseInt(e.target.value) || 0)); persist();
  });
}

function paintExample(){
  const el = $('qtExample'); if(!el) return;
  el.textContent = formatQuote({ n: 12, text: 'I like chicken wings', game: 'Minecraft', date: todayIso() }, store.twitch.login || 'viewer');
}

function render(){
  const host = $('qtList'); if(!host) return;
  const count = $('qtCount');
  if(count) count.textContent = list.length + ' quote' + (list.length === 1 ? '' : 's');
  const q = filter.trim().toLowerCase();
  const rows = list.slice().sort((a, b) => b.n - a.n)
    .filter(x => !q || String(x.n) === q.replace('#', '') || [x.text, x.game, x.by].some(v => String(v || '').toLowerCase().includes(q)));
  if(!rows.length){
    host.innerHTML = `<div class="hint" style="padding:20px 4px">${list.length ? 'Nothing matches that search.' : 'No quotes yet. Add one above, or have chat use <code>!addquote</code>.'}</div>`;
    return;
  }
  host.innerHTML = `
    <table class="qt-table">
      <thead><tr><th style="width:56px">#</th><th>Quote</th><th style="width:180px">Game</th><th style="width:130px">Date</th><th style="width:120px">Added by</th><th style="width:40px"></th></tr></thead>
      <tbody>${rows.map(x => `
        <tr data-n="${x.n}">
          <td class="qt-num">${x.n}</td>
          <td><input type="text" data-qf="text" value="${esc(x.text)}"></td>
          <td><input type="text" data-qf="game" value="${esc(x.game)}" placeholder="(none)"></td>
          <td><input type="date" data-qf="date" value="${esc(x.date)}"></td>
          <td class="qt-by">${esc(x.by)}</td>
          <td><button class="btn-sm del" data-qdel="${x.n}" title="Delete quote #${x.n}">&times;</button></td>
        </tr>`).join('')}
      </tbody>
    </table>`;

  host.querySelectorAll('input[data-qf]').forEach(inp => inp.addEventListener('change', () => {
    const n = Number(inp.closest('tr').dataset.n);
    const item = list.find(x => x.n === n); if(!item) return;
    const field = inp.dataset.qf;
    const v = inp.value.trim();
    if(field === 'text' && !v){ inp.value = item.text; toast('A quote cannot be empty. Use × to delete it.', 'warn'); return; }
    item[field] = v;
    persist();
  }));
  host.querySelectorAll('[data-qdel]').forEach(b => b.addEventListener('click', () => {
    const n = Number(b.dataset.qdel);
    const item = list.find(x => x.n === n); if(!item) return;
    list = list.filter(x => x.n !== n);
    persist(); render();
    undoToast('Deleted quote #' + n + '.', { onUndo: () => { list.push(item); persist(); render(); } });
  }));
}

function buildShell(){
  const host = $('quotesMain'); if(!host) return;
  host.innerHTML = `
    <div class="qt-wrap">
      <div class="qt-side" id="qtSettings"></div>
      <div class="qt-main">
        <div class="card">
          <h2>Add a quote</h2>
          <div class="row"><input type="text" id="qtNewText" placeholder="What did they say?" style="flex:1" maxlength="400"></div>
          <div class="row mt">
            <input type="text" id="qtNewGame" placeholder="Game (optional)" style="flex:1">
            <input type="date" id="qtNewDate" style="width:150px">
            <button class="btn-sm" id="qtUseGame" title="Fill in the category your channel is set to right now">Current game</button>
            <button class="btn-sm btn-gold" id="qtAdd">Add</button>
          </div>
        </div>
        <div class="row" style="margin-bottom:8px">
          <input type="text" id="qtSearch" placeholder="Search quotes, games or names…" style="flex:1">
          <span class="hint" id="qtCount" style="margin:0 6px"></span>
          <button class="btn-sm" id="qtImport" title="Mix It Up quote export, or a file from Export CSV">Import</button>
          <button class="btn-sm" id="qtExport">Export CSV</button>
        </div>
        <div id="qtList" class="qt-list"></div>
      </div>
    </div>`;

  $('qtNewDate').value = todayIso();
  const add = async () => {
    const text = $('qtNewText').value.trim();
    if(!text){ toast('Type the quote first.', 'warn'); return; }
    const q = addQuote(text, store.twitch.login || 'you', $('qtNewGame').value.trim(), $('qtNewDate').value || todayIso());
    $('qtNewText').value = '';
    toast('Added quote #' + q.n + '.', 'ok', 2500);
  };
  $('qtAdd').addEventListener('click', add);
  $('qtNewText').addEventListener('keydown', e => { if(e.key === 'Enter') add(); });
  $('qtUseGame').addEventListener('click', async () => {
    const g = await currentGame();
    if(g) $('qtNewGame').value = g; else toast('Could not read your current category. Is Twitch connected?', 'warn');
  });
  $('qtSearch').addEventListener('input', e => { filter = e.target.value; render(); });
  $('qtExport').addEventListener('click', exportCsv);
  $('qtImport').addEventListener('click', importFile);
}

export async function initQuotes(){
  const d = store.quotes || {};
  list = Array.isArray(d.list) ? d.list.filter(x => x && x.text) : [];
  nextNum = Math.max(Number(d.nextNum) || 1, list.reduce((m, x) => Math.max(m, (Number(x.n) || 0) + 1), 1));
  cfg = Object.assign(defaultCfg(), d.cfg || {});
  if(!d.cfg || typeof d.cfg.format !== 'string') cfg.format = d.cfg ? formatFromSwitches(d.cfg) : DEFAULT_FORMAT;
  delete cfg.showNumber; delete cfg.showGame; delete cfg.showDate;
  cfg.addRoles = Object.assign(defaultCfg().addRoles, cfg.addRoles || {});
  buildShell();
  renderSettings();
  render();
  window.addEventListener('spark-chat', e => { onChat(e).catch(() => {}); });
}

// ── Home widget ────────────────────────────────────────────────────────────────
export function quotesHome(){
  const q = list[list.length - 1];
  return { count: list.length, latest: q ? formatQuote(q, '') : '' };
}
// Saved like !addquote from you: today's date and the category you are in.
export async function quoteHomeAdd(text){
  const v = String(text || '').trim(); if(!v) return null;
  const game = await currentGame();
  return addQuote(v, store.twitch.login || '', game);
}
