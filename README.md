# AppShare — Minimalist Wireless OTA App Distributor (iOS & Android)

A lightweight, self-hosted Diawi-style server written in **TypeScript + Node.js 24** to upload and share **iOS / iPadOS (`.ipa`)** and **Android (`.apk`)** builds directly from your own Linux VPS behind **Caddy**.

## Features

- **Native iOS / iPadOS OTA installation:** streams `.ipa` files directly to disk, parses `Info.plist` (binary `bplist00` or XML) and `embedded.mobileprovision` without loading the binary into RAM, dynamically generates `manifest.plist` and `itms-services://` links, and supports `HEAD` + HTTP `Range` (`206 Partial Content`) required by iOS (`itunesstored`).
- **Direct Android distribution:** parses binary `AndroidManifest.xml` (AXML) and resolves `@string/app_name` references from `resources.arsc`, extracting app name, package name, `versionName`, `versionCode`, `minSdkVersion`, and `targetSdkVersion`.
- **Zero-bloat NVMe storage:** uses Node's built-in `node:sqlite` (WAL mode, zero native compilation) + local disk binaries + scheduled automatic cleanup of expired builds and orphan temp files.
- **Practical security:**
  - Uploads and management protected by `ADMIN_TOKEN` (`HttpOnly` cookie in the web UI or `Authorization: Bearer <token>` header for CI/CD).
  - Unindexed, unguessable 12-character share links (`X-Robots-Tag: noindex, nofollow`).
  - Optional per-build password protection (`scrypt` salted hash + short-lived build-scoped HMAC tokens so iOS `itunesstored` can install password-protected builds without Safari cookies).
  - Configurable expiration and optional max download limits.
- **All-in-one minimalist UI:** drag-and-drop uploader with live progress and transfer speed, instant SVG QR codes, platform/project/search filters, and a mobile-first install page.

---

## Local Development

Requirements: **Node.js >= 22.13** (**Node 24 LTS** recommended).

```bash
cp .env.example .env
# Edit .env and set a strong ADMIN_TOKEN (e.g. `openssl rand -hex 32`)
npm install
npm run dev
```

Open http://localhost:3000 and sign in with your `ADMIN_TOKEN`.

### Scripts

```bash
npm run typecheck   # Type-check with TypeScript
npm test            # Run test suite (parsers, security, API, and OTA flows)
npm run build       # Compile TypeScript to dist/
npm start           # Run compiled dist/index.js
```

---

## VPS Deployment (Docker + Global Caddy)

1. Clone the repository on your VPS and create `.env`:

```bash
cp .env.example .env
```

Generate a strong random token:

```bash
openssl rand -hex 32
```

Example production `.env`:

```env
PUBLIC_URL=https://apps.example.com
ADMIN_TOKEN=<your-generated-token>
MAX_FILE_SIZE_MB=512
DEFAULT_EXPIRY_DAYS=30
APP_TITLE=AppShare
```

2. Start the container:

```bash
docker compose up -d --build
```

3. Add the block from [Caddyfile.example](Caddyfile.example) to your global Caddyfile and reload Caddy:

```bash
sudo systemctl reload caddy
```

*(If Caddy runs inside Docker on a shared network such as `caddy`, uncomment the `networks` section in `docker-compose.yml` and point Caddy to `reverse_proxy appshare:3000`.)*

4. Verify health:

```bash
curl https://apps.example.com/api/health
```

---

## CI/CD & CLI Uploads

```bash
curl -X POST "https://apps.example.com/api/builds" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -F "file=@./MyApp.ipa" \
  -F "project=my-app" \
  -F "notes=QA build with login fix" \
  -F "expiresInDays=14" \
  -F "password=optional"
```

Returns `201 Created` with parsed metadata and shareable URLs (`urls.share`, `urls.qr`, `urls.manifest`, `urls.itmsServices`, `urls.download`).

---

## iOS OTA Requirements

- **Valid HTTPS is mandatory:** Apple requires a trusted TLS certificate on both the `manifest.plist` and `.ipa` URLs (handled automatically by Caddy).
- **Signing profile:** `.ipa` builds must be signed as **Ad-Hoc** (with target device UDIDs included), **Development**, or **Enterprise**. App Store-signed `.ipa` archives cannot be installed directly over the air.
- **Browser on iOS:** the **Install on iPhone / iPad** link must be opened in **Safari** (the install page automatically detects and warns users if opened in an in-app browser).
