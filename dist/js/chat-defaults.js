// Shared chat overlay config: defaults, presets, deep-merge helper.
// Imported by both chat-tab.js (in-app, bundled) and chat.html (served over
// HTTP by the overlay server) so the two never drift out of sync.

export const GOOGLE_FONTS = [
  'Segoe UI','Roboto','Poppins','Montserrat','Oswald','Bebas Neue','Orbitron',
  'Rajdhani','Press Start 2P','Quicksand','Fredoka','Baloo 2','Comic Neue',
  'Playfair Display','Creepster','Courier Prime',
];

export const ROLE_KEYS = ['everyone','follower','subscriber','vip','moderator','broadcaster'];
export const ROLE_LABELS = {
  everyone:'Everyone', follower:'Follower', subscriber:'Subscriber', vip:'VIP', moderator:'Moderator', broadcaster:'Broadcaster',
};
export const SHAPES = ['rounded','pill','square','speech','hex','none'];
export const SHAPE_LABELS = { rounded:'Rounded', pill:'Pill', square:'Square', speech:'Speech Bubble', hex:'Hexagon', none:'None (text only)' };
export const ANIMS = ['slide','fade','pop','flick','bounce','kawaii'];
export const ANIM_LABELS = { slide:'Slide', fade:'Fade', pop:'Pop', flick:'Flick', bounce:'Bounce', kawaii:'Wiggle' };
// Animations that take a direction setting.
export const DIRECTIONAL_ANIMS = ['slide','pop','flick'];
export const TAILS = ['bottom-left','bottom-center','bottom-right','top-left','top-center','top-right','left','right'];
export const TAIL_LABELS = {
  'bottom-left':'Bottom left','bottom-center':'Bottom centre','bottom-right':'Bottom right',
  'top-left':'Top left','top-center':'Top centre','top-right':'Top right','left':'Left side','right':'Right side',
};
export const FONT_WEIGHTS = [
  {v:300,l:'Light'},{v:400,l:'Regular'},{v:500,l:'Medium'},{v:600,l:'Semibold'},
  {v:700,l:'Bold'},{v:800,l:'Extra Bold'},{v:900,l:'Black'},
];
export const TRANSFORMS = [{v:'none',l:'As typed'},{v:'uppercase',l:'UPPERCASE'},{v:'lowercase',l:'lowercase'}];
// Message effects, in the order they are listed in the Chat tab.
export const FX_LIST = [
  {k:'caps',        l:'ALL CAPS: bigger, bolder, shaking'},
  {k:'interrobang', l:'Mix of ? and ! at the end (?!, !!??): jolts and flashes'},
  {k:'manyBang',    l:'Three or more !!! at the end: shakes harder the more there are'},
  {k:'laugh',       l:'lol, lmao, haha, KEKW: wobbles like it is laughing'},
  {k:'hype',        l:'gg, pog, lets go: burst of sparkles'},
  {k:'o7',          l:'o7: salutes with a quick slide up'},
  {k:'f',           l:'F on its own: fades in slowly, greyed out'},
  {k:'bang',        l:'Ends in !: quick pop'},
  {k:'question',    l:'Ends in ?: tilts side to side'},
  {k:'quote',       l:'Text in "quotes": that part goes italic'},
  {k:'emojiOnly',   l:'Only emoji: shows them big'},
  {k:'long',        l:'Very long message: slower entry so it can be read'},
];

export const BADGE_MODES = [
  {v:'spark',l:'SPARK role icons'},{v:'twitch',l:'Real Twitch badges'},{v:'both',l:'Both'},{v:'none',l:'None'},
];
export const AVATAR_SHAPES = [{v:'circle',l:'Circle'},{v:'rounded',l:'Rounded'},{v:'square',l:'Square'}];
export const AVATAR_SPOTS = [{v:'name',l:'Beside the name'},{v:'side',l:'Left of the whole message'}];
export const DIRS = ['bottom','top','left','right'];
export const BACKGROUNDS = ['transparent','solid','gradient','panel','image'];
export const BACKGROUND_LABELS = { transparent:'Transparent', solid:'Solid Colour', gradient:'Gradient', panel:'Blurred Panel', image:'Image' };

export function defaultCfg(){
  return {
    layout:{ bg:'transparent', bgColor:'#120c24', bgColor2:'#2a1f4d', bgOpacity:1, panelBlur:true,
      direction:'up', align:'left', maxMessages:20, autoFade:true, fadeAfter:20,
      gap:8, width:460, padding:10, animIn:'slide', animInDir:'bottom', animDur:.45,
      showTimestamp:false, showBadgeIcons:true, showEmotes:true,
      boxWidth:'fit', boxMaxWidth:0, textAlign:'left', maxChars:0, capsShake:true, tilt:0, tiltAlt:true,
      fx:{ bang:true, question:true, interrobang:true, manyBang:true, emojiOnly:true, laugh:true,
        hype:true, f:true, o7:true, quote:true, long:true, flashColor:'#ffd23f' },
      badgeMode:'spark',
      emotes:{ seventv:true, bttv:true, ffz:true, big:true, bigSize:56, giantSize:112, gifs:true, gifSize:140 },
      reply:{ show:true, maxChars:40, color:'#ffffff', bg:'#000000', bgOpacity:.35 },
      firstChat:{ highlight:true, label:'First chat!', color:'#ffd23f' },
      pronouns:{ show:false, color:'#ffffff', bg:'#ffffff', bgOpacity:.15, upper:false },
      avatar:{ show:false, scale:190, shape:'circle', pos:'name' } },
    // Kept when a preset is picked: these decide which messages show, not how they look.
    filters:{ hideCommands:false, hideBot:false, hideNames:'', trustHours:0, trustSubs:true, trustFollowers:false },
    viewers:{},
    roles:{
      everyone:    { usernameColor:'#ffc83d', textColor:'#ffffff', bgColor:'#1e1838', bgOpacity:.85, borderColor:'#3a315e', borderWidth:0, shape:'rounded', glow:false, glowColor:'#ffc83d', glowSize:14, font:'Segoe UI', fontSize:15, fontWeight:600, italic:false, badge:false, badgeIcon:'' , nameFont:'', nameSize:0, nameWeight:800, nameItalic:false, nameTransform:'none', msgTransform:'none', radius:-1, tail:'bottom-left' },
      follower:    { usernameColor:'#8fb4ff', textColor:'#ffffff', bgColor:'#141c30', bgOpacity:.85, borderColor:'#8fb4ff', borderWidth:1, shape:'rounded', glow:false, glowColor:'#8fb4ff', glowSize:14, font:'Segoe UI', fontSize:15, fontWeight:600, italic:false, badge:true, badgeIcon:'🔔' , nameFont:'', nameSize:0, nameWeight:800, nameItalic:false, nameTransform:'none', msgTransform:'none', radius:-1, tail:'bottom-left' },
      subscriber:  { usernameColor:'#3ddc97', textColor:'#ffffff', bgColor:'#122a20', bgOpacity:.85, borderColor:'#3ddc97', borderWidth:1, shape:'rounded', glow:false, glowColor:'#3ddc97', glowSize:14, font:'Segoe UI', fontSize:15, fontWeight:700, italic:false, badge:true, badgeIcon:'⭐' , nameFont:'', nameSize:0, nameWeight:800, nameItalic:false, nameTransform:'none', msgTransform:'none', radius:-1, tail:'bottom-left' },
      vip:         { usernameColor:'#ff8fd6', textColor:'#ffffff', bgColor:'#2a1730', bgOpacity:.85, borderColor:'#ff8fd6', borderWidth:1, shape:'rounded', glow:false, glowColor:'#ff8fd6', glowSize:14, font:'Segoe UI', fontSize:15, fontWeight:700, italic:false, badge:true, badgeIcon:'💎' , nameFont:'', nameSize:0, nameWeight:800, nameItalic:false, nameTransform:'none', msgTransform:'none', radius:-1, tail:'bottom-left' },
      moderator:   { usernameColor:'#4cc3ff', textColor:'#ffffff', bgColor:'#0f2233', bgOpacity:.85, borderColor:'#4cc3ff', borderWidth:1, shape:'rounded', glow:false, glowColor:'#4cc3ff', glowSize:14, font:'Segoe UI', fontSize:15, fontWeight:700, italic:false, badge:true, badgeIcon:'🛡️' , nameFont:'', nameSize:0, nameWeight:800, nameItalic:false, nameTransform:'none', msgTransform:'none', radius:-1, tail:'bottom-left' },
      broadcaster: { usernameColor:'#ffc83d', textColor:'#ffffff', bgColor:'#2b1d00', bgOpacity:.9,  borderColor:'#ffc83d', borderWidth:2, shape:'rounded', glow:true,  glowColor:'#ffc83d', glowSize:18, font:'Segoe UI', fontSize:15, fontWeight:800, italic:false, badge:true, badgeIcon:'👑' , nameFont:'', nameSize:0, nameWeight:800, nameItalic:false, nameTransform:'none', msgTransform:'none', radius:-1, tail:'bottom-left' },
    },
    alerts:{
      follow:{ enabled:true, text:'{name} just followed!', icon:'💜', bgColor:'#2a1750', textColor:'#ffffff', glow:true, glowColor:'#9146ff', glowSize:18, font:'Segoe UI', fontSize:16, fontWeight:800, shape:'pill', duration:6, animIn:'pop', animInDir:'bottom' },
      sub:   { enabled:true, text:'{name} just subscribed!', icon:'🎉', bgColor:'#3a2200', textColor:'#ffffff', glow:true, glowColor:'#ffc83d', glowSize:18, font:'Segoe UI', fontSize:16, fontWeight:800, shape:'pill', duration:6, animIn:'bounce', animInDir:'bottom' },
    },
  };
}

// A fresh style for one viewer, copied from the Everyone style.
export function viewerStyleFrom(cfg){
  return JSON.parse(JSON.stringify((cfg.roles && cfg.roles.everyone) || defaultCfg().roles.everyone));
}

export function deepMerge(base, patch){
  if(Array.isArray(base) || typeof base !== 'object' || base===null) return patch===undefined?base:patch;
  const out = {...base};
  for(const k in (patch||{})){
    out[k] = deepMerge(base[k], patch[k]);
  }
  return out;
}

// ── Presets ─────────────────────────────────────────────────────────────────
// Each is a partial cfg deep-merged over defaultCfg(). Spans the full range
// from buttoned-up serious through plain/bland to full cutesy chaos.
export const PRESETS = {
  'Serious': {
    layout:{ bg:'solid', bgColor:'#0c1018', bgOpacity:.88, direction:'up', align:'left', animIn:'fade', showBadgeIcons:false, panelBlur:false },
    roles:{
      everyone:    { usernameColor:'#9fb0c8', textColor:'#e8edf4', bgColor:'#131a26', bgOpacity:.9, borderColor:'#2a3b52', borderWidth:0, shape:'square', glow:false, font:'Montserrat', fontWeight:600, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#b8c6d8', textColor:'#e8edf4', bgColor:'#131a26', bgOpacity:.9, borderColor:'#3a5a80', borderWidth:0, shape:'square', glow:false, font:'Montserrat', fontWeight:600, badge:false, badgeIcon:'' },
      subscriber:  { usernameColor:'#6fa8dc', textColor:'#e8edf4', bgColor:'#131a26', bgOpacity:.9, borderColor:'#3a5a80', borderWidth:1, shape:'square', glow:false, font:'Montserrat', fontWeight:700, badge:false, badgeIcon:'' },
      vip:         { usernameColor:'#8f9ec7', textColor:'#e8edf4', bgColor:'#161426', bgOpacity:.9, borderColor:'#4a4a80', borderWidth:1, shape:'square', glow:false, font:'Montserrat', fontWeight:700, badge:false, badgeIcon:'' },
      moderator:   { usernameColor:'#5fc4a0', textColor:'#e8edf4', bgColor:'#0f1f1a', bgOpacity:.9, borderColor:'#2f6b52', borderWidth:1, shape:'square', glow:false, font:'Montserrat', fontWeight:700, badge:false, badgeIcon:'' },
      broadcaster: { usernameColor:'#d4af37', textColor:'#f5f1e6', bgColor:'#1a1608', bgOpacity:.92, borderColor:'#d4af37', borderWidth:1, shape:'square', glow:false, font:'Montserrat', fontWeight:800, badge:false, badgeIcon:'' },
    },
    alerts:{
      follow:{ text:'New follower: {name}', icon:'', bgColor:'#131a26', textColor:'#e8edf4', glow:false, font:'Montserrat', fontWeight:700, shape:'square', animIn:'fade' },
      sub:   { text:'New subscriber: {name}', icon:'', bgColor:'#1a1608', textColor:'#f5f1e6', glow:false, font:'Montserrat', fontWeight:700, shape:'square', animIn:'fade' },
    },
  },
  'Bland': {
    layout:{ bg:'transparent', direction:'up', align:'left', animIn:'fade', showBadgeIcons:false, gap:4 },
    roles:{
      everyone:    { usernameColor:'#dddddd', textColor:'#ffffff', shape:'none', glow:false, font:'Segoe UI', fontWeight:400, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#eeeeee', textColor:'#ffffff', shape:'none', glow:false, font:'Segoe UI', fontWeight:400, badge:false, badgeIcon:'' },
      subscriber:  { usernameColor:'#ffffff', textColor:'#ffffff', shape:'none', glow:false, font:'Segoe UI', fontWeight:600, badge:false, badgeIcon:'' },
      vip:         { usernameColor:'#ffffff', textColor:'#ffffff', shape:'none', glow:false, font:'Segoe UI', fontWeight:600, badge:false, badgeIcon:'' },
      moderator:   { usernameColor:'#ffffff', textColor:'#ffffff', shape:'none', glow:false, font:'Segoe UI', fontWeight:600, badge:false, badgeIcon:'' },
      broadcaster: { usernameColor:'#ffffff', textColor:'#ffffff', shape:'none', glow:false, font:'Segoe UI', fontWeight:700, badge:false, badgeIcon:'' },
    },
    alerts:{
      follow:{ text:'{name} followed.', icon:'', bgColor:'transparent', textColor:'#ffffff', glow:false, font:'Segoe UI', fontWeight:600, shape:'none', animIn:'fade' },
      sub:   { text:'{name} subscribed.', icon:'', bgColor:'transparent', textColor:'#ffffff', glow:false, font:'Segoe UI', fontWeight:600, shape:'none', animIn:'fade' },
    },
  },
  'Neon Cyberpunk': {
    layout:{ bg:'panel', bgColor:'#05010f', bgOpacity:.5, panelBlur:true, direction:'up', align:'left', animIn:'slide', animInDir:'right', showBadgeIcons:true },
    roles:{
      everyone:    { usernameColor:'#00eaff', textColor:'#e8ffff', bgColor:'#0a0018', bgOpacity:.75, borderColor:'#00eaff', borderWidth:1, shape:'pill', glow:true, glowColor:'#00eaff', glowSize:10, font:'Rajdhani', fontWeight:600, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#5ce1ff', textColor:'#e8ffff', bgColor:'#040c18', bgOpacity:.76, borderColor:'#5ce1ff', borderWidth:1, shape:'pill', glow:true, glowColor:'#5ce1ff', glowSize:12, font:'Rajdhani', fontWeight:600, badge:true, badgeIcon:'▽' },
      subscriber:  { usernameColor:'#39ff14', textColor:'#eaffea', bgColor:'#04140a', bgOpacity:.78, borderColor:'#39ff14', borderWidth:1, shape:'pill', glow:true, glowColor:'#39ff14', glowSize:14, font:'Rajdhani', fontWeight:700, badge:true, badgeIcon:'◆' },
      vip:         { usernameColor:'#ff2bd6', textColor:'#ffe9fb', bgColor:'#180014', bgOpacity:.78, borderColor:'#ff2bd6', borderWidth:1, shape:'pill', glow:true, glowColor:'#ff2bd6', glowSize:14, font:'Rajdhani', fontWeight:700, badge:true, badgeIcon:'▲' },
      moderator:   { usernameColor:'#7d5cff', textColor:'#f0edff', bgColor:'#0e0620', bgOpacity:.78, borderColor:'#7d5cff', borderWidth:1, shape:'pill', glow:true, glowColor:'#7d5cff', glowSize:14, font:'Rajdhani', fontWeight:700, badge:true, badgeIcon:'■' },
      broadcaster: { usernameColor:'#fff700', textColor:'#fffde0', bgColor:'#1a1400', bgOpacity:.82, borderColor:'#fff700', borderWidth:2, shape:'pill', glow:true, glowColor:'#fff700', glowSize:20, font:'Orbitron', fontWeight:800, badge:true, badgeIcon:'★' },
    },
    alerts:{
      follow:{ text:'>> {name} connected <<', icon:'⚡', bgColor:'#0a0018', textColor:'#00eaff', glow:true, glowColor:'#00eaff', glowSize:20, font:'Orbitron', fontWeight:700, shape:'pill', animIn:'slide', animInDir:'right' },
      sub:   { text:'>> {name} upgraded <<', icon:'⚡', bgColor:'#180014', textColor:'#ff2bd6', glow:true, glowColor:'#ff2bd6', glowSize:20, font:'Orbitron', fontWeight:700, shape:'pill', animIn:'slide', animInDir:'right' },
    },
  },
  'Retro Arcade': {
    layout:{ bg:'solid', bgColor:'#1a0d2e', bgOpacity:.9, direction:'up', align:'left', animIn:'bounce', showBadgeIcons:true },
    roles:{
      everyone:    { usernameColor:'#ffffff', textColor:'#f0f0f0', bgColor:'#241442', bgOpacity:.92, borderColor:'#ffffff', borderWidth:2, shape:'square', glow:false, font:'Press Start 2P', fontSize:11, fontWeight:400, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#8fd6ff', textColor:'#f0f0f0', bgColor:'#0f1e32', bgOpacity:.92, borderColor:'#8fd6ff', borderWidth:2, shape:'square', glow:false, font:'Press Start 2P', fontSize:11, badge:true, badgeIcon:'▶' },
      subscriber:  { usernameColor:'#3ddc97', textColor:'#f0f0f0', bgColor:'#0f2a1c', bgOpacity:.92, borderColor:'#3ddc97', borderWidth:2, shape:'square', glow:false, font:'Press Start 2P', fontSize:11, badge:true, badgeIcon:'★' },
      vip:         { usernameColor:'#ff5d9e', textColor:'#f0f0f0', bgColor:'#2a0f22', bgOpacity:.92, borderColor:'#ff5d9e', borderWidth:2, shape:'square', glow:false, font:'Press Start 2P', fontSize:11, badge:true, badgeIcon:'♦' },
      moderator:   { usernameColor:'#4cc3ff', textColor:'#f0f0f0', bgColor:'#0f1e2a', bgOpacity:.92, borderColor:'#4cc3ff', borderWidth:2, shape:'square', glow:false, font:'Press Start 2P', fontSize:11, badge:true, badgeIcon:'▲' },
      broadcaster: { usernameColor:'#ffc83d', textColor:'#fff7e0', bgColor:'#2a1d00', bgOpacity:.95, borderColor:'#ffc83d', borderWidth:3, shape:'square', glow:true, glowColor:'#ffc83d', glowSize:10, font:'Press Start 2P', fontSize:11, badge:true, badgeIcon:'♛' },
    },
    alerts:{
      follow:{ text:'{name} JOINED THE GAME', icon:'🕹️', bgColor:'#241442', textColor:'#ffffff', glow:true, glowColor:'#ffffff', glowSize:8, font:'Press Start 2P', fontSize:12, shape:'square', animIn:'bounce' },
      sub:   { text:'{name} LEVELED UP', icon:'⭐', bgColor:'#2a1d00', textColor:'#ffc83d', glow:true, glowColor:'#ffc83d', glowSize:10, font:'Press Start 2P', fontSize:12, shape:'square', animIn:'bounce' },
    },
  },
  'Elegant Gold': {
    layout:{ bg:'gradient', bgColor:'#1a0e05', bgColor2:'#2e1608', bgOpacity:.55, panelBlur:true, direction:'up', align:'left', animIn:'fade' },
    roles:{
      everyone:    { usernameColor:'#d4af37', textColor:'#f5ead0', bgColor:'#170f06', bgOpacity:.8, borderColor:'#7a5a24', borderWidth:1, shape:'rounded', glow:false, font:'Playfair Display', fontWeight:600, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#c9b98a', textColor:'#f5ead0', bgColor:'#191206', bgOpacity:.82, borderColor:'#9a8552', borderWidth:1, shape:'rounded', glow:false, font:'Playfair Display', fontWeight:600, badge:true, badgeIcon:'❁' },
      subscriber:  { usernameColor:'#e8c766', textColor:'#f5ead0', bgColor:'#1c1408', bgOpacity:.82, borderColor:'#d4af37', borderWidth:1, shape:'rounded', glow:false, font:'Playfair Display', fontWeight:700, badge:true, badgeIcon:'✦' },
      vip:         { usernameColor:'#f0d98c', textColor:'#f5ead0', bgColor:'#1c1408', bgOpacity:.82, borderColor:'#e8c766', borderWidth:1, shape:'rounded', glow:false, font:'Playfair Display', fontWeight:700, badge:true, badgeIcon:'❖' },
      moderator:   { usernameColor:'#cfe0d4', textColor:'#f5ead0', bgColor:'#141c17', bgOpacity:.82, borderColor:'#7fae8f', borderWidth:1, shape:'rounded', glow:false, font:'Playfair Display', fontWeight:700, badge:true, badgeIcon:'⚜' },
      broadcaster: { usernameColor:'#ffe58a', textColor:'#fff7e0', bgColor:'#231604', bgOpacity:.9, borderColor:'#ffd76a', borderWidth:2, shape:'rounded', glow:true, glowColor:'#ffd76a', glowSize:16, font:'Playfair Display', fontWeight:800, badge:true, badgeIcon:'♛' },
    },
    alerts:{
      follow:{ text:'{name} has joined the court', icon:'✦', bgColor:'#1c1408', textColor:'#e8c766', glow:true, glowColor:'#d4af37', glowSize:16, font:'Playfair Display', fontWeight:700, shape:'rounded', animIn:'fade' },
      sub:   { text:'{name} has pledged their support', icon:'♛', bgColor:'#231604', textColor:'#ffe58a', glow:true, glowColor:'#ffd76a', glowSize:18, font:'Playfair Display', fontWeight:800, shape:'rounded', animIn:'fade' },
    },
  },
  'Spooky': {
    layout:{ bg:'panel', bgColor:'#050208', bgOpacity:.55, panelBlur:true, direction:'up', align:'left', animIn:'pop' },
    roles:{
      everyone:    { usernameColor:'#c9a4ff', textColor:'#e8e0f5', bgColor:'#0d0714', bgOpacity:.85, borderColor:'#5a3a8a', borderWidth:1, shape:'speech', glow:false, font:'Courier Prime', fontWeight:600, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#a4d4ff', textColor:'#e0f0ff', bgColor:'#04101c', bgOpacity:.85, borderColor:'#5a8aff', borderWidth:1, shape:'speech', glow:false, font:'Courier Prime', fontWeight:600, badge:true, badgeIcon:'👁️' },
      subscriber:  { usernameColor:'#ff8a2b', textColor:'#fff0e0', bgColor:'#170a02', bgOpacity:.88, borderColor:'#ff8a2b', borderWidth:1, shape:'speech', glow:true, glowColor:'#ff8a2b', glowSize:12, font:'Courier Prime', fontWeight:700, badge:true, badgeIcon:'🎃' },
      vip:         { usernameColor:'#39ff88', textColor:'#e5ffe9', bgColor:'#031707', bgOpacity:.88, borderColor:'#39ff88', borderWidth:1, shape:'speech', glow:true, glowColor:'#39ff88', glowSize:12, font:'Courier Prime', fontWeight:700, badge:true, badgeIcon:'🕷️' },
      moderator:   { usernameColor:'#9d7bff', textColor:'#eee5ff', bgColor:'#0d0518', bgOpacity:.88, borderColor:'#9d7bff', borderWidth:1, shape:'speech', glow:true, glowColor:'#9d7bff', glowSize:12, font:'Courier Prime', fontWeight:700, badge:true, badgeIcon:'🦇' },
      broadcaster: { usernameColor:'#ff3b3b', textColor:'#ffe0e0', bgColor:'#170202', bgOpacity:.92, borderColor:'#ff3b3b', borderWidth:2, shape:'speech', glow:true, glowColor:'#ff3b3b', glowSize:18, font:'Creepster', fontSize:18, fontWeight:400, badge:true, badgeIcon:'👻' },
    },
    alerts:{
      follow:{ text:'{name} entered the crypt', icon:'🦇', bgColor:'#0d0714', textColor:'#c9a4ff', glow:true, glowColor:'#9d7bff', glowSize:18, font:'Creepster', fontSize:18, shape:'speech', animIn:'pop' },
      sub:   { text:'{name} joined the coven', icon:'🎃', bgColor:'#170202', textColor:'#ff8a2b', glow:true, glowColor:'#ff3b3b', glowSize:20, font:'Creepster', fontSize:18, shape:'speech', animIn:'pop' },
    },
  },
  'Cutesy': {
    layout:{ bg:'panel', bgColor:'#ffd6ec', bgOpacity:.35, panelBlur:true, direction:'up', align:'left', animIn:'kawaii', gap:10 },
    roles:{
      everyone:    { usernameColor:'#ff6fb0', textColor:'#5a3350', bgColor:'#fff0f7', bgOpacity:.92, borderColor:'#ffb3d9', borderWidth:2, shape:'pill', glow:true, glowColor:'#ffb3d9', glowSize:10, font:'Fredoka', fontWeight:600, badge:true, badgeIcon:'🌸' },
      follower:    { usernameColor:'#ff8fc4', textColor:'#5a3350', bgColor:'#fff5fa', bgOpacity:.93, borderColor:'#ffc2e3', borderWidth:2, shape:'pill', glow:true, glowColor:'#ffc2e3', glowSize:12, font:'Fredoka', fontWeight:600, badge:true, badgeIcon:'💫' },
      subscriber:  { usernameColor:'#ff4fa3', textColor:'#5a2b4a', bgColor:'#ffe3f2', bgOpacity:.94, borderColor:'#ff8fd6', borderWidth:2, shape:'pill', glow:true, glowColor:'#ff8fd6', glowSize:14, font:'Fredoka', fontWeight:700, badge:true, badgeIcon:'🍬' },
      vip:         { usernameColor:'#b56fff', textColor:'#4a2b5a', bgColor:'#f2e6ff', bgOpacity:.94, borderColor:'#c99bff', borderWidth:2, shape:'pill', glow:true, glowColor:'#c99bff', glowSize:14, font:'Fredoka', fontWeight:700, badge:true, badgeIcon:'🦄' },
      moderator:   { usernameColor:'#4fc3d9', textColor:'#204a52', bgColor:'#e0f7fa', bgOpacity:.94, borderColor:'#8fe0ee', borderWidth:2, shape:'pill', glow:true, glowColor:'#8fe0ee', glowSize:14, font:'Fredoka', fontWeight:700, badge:true, badgeIcon:'🌟' },
      broadcaster: { usernameColor:'#ff9d4f', textColor:'#5a3410', bgColor:'#fff2e0', bgOpacity:.96, borderColor:'#ffc370', borderWidth:3, shape:'pill', glow:true, glowColor:'#ffc370', glowSize:18, font:'Fredoka', fontWeight:800, badge:true, badgeIcon:'👑' },
    },
    alerts:{
      follow:{ text:'{name} joined the fan club!! ✨', icon:'💖', bgColor:'#ffe3f2', textColor:'#ff4fa3', glow:true, glowColor:'#ffb3d9', glowSize:20, font:'Fredoka', fontWeight:700, shape:'pill', animIn:'kawaii' },
      sub:   { text:'{name} became a bestie!! 🎀', icon:'🎉', bgColor:'#fff2e0', textColor:'#ff9d4f', glow:true, glowColor:'#ffc370', glowSize:22, font:'Fredoka', fontWeight:800, shape:'pill', animIn:'kawaii' },
    },
  },

  'Comic Speech Bubbles': {
    layout:{ bg:'transparent', direction:'up', align:'left', animIn:'pop', animInDir:'left', gap:16, showBadgeIcons:false },
    roles:{
      everyone:    { usernameColor:'#e63946', textColor:'#111111', bgColor:'#ffffff', bgOpacity:1, borderColor:'#111111', borderWidth:3, shape:'speech', tail:'bottom-left', radius:18, glow:false, font:'Comic Neue', fontSize:16, fontWeight:700, nameFont:'Bangers', nameSize:20, nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#1d70d6', textColor:'#111111', bgColor:'#ffffff', bgOpacity:1, borderColor:'#111111', borderWidth:3, shape:'speech', tail:'bottom-left', radius:18, glow:false, font:'Comic Neue', fontSize:16, fontWeight:700, nameFont:'Bangers', nameSize:20, nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      subscriber:  { usernameColor:'#2a9d3f', textColor:'#111111', bgColor:'#fff7c2', bgOpacity:1, borderColor:'#111111', borderWidth:3, shape:'speech', tail:'bottom-left', radius:18, glow:false, font:'Comic Neue', fontSize:16, fontWeight:700, nameFont:'Bangers', nameSize:20, nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      vip:         { usernameColor:'#c2188b', textColor:'#111111', bgColor:'#ffe0f2', bgOpacity:1, borderColor:'#111111', borderWidth:3, shape:'speech', tail:'bottom-left', radius:18, glow:false, font:'Comic Neue', fontSize:16, fontWeight:700, nameFont:'Bangers', nameSize:20, nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      moderator:   { usernameColor:'#0b7a8a', textColor:'#111111', bgColor:'#dff6ff', bgOpacity:1, borderColor:'#111111', borderWidth:3, shape:'speech', tail:'bottom-left', radius:18, glow:false, font:'Comic Neue', fontSize:16, fontWeight:700, nameFont:'Bangers', nameSize:20, nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      broadcaster: { usernameColor:'#e63946', textColor:'#111111', bgColor:'#ffd23f', bgOpacity:1, borderColor:'#111111', borderWidth:4, shape:'speech', tail:'bottom-right', radius:18, glow:false, font:'Comic Neue', fontSize:16, fontWeight:700, nameFont:'Bangers', nameSize:22, nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
    },
    alerts:{
      follow:{ text:'POW! {name} just followed!', icon:'💥', bgColor:'#ffd23f', textColor:'#111111', glow:false, font:'Bangers', fontSize:20, fontWeight:400, shape:'speech', animIn:'pop' },
      sub:   { text:'KAPOW! {name} subscribed!', icon:'⚡', bgColor:'#e63946', textColor:'#ffffff', glow:false, font:'Bangers', fontSize:20, fontWeight:400, shape:'speech', animIn:'pop' },
    },
  },
  'RPG Dialogue Box': {
    layout:{ bg:'transparent', direction:'up', align:'left', animIn:'fade', animDur:.8, boxWidth:'full', gap:10, showBadgeIcons:true },
    roles:{
      everyone:    { usernameColor:'#ffd75e', textColor:'#ffffff', bgColor:'#0b1a5c', bgOpacity:.95, borderColor:'#e8e8f0', borderWidth:3, shape:'square', radius:6, glow:false, font:'VT323', fontSize:22, fontWeight:400, nameFont:'Press Start 2P', nameSize:11, nameWeight:400, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#9fd8ff', textColor:'#ffffff', bgColor:'#0b1a5c', bgOpacity:.95, borderColor:'#e8e8f0', borderWidth:3, shape:'square', radius:6, glow:false, font:'VT323', fontSize:22, fontWeight:400, nameFont:'Press Start 2P', nameSize:11, nameWeight:400, badge:true, badgeIcon:'▸' },
      subscriber:  { usernameColor:'#7dff9a', textColor:'#ffffff', bgColor:'#0b1a5c', bgOpacity:.95, borderColor:'#e8e8f0', borderWidth:3, shape:'square', radius:6, glow:false, font:'VT323', fontSize:22, fontWeight:400, nameFont:'Press Start 2P', nameSize:11, nameWeight:400, badge:true, badgeIcon:'✦' },
      vip:         { usernameColor:'#ff9be8', textColor:'#ffffff', bgColor:'#0b1a5c', bgOpacity:.95, borderColor:'#e8e8f0', borderWidth:3, shape:'square', radius:6, glow:false, font:'VT323', fontSize:22, fontWeight:400, nameFont:'Press Start 2P', nameSize:11, nameWeight:400, badge:true, badgeIcon:'♦' },
      moderator:   { usernameColor:'#7fe3ff', textColor:'#ffffff', bgColor:'#0b1a5c', bgOpacity:.95, borderColor:'#e8e8f0', borderWidth:3, shape:'square', radius:6, glow:false, font:'VT323', fontSize:22, fontWeight:400, nameFont:'Press Start 2P', nameSize:11, nameWeight:400, badge:true, badgeIcon:'⚔' },
      broadcaster: { usernameColor:'#ffd75e', textColor:'#fff7d6', bgColor:'#2a1458', bgOpacity:.96, borderColor:'#ffd75e', borderWidth:3, shape:'square', radius:6, glow:false, font:'VT323', fontSize:22, fontWeight:400, nameFont:'Press Start 2P', nameSize:11, nameWeight:400, badge:true, badgeIcon:'♛' },
    },
    alerts:{
      follow:{ text:'{name} joined the party!', icon:'⚔', bgColor:'#0b1a5c', textColor:'#ffd75e', glow:false, font:'Press Start 2P', fontSize:12, fontWeight:400, shape:'square', animIn:'fade' },
      sub:   { text:'{name} reached a new level!', icon:'★', bgColor:'#2a1458', textColor:'#ffd75e', glow:false, font:'Press Start 2P', fontSize:12, fontWeight:400, shape:'square', animIn:'fade' },
    },
  },
  'Hacker Terminal': {
    layout:{ bg:'solid', bgColor:'#030803', bgOpacity:.88, direction:'up', align:'left', animIn:'fade', animDur:.2, gap:2, showBadgeIcons:true, badgeMode:'spark' },
    roles:{
      everyone:    { usernameColor:'#39ff6a', textColor:'#b6ffc6', shape:'none', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, nameWeight:400, badge:true, badgeIcon:'>' },
      follower:    { usernameColor:'#5cffd2', textColor:'#b6ffc6', shape:'none', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, nameWeight:400, badge:true, badgeIcon:'>' },
      subscriber:  { usernameColor:'#c8ff3d', textColor:'#b6ffc6', shape:'none', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, nameWeight:400, badge:true, badgeIcon:'$' },
      vip:         { usernameColor:'#ffe45c', textColor:'#b6ffc6', shape:'none', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, nameWeight:400, badge:true, badgeIcon:'$' },
      moderator:   { usernameColor:'#5cc8ff', textColor:'#b6ffc6', shape:'none', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, nameWeight:400, badge:true, badgeIcon:'#' },
      broadcaster: { usernameColor:'#ff5c5c', textColor:'#d6ffe0', shape:'none', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, nameWeight:700, badge:true, badgeIcon:'root#' },
    },
    alerts:{
      follow:{ text:'[+] new connection: {name}', icon:'', bgColor:'#030803', textColor:'#39ff6a', glow:false, font:'Share Tech Mono', fontSize:16, fontWeight:400, shape:'square', animIn:'fade' },
      sub:   { text:'[+] access granted: {name}', icon:'', bgColor:'#030803', textColor:'#c8ff3d', glow:true, glowColor:'#39ff6a', glowSize:10, font:'Share Tech Mono', fontSize:16, fontWeight:400, shape:'square', animIn:'fade' },
    },
  },
  'Synthwave': {
    layout:{ bg:'transparent', direction:'left', align:'left', animIn:'slide', animInDir:'right', gap:14, boxMaxWidth:380, showBadgeIcons:false },
    roles:{
      everyone:    { usernameColor:'#ff71ce', textColor:'#fdf3ff', bgColor:'#1a0b2e', bgOpacity:.85, borderColor:'#ff71ce', borderWidth:2, shape:'pill', glow:true, glowColor:'#ff71ce', glowSize:14, font:'Exo 2', fontSize:16, fontWeight:600, nameFont:'Audiowide', nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#01cdfe', textColor:'#fdf3ff', bgColor:'#0b1430', bgOpacity:.85, borderColor:'#01cdfe', borderWidth:2, shape:'pill', glow:true, glowColor:'#01cdfe', glowSize:14, font:'Exo 2', fontSize:16, fontWeight:600, nameFont:'Audiowide', nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      subscriber:  { usernameColor:'#05ffa1', textColor:'#fdf3ff', bgColor:'#0b2420', bgOpacity:.85, borderColor:'#05ffa1', borderWidth:2, shape:'pill', glow:true, glowColor:'#05ffa1', glowSize:16, font:'Exo 2', fontSize:16, fontWeight:600, nameFont:'Audiowide', nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      vip:         { usernameColor:'#b967ff', textColor:'#fdf3ff', bgColor:'#1d0b30', bgOpacity:.85, borderColor:'#b967ff', borderWidth:2, shape:'pill', glow:true, glowColor:'#b967ff', glowSize:16, font:'Exo 2', fontSize:16, fontWeight:600, nameFont:'Audiowide', nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      moderator:   { usernameColor:'#fffb96', textColor:'#fdf3ff', bgColor:'#26200b', bgOpacity:.85, borderColor:'#fffb96', borderWidth:2, shape:'pill', glow:true, glowColor:'#fffb96', glowSize:16, font:'Exo 2', fontSize:16, fontWeight:600, nameFont:'Audiowide', nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      broadcaster: { usernameColor:'#ffffff', textColor:'#ffffff', bgColor:'#3a0b3e', bgOpacity:.9, borderColor:'#ff71ce', borderWidth:3, shape:'pill', glow:true, glowColor:'#01cdfe', glowSize:22, font:'Exo 2', fontSize:16, fontWeight:700, nameFont:'Audiowide', nameWeight:400, nameTransform:'uppercase', badge:false, badgeIcon:'' },
    },
    alerts:{
      follow:{ text:'{name} followed', icon:'🌴', bgColor:'#1a0b2e', textColor:'#01cdfe', glow:true, glowColor:'#01cdfe', glowSize:20, font:'Audiowide', fontSize:16, fontWeight:400, shape:'pill', animIn:'slide', animInDir:'right' },
      sub:   { text:'{name} subscribed', icon:'🌅', bgColor:'#3a0b3e', textColor:'#ff71ce', glow:true, glowColor:'#ff71ce', glowSize:22, font:'Audiowide', fontSize:16, fontWeight:400, shape:'pill', animIn:'slide', animInDir:'right' },
    },
  },
  'Cozy Café': {
    layout:{ bg:'transparent', direction:'up', align:'left', animIn:'fade', animDur:.7, gap:10, showBadgeIcons:true },
    roles:{
      everyone:    { usernameColor:'#e8b27a', textColor:'#f6ead7', bgColor:'#3b2a20', bgOpacity:.9, borderColor:'#5a4232', borderWidth:1, shape:'rounded', radius:16, glow:false, font:'Quicksand', fontSize:16, fontWeight:600, nameFont:'Nunito', nameWeight:800, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#f2c48d', textColor:'#f6ead7', bgColor:'#3b2a20', bgOpacity:.9, borderColor:'#6b4e3a', borderWidth:1, shape:'rounded', radius:16, glow:false, font:'Quicksand', fontSize:16, fontWeight:600, nameFont:'Nunito', nameWeight:800, badge:true, badgeIcon:'🍪' },
      subscriber:  { usernameColor:'#9fd3a8', textColor:'#f6ead7', bgColor:'#2f3424', bgOpacity:.9, borderColor:'#5d6b45', borderWidth:1, shape:'rounded', radius:16, glow:false, font:'Quicksand', fontSize:16, fontWeight:600, nameFont:'Nunito', nameWeight:800, badge:true, badgeIcon:'☕' },
      vip:         { usernameColor:'#f0a7b4', textColor:'#f6ead7', bgColor:'#3e2a2c', bgOpacity:.9, borderColor:'#6e4a4f', borderWidth:1, shape:'rounded', radius:16, glow:false, font:'Quicksand', fontSize:16, fontWeight:600, nameFont:'Nunito', nameWeight:800, badge:true, badgeIcon:'🥐' },
      moderator:   { usernameColor:'#a9c8e8', textColor:'#f6ead7', bgColor:'#2a3038', bgOpacity:.9, borderColor:'#4a5866', borderWidth:1, shape:'rounded', radius:16, glow:false, font:'Quicksand', fontSize:16, fontWeight:600, nameFont:'Nunito', nameWeight:800, badge:true, badgeIcon:'🫖' },
      broadcaster: { usernameColor:'#ffd59e', textColor:'#fff4e2', bgColor:'#4a3020', bgOpacity:.94, borderColor:'#e8b27a', borderWidth:2, shape:'rounded', radius:16, glow:false, font:'Quicksand', fontSize:16, fontWeight:700, nameFont:'Nunito', nameWeight:900, badge:true, badgeIcon:'🧁' },
    },
    alerts:{
      follow:{ text:'{name} pulled up a chair', icon:'☕', bgColor:'#3b2a20', textColor:'#f6ead7', glow:false, font:'Nunito', fontSize:16, fontWeight:800, shape:'rounded', animIn:'fade' },
      sub:   { text:'{name} is a regular now!', icon:'🧁', bgColor:'#4a3020', textColor:'#ffd59e', glow:true, glowColor:'#e8b27a', glowSize:14, font:'Nunito', fontSize:16, fontWeight:800, shape:'rounded', animIn:'fade' },
    },
  },
  'Frosted Glass': {
    layout:{ bg:'transparent', direction:'up', align:'left', animIn:'slide', animInDir:'bottom', gap:8, showBadgeIcons:true, badgeMode:'twitch' },
    roles:{
      everyone:    { usernameColor:'auto', textColor:'#ffffff', bgColor:'#ffffff', bgOpacity:.14, borderColor:'#ffffff', borderWidth:1, shape:'rounded', radius:14, glow:false, font:'Inter', fontSize:15, fontWeight:500, nameWeight:700, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'auto', textColor:'#ffffff', bgColor:'#ffffff', bgOpacity:.16, borderColor:'#ffffff', borderWidth:1, shape:'rounded', radius:14, glow:false, font:'Inter', fontSize:15, fontWeight:500, nameWeight:700, badge:false, badgeIcon:'' },
      subscriber:  { usernameColor:'auto', textColor:'#ffffff', bgColor:'#bfe9ff', bgOpacity:.18, borderColor:'#bfe9ff', borderWidth:1, shape:'rounded', radius:14, glow:false, font:'Inter', fontSize:15, fontWeight:500, nameWeight:700, badge:false, badgeIcon:'' },
      vip:         { usernameColor:'auto', textColor:'#ffffff', bgColor:'#ffd1f0', bgOpacity:.18, borderColor:'#ffd1f0', borderWidth:1, shape:'rounded', radius:14, glow:false, font:'Inter', fontSize:15, fontWeight:500, nameWeight:700, badge:false, badgeIcon:'' },
      moderator:   { usernameColor:'auto', textColor:'#ffffff', bgColor:'#c9ffd9', bgOpacity:.18, borderColor:'#c9ffd9', borderWidth:1, shape:'rounded', radius:14, glow:false, font:'Inter', fontSize:15, fontWeight:500, nameWeight:700, badge:false, badgeIcon:'' },
      broadcaster: { usernameColor:'auto', textColor:'#ffffff', bgColor:'#fff1c2', bgOpacity:.22, borderColor:'#fff1c2', borderWidth:2, shape:'rounded', radius:14, glow:true, glowColor:'#fff1c2', glowSize:10, font:'Inter', fontSize:15, fontWeight:600, nameWeight:800, badge:false, badgeIcon:'' },
    },
    alerts:{
      follow:{ text:'{name} followed', icon:'✨', bgColor:'#2b2f3a', textColor:'#ffffff', glow:true, glowColor:'#ffffff', glowSize:12, font:'Inter', fontSize:15, fontWeight:700, shape:'rounded', animIn:'slide', animInDir:'bottom' },
      sub:   { text:'{name} subscribed', icon:'💎', bgColor:'#2b2f3a', textColor:'#bfe9ff', glow:true, glowColor:'#bfe9ff', glowSize:14, font:'Inter', fontSize:15, fontWeight:700, shape:'rounded', animIn:'slide', animInDir:'bottom' },
    },
  },
  'Sticky Notes': {
    layout:{ bg:'transparent', direction:'up', align:'left', animIn:'pop', animInDir:'left', gap:14, tilt:2, tiltAlt:true, boxMaxWidth:340, showBadgeIcons:false },
    roles:{
      everyone:    { usernameColor:'#5a4a00', textColor:'#2b2410', bgColor:'#fff27a', bgOpacity:1, borderWidth:0, shape:'square', radius:2, glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:22, fontWeight:600, nameFont:'Patrick Hand', nameSize:17, nameWeight:400, badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#00476b', textColor:'#10232b', bgColor:'#9fe3ff', bgOpacity:1, borderWidth:0, shape:'square', radius:2, glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:22, fontWeight:600, nameFont:'Patrick Hand', nameSize:17, nameWeight:400, badge:false, badgeIcon:'' },
      subscriber:  { usernameColor:'#1f5a1a', textColor:'#14250f', bgColor:'#b8f5a0', bgOpacity:1, borderWidth:0, shape:'square', radius:2, glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:22, fontWeight:600, nameFont:'Patrick Hand', nameSize:17, nameWeight:400, badge:false, badgeIcon:'' },
      vip:         { usernameColor:'#7a1550', textColor:'#2b1020', bgColor:'#ffb3dc', bgOpacity:1, borderWidth:0, shape:'square', radius:2, glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:22, fontWeight:600, nameFont:'Patrick Hand', nameSize:17, nameWeight:400, badge:false, badgeIcon:'' },
      moderator:   { usernameColor:'#4a2a7a', textColor:'#1c1030', bgColor:'#d7c2ff', bgOpacity:1, borderWidth:0, shape:'square', radius:2, glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:22, fontWeight:600, nameFont:'Patrick Hand', nameSize:17, nameWeight:400, badge:false, badgeIcon:'' },
      broadcaster: { usernameColor:'#8a3a00', textColor:'#2b1600', bgColor:'#ffc27a', bgOpacity:1, borderWidth:0, shape:'square', radius:2, glow:true, glowColor:'#00000066', glowSize:10, font:'Caveat', fontSize:22, fontWeight:700, nameFont:'Patrick Hand', nameSize:17, nameWeight:400, badge:false, badgeIcon:'' },
    },
    alerts:{
      follow:{ text:'{name} followed!', icon:'📌', bgColor:'#fff27a', textColor:'#2b2410', glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:24, fontWeight:700, shape:'square', animIn:'pop' },
      sub:   { text:'{name} subscribed!', icon:'📌', bgColor:'#ffb3dc', textColor:'#2b1020', glow:true, glowColor:'#00000055', glowSize:8, font:'Caveat', fontSize:24, fontWeight:700, shape:'square', animIn:'pop' },
    },
  },
  'Sports Ticker': {
    layout:{ bg:'solid', bgColor:'#0a0f1e', bgOpacity:.92, direction:'left', align:'left', animIn:'slide', animInDir:'right', animDur:.35, gap:4, padding:6, boxMaxWidth:420, showBadgeIcons:true },
    roles:{
      everyone:    { usernameColor:'#ffffff', textColor:'#e6ecff', bgColor:'#1b2440', bgOpacity:1, borderColor:'#3d4f86', borderWidth:0, shape:'square', radius:0, glow:false, font:'Roboto Condensed', fontSize:17, fontWeight:500, nameFont:'Oswald', nameWeight:700, nameTransform:'uppercase', badge:false, badgeIcon:'' },
      follower:    { usernameColor:'#9fd8ff', textColor:'#e6ecff', bgColor:'#16305a', bgOpacity:1, borderWidth:0, shape:'square', radius:0, glow:false, font:'Roboto Condensed', fontSize:17, fontWeight:500, nameFont:'Oswald', nameWeight:700, nameTransform:'uppercase', badge:true, badgeIcon:'▌' },
      subscriber:  { usernameColor:'#7dffb0', textColor:'#e6ecff', bgColor:'#0f3d2a', bgOpacity:1, borderWidth:0, shape:'square', radius:0, glow:false, font:'Roboto Condensed', fontSize:17, fontWeight:500, nameFont:'Oswald', nameWeight:700, nameTransform:'uppercase', badge:true, badgeIcon:'▌' },
      vip:         { usernameColor:'#ff9be8', textColor:'#e6ecff', bgColor:'#4a1540', bgOpacity:1, borderWidth:0, shape:'square', radius:0, glow:false, font:'Roboto Condensed', fontSize:17, fontWeight:500, nameFont:'Oswald', nameWeight:700, nameTransform:'uppercase', badge:true, badgeIcon:'▌' },
      moderator:   { usernameColor:'#7fe3ff', textColor:'#e6ecff', bgColor:'#0d3550', bgOpacity:1, borderWidth:0, shape:'square', radius:0, glow:false, font:'Roboto Condensed', fontSize:17, fontWeight:500, nameFont:'Oswald', nameWeight:700, nameTransform:'uppercase', badge:true, badgeIcon:'▌' },
      broadcaster: { usernameColor:'#ffd23f', textColor:'#ffffff', bgColor:'#b3121f', bgOpacity:1, borderWidth:0, shape:'square', radius:0, glow:false, font:'Roboto Condensed', fontSize:17, fontWeight:600, nameFont:'Oswald', nameWeight:700, nameTransform:'uppercase', badge:true, badgeIcon:'LIVE' },
    },
    alerts:{
      follow:{ text:'NEW FOLLOWER  {name}', icon:'', bgColor:'#ffd23f', textColor:'#0a0f1e', glow:false, font:'Oswald', fontSize:17, fontWeight:700, shape:'square', animIn:'slide', animInDir:'right' },
      sub:   { text:'NEW SUBSCRIBER  {name}', icon:'', bgColor:'#b3121f', textColor:'#ffffff', glow:false, font:'Oswald', fontSize:17, fontWeight:700, shape:'square', animIn:'slide', animInDir:'right' },
    },
  },
};

export function applyPreset(name){
  const patch = PRESETS[name];
  if(!patch) return defaultCfg();
  return deepMerge(defaultCfg(), patch);
}
