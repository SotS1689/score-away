# Tally Table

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

## Publish (only when the pastor says so)

Make the GitHub repository public and turn on GitHub Pages for `main`, root folder.
The address is then https://taylordrummond.org/tally-table/.
Also add it to the home page (SotS1689.github.io).

**After changing any app file, raise the version number in `sw.js`** so installed copies update.
