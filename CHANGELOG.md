# Changelog

All notable changes to **Tactical Naval Warfare 3D** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-12-27

### Added
- **Hard-Surface 3D Warship Fleet (`.glb` + Draco + Steel PBR):** Dedicated Draco-compressed 3D warship models (`cvn`, `bb`, `cg`, `ssn`, `ddg`) loaded via `GLTFLoader` and `DRACOLoader` with shared PBR steel textures (`albedo`, `normal`, `roughness`), per-instance cloned materials, and automatic procedural PBR fallback.
- **Overhauled 3D Ocean Shader & 360° Storm Skybox:** 3-layer drifting tileable water normal map (`water_normal.webp`) for crisp North Atlantic capillary waves, fine wave-facet sun glints, restrained Fresnel reflections, shallow island caustics, and an equirectangular storm skybox (`skybox_storm.webp`) blended across all 4 arena themes.
- **44.1 kHz Maritime Audio Suite:** Multi-variant `.ogg` combat SFX (`cannon`, `hit`, `splash`, `ship_sinking`, `sonar_ping`) with non-repeating random selection and ±4% pitch variation, seamless ocean ambient loop (`ocean_ambient.ogg`), and stereo-panned maritime background one-shots (seagulls, hull creaks, distant sonar, water lapping) with procedural Web Audio fallback.

### Changed
- **Waterline Wakes & Hull Normalization:** Replaced wide foam patches with razor-fine waterline bow waves and twin V-Kelvin stern wake trails; tightened exact-fit bounding-box waterline alignment and orientation-aware wave-slope bobbing across all 4 ship rotations.
- **Arena Theme Lighting & Tactical Grid:** Retuned lighting and atmosphere presets for *Classic Ocean*, *Caribbean Atoll*, *Arctic Sea*, and *Sunset Fleet*, with crisp semi-transparent grid lines directly over the water surface.

### Fixed
- **Fractured Sunk Ship Shading:** Disabled stale `vertexColors` on clipped sunken ship halves so broken wrecks render properly instead of black.

## [1.2.0] - 2026-12-27

### Added
- **Epic 3D Home Screen:** Animated 3D naval backdrop, lobby-only settings, and styled leave button.
- **Accountless Leaderboard:** Persistent player rankings with German bot names and streak-on-hit default.
- **Private Lobbies & Invite Links:** Password-protected rooms, one-click invite links with password prefill, host tooltips, and in-match lock indicators.
- **Broken 3D Sunken Ships & Sinking Animation:** Sunken warships render as fractured original 3D models with a dramatic sinking animation synced after cloud transitions.
- **Dynamic Commander Cards:** Commander abilities and visual ship shapes dynamically adapt to lobby settings.
- **Dark Board Colors & Customizable Hit/Miss Effects:** Exact-fit sunken 3D ships and selectable hit/miss marker styles in the Help/Optics menu.
- **Synchronized Version Display:** Single-source-of-truth version injected from `package.json` via Vite and displayed in the Help modal footer with GitHub link.

### Changed
- **Audio Default:** Default master audio volume lowered to 10%.
- **DE/EN Localization:** Localized home screen and page title for German and English.
- **Default Rules:** Adjacent ships enabled by default; streak-on-hit default.

## [1.1.0] - 2026-12-27

### Added
- **Full DE/EN i18n Support:** Complete English and German localization across the UI.

### Fixed
- **CI Build & Aiming Crosshair:** Resolved CI build failure and hid the aiming crosshair outside the player's turn.

## [1.0.0] - 2026-12-26

### Added
- **3D WebGL Ocean & Fleet Renderer (Three.js):** Procedural animated ocean shader, dynamic sky dome, 3D warship models, islands, storm rings, supply crates, sea mines, and combat VFX (projectile arcs, splashes, explosions, sinking animations).
- **4-Phase Cinematic "Through the Clouds" Camera Transition:** Smooth 3D ascent, living cloud-deck board swap with editorial turn typography, radial cloud-hole descent, and strict event-queue synchronization for 1v1 and 2v2 matches.
- **Game Modes:** Classic 1v1, 2v2 Team Duels with flank-attack unlock, Battle Royale (3–6 players on a shared shrinking-storm arena), and Custom mode.
- **5 Commanders & Tactical Abilities:** *Ironclad*, *Valkyrie*, *Kraken*, *Mirage*, and *Aegis* with passive perks, active abilities, and optional asymmetric 2D ship shapes.
- **4 Synchronized Arena Themes:** Classic Ocean, Caribbean Atoll, Arctic Sea, and Sunset Fleet.
- **AI Bot & Multiplayer Infrastructure:** Hunt-and-Target bot with ability usage, fog-of-war-safe server state sanitization, spectator mode, session reconnect, tactical map pings, and room/team chat.
- **Self-Hosting Ready:** Multi-stage non-root Alpine `Dockerfile`, `docker-compose.yml` bound to `127.0.0.1:4112`, healthcheck endpoint (`/health`), subpath `BASE_PATH` support, and Nginx reverse proxy template.
