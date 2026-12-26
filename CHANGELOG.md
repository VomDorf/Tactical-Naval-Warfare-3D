# Changelog

All notable changes to **Tactical Naval Warfare 3D** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-26

### Added
- **3D WebGL Ocean & Fleet Renderer (Three.js):** Procedural animated ocean shader, dynamic sky dome, 3D warship models, islands, storm rings, supply crates, sea mines, and combat VFX (projectile arcs, splashes, explosions, sinking animations).
- **4-Phase Cinematic "Through the Clouds" Camera Transition:** Smooth 3D ascent, living cloud-deck board swap with editorial turn typography, radial cloud-hole descent, and strict event-queue synchronization for 1v1 and 2v2 matches.
- **Game Modes:** Classic 1v1, 2v2 Team Duels with flank-attack unlock, Battle Royale (3–6 players on a shared shrinking-storm arena), and Custom mode.
- **5 Commanders & Tactical Abilities:** *Ironclad*, *Valkyrie*, *Kraken*, *Mirage*, and *Aegis* with passive perks, active abilities, and optional asymmetric 2D ship shapes.
- **4 Synchronized Arena Themes:** Classic Ocean, Caribbean Atoll, Arctic Sea, and Sunset Fleet.
- **AI Bot & Multiplayer Infrastructure:** Hunt-and-Target bot with ability usage, fog-of-war-safe server state sanitization, spectator mode, session reconnect, tactical map pings, and room/team chat.
- **Self-Hosting Ready:** Multi-stage non-root Alpine `Dockerfile`, `docker-compose.yml` bound to `127.0.0.1:4112`, healthcheck endpoint (`/health`), subpath `BASE_PATH` support, and Nginx reverse proxy template.
