# SPARK 1.1.0

**Before you start:** no reconnect needed. Nothing here asks Twitch for new permissions.

### Overlays on stream

- **Added** - **Overlays on Stream** in Settings. Untick an overlay to hide it on stream without taking it out of OBS or off your Master Overlays. Tick it again and it comes straight back. SPARK's own previews still show it, so you can keep styling it.
- **Added** - A chat command to switch overlays on and off: `!overlay goals off`, `!overlay chat on`, or `!overlay all off`. You pick who can use it: Broadcaster only, Mods, VIPs, Subs, Followers or Everyone. Each choice also lets everyone above it in.
- **Added** - The command name can be changed, and SPARK can reply in chat when an overlay is switched. It is also in the Command Manual.

### Master Overlay

- **Added** - One box per part. Goals, Check-ins, Chat, Counters and D.I.Y widgets now have a **Pick** drop-down in the tool list. Each part you tick gets its own box, so every goal bar, counter, chat box or widget can sit in its own spot.
- **Added** - First Claim can have its own box, apart from the check-in cards.
- **Added** - **Credits** can go on a Master Overlay.
- **Added** - **Centre lines** above the picture shows the middle of the stream.
- **Added** - Pick a box, then use the arrow keys to move it 1 px at a time, or 5 px with Shift held.
- **Changed** - Boxes now snap to the centre and edges of the stream and to the edges and centres of other boxes, with a pink line to show what they snapped to. Hold **Alt** while dragging to place a box freely. The old 10 px grid is gone.
- **Added** - **Centre left to right** and **Centre top to bottom** buttons for the picked box.
- **Added** - An overlay that is switched off shows **Off on stream** in the list and is dimmed on the picture. Click the label to switch it back on.
- **Changed** - D.I.Y widgets are now under one **D.I.Y widgets** row with its own Pick drop-down, so the list stays short. Widgets you already had on stay where they were.

### Chat

- **Added** - More than one chat box. Click **+ New** under **Chat boxes** to make another one with its own look and its own URL, so each scene can have a different chat. Filters, the ignore list and saved presets are shared by all of them.
- **Added** - The URL under the preview always shows the URL for the chat box you are editing.

### Goals, Counters and Check-ins

- **Added** - A **Show** picker beside the URL under the preview. Pick one goal, one counter, First Claim only or Check-ins only, and Copy gives you a URL for just that part. Handy if you want them in different places without a Master Overlay.
- **Added** - First Claim now has its own **Animation** and **Slides in from** settings, separate from the check-in cards. It starts on None, so nothing changes until you pick one.
- **Fixed** - With auto-hide on, a new First Claim could be hidden early by the timer from the one before it.

### Home

- **Added** - Previous, Play/Pause and Next buttons on the Now Playing card. If Pear Desktop cannot be reached, it says so instead of doing nothing.

### Guide

- **Added** - Two ways to read the guide: **Focused**, the short version you already know, and **Detailed**, which explains every setting in full. Switch at the top left. Focused is the default, and the guide remembers which one you picked.
- **Changed** - Search only looks at the version you are reading, so a match is always something you can see.
- **Added** - Everything new in this update is in both versions.

### Commands

- **Changed** - The Commands overlay URL now sits at the top of the tab with a clear note: popups and images from your commands only show on this URL, and it needs its own browser source. It is not part of the Master Overlay.
