# Brush Lens

![Brush Lens](store/cover.png)

Guided toothbrushing on Even Realities G2 glasses. A map of your mouth shows where to brush and for how long, and a log keeps your streak. It runs entirely on your phone and glasses: no account, server or network access.

| Guided session | Done | Stats |
|---|---|---|
| ![Session](store/screenshots/3-inner.png) | ![Summary](store/screenshots/4-done.png) | ![Stats](store/screenshots/5-stats.png) |

## Routines

| | Manual | Electric (round or sonic) |
|---|---|---|
| **Basic** | 2:00, 30 s per quadrant | 2:00, 30 s per quadrant |
| **In-depth** | 3:00: all outer sides, all inner sides, all chewing tops, then tongue | 2:20: each quadrant's outer, inner and top in 30 s, matching the brush's own pacer, then tongue |

The map is a mirror view: your right side is on the right. Times follow the usual dental advice of two minutes, twice a day. The technique tips differ for each brush type.

## Controls

| | Menus | Session |
|---|---|---|
| Tap | open, change | pause, resume |
| Swipe down / up | move | skip step / back a step |
| Double-tap | back, then exit | pause, then finish |
| Tap and hold | menu: home, stats, my brush, settings | menu: pause, next or previous step, finish |

Home offers your usual routine first and the other one below it. Swipe to pick, tap to start.

## How the log works

- The app offers the latest time of day that has started. Once it's logged, further sessions are "extra".
- A brushing day runs from morning start to morning start, so 00:30 counts as last night.
- Sessions under 1:30 are logged but don't count toward the streak. Sessions under 10 seconds are dropped.
- If the app closes during a session, it offers to continue for 10 minutes.
- Brushed without the app? Add it on the phone under Recent sessions. It's logged as a full run of the routine and marked "added by hand".
- The phone lists your sessions newest first, 8 at a time; Show more goes further back. Each one can be deleted.
- Saving a session adds to what's stored rather than overwriting it, so a log that failed to load can't wipe anything. A month that can't be read is kept aside, and the app says so.
- Restore is forgiving: it ignores text around a pasted backup and curly quotes from a notes app, leaves out damaged sessions and says how many, and refuses a cut-off backup without changing anything. Restore and Delete log can be undone.
- The brush reminder shows in the app. Even Hub has no way to schedule a phone notification without a server.

## Development

```sh
npm install
npm run dev        # http://localhost:5173, also works in a plain browser
npm run simulate   # the official G2 simulator
npm test
npm run pack       # tests, builds and writes brushlens.ehpk
```

The logic (`routines`, `session`, `model`, `store`, `screens`) has no browser or SDK dependencies. `render.ts` draws a screen on the glasses, `mouth.ts` draws the images, and `phone.ts` is the page in the Even app.

MIT license. Not affiliated with Even Realities. Brush Lens is a timer and a log, not medical advice.
