// ── Theme ─────────────────────────────────────────────────────────────────────
// SPARK has one look, Glass Night, and the user picks its accent colour. Every
// accent is a small block of CSS variables in index.html, so applying one is
// just setting data-theme on <html>; nothing here needs to know any colours
// apart from the swatches the Settings picker shows.
//
// The chosen accent is mirrored into localStorage purely so the tiny script in
// <head> can apply it synchronously on the very first paint. Without that there
// is a visible flash of the default violet while SPARK loads its data file.
// localStorage is the cache; settings is the source of truth.

export const THEME_KEY = 'spark_theme';
export const ACCENT_KEY = 'spark_accent';
export const CUSTOM = 'custom';

export const THEMES = [
  { id:'violet', name:'Violet', color:'#9d8cff' },
  { id:'teal',   name:'Teal',   color:'#4fd1c5' },
  { id:'rose',   name:'Rose',   color:'#f472b6' },
  { id:'amber',  name:'Amber',  color:'#fbbf24' },
  { id:'ice',    name:'Ice',    color:'#7dd3fc' },
  { id:'lime',   name:'Lime',   color:'#a3e635' },
];

// Theme ids outside THEMES that can still be found in saved settings map to
// the closest accent, so a saved value always resolves. Settings is rewritten
// with the accent id the next time the picker is used.
const LEGACY = { purple:'violet', ocean:'ice', charcoal:'amber', forest:'teal', ember:'rose', light:'violet' };

export function isTheme(id){ return id===CUSTOM || THEMES.some(t=>t.id===id); }

export function normaliseTheme(id){
  if(isTheme(id)) return id;
  if(LEGACY[id]) return LEGACY[id];
  return 'violet';
}

// ── Your own accent ──────────────────────────────────────────────────────────
// Any colour can be the accent. Its variables are worked out here and set
// straight on <html>: the fill as chosen, a glow and a soft tint from it, dark
// or light text on top depending on how bright it is, and a lighter copy for
// accent-coloured text when the colour is too dark to read on the dark panels.
const ACCENT_VARS = ['--gold', '--gold-ink', '--acg', '--acs', '--on-gold'];

export function cleanHex(v){
  const m = /^#?([0-9a-f]{6})$/i.exec(String(v||'').trim());
  return m ? '#' + m[1].toLowerCase() : '';
}

function rgbOf(hex){ const n = parseInt(hex.slice(1),16); return [n>>16, (n>>8)&255, n&255]; }
function luminance([r,g,b]){
  const f = c => { c /= 255; return c <= 0.03928 ? c/12.92 : Math.pow((c+0.055)/1.055, 2.4); };
  return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
}

export function accentVars(hex){
  const rgb = rgbOf(hex);
  const lum = luminance(rgb);
  // Text in the accent colour sits on panels around #0d0f15; brighten it until
  // it reads at 4.5:1.
  let ink = rgb.slice(), step = 0;
  while(step < 10 && (luminance(ink) + 0.05) / (0.0052 + 0.05) < 4.5){
    ink = ink.map(c => Math.round(c + (255 - c) * 0.2)); step++;
  }
  const hexOf = a => '#' + a.map(c => c.toString(16).padStart(2,'0')).join('');
  return {
    '--gold': hex,
    '--gold-ink': hexOf(ink),
    '--acg': `rgba(${rgb.join(',')},.38)`,
    '--acs': `rgba(${rgb.join(',')},.14)`,
    '--on-gold': lum > 0.35 ? '#0d0f15' : '#ffffff',
  };
}

function setCustomVars(hex){
  const root = document.documentElement;
  if(!hex){ ACCENT_VARS.forEach(k => root.style.removeProperty(k)); return; }
  const v = accentVars(hex);
  ACCENT_VARS.forEach(k => root.style.setProperty(k, v[k]));
}

// 'violet' is the :root block itself, so it is applied by removing the
// attribute rather than setting one. That keeps the default working even if
// this module never runs. 'custom' takes its colour from the second argument,
// or the last one used.
export function applyTheme(id, customHex){
  let theme = normaliseTheme(id);
  const root = document.documentElement;
  let hex = '';
  if(theme===CUSTOM){
    hex = cleanHex(customHex) || cleanHex((()=>{ try{ return localStorage.getItem(ACCENT_KEY); }catch(e){ return ''; } })());
    if(!hex) theme = 'violet';
  }
  setCustomVars(theme===CUSTOM ? hex : '');
  if(theme==='violet') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  try{
    localStorage.setItem(THEME_KEY, theme);
    if(hex) localStorage.setItem(ACCENT_KEY, hex);
  }catch(e){}
  // Notifying listeners must never be able to undo the theme change itself, so
  // the dispatch is isolated. window.CustomEvent rather than the bare global:
  // they are the same class in the app, but not in every host.
  try{ window.dispatchEvent(new window.CustomEvent('spark-theme', { detail:{ theme } })); }catch(e){}
  return theme;
}

export function currentTheme(){
  const t = document.documentElement.getAttribute('data-theme');
  return t && isTheme(t) ? t : 'violet';
}

export function currentAccentHex(){
  try{ return cleanHex(localStorage.getItem(ACCENT_KEY)); }catch(e){ return ''; }
}
