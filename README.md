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

Everything is saved on the device. Optional sync writes it to `data.json` in a private GitHub repo, using a fine-grained token that can only touch that one repo. Set it up under More → Sync.

## Try it on this computer

```bash
node tools/serve.js
```

Then open http://localhost:4173.

## Files

- `index.html`, `styles.css`: the page and its look
- `js/programme.js`: the programme itself (edit this to change exercises, sets, stages, ranks or dates)
- `js/app.js`: the screens
- `js/life.js`: the daily plan, point values, stages, streak, shields and weekly scoring (edit this to change the routine)
- `tools/test.mjs`: checks the scoring rules. Run `node tools/test.mjs` after changing either file above
- `js/util.js`: date helpers
- `js/store.js`: saving, backup and GitHub sync
- `sw.js`, `manifest.webmanifest`, `icons/`: home-screen install and offline use
