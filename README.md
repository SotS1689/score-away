# Tally Table

A score keeper for any game, for 1 to 12 players. A web app that installs on Android and iPhone and works without internet.

- Tap + or −, slide up or down on a score, or tap a score to type a number.
- Tap a name to change its color or turn its tile toward that player.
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
