// ── Native sound player ───────────────────────────────────────────────────────
// Every sound in SPARK plays from here, not from the webview.
//
// Why: a webview's <audio> comes out of a separate msedgewebview2.exe process,
// so OBS's "Application Audio Capture" pointed at SPARK hears nothing. Sound
// played from Rust comes out of spark.exe itself, which OBS, Meld and the
// Windows volume mixer all see as SPARK.
//
// Output goes to the Windows default playback device. The device is opened on
// the first sound, not at boot, so a missing or broken device can never hold
// up startup — it just makes that sound report an error.
//
// rodio's OutputStream can't move between threads, so one dedicated thread
// owns it and every command talks to that thread over a channel.
//
// rodio does not report a device that goes away: sounds keep being accepted
// and are never heard. So a silent clip runs on the stream the whole time and
// stamps the clock as the device reads it. Before each sound, a stamp that has
// stopped moving means the device is gone, and a different Windows default
// means the user switched devices. Either one opens the current default device.

use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use rodio::cpal::traits::{DeviceTrait, HostTrait};
use rodio::source::{Buffered, SineWave, Zero};
use rodio::{Decoder, OutputStream, OutputStreamHandle, Sink, Source};

enum Cmd {
    Play {
        path: String,
        volume: f32,
        looped: bool,
        force: bool,
        max: usize,
        reply: Sender<Result<Option<u64>, String>>,
    },
    Beep { reply: Sender<Result<(), String>> },
    Stop(u64),
    StopAll,
    IsPlaying { id: u64, reply: Sender<bool> },
}

struct Playing {
    sink: Sink,
    // Looping clips run until stopped, so they don't count against the cap —
    // otherwise one long loop would block every alert in the app.
    looped: bool,
}

// A fully-decoded, replayable clip. `Buffered` is `Clone` (that's the whole
// reason `.buffered()` exists — `repeat_infinite()` needs a `Clone` source),
// and cloning it is cheap: it shares the already-decoded samples rather than
// copying them, so handing out another play of a cached clip costs nothing
// but a fresh read cursor.
type DecodedClip = Buffered<Decoder<BufReader<File>>>;

// Redeem/chat/alert sounds often fire the same file dozens of times an hour;
// re-opening and re-decoding it from disk on every single play was wasted
// CPU and I/O. Keyed on path + mtime so replacing the file at the same path
// (picking a different sound in Settings, or just overwriting it) is picked
// up on the next play rather than replaying stale audio from the cache.
struct ClipCache(HashMap<String, (std::time::SystemTime, DecodedClip)>);

impl ClipCache {
    fn new() -> Self { Self(HashMap::new()) }

    fn get_or_decode(&mut self, path: &str) -> Result<DecodedClip, String> {
        let mtime = std::fs::metadata(path).and_then(|m| m.modified()).ok();
        if let Some(mtime) = mtime {
            if let Some((cached_mtime, clip)) = self.0.get(path) {
                if *cached_mtime == mtime { return Ok(clip.clone()); }
            }
        }

        let file = File::open(path).map_err(|e| format!("Can't open sound file \"{path}\": {e}"))?;
        let decoder = Decoder::new(BufReader::new(file))
            .map_err(|e| format!("Can't play \"{path}\" — unsupported or damaged file ({e}). Use MP3, WAV, OGG, FLAC or M4A."))?;
        let clip = decoder.buffered();

        // Real setups have a few dozen sound files at most (timers, redeems,
        // commands, DIY alerts); this is just a backstop against the cache
        // growing without bound if something unusual churns through many
        // different paths. Simplest safe thing: drop everything and start
        // over rather than track per-entry recency for a case that shouldn't
        // happen in practice.
        if self.0.len() >= 64 { self.0.clear(); }
        if let Some(mtime) = mtime { self.0.insert(path.to_string(), (mtime, clip.clone())); }
        Ok(clip)
    }
}

// How long the device may go without reading audio before it counts as gone.
// A working device reads many times a second.
const DEVICE_SILENT_MS: u64 = 1500;

// The open output device, plus what is needed to notice it has gone away.
struct Output {
    _stream: OutputStream,
    handle: OutputStreamHandle,
    // Name of the Windows default device when this was opened.
    device: String,
    opened: Instant,
    // Milliseconds after `opened` that the device last read audio.
    beat: Arc<AtomicU64>,
}

impl Output {
    fn open() -> Result<Self, String> {
        let device = default_device_name();
        let (stream, handle) = OutputStream::try_default()
            .map_err(|e| format!("No audio output device available: {e}"))?;
        let opened = Instant::now();
        let beat = Arc::new(AtomicU64::new(0));
        let b = beat.clone();
        let _ = handle.play_raw(
            Zero::<f32>::new(2, 48_000).periodic_access(Duration::from_millis(100), move |_| {
                b.store(opened.elapsed().as_millis() as u64, Ordering::Relaxed);
            }),
        );
        Ok(Self { _stream: stream, handle, device, opened, beat })
    }

    fn gone(&self) -> bool {
        let now = self.opened.elapsed().as_millis() as u64;
        now.saturating_sub(self.beat.load(Ordering::Relaxed)) > DEVICE_SILENT_MS
    }
}

fn default_device_name() -> String {
    rodio::cpal::default_host().default_output_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default()
}

static TX: OnceLock<Mutex<Sender<Cmd>>> = OnceLock::new();

fn send(cmd: Cmd) -> Result<(), String> {
    let tx = TX.get_or_init(|| {
        let (tx, rx) = channel::<Cmd>();
        let _ = std::thread::Builder::new()
            .name("spark-audio".into())
            .spawn(move || audio_thread(rx));
        Mutex::new(tx)
    });
    tx.lock()
        .map_err(|_| "Audio player is unavailable (lock poisoned)".to_string())?
        .send(cmd)
        .map_err(|_| "Audio player thread has stopped. Restart SPARK.".to_string())
}

fn audio_thread(rx: Receiver<Cmd>) {
    let mut out: Option<Output> = None;
    // Devices replaced while something was still playing on them, kept open
    // until those sounds end.
    let mut retired: Vec<Output> = Vec::new();
    let mut playing: HashMap<u64, Playing> = HashMap::new();
    let mut next_id: u64 = 1;
    let mut clips = ClipCache::new();

    for cmd in rx {
        // Forget clips that have finished on their own.
        playing.retain(|_, p| !p.sink.empty());
        if playing.is_empty() { retired.clear(); }

        if matches!(cmd, Cmd::Play { .. } | Cmd::Beep { .. }) {
            check_device(&mut out, &mut retired, &mut playing);
        }

        match cmd {
            Cmd::Play { path, volume, looped, force, max, reply } => {
                let r = play(&mut out, &mut playing, &mut clips, &mut next_id, &path, volume, looped, force, max);
                let _ = reply.send(r);
            }
            Cmd::Beep { reply } => {
                let _ = reply.send(beep(&mut out));
            }
            Cmd::Stop(id) => {
                if let Some(p) = playing.remove(&id) {
                    p.sink.stop();
                }
            }
            Cmd::StopAll => {
                for (_, p) in playing.drain() {
                    p.sink.stop();
                }
            }
            Cmd::IsPlaying { id, reply } => {
                let _ = reply.send(playing.get(&id).map(|p| !p.sink.empty()).unwrap_or(false));
            }
        }
    }
}

// Lets go of the open device when it has gone away or is no longer the Windows
// default, so the next sound opens the current one.
fn check_device(out: &mut Option<Output>, retired: &mut Vec<Output>, playing: &mut HashMap<u64, Playing>) {
    let Some(o) = out.as_ref() else { return };
    if o.gone() {
        // Sounds on a dead device never finish, and would fill the limit on
        // how many can play at once.
        *out = None;
        playing.clear();
        return;
    }
    let now = default_device_name();
    if !now.is_empty() && now != o.device {
        if let Some(old) = out.take() { retired.push(old); }
    }
}

// Opens the default output device on first use. If that fails, the next sound
// tries again — so plugging in a headset after a failed attempt recovers.
fn handle(out: &mut Option<Output>) -> Result<OutputStreamHandle, String> {
    if out.is_none() { *out = Some(Output::open()?); }
    Ok(out.as_ref().unwrap().handle.clone())
}

#[allow(clippy::too_many_arguments)]
fn play(
    out: &mut Option<Output>,
    playing: &mut HashMap<u64, Playing>,
    clips: &mut ClipCache,
    next_id: &mut u64,
    path: &str,
    volume: f32,
    looped: bool,
    force: bool,
    max: usize,
) -> Result<Option<u64>, String> {
    // Over the cap: drop the sound rather than queue it. A chat sound ten
    // seconds late is worse than one that never played.
    if !looped && !force {
        let active = playing.values().filter(|p| !p.looped).count();
        if active >= max.max(1) {
            return Ok(None);
        }
    }

    let clip = clips.get_or_decode(path)?;

    let h = handle(out)?;
    let sink = Sink::try_new(&h).map_err(|e| {
        // The device may have gone away (unplugged, driver reset). Drop it so
        // the next sound reopens the current default device.
        *out = None;
        format!("Audio output error: {e}")
    })?;
    sink.set_volume(volume.clamp(0.0, 1.0));
    if looped {
        sink.append(clip.repeat_infinite());
    } else {
        sink.append(clip);
    }

    let id = *next_id;
    *next_id += 1;
    playing.insert(id, Playing { sink, looped });
    Ok(Some(id))
}

// Three-note chime, used by Pomodoro when no sound file is set.
fn beep(out: &mut Option<Output>) -> Result<(), String> {
    let h = handle(out)?;
    for (freq, at) in [(880.0_f32, 0.0_f32), (1108.7, 0.18), (1318.5, 0.36)] {
        let sink = Sink::try_new(&h).map_err(|e| {
            *out = None;
            format!("Audio output error: {e}")
        })?;
        sink.append(
            SineWave::new(freq)
                .take_duration(Duration::from_millis(400))
                .fade_out(Duration::from_millis(400))
                .amplify(0.25)
                .delay(Duration::from_secs_f32(at)),
        );
        sink.detach(); // keeps playing on the stream after the handle is dropped
    }
    Ok(())
}

// ── Public API (called by the Tauri commands) ────────────────────────────────

pub fn play_blocking(path: String, volume: f32, looped: bool, force: bool, max: usize) -> Result<Option<u64>, String> {
    let (reply, rx) = channel();
    send(Cmd::Play { path, volume, looped, force, max, reply })?;
    rx.recv_timeout(Duration::from_secs(10))
        .map_err(|_| "Audio player did not respond".to_string())?
}

pub fn beep_blocking() -> Result<(), String> {
    let (reply, rx) = channel();
    send(Cmd::Beep { reply })?;
    rx.recv_timeout(Duration::from_secs(10))
        .map_err(|_| "Audio player did not respond".to_string())?
}

pub fn stop(id: u64) -> Result<(), String> { send(Cmd::Stop(id)) }
pub fn stop_all() -> Result<(), String> { send(Cmd::StopAll) }

// ── Tauri commands ───────────────────────────────────────────────────────────
// Async + spawn_blocking so opening a file or the audio device never stalls
// the UI thread.

// volume 0.0-1.0. looped: repeat until audio_stop. force: ignore the cap.
// max: concurrent one-shot cap. Returns an id for audio_stop, or null when the
// sound was dropped because the cap was full.
#[tauri::command]
pub async fn audio_play(
    path: String,
    volume: Option<f64>,
    looped: Option<bool>,
    force: Option<bool>,
    max: Option<u32>,
) -> Result<Option<u64>, String> {
    let volume = volume.unwrap_or(1.0) as f32;
    let looped = looped.unwrap_or(false);
    let force = force.unwrap_or(false);
    let max = max.unwrap_or(3) as usize;
    tauri::async_runtime::spawn_blocking(move || play_blocking(path, volume, looped, force, max))
        .await
        .map_err(|e| format!("Audio task failed: {e}"))?
}

#[tauri::command]
pub async fn audio_beep() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(beep_blocking)
        .await
        .map_err(|e| format!("Audio task failed: {e}"))?
}

#[tauri::command]
pub fn audio_stop(id: u64) -> Result<(), String> { stop(id) }

#[tauri::command]
pub fn audio_stop_all() -> Result<(), String> { stop_all() }

// Whether a sound started by audio_play is still playing. A finished, stopped
// or unknown id is false. Used by commands that wait for others to finish.
#[tauri::command]
pub fn audio_is_playing(id: u64) -> bool {
    let (reply, rx) = channel();
    if send(Cmd::IsPlaying { id, reply }).is_err() { return false; }
    rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
}
