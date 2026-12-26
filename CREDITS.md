# Credits & Asset Attribution

**Tactical Naval Warfare 3D (Schiffe Versenken)** is licensed under the [MIT License](LICENSE).

## Sound Effects (`client/public/sfx/`)

All audio samples below are referenced by `client/src/audio/SoundEngine.ts` with automatic fallback to procedural Web Audio synthesis (`client/src/audio/synths.ts`).

| File | Usage | License Status |
| --- | --- | --- |
| `cannon.mp3` | Cannon firing sound | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `whistle.mp3` | Incoming shell whistle | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `hit_steel.mp3` | Armor / ship hit explosion | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `splash.mp3` | Water miss splash | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `sunk.mp3` | Ship sunk sequence | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `repair.mp3` | Emergency repair effect | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `sonar.mp3` | Sonar ping sweep | CC0 / Public Domain (royalty-free sample; synth fallback included) |
| `ocean.mp3` | Ambient ocean loop | CC0 / Public Domain (royalty-free sample; synth fallback included) |

> **Note:** No external 3D model directory (`client/public/models/`) is used. All ships, terrain, islands, water shaders, and cloud transitions are generated procedurally in Three.js and HTML5 Canvas.

## Commander Portraits (`client/public/portraits/`)

| File | Commander |
| --- | --- |
| `aegis.jpeg` | Taktiker „Aegis“ |
| `ironclad.jpeg` | Admiral „Ironclad“ |
| `kraken.jpeg` | Korsar „Kraken“ |
| `mirage.jpeg` | Ingenieurin „Mirage“ |
| `valkyrie.jpeg` | Kapitänin „Valkyrie“ |

## Open-Source Libraries

Key runtime libraries used under their respective permissive open-source licenses:

- **Three.js** (MIT)
- **React** & **React DOM** (MIT)
- **Socket.IO** / **socket.io-client** (MIT)
- **Express** (MIT)
- **Vite** (MIT)
- **TypeScript** (Apache-2.0)
- **Vitest** (MIT)
