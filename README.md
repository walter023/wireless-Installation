# AppShare — Distribuidor OTA minimalista (iOS & Android)

Servidor minimalista estilo Diawi hecho en **TypeScript + Node.js 24** para subir y compartir compilaciones **iOS / iPadOS (`.ipa`)** y **Android (`.apk`)** directamente desde tu propio VPS detrás de **Caddy**.

## Características

- **Instalación OTA real en iPhone / iPad:** parsea `Info.plist` (binario `bplist00` o XML) y `embedded.mobileprovision` desde disco sin cargar el `.ipa` en RAM, genera dinámicamente `manifest.plist` y enlace `itms-services://`, y soporta peticiones `HEAD` y `Range` (`206 Partial Content`) que utiliza iOS (`itunesstored`).
- **Distribución directa de Android:** parsea `AndroidManifest.xml` (binario AXML) y `resources.arsc` para extraer nombre, package, versión, build, `minSdkVersion` y `targetSdkVersion`.
- **Almacenamiento minimalista en NVMe:** SQLite nativo de Node (`node:sqlite`, cero compilaciones nativas) + binarios en disco local + limpieza automática de builds expirados y archivos temporales huérfanos.
- **Seguridad práctica:**
  - Subida y gestión protegidas por `ADMIN_TOKEN` (cookie `HttpOnly` en la web o header `Authorization: Bearer <token>` para CI/CD).
  - Enlaces públicos de 12 caracteres no indexados (`noindex, nofollow`).
  - Contraseña opcional por build (hash `scrypt` + tokens HMAC temporales para que iOS `itunesstored` pueda instalar builds con contraseña sin cookies de Safari).
  - Expiración configurable y límite opcional de descargas.
- **UI todo en uno:** drag & drop con barra de progreso y velocidad de subida, código QR SVG instantáneo, filtros por plataforma/proyecto/búsqueda y página de instalación mobile-first.

---

## Desarrollo local

Requisitos: **Node.js >= 22.13** (recomendado **Node 24 LTS**).

```bash
cp .env.example .env
# Edita .env y define ADMIN_TOKEN (y PUBLIC_URL si aplica)
npm install
npm run dev
```

Abre http://localhost:3000 e inicia sesión con tu `ADMIN_TOKEN`.

### Comandos útiles

```bash
npm run typecheck   # Verifica tipos con TypeScript
npm test            # Ejecuta la suite de pruebas (parsers, seguridad, API y flujo OTA)
npm run build       # Compila a dist/
npm start           # Ejecuta dist/index.js
```

---

## Despliegue en tu VPS (Docker + Caddy global)

1. Copia el proyecto a tu VPS y crea tu `.env`:

```bash
cp .env.example .env
```

Genera un token seguro y actualiza `.env`:

```bash
openssl rand -hex 32
```

Ejemplo de `.env` en producción:

```env
PUBLIC_URL=https://apps.example.com
ADMIN_TOKEN=<tu-token-generado>
MAX_FILE_SIZE_MB=512
DEFAULT_EXPIRY_DAYS=30
APP_TITLE=AppShare
```

2. Levanta el contenedor:

```bash
docker compose up -d --build
```

3. Añade el bloque de [Caddyfile.example](Caddyfile.example) a tu Caddy global y recarga Caddy:

```bash
sudo systemctl reload caddy
```

*(Si tu Caddy corre dentro de Docker en una red compartida como `caddy`, descomenta `networks` en `docker-compose.yml` y apunta `reverse_proxy appshare:3000` en tu Caddyfile).*

4. Verifica el estado:

```bash
curl https://apps.example.com/api/health
```

---

## Subida desde CI/CD o terminal

```bash
curl -X POST "https://apps.example.com/api/builds" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -F "file=@./MiApp.ipa" \
  -F "project=mi-app" \
  -F "notes=Versión QA con fix de login" \
  -F "expiresInDays=14" \
  -F "password=opcional"
```

Respuesta (`201 Created`): devuelve los metadatos extraídos y las URLs (`urls.share`, `urls.qr`, `urls.manifest`, `urls.itmsServices`, `urls.download`).

---

## Notas importantes para iOS OTA

- **HTTPS obligatorio:** Apple exige HTTPS con certificado válido (Caddy lo resuelve automáticamente).
- **Tipo de firma:** el `.ipa` debe estar firmado como **Ad-Hoc** (con el UDID del iPhone/iPad incluido en el provisioning profile), **Development** o **Enterprise**. Los `.ipa` firmados para **App Store** no pueden instalarse por OTA.
- **Navegador en iOS:** el botón `Instalar en iPhone / iPad` debe abrirse en **Safari** (la página detecta y avisa si se abre desde WhatsApp/Instagram/Chrome en iOS).
