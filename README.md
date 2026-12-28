# Iron Crown

Raja banein, apni fauj ke saath Vikings se ladein. Android 8 ya naya.

**Install:** phone par [GameDownloader.apk](https://github.com/danishalee444-jpg/sunehri-game/raw/iron-crown/GameDownloader.apk) kholein aur install karein, phir usme **Download** dabayein.

- Game lagbhag 40 MB hai. Net tootne ya app band hone par download wahin se aage chalta hai.
- Naye update app ke andar dikhte hain; sirf badli hui files aati hain.
- Download ke baad game bina net ke chalta hai.

## The kingdom

Days pass (about 3½ minutes each). Each dawn brings tax, harvest, the army's pay and new petitions. Villagers have names,
trades and a daily round; buildings rise on marked plots; raids on the village cost lives. Rules live in
`www/js/game/kingdom.js` (no graphics code, tested by `node --experimental-default-type=module --test tests/kingdom.test.mjs`),
petitions in `www/js/game/petitions.js`.

## For developers

| | |
|---|---|
| `www/` | the game (three.js, plain ES modules) |
| `download/` | what Game Downloader reads; made by `tools/publish.py`, do not edit by hand |
| `tools/downloader/` | the Android app, its build script and its tests |
| `tools/` | asset pipeline; needs source art that is not in this repository |

Fresh checkout: `python3 tools/restore.py` puts the art and sound back into `www/assets`.

New update: change the game, raise `version` and write `notes` in `release.json`, run `python3 tools/publish.py`, commit, push to the branch `iron-crown`. That branch is all Iron Crown uses; the other branches of the repository belong to another game.

New app version: raise `versionCode` in `tools/downloader/AndroidManifest.xml`, run `tools/downloader/build.sh` (needs the signing key, which is not in this repository), copy `dist/GameDownloader.apk` here, run `tools/publish.py`.

## Credits and licences

Buildings, trees, terrain, sky, human animations, battle sounds and music come from 0 A.D. by Wildfire Games and from Millennium A.D., under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). They were converted and changed; the changed files are shared under the same licence. The horse is by vinish.dev ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Voices are synthetic. The complete list is in [CREDITS.txt](CREDITS.txt).
