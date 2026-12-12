# S.P.A.R.K.
Streaming Panel for Alerts, Redeems and Key-tools. A Windows app for Twitch streamers. Everything will run locally on your PC.

## A.I Disclaimer
I do not claim to be a programmer or having made this. Yes, I prompted Claude and reviewed, tested, self QA'd and tweaked. I knew
what the outcomes should be and understand the issues enough to be able to redirect Claude to be able to fix as I do have an IT
background. I completely understand if you do not trust this project but I wanted to make it clear that I orginally made this for
just myself and decided to share incase someone else was interested. I do not claim to be the creator, I just gave prompts reviewed 
the output, and tweaked as needed and if it was good, I went with it. The logo, I created myself with Canva/Krita.

## What it does

* **Home** - A screen that gives you a short overview of your stream with some commands.
<img width="1612" height="967" alt="image" src="https://github.com/user-attachments/assets/0e7bcb60-d001-468e-a757-7db7aef7388b" />

* **Broadcast** - your title, category and tags without leaving SPARK, with saved presets that set all three at once. Live chat with timeout, ban, delete and pin. Raid, shoutout, polls and predictions with saved templates. Emote only, subs only and followers only chat, ad breaks and snooze.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/6a519d23-eb4a-4924-9f6f-81ed36e3873a" />

* **Wheel** - spin a wheel to pick from a list. Can be triggered by channel point redeems.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/988851ce-9530-4068-bed0-140e884d7a7e" />

* **Giveaway** - viewers enter by typing a word in chat. Draw a winner with a slot machine overlay.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/acc9d788-4d18-447b-8f9d-c0efd209694d" />

* **Timers** - countdown or stopwatch timers, started manually, by redeem, or by chat command.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/f7abce2a-83f6-4cff-ab16-02a6a4967b64" />

* **Tasks** - shared to do list for you and your viewers using `!task` commands as well as a pomodoro timer with its own commands. 
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/79ae78fa-b5f1-41c9-be90-38710a6504ad" />

* **Goals** - animated progress bars for followers, subs, bits, or custom chat commands.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/f1292ba2-13a5-480e-a74b-c2f44ea8133b" />

* **Check-ins** - popup when a viewer redeems a check-in reward, with lifetime counts.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/18d42661-2c5e-4080-b38b-5b64f7513fcf" />

* **Chat** - fully styled chat overlay with per role colors, follow and sub alerts, and animated emotes.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/0ddbefaf-9394-4f18-913a-30b8f0d28daf" />

* **Counters** - death counters, hug counters, any number chat can raise or lower with a command.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/fd8862a7-fc40-43d6-91a2-b30b6c263a31" />

* **Commands** - your own `!commands` and rotating auto messages. Each command can chain several actions: reply in chat, play a sound, show a popup on an overlay, drive another tool, or wait in between.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/7251c0d1-9806-498f-936d-cf602f8461c1" />

* **Song Request** - viewers request songs with channel points or `!sr`. Plays through YouTube Music via [Pear Desktop](https://github.com/pear-devs/pear-desktop).
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/cd49504d-0895-4c09-83d3-d2f6fa130307" />

* **Credits** - end of stream rolling credits for mods, VIPs, subs, followers and chatters, plus a free text special thanks section. Only viewers who actually chatted get included. Pick a style preset or customize colors, fonts, scroll direction/speed, and section order yourself.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/8627598d-2515-402e-98e4-a6740370aa4d" />

* **D.I.Y** - build your own chat and alert widgets. Style them with the visual designer or write your own CSS, pick a Google Font, and watch the live preview update while you edit. Alerts cover follows, subs, bits and raids with editable text and a sound. Chat can scroll any direction, tilt, show events inline, and stay single line if you want. Copy the widget URL into OBS and it runs off your live Twitch chat.
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/ee2a92d8-0dad-4e2c-a3ab-044d10ae964a" />

* **Quotes** - Have you chat create and summon quotes!
<img width="1609" height="927" alt="image" src="https://github.com/user-attachments/assets/d9b4c313-dd4f-4a47-a1ef-e847c2c13bc6" />

* **Dates** - Save important dates such as releases, birthdays or anniversaries for yourself or your chat!
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/872e2afb-77f3-4f34-9bc8-b77e83df6435" />

* **Master Overlay** - Have one url with a designer to layout your Overlay so you dont need multiple sources>
<img width="1612" height="932" alt="image" src="https://github.com/user-attachments/assets/377d21b6-0592-4606-8a66-6dafba32bb39" />

Every tool has its own OBS browser source overlay. There is also a master overlay that can show several tools in one source, set up from the Settings tab, with drag and resize layout editing right in the browser.

## Getting around

Tools live in the sidebar down the left. Drag any of them up or down to put the ones you use most at the top, collapse the sidebar to icons when you want the extra width, or press **Ctrl+K** anywhere and type a few letters to jump straight to a tool.

**Profiles** let you keep completely separate setups - one for gaming, one for co-working, whatever you like - and switch between them in Settings.

## Install

1. Download the latest setup exe from [Releases](https://github.com/TheITStreamer/S.P.A.R.K/releases/latest).
2. Run it. Windows may warn about an unknown publisher, this is normal for a small unsigned app.
3. The app checks for new versions on startup and shows a banner when one is out.

## Setup

1. Open Settings and connect Twitch. You will need a free Twitch app Client ID, there are in app instruction to 
show you how to get one in about two minutes.
2. Add overlays to OBS as browser sources. Each tab shows its URL, default is `http://localhost:4747/`.
3. For Song Request, install Pear Desktop, enable its API server in the plugin menu and in the expanded menu for
it set the Auth to None, then hit Connect on the Song Request tab.

## Good to know

* Your data is saved at `%APPDATA%\com.spark.app\spark-data.json`.
* Settings has backup and restore. Twitch login is **NOT** included in backups, you just reconnect.
* Custom fonts you import are not included in backups either - only their names, so SPARK can tell you which ones to add again.
* After an update that needs new Twitch permissions, SPARK will ask you to reconnect. A plain refresh will not do it, Twitch never adds new permissions to an existing login.
* SPARK must be running for overlays to work.
* Windows only. 

## Building from source

```
npm install
npm run build
```

**NOTE:**Needs Node and Rust installed. The installer ends up in `src-tauri\target\release\bundle`.

## License

Free for personal and other noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE).
Using SPARK to run your own stream is fine, even if your channel makes money.
Selling SPARK, or putting it in a paid product or service, needs written permission from me.
See [LICENSE](LICENSE) for the full terms.
