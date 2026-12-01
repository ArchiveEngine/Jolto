const state = {
  step: 0,
  detect: null,
  repoPath: '',
  downloadsPath: '',
  tz: 'America/New_York',
  pinchflatPort: 8945,
  webdavPort: 6065,
  manifestInterval: 300,
  channelLimitGB: 3,
  homeSwipeDirection: 'left',
  nextSwipeDirection: 'up',
  skipRemoteAccess: false,
  generated: false,
};

const steps = ['welcome', 'prerequisites', 'remoteAccess', 'components', 'googleAccount', 'configuration', 'review', 'done'];

const stepContent = document.getElementById('stepContent');
const stepsEl = document.getElementById('steps');
const backBtn = document.getElementById('backBtn');
const nextBtn = document.getElementById('nextBtn');

function renderDots() {
  stepsEl.innerHTML = steps.map((_, i) => {
    const cls = i < state.step ? 'dot done' : i === state.step ? 'dot active' : 'dot';
    return `<div class="${cls}"></div>`;
  }).join('');
}

function setNav({ backVisible, nextEnabled, nextLabel }) {
  backBtn.style.visibility = backVisible ? 'visible' : 'hidden';
  nextBtn.disabled = !nextEnabled;
  nextBtn.textContent = nextLabel || 'Next';
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  return res.json();
}

async function render() {
  renderDots();
  const name = steps[state.step];
  const renderer = renderers[name];
  await renderer();
}

const renderers = {
  async welcome() {
    stepContent.innerHTML = `
      <h2>Welcome</h2>
      <p>This wizard sets up Shorts Vault: an auto-downloader for approved
      YouTube channels and a swipe-friendly Shorts feed you can watch from
      your phone.</p>
      <p class="muted">It only needs Docker on this machine. Everything else
      (remote access, which downloader/file-server to use) is optional and
      explained as we go.</p>
    `;
    setNav({ backVisible: false, nextEnabled: true, nextLabel: 'Get Started' });
  },

  async prerequisites() {
    stepContent.innerHTML = `<h2>Checking prerequisites</h2><p class="muted">Looking for Docker...</p>`;
    setNav({ backVisible: true, nextEnabled: false });
    const report = await api('/api/detect');
    state.detect = report;
    renderPrereqCard(report);
  },

  async remoteAccess() {
    const report = state.detect || await api('/api/detect');
    state.detect = report;
    const ts = report.tailscale;
    let card;
    if (ts.running) {
      card = `<div class="card"><span class="badge ok">Detected</span>
        <div>Tailscale is running.${report.tailscaleIPv4 ? ` Its address is <code>${report.tailscaleIPv4}</code>.` : ''}</div></div>`;
    } else if (ts.installed) {
      card = `<div class="card"><span class="badge warn">Not connected</span>
        <div>Tailscale is installed but not logged in/connected. Open the Tailscale app and sign in, then come back and click Recheck.</div></div>`;
    } else {
      card = `<div class="card"><span class="badge warn">Not found</span>
        <div>No remote-access tool detected. That's fine &mdash; pick one on your own time:
        <a href="https://tailscale.com/download" target="_blank">Tailscale</a>,
        <a href="https://www.zerotier.com/download/" target="_blank">ZeroTier</a>,
        <a href="https://netbird.io/" target="_blank">Netbird</a> (fully self-hostable),
        or any VPN/reverse-proxy setup you already trust.</div></div>`;
    }
    stepContent.innerHTML = `
      <h2>Remote access</h2>
      <p class="muted">This lets your phone reach the server when you're away from home. It has nothing to do with Docker and can be set up independently, any time.</p>
      ${card}
      <button id="recheckTs" class="secondary">Recheck</button>
      <div class="checkbox-row">
        <input type="checkbox" id="skipRa" ${state.skipRemoteAccess ? 'checked' : ''}>
        <label for="skipRa" style="margin:0;font-weight:normal;">I'll handle remote access myself &mdash; let me continue</label>
      </div>
    `;
    document.getElementById('recheckTs').onclick = async () => {
      state.detect = await api('/api/detect');
      renderers.remoteAccess();
    };
    document.getElementById('skipRa').onchange = (e) => {
      state.skipRemoteAccess = e.target.checked;
      updateRemoteNav();
    };
    updateRemoteNav();
  },

  async components() {
    stepContent.innerHTML = `
      <h2>Components</h2>
      <p class="muted">These are the defaults this wizard sets up. Both are swappable later &mdash; see the README for alternatives (TubeSync instead of Pinchflat, a different file server, etc.) if you want to change them by hand.</p>
      <div class="card"><span class="badge ok">Downloader</span><div>Pinchflat &mdash; watches your approved channels and saves new videos + Shorts.</div></div>
      <div class="card"><span class="badge ok">File server</span><div>WebDAV (hacdias/webdav) &mdash; serves the downloaded files to the Shorts player.</div></div>
    `;
    setNav({ backVisible: true, nextEnabled: true });
  },

  async googleAccount() {
    stepContent.innerHTML = `
      <h2>YouTube account (optional)</h2>
      <p class="muted">Connecting an account lets you import your existing
      subscriptions as a starting point instead of adding channels one at a
      time. This is entirely optional &mdash; skip it and keep adding
      channels manually in Pinchflat if you'd rather not link an account.
      You can turn this on or off any time later from the dashboard.</p>
      <div id="googleSection"></div>
    `;
    setNav({ backVisible: true, nextEnabled: true });
    await renderGoogleSection(document.getElementById('googleSection'));
  },

  async configuration() {
    if (!state.repoPath) {
      const repo = await api('/api/repo');
      if (repo.found) state.repoPath = repo.repoPath;
    }
    stepContent.innerHTML = `
      <h2>Configuration</h2>
      <label for="repoPath">Shorts Vault folder</label>
      <input type="text" id="repoPath" value="${escapeAttr(state.repoPath)}">
      <small class="hint">Where you cloned/downloaded this project. Auto-detected if the wizard is running from inside it.</small>

      <label for="downloadsPath">Video storage folder</label>
      <input type="text" id="downloadsPath" value="${escapeAttr(state.downloadsPath)}">
      <small class="hint">Where downloaded videos actually live. Defaults
      to a folder next to the Shorts Vault folder above, but can point
      anywhere &mdash; a different drive, a NAS share, etc. Leave blank for
      the default.</small>

      <label for="tz">Timezone</label>
      <input type="text" id="tz" list="tzList" value="${escapeAttr(state.tz)}">
      <datalist id="tzList">
        <option value="America/New_York"><option value="America/Chicago">
        <option value="America/Denver"><option value="America/Los_Angeles">
        <option value="Europe/London"><option value="Europe/Berlin">
        <option value="UTC">
      </datalist>
      <small class="hint">Used for scheduling logs. Not sure? Search "list of tz database time zones."</small>

      <label for="pinchflatPort">Pinchflat web UI port</label>
      <input type="number" id="pinchflatPort" value="${state.pinchflatPort}">

      <label for="webdavPort">File server port</label>
      <input type="number" id="webdavPort" value="${state.webdavPort}">

      <label for="manifestInterval">Rescan interval (seconds)</label>
      <input type="number" id="manifestInterval" value="${state.manifestInterval}">
      <small class="hint">How often we check the downloads folder for new videos.</small>

      <label for="channelLimitGB">Per-channel size limit (GB)</label>
      <input type="number" id="channelLimitGB" value="${state.channelLimitGB}" step="0.5" min="0.5">
      <small class="hint">Once a channel's folder passes this size, its
      oldest videos are deleted automatically to make room for new ones.
      A big, prolific channel (kids' cartoons are a common case) can
      otherwise fill a disk with its entire back catalog. You can override
      this per channel later &mdash; see README "Per-channel disk limits".</small>

      <label for="homeSwipeDirection">Swipe direction: exit to home screen</label>
      <select id="homeSwipeDirection">
        <option value="left" ${state.homeSwipeDirection === 'left' ? 'selected' : ''}>Left (swipe the other way to resume)</option>
        <option value="right" ${state.homeSwipeDirection === 'right' ? 'selected' : ''}>Right (swipe the other way to resume)</option>
      </select>

      <label for="nextSwipeDirection">Swipe direction: next video</label>
      <select id="nextSwipeDirection">
        <option value="up" ${state.nextSwipeDirection === 'up' ? 'selected' : ''}>Up (swipe down for previous)</option>
        <option value="down" ${state.nextSwipeDirection === 'down' ? 'selected' : ''}>Down (swipe up for previous)</option>
      </select>
      <small class="hint">This is a setting for you, not the kids &mdash;
      it's never shown as a control in the player itself. Some kids have
      their own consistent sense of which direction should mean what;
      this lets you match it instead of asking them to learn the default.</small>
    `;
    ['repoPath', 'downloadsPath', 'tz', 'pinchflatPort', 'webdavPort', 'manifestInterval', 'channelLimitGB', 'homeSwipeDirection', 'nextSwipeDirection'].forEach(id => {
      document.getElementById(id).addEventListener('input', (e) => {
        state[id] = e.target.type === 'number' ? Number(e.target.value) : e.target.value;
      });
    });
    setNav({ backVisible: true, nextEnabled: true });
  },

  async review() {
    stepContent.innerHTML = `
      <h2>Review &amp; launch</h2>
      <div class="card"><div>
        <strong>Folder:</strong> ${escapeHtml(state.repoPath)}<br>
        <strong>Video storage:</strong> ${escapeHtml(state.downloadsPath || '(default)')}<br>
        <strong>Timezone:</strong> ${escapeHtml(state.tz)}<br>
        <strong>Pinchflat port:</strong> ${state.pinchflatPort} &nbsp;
        <strong>File server port:</strong> ${state.webdavPort}<br>
        <strong>Per-channel size limit:</strong> ${state.channelLimitGB}GB
      </div></div>
      <button id="launchBtn">Save configuration &amp; launch</button>
      <pre id="launchLog" class="log" style="display:none;"></pre>
    `;
    setNav({ backVisible: true, nextEnabled: false, nextLabel: 'Finish' });

    document.getElementById('launchBtn').onclick = async () => {
      const btn = document.getElementById('launchBtn');
      const log = document.getElementById('launchLog');
      btn.disabled = true;
      log.style.display = 'block';
      log.textContent = 'Writing configuration...';

      const gen = await api('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state),
      });
      if (!gen.ok) {
        log.textContent = 'Failed to write configuration: ' + gen.error;
        btn.disabled = false;
        return;
      }

      log.textContent = 'Configuration saved. Starting containers (this can take a few minutes the first time, while images download)...\n';
      await api('/api/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoPath: state.repoPath }),
      });

      const poll = setInterval(async () => {
        const s = await api('/api/launch/status');
        log.textContent = s.output || '(waiting for output...)';
        log.scrollTop = log.scrollHeight;
        if (s.done) {
          clearInterval(poll);
          if (s.error) {
            log.textContent += `\n\nSomething went wrong: ${s.error}`;
            btn.disabled = false;
          } else {
            state.generated = true;
            setNav({ backVisible: true, nextEnabled: true, nextLabel: 'Finish' });
          }
        }
      }, 1500);
    };
  },

  async done() {
    const ip = state.detect && state.detect.tailscaleIPv4;
    const address = ip ? `http://${ip}:${state.webdavPort}` : `http://your-server-address:${state.webdavPort}`;
    stepContent.innerHTML = `
      <h2>All set</h2>
      <p>Containers are up. Next steps:</p>
      <div class="card"><div>1. Open Pinchflat and add your approved channels:<br>
        <a href="http://localhost:${state.pinchflatPort}" target="_blank">http://localhost:${state.pinchflatPort}</a></div></div>
      <div class="card"><div>2. On your phone, open the Shorts Vault player and enter this address when asked:<br>
        <code>${address}</code></div></div>
    `;
    setNav({ backVisible: false, nextEnabled: false });
    nextBtn.style.visibility = 'hidden';
  },
};

function renderPrereqCard(report) {
  const d = report.docker;
  let badge = 'err', text = 'Docker not found.';
  if (d.running) { badge = 'ok'; text = d.detail; }
  else if (d.installed) { badge = 'warn'; text = d.detail; }

  let extra = '';
  if (!d.installed) {
    extra = '<p><a href="https://docs.docker.com/get-docker/" target="_blank">Install Docker</a>, then click Recheck.</p>';
  } else if (d.reason === 'wsl2_not_ready') {
    extra = `
      <p>This needs two steps I can't do for you &mdash; both require
      elevated permissions and a restart, which shouldn't happen without
      you at the keyboard:</p>
      <ol>
        <li>Open <strong>PowerShell as Administrator</strong> (right-click
          &rarr; Run as administrator) and run:
          <pre class="log" style="max-height:none;">wsl --install</pre>
        </li>
        <li>Restart the computer when it asks, then launch
          <strong>Docker Desktop</strong> once from the Start menu and
          click through its first-run setup.</li>
      </ol>
      <p>Then come back and click Recheck.</p>
    `;
  }

  stepContent.innerHTML = `
    <h2>Prerequisites</h2>
    <div class="card"><span class="badge ${badge}">${d.running ? 'Ready' : d.installed ? 'Action needed' : 'Missing'}</span>
      <div>${escapeHtml(text)}</div></div>
    ${extra}
    <button id="recheckDocker" class="secondary">Recheck</button>
  `;
  document.getElementById('recheckDocker').onclick = async () => {
    stepContent.innerHTML = `<h2>Prerequisites</h2><p class="muted">Rechecking...</p>`;
    const fresh = await api('/api/detect');
    state.detect = fresh;
    renderPrereqCard(fresh);
  };
  setNav({ backVisible: true, nextEnabled: d.running });
}

async function fetchGoogleStatus() {
  const res = await api(`/api/google/status?repoPath=${encodeURIComponent(state.repoPath)}`);
  state.googleStatus = res;
  return res;
}

async function renderGoogleSection(container) {
  const status = await fetchGoogleStatus();

  if (!status.hasConfig) {
    container.innerHTML = `
      <div class="card"><span class="badge warn">Not configured</span>
        <div>To import subscriptions you'll need your own free Google Cloud
        OAuth client (Desktop app type) with the YouTube Data API v3
        enabled &mdash; see the README section "Connecting a YouTube
        account" for the exact steps.</div></div>
      <label for="gClientId">Client ID</label>
      <input type="text" id="gClientId">
      <label for="gClientSecret">Client Secret</label>
      <input type="text" id="gClientSecret">
      <button id="saveGoogleConfig">Save</button>
    `;
    document.getElementById('saveGoogleConfig').onclick = async () => {
      const clientId = document.getElementById('gClientId').value.trim();
      const clientSecret = document.getElementById('gClientSecret').value.trim();
      if (!clientId || !clientSecret) return;
      await api('/api/google/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoPath: state.repoPath, clientId, clientSecret }),
      });
      renderGoogleSection(container);
    };
    return;
  }

  if (!status.connected) {
    container.innerHTML = `
      <div class="card"><span class="badge warn">Not connected</span><div>Client configured. Ready to connect an account.</div></div>
      <button id="connectGoogle">Connect Google Account</button>
    `;
    document.getElementById('connectGoogle').onclick = async () => {
      const res = await api(`/api/google/connect?repoPath=${encodeURIComponent(state.repoPath)}`);
      if (res.ok) {
        window.open(res.url, '_blank', 'width=520,height=720');
        pollForConnection(container);
      } else {
        alert('Could not start Google sign-in: ' + res.error);
      }
    };
    return;
  }

  container.innerHTML = `
    <div class="card"><span class="badge ok">Connected</span><div>Connected as <strong>${escapeHtml(status.accountName)}</strong>.</div></div>
    <button id="syncSubs">Sync subscriptions</button>
    <button id="disconnectGoogle" class="secondary">Disconnect</button>
    <div id="subsChecklist"></div>
  `;
  document.getElementById('syncSubs').onclick = () => loadSubscriptions(document.getElementById('subsChecklist'));
  document.getElementById('disconnectGoogle').onclick = async () => {
    await api('/api/google/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoPath: state.repoPath }),
    });
    renderGoogleSection(container);
  };
}

function pollForConnection(container) {
  const poll = setInterval(async () => {
    const status = await fetchGoogleStatus();
    if (status.connected) {
      clearInterval(poll);
      renderGoogleSection(container);
    }
  }, 2000);
  setTimeout(() => clearInterval(poll), 120000);
}

async function loadSubscriptions(container) {
  container.innerHTML = '<p class="muted">Loading subscriptions...</p>';
  const res = await api(`/api/google/subscriptions?repoPath=${encodeURIComponent(state.repoPath)}`);
  if (!res.ok) {
    container.innerHTML = `<p class="muted">Couldn't load subscriptions: ${escapeHtml(res.error)}</p>`;
    return;
  }
  const subs = res.subscriptions || [];
  if (subs.length === 0) {
    container.innerHTML = '<p class="muted">No subscriptions found on this account.</p>';
    return;
  }
  container.innerHTML = `
    <p class="muted">Check the channels you want to approve, then copy the
    list and paste each one into Pinchflat's own Add Source screen.</p>
    <div id="subsList" style="max-height:260px;overflow-y:auto;">
      ${subs.map((s, i) => `
        <div class="checkbox-row">
          <input type="checkbox" class="subCheck" data-url="${escapeAttr(s.url)}" id="sub${i}" checked>
          <label for="sub${i}" style="margin:0;font-weight:normal;">${escapeHtml(s.title)}</label>
        </div>
      `).join('')}
    </div>
    <button id="copySubs">Copy approved channel URLs</button>
    <textarea id="subsOutput" readonly style="width:100%;height:100px;margin-top:10px;display:none;"></textarea>
  `;
  document.getElementById('copySubs').onclick = () => {
    const urls = [...document.querySelectorAll('.subCheck:checked')].map(c => c.dataset.url);
    const text = urls.join('\n');
    const out = document.getElementById('subsOutput');
    out.value = text;
    out.style.display = 'block';
    out.select();
    navigator.clipboard?.writeText(text).catch(() => {});
  };
}

function updateRemoteNav() {
  setNav({ backVisible: true, nextEnabled: state.detect.tailscale.running || state.skipRemoteAccess });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return escapeHtml(s); }

backBtn.addEventListener('click', () => {
  if (state.step > 0) { state.step -= 1; render(); }
});
nextBtn.addEventListener('click', () => {
  if (state.step < steps.length - 1) { state.step += 1; render(); }
});

async function renderDashboard() {
  stepsEl.innerHTML = '';
  backBtn.style.visibility = 'hidden';
  nextBtn.style.visibility = 'hidden';
  stepContent.innerHTML = `
    <h2>Shorts Vault</h2>
    <p class="muted">Setup already completed for <code>${escapeHtml(state.repoPath)}</code>.</p>
    <h3 style="margin-top:24px;">YouTube account</h3>
    <div id="googleSectionDash"></div>
    <hr style="margin:24px 0;border:none;border-top:1px solid var(--border);">
    <button id="rerunSetup" class="secondary">Re-run full setup</button>
  `;
  await renderGoogleSection(document.getElementById('googleSectionDash'));
  document.getElementById('rerunSetup').onclick = () => {
    state.mode = 'wizard';
    state.step = 0;
    backBtn.style.visibility = '';
    nextBtn.style.visibility = '';
    render();
  };
}

async function boot() {
  const repo = await api('/api/repo');
  if (repo.found) state.repoPath = repo.repoPath;

  if (state.repoPath) {
    const setupStatus = await api(`/api/setup-status?repoPath=${encodeURIComponent(state.repoPath)}`);
    if (setupStatus.setupComplete) {
      state.mode = 'dashboard';
      renderDashboard();
      return;
    }
  }
  state.mode = 'wizard';
  render();
}

boot();
