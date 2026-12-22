/* Shared chat message logic for the Chat overlay and the D.I.Y chat widget.
 *
 * Plain script (no modules) so both pages can load it: the Chat overlay with a
 * <script src> before its module, and the D.I.Y page before diy-runtime.js.
 * Everything is exposed on window.SparkChatFx.
 *
 * Covers: splitting a message into text and emotes (Twitch ranges, then 7TV /
 * BTTV / FFZ by name), single-emote and gigantified sizes, stacked zero-width
 * emotes, shortening, the @name at the start of a reply, and picking the
 * message effects (ALL CAPS, ?!, lol, gg, o7, ...), which can play together.
 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeUrl(u) {
    return /^(https?:\/\/|data:image\/)/i.test(String(u || '')) ? String(u).replace(/"/g, '%22') : '';
  }

  // Twitch's "gifs" tag: entries of "start-end|gifId|url", comma-separated.
  // The URL is used exactly as Twitch sends it.
  function parseGifs(tag) {
    var out = [];
    var re = /(\d+)-(\d+)\|([^|]*)\|(https?:\/\/[^\s]+?)(?=,\d+-\d+\||$)/g, m;
    while ((m = re.exec(String(tag || '')))) {
      var s = parseInt(m[1], 10), e = parseInt(m[2], 10);
      if (!isNaN(s) && !isNaN(e) && e >= s) out.push({ s: s, e: e, url: m[4] });
    }
    return out;
  }

  // Twitch's per-message emote ranges, which work for emotes from any channel,
  // plus GIF ranges when gifsTag is given.
  // "skip" drops that many leading characters; "max" keeps only that many after it.
  function twitchPieces(msg, emotesTag, skip, max, gifsTag) {
    var all = Array.from(String(msg == null ? '' : msg));
    var ranges = [];
    String(emotesTag || '').split('/').forEach(function (part) {
      var i = part.indexOf(':'); if (i < 0) return;
      var id = part.slice(0, i);
      part.slice(i + 1).split(',').forEach(function (r) {
        var d = r.split('-'), s = parseInt(d[0], 10), e = parseInt(d[1], 10);
        if (!isNaN(s) && !isNaN(e) && e >= s) ranges.push({ id: id, s: s, e: e });
      });
    });
    parseGifs(gifsTag).forEach(function (g) { ranges.push({ gif: g.url, s: g.s, e: g.e }); });
    ranges.sort(function (a, b) { return a.s - b.s; });
    var end = max > 0 ? Math.min(all.length, skip + max) : all.length;
    var pieces = [], pos = skip;
    ranges.forEach(function (r) {
      if (r.s < pos || r.e >= end) return;
      if (r.s > pos) pieces.push({ t: 'text', s: all.slice(pos, r.s).join('') });
      if (r.gif) pieces.push({ t: 'gif', url: r.gif, name: all.slice(r.s, r.e + 1).join('') });
      else pieces.push({ t: 'twitch', id: r.id, name: all.slice(r.s, r.e + 1).join('') });
      pos = r.e + 1;
    });
    if (pos < end) pieces.push({ t: 'text', s: all.slice(pos, end).join('') });
    return { pieces: pieces, cut: end < all.length };
  }

  // 7TV / BTTV / FFZ (and Twitch emotes by name when Twitch sent no ranges),
  // looked up word by word inside the text pieces. "allow(e)" decides whether
  // an outside emote may be used.
  function namedPieces(pieces, third, helix, allow) {
    var out = [];
    pieces.forEach(function (p) {
      if (p.t !== 'text') { out.push(p); return; }
      p.s.split(/(\s+)/).forEach(function (tok) {
        if (!tok) return;
        var th = third && Object.prototype.hasOwnProperty.call(third, tok) ? third[tok] : null;
        if (th && allow && !allow(th)) th = null;
        var hx = helix && Object.prototype.hasOwnProperty.call(helix, tok) ? helix[tok] : null;
        if (th) out.push({ t: 'third', name: tok, u: th.u, b: th.b, z: !!th.z });
        else if (hx) out.push({ t: 'helix', name: tok, u: hx });
        else {
          var last = out[out.length - 1];
          if (last && last.t === 'text') last.s += tok; else out.push({ t: 'text', s: tok });
        }
      });
    });
    return out;
  }

  function isEmote(p) { return p.t === 'twitch' || p.t === 'third' || p.t === 'helix'; }

  // opts: { skip, max, third, helix, allow, big, gigantified, gifs,
  //         cls: { emote, big, giant, stack, gif } }
  // gifs is Twitch's "gifs" tag; leave it out to show the GIF's description as text.
  // Returns { html, bigOnly, text, plain, cut }. "text" is the message without
  // emotes or GIFs; "plain" keeps emote names but leaves GIFs out.
  function buildText(msg, emotesTag, opts) {
    var o = opts || {};
    var cls = o.cls || {};
    var tw = twitchPieces(msg, emotesTag, o.skip || 0, o.max || 0, o.gifs);
    var hasRanges = tw.pieces.some(function (p) { return p.t === 'twitch'; });
    var pieces = namedPieces(tw.pieces, o.third, hasRanges ? null : o.helix, o.allow);

    var real = pieces.filter(function (p) { return !(p.t === 'text' && !p.s.trim()); });
    var bigOnly = !!o.big && real.length === 1 && isEmote(real[0]) && !tw.cut;
    var giantIdx = -1;
    if (o.gigantified) {
      for (var g = pieces.length - 1; g >= 0; g--) { if (isEmote(pieces[g])) { giantIdx = g; break; } }
    }
    function sizeOf(i) { return i === giantIdx ? 'giant' : bigOnly ? 'big' : ''; }
    function img(p, size) {
      var src;
      if (p.t === 'twitch') {
        src = 'https://static-cdn.jtvnw.net/emoticons/v2/' + encodeURIComponent(p.id) + '/default/dark/' + (size ? '3.0' : '2.0');
      } else {
        src = safeUrl(size ? (p.b || p.u) : p.u);
      }
      if (!src) return esc(p.name);
      var c = cls.emote || 'emote';
      if (size) c += ' ' + (size === 'giant' ? (cls.giant || 'giant') : (cls.big || 'big'));
      return '<img class="' + c + '" src="' + src + '" alt="' + esc(p.name) + '">';
    }

    var html = '', text = '', plain = '';
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      if (p.t === 'text') { html += esc(p.s); text += p.s; plain += p.s; continue; }
      if (p.t === 'gif') {
        html += '<img class="' + (cls.gif || 'chat-gif') + '" src="' + esc(p.url) + '" alt="' + esc(p.name) + '">';
        continue;
      }
      plain += p.name;
      // A zero-width emote sits on top of the emote just before it (one space between is fine).
      if (p.t === 'third' && p.z) {
        var j = i - 1;
        if (j >= 0 && pieces[j].t === 'text' && !pieces[j].s.trim()) j--;
        if (j >= 0 && isEmote(pieces[j])) {
          var prev = img(pieces[j], sizeOf(j));
          var at = html.lastIndexOf(prev);
          if (at >= 0) {
            html = html.slice(0, at) + '<span class="' + (cls.stack || 'emote-stack') + '">' + prev + img(p, sizeOf(i)) + '</span>'
                 + html.slice(at + prev.length).replace(/^\s+/, '');
            continue;
          }
        }
      }
      html += img(p, sizeOf(i));
    }
    if (tw.cut) html += '…';
    return { html: html, bigOnly: bigOnly, text: text, plain: plain, cut: tw.cut };
  }

  // Twitch starts a reply with "@name ". The reply bar already says who it is
  // for, so that part is skipped. Returns how many characters to skip.
  function replySkip(ev) {
    if (!ev || (!ev.reply_name && !ev.reply_login)) return 0;
    var chars = Array.from(String(ev.message || ''));
    if (chars[0] !== '@') return 0;
    var word = chars.slice(1).join('').split(/\s/)[0].toLowerCase();
    var names = [ev.reply_login, ev.reply_name].filter(Boolean).map(function (x) { return String(x).toLowerCase(); });
    if (names.indexOf(word) < 0) return 0;
    var n = 1 + Array.from(word).length;
    while (n < chars.length && /\s/.test(chars[n])) n++;
    return n;
  }

  // ALL CAPS: at least six letters and four in five of them capitals.
  function isShouting(text) {
    var letters = Array.from(text || '').filter(function (c) { return c.toLowerCase() !== c.toUpperCase(); });
    if (letters.length < 6) return false;
    var upper = letters.filter(function (c) { return c === c.toUpperCase(); }).length;
    return upper / letters.length >= 0.8;
  }

  var LAUGH_RE = /(^|[^\p{L}\p{N}_])(lol+|lmao+|lmfao|rofl|kekw|lul|omegalul|(?:ha){2,}h?|(?:he){2,}h?)(?=$|[^\p{L}\p{N}_])/iu;
  var HYPE_RE = /(^|[^\p{L}\p{N}_])(gg+|pog+|poggers|pogchamp|lfg|let'?s+\s*go+)(?=$|[^\p{L}\p{N}_])/iu;
  // A run of text between straight or curly double quotes, anywhere in the message.
  var QUOTE_TEXT_RE = /["\u201C][^"\u201C\u201D]+["\u201D]/u;
  var O7_RE = /(^|[^\p{L}\p{N}_])o7(?=$|[^\p{L}\p{N}_])/iu;

  // Strips everything that is part of an emoji; anything left over means it was not emoji only.
  function isEmojiOnly(t) {
    if (!/\p{Extended_Pictographic}/u.test(t)) return false;
    return t.replace(/[\p{Extended_Pictographic}‍️⃣\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\s]/gu, '') === '';
  }

  // Every motion effect that matches, so they can all play together (each on
  // its own layer, see layerWrap). Listed outer layer first.
  // ALL CAPS and !!! both shake, so together they become one stronger shake:
  // the caps shake, made harder by the number of !, and no separate !!! shake.
  // "motion" is the first entry, kept for anything still reading one effect.
  // on: { caps, interrobang, manyBang, laugh, hype, o7, f, bang, question, quote, emojiOnly, long }
  function pickEffects(plain, body, on) {
    var t = String(plain || '').trim();
    var tail = (t.match(/[!?]+$/) || [''])[0];
    var out = { motion: '', motions: [], bangs: 0, capsHard: false, emoji: false, quote: false, long: false, f: false };
    if (!t || !on) return out;
    var m = out.motions;
    var caps = !!on.caps && !body.bigOnly && isShouting(body.text);
    var many = !!on.manyBang && /^!{3,}$/.test(tail);
    if (caps) m.push('caps');
    if (many) {
      out.bangs = tail.length;
      if (caps) out.capsHard = true; else m.push('manybang');
    }
    if (on.interrobang && tail.indexOf('!') >= 0 && tail.indexOf('?') >= 0) m.push('interrobang');
    if (on.laugh && LAUGH_RE.test(t)) m.push('laugh');
    if (on.hype && HYPE_RE.test(t)) m.push('hype');
    if (on.o7 && O7_RE.test(t)) m.push('o7');
    if (on.f && /^f$/i.test(t)) out.f = true;
    if (on.bang && /^!{1,2}$/.test(tail)) m.push('bang');
    if (on.question && /^\?+$/.test(tail)) m.push('question');
    out.motion = m[0] || '';
    if (on.quote && QUOTE_TEXT_RE.test(t)) out.quote = true;
    if (on.emojiOnly && !body.bigOnly && isEmojiOnly(t)) out.emoji = true;
    if (on.long && Array.from(t).length >= 150) out.long = true;
    return out;
  }

  // Wraps each quoted part of an already-built message in <em class="cls">.
  // Works on the HTML from buildText, where a straight quote is &quot; and
  // emotes are <img> tags; a quote is only matched within one stretch of text.
  function italicizeQuotes(html, cls) {
    var open = '<em class="' + (cls || 'chat-quote') + '">';
    return String(html)
      .replace(/&quot;([^<>]+?)&quot;/g, function (m) { return open + m + '</em>'; })
      .replace(/\u201C([^<>\u201D]+)\u201D/g, function (m) { return open + m + '</em>'; });
  }

  // How hard a !!! message shakes: a little more for each extra !.
  // --cs is the ALL CAPS shake, used when the message is also in caps.
  function bangVars(n) {
    var px = Math.min(6, 1.5 + (n - 3) * 0.6).toFixed(1) + 'px';
    var cs = Math.min(6, 2 + (n - 3) * 0.6).toFixed(1) + 'px';
    return '--fxs:' + px + ';--cs:' + cs + ';--fxn:' + Math.min(30, 8 + n * 2);
  }

  // Wraps the message HTML in one span per moving effect, so their movements
  // add up instead of the last one replacing the others. Sparkles (hype) are
  // separate pieces, not a movement, so they get no layer.
  function layerWrap(html, fx, cls) {
    var c = cls || 'fxl';
    var out = String(html);
    var list = (fx && fx.motions) || [];
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i] === 'hype') continue;
      out = '<span class="' + c + ' ' + c + '-' + list[i] + '">' + out + '</span>';
    }
    return out;
  }

  function sparklesHtml() {
    var h = '<span class="fx-sparkles">';
    for (var i = 0; i < 10; i++) {
      var a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
      var r = 40 + Math.random() * 45;
      h += '<i style="--dx:' + Math.round(Math.cos(a) * r) + 'px;--dy:' + Math.round(Math.sin(a) * r * 0.6)
         + 'px;--sd:' + (Math.random() * 0.15).toFixed(2) + 's">' + (i % 2 ? '✦' : '✧') + '</i>';
    }
    return h + '</span>';
  }

  // A stand-in profile picture for made-up viewers (previews and simulated
  // messages): the first letter of the name on the person's chat colour.
  function letterAvatar(name, color) {
    var bg = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : '#9146ff';
    var ch = esc((Array.from(String(name || '?'))[0] || '?').toUpperCase());
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
      + '<rect width="100" height="100" fill="' + bg + '"/><text x="50" y="69" font-size="54" font-weight="700" '
      + 'font-family="Segoe UI,Arial,sans-serif" text-anchor="middle" fill="#fff">' + ch + '</text></svg>');
  }

  window.SparkChatFx = {
    esc: esc, safeUrl: safeUrl, buildText: buildText, replySkip: replySkip,
    isShouting: isShouting, isEmojiOnly: isEmojiOnly, pickEffects: pickEffects,
    bangVars: bangVars, sparklesHtml: sparklesHtml, italicizeQuotes: italicizeQuotes,
    layerWrap: layerWrap, letterAvatar: letterAvatar,
  };
})();
