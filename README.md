<div align="center">

# Tactical Naval Warfare 3D

**Real-time multiplayer 3D naval strategy game built with Three.js, React, and Socket.IO — ready to self-host in seconds via Docker.**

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

## Features

- **Real-Time 3D Ocean & Combat VFX** — Custom Three.js water shader with dynamic waves, foam, procedural islands, 3D warship models, projectile arcs, explosions, and cinematic *"Through the Clouds"* turn transitions.
- **Multiple Game Modes** — Classic **1v1**, **2v2 Team Duels** (with flank-attack unlock), **Battle Royale** (3–6 players on a shared shrinking-storm arena with supply crates & sea mines), and **Custom** rulesets.
- **5 Playable Commanders** — *Ironclad*, *Valkyrie*, *Kraken*, *Mirage*, and *Aegis*, each with passive traits, active tactical abilities (Emergency Repair, 3×3 Sonar Sweep, Cross Salvo, Evasive Maneuver, Sea Mines), and optional asymmetric 2D ship shapes.
- **4 Synchronized Arena Themes** — *Classic Ocean*, *Caribbean Atoll*, *Arctic Sea*, and *Sunset Fleet*, dynamically adapting skyboxes, water shaders, lighting, islands, and cloud transitions for all players.
- **Smart Hunt-and-Target AI Bots** — Play solo or fill open 2v2 / Battle Royale slots with AI opponents that use commander abilities and human-paced turn timing.
- **Spectators, Reconnect & Team Comms** — Fog-of-war-safe spectator mode, seamless session reconnection, tactical map pings, and team/all room chat.
- **Single-Port Docker Deployment** — Runs on one port (`4112`, bound to `127.0.0.1`) with built-in healthcheck, subpath support (`BASE_PATH`), and zero external database requirements.
- **Bilingual UI (English & German, auto-detected)** — Automatically detects browser language with a live `DE | EN` toggle in the header and full localization of lobby, commanders, combat HUD, and server feedback.

---

## Screenshots

| Commander Lobby & Arena Selection | Battle Royale 3D Arena |
| :---: | :---: |
| ![Lobby and Commanders](docs/screenshots/lobby-commanders.png) | ![Battle Royale Arena](docs/screenshots/battle-royale.png) |

---

## Quick Start (Docker — Port 4112)

Prerequisites: **Docker** and **Docker Compose** (`docker compose version`).

The fastest way to run **Tactical Naval Warfare 3D** is with the prebuilt image from GitHub Container Registry (`ghcr.io`):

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

Run backend (`4112`) and Vite frontend (`5173` with automatic proxy to `4112`) in two terminals:

```bash
npm run dev:server
npm run dev:client
```

---

## Tech Stack & Architecture

Monorepo managed with npm workspaces:

- **`shared/` (`@schiffe/shared`)** — Shared TypeScript protocol types, Socket.IO event contracts, commander/fleet definitions, and placement validation.
- **`server/` (`@schiffe/server`)** — Express + Socket.IO authoritative game server, fog-of-war state sanitizer, mode strategies (`Classic1v1`, `Team2v2`, `BattleRoyale`, `Custom`), Hunt-and-Target AI bot, and Vitest test suite.
- **`client/` (`@schiffe/client`)** — React 18 + Vite frontend, Three.js WebGL 3D board & water shader renderer, procedural cloud transition overlay, and hybrid sample/Web-Audio sound engine.

---

## License & Credits

Licensed under the [MIT License](LICENSE).  
See [`CREDITS.md`](CREDITS.md) for asset attributions and [`CONTRIBUTING.md`](CONTRIBUTING.md) for contribution guidelines.
