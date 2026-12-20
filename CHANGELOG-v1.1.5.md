# SPARK 1.1.5

## ⚠️ Read this before you update

**Nothing is deleted, and you don't need to reconnect Twitch.** A few things work differently straight away:

- **Picking a category can now change your tags.** On the Broadcast tab, picking a category you have applied before puts back the tags you last used with it. Your title is never touched. To keep your tags when you change category, untick **Tags follow the category** under Tags.
- **Chat message effects can now play together.** A message like POGGERS!!! used to get only one effect; now it gets every one it matches. If you only want some, switch the others off under Chat → Message effects.
- **D.I.Y chat widgets with your own CSS:** each moving effect now sits on its own layer inside `.msg-text`. If your CSS stopped an effect with `.msg.fx-laugh .msg-text { animation: none; }`, change it to `.msg.fx-laugh .fx-layer-laugh { animation: none; }` (same idea for the other effects). Colours and sizes set on `.msg.fx-caps .msg-text` and so on still work.

### Broadcast

- **Added** - **Your recent categories** under the category search. The last 8 categories you applied, newest first, so switching back is one click. The category on your channel when SPARK opens is added too. **Clear** empties the list.
- **Added** - **Tags follow the category**, on by default. Every time Twitch accepts an Apply, SPARK remembers the tags that went out with that category. Pick that category again from search, popular or recent and those tags come back. A category you have never applied leaves your tags as they are.
- **Added** - **Send to Twitch as soon as I load a preset** under Presets. When ticked, the button becomes **Load & apply** and sends the preset to Twitch straight away. Off by default, so presets still wait for Apply unless you change it.
- **Changed** - The Broadcast help and the guide cover all of the above.

### Home

- **Added** - **Customise** at the top right of Home. Drag any card by its grip to move it, ✕ to take it off, **Reset layout** to put Home back how it started. Your layout is saved.
- **Added** - **+ Add widget** with ten new cards from your other tabs:
  - **Giveaway**: entries with Open, Close and Draw
  - **Goal**: a bar, a percent, or both
  - **Tasks**: your own tasks to tick off, plus the Pomodoro timer
  - **Dates**: birthdays and countdowns in the next two weeks
  - **Counter**: the number, with − and + buttons
  - **Timer**: Start, Pause, Reset and Hide
  - **Command buttons**: run up to 12 of your commands with one click
  - **Check-ins**: who got First Claim and how many checked in
  - **Quotes**: the newest quote and a box to add one
  - **Poll & prediction**: live results while one is running
- **Added** - Giveaway, Goal, Counter, Timer and Command buttons can each be added more than once, and ⚙ changes what they show.

### Chat

- **Fixed** - The lol/KEKW wobble and the gg/pog/lets go sparkles never showed for messages in ALL CAPS, because the caps shake always won. Every effect a message matches now plays together, each on its own layer, so POGGERS!!! gets big caps, sparkles and a shake.
- **Changed** - ALL CAPS with !!! makes one stronger shake instead of two shakes fighting each other.
- **Changed** - The same applies to D.I.Y chat widgets.

### Timers

- **Added** - **Hide from overlay** on each timer. It keeps counting in SPARK but stays off stream until you untick it.

### Shoutout card (new Commands step)

- **Added** - **Shoutout card**: a card for whoever you shout out, or whoever raids you. It shows their profile picture, name, your message, and the game they last streamed over that game's box art. On a raid command it can also say how many came (the option shows once the command has the **Someone raids you** trigger).
- **Added** - 14 styles: Pastel, Glass, Neon, Bold, Paper, Minimal, Arcade, Comic, Holo, Ticket, Polaroid, Banner, Cozy and Midnight.
- **Added** - Under **Look**: accent, card and text colours, font, picture shape, size, corner roundness, how strong the game picture is, and glow. **Use the style's own look** puts it back.
- **Added** - Pick how it comes in and how it leaves (drop, pop, slide, bounce, flip, zoom, spin, fade and more), where it sits, and how long it stays.
- **Added** - A preview right in the step, and **Test on overlay**, which shows your own channel (as a raid with 24 when the command has the raid trigger).
- **Added** - `{targetgame}`: the game the person you name last streamed. Works in chat messages too.
- It uses the Commands overlay, the same as Show on overlay. Home's Shoutout button runs your `!so`, so a card in `!so` shows from there too.

### Stability and speed

- **Fixed** - If Windows, antivirus or a backup tool locked SPARK's data file for a moment, that save was skipped until the next change. SPARK now tries again until it works, and shows a warning at the top if saving keeps failing.
- **Changed** - Videos, pictures and sounds from Commands and D.I.Y are now read from disk as they play, instead of being loaded whole into memory each time.
- **Changed** - Home and the Song Request progress bar only redraw while you are looking at them. Everything else (chat, commands, redeems, timers) keeps running as before.
- **Added** - A limit on how many overlay connections can be open at once. If something in OBS keeps reconnecting, the Overlays light at the top turns red and a message tells you to refresh your SPARK browser sources.
- **Added** - Click the **Pear** light at the top when it is not connected to reconnect. When it is connected it still opens Song Request.

### Good to know

- SPARK only learns a category's tags when you Apply it from SPARK. Changes made on twitch.tv are not remembered. The one exception: if SPARK has no tags saved yet for the category your channel is on when SPARK opens, it takes that category's tags from Twitch.
