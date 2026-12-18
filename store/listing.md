# Even Hub store listing

| Field | Value |
|---|---|
| Name | Brush Lens (must match `app.json`) |
| Tagline | Guided brushing on your glasses |
| Description | [`description.txt`](description.txt) |
| Category | Health or lifestyle, whichever is offered |
| Tags | toothbrush, routine, habit, timer, offline |
| Icon (24×24) | [`../assets/icon.png`](../assets/icon.png) |
| Cover (576×288, greyscale) | [`cover.png`](cover.png) |
| Screenshots (576×288) | [`screenshots/`](screenshots), in number order |
| Privacy policy | https://github.com/astorrer/brushlens/blob/main/PRIVACY.md |
| Permissions | None |
| Challenge track | Routines |

## Release notes (first version)

Guided 2-minute and in-depth brushing sessions for manual and electric toothbrushes, with streaks, stats and a brush replacement reminder. Works offline.

## Challenge entry: the task and why people come back

Brushing happens twice a day with one hand busy and the other wet, so a phone is the wrong screen. Brush Lens opens on the session that's due, starts with one tap, and shows where to brush next. The log, streak and least-brushed area give a reason to open it again that evening. Everything works offline with no account, so there's nothing to set up beyond choosing a brush.

## Reviewer notes

No account, network or setup needed. The first screen asks which brush you use; tap one. Home offers two routines; tap to start the highlighted one, or swipe to pick the other. Tap and hold on any screen for a menu (Home, Stats, My brush, Settings; in a session: pause, step, finish).

- During a session: tap to pause or resume, swipe down to skip a step, swipe up to go back one, double-tap to pause, and double-tap again to finish.
- A session of 10 seconds or more is logged. It counts toward the streak from 1:30.
- To see the summary quickly, start a session, wait 15 seconds, then double-tap twice.
- Double-tap on the home screen opens the system exit dialog.
- Timing uses the clock, so a locked phone doesn't slow the session down.
- Error recovery: on the phone page, Restore with an empty, random, cut-off or damaged backup explains what's wrong and changes nothing; a partly damaged backup restores the good sessions and says how many were left out. Restore and Delete log offer Undo. Closing the app mid-session resumes it, paused.

Screenshots come from the official simulator, with sample data.
