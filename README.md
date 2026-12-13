# Уютный городок... и Нечто

HTML5 merge game for VK Games: build a cozy town, merge matching houses, and fight off the Thing that crawls out of the ground (first after 3 minutes of play, then a minute later each time, up to every 8 minutes).

The game is a single `index.html` with no build step. GitHub Pages serves this repository as it is:

- `/` is the live game: https://adaravaks.github.io/Cozy-Town-and-the-Thing/
- `/dev/` is the test copy: https://adaravaks.github.io/Cozy-Town-and-the-Thing/dev/

VK's developer mode sends the app's administrators to `/dev/`. Players always get `/`. The test copy keeps its own save, so testing never touches real progress.

## Updating the game

1. Upload the new `index.html` into `dev/` (Add file → Upload files, inside the `dev` folder).
2. Open the game in VK with developer mode on and check it.
3. Upload the same file to the root of the repository. Players get it within a few minutes.

Saves must stay readable by every new version: players' progress is stored in VK and in their browser, not here.

Music: see `MUSIC_LICENSE.txt` (Good Morning by Cakeflaps, CC0; Revenge (Boss Battle) by Insydnis, CC-BY 3.0).
