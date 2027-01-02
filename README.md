# Málaga Z — Zombie Survival

A third-person zombie survival game that runs in the browser and is set in the real centre of Málaga, Spain. The streets and building footprints come from OpenStreetMap, and the city is always at dusk. Waves of 100–200 infected arrive in streets full of people who react, flee, hide, fight back or turn on you.

The game was built through a long conversation with Claude (Anthropic's AI model): one person describing and play-testing on a phone, the model writing the code and preparing the assets. There is no game engine and no build step. It is one HTML page, one JavaScript module and data files.

| | |
|---|---|
| ![The pergola of Muelle Dos](docs/screenshots/pergola.jpg) | ![El Cubo, Centre Pompidou Málaga](docs/screenshots/cubo.jpg) |
| ![La Farola lighthouse](docs/screenshots/la-farola.jpg) | ![Plaza de la Marina](docs/screenshots/plaza-marina.jpg) |
| ![A city bus at its stop on the Paseo del Parque](docs/screenshots/bus.jpg) | ![A bus stop with its real lines](docs/screenshots/bus-stop.jpg) |
| ![Riding an electric scooter](docs/screenshots/scooter.jpg) | ![Scooters and bikes at a rack by the Cenachero](docs/screenshots/bike-rack.jpg) |
| ![Calle Cañada de los Ingleses, climbing at 19%](docs/screenshots/steep-street.jpg) | ![The tunnel under the Alcazaba](docs/screenshots/tunnel.jpg) |
| ![Calle Mundo Nuevo, with its passage under the castle hill](docs/screenshots/mundo-nuevo.jpg) | ![Driving into the underpass of Pasillo Guimbarda](docs/screenshots/underpass.jpg) |
| ![In the dry bed of the Guadalmedina, under Puente de los Alemanes](docs/screenshots/river-bed.jpg) | ![The infected coming up a ramp out of the river](docs/screenshots/river-ramp.jpg) |
| ![On the wall walk of the Castillo de Gibralfaro](docs/screenshots/gibralfaro-wall.jpg) | ![The entrance to the castle](docs/screenshots/gibralfaro-gate.jpg) |
| ![Calle Larios, paved with marble](docs/screenshots/larios-marble.jpg) | ![The Parque before and after the photo textures](docs/screenshots/park-before-after.jpg) |
| ![Cruise ship past the lighthouse](docs/screenshots/cruise-ship.jpg) | ![A runner vaulting a parked car](docs/screenshots/street.jpg) |

## Play it

The game is a static site. Serve the repository root with any web server:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` straight from disk will not work, because the page fetches its data files.

To host it, turn on GitHub Pages for the `main` branch at the repository root. Every path in the page is relative, and `.nojekyll` is included so the files are served as they are.

It needs WebGL 2. It runs on phones with a reduced crowd and lower render quality; a strong desktop GPU shows everything.

Picture quality adjusts itself to hold the frame rate: resolution, anti-aliasing, reflections, contact shadows, bloom and shadow detail step down on slower machines (a laptop with integrated graphics, say) and back up when there is headroom. The level it settles on is remembered. To fix it yourself, open **Controls** on the start screen and press **QUALITY** (Auto, Low, Medium, High).

## Controls

**Touch** — left thumb walks, drag the right side to look. AIM zooms and fires by itself on a target, FIRE shoots from the hip. What you can do with the thing or person in front of you appears in a half circle by the right thumb; tap the action.

**Mouse and keyboard**

| Input | Action |
|---|---|
| WASD | Walk |
| Shift | Run |
| Space | Jump; moving at the side of a car, go over it |
| C | Crouch: slower, quieter, and cars and furniture hide you |
| Mouse | Look |
| Left click | Fire |
| Right click (hold) | Aim |
| Wheel | Swap weapon |
| E | Use what you are facing: search, sit, climb, drive, ask, put down |
| T | Take it: a box, a chair, a bin, somebody's shopping |
| X | Hold somebody as a shield |
| G | Shove, or throw what you hold or a bottle; the horn in a car |
| F | Machete |
| R | Reload |
| V | Swap shoulder |
| M | Map |
| H | Show or hide the keys |
| P | Pause |

**Cars and buses** — E gets in and out, W/S drive and reverse, A/D steer, Space brakes, fire sounds the horn. Stop a bus beside the people following you and up to eight get in.

**Scooters** — E gets on and off, W/S go and brake, A/D steer, Space brakes hard, left click fires the pistol with one hand.

Head shots do three times the damage.

## What is in it

**The city**

- About 2.4 × 1.4 km of central Málaga, streamed in 240 m tiles as you move.
- The real height of the ground, from the quays to Gibralfaro at 128 m: steep streets slow you down, houses stand level on the slope, and Calle Túnel de la Alcazaba runs under the castle hill.
- Streets on two levels: Calle Mundo Nuevo crosses over the Alcazaba tunnel and has its own passage under the hill, and the underpass of Cañaveral and Pasillo Guimbarda runs below the square. Who is above and who is below cannot see, bite or shoot each other, and hordes take the ramps to get to you.
- The Guadalmedina with its real dry bed, 3 to 6 m below the streets, to walk from the north edge of the map to the harbour water, under seven bridges. Six ramps lead down. Supplies lie in it, but there is no cover, and a horde can close the ramps.
- The Castillo de Gibralfaro, 130 m above the port: walk right round on top of its walls, climb the towers, and hold it against a horde that has two gates and six stairs to come up by. The walled Coracha runs down the hill towards the Alcazaba.
- Hand-modelled landmarks: Puente de los Alemanes, the Cathedral, the Roman Theatre, the fountain in Plaza de la Constitución, La Farola lighthouse with a turning beam, the white pergola and palm grove of Muelle Dos, El Cubo of the Centre Pompidou, Plaza de la Marina with its fountain, Muelle Uno with its real shops and restaurants, yachts in the marina, a cruise ship, and the planted Paseo del Parque.
- More than a thousand trees, 400 benches and 65 statues and monuments around the port and the Parque stand where they really are.
- The 96 city bus stops of the area, where they are, with their names, codes and lines. Three buses drive lines 11, 14 and 34 (one on phones): they stop, people get on and off, and when the infected come everybody runs. You can drive any bus that is standing still, like any car.
- 77 real bike racks with bikes and 198 electric scooters to ride: faster than running and almost silent, but aim is poor and hitting something at speed throws you off.
- Café terraces at their real locations with diners, parasols and furniture.
- A photographed sunset sky, and speech bubbles (Spanish with English underneath). Everything else written during play is one short line in the lower half of the screen.
- Surfaces from photo scans: stone, brick, plaster, concrete, paving, marble in Calle Larios, asphalt, earth, grass, bark, wood, metal, and trees and palms with leaves put together from photos of real ones.
- Dusk lighting: a low warm sun, street lamps that light the ground through a baked light map, bloom, wet-ground reflections and contact shadows on desktop.
- Street lamps can be shot out.

**People**

- Up to about 2,400 simulated people on desktop (about 460 on phones), plus a cheaper walking crowd on the main streets.
- 65 scanned-look people from the Microsoft Rocketbox library, plus children, police and the player.
- States for calm walking, sitting, looking, wariness, panic, hiding, climbing and following.
- Some run, some fight, parents protect children. Runners hop parked cars, find another street when stuck, and turn to fight when cornered.
- Hit someone, or their partner or child, and they may attack you.
- You can ask people to follow you, shove them, rob them, or hold one as a shield.

**Play**

- Waves of 100–200 infected, announced by sirens; the map marks them in orange. They come in two to four groups down different streets: one straight at you, others round the side or ahead of you. They only know where you were last seen or heard, and search from there.
- A small pistol and a machete. Ammunition runs out and has to be found in shops, bins and people's shopping.
- Police cars close streets during waves and officers fight.
- Gas bottles, crates, boxes, terrace chairs and bins can be carried, stacked and thrown. A gas bottle explodes when shot or left by a burning car. The infected break through stacks that bar their way. Gas bottles and bins that land on a slope roll down it and gather speed.
- More than 100 driveable car styles.
- Infected killed, people rescued and bystanders killed are counted on the pause and end screens.

## How it is built

- **Rendering** — [three.js](https://threejs.org) 0.170, bundled in `lib/vendor.js`. Crowds are GPU-skinned instanced meshes that share baked animation textures. Post-processing is a short chain: contact shadows, bloom and a colour grade.
- **Finish** — one pass takes the lit picture to the screen: an eye that adapts to the street, shade opened and bright areas held back, a film curve, split toning, a soft lens edge and grain in the dark. Far things lose colour and turn toward the blue of the air. The sky is a photographed sunset. The method follows [Volta](https://github.com/jcllobet/volta).
- **Performance** — quality is a ladder of levels in `game.js` (`QL`). A step changes only render-target sizes, which passes run and how much is drawn, never anything that makes a shader rebuild, so the game can move along it during play without stalling. Tiles are built a few milliseconds per frame as you walk. `MZ.bench(seconds)` in the browser console reports frame pacing, script time, draw calls and the current level.
- **World data** — `world.json` holds the road graph, parks, water and names. `tiles/` holds building footprints, heights and terraces per tile. Both are produced by `tools/world/build_world.py`.
- **Ground level** — the game is played on a flat map; the height is added when things are drawn. `height.bin` is a 6 m grid made from the IGN terrain model by `tools/world/height.py`, and the blocks every shader is built from raise each vertex by it. Aiming, the camera and speed read the same grid. Where streets cross, the grid holds the lowest surface; `BORES` in `game.js` lists the passages, and everybody remembers the height they stand at and stays on the surface closest to it. The Guadalmedina is one wide passage of this kind (`river.json`, made by `tools/world/river.py`), with its bridges as the upper level. The walls of Gibralfaro (`castles.json`, made by `tools/world/castles.py`) are levels above the ground, with stone below.
- **Characters** — converted with Blender into compact binary files in `people/` (two levels of detail, a texture atlas, an alpha mask and a normal map each). The meshes are compressed without loss by `tools/people/pack.mjs` and unpacked when the game loads.
- **Animation** — walking, running, falling and zombie motion cut from the CMU motion-capture database (`tools/mocap/`).
- **Surfaces** — photo scans (`models/tx_*`, made by `tools/textures/build.sh`; phones load half-size ones). Things without texture coordinates get their photo laid over them by where they are in the world (`boxed` in `game.js`), divided by its average colour, so that it adds the grain and keeps the colour.
- **Other assets** — cars, trees, street furniture and blood splats are generated by Blender scripts in `tools/blender/`.

## Repository layout

```
index.html        page, HUD and start screen
favicon.svg       page icon (with PNG fallbacks: favicon-32.png, apple-touch-icon.png)
game.js           the whole game, one ES module
world.json        roads, parks, water, names
port.json         trees, benches, statues, shops and quay buildings of the port
height.bin        height of the ground, every 6 m
river.json        bed, banks, bridges and ramps of the Guadalmedina
castles.json      walls, towers, stairs and paths of the Castillo de Gibralfaro
transport.json    bus stops, the routes of three lines, bike racks
logos/            the EMT logo
tiles/            buildings and terraces per 240 m tile
people/           character meshes and textures
sounds/           recorded sounds
models/           cars, trees, furniture, animation, ground textures
lib/vendor.js     three.js bundle
lib/meshopt_decoder.js  unpacks the character meshes
tools/            scripts that produced the data (not needed to play)
docs/screenshots  images used in this file
```

## The tools folder

These scripts are kept as a record of how the assets were made. They were written for one machine: they contain absolute paths and expect source files that are not in this repository (the OpenStreetMap extract, the Rocketbox library, the motion-capture files). Expect to edit paths before any of them runs.

| Folder | What it does |
|---|---|
| `tools/world` | Turns the map extract and terrace data into `world.json` and `tiles/` |
| `tools/blender` | People conversion and packing, cars, trees, furniture, blood |
| `tools/people` | Puts the triangles of the people in the order graphics cards draw fastest and compresses the meshes; run it after `people_pack.py`. This one runs as it is |
| `tools/textures` | Photo scans to the sizes the game loads |
| `tools/sound` | Cuts, levels and compresses the recordings |
| `tools/mocap` | Extracts and loops motion-capture clips |
| `tools/vendor` | Entry file for the three.js bundle |
| `tools/test` | Headless-browser screenshot harness |

## Known limits

- Tested in headless Chrome at desktop and phone sizes, and played on an iPhone. It has not been tested across browsers.
- The port and Plaza de la Marina follow mapped positions and photographs ([docs/reference/port.md](docs/reference/port.md)); other landmarks are modelled from descriptions. Bar names on Plaza del Obispo are invented.
- Building heights are estimates. There is no terrain; the city is flat.
- Sounds are recordings (`sounds/`), placed around you and duller behind buildings. A few, such as the car horn, are synthesised in the browser. People speak in text only.

## Contributing

Pull requests and ideas are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the game, what to check and what goes in a pull request.

## Licence

The game's own code and the assets made for it are under the [Apache License 2.0](LICENSE). You can use, change and redistribute them, including commercially. If you redistribute them or something built from them, you must keep the copyright notices and include the contents of [NOTICE](NOTICE), which credits this repository:

> Based on Málaga Z — https://github.com/Talito/ai-game-zombies-open-street-map-malaga

Third-party material keeps its own terms: map data © OpenStreetMap contributors (ODbL), terrace data (CC BY-SA 4.0), people (MIT), grass texture (CC BY 4.0) and others. They are listed in [CREDITS.md](CREDITS.md); read it before reusing anything from this repository.
