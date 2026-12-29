# js-js

Finds Browser GP laps that look driven by a bot. Made for testing with the game's creator. It only gives hints: never ban anyone from its result alone.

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
- **bot**: the car was driven with no key, controller or touch, or it followed a known bot's line.
- **look**: something a real player could also cause, such as an add-on replacing the game's driving code.
- **clear**: nothing found. This does not prove a person drove the lap.

## Build it into the game
```js
LapGuard.quiet = true;          // hide the box
LapGuard.watch(tc);             // right after each car is created, before other scripts can change it
LapGuard.onLap = (r) => { /* r.score, r.why, r.circuit, r.time: send these with the lap */ };
```

## Limits
- It runs in the player's browser, so a cheater can switch it off or feed it fake input. Check laps on the server as well.
- A bot with a new line is missed if it also fakes a controller.
- Tested in a simulator with Lap Lab v1.7.0, the game's own auto drive and simulated players. Not yet tested with real players.
- Keep this private: it shows exactly what is checked.
