import { formatBytes } from '../http.js';
import { escapeHtml, LOCK_SVG, renderLayout, UPLOAD_SVG } from './layout.js';

export interface LoginPageOptions {
  appTitle: string;
}

export function renderLoginPage(opts: LoginPageOptions): string {
  const body = `
  <main class="shell shell--narrow">
    <section class="card auth-card">
      <div class="brand-row">
        <span class="brand-mark" aria-hidden="true">▲</span>
        <div>
          <h1 class="brand-title">${escapeHtml(opts.appTitle)}</h1>
          <p class="muted">Distribución OTA para iOS y Android</p>
        </div>
      </div>

      <form id="login-form" class="stack" autocomplete="off">
        <label class="field">
          <span class="field__label">Token de administrador</span>
          <input
            id="admin-token-input"
            name="token"
            type="password"
            required
            autofocus
            placeholder="Introduce tu ADMIN_TOKEN"
            class="input"
          >
        </label>
        <p id="login-error" class="alert alert--error" hidden></p>
        <button id="login-submit" type="submit" class="btn btn--primary btn--full">
          ${LOCK_SVG}
          <span>Entrar</span>
        </button>
      </form>
    </section>
  </main>`;

  return renderLayout({
    title: 'Acceso',
    appTitle: opts.appTitle,
    body,
    scripts: '<script src="/public/app.js" defer></script>',
  });
}

export interface DashboardPageOptions {
  appTitle: string;
  baseUrl: string;
  maxFileSizeBytes: number;
  defaultExpiryDays: number;
  buildsCount: number;
  diskUsageBytes: number;
  projects: string[];
}

export function renderDashboardPage(opts: DashboardPageOptions): string {
  const maxMb = Math.round(opts.maxFileSizeBytes / (1024 * 1024));
  const expiryOptions = [
    { value: 7, label: '7 días' },
    { value: 30, label: '30 días' },
    { value: 90, label: '90 días' },
    { value: 0, label: 'Sin expiración' },
  ];

  if (!expiryOptions.some((o) => o.value === opts.defaultExpiryDays)) {
    expiryOptions.unshift({
      value: opts.defaultExpiryDays,
      label: `${opts.defaultExpiryDays} días`,
    });
  }

  const expiryOptionsHtml = expiryOptions
    .map(
      (opt) =>
        `<option value="${opt.value}"${opt.value === opts.defaultExpiryDays ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`,
    )
    .join('');

  const projectDatalistHtml = opts.projects
    .map((p) => `<option value="${escapeHtml(p)}"></option>`)
    .join('');

  const curlSnippet = `curl -X POST "${opts.baseUrl}/api/builds" \\
  -H "Authorization: Bearer TU_ADMIN_TOKEN" \\
  -F "file=@./MiApp.ipa" \\
  -F "project=mi-proyecto" \\
  -F "notes=Build de QA"`;

  const body = `
  <header class="topbar">
    <div class="topbar__inner">
      <a href="/" class="brand-inline">
        <span class="brand-mark" aria-hidden="true">▲</span>
        <span class="brand-name">${escapeHtml(opts.appTitle)}</span>
      </a>
      <div class="topbar__actions">
        <span id="stats-pill" class="pill pill--neutral">
          ${opts.buildsCount} ${opts.buildsCount === 1 ? 'build' : 'builds'} · ${escapeHtml(formatBytes(opts.diskUsageBytes))}
        </span>
        <button id="toggle-api-btn" type="button" class="btn btn--ghost btn--sm">API / CI</button>
        <button id="logout-btn" type="button" class="btn btn--ghost btn--sm">Salir</button>
      </div>
    </div>
  </header>

  <main class="shell" data-max-bytes="${opts.maxFileSizeBytes}">
    <section id="api-panel" class="card api-panel" hidden>
      <div class="card__head">
        <div>
          <h2 class="section-title">Subida por API / CI-CD</h2>
          <p class="muted">Usa tu <code>ADMIN_TOKEN</code> desde GitHub Actions, Fastlane o tu terminal.</p>
        </div>
        <button id="copy-curl-btn" type="button" class="btn btn--secondary btn--sm">Copiar curl</button>
      </div>
      <pre id="curl-snippet" class="code-block">${escapeHtml(curlSnippet)}</pre>
    </section>

    <section class="card upload-card">
      <div class="card__head">
        <div>
          <h1 class="section-title">Subir compilación</h1>
          <p class="muted">Arrastra un <code>.ipa</code> (iPhone / iPad) o <code>.apk</code> (Android) hasta ${maxMb} MB.</p>
        </div>
      </div>

      <form id="upload-form" class="stack">
        <div id="dropzone" class="dropzone" tabindex="0" role="button" aria-label="Seleccionar o arrastrar archivo .ipa o .apk">
          <input id="file-input" name="file" type="file" accept=".ipa,.apk,application/octet-stream,application/vnd.android.package-archive" hidden>
          <div class="dropzone__icon">${UPLOAD_SVG}</div>
          <p id="dropzone-title" class="dropzone__title">Arrastra tu archivo <code>.ipa</code> o <code>.apk</code> aquí</p>
          <p id="dropzone-sub" class="muted">o haz clic para seleccionarlo desde tu equipo</p>
        </div>

        <div class="form-grid">
          <label class="field">
            <span class="field__label">Proyecto (opcional)</span>
            <input id="project-input" name="project" type="text" list="projects-datalist" maxlength="80" placeholder="ej. mi-app-ios" class="input">
            <datalist id="projects-datalist">${projectDatalistHtml}</datalist>
          </label>

          <label class="field">
            <span class="field__label">Expiración del enlace</span>
            <select id="expiry-input" name="expiresInDays" class="input">
              ${expiryOptionsHtml}
            </select>
          </label>

          <label class="field">
            <span class="field__label">Contraseña (opcional)</span>
            <input id="password-input" name="password" type="password" autocomplete="new-password" placeholder="Sin contraseña" class="input">
          </label>

          <label class="field">
            <span class="field__label">Límite de descargas (opcional)</span>
            <input id="max-downloads-input" name="maxDownloads" type="number" min="1" step="1" placeholder="Ilimitadas" class="input">
          </label>
        </div>

        <label class="field">
          <span class="field__label">Notas de la versión (opcional)</span>
          <textarea id="notes-input" name="notes" rows="2" maxlength="4000" placeholder="Cambios incluidos en esta compilación para testers…" class="input input--textarea"></textarea>
        </label>

        <div id="upload-progress" class="progress-wrap" hidden>
          <div class="progress-meta">
            <span id="progress-label">Subiendo…</span>
            <span id="progress-pct" class="mono">0%</span>
          </div>
          <div class="progress-track">
            <div id="progress-bar" class="progress-bar" style="width: 0%"></div>
          </div>
        </div>

        <p id="upload-error" class="alert alert--error" hidden></p>

        <div class="form-actions">
          <button id="upload-submit" type="submit" class="btn btn--primary" disabled>
            Subir y generar enlace
          </button>
          <button id="upload-reset" type="button" class="btn btn--ghost" hidden>Limpiar</button>
        </div>
      </form>

      <div id="upload-result" class="result-card" hidden>
        <div class="result-card__info">
          <div class="result-card__badges" id="result-badges"></div>
          <h3 id="result-title" class="result-card__title"></h3>
          <p id="result-meta" class="muted mono"></p>
          <div class="share-row">
            <input id="result-url" type="text" readonly class="input mono">
            <button id="result-copy-btn" type="button" class="btn btn--primary btn--sm">Copiar</button>
            <a id="result-open-link" href="#" target="_blank" rel="noopener" class="btn btn--secondary btn--sm">Abrir</a>
          </div>
        </div>
        <div class="result-card__qr">
          <img id="result-qr-img" src="" alt="Código QR de instalación" width="144" height="144">
          <span class="muted small">Escanea en tu móvil</span>
        </div>
      </div>
    </section>

    <section class="card builds-card">
      <div class="builds-toolbar">
        <div class="segmented" role="tablist" aria-label="Filtrar por plataforma">
          <button type="button" class="segmented__btn is-active" data-platform="">Todos</button>
          <button type="button" class="segmented__btn" data-platform="ios">iOS</button>
          <button type="button" class="segmented__btn" data-platform="android">Android</button>
        </div>

        <div class="toolbar-filters">
          <select id="filter-project" class="input input--sm" aria-label="Filtrar por proyecto">
            <option value="">Todos los proyectos</option>
          </select>
          <input id="filter-search" type="search" placeholder="Buscar app, bundle, versión…" class="input input--sm">
        </div>
      </div>

      <div id="builds-list" class="builds-list">
        <p class="empty-state">Cargando compilaciones…</p>
      </div>
    </section>
  </main>`;

  return renderLayout({
    title: 'Panel',
    appTitle: opts.appTitle,
    body,
    scripts: '<script src="/public/app.js" defer></script>',
  });
}
