# SPARK 1.1.4

## ⚠️ Read this before you update

**Nothing is deleted, and you don't need to reconnect Twitch.** But a few things will work or look different straight away. Check these after updating:

- **Your giveaway's command.** Your giveaway keeps your entry word as its name and command. If your entry word had a space or a symbol in it (anything other than letters and numbers), it becomes `!giveaway`. Check it under Giveaway → **This giveaway**.
- **Winners now come off the list after a draw.** This is switched on for the giveaway you already have. To keep winners in, untick **Take the winner out of the list after a draw** under **This giveaway**.
- **Chat now confirms every giveaway entry**, even if you had chat replies off before. To keep chat quiet, untick **Confirm each entry in chat** under **Chat replies**.
- **Your giveaway overlay shows more on stream.** The entry count now shows while the giveaway is open (it was meant to before but never showed), and the draw box now has a "Drawing a winner" heading. To hide them, untick **Show how many have entered** under **Style**, and clear the heading under **Style** → **Customise every setting** → **Draw box**.
- **Viewers on your ignore list can no longer enter giveaways.**
- **Bigger names on the wheel.** If your wheel's browser source is bigger than 600 px, the names on the wheel are now bigger than before.
- **Going back to 1.1.0** after updating resets your giveaway settings, so stay on 1.1.4 once you've updated.

The new Wheel chat commands are all switched off until you turn them on, so nothing changes in chat from the Wheel.

### Giveaway

- **Added** - More than one giveaway. Click **+ New giveaway** to make another one. Each giveaway's name is its chat command, so a giveaway called `raffle` is entered with `!raffle`. Names are one word, letters and numbers only.
- **Added** - Channel point entries. Link as many rewards as you like to a giveaway and set how many entries each one gives, for example 1, 3 or 10. Redeems have their own limit per viewer, separate from the chat limit.
- **Added** - A redeem that comes in while the giveaway is closed, or that would go over the limit, doesn't count. Rewards made with **+ New reward** on the Giveaway tab give the points back when that happens. Other rewards can't, because Twitch has already marked them done.
- **Added** - Add people by hand under **Entrants**, with as many entries as you want. Mods can do it from chat with `!name add viewer 3`.
- **Added** - **Keep entries between streams**. The list stays until you clear it, even when SPARK closes.
- **Added** - **Take the winner out of the list after a draw**, so you can draw several different winners. It is on for every giveaway, including the one you already had.
- **Added** - **Export…** saves the entrants as a .csv (names and entries, which the Wheel can import) or a .txt (one name per line).
- **Added** - The entrants list shows where each person's entries came from and their chance to win.
- **Added** - `!draw name` draws from one giveaway. Plain `!draw` still works when only one giveaway has entrants.
- **Added** - **Style** for the overlay, with five looks for the draw box and the winner. **Customise every setting** changes the headings, colours, sizes, borders and font.
- **Added** - An optional notice on screen when someone enters, with your own wording. `{user}`, `{entries}` and `{giveaway}` fill themselves in.
- **Added** - **Test draw** and **Test entry notice** above the preview. They only show in SPARK, never on stream.
- **Added** - Two new chat replies: one for a redeem that didn't count, and one when a mod adds someone.
- **Added** - `!name entries` tells a viewer how many entries they have. It always replies, even with the other chat replies off, because the viewer asked. Each viewer can ask once every 10 seconds.
- **Changed** - Every entry is now confirmed in chat with the viewer's entry count, for example "your entry is in! You have 2 entries in !giveaway." It has its own **Confirm each entry in chat** switch, on to start with, apart from the other chat replies. If you still had the old "you're in the giveaway" wording, it's swapped for the new one.
- **Added** - Optional sounds for the draw, under **Sounds**: one that plays while it's picking (a drumroll) and one when the winner shows (a fanfare), each with its own volume and Test button.
- **Fixed** - The entry count on the giveaway overlay never actually showed. It now shows while the giveaway is open, if **Show how many have entered** is ticked.
- **Changed** - Viewers on your ignore list can no longer enter giveaways.
- **Changed** - A command's **Trigger a SPARK tool** step for the Giveaway works on the giveaway picked in the Giveaway tab.

### Wheel

- **Added** - Chat commands, each off until you switch it on under **Chat commands**. You can rename each one and tick who can use it.
- **Added** - `!wheel` lists every entry with its number and chance. A long list is split over several messages. It can post as an announcement, in the colour you pick.
- **Added** - `!chance 5` replies with the chance of entry 5.
- **Added** - `!setchance 5 2%` sets entry 5 to 2%. The other entries share the rest and keep their sizes compared with each other.
- **Added** - `!addwheel Pizza` adds an entry. Blocked words and repeats are turned away.
- **Added** - `!remove 5` takes entry 5 off the wheel, and off the full list too, the same as ✕ in SPARK.
- **Added** - A number that isn't on the wheel gets a reply saying how many options remain, for example "only 14 options remain. Try picking between 1 and 14".
- **Added** - A wait between uses for viewers, 10 seconds to start with. Mods and you skip it.
- **Added** - Each item on the wheel shows its number, the same one the chat commands use.
- **Changed** - **Colour Theme** is now **Style**, with a tile for each look. Your own colours are under **Customise every setting**.
- **Changed** - The + button on an item no longer stops at 16 times the normal size.
- **Changed** - The names on the wheel now grow with it. Make the browser source bigger and the names get bigger too, instead of staying small on a big wheel. Wheels 600 px and smaller look the same as before.
