# Уютный городок... и Нечто

HTML5 merge game for VK Games: build a cozy town, merge matching houses, and fight off the Thing that crawls out of the ground (first after 3 minutes of play, then a minute later each time, up to every 5 minutes).

The game is a single `index.html` with no build step. GitHub Pages serves this repository as it is:

- `/` is the live game: https://adaravaks.github.io/Cozy-Town-and-the-Thing/
- `/dev/` is the test copy: https://adaravaks.github.io/Cozy-Town-and-the-Thing/dev/

VK's developer mode sends the app's administrators to `/dev/`. Players always get `/`. The test copy keeps its own save, so testing never touches real progress.

## Updating the game

1. Upload the new `index.html` into `dev/` (Add file → Upload files, inside the `dev` folder).
2. Open the game in VK with developer mode on and check it.
3. Upload the same file to the root of the repository. Players get it within a few minutes.

Saves must stay readable by every new version: players' progress is stored in VK and in their browser, not here. New save fields are only ever added, with defaults.

## Shop and reminders

- `server/index.js` is the game's server, one Yandex Cloud Function (Node.js 18 or newer, no dependencies). VK asks it about shop items and tells it about payments; it writes each paid order into the player's VK storage (key `paid`), keeps the list of players who turned reminders on, and sends one daily-gift reminder a day. Its settings are environment variables, described at the top of the file. No keys are kept in this repository.
- `shop/` holds the pictures VK shows in the purchase window.
- In `index.html`, `SHOP_LIVE` turns the shop on for players (on since 14 Dec 2026, after a real 1-vote purchase went through end to end), and `SERVER` is the function's address (reminders stay hidden without it).
- VK's payment test mode still charged the tester's votes in our check, so test purchases cost real votes.

Music: see `MUSIC_LICENSE.txt` (Good Morning by Cakeflaps, CC0; Revenge (Boss Battle) by Insydnis, CC-BY 3.0).
