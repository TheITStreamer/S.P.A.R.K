// ── Goal bar renderer ─────────────────────────────────────────────────────────
// Draws one goal bar as page elements. Used by the overlay page and by every
// preview in the Goals tab, so they always match.
//
// Each bar lives in a shadow root of its own: styles inside it reach nothing
// else on the page, which is what lets a goal carry its own CSS.
//
// Three style sheets go into it, in this order:
//   BASE_CSS       where the parts sit and how far the fill reaches
//   size           the bar's width and height
//   look           the designer's settings (designCss), or the streamer's own CSS

// ── Look ──────────────────────────────────────────────────────────────────────
// Every setting of the designer, with its default. Sizes are pixels, opacities
// percent.
export const DEFAULT_LOOK = {
  // Box behind everything
  boxOn:true, boxBg:'#1a1230', boxBgOp:100, boxBorder:'#ffc83d', boxBorderW:1, boxRadius:12,
  padT:6, padB:14, padX:10, gap:6,
  boxShadow:0, boxGlow:0, boxGlowColor:'#ffc83d',
  // Bar. barSize is how thick it is; 0 fills the room that is left (across, or
  // a third of the box when vertical).
  barSize:0, barRadius:6, trackBg:'#000000', trackBgOp:35, trackBorder:'#ffffff', trackBorderW:0, trackPad:0,
  fillType:'solid',            // solid | gradient | stripes
  fill1:'#ffc83d', fill2:'#ff9f43', fillGlow:0, fillShine:false, fillMove:true,
  fillDir:'normal',            // normal | reverse | center
  segments:0, segGap:4,
  // Text
  font:'Segoe UI', textFx:'none', textFxColor:'#000000',   // none | shadow | outline
  nameShow:true, nameSize:18, nameColor:'#ffffff', nameOp:100, nameWeight:700, nameUpper:true, namePos:'tl', namePosV:'left',
  valueShow:true, valueText:'{current} / {target}', valueSize:15, valueColor:'#ffffff', valueOp:65, valueWeight:600, valuePos:'tr', valuePosV:'left',
  msShow:false, msSize:12, msColor:'#ffffff', msOp:80, msWeight:600, msPos:'bl', msPosV:'bottom',
  numbers:'short',             // short (1.2K) | comma (1,234) | plain (1234)
  measure:'target',            // target | step | all
  // Extras
  iconKind:'none', iconText:'🎯', iconUrl:'', iconFile:'', iconVer:0, iconSize:32, iconPos:'start',   // none | emoji | url | file
  ticks:false, tickColor:'#ffffff',
  // Movement
  fillMs:600, hitFx:'pulse',   // none | pulse | flash | shake | bounce
  rain:true, rainSize:32, rainCount:40,
};

export function lookOf(bar){ return Object.assign({}, DEFAULT_LOOK, bar && bar.look); }

const clamp = (v, mn, mx) => Math.max(mn, Math.min(mx, v));
const round1 = n => Math.round(n * 10) / 10;

// A bar saved before it had a look: the same picture, worked out from the
// settings it has.
export function lookFromOldBar(bar){
  const v = bar.orientation === 'v';
  const w = v ? (bar.height || 80) : (bar.width || 400);
  const h = v ? (bar.width || 300) : (bar.height || 80);
  const out = bar.textOutside !== false;
  // A colour saved as an app theme variable means nothing on an overlay page.
  const col = (c, d) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : d);
  const parts = [];
  if(bar.showCurrent) parts.push('{current}');
  if(bar.showTarget)  parts.push('{target}');
  if(bar.showPct)     parts.push('{percent}');
  const text = col(bar.textColor, '#ffffff');
  const L = {
    boxOn:true, boxBg:col(bar.bgColor, '#1a1230'), boxBgOp:100, boxBorder:col(bar.borderColor, '#3a315e'), boxBorderW:1,
    boxRadius:Math.round(Math.min(12, Math.min(w, h) * 0.18)), boxShadow:0, boxGlow:0,
    trackBg:'#000000', trackBgOp:35, trackBorderW:0, trackPad:0,
    fillType:bar.style === 'gradient' ? 'gradient' : 'solid', fill1:col(bar.fillColor, '#ffc83d'), fill2:col(bar.fillColor2, '#ff9f43'),
    fillGlow:bar.style === 'neon' ? 10 : 0,
    font:bar.font || 'Segoe UI', nameShow:!!bar.showLabel, nameColor:text, nameUpper:true, nameWeight:700,
    valueShow:parts.length > 0, valueText:parts.join(' / ') || '{current} / {target}', valueColor:text, valueWeight:600,
    msColor:text, tickColor:text, numbers:'short', measure:'target', hitFx:'none',
    namePos:out ? 'tl' : 'il', valuePos:out ? 'tr' : 'ir', namePosV:out ? 'left' : 'in', valuePosV:out ? 'left' : 'in',
    textFx:out ? 'none' : 'shadow', textFxColor:'#000000',
  };
  if(!v){
    if(out){
      const head = Math.round(h * 0.42), track = Math.max(8, h - head - 15);
      L.nameSize = round1(clamp(head * 0.55, 9, 18));
      L.valueSize = round1(clamp(head * 0.45, 8, 15));
      const line = (L.nameShow ? L.nameSize : L.valueSize) * 1.2;
      L.padT = Math.max(0, Math.round((head - line) / 2) - 1);
      L.gap = Math.max(0, Math.round(head - line - L.padT - 1));
      L.padB = Math.max(0, h - head - track - 1);
      if(!L.nameShow && !L.valueShow) L.padT = Math.max(0, head - 1);
      L.valueOp = 65;
    } else {
      L.nameSize = round1(clamp(h * 0.28, 9, 16));
      L.valueSize = round1(clamp(h * 0.24, 8, 14));
      L.padT = L.padB = 9; L.gap = 6; L.valueOp = 80;
    }
    L.padX = 9; L.barRadius = 6; L.barSize = 0;
  } else {
    L.nameSize = L.valueSize = round1(clamp(w * (out ? 0.2 : 0.22), 9, 18));
    L.barSize = Math.round(out ? clamp(w * 0.3, 8, 24) : clamp(w * 0.38, 10, 32));
    L.barRadius = Math.min(6, Math.round(L.barSize / 2));
    L.padT = L.padB = out ? 9 : 14; L.gap = 6; L.padX = 7; L.valueOp = 80;
  }
  return L;
}

// ── Ready-made styles ─────────────────────────────────────────────────────────
// Each is a whole look. What the goal says (name, wording, icon, positions
// chosen by hand) is left alone unless the style is built around it.
const look = o => Object.assign({}, DEFAULT_LOOK, o);
export const STYLES = [
  { id:'classic', name:'Classic', look:look({ hitFx:'pulse' }) },
  { id:'twitch', name:'Twitch', look:look({ boxBg:'#1a0d2e', boxBorder:'#9146ff', boxGlowColor:'#9146ff', fillType:'gradient', fill1:'#9146ff', fill2:'#bf94ff' }) },
  { id:'ocean', name:'Ocean', look:look({ boxBg:'#0a1628', boxBorder:'#4cc3ff', boxGlowColor:'#4cc3ff', fillType:'gradient', fill1:'#0096c7', fill2:'#4cc3ff', nameColor:'#90e0ef', valueColor:'#90e0ef', msColor:'#90e0ef' }) },
  { id:'sunset', name:'Sunset', look:look({ boxBg:'#1a0d0d', boxBorder:'#ff5d73', boxGlowColor:'#ff5d73', fillType:'gradient', fill1:'#ff5d73', fill2:'#ffc83d' }) },
  { id:'glass', name:'Glass', look:look({ boxBg:'#141620', boxBgOp:72, boxBorder:'#5a6078', boxRadius:16, boxShadow:14, padT:10, padB:14, padX:16, gap:8, barSize:14, barRadius:99, trackBg:'#ffffff', trackBgOp:14, fillType:'gradient', fill1:'#9d8cff', fill2:'#7dd3fc', font:'Inter', nameUpper:false, nameSize:17, nameWeight:700, valueOp:80 }) },
  { id:'line', name:'Slim line', look:look({ boxOn:false, padT:0, padB:2, padX:0, gap:6, barSize:6, barRadius:99, trackBg:'#ffffff', trackBgOp:25, fill1:'#ffffff', font:'Montserrat', textFx:'shadow', nameUpper:false, nameSize:18, valueSize:16, valueOp:100 }) },
  { id:'pill', name:'Pill', look:look({ boxOn:false, padT:0, padB:0, padX:0, barSize:0, barRadius:99, trackBg:'#12141c', trackBgOp:88, trackPad:5, fillType:'gradient', fill1:'#ff6b9d', fill2:'#c792ea', font:'Poppins', textFx:'shadow', nameUpper:false, namePos:'il', valuePos:'ir', namePosV:'in', valuePosV:'in', nameSize:18, valueSize:16, valueOp:100 }) },
  { id:'neon', name:'Neon', look:look({ boxBg:'#07070f', boxBgOp:85, boxBorder:'#00f0ff', boxBorderW:2, boxRadius:8, boxGlow:14, boxGlowColor:'#00f0ff', padT:9, padB:14, padX:14, gap:8, barSize:14, barRadius:4, trackBg:'#00f0ff', trackBgOp:12, fill1:'#ff2bd6', fillGlow:14, fillShine:true, font:'Orbitron', nameColor:'#00f0ff', valueColor:'#ffffff', valueOp:100, nameSize:16, valueSize:14, hitFx:'flash' }) },
  { id:'arcade', name:'Arcade', look:look({ boxBg:'#101018', boxBorder:'#ffffff', boxBorderW:3, boxRadius:0, padT:11, padB:12, padX:12, gap:9, barSize:0, barRadius:0, trackBg:'#ffffff', trackBgOp:12, fill1:'#3ddc97', segments:12, segGap:4, font:'Press Start 2P', nameSize:12, valueSize:11, nameWeight:400, valueWeight:400, valueColor:'#ffd23f', valueOp:100, hitFx:'shake' }) },
  { id:'candy', name:'Candy', look:look({ boxBg:'#fff0f7', boxBorder:'#ff9ecb', boxBorderW:3, boxRadius:24, padT:7, padB:13, padX:18, gap:6, barSize:18, barRadius:99, trackBg:'#ffd3e8', trackBgOp:100, fillType:'stripes', fill1:'#ff7eb6', fill2:'#ffa9cf', font:'Fredoka', nameUpper:false, nameColor:'#a1386f', valueColor:'#a1386f', msColor:'#a1386f', tickColor:'#a1386f', valueOp:100, nameWeight:600, hitFx:'bounce' }) },
  { id:'comic', name:'Comic', look:look({ boxBg:'#ffd23f', boxBorder:'#141018', boxBorderW:4, boxRadius:10, padT:4, padB:12, padX:14, gap:4, barSize:0, barRadius:6, trackBg:'#ffffff', trackBgOp:100, trackBorder:'#141018', trackBorderW:3, fill1:'#ff4d4d', font:'Bangers', nameSize:22, valueSize:20, nameWeight:400, valueWeight:400, nameColor:'#141018', valueColor:'#141018', msColor:'#141018', tickColor:'#141018', valueOp:100, hitFx:'bounce' }) },
  { id:'paper', name:'Paper', look:look({ boxBg:'#f6f1e3', boxBorder:'#d8cdb0', boxRadius:6, boxShadow:10, padT:9, padB:14, padX:16, gap:8, barSize:12, barRadius:2, trackBg:'#2b2418', trackBgOp:12, fill1:'#8a5a12', font:'Lora', nameUpper:false, nameColor:'#2b2418', valueColor:'#2b2418', msColor:'#2b2418', tickColor:'#2b2418', nameSize:18, valueSize:15 }) },
  { id:'mono', name:'Mono', look:look({ boxBg:'#111111', boxBorder:'#ffffff', fill1:'#ffffff', fill2:'#aaaaaa' }) },
];
// Settings a style never changes: they are about this goal, not its look.
const KEEP = ['nameShow', 'valueShow', 'valueText', 'msShow', 'numbers', 'measure', 'iconKind', 'iconText', 'iconUrl', 'iconFile', 'iconVer', 'iconPos', 'rain', 'rainSize', 'rainCount', 'ticks'];

export function applyLook(current, next){
  const out = Object.assign({}, DEFAULT_LOOK, next);
  KEEP.forEach(k => { if(current && current[k] !== undefined) out[k] = current[k]; });
  return out;
}
export function styleMatches(L, s){
  return Object.keys(s.look).every(k => KEEP.includes(k) || String(L[k]).toLowerCase() === String(s.look[k]).toLowerCase());
}

// ── Numbers and wording ───────────────────────────────────────────────────────

export function fmtNumber(n, how){
  const f = Math.floor(Number(n) || 0);
  if(how === 'plain') return String(f);
  if(how === 'comma') return f.toLocaleString('en-US');
  return Math.abs(f) >= 1000 ? (f / 1000).toFixed(1) + 'K' : String(f);
}

// Where the goal stands: the figures the text, the fill and the markers use.
export function goalState(bar, L){
  const list = (bar.milestones && bar.milestones.length) ? bar.milestones : [{ target:100, label:'' }];
  const i = clamp(bar.currentMilestone || 0, 0, list.length - 1);
  const ms = list[i];
  const current = Number(bar.current) || 0;
  const target = Number(ms.target) || 0;
  const last = Number(list[list.length - 1].target) || 0;
  const from = L.measure === 'step' && i > 0 ? Number(list[i - 1].target) || 0 : 0;
  const to = L.measure === 'all' ? last : target;
  const part = to > from ? clamp((current - from) / (to - from), 0, 1) : (current >= to ? 1 : 0);
  const marks = list.map(m => Number(m.target) || 0)
    .filter(t => t > from && t < to)
    .map(t => ({ at:(t - from) / (to - from), done:current >= t }));
  return { current, target, from, to, part, marks, index:i, count:list.length, label:ms.label || '', complete:current >= last && last > 0 };
}

function fillIn(text, bar, L, s){
  const vals = {
    current: fmtNumber(s.current, L.numbers), target: fmtNumber(s.target, L.numbers),
    left: fmtNumber(Math.max(0, s.target - s.current), L.numbers),
    percent: Math.floor(s.part * 100) + '%',
    name: bar.name || '', milestone: s.label, step: String(s.index + 1), steps: String(s.count),
  };
  return String(text || '').replace(/\{(\w+)\}/g, (m, k) => (k in vals ? vals[k] : m));
}

// ── CSS ───────────────────────────────────────────────────────────────────────

export function rgba(hex, pct){
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if(!m) return 'rgba(0,0,0,0)';
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${round1(clamp(Number(pct), 0, 100)) / 100})`;
}

// Selectors that depend on the direction are wrapped in :where(), which adds no
// weight, so a plain .goal-track{} in someone's own CSS is enough to win.
const BASE_CSS = `
:host{display:block;position:relative}
*{box-sizing:border-box}
.goal{position:relative;width:100%;height:100%;display:flex;align-items:center;gap:10px}
:where(.goal.vertical){flex-direction:column}
.goal-main{flex:1 1 auto;align-self:stretch;min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:6px}
.goal-row{display:flex;align-items:center;gap:10px;min-width:0;flex:none;line-height:1.2}
.goal-slot{display:flex;align-items:baseline;gap:8px;min-width:0;flex:1 1 0}
.goal-slot.start{flex-grow:1}
.goal-slot.middle{flex:0 1 auto;justify-content:center}
.goal-slot.end{justify-content:flex-end}
.goal-row.no-middle .goal-slot{flex:0 1 auto}
.goal-row.no-middle .goal-slot.end{margin-left:auto}
.goal-row.only-middle{justify-content:center}
.goal-mid{flex:1 1 auto;min-height:0;min-width:0;display:flex;align-items:center;gap:6px}
:where(.goal.vertical) .goal-mid{align-items:stretch;justify-content:space-between}
:where(.goal.vertical) .goal-mid.alone{justify-content:center}
.goal-bar{position:relative;flex:1 1 auto;min-width:0;height:100%}
:where(.goal.vertical) .goal-bar{flex:0 0 auto;width:30%;height:auto}
.goal-track{position:absolute;inset:0}
.goal-fill{position:absolute;overflow:hidden;left:0;top:0;bottom:0;width:var(--progress)}
:where(.goal.vertical) .goal-fill{right:0;top:auto;width:auto;height:var(--progress)}
:where(.goal.reverse) .goal-fill{left:auto;right:0}
:where(.goal.vertical.reverse) .goal-fill{left:0;top:0;bottom:auto}
:where(.goal.center) .goal-fill{left:50%;right:auto;transform:translateX(-50%)}
:where(.goal.vertical.center) .goal-fill{left:0;right:0;top:50%;bottom:auto;transform:translateY(-50%)}
:where(.goal.empty) .goal-fill{visibility:hidden}
.goal-inside{position:absolute;inset:0;display:flex;align-items:center;padding:0 6px;line-height:1.2}
.goal-inside .goal-row{flex:1 1 auto}
.goal-inside .goal-side{height:100%}
:where(.goal.vertical) .goal-inside{justify-content:center;padding:8px 0}
.goal-tick{position:absolute;top:0;bottom:0;left:var(--at);width:2px;margin-left:-1px}
:where(.goal.vertical) .goal-tick{top:auto;left:0;right:0;bottom:var(--at);width:auto;height:2px;margin:0 0 -1px}
:where(.goal.reverse) .goal-tick{left:auto;right:var(--at)}
:where(.goal.vertical.reverse) .goal-tick{left:0;right:0;bottom:auto;top:var(--at)}
.goal-name,.goal-value,.goal-milestone{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:.3em;margin:-.3em}
.goal-side{flex:none;display:flex;align-items:center;justify-content:center;gap:8px;writing-mode:vertical-rl;transform:rotate(180deg);line-height:1.2;min-height:0}
.goal-side>*{min-height:0;max-height:100%}
.goal-side.shared{justify-content:space-between}
.goal-icon{flex:none;display:flex;align-items:center;justify-content:center;line-height:1}
.goal-icon img{display:block;width:100%;height:100%;object-fit:contain}
@keyframes goal-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
@keyframes goal-flash{0%,100%{filter:none}50%{filter:brightness(1.9) saturate(1.3)}}
@keyframes goal-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}
@keyframes goal-bounce{0%,100%{transform:translateY(0)}30%{transform:translateY(-14px)}60%{transform:translateY(0)}80%{transform:translateY(-5px)}}
@keyframes goal-shine{from{transform:translateX(-120%)}to{transform:translateX(320%)}}
@keyframes goal-shine-up{from{transform:translateY(320%)}to{transform:translateY(-120%)}}
@keyframes goal-stripes{to{background-position:28px 0}}
`;

const HIT = {
  pulse:'goal-pulse .7s ease-in-out 5', flash:'goal-flash .5s ease-in-out 6',
  shake:'goal-shake .5s ease-in-out 5', bounce:'goal-bounce .8s ease-in-out 4',
};

// The designer's settings as CSS. The same text is offered in the custom CSS
// box as a starting point, so it is written to be read.
export function designCss(bar){
  const L = lookOf(bar), v = bar.orientation === 'v';
  const out = [];
  const rule = (sel, lines) => { const l = lines.filter(Boolean); if(l.length) out.push(sel + ' {\n' + l.map(x => '  ' + x + ';').join('\n') + '\n}'); };
  const px = n => round1(Number(n) || 0) + 'px';
  const ms = Math.max(0, Number(L.fillMs) || 0);

  const shadows = [];
  if(L.boxShadow > 0) shadows.push(`0 ${px(L.boxShadow / 3)} ${px(L.boxShadow)} rgba(0,0,0,0.5)`);
  if(L.boxGlow > 0) shadows.push(`0 0 ${px(L.boxGlow)} ${L.boxGlowColor}`);
  rule('.goal', [
    `padding: ${px(L.padT)} ${px(L.padX)} ${px(L.padB)}`,
    L.boxOn && `background: ${rgba(L.boxBg, L.boxBgOp)}`,
    L.boxOn && L.boxBorderW > 0 && `border: ${px(L.boxBorderW)} solid ${L.boxBorder}`,
    L.boxOn && `border-radius: ${px(L.boxRadius)}`,
    L.boxOn && shadows.length && `box-shadow: ${shadows.join(', ')}`,
    `font-family: '${String(L.font).replace(/['\\]/g, '')}', 'Segoe UI', 'Segoe UI Emoji', sans-serif`,
  ]);
  rule('.goal-main', [`gap: ${px(L.gap)}`]);

  const fx = L.textFx === 'shadow' ? `text-shadow: 0 1px 4px ${rgba(L.textFxColor, 75)}`
    : L.textFx === 'outline' ? `text-shadow: ${[[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5], [0, 2], [0, -2], [2, 0], [-2, 0]].map(([x, y]) => `${x}px ${y}px 0 ${L.textFxColor}`).join(', ')}` : '';
  const text = (cls, k, extra) => rule(cls, [
    `font-size: ${px(L[k + 'Size'])}`, `font-weight: ${Number(L[k + 'Weight']) || 400}`,
    `color: ${Number(L[k + 'Op']) >= 100 ? L[k + 'Color'] : rgba(L[k + 'Color'], L[k + 'Op'])}`, fx, extra,
  ]);
  text('.goal-name', 'name', L.nameUpper && 'text-transform: uppercase');
  text('.goal-value', 'value');
  text('.goal-milestone', 'ms');

  const thick = Number(L.barSize) || 0;
  if(thick > 0){
    if(v) rule('.goal-bar', [`width: ${px(thick)}`]);
    else rule('.goal-mid', ['flex: none', `height: ${px(thick)}`]);
  }
  const seg = Number(L.segments) >= 2 ? Math.min(60, Math.floor(L.segments)) : 0;
  const cut = seg ? `repeating-linear-gradient(to ${v ? 'top' : 'right'}, #000 0 calc((100% + ${px(L.segGap)}) / ${seg} - ${px(L.segGap)}), transparent 0 calc((100% + ${px(L.segGap)}) / ${seg}))` : '';
  rule('.goal-track', [
    `background: ${rgba(L.trackBg, L.trackBgOp)}`,
    L.trackBorderW > 0 && `border: ${px(L.trackBorderW)} solid ${L.trackBorder}`,
    `border-radius: ${px(L.barRadius)}`,
    seg && `-webkit-mask-image: ${cut}`, seg && `mask-image: ${cut}`,
  ]);
  const pad = Number(L.trackPad) || 0;
  const inset = clamp(Number(L.barRadius) || 0, 6, 16) + pad;
  rule('.goal-inside', [`padding: ${v ? `${px(inset)} 0` : `0 ${px(inset)}`}`]);
  const side = v ? 'height' : 'width';
  const to = v ? 'top' : 'right';
  const grad = L.fillType === 'gradient', stripes = L.fillType === 'stripes';
  // The gradient runs the length of the whole bar, so its far colour appears
  // as the goal gets close.
  const whole = v ? '100% calc(100% / var(--part))' : 'calc(100% / var(--part)) 100%';
  rule('.goal-fill', [
    pad > 0 && `margin: ${L.fillDir === 'center' ? (v ? `0 ${px(pad)}` : `${px(pad)} 0`) : px(pad)}`,
    pad > 0 && `${side}: calc((100% - ${px(pad * 2)}) * var(--part))`,
    `background-color: ${L.fill1}`,
    grad && `background-image: linear-gradient(to ${to}, ${L.fill1}, ${L.fill2})`,
    grad && `background-size: ${whole}`,
    grad && v && 'background-position: bottom',
    stripes && `background-image: linear-gradient(45deg, ${L.fill2} 25%, transparent 25%, transparent 50%, ${L.fill2} 50%, ${L.fill2} 75%, transparent 75%)`,
    stripes && 'background-size: 28px 28px',
    stripes && L.fillMove && 'animation: goal-stripes 1s linear infinite',
    `border-radius: ${px(Math.max(0, Number(L.barRadius) - pad - (Number(L.trackBorderW) || 0)))}`,
    L.fillGlow > 0 && `box-shadow: 0 0 ${px(L.fillGlow)} ${L.fill1}`,
    ms > 0 && `transition: ${side} ${ms}ms ease-out${grad ? `, background-size ${ms}ms ease-out` : ''}`,
  ]);
  if(L.fillShine) rule('.goal-fill::after', [
    'content: ""', 'position: absolute', v ? 'left: 0; right: 0; top: 0; height: 40%' : 'top: 0; bottom: 0; left: 0; width: 40%',
    `background: linear-gradient(to ${to}, transparent, rgba(255,255,255,0.55), transparent)`,
    `animation: ${v ? 'goal-shine-up' : 'goal-shine'} 2.6s ease-in-out infinite`,
  ]);
  if(L.ticks){
    rule('.goal-tick', [`background: ${rgba(L.tickColor, 55)}`]);
    rule('.goal-tick.done', [`background: ${L.tickColor}`]);
  }
  if(L.iconKind !== 'none') rule('.goal-icon', [`width: ${px(L.iconSize)}`, `height: ${px(L.iconSize)}`, `font-size: ${px(L.iconSize * 0.85)}`]);
  if(HIT[L.hitFx]) rule('.goal.hit', [`animation: ${HIT[L.hitFx]}`]);
  return out.join('\n\n') + '\n';
}

// ── Sample ────────────────────────────────────────────────────────────────────
// What the custom CSS box holds the first time it is switched on: a full look
// with notes on every part, then ideas to switch on.
export const SAMPLE_CSS = `/* ── YOUR GOAL BAR IN CSS ──
   Change anything here and watch the preview. If something breaks, press "Put the sample back". Your CSS only touches this goal.

   You choose the words, size, font and icon with the normal settings. This box decides how they look. */

/* The box around everything */
.goal {
  padding: 10px 16px 14px;
  background: linear-gradient(135deg, #1b1035, #2b1055);
  border: 2px solid #b388ff;
  border-radius: 14px;
  box-shadow: 0 0 18px rgba(179, 136, 255, 0.5);
  font-family: var(--font), sans-serif;   /* the font you picked */
}

/* Space between the text and the bar */
.goal-main { gap: 8px; }

/* The words */
.goal-name      { font-size: 18px; font-weight: 800; color: #ffffff; }
.goal-value     { font-size: 15px; font-weight: 700; color: #d7c4ff; }
.goal-milestone { font-size: 12px; font-weight: 600; color: #d7c4ff; }

/* The empty bar */
.goal-track {
  background: rgba(255, 255, 255, 0.12);
  border-radius: 99px;
}

/* The filled part. SPARK sets how long it is. */
.goal-fill {
  border-radius: 99px;
  background: linear-gradient(45deg, #ff5fa2 25%, #ff8fc0 25% 50%, #ff5fa2 50% 75%, #ff8fc0 75%);
  background-size: 28px 28px;
  animation: slide 1s linear infinite;
  transition: width 0.6s ease-out, height 0.6s ease-out;
}
@keyframes slide { to { background-position: 28px 0; } }

/* The icon and the milestone markers, if you switched them on */
.goal-icon      { width: 36px; height: 36px; font-size: 30px; }
.goal-tick      { background: rgba(255, 255, 255, 0.45); }
.goal-tick.done { background: #ffd23f; }

/* ── WHEN THINGS HAPPEN ── */

/* A target was just reached (stays on for 4 seconds) */
.goal.hit { animation: party 0.7s ease-in-out 5; }
@keyframes party {
  0%, 100% { transform: scale(1); }
  50%      { transform: scale(1.05); border-color: #ffd23f; }
}

/* The number just went up (stays on for 1 second) */
.goal.gain .goal-value { color: #ffd23f; }

/* Nearly there: 90% or more */
.goal.p90 { border-color: #ffd23f; box-shadow: 0 0 26px rgba(255, 210, 63, 0.7); }

/* The last target is done */
.goal.complete .goal-fill { background: #3ddc97; animation: none; }

/* ── IDEAS TO TRY ──
   Copy the lines out of a note below and paste them at the very end. */

/* A bar made of 10 blocks:

  .goal-track {
    border-radius: 0;
    -webkit-mask-image: repeating-linear-gradient(to right, #000 0 calc(10% - 4px), transparent 0 10%);
  }
  .goal-fill { border-radius: 0; }
*/

/* No box, only the bar and the words:

  .goal { background: none; border: none; box-shadow: none; padding: 0; }
  .goal-name, .goal-value { text-shadow: 0 2px 6px #000; }
*/

/* The fill changes colour as it grows:

  .goal-fill           { background: #ff5d73; animation: none; }
  .goal.p50 .goal-fill { background: #ffc83d; }
  .goal.p75 .goal-fill { background: #3ddc97; }
*/

/* A ring instead of a bar (set Length and Thickness to 180 first):

  .goal-main  { align-items: center; }
  .goal-mid   { flex: none; }
  .goal-bar   { flex: none; width: 90px; height: 90px; }
  .goal-track {
    border-radius: 50%;
    background: conic-gradient(#ff5fa2 var(--progress), rgba(255, 255, 255, 0.15) 0);
    -webkit-mask-image: radial-gradient(closest-side, transparent 70%, #000 71%);
  }
  .goal-fill  { display: none; }
*/
`;

// Everything the CSS can use, for the list under the box.
export const CSS_PARTS = [
  { title:'Parts', rows:[
    ['.goal', 'The whole goal, box included'],
    ['.goal-main', 'Everything except the icon'],
    ['.goal-name', "The goal's name"],
    ['.goal-value', 'The numbers'],
    ['.goal-milestone', "The current milestone's label"],
    ['.goal-bar', 'The bar, the markers and any text inside it'],
    ['.goal-track', 'The empty bar'],
    ['.goal-fill', 'The filled part'],
    ['.goal-tick', 'Each milestone marker. Ones already passed also have .done'],
    ['.goal-icon', 'The icon'],
    ['.goal-row, .goal-side', 'A line of text above, below or inside the bar, and text beside a vertical bar'],
  ] },
  { title:'Added to .goal when it applies', rows:[
    ['.hit', 'A target was just reached (4 seconds)'],
    ['.gain', 'The number just went up (1 second)'],
    ['.p25 .p50 .p75 .p90', 'At least that far along'],
    ['.complete', 'The last target is reached'],
    ['.horizontal .vertical', 'Which way the bar runs'],
    ['.milestone-1 .milestone-2 …', 'Which milestone it is on'],
  ] },
  { title:'Values you can use with var( )', rows:[
    ['--progress', 'How full it is, like 62.5%'],
    ['--part', 'The same from 0 to 1, like 0.625'],
    ['--current, --target', 'The numbers themselves'],
    ['--font', 'The font you picked'],
  ] },
];

// ── Drawing ───────────────────────────────────────────────────────────────────

const escHtml = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function iconHtml(bar, L, opts){
  if(L.iconKind === 'emoji') return L.iconText ? `<div class="goal-icon">${escHtml(L.iconText)}</div>` : '';
  let src = '';
  if(L.iconKind === 'url') src = /^https?:\/\//i.test(L.iconUrl) ? L.iconUrl : '';
  if(L.iconKind === 'file' && L.iconFile) src = opts.iconSrc || `${opts.server || ''}/goals/icon?id=${encodeURIComponent(bar.id)}&v=${Number(L.iconVer) || 0}`;
  return src ? `<div class="goal-icon"><img src="${escHtml(src)}" alt=""></div>` : '';
}

// Which part goes where, as HTML. Texts sharing a spot sit side by side.
function bodyHtml(bar, L, opts){
  const v = bar.orientation === 'v';
  const parts = [];
  if(L.nameShow)  parts.push({ cls:'goal-name', at:v ? L.namePosV : L.namePos });
  if(L.valueShow) parts.push({ cls:'goal-value', at:v ? L.valuePosV : L.valuePos });
  if(L.msShow)    parts.push({ cls:'goal-milestone', at:v ? L.msPosV : L.msPos });
  const span = p => `<span class="${p.cls}"></span>`;
  const at = (...keys) => parts.filter(p => keys.includes(p.at)).map(span).join('');
  const row = (cls, l, m, r) => {
    if(!l && !m && !r) return '';
    const kind = m ? (l || r ? '' : ' only-middle') : ' no-middle';
    const slot = (c, h) => (h || (m && (l || r) && c !== 'middle')) ? `<div class="goal-slot ${c}">${h}</div>` : '';
    return `<div class="goal-row ${cls}${kind}">${slot('start', l)}${slot('middle', m)}${slot('end', r)}</div>`;
  };
  let top, bottom, inside, left = '', right = '';
  if(v){
    top = row('goal-top', '', at('top'), ''); bottom = row('goal-bottom', '', at('bottom'), '');
    // Text beside the bar reads upwards: the name at the bottom, the numbers at
    // the top, a milestone's label between them.
    const side = key => {
      const here = ['goal-name', 'goal-milestone', 'goal-value'].map(c => parts.find(p => p.cls === c && p.at === key)).filter(Boolean);
      return here.length ? `<div class="goal-side${here.length > 1 ? ' shared' : ''}">${here.map(span).join('')}</div>` : '';
    };
    left = side('left'); right = side('right'); inside = side('in');
  } else {
    top = row('goal-top', at('tl'), at('tc'), at('tr')); bottom = row('goal-bottom', at('bl'), at('bc'), at('br'));
    inside = row('', at('il'), at('ic'), at('ir'));
  }
  const ic = iconHtml(bar, L, opts);
  const alone = !left && !right ? ' alone' : '';
  return `${L.iconPos !== 'end' ? ic : ''}<div class="goal-main">${top}
    <div class="goal-mid${alone}">${left}<div class="goal-bar">
      <div class="goal-track"><div class="goal-fill"></div></div><div class="goal-ticks"></div>
      ${inside ? `<div class="goal-inside">${inside}</div>` : ''}</div>${right}</div>
    ${bottom}</div>${L.iconPos === 'end' ? ic : ''}`;
}

// Text too long for its spot is made smaller, down to 45%, before it is cut
// off with an ellipsis. Someone's own CSS keeps the sizes it asks for.
function fitTexts(root, own){
  root.querySelectorAll('.goal-name,.goal-value,.goal-milestone').forEach(t => {
    t.style.fontSize = '';
    if(own) return;
    const side = t.closest('.goal-side') ? 'height' : 'width';
    const room = () => t.getBoundingClientRect()[side];
    // Its own length, with nothing squeezing it, against the length it gets.
    const over = () => {
      const got = room();
      t.style.flexShrink = '0'; t.style.maxHeight = 'none';
      const wants = room();
      t.style.flexShrink = ''; t.style.maxHeight = '';
      return got > 0 && wants > got * 1.001;
    };
    const full = parseFloat(getComputedStyle(t).fontSize) || 0;
    let size = full;
    while(size > full * 0.45 && size > 6 && over()){ size -= 0.5; t.style.fontSize = size + 'px'; }
  });
}

// @import and @font-face do nothing inside a shadow root, so they are moved to
// the page itself.
function splitFonts(css){
  const fonts = [];
  const body = String(css || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;/gi, m => { fonts.unshift(m); return ''; })
    .replace(/@font-face\s*\{[^}]*\}/gi, m => { fonts.push(m); return ''; });
  return { fonts:fonts.join('\n'), body };
}
function pageFonts(id, css){
  const key = 'goal-fonts-' + String(id).replace(/[^\w-]/g, '');
  let el = document.getElementById(key);
  if(!css){ if(el) el.remove(); return; }
  if(!el){ el = document.createElement('style'); el.id = key; document.head.appendChild(el); }
  if(el.textContent !== css) el.textContent = css;
}

// Size on stream. A vertical bar's length is its height.
export function goalSize(bar){
  const len = Number(bar.width) || 400, thick = Number(bar.height) || 80;
  return bar.orientation === 'v' ? { w:thick, h:len } : { w:len, h:thick };
}

// Draws or updates a bar inside `host`. Only what changed is touched, so the
// fill glides from where it was.
//   opts.server    address of SPARK's overlay server, for a goal's own icon file
//   opts.iconSrc   an icon picture to use instead (one picked but not yet saved)
//   opts.still     no reaction to the number going up
export function renderGoal(host, bar, opts = {}){
  const L = lookOf(bar), v = bar.orientation === 'v', s = goalState(bar, L);
  const own = !!bar.useCss;
  const root = host.shadowRoot || host.attachShadow({ mode:'open' });
  const st = host._goal || (host._goal = {});
  const { w, h } = goalSize(bar);
  if(!st.watch && typeof ResizeObserver === 'function'){
    // Text can only be measured on screen, so a bar drawn on a hidden tab has
    // its text fitted when it is first shown.
    st.watch = new ResizeObserver(() => fitTexts(root, st.own));
    st.watch.observe(host);
  }
  host.style.width = w + 'px';
  host.style.height = h + 'px';

  const html = bodyHtml(bar, L, opts);
  let fit = false;
  if(st.html !== html || !st.goal){
    st.html = html;
    root.innerHTML = `<style>${BASE_CSS}</style><style></style><div class="goal"></div>`;
    st.style = root.querySelectorAll('style')[1];
    st.goal = root.querySelector('.goal');
    st.goal.innerHTML = html;
    st.css = null; st.marks = null;
    fit = true;
  }
  let css;
  if(own){ const f = splitFonts(bar.css); pageFonts(bar.id, f.fonts); css = f.body; }
  else { pageFonts(bar.id, ''); css = designCss(bar); }
  if(st.css !== css){ st.css = css; st.style.textContent = css; fit = true; }

  const g = st.goal;
  const pct = s.part * 100;
  const was = st.current;
  const cls = ['goal', v ? 'vertical' : 'horizontal', `milestone-${s.index + 1}`];
  if(L.fillDir === 'reverse' || L.fillDir === 'center') cls.push(L.fillDir);
  [25, 50, 75, 90].forEach(p => { if(pct >= p) cls.push('p' + p); });
  if(s.complete) cls.push('complete');
  if(s.part <= 0) cls.push('empty');
  ['hit', 'gain'].forEach(k => { if(g.classList.contains(k)) cls.push(k); });
  g.className = cls.join(' ');
  g.style.setProperty('--progress', round1(pct * 10) / 10 + '%');
  g.style.setProperty('--part', String(Math.max(0.001, Math.round(s.part * 1000) / 1000)));
  g.style.setProperty('--current', String(Math.floor(s.current)));
  g.style.setProperty('--target', String(Math.floor(s.target)));
  g.style.setProperty('--font', `'${String(L.font).replace(/['\\]/g, '')}'`);

  const put = (c, t) => { const e = root.querySelector(c); if(e && e.textContent !== t){ e.textContent = t; fit = true; } };
  put('.goal-name', String(bar.name || ''));
  put('.goal-value', fillIn(L.valueText, bar, L, s));
  put('.goal-milestone', s.label);

  const marks = L.ticks ? JSON.stringify(s.marks) : '';
  if(st.marks !== marks){
    st.marks = marks;
    root.querySelector('.goal-ticks').innerHTML = L.ticks
      ? s.marks.map(m => `<i class="goal-tick${m.done ? ' done' : ''}" style="--at:${round1(m.at * 1000) / 10}%"></i>`).join('') : '';
  }

  st.current = s.current;
  if(!opts.still && was !== undefined && s.current > was) flag(host, 'gain', 1000);
  if(fit){ st.own = own; fitTexts(root, own); fitWhenFontsLand(host); }
}

// Puts a class on the bar for a while. Given again while it is on, it starts
// over, animation included.
function flag(host, name, ms){
  const st = host._goal; if(!st || !st.goal) return;
  clearTimeout(st['t_' + name]);
  st.goal.classList.remove(name);
  void st.goal.offsetWidth;
  st.goal.classList.add(name);
  st['t_' + name] = setTimeout(() => { if(st.goal) st.goal.classList.remove(name); }, ms);
}
export function goalHit(host){ flag(host, 'hit', 4000); }

// ── Emoji rain ────────────────────────────────────────────────────────────────
export const DEFAULT_RAIN = ['🎉', '🎊', '✨', '🥳', '⭐', '🎈', '🎆', '🎇'];

// Drops `items` at random from the top of `box`, for a few seconds. An item is
// an emoji, or a picture's address. `box` covers the area it falls through.
export function rainOn(box, items, L){
  const list = items && items.length ? items : DEFAULT_RAIN;
  const size = clamp(Number(L.rainSize) || 32, 8, 200), count = clamp(Number(L.rainCount) || 40, 1, 200);
  if(!document.getElementById('goal-rain-css')){
    const s = document.createElement('style'); s.id = 'goal-rain-css';
    s.textContent = '@keyframes goal-fall{0%{opacity:1;transform:translateY(0) rotate(0)}80%{opacity:1}100%{opacity:0;transform:translateY(var(--fall)) rotate(720deg)}}'
      + '.goal-drop{position:absolute;line-height:1;pointer-events:none;animation:goal-fall linear forwards}';
    document.head.appendChild(s);
  }
  for(let i = 0; i < count; i++) setTimeout(() => {
    if(!box.isConnected) return;
    const item = list[Math.floor(Math.random() * list.length)];
    let el;
    if(/^(https?:|blob:|data:|\/)/.test(item)){
      el = document.createElement('img'); el.src = item; el.alt = '';
      el.style.width = el.style.height = size + 'px'; el.style.objectFit = 'contain';
      el.addEventListener('error', () => el.remove());
    } else { el = document.createElement('span'); el.textContent = item; el.style.fontSize = size + 'px'; }
    el.classList.add('goal-drop');
    el.style.left = `calc(${Math.random() * 100}% - ${size / 2}px)`;
    el.style.top = -(size + 28) + 'px';
    el.style.setProperty('--fall', (box.clientHeight * 1.05 + size + 28) + 'px');
    const secs = 2 + Math.random() * 2;
    el.style.animationDuration = secs + 's';
    box.appendChild(el);
    setTimeout(() => el.remove(), (secs + 0.5) * 1000);
  }, i * (3200 / count));
}

// Fonts arrive after the first drawing and change how wide the text is.
const waiting = new Set();
function fitWhenFontsLand(host){
  if(!document.fonts) return;
  if(!waiting.size) document.fonts.ready.then(() => {
    waiting.forEach(h => { if(h.isConnected && h.shadowRoot) fitTexts(h.shadowRoot, h._goal && h._goal.own); });
    waiting.clear();
  });
  waiting.add(host);
}

export function loadGoogleFont(font){
  if(!font || font === 'Segoe UI') return;
  const id = 'gf-' + font.replace(/\s/g, '-');
  if(document.getElementById(id)) return;
  const l = document.createElement('link');
  l.id = id; l.rel = 'stylesheet';
  l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(font)}&display=swap`;
  document.head.appendChild(l);
}
