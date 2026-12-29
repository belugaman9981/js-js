# js-js

Finds Browser GP laps that look like a bot or another cheat. Made for testing with the game's creator. It only gives hints: never ban anyone from its result alone.

| File | What it is |
|---|---|
| `lapGuard.js` | Live detector. Checks every lap while the game runs. |
| `bots.js` | Lines of known bots on all 27 circuits. Load it before `lapGuard.js`. |
| `LapCheck.html` | Checks saved recordings. Open it in a browser and drop the files in. |
| `manifest.json` | Lets you load this folder as a Chrome extension to try it. |

## Try it
1. Open `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick this folder.
2. Refresh Browser GP and drive a full lap. The result appears at the bottom left.

## Results
**cheat** (direct evidence)
- Throttle used with no key, controller or touch
- Steering from side to side while the controls don't move, such as a bot with a button held down
- Follows a known bot's line
- Hidden car settings or real grip changed during the session
- Battery refilled faster than the car can charge
- Part of the track skipped

**look** (a real player could cause it too)
- The game's driving code, clock, frame timer or controller reader was replaced
- Fake key presses or touches from a script
- Lap much slower in real time than on the game clock
- A jump in position, a very high top speed, or nearly the same line as an earlier lap

**clear**: nothing found. This does not prove a person drove the lap.

Laps the game doesn't count, and its own auto drive, get no result.

## Build it into the game
```js
LapGuard.quiet = true;          // hide the box
LapGuard.watch(tc);             // right after each car is created, before other scripts can change it
LapGuard.onLap = (r) => { /* r.score, r.why, r.circuit, r.time: send these with the lap */ };
```

## Limits
- It runs in the player's browser, so a cheater can switch it off or feed it fake input. Check laps on the server as well.
- A bot with a new line is missed if it also fakes controls that move with the steering.
- Car settings changed before the first lap starts are treated as normal.
- Tested in a simulator with Lap Lab v1.7.0, the game's own auto drive and simulated players. Not yet tested with real players.
- Keep this private: it shows exactly what is checked.
