# Contributing

Maintained by [Talito](https://github.com/Talito). Issues and pull requests are welcome.

## Run it locally

There is nothing to install and no build step. Serve the repository root with any web server:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Edit `game.js` or `index.html` and reload the page. For a quick syntax check, run `node --check game.js` (Node 22 or newer).

The browser console has a debug object, `MZ`. For example, `MZ.tp('Larios')` moves you to a street by name, `MZ.startWave()` starts a wave, and `MZ.people` and `MZ.zombies` list who is around.

## Where things are

- `game.js`: the whole game, one ES module.
- `index.html`: the page, the on-screen display and the start screen.
- `world.json` and `tiles/`: the map. `people/` and `models/`: characters, objects, textures and motion.
- `tools/`: the scripts that made the data. They have paths from the original machine in them, so expect to edit those first.

## Pull requests

1. Fork the repository and make a branch.
2. Make your change and play it.
3. Open a pull request against `main` and fill in the template.

What we look for:

- One change per PR, with a before/after screenshot or short clip when it changes how the game looks.
- It works at desktop and phone size. Phones run a smaller crowd and fewer effects, so check that new models or effects don't slow them down.
- No new network calls: the game only loads its own files. Nothing phones home.
- New models, textures, sounds or data need a row in [CREDITS.md](CREDITS.md) with their source and licence. The licence must allow redistributing the files, so no Mixamo or Ready Player Me characters.
- Shops, bars and museums in Málaga and its city buses (EMT) may carry their real names and logos, as they do in the street. No other brands, no copyrighted characters and no likenesses of real people. Cars stay generic, with no maker's badge.

There is no automated test run. If you touch shooting or fighting, start a game, paste `tools/test/shots.js` into the browser console and call `shotTests()`: every line should say `ok`. For movement, do the same with `tools/test/moves.js` and `moveTests()`, for carrying and throwing with `tools/test/things.js` and `await thingTests()`, for the half circle of actions with `tools/test/actions.js` and `await actionTests()`, for hordes with `tools/test/hordes.js` and `await hordeTests()`, for sound with `tools/test/sounds.js` and `await soundTests()`, for the port with `tools/test/port.js` and `await portTests()`, for bus stops and buses with `tools/test/buses.js` and `await busTests()`, for scooters with `tools/test/scooters.js` and `await scooterTests()`, for the ground level with `tools/test/ground.js` and `await groundTests()`, for streets on two levels and rolling things with `tools/test/passages.js` and `await passageTests()`, for the river with `tools/test/river.js` and `await riverTests()`, for the castle with `tools/test/castle.js` and `await castleTests()`, and for picture quality with `tools/test/levels.js` and `await levelTests()`. Say in the PR what you tried.

## Licence

By opening a pull request you agree that your contribution is under the [Apache License 2.0](LICENSE), like the rest of the project's own code. Third-party material keeps its own licence.
