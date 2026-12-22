// ── Chat text for the chats inside SPARK (Home and Broadcast) ─────────────────
// Turns a message into HTML with its emotes as pictures, using the same logic
// as the chat overlay (chat-fx.js, loaded by index.html).
//
// The Chat tab loads the emotes and hands them over with setChatAssets.
import { esc } from './utils.js';

const CLS = { emote:'chat-emote', stack:'emote-stack' };
let third = {}, helix = {};

// assets.twitch: [{ name, url }], assets.emotes: name -> { u, b, z } for 7TV,
// BTTV and FFZ.
export function setChatAssets(assets){
  third = assets.emotes || {};
  helix = {};
  (assets.twitch||[]).forEach(e => { helix[e.name] = e.url; });
  window.dispatchEvent(new CustomEvent('spark-chat-assets'));
}

// tag: the emote positions Twitch sends with a message. Without any, Twitch
// emotes are found by name.
export function chatHtml(text, tag){
  const fx = window.SparkChatFx;
  return fx ? fx.buildText(text, tag, { third, helix, cls:CLS }).html : esc(text);
}
