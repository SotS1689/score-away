# Score Away

A score keeper for any game, for 1 to 12 players. A web app that installs on Android and iPhone and works without internet.

- Drag your colored dot around the circle: clockwise adds, the other way takes away.
- Tap a score or a dot to type a number, or to change the name, color or direction.
- Menu: new game, players, score history, past games, game setup, several scoreboards.
- Scores save on the phone after every change.

## Run it on a PC

    python -m http.server 8000

Then open http://localhost:8000.

## Test it

    npm install
    npx playwright install chromium webkit
    npm test

## Publishing

GitHub Pages serves `main` (root folder) at https://taylordrummond.org/score-away/.
A push publishes it. **After changing any app file, raise the version number in `sw.js`** so installed copies update.

Saved data still uses the keys `tallytable.*` (the first working name). Don't rename them: scores would be lost.
