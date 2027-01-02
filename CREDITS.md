# Credits and third-party material

The game's own code (`index.html`, `game.js`, the scripts in `tools/`) and the assets made for it are under the Apache License 2.0; see `LICENSE` and `NOTICE`. The third-party material below belongs to other people and keeps its own terms.

## Map and city data

| What | Source | Terms |
|---|---|---|
| Streets, building footprints, parks, water (`world.json`, `tiles/`) | © OpenStreetMap contributors | Open Database License (ODbL) 1.0. Derived data must stay under ODbL and credit OpenStreetMap. |
| Trees, benches, statues, planted beds, kiosks, shops and quay buildings of the port, Plaza de la Marina and the Parque (`port.json`) | © OpenStreetMap contributors, extracted with `tools/world/port.py` | ODbL 1.0 |
| Bus stops, their lines and the routes of lines 11, 14 and 34 (`transport.json`) | Empresa Malagueña de Transportes (EMT), [Ayuntamiento de Málaga open data](https://datosabiertos.malaga.eu), fitted to the game's roads with `tools/world/transport.py`; which stops have a shelter: © OpenStreetMap contributors | CC BY 4.0; ODbL 1.0 |
| Bike racks (`transport.json`) | [Ayuntamiento de Málaga open data](https://datosabiertos.malaga.eu) and © OpenStreetMap contributors, joined with `tools/world/transport.py` | CC BY 4.0; ODbL 1.0 |
| Café terrace locations (`tiles/`) | Ayuntamiento de Málaga open data, adapted by the Sol y Sombra project | CC BY-SA 4.0 |
| Height of the ground (`height.bin`) | Terrain model MDT05, © Instituto Geográfico Nacional de España, smoothed and resampled with `tools/world/height.py` | CC BY 4.0 (scne.es) |
| Bed, banks and bridges of the Guadalmedina (`river.json`) | Terrain model MDT05, © Instituto Geográfico Nacional de España; bridges and drains: © OpenStreetMap contributors; joined with `tools/world/river.py`. The six ramps are made up | CC BY 4.0 (scne.es); ODbL 1.0 |
| Walls, towers, stairs and paths of the Castillo de Gibralfaro (`castles.json`) | © OpenStreetMap contributors, extracted with `tools/world/castles.py`; heights estimated from photographs, see [docs/reference/castles.md](docs/reference/castles.md) | ODbL 1.0 |
| Building height estimates | Catastro-based profiles from the Sol y Sombra project, where available | CC BY-SA 4.0 |

The crowd's mix of ages and origins follows the city's 2025 municipal register. The people themselves are invented.

## Characters

| What | Source | Terms |
|---|---|---|
| Crowd, children, police and player bodies (`people/`) | Microsoft Rocketbox avatar library, © 2020 Microsoft Corporation, reduced and repacked with Blender | MIT License (text below) |

## Animation

Walking, running, falling, getting-up and zombie motion is derived from the CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217. BVH conversion by B. Hahne. The clips were cut and looped with Blender.

## Textures

| What | Source | Terms |
|---|---|---|
| Photo scans of surfaces (`models/tx_*.jpg`), prepared with `tools/textures/build.sh` | [Poly Haven](https://polyhaven.com/textures): asphalt_02, brick_pavement_02, clay_roof_tiles_02, concrete_wall_007, dry_ground_rocks, floor_pavement, green_metal_rust, japanese_camphor_bark, kyrenia_castle_wall, leafy_grass, marble_01, medieval_blocks_05, medieval_red_brick, painted_metal_shutter, painted_plaster_wall, palm_tree_bark, sandstone_blocks_05, weathered_brown_planks; by Amal Kumar, Charlotte Baglioni, Dario Barresi, Dimitrios Savva, Rico Cilliers and Rob Tuytel | CC0 |
| Photos of leaves (`models/leaves.png`, `models/blades.png`) | [ambientCG](https://ambientcg.com): LeafSet022, Foliage008 | CC0 |
| Sky (`models/sky-dusk.jpg`, `models/sky-dusk-hdr.png`) | Poly Haven "qwantani_sunset_puresky", converted with `tools/sky/build.mjs` | CC0 |
| EMT logo (`logos/emt.svg`) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:EMT_logo.svg), drawn by Tyk | Public domain there; still a trademark of EMT |

The names of shops, restaurants, the Centre Pompidou Málaga and EMT appear as they do in the street. They belong to their owners, who have no connection with this game.

## Sounds

All from [OpenGameArt](https://opengameart.org), all CC0, cut and compressed with `tools/sound/build.mjs` into `sounds/`.

| What | Source | Author |
|---|---|---|
| Pistol, rifle and shotgun | [gunshot-sounds](https://opengameart.org/content/gunshot-sounds) | Tabasco |
| Reload | [handgun-reload-sound-effect](https://opengameart.org/content/handgun-reload-sound-effect) | zer0_sol |
| Empty click | [gun-reload-lock-or-click-sound](https://opengameart.org/content/gun-reload-lock-or-click-sound) | pauliuw |
| Infected | [zombies-sound-pack](https://opengameart.org/content/zombies-sound-pack) | artisticdude |
| Infected | [zombie-moans](https://opengameart.org/content/zombie-moans) | Darsycho |
| Scream | [girly-scream](https://opengameart.org/content/girly-scream) | Ferk |
| Player hurt | [80-cc0-creature-sfx](https://opengameart.org/content/80-cc0-creature-sfx) | rubberduck |
| Blows | [37-hitspunches](https://opengameart.org/content/37-hitspunches) | Independent.nu |
| Breaking, falling, metal | [75-cc0-breaking-falling-hit-sfx](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx) | rubberduck |
| Wood, sheet metal, door, keys | [100-cc0-metal-and-wood-sfx](https://opengameart.org/content/100-cc0-metal-and-wood-sfx) | rubberduck |
| Glass | [glass-break](https://opengameart.org/content/glass-break) | Till Behrend |
| Explosions | [25-cc0-bang-firework-sfx](https://opengameart.org/content/25-cc0-bang-firework-sfx) | rubberduck |
| Explosion rumble | [muffled-distant-explosion](https://opengameart.org/content/muffled-distant-explosion) | NenadSimic |
| Footsteps | [fantozzis-footsteps-grasssand-stone](https://opengameart.org/content/fantozzis-footsteps-grasssand-stone) | Fantozzi |
| Street voices | [crowd-shoutingspeaking-ambience](https://opengameart.org/content/crowd-shoutingspeaking-ambience) | StarNinjas |
| Siren | [sirens-and-alarm-noise](https://opengameart.org/content/sirens-and-alarm-noise) | aquinn |
| Gulls | [solo-seagull-sound-effects](https://opengameart.org/content/solo-seagull-sound-effects) | Rango Mango |
| Waves | [beach-ocean-waves](https://opengameart.org/content/beach-ocean-waves) | jasinski |
| Engine | [racing-car-engine-sound-loops](https://opengameart.org/content/racing-car-engine-sound-loops) | domasx2 |
| Engine start | [car-engine-start-01](https://opengameart.org/content/car-engine-start-01) | looneybits |

## Code

| What | Source | Terms |
|---|---|---|
| `lib/vendor.js` | three.js 0.170 and its example modules | MIT License |
| `lib/meshopt_decoder.js`, which unpacks the people (`people/*.bin`, packed with `tools/people/pack.mjs`) | [meshoptimizer](https://github.com/zeux/meshoptimizer) 1.3, copyright (c) 2016-2026 Arseny Kapoulkine | MIT License (same text as below) |
| Film curve, distance and haze treatment, sky encoding, and the format of speech bubbles (in `game.js`, `index.html`, `tools/sky/`) | Adapted from [Volta](https://github.com/jcllobet/volta), © 2026 jcllobet, itself a fork of [Boris Bikes](https://github.com/terminum-labs/boris-bikes) by Altan Tutar | MIT License |

## Made for this game

Car bodies are generic styles modelled in Blender, not replicas of any make. The city bus and the bus stops are modelled in code after photographs on Wikimedia Commons; none is shipped. Trees, street furniture, blood splats, lamps, traffic lights, shop signs, façades and the landmark models are generated by the game or by the scripts in `tools/`.

## MIT License (Microsoft Rocketbox)

Copyright (c) 2020 Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
