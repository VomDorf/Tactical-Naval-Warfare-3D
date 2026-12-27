<div align="center">

# Tactical Naval Warfare 3D

**Real-time multiplayer 3D naval strategy with hard-surface warship fleets, North Atlantic ocean shaders, and spatial marine audio — built with Three.js, React & Socket.IO, ready to self-host via Docker in seconds.**

[![Release](https://img.shields.io/badge/Release-v1.3.0-0ea5e9?logo=github&logoColor=white)](https://github.com/VomDorf/Tactical-Naval-Warfare-3D/releases/tag/v1.3.0)
[![CI](https://github.com/VomDorf/Tactical-Naval-Warfare-3D/actions/workflows/ci.yml/badge.svg)](https://github.com/VomDorf/Tactical-Naval-Warfare-3D/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](Dockerfile)

<br />

![Tactical Naval Warfare 3D — Live Battle](docs/screenshots/hero-battle.png)

</div>

---

## Highlights & Features

### 3D Naval Engine & Audio (`v1.3.0` Overhaul)
- **Next-Gen 3D Ocean & 360° Storm Skybox** — Custom Three.js water shader with 3 drifting capillary-wave normal-map layers, crisp wave-facet sun glints, restrained Fresnel reflections, shallow island caustics, tight shoreline surf rings, and an equirectangular storm skybox blended across all 4 arena themes.
- **Hard-Surface 3D Warship Fleet** — Draco-compressed `.glb` warships (`CVN`, `BB`, `CG`, `SSN`, `DDG`) rendered with shared PBR steel maps, delicate twin V-Kelvin stern wake trails, orientation-aware wave-slope bobbing, fractured 3D sinking animations, and seamless procedural PBR fallback.
- **44.1 kHz Marine Sound Design** — Multi-variant `.ogg` naval combat SFX (cannons, steel impacts, splashes, sinking hulls, sonar pings) with non-repeating random selection and ±4% pitch variation, a calm ocean swell loop, and rare stereo-panned maritime one-shots (seagulls, hull creaks, distant sonar, water lapping) — backed by procedural Web Audio synthesis fallback.
- **Cinematic *"Through the Clouds"* Turn Transitions** — Smooth 4-phase 3D camera ascent, living cloud-deck board swap with turn typography, and radial descent synced to combat events.

### Gameplay & Multiplayer
- **4 Game Modes** — Classic **1v1**, **2v2 Team Duels** (with flank-attack unlock), **Battle Royale** (3–6 players on a shared shrinking-storm arena with procedural islands, supply crates & sea mines), and **Custom** rulesets.
- **5 Playable Commanders** — *Ironclad*, *Valkyrie*, *Kraken*, *Mirage*, and *Aegis*, each featuring unique passive traits, active tactical abilities (*Emergency Repair*, *3×3 Sonar Sweep*, *Cross Salvo*, *Evasive Maneuver*, *Hidden Sea Mine*), and optional asymmetric 2D ship shapes.
- **4 Synchronized Arena Themes** — *Classic Ocean*, *Caribbean Atoll*, *Arctic Sea*, and *Sunset Fleet*, dynamically adapting skyboxes, water palettes, lighting, and clouds for every player in the room.
- **Smart Hunt-and-Target AI Bots** — Play solo or fill open 2v2 / Battle Royale slots with AI opponents that use commander abilities and human-paced turn timing.
- **Private Lobbies, Invite Links & Leaderboard** — Password-protected rooms with one-click invite links, fog-of-war-safe spectator mode, seamless session reconnect, tactical map pings, room/team chat, and a persistent accountless leaderboard.
- **Bilingual UI (EN & DE)** — Auto-detected browser language with a live `DE | EN` toggle in the header.
- **Single-Port Docker Deployment** — Runs on one port (`4112`) with built-in `/health` check, subpath support (`BASE_PATH`), and zero external database requirements.

---

## Screenshots

| Commander Lobby & Arena Selection | Battle Royale 3D Arena |
| :---: | :---: |
| ![Lobby and Commanders](docs/screenshots/lobby-commanders.png) | ![Battle Royale Arena](docs/screenshots/battle-royale.png) |

---

## Quick Start (Docker — Port 4112)

Prerequisites: **Docker** and **Docker Compose** (`docker compose version`).

Run **Tactical Naval Warfare 3D** immediately with the prebuilt image from GitHub Container Registry (`ghcr.io`):

```yaml
# docker-compose.yml
services:
  tactical-naval-warfare-3d:
    image: ghcr.io/vomdorf/tactical-naval-warfare-3d:latest
    container_name: tactical-naval-warfare-3d
    restart: unless-stopped
    ports:
      - "${HOST_PORT:-4112}:4112"
    environment:
      NODE_ENV: production
      PORT: "4112"
      BASE_PATH: "${BASE_PATH:-/}"
      RECONNECT_GRACE_MS: "${RECONNECT_GRACE_MS:-120000}"
      ROOM_IDLE_TTL_MS: "${ROOM_IDLE_TTL_MS:-1800000}"
```

```bash
# Start the server
docker compose up -d

# Verify healthcheck (returns {"status":"ok",...})
curl -fsS http://127.0.0.1:4112/health
```

Open `http://localhost:4112` (or `http://<your-server-ip>:4112` on your LAN).

> **Building locally from source (optional):** Clone this repository, copy `.env.example` to `.env`, replace `image: ...` in `docker-compose.yml` with `build: .`, and run `docker compose up -d --build`.

### Environment Variables (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `HOST_PORT` | `4112` | Published host port (`${HOST_PORT:-4112}:4112`) |
| `PORT` | `4112` | Internal Express & Socket.IO server port inside the container |
| `BASE_PATH` | `/` | Public base path (`/` for subdomain, e.g. `/naval` for subpath hosting) |
| `RECONNECT_GRACE_MS` | `120000` | Reconnect grace window during active matches (ms) |
| `ROOM_IDLE_TTL_MS` | `1800000` | Automatic cleanup timeout for idle rooms (ms) |

---

## Nginx Reverse Proxy & WebSockets

<details>
<summary><strong>Click to expand Nginx &amp; Nginx Proxy Manager configuration (Port 4112 + Socket.IO)</strong></summary>

### Option A: Standard Nginx (Subdomain)

A full template is included in [`nginx.conf.example`](nginx.conf.example). Minimal `/etc/nginx/sites-available/naval.example.com`:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl http2;
    server_name naval.example.com;

    # ssl_certificate     /etc/letsencrypt/live/naval.example.com/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/naval.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:4112;
        proxy_http_version 1.1;

        # Required for Socket.IO WebSockets
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }
}
```

### Option B: Nginx Proxy Manager (NPM)

1. **Proxy Hosts → Add Proxy Host**
2. **Forward Hostname / IP:** `127.0.0.1` · **Forward Port:** `4112`
3. Enable **Websockets Support** (required for Socket.IO)
4. Enable **SSL / Force SSL** with Let's Encrypt

</details>

---

## Controls & Shortcuts

| Input | Action |
| --- | --- |
| **Left Click** | Fire cannon / place ship / cast targeted ability |
| **Right Click + Drag** | Orbit 3D camera around the arena |
| **Mouse Wheel** | Zoom 3D camera in / out |
| **Middle Click / Shift + Drag** | Pan 3D camera across the board |
| **`R`** or **Right Click** | Rotate ship orientation during placement or *Evasive Maneuver* |
| **`Tab`** | Quick-peek toggle between Enemy Target Sector and Own Fleet |
| **`Alt` + Left Click** | Place a tactical map ping (team-private in 2v2) |

---

## Local Development

Requires **Node.js 20+** and **npm**.

```bash
npm install
npm run typecheck
npm test
npm run build
```

Run the backend (`4112`) and Vite frontend (`5173`, proxying `/socket.io` and `/health` automatically to `4112`) in two terminals:

```bash
npm run dev:server
npm run dev:client
```

---

## Tech Stack & Architecture

Monorepo managed with npm workspaces:

- **`shared/` (`@schiffe/shared`)** — Shared TypeScript protocol types, Socket.IO event contracts, commander/fleet definitions, and placement validation.
- **`server/` (`@schiffe/server`)** — Express + Socket.IO authoritative game server, fog-of-war state sanitizer, mode strategies (`Classic1v1`, `Team2v2`, `BattleRoyale`, `Custom`), Hunt-and-Target AI bot, and Vitest test suite.
- **`client/` (`@schiffe/client`)** — React 18 + Vite frontend, Three.js WebGL 3D board & capillary-wave water shader renderer, Draco hard-surface `.glb` warship loader, procedural cloud transition overlay, and hybrid 44.1 kHz `.ogg` / Web Audio sound engine.

---

## Changelog & License

See [`CHANGELOG.md`](CHANGELOG.md) for the full release history.  
Licensed under the [MIT License](LICENSE) — see [`CREDITS.md`](CREDITS.md) for asset attributions and [`CONTRIBUTING.md`](CONTRIBUTING.md) for contribution guidelines.
