import { initWheel }      from './wheel-tab.js';
import { initGiveaway }   from './giveaway-tab.js';
import { initTimers }     from './timers-tab.js';
import { initTasks }      from './tasks-tab.js';
import { initGoals }      from './goals-tab.js';
import { initCheckins }   from './checkins-tab.js';
import { initSongRequest } from './songrequest-tab.js';
import { initChat }       from './chat-tab.js';
import { initCounters }   from './counters-tab.js';
import { initCredits }    from './credits-tab.js';
import { initDiy }        from './diy-tab.js';
import { initCommands }   from './commands-tab.js';
import { initBroadcast }  from './broadcast-tab.js';
import { initQuotes }     from './quotes-tab.js';
import { initDates }      from './dates-tab.js';
import { initRecap }      from './recap.js';
import { initNotes }      from './notes.js';
import { initHome }       from './home.js';
import { initMarkers }    from './markers.js';
import { initLayouts }    from './tab-layouts.js';
import { initMaster }     from './master-tab.js';
import { initOverlaySwitch } from './overlay-switch.js';
import { initSettings }   from './settings-tab.js';
import { initReauth }     from './reauth.js';
import { initFonts }      from './fonts.js';
import { store, loadFollowerMirror } from './store.js';
import { applyTheme }     from './theme.js';
import { initTabChrome, refreshDisabledBanner, applySavedTabLayout, selectTab } from './tab-chrome.js';
import { uiAlert, toast } from './ui.js';
import { slog } from './utils.js';
import { initHealth } from './health.js';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

// ── Sidebar ───────────────────────────────────────────────────────────────────
// Tab selection, collapsing, drag-to-reorder, the Ctrl+K switcher and the
// disabled-tool banner all live in tab-chrome.js — they all have to agree about
// which tab is showing. Runs before the data file is read so the nav exists on
// the first paint; applySavedTabLayout() below fills in the saved order.
initTabChrome();

// ── Global Twitch status header ───────────────────────────────────────────────
export function setHeaderStatus(state, msg){
  const dot  = document.getElementById('twDotHeader');
  const pill = document.getElementById('hsTwitch');
  dot.className  = 'dot' + (state ? ' '+state : '');
  // The pill reads "Twitch" like its neighbours; the full status is its tooltip.
  if(pill) pill.title = 'Twitch: ' + msg + '. Click for Settings.';
}

// ── First-run Twitch connect banner ───────────────────────────────────────────
// Almost everything in SPARK is inert until Twitch is connected, but the only
// sign of that otherwise is a small "Not connected" line in the header corner
// — easy to miss on a first launch when nothing else points there. This is
// deliberately separate from the reauth modal (settings-tab.js/reauth.js),
// which is about an EXISTING connection missing a newly added scope; this one
// is for "never connected at all" and goes away for good once that changes.
let connectBannerDismissed = false;
function updateConnectBanner(){
  const banner = document.getElementById('twConnectBanner');
  if(!banner) return;
  // A saved token means "don't flash the first-run banner while it's still
  // being validated" — store.twitch.connected only flips true once that
  // round trip to Twitch finishes, a moment after boot for a returning user.
  const hasSavedToken = !!(store.twitch_tokens && store.twitch_tokens.connected);
  const neverConnected = !hasSavedToken && !store.twitch.connected;
  banner.classList.toggle('on', neverConnected && !connectBannerDismissed);
}
function initConnectBanner(){
  const go = document.getElementById('twConnectBannerGo');
  const x  = document.getElementById('twConnectBannerX');
  if(go) go.addEventListener('click', () => {
    selectTab('settings');
    // Draw the eye to the field they actually need to fill in next, same as
    // the reauth modal's "Reconnect now" leaves the tab ready to act on.
    const cid = document.getElementById('settTwClientId');
    if(cid) setTimeout(() => cid.focus(), 60);
  });
  if(x) x.addEventListener('click', () => {
    connectBannerDismissed = true;
    updateConnectBanner();
  });
  window.addEventListener('spark-twitch-status', updateConnectBanner);
  updateConnectBanner();
}

// ── Overlay port-change banner ────────────────────────────────────────────────
// overlay_url() flags this once, at boot, when overlay.rs landed on a
// different port than last launch. Shown once per session — there is nothing
// more to detect after the one comparison Rust already made.
function showOverlayPortBanner(fromPort, toPort){
  const banner = document.getElementById('overlayPortBanner');
  if(!banner) return;
  banner.querySelector('.msg').innerHTML =
    `Overlay server moved from port <b>${fromPort}</b> to <b>${toPort}</b> — Browser Sources already pasted into OBS now point at the wrong address. Re-copy the Overlay URL from each tab you use.`;
  banner.classList.add('on');
  const x = document.getElementById('overlayPortBannerX');
  if(x) x.addEventListener('click', () => banner.classList.remove('on'));
}

// ── Help System ───────────────────────────────────────────────────────────────
const HELP_CONTENT = {
  wheel: {
    title: 'Wheel',
    html: '<h3>Overview</h3>'
      + '<p>Spin a wheel to pick from a list. Good for viewer giveaways, game picks, or any random decision.</p>'
      + '<h3>Setting Up</h3>'
      + '<ul>'
      + '<li>Type an item and click <strong>Add</strong>, or paste a whole list into the bulk box.</li>'
      + '<li>Drag the handle to reorder items. The + and − buttons on each item raise or lower its odds. The number beside each item is the one chat commands use.</li>'
      + '<li>Save lists and reload them any time from <strong>Saved Lists</strong>.</li>'
      + '<li>Pick a look under <strong>Style</strong>, or press <strong>Customise every setting</strong> to use your own colours.</li>'
      + '</ul>'
      + '<h3>Chat commands</h3>'
      + '<p>Each one is off until you switch it on under <strong>Chat commands</strong>, where you can also rename it and pick who can use it.</p>'
      + '<ul>'
      + '<li><code>!wheel</code> lists every entry with its number and chance. It can post as an announcement.</li>'
      + '<li><code>!chance 5</code> gives the chance of entry 5.</li>'
      + '<li><code>!setchance 5 2%</code> sets entry 5 to 2%. The others share the rest and keep their sizes compared with each other.</li>'
      + '<li><code>!addwheel Pizza</code> adds an entry.</li>'
      + '<li><code>!remove 5</code> takes entry 5 off the wheel.</li>'
      + '<li>A number that isn\'t on the wheel gets a reply saying how many options remain.</li>'
      + '</ul>'
      + '<h3>Spinning</h3>'
      + '<ul>'
      + '<li>Click <strong>Spin</strong> in the preview column, or let viewers spin it with a channel point redeem.</li>'
      + '<li><strong>Remove winner</strong> takes the winner off the wheel after each spin.</li>'
      + '<li>You can set a sound that plays while the wheel spins, a winner sound, and a chat message that announces the winner.</li>'
      + '</ul>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> at the bottom and add it as a Browser Source in OBS. The wheel and the names on it grow with the source. Keep the source square, because the wheel uses the smaller of its width and height.</p>'
  },
  giveaway: {
    title: 'Giveaway',
    html: '<h3>Overview</h3>'
      + '<p>Run giveaways where viewers enter by typing a command in chat. You can have more than one giveaway, and each one\'s name is its command.</p>'
      + '<h3>Setting Up</h3>'
      + '<ul>'
      + '<li><strong>+ New giveaway</strong> makes another one. The name is one word, letters and numbers only. Click a giveaway\'s button to work on it.</li>'
      + '<li><strong>Entry rules</strong>: who can enter from chat, and whether they can enter more than once, with a max and a wait between entries.</li>'
      + '<li><strong>Channel point entries</strong>: link rewards and set how many entries each one gives, with its own limit per viewer.</li>'
      + '<li><strong>Keep entries between streams</strong> holds the list until you clear it, even when SPARK closes.</li>'
      + '<li><strong>Take the winner out of the list after a draw</strong> lets you draw several different winners.</li>'
      + '<li><strong>Chat replies</strong>: entries are confirmed in chat to start with. The other replies are off until you tick them. All of them use your own wording.</li>'
      + '</ul>'
      + '<h3>Running a Giveaway</h3>'
      + '<ul>'
      + '<li>Click <strong>Open</strong> to start taking entries and <strong>Close</strong> to stop.</li>'
      + '<li>Click <strong>Draw winner</strong> to pick someone. More entries means a better chance. Every winner from the session stays listed.</li>'
      + '<li>Add someone by hand under <strong>Entrants</strong>, or have a mod type <code>!name add viewer 3</code>.</li>'
      + '<li>Viewers can type <code>!name entries</code> to see how many entries they have. Each entry is confirmed in chat with their count, which you can switch off under <strong>Chat replies</strong>.</li>'
      + '<li><strong>Sounds</strong> can play a drumroll while it\'s picking and a fanfare when the winner shows.</li>'
      + '<li><strong>Export…</strong> saves the list as a .csv (names and entries) or .txt (one name per line).</li>'
      + '<li>Mods can run it from chat: <code>!name open</code>, <code>!name close</code>, <code>!draw name</code>. Plain <code>!draw</code> works when only one giveaway has entrants.</li>'
      + '</ul>'
      + '<h3>Look</h3>'
      + '<p>Pick a style for the draw and the winner, and optionally show a notice when someone enters. <strong>Customise every setting</strong> lets you change the wording, colours and sizes. <strong>Test draw</strong> and <strong>Test entry notice</strong> above the preview try it out without showing anything on stream.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS to show the draw, the winner and the entry notices on stream.</p>'
  },
  timers: {
    title: 'Timers',
    html: '<h3>Overview</h3>'
      + '<p>Create countdown or count-up timers and show them on stream. You can build them by hand, or have a channel point redeem create a fresh one every time it is used.</p>'
      + '<h3>Creating a Timer by Hand</h3>'
      + '<ul>'
      + '<li>Fill in <strong>New Timer</strong> with a name and a duration, then click <strong>Add Timer</strong>.</li>'
      + '<li>Duration accepts <code>mm:ss</code>, <code>h:mm:ss</code> or <code>d:h:mm:ss</code>.</li>'
      + '<li>Choose <strong>Count down</strong> or <strong>Count up</strong>.</li>'
      + '<li>Pick a Google Font and text colour to match your stream style.</li>'
      + '<li>Optionally set a start sound, an end sound, and an end message that appears on the overlay when the timer runs out.</li>'
      + '<li><strong>Save as Preset</strong> keeps the setup so you can add it again later with one click.</li>'
      + '<li><strong>Auto-resume</strong> remembers where the timer was and picks it back up when SPARK reopens.</li>'
      + '<li><strong>Hide from overlay</strong> keeps a timer off stream while it keeps counting in SPARK. Untick it to show it again. The Timer widget on Home has a Hide/Show button that does the same.</li>'
      + '</ul>'
      + '<h3>Starting a Timer</h3>'
      + '<ul>'
      + '<li>Use the Play, Pause and Reset buttons on the timer card.</li>'
      + '<li>Link a <strong>channel point reward</strong> to a timer so redeeming it restarts that timer.</li>'
      + '<li><strong>Any redeem starts this timer</strong> makes it restart on every reward, whichever one was redeemed.</li>'
      + '<li>Chat command <code>!timer &lt;name&gt;</code> restarts a timer by its name. You and mods can use it; change that under Auto Timers, <strong>Who can use !timer</strong>.</li>'
      + '</ul>'
      + '<h3>Auto Timers</h3>'
      + '<p>Point a channel point reward at an <strong>Auto Timer</strong> config and each redeem creates its own separate countdown, labelled with whatever the viewer typed. Useful any time you want several things tracked side by side instead of one shared timer that keeps getting restarted.</p>'
      + '<p>You can set up as many configs as you like, one per reward, each with its own title, duration and styling. Click <strong>＋ New Auto Timer</strong> to add one, then <strong>Edit</strong> to open its settings.</p>'
      + '<ul>'
      + '<li><strong>Title</strong> names the config and appears as a coloured tag on every timer it creates, so you can tell at a glance which redeem made which timer.</li>'
      + '<li>The reward must have <strong>Require viewer to enter text</strong> ticked in your Twitch dashboard. That text becomes the timer label, so a redeem with nothing typed is ignored.</li>'
      + '<li><strong>Duration</strong> sets how long every new timer from this config runs for. They always count down.</li>'
      + '<li><strong>Label template</strong> controls the wording. <code>{text}</code> is what the viewer typed, <code>{n}</code> is the timer number, and <code>{title}</code> is the config title.</li>'
      + '<li><strong>When created</strong> chooses between starting the countdown straight away, or leaving it sitting at full until a mod runs <code>!stm</code>.</li>'
      + '<li><strong>Text colour</strong> is what shows on stream. <strong>Tag colour</strong> is the marker used inside SPARK to group timers from this config.</li>'
      + '<li><strong>Max timers from this config</strong> caps how many this one reward can have running. Set it to 0 to let the overall limit be the only cap.</li>'
      + '<li><strong>Remove once finished</strong> clears the timer roughly ten seconds after it hits zero, which is long enough for the end message to be seen.</li>'
      + '<li><strong>Test</strong> creates a sample timer so you can check the styling without spending a redeem.</li>'
      + '<li>Untick <strong>Enabled</strong> to park a config without deleting it. Its reward stops creating timers until you turn it back on.</li>'
      + '</ul>'
      + '<h3>Settings Shared by Every Config</h3>'
      + '<ul>'
      + '<li><strong>Overall limit</strong> caps the combined total across all configs, so one busy reward cannot bury the overlay. Both this and the per config limit have to have room before a new timer is created. Set it to 0 for no limit.</li>'
      + '<li><strong>Show numbers on the overlay</strong> puts the timer number in front of each label on stream. Leave it off if you only want numbers visible to you in SPARK.</li>'
      + '<li><strong>Confirm commands in chat</strong> posts a short reply when a command runs, naming the config when a limit is hit. Turn it off for a quieter chat.</li>'
      + '</ul>'
      + '<p>If two configs point at the same reward, only the first one in the list creates a timer.</p>'
      + '<h3>Timer Numbers</h3>'
      + '<p>Every active timer has a number shown in gold on its card and in the preview column. Numbers follow list position, so the newest timer is always last. Remove one and the timers below it shift up to close the gap, which keeps the list reading 1, 2, 3 with nothing missing.</p>'
      + '<p>There is a single run of numbers across the whole list, whichever config created each timer, and it includes timers you added by hand. That way a number always means one thing and your mods never have to say which set they meant.</p>'
      + '<h3>Chat Commands</h3>'
      + '<p>These work for the <strong>broadcaster and mods only</strong>. Anyone else typing them is ignored with no reply, so viewers cannot interfere.</p>'
      + '<ul>'
      + '<li><code>!stm &lt;n&gt;</code> starts or resumes timer n.</li>'
      + '<li><code>!ptm &lt;n&gt;</code> pauses timer n where it stands.</li>'
      + '<li><code>!rtm &lt;n&gt;</code> resets timer n to its full duration and starts it running again.</li>'
      + '<li><code>!dtm &lt;n&gt;</code> removes timer n and renumbers the rest.</li>'
      + '<li><code>!ctm</code> clears every active timer at once. This includes timers you added by hand, not only the ones from a redeem.</li>'
      + '<li>Use <code>all</code> in place of a number with <code>!stm</code>, <code>!ptm</code> and <code>!rtm</code> to hit every timer in one go.</li>'
      + '</ul>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS to show timers on stream. Auto timers appear in this same overlay alongside the rest, stacked in number order.</p>'
      + '<p>A timer that has finished stays on screen for ten seconds so its end message can be read, then fades out.</p>'
  },
  tasks: {
    title: 'Tasks (Co-work)',
    html: '<h3>Overview</h3>'
      + '<p>A shared to do list for you and your viewers. The list sits at the top of the tab: your tasks first, then each viewer\'s tasks under their name. Tick a task to mark it done, or press the cross to remove it.</p>'
      + '<h3>Chat Commands</h3>'
      + '<ul>'
      + '<li><code>!task add &lt;text&gt;</code> adds a task</li>'
      + '<li><code>!task done &lt;number&gt;</code> marks a task complete</li>'
      + '<li><code>!task remove &lt;name&gt;</code> removes a user\'s tasks (mods only)</li>'
      + '<li><code>!task clear</code> clears the whole list (mods only)</li>'
      + '</ul>'
      + '<h3>Your Tasks</h3>'
      + '<p>Type in the box at the top of the list and press Enter. <strong>Clear done</strong> removes every finished task. Under <strong>Rules</strong> you set how many tasks viewers, followers and subs can each add, and whether finished tasks remove themselves.</p>'
      + '<h3>Pomodoro Timer</h3>'
      + '<p>A pomodoro is a simple focus method: work for a set time, then take a short break. After a few rounds you take a longer break. The name comes from a tomato shaped kitchen timer.</p>'
      + '<ul>'
      + '<li>Open the <strong>Pomodoro</strong> section and tick <strong>Turn on the Pomodoro timer</strong>.</li>'
      + '<li>Pick a mode like Classic 25/5 or Deep Work 50/10, or make your own with any work length, break length, and number of rounds.</li>'
      + '<li><strong>Focus task</strong> lets you pick one of your own tasks to show on the overlay while you work. You need at least one host task in the list first.</li>'
      + '<li>Use <strong>Pause</strong>, <strong>+5 min</strong>, or <strong>Skip</strong> at any time. The timer is there to help you focus, not to interrupt you.</li>'
      + '<li>Mods and the broadcaster can also control it from chat: <code>!pomo start</code>, <code>pause</code>, <code>resume</code>, <code>skip</code>, <code>reset</code>, or <code>!pomo mode &lt;name&gt;</code>.</li>'
      + '</ul>'
      + '<h3>Looks</h3>'
      + '<p>Pick a style under <strong>Overlay look</strong>: Classic, Glass, Bold, Minimal or Paper. A style sets the colours, border and shape; your sizes and positions stay as they are. <strong>Customise every setting</strong> opens every colour, size and border setting. Tick <strong>Chat\'s tasks box looks the same as mine</strong> to style both boxes at once. The pomodoro has its own themes inside its section.</p>'
      + '<h3>Live Preview</h3>'
      + '<p>The preview shows your real overlay inside a picture of your whole stream, the usual 1920 × 1080 size, so you can see how big it is and where it sits. Set the size of the browser source in your streaming software above the picture to match yours. <strong>Close-up</strong> zooms in on the corner your overlay is in. <strong>Checker</strong> and <strong>Dark</strong> change the background behind it.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>The task list and the pomodoro are separate browser sources. Copy the task list URL from under the preview and the pomodoro URL from its section, and add each as a Browser Source in OBS.</p>'
  },
  goals: {
    title: 'Goals',
    html: '<h3>Overview</h3>'
      + '<p>Display animated goal progress bars on stream. Supports followers, subs, bits, and custom chat commands.</p>'
      + '<h3>Creating a Goal</h3>'
      + '<ul>'
      + '<li>Click <strong>New Goal</strong>, give it a name and set a target number.</li>'
      + '<li>Choose what it <strong>Counts</strong>: Followers, Subs, Bits, or a custom <code>!command</code>.</li>'
      + '<li>Click <strong>Edit</strong> on a goal to open the Goal designer, with a live preview beside the settings.</li>'
      + '<li><strong>Count resubs</strong> shows on sub goals. Untick it to count only new and gifted subs.</li>'
      + '</ul>'
      + '<h3>Milestones</h3>'
      + '<p>Add multiple milestones to chain goals. When a target is hit the bar advances to the next one, and a single big event that clears more than one milestone advances through all of them.</p>'
      + '<h3>Celebration</h3>'
      + '<p>In the designer, pick a sound and what rains down: any emoji, your channel emotes (click to choose which) or your own pictures. <strong>Test the rain</strong> plays it in the preview, and <strong>Test</strong> on the goal plays it on your overlay. Under <strong>Movement</strong>, choose what the bar does when a target is reached.</p>'
      + '<h3>Designing the look</h3>'
      + '<ul>'
      + '<li>Pick a <strong>style</strong>, then <strong>Customise every setting</strong> for the words, text, box, bar, icon, milestone markers and movement.</li>'
      + '<li>Drag <strong>Try it at</strong> and press <strong>Reach the target</strong> to see it move. Your real count does not change.</li>'
      + '<li><strong>Use this look on other goals too</strong> copies the look when you save.</li>'
      + '</ul>'
      + '<h3>Custom CSS</h3>'
      + '<p>Tick <strong>Use custom CSS</strong> to write your own. The box starts with a sample that explains every part, and <strong>Everything you can style</strong> lists them all. <strong>Start from my design</strong> puts your current design in the box as CSS. Untick it to go back to your design; your CSS is kept.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS to show goal bars on stream.</p>'
      + '<h3>Goals in different places</h3>'
      + '<p>Pick a goal in <strong>Show</strong> beside the URL under the preview, then Copy, and that URL shows only that goal. Or on a Master Overlay, click <strong>Pick</strong> beside Goals and each goal you tick gets its own box.</p>'
  },
  checkins: {
    title: 'Check-ins',
    html: '<h3>Overview</h3>'
      + '<p>Show a popup on stream when a viewer redeems a channel point reward to check in. Each viewer can check in once per stream.</p>'
      + '<h3>Setting Up</h3>'
      + '<ul>'
      + '<li>Click <strong>New Config</strong> and link it to a channel point reward from the dropdown.</li>'
      + '<li>Use <code>{name}</code> for the viewer display name and <code>{count}</code> for their lifetime check-in count.</li>'
      + '<li>Adjust shape, animation, entry direction, colours, font, duration, and sound.</li>'
      + '<li>Choose from 9 screen positions for where the popup appears.</li>'
      + '<li>Use the <strong>Test</strong> button on any config (or the First Claim card) to fire a fake popup without spending channel points.</li>'
      + '</ul>'
      + '<h3>First Claim</h3>'
      + '<p>Set a separate reward for <strong>First Claim</strong>, a persistent block showing the first viewer to check in each stream. Resets when SPARK restarts. It has its own look, separate from the check-in cards, including its own <strong>Animation</strong> and <strong>Slides in from</strong>.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS to show check-in popups on stream.</p>'
      + '<h3>First Claim in a different place</h3>'
      + '<p>Pick <strong>First Claim only</strong> or <strong>Check-ins only</strong> in <strong>Show</strong> beside the URL, then Copy, and add each as its own browser source. Or on a Master Overlay, click <strong>Pick</strong> beside Check-ins and tick <strong>First Claim</strong> and <strong>Check-in cards</strong> so each gets its own box.</p>'
  },
  songrequest: {
    title: 'Song Request',
    html: '<h3>Requirements</h3>'
      + '<p><strong>Pear Desktop</strong> must be installed and running. Download it at <strong>github.com/pear-devs/pear-desktop/releases</strong>.</p>'
      + '<p>In Pear Desktop, go to <strong>Settings &rarr; Plugins &rarr; API Server</strong>, enable it, and set Authorization to <strong>None</strong>.</p>'
      + '<h3>Connecting</h3>'
      + '<p>Click <strong>Connect Pear Desktop</strong>. The status dot turns green when connected.</p>'
      + '<h3>How Viewers Request Songs</h3>'
      + '<ul>'
      + '<li><strong>Channel Point Reward (recommended)</strong>: create a reward in Twitch with "Require viewer to enter text" enabled, then pick it from the dropdown. Viewers paste a YouTube link or song title as their message.</li>'
      + '<li><strong>Any Redeem</strong>: enable "Any redeem = song request" to treat any channel point redemption as a song request.</li>'
      + '<li><strong>!sr Command</strong>: enable "Allow !sr command" and choose <strong>Who can use !sr</strong>: Everyone, Followers, Subscribers, VIPs, Mods only, or Broadcaster only. Each choice also lets in everyone above it, so Subscribers includes VIPs and VIPs includes mods. Mods and the broadcaster always pass regardless of the setting.</li>'
      + '</ul>'
      + '<h3>Auto Refunds and the SPARK-managed Reward</h3>'
      + '<p>Twitch has a strict rule about channel points: only the app that created a reward is allowed to touch its redemptions. A reward you made in the Twitch dashboard belongs to the dashboard, so nothing else, SPARK included, can ever give points back on it. When a redeem gets rejected on a dashboard-made reward, the points are just gone.</p>'
      + '<p>The fix is to let SPARK make the reward. Click <strong>Create reward on Twitch</strong> in the settings and SPARK creates one it owns. From then on, any rejected redeem (on cooldown, queue full, over your per-user limit, blocked song, bad link) refunds the viewer automatically, and requests that actually play get marked fulfilled so they don\'t pile up in your dashboard. Removing a song from the queue or clearing the queue refunds those viewers too.</p>'
      + '<p>Two things to know. The same ownership rule cuts the other way: the Twitch dashboard can\'t edit a reward SPARK created, so change its name and cost here in SPARK. And the first time you use this you\'ll need to log out and reconnect Twitch in Settings, because refunds need a permission the old login didn\'t ask for. If you had an old dashboard-made reward, pause or delete it in Twitch once the SPARK one exists.</p>'
      + '<h3>Queue Settings</h3>'
      + '<ul>'
      + '<li><strong>Request cooldown</strong>: minutes a viewer must wait between requests. Redeems always start the timer, and by default they have to wait it out too, so !sr and the redeem can\'t be combined to double up. With the SPARK-managed reward, a redeem that hits the cooldown is refunded.</li>'
      + '<li><strong>Max queue size</strong>: maximum songs in the queue at once.</li>'
      + '<li><strong>Per-user limit</strong>: how many songs one viewer can have queued. Set to 0 for unlimited.</li>'
      + '</ul>'
      + '<h3>Blocking Songs</h3>'
      + '<p>Some songs you just never want played. Click <strong>Block</strong> on any song in the queue and it goes on the blocked list: it leaves the queue, the viewer gets their points back, and it can never be requested again. Anyone who tries gets the message you set under Chat Responses.</p>'
      + '<p>If something is already playing, mods and the broadcaster can type <code>!srblock</code> in chat. That blocks whatever is on right now and skips straight to the next song. It works on anything playing, not only viewer requests, so it also catches tracks Pear started on its own. Viewers who try it are ignored.</p>'
      + '<p>Blocking matches on the song itself rather than just the link, so someone cannot get around it by requesting the same track from a different URL. The blocked list applies to everyone including you, and lives under <strong>Blocked Songs</strong> where you can remove anything with the ✕.</p>'
      + '<p>One limit worth knowing: a song blocked with <code>!srblock</code> while it is playing cannot be refunded. Twitch counts a request as delivered the moment it starts, and will not reverse it. Blocking from the queue, before it plays, does refund.</p>'
      + '<h3>Chat Responses</h3>'
      + '<p>Enable <strong>Send chat messages</strong> to post automatic responses. Customise each message using tokens like <code>&lt;&lt;username&gt;&gt;</code>, <code>&lt;&lt;song&gt;&gt;</code>, <code>&lt;&lt;time&gt;&gt;</code>, and more.</p>'
      + '<h3>OBS Overlays</h3>'
      + '<ul>'
      + '<li><strong>Now Playing</strong>: copy its URL from under the preview and add it as a Browser Source. Choose Card, Minimal, Banner, or Blend style, and set the seek bar colour to match your scene. Tick <strong>Fade out after</strong> and set the seconds to have the player show for each new song, then fade away. Pausing and resuming does not bring it back.</li>'
      + '<li><strong>Song Queue</strong>: enable "Show queue overlay" and add its URL as a Browser Source. It hides itself when empty.</li>'
      + '</ul>'
      + '<h3>Host Controls</h3>'
      + '<p>Use <strong>Manual Request</strong> to add songs yourself. Use the playback buttons in the Now Playing panel to control Pear Desktop directly from SPARK.</p>'
  },
  chat: {
    title: 'Chat',
    html: '<h3>Overview</h3>'
      + '<p>Shows live Twitch chat in-app and drives a fully customisable chat overlay for OBS. The preview on the right loops a demo of every option, or switch it to <strong>Live chat</strong>.</p>'
      + '<h3>Chat boxes</h3>'
      + '<p>Click <strong>+ New</strong> under Chat boxes to make another chat box with its own look and its own URL, so each scene can have a different one. Everything below the box picker changes the box you have picked. Filters, the ignore list and saved presets are shared by all of them. On a Master Overlay, pick which chat box shows under Chat, Pick.</p>'
      + '<h3>Style Presets</h3>'
      + '<p>Pick a built-in look, then tweak anything: Serious, Bland, Neon Cyberpunk, Retro Arcade, Elegant Gold, Spooky, Cutesy, Comic Speech Bubbles, RPG Dialogue Box, Hacker Terminal, Synthwave (sideways), Cozy Café, Frosted Glass, Sticky Notes (tilted) and Sports Ticker (sideways). Changing a setting switches to <strong>Custom</strong>. Picking a preset never changes your Filters or your styles for single viewers.</p>'
      + '<h3>Look</h3>'
      + '<ul>'
      + '<li><strong>New messages come in</strong>: from the bottom, from the top, or sideways in one row (newest on the right or on the left).</li>'
      + '<li><strong>Box width</strong>: each box fits its text, or fills the list width. <strong>Max box width</strong> caps it.</li>'
      + '<li><strong>Shorten messages</strong> cuts long messages and adds "…".</li>'
      + '<li><strong>Tilt</strong> leans each message a few degrees, alternating left and right if you like.</li>'
      + '<li><strong>Replies</strong> show a "Replying to" bar with the name and the start of the message being answered. The @name Twitch adds to the reply itself is left off.</li>'
      + '<li><strong>First-time chatters</strong>: the first message someone ever sends in your channel gets a coloured outline and a label.</li>'
      + '</ul>'
      + '<h3>Motion</h3>'
      + '<p>Entry animation, its direction and speed, and fading old messages.</p>'
      + '<p><strong>Message effects</strong> play based on what a message says: ALL CAPS shakes, ?! jolts and flashes, !!! shakes harder the more there are, lol and KEKW wobble, gg and lets go sparkle, o7 salutes, F fades in grey, ! pops, ? tilts, text in "quotes" goes italic, emoji-only messages show big, and very long messages arrive slower. Each has its own switch, plus All on and All off. When a message matches more than one, they all play together, so POGGERS!!! gets big caps, sparkles and a shake. ALL CAPS with !!! becomes one stronger shake rather than two.</p>'
      + '<h3>Emotes &amp; Badges</h3>'
      + '<ul>'
      + '<li>7TV, BTTV and FFZ emotes load for your channel when Twitch connects. <strong>Reload emotes</strong> picks up ones you just added. If a service is down, the status line says which.</li>'
      + '<li>A message that is just one emote shows big. Gigantified emotes (paid for with Bits) show bigger still. Both sizes are adjustable.</li>'
      + '<li><strong>GIFs</strong> people post in Twitch chat show as the GIF itself, up to the height you set. Switched off, they show as Twitch\'s text description.</li>'
      + '<li><strong>Badges</strong>: SPARK role icons, real Twitch badges, both, or none.</li>'
      + '<li><strong>Profile pictures</strong> shows each person\'s Twitch picture, beside their name or left of the whole message. Off by default.</li>'
      + '<li><strong>Pronouns</strong> come from pronouns.alejo.io, where viewers set their own.</li>'
      + '</ul>'
      + '<h3>Role &amp; Viewer Styles</h3>'
      + '<ul>'
      + '<li>Pick a role at the top: Everyone, Followers, Subs, VIPs, Mods or You.</li>'
      + '<li>Click the part of the sample message you want to change: the bubble, the name, the message or the icon. A small panel opens with only those settings, and the sample changes as you edit, at its real size.</li>'
      + '<li><strong>Same as Everyone</strong> makes a role copy Everyone and change along with it.</li>'
      + '<li><strong>Copy to other roles…</strong> copies the style you are on to the roles you tick.</li>'
      + '<li><strong>Send to preview</strong> puts a message from that role in the live preview. It never shows in OBS.</li>'
      + '<li><strong>+ One viewer</strong> gives one person their own style, whatever their role.</li>'
      + '<li><strong>Show every setting as a list</strong> shows everything at once instead.</li>'
      + '<li>Type in a font box to search, or type the name of any font installed on this PC.</li>'
      + '</ul>'
      + '<h3>Filters</h3>'
      + '<p>These only change what the overlay shows. Hide !commands, your bot account, or any names you list. The <strong>Trust buffer</strong> holds back people chatting in your channel for the very first time until the time you pick has passed. You, mods and VIPs are never held, and subs or followers can skip it. Held messages appear in the Live Chat list with a <strong>Let through</strong> button.</p>'
      + '<h3>Ignore List</h3>'
      + '<p>The ignore list lives in <strong>Settings</strong> and applies everywhere. Click <strong>Ignore</strong> next to any message in the Live Chat list to add that user.</p>'
      + '<h3>Follow &amp; Sub Alerts</h3>'
      + '<p>Pick <strong>Follow</strong> or <strong>Sub</strong>, then click the part of the sample alert you want to change: the bubble, the text or the icon. <strong>Timing &amp; sound</strong> has the entry animation, how long it stays and its sound. Use <code>{name}</code> in the wording for the viewer\'s name. <strong>Copy the look</strong> gives the other alert the same colours, shape, font and animation, and <strong>Send to preview</strong> shows the alert in the live preview only.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS.</p>'
  },
  counters: {
    title: 'Counters',
    html: '<h3>Overview</h3>'
      + '<p>Create any number of chat-driven counters: death counters, hug counters, "how many times has this happened" counters, anything with a number that goes up or down.</p>'
      + '<h3>Setting Up</h3>'
      + '<ul>'
      + '<li>Click <strong>Add</strong> to create a counter, then <strong>Edit</strong> to set its increment/decrement/reset chat commands.</li>'
      + '<li><strong>Reset</strong> always requires a mod or the broadcaster, regardless of the permission setting.</li>'
      + '<li>Enable <strong>Allow a custom amount</strong> so viewers can type e.g. <code>!death 3</code> to add 3 instead of the fixed step. <strong>Max custom amount</strong> caps how much one command can add, so nobody can type a silly number.</li>'
      + '<li>Set an optional <strong>Min</strong>/<strong>Max</strong> to clamp the value.</li>'
      + '</ul>'
      + '<h3>Manual Control</h3>'
      + '<p>Use the +/− buttons, the Set field, or Reset to 0 directly in the app. Handy for correcting a miscount.</p>'
      + '<h3>Styling</h3>'
      + '<p>Pick a colour theme or go fully <strong>Custom</strong>: shape, glow, fonts, separate colours/sizes for the label and the number, a change animation (pop/bounce/shake/flash), and a text template using <code>{name}</code> and <code>{value}</code>.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS. All visible counters render together, stacked or in a row.</p>'
      + '<h3>Counters in different places</h3>'
      + '<p>Pick a counter in <strong>Show</strong> beside the URL under the preview, then Copy, and that URL shows only that counter. Or on a Master Overlay, click <strong>Pick</strong> beside Counters and each counter you tick gets its own box.</p>'
  },
  commands: {
    title: 'Commands',
    html: '<h3>Press a key</h3>'
      + '<p>An action that presses a key combination as if you had typed it, for software that has no proper connection but does respond to a hotkey.</p>'
      + '<ul>'
      + '<li>Modifiers are <code>ctrl</code>, <code>shift</code>, <code>alt</code> and <code>win</code>, joined with <code>+</code>. The last part is the key — a letter or number, a named key like <code>space</code> or <code>enter</code>, or <code>F1</code> to <code>F24</code>.</li>'
      + '<li><strong>F13 to F24 are the safe choice.</strong> No physical keyboard has them, so nothing else on your PC reacts by accident, and most software will happily bind them.</li>'
      + '<li>The keypress goes to whichever window is focused at that moment. SPARK cannot aim it at a particular program, so if you are typing in chat when a viewer triggers it, your chat gets it.</li>'
      + '<li><strong>Test</strong> fires it for real — and since you just clicked in SPARK, SPARK is the window that receives it.</li>'
      + '</ul>'
      + '<h3>Overview</h3>'
      + '<p>Custom chat commands and rotating auto messages, so you do not need a second bot running alongside SPARK for <code>!discord</code>, <code>!socials</code> or <code>!lurk</code>.</p>'
      + '<h3>Custom Commands</h3>'
      + '<ul>'
      + '<li>Click <strong>+ New command</strong>, give it a name like <code>!discord</code> under <strong>Command info</strong>, and add one or more <strong>steps</strong> under <strong>Actions</strong>.</li>'
      + '<li>Steps run top to bottom, so one command can post a message <em>and</em> play a sound. Drag a step by the grip on its left to move it.</li>'
      + '<li>Click a step to open it; one step is open at a time. Give it a <strong>name</strong> and a long command reads as a short list of named steps.</li>'
      + '<li>Under a message box, the <strong>Insert</strong> buttons drop a variable like <code>{user}</code> in where your cursor is.</li>'
      + '<li><strong>Wait for other commands to finish first</strong>, under Command info, makes the command wait its turn: if another command is still running, playing a sound or showing something on the overlay, this one starts when it is done.</li>'
      + '<li><strong>Chat message</strong> posts normally. <strong>Announcement</strong> posts the highlighted block Twitch shows for <code>/announce</code>. <strong>Play a sound</strong> plays an audio file through SPARK.</li>'
      + '<li><strong>Trigger a SPARK tool</strong> makes the command drive another tab: spin the wheel, open or draw the giveaway, start a timer, move a counter or goal bar, roll the credits, control the pomodoro. If that tool is switched off in Settings the step is skipped and the rest of the command still runs.</li>'
      + '<li><strong>Wait</strong> pauses before the next action. It only affects that one run — another command, or the same one from someone else, carries on as normal.</li>'
      + '<li><strong>Show on overlay</strong> puts text and/or an image on screen for a few seconds. Its settings are split into <strong>What shows</strong>, <strong>Where</strong>, <strong>How it moves</strong> and <strong>Look</strong>. It shows on the <strong>Commands overlay URL</strong> in the box at the top of this tab, which needs its own browser source in your streaming software. It is not part of the Master Overlay. The image can come from a file, a URL, or the <strong>profile picture of whoever is @mentioned</strong>, which is what makes a shoutout command work. Placement is either a preset corner or exact X/Y coordinates in px or %. Text can reveal itself with a <strong>typewriter</strong>, word-by-word or letter-pop effect, and <strong>Padding</strong> controls how much space sits between the content and the border — set it to 0 for a border snug against the image. The "seconds on screen" hold starts after the reveal finishes, so it always means that long actually readable.</li>'
      + '<li><strong>Shoutout card</strong> shows a card for whoever is named after the command (<code>!so @someone</code>), or the raider when a raid sets it off: their profile picture, name, your message, and the game they last streamed over that game\'s box art. On a raid it can also say how many came. Pick one of 14 styles (Pastel, Glass, Neon, Bold, Paper, Minimal, Arcade, Comic, Holo, Ticket, Polaroid, Banner, Cozy, Midnight), then change the accent, card and text colours, font, picture shape, size, corner roundness, how strong the game picture is, and glow under <strong>Look</strong>. Choose how it comes in and how it leaves, where it sits, and how long it stays. A preview under the settings redraws as you change things, and <strong>Test on overlay</strong> shows your own channel as if it raided with 24. It uses the Commands overlay, like Show on overlay. Home\'s Shoutout button runs your <code>!so</code>, so a card in <code>!so</code> shows from there too.</li>'
      + '<li><strong>Other names for it</strong> let the same command answer to several names, e.g. <code>!dc</code> and <code>!server</code>.</li>'
      + '<li>Under <strong>Who and when</strong>, <strong>Wait between uses</strong> limits the whole channel and <strong>Wait per viewer</strong> limits one person. You and your mods always skip both.</li>'
      + '<li>Under <strong>Triggers</strong>, attach a <strong>channel point reward</strong> so a redeem runs the same steps.</li>'
      + '</ul>'
      + '<p><strong>What it does</strong> is an optional one-line description. It is what the Command Manual in Settings shows next to the command when you copy the list for Discord.</p>'
      + '<h3>Getting Started Fast</h3>'
      + '<p><strong>Add starter commands</strong> at the bottom of the list opens a list of ready-made ones with a short note on each. Tick the ones you want. On offer: <code>!discord</code>, <code>!socials</code>, <code>!lurk</code>, <code>!uptime</code>, <code>!followage</code>, <code>!game</code>, <code>!followers</code>, a two-part <code>!so</code> shoutout that posts a message and puts the person\'s picture on your overlay, and <code>!raidthanks</code> which runs on its own when somebody raids you.</p>'
      + '<p>Anything whose name is already taken is greyed out with the reason, so you can see why it is not available. Everything added can be edited afterwards, and you will want to put your real links into <code>!discord</code> and <code>!socials</code>.</p>'
      + '<h3>Raids, Follows, Subs And Cheers</h3>'
      + '<p>A command does not have to be typed by anyone. Under <strong>Triggers</strong>, <strong>Also run on its own when…</strong> lets you set it to fire when somebody raids you, follows, subscribes, gifts subs or cheers.</p>'
      + '<p>The person who did it becomes <code>{user}</code>, and because <code>{targetavatar}</code>, <code>{targetusername}</code>, <code>{targetfollowage}</code> and <code>{targetaccountage}</code> follow them too, a raid can put the raider\'s face on your overlay with no extra work. <code>{raiders}</code> is how many people they brought; <code>{amount}</code> covers bits cheered or subs gifted.</p>'
      + '<h3>Welcoming First-Time Chatters</h3>'
      + '<p>Tick <strong>Someone chats for the first time this stream</strong> and the command runs once for each viewer, the first time they say anything. Their name is <code>{user}</code>, so a chat message like <code>Welcome in {user}!</code> greets them. It resets when you start a new stream (a quick reconnect counts as the same stream), and you and anyone on your ignore list are skipped.</p>'
      + '<h3>Ad Breaks</h3>'
      + '<p>The same list has three ad triggers: <strong>Ads are coming up</strong>, <strong>Ads start</strong> and <strong>Ads finish</strong>. They are separate on purpose, so you can warn chat, say something as the break begins, and welcome people back — or use only the one you want.</p>'
      + '<p><code>{adduration}</code> is how many seconds the break runs for. <code>{adnextin}</code> is how long until it starts, which only means anything on the warning.</p>'
      + '<p>Tick <strong>Ads are coming up</strong> and a box appears under it: <strong>Run it … seconds before the ad starts</strong>. There is one ad schedule, so that timing is shared by every command.</p>'
      + '<p>Two things worth knowing, both down to what Twitch does and does not tell an app. Twitch has no “an ad is coming” event, so SPARK watches your ad schedule instead — if you snooze a break after the warning has already gone out, chat has been told about an ad that is no longer coming. And nothing reports that a break has ended, so <strong>Ads finish</strong> is worked out from the start time plus the length Twitch reported. A break you cut short by hand will finish a little late.</p>'
      + '<p>These need a newer Twitch permission. If a warning appears at the top of the tab, go to <strong>Settings</strong>, click <strong>Log out</strong>, then connect again — a plain reconnect reuses the old permissions.</p>'
      + '<p>Nobody types anything for these, so cooldowns and permission do not apply. The starter pack includes a ready-made <code>!raidthanks</code> that thanks the raider in chat and shows their picture on stream.</p>'
      + '<h3>When A Command Is Active</h3>'
      + '<p><strong>Active</strong> can limit a command to while you are live, or while you are offline. <strong>Only in these categories</strong> limits it to certain games — comma separated, matched loosely, so "zelda" catches "The Legend of Zelda". A command that is out of season stays silent rather than replying with an excuse.</p>'
      + '<h3>Testing</h3>'
      + '<p>Pick a role, optionally type what a viewer would put after the command, and hit <strong>Run test</strong>. It runs the real permission and condition checks, so it will tell you it was blocked and why — no need to go and find an actual subscriber to try it.</p>'
      + '<h3>Adding Commands From Chat</h3>'
      + '<ul>'
      + '<li><code>!addcom !discord Join us at ...</code> creates a simple command.</li>'
      + '<li><code>!editcom !discord new text</code> changes what it says, keeping any sound or other actions.</li>'
      + '<li><code>!delcom !discord</code> removes it.</li>'
      + '<li>Mods and you only. These run the same name check as the app, so trying to claim <code>!sr</code> gets the same clear explanation in chat.</li>'
      + '</ul>'
      + '<h3>Name Clashes</h3>'
      + '<p>If you type a command that another part of SPARK already owns — <code>!sr</code>, <code>!task</code>, a timer command, a counter, a goal bar, a Dates command — the box turns red and tells you exactly what is using it. The name will not save until you pick a free one.</p>'
      + '<h3>Variables</h3>'
      + '<p>A variable is a placeholder. You type one into a box and SPARK swaps it for the real thing when the command runs. Type <code>Thanks for the follow, {user}!</code> and chat sees <em>Thanks for the follow, DaveTheStreamer!</em></p>'
      + '<p>There are a lot of them, so the full list sits behind <strong>Variables you can use</strong> under the actions. They are grouped by what they are about, and each one shows what it turns into.</p>'
      + '<p>The ones you will use most: <code>{user}</code> for who ran the command, <code>{args}</code> for whatever they typed after it, plus <code>{uptime}</code>, <code>{game}</code>, <code>{followers}</code> and <code>{song}</code>.</p>'
      + '<p><strong>Shoutouts work on their own.</strong> A few variables follow the name the viewer typed: <code>{targetusername}</code>, <code>{targetavatar}</code>, <code>{targetfollowage}</code> and <code>{targetaccountage}</code>. So if someone types <code>!so CoolViewer42</code>, <code>{targetavatar}</code> is CoolViewer42\'s picture. If nobody was named, they fall back to whoever ran the command, so a plain <code>!followage</code> still shows that person\'s own.</p>'
      + '<p><strong>Watch out for this one.</strong> <code>{user}</code> is whoever <em>ran</em> the command. If your mod types <code>!so CoolViewer42</code> then <code>{user}</code> is your mod, not CoolViewer42. For the person being shouted out, use <code>{targetusername}</code>. The built-in <code>!so</code> already does this correctly, so it is a safe thing to copy.</p>'
      + '<p>Use <code>{targetusername}</code> rather than <code>{arg1}</code> for this. <code>{arg1}</code> gives you exactly what was typed, so <code>!so @CoolViewer42</code> would put the @ into your link and break it. <code>{targetusername}</code> asks Twitch for the real name, and it also still works on a raid, where nobody typed anything at all.</p>'
      + '<p>The preview under each box always shows what chat will get, so you never have to guess.</p>'
      + '<h3>Auto Messages</h3>'
      + '<ul>'
      + '<li>Rotating messages SPARK posts on its own — the classic "follow me on…" plug.</li>'
      + '<li>Set how often it posts, and optionally require a minimum number of chat lines since the last one so it stays quiet in a dead chat.</li>'
      + '<li>By default nothing posts while you are offline.</li>'
      + '</ul>'
      + '<h3>Announcements Permission</h3>'
      + '<p>Announcements need a newer Twitch permission. If you connected before SPARK asked for it, a warning appears at the top of this tab. Go to <strong>Settings</strong>, click <strong>Log out</strong>, then connect again — a plain reconnect reuses the old permissions, so the full log out is the part that matters. Chat messages and sounds work either way.</p>'
      + '<h3>Italics</h3>'
      + '<p>There is no <code>/me</code> option: Twitch\'s message API drops anything starting with a slash. Use an announcement when you want a message to stand out.</p>'
  },
  credits: {
    title: 'Credits',
    html: '<h3>Overview</h3>'
      + '<p>End-of-stream rolling credits, like a movie. Only viewers who actually chatted are included, grouped into Moderators, VIPs, Subscribers, Followers, Viewers, and a free-text Special Thanks section.</p>'
      + '<h3>Sections</h3>'
      + '<ul>'
      + '<li>Toggle any section on/off, rename its heading, and reorder sections in <strong>Section Order</strong>.</li>'
      + '<li>If a chatter qualifies for more than one section (e.g. Mod + Sub), <strong>Role Priority</strong> decides which one they show up in.</li>'
      + '<li>Use <strong>Manually add names</strong> on any section to include someone who didn\'t chat, and the <strong>Exclude List</strong> to filter out bots or anyone else.</li>'
      + '<li><strong>Special Thanks</strong> is free text, not tied to chat at all.</li>'
      + '</ul>'
      + '<h3>Styling</h3>'
      + '<p>Pick a style preset then customise colours, fonts, and sizes per section, plus scroll direction/speed, background, avatars, and an optional music bed. Save your own presets and update them anytime.</p>'
      + '<h3>Session</h3>'
      + '<p>The chatter list resets automatically the first time SPARK connects to Twitch after launch, or manually via <strong>Reset Session</strong>. Use <strong>Preview (sample names)</strong> to test styling before your chatter list has built up.</p>'
      + '<h3>OBS Overlay</h3>'
      + '<p>Copy the <strong>Overlay URL</strong> and add it as a Browser Source in OBS, then click <strong>Play Credits</strong> when you\'re ready to run them (e.g. at the end of stream).</p>'

      + '<h3>End-of-stream recap</h3>'
      + '<p>The card at the top of this tab. While you are live SPARK keeps track of new followers, subs, bits, raids, song requests played and who chatted most. When the stream ends it can show you the recap, post a thank-you in chat, and it keeps a history under <strong>Past recaps</strong>. <strong>Copy for Discord</strong> copies a ready-to-paste summary. A stream that drops and comes back within 5 minutes counts as the same stream.</p>'
  },
  quotes: {
    title: 'Quotes',
    html: '<h3>Overview</h3>'
      + '<p>Save the best things said on stream. Every quote gets a number, and the game and date are saved with it.</p>'
      + '<h3>Chat commands</h3>'
      + '<ul>'
      + '<li><code>!quote</code> shows a random quote.</li>'
      + '<li><code>!quote 12</code> shows quote number 12.</li>'
      + '<li><code>!quote chicken</code> shows a quote with that word in it. If several match, one is picked at random. Several words must all match.</li>'
      + '<li><code>!addquote text</code> adds a quote. Who can use it is set with the checkboxes.</li>'
      + '<li><code>!editquote 12 new text</code> and <code>!delquote 12</code> are for mods and you only.</li>'
      + '</ul>'
      + '<h3>Quote format</h3>'
      + '<p>The <strong>Quote format</strong> box decides how a quote looks in chat. Write it however you like and use these to fill in the details:</p>'
      + '<ul>'
      + '<li><code>{number}</code> the quote number</li>'
      + '<li><code>{quote}</code> what was said</li>'
      + '<li><code>{game}</code> the game when it was saved</li>'
      + '<li><code>{date}</code> the date it was saved</li>'
      + '<li><code>{user}</code> whoever typed !quote</li>'
      + '</ul>'
      + '<p>For example <em>📜 Quote #{number}: "{quote}" — {game}, {date}</em>. If a quote has no game or date saved, that part is left out along with the comma or dash in front of it, so there are no empty gaps. The game and date are saved with every quote, so adding them to the format later works for older quotes too. The game is whatever category your channel is set to when the quote is added.</p>'
      + '<h3>Editing and exporting</h3>'
      + '<p>Click into any quote, game or date in the list to change it. <strong>Export CSV</strong> saves the whole list as a file that opens in Excel or Google Sheets. Deleted numbers are not reused, so quote #12 always means the same quote.</p>'
      + '<h3>Importing</h3>'
      + '<p><strong>Import</strong> reads a Mix It Up quote export (.txt) or a file made with Export CSV. Into an empty list the original numbers are kept, so a quote viewers know as #206 is still #206. The game and date come across too, wherever Mix It Up saved them. If you already have quotes, SPARK asks whether to replace them or add the new ones after yours. Undo works for a few seconds after either.</p>'
  },
  dates: {
    title: 'Dates',
    html: '<h3>Overview</h3>'
      + '<p>Viewers save their own birthdays and other dates from chat, and you keep countdowns to things coming up, like a game update or a special stream.</p>'
      + '<h3>Date types</h3>'
      + '<p>Birthday and Anniversary are set up to start with. Add your own with <strong>Add a date type</strong>. Each type has a command word, and that word gives viewers four commands. For a command word of <code>birthday</code>:</p>'
      + '<ul>'
      + '<li><code>!addbirthday Oct 17</code> saves your date. Add the year, like <code>Oct 17 1990</code>, to show your age.</li>'
      + '<li><code>!editbirthday</code> does the same thing, for anyone who tries that first.</li>'
      + '<li><code>!birthday</code> shows your date and how many days are left. <code>!birthday dave</code> checks someone else.</li>'
      + '<li><code>!delbirthday</code> removes your date.</li>'
      + '</ul>'
      + '<p>Mods can put <code>@name</code> first to set or remove a date for someone else, like <code>!addbirthday @dave Oct 17</code>.</p>'
      + '<p><strong>Show age</strong> adds the age, or the number of years, when a year was given. The year is saved either way.</p>'
      + '<p><strong>Say something on the day</strong> sends your message the first time that viewer chats on their day, once per day. <code>{user}</code> is their name and <code>{age}</code> their age, if they gave a year.</p>'
      + '<h3>How dates are read</h3>'
      + '<p>SPARK understands <em>Oct 17</em>, <em>October 17th</em>, <em>17 Oct</em>, <em>17th of October 1990</em>, <em>10/17/1990</em> and <em>1990-10-17</em>. A date like <em>03/04</em> could be March 4 or April 3, so SPARK asks for the month name instead of guessing. A February 29 birthday counts as February 28 in years without one.</p>'
      + '<h3>Countdowns</h3>'
      + '<p>Add a name, a date and an optional time. Chat uses <code>!release</code> to see the next one coming up, or <code>!release coral</code> to find the soonest countdown with that word in its name. Upper or lower case does not matter. You can change the command name.</p>'
      + '<p><strong>After the date passes</strong> decides what happens next: <strong>Say it\'s out</strong> replies that it is out now, or <strong>Stop answering for it</strong> leaves it out of the replies.</p>'
      + '<h3>Saved dates</h3>'
      + '<p>Everyone\'s dates, soonest first. Click into a date to change it, or add one for a viewer yourself. <strong>Coming up</strong> at the top lists dates and countdowns in the next 7 days. Saved dates belong to your channel, so switching profiles leaves them as they are.</p>'
  },
  diy: {
    title: 'D.I.Y Widgets',
    html: '<h3>Overview</h3>'
      + '<p>Build your own chat, alert and hype train overlays right here. Add a widget, style it with the visual Designer or with your own CSS, then copy its link into OBS. Everything runs on your live Twitch chat and events inside SPARK.</p>'
      + '<h3>Starting looks</h3>'
      + '<p>Each widget type comes with a few ready-made styles. Pick one as a starting point and edit the CSS underneath, or use one as-is. If you have already changed the CSS yourself, SPARK asks before replacing it.</p>'
      + '<h3>Hype train</h3>'
      + '<ul>'
      + '<li>Twitch shows hype train progress on your channel page but <strong>not on your stream</strong>, so anyone watching fullscreen or on a phone cannot see it. This widget fills that gap.</li>'
      + '<li>It is fully automatic — Twitch tells SPARK when one starts, progresses and ends. There is nothing to press.</li>'
      + '<li>Shows the level, a bar to the next level and the countdown before it expires. <strong>Naming the top contributor is optional and off by default</strong>, since not everyone wants their name on stream.</li>'
      + '<li>SPARK adds classes you can style against: <code>.levelup</code> for the moment a new level is hit, and <code>.end</code> for the summary.</li>'
      + '<li>Hype trains only happen every so often, so use <strong>demo mode</strong> in the preview to style it — that runs a fake train on a loop.</li>'
      + '<li>If you open SPARK part way through a real hype train, it picks up the one already running rather than waiting for the next.</li>'
      + '</ul>'
      + '<h3>Adding a widget</h3>'
      + '<p>Click <strong>+ Chat widget</strong>, <strong>+ Alert widget</strong> or <strong>+ Hype train widget</strong>. Each one you add gets its own overlay URL. Use <strong>Edit</strong> to open it, <strong>Duplicate</strong> to copy one and try a variation, and the preview on the right runs demo traffic so you can style without waiting for real activity.</p>'
      + '<h3>Designer or Custom CSS</h3>'
      + '<p>Every widget has two modes and you can switch any time. What you set in one mode does not change the other.</p>'
      + '<ul>'
      + '<li><strong>Designer</strong> gives you colour pickers and sliders for background, opacity, text colour, accent colour, corners, padding, font size, glow, drop shadow, plus entrance and exit animations with a speed.</li>'
      + '<li><strong>Custom CSS</strong> lets you write your own styles. Each widget lists the class names you can target. For chat you can style each chatter level on its own with <code>.msg.role-sub</code>, <code>.msg.role-vip</code>, <code>.msg.role-mod</code>, and the rest.</li>'
      + '<li><strong>Copy my design as CSS</strong> turns your current Designer look into editable CSS and switches you to Custom CSS.</li>'
      + '</ul>'
      + '<h3>Chat options</h3>'
      + '<ul>'
      + '<li><strong>Scroll direction</strong> sets which way chat moves and where new messages appear.</li>'
      + '<li><strong>Name styling</strong> lets you give each role an icon (an emoji or an image), a custom colour, and a glow. Tick <strong>CC</strong> to turn the custom colour on for that role. Leave CC off and that viewer keeps their normal Twitch colour.</li>'
      + '<li><strong>Show events in chat</strong> puts follows, subs, and raids into the chat as highlighted lines. You can word each one and style the highlight.</li>'
      + '<li><strong>Tilt</strong> leans messages for a scattered look, with an option to alternate the angle.</li>'
      + '<li><strong>Gradient background</strong> fades the sides of each message.</li>'
      + '<li><strong>Gap</strong>, <strong>Max messages kept</strong>, and <strong>Hide after</strong> set the spacing, how many messages stay on screen, and whether old ones fade out on a timer. Chat scrolls off the top and old messages are removed so it never fills memory.</li>'
      + '<li><strong>Single-line messages</strong> cuts long messages off with ... instead of wrapping, and <strong>Max message width</strong> sets where that happens.</li>'
      + '<li><strong>Chat extras</strong> adds the same extras the Chat overlay has: the "Replying to" bar, first-time chatter tags, profile pictures, real Twitch badges, pronouns, 7TV, BTTV and FFZ emotes, big and gigantified emotes, GIFs, and the message effects (ALL CAPS shaking, ?! jolting, gg sparkles and the rest). Each one only shows up when its switch is on, and each has a starting look. In Custom CSS, <strong>Add the extras guide to my CSS</strong> puts a list of every class name at the bottom of your CSS, with example rules you can switch on by taking off their comment marks.</li>'
      + '<li>Anyone in your Settings ignore list never shows, so bots stay out.</li>'
      + '</ul>'
      + '<h3>Alert options</h3>'
      + '<ul>'
      + '<li><strong>Show these alerts</strong> picks which of Follow, Sub, Bits, and Raid this box shows. Make separate boxes for different events if you want.</li>'
      + '<li><strong>Alert text</strong> lets you write the Title and Message for each event. Use {name} and {amount} and they fill in automatically.</li>'
      + '<li><strong>On screen</strong> sets how many seconds an alert stays before it leaves.</li>'
      + '<li><strong>Sound</strong> plays a file you pick the moment the alert fires. Any length works.</li>'
      + '</ul>'
      + '<h3>Testing and OBS</h3>'
      + '<p>Use the <strong>Test</strong> buttons to fire a message or alert on the preview and on your live overlay. When you like it, copy the widget <strong>URL</strong> and add it as a Browser Source in OBS.</p>'
  },
  master: {
    title: 'Master Overlay',
    html: '<h3>Overview</h3>'
      + '<p>One browser source that shows several tools at once: wheel, giveaway, timers, tasks, pomodoro, goals, check-ins, now playing, chat, counters, the song queue, credits and your D.I.Y widgets. Add it in your streaming software at the stream size you picked (1080p, 1440p or 4K), and arrange everything from this tab.</p>'
      + '<h3>More than one</h3>'
      + '<p>Click <strong>+ New</strong> to make another Master Overlay, with its own tools, layout and URL. Put a different one in each scene. <strong>Make a copy</strong> starts a new one from the one you are on. The first one keeps the plain URL, so setups from before keep working.</p>'
      + '<h3>Arranging the boxes</h3>'
      + '<ul>'
      + '<li>Tick a tool on the left to put its box on the picture.</li>'
      + '<li>Drag a box to move it. Drag the square on its corner to resize it.</li>'
      + '<li>Boxes snap to the centre and edges of the stream and to the edges and centres of other boxes. A pink line shows what it snapped to. Hold <strong>Alt</strong> while dragging to place it freely.</li>'
      + '<li>Click a box, then use the <strong>arrow keys</strong> to move it 1 px at a time, or 5 px with <strong>Shift</strong> held.</li>'
      + '<li>Tick <strong>Centre lines</strong> above the picture to see the middle of the stream.</li>'
      + '<li>Click a box to type its exact position and size instead.</li>'
      + '<li>Boxes can go past the edge of the stream, for a box that should sit partly off screen. If one gets lost, click <strong>↺</strong> beside its name to bring it back on screen.</li>'
      + '</ul>'
      + '<h3>One box per part</h3>'
      + '<p>Goals, Check-ins, Chat, Counters and D.I.Y widgets come in parts. Click <strong>Pick</strong> beside one to choose its parts, and each part you tick gets its own box: one per goal bar, one per counter, First Claim apart from the check-in cards, or one of your chat boxes. The first choice in Goals, Check-ins and Counters puts every part in one box, the way it has always worked.</p>'
      + '<h3>Off on stream</h3>'
      + '<p>An overlay switched off in Settings, or with the overlay chat command, shows <strong>Off on stream</strong> in the list and is dimmed on the picture. It stays hidden on stream until it is switched back on. Click the label to switch it on.</p>'
      + '<h3>Which box is in front</h3>'
      + '<p>Drag a tool up or down the list by its grip. The top of the list is in front, so it covers anything below it where boxes overlap.</p>'
      + '<h3>Shadows cut off</h3>'
      + '<p>A box only shows what fits inside it, so a drop shadow that reaches past the edge gets cut off. Click the box and tick <strong>Leave room for shadows</strong> to give it some extra room on every side.</p>'
      + '<p>Changes show on stream straight away. The first time, SPARK copies the layout your Master Overlay already had, so nothing moves.</p>'
  },
  broadcast: {
    title: 'Broadcast',
    html: '<h3>Overview</h3>'
      + '<p>The things you would otherwise open twitch.tv for while you are live: your title and category, chat with moderation, and quick actions.</p>'
      + '<h3>Stream Info</h3>'
      + '<ul>'
      + '<li>Edit your <strong>title</strong>, <strong>category</strong> and <strong>tags</strong>, then click <strong>Apply to Twitch</strong>. Nothing is sent until you do.</li>'
      + '<li>The category box searches Twitch as you type — pick from the results rather than typing the name exactly.</li>'
      + '<li><strong>Your recent categories</strong> shows the last 8 categories you applied. One click picks one. <strong>Clear</strong> empties the list.</li>'
      + '<li><strong>Tags follow the category</strong> (on by default): picking a category puts back the tags you last applied with it. Your title is not touched. Untick it to keep your tags when you change category.</li>'
      + '<li>Tags cannot contain spaces, so any you type are removed. Twitch allows 10 tags of 25 characters each.</li>'
      + '<li>A dot on the Apply button means you have unsaved changes. <strong>Revert</strong> puts everything back to what Twitch currently has.</li>'
      + '</ul>'
      + '<h3>Presets</h3>'
      + '<p>A preset stores the title, category and tags <em>together</em>. Set the three fields how you want them, name it and click <strong>Save current</strong>. Loading it later fills all three in at once — handy when you switch games mid-stream.</p>'
      + '<p>Loading a preset does not send anything to Twitch. You still press <strong>Apply</strong>, so you get a chance to tweak the title first. Tick <strong>Send to Twitch as soon as I load a preset</strong> and the button becomes <strong>Load &amp; apply</strong>, which sends it straight away.</p>'
      + '<p>Saving under a name you have already used replaces that preset instead of adding a second one.</p>'
      + '<h3>Stream Marker</h3>'
      + '<p>Drops a bookmark at the current moment so you can jump straight to it when editing the VOD later. Only works while you are live.</p>'
      + '<h3>Status</h3>'
      + '<p>Shows whether you are live, how long for, your viewer count, and when your next ad break is due. The ad readout is information only — every ad trigger lives in the <strong>Commands</strong> tab.</p>'
      + '<h3>Chat</h3>'
      + '<ul>'
      + '<li>Hover a message for <strong>Delete</strong>, a 10-minute timeout, <strong>Ban</strong> and <strong>Pin</strong>.</li>'
      + '<li>Those buttons are hidden on your own messages and your mods\' — Twitch refuses to delete or time out either.</li>'
      + '<li>Timing someone out strikes through their other messages too, matching what Twitch does on its side.</li>'
      + '<li>Click a <strong>name</strong> for mod, VIP, whisper and timeout.</li>'
      + '<li>Chat only scrolls itself when you are already at the bottom, so reading back is never yanked away.</li>'
      + '<li><strong>Clear view</strong> empties this list only. Nothing is deleted on Twitch.</li>'
      + '</ul>'
      + '<h3>Raid and Shoutout</h3>'
      + '<p>Type a channel name and pick one. Raiding starts Twitch\'s 90-second countdown rather than moving people immediately, and a link to cancel it appears underneath.</p>'
      + '<p>Twitch limits shoutouts to one every 2 minutes, and one per channel per hour. Both of you have to be live.</p>'
      + '<h3>Polls and Predictions</h3>'
      + '<ul>'
      + '<li>Only one of each can run at a time — that is Twitch\'s rule, not SPARK\'s.</li>'
      + '<li>While one is running you get live results in place of the form.</li>'
      + '<li><strong>Templates</strong> save the question, the answers and the timer together, so a poll you run every stream is one click instead of retyping it.</li>'
      + '<li>Predictions can be <strong>locked</strong> (no more entries, not yet paid out) before you pick a winner. <strong>Refund everyone</strong> cancels and returns the points.</li>'
      + '</ul>'
      + '<h3>Chat Mode and Ads</h3>'
      + '<ul>'
      + '<li><strong>Emote only</strong>, <strong>Subs only</strong> and <strong>Followers only</strong> are toggles — gold means on. They show their current state when you open the tab, including changes you made from Twitch itself.</li>'
      + '<li><strong>Followers-only</strong> can require a <em>minimum follow age</em> — how long someone must already have been following before they may chat. "Any follower" lets a brand-new follower talk straight away; "10 minutes" makes them wait. Follow-and-spam bots follow and post immediately, so even a short wait stops most of them. Changing it while the mode is on applies right away.</li>'
      + '<li><strong>Clear chat history</strong> wipes chat for everyone watching and cannot be undone, so it asks first.</li>'
      + '<li>Ad lengths run from 30 seconds to 3 minutes. Ads need you to be live and an affiliate or partner, and Twitch enforces a cooldown between breaks — the message tells you when the next one is allowed.</li>'
      + '<li><strong>Snooze</strong> pushes your next automatic ad back 5 minutes. You get a limited number per stream.</li>'
      + '</ul>'
      + '<h3>Layout</h3>'
      + '<p>Drag the bar between chat and the actions below it to resize them. Each action section collapses by clicking its heading — a shut section still shows a tag when something is running, such as a poll or emote-only chat. SPARK remembers both.</p>'
  },
  settings: {
    title: 'Settings',
    html: '<h3>Updates</h3>'
      + '<p>SPARK checks GitHub for a new release shortly after it starts, and shows you what changed if there is one. <strong>Not now</strong> hides that version until the next one comes out.</p>'
      + '<p><strong>Check for updates</strong> in the About card asks straight away and tells you the result either way — including the reason if it could not ask, such as being offline or GitHub temporarily limiting how often it will answer.</p>'
      + '<h3>Accent colour</h3>'
      + '<p>Pick the colour SPARK itself uses: Violet, Teal, Rose, Amber, Ice or Lime, or <strong>Your own</strong> to choose any colour. It applies straight away.</p>'
      + '<ul>'
      + '<li>Your overlays are not touched. What goes out on stream stays exactly as you designed it, because those are your colours rather than SPARK\'s.</li>'
      + '<li>The accent colour is saved with the profile you are on, so each setup can have its own.</li>'
      + '</ul>'
      + '<h3>Profiles</h3>'
      + '<p>A profile is a whole SPARK setup saved under a name. Keep one for a quiet stream with almost nothing running, one for co-working, one with everything switched on, and swap between them instead of rebuilding your setup each time.</p>'
      + '<ul>'
      + '<li>The profile you are on is the one you are editing. Every change you make anywhere in SPARK saves into it as you go, so there is no separate save step and nothing to forget.</li>'
      + '<li><strong>Add copy of current</strong> makes a new profile that starts out identical to how SPARK is set up right now. This is usually what you want, since you can then trim it down.</li>'
      + '<li><strong>Add empty</strong> starts a profile at the defaults, as though SPARK were freshly installed.</li>'
      + '<li><strong>Switch to</strong> loads that profile. <strong>Duplicate</strong> copies one so you can make a variation. <strong>Rename</strong> and <strong>✕</strong> do what they say.</li>'
      + '<li>You cannot delete the profile you are on, or the last one left.</li>'
      + '</ul>'
      + '<h3>What a profile remembers</h3>'
      + '<p>Nearly everything: your wheel lists, giveaway setup, timers and auto timers, tasks, goals, check-in configs, song request settings, chat and credits styling, counters, D.I.Y widgets, which tools are switched on under Tool Availability, and which tools appear on the master overlay.</p>'
      + '<h3>What every profile shares</h3>'
      + '<p>Some things follow you rather than the setup, so switching never disturbs them:</p>'
      + '<ul>'
      + '<li>Your Twitch connection, so a switch never signs you out.</li>'
      + '<li>Check-in counts, so a regular\'s total never appears to jump around.</li>'
      + '<li>The credits chatter history for the stream you are on.</li>'
      + '<li>The bot and user ignore list.</li>'
      + '</ul>'
      + '<h3>Switching</h3>'
      + '<p>Switching restarts the SPARK window, which takes a second or two. Your overlays in OBS reconnect on their own, though they will blink as they do. Timers and pomodoro sessions come back the same way they would after any restart, following their auto-resume settings.</p>'
      + '<p>Nothing is lost when you switch. The setup you are leaving is saved into its own profile before the new one loads.</p>'
      + '<h3>Tool Availability</h3>'
      + '<p>Turn a tool off and it stops answering chat commands and channel point redeems. Viewers who try get the message you set next to it. Changes save the moment you tick a box.</p>'
      + '<p>Redeems still spend the viewer\'s points even when the tool is off, so disable the reward in your Twitch dashboard too if you want it fully stopped.</p>'
      + '<h3>Overlays on Stream</h3>'
      + '<p>Untick an overlay to hide it on stream. It stays in OBS and on your Master Overlays, and comes straight back when you tick it again. SPARK\'s own previews still show it, so you can keep styling it. <strong>All on</strong> and <strong>All off</strong> switch every overlay at once.</p>'
      + '<p>Chat can switch them too: <code>!overlay goals off</code>, <code>!overlay goals on</code>, or <code>!overlay all off</code>. The names to use are listed under the command box. <strong>Who can use it</strong> can be Broadcaster only, Mods, VIPs, Subs, Followers or Everyone, and each choice also lets in everyone above it. You can rename the command, and untick <strong>Reply in chat</strong> to switch quietly.</p>'
      + '<h3>Command Manual</h3>'
      + '<p><strong>Copy Manual</strong> copies every chat command SPARK answers to as a list ready to paste into Discord, grouped into Everyone, Followers, Subscribers, VIPs, Mods and Broadcaster. It includes the built-in commands from every tab and your own commands from the Commands tab.</p>'
      + '<p>Pick <strong>Only commands that are switched on</strong> to leave out tools turned off under Tool Availability and commands you have switched off, or <strong>All commands</strong> to list everything.</p>'
      + '<p>Your own commands show the <strong>What it does</strong> line from the Commands tab, so fill that in for each one. Commands that only run on their own, like a raid thank-you, are left out unless they have a What it does line.</p>'
      + '<p>A Discord message holds 2000 characters. If the manual is longer it is split, and you get a button for each part to paste one after the other.</p>'
      + '<h3>Backup and Restore</h3>'
      + '<p>Export writes a file holding your lists, goals, check-in counts and settings, including every profile. Twitch tokens are left out, so on a new machine you reconnect once and everything else is already there.</p>'
  }
};

function initHelpSystem() {
  var modal = document.getElementById('helpModal');
  var body  = document.getElementById('helpBoxBody');
  var title = document.getElementById('helpBoxTabName');
  document.getElementById('helpBoxClose').addEventListener('click', function() {
    modal.classList.remove('open');
  });
  modal.addEventListener('click', function(e) {
    if (e.target === modal) modal.classList.remove('open');
  });
  window.showHelp = function(tabId) {
    var cfg = HELP_CONTENT[tabId];
    if (!cfg) return;
    title.textContent = cfg.title;
    body.innerHTML = cfg.html;
    modal.classList.add('open');
  };
  // Help buttons carry data-help="<tab>" instead of an inline onclick, which
  // the window's security policy does not allow.
  document.addEventListener('click', function(e) {
    var b = e.target.closest && e.target.closest('[data-help]');
    if (b) window.showHelp(b.dataset.help);
  });
}

// ── Startup notice and security-policy reports ────────────────────────────────
function showNoticeBanner(msg){
  const banner = document.getElementById('noticeBanner');
  if(!banner) return;
  banner.querySelector('.msg').textContent = msg;
  banner.classList.add('on');
  const x = document.getElementById('noticeBannerX');
  if(x) x.addEventListener('click', () => banner.classList.remove('on'));
}

// The window's Content Security Policy blocks anything SPARK did not expect to
// load. A block is silent in a release build, so each one is reported once as
// a toast and in the diagnostics log, with the address that was refused.
function initCspReports(){
  const seen = new Set();
  const report = (v) => {
    const key = v.directive + ' ' + v.uri;
    if(seen.has(key)) return;
    seen.add(key);
    slog('csp', 'blocked ' + v.uri + ' (' + v.directive + ')');
    toast('SPARK blocked something it did not expect to load:\n' + (v.uri || 'inline content') + ' (' + v.directive + ')\nIf a feature stopped working, please report this message.', 'warn', 12000);
  };
  (window.__spkCsp || []).forEach(report);
  window.__spkCspReport = report;
}

// Runs one tab's start-up on its own. A tab that throws shows its own error
// in place of its content instead of taking the whole app down with it.
async function initTab(id, fn){
  try{
    await fn();
  }catch(err){
    console.error('[' + id + '] init failed:', err);
    slog('boot', id + ' init failed: ' + (err && err.stack ? err.stack : err));
    const pane = document.getElementById('pane-' + id);
    if(pane){
      const box = document.createElement('div');
      box.style.cssText = 'padding:30px;color:var(--warn-ink);background:var(--warn-bg);border-radius:10px;margin:20px;max-width:760px';
      const h = document.createElement('div');
      h.style.cssText = 'font-weight:700;margin-bottom:8px';
      h.textContent = 'This tab failed to load. The rest of SPARK is working.';
      const pre = document.createElement('pre');
      pre.style.cssText = 'white-space:pre-wrap;font-size:.78rem;margin:0';
      pre.textContent = err && err.stack ? err.stack : String(err);
      box.append(h, pre);
      pane.prepend(box);
    }
  }
}

// ── Update check ─────────────────────────────────────────────────────────────
// The request itself lives in Rust (check_for_update), like every other remote
// call in SPARK: a fetch() from inside the webview to a third-party site does
// not work reliably here.
//
// Rust returns either a result or a real error string, so nothing fails
// silently any more.

let lastUpdateInfo = null;

// The release notes are GitHub-flavoured markdown. Rather than pull in a parser
// for what is a handful of tags, this covers the subset a changelog actually
// uses — headings, bullets, bold, inline code — and ESCAPES everything first,
// so nothing in a release body can inject markup.
function renderNotes(md){
  const esc = t => t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const inline = t => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

  const out = [];
  let inList = false;
  const closeList = () => { if(inList){ out.push('</ul>'); inList = false; } };

  String(md || '').split(/\r?\n/).forEach(raw => {
    const line = raw.trim();
    if(!line){ closeList(); return; }

    const h = line.match(/^#{1,6}\s+(.*)$/);
    if(h){ closeList(); out.push('<h3>' + inline(h[1]) + '</h3>'); return; }

    const li = line.match(/^[-*]\s+(.*)$/);
    if(li){
      if(!inList){ out.push('<ul>'); inList = true; }
      out.push('<li>' + inline(li[1]) + '</li>');
      return;
    }

    closeList();
    out.push('<p>' + inline(line) + '</p>');
  });
  closeList();
  return out.join('') || '<p>No notes were attached to this release.</p>';
}

function showWhatsNew(info){
  const box = document.getElementById('whatsNew');
  if(!box) return;
  lastUpdateInfo = info;
  document.getElementById('wnVersion').textContent = info.name || ('SPARK v' + info.latest);
  document.getElementById('wnBody').innerHTML = renderNotes(info.notes);
  box.classList.add('open');
}

function hideWhatsNew(){
  const box = document.getElementById('whatsNew');
  if(box) box.classList.remove('open');
}

function openUrl(url){
  if(!url) return;
  try{
    if(window.__TAURI__.opener) window.__TAURI__.opener.openUrl(url);
    else window.open(url, '_blank');
  }catch(_){ window.open(url, '_blank'); }
}

function wireWhatsNew(){
  const box = document.getElementById('whatsNew'); if(!box) return;
  document.getElementById('wnClose')?.addEventListener('click', hideWhatsNew);
  document.getElementById('wnLater')?.addEventListener('click', () => {
    // Remembered per version, so dismissing 0.9.1 does not also hide 0.9.2.
    if(lastUpdateInfo){
      store.settings.updateDismissed = lastUpdateInfo.latest;
      invoke('save_app_settings', { data: store.settings }).catch(()=>{});
    }
    hideWhatsNew();
  });
  document.getElementById('wnGet')?.addEventListener('click', () => {
    openUrl(lastUpdateInfo && (lastUpdateInfo.url || lastUpdateInfo.page));
    hideWhatsNew();
  });
  box.addEventListener('mousedown', e => { if(e.target === box) hideWhatsNew(); });
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && box.classList.contains('open')) hideWhatsNew();
  });
}

// force = the Settings button. It ignores a previous "Not now" and always
// reports back, including when there is nothing to report.
export async function checkForUpdate(force){
  try{
    const info = await invoke('check_for_update');
    if(!info.update){
      return { ok:true, update:false, message:'You are on the latest version (v' + info.current + ').' };
    }
    const dismissed = store.settings && store.settings.updateDismissed;
    if(!force && dismissed === info.latest){
      return { ok:true, update:true, message:'v' + info.latest + ' is available.' };
    }
    showWhatsNew(info);
    return { ok:true, update:true, message:'v' + info.latest + ' is available.' };
  }catch(e){
    // A real reason now, not silence.
    return { ok:false, update:false, message:String(e) };
  }
}

// ── Boot ──────────────────────────────────────────────────────────────────────
async function boot(){
  // Saves are held while a profile switch or restore replaces the setup; the
  // reload that finishes it has just happened.
  await invoke('release_saves').catch(()=>{});
  const data = await invoke('load_all_data');
  store.wheel       = data.wheel       || {};
  store.giveaway    = data.giveaway    || {};
  store.timers      = data.timers      || { list:[] };
  store.tasks       = data.tasks       || { list:[], settings:{} };
  store.goals       = data.goals       || { bars:[] };
  store.checkins    = data.checkins    || { configs:[], firstClaim:{} };
  store.songrequest = data.songrequest || { cfg:{}, queue:[] };
  store.chat        = data.chat        || {};
  store.counters    = data.counters    || {};
  store.credits     = data.credits     || {};
  store.diy         = data.diy         || { widgets: [] };
  store.commands    = data.commands    || { commands:[], automessages:[], cfg:{} };
  store.broadcast   = data.broadcast   || {};
  store.settings    = data.settings    || {};
  store.quotes      = data.quotes      || {};
  store.dates       = data.dates       || {};
  store.recaps      = data.recaps      || {};
  store.notes       = data.notes       || {};
  store.twitch_tokens = data.twitch_tokens || {};
  initConnectBanner();

  // Settings is the source of truth for the theme. The <head> script has
  // already applied a cached copy to avoid a flash; this corrects it if the
  // two ever disagree, which happens the first time a profile with a different
  // theme is loaded.
  applyTheme(store.settings.theme, store.settings.accentCustom);

  // One-time migration: Chat's per-tab bot ignore list → global Settings list.
  // Idempotent (dedupes), so a failed save just retries next boot.
  if(!Array.isArray(store.settings.ignoreList)) store.settings.ignoreList = [];
  const legacyIgn = Array.isArray(store.chat.ignoreList) ? store.chat.ignoreList : [];
  if(legacyIgn.length){
    legacyIgn.forEach(u=>{
      const v = String(u||'').trim().toLowerCase();
      if(v && !store.settings.ignoreList.includes(v)) store.settings.ignoreList.push(v);
    });
    store.chat.ignoreList = []; // chat tab persists the cleared list on its next save
    invoke('save_app_settings', { data: store.settings });
  }

  const urls = await invoke('overlay_url');
  store.overlayUrls = urls;
  if(urls.portChangedFrom != null) showOverlayPortBanner(urls.portChangedFrom, Number(new URL(urls.master).port));

  // Fonts before any tab renders: built-in families load once for the whole app
  // instead of each tab requesting its own overlapping Google stylesheet, and
  // imported fonts come from the overlay server, whose URL was just read above.
  await initFonts();

  // Follower cache lives in Rust; Chat and Credits need a synchronous answer
  // per message, so they read an in-memory mirror of it. Fetch it once, before
  // either tab can receive a message.
  await loadFollowerMirror();

  // init help system before tabs so modal is ready
  initHelpSystem();

  initCspReports();
  invoke('take_startup_notice').then(m => { if(m) showNoticeBanner(m); }).catch(()=>{});

  // init each tab
  await initTab('settings', initSettings);
  // initTabChrome() runs before the data file is read, so it sees empty tool
  // toggles AND no saved sidebar layout. Apply both now that settings are in.
  applySavedTabLayout();
  refreshDisabledBanner();
  try{ initOverlaySwitch(); }catch(e){ slog('boot', 'overlay switch failed: ' + e); }
  await initTab('wheel', initWheel);
  await initTab('giveaway', initGiveaway);
  await initTab('timers', initTimers);
  await initTab('tasks', initTasks);
  await initTab('goals', initGoals);
  await initTab('checkins', initCheckins);
  await initTab('songrequest', initSongRequest);
  await initTab('chat', initChat);
  await initTab('counters', initCounters);
  await initTab('credits', initCredits);
  await initTab('diy', initDiy);
  // Last of the tabs: its chat handler should see a fully-populated store when
  // it checks for command collisions against Counters, Goals and the rest.
  await initTab('commands', initCommands);
  await initTab('broadcast', initBroadcast);
  await initTab('master', initMaster);
  await initTab('quotes', initQuotes);
  await initTab('dates', initDates);
  // The recap card sits at the top of the Credits tab, so it runs after it.
  await initTab('credits', initRecap);
  // Home last: it reads the recap above for bits, and its buttons drive the
  // Wheel and Broadcast tabs, so those should exist first. Its own fetches
  // run in the background.
  await initTab('home', initHome);
  // Settings has to be built first: the hotkey card goes into a slot there.
  await initTab('settings', initMarkers);
  try{ initLayouts(); }catch(e){ console.error('tab layouts:', e); }
  try{ initNotes(); }catch(e){ slog('boot', 'notes failed: ' + e); }

  // Scope check runs after every tab exists — "Reconnect now" jumps to Settings,
  // which has to be built by then. It waits on the connection status event, so
  // nothing here blocks on Twitch being reachable.
  initReauth();

  // global Twitch event forwarding
  await listen('twitch-status', ev=>{
    const d = ev.payload;
    if(d.connected) setHeaderStatus('on','Connected');
    else setHeaderStatus('err', d.error||'Disconnected');
    window.dispatchEvent(new CustomEvent('spark-twitch-status', {detail: d}));
  });
  // Dedupe redeems by redemption id — Twitch can redeliver an EventSub
  // notification. Keeps the last 200 ids.
  const seenRedemptions = new Set();
  await listen('twitch-redeem', ev=>{
    const rid = ev.payload && ev.payload.redemption_id;
    if (rid) {
      if (seenRedemptions.has(rid)) { console.warn('[redeem] duplicate dropped:', rid); return; }
      seenRedemptions.add(rid);
      if (seenRedemptions.size > 200) { const first = seenRedemptions.values().next().value; seenRedemptions.delete(first); }
    }
    window.dispatchEvent(new CustomEvent('spark-redeem', {detail: ev.payload}));
  });
  // In a Shared Chat, messages from the other streamers' channels arrive too.
  // They go out under their own name, which only the places that show chat
  // listen to, so nobody in another channel can run commands, enter a giveaway
  // or count toward your stream.
  await listen('twitch-chat', ev=>{
    const shared = ev.payload && ev.payload.from_shared;
    window.dispatchEvent(new CustomEvent(shared ? 'spark-chat-shared' : 'spark-chat', {detail: ev.payload}));
  });
  // A moderator deleted a message, timed out or banned someone, or cleared
  // chat. Overlays get this straight from Rust; the app window's own views
  // (Broadcast chat) listen for it here.
  await listen('twitch-chat-clear', ev=>{
    window.dispatchEvent(new CustomEvent('spark-chat-clear', {detail: ev.payload}));
  });
  await listen('twitch-chat-status', ev=>{
    window.dispatchEvent(new CustomEvent('spark-chat-status', {detail: ev.payload}));
  });
  await listen('twitch-eventsub-warnings', ev=>{
    window.dispatchEvent(new CustomEvent('spark-eventsub-warnings', {detail: ev.payload}));
  });
  await listen('twitch-goal', ev=>{
    window.dispatchEvent(new CustomEvent('spark-goal', {detail: ev.payload}));
  });
  // Ad break started. Only the start is a real Twitch event; the Commands tab
  // derives the warning and the finish from this plus the ad schedule.
  await listen('twitch-ad', ev=>{
    window.dispatchEvent(new CustomEvent('spark-ad', {detail: ev.payload}));
  });
  // Hype train. The whole payload is passed through untouched — see the Rust
  // side for why. _phase is begin | progress | end.
  await listen('twitch-hypetrain', ev=>{
    window.dispatchEvent(new CustomEvent('spark-hypetrain', {detail: ev.payload}));
  });
  // Stream went live or ended (EventSub). Two things come out of this:
  //
  //   spark-stream       — every event, for anything that just needs to know
  //                        whether you are live right now.
  //   spark-stream-start — only when a GENUINELY new stream begins.
  //
  // The split exists because a dropped connection looks exactly like the end of
  // one stream and the start of another. Coming back within the grace window is
  // treated as the same stream, so a blip mid-broadcast cannot let everyone
  // check in twice or wipe the first claim.
  const STREAM_RESUME_GRACE_MS = 5 * 60 * 1000;
  const saveSettings = () => invoke('save_app_settings', { data: store.settings }).catch(()=>{});
  // The start time of the last stream SPARK knew about, kept across restarts.
  const sameStart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 2 * 60 * 1000;
  let lastOnlineAt = 0;
  let syncing = false;
  // When the recap left over from the last launch began, if it never ended.
  const leftOver = (store.recaps && store.recaps.current && !store.recaps.current.endedAt && store.recaps.current.startedAt) || 0;

  // Twitch only announces a stream starting or ending while SPARK is connected.
  // So on every connect SPARK asks what is running and makes up for anything it
  // was closed for: a stream that started, or one that ended.
  async function syncStream(){
    if(syncing) return;
    syncing = true;
    let si;
    try{ si = await invoke('twitch_get_stream_info'); }catch(e){ return; }finally{ syncing = false; }
    const seen = store.settings.lastStreamStartedAt || '';
    if(si.live && si.started_at){
      if(seen && sameStart(seen, si.started_at)) return;
      const rec = (store.recaps && store.recaps.current) || null;
      // Nothing noted yet: a recap already running for this stream says so too.
      const known = !seen && leftOver >= Date.parse(si.started_at) - 60000;
      const lastOff = store.settings.lastStreamOfflineAt || 0;
      // Back within the grace time of the last stream's end or, when its end
      // was missed, of the last thing recorded in it.
      const ended = lastOff || (rec && rec.live && !rec.endedAt && rec.lastAt) || 0;
      const resumed = ended > 0 && Math.abs(Date.parse(si.started_at) - ended) < STREAM_RESUME_GRACE_MS;
      store.settings.lastStreamStartedAt = si.started_at;
      store.settings.lastStreamOfflineAt = 0;
      saveSettings();
      if(known) return;
      window.dispatchEvent(new CustomEvent('spark-stream', {detail:{live:true, resumed, startedAt:si.started_at}}));
      if(!resumed) window.dispatchEvent(new CustomEvent('spark-stream-start', {detail:{startedAt:si.started_at}}));
    } else if(!si.live && !store.settings.lastStreamOfflineAt && Date.now() - lastOnlineAt > 10 * 60 * 1000){
      // Twitch can take a few minutes to list a stream that has just started,
      // hence the wait after an online event.
      window.dispatchEvent(new CustomEvent('spark-stream-missed-end'));
    }
  }
  window.addEventListener('spark-twitch-status', e => { if(e.detail && e.detail.connected) syncStream(); });
  if(store.twitch.connected) syncStream();

  await listen('twitch-stream', ev=>{
    const d = ev.payload || {};
    const now = Date.now();

    if(!d.live){
      // Remembered across restarts so a crash during the gap does not turn a
      // resume into a fresh stream. One write per stream end — negligible.
      store.settings.lastStreamOfflineAt = now;
      invoke('save_app_settings', { data: store.settings }).catch(()=>{});
      window.dispatchEvent(new CustomEvent('spark-stream', {detail:{live:false}}));
      return;
    }

    lastOnlineAt = now;
    // syncStream can have noticed this stream first.
    const already = !!(d.started_at && store.settings.lastStreamStartedAt && sameStart(store.settings.lastStreamStartedAt, d.started_at));
    if(already && !store.settings.lastStreamOfflineAt) return;
    if(d.started_at){ store.settings.lastStreamStartedAt = d.started_at; saveSettings(); }
    const lastOff = store.settings.lastStreamOfflineAt || 0;
    const resumed = lastOff > 0 && (now - lastOff) < STREAM_RESUME_GRACE_MS;
    window.dispatchEvent(new CustomEvent('spark-stream', {detail:{live:true, resumed, startedAt:d.started_at}}));
    if(!resumed){
      window.dispatchEvent(new CustomEvent('spark-stream-start', {detail:{startedAt:d.started_at}}));
    }
    // Either way this stream is running now; clear the marker so a later
    // genuine start is not measured against a stale timestamp.
    if(store.settings.lastStreamOfflineAt){
      store.settings.lastStreamOfflineAt = 0;
      invoke('save_app_settings', { data: store.settings }).catch(()=>{});
    }
  });
  // Chat sends are queued in Rust, so a failure arrives as this event rather
  // than as a rejected invoke().
  await listen('spark-send-error', ev=>{
    window.dispatchEvent(new CustomEvent('spark-send-error', {detail: ev.payload}));
  });
  // Sent when the data file has failed to save three times in a row (usually
  // another program holding it open), and again once a save works. Rust keeps
  // trying in the background with the newest data.
  let saveWarned = false;
  await listen('save-status', ev=>{
    const p = ev.payload || {};
    if(!p.ok){
      saveWarned = true;
      slog('save', 'write failing: ' + (p.error || ''));
      showNoticeBanner('SPARK cannot save your changes right now (' + (p.error || 'unknown error') + '). It keeps trying every few seconds. If this stays, check that antivirus, OneDrive or a backup tool is not locking the SPARK data folder, and keep SPARK open until this message goes away.');
    } else if(saveWarned){
      saveWarned = false;
      const b = document.getElementById('noticeBanner');
      if(b) b.classList.remove('on');
      toast('SPARK is saving again. Your changes are saved.', 'ok');
    }
  });
  // Someone tried to launch a second copy of SPARK — it was blocked (a second
  // instance would take a different port and break every overlay URL).
  await listen('spark-second-instance', ()=>{
    uiAlert('SPARK is already running. This is the running copy.\n\nA second SPARK was blocked because it would take a different port and your OBS overlays would stop updating.');
  });

  // Header status strip, setup checklist and Simulate menu.
  try{ initHealth(); }catch(e){ slog('boot', 'health strip failed: ' + e); }

  // fire-and-forget — never blocks or breaks boot
  wireWhatsNew();
  // A moment after boot rather than during it: the first seconds are the
  // busiest, and a check that fails because the network was not ready yet used
  // to cost the whole session — it never retried.
  setTimeout(() => { checkForUpdate().catch(()=>{}); }, 4000);
}

boot().catch(err => {
  console.error('SPARK boot failed:', err);
  document.body.innerHTML = '<div style="padding:40px;color:#ff5d73;font-family:monospace;background:var(--bg);min-height:100vh">'
    + '<h2 style="color:#ffc83d;margin-bottom:16px">SPARK failed to start</h2>'
    + '<pre style="white-space:pre-wrap;font-size:.85rem">' + String(err && err.stack ? err.stack : err).replace(/&/g,'&amp;').replace(/</g,'&lt;') + '</pre>'
    + '<p style="margin-top:20px;color:var(--muted)">Please share this error message.</p>'
    + '</div>';
});
