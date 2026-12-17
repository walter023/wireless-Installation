import type { BuildRecord } from '../db.js';
import { formatBytes } from '../http.js';
import {
  ANDROID_SVG,
  APPLE_SVG,
  escapeHtml,
  formatDateEs,
  LOCK_SVG,
  renderLayout,
} from './layout.js';

export interface StatusPageOptions {
  appTitle: string;
  heading: string;
  message: string;
  code: number;
}

export function renderStatusPage(opts: StatusPageOptions): string {
  const body = `
  <main class="shell shell--narrow">
    <section class="card status-card">
      <span class="status-code mono">${opts.code}</span>
      <h1 class="section-title">${escapeHtml(opts.heading)}</h1>
      <p class="muted">${escapeHtml(opts.message)}</p>
    </section>
  </main>`;

  return renderLayout({
    title: opts.heading,
    appTitle: opts.appTitle,
    body,
    noIndex: true,
  });
}

export interface PasswordGateOptions {
  appTitle: string;
  build: BuildRecord;
  errorMessage?: string;
}

export function renderPasswordGatePage(opts: PasswordGateOptions): string {
  const platformLabel = opts.build.platform === 'ios' ? 'iOS / iPadOS' : 'Android';
  const platformIcon = opts.build.platform === 'ios' ? APPLE_SVG : ANDROID_SVG;

  const body = `
  <main class="shell shell--narrow">
    <section class="card auth-card">
      <div class="badge-row">
        <span class="pill pill--${opts.build.platform}">${platformIcon}<span>${platformLabel}</span></span>
        <span class="pill pill--neutral">${LOCK_SVG}<span>Protegida</span></span>
      </div>

      <h1 class="section-title">Enlace protegido con contraseña</h1>
      <p class="muted">Introduce la contraseña para ver los detalles e instalar esta aplicación.</p>

      <form method="POST" action="/b/${encodeURIComponent(opts.build.id)}" class="stack" autocomplete="off">
        <label class="field">
          <span class="field__label">Contraseña</span>
          <input name="password" type="password" required autofocus placeholder="Contraseña del enlace" class="input">
        </label>
        ${opts.errorMessage ? `<p class="alert alert--error">${escapeHtml(opts.errorMessage)}</p>` : ''}
        <button type="submit" class="btn btn--primary btn--full">Desbloquear compilación</button>
      </form>
    </section>
  </main>`;

  return renderLayout({
    title: 'Compilación protegida',
    appTitle: opts.appTitle,
    body,
    noIndex: true,
  });
}

export interface InstallPageOptions {
  appTitle: string;
  build: BuildRecord;
  shareUrl: string;
  downloadUrl: string;
  itmsServicesUrl: string | null;
  qrSvg: string;
  isHttps: boolean;
}

export function renderInstallPage(opts: InstallPageOptions): string {
  const { build } = opts;
  const isIos = build.platform === 'ios';
  const platformIcon = isIos ? APPLE_SVG : ANDROID_SVG;
  const platformLabel = isIos ? (build.deviceFamily || 'iOS / iPadOS') : 'Android';

  const versionText =
    build.buildNumber && build.buildNumber !== build.version
      ? `v${build.version} (${build.buildNumber})`
      : `v${build.version}`;

  const warnings: string[] = [];
  if (isIos && !opts.isHttps) {
    warnings.push(
      'Esta página se está sirviendo por HTTP. iOS requiere HTTPS válido (como tu servidor detrás de Caddy) para instalar apps OTA.',
    );
  }
  if (isIos && build.provisioningType === 'App Store') {
    warnings.push(
      'Este archivo .ipa está firmado para App Store. iOS solo permite instalación OTA directa para compilaciones Ad-Hoc, Development o Enterprise.',
    );
  }
  if (isIos && build.provisioningExpiresAt && new Date(build.provisioningExpiresAt) <= new Date()) {
    warnings.push('El perfil de aprovisionamiento (mobileprovision) de este .ipa está expirado.');
  }

  const warningsHtml = warnings
    .map((w) => `<div class="alert alert--warn">${escapeHtml(w)}</div>`)
    .join('');

  const metaItems: Array<{ label: string; value: string; mono?: boolean; title?: string }> = [
    { label: 'Identificador', value: build.bundleId, mono: true },
    { label: 'Versión', value: versionText, mono: true },
    { label: 'Tamaño', value: formatBytes(build.fileSize) },
    {
      label: 'Descargas',
      value: build.maxDownloads ? `${build.downloadCount} / ${build.maxDownloads}` : String(build.downloadCount),
    },
  ];

  if (isIos) {
    if (build.minOsVersion) {
      metaItems.push({ label: 'iOS mínimo', value: `iOS ${build.minOsVersion}+` });
    }
    if (build.provisioningType) {
      const devicesSuffix =
        build.provisioningDevicesCount !== null ? ` (${build.provisioningDevicesCount} UDIDs)` : '';
      metaItems.push({
        label: 'Aprovisionamiento',
        value: `${build.provisioningType}${devicesSuffix}`,
      });
    }
    if (build.provisioningTeam) {
      metaItems.push({ label: 'Equipo Apple', value: build.provisioningTeam });
    }
    if (build.provisioningExpiresAt) {
      metaItems.push({ label: 'Perfil vence', value: formatDateEs(build.provisioningExpiresAt) });
    }
  } else {
    if (build.minOsVersion) {
      metaItems.push({ label: 'Min SDK', value: `API ${build.minOsVersion}` });
    }
    if (build.targetSdk) {
      metaItems.push({ label: 'Target SDK', value: `API ${build.targetSdk}` });
    }
  }

  metaItems.push({ label: 'Subida', value: formatDateEs(build.createdAt) });
  if (build.expiresAt) {
    metaItems.push({ label: 'Expira', value: formatDateEs(build.expiresAt) });
  }
  metaItems.push({
    label: 'SHA-256',
    value: `${build.sha256.slice(0, 12)}…`,
    mono: true,
    title: build.sha256,
  });

  const metaGridHtml = metaItems
    .map(
      (item) => `
      <div class="meta-item">
        <dt>${escapeHtml(item.label)}</dt>
        <dd class="${item.mono ? 'mono' : ''}"${item.title ? ` title="${escapeHtml(item.title)}"` : ''}>${escapeHtml(item.value)}</dd>
      </div>`,
    )
    .join('');

  const ctaHtml = isIos
    ? `
      <a
        id="primary-install-btn"
        href="${escapeHtml(opts.itmsServicesUrl ?? opts.downloadUrl)}"
        class="btn btn--primary btn--lg btn--full"
      >
        ${APPLE_SVG}
        <span>Instalar en iPhone / iPad</span>
      </a>
      <p id="install-hint" class="install-hint muted">
        Al pulsar <strong>Instalar</strong>, confirma el aviso del sistema y revisa tu pantalla de inicio.
      </p>
      <div id="ios-safari-banner" class="alert alert--warn" hidden>
        Para instalar en iOS debes abrir este enlace directamente en <strong>Safari</strong> (los navegadores integrados bloquean <code>itms-services://</code>).
      </div>
      <div class="secondary-links">
        <a href="${escapeHtml(opts.downloadUrl)}" class="text-link">Descargar archivo .ipa</a>
      </div>`
    : `
      <a
        id="primary-install-btn"
        href="${escapeHtml(opts.downloadUrl)}"
        class="btn btn--primary btn--lg btn--full"
      >
        ${ANDROID_SVG}
        <span>Descargar e instalar APK</span>
      </a>
      <p id="install-hint" class="install-hint muted">
        Abre el archivo <code>.apk</code> al finalizar la descarga. Si Android lo solicita, habilita la instalación de orígenes desconocidos.
      </p>`;

  const notesHtml = build.notes
    ? `
      <div class="notes-box">
        <h2 class="notes-box__title">Notas de la versión</h2>
        <p class="notes-box__body">${escapeHtml(build.notes).replaceAll('\n', '<br>')}</p>
      </div>`
    : '';

  const body = `
  <main class="shell shell--install" data-platform="${build.platform}">
    <article class="card install-card">
      <div class="install-header">
        <div class="app-icon app-icon--${build.platform}" aria-hidden="true">
          ${platformIcon}
        </div>
        <div class="install-header__text">
          <div class="badge-row">
            <span class="pill pill--${build.platform}">${escapeHtml(platformLabel)}</span>
            ${build.project ? `<span class="pill pill--neutral">${escapeHtml(build.project)}</span>` : ''}
            ${build.passwordHash ? `<span class="pill pill--neutral">${LOCK_SVG}<span>Privado</span></span>` : ''}
          </div>
          <h1 class="install-title">${escapeHtml(build.appName)}</h1>
          <p class="muted mono">${escapeHtml(versionText)} · ${escapeHtml(formatBytes(build.fileSize))}</p>
        </div>
      </div>

      ${warningsHtml}

      <div class="cta-box">
        ${ctaHtml}
      </div>

      ${notesHtml}

      <dl class="meta-grid">
        ${metaGridHtml}
      </dl>

      <div class="qr-section">
        <div class="qr-box">${opts.qrSvg}</div>
        <div class="qr-section__text">
          <p class="qr-section__title">Instalar desde otro dispositivo</p>
          <p class="muted small">Escanea este QR con la cámara de tu ${isIos ? 'iPhone o iPad' : 'dispositivo Android'}.</p>
          <button id="copy-share-btn" type="button" class="btn btn--secondary btn--sm" data-url="${escapeHtml(opts.shareUrl)}">
            Copiar enlace
          </button>
        </div>
      </div>
    </article>

    <footer class="install-footer muted small">
      Distribuido con ${escapeHtml(opts.appTitle)}
    </footer>
  </main>`;

  const installScript = `<script>
  (function () {
    var ua = navigator.userAgent || '';
    var isIosDevice = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var isInAppOrNonSafari = isIosDevice && (/CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram|WhatsApp|Line|MicroMessenger|Telegram/i.test(ua) || !/Safari/i.test(ua));
    var banner = document.getElementById('ios-safari-banner');
    if (banner && isInAppOrNonSafari) {
      banner.hidden = false;
    }

    var copyBtn = document.getElementById('copy-share-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var url = copyBtn.getAttribute('data-url') || window.location.href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            var prev = copyBtn.textContent;
            copyBtn.textContent = '¡Enlace copiado!';
            setTimeout(function () { copyBtn.textContent = prev; }, 1800);
          });
        }
      });
    }
  })();
  </script>`;

  return renderLayout({
    title: `${build.appName} ${versionText}`,
    appTitle: opts.appTitle,
    body,
    scripts: installScript,
    noIndex: true,
    bodyClass: 'page-install',
  });
}
