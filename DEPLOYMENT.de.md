# Deployment — Schnellstart (Deutsch)

Diese Kurzfassung führt dich in der richtigen Reihenfolge vom leeren Server
bis zur laufenden Seite. Die vollständige Referenz (R2, Backups, Admin, alle
Details) steht in [`DEPLOYMENT.md`](DEPLOYMENT.md). Bei Widersprüchen gilt die
englische Langfassung.

Platzhalter, die du ersetzen musst: `<SERVER_IP>`, `<DEIN_GITHUB_USER>`,
`<DEIN_REPO>`.

## Reihenfolge

1. [Oracle-Ports öffnen](#1-oracle-ports-öffnen)
2. [Repo zu GitHub pushen](#2-repo-zu-github-pushen)
3. [Repo auf dem Server klonen](#3-repo-auf-dem-server-klonen)
4. [`.env` auf dem Server anlegen](#4-env-auf-dem-server-anlegen)
5. [Optional: R2-Bucket einbinden](#4b-r2-bucket-einbinden-optional)
6. [Google-Login einrichten](#5-google-login-einrichten)
7. [DNS bei Cloudflare setzen](#6-dns-bei-cloudflare-setzen)
8. [Stack bauen und starten](#7-stack-bauen-und-starten)
9. [Prüfen](#8-prüfen)
10. [Updates ausrollen](#9-updates-ausrollen)

R2 ist **optional**. Für den ersten Start reicht die lokale Festplatte; du
kannst R2 später ergänzen.

---

## 1. Oracle-Ports öffnen

Oracle blockiert eingehenden Verkehr an **zwei** Stellen. Beide müssen offen
sein, sonst bekommt Caddy kein TLS-Zertifikat.

### 1a. Cloud-Firewall (VCN Security List)

1. <https://cloud.oracle.com> öffnen und oben rechts die richtige Region wählen.
2. Menü (☰) → **Networking → Virtual Cloud Networks**.
3. Auf die VCN deiner Instanz klicken.
4. Links unter *Resources* auf **Security Lists** klicken.
5. Auf **Default Security List for …** klicken.
6. **Add Ingress Rules** klicken und eintragen:
   - Stateless: **No**
   - Source Type: **CIDR**
   - Source CIDR: `0.0.0.0/0`
   - IP Protocol: **TCP**
   - Source Port Range: leer lassen
   - Destination Port Range: `80`
   - Description: `HTTP (Caddy)`
7. **Add Ingress Rules** zum Speichern klicken.
8. Das Ganze für Port `443` wiederholen (`HTTPS (Caddy)`).
   Optional für HTTP/3: dritte Regel mit **UDP** und Port `443`.

### 1b. Firewall in der VM

Per SSH einloggen:

```bash
ssh ubuntu@<SERVER_IP>
sudo ufw status
```

**Wenn `Status: active` steht:**

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status
```

**Sonst (normales Oracle-Ubuntu) mit iptables:**

```bash
sudo iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT

sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent
sudo netfilter-persistent save
```

Kontrolle:

```bash
sudo iptables -L INPUT -n --line-numbers | head -10
# Oben müssen ACCEPT-Regeln für dpt:80 und dpt:443 stehen.
```

> Die Ports sind erst erreichbar, wenn Caddy läuft (Schritt 7). Ein Test vorher
> schlägt fehl, auch wenn die Firewall korrekt ist.

---

## 2. Repo zu GitHub pushen

Falls noch nicht passiert:

```bash
gh auth login -h github.com
cd ~/dev/Swipe
gh repo create <DEIN_REPO> --public --source=. --remote=origin --push
```

Ohne `gh`: auf <https://github.com/new> ein **leeres** Repo anlegen, dann:

```bash
git remote add origin https://github.com/<DEIN_GITHUB_USER>/<DEIN_REPO>.git
git push -u origin main
```

Vorher prüfen, dass keine echte `.env` im Repo ist:

```bash
git ls-files | grep -Ei '(^|/)\.env$|config\.yaml$|\.db$'
# Es dürfen nur *.env.example-Dateien erscheinen.
```

---

## 3. Repo auf dem Server klonen

```bash
ssh ubuntu@<SERVER_IP>
git clone https://github.com/<DEIN_GITHUB_USER>/<DEIN_REPO>.git ~/swipe
cd ~/swipe
```

Bei einem **privaten** Repo: Deploy-Key oder Token verwenden (siehe
`DEPLOYMENT.md`, Abschnitt 3.2).

---

## 4. `.env` auf dem Server anlegen

Wichtig: **nicht** `.env.example` verwenden — das enthält lokale
Entwicklungswerte. Nimm `.env.production.example`.

### Variante A — direkt auf dem Server (empfohlen)

```bash
cd ~/swipe
cp .env.production.example .env
chmod 600 .env
nano .env
```

Nano: Pfeiltasten bewegen, `Ctrl+O` + Enter speichert, `Ctrl+X` beendet.

### Variante B — lokal ausfüllen und per `scp` kopieren

```bash
cd ~/dev/Swipe
cp .env.production.example .env.production.local
nano .env.production.local
scp .env.production.local ubuntu@<SERVER_IP>:~/swipe/.env
ssh ubuntu@<SERVER_IP> 'chmod 600 ~/swipe/.env'
rm .env.production.local
```

`scp` überträgt verschlüsselt; die Datei landet nie auf GitHub.

### Welche Werte kommen wohin?

| Variable | Wert |
| --- | --- |
| `DOMAIN` | `noradrenalin.tech` |
| `PUBLIC_APP_URL` | `https://noradrenalin.tech` |
| `LOCAL_MEDIA_BASE_URL` | `https://noradrenalin.tech/media` |
| `JWT_SECRET` | Ausgabe von `openssl rand -hex 32` |
| `TICKET_SECRET` | Nochmal `openssl rand -hex 32` (anderer Wert) |
| `GOOGLE_CLIENT_ID` | Client-ID aus der Google Cloud Console (endet auf `.apps.googleusercontent.com`) |
| `ADMIN_EMAIL` | E-Mail für den Bootstrap-Admin (muss nicht existieren) |
| `ADMIN_PASSWORD` | Mindestens 16 Zeichen, einzigartig |
| `ADMIN_LOGIN_ENABLED` | `true` aktiviert Operator-/Admin-Login und den Content-Bot. Passwort lang und einzigartig wählen; `false`, wenn du nur Google nutzt und Admins per SQL ernennst. |
| `STORAGE_QUOTA_MB` | Lokale Platte: ca. 70–80 % des freien Platzes (`df -h /`), z. B. `20000`; R2-Free-Tier: `7000` |
| `UPLOAD_DAILY_LIMIT_PER_USER` | Tageslimit pro Konto (Default `100`); schützt die R2-Class-A-Writes auch bei Dauer-Loops |
| `R2_*` | Optional — für den Start auskommentiert lassen |

Secrets erzeugen (auf dem Server):

```bash
openssl rand -hex 32
openssl rand -hex 32
```

### Kontrolle

```bash
cd ~/swipe
grep -v '^#' .env | grep -v '^$'   # aktive Werte anzeigen
grep -v '^#' .env | grep '<'       # muss leer sein (keine Platzhalter mehr)
git status --short                 # darf .env nicht anzeigen
```

---

## 4b. R2-Bucket einbinden (optional)

Ohne diesen Abschnitt nutzt die App die lokale Festplatte. R2 lohnt sich, wenn
die Videos nicht auf dem Oracle-Boot-Volume liegen sollen.

### Bucket und Token

1. Cloudflare Dashboard → **R2 Object Storage** → **Enable R2**.
2. **Create bucket** → Name `swipe-videos`.
3. **Manage R2 API Tokens → Create API token**:
   - Permissions: **Object Read & Write**
   - Bucket scope: nur `swipe-videos`
   - Access Key ID, Secret Access Key und den S3-Endpunkt notieren:
     `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
     (die Account ID steht auch unter R2 → Overview).

### Wiedergabe-Domain

**R2 → swipe-videos → Settings → Custom Domains → Connect Domain** →
`cdn.noradrenalin.tech`. Cloudflare legt DNS-Eintrag und Zertifikat selbst an
— den CNAME **nicht** manuell erstellen.

### CORS und Lifecycle

**Bucket → Settings → CORS policy**:

```json
[
  {
    "AllowedOrigins": ["https://noradrenalin.tech"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Dieselbe Regel erlaubt auch die **Wiedergabe**: hls.js lädt Playlist und
Segmente per XHR von `cdn.noradrenalin.tech` — ohne CORS bleibt der Player
schwarz, obwohl der Upload funktioniert.

**Bucket → Settings → Object lifecycle rules → Add rule** →
*Abort incomplete multipart uploads* nach **1 Tag**.

### `.env` ergänzen

Die R2-Zeilen auskommentieren und ausfüllen:

```dotenv
R2_ENDPOINT_URL=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<Access Key ID>
R2_SECRET_ACCESS_KEY=<Secret Access Key>
R2_BUCKET_NAME=swipe-videos
R2_PUBLIC_URL_PREFIX=https://cdn.noradrenalin.tech
STORAGE_QUOTA_MB=7000
```

`STORAGE_QUOTA_MB=7000` lässt unter dem 10-GB-Free-Tier bewusst Luft für den
Roh-Upload und die HLS-Ausgabe, die während der Verarbeitung kurzzeitig
gleichzeitig im Bucket liegen, sowie für Thumbnails/Avatare. Die Buchhaltung
ersetzt nach dem Transcoding die Rohgröße durch die echte HLS-Größe und gibt
den Platz fehlgeschlagener Uploads wieder frei.

**Class B (Lesezugriffe) schonen:** Die HLS-Dateien werden mit
`Cache-Control: immutable` hochgeladen. Lege in Cloudflare zusätzlich eine
Cache Rule an (**Caching → Cache Rules**): Host
`cdn.noradrenalin.tech` → *Eligible for cache*, Edge TTL **1 Monat**. Ohne
diese Regel cached Cloudflare `.m4s`/`.m3u8` nicht automatisch, und jede
Wiedergabe zählt als R2-Lesezugriff.

### Backend neu erstellen

```bash
cd ~/swipe
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --force-recreate backend
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail=50 backend | grep -i r2
# Erwartet: "Initialized Cloudflare R2 client via S3 SDK"
```

Ein normales `restart` liest die `.env` **nicht** neu ein — deshalb
`--force-recreate`.

> Am besten vor dem ersten Upload umstellen. Bereits lokal gespeicherte Dateien
> bleiben im Docker-Volume und weiterhin über `/media` abspielbar; nur neue
> Uploads landen in R2.

---

## 5. Google-Login einrichten

1. <https://console.cloud.google.com> → Projekt auswählen/erstellen.
2. **APIs & Services → OAuth consent screen**: *External*, App-Name
   `Noradrenalin`, deine E-Mail, Developer-Kontakt. Zum Testen Testnutzer
   hinzufügen oder die App veröffentlichen.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID →
   Web application**.
4. **Authorized JavaScript origins** (ohne Pfad, ohne Slash am Ende):
   ```
   https://noradrenalin.tech
   http://localhost:5173
   ```
5. Die **Client ID** (nicht das Secret) in `GOOGLE_CLIENT_ID` in `.env`
   eintragen. Derselbe Wert wird beim Frontend-Build verwendet.

> **Das Frontend braucht keine eigene `.env`.** Beim Docker-Build liest
> Compose `GOOGLE_CLIENT_ID` aus der Root-`.env` und bäckt sie als
> `VITE_GOOGLE_CLIENT_ID` ins Frontend. Wenn du die Client ID später änderst,
> muss das Frontend neu gebaut werden:
>
> ```bash
> docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build frontend
> ```
>
> Das Client-**Secret** wird nicht verwendet: Der Login nutzt Google Identity
> Services (ID-Token), deshalb reichen Client ID und Authorized JavaScript
> Origins — keine Redirect-URI.
>
> Solange die OAuth-Zustimmungsseite auf *Testing* steht, können sich nur
> Konten unter **Test users** anmelden. Trage dort deine Google-Adresse ein
> oder veröffentliche die App.

---

## 6. DNS bei Cloudflare setzen

Bei Cloudflare **DNS → Records**:

| Typ | Name | Inhalt | Proxy |
| --- | --- | --- | --- |
| A | `@` | `<SERVER_IP>` | **DNS only** (graue Wolke) |
| CNAME | `www` | `noradrenalin.tech` | **DNS only** (graue Wolke) |

`www` ist optional; die mitgelieferte Caddyfile bedient nur die Hauptdomain.

Prüfen:

```bash
dig +short noradrenalin.tech   # muss die Server-IP zeigen
```

Erst **nachdem HTTPS funktioniert**, die Records auf **Proxied** stellen und
unter **SSL/TLS → Overview** auf **Full (strict)** setzen. Niemals
*Flexible* verwenden.

---

## 7. Stack bauen und starten

```bash
cd ~/swipe
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Der erste Build dauert auf 2 vCPU etwa **15–30 Minuten**. Logs:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend
```

Caddy holt das TLS-Zertifikat automatisch, sobald DNS und Port 80/443
erreichbar sind.

---

## 8. Prüfen

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -I https://noradrenalin.tech
curl -I https://noradrenalin.tech/health
curl -i https://noradrenalin.tech/api/feed   # 401 ohne Token = korrekt
```

`backend` und `frontend` sollten **healthy** sein, `caddy` **running**.

Wenn Caddy Zertifikatsfehler meldet:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail=50 caddy
```

Meistens stimmt dann DNS noch nicht oder Port 80 ist blockiert.

Danach `https://noradrenalin.tech` im Browser öffnen und mit Google anmelden.

### Health Check (wenn die Seite nicht erreichbar ist)

Auf dem **Server** ausführen:

```bash
curl -fsS http://127.0.0.1:8000/health                  # Backend: OK
curl -fsSI http://127.0.0.1:5173 | head -1               # Frontend: 200
curl -sSI -H 'Host: noradrenalin.tech' http://127.0.0.1 | head -1
# Caddy: 308-Redirect zu https (TLS erst nach dem Zertifikat)
sudo ss -tlnp | grep -E ':(80|443) '                     # docker-proxy muss lauschen
```

Wenn lokal alles geht, aber von deinem Laptop `curl -I http://noradrenalin.tech`
in einen Timeout läuft, ist die App gesund und die **Oracle-VCN-Firewall**
blockiert noch. Prüfe Abschnitt 1: Security List **und** NSG (falls die Subnetz
eins nutzt) brauchen Ingress-Regeln für TCP 80 und 443. Die Caddy-Logs zeigen
das als `Timeout during connect (likely firewall problem)`.

---

## 9. Updates ausrollen

Auf deinem Rechner: Änderungen committen und pushen. Auf dem **Server**:

```bash
cd ~/swipe
git pull --ff-only
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
```

Nur ein Teil wurde geändert? Dann gezielt neu bauen:

```bash
# UI-Änderungen (Login, Upload, …)
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build frontend

# Backend-Änderungen
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build backend
```

**Admin-Login wieder aktivieren** (steht in `.env` auf dem Server):

```bash
cd ~/swipe
sed -i 's/^ADMIN_LOGIN_ENABLED=.*/ADMIN_LOGIN_ENABLED=true/' .env
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build frontend
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --force-recreate backend
```

Wichtig: `docker compose restart` liest die `.env` **nicht** neu. Nach
Env-Änderungen immer `up -d --force-recreate <service>` verwenden. Das Frontend
backt `VITE_ENABLE_ADMIN_LOGIN` beim Build ein, deshalb ist dort ein
`--build frontend` nötig.

---

## Wenn etwas nicht geht

| Problem | Lösung |
| --- | --- |
| Seite lädt nicht / Timeout | Ports 80/443 in **beiden** Oracle-Ebenen prüfen (Schritt 1). |
| Caddy: Zertifikatsfehler | `dig +short noradrenalin.tech` prüfen; graue Wolke aktiv? Port 80 offen? |
| `502 Bad Gateway` | Backend down: `docker compose … logs backend`. |
| Google: „origin not allowed“ | `https://noradrenalin.tech` bei den Authorized JavaScript Origins ergänzen. |
| Upload `507` | `STORAGE_QUOTA_MB` voll — Limit erhöhen oder alte Medien löschen. |
| Upload `429` | Rate-Limit erreicht — eine Minute warten. |
| Medien-URLs zeigen auf `localhost` | `LOCAL_MEDIA_BASE_URL=https://noradrenalin.tech/media` setzen und Backend neu starten. |
| Admin-Login `404` | `ADMIN_LOGIN_ENABLED` steht auf `false` oder das Frontend wurde ohne `VITE_ENABLE_ADMIN_LOGIN=true` gebaut. |

Mehr Hilfe: [`DEPLOYMENT.md`](DEPLOYMENT.md), Abschnitt 9.
