// ── Dates ───────────────────────────────────────────────────────────────────
// Viewers save their own dates (birthday, anniversary, any type set up here)
// and the streamer keeps countdowns to things coming up.
//
// Chat, for a date type whose command word is "birthday":
//   !addbirthday Oct 17        saves your date; the year is optional
//   !editbirthday Oct 18       the same as !addbirthday
//   !birthday                  your date and how many days are left
//   !birthday dave             someone else's
//   !delbirthday               removes yours
//   Mods can add "@name" first to set or remove someone else's date.
//
// Countdowns:
//   !release                   the next thing coming up
//   !release coral             the soonest countdown with every word given

import { store, toolBlocked, toolEnabled, isIgnored } from './store.js';
import { $, esc } from './utils.js';
import { toast, undoToast, uiConfirm } from './ui.js';
import { commandOwnerOutsideDates } from './commands-tab.js';

const { invoke } = window.__TAURI__.core;

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_MS = 86400000;

let types = [];     // [{ id, name, key, enabled, showAge, greet, greetMsg }]
let entries = [];   // [{ login, display, type, m, d, y }]   y is null when not given
let events = [];    // [{ id, name, date:'YYYY-MM-DD', time:'HH:MM' or '' }]
let cfg = {};
let greeted = {};   // 'login|typeId' -> 'YYYY-MM-DD' it was last said
let saveTimer = null;
let filter = '';
const lastUse = {}; // command -> ms, for the cooldown

function uid(){ return Math.random().toString(36).slice(2, 10); }

function defaultTypes(){
  return [
    { id: uid(), name: 'Birthday', key: 'birthday', enabled: true, showAge: true, greet: true, greetMsg: 'Happy birthday, {user}! 🎂' },
    { id: uid(), name: 'Anniversary', key: 'anniversary', enabled: true, showAge: true, greet: false, greetMsg: 'Happy anniversary, {user}! 🎉' },
  ];
}

function defaultCfg(){
  return { releaseCmd: '!release', afterRelease: 'out', cooldown: 5 };
}

function persist(){
  store.dates = { types, entries, events, cfg, greeted };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    invoke('save_dates', { data: store.dates }).catch(e => toast('Could not save dates: ' + e, 'err', 8000));
  }, 250);
}

function say(msg){
  if(!msg) return;
  invoke('twitch_send_chat_message', { message: msg }).catch(() => {});
}

// ── Calendar helpers ─────────────────────────────────────────────────────────

function isLeap(y){ return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

function daysInMonth(m, y){
  if(m === 2) return (y == null || isLeap(y)) ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

function today(){
  const n = new Date();
  return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
}

function todayIso(){
  const t = today();
  return t.y + '-' + String(t.m).padStart(2, '0') + '-' + String(t.d).padStart(2, '0');
}

// Whole days between two calendar dates, ignoring clocks and daylight saving.
function dayIndex(y, m, d){ return Math.round(Date.UTC(y, m - 1, d) / DAY_MS); }

// February 29 falls on February 28 in years without one.
function dayInYear(m, d, y){ return (m === 2 && d === 29 && !isLeap(y)) ? 28 : d; }

// The next time m/d comes round, today included.
function nextOccurrence(m, d){
  const t = today();
  let y = t.y;
  if(dayIndex(y, m, dayInYear(m, d, y)) < dayIndex(t.y, t.m, t.d)) y++;
  return { y, days: dayIndex(y, m, dayInYear(m, d, y)) - dayIndex(t.y, t.m, t.d) };
}

function isToday(m, d){
  const t = today();
  return t.m === m && dayInYear(m, d, t.y) === t.d;
}

function dateText(e, short){
  const mon = short ? MONTHS[e.m - 1].slice(0, 3) : MONTHS[e.m - 1];
  return mon + ' ' + e.d + (e.y ? ', ' + e.y : '');
}

function inDays(n){
  if(n === 0) return 'today';
  if(n === 1) return 'tomorrow';
  return 'in ' + n + ' days';
}

// ── Reading a typed date ─────────────────────────────────────────────────────
// Returns { m, d, y } (y may be null), { error:'ambiguous', a, b } when a date
// like 03/04 could be either month first or day first, or null when it cannot
// be read at all.

function monthFromWord(w){
  const s = w.replace(/\./g, '');
  if(s.length < 3) return 0;
  const i = MONTHS.findIndex(m => m.toLowerCase().startsWith(s));
  return i + 1;
}

function fullYear(tok){
  if(/^\d{4}$/.test(tok)) return Number(tok);
  if(/^\d{2}$/.test(tok)){
    const yy = Number(tok), now = today().y;
    return yy > now % 100 ? 1900 + yy : 2000 + yy;
  }
  return NaN;
}

export function parseDate(raw){
  let s = String(raw || '').toLowerCase().trim();
  if(!s) return null;
  s = s.replace(/(\d+)(st|nd|rd|th)\b/g, '$1').replace(/\bof\b/g, ' ').replace(/['’]/g, '');
  const toks = s.split(/[\s,\/\-.]+/).filter(Boolean);
  if(!toks.length || toks.length > 3) return null;

  let m = 0, d = 0, y = null;
  const words = toks.filter(t => /[a-z]/.test(t));

  if(words.length){
    if(words.length !== 1) return null;
    m = monthFromWord(words[0]);
    if(!m) return null;
    const nums = toks.filter(t => t !== words[0]);
    if(!nums.length || nums.some(t => !/^\d+$/.test(t))) return null;
    if(nums.length === 1){
      d = Number(nums[0]);
    } else if(nums.length === 2){
      // "1988 Oct 17" or "Oct 17 1988": the four-digit one is the year.
      const four = nums.findIndex(t => t.length === 4);
      const yi = four >= 0 ? four : 1;
      y = fullYear(nums[yi]);
      d = Number(nums[1 - yi]);
    } else return null;
  } else {
    if(toks.some(t => !/^\d+$/.test(t))) return null;
    if(toks.length < 2) return null;
    if(toks[0].length === 4){
      // 1988-10-17
      if(toks.length !== 3) return null;
      y = Number(toks[0]); m = Number(toks[1]); d = Number(toks[2]);
    } else {
      const a = Number(toks[0]), b = Number(toks[1]);
      if(toks.length === 3) y = fullYear(toks[2]);
      if(a > 12 && b >= 1 && b <= 12){ d = a; m = b; }
      else if(b > 12 && a >= 1 && a <= 12){ m = a; d = b; }
      else if(a >= 1 && a <= 12 && a === b){ m = a; d = b; }
      else if(a >= 1 && a <= 12 && b >= 1 && b <= 12) return { error: 'ambiguous', a, b };
      else return null;
    }
  }

  if(y !== null && (!Number.isFinite(y) || y < 1900 || y > today().y)) return null;
  if(!(m >= 1 && m <= 12)) return null;
  if(!(d >= 1 && d <= daysInMonth(m, y))) return null;
  return { m, d, y };
}

// ── Lookups ──────────────────────────────────────────────────────────────────

function typeById(id){ return types.find(t => t.id === id); }

function findEntry(typeId, name){
  const n = String(name || '').replace(/^@/, '').trim().toLowerCase();
  if(!n) return null;
  return entries.find(e => e.type === typeId && (e.login === n || String(e.display || '').toLowerCase() === n)) || null;
}

function isBirthday(t){ return /birth|bday/i.test(String(t.key || '') + ' ' + String(t.name || '')); }

function yearsText(t, e, occYear, whose){
  if(!t.showAge || !e.y) return '';
  const n = occYear - e.y;
  if(n <= 0) return '';
  if(isBirthday(t)) return whose === 'you' ? `you turn ${n}` : `they turn ${n}`;
  return n + (n === 1 ? ' year' : ' years');
}

function setEntry(typeId, login, display, date){
  let e = findEntry(typeId, login);
  if(!e){ e = { login, display, type: typeId }; entries.push(e); }
  e.display = display || e.display || login;
  e.m = date.m; e.d = date.d; e.y = date.y || null;
  persist(); render();
  return e;
}

// ── Chat: viewer dates ───────────────────────────────────────────────────────

function cooledDown(key, d){
  if(d.is_mod || d.is_broadcaster) return true;
  const cd = Math.max(0, Number(cfg.cooldown) || 0) * 1000;
  if(Date.now() - (lastUse[key] || 0) < cd) return false;
  lastUse[key] = Date.now();
  return true;
}

function dateHelp(t){
  return `!add${t.key} Oct 17` + (t.showAge ? ` (or Oct 17 1990)` : '');
}

function badDateReply(who, t, p){
  if(p && p.error === 'ambiguous'){
    const n = `${p.a}/${p.b}`;
    return `@${who} is ${n} ${MONTHS[p.a - 1]} ${p.b} or ${MONTHS[p.b - 1]} ${p.a}? Please use the month name, like ${dateHelp(t)}.`;
  }
  return `@${who} I couldn't read that date. Try something like ${dateHelp(t)}.`;
}

function handleType(d, t, verb, rest){
  const who = d.display || d.username || '';
  const login = String(d.username || '').toLowerCase();
  const elevated = d.is_mod || d.is_broadcaster;
  const label = String(t.name || t.key).toLowerCase();

  // Mods can start with @name to act on someone else.
  let target = { login, display: who, self: true };
  const at = /^@(\S+)\s*([\s\S]*)$/.exec(rest);
  if(at && elevated && (verb === 'add' || verb === 'edit' || verb === 'del')){
    const name = at[1];
    target = { login: name.toLowerCase(), display: name, self: false };
    rest = at[2].trim();
  }
  const whose = target.self ? 'your' : `${target.display}'s`;

  if(verb === 'add' || verb === 'edit'){
    if(!rest){ say(`@${who} usage: ${dateHelp(t)}`); return; }
    const p = parseDate(rest);
    if(!p || p.error){ say(badDateReply(who, t, p)); return; }
    const e = setEntry(t.id, target.login, target.display, p);
    const occ = nextOccurrence(e.m, e.d);
    const shown = t.showAge ? dateText(e) : dateText({ m: e.m, d: e.d });
    say(`@${who} saved ${whose} ${label}: ${shown}. That's ${occ.days === 0 ? 'today! 🎉' : inDays(occ.days) + '.'}`);
    return;
  }

  if(verb === 'del'){
    const e = findEntry(t.id, target.login);
    if(!e){ say(`@${who} ${target.self ? "you don't have a " + label + ' saved' : target.display + " doesn't have a " + label + ' saved'}.`); return; }
    entries = entries.filter(x => x !== e);
    persist(); render();
    say(`@${who} removed ${whose} ${label}.`);
    return;
  }

  // Checking a date.
  if(!cooledDown('!' + t.key, d)) return;
  const askOther = rest && rest.replace(/^@/, '').toLowerCase() !== login;
  const e = findEntry(t.id, askOther ? rest.split(/\s+/)[0] : login);
  if(!e){
    if(askOther) say(`@${who} ${rest.split(/\s+/)[0].replace(/^@/, '')} hasn't saved a ${label}.`);
    else say(`@${who} you haven't saved your ${label} yet. Use ${dateHelp(t)}`);
    return;
  }
  const occ = nextOccurrence(e.m, e.d);
  const name = askOther ? `${e.display || e.login}'s` : 'your';
  const yrs = yearsText(t, e, occ.y, askOther ? 'they' : 'you');
  const day = MONTHS[e.m - 1] + ' ' + e.d;
  if(occ.days === 0){
    say(`@${who} ${name} ${label} is today! 🎉` + (yrs ? ` (${yrs})` : ''));
  } else {
    const extra = !yrs ? '' : isBirthday(t) ? `, when ${yrs}` : ` (${yrs})`;
    say(`@${who} ${name} ${label} is ${day}. That's ${inDays(occ.days)}${extra}.`);
  }
}

// Once per viewer per date type per day, on their first message that day.
function maybeGreet(d){
  if(!toolEnabled('dates')) return;
  const login = String(d.username || '').toLowerCase();
  if(!login) return;
  const iso = todayIso();
  types.forEach(t => {
    if(t.enabled === false || !t.greet) return;
    const e = findEntry(t.id, login);
    if(!e || !isToday(e.m, e.d)) return;
    const k = login + '|' + t.id;
    if(greeted[k] === iso) return;
    greeted[k] = iso;
    persist();
    const age = (t.showAge && e.y) ? String(today().y - e.y) : '';
    const msg = String(t.greetMsg || '').trim()
      .replace(/\{user\}/gi, d.display || d.username || '')
      .replace(/\{age\}/gi, age)
      .replace(/\{years\}/gi, age)
      .replace(/\{name\}/gi, String(t.name || '').toLowerCase())
      .replace(/\s{2,}/g, ' ').trim();
    say(msg);
  });
}

// ── Chat: countdowns ─────────────────────────────────────────────────────────

function eventTarget(ev){
  const [y, m, d] = String(ev.date || '').split('-').map(Number);
  if(!y || !m || !d) return null;
  if(ev.time){
    const [hh, mm] = ev.time.split(':').map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0);
  }
  return new Date(y, m - 1, d);
}

// Past means the moment has gone by; a countdown with no time stays "today"
// for the whole of its day.
function eventPast(ev){
  const t = eventTarget(ev);
  if(!t) return true;
  if(ev.time) return Date.now() >= t.getTime();
  const n = today();
  return dayIndex(t.getFullYear(), t.getMonth() + 1, t.getDate()) < dayIndex(n.y, n.m, n.d);
}

function plural(n, w){ return n + ' ' + w + (n === 1 ? '' : 's'); }

function eventWhen(ev){
  const t = eventTarget(ev);
  const n = today();
  const days = dayIndex(t.getFullYear(), t.getMonth() + 1, t.getDate()) - dayIndex(n.y, n.m, n.d);
  if(!ev.time) return days === 0 ? 'today' : inDays(days);
  const ms = t.getTime() - Date.now();
  const mins = Math.max(1, Math.ceil(ms / 60000));
  const dd = Math.floor(mins / 1440), hh = Math.floor((mins % 1440) / 60), mm = mins % 60;
  if(dd > 0) return 'in ' + plural(dd, 'day') + (hh ? ', ' + plural(hh, 'hour') : '');
  if(hh > 0) return 'in ' + plural(hh, 'hour') + (mm ? ', ' + plural(mm, 'minute') : '');
  return 'in ' + plural(mm, 'minute');
}

function eventDateText(ev){
  const t = eventTarget(ev);
  let s = MONTHS[t.getMonth()].slice(0, 3) + ' ' + t.getDate();
  if(t.getFullYear() !== today().y) s += ', ' + t.getFullYear();
  if(ev.time) s += ' at ' + t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return s;
}

function releaseReply(ev){
  if(eventPast(ev)) return `🎉 ${ev.name} is out now!`;
  const when = eventWhen(ev);
  if(when === 'today') return `🎉 ${ev.name} is out today!`;
  return `⏳ ${ev.name} is ${when} (${eventDateText(ev)}).`;
}

function handleRelease(d, rest){
  if(!cooledDown('release', d)) return;
  const words = rest.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = events.filter(ev => ev.name && words.every(w => ev.name.toLowerCase().includes(w)));
  const upcoming = hits.filter(ev => !eventPast(ev)).sort((a, b) => eventTarget(a) - eventTarget(b));
  if(upcoming.length){ say(releaseReply(upcoming[0])); return; }
  if(words.length && cfg.afterRelease === 'out'){
    const past = hits.filter(eventPast).sort((a, b) => eventTarget(b) - eventTarget(a));
    if(past.length){ say(releaseReply(past[0])); return; }
  }
  if(words.length) say(`No upcoming countdown matches "${rest.slice(0, 60)}".`);
  else say('Nothing is counting down right now.');
}

// ── Chat entry point ─────────────────────────────────────────────────────────

function onChat(e){
  const d = e.detail || {};
  if(isIgnored(String(d.username || '').toLowerCase())) return;
  const msg = String(d.message || '').trim();

  const live = types.filter(t => t.enabled !== false && t.key);
  maybeGreet(d);
  if(!msg.startsWith('!')) return;

  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(msg);
  const cmd = m[1].toLowerCase();
  const rest = (m[2] || '').trim();
  const who = d.display || d.username || '';

  const rc = String(cfg.releaseCmd || '!release').toLowerCase();
  if(cmd === rc){
    if(toolBlocked('dates', who)) return;
    handleRelease(d, rest);
    return;
  }

  for(const t of live){
    const k = '!' + t.key.toLowerCase();
    let verb = '';
    if(cmd === k) verb = 'check';
    else if(cmd === '!add' + t.key.toLowerCase()) verb = 'add';
    else if(cmd === '!edit' + t.key.toLowerCase()) verb = 'edit';
    else if(cmd === '!del' + t.key.toLowerCase()) verb = 'del';
    if(!verb) continue;
    if(toolBlocked('dates', who)) return;
    handleType(d, t, verb, rest);
    return;
  }
}

// ── Name checks ──────────────────────────────────────────────────────────────

function typeCommands(key){
  const k = String(key || '').toLowerCase();
  return ['!' + k, '!add' + k, '!edit' + k, '!del' + k];
}

// '' when every command the key makes is free, otherwise what is in the way.
function keyProblem(key, selfId){
  const k = String(key || '').trim().toLowerCase();
  if(!k) return 'Give it a command word, like birthday.';
  if(!/^[a-z0-9]+$/.test(k)) return 'Use letters and numbers only, no spaces or !.';
  const mine = new Set();
  types.filter(t => t.id !== selfId).forEach(t => typeCommands(t.key).forEach(n => mine.add(n)));
  mine.add(String(cfg.releaseCmd || '!release').toLowerCase());
  for(const n of typeCommands(k)){
    if(mine.has(n)) return `${n} is already used by another date type here.`;
    const owner = commandOwnerOutsideDates(n);
    if(owner) return `${n} is already used by ${owner}.`;
  }
  return '';
}

function releaseProblem(name){
  let n = String(name || '').trim().toLowerCase();
  if(!n) return 'Give it a command, like !release.';
  if(!n.startsWith('!')) n = '!' + n;
  if(/\s/.test(n) || n === '!') return 'A command cannot contain spaces.';
  for(const t of types){ if(typeCommands(t.key).includes(n)) return `${n} is already used by the ${t.name} date type.`; }
  const owner = commandOwnerOutsideDates(n);
  return owner ? `${n} is already used by ${owner}.` : '';
}

// ── UI: left column ──────────────────────────────────────────────────────────

function renderSide(){
  const host = $('dtSide'); if(!host) return;
  host.innerHTML = `
    <div class="card">
      <h2>Date types</h2>
      <div class="hint" style="margin-top:0">Each type gives viewers four commands. Turn one off and it stops answering.</div>
      <div id="dtTypes"></div>
      <button class="btn-sm mt" id="dtTypeAdd">Add a date type</button>
    </div>
    <div class="card">
      <h2>Countdowns</h2>
      <label for="dtReleaseCmd">Command</label>
      <input type="text" id="dtReleaseCmd" value="${esc(String(cfg.releaseCmd || '!release'))}" placeholder="!release">
      <div class="warn" id="dtReleaseWarn" style="display:none;margin-top:6px"></div>
      <label class="mt" for="dtAfter">After the date passes</label>
      <select id="dtAfter">
        <option value="out" ${cfg.afterRelease !== 'stop' ? 'selected' : ''}>Say it's out</option>
        <option value="stop" ${cfg.afterRelease === 'stop' ? 'selected' : ''}>Stop answering for it</option>
      </select>
      <div class="row mt"><label style="flex:1;margin:0">Cooldown (seconds)</label><input type="number" id="dtCooldown" min="0" max="600" value="${String(Number(cfg.cooldown) || 0)}" style="width:80px"></div>
      <div class="hint">For checking dates and countdowns. Mods and you skip it.</div>
    </div>`;
  renderTypes();

  $('dtTypeAdd').addEventListener('click', () => {
    let n = 1, key = 'date';
    while(keyProblem(key, null)) key = 'date' + (++n);
    types.push({ id: uid(), name: 'New date', key, enabled: true, showAge: false, greet: false, greetMsg: 'Happy {name} day, {user}! 🎉' });
    persist(); renderTypes(); render();
  });

  const rcEl = $('dtReleaseCmd'), rcWarn = $('dtReleaseWarn');
  const checkRc = () => {
    const p = releaseProblem(rcEl.value);
    rcWarn.textContent = p; rcWarn.style.display = p ? 'block' : 'none';
    rcEl.style.borderColor = p ? '#ff5d73' : '';
    return !p;
  };
  rcEl.addEventListener('input', checkRc);
  checkRc();
  rcEl.addEventListener('change', () => {
    if(!checkRc()) return;
    let n = rcEl.value.trim().toLowerCase();
    if(!n.startsWith('!')) n = '!' + n;
    cfg.releaseCmd = n; rcEl.value = n; persist(); renderEvents();
  });
  $('dtAfter').addEventListener('change', e => { cfg.afterRelease = e.target.value; persist(); renderEvents(); });
  $('dtCooldown').addEventListener('change', e => {
    cfg.cooldown = Math.max(0, Math.min(600, parseInt(e.target.value) || 0)); persist();
  });
}

function renderTypes(){
  const host = $('dtTypes'); if(!host) return;
  host.innerHTML = types.map(t => `
    <div class="dt-type" data-tid="${esc(t.id)}">
      <div class="row">
        <input type="text" data-tf="name" value="${esc(t.name)}" placeholder="Birthday" style="flex:1" title="What it is called">
        <label class="checkrow" style="margin:0" title="Switch this date type on or off"><input type="checkbox" data-tf="enabled" ${t.enabled !== false ? 'checked' : ''}> On</label>
        <button class="btn-sm del" data-tdel="${esc(t.id)}" title="Delete this date type">&times;</button>
      </div>
      <div class="row mt">
        <span class="hint" style="margin:0">Command word</span>
        <input type="text" data-tf="key" value="${esc(t.key)}" placeholder="birthday" style="flex:1">
      </div>
      <div class="warn" data-twarn style="display:none;margin-top:6px"></div>
      <div class="hint dt-cmds">${typeCommands(t.key).map(c => '<code>' + esc(c) + '</code>').join(' ')}</div>
      <label class="checkrow"><input type="checkbox" data-tf="showAge" ${t.showAge ? 'checked' : ''}> ${isBirthday(t) ? 'Show age' : 'Show years'} when a year is given</label>
      <label class="checkrow"><input type="checkbox" data-tf="greet" ${t.greet ? 'checked' : ''}> Say something on the day</label>
      <input type="text" data-tf="greetMsg" value="${esc(t.greetMsg || '')}" placeholder="Happy birthday, {user}! 🎂" ${t.greet ? '' : 'disabled'}>
      <div class="hint">Sent once on the day, the first time they chat. <code>{user}</code> <code>{age}</code> <code>{name}</code></div>
    </div>`).join('') || '<div class="hint">No date types. Add one below.</div>';

  host.querySelectorAll('.dt-type').forEach(box => {
    const t = typeById(box.dataset.tid); if(!t) return;
    const warn = box.querySelector('[data-twarn]');
    box.querySelectorAll('[data-tf]').forEach(inp => {
      const f = inp.dataset.tf;
      if(f === 'key'){
        const check = () => {
          const p = keyProblem(inp.value, t.id);
          warn.textContent = p; warn.style.display = p ? 'block' : 'none';
          inp.style.borderColor = p ? '#ff5d73' : '';
          box.querySelector('.dt-cmds').innerHTML = typeCommands(inp.value.trim()).map(c => '<code>' + esc(c) + '</code>').join(' ');
          return !p;
        };
        inp.addEventListener('input', check);
        // Shows a clash straight away, such as a custom command made earlier
        // with the same name.
        check();
        inp.addEventListener('change', () => {
          if(!check()) return;
          t.key = inp.value.trim().toLowerCase(); inp.value = t.key;
          persist(); renderTypes();
        });
        return;
      }
      inp.addEventListener('change', () => {
        if(inp.type === 'checkbox') t[f] = inp.checked;
        else t[f] = inp.value.trim();
        if(f === 'name' && !t.name) t.name = t.key;
        persist();
        if(f === 'greet' || f === 'name' || f === 'enabled') { renderTypes(); render(); }
      });
    });
  });
  host.querySelectorAll('[data-tdel]').forEach(b => b.addEventListener('click', async () => {
    const t = typeById(b.dataset.tdel); if(!t) return;
    const count = entries.filter(e => e.type === t.id).length;
    if(count && !(await uiConfirm(`Delete "${t.name}"? The ${count} saved date${count === 1 ? '' : 's'} of this type will be deleted too.`, { okText: 'Delete', danger: true }))) return;
    const beforeTypes = types.slice(), beforeEntries = entries.slice();
    types = types.filter(x => x !== t);
    entries = entries.filter(e => e.type !== t.id);
    persist(); renderTypes(); render();
    undoToast(`Deleted ${t.name}.`, { onUndo: () => { types = beforeTypes; entries = beforeEntries; persist(); renderTypes(); render(); } });
  }));
}

// ── UI: countdowns ───────────────────────────────────────────────────────────

function renderEvents(){
  const host = $('dtEvents'); if(!host) return;
  const rc = String(cfg.releaseCmd || '!release');
  const help = $('dtEventsHelp');
  if(help) help.innerHTML = `<code>${esc(rc)}</code> shows the next one. <code>${esc(rc)} word</code> finds the soonest one with that word in its name.`;
  if(!events.length){ host.innerHTML = '<div class="hint">No countdowns yet.</div>'; return; }
  const rows = events.slice().sort((a, b) => (eventTarget(a) || 0) - (eventTarget(b) || 0));
  host.innerHTML = `
    <table class="qt-table">
      <thead><tr><th>Name</th><th style="width:150px">Date</th><th style="width:110px">Time (optional)</th><th style="width:170px">Chat sees</th><th style="width:40px"></th></tr></thead>
      <tbody>${rows.map(ev => {
        const past = eventPast(ev);
        const status = past ? (cfg.afterRelease === 'stop' ? 'Passed, not answered' : 'Out now') : eventWhen(ev);
        return `
        <tr data-eid="${esc(ev.id)}" ${past ? 'style="opacity:.55"' : ''}>
          <td><input type="text" data-ef="name" value="${esc(ev.name)}"></td>
          <td><input type="date" data-ef="date" value="${esc(ev.date)}"></td>
          <td><input type="time" data-ef="time" value="${esc(ev.time || '')}"></td>
          <td class="qt-by">${esc(status)}</td>
          <td><button class="btn-sm del" data-edel="${esc(ev.id)}" title="Delete this countdown">&times;</button></td>
        </tr>`; }).join('')}
      </tbody>
    </table>`;

  host.querySelectorAll('input[data-ef]').forEach(inp => inp.addEventListener('change', () => {
    const ev = events.find(x => x.id === inp.closest('tr').dataset.eid); if(!ev) return;
    const f = inp.dataset.ef, v = inp.value.trim();
    if(f === 'name' && !v){ inp.value = ev.name; toast('A countdown needs a name. Use × to delete it.', 'warn'); return; }
    if(f === 'date' && !v){ inp.value = ev.date; toast('A countdown needs a date.', 'warn'); return; }
    ev[f] = v;
    persist(); renderEvents(); renderUpcoming();
  }));
  host.querySelectorAll('[data-edel]').forEach(b => b.addEventListener('click', () => {
    const ev = events.find(x => x.id === b.dataset.edel); if(!ev) return;
    events = events.filter(x => x !== ev);
    persist(); renderEvents(); renderUpcoming();
    undoToast(`Deleted ${ev.name}.`, { onUndo: () => { events.push(ev); persist(); renderEvents(); renderUpcoming(); } });
  }));
}

// ── UI: coming up ────────────────────────────────────────────────────────────

function renderUpcoming(){
  const host = $('dtUpcoming'); if(!host) return;
  const items = [];
  entries.forEach(e => {
    const t = typeById(e.type); if(!t || t.enabled === false) return;
    const occ = nextOccurrence(e.m, e.d);
    if(occ.days > 7) return;
    const yrs = yearsText(t, e, occ.y, 'they');
    items.push({ days: occ.days, html: `<b>${esc(e.display || e.login)}</b> ${esc(t.name.toLowerCase())}${yrs ? ' (' + esc(yrs) + ')' : ''}` });
  });
  events.forEach(ev => {
    if(eventPast(ev)) return;
    const t = eventTarget(ev);
    const n = today();
    const days = dayIndex(t.getFullYear(), t.getMonth() + 1, t.getDate()) - dayIndex(n.y, n.m, n.d);
    if(days > 7) return;
    items.push({ days, html: `<b>${esc(ev.name)}</b> countdown` });
  });
  items.sort((a, b) => a.days - b.days);
  host.innerHTML = items.length
    ? items.map(i => `<div class="dt-up"><span class="dt-when">${esc(inDays(i.days))}</span><span>${i.html}</span></div>`).join('')
    : '<div class="hint" style="margin:0">Nothing in the next 7 days.</div>';
}

// ── UI: saved dates ──────────────────────────────────────────────────────────

function render(){
  renderUpcoming();
  const host = $('dtList'); if(!host) return;
  const count = $('dtCount');
  if(count) count.textContent = entries.length + ' saved';
  const sel = $('dtNewType');
  if(sel){
    const keep = sel.value;
    sel.innerHTML = types.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    if(types.some(t => t.id === keep)) sel.value = keep;
  }
  const q = filter.trim().toLowerCase();
  const rows = entries
    .map(e => ({ e, t: typeById(e.type), occ: nextOccurrence(e.m, e.d) }))
    .filter(r => r.t)
    .filter(r => !q || [r.e.display, r.e.login, r.t.name].some(v => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => a.occ.days - b.occ.days);
  if(!rows.length){
    host.innerHTML = `<div class="hint" style="padding:12px 4px">${entries.length ? 'Nothing matches that search.' : 'No dates saved yet. Viewers can add their own from chat, or add one above.'}</div>`;
    return;
  }
  host.innerHTML = `
    <table class="qt-table">
      <thead><tr><th>Name</th><th style="width:140px">Type</th><th style="width:170px">Date</th><th style="width:110px">Next</th><th style="width:40px"></th></tr></thead>
      <tbody>${rows.map(r => `
        <tr data-login="${esc(r.e.login)}" data-type="${esc(r.e.type)}" ${r.t.enabled === false ? 'style="opacity:.55"' : ''}>
          <td>${esc(r.e.display || r.e.login)}</td>
          <td>${esc(r.t.name)}</td>
          <td><input type="text" data-df="date" value="${esc(dateText(r.e, true))}"></td>
          <td class="qt-by">${esc(inDays(r.occ.days))}</td>
          <td><button class="btn-sm del" data-ddel="1" title="Delete">&times;</button></td>
        </tr>`).join('')}
      </tbody>
    </table>`;

  const rowEntry = tr => entries.find(e => e.login === tr.dataset.login && e.type === tr.dataset.type);
  host.querySelectorAll('input[data-df="date"]').forEach(inp => inp.addEventListener('change', () => {
    const e = rowEntry(inp.closest('tr')); if(!e) return;
    const p = parseDate(inp.value);
    if(!p || p.error){
      toast(p && p.error ? 'That date could be either month first or day first. Use the month name, like Oct 17.' : 'Could not read that date. Try something like Oct 17 or Oct 17 1990.', 'warn', 6000);
      inp.value = dateText(e, true);
      return;
    }
    e.m = p.m; e.d = p.d; e.y = p.y || null;
    persist(); render();
  }));
  host.querySelectorAll('[data-ddel]').forEach(b => b.addEventListener('click', () => {
    const e = rowEntry(b.closest('tr')); if(!e) return;
    entries = entries.filter(x => x !== e);
    persist(); render();
    undoToast(`Deleted ${e.display || e.login}'s date.`, { onUndo: () => { entries.push(e); persist(); render(); } });
  }));
}

function buildShell(){
  const host = $('datesMain'); if(!host) return;
  host.innerHTML = `
    <div class="qt-wrap">
      <div class="qt-side" id="dtSide"></div>
      <div class="qt-main" style="overflow-y:auto">
        <div class="card">
          <h2>Coming up in the next 7 days</h2>
          <div id="dtUpcoming"></div>
        </div>
        <div class="card">
          <h2>Countdowns</h2>
          <div class="row">
            <input type="text" id="dtEvName" placeholder="What's coming? e.g. Coral Island 1.4 update" style="flex:1" maxlength="120">
            <input type="date" id="dtEvDate" style="width:150px" title="Date">
            <input type="time" id="dtEvTime" style="width:110px" title="Time (optional)">
            <button class="btn-sm btn-gold" id="dtEvAdd">Add</button>
          </div>
          <div class="hint" id="dtEventsHelp"></div>
          <div id="dtEvents" class="mt"></div>
        </div>
        <div class="card">
          <h2>Saved dates</h2>
          <div class="row">
            <input type="text" id="dtNewName" placeholder="Viewer name" style="flex:1">
            <select id="dtNewType" style="width:150px"></select>
            <input type="text" id="dtNewDate" placeholder="Oct 17 or Oct 17 1990" style="width:180px">
            <button class="btn-sm btn-gold" id="dtNewAdd">Add</button>
          </div>
          <div class="row mt">
            <input type="text" id="dtSearch" placeholder="Search names or types…" style="flex:1">
            <span class="hint" id="dtCount" style="margin:0 6px"></span>
          </div>
          <div id="dtList" class="mt"></div>
        </div>
      </div>
    </div>`;

  const addEvent = () => {
    const name = $('dtEvName').value.trim();
    const date = $('dtEvDate').value;
    if(!name){ toast('Give the countdown a name first.', 'warn'); return; }
    if(!date){ toast('Pick a date for the countdown.', 'warn'); return; }
    events.push({ id: uid(), name, date, time: $('dtEvTime').value || '' });
    $('dtEvName').value = ''; $('dtEvTime').value = '';
    persist(); renderEvents(); renderUpcoming();
  };
  $('dtEvAdd').addEventListener('click', addEvent);
  $('dtEvName').addEventListener('keydown', e => { if(e.key === 'Enter') addEvent(); });

  const addDate = () => {
    const name = $('dtNewName').value.trim().replace(/^@/, '');
    const typeId = $('dtNewType').value;
    if(!name){ toast('Type the viewer\'s name first.', 'warn'); return; }
    if(!typeById(typeId)){ toast('Add a date type first.', 'warn'); return; }
    const p = parseDate($('dtNewDate').value);
    if(!p || p.error){
      toast(p && p.error ? 'That date could be either month first or day first. Use the month name, like Oct 17.' : 'Could not read that date. Try something like Oct 17 or Oct 17 1990.', 'warn', 6000);
      return;
    }
    setEntry(typeId, name.toLowerCase(), name, p);
    $('dtNewName').value = ''; $('dtNewDate').value = '';
  };
  $('dtNewAdd').addEventListener('click', addDate);
  $('dtNewDate').addEventListener('keydown', e => { if(e.key === 'Enter') addDate(); });
  $('dtSearch').addEventListener('input', e => { filter = e.target.value; render(); });
}

export async function initDates(){
  const d = store.dates || {};
  types = Array.isArray(d.types) && d.types.length ? d.types.filter(t => t && t.id && t.key) : defaultTypes();
  entries = Array.isArray(d.entries) ? d.entries.filter(e => e && e.login && e.type && e.m && e.d) : [];
  events = Array.isArray(d.events) ? d.events.filter(e => e && e.id && e.name && e.date) : [];
  cfg = Object.assign(defaultCfg(), d.cfg || {});
  // Only today's greetings matter; older ones are dropped.
  const iso = todayIso();
  greeted = {};
  Object.entries(d.greeted || {}).forEach(([k, v]) => { if(v === iso) greeted[k] = v; });
  store.dates = { types, entries, events, cfg, greeted };
  if(!Array.isArray(d.types) || !d.types.length) persist();

  buildShell();
  renderSide();
  renderEvents();
  render();
  window.addEventListener('spark-chat', e => { try{ onChat(e); }catch(err){ console.error('[dates]', err); } });
  // Countdown wording and "next 7 days" move with the clock.
  // Skipped while something in the tab is being typed into, so a redraw never
  // throws away a half-typed edit.
  setInterval(() => {
    const a = document.activeElement, main = $('datesMain');
    if(main && a && main.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    renderEvents(); render();
  }, 60000);
}

// ── Home widget ────────────────────────────────────────────────────────────────
// Saved dates and countdowns coming up in the next `days` days, soonest first.
export function datesHome(days){
  const out = [];
  entries.forEach(e => {
    const t = typeById(e.type);
    if(!t || t.enabled === false) return;
    const n = nextOccurrence(e.m, e.d);
    if(n.days > days) return;
    out.push({ days: n.days, today: n.days === 0, text: (e.display || e.login) + ' · ' + t.name, when: inDays(n.days) });
  });
  events.forEach(ev => {
    if(eventPast(ev)) return;
    const t = eventTarget(ev); if(!t) return;
    const n = today();
    const d = dayIndex(t.getFullYear(), t.getMonth() + 1, t.getDate()) - dayIndex(n.y, n.m, n.d);
    if(d > days) return;
    out.push({ days: d, today: d === 0, text: ev.name, when: eventWhen(ev) });
  });
  return out.sort((a, b) => a.days - b.days);
}
