use std::sync::atomic::Ordering;
use std::collections::VecDeque;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use serde_json::{json, Value};
use tauri::{Emitter, Manager, State};
use crate::Shared;

// Scopes requested for the broadcaster token. A saved token only carries the
// scopes it was granted, so twitch_token_scopes() lets Settings compare the two
// and prompt for a reconnect when this list has grown.
// Twitch's own docs warn that requesting scopes the app does not actually use
// can get an application suspended, so every entry here must map to a call
// SPARK really makes. The Broadcast tab block below is the reason for the
// second half of this list.
const SCOPES: &str = concat!(
    "channel:read:redemptions channel:manage:redemptions channel:read:subscriptions ",
    "moderator:read:followers bits:read chat:read user:write:chat ",
    "moderator:manage:announcements channel:read:ads ",
    // Broadcast tab. Note two of these pull double duty:
    //   channel:manage:broadcast     title/category/tags AND stream markers
    //   moderator:manage:chat_messages  deleting messages AND pinning them
    "channel:manage:broadcast ",
    "moderator:manage:banned_users moderator:manage:chat_messages ",
    "channel:manage:raids moderator:manage:shoutouts ",
    "channel:manage:polls channel:manage:predictions ",
    "channel:manage:moderators channel:manage:vips user:manage:whispers ",
    // Ads and chat modes, also Broadcast tab.
    // channel:read:ads (above) reads the schedule; these two ACT on it.
    "channel:edit:commercial channel:manage:ads ",
    "moderator:read:chat_settings moderator:manage:chat_settings ",
    // Hype train overlay (a D.I.Y widget type).
    "channel:read:hype_train"
);

// Scopes for an optional bot account. Deliberately minimal: the bot only ever
// SENDS, as chat messages and announcements. Reading chat, EventSub and redeems all stay on the broadcaster token.
// channel:bot is omitted because it would require a matching scope on the
// BROADCASTER's token; making the bot a moderator achieves the same thing.
const BOT_SCOPES: &str = "user:write:chat user:bot moderator:manage:announcements";

// Which stored credential set an operation should use.
#[derive(Clone, Copy, PartialEq)]
pub enum Acct { Broadcaster, Bot }

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

fn save_tokens_for(shared: &Shared, acct: Acct, tokens: Value) {
    let which = match acct { Acct::Broadcaster => "twitch_tokens", Acct::Bot => "bot_tokens" };
    crate::token_store::save(which, &tokens);
    let path = shared.data_path.lock().unwrap().clone();
    let mut d = shared.data.lock().unwrap();
    match acct {
        Acct::Broadcaster => d.twitch_tokens = tokens,
        Acct::Bot         => d.bot_tokens    = tokens,
    }
    crate::save_to_disk(&path, &d);
}

fn save_tokens(shared: &Shared, tokens: Value) {
    save_tokens_for(shared, Acct::Broadcaster, tokens)
}

// True when a bot account has been authorised. Cheap enough to call per send.
pub fn bot_connected(shared: &Shared) -> bool {
    let d = shared.data.lock().unwrap();
    d.bot_tokens.get("access_token").and_then(|x| x.as_str()).map_or(false, |s| !s.is_empty())
}

// ── Device auth ───────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn twitch_start_device_auth(client_id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = crate::http();
        let r = c.post("https://id.twitch.tv/oauth2/device")
            .form(&[("client_id", client_id.as_str()), ("scopes", SCOPES)])
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("Device request failed ({}). Check your Client ID.", r.status()));
        }
        Ok(r.json().map_err(|e| e.to_string())?)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_poll_device_auth(app: tauri::AppHandle, client_id: String, device_code: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let c = crate::http();
        let r = c.post("https://id.twitch.tv/oauth2/token")
            .form(&[
                ("client_id",   client_id.as_str()),
                ("scopes",      SCOPES),
                ("device_code", device_code.as_str()),
                ("grant_type",  "urn:ietf:params:oauth:grant-type:device_code"),
            ]).send().map_err(|e| e.to_string())?;
        let v: Value = r.json().map_err(|e| e.to_string())?;
        if let Some(access) = v.get("access_token").and_then(|x| x.as_str()) {
            let expires_in = v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(14400);
            let refresh = v.get("refresh_token").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let tokens = json!({
                "access_token":  access,
                "refresh_token": refresh,
                "expires_at":    now_secs() + expires_in,
                "client_id":     client_id,
            });
            save_tokens(&shared, tokens);
            // Tokens stay in Rust; the window only needs to know it worked.
            return Ok(json!({"status":"authorized"}));
        }
        let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("authorization_pending");
        Ok(json!({"status":"pending","message":msg}))
    }).await.map_err(|e| e.to_string())?
}

// ── Bot account device auth ───────────────────────────────────────────────────
// Same client_id, same device-code dance — the streamer just authorises it a
// second time while signed in as the bot (a private browser window is easiest).

#[tauri::command]
pub async fn twitch_start_bot_auth(client_id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = crate::http();
        let r = c.post("https://id.twitch.tv/oauth2/device")
            .form(&[("client_id", client_id.as_str()), ("scopes", BOT_SCOPES)])
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("Device request failed ({}). Check your Client ID.", r.status()));
        }
        Ok(r.json().map_err(|e| e.to_string())?)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_poll_bot_auth(app: tauri::AppHandle, client_id: String, device_code: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let c = crate::http();
        let r = c.post("https://id.twitch.tv/oauth2/token")
            .form(&[
                ("client_id",   client_id.as_str()),
                ("scopes",      BOT_SCOPES),
                ("device_code", device_code.as_str()),
                ("grant_type",  "urn:ietf:params:oauth:grant-type:device_code"),
            ]).send().map_err(|e| e.to_string())?;
        let v: Value = r.json().map_err(|e| e.to_string())?;
        if let Some(access) = v.get("access_token").and_then(|x| x.as_str()) {
            let expires_in = v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(14400);
            let refresh = v.get("refresh_token").and_then(|x| x.as_str()).unwrap_or("").to_string();
            save_tokens_for(&shared, Acct::Bot, json!({
                "access_token":  access,
                "refresh_token": refresh,
                "expires_at":    now_secs() + expires_in,
                "client_id":     client_id,
            }));
            // Resolve who this actually is straight away, so Settings can show the
            // bot's name and sends never need a validate() round-trip.
            let (uid, login) = validate(access)?;
            store_identity_for(&shared, Acct::Bot, &uid, &login);
            *shared.bot_send_error.lock().unwrap() = String::new();
            return Ok(json!({"status":"authorized","login":login,"user_id":uid}));
        }
        let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("authorization_pending");
        Ok(json!({"status":"pending","message":msg}))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn twitch_bot_logout(shared: State<Shared>) {
    save_tokens_for(&shared, Acct::Bot, json!({}));
    *shared.bot_send_error.lock().unwrap() = String::new();
}

#[tauri::command]
pub fn twitch_bot_status(shared: State<Shared>) -> Value {
    let (connected, login) = {
        let d = shared.data.lock().unwrap();
        let t = &d.bot_tokens;
        let a = t.get("access_token").and_then(|x| x.as_str()).unwrap_or("");
        (!a.is_empty(), t.get("login").and_then(|x| x.as_str()).unwrap_or("").to_string())
    };
    json!({
        "connected": connected,
        "login":     login,
        "error":     shared.bot_send_error.lock().unwrap().clone(),
    })
}

// ── Token management ──────────────────────────────────────────────────────────

pub fn ensure_token(shared: &Shared) -> Result<(String, String), String> {
    ensure_token_for(shared, Acct::Broadcaster)
}

pub fn ensure_token_for(shared: &Shared, acct: Acct) -> Result<(String, String), String> {
    // Reads the stored credentials for `acct`. Called again after taking the
    // refresh lock, which is the whole point of the double-check below.
    let read = |acct: Acct| {
        let d = shared.data.lock().unwrap();
        let t = match acct { Acct::Broadcaster => &d.twitch_tokens, Acct::Bot => &d.bot_tokens };
        (
            t.get("access_token").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            t.get("refresh_token").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            t.get("expires_at").and_then(|x| x.as_u64()).unwrap_or(0),
            t.get("client_id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            t.get("user_id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            t.get("login").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        )
    };

    let (access, _, expires_at, client_id, _, _) = read(acct);
    if access.is_empty() || client_id.is_empty() {
        return Err("Not connected to Twitch".into());
    }
    if now_secs() + 60 < expires_at { return Ok((access, client_id)); }

    // A refresh is due. Twitch kills the old refresh token as soon as it issues
    // a new one, so only one caller may do this at a time — otherwise the loser
    // presents a dead token and the app looks logged out. Whoever gets the lock
    // second re-reads and usually finds the work already done.
    let _refresh_guard = shared.token_refresh.lock().unwrap_or_else(|e| e.into_inner());
    let (access, refresh, expires_at, client_id, uid, login) = read(acct);
    if access.is_empty() || client_id.is_empty() {
        return Err("Not connected to Twitch".into());
    }
    if now_secs() + 60 < expires_at { return Ok((access, client_id)); }

    let c = crate::http();
    let r = c.post("https://id.twitch.tv/oauth2/token")
        .form(&[
            ("client_id",     client_id.as_str()),
            ("grant_type",    "refresh_token"),
            ("refresh_token", refresh.as_str()),
        ]).send().map_err(|e| e.to_string())?;
    // Twitch having trouble is not the same as the login being refused.
    if r.status().is_server_error() { return Err(format!("Twitch is not answering right now ({})", r.status().as_u16())); }
    let v: Value = r.json().map_err(|e| e.to_string())?;
    let new_access = v.get("access_token").and_then(|x| x.as_str())
        .ok_or("Token refresh failed — please reconnect")?.to_string();
    let new_refresh = v.get("refresh_token").and_then(|x| x.as_str()).unwrap_or(&refresh).to_string();
    let expires_in = v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(14400);
    save_tokens_for(shared, acct, json!({
        "access_token":  new_access.clone(),
        "refresh_token": new_refresh,
        "expires_at":    now_secs() + expires_in,
        "client_id":     client_id.clone(),
        // preserve cached identity across refreshes
        "user_id":       uid,
        "login":         login,
    }));
    Ok((new_access, client_id))
}

pub fn validate(access: &str) -> Result<(String, String), String> {
    let c = crate::http();
    let r = c.get("https://id.twitch.tv/oauth2/validate")
        .header("Authorization", format!("OAuth {}", access))
        .send().map_err(|e| e.to_string())?;
    if r.status().is_server_error() { return Err(format!("Twitch is not answering right now ({})", r.status().as_u16())); }
    if !r.status().is_success() { return Err("Token invalid or expired".into()); }
    let v: Value = r.json().map_err(|e| e.to_string())?;
    Ok((
        v.get("user_id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        v.get("login").and_then(|x| x.as_str()).unwrap_or("").to_string(),
    ))
}

// Persist the validated user_id/login next to the tokens so routine commands
// don't need a validate() round-trip to id.twitch.tv on every call.
fn store_identity(shared: &Shared, uid: &str, login: &str) {
    store_identity_for(shared, Acct::Broadcaster, uid, login)
}

fn store_identity_for(shared: &Shared, acct: Acct, uid: &str, login: &str) {
    // Routes through save_tokens_for so the keychain copy picks up the cached
    // identity too, same as every other field in this blob.
    let mut tokens = {
        let d = shared.data.lock().unwrap();
        match acct { Acct::Broadcaster => d.twitch_tokens.clone(), Acct::Bot => d.bot_tokens.clone() }
    };
    tokens["user_id"] = json!(uid);
    tokens["login"]   = json!(login);
    save_tokens_for(shared, acct, tokens);
}

// Cached (user_id, login). Falls back to validate() once, then caches.
pub fn identity(shared: &Shared, access: &str) -> Result<(String, String), String> {
    identity_for(shared, Acct::Broadcaster, access)
}

pub fn identity_for(shared: &Shared, acct: Acct, access: &str) -> Result<(String, String), String> {
    {
        let d = shared.data.lock().unwrap();
        let t = match acct { Acct::Broadcaster => &d.twitch_tokens, Acct::Bot => &d.bot_tokens };
        let uid   = t.get("user_id").and_then(|x| x.as_str()).unwrap_or("");
        let login = t.get("login").and_then(|x| x.as_str()).unwrap_or("");
        if !uid.is_empty() && !login.is_empty() { return Ok((uid.to_string(), login.to_string())); }
    }
    let (uid, login) = validate(access)?;
    store_identity_for(shared, acct, &uid, &login);
    Ok((uid, login))
}

#[tauri::command]
pub async fn twitch_load_saved(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        // Full validate at boot — this is the one place we always verify the token
        // is live; everything after uses the cached identity.
        let (uid, login) = validate(&access)?;
        store_identity(&shared, &uid, &login);
        Ok(json!({"connected":true,"user_id":uid,"login":login,"client_id":client_id}))
    }).await.map_err(|e| e.to_string())?
}

// ── Rewards listing ───────────────────────────────────────────────────────────

#[tauri::command]
pub async fn twitch_get_rewards(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channel_points/custom_rewards")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let v: Value = r.json().map_err(|e| e.to_string())?;
        // Which rewards SPARK itself created. Only those can have their
        // redemptions read, approved or refunded by SPARK.
        let mine = manageable_reward_ids(&c, &access, &client_id, &uid);
        let rewards: Vec<Value> = v.get("data").and_then(|d| d.as_array()).cloned().unwrap_or_default()
            .into_iter().map(|r| {
                let id = r.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                json!({
                    "id":    r.get("id").cloned().unwrap_or(Value::Null),
                    "title": r.get("title").cloned().unwrap_or(Value::Null),
                    "cost":  r.get("cost").cloned().unwrap_or(Value::Null),
                    "prompt": r.get("prompt").cloned().unwrap_or(Value::Null),
                    "input_required": r.get("is_user_input_required").cloned().unwrap_or(json!(false)),
                    "skip_queue": r.get("should_redemptions_skip_request_queue").cloned().unwrap_or(json!(false)),
                    "manageable": mine.iter().any(|m| m == &id),
                })
            }).collect();
        Ok(json!({"rewards":rewards}))
    }).await.map_err(|e| e.to_string())?
}

// ── SPARK-managed rewards ─────────────────────────────────────────────────────

// IDs of the rewards this app created (only_manageable_rewards=true). Empty
// on any failure: callers treat "unknown" the same as "not SPARK's".
fn manageable_reward_ids(c: &reqwest::blocking::Client, access: &str, client_id: &str, uid: &str) -> Vec<String> {
    let r = c.get("https://api.twitch.tv/helix/channel_points/custom_rewards")
        .query(&[("broadcaster_id", uid), ("only_manageable_rewards", "true")])
        .header("Authorization", format!("Bearer {}", access))
        .header("Client-Id", client_id)
        .send();
    let v: Value = match r { Ok(r) if r.status().is_success() => r.json().unwrap_or(json!({})), _ => return vec![] };
    v.get("data").and_then(|d| d.as_array()).cloned().unwrap_or_default()
        .iter().filter_map(|r| r.get("id").and_then(|x| x.as_str()).map(|s| s.to_string())).collect()
}

// Creates a reward owned by SPARK, so its redeems can be approved or refunded
// from the Home screen's queue. skip_queue true marks every redeem as done the
// moment it happens (nothing waits in the queue); false sends each one to the
// queue for the streamer to approve or refund.
#[tauri::command]
pub async fn twitch_create_spark_reward(app: tauri::AppHandle, title: String, cost: u64, prompt: String, input_required: bool, skip_queue: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if title.trim().is_empty() { return Err("Give the reward a name.".into()); }
        if cost < 1 { return Err("The cost has to be at least 1 point.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/channel_points/custom_rewards")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({
                "title": title.trim(),
                "cost": cost,
                "prompt": prompt,
                "is_user_input_required": input_required,
                "should_redemptions_skip_request_queue": skip_queue,
            }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() {
            return Err(v.get("message").and_then(|x| x.as_str())
                .unwrap_or("Could not create the reward").to_string());
        }
        let rw = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "id":    rw.get("id").cloned().unwrap_or(Value::Null),
            "title": rw.get("title").cloned().unwrap_or(Value::Null),
            "cost":  rw.get("cost").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// Twitch only allows an app to update/refund redemptions of rewards that app
// created itself. These commands let SPARK create and own a reward so rejected
// redeems can hand the points back (dashboard-made rewards can never do that).

#[tauri::command]
pub async fn twitch_create_reward(app: tauri::AppHandle, title: String, cost: u64, prompt: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/channel_points/custom_rewards")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&serde_json::json!({
                "title": title,
                "cost": cost,
                "prompt": prompt,
                "is_user_input_required": true,
            }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().map_err(|e| e.to_string())?;
        if !status.is_success() {
            return Err(v.get("message").and_then(|x| x.as_str())
                .unwrap_or("Create reward failed").to_string());
        }
        let rw = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(serde_json::json!({}));
        Ok(serde_json::json!({
            "id":    rw.get("id").cloned().unwrap_or(Value::Null),
            "title": rw.get("title").cloned().unwrap_or(Value::Null),
            "cost":  rw.get("cost").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_update_reward(app: tauri::AppHandle, reward_id: String, title: String, cost: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.patch("https://api.twitch.tv/helix/channel_points/custom_rewards")
            .query(&[("broadcaster_id", uid.as_str()), ("id", reward_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&serde_json::json!({ "title": title, "cost": cost }))
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            let v: Value = r.json().unwrap_or(serde_json::json!({}));
            return Err(v.get("message").and_then(|x| x.as_str())
                .unwrap_or("Update reward failed").to_string());
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_delete_reward(app: tauri::AppHandle, reward_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.delete("https://api.twitch.tv/helix/channel_points/custom_rewards")
            .query(&[("broadcaster_id", uid.as_str()), ("id", reward_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            let v: Value = r.json().unwrap_or(serde_json::json!({}));
            return Err(v.get("message").and_then(|x| x.as_str())
                .unwrap_or("Delete reward failed").to_string());
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// status: "CANCELED" refunds the viewer's points, "FULFILLED" clears it from
// the dashboard's pending list. Only works while the redemption is UNFULFILLED.
#[tauri::command]
pub async fn twitch_update_redemption(app: tauri::AppHandle, reward_id: String, redemption_id: String, status: String) -> Result<(), String> {
    // Redeems made by Simulate event carry a "test-" id that Twitch has never
    // seen; refunding or fulfilling one has nothing to do.
    if redemption_id.starts_with("test-") { return Ok(()); }
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.patch("https://api.twitch.tv/helix/channel_points/custom_rewards/redemptions")
            .query(&[
                ("broadcaster_id", uid.as_str()),
                ("reward_id", reward_id.as_str()),
                ("id", redemption_id.as_str()),
            ])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&serde_json::json!({ "status": status }))
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            let v: Value = r.json().unwrap_or(serde_json::json!({}));
            return Err(v.get("message").and_then(|x| x.as_str())
                .unwrap_or("Redemption update failed").to_string());
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// ── Follower / subscriber checks ──────────────────────────────────────────────

// Follower status barely changes mid-stream; cache it so busy chat doesn't
// hammer Helix with one API call per !command per user. The TTL and the cache
// itself live in lib.rs.
use crate::follower_fresh;

#[tauri::command]
pub async fn twitch_check_follower(app: tauri::AppHandle, user_id: String, broadcaster_id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let now = now_secs();
        {
            let cache = shared.follower_cache.lock().unwrap();
            if let Some((is_follower, at)) = cache.get(&user_id) {
                if follower_fresh(*is_follower, *at, now) { return Ok(*is_follower); }
            }
        }
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channels/followers")
            .query(&[("broadcaster_id", broadcaster_id.as_str()), ("user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        // An error is reported, never stored: a stored "no" would lock a real
        // follower out of follower-only features.
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Follower check failed")); }
        let is_follower = v.get("total").and_then(|x| x.as_u64())
            .ok_or("Twitch sent an answer SPARK could not read")? > 0;
        {
            let mut cache = shared.follower_cache.lock().unwrap();
            // Light pruning so a very long session can't grow unbounded
            if cache.len() > 5000 { cache.retain(|_, (f, at)| follower_fresh(*f, *at, now)); }
            cache.insert(user_id, (is_follower, now));
        }
        // Flushed to its own file by the background thread, not written here —
        // this runs on the busy path.
        shared.follower_dirty.store(true, Ordering::SeqCst);
        Ok(is_follower)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_check_subscriber(app: tauri::AppHandle, user_id: String, broadcaster_id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/subscriptions/user")
            .query(&[("broadcaster_id", broadcaster_id.as_str()), ("user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        Ok(r.status().is_success())
    }).await.map_err(|e| e.to_string())?
}

// ── EventSub (redeems) ────────────────────────────────────────────────────────

#[tauri::command]
pub fn twitch_disconnect(shared: State<Shared>) {
    shared.twitch_stop.store(true, Ordering::SeqCst);
    shared.chat_stop.store(true, Ordering::SeqCst);
    shared.twitch_running.store(false, Ordering::SeqCst);
}

// Full log out: stop the sockets AND forget the saved tokens, so the app
// doesn't silently reconnect as the same account on next launch.
#[tauri::command]
pub fn twitch_logout(shared: State<Shared>) {
    shared.twitch_stop.store(true, Ordering::SeqCst);
    shared.chat_stop.store(true, Ordering::SeqCst);
    shared.twitch_running.store(false, Ordering::SeqCst);
    save_tokens_for(&shared, Acct::Broadcaster, json!({}));
}

#[tauri::command]
pub async fn twitch_connect_eventsub(app: tauri::AppHandle) -> Result<(), String> {
    // ensure_token() can block on a refresh round-trip, so the whole prologue
    // moves off the main thread like every other Twitch command.
    let setup_app = app.clone();
    let (stop, gen, my_gen) = tauri::async_runtime::spawn_blocking(move || {
        let shared = setup_app.state::<Shared>();
        // Cheap up-front check so the UI gets an immediate error if not connected —
        // the thread fetches its own (fresh) token on every (re)connect.
        ensure_token(&shared)?;
        // Bump the generation: any EventSub thread already running sees a stale
        // generation on its next check and exits. The comparison happens whenever
        // that thread wakes, so exactly one thread survives.
        let my_gen = shared.twitch_gen.fetch_add(1, Ordering::SeqCst) + 1;
        shared.twitch_stop.store(false, Ordering::SeqCst);
        shared.twitch_running.store(true, Ordering::SeqCst);
        Ok::<_, String>((shared.twitch_stop.clone(), shared.twitch_gen.clone(), my_gen))
    }).await.map_err(|e| e.to_string())??;
    // Spawned out here: the listener owns `app` for the life of the connection,
    // and taking it inside the closure above would clash with the State borrow.
    std::thread::spawn(move || { run_eventsub(&app, stop, gen, my_gen); });
    Ok(())
}

fn subscribe(access: &str, client_id: &str, session_id: &str, sub_type: &str, version: &str, condition: Value) -> Result<(), String> {
    let r = crate::http().post("https://api.twitch.tv/helix/eventsub/subscriptions")
        .header("Authorization", format!("Bearer {}", access))
        .header("Client-Id", client_id)
        .json(&json!({
            "type": sub_type, "version": version,
            "condition": condition,
            "transport": {"method":"websocket","session_id":session_id}
        })).send().map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        let status = r.status().as_u16();
        let v: Value = r.json().unwrap_or(json!({}));
        let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("").to_string();
        return Err(if msg.is_empty() { format!("Twitch returned {}", status) } else { msg });
    }
    Ok(())
}

// Twitch sends a keepalive message every ~10s. If the socket goes silent for
// longer than this, it's half-open (PC sleep, network drop) — force a reconnect.
const EVENTSUB_SILENCE_TIMEOUT: Duration = Duration::from_secs(30);
const EVENTSUB_URL: &str = "wss://eventsub.wss.twitch.tv/ws";

type Ws = tungstenite::WebSocket<tungstenite::stream::MaybeTlsStream<std::net::TcpStream>>;

fn set_read_timeout(socket: &Ws) {
    match socket.get_ref() {
        tungstenite::stream::MaybeTlsStream::Plain(s) => { let _ = s.set_read_timeout(Some(Duration::from_millis(500))); }
        tungstenite::stream::MaybeTlsStream::Rustls(s) => { let _ = s.get_ref().set_read_timeout(Some(Duration::from_millis(500))); }
        _ => {}
    }
}

// True only when Twitch says this channel is neither affiliate nor partner.
// Any failure to find out counts as "not known", which is false.
fn is_plain_channel(access: &str, client_id: &str, uid: &str) -> bool {
    let r = crate::http().get("https://api.twitch.tv/helix/users")
        .query(&[("id", uid)])
        .header("Authorization", format!("Bearer {}", access))
        .header("Client-Id", client_id)
        .send();
    let v: Value = match r { Ok(r) if r.status().is_success() => r.json().unwrap_or(json!({})), _ => return false };
    v["data"][0]["broadcaster_type"].as_str() == Some("")
}

// Subscriptions for things only affiliates and partners have.
const AFFILIATE_ONLY: [&str; 8] = [
    "New subs", "Gift subs", "Resubs", "Bits", "Ad breaks",
    "Hype train start", "Hype train progress", "Hype train end",
];

// Every subscription SPARK makes, with the name the user sees if it fails.
// The first one (redeems) is the critical one and is handled separately.
//
// A channel that is not an affiliate has no channel points, subs, bits or ads,
// so Twitch turning those down there is expected and is not reported.
fn subscribe_all(access: &str, client_id: &str, sid: &str, uid: &str) -> (Result<(), String>, Vec<String>) {
    let redeems = subscribe(access, client_id, sid, "channel.channel_points_custom_reward_redemption.add", "1", json!({"broadcaster_user_id":uid}));
    // !! HYPE TRAIN IS VERSION 2. !! v1 was withdrawn on 15 Jan 2026 and now
    // 410s. Copying a neighbour's version without checking would silently
    // never fire.
    let rest: Vec<(&str, &str, &str, Value)> = vec![
        ("Follows",              "channel.follow",               "2", json!({"broadcaster_user_id":uid,"moderator_user_id":uid})),
        ("New subs",             "channel.subscribe",            "1", json!({"broadcaster_user_id":uid})),
        ("Gift subs",            "channel.subscription.gift",    "1", json!({"broadcaster_user_id":uid})),
        ("Resubs",               "channel.subscription.message", "1", json!({"broadcaster_user_id":uid})),
        ("Bits",                 "channel.bits.use",             "1", json!({"broadcaster_user_id":uid})),
        ("Raids",                "channel.raid",                 "1", json!({"to_broadcaster_user_id":uid})),
        // Twitch announces only the START of an ad break; the frontend derives
        // the warning and the finish from the schedule and the duration.
        ("Ad breaks",            "channel.ad_break.begin",       "1", json!({"broadcaster_user_id":uid})),
        // Stream start/stop: no scope needed. They give the frontend a real
        // per-stream boundary for check-ins and the credits roster.
        ("Stream going live",    "stream.online",                "1", json!({"broadcaster_user_id":uid})),
        ("Stream ending",        "stream.offline",               "1", json!({"broadcaster_user_id":uid})),
        ("Hype train start",     "channel.hype_train.begin",     "2", json!({"broadcaster_user_id":uid})),
        ("Hype train progress",  "channel.hype_train.progress",  "2", json!({"broadcaster_user_id":uid})),
        ("Hype train end",       "channel.hype_train.end",       "2", json!({"broadcaster_user_id":uid})),
    ];
    let mut failed: Vec<(&str, String)> = vec![];
    for (label, ty, ver, cond) in rest.iter() {
        if let Err(e) = subscribe(access, client_id, sid, ty, ver, cond.clone()) {
            failed.push((label, e));
        }
    }
    let mut redeems = redeems;
    let expected = redeems.is_err() || failed.iter().any(|(l, _)| AFFILIATE_ONLY.contains(l));
    if expected && is_plain_channel(access, client_id, uid) {
        redeems = Ok(());
        failed.retain(|(l, _)| !AFFILIATE_ONLY.contains(l));
    }
    let warnings = failed.into_iter().map(|(l, e)| format!("{}: {}", l, e)).collect();
    (redeems, warnings)
}

fn publish_eventsub_warnings(app: &tauri::AppHandle, warnings: Vec<String>) {
    {
        let shared = app.state::<Shared>();
        *shared.eventsub_warnings.lock().unwrap() = warnings.clone();
    }
    let _ = app.emit("twitch-eventsub-warnings", json!({ "warnings": warnings }));
}

// Subscriptions that failed on the last connect, for the Settings tab.
#[tauri::command]
pub fn twitch_eventsub_warnings(shared: State<Shared>) -> Vec<String> {
    shared.eventsub_warnings.lock().unwrap().clone()
}

// True when this message id was already handled. Twitch may deliver the same
// notification more than once and the resend carries the same message_id.
fn seen_before(seen: &mut VecDeque<String>, id: &str) -> bool {
    if id.is_empty() { return false; }
    if seen.iter().any(|x| x == id) { return true; }
    seen.push_back(id.to_string());
    while seen.len() > 500 { seen.pop_front(); }
    false
}

fn handle_eventsub_message(app: &tauri::AppHandle, v: &Value, seen: &mut VecDeque<String>) {
    let mtype = v.get("metadata").and_then(|m| m.get("message_type")).and_then(|x| x.as_str()).unwrap_or("");
    if mtype == "revocation" {
        let ty = v["payload"]["subscription"]["type"].as_str().unwrap_or("");
        let why = v["payload"]["subscription"]["status"].as_str().unwrap_or("");
        let mut w = { app.state::<Shared>().eventsub_warnings.lock().unwrap().clone() };
        w.push(format!("{}: Twitch stopped this subscription ({})", ty, why));
        publish_eventsub_warnings(app, w);
        return;
    }
    if mtype != "notification" { return; }
    let mid = v["metadata"]["message_id"].as_str().unwrap_or("");
    if seen_before(seen, mid) { return; }

    let sub_type = v["metadata"]["subscription_type"].as_str().unwrap_or("");
    let ev = &v["payload"]["event"];
    // Channel point redeems
    if sub_type == "channel.channel_points_custom_reward_redemption.add" {
        let _ = app.emit("twitch-redeem", json!({
            "redemption_id": ev["id"],
            "reward_id":    ev["reward"]["id"],
            "reward_title": ev["reward"]["title"],
            "user_id":      ev["user_id"],
            "user_name":    ev["user_name"],
            "user_login":   ev["user_login"],
            "user_input":   ev["user_input"],
        }));
    }
    // Goal: follow
    if sub_type == "channel.follow" {
        // Seed the follower cache immediately — the Helix followers endpoint
        // can lag a real follow by several seconds, and a stale cached "false"
        // would block follow-then-instantly-enter.
        if let Some(fuid) = ev["user_id"].as_str() {
            let shared = app.state::<Shared>();
            shared.follower_cache.lock().unwrap()
                .insert(fuid.to_string(), (true, now_secs()));
            shared.follower_dirty.store(true, Ordering::SeqCst);
        }
        let _ = app.emit("twitch-goal", json!({
            "kind": "follow",
            "user_name": ev["user_name"],
            "user_id": ev["user_id"],
            "amount": 1,
        }));
    }
    // Goal: new sub (not gift)
    if sub_type == "channel.subscribe" {
        let is_gift = ev["is_gift"].as_bool().unwrap_or(false);
        if !is_gift {
            let _ = app.emit("twitch-goal", json!({
                "kind": "sub",
                "user_name": ev["user_name"],
                "amount": 1,
            }));
        }
    }
    // Goal: resub. Marked, so a goal can choose whether resubs count.
    if sub_type == "channel.subscription.message" {
        let _ = app.emit("twitch-goal", json!({
            "kind": "sub",
            "resub": true,
            "user_name": ev["user_name"],
            "amount": 1,
        }));
    }
    // Goal: gift subs (count each individually). Marked as gifts, so the "gifts
    // subs" trigger can tell them from someone subscribing.
    if sub_type == "channel.subscription.gift" {
        let total = ev["total"].as_u64().unwrap_or(1);
        let _ = app.emit("twitch-goal", json!({
            "kind": "sub",
            "gift": true,
            "user_name": ev["user_name"],
            "amount": total,
        }));
    }
    // Goal: bits
    if sub_type == "channel.bits.use" {
        let bits = ev["bits"].as_u64().unwrap_or(0);
        let _ = app.emit("twitch-goal", json!({
            "kind": "bits",
            "user_name": ev["user_name"],
            "amount": bits,
        }));
    }
    // Raid (into this channel)
    if sub_type == "channel.raid" {
        let viewers = ev["viewers"].as_u64().unwrap_or(0);
        let _ = app.emit("twitch-goal", json!({
            "kind": "raid",
            "user_name": ev["from_broadcaster_user_name"],
            "amount": viewers,
        }));
    }
    // Ad break started. duration_seconds is how long Twitch says the break
    // runs for, which is what the "ads finish" trigger counts down from.
    if sub_type == "channel.ad_break.begin" {
        let _ = app.emit("twitch-ad", json!({
            "kind": "begin",
            "duration": ev["duration_seconds"],
            "is_automatic": ev["is_automatic"],
            "started_at": ev["started_at"],
        }));
    }
    // Hype train. The whole payload is forwarded untouched so the widget can
    // use any field Twitch sends, including ones added later.
    if sub_type.starts_with("channel.hype_train.") {
        let phase = sub_type.rsplit('.').next().unwrap_or("");
        let mut payload = ev.clone();
        payload["_phase"] = json!(phase);   // begin | progress | end
        let _ = app.emit("twitch-hypetrain", payload.clone());
        // Straight onto the overlay bus too, so a D.I.Y widget gets it without
        // a round-trip through the app window. "chat" is the tool the D.I.Y
        // runtime long-polls, not a description of the content.
        let shared = app.state::<Shared>();
        let mut oe = payload;
        oe["type"] = json!("hypetrain");
        shared.push_overlay_event("chat", oe);
    }
    // Stream went live / ended. The cached stream info is cleared as well as
    // forwarded: anything asking "am I live" a second later must not be
    // answered from a snapshot taken before this arrived.
    if sub_type == "stream.online" || sub_type == "stream.offline" {
        let live = sub_type == "stream.online";
        {
            let shared = app.state::<Shared>();
            *shared.stream_info_cache.lock().unwrap() = None;
        }
        let _ = app.emit("twitch-stream", json!({
            "live": live,
            "started_at": ev["started_at"],
        }));
    }
}

// Reads whatever the old connection still has buffered and handles it, then
// closes it. Used after a reconnect, once the new connection is confirmed.
fn drain_and_close(app: &tauri::AppHandle, mut old: Ws, seen: &mut VecDeque<String>) {
    use tungstenite::Message;
    for _ in 0..50 {
        match old.read() {
            Ok(Message::Text(txt)) => {
                if let Ok(v) = serde_json::from_str::<Value>(&txt) { handle_eventsub_message(app, &v, seen); }
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    let _ = old.close(None);
}

fn run_eventsub(app: &tauri::AppHandle, stop: std::sync::Arc<std::sync::atomic::AtomicBool>, gen: std::sync::Arc<std::sync::atomic::AtomicU64>, my_gen: u64) {
    use tungstenite::Message;
    // True when this thread has been superseded by a newer connect (or disconnected).
    let stale = || stop.load(Ordering::SeqCst) || gen.load(Ordering::SeqCst) != my_gen;
    let mut url = EVENTSUB_URL.to_string();
    // Message ids already handled, kept across reconnects so a notification
    // redelivered on the new connection is not handled twice.
    let mut seen: VecDeque<String> = VecDeque::new();
    // After Twitch sends session_reconnect, the old connection stays open
    // until the new one says hello. Twitch moves every subscription across on
    // its own, so a reconnect must NOT subscribe again.
    let mut old_socket: Option<Ws> = None;
    loop {
        if stale() {
            if let Some(mut o) = old_socket.take() { let _ = o.close(None); }
            return;
        }

        // Fresh token on every (re)connect — the old one may have expired.
        let creds = {
            let shared = app.state::<Shared>();
            ensure_token(&shared).and_then(|(a, c)| identity(&shared, &a).map(|(u, _)| (a, c, u)))
        };
        let (access, client_id, uid) = match creds {
            Ok(x) => x,
            Err(e) => {
                let _ = app.emit("twitch-status", json!({"connected":false,"error":e}));
                if let Some(mut o) = old_socket.take() { let _ = o.close(None); }
                url = EVENTSUB_URL.to_string();
                for _ in 0..20 { if stale() { return; } std::thread::sleep(Duration::from_millis(500)); }
                continue;
            }
        };

        let mut socket = match tungstenite::connect(&url) {
            Ok((s, _)) => s,
            Err(e) => {
                let _ = app.emit("twitch-status", json!({"connected":false,"error":format!("WS connect failed: {}", e)}));
                if let Some(mut o) = old_socket.take() { let _ = o.close(None); }
                url = EVENTSUB_URL.to_string();
                for _ in 0..6 { if stale() { return; } std::thread::sleep(Duration::from_millis(500)); }
                continue;
            }
        };
        set_read_timeout(&socket);
        let mut reconnect_url: Option<String> = None;
        let mut last_msg = Instant::now();
        loop {
            if stale() {
                let _ = socket.close(None);
                if let Some(mut o) = old_socket.take() { let _ = o.close(None); }
                return;
            }
            match socket.read() {
                Ok(Message::Text(txt)) => {
                    last_msg = Instant::now();
                    let v: Value = match serde_json::from_str(&txt) { Ok(x) => x, Err(_) => continue };
                    let mtype = v.get("metadata").and_then(|m| m.get("message_type")).and_then(|x| x.as_str()).unwrap_or("");
                    match mtype {
                        "session_welcome" => {
                            if let Some(old) = old_socket.take() {
                                // Reconnect: subscriptions came across with the session.
                                drain_and_close(app, old, &mut seen);
                                let _ = app.emit("twitch-status", json!({"connected":true}));
                            } else {
                                let sid = v["payload"]["session"]["id"].as_str().unwrap_or("").to_string();
                                let (redeems, warnings) = subscribe_all(&access, &client_id, &sid, &uid);
                                // Redeems are the critical subscription — surface failure instead of silently showing "connected"
                                match redeems {
                                    Ok(_)  => { let _ = app.emit("twitch-status", json!({"connected":true})); }
                                    Err(e) => { let _ = app.emit("twitch-status", json!({"connected":false,"error":format!("Subscribe to redeems failed: {}", e)})); }
                                }
                                publish_eventsub_warnings(app, warnings);
                            }
                        }
                        "session_reconnect" => {
                            reconnect_url = v["payload"]["session"]["reconnect_url"].as_str().map(|s| s.to_string());
                            break;
                        }
                        _ => handle_eventsub_message(app, &v, &mut seen),
                    }
                }
                Ok(Message::Close(_)) => break,
                Ok(_) => { last_msg = Instant::now(); }
                Err(tungstenite::Error::Io(ref e)) if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut => {
                    // Keepalive watchdog: Twitch sends a message at least every ~10s.
                    // Prolonged silence = half-open socket; tear down and reconnect.
                    if last_msg.elapsed() > EVENTSUB_SILENCE_TIMEOUT { break; }
                    continue;
                }
                Err(_) => break,
            }
        }
        match reconnect_url.take() {
            Some(u) => {
                // Keep this connection open until the new one is welcomed.
                if let Some(mut o) = old_socket.take() { let _ = o.close(None); }
                old_socket = Some(socket);
                url = u;
                continue;
            }
            None => {
                let _ = socket.close(None);
                if let Some(mut o) = old_socket.take() { let _ = o.close(None); }
                if stale() { return; }
                for _ in 0..6 { if stale() { return; } std::thread::sleep(Duration::from_millis(500)); }
                url = EVENTSUB_URL.to_string();
            }
        }
    }
}

// ── Chat listener (IRC via TMI) ───────────────────────────────────────────────
// Uses Twitch IRC WebSocket for reading chat. This is the simplest way to read
// ! commands without requiring a bot account — we read as the broadcaster.

#[tauri::command]
pub async fn twitch_connect_chat(app: tauri::AppHandle, channel: String) -> Result<(), String> {
    // Same shape as twitch_connect_eventsub above — see the note there.
    let setup_app = app.clone();
    let (stop, gen, my_gen) = tauri::async_runtime::spawn_blocking(move || {
        let shared = setup_app.state::<Shared>();
        // Cheap up-front check for immediate UI feedback; the thread refreshes its own token.
        ensure_token(&shared)?;
        // Generation bump — same pattern as EventSub: guarantees a "Reconnect chat"
        // can never leave two IRC threads alive (which would double every ! command).
        let my_gen = shared.chat_gen.fetch_add(1, Ordering::SeqCst) + 1;
        shared.chat_stop.store(false, Ordering::SeqCst);
        Ok::<_, String>((shared.chat_stop.clone(), shared.chat_gen.clone(), my_gen))
    }).await.map_err(|e| e.to_string())??;
    std::thread::spawn(move || { run_chat(&app, &channel, stop, gen, my_gen); });
    Ok(())
}

// Twitch IRC sends a server PING roughly every 5 minutes. We also send our own
// PING every 60s, so 3 minutes of total silence means the socket is dead.
const CHAT_PING_INTERVAL:    Duration = Duration::from_secs(60);
const CHAT_SILENCE_TIMEOUT:  Duration = Duration::from_secs(180);

// Records and announces whether the chat reader is connected, so the header
// can show it. Only emits when something changed.
fn set_chat_status(app: &tauri::AppHandle, connected: bool, error: &str) {
    let v = json!({ "connected": connected, "error": error });
    {
        let shared = app.state::<Shared>();
        let mut cur = shared.chat_status.lock().unwrap();
        if *cur == v { return; }
        *cur = v.clone();
    }
    let _ = app.emit("twitch-chat-status", v);
}

#[tauri::command]
pub fn twitch_chat_status(shared: State<Shared>) -> Value {
    shared.chat_status.lock().unwrap().clone()
}

fn run_chat(app: &tauri::AppHandle, channel: &str, stop: std::sync::Arc<std::sync::atomic::AtomicBool>, gen: std::sync::Arc<std::sync::atomic::AtomicU64>, my_gen: u64) {
    use tungstenite::Message;
    // True when this thread has been superseded by a newer connect (or disconnected).
    let stale = || stop.load(Ordering::SeqCst) || gen.load(Ordering::SeqCst) != my_gen;
    // Said on the way out, unless a newer connection has taken over: the status
    // is that one's to report.
    let bye = || if gen.load(Ordering::SeqCst) == my_gen { set_chat_status(app, false, ""); };
    loop {
        if stale() { bye(); return; }

        // Fresh token on every (re)connect — IRC PASS with an expired token
        // fails auth forever, so never reuse a captured one.
        let creds = {
            let shared = app.state::<Shared>();
            ensure_token(&shared).and_then(|(a, _)| identity(&shared, &a).map(|(_, login)| (a, login)))
        };
        let (access, login) = match creds {
            Ok(x) => x,
            Err(e) => {
                set_chat_status(app, false, &format!("Chat could not sign in: {}", e));
                for _ in 0..20 { if stale() { bye(); return; } std::thread::sleep(Duration::from_millis(500)); }
                continue;
            }
        };

        let mut socket = match tungstenite::connect("wss://irc-ws.chat.twitch.tv:443") {
            Ok((s, _)) => s,
            Err(e) => {
                set_chat_status(app, false, &format!("Could not reach Twitch chat: {}", e));
                for _ in 0..6 { if stale() { bye(); return; } std::thread::sleep(Duration::from_millis(500)); }
                continue;
            }
        };
        set_read_timeout(&socket);
        // authenticate
        let _ = socket.send(Message::Text(format!("PASS oauth:{}", access)));
        let _ = socket.send(Message::Text(format!("NICK {}", login)));
        let _ = socket.send(Message::Text("CAP REQ :twitch.tv/tags twitch.tv/commands".to_string()));
        let chan = if channel.starts_with('#') { channel.to_string() } else { format!("#{}", channel) };
        let _ = socket.send(Message::Text(format!("JOIN {}", chan)));

        let mut last_msg  = Instant::now();
        let mut last_ping = Instant::now();
        loop {
            if stale() { let _ = socket.close(None); bye(); return; }
            match socket.read() {
                Ok(Message::Text(txt)) => {
                    last_msg = Instant::now();
                    // One WS frame can carry SEVERAL IRC lines separated by
                    // \r\n (Twitch batches under load) — handle every line, or
                    // messages get silently dropped during fast chat.
                    for line in txt.split("\r\n").filter(|l| !l.is_empty()) {
                        // PING keepalive
                        if line.starts_with("PING") {
                            let _ = socket.send(Message::Text(line.replacen("PING", "PONG", 1)));
                            continue;
                        }
                        match parse_irc_line(line) {
                            Irc::Chat(msg) => { let _ = app.emit("twitch-chat", msg); }
                            Irc::Clear(c) => {
                                // A deleted message, a timeout/ban, or a full
                                // clear. The app window and every chat overlay
                                // (built-in and D.I.Y) remove what it names.
                                let _ = app.emit("twitch-chat-clear", c.clone());
                                let mut oe = c;
                                oe["type"] = json!("chat-remove");
                                app.state::<Shared>().push_overlay_event("chat", oe);
                            }
                            Irc::Welcome => set_chat_status(app, true, ""),
                            Irc::AuthFailed(why) => set_chat_status(app, false, &format!("Twitch chat refused the login: {}", why)),
                            Irc::Other => {}
                        }
                    }
                }
                Ok(Message::Close(_)) => break,
                Ok(_) => { last_msg = Instant::now(); }
                Err(tungstenite::Error::Io(ref e)) if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut => {
                    // Half-open detection: ping periodically; break on prolonged silence
                    if last_msg.elapsed() > CHAT_SILENCE_TIMEOUT { break; }
                    if last_ping.elapsed() > CHAT_PING_INTERVAL {
                        last_ping = Instant::now();
                        if socket.send(Message::Text("PING :spark".to_string())).is_err() { break; }
                    }
                    continue;
                }
                Err(_) => break,
            }
        }
        if stale() { bye(); return; }
        set_chat_status(app, false, "Chat connection dropped. Reconnecting…");
        for _ in 0..6 { if stale() { bye(); return; } std::thread::sleep(Duration::from_millis(500)); }
    }
}

enum Irc { Chat(Value), Clear(Value), Welcome, AuthFailed(String), Other }

// Splits "@tags :prefix COMMAND params :trailing" into its parts.
fn split_irc(raw: &str) -> (std::collections::HashMap<&str, &str>, &str, &str, &str) {
    let mut tags: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
    let mut rest = raw;
    if let Some(r) = raw.strip_prefix('@') {
        let (tag_str, after) = r.split_once(' ').unwrap_or((r, ""));
        for part in tag_str.split(';') {
            if let Some((k, v)) = part.split_once('=') { tags.insert(k, v); }
        }
        rest = after;
    }
    let mut prefix = "";
    if let Some(r) = rest.strip_prefix(':') {
        let (p, after) = r.split_once(' ').unwrap_or((r, ""));
        prefix = p;
        rest = after;
    }
    let (command, params) = rest.split_once(' ').unwrap_or((rest, ""));
    (tags, prefix, command, params)
}

fn parse_irc_line(raw: &str) -> Irc {
    let (tags, prefix, command, params) = split_irc(raw);
    let trailing = params.split_once(" :").map(|(_, t)| t)
        .or_else(|| params.strip_prefix(':'))
        .unwrap_or("");
    match command {
        "PRIVMSG" => parse_privmsg(&tags, prefix, trailing).map(Irc::Chat).unwrap_or(Irc::Other),
        // One message deleted.
        "CLEARMSG" => Irc::Clear(json!({
            "kind":   "msg",
            "msg_id": tags.get("target-msg-id").copied().unwrap_or(""),
            "login":  tags.get("login").copied().unwrap_or(""),
        })),
        // A user timed out or banned (target-user-id present), or the whole
        // chat cleared by a moderator (no target).
        "CLEARCHAT" => match tags.get("target-user-id").copied() {
            Some(uid) if !uid.is_empty() => Irc::Clear(json!({
                "kind": "user", "user_id": uid, "login": trailing.trim(),
            })),
            _ => Irc::Clear(json!({ "kind": "all" })),
        },
        "001" => Irc::Welcome,
        "NOTICE" if trailing.contains("Login authentication failed") || trailing.contains("Improperly formatted auth") => {
            Irc::AuthFailed(trailing.to_string())
        }
        _ => Irc::Other,
    }
}

fn parse_privmsg(tags: &std::collections::HashMap<&str, &str>, prefix: &str, trailing: &str) -> Option<Value> {
    let username = prefix.split('!').next().unwrap_or("");
    if username.is_empty() { return None; }
    let user_id = tags.get("user-id").copied().unwrap_or("");
    let display_owned = tags.get("display-name").map(|v| unescape_tag(v)).filter(|s| !s.is_empty());
    let display = display_owned.as_deref().unwrap_or(username);
    let is_mod = tags.get("mod").copied().unwrap_or("0") == "1";
    let is_sub = tags.get("subscriber").copied().unwrap_or("0") == "1";
    let badges = tags.get("badges").copied().unwrap_or("");
    let is_broadcaster = badges.split(',').any(|b| b.starts_with("broadcaster/"));
    let is_vip = badges.split(',').any(|b| b.starts_with("vip/"));
    let color = tags.get("color").copied().unwrap_or("");
    // Per-message emote ranges ("id:start-end,start-end/id:...") — covers
    // emotes from ANY channel, since Twitch identifies them per message.
    let emotes = tags.get("emotes").copied().unwrap_or("");
    // Twitch's per-message id. Deleting a single message needs it, and the
    // chat overlays use it to remove a message a moderator deleted.
    let msg_id = tags.get("id").copied().unwrap_or("");

    // Replies carry the name and text of the message being answered.
    let reply_login = tags.get("reply-parent-user-login").copied().unwrap_or("");
    let reply_name = tags.get("reply-parent-display-name").map(|v| unescape_tag(v))
        .filter(|v| !v.is_empty()).unwrap_or_else(|| reply_login.to_string());
    let reply_body = tags.get("reply-parent-msg-body").map(|v| unescape_tag(v)).unwrap_or_default();
    // "first-msg=1" marks the first message this person has ever sent in the channel.
    let first_msg = tags.get("first-msg").copied().unwrap_or("0") == "1";
    let gigantified = tags.get("msg-id").copied().unwrap_or("") == "gigantified-emote-message";
    let bits: u64 = tags.get("bits").and_then(|b| b.parse().ok()).unwrap_or(0);
    // GIFs posted in chat: "start-end|gifId|url", comma-separated. The message
    // text holds a description of each GIF at those positions.
    let gifs = tags.get("gifs").map(|v| unescape_tag(v)).unwrap_or_default();

    // In a Shared Chat, messages typed in another streamer's channel arrive here
    // too, carrying the id of the channel they came from.
    let source_room = tags.get("source-room-id").copied().unwrap_or("");
    let from_shared = !source_room.is_empty() && source_room != tags.get("room-id").copied().unwrap_or("");

    // "/me" messages arrive wrapped as \x01ACTION text\x01.
    let mut message = trailing.trim_end();
    let mut action = false;
    if let Some(inner) = message.strip_prefix("\u{1}ACTION ") {
        message = inner.trim_end_matches('\u{1}');
        action = true;
    }

    Some(json!({
        "username":    username,
        "display":     display,
        "user_id":     user_id,
        "msg_id":      msg_id,
        "message":     message,
        "action":      action,
        "is_mod":      is_mod,
        "is_sub":      is_sub,
        "is_vip":      is_vip,
        "is_broadcaster": is_broadcaster,
        "color":       color,
        "emotes":      emotes,
        "badges":      badges,
        "first_msg":   first_msg,
        "gigantified": gigantified,
        "bits":        bits,
        "from_shared": from_shared,
        "gifs":        gifs,
        "reply_login": reply_login,
        "reply_name":  reply_name,
        "reply_body":  reply_body,
    }))
}

// Undoes IRCv3 tag-value escaping: \s space, \: semicolon, \\ backslash,
// \r and \n line breaks. Any other escaped character stands for itself.
fn unescape_tag(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut it = v.chars();
    while let Some(c) = it.next() {
        if c != '\\' { out.push(c); continue; }
        match it.next() {
            Some('s') => out.push(' '),
            Some(':') => out.push(';'),
            Some('\\') => out.push('\\'),
            Some('r') => out.push('\r'),
            Some('n') => out.push('\n'),
            Some(o) => out.push(o),
            None => {}
        }
    }
    out
}

// ── Outbound send queue ───────────────────────────────────────────────────────
// Every tab in the app funnels its chat output through the two commands below.
// They enqueue rather than send, and one background thread does the sending at
// a pace Twitch will accept.
//
// Why this matters: blowing the rate limit gets you IGNORED FOR AN HOUR unless
// the sender is a mod/VIP/broadcaster, and a burst of command replies plus a
// couple of auto messages is enough to do it.
//
// Pacing: 350ms minimum between sends, a rolling 30s window, and announcements
// additionally throttled to one per 3s. A 429 drops the window cap to a
// conservative 18 for the rest of the session and tells the UI.
//
// Twitch also silently DISCARDS a message identical to the previous one within
// 30 seconds. A repeated "!discord" reply would just vanish, so a repeat gets an
// invisible U+E0000 appended — the standard trick, and viewers never see it.

const SEND_MIN_GAP_MS:      u64 = 350;
const SEND_WINDOW_MS:       u64 = 30_000;
const SEND_WINDOW_MAX:      usize = 90;   // mod/broadcaster headroom
const SEND_WINDOW_MAX_SAFE: usize = 18;   // after a 429
const ANNOUNCE_MIN_GAP_MS:  u64 = 3_000;
const SEND_QUEUE_MAX:       usize = 100;
const DUPE_WINDOW_MS:       u64 = 30_000;
// Stand in for an HTTP status when Twitch took a message but did not show it:
// DROPPED because of what it says, DROPPED_SENDER because of who sent it.
const DROPPED: u16 = 1;
const DROPPED_SENDER: u16 = 2;
const INVISIBLE: &str = "\u{E0000}";

// Twitch refuses chat messages over 500 characters. A little is left spare for
// the invisible character added to a repeat.
const MESSAGE_MAX_CHARS: usize = 490;
// Longest reply, in messages. The rest is cut and ends in "…".
const MESSAGE_MAX_PARTS: usize = 5;

// Splits a long message at spaces into pieces Twitch accepts.
fn split_message(message: &str) -> Vec<String> {
    let mut parts: Vec<String> = vec![];
    let mut rest: Vec<char> = message.trim().chars().collect();
    while rest.len() > MESSAGE_MAX_CHARS {
        if parts.len() + 1 == MESSAGE_MAX_PARTS {
            let mut last: String = rest[..MESSAGE_MAX_CHARS - 1].iter().collect::<String>().trim_end().to_string();
            last.push('…');
            parts.push(last);
            return parts;
        }
        // The last space that fits, or a hard cut through one enormous word.
        let cut = rest[..=MESSAGE_MAX_CHARS].iter().rposition(|c| c.is_whitespace())
            .filter(|i| *i > 0).unwrap_or(MESSAGE_MAX_CHARS);
        parts.push(rest[..cut].iter().collect::<String>().trim_end().to_string());
        rest = rest[cut..].iter().skip_while(|c| c.is_whitespace()).copied().collect();
    }
    if !rest.is_empty() { parts.push(rest.into_iter().collect()); }
    parts
}

fn enqueue(shared: &Shared, item: crate::QueuedSend) {
    let mut q = shared.send_queue.lock().unwrap();
    for part in split_message(&item.message) {
        // A runaway must not balloon memory. Oldest goes first — it's the most
        // stale and the least worth saying by the time we get to it.
        while q.len() >= SEND_QUEUE_MAX { q.pop_front(); }
        q.push_back(crate::QueuedSend { message: part, ..item.clone() });
    }
    shared.send_wake.notify_one();
}

// Unchanged signature, unchanged behaviour: the bot says it when one is
// connected, otherwise the broadcaster does. Every tab in SPARK calls this and
// none of them cares who it comes from, so it deliberately takes no account
// argument — see twitch_send_chat_as below for the case that does.
#[tauri::command]
pub fn twitch_send_chat_message(shared: State<Shared>, message: String) -> Result<(), String> {
    if message.trim().is_empty() { return Ok(()); }
    enqueue(&shared, crate::QueuedSend {
        announce: false, message, color: String::new(), as_acct: None,
    });
    Ok(())
}

// Send as a NAMED account: "bot" or "broadcaster". Used by the Broadcast tab's
// chat box, where you are talking to chat yourself and it matters whose name
// appears.
//
// This is a separate command rather than an optional argument on the one above
// on purpose. That one is called from seven other files; widening its signature
// would put every chat message in SPARK behind an assumption about how missing
// arguments deserialise, and that is not a thing to gamble on for the busiest
// path in the app.
#[tauri::command]
pub fn twitch_send_chat_as(shared: State<Shared>, message: String, as_account: String) -> Result<(), String> {
    if message.trim().is_empty() { return Ok(()); }
    let want = match as_account.as_str() {
        "broadcaster" => Some("broadcaster".to_string()),
        "bot"         => Some("bot".to_string()),
        _             => None,
    };
    enqueue(&shared, crate::QueuedSend {
        announce: false, message, color: String::new(), as_acct: want,
    });
    Ok(())
}

// The actual HTTP call for one chat message, as a given account.
fn post_chat(shared: &Shared, acct: Acct, message: &str) -> Result<(), (u16, String)> {
    let (access, client_id) = ensure_token_for(shared, acct).map_err(|e| (0u16, e))?;
    let (sender_id, _) = identity_for(shared, acct, &access).map_err(|e| (0u16, e))?;
    // The channel is always the broadcaster's, whoever is speaking.
    let broadcaster_id = if acct == Acct::Broadcaster {
        sender_id.clone()
    } else {
        let (b_access, _) = ensure_token(shared).map_err(|e| (0u16, e))?;
        identity(shared, &b_access).map_err(|e| (0u16, e))?.0
    };

    let c = crate::http();
    let r = c.post("https://api.twitch.tv/helix/chat/messages")
        .header("Authorization", format!("Bearer {}", access))
        .header("Client-Id", &client_id)
        .json(&json!({
            "broadcaster_id": broadcaster_id,
            "sender_id":      sender_id,
            "message":        message,
        }))
        .send().map_err(|e| (0u16, e.to_string()))?;
    let status = r.status().as_u16();
    if !r.status().is_success() {
        let v: Value = r.json().unwrap_or(json!({}));
        let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("Failed to send").to_string();
        return Err((status, msg));
    }
    // Twitch can accept a message and still not show it. It says so here, with
    // a reason.
    let v: Value = r.json().unwrap_or(json!({}));
    let first = &v["data"][0];
    if first["is_sent"].as_bool() == Some(false) {
        let why = first["drop_reason"]["message"].as_str().filter(|s| !s.is_empty())
            .unwrap_or("no reason given");
        let status = match first["drop_reason"]["code"].as_str().unwrap_or("") {
            "msg_duplicate" | "automod_held" | "msg_rejected" | "msg_bad_characters" | "channel_settings" => DROPPED,
            _ => DROPPED_SENDER,
        };
        return Err((status, format!("Twitch did not show a message in chat: {}", why)));
    }
    Ok(())
}

fn post_announcement(shared: &Shared, acct: Acct, message: &str, color: &str) -> Result<(), (u16, String)> {
    let (access, client_id) = ensure_token_for(shared, acct).map_err(|e| (0u16, e))?;
    let (moderator_id, _) = identity_for(shared, acct, &access).map_err(|e| (0u16, e))?;
    let broadcaster_id = if acct == Acct::Broadcaster {
        moderator_id.clone()
    } else {
        let (b_access, _) = ensure_token(shared).map_err(|e| (0u16, e))?;
        identity(shared, &b_access).map_err(|e| (0u16, e))?.0
    };
    let col = match color {
        "blue" | "green" | "orange" | "purple" => color,
        _ => "primary",
    };
    let c = crate::http();
    let r = c.post("https://api.twitch.tv/helix/chat/announcements")
        .query(&[("broadcaster_id", broadcaster_id.as_str()), ("moderator_id", moderator_id.as_str())])
        .header("Authorization", format!("Bearer {}", access))
        .header("Client-Id", &client_id)
        .json(&json!({ "message": message, "color": col }))
        .send().map_err(|e| (0u16, e.to_string()))?;
    let status = r.status().as_u16();
    if !r.status().is_success() {
        let v: Value = r.json().unwrap_or(json!({}));
        let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("Failed to send announcement").to_string();
        return Err((status, msg));
    }
    Ok(())
}

// The sender thread. Started once, from setup().
pub fn start_sender(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut recent: VecDeque<u64> = VecDeque::new();
        let mut last_send_ms:     u64 = 0;
        let mut last_announce_ms: u64 = 0;
        let mut last_text = String::new();
        let mut last_text_ms: u64 = 0;
        let mut window_max = SEND_WINDOW_MAX;

        loop {
            // Block until there's something to send.
            let item = {
                let shared = app.state::<Shared>();
                let mut q = shared.send_queue.lock().unwrap();
                while q.is_empty() {
                    q = shared.send_wake.wait(q).unwrap();
                }
                q.pop_front().unwrap()
            };

            // ── Pacing, all done outside the queue lock ──
            loop {
                let now = now_ms();
                while recent.front().map_or(false, |t| now.saturating_sub(*t) > SEND_WINDOW_MS) {
                    recent.pop_front();
                }
                let mut wait = 0u64;
                if recent.len() >= window_max {
                    if let Some(oldest) = recent.front() {
                        wait = wait.max(SEND_WINDOW_MS.saturating_sub(now.saturating_sub(*oldest)) + 50);
                    }
                }
                let since = now.saturating_sub(last_send_ms);
                if since < SEND_MIN_GAP_MS { wait = wait.max(SEND_MIN_GAP_MS - since); }
                if item.announce {
                    let a_since = now.saturating_sub(last_announce_ms);
                    if a_since < ANNOUNCE_MIN_GAP_MS { wait = wait.max(ANNOUNCE_MIN_GAP_MS - a_since); }
                }
                if wait == 0 { break; }
                std::thread::sleep(Duration::from_millis(wait.min(5_000)));
            }

            // ── Duplicate-message workaround ──
            let mut text = item.message.clone();
            let now = now_ms();
            if text == last_text && now.saturating_sub(last_text_ms) < DUPE_WINDOW_MS {
                text.push(' ');
                text.push_str(INVISIBLE);
            }

            // ── Send, bot first when one is connected ──
            let shared = app.state::<Shared>();
            // Which account says it. An explicit choice wins; otherwise the
            // old rule applies (bot when there is one).
            //
            // Note the asymmetry, and it is deliberate: asking for the
            // broadcaster NEVER silently becomes the bot, because the point of
            // choosing is that the message appears under your own name. Asking
            // for the bot when none is connected still falls back to you —
            // better a message from the wrong name than no message at all.
            let want = item.as_acct.as_deref().unwrap_or("");
            let use_bot = match want {
                "broadcaster" => false,
                "bot"         => bot_connected(&shared),
                _             => bot_connected(&shared),
            };
            let mut result = if use_bot {
                if item.announce { post_announcement(&shared, Acct::Bot, &text, &item.color) }
                else             { post_chat(&shared, Acct::Bot, &text) }
            } else {
                Err((0u16, String::new()))   // no bot: go straight to the fallback below
            };

            // Pulled out as owned values so nothing is still borrowing `result`
            // when it gets reassigned below.
            let bot_failure = if use_bot {
                result.as_ref().err().map(|(s, w)| (*s, w.clone()))
            } else { None };

            if let Some((status, why)) = bot_failure {
                // Bot rejected (not a moderator, revoked, token dead). Record
                // why, then say it as the broadcaster so the viewer still gets
                // an answer rather than silence.
                let reason = if why.to_ascii_lowercase().contains("scope") {
                    "Your bot account needs one more permission to post announcements. In Settings, disconnect the bot and connect it again.".to_string()
                } else if status == 401 || status == 403 {
                    format!("Twitch rejected the bot's last message ({}). Make sure the bot account is a moderator in your channel.", status)
                } else { why };
                // The bot itself is fine when only the message was turned down.
                if status != DROPPED { *shared.bot_send_error.lock().unwrap() = reason.clone(); }
                let _ = app.emit("spark-send-error", json!({
                    "kind":   if item.announce { "announce" } else { "chat" },
                    "status": status,
                    "reason": reason,
                    "source": "bot",
                }));
                // A message turned down for what it says (AutoMod, a repeat) is
                // not said again under the streamer's name.
                if status == DROPPED {
                    last_send_ms = now_ms();
                    recent.push_back(last_send_ms);
                    continue;
                }
                result = Err((0u16, String::new()));   // force the fallback
            } else if use_bot {
                shared.bot_send_error.lock().unwrap().clear();
            }

            if result.is_err() {
                result = if item.announce { post_announcement(&shared, Acct::Broadcaster, &text, &item.color) }
                         else             { post_chat(&shared, Acct::Broadcaster, &text) };
            }

            match result {
                Ok(()) => {
                    let t = now_ms();
                    recent.push_back(t);
                    last_send_ms = t;
                    if item.announce { last_announce_ms = t; }
                    last_text = item.message.clone();
                    last_text_ms = t;
                }
                Err((status, why)) => {
                    if status == 429 {
                        // Back right off and stay cautious for the session.
                        window_max = SEND_WINDOW_MAX_SAFE;
                        let _ = app.emit("spark-send-error", json!({
                            "kind": "rate", "status": 429,
                            "reason": "Twitch rate-limited SPARK. Messages are now being sent more slowly.",
                        }));
                        std::thread::sleep(Duration::from_secs(5));
                    } else if !why.is_empty() && why != "Not connected to Twitch" {
                        let _ = app.emit("spark-send-error", json!({
                            "kind":   if item.announce { "announce" } else { "chat" },
                            "status": status,
                            "reason": why,
                            "source": "broadcaster",
                        }));
                    }
                }
            }
        }
    });
}

// ── Send announcement ─────────────────────────────────────────────────────────
// Helix only. Unlike a plain chat message this renders as a highlighted block,
// and it is the one thing the Commands tab needs the extra scope for.
// color: blue | green | orange | purple | primary (primary = channel accent).

#[tauri::command]
pub fn twitch_send_announcement(shared: State<Shared>, message: String, color: String) -> Result<(), String> {
    if message.trim().is_empty() { return Ok(()); }
    enqueue(&shared, crate::QueuedSend {
        announce: true, message, color, as_acct: None,
    });
    Ok(())
}

// Scopes actually attached to the saved token, straight from the validate
// endpoint. Settings compares this against what the app now asks for.
#[tauri::command]
pub async fn twitch_token_scopes(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, _) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://id.twitch.tv/oauth2/validate")
            .header("Authorization", format!("OAuth {}", access))
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Err("Token invalid or expired".into()); }
        let v: Value = r.json().map_err(|e| e.to_string())?;
        Ok(v.get("scopes").and_then(|s| s.as_array()).cloned().unwrap_or_default()
            .into_iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
    }).await.map_err(|e| e.to_string())?
}

// The scopes THIS build asks for. Exposed so the re-auth check has one source
// of truth: adding a scope to SCOPES above is all a future release has to do —
// the startup check picks it up with no matching frontend edit. Local only,
// no network, so it is safe to call on every boot.
#[tauri::command]
pub fn twitch_required_scopes() -> Vec<String> {
    SCOPES.split_whitespace().map(|s| s.to_string()).collect()
}

// ── Stream info (for {uptime} / {game} / {title} command variables) ───────────
// Get Streams carries all three while live but returns nothing when offline, so
// we fall back to Get Channel Information for game/title. Neither needs a scope.
// Cached for 30s — commands can fire in bursts and Helix rate-limits per token.

#[tauri::command]
pub async fn twitch_get_stream_info(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        {
            let cache = shared.stream_info_cache.lock().unwrap();
            if let Some((v, at)) = cache.as_ref() {
                if now_secs().saturating_sub(*at) < 30 { return Ok(v.clone()); }
            }
        }
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, login) = identity(&shared, &access)?;
        let c = crate::http();

        let mut out = json!({ "live": false, "title": "", "game": "", "started_at": "", "viewers": 0, "login": login });

        let r = c.get("https://api.twitch.tv/helix/streams")
            .query(&[("user_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        // Only Twitch answering "no streams" means offline. An error is passed on
        // instead, so nothing treats a hiccup as the stream having ended.
        {
            let status = r.status();
            let v: Value = r.json().unwrap_or(json!({}));
            if !status.is_success() { return Err(helix_err(status, &v, "Could not read your stream info")); }
            if let Some(s) = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()) {
                out["live"]       = json!(true);
                out["title"]      = s.get("title").cloned().unwrap_or(json!(""));
                out["game"]       = s.get("game_name").cloned().unwrap_or(json!(""));
                out["started_at"] = s.get("started_at").cloned().unwrap_or(json!(""));
                out["viewers"]    = s.get("viewer_count").cloned().unwrap_or(json!(0));
            }
        }

        // Offline: still fill in game/title so !game and !title stay useful.
        if out["live"] == json!(false) {
            let r2 = c.get("https://api.twitch.tv/helix/channels")
                .query(&[("broadcaster_id", uid.as_str())])
                .header("Authorization", format!("Bearer {}", access))
                .header("Client-Id", &client_id)
                .send().map_err(|e| e.to_string())?;
            if r2.status().is_success() {
                let v: Value = r2.json().unwrap_or(json!({}));
                if let Some(ch) = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()) {
                    out["title"] = ch.get("title").cloned().unwrap_or(json!(""));
                    out["game"]  = ch.get("game_name").cloned().unwrap_or(json!(""));
                }
            }
        }

        *shared.stream_info_cache.lock().unwrap() = Some((out.clone(), now_secs()));
        Ok(out)
    }).await.map_err(|e| e.to_string())?
}

// ── Goals: fetch follower count and channel emotes ────────────────────────────

#[tauri::command]
pub async fn twitch_get_follower_count(app: tauri::AppHandle, broadcaster_id: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channels/followers")
            .query(&[("broadcaster_id", broadcaster_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not read your follower count")); }
        v.get("total").and_then(|x| x.as_u64()).ok_or("Twitch sent no follower count".to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_get_channel_emotes(app: tauri::AppHandle, broadcaster_id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/chat/emotes")
            .query(&[("broadcaster_id", broadcaster_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not read your channel's emotes")); }
        let emotes: Vec<Value> = v.get("data").and_then(|d| d.as_array()).cloned().unwrap_or_default()
            .into_iter().map(|e| json!({
                "id":   e.get("id").cloned().unwrap_or(Value::Null),
                "name": e.get("name").cloned().unwrap_or(Value::Null),
                "url":  e.get("images").and_then(|i| i.get("url_1x")).cloned().unwrap_or(Value::Null),
                "big":  e.get("images").and_then(|i| i.get("url_4x")).cloned().unwrap_or(Value::Null),
            })).collect();
        Ok(json!({"emotes": emotes}))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_get_global_emotes(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/chat/emotes/global")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Ok(json!({"emotes":[]}));
        }
        let v: Value = r.json().map_err(|e| e.to_string())?;
        let emotes: Vec<Value> = v.get("data").and_then(|d| d.as_array()).cloned().unwrap_or_default()
            .into_iter().map(|e| json!({
                "id":   e.get("id").cloned().unwrap_or(Value::Null),
                "name": e.get("name").cloned().unwrap_or(Value::Null),
                "url":  e.get("images").and_then(|i| i.get("url_1x")).cloned().unwrap_or(Value::Null),
            })).collect();
        Ok(json!({"emotes": emotes}))
    }).await.map_err(|e| e.to_string())?
}

// ── Chat overlay extras: third-party emotes, badge images, pronouns ───────────

// GET a JSON document. A 404 counts as "nothing there" (a channel with no
// account on that service) and returns Ok(None).
fn get_json_opt(url: &str, headers: &[(&str, &str)]) -> Result<Option<Value>, String> {
    let mut req = crate::http().get(url);
    for (k, v) in headers { req = req.header(*k, *v); }
    let r = req.send().map_err(|e| e.to_string())?;
    if r.status() == reqwest::StatusCode::NOT_FOUND { return Ok(None); }
    if !r.status().is_success() { return Err(format!("HTTP {}", r.status().as_u16())); }
    r.json::<Value>().map(Some).map_err(|e| e.to_string())
}

fn https_url(u: &str) -> String {
    if u.starts_with("//") { format!("https:{}", u) } else { u.to_string() }
}

// name -> {u: normal image, b: large image, z: draws on top of the emote before it}
fn add_7tv(out: &mut serde_json::Map<String, Value>, emotes: &Value) {
    for e in emotes.as_array().into_iter().flatten() {
        let name = e.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let data = e.get("data").unwrap_or(&Value::Null);
        let host = data.get("host").and_then(|h| h.get("url")).and_then(|v| v.as_str()).unwrap_or("");
        if name.is_empty() || host.is_empty() { continue; }
        let base = https_url(host);
        let zw = e.get("flags").and_then(|v| v.as_u64()).unwrap_or(0) & 1 == 1
            || data.get("flags").and_then(|v| v.as_u64()).unwrap_or(0) & 256 == 256;
        out.insert(name.to_string(), json!({
            "u": format!("{}/2x.webp", base), "b": format!("{}/4x.webp", base), "z": zw, "s": "7tv",
        }));
    }
}

fn add_bttv(out: &mut serde_json::Map<String, Value>, emotes: &Value) {
    for e in emotes.as_array().into_iter().flatten() {
        let name = e.get("code").and_then(|v| v.as_str()).unwrap_or("");
        let id = e.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if name.is_empty() || id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) { continue; }
        out.insert(name.to_string(), json!({
            "u": format!("https://cdn.betterttv.net/emote/{}/2x", id),
            "b": format!("https://cdn.betterttv.net/emote/{}/3x", id),
            "z": false, "s": "bttv",
        }));
    }
}

fn add_ffz_set(out: &mut serde_json::Map<String, Value>, set: &Value) {
    for e in set.get("emoticons").and_then(|v| v.as_array()).into_iter().flatten() {
        let name = e.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let urls = e.get("animated").filter(|a| a.is_object()).or_else(|| e.get("urls"));
        let Some(urls) = urls else { continue };
        let pick = |keys: &[&str]| keys.iter().find_map(|k| urls.get(*k).and_then(|v| v.as_str())).map(https_url);
        let (Some(small), Some(big)) = (pick(&["2", "1"]), pick(&["4", "2", "1"])) else { continue };
        if name.is_empty() { continue; }
        out.insert(name.to_string(), json!({ "u": small, "b": big, "z": false, "s": "ffz" }));
    }
}

fn add_badges(out: &mut serde_json::Map<String, Value>, body: &Value) {
    for set in body.get("data").and_then(|v| v.as_array()).into_iter().flatten() {
        let Some(set_id) = set.get("set_id").and_then(|v| v.as_str()) else { continue };
        let entry = out.entry(set_id.to_string()).or_insert_with(|| json!({}));
        for ver in set.get("versions").and_then(|v| v.as_array()).into_iter().flatten() {
            let id = ver.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let url = ver.get("image_url_2x").or_else(|| ver.get("image_url_1x")).and_then(|v| v.as_str()).unwrap_or("");
            if !id.is_empty() && !url.is_empty() {
                if let Some(m) = entry.as_object_mut() { m.insert(id.to_string(), json!(url)); }
            }
        }
    }
}

// Everything the chat overlay needs besides the messages themselves. Each
// source is fetched on its own; one that fails adds a line to "errors" and
// the rest still load. Later sources win when two share an emote name, and a
// channel's own emotes win over the global ones.
#[tauri::command]
pub async fn twitch_chat_assets(app: tauri::AppHandle, broadcaster_id: String, sources: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !broadcaster_id.chars().all(|c| c.is_ascii_digit()) || broadcaster_id.is_empty() {
            return Err("No Twitch channel id yet.".to_string());
        }
        let want = |k: &str| sources.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        let mut emotes = serde_json::Map::new();
        let mut badges = serde_json::Map::new();
        let mut errors: Vec<String> = Vec::new();
        let id = broadcaster_id.as_str();

        if want("badges") {
            let shared = app.state::<Shared>();
            match ensure_token(&shared) {
                Ok((access, client_id)) => {
                    let auth = format!("Bearer {}", access);
                    let h = [("Authorization", auth.as_str()), ("Client-Id", client_id.as_str())];
                    match get_json_opt("https://api.twitch.tv/helix/chat/badges/global", &h) {
                        Ok(Some(v)) => add_badges(&mut badges, &v),
                        Ok(None) => {}
                        Err(e) => errors.push(format!("Twitch badges: {}", e)),
                    }
                    let url = format!("https://api.twitch.tv/helix/chat/badges?broadcaster_id={}", id);
                    match get_json_opt(&url, &h) {
                        Ok(Some(v)) => add_badges(&mut badges, &v),
                        Ok(None) => {}
                        Err(e) => errors.push(format!("Twitch channel badges: {}", e)),
                    }
                }
                Err(e) => errors.push(format!("Twitch badges: {}", e)),
            }
        }

        if want("ffz") {
            match get_json_opt("https://api.frankerfacez.com/v1/set/global", &[]) {
                Ok(Some(v)) => {
                    let defaults: Vec<String> = v.get("default_sets").and_then(|d| d.as_array()).into_iter().flatten()
                        .filter_map(|x| x.as_u64().map(|n| n.to_string()).or_else(|| x.as_str().map(String::from))).collect();
                    if let Some(sets) = v.get("sets").and_then(|s| s.as_object()) {
                        for (k, set) in sets { if defaults.contains(k) { add_ffz_set(&mut emotes, set); } }
                    }
                }
                Ok(None) => {}
                Err(e) => errors.push(format!("FFZ global: {}", e)),
            }
            match get_json_opt(&format!("https://api.frankerfacez.com/v1/room/id/{}", id), &[]) {
                Ok(Some(v)) => {
                    if let Some(sets) = v.get("sets").and_then(|s| s.as_object()) {
                        for set in sets.values() { add_ffz_set(&mut emotes, set); }
                    }
                }
                Ok(None) => {}
                Err(e) => errors.push(format!("FFZ channel: {}", e)),
            }
        }

        if want("bttv") {
            match get_json_opt("https://api.betterttv.net/3/cached/emotes/global", &[]) {
                Ok(Some(v)) => add_bttv(&mut emotes, &v),
                Ok(None) => {}
                Err(e) => errors.push(format!("BTTV global: {}", e)),
            }
            match get_json_opt(&format!("https://api.betterttv.net/3/cached/users/twitch/{}", id), &[]) {
                Ok(Some(v)) => {
                    add_bttv(&mut emotes, v.get("sharedEmotes").unwrap_or(&Value::Null));
                    add_bttv(&mut emotes, v.get("channelEmotes").unwrap_or(&Value::Null));
                }
                Ok(None) => {}
                Err(e) => errors.push(format!("BTTV channel: {}", e)),
            }
        }

        if want("seventv") {
            match get_json_opt("https://7tv.io/v3/emote-sets/global", &[]) {
                Ok(Some(v)) => add_7tv(&mut emotes, v.get("emotes").unwrap_or(&Value::Null)),
                Ok(None) => {}
                Err(e) => errors.push(format!("7TV global: {}", e)),
            }
            match get_json_opt(&format!("https://7tv.io/v3/users/twitch/{}", id), &[]) {
                Ok(Some(v)) => add_7tv(&mut emotes, v.get("emote_set").and_then(|s| s.get("emotes")).unwrap_or(&Value::Null)),
                Ok(None) => {}
                Err(e) => errors.push(format!("7TV channel: {}", e)),
            }
        }

        Ok(json!({ "emotes": emotes, "badges": badges, "errors": errors }))
    }).await.map_err(|e| e.to_string())?
}

struct PronounCache {
    // pronoun id -> (subject, object, singular)
    kinds: std::collections::HashMap<String, (String, String, bool)>,
    // login -> (display text or None, fetched at)
    users: std::collections::HashMap<String, (Option<String>, u64)>,
}

fn pronoun_cache() -> &'static std::sync::Mutex<PronounCache> {
    static C: std::sync::OnceLock<std::sync::Mutex<PronounCache>> = std::sync::OnceLock::new();
    C.get_or_init(|| std::sync::Mutex::new(PronounCache {
        kinds: std::collections::HashMap::new(),
        users: std::collections::HashMap::new(),
    }))
}

const PRONOUN_TTL_SECS: u64 = 6 * 3600;

// A viewer's pronouns as set on pronouns.alejo.io ("He/Him", "She/They",
// "Any"), or None when they have not set any. Results are kept for six hours.
#[tauri::command]
pub async fn chat_pronoun(login: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let login = login.trim().to_lowercase();
        if login.is_empty() || !login.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Ok(None);
        }
        {
            let c = pronoun_cache().lock().unwrap();
            if let Some((v, at)) = c.users.get(&login) {
                if now_secs().saturating_sub(*at) < PRONOUN_TTL_SECS { return Ok(v.clone()); }
            }
        }
        let need_kinds = pronoun_cache().lock().unwrap().kinds.is_empty();
        if need_kinds {
            let v = get_json_opt("https://pronouns.alejo.io/v1/pronouns", &[])?.unwrap_or(Value::Null);
            let mut kinds = std::collections::HashMap::new();
            for (k, p) in v.as_object().into_iter().flatten() {
                let sub = p.get("subject").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let obj = p.get("object").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let single = p.get("singular").and_then(|x| x.as_bool()).unwrap_or(false);
                if !sub.is_empty() { kinds.insert(k.clone(), (sub, obj, single)); }
            }
            pronoun_cache().lock().unwrap().kinds = kinds;
        }
        let user = get_json_opt(&format!("https://pronouns.alejo.io/v1/users/{}", login), &[])?;
        let text = user.and_then(|u| {
            let c = pronoun_cache().lock().unwrap();
            let main = u.get("pronoun_id").and_then(|x| x.as_str()).and_then(|id| c.kinds.get(id))?.clone();
            let alt = u.get("alt_pronoun_id").and_then(|x| x.as_str()).and_then(|id| c.kinds.get(id)).cloned();
            Some(match alt {
                Some(a) => format!("{}/{}", main.0, a.0),
                None if main.2 => main.0,
                None => format!("{}/{}", main.0, main.1),
            })
        });
        let mut c = pronoun_cache().lock().unwrap();
        if c.users.len() > 5000 { c.users.clear(); }
        c.users.insert(login, (text.clone(), now_secs()));
        Ok(text)
    }).await.map_err(|e| e.to_string())?
}

// ── Lookups for command variables ─────────────────────────────────────────────

// Same Helix /users endpoint as twitch_get_user_info, but keyed by login rather
// than id — needed because a chat message gives us "@someone", not a user id.
// Also returns created_at so {accountage} works off the same single call.
#[tauri::command]
pub async fn twitch_get_user_by_login(app: tauri::AppHandle, login: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let clean = login.trim().trim_start_matches('@').to_lowercase();
        if clean.is_empty() { return Err("No username given".into()); }
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/users")
            .query(&[("login", clean.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let v: Value = r.json().map_err(|e| e.to_string())?;
        let user = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned();
        let user = match user { Some(u) => u, None => return Err("No such user".into()) };
        Ok(json!({
            "id":                user.get("id").cloned().unwrap_or(Value::Null),
            "login":             user.get("login").cloned().unwrap_or(Value::Null),
            "display_name":      user.get("display_name").cloned().unwrap_or(Value::Null),
            "profile_image_url": user.get("profile_image_url").cloned().unwrap_or(Value::Null),
            "created_at":        user.get("created_at").cloned().unwrap_or(Value::Null),
            "description":       user.get("description").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// When a viewer started following. Returns "" when they don't follow, which the
// frontend renders as "not following" rather than an error.
#[tauri::command]
pub async fn twitch_get_followage(app: tauri::AppHandle, user_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channels/followers")
            .query(&[("broadcaster_id", uid.as_str()), ("user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Ok(String::new()); }
        let v: Value = r.json().map_err(|e| e.to_string())?;
        Ok(v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first())
            .and_then(|f| f.get("followed_at")).and_then(|x| x.as_str())
            .unwrap_or("").to_string())
    }).await.map_err(|e| e.to_string())?
}

// Total subscribers. Uses channel:read:subscriptions, which is in SCOPES.
#[tauri::command]
pub async fn twitch_get_sub_count(app: tauri::AppHandle) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/subscriptions")
            .query(&[("broadcaster_id", uid.as_str()), ("first", "1")])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not read your sub count")); }
        v.get("total").and_then(|x| x.as_u64()).ok_or("Twitch sent no sub count".to_string())
    }).await.map_err(|e| e.to_string())?
}

// ── Ad schedule ───────────────────────────────────────────────────────────────
// Twitch has no "an ad is coming" event, so the only way to warn ahead of one
// is to ask when the next break is due and watch the clock. next_ad_at is
// passed on as Twitch sends it: Unix seconds, or 0 when nothing is scheduled.
// The frontend treats anything in the past as "no ad due".
//
// Needs channel:read:ads, which older logins do not carry, so a plain error is
// returned rather than a panic and the Commands tab shows its reconnect banner.
#[tauri::command]
pub async fn twitch_get_ad_schedule(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channels/ads")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() {
            return Err(v.get("message").and_then(|x| x.as_str())
                .unwrap_or("Ad schedule lookup failed").to_string());
        }
        let d = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "next_ad_at":        d.get("next_ad_at").cloned().unwrap_or(Value::Null),
            "last_ad_at":        d.get("last_ad_at").cloned().unwrap_or(Value::Null),
            "duration":          d.get("duration").cloned().unwrap_or(Value::Null),
            "preroll_free_time": d.get("preroll_free_time").cloned().unwrap_or(Value::Null),
            "snooze_count":      d.get("snooze_count").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// ── Get user profile picture ──────────────────────────────────────────────────

#[tauri::command]
pub async fn twitch_get_user_info(app: tauri::AppHandle, user_id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/users")
            .query(&[("id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let v: Value = r.json().map_err(|e| e.to_string())?;
        let user = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "id":           user.get("id").cloned().unwrap_or(Value::Null),
            "login":        user.get("login").cloned().unwrap_or(Value::Null),
            "display_name": user.get("display_name").cloned().unwrap_or(Value::Null),
            "profile_image_url": user.get("profile_image_url").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// Profile picture addresses for a list of user ids: { id: address }. An id
// Twitch does not know is left out. Get Users takes 100 ids at a time and needs
// no extra scope.
#[tauri::command]
pub async fn twitch_avatars(app: tauri::AppHandle, user_ids: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ids: Vec<&String> = user_ids.iter()
            .filter(|i| !i.is_empty() && i.chars().all(|c| c.is_ascii_digit())).collect();
        let mut out = serde_json::Map::new();
        if ids.is_empty() { return Ok(Value::Object(out)); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        for part in ids.chunks(100) {
            let query: Vec<(&str, &str)> = part.iter().map(|i| ("id", i.as_str())).collect();
            let r = crate::http().get("https://api.twitch.tv/helix/users")
                .query(&query)
                .header("Authorization", format!("Bearer {}", access))
                .header("Client-Id", &client_id)
                .send().map_err(|e| e.to_string())?;
            let status = r.status();
            let v: Value = r.json().unwrap_or(json!({}));
            if !status.is_success() { return Err(helix_err(status, &v, "Could not read profile pictures")); }
            for u in v.get("data").and_then(|d| d.as_array()).into_iter().flatten() {
                if let (Some(id), Some(url)) = (u.get("id").and_then(|x| x.as_str()), u.get("profile_image_url").and_then(|x| x.as_str())) {
                    if !url.is_empty() { out.insert(id.to_string(), json!(url)); }
                }
            }
        }
        Ok(Value::Object(out))
    }).await.map_err(|e| e.to_string())?
}

// Another channel's last category and its box art, for the Shoutout card and
// {targetgame}. Get Channel Information and Get Games work for any channel and
// need no extra scope. game_name is "" when the channel never set one.
#[tauri::command]
pub async fn twitch_get_channel_card(app: tauri::AppHandle, user_id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if user_id.trim().is_empty() { return Err("No channel given.".to_string()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channels")
            .query(&[("broadcaster_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not read that channel")); }
        let ch = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        let game_id = ch.get("game_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let game_name = ch.get("game_name").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let mut box_art = String::new();
        if !game_id.is_empty() {
            if let Ok(r) = c.get("https://api.twitch.tv/helix/games")
                .query(&[("id", game_id.as_str())])
                .header("Authorization", format!("Bearer {}", access))
                .header("Client-Id", &client_id)
                .send()
            {
                let g: Value = r.json().unwrap_or(json!({}));
                if let Some(u) = g.get("data").and_then(|d| d.as_array()).and_then(|a| a.first())
                    .and_then(|x| x.get("box_art_url")).and_then(|x| x.as_str())
                {
                    box_art = u.replace("{width}x{height}", "600x800");
                }
            }
        }
        Ok(json!({
            "game_id":   game_id,
            "game_name": game_name,
            "title":     ch.get("title").cloned().unwrap_or(json!("")),
            "box_art":   box_art,
        }))
    }).await.map_err(|e| e.to_string())?
}

// ── Broadcast tab ─────────────────────────────────────────────────────────────
// Everything the Broadcast tab calls. Grouped here rather than scattered so the
// scope list at the top of this file has one obvious place to point at.
//
// All of these follow the same shape as the rest of the file: async command,
// spawn_blocking around a blocking reqwest call, so nothing touches the UI
// thread. See the 5 Aug session notes for why that matters.

// Small helper: Helix returns errors as {"message": "..."} and the raw status
// on its own is useless to show a streamer mid-broadcast.
fn helix_err(status: reqwest::StatusCode, body: &Value, fallback: &str) -> String {
    body.get("message").and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{} ({})", fallback, status.as_u16()))
}

// Modify Channel Information. Every field is optional — sending only the ones
// that changed avoids clobbering a title when the user only picked a category.
// Tags replace the existing set wholesale; that is Twitch's behaviour, not ours.
#[tauri::command]
pub async fn twitch_update_channel_info(
    app: tauri::AppHandle,
    title: Option<String>,
    game_id: Option<String>,
    tags: Option<Vec<String>>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;

        let mut body = serde_json::Map::new();
        if let Some(t) = title.as_ref() {
            let t = t.trim();
            if t.is_empty() { return Err("A stream title cannot be empty.".into()); }
            if t.chars().count() > 140 { return Err("Titles are limited to 140 characters.".into()); }
            body.insert("title".into(), json!(t));
        }
        if let Some(g) = game_id.as_ref() { body.insert("game_id".into(), json!(g)); }
        if let Some(tg) = tags.as_ref() {
            // Twitch: max 10 tags, 25 characters each, no spaces inside a tag.
            let cleaned: Vec<String> = tg.iter()
                .map(|s| s.trim().replace(' ', ""))
                .filter(|s| !s.is_empty())
                .take(10)
                .collect();
            if cleaned.iter().any(|s| s.chars().count() > 25) {
                return Err("Tags are limited to 25 characters each.".into());
            }
            body.insert("tags".into(), json!(cleaned));
        }
        if body.is_empty() { return Ok(()); }

        let c = crate::http();
        let r = c.patch("https://api.twitch.tv/helix/channels")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&Value::Object(body))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(status, &v, "Could not update your channel"));
        }
        // The cached copy is now wrong by definition.
        *shared.stream_info_cache.lock().unwrap() = None;
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// Current title, category (id AND name) and tags. Get Streams does not return
// tags or a game id reliably, so the Broadcast tab reads the channel directly
// rather than reusing the cached twitch_get_stream_info.
#[tauri::command]
pub async fn twitch_get_channel_info(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/channels")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not read your channel")); }
        let ch = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "title":     ch.get("title").cloned().unwrap_or(json!("")),
            "game_id":   ch.get("game_id").cloned().unwrap_or(json!("")),
            "game_name": ch.get("game_name").cloned().unwrap_or(json!("")),
            "tags":      ch.get("tags").cloned().unwrap_or(json!([])),
            "language":  ch.get("broadcaster_language").cloned().unwrap_or(json!("")),
        }))
    }).await.map_err(|e| e.to_string())?
}

// Category search for the picker. Needs no scope, so it stays available even if
// the user has not reconnected for the Broadcast scopes yet.
#[tauri::command]
pub async fn twitch_search_categories(app: tauri::AppHandle, query: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let q = query.trim().to_string();
        if q.is_empty() { return Ok(json!([])); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/search/categories")
            .query(&[("query", q.as_str()), ("first", "12")])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Category search failed")); }
        let list: Vec<Value> = v.get("data").and_then(|d| d.as_array()).cloned().unwrap_or_default()
            .into_iter().map(|g| json!({
                "id":       g.get("id").cloned().unwrap_or(Value::Null),
                "name":     g.get("name").cloned().unwrap_or(Value::Null),
                // box_art_url carries {width}x{height} placeholders.
                "box_art":  g.get("box_art_url").and_then(|x| x.as_str())
                             .map(|s| s.replace("{width}", "52").replace("{height}", "72"))
                             .map(Value::from).unwrap_or(Value::Null),
            })).collect();
        Ok(Value::Array(list))
    }).await.map_err(|e| e.to_string())?
}

// The categories with the most viewers on Twitch right now, for quick picks
// under the category search. Needs no scope, like the search above.
#[tauri::command]
pub async fn twitch_top_categories(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/games/top")
            .query(&[("first", "24")])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not load popular categories")); }
        let list: Vec<Value> = v.get("data").and_then(|d| d.as_array()).cloned().unwrap_or_default()
            .into_iter().map(|g| json!({
                "id":       g.get("id").cloned().unwrap_or(Value::Null),
                "name":     g.get("name").cloned().unwrap_or(Value::Null),
                "box_art":  g.get("box_art_url").and_then(|x| x.as_str())
                             .map(|s| s.replace("{width}", "52").replace("{height}", "72"))
                             .map(Value::from).unwrap_or(Value::Null),
            })).collect();
        Ok(Value::Array(list))
    }).await.map_err(|e| e.to_string())?
}

// Stream marker. Free with channel:manage:broadcast — same scope as the title
// edit above, which is why it lives in this tab rather than costing its own.
// Twitch rejects markers when the channel is not live; say so plainly.
#[tauri::command]
pub async fn twitch_create_stream_marker(app: tauri::AppHandle, description: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let mut body = json!({ "user_id": uid });
        let d = description.trim();
        if !d.is_empty() { body["description"] = json!(d.chars().take(140).collect::<String>()); }

        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/streams/markers")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&body)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err("Markers only work while you are live.".into());
        }
        if !status.is_success() { return Err(helix_err(status, &v, "Could not create a marker")); }
        let m = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "id":       m.get("id").cloned().unwrap_or(Value::Null),
            "position": m.get("position_seconds").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// ── Moderation ────────────────────────────────────────────────────────────────
// SPARK is always acting AS the broadcaster, so moderator_id is always our own
// user id. Twitch still wants both parameters spelled out.

// Timeout when duration is Some, permanent ban when None. One endpoint covers
// both, and collapsing them here keeps the two buttons in the UI honest about
// being the same underlying action.
#[tauri::command]
pub async fn twitch_ban_user(
    app: tauri::AppHandle,
    user_id: String,
    duration: Option<u32>,
    reason: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if user_id.trim().is_empty() { return Err("No user to act on.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;

        let mut d = serde_json::Map::new();
        d.insert("user_id".into(), json!(user_id));
        if let Some(secs) = duration {
            // Twitch caps a timeout at 1209600 seconds (14 days).
            d.insert("duration".into(), json!(secs.clamp(1, 1_209_600)));
        }
        if let Some(r) = reason.as_ref() {
            let r = r.trim();
            if !r.is_empty() { d.insert("reason".into(), json!(r.chars().take(500).collect::<String>())); }
        }

        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/moderation/bans")
            .query(&[("broadcaster_id", uid.as_str()), ("moderator_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({ "data": Value::Object(d) }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            // The most common failure by far: you cannot time out a mod, and
            // the raw message does not say so clearly.
            if status == reqwest::StatusCode::BAD_REQUEST {
                let m = v.get("message").and_then(|x| x.as_str()).unwrap_or("");
                if m.to_lowercase().contains("moderator") {
                    return Err("You cannot time out or ban a moderator. Remove their mod status first.".into());
                }
            }
            return Err(helix_err(status, &v, "That moderation action failed"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_unban_user(app: tauri::AppHandle, user_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if user_id.trim().is_empty() { return Err("No user to act on.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.delete("https://api.twitch.tv/helix/moderation/bans")
            .query(&[("broadcaster_id", uid.as_str()), ("moderator_id", uid.as_str()),
                     ("user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(status, &v, "Could not undo that"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// Delete one message, or clear the whole chat when message_id is empty.
// message_id comes from the IRC "id" tag (see parse_irc) and is the only handle
// Twitch gives us for a specific message.
#[tauri::command]
pub async fn twitch_delete_message(app: tauri::AppHandle, message_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();

        let mut q = vec![("broadcaster_id", uid.clone()), ("moderator_id", uid.clone())];
        if !message_id.trim().is_empty() { q.push(("message_id", message_id.clone())); }

        let r = c.delete("https://api.twitch.tv/helix/moderation/chat")
            .query(&q)
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            // Twitch refuses to delete anything older than 6 hours, and refuses
            // outright to delete a broadcaster's or moderator's message.
            if status == reqwest::StatusCode::NOT_FOUND {
                return Err("That message is too old to delete, or has already gone.".into());
            }
            if status == reqwest::StatusCode::FORBIDDEN {
                return Err("Twitch does not allow deleting a moderator's or the broadcaster's messages.".into());
            }
            return Err(helix_err(status, &v, "Could not delete that message"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// Pin / unpin. Free with moderator:manage:chat_messages — the same scope the
// delete above already needs.
#[tauri::command]
pub async fn twitch_pin_message(app: tauri::AppHandle, message_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if message_id.trim().is_empty() { return Err("No message to pin.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.put("https://api.twitch.tv/helix/chat/pins")
            .query(&[
                ("broadcaster_id", uid.as_str()),
                ("moderator_id",   uid.as_str()),
                ("message_id",     message_id.as_str()),
            ])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .header("Content-Length", "0")
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(status, &v, "Could not pin that message"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// ── Quick actions ─────────────────────────────────────────────────────────────

// Raid. Twitch does NOT start the raid immediately — it opens the 90-second
// warning on stream and the raid fires when that elapses (or when you click
// through on Twitch). Say so, or it looks broken.
#[tauri::command]
pub async fn twitch_start_raid(app: tauri::AppHandle, target_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if target_id.trim().is_empty() { return Err("Pick a channel to raid first.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        if target_id == uid { return Err("You cannot raid your own channel.".into()); }
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/raids")
            .query(&[("from_broadcaster_id", uid.as_str()), ("to_broadcaster_id", target_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            if status == reqwest::StatusCode::BAD_REQUEST {
                return Err("Twitch refused that raid. The channel may not exist, or you may already have a raid pending.".into());
            }
            if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                return Err("You are raiding too often — Twitch is rate-limiting it.".into());
            }
            return Err(helix_err(status, &v, "Could not start that raid"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_cancel_raid(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.delete("https://api.twitch.tv/helix/raids")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if status == reqwest::StatusCode::NOT_FOUND { return Err("There is no raid to cancel.".into()); }
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(status, &v, "Could not cancel the raid"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// Shoutout. Twitch enforces two cooldowns of its own (2 minutes between any two
// shoutouts, 60 minutes per target) and requires the channel to be live.
#[tauri::command]
pub async fn twitch_send_shoutout(app: tauri::AppHandle, target_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if target_id.trim().is_empty() { return Err("Pick someone to shout out first.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        if target_id == uid { return Err("You cannot shout out your own channel.".into()); }
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/chat/shoutouts")
            .query(&[("from_broadcaster_id", uid.as_str()),
                     ("to_broadcaster_id", target_id.as_str()),
                     ("moderator_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                return Err("Twitch is still cooling down from the last shoutout. It allows one every 2 minutes, and one per channel per hour.".into());
            }
            if status == reqwest::StatusCode::BAD_REQUEST {
                return Err("Shoutouts only work while you are live.".into());
            }
            return Err(helix_err(status, &v, "Could not send that shoutout"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// ── Polls and predictions ─────────────────────────────────────────────────────

#[tauri::command]
pub async fn twitch_create_poll(
    app: tauri::AppHandle,
    title: String,
    choices: Vec<String>,
    duration: u32,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let title = title.trim().to_string();
        if title.is_empty() { return Err("Give the poll a question.".into()); }
        if title.chars().count() > 60 { return Err("Poll questions are limited to 60 characters.".into()); }
        let opts: Vec<String> = choices.iter().map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()).collect();
        if opts.len() < 2 { return Err("A poll needs at least two answers.".into()); }
        if opts.len() > 5 { return Err("Twitch allows five answers at most.".into()); }
        if opts.iter().any(|o| o.chars().count() > 25) {
            return Err("Poll answers are limited to 25 characters each.".into());
        }

        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/polls")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({
                "broadcaster_id": uid,
                "title": title,
                "choices": opts.iter().map(|t| json!({"title": t})).collect::<Vec<Value>>(),
                // Twitch accepts 15..1800 seconds.
                "duration": duration.clamp(15, 1800),
            }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() {
            if status == reqwest::StatusCode::BAD_REQUEST {
                return Err("Twitch refused that poll. You may already have one running — only one poll can be active at a time.".into());
            }
            return Err(helix_err(status, &v, "Could not create that poll"));
        }
        let p = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({ "id": p.get("id").cloned().unwrap_or(Value::Null) }))
    }).await.map_err(|e| e.to_string())?
}

// status: "TERMINATED" ends it and shows the result, "ARCHIVED" hides it.
#[tauri::command]
pub async fn twitch_end_poll(app: tauri::AppHandle, poll_id: String, status: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if poll_id.trim().is_empty() { return Err("No poll to end.".into()); }
        let st = if status == "ARCHIVED" { "ARCHIVED" } else { "TERMINATED" };
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.patch("https://api.twitch.tv/helix/polls")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({ "broadcaster_id": uid, "id": poll_id, "status": st }))
            .send().map_err(|e| e.to_string())?;
        let s = r.status();
        if !s.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(s, &v, "Could not end that poll"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// The one currently-running poll, or null. Used to show live results and to
// keep the End button honest across an app restart.
#[tauri::command]
pub async fn twitch_get_active_poll(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/polls")
            .query(&[("broadcaster_id", uid.as_str()), ("first", "1")])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Ok(Value::Null); }
        let v: Value = r.json().unwrap_or(json!({}));
        let p = match v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()) {
            Some(p) => p.clone(), None => return Ok(Value::Null),
        };
        if p.get("status").and_then(|x| x.as_str()) != Some("ACTIVE") { return Ok(Value::Null); }
        Ok(json!({
            "id":      p.get("id").cloned().unwrap_or(Value::Null),
            "title":   p.get("title").cloned().unwrap_or(Value::Null),
            "ends_at": p.get("ends_at").cloned().unwrap_or(Value::Null),
            "choices": p.get("choices").and_then(|c| c.as_array()).map(|arr| arr.iter().map(|ch| json!({
                "title": ch.get("title").cloned().unwrap_or(Value::Null),
                "votes": ch.get("votes").cloned().unwrap_or(json!(0)),
            })).collect::<Vec<Value>>()).unwrap_or_default(),
        }))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_create_prediction(
    app: tauri::AppHandle,
    title: String,
    outcomes: Vec<String>,
    window: u32,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let title = title.trim().to_string();
        if title.is_empty() { return Err("Give the prediction a question.".into()); }
        if title.chars().count() > 45 { return Err("Prediction questions are limited to 45 characters.".into()); }
        let outs: Vec<String> = outcomes.iter().map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()).collect();
        // Twitch takes 2 to 10 outcomes.
        if outs.len() < 2 { return Err("A prediction needs at least two outcomes.".into()); }
        if outs.len() > 10 { return Err("Twitch allows ten outcomes at most.".into()); }
        if outs.iter().any(|o| o.chars().count() > 25) {
            return Err("Prediction outcomes are limited to 25 characters each.".into());
        }

        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/predictions")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({
                "broadcaster_id": uid,
                "title": title,
                "outcomes": outs.iter().map(|t| json!({"title": t})).collect::<Vec<Value>>(),
                "prediction_window": window.clamp(30, 1800),
            }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() {
            if status == reqwest::StatusCode::BAD_REQUEST {
                return Err("Twitch refused that prediction. You may already have one running — only one can be active at a time.".into());
            }
            return Err(helix_err(status, &v, "Could not create that prediction"));
        }
        Ok(json!({ "id": v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first())
                     .and_then(|p| p.get("id")).cloned().unwrap_or(Value::Null) }))
    }).await.map_err(|e| e.to_string())?
}

// status: RESOLVED (needs winning_outcome_id) | CANCELED | LOCKED
#[tauri::command]
pub async fn twitch_end_prediction(
    app: tauri::AppHandle,
    prediction_id: String,
    status: String,
    winning_outcome_id: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if prediction_id.trim().is_empty() { return Err("No prediction to end.".into()); }
        let st = match status.as_str() {
            "RESOLVED" | "CANCELED" | "LOCKED" => status.as_str(),
            _ => "CANCELED",
        };
        if st == "RESOLVED" && winning_outcome_id.as_deref().unwrap_or("").is_empty() {
            return Err("Pick the winning outcome first.".into());
        }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let mut body = json!({ "broadcaster_id": uid, "id": prediction_id, "status": st });
        if st == "RESOLVED" {
            body["winning_outcome_id"] = json!(winning_outcome_id.unwrap_or_default());
        }
        let c = crate::http();
        let r = c.patch("https://api.twitch.tv/helix/predictions")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&body)
            .send().map_err(|e| e.to_string())?;
        let s = r.status();
        if !s.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(s, &v, "Could not end that prediction"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// Active or locked prediction, or null. A LOCKED one still needs resolving, so
// unlike polls this deliberately does not filter it out.
#[tauri::command]
pub async fn twitch_get_active_prediction(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/predictions")
            .query(&[("broadcaster_id", uid.as_str()), ("first", "1")])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        if !r.status().is_success() { return Ok(Value::Null); }
        let v: Value = r.json().unwrap_or(json!({}));
        let p = match v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()) {
            Some(p) => p.clone(), None => return Ok(Value::Null),
        };
        let st = p.get("status").and_then(|x| x.as_str()).unwrap_or("");
        if st != "ACTIVE" && st != "LOCKED" { return Ok(Value::Null); }
        Ok(json!({
            "id":     p.get("id").cloned().unwrap_or(Value::Null),
            "title":  p.get("title").cloned().unwrap_or(Value::Null),
            "status": st,
            "locks_at": p.get("locks_at").cloned().unwrap_or(Value::Null),
            "outcomes": p.get("outcomes").and_then(|c| c.as_array()).map(|arr| arr.iter().map(|o| json!({
                "id":     o.get("id").cloned().unwrap_or(Value::Null),
                "title":  o.get("title").cloned().unwrap_or(Value::Null),
                "points": o.get("channel_points").cloned().unwrap_or(json!(0)),
                "users":  o.get("users").cloned().unwrap_or(json!(0)),
            })).collect::<Vec<Value>>()).unwrap_or_default(),
        }))
    }).await.map_err(|e| e.to_string())?
}

// ── Chatter actions ───────────────────────────────────────────────────────────

// add=true grants the role, false removes it. Twitch uses POST/DELETE on the
// same endpoint, so one command covers both and the UI can toggle.
#[tauri::command]
pub async fn twitch_set_moderator(app: tauri::AppHandle, user_id: String, add: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if user_id.trim().is_empty() { return Err("No user to act on.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let url = "https://api.twitch.tv/helix/moderation/moderators";
        let req = if add { c.post(url) } else { c.delete(url) };
        let r = req
            .query(&[("broadcaster_id", uid.as_str()), ("user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            if status == reqwest::StatusCode::UNPROCESSABLE_ENTITY {
                return Err("Twitch will not do that — a VIP cannot be made a mod directly. Remove their VIP status first.".into());
            }
            return Err(helix_err(status, &v, "Could not change that mod status"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn twitch_set_vip(app: tauri::AppHandle, user_id: String, add: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if user_id.trim().is_empty() { return Err("No user to act on.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let url = "https://api.twitch.tv/helix/channels/vips";
        let req = if add { c.post(url) } else { c.delete(url) };
        let r = req
            .query(&[("broadcaster_id", uid.as_str()), ("user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            if status == reqwest::StatusCode::UNPROCESSABLE_ENTITY {
                return Err("Twitch will not do that — a moderator cannot be made a VIP directly, and you may be out of VIP slots.".into());
            }
            if status == reqwest::StatusCode::CONFLICT {
                return Err("You have no VIP slots left. Twitch grants more as the channel grows.".into());
            }
            return Err(helix_err(status, &v, "Could not change that VIP status"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// Whispers. Twitch silently drops whispers from accounts without a verified
// phone number, and returns 401 for accounts it does not trust yet.
#[tauri::command]
pub async fn twitch_send_whisper(app: tauri::AppHandle, user_id: String, message: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let msg = message.trim().to_string();
        if user_id.trim().is_empty() { return Err("No one to whisper.".into()); }
        if msg.is_empty() { return Err("The whisper is empty.".into()); }
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        if user_id == uid { return Err("You cannot whisper yourself.".into()); }
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/whispers")
            .query(&[("from_user_id", uid.as_str()), ("to_user_id", user_id.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({ "message": msg.chars().take(500).collect::<String>() }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            if status == reqwest::StatusCode::UNAUTHORIZED {
                return Err("Twitch only allows whispers from accounts with a verified phone number.".into());
            }
            if status == reqwest::StatusCode::FORBIDDEN {
                return Err("That user does not accept whispers from people they do not follow.".into());
            }
            return Err(helix_err(status, &v, "Could not send that whisper"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// ── Ads ───────────────────────────────────────────────────────────────────────
// Reading the ad schedule lives further up (twitch_get_ad_schedule) and needs
// only channel:read:ads. These two ACT on ads and each cost their own scope.

// Start a commercial. Twitch takes a length in seconds and serves roughly that.
// Affiliates and partners only, live only, and there is a cooldown between
// commercials — all three come back as a 400, so they are spelled out.
#[tauri::command]
pub async fn twitch_start_commercial(app: tauri::AppHandle, length: u32) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/channels/commercial")
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&json!({ "broadcaster_id": uid, "length": length.clamp(1, 180) }))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() {
            let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("");
            if status == reqwest::StatusCode::BAD_REQUEST {
                let low = msg.to_lowercase();
                if low.contains("live")     { return Err("Ads only run while you are live.".into()); }
                if low.contains("cooldown") { return Err("Twitch is still cooling down from your last ad break.".into()); }
                return Err(if msg.is_empty() {
                    "Twitch refused that ad break. Only affiliates and partners can run ads.".to_string()
                } else { msg.to_string() });
            }
            return Err(helix_err(status, &v, "Could not start that ad break"));
        }
        let d = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "length":      d.get("length").cloned().unwrap_or(Value::Null),
            // Seconds until another commercial is allowed. Worth surfacing:
            // the button is otherwise dead for several minutes with no reason.
            "retry_after": d.get("retry_after").cloned().unwrap_or(Value::Null),
            "message":     d.get("message").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// Pushes the next automatic mid-roll back by 5 minutes. A channel gets a
// limited number of these per stream; running out is a 429.
#[tauri::command]
pub async fn twitch_snooze_ad(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.post("https://api.twitch.tv/helix/channels/ads/schedule/snooze")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            return Err("You have no snoozes left this stream.".into());
        }
        if status == reqwest::StatusCode::BAD_REQUEST {
            return Err("Nothing to snooze — you are either offline or have no ad break scheduled.".into());
        }
        if !status.is_success() { return Err(helix_err(status, &v, "Could not snooze the next ad")); }
        let d = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "snooze_count":     d.get("snooze_count").cloned().unwrap_or(Value::Null),
            "snooze_refresh_at":d.get("snooze_refresh_at").cloned().unwrap_or(Value::Null),
            "next_ad_at":       d.get("next_ad_at").cloned().unwrap_or(Value::Null),
        }))
    }).await.map_err(|e| e.to_string())?
}

// ── Chat modes ────────────────────────────────────────────────────────────────
// Emote-only, subscriber-only, follower-only and friends.
//
// Field names match Twitch's Get/Update Chat Settings reference (emote_mode,
// subscriber_mode, follower_mode, follower_mode_duration, slow_mode,
// slow_mode_wait_time, unique_chat_mode). Scope: moderator:manage:chat_settings.

#[tauri::command]
pub async fn twitch_get_chat_settings(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/chat/settings")
            .query(&[("broadcaster_id", uid.as_str()), ("moderator_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().unwrap_or(json!({}));
        if !status.is_success() { return Err(helix_err(status, &v, "Could not read your chat settings")); }
        let d = v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(json!({}));
        Ok(json!({
            "emote_mode":             d.get("emote_mode").cloned().unwrap_or(json!(false)),
            "subscriber_mode":        d.get("subscriber_mode").cloned().unwrap_or(json!(false)),
            "follower_mode":          d.get("follower_mode").cloned().unwrap_or(json!(false)),
            "follower_mode_duration": d.get("follower_mode_duration").cloned().unwrap_or(json!(0)),
            "slow_mode":              d.get("slow_mode").cloned().unwrap_or(json!(false)),
            "slow_mode_wait_time":    d.get("slow_mode_wait_time").cloned().unwrap_or(json!(0)),
            "unique_chat_mode":       d.get("unique_chat_mode").cloned().unwrap_or(json!(false)),
        }))
    }).await.map_err(|e| e.to_string())?
}

// Sets ONE mode. Twitch's PATCH only touches fields present in the body, so
// sending a single field cannot disturb the others — which is why this takes a
// mode name rather than a whole settings object.
//
// mode: "emote" | "subscriber" | "follower" | "slow" | "unique"
// minutes is only read for "follower" (0 = anyone who follows at all).
#[tauri::command]
pub async fn twitch_set_chat_mode(
    app: tauri::AppHandle,
    mode: String,
    enabled: bool,
    minutes: Option<u32>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut body = serde_json::Map::new();
        match mode.as_str() {
            "emote"      => { body.insert("emote_mode".into(), json!(enabled)); }
            "subscriber" => { body.insert("subscriber_mode".into(), json!(enabled)); }
            "unique"     => { body.insert("unique_chat_mode".into(), json!(enabled)); }
            "follower"   => {
                body.insert("follower_mode".into(), json!(enabled));
                if enabled {
                    // Twitch takes 0..129600 minutes (90 days).
                    body.insert("follower_mode_duration".into(), json!(minutes.unwrap_or(0).min(129_600)));
                }
            }
            "slow"       => {
                body.insert("slow_mode".into(), json!(enabled));
                if enabled {
                    // Seconds here, not minutes: 3..120.
                    body.insert("slow_mode_wait_time".into(), json!(minutes.unwrap_or(30).clamp(3, 120)));
                }
            }
            _ => return Err(format!("Unknown chat mode \"{}\".", mode)),
        }

        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.patch("https://api.twitch.tv/helix/chat/settings")
            .query(&[("broadcaster_id", uid.as_str()), ("moderator_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .json(&Value::Object(body))
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        if !status.is_success() {
            let v: Value = r.json().unwrap_or(json!({}));
            return Err(helix_err(status, &v, "Could not change that chat setting"));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

// ── Hype train ────────────────────────────────────────────────────────────────
// Live updates arrive as EventSub v2 (see the subscribe block above). This is
// the catch-up call: open SPARK part way through a train and the overlay would
// otherwise show nothing until the next one, which — given how rare they are —
// could be weeks.
//
// Replaces the old Get Hype Train EVENTS endpoint, which was withdrawn in
// January 2026 and now returns 410. This is Get Hype Train STATUS.
#[tauri::command]
pub async fn twitch_get_hype_train(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let (access, client_id) = ensure_token(&shared)?;
        let (uid, _) = identity(&shared, &access)?;
        let c = crate::http();
        let r = c.get("https://api.twitch.tv/helix/hypetrain/status")
            .query(&[("broadcaster_id", uid.as_str())])
            .header("Authorization", format!("Bearer {}", access))
            .header("Client-Id", &client_id)
            .send().map_err(|e| e.to_string())?;
        let status = r.status();
        // No scope yet (not reconnected), or no train — either way there is
        // nothing to show and it is not worth an error on screen.
        if !status.is_success() { return Ok(Value::Null); }
        let v: Value = r.json().unwrap_or(json!({}));
        Ok(v.get("data").and_then(|d| d.as_array()).and_then(|a| a.first()).cloned()
            .unwrap_or(Value::Null))
    }).await.map_err(|e| e.to_string())?
}


// ── Song search fallback ──────────────────────────────────────────────────────
// Used by Song Request when Pear Desktop's own search finds nothing. Public
// Piped/Invidious servers come and go, so several are tried in turn. Returns
// the first YouTube video id found, or an error naming what went wrong.
const SR_SEARCH_APIS: [&str; 3] = [
    "https://pipedapi.kavin.rocks/search?filter=videos&q=",
    "https://piped.video/api/search?filter=videos&q=",
    "https://inv.nadeko.net/api/v1/search?type=video&q=",
];

fn find_video_id(text: &str) -> Option<String> {
    for key in ["\"videoId\":\"", "\"videoId\": \"", "?v=", "&v="] {
        let mut from = 0;
        while let Some(i) = text[from..].find(key) {
            let start = from + i + key.len();
            let id: String = text[start..].chars().take(11).collect();
            if id.len() == 11 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return Some(id);
            }
            from = start;
        }
    }
    None
}

#[tauri::command]
pub async fn sr_search_fallback(query: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let q: String = query.bytes().map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{:02X}", b),
        }).collect();
        let mut last_err = String::from("no search server answered");
        for base in SR_SEARCH_APIS {
            let r = crate::http().get(format!("{}{}", base, q))
                .timeout(Duration::from_secs(5))
                .send();
            match r {
                Ok(resp) if resp.status().is_success() => {
                    let body = resp.text().unwrap_or_default();
                    if let Some(id) = find_video_id(&body) { return Ok(id); }
                    last_err = "no matching video".into();
                }
                Ok(resp) => { last_err = format!("search server returned {}", resp.status().as_u16()); }
                Err(e) => { last_err = e.to_string(); }
            }
        }
        Err(last_err)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_keeps_every_word_and_fits() {
        assert_eq!(split_message("  hello  "), vec!["hello"]);
        assert!(split_message("   ").is_empty());
        let words: Vec<String> = (0..200).map(|i| format!("word{}é", i)).collect();
        let text = words.join(" ");
        let parts = split_message(&text);
        assert!(parts.len() > 1 && parts.iter().all(|p| p.chars().count() <= MESSAGE_MAX_CHARS));
        assert_eq!(parts.join(" "), text);
        assert_eq!(split_message(&"x".repeat(980)).len(), 2);
        let long = split_message(&"ab ".repeat(3000));
        assert_eq!(long.len(), MESSAGE_MAX_PARTS);
        assert!(long.last().unwrap().ends_with('…'));
    }

    #[test]
    fn shared_chat_messages_are_marked() {
        let line = |src: &str| format!("@room-id=1;user-id=9;source-room-id={} :bob!bob@bob PRIVMSG #me :!hi", src);
        let get = |l: String| match parse_irc_line(&l) { Irc::Chat(v) => v["from_shared"].clone(), _ => json!(null) };
        assert_eq!(get(line("2")), json!(true));
        assert_eq!(get(line("1")), json!(false));
        assert_eq!(get(line("")), json!(false));
    }

    #[test]
    fn a_no_expires_long_before_a_yes() {
        assert!(follower_fresh(true, 0, 86_400));
        assert!(follower_fresh(false, 0, 300));
        assert!(!follower_fresh(false, 0, 86_400));
    }
}
