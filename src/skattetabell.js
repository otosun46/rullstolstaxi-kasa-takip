/**
 * Skattetabell 33, Kolumn 1 (İsveç Skatteverket Aylık Vergi Tablosu)
 * - 2026 için doğrulanmış resmi referans noktaları yerleşiktir.
 * - Çevrimiçi iken Skatteverket Açık Veri API'sinden (EntryScape) 2026 veya 2027
 *   resmi tablosunun tamamı tek tıkla indirilip tarayıcıda önbelleğe alınabilir.
 */
(function (global) {
  const STORAGE_KEY = 'rullstolstaxi_skattetabell_cache_v1';
  const DATASET_URL = 'https://skatteverket.entryscape.net/rowstore/dataset/88320397-5c32-4c16-ae79-d36d95b17b95';

  // Skattetabell 33, Kolumn 1 (2026) — Doğrulanmış resmi noktalar (kr)
  const VERIFIED_2026_POINTS = [
    { salary: 0, tax: 0 },
    { salary: 2000, tax: 0 },
    { salary: 20000, tax: 3250 },
    { salary: 25000, tax: 4550 },
    { salary: 30000, tax: 5878 },
    { salary: 35000, tax: 7134 },
    { salary: 38500, tax: 8039 },
    { salary: 40000, tax: 8402 },
    { salary: 45000, tax: 10052 },
    { salary: 50000, tax: 11702 },
    { salary: 60000, tax: 15995 },
    { salary: 70000, tax: 20995 }
  ];

  // Yerleşik tam eşleşme noktaları (tahmin değil, birebir Skatteverket 2026 33:1 değeri)
  const EXACT_2026_MAP = {
    30000: 5878,
    35000: 7134,
    38500: 8039,
    40000: 8402,
    45000: 10052,
    50000: 11702,
    60000: 15995
  };

  function loadCache() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveCache(cache) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
    } catch {
      // ignore quota errors
    }
  }

  function getCachedYears() {
    const cache = loadCache();
    return Object.keys(cache).map(Number).sort();
  }

  function getYearMeta(year) {
    const cache = loadCache();
    const entry = cache[String(year)];
    if (!entry || !Array.isArray(entry.brackets) || entry.brackets.length === 0) {
      return null;
    }
    return {
      year: Number(year),
      count: entry.brackets.length,
      syncedAt: entry.syncedAt || null
    };
  }

  function lookupFromBrackets(brackets, salary) {
    for (let i = 0; i < brackets.length; i++) {
      const b = brackets[i];
      if (salary >= b.from && salary <= b.to) {
        return b.tax;
      }
    }
    // En yüksek aralığın üstündeyse marjinal oran (%52 civarı) fallback
    if (brackets.length > 0) {
      const last = brackets[brackets.length - 1];
      if (salary > last.to) {
        return Math.round(last.tax + (salary - last.to) * 0.52);
      }
    }
    return null;
  }

  function interpolateVerified2026(salary) {
    if (salary <= 0) return 0;
    if (Object.prototype.hasOwnProperty.call(EXACT_2026_MAP, salary)) {
      return { tax: EXACT_2026_MAP[salary], exact: true, source: 'Skattetabell 33:1 (2026 Doğrulanmış)' };
    }
    for (let i = 0; i < VERIFIED_2026_POINTS.length - 1; i++) {
      const a = VERIFIED_2026_POINTS[i];
      const b = VERIFIED_2026_POINTS[i + 1];
      if (salary >= a.salary && salary <= b.salary) {
        const ratio = (salary - a.salary) / (b.salary - a.salary);
        return {
          tax: Math.round(a.tax + ratio * (b.tax - a.tax)),
          exact: false,
          source: 'Skattetabell 33:1 (2026 Yaklaşık — tam aralık için API senkronu önerilir)'
        };
      }
    }
    const last = VERIFIED_2026_POINTS[VERIFIED_2026_POINTS.length - 1];
    return {
      tax: Math.round(last.tax + (salary - last.salary) * 0.52),
      exact: false,
      source: 'Skattetabell 33:1 (Yaklaşık yüksek gelir)'
    };
  }

  /**
   * Verilen yıl ve brüt maaş (Föreskatt) için Skattetabell 33:1 vergisini döndürür.
   */
  function lookupTax(year, grossSalary) {
    const salary = Math.round(Number(grossSalary) || 0);
    if (salary <= 0) {
      return { tax: 0, exact: true, source: 'Maaş 0 kr', year };
    }

    const cache = loadCache();
    // Önce istenen yılın önbellekteki resmi tablosuna bak
    const yearData = cache[String(year)];
    if (yearData && Array.isArray(yearData.brackets) && yearData.brackets.length > 0) {
      const tax = lookupFromBrackets(yearData.brackets, salary);
      if (tax !== null) {
        return {
          tax,
          exact: true,
          source: `Skatteverket Resmi Tablo 33:1 (${year})`,
          year
        };
      }
    }

    // 2027 henüz yayınlanmadıysa veya senkron edilmediyse 2026 tablosunu referans göster
    if (year !== 2026 && cache['2026'] && Array.isArray(cache['2026'].brackets)) {
      const tax = lookupFromBrackets(cache['2026'].brackets, salary);
      if (tax !== null) {
        return {
          tax,
          exact: false,
          source: `Skattetabell 33:1 (2026 resmi tablo bazlı — ${year} yayınlandığında güncelleyin)`,
          year: 2026
        };
      }
    }

    const fallback = interpolateVerified2026(salary);
    return {
      tax: fallback.tax,
      exact: fallback.exact && year === 2026,
      source: year === 2026
        ? fallback.source
        : `${fallback.source} (${year} tablosu senkron edilmedi)`,
      year: 2026
    };
  }

  function findField(row, candidates) {
    const keys = Object.keys(row);
    for (const c of candidates) {
      const found = keys.find(k => k.toLowerCase().trim() === c.toLowerCase());
      if (found !== undefined) return row[found];
    }
    return undefined;
  }

  /**
   * Skatteverket EntryScape API'sinden seçili yılın Tabell 33 verisini çeker.
   */
  async function syncFromSkatteverket(year, tableNo = 33) {
    const brackets = [];
    let offset = 0;
    const limit = 500;
    let totalCount = null;

    while (true) {
      const url = `${DATASET_URL}?%C3%A5r=${encodeURIComponent(year)}&tabellnr=${encodeURIComponent(tableNo)}&_limit=${limit}&_offset=${offset}`;
      const resp = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) {
        throw new Error(`Skatteverket API yanıtı: HTTP ${resp.status}`);
      }
      const data = await resp.json();
      if (totalCount === null && typeof data.resultCount === 'number') {
        totalCount = data.resultCount;
      }
      const rows = Array.isArray(data.results) ? data.results : [];
      if (rows.length === 0) break;

      for (const r of rows) {
        const fromVal = Number(findField(r, ['inkomst fr.o.m.', 'inkomst fr.o.m', 'inkomst_from', 'inkomstfrom']));
        const toVal = Number(findField(r, ['inkomst t.o.m.', 'inkomst t.o.m', 'inkomst_tom', 'inkomsttom']));
        const col1Val = Number(findField(r, ['kolumn 1', 'kolumn1', 'kolumn_1']));
        if (Number.isFinite(fromVal) && Number.isFinite(toVal) && Number.isFinite(col1Val)) {
          brackets.push({ from: fromVal, to: toVal, tax: col1Val });
        }
      }

      offset += rows.length;
      if (rows.length < limit || (totalCount !== null && offset >= totalCount)) {
        break;
      }
    }

    if (brackets.length === 0) {
      throw new Error(`${year} yılı için Skattetabell ${tableNo} verisi henüz yayınlanmamış veya boş döndü.`);
    }

    brackets.sort((a, b) => a.from - b.from);
    const cache = loadCache();
    cache[String(year)] = {
      tableNo,
      syncedAt: new Date().toISOString(),
      brackets
    };
    saveCache(cache);
    return { year, count: brackets.length, syncedAt: cache[String(year)].syncedAt };
  }

  global.Skattetabell = {
    lookupTax,
    syncFromSkatteverket,
    getCachedYears,
    getYearMeta
  };
})(window);
