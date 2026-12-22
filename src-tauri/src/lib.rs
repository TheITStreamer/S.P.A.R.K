use std::sync::{Arc, Condvar, Mutex};
use std::sync::atomic::{AtomicU64, AtomicBool, Ordering};
use std::collections::VecDeque;
use serde::{Serialize, Deserialize};
use serde_json::{json, Value};
use tauri::{Manager, State};

pub mod audio;
pub mod overlay;
pub mod token_store;
pub mod twitch;

// ── Persistent data ───────────────────────────────────────────────────────────

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct AppData {
    #[serde(default)] pub wheel:    Value,
    #[serde(default)] pub giveaway: Value,
    #[serde(default)] pub timers:   Value,
    #[serde(default)] pub tasks:    Value,
    #[serde(default)] pub goals:    Value,
    #[serde(default)] pub checkins: Value,
    #[serde(default)] pub songrequest: Value,
    #[serde(default)] pub chat:     Value,
    #[serde(default)] pub counters: Value,
    #[serde(default)] pub credits:  Value,
    #[serde(default)] pub diy:      Value,
    #[serde(default)] pub commands: Value,
    #[serde(default)] pub broadcast: Value,
    #[serde(default)] pub settings: Value,
    // Quotes, stream recaps, the slide-out notepad and saved dates are
    // channel-wide, not part of any profile, so a profile switch leaves them
    // as they are.
    #[serde(default)] pub quotes:   Value,
    #[serde(default)] pub recaps:   Value,
    #[serde(default)] pub notes:    Value,
    #[serde(default)] pub dates:    Value,
    // Tokens never touch spark-data.json at all — see the token_store module.
    // `skip` means serde neither reads nor writes this field, so an in-memory
    // default (Value::Null) is what a freshly-deserialized struct starts
    // with; token_store::load() is what actually populates it, from the OS
    // keychain, right after this is loaded (see run()'s setup()).
    #[serde(skip)] pub twitch_tokens: Value,
    // Optional second account used only for SENDING chat. Never backed up,
    // same as the broadcaster's tokens.
    #[serde(skip)] pub bot_tokens: Value,
}

// One pending outbound message. The sender thread owns the pacing; callers
// just drop items here and move on.
#[derive(Clone)]
pub struct QueuedSend {
    pub announce: bool,
    pub message:  String,
    pub color:    String,
    // Which account should say this. None = the default behaviour: the bot when
    // one is connected, otherwise the broadcaster. Some("broadcaster") forces it
    // to come from the streamer even when a bot exists, which is the whole point
    // of the picker in the Broadcast tab — talking to chat as yourself should
    // not appear under the bot's name.
    pub as_acct:  Option<String>,
}

// ── Shared runtime state ──────────────────────────────────────────────────────

pub struct Shared {
    pub data:      Mutex<AppData>,
    pub data_path: Mutex<std::path::PathBuf>,
    // Overlay event bus (all tools write here; overlay long-polls)
    pub overlay_seq:    AtomicU64,
    // (event id, tool name, JSON payload). The tool name sits beside the
    // payload so /events can filter without parsing every stored event.
    pub overlay_events: Mutex<VecDeque<(u64, String, String)>>,
    // Changes on every launch. /events sends it so an overlay that outlived a
    // SPARK restart can tell its event numbers belong to the previous run and
    // start over, instead of waiting for numbers that will not come again.
    pub boot_id: u64,
    // Overlay connections currently waiting on /events. Each open overlay
    // keeps one long-poll in flight, so this is the number of live overlays.
    pub overlay_clients: AtomicU64,
    // Overlay requests turned away because too many were already open.
    pub overlay_refused: AtomicU64,
    // Set by every save_* command. A background thread writes the file at
    // most twice a second, so a save never does disk work on the window's
    // thread (Tauri runs non-async commands on the main thread).
    pub data_dirty: AtomicBool,
    // Set while a profile switch or a restore is replacing the setup; see
    // hold_saves.
    pub save_hold: Mutex<Option<(Hold, std::time::Instant)>>,
    // EventSub subscriptions that failed on the last connect ("Bits: ...").
    pub eventsub_warnings: Mutex<Vec<String>>,
    // {connected, error} for the chat reader, shown in the header strip.
    pub chat_status: Mutex<Value>,
    // A one-off message for the user found at boot (a damaged data file that
    // was replaced by a backup). Handed to the frontend once, then cleared.
    pub startup_notice: Mutex<Option<String>>,
    // Wakes long-polling overlay connections the instant an event is pushed.
    // Waiters wait on overlay_events' own lock (see overlay.rs) rather than a
    // separate one, specifically so the check-for-events and the wait are
    // atomic with respect to the SAME lock a push uses — no gap for a
    // notify_all() to land in while nobody is listening yet.
    pub overlay_wake: Condvar,
    // Follower-status cache shared by every tool: user_id -> (is_follower, checked_at_secs)
    // Persisted to its own file (see follower_cache_path), so a new chatter
    // means a small write instead of rewriting the whole data file.
    pub follower_cache: Mutex<std::collections::HashMap<String, (bool, u64)>>,
    // Set when the cache changes; a background thread flushes on a timer rather
    // than writing once per chatter.
    pub follower_dirty: AtomicBool,
    // Stream title/game/uptime for command variables, with the time it was
    // fetched. Commands can fire in bursts, so this is cached rather than hit
    // per message (Helix rate-limits per token).
    pub stream_info_cache: Mutex<Option<(Value, u64)>>,
    // Outbound chat queue, drained by one background sender thread so nothing
    // in the app can trip Twitch's rate limit. The Condvar pairs with the queue
    // mutex, so a send starts the instant something is pushed.
    pub send_queue: Mutex<VecDeque<QueuedSend>>,
    pub send_wake:  Condvar,
    // Why the bot account's last send was rejected ("" when it's fine).
    pub bot_send_error: Mutex<String>,
    // Held while a token refresh is in flight. Twitch invalidates the old
    // refresh token the moment a new one is issued, so two callers refreshing
    // at once means the loser is left holding a dead token and the app appears
    // to log itself out. ensure_token_for() takes this and then RE-CHECKS
    // expiry, so the second caller simply reuses what the first just fetched.
    // One lock covers both accounts: refreshes are rare and brief, and a shared
    // lock removes any chance of an ordering mistake between the two.
    pub token_refresh: Mutex<()>,
    // Latest full state snapshots for each overlay (served on first connect)
    pub overlay_wheel:    Mutex<String>,
    pub overlay_giveaway: Mutex<String>,
    pub overlay_timers:   Mutex<String>,
    pub overlay_tasks:    Mutex<String>,
    pub overlay_pomodoro: Mutex<String>,
    pub overlay_goals:    Mutex<String>,
    pub overlay_checkins: Mutex<String>,
    pub overlay_srqueue:  Mutex<String>,
    pub overlay_nowplaying: Mutex<Value>,
    pub overlay_chat:     Mutex<String>,
    // Last chat style config and emote/badge data, kept so the chat
    // snapshot can be rebuilt whenever either one changes.
    pub chat_parts:       Mutex<(Value, Value)>,
    pub overlay_counters: Mutex<String>,
    pub overlay_credits:  Mutex<String>,
    // Per-tool master visibility (true = show on master)
    pub tool_visibility: Mutex<std::collections::HashMap<String, bool>>,
    // Master overlay editor accent (border/handles) — settable from Settings
    pub master_border: Mutex<String>,
    // Master overlay box positions, { tool: {x,y,w,h} } on a 1920 × 1080
    // screen, set from the Master Overlay tab. Null until SPARK has a layout;
    // the master page then keeps its own and offers it once through /master/seed.
    pub master_layouts: Mutex<Value>,
    // Every Master Overlay set up in the Master Overlay tab:
    // { id: { tools: { tool: true }, layouts: { tool: {x,y,w,h} } } }.
    // A master page picks its own by the ?id= in its URL. Null until the tab
    // has sent them.
    pub master_sets: Mutex<Value>,
    // Overlays switched off on stream, { tool: true }. Sent with every reply
    // from /events so a page knows whether to show itself when it opens.
    pub overlay_hidden: Mutex<Value>,
    // HTTP server port
    pub server_port: AtomicU64,
    // Set once at boot if the overlay server landed on a different port than
    // last launch (something else was already holding 4747, say). Lets the
    // frontend warn that already-pasted OBS Browser Source URLs now point at
    // the wrong port, instead of those sources just silently going dark.
    pub overlay_port_prev: Mutex<Option<u16>>,
    // Twitch runtime
    pub twitch_running: AtomicBool,
    pub twitch_stop:    Arc<AtomicBool>,
    // Chat listener stop signal
    pub chat_stop: Arc<AtomicBool>,
    // Thread generation counters. Each (re)connect bumps its counter; a running
    // listener thread exits as soon as it sees a generation newer than its own.
    // A stop-flag handshake alone would race: a thread blocked in socket.read()
    // can miss a brief stop=true window and survive, leaving two threads
    // emitting every event twice.
    pub twitch_gen: Arc<AtomicU64>,
    pub chat_gen:   Arc<AtomicU64>,
}

impl Shared {
    pub fn push_overlay_event(&self, tool: &str, payload: Value) {
        {
            // The id is taken while holding the queue lock, so ids always enter
            // the queue in increasing order. Two pushers taking ids first and
            // locking second could insert 6 before 5, and an overlay that had
            // already moved past 6 would never see 5.
            let mut q = self.overlay_events.lock().unwrap();
            let id = self.overlay_seq.fetch_add(1, Ordering::SeqCst) + 1;
            let mut v = payload;
            v["_tool"] = json!(tool);
            v["_id"]   = json!(id);
            q.push_back((id, tool.to_string(), v.to_string()));
            while q.len() > 500 { q.pop_front(); }
        }
        self.overlay_wake.notify_all();
    }
}

// ── Disk helpers ──────────────────────────────────────────────────────────────

pub fn load_from_disk(path: &std::path::Path) -> AppData {
    if let Ok(b) = std::fs::read(path) {
        if let Ok(d) = serde_json::from_slice::<AppData>(&b) { return d; }
    }
    AppData::default()
}

// Every save goes through one temp file with a FIXED name, then renames it over
// the real file. Twitch commands run concurrently (spawn_blocking) alongside the
// EventSub and chat threads, so two saves could otherwise write that same temp
// file at once and rename a half-written mix into place. This lock serializes
// the write+rename pair so the atomic-rename guarantee still holds.
// Lock ordering is always data -> SAVE_LOCK (SAVE_LOCK is never taken first and
// never held while acquiring anything else), so it cannot deadlock.
static SAVE_LOCK: Mutex<()> = Mutex::new(());

// True when the data file was there at startup but could not be opened. Nothing
// is written to it for the rest of the session, so the setup inside it cannot
// be overwritten by the backup SPARK is showing instead.
static SAVE_BLOCKED: AtomicBool = AtomicBool::new(false);
const SAVE_BLOCKED_MSG: &str = "SPARK could not open your data file when it started. Close SPARK and open it again";

// Writes to "<name>.json.tmp", then renames it over the real file. Antivirus
// and backup tools can hold a file open for a moment, which makes the rename
// fail, so it is tried a few times with a short wait before giving up.
pub fn write_file_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(p) = path.parent() { let _ = std::fs::create_dir_all(p); }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes)?;
    let mut last = None;
    for attempt in 1..=5u64 {
        match std::fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last = Some(e);
                std::thread::sleep(std::time::Duration::from_millis(100 * attempt));
            }
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::new(std::io::ErrorKind::Other, "rename failed")))
}

pub fn save_to_disk(path: &std::path::Path, data: &AppData) {
    if SAVE_BLOCKED.load(Ordering::SeqCst) { return; }
    let _guard = SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // Compact (not pretty) serialization: this file is rewritten constantly
    // (every counter tick, follower-cache save, etc.) and carries every profile
    // snapshot — pretty formatting roughly doubles the size of every write.
    if let Ok(b) = serde_json::to_vec(data) {
        let _ = write_file_atomic(path, &b);
    }
}

// Keep the last 3 known-good copies of spark-data.json (backup-1 = newest).
// Called on boot only when the current file PARSES — a corrupt file must never
// rotate good backups off the end — and before a restore overwrites everything.
pub fn rotate_backups(path: &std::path::Path) {
    if !path.exists() { return; }
    let name = |n: u32| path.with_file_name(format!("spark-data.backup-{}.json", n));
    let _ = std::fs::remove_file(name(3));
    for n in [2u32, 1u32] {
        let from = name(n);
        if from.exists() { let _ = std::fs::rename(&from, name(n + 1)); }
    }
    let _ = std::fs::copy(path, name(1));
}

// ── Profile snapshots ─────────────────────────────────────────────────────────
// A profile is a full copy of wheel lists, timers, goals, chat styling and the
// rest. Each one gets its own file and settings keeps only the name and id,
// so a settings save does not rewrite every profile.

pub fn profiles_dir(shared: &Shared) -> std::path::PathBuf {
    let p = shared.data_path.lock().unwrap().clone();
    let dir = p.with_file_name("profiles");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

// Profile ids are generated by the frontend, but they still end up in a path,
// so they get the same treatment as any other untrusted name.
fn safe_id(id: &str) -> String {
    id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect()
}

fn profile_path(shared: &Shared, id: &str) -> Option<std::path::PathBuf> {
    let id = safe_id(id);
    if id.is_empty() { return None; }
    Some(profiles_dir(shared).join(format!("{}.json", id)))
}

#[tauri::command]
fn save_profile_data(shared: State<Shared>, id: String, data: Value) -> Result<(), String> {
    let path = profile_path(&shared, &id).ok_or("Bad profile id.")?;
    let b = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &b).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

// Missing file returns null rather than an error: a profile created before its
// snapshot was written, or one restored without its file, should load as empty
// (= SPARK defaults) instead of blocking the switch.
#[tauri::command]
fn load_profile_data(shared: State<Shared>, id: String) -> Value {
    let path = match profile_path(&shared, &id) { Some(p) => p, None => return Value::Null };
    std::fs::read(&path).ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .unwrap_or(Value::Null)
}

#[tauri::command]
fn delete_profile_data(shared: State<Shared>, id: String) {
    if let Some(p) = profile_path(&shared, &id) { let _ = std::fs::remove_file(p); }
}

// Every profile's snapshot, keyed by id — used to fold them into a backup so a
// backup still carries the user's full setup now that they live outside the
// main file.
pub fn all_profile_data(shared: &Shared) -> Value {
    let ids: Vec<String> = shared.data.lock().unwrap().settings
        .get("profiles").and_then(|p| p.as_array())
        .map(|arr| arr.iter()
            .filter_map(|p| p.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
            .collect())
        .unwrap_or_default();

    let dir = profiles_dir(shared);
    let mut obj = serde_json::Map::new();
    for id in ids {
        let path = dir.join(format!("{}.json", safe_id(&id)));
        if let Some(v) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
            obj.insert(id, v);
        }
    }
    Value::Object(obj)
}

// ── Follower cache ────────────────────────────────────────────────────────────
// One cache, owned by Rust, used by every tool, kept in its own file so busy
// chat never rewrites spark-data.json.
//
// The TTL is deliberately long. Twitch does not report unfollows at all, so no
// TTL makes those correct; what it CAN get right is new follows, and those
// arrive as EventSub events that update the entry immediately.

pub const FOLLOWER_TTL_SECS: u64 = 3 * 24 * 3600;
// "Not following" is only trusted for a short while and never written to disk:
// someone can follow while SPARK is closed or its connection is down, and no
// event arrives for that.
pub const NOT_FOLLOWER_TTL_SECS: u64 = 10 * 60;

// Whether a cached answer can still be used.
pub fn follower_fresh(is_follower: bool, checked_at: u64, now: u64) -> bool {
    now.saturating_sub(checked_at) < if is_follower { FOLLOWER_TTL_SECS } else { NOT_FOLLOWER_TTL_SECS }
}

pub fn follower_cache_path(shared: &Shared) -> std::path::PathBuf {
    let p = shared.data_path.lock().unwrap().clone();
    p.with_file_name("follower-cache.json")
}

pub fn load_follower_cache(path: &std::path::Path) -> std::collections::HashMap<String, (bool, u64)> {
    let mut out = std::collections::HashMap::new();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(b) = std::fs::read(path) {
        if let Ok(v) = serde_json::from_slice::<Value>(&b) {
            if let Some(obj) = v.as_object() {
                for (k, e) in obj {
                    // [is_follower, checked_at_secs]
                    let arr = match e.as_array() { Some(a) if a.len() == 2 => a, _ => continue };
                    let is_f = arr[0].as_bool().unwrap_or(false);
                    let at   = arr[1].as_u64().unwrap_or(0);
                    // Drop anything already expired rather than carrying it in
                    // memory until something happens to touch it.
                    if is_f && follower_fresh(is_f, at, now) {
                        out.insert(k.clone(), (is_f, at));
                    }
                }
            }
        }
    }
    out
}

// Returns false when the file could not be written.
pub fn save_follower_cache(path: &std::path::Path, map: &std::collections::HashMap<String, (bool, u64)>) -> bool {
    let mut obj = serde_json::Map::new();
    for (k, (is_f, at)) in map.iter().filter(|(_, (is_f, _))| *is_f) {
        obj.insert(k.clone(), json!([is_f, at]));
    }
    match serde_json::to_vec(&Value::Object(obj)) {
        Ok(b) => write_file_atomic(path, &b).is_ok(),
        Err(_) => false,
    }
}

// Flushes the cache to disk at most once every 20s, and only when something
// changed. Losing the last few seconds of it on a crash costs nothing — the
// entries are re-fetched on demand.
pub fn start_follower_flusher(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(20));
            let shared = app.state::<Shared>();
            if !shared.follower_dirty.swap(false, Ordering::SeqCst) { continue; }
            let path = follower_cache_path(&shared);
            let map = shared.follower_cache.lock().unwrap().clone();
            // Not written: try again on the next round.
            if !save_follower_cache(&path, &map) { shared.follower_dirty.store(true, Ordering::SeqCst); }
        }
    });
}

// The whole cache, for the frontend to mirror in memory at boot. Chat styles a
// message the instant it arrives and cannot wait on a round-trip per chatter,
// so it needs a local copy; this is the one time it is handed over.
#[tauri::command]
fn follower_cache_all(shared: State<Shared>) -> Value {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    let map = shared.follower_cache.lock().unwrap();
    let mut obj = serde_json::Map::new();
    for (k, (is_f, at)) in map.iter() {
        if follower_fresh(*is_f, *at, now) { obj.insert(k.clone(), json!(is_f)); }
    }
    Value::Object(obj)
}

// Record a follower status SPARK learned without asking Helix — currently a
// follow event arriving over EventSub. Keeps the cache correct the moment
// someone follows instead of waiting out the TTL.
#[tauri::command]
fn note_follower(shared: State<Shared>, user_id: String, is_follower: bool) {
    if user_id.is_empty() { return; }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    shared.follower_cache.lock().unwrap().insert(user_id, (is_follower, now));
    shared.follower_dirty.store(true, Ordering::SeqCst);
}

// ── Custom fonts ──────────────────────────────────────────────────────────────
// Imported font files live in %APPDATA%\com.spark.app\fonts\ and are served to
// overlays by overlay.rs. The stored filename carries a hash of the file's
// CONTENTS, which is what makes OBS caching a non-issue: a given filename can
// only ever mean one exact file, so it is safe to cache forever, and editing a
// font produces a new name rather than a stale cached copy.
//
// The family NAME is whatever the user typed — parsing it out of the font's own
// metadata means a TTF parser for very little gain.

pub fn fonts_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    let dir = app.path().app_data_dir()
        .unwrap_or_else(|_| std::path::PathBuf::from("."))
        .join("fonts");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

// FNV-1a. Not cryptographic and does not need to be — it only has to make two
// different font files land on two different filenames.
fn content_hash(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:08x}", (h ^ (h >> 32)) as u32)
}

// Strip anything that could walk out of the fonts directory or upset a URL.
// Applied to BOTH the name we generate and any name handed back to us later.
pub fn safe_font_file(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect::<String>()
        .trim_matches('.')
        .to_string()
}

const FONT_EXTS: [&str; 4] = ["ttf", "otf", "woff", "woff2"];

#[tauri::command]
fn import_font(app: tauri::AppHandle, path: String, family: String) -> Result<Value, String> {
    let family = family.trim().to_string();
    if family.is_empty() { return Err("Give the font a name first.".into()); }

    let src = std::path::PathBuf::from(&path);
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !FONT_EXTS.contains(&ext.as_str()) {
        return Err(format!("{} is not a font file. Use a .ttf, .otf, .woff or .woff2 file.", ext));
    }

    let bytes = std::fs::read(&src).map_err(|e| format!("Could not read that file: {}", e))?;
    if bytes.is_empty() { return Err("That file is empty.".into()); }
    // 20 MB is far beyond any real font and keeps a mis-picked video out.
    if bytes.len() > 20 * 1024 * 1024 { return Err("That file is too big to be a font.".into()); }

    let slug: String = family.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>();
    let slug = slug.trim_matches('-').to_string();
    let slug = if slug.is_empty() { "font".to_string() } else { slug };

    let file = safe_font_file(&format!("{}-{}.{}", slug, content_hash(&bytes), ext));
    let dest = fonts_dir(&app).join(&file);
    // Same contents already imported — the write is redundant, not an error.
    if !dest.exists() {
        std::fs::write(&dest, &bytes).map_err(|e| format!("Could not save the font: {}", e))?;
    }

    Ok(json!({ "family": family, "file": file }))
}

// Filenames actually present on disk. The frontend keeps the family names, so
// this is what tells it which of them have lost their file — after a restore
// onto a different PC, for instance.
#[tauri::command]
fn list_fonts(app: tauri::AppHandle) -> Vec<String> {
    let mut out = vec![];
    if let Ok(rd) = std::fs::read_dir(fonts_dir(&app)) {
        for e in rd.flatten() {
            if let Some(n) = e.file_name().to_str() {
                let ext = n.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
                if FONT_EXTS.contains(&ext.as_str()) { out.push(n.to_string()); }
            }
        }
    }
    out.sort();
    out
}

#[tauri::command]
fn delete_font(app: tauri::AppHandle, file: String) -> Result<(), String> {
    let file = safe_font_file(&file);
    if file.is_empty() { return Err("No font given.".into()); }
    let path = fonts_dir(&app).join(&file);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("Could not remove the font: {}", e))?;
    }
    Ok(())
}

// ── Shared HTTP client ────────────────────────────────────────────────────────
// One client for every Twitch and web call. It keeps connections open between
// calls, so a chat send or API call does not redo the secure handshake each
// time. It sends a named User-Agent, which some services require.
pub fn http() -> &'static reqwest::blocking::Client {
    static CLIENT: std::sync::OnceLock<reqwest::blocking::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .user_agent(format!("SPARK/{}", env!("CARGO_PKG_VERSION")))
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| reqwest::blocking::Client::new())
    })
}

// ── Generic persist helper called by every tool ───────────────────────────────

fn do_save(shared: &Shared) {
    shared.data_dirty.store(true, Ordering::SeqCst);
}

// ── Holding saves ─────────────────────────────────────────────────────────────
// Switching profile and restoring a backup replace the setup while the tabs of
// the old one are still open, and a tab that saves in that moment would write
// the old setup over the new one. Their saves are ignored from hold_saves until
// the window has reloaded (release_saves). A hold ends by itself after
// HOLD_MAX, so a reload that never comes cannot stop saving for good.
const HOLD_MAX: std::time::Duration = std::time::Duration::from_secs(10);

#[derive(Clone, Copy, PartialEq)]
pub enum Hold { Profile, Everything }

fn held(shared: &Shared) -> Option<Hold> {
    shared.save_hold.lock().unwrap().filter(|(_, since)| since.elapsed() < HOLD_MAX).map(|(h, _)| h)
}

// A tab saving its part of the setup.
fn put(shared: &Shared, set: impl FnOnce(&mut AppData)) {
    if held(shared).is_some() { return; }
    set(&mut shared.data.lock().unwrap());
    do_save(shared);
}

// The same for the parts no profile owns, which a profile switch leaves alone.
fn put_global(shared: &Shared, set: impl FnOnce(&mut AppData)) {
    if held(shared) == Some(Hold::Everything) { return; }
    set(&mut shared.data.lock().unwrap());
    do_save(shared);
}

#[tauri::command]
fn hold_saves(shared: State<Shared>, everything: bool) {
    let h = if everything { Hold::Everything } else { Hold::Profile };
    *shared.save_hold.lock().unwrap() = Some((h, std::time::Instant::now()));
}

#[tauri::command]
fn release_saves(shared: State<Shared>) {
    *shared.save_hold.lock().unwrap() = None;
}

// Puts a profile's setup in place in one step, whether or not saves are held.
// Only the parts named in `data` change.
#[tauri::command]
fn replace_setup(shared: State<Shared>, data: Value) -> Result<(), String> {
    let parts = data.as_object().ok_or("No setup given.")?;
    let mut d = shared.data.lock().unwrap();
    for (k, v) in parts {
        let slot = match k.as_str() {
            "wheel" => &mut d.wheel,         "giveaway" => &mut d.giveaway,
            "timers" => &mut d.timers,       "tasks" => &mut d.tasks,
            "goals" => &mut d.goals,         "checkins" => &mut d.checkins,
            "songrequest" => &mut d.songrequest, "chat" => &mut d.chat,
            "counters" => &mut d.counters,   "credits" => &mut d.credits,
            "diy" => &mut d.diy,             "settings" => &mut d.settings,
            other => return Err(format!("\"{}\" is not part of a profile.", other)),
        };
        *slot = v.clone();
    }
    drop(d);
    do_save(&shared);
    Ok(())
}

// Writes the current data if anything changed since the last write.
//
// The bytes are produced while holding the data lock, and SAVE_LOCK is taken
// before the data lock is let go. Every other writer (token saves, restore)
// writes while holding the data lock, so whichever took the data lock last is
// always the one whose bytes land last: an older copy can never overwrite a
// newer one.
//
// A write that fails marks the data as unsaved again, so the next round tries
// again with the newest data.
pub fn flush_data(shared: &Shared) -> Result<(), String> {
    if SAVE_BLOCKED.load(Ordering::SeqCst) {
        return if shared.data_dirty.load(Ordering::SeqCst) { Err(SAVE_BLOCKED_MSG.into()) } else { Ok(()) };
    }
    if !shared.data_dirty.swap(false, Ordering::SeqCst) { return Ok(()); }
    let path = shared.data_path.lock().unwrap().clone();
    let d = shared.data.lock().unwrap();
    let bytes = match serde_json::to_vec(&*d) { Ok(b) => b, Err(e) => return Err(e.to_string()) };
    let _guard = SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    drop(d);
    match write_file_atomic(&path, &bytes) {
        Ok(()) => Ok(()),
        Err(e) => {
            shared.data_dirty.store(true, Ordering::SeqCst);
            Err(e.to_string())
        }
    }
}

// Saves twice a second when something changed. After three failed writes in a
// row the app is told ("save-status" ok:false) so it can show a warning, and
// told again (ok:true) once a write works.
pub fn start_data_writer(app: tauri::AppHandle) {
    use tauri::Emitter;
    std::thread::spawn(move || {
        let mut fails = 0u32;
        let mut warned = false;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            match flush_data(&app.state::<Shared>()) {
                Ok(()) => {
                    fails = 0;
                    if warned {
                        warned = false;
                        let _ = app.emit("save-status", json!({ "ok": true }));
                    }
                }
                Err(e) => {
                    fails += 1;
                    if fails >= 3 && !warned {
                        warned = true;
                        let _ = app.emit("save-status", json!({ "ok": false, "error": e }));
                    }
                }
            }
        }
    });
}

// Delivered once: the frontend shows it as a banner, then it is gone.
#[tauri::command]
fn take_startup_notice(shared: State<Shared>) -> Option<String> {
    shared.startup_notice.lock().unwrap().take()
}

// Number of OBS overlays currently connected (each keeps one /events request
// open). Shown in the header's status strip.
#[tauri::command]
fn overlay_client_count(shared: State<Shared>) -> u64 {
    shared.overlay_clients.load(Ordering::SeqCst)
}

// How many overlay requests have been turned away since SPARK opened because
// too many were open at once. The status strip warns when this goes up.
#[tauri::command]
fn overlay_refused_count(shared: State<Shared>) -> u64 {
    shared.overlay_refused.load(Ordering::SeqCst)
}

// ── Tauri commands ─────────────────────────────────────────────────────────────

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn load_all_data(shared: State<Shared>) -> Value {
    let d = shared.data.lock().unwrap();
    json!({
        "wheel":    d.wheel,
        "giveaway": d.giveaway,
        "timers":   d.timers,
        "tasks":    d.tasks,
        "goals":    d.goals,
        "checkins": d.checkins,
        "songrequest": d.songrequest,
        "chat":     d.chat,
        "counters": d.counters,
        "credits":  d.credits,
        "diy":      d.diy,
        "commands": d.commands,
        "broadcast": d.broadcast,
        "settings": d.settings,
        "quotes":   d.quotes,
        "recaps":   d.recaps,
        "notes":    d.notes,
        "dates":    d.dates,
        // Never the tokens themselves: the window only needs to know whether
        // an account is saved and which Client ID it used.
        "twitch_tokens": {
            "connected": d.twitch_tokens.get("access_token").and_then(|x| x.as_str()).map_or(false, |s| !s.is_empty()),
            "client_id": d.twitch_tokens.get("client_id").cloned().unwrap_or(Value::Null),
        },
    })
}

// ── Tool visibility (master overlay show/hide per tool) ───────────────────────

#[tauri::command]
fn set_tool_visibility(shared: State<Shared>, tool: String, visible: bool) {
    // Store so the master snapshot includes current visibility on first connect.
    shared.tool_visibility.lock().unwrap().insert(tool.clone(), visible);
    // Also push as an event so already-connected masters update live.
    shared.push_overlay_event("master", json!({
        "type": "visibility",
        "tool": tool,
        "visible": visible,
    }));
}

// Master overlay editor accent colour — stored for the snapshot and pushed
// live so an open master page recolours immediately.
#[tauri::command]
fn set_master_border(shared: State<Shared>, color: String) {
    *shared.master_border.lock().unwrap() = color.clone();
    shared.push_overlay_event("master", json!({
        "type": "master-style", "borderColor": color,
    }));
}

// Master overlay layout from the Master Overlay tab. Stored for the snapshot
// and pushed live so an open master page moves its boxes straight away.
#[tauri::command]
fn set_master_layouts(shared: State<Shared>, layouts: Value) {
    *shared.master_layouts.lock().unwrap() = layouts.clone();
    shared.push_overlay_event("master", json!({ "type": "layouts", "layouts": layouts }));
}

// All Master Overlays from the Master Overlay tab, stored for the snapshot
// and pushed live so every open master page updates straight away.
#[tauri::command]
fn set_master_sets(shared: State<Shared>, sets: Value) {
    *shared.master_sets.lock().unwrap() = sets.clone();
    shared.push_overlay_event("master", json!({ "type": "sets", "sets": sets }));
}

// Every event channel an overlay page listens on. Each gets the change when
// overlays are switched on or off, so pages already open update straight away.
const OVERLAY_CHANNELS: [&str; 14] = [
    "master", "wheel", "giveaway", "timers", "tasks", "pomodoro", "goals",
    "checkins", "nowplaying", "srqueue", "chat", "counters", "credits", "commands",
];

// Which overlays are switched off on stream, { tool: true }. Stored so pages
// opened later know, and pushed to every channel for pages already open.
#[tauri::command]
fn set_overlay_hidden(shared: State<Shared>, hidden: Value) {
    *shared.overlay_hidden.lock().unwrap() = hidden.clone();
    for tool in OVERLAY_CHANNELS {
        shared.push_overlay_event(tool, json!({ "type": "overlay-hidden", "hidden": hidden }));
    }
}

// The layout SPARK holds right now, which may have come from the master page
// itself through /master/seed before the tab had one.
#[tauri::command]
fn get_master_layouts(shared: State<Shared>) -> Value {
    shared.master_layouts.lock().unwrap().clone()
}

// ── Wheel commands ────────────────────────────────────────────────────────────

#[tauri::command]
fn save_wheel(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.wheel = data);
}

#[tauri::command]
fn wheel_overlay_update(shared: State<Shared>, wheel: Value) {
    let s = wheel.to_string();
    *shared.overlay_wheel.lock().unwrap() = s;
    shared.push_overlay_event("wheel", json!({"type":"wheel","wheel":wheel}));
}

#[tauri::command]
fn wheel_overlay_spin(shared: State<Shared>, final_angle: f64, winner: String, winner_seconds: f64) {
    shared.push_overlay_event("wheel", json!({
        "type": "spin",
        "final_angle": final_angle,
        "winner": winner,
        "winner_seconds": winner_seconds,
    }));
}

// ── Giveaway commands ─────────────────────────────────────────────────────────

#[tauri::command]
fn save_giveaway(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.giveaway = data);
}

#[tauri::command]
fn giveaway_overlay_update(shared: State<Shared>, state: Value) {
    let s = state.to_string();
    *shared.overlay_giveaway.lock().unwrap() = s;
    shared.push_overlay_event("giveaway", json!({"type":"giveaway_state","state":state}));
}

#[tauri::command]
fn giveaway_overlay_draw(shared: State<Shared>, winner: String, entries: Vec<String>, winner_seconds: Option<f64>) {
    shared.push_overlay_event("giveaway", json!({
        "type": "giveaway_draw",
        "winner": winner,
        "entries": entries,
        "winner_seconds": winner_seconds.unwrap_or(8.0),
    }));
}

// One viewer's entry going in, for the overlay's optional entry notice.
// Ephemeral, like the draw: it is not kept for a page that loads later.
#[tauri::command]
fn giveaway_overlay_entry(shared: State<Shared>, name: String, entries: f64, giveaway: String) {
    shared.push_overlay_event("giveaway", json!({
        "type": "giveaway_entry",
        "name": name,
        "entries": entries,
        "giveaway": giveaway,
    }));
}

// ── Timer commands ────────────────────────────────────────────────────────────

#[tauri::command]
fn save_timers(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.timers = data);
}

#[tauri::command]
fn timers_overlay_update(shared: State<Shared>, timers: Value) {
    let s = timers.to_string();
    *shared.overlay_timers.lock().unwrap() = s;
    shared.push_overlay_event("timers", json!({"type":"timers_state","timers":timers}));
}

// ── Task commands ─────────────────────────────────────────────────────────────

#[tauri::command]
fn save_tasks(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.tasks = data);
}

#[tauri::command]
fn tasks_overlay_update(shared: State<Shared>, state: Value) {
    let s = state.to_string();
    *shared.overlay_tasks.lock().unwrap() = s;
    shared.push_overlay_event("tasks", json!({"type":"tasks_state","state":state}));
}

// ── Pomodoro commands ─────────────────────────────────────────────────────────

#[tauri::command]
fn pomodoro_overlay_update(shared: State<Shared>, state: Value) {
    let s = state.to_string();
    *shared.overlay_pomodoro.lock().unwrap() = s;
    shared.push_overlay_event("pomodoro", json!({"type":"pomodoro_state","state":state}));
}

// ── Goals commands ────────────────────────────────────────────────────────────

#[tauri::command]
fn save_goals(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.goals = data);
}

#[tauri::command]
fn goals_overlay_update(shared: State<Shared>, goals: Value) {
    let s = goals.to_string();
    *shared.overlay_goals.lock().unwrap() = s;
    shared.push_overlay_event("goals", json!({"type":"goals_state","goals":goals}));
}

// ── Chat commands ──────────────────────────────────────────────────────────────

#[tauri::command]
fn save_chat(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.chat = data);
}

// Pushes the current style/settings config. Stored as the snapshot so the
// overlay (and any in-app demo preview iframe) gets it immediately on connect,
// and also broadcast live so an already-open overlay updates in real time.
#[tauri::command]
fn chat_overlay_settings(shared: State<Shared>, cfg: Value) {
    shared.chat_parts.lock().unwrap().0 = cfg.clone();
    rebuild_chat_snapshot(&shared);
    shared.push_overlay_event("chat", json!({"type":"settings","cfg":cfg}));
}

fn rebuild_chat_snapshot(shared: &Shared) {
    let (cfg, assets) = shared.chat_parts.lock().unwrap().clone();
    *shared.overlay_chat.lock().unwrap() = json!({"type":"settings","cfg":cfg,"assets":assets}).to_string();
}

// 7TV / BTTV / FFZ emotes and Twitch badge images. Kept in the snapshot so an
// overlay opened later still gets them, and pushed live to open overlays.
#[tauri::command]
fn chat_overlay_assets(shared: State<Shared>, assets: Value) {
    shared.chat_parts.lock().unwrap().1 = assets.clone();
    rebuild_chat_snapshot(&shared);
    shared.push_overlay_event("chat", json!({"type":"assets","assets":assets}));
}

// One live chat message, already tagged with its role by the frontend.
#[tauri::command]
fn chat_overlay_message(shared: State<Shared>, event: Value) {
    shared.push_overlay_event("chat", event);
}

// Follow / sub alert card.
#[tauri::command]
fn chat_overlay_alert(shared: State<Shared>, event: Value) {
    shared.push_overlay_event("chat", event);
}

// Channel + global emote name→url map, pushed once after fetch (not part of
// the settings snapshot since it can be sizeable and changes far less often).
#[tauri::command]
fn chat_overlay_emotes(shared: State<Shared>, emotes: Value) {
    shared.push_overlay_event("chat", json!({"type":"emotes","emotes":emotes}));
}

// ── Counters commands ──────────────────────────────────────────────────────────

#[tauri::command]
fn save_counters(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.counters = data);
}

#[tauri::command]
fn counters_overlay_update(shared: State<Shared>, counters: Value) {
    let s = counters.to_string();
    *shared.overlay_counters.lock().unwrap() = s;
    shared.push_overlay_event("counters", json!({"type":"counters_state","counters":counters}));
}

// ── Credits commands ───────────────────────────────────────────────────────────

#[tauri::command]
fn save_credits(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.credits = data);
}

// ── Commands / Auto Messages ──────────────────────────────────────────────────
// No overlay for this tool — everything it does lands in Twitch chat or plays a
// sound in the app window, so a plain save is all the backend it needs.

#[tauri::command]
fn save_commands(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.commands = data);
}

// Popup actions. Purely transient — there is no snapshot to restore, so a
// freshly-opened overlay simply shows nothing until the next command fires.
#[tauri::command]
fn commands_overlay_event(shared: State<Shared>, event: Value) {
    shared.push_overlay_event("commands", event);
}

// Broadcast tab: title/category/tag presets, poll and prediction templates and
// the pane split. No overlay — nothing here renders to OBS.
#[tauri::command]
fn save_broadcast(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.broadcast = data);
}

// Quotes tab: { list, nextNum, cfg }.
#[tauri::command]
fn save_quotes(shared: State<Shared>, data: Value) {
    put_global(&shared, |d| d.quotes = data);
}

// End-of-stream recaps: { cfg, current, history }.
#[tauri::command]
fn save_recaps(shared: State<Shared>, data: Value) {
    put_global(&shared, |d| d.recaps = data);
}

// Slide-out notepad: { text, open }.
#[tauri::command]
fn save_notes(shared: State<Shared>, data: Value) {
    put_global(&shared, |d| d.notes = data);
}

// Dates tab: { types, entries, events, cfg, greeted }.
#[tauri::command]
fn save_dates(shared: State<Shared>, data: Value) {
    put_global(&shared, |d| d.dates = data);
}

// Generic app-settings save (global ignore list etc.). Careful: `settings`
// also carries ytm_token and similar — callers must pass the FULL settings
// object (store.settings), never a partial one.
#[tauri::command]
fn save_app_settings(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.settings = data);
}

// Pushes the current style/settings config plus the latest resolved roster,
// mirroring chat_overlay_settings — stored as the snapshot so the overlay
// (and live-preview iframe) gets it immediately on connect (enabling
// autoplay-on-load), and also broadcast live for already-open overlays.
#[tauri::command]
fn credits_overlay_settings(shared: State<Shared>, cfg: Value, roster: Value) {
    let s = json!({"type":"settings","cfg":cfg,"roster":roster}).to_string();
    *shared.overlay_credits.lock().unwrap() = s;
    shared.push_overlay_event("credits", json!({"type":"settings","cfg":cfg,"roster":roster}));
}

// Triggers the actual scrolling-credits playback. The roster (already
// resolved into sections/names by the frontend) travels in the event itself —
// this is ephemeral, just like wheel_overlay_spin / giveaway_overlay_draw.
#[tauri::command]
fn credits_overlay_play(shared: State<Shared>, event: Value) {
    shared.push_overlay_event("credits", event);
}

// ── Overlay URL ───────────────────────────────────────────────────────────────

#[tauri::command]
fn overlay_url(shared: State<Shared>) -> Value {
    let port = shared.server_port.load(Ordering::SeqCst);
    json!({
        "portChangedFrom": *shared.overlay_port_prev.lock().unwrap(),
        "master":   format!("http://localhost:{}/", port),
        "wheel":    format!("http://localhost:{}/wheel", port),
        "giveaway": format!("http://localhost:{}/giveaway", port),
        "timers":   format!("http://localhost:{}/timers", port),
        "tasks":    format!("http://localhost:{}/tasks", port),
        "pomodoro": format!("http://localhost:{}/pomodoro", port),
        "goals":    format!("http://localhost:{}/goals", port),
        "checkins":   format!("http://localhost:{}/checkins", port),
        "nowplaying": format!("http://localhost:{}/nowplaying", port),
        "srqueue":    format!("http://localhost:{}/srqueue", port),
        "chat":       format!("http://localhost:{}/chat", port),
        "counters":   format!("http://localhost:{}/counters", port),
        "commands":   format!("http://localhost:{}/commands", port),
        "credits":    format!("http://localhost:{}/credits", port),
    })
}

// ── D.I.Y commands ────────────────────────────────────────────────────────────

// Stores the whole D.I.Y state ({ widgets: [...] }). The overlay server reads
// widgets straight from AppData when serving /diy?id=X, so no separate cache.
#[tauri::command]
fn save_diy(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.diy = data);
}

// Tells a live D.I.Y overlay (in OBS) to reload itself so design changes show
// without a manual browser-source refresh.
#[tauri::command]
fn diy_overlay_refresh(shared: State<Shared>, id: String) {
    shared.push_overlay_event("chat", json!({"type":"diy-refresh","widget":id}));
}

// ── App entry ─────────────────────────────────────────────────────────────────

pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin. A second SPARK would grab port 4748 and
        // every overlay URL would quietly point at the wrong instance — so the
        // second launch is blocked, and the running window pops up a notice.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            use tauri::Emitter;
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            let _ = app.emit("spark-second-instance", ());
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."));
            let data_path = dir.join("spark-data.json");
            // Boot backup: parse first, rotate only on success, then reuse the
            // parsed data (no second read). A corrupt file skips the rotation
            // so the last known-good backups survive for manual recovery.
            // A file that is there but will not open is usually held by
            // antivirus or a backup tool for a moment, so it is tried for up to
            // three seconds.
            let mut raw: Option<Vec<u8>> = None;
            let mut locked = false;
            for attempt in 0..15 {
                match std::fs::read(&data_path) {
                    Ok(b) => { raw = Some(b); locked = false; break; }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => { locked = false; break; }
                    Err(_) => {
                        locked = true;
                        if attempt < 14 { std::thread::sleep(std::time::Duration::from_millis(200)); }
                    }
                }
            }
            if locked { SAVE_BLOCKED.store(true, Ordering::SeqCst); }
            let parsed = raw.as_ref().and_then(|b| serde_json::from_slice::<AppData>(b).ok());
            if parsed.is_some() { rotate_backups(&data_path); }
            let mut startup_notice: Option<String> = None;
            let newest_backup = || (1..=3u32).find_map(|n| {
                let b = data_path.with_file_name(format!("spark-data.backup-{}.json", n));
                std::fs::read(&b).ok()
                    .and_then(|x| serde_json::from_slice::<AppData>(&x).ok())
                    .map(|d| (n, d))
            });
            let mut data = match parsed {
                Some(d) => d,
                // Still locked: show the newest backup, with saving switched
                // off so the real file stays as it is.
                None if locked => {
                    let (what, d) = match newest_backup() {
                        Some((_, d)) => ("SPARK is showing your most recent automatic backup", d),
                        None => ("SPARK started empty", AppData::default()),
                    };
                    startup_notice = Some(format!(
                        "Another program has your SPARK data file locked, so SPARK could not open it. {} and will not save any changes this time, to keep your real setup safe. Close SPARK, wait a moment and open it again. If this keeps happening, check antivirus, OneDrive or a backup tool.",
                        what));
                    d
                }
                // The file exists but does not load. Starting empty would let
                // the first save overwrite it, so load the newest backup that
                // does parse, keep the damaged file aside, and tell the user.
                None if raw.is_some() => {
                    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs()).unwrap_or(0);
                    let kept = data_path.with_file_name(format!("spark-data.damaged-{}.json", stamp));
                    let _ = std::fs::copy(&data_path, &kept);
                    match newest_backup() {
                        Some((n, d)) => {
                            save_to_disk(&data_path, &d);
                            startup_notice = Some(format!(
                                "Your SPARK data file was damaged, so SPARK loaded your most recent automatic backup (backup {}). Changes made after that backup may be missing. The damaged file was kept as {}.",
                                n, kept.file_name().and_then(|x| x.to_str()).unwrap_or("")));
                            d
                        }
                        None => {
                            startup_notice = Some(format!(
                                "Your SPARK data file was damaged and no working backup was found, so SPARK started empty. The damaged file was kept as {}. Settings > Restore can load an exported backup.",
                                kept.file_name().and_then(|x| x.to_str()).unwrap_or("")));
                            AppData::default()
                        }
                    }
                }
                None => AppData::default(),
            };

            // Follower cache: read its own file, then absorb anything left in
            // the old settings.followerCache from a version before the split.
            // The migration is one-way and idempotent — once the key is gone
            // from settings it never comes back.
            let fc_path = data_path.with_file_name("follower-cache.json");
            let mut follower = load_follower_cache(&fc_path);
            let mut migrated_followers = false;
            if let Some(old) = data.settings.get("followerCache").and_then(|v| v.as_object()).cloned() {
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs()).unwrap_or(0);
                for (k, e) in old {
                    // Old shape was [isFollower(0|1), cachedAtMs].
                    let arr = match e.as_array() { Some(a) if a.len() == 2 => a.clone(), _ => continue };
                    let is_f = arr[0].as_u64().unwrap_or(0) == 1 || arr[0].as_bool().unwrap_or(false);
                    let at_s = arr[1].as_u64().unwrap_or(0) / 1000;
                    if now.saturating_sub(at_s) >= FOLLOWER_TTL_SECS { continue; }
                    // The file on disk is the newer source; never let the old
                    // settings copy overwrite an entry that is already there.
                    follower.entry(k).or_insert((is_f, at_s));
                }
                if let Some(obj) = data.settings.as_object_mut() { obj.remove("followerCache"); }
                migrated_followers = true;
            }
            // Profile snapshots: write any still sitting inline in settings out
            // to their own files, then null the inline copies. Runs once — after
            // this every profiles[].data is null and there is nothing to move.
            let mut migrated_profiles = false;
            {
                let dir = data_path.with_file_name("profiles");
                let inline: Vec<(String, Value)> = data.settings.get("profiles")
                    .and_then(|p| p.as_array())
                    .map(|arr| arr.iter().filter_map(|p| {
                        let id = p.get("id").and_then(|x| x.as_str())?;
                        let snap = p.get("data")?;
                        if snap.is_null() { return None; }
                        Some((id.to_string(), snap.clone()))
                    }).collect())
                    .unwrap_or_default();

                if !inline.is_empty() {
                    let _ = std::fs::create_dir_all(&dir);
                    let mut all_written = true;
                    for (id, snap) in &inline {
                        let sid: String = id.chars()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
                        if sid.is_empty() { continue; }
                        match serde_json::to_vec(snap) {
                            Ok(b) => { if std::fs::write(dir.join(format!("{}.json", sid)), &b).is_err() { all_written = false; } }
                            Err(_) => all_written = false,
                        }
                    }
                    // Only drop the inline copies once every file landed. A
                    // half-migrated profile must keep its data in settings, or
                    // a failed write here would lose a whole setup.
                    if all_written {
                        migrated_profiles = strip_inline_profile_data(&mut data.settings);
                    }
                }
            }

            if migrated_followers || migrated_profiles {
                if migrated_followers { save_follower_cache(&fc_path, &follower); }
                save_to_disk(&data_path, &data);
            }

            // Twitch tokens: load from the OS keychain, lifting anything an
            // older version left in spark-data.json itself. Runs after the
            // migrations above since it does its own save_to_disk() when (and
            // only when) there was something to migrate.
            token_store::migrate(&data_path, &mut data);

            let stop  = Arc::new(AtomicBool::new(false));
            let cstop = Arc::new(AtomicBool::new(false));
            let shared = Shared {
                data:      Mutex::new(data),
                data_path: Mutex::new(data_path),
                overlay_seq:    AtomicU64::new(0),
                overlay_events: Mutex::new(VecDeque::new()),
                boot_id: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64).unwrap_or(1),
                overlay_clients: AtomicU64::new(0),
                overlay_refused: AtomicU64::new(0),
                data_dirty:      AtomicBool::new(false),
                save_hold:       Mutex::new(None),
                eventsub_warnings: Mutex::new(vec![]),
                chat_status:     Mutex::new(json!({"connected": false, "error": ""})),
                startup_notice:  Mutex::new(startup_notice),
                overlay_wake:      Condvar::new(),
                follower_cache: Mutex::new(follower),
                follower_dirty: AtomicBool::new(false),
                stream_info_cache: Mutex::new(None),
                send_queue:     Mutex::new(VecDeque::new()),
                send_wake:      Condvar::new(),
                bot_send_error: Mutex::new(String::new()),
                token_refresh:  Mutex::new(()),
                overlay_wheel:    Mutex::new("{}".into()),
                overlay_giveaway: Mutex::new("{}".into()),
                overlay_timers:   Mutex::new("[]".into()),
                overlay_tasks:    Mutex::new("{}".into()),
                overlay_pomodoro: Mutex::new("{}".into()),
                overlay_goals:    Mutex::new("[]".into()),
                overlay_checkins: Mutex::new("{}".into()),
                overlay_srqueue:  Mutex::new("{}".into()),
                overlay_nowplaying: Mutex::new(json!({})),
                overlay_chat:     Mutex::new("{}".into()),
                chat_parts:       Mutex::new((json!({}), json!({}))),
                overlay_counters: Mutex::new("[]".into()),
                overlay_credits:  Mutex::new("{}".into()),
                tool_visibility:  Mutex::new(std::collections::HashMap::new()),
                master_border:    Mutex::new("#ffc83d".into()),
                master_layouts:   Mutex::new(Value::Null),
                master_sets:      Mutex::new(Value::Null),
                overlay_hidden:   Mutex::new(json!({})),
                server_port: AtomicU64::new(0),
                overlay_port_prev: Mutex::new(None),
                twitch_running: AtomicBool::new(false),
                twitch_stop: stop,
                chat_stop: cstop,
                twitch_gen: Arc::new(AtomicU64::new(0)),
                chat_gen:   Arc::new(AtomicU64::new(0)),
            };
            app.manage(shared);
            overlay::start_server(app.handle().clone());
            // Drains the outbound chat queue. Must come after manage() — it
            // reaches for Shared on its first iteration.
            twitch::start_sender(app.handle().clone());
            // Same rule: writes the follower cache on a timer, so it must see a
            // managed Shared.
            start_follower_flusher(app.handle().clone());
            // Writes spark-data.json in the background; see do_save.
            start_data_writer(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_all_data,
            get_app_version,
            check_for_update,
            send_keypress,
            audio::audio_play, audio::audio_stop, audio::audio_stop_all, audio::audio_beep, audio::audio_is_playing,
            set_tool_visibility,
            set_master_border,
            set_master_layouts,
            get_master_layouts,
            set_master_sets,
            set_overlay_hidden,
            save_wheel, wheel_overlay_update, wheel_overlay_spin,
            save_giveaway, giveaway_overlay_update, giveaway_overlay_draw, giveaway_overlay_entry,
            save_timers, timers_overlay_update,
            save_tasks, tasks_overlay_update, pomodoro_overlay_update,
            save_goals, goals_overlay_update,
            save_checkins, checkins_overlay_event,
            save_songrequest,
            srqueue_overlay_event,
            nowplaying_overlay_event,
            save_chat, chat_overlay_settings, chat_overlay_message, chat_overlay_alert, chat_overlay_emotes, chat_overlay_assets,
            save_counters, counters_overlay_update,
            save_credits, credits_overlay_settings, credits_overlay_play,
            save_diy, diy_overlay_refresh,
            save_commands, commands_overlay_event,
            save_broadcast,
            save_quotes, save_recaps, save_notes, save_dates,
            save_app_settings,
            hold_saves, release_saves, replace_setup,
            follower_cache_all, note_follower,
            save_profile_data, load_profile_data, delete_profile_data,
            import_font, list_fonts, delete_font,
            backup_data, restore_data,
            take_startup_notice, overlay_client_count, overlay_refused_count,
            overlay_url,
            twitch::twitch_start_device_auth,
            twitch::twitch_poll_device_auth,
            twitch::twitch_load_saved,
            twitch::twitch_get_rewards,
            twitch::twitch_create_reward,
            twitch::twitch_update_reward,
            twitch::twitch_delete_reward,
            twitch::twitch_update_redemption,
            twitch::twitch_create_spark_reward,
            twitch::twitch_connect_eventsub,
            twitch::twitch_connect_chat,
            twitch::twitch_disconnect,
            twitch::twitch_logout,
            twitch::twitch_check_follower,
            twitch::twitch_check_subscriber,
            twitch::twitch_get_follower_count,
            twitch::twitch_get_channel_emotes,
            twitch::twitch_get_global_emotes,
            twitch::twitch_chat_assets, twitch::chat_pronoun,
            twitch::twitch_get_user_info, twitch::twitch_avatars,
            twitch::twitch_send_chat_message,
            twitch::twitch_send_chat_as,
            twitch::twitch_send_announcement,
            twitch::twitch_token_scopes,
            twitch::twitch_required_scopes,
            twitch::twitch_get_stream_info,
            twitch::twitch_start_bot_auth,
            twitch::twitch_poll_bot_auth,
            twitch::twitch_bot_logout,
            twitch::twitch_bot_status,
            twitch::twitch_get_user_by_login,
            twitch::twitch_get_followage,
            twitch::twitch_get_sub_count,
            twitch::twitch_get_ad_schedule,
            twitch::twitch_get_hype_train,
            twitch::twitch_update_channel_info,
            twitch::twitch_get_channel_info,
            twitch::twitch_search_categories,
            twitch::twitch_top_categories,
            twitch::twitch_create_stream_marker,
            twitch::twitch_ban_user,
            twitch::twitch_unban_user,
            twitch::twitch_delete_message,
            twitch::twitch_pin_message,
            twitch::twitch_start_raid,
            twitch::twitch_cancel_raid,
            twitch::twitch_send_shoutout,
            twitch::twitch_create_poll,
            twitch::twitch_end_poll,
            twitch::twitch_get_active_poll,
            twitch::twitch_create_prediction,
            twitch::twitch_end_prediction,
            twitch::twitch_get_active_prediction,
            twitch::twitch_set_moderator,
            twitch::twitch_set_vip,
            twitch::twitch_send_whisper,
            twitch::twitch_start_commercial,
            twitch::twitch_snooze_ad,
            twitch::twitch_get_chat_settings,
            twitch::twitch_set_chat_mode,
            twitch::twitch_eventsub_warnings,
            twitch::twitch_chat_status,
            twitch::sr_search_fallback,
            twitch::twitch_get_channel_card,
        ])
        .build(tauri::generate_context!())
        .expect("error running SPARK")
        .run(|app, event| {
            // Last write on the way out, so a change made in the final half
            // second before closing is not lost.
            if let tauri::RunEvent::Exit = event {
                let _ = flush_data(&app.state::<Shared>());
            }
        });
}

// Milliseconds since 1970, the same clock Date.now() reads in an overlay page.
fn epoch_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64).unwrap_or(0)
}

// ── Check-in commands ─────────────────────────────────────────────────────────

#[tauri::command]
fn save_checkins(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.checkins = data);
}

#[tauri::command]
fn checkins_overlay_event(shared: State<Shared>, event: Value) {
    // The First Claim card stays up until it is cleared, so it is kept for
    // overlays opened or refreshed later. Tests are not.
    match event.get("type").and_then(|x| x.as_str()) {
        Some("first") if event.get("test").and_then(|x| x.as_bool()) != Some(true) => {
            let mut e = event.clone();
            e["_at"] = json!(epoch_ms());
            *shared.overlay_checkins.lock().unwrap() = e.to_string();
        }
        Some("first_clear") => { *shared.overlay_checkins.lock().unwrap() = "{}".into(); }
        _ => {}
    }
    shared.push_overlay_event("checkins", event);
}


// ── Now Playing overlay event ─────────────────────────────────────────────────

#[tauri::command]
fn nowplaying_overlay_event(shared: State<Shared>, event: Value) {
    // The current song and how far along it is, kept for overlays opened or
    // refreshed partway through it.
    {
        let mut cur = shared.overlay_nowplaying.lock().unwrap();
        match event.get("type").and_then(|x| x.as_str()) {
            Some("nowplaying") => {
                *cur = event.clone();
                cur["_at"] = json!(epoch_ms());
            }
            Some("nowplaying_progress") if cur.get("type").is_some() => {
                for k in ["progress", "duration", "isPlaying"] {
                    if let Some(v) = event.get(k) { cur[k] = v.clone(); }
                }
                cur["_at"] = json!(epoch_ms());
            }
            Some("nowplaying_stop") => { *cur = json!({}); }
            _ => {}
        }
    }
    shared.push_overlay_event("nowplaying", event);
}

// ── Song Request ──────────────────────────────────────────────────────────────

#[tauri::command]
fn save_songrequest(shared: State<Shared>, data: Value) {
    put(&shared, |d| d.songrequest = data);
}

#[tauri::command]
fn srqueue_overlay_event(shared: State<Shared>, event: Value) {
    *shared.overlay_srqueue.lock().unwrap() = event.to_string();
    shared.push_overlay_event("srqueue", event);
}

// ── Backup / Restore ──────────────────────────────────────────────────────────

#[tauri::command]
fn backup_data(shared: State<Shared>) -> Result<Value, String> {
    // Profile snapshots live in their own files now, so they have to be folded
    // back in here — without this a backup would quietly stop carrying the
    // user's other profiles. Read BEFORE taking the data lock: all_profile_data
    // takes it itself.
    let profile_data = all_profile_data(&shared);

    let d = shared.data.lock().unwrap();
    // Exclude twitch_tokens from backup
    Ok(json!({
        "wheel":    d.wheel,
        "giveaway": d.giveaway,
        "timers":   d.timers,
        "tasks":    d.tasks,
        "goals":    d.goals,
        "checkins": d.checkins,
        "songrequest": d.songrequest,
        "chat":     d.chat,
        "counters": d.counters,
        "credits":  d.credits,
        "diy":      d.diy,
        "commands": d.commands,
        "broadcast": d.broadcast,
        "settings": d.settings,
        "quotes":   d.quotes,
        "recaps":   d.recaps,
        "notes":    d.notes,
        "dates":    d.dates,
        // { profileId: snapshot }. Absent in backups taken before the split —
        // those carried the snapshots inside settings.profiles[].data instead,
        // and restore_data still understands that shape.
        "profile_data": profile_data,
        "_spark_backup": true,
        "_version": 2,
    }))
}

#[tauri::command]
fn restore_data(shared: State<Shared>, data: Value) -> Result<(), String> {
    if data.get("_spark_backup").and_then(|v| v.as_bool()) != Some(true) {
        return Err("Not a valid SPARK backup file.".into());
    }
    if SAVE_BLOCKED.load(Ordering::SeqCst) { return Err(format!("{}, then restore.", SAVE_BLOCKED_MSG)); }
    // Safety net: snapshot the current (known-good, we're running on it) file
    // before the restore overwrites it, so a bad import is one rename away
    // from undone.
    {
        // Bring the file up to date first, so the safety copy taken next is
        // the setup as it is right now, not as of the last background write.
        let _ = flush_data(&shared);
        let p = shared.data_path.lock().unwrap().clone();
        rotate_backups(&p);
    }
    let path;
    {
        let mut d = shared.data.lock().unwrap();
        if let Some(v) = data.get("wheel")    { d.wheel    = v.clone(); }
        if let Some(v) = data.get("giveaway") { d.giveaway = v.clone(); }
        if let Some(v) = data.get("timers")   { d.timers   = v.clone(); }
        if let Some(v) = data.get("tasks")    { d.tasks    = v.clone(); }
        if let Some(v) = data.get("goals")    { d.goals    = v.clone(); }
        if let Some(v) = data.get("checkins")    { d.checkins    = v.clone(); }
        if let Some(v) = data.get("songrequest") { d.songrequest = v.clone(); }
        if let Some(v) = data.get("chat")     { d.chat     = v.clone(); }
        if let Some(v) = data.get("counters") { d.counters = v.clone(); }
        if let Some(v) = data.get("credits")  { d.credits  = v.clone(); }
        if let Some(v) = data.get("diy")      { d.diy      = v.clone(); }
        if let Some(v) = data.get("commands") { d.commands = v.clone(); }
        if let Some(v) = data.get("broadcast") { d.broadcast = v.clone(); }
        if let Some(v) = data.get("settings") { d.settings = v.clone(); }
        if let Some(v) = data.get("quotes")   { d.quotes   = v.clone(); }
        if let Some(v) = data.get("recaps")   { d.recaps   = v.clone(); }
        if let Some(v) = data.get("notes")    { d.notes    = v.clone(); }
        if let Some(v) = data.get("dates")    { d.dates    = v.clone(); }
        path = shared.data_path.lock().unwrap().clone();
        save_to_disk(&path, &d);
    }

    // Profile snapshots. Two shapes to handle:
    //   v2 backups — a "profile_data" map alongside settings.
    //   v1 backups — the snapshot inline at settings.profiles[].data.
    // Either way they end up as one file per profile, and settings.profiles is
    // left carrying names only.
    {
        let mut snapshots: Vec<(String, Value)> = vec![];

        if let Some(obj) = data.get("profile_data").and_then(|v| v.as_object()) {
            for (id, snap) in obj { snapshots.push((id.clone(), snap.clone())); }
        } else if let Some(arr) = data.get("settings")
            .and_then(|s| s.get("profiles")).and_then(|p| p.as_array()) {
            for p in arr {
                let id = match p.get("id").and_then(|x| x.as_str()) { Some(i) => i.to_string(), None => continue };
                match p.get("data") {
                    Some(v) if !v.is_null() => snapshots.push((id, v.clone())),
                    _ => {}
                }
            }
        }

        // Clear out any profile files belonging to the setup being replaced, so
        // a restore cannot leave a stale snapshot behind under a reused id.
        let dir = profiles_dir(&shared);
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                if e.path().extension().and_then(|x| x.to_str()) == Some("json") {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        for (id, snap) in snapshots {
            let sid = safe_id(&id);
            if sid.is_empty() { continue; }
            if let Ok(b) = serde_json::to_vec(&snap) {
                let _ = std::fs::write(dir.join(format!("{}.json", sid)), &b);
            }
        }

        // Strip the inline copies so settings never carries snapshots again.
        let mut d = shared.data.lock().unwrap();
        strip_inline_profile_data(&mut d.settings);
        save_to_disk(&path, &d);
    }

    Ok(())
}

// Replaces every profiles[].data with null, leaving ids and names alone.
// Used both by the restore path and by the one-time boot migration.
fn strip_inline_profile_data(settings: &mut Value) -> bool {
    let mut changed = false;
    if let Some(arr) = settings.get_mut("profiles").and_then(|p| p.as_array_mut()) {
        for p in arr.iter_mut() {
            if let Some(obj) = p.as_object_mut() {
                match obj.get("data") {
                    Some(v) if !v.is_null() => { obj.insert("data".into(), Value::Null); changed = true; }
                    _ => {}
                }
            }
        }
    }
    changed
}

// ── Update check ──────────────────────────────────────────────────────────────
// Made in Rust like every other remote request: a webview fetch() to a
// third-party site can fail without any error, and a release build has no
// devtools to see why. Every outcome (up to date, a new version, or the real
// error: offline, rate-limited, 404, blocked) comes back to the UI to report.

const UPDATE_REPO: &str = "TheITStreamer/S.P.A.R.K";

// Compares dotted versions numerically. "0.10.0" is NEWER than "0.9.0", which a
// string comparison gets backwards.
fn newer_than(a: &str, b: &str) -> bool {
    let pa: Vec<u32> = a.split('.').map(|p| p.trim().parse().unwrap_or(0)).collect();
    let pb: Vec<u32> = b.split('.').map(|p| p.trim().parse().unwrap_or(0)).collect();
    for i in 0..pa.len().max(pb.len()) {
        let x = pa.get(i).copied().unwrap_or(0);
        let y = pb.get(i).copied().unwrap_or(0);
        if x != y { return x > y; }
    }
    false
}

// Pulls the leading x.y.z out of a tag like "v0.9.0".
fn version_from_tag(tag: &str) -> String {
    let mut out = String::new();
    for c in tag.chars() {
        if c.is_ascii_digit() || c == '.' { out.push(c); }
        else if !out.is_empty() { break; }
    }
    out.trim_matches('.').to_string()
}

#[tauri::command]
async fn check_for_update(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current = env!("CARGO_PKG_VERSION").to_string();
        let _ = &app;

        let c = reqwest::blocking::Client::builder()
            // GitHub REJECTS API requests with no User-Agent. A browser sets one
            // for you; reqwest does not, so it has to be explicit here.
            .user_agent(format!("SPARK/{}", current))
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| e.to_string())?;

        let url = format!("https://api.github.com/repos/{}/releases/latest", UPDATE_REPO);
        let r = c.get(&url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .map_err(|e| format!("Could not reach GitHub: {}", e))?;

        let status = r.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err("GitHub has no published releases for SPARK yet.".into());
        }
        if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            // 60 unauthenticated calls an hour, per connection.
            return Err("GitHub is rate-limiting update checks right now. Try again in an hour.".into());
        }
        if !status.is_success() {
            return Err(format!("GitHub returned {} when asked for the latest release.", status.as_u16()));
        }

        let v: Value = r.json().map_err(|e| format!("GitHub sent something unreadable: {}", e))?;
        let tag = v.get("tag_name").and_then(|x| x.as_str()).unwrap_or("");
        let latest = version_from_tag(tag);
        if latest.is_empty() {
            return Err(format!("Could not read a version number out of the release tag \"{}\".", tag));
        }

        // Prefer a direct installer link when one is attached.
        let dl = v.get("assets").and_then(|a| a.as_array())
            .and_then(|arr| arr.iter().find(|a| {
                a.get("name").and_then(|n| n.as_str())
                    .map(|n| { let n = n.to_ascii_lowercase(); n.ends_with(".exe") || n.ends_with(".msi") })
                    .unwrap_or(false)
            }))
            .and_then(|a| a.get("browser_download_url").and_then(|u| u.as_str()))
            .map(|s| s.to_string())
            .unwrap_or_else(|| v.get("html_url").and_then(|x| x.as_str()).unwrap_or("").to_string());

        Ok(json!({
            "current":   current,
            "latest":    latest,
            "update":    newer_than(&latest, &current),
            "name":      v.get("name").and_then(|x| x.as_str()).unwrap_or(tag),
            // The release notes, so the popup can show what actually changed
            // instead of just a version number.
            "notes":     v.get("body").and_then(|x| x.as_str()).unwrap_or(""),
            "url":       dl,
            "page":      v.get("html_url").and_then(|x| x.as_str()).unwrap_or(""),
            "published": v.get("published_at").and_then(|x| x.as_str()).unwrap_or(""),
        }))
    }).await.map_err(|e| e.to_string())?
}

// ── Simulated keypresses ──────────────────────────────────────────────────────
// For software that has no API but does respond to a hotkey. A command or a
// channel point redeem presses a key combination as if you had typed it.
//
// This goes to whatever window has focus — SPARK cannot aim it at a specific
// program. That is a property of how Windows delivers synthetic input, not a
// shortcut taken here, and the UI says so.

// Accepts things like "ctrl+shift+r", "F13", "alt+F4", "a".
// Modifiers may appear in any order; the last part is the actual key.
fn parse_hotkey(combo: &str) -> Result<(Vec<enigo::Key>, enigo::Key), String> {
    use enigo::Key;

    let parts: Vec<String> = combo
        .split('+')
        .map(|p| p.trim().to_ascii_lowercase())
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() { return Err("No key given.".into()); }

    let (key_part, mod_parts) = parts.split_last().unwrap();

    let mut mods = Vec::new();
    for m in mod_parts {
        mods.push(match m.as_str() {
            "ctrl" | "control" => Key::Control,
            "shift"            => Key::Shift,
            "alt"              => Key::Alt,
            "win" | "meta" | "super" | "cmd" => Key::Meta,
            other => return Err(format!("\"{}\" is not a modifier. Use ctrl, shift, alt or win.", other)),
        });
    }

    // Function keys first — F13 and up exist on no real keyboard, which makes
    // them ideal stream hotkeys: nothing else on the PC reacts by accident.
    //
    // enigo names these as SEPARATE variants (Key::F1 ... Key::F24), NOT as
    // Key::F(n). There is no way to build one from a number, hence the list.
    let key = if let Some(n) = key_part.strip_prefix('f').and_then(|n| n.parse::<u32>().ok()) {
        match n {
            1=>Key::F1,   2=>Key::F2,   3=>Key::F3,   4=>Key::F4,
            5=>Key::F5,   6=>Key::F6,   7=>Key::F7,   8=>Key::F8,
            9=>Key::F9,  10=>Key::F10, 11=>Key::F11, 12=>Key::F12,
           13=>Key::F13, 14=>Key::F14, 15=>Key::F15, 16=>Key::F16,
           17=>Key::F17, 18=>Key::F18, 19=>Key::F19, 20=>Key::F20,
           21=>Key::F21, 22=>Key::F22, 23=>Key::F23, 24=>Key::F24,
            _ => return Err(format!("F{} is not a key. F1 to F24 only.", n)),
        }
    } else {
        match key_part.as_str() {
            "space"                  => Key::Space,
            "enter" | "return"       => Key::Return,
            "tab"                    => Key::Tab,
            "esc" | "escape"         => Key::Escape,
            "backspace"              => Key::Backspace,
            "delete" | "del"         => Key::Delete,
            "home"                   => Key::Home,
            "end"                    => Key::End,
            "pageup"                 => Key::PageUp,
            "pagedown"               => Key::PageDown,
            "up"                     => Key::UpArrow,
            "down"                   => Key::DownArrow,
            "left"                   => Key::LeftArrow,
            "right"                  => Key::RightArrow,
            other => {
                let mut ch = other.chars();
                match (ch.next(), ch.next()) {
                    (Some(c), None) => Key::Unicode(c),
                    _ => return Err(format!("\"{}\" is not a key SPARK understands.", other)),
                }
            }
        }
    };

    Ok((mods, key))
}

#[tauri::command]
async fn send_keypress(combo: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || press_combo(&combo))
        .await.map_err(|e| e.to_string())?
}

// How long the key is held. OBS and some games check the keyboard on a timer
// and miss a key that goes down and up in the same instant.
const KEY_HOLD: std::time::Duration = std::time::Duration::from_millis(60);

// One combination at a time, so two commands firing together cannot mix their
// modifier keys.
static KEYS: Mutex<()> = Mutex::new(());

fn press_combo(combo: &str) -> Result<(), String> {
    let _one = KEYS.lock().unwrap_or_else(|e| e.into_inner());
    use enigo::{Enigo, Settings, Keyboard, Direction};

    let (mods, key) = parse_hotkey(combo)?;
    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| format!("Could not reach the keyboard: {}", e))?;

    // Modifiers down, key tapped, modifiers up IN REVERSE. Releasing them in
    // the order they were pressed can leave a modifier stuck down in some apps,
    // which is far worse than the keypress simply not working.
    for m in &mods {
        enigo.key(*m, Direction::Press).map_err(|e| e.to_string())?;
    }
    let tap = enigo.key(key, Direction::Press).map_err(|e| e.to_string());
    if tap.is_ok() { std::thread::sleep(KEY_HOLD); }
    let _ = enigo.key(key, Direction::Release);
    for m in mods.iter().rev() {
        let _ = enigo.key(*m, Direction::Release);
    }
    tap?;
    Ok(())
}
