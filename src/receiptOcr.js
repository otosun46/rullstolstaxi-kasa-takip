/**
 * Hibrit Fiş Tarayıcı (Megtax Körpassrapport)
 * - Seçenek A: Google Gemini Vision API (en yüksek doğruluk)
 * - Seçenek B: Cihaz içi ücretsiz OCR (Tesseract.js — anahtarsız)
 * - Hibrit (auto): Gemini anahtarı varsa önce AI, yoksa veya hata verirse Yerel OCR
 */
(function (global) {
  const OCR_CFG_KEY = 'rullstolstaxi_ocr_cfg_v1';
  const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

  const DEFAULT_CFG = {
    mode: 'auto', // 'auto' | 'gemini' | 'local'
    apiKey: '',
    model: 'gemini-3.5-flash-lite'
  };

  const RETIRED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash']);
  const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.6-flash'];

  let tesseractScriptPromise = null;
  let tesseractWorkerPromise = null;
  let activeProgressCb = null;

  function normalizeModel(m) {
    const clean = String(m || '').trim();
    if (!clean || RETIRED_MODELS.has(clean)) return DEFAULT_CFG.model;
    return clean;
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(OCR_CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          mode: ['auto', 'gemini', 'local'].includes(parsed.mode) ? parsed.mode : 'auto',
          apiKey: String(parsed.apiKey || '').trim(),
          model: normalizeModel(parsed.model)
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_CFG };
  }

  function saveConfig(cfg) {
    const clean = {
      mode: ['auto', 'gemini', 'local'].includes(cfg.mode) ? cfg.mode : 'auto',
      apiKey: String(cfg.apiKey || '').trim(),
      model: normalizeModel(cfg.model)
    };
    localStorage.setItem(OCR_CFG_KEY, JSON.stringify(clean));
    return clean;
  }

  function clearConfig() {
    localStorage.removeItem(OCR_CFG_KEY);
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      if (typeof createImageBitmap === 'function') {
        createImageBitmap(file, { imageOrientation: 'from-image' })
          .then(bmp => resolve({ source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close && bmp.close() }))
          .catch(() => fallbackImg());
      } else {
        fallbackImg();
      }

      function fallbackImg() {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          resolve({
            source: img,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            close: () => URL.revokeObjectURL(url)
          });
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('Fotoğraf okunamadı. Lütfen geçerli bir görsel seçin.'));
        };
        img.src = url;
      }
    });
  }

  async function prepareImage(file, options = {}) {
    const maxDim = options.maxDim || 1600;
    const enhanceForOcr = Boolean(options.enhanceForOcr);
    const quality = options.quality || 0.86;
    const rotationDeg = ((Number(options.rotationDeg) || 0) % 360 + 360) % 360;

    const loaded = await loadImageFromFile(file);
    try {
      const scale = Math.min(1, maxDim / Math.max(loaded.width, loaded.height));
      const drawW = Math.max(1, Math.round(loaded.width * scale));
      const drawH = Math.max(1, Math.round(loaded.height * scale));
      const swap = rotationDeg === 90 || rotationDeg === 270;
      const w = swap ? drawH : drawW;
      const h = swap ? drawW : drawH;

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.translate(w / 2, h / 2);
      if (rotationDeg) ctx.rotate((rotationDeg * Math.PI) / 180);
      ctx.drawImage(loaded.source, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      if (enhanceForOcr) {
        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;
        // Gri tonlama + kontrast artırma (termal fişler için)
        let minL = 255;
        let maxL = 0;
        const lum = new Uint8Array(w * h);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
          const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
          lum[p] = g;
          if (g < minL) minL = g;
          if (g > maxL) maxL = g;
        }
        const span = Math.max(1, maxL - minL);
        const contrast = 1.38;
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
          let v = ((lum[p] - minL) / span) * 255;
          v = (v - 128) * contrast + 128;
          v = Math.max(0, Math.min(255, Math.round(v)));
          d[i] = v;
          d[i + 1] = v;
          d[i + 2] = v;
        }
        ctx.putImageData(imgData, 0, 0);
      }

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.split(',')[1] || '';
      return { dataUrl, base64, mimeType: 'image/jpeg', width: w, height: h, rotationDeg };
    } finally {
      loaded.close();
    }
  }

  function scoreResult(res) {
    if (!res) return 0;
    let s = 0;
    if (res.day) s += 1;
    if (res.startTid) s += 1;
    if (res.slutTid) s += 1;
    if (res.trafikKm !== null) s += 1;
    if (res.betaldaKm !== null) s += 1;
    if (res.kasa !== null && res.kasa > 0) s += 2;
    return s;
  }

  function cleanTimeStr(val) {
    if (!val) return '';
    const m = String(val).trim().match(/(\d{1,2})\s*[:.;]\s*(\d{2})/);
    if (!m) return '';
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  function cleanDateParts(dateStr) {
    if (!dateStr) return null;
    const m = String(dateStr).trim().match(/(20\d{2})[-./](\d{1,2})[-./](\d{1,2})/);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    return {
      year,
      month,
      day,
      iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    };
  }

  function parseLocaleNumber(str) {
    if (str === null || str === undefined || str === '') return null;
    if (typeof str === 'number') return Number.isFinite(str) ? str : null;
    let s = String(str).trim();
    // Yaygın OCR karakter karışıklıklarını yalnızca sayı tokenı içinde düzelt
    s = s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/\s+/g, '');
    if (s.includes(',') && s.includes('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (s.includes(',')) {
      s = s.replace(',', '.');
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function round1(n) {
    return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
  }

  function normalizeResult(raw, engine, rawText) {
    const dateInfo = cleanDateParts(raw.date);
    const startTid = cleanTimeStr(raw.startTid);
    const slutTid = cleanTimeStr(raw.slutTid);

    const rawTrafik = parseLocaleNumber(raw.trafikKm);
    const rawBetalda = parseLocaleNumber(raw.betaldaKm);
    const trafikKm = (rawTrafik !== null && rawTrafik >= 0 && rawTrafik < 5000) ? round1(rawTrafik) : null;
    const betaldaKm = (rawBetalda !== null && rawBetalda >= 0 && rawBetalda < 5000) ? round1(rawBetalda) : null;

    const kontant = Math.max(0, parseLocaleNumber(raw.kontant) || 0);
    const kontokort = Math.max(0, parseLocaleNumber(raw.kontokort) || 0);
    const faktura = Math.max(0, parseLocaleNumber(raw.faktura) || 0);
    const sumBreakdown = kontant + kontokort + faktura;

    const directKasa = parseLocaleNumber(raw.kasa);
    let kasa = null;
    if (sumBreakdown > 0) {
      kasa = Math.round(sumBreakdown);
    } else if (directKasa !== null && directKasa >= 0 && directKasa < 100000) {
      kasa = Math.round(directKasa);
    }

    const rawTurer = parseLocaleNumber(raw.turer);
    const turer = (rawTurer !== null && rawTurer >= 0 && rawTurer < 500) ? Math.round(rawTurer) : null;

    return {
      engine,
      date: dateInfo ? dateInfo.iso : null,
      year: dateInfo ? dateInfo.year : null,
      month: dateInfo ? dateInfo.month : null,
      day: dateInfo ? dateInfo.day : (Number.isInteger(Number(raw.day)) ? Number(raw.day) : null),
      startTid,
      slutTid,
      trafikKm,
      betaldaKm,
      kasa,
      kontant: Math.round(kontant),
      kontokort: Math.round(kontokort),
      faktura: Math.round(faktura),
      turer,
      rawText: rawText || ''
    };
  }

  /**
   * Megtax Körpassrapport ham OCR metninden alanları çıkarır.
   */
  function parseReceiptText(text) {
    const cleanText = String(text || '').replace(/\r/g, '');
    const ackIdx = cleanText.search(/ACKUM/i);
    const topSection = ackIdx > 0 ? cleanText.slice(0, ackIdx) : cleanText;
    const bottomSection = ackIdx > 0 ? cleanText.slice(ackIdx) : cleanText;

    let date = null;
    let startTid = '';
    let slutTid = '';

    const startMatch = topSection.match(/START\s*T[I1L]D[^\n\d]*(?:(20\d{2}[-./]\d{1,2}[-./]\d{1,2})[^\n\d]*)?(\d{1,2}\s*[:.;]\s*\d{2})/i);
    if (startMatch) {
      if (startMatch[1]) date = startMatch[1];
      startTid = startMatch[2] || '';
    }

    const slutMatch = topSection.match(/SLUT\s*T[I1L]D[^\n\d]*(?:(20\d{2}[-./]\d{1,2}[-./]\d{1,2})[^\n\d]*)?(\d{1,2}\s*[:.;]\s*\d{2})/i);
    if (slutMatch) {
      if (!date && slutMatch[1]) date = slutMatch[1];
      slutTid = slutMatch[2] || '';
    }

    if (!date) {
      const anyDate = topSection.match(/(20\d{2}[-./]\d{1,2}[-./]\d{1,2})/);
      if (anyDate) date = anyDate[1];
    }

    let trafikKm = null;
    const trafikMatch = topSection.match(/(?:TAXI[ \t]*)?TRAF[I1L]K[ \t]*KM[^\n\d]*([\dOoIl \t]+[.,]\d{1,2}|\d{1,4})/i);
    if (trafikMatch) {
      trafikKm = parseLocaleNumber(trafikMatch[1]);
    }

    let betaldaKm = null;
    const betaldaMatch = topSection.match(/BETALDA[ \t]*KM[^\n\d]*([\dOoIl \t]+[.,]\d{1,2}|\d{1,4})/i);
    if (betaldaMatch) {
      const val = parseLocaleNumber(betaldaMatch[1]);
      // ACKUMULERADE TOTALER içindeki 000139237 gibi uzun sayıları hariç tut
      if (val !== null && val < 5000) betaldaKm = val;
    }

    let turer = null;
    const turerMatch = topSection.match(/TURER[^\n\d]*(\d{1,3})/i);
    if (turerMatch) {
      turer = parseLocaleNumber(turerMatch[1]);
    }

    // Alt bölümdeki tutarlar (KONTANT + KONTOKORT + FAKTURA)
    const moneyScope = bottomSection || cleanText;
    const kontantMatch = moneyScope.match(/KONTANT[^\n\d]*([\dOoIl \t]+[.,]\d{2})/i);
    const kortMatch = moneyScope.match(/KONTO[ \t]*KORT[^\n\d]*([\dOoIl \t]+[.,]\d{2})/i);
    const fakturaMatch = moneyScope.match(/FAKTURA[^\n\d]*([\dOoIl \t]+[.,]\d{2})/i);

    const kontant = kontantMatch ? (parseLocaleNumber(kontantMatch[1]) || 0) : 0;
    const kontokort = kortMatch ? (parseLocaleNumber(kortMatch[1]) || 0) : 0;
    const faktura = fakturaMatch ? (parseLocaleNumber(fakturaMatch[1]) || 0) : 0;
    let kasa = kontant + kontokort + faktura;

    // Yedek: FAKTURA satırı okunamadıysa "6.00: 5540.00 5226.42 313.58" (BRUTTO) satırlarını topla
    if (kasa <= 0) {
      const bruttoRegex = /6[.,]00[ \t]*[:;]?[ \t]*([\dOoIl \t]+[.,]\d{2})/g;
      let bm;
      let bruttoSum = 0;
      while ((bm = bruttoRegex.exec(moneyScope)) !== null) {
        const v = parseLocaleNumber(bm[1]);
        if (v !== null && v > 0 && v < 100000) bruttoSum += v;
      }
      if (bruttoSum > 0) kasa = bruttoSum;
    }

    return normalizeResult(
      { date, startTid, slutTid, trafikKm, betaldaKm, kontant, kontokort, faktura, kasa, turer },
      'local',
      cleanText
    );
  }

  async function callGeminiWithFallback(apiKey, preferredModel, payload, onModelTry) {
    const candidates = [normalizeModel(preferredModel), ...FALLBACK_MODELS.filter(m => m !== normalizeModel(preferredModel))];
    let lastErr = null;

    for (const mdl of candidates) {
      onModelTry && onModelTry(mdl);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (resp.ok) {
        const data = await resp.json();
        return { data, model: mdl };
      }

      let detail = '';
      try {
        const errJson = await resp.json();
        detail = errJson?.error?.message || '';
      } catch {
        // ignore
      }

      if (resp.status === 404) {
        lastErr = new Error(`Model bulunamadı (${mdl}): ${detail || '404'}`);
        continue;
      }
      if (resp.status === 400 || resp.status === 403) {
        throw new Error(`Gemini API anahtarı geçersiz veya yetkisiz (${resp.status})${detail ? ': ' + detail : ''}`);
      }
      if (resp.status === 429) {
        throw new Error('Gemini API hız/kota sınırına ulaşıldı (429).');
      }
      throw new Error(`Gemini API hatası (${resp.status})${detail ? ': ' + detail : ''}`);
    }

    throw lastErr || new Error('Uygun Gemini modeli bulunamadı.');
  }

  /**
   * Google Gemini Vision API ile fiş okuma
   */
  async function scanWithGeminiOnce(file, cfg, onProgress, rotationDeg = 0) {
    if (!cfg.apiKey) {
      throw new Error('Gemini API anahtarı girilmemiş.');
    }

    onProgress && onProgress(rotationDeg ? `Fotoğraf ${rotationDeg}° döndürülüp hazırlanıyor...` : 'Fotoğraf hazırlanıyor...');
    const img = await prepareImage(file, { maxDim: 1600, enhanceForOcr: false, quality: 0.86, rotationDeg });

    const prompt = [
      'Bu fotoğraf İsveç taksi günlük vardiya raporudur (Megtax Körpassrapport).',
      'Fotoğraf yan (90°/270°) veya ters (180°) çekilmiş olabilir; okumadan önce metnin yönünü dikkate alarak tüm satırları doğru sırada oku.',
      'Yalnızca GÜNLÜK vardiya değerlerini çıkar. "ACKUMULERADE TOTALER" (kümülatif toplam sayaçlar) bölümünü KESİNLİKLE YOKSAY.',
      'Kasa tutarı = KONTANT + KONTOKORT + FAKTURA toplamıdır (BRUTTO, KDV dahil tutar; NETTO değil).',
      'Yalnızca aşağıdaki JSON nesnesini döndür, başka metin ekleme:',
      '{',
      '  "date": "STARTTID satırındaki tarih YYYY-MM-DD formatında veya null",',
      '  "startTid": "STARTTID saati HH:MM formatında veya null",',
      '  "slutTid": "SLUTTID saati HH:MM formatında veya null",',
      '  "trafikKm": "TAXITRAFIK KM sayısı (ondalıklı sayı, örn 201.7) veya null",',
      '  "betaldaKm": "Üst bölümdeki günlük BETALDA KM sayısı (örn 80.78) veya null",',
      '  "kontant": "KONTANT tutarı (sayı, yoksa 0)",',
      '  "kontokort": "KONTOKORT tutarı (sayı, yoksa 0)",',
      '  "faktura": "FAKTURA tutarı (sayı, yoksa 0)",',
      '  "kasa": "KONTANT + KONTOKORT + FAKTURA toplamı (Brutto sayı) veya null",',
      '  "turer": "TURER sayısı (tam sayı) veya null"',
      '}'
    ].join('\n');

    const payload = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: img.mimeType,
                data: img.base64
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json'
      }
    };

    const { data } = await callGeminiWithFallback(cfg.apiKey, cfg.model, payload, mdl => {
      onProgress && onProgress(`Gemini AI (${mdl}) fişi okuyor${rotationDeg ? ` (${rotationDeg}°)` : ''}...`);
    });

    const rawText = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('\n').trim() || '';
    if (!rawText) {
      throw new Error('Gemini boş yanıt döndürdü.');
    }

    const jsonText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      const matchObj = jsonText.match(/\{[\s\S]*\}/);
      if (!matchObj) throw new Error('Gemini yanıtı JSON olarak çözümlenemedi.');
      parsed = JSON.parse(matchObj[0]);
    }

    return {
      result: normalizeResult(parsed, 'gemini', jsonText),
      img
    };
  }

  async function scanWithGemini(file, cfg, onProgress, rotationDeg = 0) {
    const first = await scanWithGeminiOnce(file, cfg, onProgress, rotationDeg);
    let best = first.result;
    let bestRot = rotationDeg;

    // Yatay (yan çekilmiş) fiş fotoğrafında eksik okuma olursa 90° ve 270° ile otomatik tekrar dene
    if (rotationDeg === 0 && first.img.width > first.img.height && scoreResult(best) < 5) {
      for (const deg of [90, 270]) {
        try {
          const attempt = await scanWithGeminiOnce(file, cfg, onProgress, deg);
          if (scoreResult(attempt.result) > scoreResult(best)) {
            best = attempt.result;
            bestRot = deg;
            if (scoreResult(best) >= 6) break;
          }
        } catch {
          // ilk sonucu koru
        }
      }
    }

    return { ...best, appliedRotation: bestRot };
  }

  function loadTesseractScript() {
    if (global.Tesseract) return Promise.resolve(global.Tesseract);
    if (tesseractScriptPromise) return tesseractScriptPromise;
    tesseractScriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TESSERACT_CDN;
      s.async = true;
      s.onload = () => {
        if (global.Tesseract) resolve(global.Tesseract);
        else reject(new Error('Tesseract.js yüklenemedi.'));
      };
      s.onerror = () => {
        tesseractScriptPromise = null;
        reject(new Error('Yerel OCR kütüphanesi indirilemedi (internet bağlantınızı kontrol edin).'));
      };
      document.head.appendChild(s);
    });
    return tesseractScriptPromise;
  }

  async function getTesseractWorker() {
    const Tesseract = await loadTesseractScript();
    if (!tesseractWorkerPromise) {
      activeProgressCb && activeProgressCb('Yerel OCR motoru ilk kez hazırlanıyor...');
      tesseractWorkerPromise = Tesseract.createWorker('eng', 1, {
        logger: m => {
          if (!activeProgressCb || !m || !m.status) return;
          if (m.status === 'loading tesseract core' || m.status === 'loading language traineddata') {
            const pct = Math.round((m.progress || 0) * 100);
            activeProgressCb(`Yerel OCR hazırlanıyor (%${pct})...`);
          } else if (m.status === 'recognizing text') {
            const pct = Math.round((m.progress || 0) * 100);
            activeProgressCb(`Fiş okunuyor (%${pct})...`);
          }
        }
      }).catch(err => {
        tesseractWorkerPromise = null;
        throw err;
      });
    }
    return tesseractWorkerPromise;
  }

  /**
   * Cihaz içi ücretsiz Tesseract.js OCR ile fiş okuma
   */
  async function scanWithLocalOcr(file, onProgress, rotationDeg = 0) {
    activeProgressCb = onProgress || null;
    try {
      onProgress && onProgress(rotationDeg ? `Fiş ${rotationDeg}° döndürülüp netleştiriliyor...` : 'Fiş görüntüsü netleştiriliyor...');
      const img = await prepareImage(file, { maxDim: 1800, enhanceForOcr: true, quality: 0.92, rotationDeg });
      const worker = await getTesseractWorker();
      onProgress && onProgress('Fiş metni taranıyor...');
      const res = await worker.recognize(img.dataUrl);
      let best = parseReceiptText(res?.data?.text || '');
      let bestRot = rotationDeg;

      // Yatay fiş fotoğrafı yan çekildiyse 90° ve 270° açılarla otomatik dene
      if (rotationDeg === 0 && img.width > img.height && scoreResult(best) < 4) {
        for (const deg of [90, 270]) {
          onProgress && onProgress(`Fotoğraf yan görünüyor, ${deg}° döndürülüp deneniyor...`);
          const rotImg = await prepareImage(file, { maxDim: 1800, enhanceForOcr: true, quality: 0.92, rotationDeg: deg });
          const rotRes = await worker.recognize(rotImg.dataUrl);
          const candidate = parseReceiptText(rotRes?.data?.text || '');
          if (scoreResult(candidate) > scoreResult(best)) {
            best = candidate;
            bestRot = deg;
            if (scoreResult(best) >= 5) break;
          }
        }
      }

      return { ...best, appliedRotation: bestRot };
    } finally {
      activeProgressCb = null;
    }
  }

  /**
   * Hibrit tarama yöneticisi
   */
  async function scanReceipt(file, onProgress, options = {}) {
    const cfg = loadConfig();
    const rotationDeg = ((Number(options.rotationDeg) || 0) % 360 + 360) % 360;

    let result = null;
    let fallbackReason = null;

    if (cfg.mode === 'local') {
      result = await scanWithLocalOcr(file, onProgress, rotationDeg);
    } else if (cfg.mode === 'gemini') {
      if (!cfg.apiKey) {
        throw new Error('Sadece Gemini modu seçili ancak API anahtarı yok. "Vergi Tablosu & Yedek" sekmesinden Gemini API anahtarınızı girin veya modu "Hibrit / Yerel OCR" yapın.');
      }
      result = await scanWithGemini(file, cfg, onProgress, rotationDeg);
    } else {
      // 'auto' (Hibrit)
      if (cfg.apiKey) {
        try {
          result = await scanWithGemini(file, cfg, onProgress, rotationDeg);
        } catch (err) {
          fallbackReason = err.message || 'Gemini erişilemedi';
          onProgress && onProgress('Gemini yanıt vermedi, yerel OCR ile deneniyor...');
          result = await scanWithLocalOcr(file, onProgress, rotationDeg);
        }
      } else {
        result = await scanWithLocalOcr(file, onProgress, rotationDeg);
      }
    }

    const finalRot = result.appliedRotation ?? rotationDeg;
    const previewImg = await prepareImage(file, { maxDim: 480, enhanceForOcr: false, quality: 0.72, rotationDeg: finalRot });

    return {
      ...result,
      appliedRotation: finalRot,
      previewDataUrl: previewImg.dataUrl,
      fallbackReason
    };
  }

  /**
   * Gemini API anahtarı hızlı bağlantı testi
   */
  async function testGeminiKey(apiKey, model) {
    const key = String(apiKey || '').trim();
    if (!key) throw new Error('Lütfen önce bir Gemini API anahtarı girin.');

    const res = await callGeminiWithFallback(key, model, {
      contents: [{ role: 'user', parts: [{ text: 'Sadece OK yaz.' }] }],
      generationConfig: { maxOutputTokens: 8, temperature: 0 }
    });
    return { ok: true, model: res.model };
  }

  global.ReceiptOcr = {
    loadConfig,
    saveConfig,
    clearConfig,
    scanReceipt,
    testGeminiKey,
    parseReceiptText
  };
})(window);
