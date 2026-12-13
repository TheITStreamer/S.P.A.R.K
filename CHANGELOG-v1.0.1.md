# SPARK 1.0.1

**Before you start:** no reconnect needed. Nothing here asks Twitch for new permissions.

### Overlays showing up late

- **Fixed** - Overlays could show up late, or load slowly, once more than a handful were open. Browsers (OBS included) only keep 6 connections open to one server, and every SPARK overlay held one while waiting for events, so the rest had to wait in line. A Master Overlay now uses one connection for all the tools on it, however many there are.

### New: the SPARK guide

- **Added** - **Open the SPARK guide** in Settings, under About. It opens in your web browser and covers setup, every tab, every chat command and fixes for common problems.
- **Added** - Search the guide (press / to start typing), and a setup checklist that remembers what you have ticked.

### Chat: Role & Viewer Styles

- **Changed** - A new way to style roles. Pick a role, then click the part of the sample message you want to change: the bubble, the name, the message or the icon. A small panel opens with only those settings.
- **Added** - The sample message changes the moment you edit something, at its real size, so there is no waiting for the preview to show that role.
- **Added** - **Same as Everyone** for each role. The role copies Everyone and changes along with it.
- **Added** - **Copy to other roles…** copies one role's style to the roles you tick, with Undo.
- **Added** - **Send to preview** puts a message from the role you are styling into the live preview. It never shows in OBS.
- **Added** - **Show every setting as a list** if you would rather see everything at once.
- **Added** - Text outline for the name and for the message, each with its own colour and thickness.
- **Changed** - "Border colour" and "Border width" are now "Bubble border colour" and "Bubble border width", since they go around the whole message.

### Chat: Follow & Sub Alerts

- **Changed** - Follow and Sub alerts are now one card that works the same way as role styles: pick Follow or Sub, then click the bubble, the text or the icon on the sample alert. **Timing & sound** holds the animation, time on screen and sound.
- **Added** - **Copy the look** to the other alert: colours, shape, font, animation and time on screen. The wording, icon and sound stay as they are.
- **Added** - **Send to preview** for alerts, shown in the live preview only.

### Master Overlay

- **Added** - Boxes can now go past the edge of the stream, for anything that should sit partly off screen. The picture has some room around it so you can still see them.
- **Added** - A ↺ button beside each tool in the list brings its box back on screen if it gets lost past the edge.
- **Added** - Pick which box sits in front. Drag a tool up or down the list by its grip: the top of the list is in front.
- **Added** - Click a tool's name in the list to pick its box, handy when it is hidden behind another one.
- **Added** - Stream size: 1080p, 1440p or 4K. Changing it scales every box to match.
- **Added** - **Leave room for shadows** when you click a box. It gives the box extra room on every side so drop shadows, like the one on Now Playing, are not cut off at the edge.

### Simulate

- **Fixed** - A simulated check-in redeem did nothing unless "Count toward goals, check-ins and credits" was ticked. It now plays the sound and shows the overlay, and only skips saving the count.
- **Fixed** - Simulated follows, subs and bits now move your goal bars on the overlay for a few seconds, then put the real totals back. Ticking "Count toward goals, check-ins and credits" still makes them count for real.

### Wheel

- **Added** - A **?** beside OBS Overlay explains what to do if the wheel shows up late in OBS but on time everywhere else.

### Good to know

- If a SPARK overlay shows up late in OBS but on time in a normal browser, add `--disable-background-timer-throttling` to the end of your OBS shortcut's Target, after the closing quote, and open OBS from that shortcut. The guide has the steps.
- The Master Overlay browser source should match the stream size you pick on the Master Overlay tab (1920 × 1080 for 1080p).
- Running more than a few SPARK tools? Put them on one Master Overlay instead of separate browser sources. Separate sources still use one connection each.
- The **Overlays** number at the top of SPARK counts open connections. If it sits at 6 while OBS is open, OBS has hit its limit and some overlays are waiting.
