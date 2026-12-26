# Tactical Naval Warfare 3D (Schiffe Versenken · Port 4112)

Echtzeit-Multiplayer-Schiffeversenken mit Three.js-3D-Ozean, Kommandanten-Fähigkeiten, KI-Gegnern, 2v2-Teamduellen und Battle-Royale-Modus. Läuft als schlanker Single-Port-Docker-Container auf **Port `4112`** (gebunden an `127.0.0.1` für den Reverse-Proxy).

---

## 1. Schnellstart auf dem Server (Docker Compose)

Voraussetzungen: **Docker** & **Docker Compose** (`docker compose version`).

```bash
# 1. Repository klonen
git clone https://github.com/VomDorf/Tactical-Naval-Warfare-3D.git schiffeversenken
cd schiffeversenken

# 2. Konfiguration anlegen (Standard: Port 4112, BASE_PATH=/)
cp .env.example .env

# 3. Container bauen und im Hintergrund starten
docker compose up -d --build

# 4. Healthcheck prüfen (muss {"status":"ok",...} liefern)
curl -fsS http://127.0.0.1:4112/health
```

Container-Status und Logs prüfen:

```bash
docker compose ps
docker compose logs -f
```

---

## 2. Reverse-Proxy einrichten (Port 4112 + WebSockets)

### Variante A: Klassisches Nginx (Subdomain, z. B. `schiffe.example.com`)

Die vollständige Vorlage liegt in [`nginx.conf.example`](nginx.conf.example). Minimal-Konfiguration für `/etc/nginx/sites-available/schiffe.example.com`:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl http2;
    server_name schiffe.example.com;

    # SSL-Zertifikate (z. B. via Certbot / Let's Encrypt)
    # ssl_certificate     /etc/letsencrypt/live/schiffe.example.com/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/schiffe.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:4112;
        proxy_http_version 1.1;

        # WebSocket-Upgrade (zwingend für Socket.IO)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Lange Timeouts für stabile Live-Matches
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }
}
```

Aktivieren & testen:

```bash
sudo ln -s /etc/nginx/sites-available/schiffe.example.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### Variante B: Nginx Proxy Manager (NPM)

1. **Proxy Hosts → Add Proxy Host**
2. **Domain Names:** `schiffe.example.com`
3. **Scheme:** `http` · **Forward Hostname / IP:** `127.0.0.1` *(bzw. Host-IP / gemeinsames Docker-Netzwerk)* · **Forward Port:** `4112`
4. **Websockets Support:** **aktivieren** (zwingend für Socket.IO!)
5. Reiter **SSL:** Let's Encrypt-Zertifikat wählen und **Force SSL** aktivieren.
6. Optional unter **Advanced → Custom Nginx Configuration:**
   ```nginx
   proxy_read_timeout 3600s;
   proxy_send_timeout 3600s;
   proxy_buffering off;
   ```

---

## 3. Update auf eine neue Version

```bash
cd schiffeversenken
git pull
docker compose up -d --build
```

Prüfen, dass der Container wieder `healthy` ist:

```bash
docker compose ps
curl -fsS http://127.0.0.1:4112/health
```

---

## 4. Umgebungsvariablen (`.env`)

| Variable | Standard | Beschreibung |
| --- | --- | --- |
| `HOST_PORT` | `4112` | Host-Port auf `127.0.0.1` für den Reverse-Proxy |
| `PORT` | `4112` | Interner Express-/Socket.IO-Port im Container |
| `BASE_PATH` | `/` | `/` für Subdomain oder z. B. `/schiffe` für Unterpfad |
| `RECONNECT_GRACE_MS` | `120000` | Reconnect-Fenster bei Verbindungsabbruch (ms) |
| `ROOM_IDLE_TTL_MS` | `1800000` | Automatisches Aufräumen leerer/inaktiver Räume (ms) |

---

## 5. Lokale Entwicklung & Tests

```bash
npm install
npm run typecheck
npm test
npm run build
```

Dev-Server (Backend auf Port `4112`, Vite-Frontend auf Port `5173` mit Proxy auf `4112`):

```bash
npm run dev:server
npm run dev:client
```

---

## 6. Lizenz & Credits

Dieses Projekt steht unter der [MIT-Lizenz](LICENSE). Hinweise zu Audio- und Grafik-Assets befinden sich in [`CREDITS.md`](CREDITS.md).
