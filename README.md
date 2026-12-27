# Alex HQ

One phone-first app for the day: the daily plan with points and streaks, weekly goals, a weekly spending number and deadlines, plus the tracker for the 12-week home gym restart (starts Monday 21 December 2026) with a training rank, and a calorie and protein counter. It was called Life HQ until 17 December 2026, when that name went to the app shared with Anna. It started as the Fitness app, which is why the folder and web address still say fitness. It is a plain website with no build step, and it installs to the iPhone home screen from Safari.

## What it does

- **Today**: the day's plan to tick off for points, the score and streaks, the session that is due, and protein and calories so far. The gym and protein items tick themselves from the training and food logs.
- **Start date**: points, levels and streaks begin on Monday 21 December 2026 (`START` in `js/programme.js`). Ticks before it are kept but score nothing.
- **Week**: points per day against the weekly target and reward, up to three goals, everyday spending against the weekly budget, and deadlines.
- **Train**: your rank, streak and shields, then the sessions for the current stage with sets, reps, rests and setup notes. It fills in the weights from last time, tells you when to add weight, and runs the rest timer.
- **Stages**: the plan starts at two short sessions a week and grows. The app moves you up when enough sessions are done, and repeats the stage when they are not. Nothing about the game is stored: it is worked out from the session log.
- **Food**: quick add, favourites, tap to add again, and a product search (Open Food Facts).
- **Progress**: body weight, waist, heaviest set per lift, sessions by week, and the two review checklists.
- **More**: targets (the calorie target is worked out from height, age, goal weight and the latest weigh-in, unless you type your own), rank rewards, starting weights for lifts that appear after stage 1, sync, backup, and the programme notes.

## Where the data lives

Everything is saved on the device. Optional sync keeps a copy in `data.json` in a private GitHub repo, using a fine-grained token that can only touch that one repo. Set it up under More → Sync.

- It syncs when the app opens, comes back or gets a signal, three seconds after a change, and when the app is left.
- It reads the repo's copy first, joins it with this device's changes field by field, and uploads only when something differs. If both devices changed the same thing, the newer change wins.
- The token runs out on a date GitHub sets. GitHub sends that date with its answers but does not let a web page read it, so it is typed in under More → Sync and kept on the device beside the token. Today warns from 14 days before, and says so once it has run out or GitHub refuses it.
- A copy it cannot read is never saved over. Parts of the file it does not know are kept as they are.
- Every save carries a number, `rev`, higher than any seen before. For a moment after a save GitHub can still answer with the copy before it. A lower number, or none, shows that, and for two minutes the app asks again. After that it takes what GitHub has. Anything else that saves this file has to write a higher number too.

## Try it on this computer

```bash
node tools/serve.js
```

Then open http://localhost:4173.

## After changing a file

Run `node tools/test.mjs`. If a file the page uses has changed, it says so and gives the new `STAMP`: put that in `sw.js` and raise the number in `CACHE`. The app opens from a saved set of files, on this computer too, so without this nobody sees the change. The new version is then fetched as a whole set in the background, and the page switches to it at a quiet moment or the next time it opens.

## Files

- `index.html`, `styles.css`: the page and its look
- `js/programme.js`: the programme itself (edit this to change exercises, sets, stages, ranks or dates)
- `js/app.js`: the screens
- `js/life.js`: the daily plan, point values, stages, streak, shields and weekly scoring (edit this to change the routine)
- `js/form.js`: the setup notes, steps and mistakes to watch for with each exercise
- `js/util.js`: dates, and reading typed numbers
- `js/store.js`: saving on the device, target history and backup
- `js/sync.js`: when and how the device and the GitHub repo swap changes
- `js/combine.js`: joins two copies of the data field by field
- `sw.js`, `manifest.webmanifest`, `icons/`: home-screen install, instant opening and offline use
- `tools/test.mjs`: checks the scoring, the target history, the food totals and the saved set of files, then runs `tools/sync.test.mjs`, which checks syncing against a stand-in for GitHub
- `tools/serve.js`: the small server for trying the app on this computer
