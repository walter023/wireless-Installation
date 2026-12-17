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
          <p class="muted">Wireless OTA distribution for iOS &amp; Android</p>
        </div>
      </div>

      <form id="login-form" class="stack" autocomplete="off">
        <label class="field">
          <span class="field__label">Admin token</span>
          <input
            id="admin-token-input"
            name="token"
            type="password"
            required
            autofocus
            placeholder="Enter your ADMIN_TOKEN"
            class="input"
          >
        </label>
        <p id="login-error" class="alert alert--error" hidden></p>
        <button id="login-submit" type="submit" class="btn btn--primary btn--full">
          ${LOCK_SVG}
          <span>Sign in</span>
        </button>
      </form>
    </section>
  </main>`;

  return renderLayout({
    title: 'Sign in',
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
    { value: 7, label: '7 days' },
    { value: 30, label: '30 days' },
    { value: 90, label: '90 days' },
    { value: 0, label: 'Never expire' },
  ];

  if (!expiryOptions.some((o) => o.value === opts.defaultExpiryDays)) {
    expiryOptions.unshift({
      value: opts.defaultExpiryDays,
      label: `${opts.defaultExpiryDays} days`,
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
  -H "Authorization: Bearer YOUR_ADMIN_TOKEN" \\
  -F "file=@./MyApp.ipa" \\
  -F "project=my-project" \\
  -F "notes=QA build"`;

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
        <button id="logout-btn" type="button" class="btn btn--ghost btn--sm">Sign out</button>
      </div>
    </div>
  </header>

  <main class="shell" data-max-bytes="${opts.maxFileSizeBytes}">
    <section id="api-panel" class="card api-panel" hidden>
      <div class="card__head">
        <div>
          <h2 class="section-title">API / CI-CD Upload</h2>
          <p class="muted">Use your <code>ADMIN_TOKEN</code> from GitHub Actions, Fastlane, or your terminal.</p>
        </div>
        <button id="copy-curl-btn" type="button" class="btn btn--secondary btn--sm">Copy curl</button>
      </div>
      <pre id="curl-snippet" class="code-block">${escapeHtml(curlSnippet)}</pre>
    </section>

    <section class="card upload-card">
      <div class="card__head">
        <div>
          <h1 class="section-title">Upload build</h1>
          <p class="muted">Drop an <code>.ipa</code> (iPhone / iPad) or <code>.apk</code> (Android) file up to ${maxMb} MB.</p>
        </div>
      </div>

      <form id="upload-form" class="stack">
        <div id="dropzone" class="dropzone" tabindex="0" role="button" aria-label="Select or drop an .ipa or .apk file">
          <input id="file-input" name="file" type="file" accept=".ipa,.apk,application/octet-stream,application/vnd.android.package-archive" hidden>
          <div class="dropzone__icon">${UPLOAD_SVG}</div>
          <p id="dropzone-title" class="dropzone__title">Drop your <code>.ipa</code> or <code>.apk</code> file here</p>
          <p id="dropzone-sub" class="muted">or click to browse from your computer</p>
        </div>

        <div class="form-grid">
          <label class="field">
            <span class="field__label">Project (optional)</span>
            <input id="project-input" name="project" type="text" list="projects-datalist" maxlength="80" placeholder="e.g. my-app-ios" class="input">
            <datalist id="projects-datalist">${projectDatalistHtml}</datalist>
          </label>

          <label class="field">
            <span class="field__label">Link expiration</span>
            <select id="expiry-input" name="expiresInDays" class="input">
              ${expiryOptionsHtml}
            </select>
          </label>

          <label class="field">
            <span class="field__label">Password (optional)</span>
            <input id="password-input" name="password" type="password" autocomplete="new-password" placeholder="No password" class="input">
          </label>

          <label class="field">
            <span class="field__label">Max downloads (optional)</span>
            <input id="max-downloads-input" name="maxDownloads" type="number" min="1" step="1" placeholder="Unlimited" class="input">
          </label>
        </div>

        <label class="field">
          <span class="field__label">Release notes (optional)</span>
          <textarea id="notes-input" name="notes" rows="2" maxlength="4000" placeholder="What's new in this build for testers…" class="input input--textarea"></textarea>
        </label>

        <div id="upload-progress" class="progress-wrap" hidden>
          <div class="progress-meta">
            <span id="progress-label">Uploading…</span>
            <span id="progress-pct" class="mono">0%</span>
          </div>
          <div class="progress-track">
            <div id="progress-bar" class="progress-bar" style="width: 0%"></div>
          </div>
        </div>

        <p id="upload-error" class="alert alert--error" hidden></p>

        <div class="form-actions">
          <button id="upload-submit" type="submit" class="btn btn--primary" disabled>
            Upload &amp; generate link
          </button>
          <button id="upload-reset" type="button" class="btn btn--ghost" hidden>Clear</button>
        </div>
      </form>

      <div id="upload-result" class="result-card" hidden>
        <div class="result-card__info">
          <div class="result-card__badges" id="result-badges"></div>
          <h3 id="result-title" class="result-card__title"></h3>
          <p id="result-meta" class="muted mono"></p>
          <div class="share-row">
            <input id="result-url" type="text" readonly class="input mono">
            <button id="result-copy-btn" type="button" class="btn btn--primary btn--sm">Copy</button>
            <a id="result-open-link" href="#" target="_blank" rel="noopener" class="btn btn--secondary btn--sm">Open</a>
          </div>
        </div>
        <div class="result-card__qr">
          <img id="result-qr-img" src="" alt="Installation QR code" width="144" height="144">
          <span class="muted small">Scan on your device</span>
        </div>
      </div>
    </section>

    <section class="card builds-card">
      <div class="builds-toolbar">
        <div class="segmented" role="tablist" aria-label="Filter by platform">
          <button type="button" class="segmented__btn is-active" data-platform="">All</button>
          <button type="button" class="segmented__btn" data-platform="ios">iOS</button>
          <button type="button" class="segmented__btn" data-platform="android">Android</button>
        </div>

        <div class="toolbar-filters">
          <select id="filter-project" class="input input--sm" aria-label="Filter by project">
            <option value="">All projects</option>
          </select>
          <input id="filter-search" type="search" placeholder="Search app, bundle, version…" class="input input--sm">
        </div>
      </div>

      <div id="builds-list" class="builds-list">
        <p class="empty-state">Loading builds…</p>
      </div>
    </section>
  </main>`;

  return renderLayout({
    title: 'Dashboard',
    appTitle: opts.appTitle,
    body,
    scripts: '<script src="/public/app.js" defer></script>',
  });
}
