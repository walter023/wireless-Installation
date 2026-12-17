(() => {
  'use strict';

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let val = bytes / 1024;
    let idx = 0;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx++;
    }
    return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(d);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      if (btn) {
        const prev = btn.textContent;
        btn.textContent = '¡Copiado!';
        setTimeout(() => {
          btn.textContent = prev;
        }, 1600);
      }
    } catch {
      window.prompt('Copia el enlace:', text);
    }
  }

  // --- Login page ---
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    const tokenInput = document.getElementById('admin-token-input');
    const loginErr = document.getElementById('login-error');
    const loginBtn = document.getElementById('login-submit');

    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      loginErr.hidden = true;
      loginBtn.disabled = true;

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: tokenInput.value }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          loginErr.textContent = data.error || 'Token inválido.';
          loginErr.hidden = false;
          loginBtn.disabled = false;
          tokenInput.focus();
          tokenInput.select();
          return;
        }

        window.location.reload();
      } catch {
        loginErr.textContent = 'Error de red al conectar con el servidor.';
        loginErr.hidden = false;
        loginBtn.disabled = false;
      }
    });
    return;
  }

  // --- Dashboard page ---
  const shell = document.querySelector('main.shell');
  const maxBytes = Number(shell?.getAttribute('data-max-bytes') || 0);

  const logoutBtn = document.getElementById('logout-btn');
  const toggleApiBtn = document.getElementById('toggle-api-btn');
  const apiPanel = document.getElementById('api-panel');
  const copyCurlBtn = document.getElementById('copy-curl-btn');
  const curlSnippet = document.getElementById('curl-snippet');
  const statsPill = document.getElementById('stats-pill');

  logoutBtn?.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.reload();
  });

  toggleApiBtn?.addEventListener('click', () => {
    apiPanel.hidden = !apiPanel.hidden;
  });

  copyCurlBtn?.addEventListener('click', () => {
    copyText(curlSnippet.textContent || '', copyCurlBtn);
  });

  // Upload controls
  const uploadForm = document.getElementById('upload-form');
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  const dropzoneTitle = document.getElementById('dropzone-title');
  const dropzoneSub = document.getElementById('dropzone-sub');
  const uploadSubmit = document.getElementById('upload-submit');
  const uploadReset = document.getElementById('upload-reset');
  const uploadError = document.getElementById('upload-error');
  const uploadProgress = document.getElementById('upload-progress');
  const progressLabel = document.getElementById('progress-label');
  const progressPct = document.getElementById('progress-pct');
  const progressBar = document.getElementById('progress-bar');

  const resultCard = document.getElementById('upload-result');
  const resultBadges = document.getElementById('result-badges');
  const resultTitle = document.getElementById('result-title');
  const resultMeta = document.getElementById('result-meta');
  const resultUrl = document.getElementById('result-url');
  const resultCopyBtn = document.getElementById('result-copy-btn');
  const resultOpenLink = document.getElementById('result-open-link');
  const resultQrImg = document.getElementById('result-qr-img');

  let selectedFile = null;

  function showUploadError(msg) {
    uploadError.textContent = msg;
    uploadError.hidden = false;
  }

  function clearUploadError() {
    uploadError.hidden = true;
    uploadError.textContent = '';
  }

  function setSelectedFile(file) {
    clearUploadError();
    if (!file) {
      selectedFile = null;
      dropzone.classList.remove('has-file');
      dropzoneTitle.innerHTML = 'Arrastra tu archivo <code>.ipa</code> o <code>.apk</code> aquí';
      dropzoneSub.textContent = 'o haz clic para seleccionarlo desde tu equipo';
      uploadSubmit.disabled = true;
      uploadReset.hidden = true;
      fileInput.value = '';
      return;
    }

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.ipa') && !lower.endsWith('.apk')) {
      showUploadError('Formato no soportado. Solo se permiten archivos .ipa (iOS) o .apk (Android).');
      return;
    }

    if (maxBytes > 0 && file.size > maxBytes) {
      showUploadError(`El archivo (${formatBytes(file.size)}) supera el límite de ${formatBytes(maxBytes)}.`);
      return;
    }

    selectedFile = file;
    dropzone.classList.add('has-file');
    dropzoneTitle.textContent = file.name;
    dropzoneSub.textContent = `${formatBytes(file.size)} · Listo para subir`;
    uploadSubmit.disabled = false;
    uploadReset.hidden = false;
  }

  dropzone?.addEventListener('click', () => fileInput.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput?.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) {
      setSelectedFile(fileInput.files[0]);
    }
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dropzone?.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    dropzone?.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
    });
  });

  dropzone?.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) setSelectedFile(file);
  });

  uploadReset?.addEventListener('click', () => {
    setSelectedFile(null);
    uploadForm.reset();
    resultCard.hidden = true;
  });

  resultCopyBtn?.addEventListener('click', () => {
    copyText(resultUrl.value, resultCopyBtn);
  });

  function renderUploadSuccess(build) {
    const badges = [
      `<span class="pill pill--${build.platform}">${build.platform === 'ios' ? 'iOS' : 'Android'}</span>`,
    ];
    if (build.project) {
      badges.push(`<span class="pill pill--neutral">${escapeHtml(build.project)}</span>`);
    }
    if (build.provisioning?.type) {
      badges.push(`<span class="pill pill--neutral">${escapeHtml(build.provisioning.type)}</span>`);
    }
    if (build.passwordProtected) {
      badges.push('<span class="pill pill--warn">Con contraseña</span>');
    }

    const version =
      build.buildNumber && build.buildNumber !== build.version
        ? `v${build.version} (${build.buildNumber})`
        : `v${build.version}`;

    resultBadges.innerHTML = badges.join('');
    resultTitle.textContent = `${build.appName} ${version}`;
    resultMeta.textContent = `${build.bundleId} · ${formatBytes(build.fileSize)}`;
    resultUrl.value = build.urls.share;
    resultOpenLink.href = build.urls.share;
    resultQrImg.src = build.urls.qr;
    resultCard.hidden = false;
  }

  uploadForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!selectedFile) return;

    clearUploadError();
    resultCard.hidden = true;
    uploadProgress.hidden = false;
    progressBar.style.width = '0%';
    progressPct.textContent = '0%';
    progressLabel.textContent = 'Subiendo archivo…';
    uploadSubmit.disabled = true;

    const formData = new FormData();
    formData.append('project', document.getElementById('project-input').value.trim());
    formData.append('expiresInDays', document.getElementById('expiry-input').value);
    formData.append('password', document.getElementById('password-input').value);
    formData.append('maxDownloads', document.getElementById('max-downloads-input').value.trim());
    formData.append('notes', document.getElementById('notes-input').value.trim());
    formData.append('file', selectedFile, selectedFile.name);

    const startedAt = Date.now();
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/builds');

    xhr.upload.addEventListener('progress', (evt) => {
      if (!evt.lengthComputable) return;
      const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
      const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
      const speed = evt.loaded / elapsedSec;
      progressBar.style.width = `${pct}%`;
      progressPct.textContent = `${pct}%`;
      if (pct >= 100) {
        progressLabel.textContent = 'Analizando manifiesto del paquete…';
      } else {
        progressLabel.textContent = `Subiendo ${formatBytes(evt.loaded)} / ${formatBytes(evt.total)} (${formatBytes(speed)}/s)`;
      }
    });

    xhr.addEventListener('load', () => {
      uploadProgress.hidden = true;
      let payload = {};
      try {
        payload = JSON.parse(xhr.responseText || '{}');
      } catch {
        // ignore JSON parse failure
      }

      if (xhr.status === 401) {
        window.location.reload();
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300 || !payload.build) {
        showUploadError(payload.error || `Error al subir (${xhr.status}).`);
        uploadSubmit.disabled = false;
        return;
      }

      renderUploadSuccess(payload.build);
      setSelectedFile(null);
      document.getElementById('password-input').value = '';
      document.getElementById('notes-input').value = '';
      void loadBuilds();
      void refreshStats();
    });

    xhr.addEventListener('error', () => {
      uploadProgress.hidden = true;
      showUploadError('La subida falló por un error de conexión.');
      uploadSubmit.disabled = false;
    });

    xhr.send(formData);
  });

  // --- Builds List & Filters ---
  const buildsListEl = document.getElementById('builds-list');
  const platformBtns = document.querySelectorAll('.segmented__btn');
  const filterProject = document.getElementById('filter-project');
  const filterSearch = document.getElementById('filter-search');
  const projectsDatalist = document.getElementById('projects-datalist');

  const state = {
    platform: '',
    project: '',
    q: '',
  };

  async function refreshStats() {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) return;
      const data = await res.json();
      if (statsPill) {
        statsPill.textContent = `${data.buildsCount} ${data.buildsCount === 1 ? 'build' : 'builds'} · ${formatBytes(data.diskUsageBytes)}`;
      }
    } catch {
      // ignore
    }
  }

  function syncProjectsDropdown(projects) {
    const current = filterProject.value;
    filterProject.innerHTML =
      '<option value="">Todos los proyectos</option>' +
      projects
        .map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`)
        .join('');
    if (projects.includes(current)) {
      filterProject.value = current;
    }

    if (projectsDatalist) {
      projectsDatalist.innerHTML = projects
        .map((p) => `<option value="${escapeHtml(p)}"></option>`)
        .join('');
    }
  }

  function renderBuilds(builds) {
    if (!builds.length) {
      buildsListEl.innerHTML =
        '<p class="empty-state">No hay compilaciones todavía. Sube tu primer archivo <code>.ipa</code> o <code>.apk</code> arriba.</p>';
      return;
    }

    buildsListEl.innerHTML = builds
      .map((b) => {
        const version =
          b.buildNumber && b.buildNumber !== b.version
            ? `v${b.version} (${b.buildNumber})`
            : `v${b.version}`;
        const downloads = b.maxDownloads ? `${b.downloadCount}/${b.maxDownloads}` : `${b.downloadCount}`;
        const badges = [
          `<span class="pill pill--${b.platform}">${b.platform === 'ios' ? 'iOS' : 'Android'}</span>`,
        ];
        if (b.project) {
          badges.push(`<span class="pill pill--neutral">${escapeHtml(b.project)}</span>`);
        }
        if (b.passwordProtected) {
          badges.push('<span class="pill pill--neutral">Privado</span>');
        }
        if (b.expired) {
          badges.push('<span class="pill pill--warn">Expirado</span>');
        } else if (b.downloadLimitReached) {
          badges.push('<span class="pill pill--warn">Límite alcanzado</span>');
        }

        const subParts = [
          `<span class="mono">${escapeHtml(version)}</span>`,
          `<span class="mono">${escapeHtml(b.bundleId)}</span>`,
          `<span>${escapeHtml(formatBytes(b.fileSize))}</span>`,
          `<span>${downloads} desc.</span>`,
          `<span>${escapeHtml(formatDate(b.createdAt))}</span>`,
        ];
        if (b.provisioning?.type) {
          subParts.push(`<span>${escapeHtml(b.provisioning.type)}</span>`);
        }

        return `
          <div class="build-row" data-id="${escapeHtml(b.id)}">
            <div class="build-row__main">
              <div class="build-row__top">
                ${badges.join('')}
                <a class="build-row__name" href="${escapeHtml(b.urls.share)}" target="_blank" rel="noopener">
                  ${escapeHtml(b.appName)}
                </a>
              </div>
              <div class="build-row__sub">${subParts.join(' · ')}</div>
              ${b.notes ? `<p class="build-row__notes">${escapeHtml(b.notes)}</p>` : ''}
            </div>
            <div class="build-row__actions">
              <button type="button" class="btn btn--secondary btn--sm" data-action="copy" data-url="${escapeHtml(b.urls.share)}">Copiar</button>
              <a class="btn btn--secondary btn--sm" href="${escapeHtml(b.urls.share)}" target="_blank" rel="noopener">Abrir</a>
              <button type="button" class="btn btn--danger btn--sm" data-action="delete" data-id="${escapeHtml(b.id)}" data-name="${escapeHtml(b.appName)}">Eliminar</button>
            </div>
          </div>`;
      })
      .join('');
  }

  async function loadBuilds() {
    const params = new URLSearchParams();
    if (state.platform) params.set('platform', state.platform);
    if (state.project) params.set('project', state.project);
    if (state.q) params.set('q', state.q);

    try {
      const res = await fetch(`/api/builds?${params.toString()}`);
      if (res.status === 401) {
        window.location.reload();
        return;
      }
      if (!res.ok) throw new Error('load failed');
      const data = await res.json();
      syncProjectsDropdown(data.projects || []);
      renderBuilds(data.builds || []);
    } catch {
      buildsListEl.innerHTML = '<p class="empty-state">Error cargando compilaciones.</p>';
    }
  }

  platformBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      platformBtns.forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.platform = btn.getAttribute('data-platform') || '';
      void loadBuilds();
    });
  });

  filterProject?.addEventListener('change', () => {
    state.project = filterProject.value;
    void loadBuilds();
  });

  let searchTimer = null;
  filterSearch?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = filterSearch.value.trim();
      void loadBuilds();
    }, 200);
  });

  buildsListEl?.addEventListener('click', async (e) => {
    const target = e.target.closest('button[data-action]');
    if (!target) return;

    const action = target.getAttribute('data-action');
    if (action === 'copy') {
      const url = target.getAttribute('data-url');
      if (url) void copyText(url, target);
      return;
    }

    if (action === 'delete') {
      const id = target.getAttribute('data-id');
      const name = target.getAttribute('data-name') || id;
      if (!id) return;
      if (!window.confirm(`¿Eliminar "${name}" y borrar el archivo del servidor?`)) return;

      target.disabled = true;
      const res = await fetch(`/api/builds/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        void loadBuilds();
        void refreshStats();
      } else {
        target.disabled = false;
        window.alert('No se pudo eliminar la compilación.');
      }
    }
  });

  void loadBuilds();
})();
