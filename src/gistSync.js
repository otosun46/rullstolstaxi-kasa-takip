/**
 * GitHub Gizli (Secret) Gist Senkronizasyon Modülü
 * - Verileri yalnızca kullanıcının kendi Gizli Gist'inde (public: false) saklar.
 * - Token asla koda veya Gist'in içine yazılmaz; yalnızca cihazın localStorage'ında durur.
 */
(function (global) {
  const CFG_KEY = 'rullstolstaxi_gist_cfg_v1';
  const GIST_FILENAME = 'rullstolstaxi_data.json';

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          token: String(parsed.token || ''),
          gistId: String(parsed.gistId || ''),
          autoSync: parsed.autoSync !== false,
          lastSyncAt: parsed.lastSyncAt || null
        };
      }
    } catch {
      // ignore
    }
    return { token: '', gistId: '', autoSync: true, lastSyncAt: null };
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function clearConfig() {
    try {
      localStorage.removeItem(CFG_KEY);
    } catch {
      // ignore
    }
  }

  function isConfigured(cfg) {
    const c = cfg || loadConfig();
    return Boolean(c.token && c.token.trim() && c.gistId && c.gistId.trim());
  }

  function headersFor(token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    };
  }

  async function parseGitHubError(resp) {
    let detail = `HTTP ${resp.status}`;
    try {
      const err = await resp.json();
      if (err && err.message) detail = `${err.message} (HTTP ${resp.status})`;
    } catch {
      // ignore
    }
    if (resp.status === 401) {
      return new Error('GitHub Token geçersiz veya süresi dolmuş (401).');
    }
    if (resp.status === 403) {
      return new Error('Token yetkisi yetersiz: Gists Read/Write izni olduğundan emin olun (403).');
    }
    if (resp.status === 404) {
      return new Error('Gist ID bulunamadı veya erişim yetkisi yok (404).');
    }
    return new Error(`GitHub API hatası: ${detail}`);
  }

  async function createSecretGist(token, state) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) throw new Error('Lütfen önce GitHub Token girin.');

    const payloadState = {
      ...state,
      updatedAt: new Date().toISOString()
    };

    const resp = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers: headersFor(cleanToken),
      body: JSON.stringify({
        description: 'Rullstolstaxi Kasa & Semester Yedek (Gizli)',
        public: false,
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payloadState, null, 2)
          }
        }
      })
    });

    if (!resp.ok) throw await parseGitHubError(resp);
    const data = await resp.json();

    const nextCfg = {
      token: cleanToken,
      gistId: data.id,
      autoSync: true,
      lastSyncAt: new Date().toISOString()
    };
    saveConfig(nextCfg);
    return { gistId: data.id, htmlUrl: data.html_url, state: payloadState, cfg: nextCfg };
  }

  async function pullFromGist(token, gistId) {
    const cleanToken = String(token || '').trim();
    const cleanId = String(gistId || '').trim();
    if (!cleanToken || !cleanId) {
      throw new Error('GitHub Token ve Gizli Gist ID gereklidir.');
    }

    const resp = await fetch(`https://api.github.com/gists/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: headersFor(cleanToken)
    });

    if (!resp.ok) throw await parseGitHubError(resp);
    const data = await resp.json();

    const files = data.files || {};
    let fileObj = files[GIST_FILENAME];
    if (!fileObj) {
      const firstKey = Object.keys(files).find(k => k.endsWith('.json')) || Object.keys(files)[0];
      fileObj = firstKey ? files[firstKey] : null;
    }
    if (!fileObj) {
      throw new Error('Gist içinde veri dosyası bulunamadı.');
    }

    let rawContent = fileObj.content;
    if (fileObj.truncated && fileObj.raw_url) {
      const rawResp = await fetch(fileObj.raw_url, { cache: 'no-store' });
      if (!rawResp.ok) throw new Error('Gist ham dosyası okunamadı.');
      rawContent = await rawResp.text();
    }

    const parsed = JSON.parse(rawContent);
    if (!parsed || typeof parsed !== 'object' || !parsed.months) {
      throw new Error('Gist içindeki JSON geçerli bir Rullstolstaxi yedeği değil.');
    }

    const cfg = loadConfig();
    cfg.token = cleanToken;
    cfg.gistId = cleanId;
    cfg.lastSyncAt = new Date().toISOString();
    saveConfig(cfg);

    return {
      state: parsed,
      updatedAt: parsed.updatedAt || data.updated_at || cfg.lastSyncAt,
      cfg
    };
  }

  async function pushToGist(token, gistId, state) {
    const cleanToken = String(token || '').trim();
    const cleanId = String(gistId || '').trim();
    if (!cleanToken || !cleanId) {
      throw new Error('GitHub Token ve Gizli Gist ID gereklidir.');
    }

    const payloadState = {
      ...state,
      updatedAt: state.updatedAt || new Date().toISOString()
    };

    const resp = await fetch(`https://api.github.com/gists/${encodeURIComponent(cleanId)}`, {
      method: 'PATCH',
      headers: headersFor(cleanToken),
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payloadState, null, 2)
          }
        }
      })
    });

    if (!resp.ok) throw await parseGitHubError(resp);
    const data = await resp.json();

    const cfg = loadConfig();
    cfg.token = cleanToken;
    cfg.gistId = cleanId;
    cfg.lastSyncAt = new Date().toISOString();
    saveConfig(cfg);

    return {
      state: payloadState,
      updatedAt: payloadState.updatedAt,
      gistUpdatedAt: data.updated_at,
      cfg
    };
  }

  global.GistSync = {
    loadConfig,
    saveConfig,
    clearConfig,
    isConfigured,
    createSecretGist,
    pullFromGist,
    pushToGist
  };
})(window);
