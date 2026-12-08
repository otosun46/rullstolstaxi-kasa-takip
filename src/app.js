/**
 * Rullstolstaxi Kasa & Semester Takip — Ana Uygulama
 */
(function () {
  const STATE_KEY = 'rullstolstaxi_kasa_state_v1';

  const fmtKr = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 0 });
  const fmtNum = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });

  function roundKr(val) {
    const r = Math.round(Number(val) || 0);
    return r === 0 ? 0 : r;
  }

  function formatKr(val) {
    return fmtKr.format(roundKr(val));
  }

  function formatSignedKr(val) {
    const r = roundKr(val);
    return `${r > 0 ? '+' : ''}${fmtKr.format(r)}`;
  }

  function parseMoneyInput(raw, allowNegative = false) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).trim();
    if (!s) return null;
    s = s.replace(/\u2212/g, '-').replace(/[\s\u00A0\u202F]+/g, '');
    const isNeg = allowNegative && s.startsWith('-');
    s = s.replace(/^[+-]+/, '');
    if (!s) return null;

    if (s.includes(',')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');
    }

    const num = Number(s);
    if (!Number.isFinite(num)) return null;
    const rounded = roundKr(isNeg ? -Math.abs(num) : Math.abs(num));
    return allowNegative ? rounded : Math.max(0, rounded);
  }

  function formatMoneyInputLive(input, allowNeg) {
    const raw = input.value;
    if (!raw) return;
    if (!/^-?[\d\s\u00A0\u202F]*$/.test(raw.replace(/\u2212/g, '-'))) return;

    const sel = input.selectionStart ?? raw.length;
    const before = raw.slice(0, sel).replace(/\u2212/g, '-');
    const tokensBefore = (before.match(allowNeg ? /[\d-]/g : /\d/g) || []).length;

    const normalized = raw.replace(/\u2212/g, '-').replace(/[\s\u00A0\u202F]+/g, '');
    if (allowNeg && normalized === '-') {
      input.value = '-';
      return;
    }
    const isNeg = allowNeg && normalized.startsWith('-');
    const digits = normalized.replace(/\D/g, '');
    if (!digits) {
      input.value = '';
      return;
    }
    const num = Number(digits) * (isNeg ? -1 : 1);
    const formatted = formatKr(num);
    if (formatted === raw) return;

    input.value = formatted;
    let seen = 0;
    let newPos = formatted.length;
    for (let i = 0; i < formatted.length; i++) {
      if (seen >= tokensBefore) {
        newPos = i;
        break;
      }
      const ch = formatted[i];
      if (/\d/.test(ch) || (allowNeg && (ch === '-' || ch === '\u2212'))) {
        seen++;
      }
    }
    if (tokensBefore === 0) newPos = 0;
    try {
      input.setSelectionRange(newPos, newPos);
    } catch {
      // ignore
    }
  }

  function bindMoneyInputs() {
    document.querySelectorAll('input[data-money-input]').forEach(input => {
      const allowNeg = input.dataset.allowNegative === '1';
      let focusParsed = null;

      input.addEventListener('focus', () => {
        focusParsed = parseMoneyInput(input.value, allowNeg);
      });

      input.addEventListener('input', () => {
        formatMoneyInputLive(input, allowNeg);
      });

      input.addEventListener('blur', () => {
        const parsed = parseMoneyInput(input.value, allowNeg);
        input.value = parsed !== null ? formatKr(parsed) : '';
        if (parsed !== focusParsed && input.closest('.month-config-card')) {
          focusParsed = parsed;
          saveMonthConfig();
        }
      });

      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && input.closest('.month-config-card')) {
          input.blur();
          return;
        }
        if (e.key === 'Backspace' && input.selectionStart === input.selectionEnd && input.selectionStart > 1) {
          const pos = input.selectionStart;
          if (/[\s\u00A0\u202F]/.test(input.value[pos - 1])) {
            e.preventDefault();
            input.value = input.value.slice(0, pos - 2) + input.value.slice(pos);
            try {
              input.setSelectionRange(pos - 2, pos - 2);
            } catch {
              // ignore
            }
            formatMoneyInputLive(input, allowNeg);
          }
        }
      });
    });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cloneSeed() {
    const base = window.SEED_DATA_2026 || window.DEFAULT_SEED;
    return JSON.parse(JSON.stringify(base));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.months) return parsed;
      }
    } catch {
      // ignore
    }
    const seed = cloneSeed();
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(seed));
    } catch {
      // ignore
    }
    return seed;
  }

  let syncPushTimer = null;
  function updateSyncBadge(status, label) {
    if (!els || !els.syncBadgeBtn) return;
    els.syncBadgeBtn.classList.remove('synced', 'syncing', 'error');
    if (status) els.syncBadgeBtn.classList.add(status);
    els.syncBadgeBtn.textContent = label;
  }

  function countStateEntries(st) {
    const months = (st && st.months) ? Object.values(st.months) : [];
    let monthsCount = 0;
    let entriesCount = 0;
    for (const m of months) {
      const len = Array.isArray(m.entries) ? m.entries.length : 0;
      if (len > 0 || (Number(m.kasaDiff) || 0) !== 0) monthsCount++;
      entriesCount += len;
    }
    return { monthsCount, entriesCount };
  }

  function saveState(nextState, skipRemoteSync = false) {
    nextState.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(nextState));
    } catch {
      showToast('Tarayıcı belleği dolu — lütfen JSON yedeği alın.');
    }

    if (!skipRemoteSync && window.GistSync) {
      const cfg = window.GistSync.loadConfig();
      const stats = countStateEntries(state);
      if (cfg.autoSync && window.GistSync.isConfigured(cfg) && stats.entriesCount > 0) {
        updateSyncBadge('syncing', '☁️ Kaydediliyor...');
        clearTimeout(syncPushTimer);
        syncPushTimer = setTimeout(async () => {
          try {
            await window.GistSync.pushToGist(cfg.token, cfg.gistId, state);
            updateSyncBadge('synced', '☁️ Senkronize');
          } catch (err) {
            updateSyncBadge('error', '☁️ Senkron Hatası');
            if (els.gistSyncMsg) els.gistSyncMsg.textContent = err.message;
          }
        }, 700);
      }
    }
  }

  let state = loadState();
  const nowDate = new Date();
  let activeYear = Math.max(2026, nowDate.getFullYear());
  let activeMonth = nowDate.getMonth() + 1;
  let activeTab = 'monthly';

  const els = {
    yearSelect: document.getElementById('yearSelect'),
    addYearBtn: document.getElementById('addYearBtn'),
    monthPills: document.getElementById('monthPills'),
    tabBtns: document.querySelectorAll('.tab-btn'),
    tabPanels: document.querySelectorAll('.tab-panel'),

    // Monthly KPIs
    kpiWorkedBadge: document.getElementById('kpiWorkedBadge'),
    kpiActualKasa: document.getElementById('kpiActualKasa'),
    kpiKasaSub: document.getElementById('kpiKasaSub'),
    radarFill: document.getElementById('radarFill'),
    radarProjectedText: document.getElementById('radarProjectedText'),
    radarNeededText: document.getElementById('radarNeededText'),

    kpiPctBadge: document.getElementById('kpiPctBadge'),
    kpiGrossPay: document.getElementById('kpiGrossPay'),
    kpiAfterVatSub: document.getElementById('kpiAfterVatSub'),
    kpiProjectedPaySub: document.getElementById('kpiProjectedPaySub'),

    kpiTaxBadge: document.getElementById('kpiTaxBadge'),
    kpiNetPay: document.getElementById('kpiNetPay'),
    kpiForeskattSub: document.getElementById('kpiForeskattSub'),
    kpiTaxSourceSub: document.getElementById('kpiTaxSourceSub'),

    kpiSemDeltaBadge: document.getElementById('kpiSemDeltaBadge'),
    kpiCumSemester: document.getElementById('kpiCumSemester'),
    kpiSemCarrySub: document.getElementById('kpiSemCarrySub'),
    kpiSemProjSub: document.getElementById('kpiSemProjSub'),

    // Monthly Config
    activeMonthTitle: document.getElementById('activeMonthTitle'),
    cfgRepairBonus: document.getElementById('cfgRepairBonus'),
    cfgMonthClosed: document.getElementById('cfgMonthClosed'),
    cfgPlannedDays: document.getElementById('cfgPlannedDays'),
    cfgForeskatt: document.getElementById('cfgForeskatt'),
    cfgOfficialKasa: document.getElementById('cfgOfficialKasa'),
    cfgDiffHint: document.getElementById('cfgDiffHint'),
    cfgLockedPct: document.getElementById('cfgLockedPct'),
    cfgManualTaxCheck: document.getElementById('cfgManualTaxCheck'),
    cfgTaxOverride: document.getElementById('cfgTaxOverride'),
    cfgMonthNote: document.getElementById('cfgMonthNote'),

    // Entry Form
    entryFormTitle: document.getElementById('entryFormTitle'),
    liveEntryPreview: document.getElementById('liveEntryPreview'),
    receiptCameraInput: document.getElementById('receiptCameraInput'),
    receiptFileInput: document.getElementById('receiptFileInput'),
    ocrModePill: document.getElementById('ocrModePill'),
    ocrStatusBar: document.getElementById('ocrStatusBar'),
    ocrThumb: document.getElementById('ocrThumb'),
    ocrStatusText: document.getElementById('ocrStatusText'),
    ocrStatusMeta: document.getElementById('ocrStatusMeta'),
    ocrRawDetails: document.getElementById('ocrRawDetails'),
    ocrRawText: document.getElementById('ocrRawText'),
    ocrRotateBtn: document.getElementById('ocrRotateBtn'),
    ocrCloseBtn: document.getElementById('ocrCloseBtn'),
    entryForm: document.getElementById('entryForm'),
    editEntryId: document.getElementById('editEntryId'),
    inDay: document.getElementById('inDay'),
    inStart: document.getElementById('inStart'),
    inSlut: document.getElementById('inSlut'),
    inTrafikKm: document.getElementById('inTrafikKm'),
    inBetaldaKm: document.getElementById('inBetaldaKm'),
    inKasa: document.getElementById('inKasa'),
    inApp: document.getElementById('inApp'),
    inNote: document.getElementById('inNote'),
    saveEntryBtn: document.getElementById('saveEntryBtn'),
    cancelEditBtn: document.getElementById('cancelEditBtn'),

    // Table
    tableSummaryMeta: document.getElementById('tableSummaryMeta'),
    entriesTableBody: document.getElementById('entriesTableBody'),
    entriesTableFoot: document.getElementById('entriesTableFoot'),

    // Annual
    annTotalKasa: document.getElementById('annTotalKasa'),
    annKdvSub: document.getElementById('annKdvSub'),
    annWorkedDays: document.getElementById('annWorkedDays'),
    annDailyAvgSub: document.getElementById('annDailyAvgSub'),
    annBetaldaPct: document.getElementById('annBetaldaPct'),
    annNetPaySub: document.getElementById('annNetPaySub'),
    annEndSemester: document.getElementById('annEndSemester'),
    annCarrySub: document.getElementById('annCarrySub'),
    kasaChartContainer: document.getElementById('kasaChartContainer'),
    semesterChartContainer: document.getElementById('semesterChartContainer'),
    annualTableTitle: document.getElementById('annualTableTitle'),
    annualTableBody: document.getElementById('annualTableBody'),
    annualTableFoot: document.getElementById('annualTableFoot'),

    // Settings
    taxSyncStatus: document.getElementById('taxSyncStatus'),
    syncTax2026Btn: document.getElementById('syncTax2026Btn'),
    syncTax2027Btn: document.getElementById('syncTax2027Btn'),
    taxSyncMsg: document.getElementById('taxSyncMsg'),
    setCarry2025: document.getElementById('setCarry2025'),
    setDefaultDays: document.getElementById('setDefaultDays'),
    setDefaultForeskatt: document.getElementById('setDefaultForeskatt'),
    setTargetKasa: document.getElementById('setTargetKasa'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    importJsonInput: document.getElementById('importJsonInput'),
    resetSeedBtn: document.getElementById('resetSeedBtn'),

    exportXlsxBtn: document.getElementById('exportXlsxBtn'),
    exportXlsxBtn2: document.getElementById('exportXlsxBtn2'),
    exportXlsxBtn3: document.getElementById('exportXlsxBtn3'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    exportCsvBtn2: document.getElementById('exportCsvBtn2'),
    syncBadgeBtn: document.getElementById('syncBadgeBtn'),
    gistToken: document.getElementById('gistToken'),
    toggleTokenVisBtn: document.getElementById('toggleTokenVisBtn'),
    gistId: document.getElementById('gistId'),
    gistAutoSync: document.getElementById('gistAutoSync'),
    gistCreateBtn: document.getElementById('gistCreateBtn'),
    gistPullBtn: document.getElementById('gistPullBtn'),
    gistPushBtn: document.getElementById('gistPushBtn'),
    gistClearBtn: document.getElementById('gistClearBtn'),
    gistSyncMsg: document.getElementById('gistSyncMsg'),
    ocrMode: document.getElementById('ocrMode'),
    ocrGeminiModel: document.getElementById('ocrGeminiModel'),
    ocrGeminiKey: document.getElementById('ocrGeminiKey'),
    toggleOcrKeyVisBtn: document.getElementById('toggleOcrKeyVisBtn'),
    ocrSaveBtn: document.getElementById('ocrSaveBtn'),
    ocrTestBtn: document.getElementById('ocrTestBtn'),
    ocrClearBtn: document.getElementById('ocrClearBtn'),
    ocrSettingsMsg: document.getElementById('ocrSettingsMsg'),
    toast: document.getElementById('toast')
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
  }

  function ensureMonthObj(year, month) {
    const key = window.TaxiCalc.monthKey(year, month);
    if (!state.months[key]) {
      state.months[key] = {
        plannedDays: state.settings.defaultPlannedDays || 25,
        kasaDiff: 0,
        repairBonus: false,
        lockedPct: null,
        foreskatt: state.settings.defaultForeskatt || 40000,
        taxOverride: null,
        monthNote: '',
        entries: []
      };
    }
    return state.months[key];
  }

  function getComputed() {
    return window.TaxiCalc.computeAllYears(state);
  }

  function renderYearSelect(computed) {
    const curVal = Number(activeYear);
    els.yearSelect.innerHTML = computed.years
      .map(y => `<option value="${y}" ${y === curVal ? 'selected' : ''}>${y}</option>`)
      .join('');
  }

  function renderMonthPills(yearData) {
    els.monthPills.innerHTML = yearData.months.map(m => {
      const isActive = m.month === activeMonth;
      const pctClass = m.actualPctInfo.final >= 37
        ? 'badge-green'
        : (m.actualPctInfo.final === 36 ? 'badge-accent' : 'badge-amber');
      const hasData = m.workedDays > 0 || m.kasaDiff !== 0;
      const kasaTxt = hasData ? `${formatKr(m.actualKasa)} kr` : '—';
      const wrench = m.repairBonus ? ' 🔧' : '';
      return `
        <button type="button" class="month-pill ${isActive ? 'active' : ''}" data-month="${m.month}">
          <div class="month-pill-top">
            <span>${escapeHtml(m.nameSv)}${wrench}</span>
            ${hasData ? `<span class="month-pill-pct ${pctClass}">%${m.actualPctInfo.final}</span>` : ''}
          </div>
          <div class="month-pill-kasa">${kasaTxt}</div>
        </button>
      `;
    }).join('');

    els.monthPills.querySelectorAll('.month-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        activeMonth = Number(btn.dataset.month);
        resetEntryForm();
        renderAll();
      });
    });
  }

  function renderMonthlyView(computed) {
    const yearData = computed.byYear[activeYear];
    const mCalc = yearData.months[activeMonth - 1];
    const rawMonth = state.months[mCalc.key] || {};
    const targetKasa = Number(state.settings.targetKasa || 120000);

    renderMonthPills(yearData);

    // KPI 1: Kasa & Radar
    els.kpiWorkedBadge.textContent = `${mCalc.workedDays} / ${mCalc.plannedDays} gün`;
    els.kpiActualKasa.textContent = `${formatKr(mCalc.actualKasa)} kr`;
    const diffRounded = roundKr(mCalc.kasaDiff);
    const diffLabel = diffRounded !== 0
      ? ` (Günlük: ${formatKr(mCalc.sumKasa)}, Fark: ${formatSignedKr(diffRounded)})`
      : '';
    els.kpiKasaSub.textContent = `Günlük ortalama: ${formatKr(mCalc.avgKasa)} kr${diffLabel}`;

    const fillPct = Math.min(100, Math.max(0, (mCalc.actualKasa / targetKasa) * 100));
    els.radarFill.style.width = `${fillPct.toFixed(1)}%`;
    els.radarProjectedText.textContent = `Ay sonu tahmin: ${formatKr(mCalc.projectedKasa)} kr`;
    if (mCalc.actualKasa >= targetKasa) {
      els.radarNeededText.textContent = `🎯 ${formatKr(targetKasa)} hedefi aşıldı (+${formatKr(mCalc.actualKasa - targetKasa)} kr)`;
      els.radarNeededText.className = 'pos';
    } else if (mCalc.remainingDays > 0) {
      els.radarNeededText.textContent = `Kalan ${mCalc.remainingDays} günde günlük ${formatKr(Math.ceil(mCalc.requiredDailyForTarget))} kr gerek`;
      els.radarNeededText.className = '';
    } else {
      els.radarNeededText.textContent = `${formatKr(targetKasa)} hedefe ${formatKr(mCalc.neededForTarget)} kr kaldı`;
      els.radarNeededText.className = '';
    }

    // KPI 2: Prosent & Hakediş
    let pctText = `%${mCalc.actualPctInfo.final}`;
    if (mCalc.actualPctInfo.isLocked) pctText += ' (Sabit)';
    else if (mCalc.repairBonus) pctText += ` (%${mCalc.actualPctInfo.base}+1 Tamir)`;
    els.kpiPctBadge.textContent = pctText;
    els.kpiPctBadge.className = `badge ${mCalc.actualPctInfo.final >= 37 ? 'badge-green' : mCalc.actualPctInfo.final === 36 ? 'badge-accent' : 'badge-amber'}`;
    els.kpiGrossPay.textContent = `${formatKr(mCalc.actualGrossPay)} kr`;
    els.kpiAfterVatSub.textContent = `KDV (%6) sonrası: ${formatKr(mCalc.actualAfterVat)} kr`;
    els.kpiProjectedPaySub.textContent = `Tahmini hakediş (%${mCalc.projectedPctInfo.final}): ${formatKr(mCalc.projectedGrossPay)} kr`;

    // KPI 3: Payroll & Tax
    els.kpiTaxBadge.textContent = mCalc.hasTaxOverride ? 'Manuel Vergi' : 'Skattetabell 33:1';
    els.kpiTaxBadge.className = `badge ${mCalc.hasTaxOverride ? 'badge-amber' : 'badge-info'}`;
    els.kpiNetPay.textContent = `${formatKr(mCalc.netPay)} kr`;
    els.kpiForeskattSub.textContent = `Föreskatt: ${formatKr(mCalc.foreskatt)} kr · Vergi: ${formatKr(mCalc.tax)} kr`;
    els.kpiTaxSourceSub.textContent = mCalc.hasTaxOverride
      ? `Manuel girildi (Tablo 33:1 karşılığı: ${formatKr(mCalc.taxLookup.tax)} kr)`
      : mCalc.taxLookup.source;

    // KPI 4: Semester
    if (mCalc.isInProgress) {
      const projCum = mCalc.cumulativeSemester + mCalc.projectedSemester;
      els.kpiSemDeltaBadge.textContent = `Tahmini: ${formatSignedKr(mCalc.projectedSemester)} kr`;
      els.kpiSemDeltaBadge.className = `badge ${roundKr(mCalc.projectedSemester) >= 0 ? 'badge-green' : 'badge-amber'}`;
      els.kpiCumSemester.textContent = `${formatKr(mCalc.cumulativeSemester)} kr`;
      els.kpiSemCarrySub.textContent = `Ay devam ediyor (${mCalc.workedDays}/${mCalc.plannedDays} gün) · Kesinleşmiş bakiye`;
      els.kpiSemProjSub.textContent = `Ay sonu tahmini toplam: ${formatKr(projCum)} kr`;
    } else if (mCalc.isFinalized) {
      const prevCum = mCalc.cumulativeSemester - mCalc.actualSemester;
      els.kpiSemDeltaBadge.textContent = `Bu ay: ${formatSignedKr(mCalc.actualSemester)} kr`;
      els.kpiSemDeltaBadge.className = `badge ${roundKr(mCalc.actualSemester) >= 0 ? 'badge-green' : 'badge-red'}`;
      els.kpiCumSemester.textContent = `${formatKr(mCalc.cumulativeSemester)} kr`;
      els.kpiSemCarrySub.textContent = `Önceki aydan devir: ${formatKr(prevCum)} kr`;
      els.kpiSemProjSub.textContent = `Ay kesinleşti · Tahmini katkı: ${formatSignedKr(mCalc.projectedSemester)} kr`;
    } else {
      els.kpiSemDeltaBadge.textContent = 'Bu ay: 0 kr';
      els.kpiSemDeltaBadge.className = 'badge badge-neutral';
      els.kpiCumSemester.textContent = `${formatKr(mCalc.cumulativeSemester)} kr`;
      els.kpiSemCarrySub.textContent = `Önceki aydan devir: ${formatKr(mCalc.cumulativeSemester)} kr`;
      els.kpiSemProjSub.textContent = 'Kayıt girildiğinde ay sonu tahmini hesaplanır';
    }

    // Config Inputs
    els.activeMonthTitle.textContent = `${mCalc.nameTr} ${activeYear} — Ayarlar`;
    els.cfgRepairBonus.checked = Boolean(mCalc.repairBonus);
    els.cfgMonthClosed.checked = Boolean(mCalc.isFinalized);
    els.cfgPlannedDays.value = mCalc.plannedDays;
    els.cfgForeskatt.value = formatKr(mCalc.foreskatt);
    if (mCalc.hasOfficialKasa || mCalc.kasaDiff !== 0) {
      els.cfgOfficialKasa.value = formatKr(mCalc.actualKasa);
    } else {
      els.cfgOfficialKasa.value = '';
    }
    if (diffRounded !== 0) {
      els.cfgDiffHint.textContent = `Fark: ${formatSignedKr(diffRounded)} kr`;
      els.cfgDiffHint.className = `badge ${diffRounded > 0 ? 'badge-green' : 'badge-amber'}`;
    } else {
      els.cfgDiffHint.textContent = 'Fark: 0 kr';
      els.cfgDiffHint.className = 'badge badge-neutral';
    }
    els.cfgLockedPct.value = mCalc.lockedPct !== null ? String(mCalc.lockedPct) : '';
    els.cfgManualTaxCheck.checked = mCalc.hasTaxOverride;
    els.cfgTaxOverride.disabled = !mCalc.hasTaxOverride;
    els.cfgTaxOverride.value = formatKr(mCalc.tax);
    els.cfgMonthNote.value = mCalc.monthNote || '';

    // Table
    const entries = Array.isArray(rawMonth.entries) ? [...rawMonth.entries] : [];
    entries.sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));

    const avgDurStr = window.TaxiCalc.formatDuration(mCalc.avgMinutes);
    els.tableSummaryMeta.textContent = `${entries.length} kayıt · ${fmtNum.format(mCalc.sumTrafikKm)} trafik km · ${fmtNum.format(mCalc.sumBetaldaKm)} betalda km · Ort. süre: ${avgDurStr}`;

    if (entries.length === 0) {
      els.entriesTableBody.innerHTML = `
        <tr>
          <td colspan="11" class="muted" style="text-align:center; padding: 24px;">
            Bu ay için henüz sürüş kaydı yok. Yukarıdaki formdan günlük taksimetre raporunuzu ekleyebilirsiniz.
          </td>
        </tr>
      `;
      els.entriesTableFoot.innerHTML = '';
    } else {
      els.entriesTableBody.innerHTML = entries.map(e => {
        const tKm = Number(e.trafikKm) || 0;
        const bKm = Number(e.betaldaKm) || 0;
        const bPct = tKm > 0 ? (bKm * 100) / tKm : 0;
        const durMins = window.TaxiCalc.calcDurationMinutes(e.startTid, e.slutTid);
        const durStr = window.TaxiCalc.formatDuration(durMins);
        const pctBadge = bPct >= 50 ? 'badge-green' : (bPct >= 40 ? 'badge-accent' : 'badge-amber');
        return `
          <tr>
            <td><strong>${escapeHtml(e.day)}</strong></td>
            <td>${escapeHtml(e.startTid || '—')}</td>
            <td>${escapeHtml(e.slutTid || '—')}</td>
            <td>${escapeHtml(durStr)}</td>
            <td class="num">${fmtNum.format(tKm)}</td>
            <td class="num">${fmtNum.format(bKm)}</td>
            <td class="num"><span class="badge ${pctBadge}">${bPct.toFixed(1)}%</span></td>
            <td class="num"><strong>${formatKr(e.kasa)}</strong></td>
            <td class="num">${Number(e.app) ? formatKr(e.app) : '—'}</td>
            <td>${escapeHtml(e.note || '')}</td>
            <td class="actions-col">
              <div class="row-actions">
                <button type="button" class="icon-btn edit" data-id="${escapeHtml(e.id)}">Düzenle</button>
                <button type="button" class="icon-btn del" data-id="${escapeHtml(e.id)}">Sil</button>
              </div>
            </td>
          </tr>
        `;
      }).join('');

      els.entriesTableFoot.innerHTML = `
        <tr>
          <td>Toplam (${mCalc.workedDays} gün)</td>
          <td colspan="2">Ortalama / Gün</td>
          <td>${escapeHtml(avgDurStr)}</td>
          <td class="num">${fmtNum.format(mCalc.sumTrafikKm)}</td>
          <td class="num">${fmtNum.format(mCalc.sumBetaldaKm)}</td>
          <td class="num">${mCalc.avgBetaldaPct.toFixed(1)}%</td>
          <td class="num">${formatKr(mCalc.sumKasa)} kr</td>
          <td class="num">${mCalc.sumApp ? formatKr(mCalc.sumApp) : '—'}</td>
          <td colspan="2">Ort. Kasa: ${formatKr(mCalc.avgKasa)} kr/gün</td>
        </tr>
      `;
    }

    // Suggest next day number if not editing
    if (!els.editEntryId.value) {
      const maxDay = entries.reduce((mx, item) => Math.max(mx, Number(item.day) || 0), 0);
      els.inDay.value = Math.min(31, maxDay + 1);
    }
  }

  function renderAnnualView(computed) {
    const yearData = computed.byYear[activeYear];
    const t = yearData.totals;

    els.annTotalKasa.textContent = `${formatKr(t.kasa)} kr`;
    els.annKdvSub.textContent = `KDV sonrası: ${formatKr(t.afterVat)} kr · Hakediş: ${formatKr(t.grossPay)} kr`;
    els.annWorkedDays.textContent = `${t.workedDays} gün`;
    els.annDailyAvgSub.textContent = `Günlük ortalama: ${formatKr(t.avgDailyKasa)} kr (${t.activeMonths} aktif ay)`;
    els.annBetaldaPct.textContent = `${t.avgBetaldaPct.toFixed(1)}%`;
    els.annNetPaySub.textContent = `Toplam Ele Geçen: ${formatKr(t.netPay)} kr`;
    els.annEndSemester.textContent = `${formatKr(yearData.endCarry)} kr`;
    els.annCarrySub.textContent = `${activeYear - 1} devri: ${formatKr(yearData.startCarry)} kr (${formatSignedKr(t.semesterDelta)} kr bu yıl)`;

    els.annualTableTitle.textContent = `${activeYear} Yıllık Özet & Semester Raporu`;

    els.annualTableBody.innerHTML = `
      <tr>
        <td><strong>${activeYear - 1} Yılından Devir</strong></td>
        <td colspan="11" class="muted">Önceki yıldan aktarılan bakiye</td>
        <td class="num"><strong>${formatKr(yearData.startCarry)} kr</strong></td>
      </tr>
    ` + yearData.months.map(m => {
      const active = m.workedDays > 0 || m.kasaDiff !== 0;
      const semText = m.isFinalized
        ? formatSignedKr(m.actualSemester)
        : (m.isInProgress ? `Tahmini: ${formatSignedKr(m.projectedSemester)}` : '—');
      const semClass = m.isFinalized
        ? (roundKr(m.actualSemester) >= 0 ? 'pos' : 'neg')
        : 'muted';
      const diffR = roundKr(m.kasaDiff);
      return `
        <tr class="${active ? '' : 'muted'}">
          <td><strong>${escapeHtml(m.nameTr)}</strong>${m.repairBonus ? ' 🔧' : ''}</td>
          <td class="num">${m.workedDays || '—'}</td>
          <td class="num">${active ? formatKr(m.sumKasa) : '—'}</td>
          <td class="num">${diffR ? formatSignedKr(diffR) : '—'}</td>
          <td class="num">${active ? formatKr(m.actualKasa) : '—'}</td>
          <td class="num">${active ? formatKr(m.actualAfterVat) : '—'}</td>
          <td class="num">${active ? '%' + m.actualPctInfo.final : '—'}</td>
          <td class="num">${active ? formatKr(m.actualGrossPay) : '—'}</td>
          <td class="num">${m.isFinalized ? formatKr(m.foreskatt) : '—'}</td>
          <td class="num">${m.isFinalized ? formatKr(m.tax) : '—'}</td>
          <td class="num">${m.isFinalized ? formatKr(m.netPay) : '—'}</td>
          <td class="num ${semClass}">${semText}</td>
          <td class="num"><strong>${formatKr(m.cumulativeSemester)}</strong></td>
        </tr>
      `;
    }).join('');

    els.annualTableFoot.innerHTML = `
      <tr>
        <td>${activeYear} TOPLAM</td>
        <td class="num">${t.workedDays}</td>
        <td class="num" colspan="2"></td>
        <td class="num">${formatKr(t.kasa)} kr</td>
        <td class="num">${formatKr(t.afterVat)}</td>
        <td class="num">—</td>
        <td class="num">${formatKr(t.grossPay)}</td>
        <td class="num">${formatKr(t.foreskatt)}</td>
        <td class="num">${formatKr(t.tax)}</td>
        <td class="num">${formatKr(t.netPay)}</td>
        <td class="num ${roundKr(t.semesterDelta) >= 0 ? 'pos' : 'neg'}">${formatSignedKr(t.semesterDelta)}</td>
        <td class="num">${formatKr(yearData.endCarry)} kr</td>
      </tr>
    `;

    renderCharts(yearData);
  }

  function renderCharts(yearData) {
    const target = Number(state.settings.targetKasa || 120000);
    const months = yearData.months;
    const W = 560;
    const H = 220;
    const padL = 46;
    const padR = 14;
    const padT = 16;
    const padB = 28;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    // 1. Bar chart (Monthly Kasa)
    const maxKasa = Math.max(target * 1.15, ...months.map(m => m.actualKasa));
    const barW = (chartW / 12) * 0.68;
    const step = chartW / 12;
    const yTarget = padT + chartH - (target / maxKasa) * chartH;

    const barsSvg = months.map((m, i) => {
      const val = m.actualKasa;
      const bh = (val / maxKasa) * chartH;
      const x = padL + i * step + (step - barW) / 2;
      const y = padT + chartH - bh;
      const color = val >= target ? '#22c55e' : (val >= 110000 ? '#38bdf8' : '#f59e0b');
      const shortName = m.nameSv.slice(0, 3);
      return `
        <g>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, bh).toFixed(1)}" rx="4" fill="${val > 0 ? color : '#1e293b'}">
            <title>${m.nameTr}: ${formatKr(val)} kr</title>
          </rect>
          <text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#94a3b8" font-size="10">${shortName}</text>
        </g>
      `;
    }).join('');

    els.kasaChartContainer.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}">
        <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="#334155" />
        <line x1="${padL}" y1="${yTarget.toFixed(1)}" x2="${W - padR}" y2="${yTarget.toFixed(1)}" stroke="#22c55e" stroke-dasharray="4 4" stroke-width="1.5" />
        <text x="${padL - 5}" y="${(yTarget + 3).toFixed(1)}" text-anchor="end" fill="#86efac" font-size="10">120k</text>
        <text x="${padL - 5}" y="${padT + 8}" text-anchor="end" fill="#94a3b8" font-size="10">${Math.round(maxKasa / 1000)}k</text>
        ${barsSvg}
      </svg>
    `;

    // 2. Cumulative Semester Chart
    const vals = [yearData.startCarry, ...months.map(m => m.cumulativeSemester)];
    const minV = Math.min(0, ...vals);
    const maxV = Math.max(10000, ...vals);
    const span = Math.max(1, maxV - minV);
    const ptStep = chartW / (vals.length - 1);

    const points = vals.map((v, idx) => {
      const x = padL + idx * ptStep;
      const y = padT + chartH - ((v - minV) / span) * chartH;
      return { x, y, v, label: idx === 0 ? 'Devir' : months[idx - 1].nameSv.slice(0, 3) };
    });

    const polyPoints = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const yZero = padT + chartH - ((0 - minV) / span) * chartH;

    els.semesterChartContainer.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}">
        <line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${W - padR}" y2="${yZero.toFixed(1)}" stroke="#475569" stroke-dasharray="3 3" />
        <text x="${padL - 5}" y="${(yZero + 3).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">0</text>
        <text x="${padL - 5}" y="${padT + 8}" text-anchor="end" fill="#94a3b8" font-size="10">${Math.round(maxV / 1000)}k</text>
        <polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="${polyPoints}" />
        ${points.map(p => `
          <g>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${p.v >= 0 ? '#38bdf8' : '#ef4444'}">
              <title>${p.label}: ${formatKr(p.v)} kr</title>
            </circle>
            <text x="${p.x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#94a3b8" font-size="9">${p.label}</text>
          </g>
        `).join('')}
      </svg>
    `;
  }

  function renderSettingsView() {
    els.setCarry2025.value = formatKr(state.carryOver2025 ?? 20582);
    els.setDefaultDays.value = state.settings.defaultPlannedDays ?? 25;
    els.setDefaultForeskatt.value = formatKr(state.settings.defaultForeskatt ?? 40000);
    els.setTargetKasa.value = formatKr(state.settings.targetKasa ?? 120000);

    const m2026 = window.Skattetabell.getYearMeta(2026);
    const m2027 = window.Skattetabell.getYearMeta(2027);
    els.taxSyncStatus.innerHTML = `
      <div class="tax-sync-item">
        <span><strong>2026 Skattetabell 33:1</strong></span>
        <span class="badge ${m2026 ? 'badge-green' : 'badge-accent'}">
          ${m2026 ? `Resmi Tam Tablo İndirildi (${m2026.count} aralık)` : 'Yerleşik Doğrulanmış Noktalar Aktif'}
        </span>
      </div>
      <div class="tax-sync-item">
        <span><strong>2027 Skattetabell 33:1</strong></span>
        <span class="badge ${m2027 ? 'badge-green' : 'badge-neutral'}">
          ${m2027 ? `Resmi Tam Tablo İndirildi (${m2027.count} aralık)` : 'Henüz Senkron Edilmedi (2026 referans alınır)'}
        </span>
      </div>
    `;

    if (window.GistSync) {
      const cfg = window.GistSync.loadConfig();
      if (document.activeElement !== els.gistToken) els.gistToken.value = cfg.token;
      if (document.activeElement !== els.gistId) els.gistId.value = cfg.gistId;
      els.gistAutoSync.checked = cfg.autoSync;
      if (window.GistSync.isConfigured(cfg)) {
        updateSyncBadge('synced', '☁️ Senkronize');
        if (cfg.lastSyncAt && !els.gistSyncMsg.textContent) {
          els.gistSyncMsg.textContent = `Son senkron: ${new Date(cfg.lastSyncAt).toLocaleString('tr-TR')}`;
        }
      } else {
        updateSyncBadge('', '☁️ Bağlı Değil');
      }
    }

    if (window.ReceiptOcr && els.ocrMode) {
      const ocfg = window.ReceiptOcr.loadConfig();
      if (document.activeElement !== els.ocrMode) els.ocrMode.value = ocfg.mode;
      if (document.activeElement !== els.ocrGeminiModel) els.ocrGeminiModel.value = ocfg.model;
      if (document.activeElement !== els.ocrGeminiKey) els.ocrGeminiKey.value = ocfg.apiKey;
      updateOcrModePill(ocfg);
    }
  }

  function updateOcrModePill(ocfg) {
    if (!els.ocrModePill) return;
    const cfg = ocfg || (window.ReceiptOcr ? window.ReceiptOcr.loadConfig() : { mode: 'local', apiKey: '' });
    if (cfg.mode === 'gemini') {
      if (cfg.apiKey) {
        els.ocrModePill.textContent = '🤖 Gemini AI';
        els.ocrModePill.className = 'badge badge-green ocr-mode-pill';
      } else {
        els.ocrModePill.textContent = '⚠️ AI Anahtarı Yok';
        els.ocrModePill.className = 'badge badge-amber ocr-mode-pill';
      }
    } else if (cfg.mode === 'local') {
      els.ocrModePill.textContent = '🔍 Yerel OCR';
      els.ocrModePill.className = 'badge badge-info ocr-mode-pill';
    } else {
      if (cfg.apiKey) {
        els.ocrModePill.textContent = '🤖 Hibrit (AI)';
        els.ocrModePill.className = 'badge badge-green ocr-mode-pill';
      } else {
        els.ocrModePill.textContent = '🔍 Hibrit (Yerel)';
        els.ocrModePill.className = 'badge badge-info ocr-mode-pill';
      }
    }
  }

  function renderAll() {
    const computed = getComputed();
    renderYearSelect(computed);
    renderMonthlyView(computed);
    renderAnnualView(computed);
    renderSettingsView();
  }

  function updateLiveEntryPreview() {
    const dur = window.TaxiCalc.calcDurationMinutes(els.inStart.value, els.inSlut.value);
    const tKm = Number(els.inTrafikKm.value) || 0;
    const bKm = Number(els.inBetaldaKm.value) || 0;
    const pct = tKm > 0 ? ((bKm * 100) / tKm).toFixed(1) : '0.0';
    els.liveEntryPreview.innerHTML = `
      <span>Süre: <strong>${escapeHtml(window.TaxiCalc.formatDuration(dur))}</strong></span>
      <span>Betalda %: <strong>${pct}%</strong></span>
    `;
  }

  function resetEntryForm() {
    els.editEntryId.value = '';
    els.entryFormTitle.textContent = 'Günlük Taksimetre Raporu Ekle';
    els.saveEntryBtn.textContent = 'Kaydet';
    els.cancelEditBtn.classList.add('hidden');
    els.inStart.value = '';
    els.inSlut.value = '';
    els.inTrafikKm.value = '';
    els.inBetaldaKm.value = '';
    els.inKasa.value = '';
    els.inApp.value = '';
    els.inNote.value = '';
    if (els.ocrStatusBar) els.ocrStatusBar.classList.add('hidden');
    updateLiveEntryPreview();
  }

  // Event Listeners
  els.tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      els.tabBtns.forEach(b => b.classList.toggle('active', b === btn));
      els.tabPanels.forEach(p => p.classList.toggle('active', p.id === `tab-${activeTab}`));
    });
  });

  els.yearSelect.addEventListener('change', () => {
    activeYear = Number(els.yearSelect.value);
    resetEntryForm();
    renderAll();
  });

  els.addYearBtn.addEventListener('click', () => {
    const computed = getComputed();
    const maxY = Math.max(...computed.years);
    const input = prompt('Eklemek istediğiniz yıl:', String(maxY + 1));
    const y = Number(input);
    if (!Number.isInteger(y) || y < 2020 || y > 2100) return;
    if (!Array.isArray(state.years)) state.years = [2026, 2027];
    if (!state.years.includes(y)) state.years.push(y);
    activeYear = y;
    activeMonth = 1;
    saveState(state);
    renderAll();
    showToast(`${y} yılı eklendi.`);
  });

  // Monthly config bindings
  function saveMonthConfig() {
    const m = ensureMonthObj(activeYear, activeMonth);
    m.repairBonus = els.cfgRepairBonus.checked;
    m.monthClosed = els.cfgMonthClosed.checked;
    m.plannedDays = Math.max(1, Number(els.cfgPlannedDays.value) || 25);
    m.foreskatt = Math.max(0, parseMoneyInput(els.cfgForeskatt.value) ?? 0);
    const parsedOfficial = parseMoneyInput(els.cfgOfficialKasa.value);
    if (parsedOfficial !== null) {
      m.officialKasa = Math.max(0, parsedOfficial);
      m.kasaDiff = 0;
    } else {
      m.officialKasa = null;
      m.kasaDiff = 0;
    }
    m.lockedPct = els.cfgLockedPct.value ? Number(els.cfgLockedPct.value) : null;
    m.taxOverride = els.cfgManualTaxCheck.checked ? Math.max(0, parseMoneyInput(els.cfgTaxOverride.value) ?? 0) : null;
    m.monthNote = els.cfgMonthNote.value || '';
    saveState(state);
    renderAll();
  }

  [els.cfgRepairBonus, els.cfgMonthClosed, els.cfgPlannedDays, els.cfgLockedPct, els.cfgManualTaxCheck, els.cfgMonthNote]
    .forEach(el => el.addEventListener('change', saveMonthConfig));

  document.querySelectorAll('.preset-btn[data-foreskatt]').forEach(btn => {
    btn.addEventListener('click', () => {
      els.cfgForeskatt.value = formatKr(btn.dataset.foreskatt);
      saveMonthConfig();
    });
  });

  document.querySelectorAll('.chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const note = btn.dataset.note;
      els.inNote.value = els.inNote.value ? `${els.inNote.value}, ${note}` : note;
    });
  });

  [els.inStart, els.inSlut, els.inTrafikKm, els.inBetaldaKm].forEach(el => {
    el.addEventListener('input', updateLiveEntryPreview);
  });

  els.entryForm.addEventListener('submit', e => {
    e.preventDefault();
    const m = ensureMonthObj(activeYear, activeMonth);
    const day = Number(els.inDay.value);
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      showToast('Geçerli bir gün (1-31) girin.');
      return;
    }

    const kasaVal = parseMoneyInput(els.inKasa.value);
    if (kasaVal === null || kasaVal < 0) {
      showToast('Geçerli bir kasa tutarı girin.');
      els.inKasa.focus();
      return;
    }
    const appVal = parseMoneyInput(els.inApp.value) ?? 0;

    const payload = {
      id: els.editEntryId.value || `${window.TaxiCalc.monthKey(activeYear, activeMonth)}-${Date.now()}`,
      day,
      startTid: els.inStart.value || '',
      slutTid: els.inSlut.value || '',
      trafikKm: Number(els.inTrafikKm.value) || 0,
      betaldaKm: Number(els.inBetaldaKm.value) || 0,
      kasa: kasaVal,
      app: appVal,
      note: els.inNote.value.trim()
    };

    if (els.editEntryId.value) {
      const idx = m.entries.findIndex(item => item.id === els.editEntryId.value);
      if (idx >= 0) m.entries[idx] = payload;
      showToast(`${day}. gün kaydı güncellendi.`);
    } else {
      m.entries.push(payload);
      showToast(`${day}. gün kaydı eklendi.`);
    }

    saveState(state);
    resetEntryForm();
    renderAll();
  });

  els.cancelEditBtn.addEventListener('click', resetEntryForm);

  els.entriesTableBody.addEventListener('click', e => {
    const editBtn = e.target.closest('.edit');
    const delBtn = e.target.closest('.del');
    const m = ensureMonthObj(activeYear, activeMonth);

    if (editBtn) {
      const item = m.entries.find(x => x.id === editBtn.dataset.id);
      if (!item) return;
      els.editEntryId.value = item.id;
      els.inDay.value = item.day;
      els.inStart.value = item.startTid || '';
      els.inSlut.value = item.slutTid || '';
      els.inTrafikKm.value = item.trafikKm || '';
      els.inBetaldaKm.value = item.betaldaKm || '';
      els.inKasa.value = item.kasa ? formatKr(item.kasa) : '';
      els.inApp.value = item.app ? formatKr(item.app) : '';
      els.inNote.value = item.note || '';
      els.entryFormTitle.textContent = `${item.day}. Gün Kaydını Düzenle`;
      els.saveEntryBtn.textContent = 'Güncelle';
      els.cancelEditBtn.classList.remove('hidden');
      updateLiveEntryPreview();
      els.inKasa.focus();
    } else if (delBtn) {
      const id = delBtn.dataset.id;
      const item = m.entries.find(x => x.id === id);
      if (!item) return;
      if (!confirm(`${item.day}. gün kaydını silmek istediğinize emin misiniz?`)) return;
      m.entries = m.entries.filter(x => x.id !== id);
      saveState(state);
      renderAll();
      showToast('Kayıt silindi.');
    }
  });

  // Tax Sync
  async function handleTaxSync(year) {
    els.taxSyncMsg.textContent = `${year} yılı Skattetabell 33 verisi Skatteverket'ten çekiliyor...`;
    try {
      const res = await window.Skattetabell.syncFromSkatteverket(year, 33);
      els.taxSyncMsg.textContent = `Başarılı: ${res.year} yılı için ${res.count} vergi aralığı indirildi ve kaydedildi.`;
      renderAll();
      showToast(`${year} Skattetabell 33:1 güncellendi!`);
    } catch (err) {
      els.taxSyncMsg.textContent = `Uyarı: ${err.message}`;
    }
  }

  els.syncTax2026Btn.addEventListener('click', () => handleTaxSync(2026));
  els.syncTax2027Btn.addEventListener('click', () => handleTaxSync(2027));

  // Settings Save
  els.saveSettingsBtn.addEventListener('click', () => {
    state.carryOver2025 = parseMoneyInput(els.setCarry2025.value, true) ?? 0;
    state.settings.defaultPlannedDays = Math.max(1, Number(els.setDefaultDays.value) || 25);
    state.settings.defaultForeskatt = Math.max(0, parseMoneyInput(els.setDefaultForeskatt.value) ?? 40000);
    state.settings.targetKasa = Math.max(1000, parseMoneyInput(els.setTargetKasa.value) ?? 120000);
    saveState(state);
    renderAll();
    showToast('Genel ayarlar kaydedildi.');
  });

  // JSON Backup & Restore
  els.exportJsonBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rullstolstaxi_yedek_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  });

  els.importJsonInput.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object' || !parsed.months) {
          throw new Error('Geçersiz yedek formatı');
        }
        state = parsed;
        saveState(state);
        renderAll();
        showToast('JSON yedeği başarıyla yüklendi.');
      } catch (err) {
        alert('Yedek dosyası okunamadı: ' + err.message);
      }
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  });

  els.resetSeedBtn.addEventListener('click', () => {
    if (!confirm('Tüm değişiklikler silinip Surus_Bilgileri_2026.xlsm dosyasındaki orijinal 2026 verilerine dönülecek. Emin misiniz?')) return;
    state = cloneSeed();
    activeYear = 2026;
    activeMonth = 11;
    saveState(state);
    renderAll();
    showToast('Orijinal 2026 verileri geri yüklendi.');
  });

  // Excel & CSV Export
  async function handleExportXlsx() {
    try {
      const computed = getComputed();
      const yearData = computed.byYear[activeYear];
      await window.XlsxExport.exportYearToXlsx(yearData, state.months);
      showToast(`Surus_Bilgileri_${activeYear}.xlsx indirildi.`);
    } catch (err) {
      alert('Excel dosyası oluşturulamadı: ' + (err && err.message ? err.message : err));
    }
  }

  function handleExportCsv() {
    const computed = getComputed();
    const yearData = computed.byYear[activeYear];
    window.XlsxExport.exportYearToCsv(yearData, state.months);
    showToast(`Surus_Bilgileri_${activeYear}.csv indirildi.`);
  }

  [els.exportXlsxBtn, els.exportXlsxBtn2, els.exportXlsxBtn3].forEach(btn => {
    btn.addEventListener('click', handleExportXlsx);
  });
  [els.exportCsvBtn, els.exportCsvBtn2].forEach(btn => {
    btn.addEventListener('click', handleExportCsv);
  });

  // GitHub Gist Sync Controls
  function switchToTab(tabName) {
    activeTab = tabName;
    els.tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
    els.tabPanels.forEach(p => p.classList.toggle('active', p.id === `tab-${tabName}`));
  }

  els.syncBadgeBtn.addEventListener('click', () => {
    switchToTab('settings');
    els.gistToken.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  els.toggleTokenVisBtn.addEventListener('click', () => {
    const isPwd = els.gistToken.type === 'password';
    els.gistToken.type = isPwd ? 'text' : 'password';
    els.toggleTokenVisBtn.textContent = isPwd ? 'Gizle' : 'Göster';
  });

  function saveGistInputsToCfg() {
    const cfg = window.GistSync.loadConfig();
    cfg.token = els.gistToken.value.trim();
    cfg.gistId = els.gistId.value.trim();
    cfg.autoSync = els.gistAutoSync.checked;
    window.GistSync.saveConfig(cfg);
    return cfg;
  }

  els.gistAutoSync.addEventListener('change', () => {
    saveGistInputsToCfg();
    renderSettingsView();
  });

  els.gistCreateBtn.addEventListener('click', async () => {
    const token = els.gistToken.value.trim();
    if (!token) {
      els.gistSyncMsg.textContent = 'Lütfen önce GitHub Token yapıştırın.';
      return;
    }
    const localStats = countStateEntries(state);
    if (localStats.entriesCount === 0 && !confirm('Bu cihazda şu an 0 sürüş kaydı var! Verileriniz PC\'deki yerel dosyada ise önce oradan oluşturun. Yine de boş Gist oluşturulsun mu?')) {
      return;
    }
    if (els.gistId.value.trim() && !confirm('Mevcut Gist ID yerine sıfırdan yeni bir Gizli Gist oluşturulacak. Devam edilsin mi?')) {
      return;
    }
    els.gistSyncMsg.textContent = 'Gizli Gist oluşturuluyor...';
    updateSyncBadge('syncing', '☁️ Oluşturuluyor...');
    try {
      const res = await window.GistSync.createSecretGist(token, state);
      els.gistId.value = res.gistId;
      state.updatedAt = res.state.updatedAt;
      saveState(state, true);
      els.gistSyncMsg.textContent = `Gizli Gist oluşturuldu (${localStats.monthsCount} ay, ${localStats.entriesCount} kayıt)! Gist ID: ${res.gistId}`;
      updateSyncBadge('synced', '☁️ Senkronize');
      showToast('Gizli Gist oluşturuldu ve veriler yüklendi!');
    } catch (err) {
      updateSyncBadge('error', '☁️ Hata');
      els.gistSyncMsg.textContent = err.message;
    }
  });

  els.gistPullBtn.addEventListener('click', async () => {
    const cfg = saveGistInputsToCfg();
    els.gistSyncMsg.textContent = 'Buluttan veriler çekiliyor...';
    updateSyncBadge('syncing', '☁️ Çekiliyor...');
    try {
      const res = await window.GistSync.pullFromGist(cfg.token, cfg.gistId);
      const stats = countStateEntries(res.state);
      state = res.state;
      saveState(state, true);
      renderAll();
      els.gistSyncMsg.textContent = `Buluttan çekildi: ${stats.monthsCount} ay, ${stats.entriesCount} sürüş kaydı (${new Date().toLocaleTimeString('tr-TR')}).`;
      updateSyncBadge('synced', '☁️ Senkronize');
      showToast(`Buluttan ${stats.entriesCount} kayıt alındı.`);
    } catch (err) {
      updateSyncBadge('error', '☁️ Hata');
      els.gistSyncMsg.textContent = err.message;
    }
  });

  els.gistPushBtn.addEventListener('click', async () => {
    const cfg = saveGistInputsToCfg();
    const localStats = countStateEntries(state);
    if (localStats.entriesCount === 0 && !confirm('Dikkat: Bu cihazda 0 sürüş kaydı var! Buluttaki verinin üzerine boş veri yazmak istediğinize emin misiniz?')) {
      return;
    }
    els.gistSyncMsg.textContent = 'Buluta gönderiliyor...';
    updateSyncBadge('syncing', '☁️ Gönderiliyor...');
    try {
      const res = await window.GistSync.pushToGist(cfg.token, cfg.gistId, state);
      state.updatedAt = res.updatedAt;
      saveState(state, true);
      els.gistSyncMsg.textContent = `Buluta gönderildi: ${localStats.monthsCount} ay, ${localStats.entriesCount} sürüş kaydı (${new Date().toLocaleTimeString('tr-TR')}).`;
      updateSyncBadge('synced', '☁️ Senkronize');
      showToast('Veriler buluta kaydedildi.');
    } catch (err) {
      updateSyncBadge('error', '☁️ Hata');
      els.gistSyncMsg.textContent = err.message;
    }
  });

  els.gistClearBtn.addEventListener('click', () => {
    if (!confirm('Bu cihazdaki GitHub Token ve Gist bağlantısı silinecek (verileriniz cihazda kalır). Emin misiniz?')) return;
    window.GistSync.clearConfig();
    els.gistToken.value = '';
    els.gistId.value = '';
    els.gistSyncMsg.textContent = 'Bağlantı bu cihazdan kaldırıldı.';
    updateSyncBadge('', '☁️ Bağlı Değil');
    renderSettingsView();
  });

  // Receipt OCR Controls & Scanning Flow
  let lastReceiptFile = null;
  let lastReceiptRotation = 0;

  function flashOcrFilled(inputs) {
    inputs.forEach(el => {
      if (!el) return;
      el.classList.remove('ocr-filled');
      void el.offsetWidth;
      el.classList.add('ocr-filled');
    });
  }

  async function handleReceiptFile(file, rotationDeg = 0) {
    if (!file || !window.ReceiptOcr) return;
    lastReceiptFile = file;
    lastReceiptRotation = ((Number(rotationDeg) || 0) % 360 + 360) % 360;

    els.ocrStatusBar.classList.remove('hidden', 'ocr-error', 'ocr-success');
    els.ocrStatusBar.classList.add('ocr-loading');
    els.ocrThumb.classList.add('hidden');
    els.ocrRawDetails.classList.add('hidden');
    if (els.ocrRotateBtn) els.ocrRotateBtn.classList.add('hidden');
    els.ocrStatusText.textContent = 'Fiş hazırlanıyor...';
    els.ocrStatusMeta.textContent = 'Fotoğraf işleniyor, lütfen bekleyin.';

    try {
      const res = await window.ReceiptOcr.scanReceipt(file, msg => {
        els.ocrStatusText.textContent = msg;
      }, { rotationDeg: lastReceiptRotation });

      lastReceiptRotation = res.appliedRotation ?? lastReceiptRotation;
      if (els.ocrRotateBtn) els.ocrRotateBtn.classList.remove('hidden');

      if (res.previewDataUrl) {
        els.ocrThumb.src = res.previewDataUrl;
        els.ocrThumb.classList.remove('hidden');
      }

      // Fişteki tarih farklı bir ay/yıl ise (düzenleme modunda değilken) o aya geç
      let switchedLabel = '';
      if (!els.editEntryId.value && res.year && res.month && (res.year !== activeYear || res.month !== activeMonth)) {
        if (!Array.isArray(state.years)) state.years = [2026, 2027];
        if (!state.years.includes(res.year)) state.years.push(res.year);
        activeYear = res.year;
        activeMonth = res.month;
        renderAll();
        const mName = window.TaxiCalc.MONTH_NAMES_TR[res.month - 1] || `${res.month}. ay`;
        switchedLabel = `Tarih (${res.date}) nedeniyle ${mName} ${res.year} seçildi. `;
      }

      const filled = [];
      if (res.day) {
        els.inDay.value = res.day;
        filled.push(els.inDay);
      }
      if (res.startTid) {
        els.inStart.value = res.startTid;
        filled.push(els.inStart);
      }
      if (res.slutTid) {
        els.inSlut.value = res.slutTid;
        filled.push(els.inSlut);
      }
      if (res.trafikKm !== null) {
        els.inTrafikKm.value = res.trafikKm;
        filled.push(els.inTrafikKm);
      }
      if (res.betaldaKm !== null) {
        els.inBetaldaKm.value = res.betaldaKm;
        filled.push(els.inBetaldaKm);
      }
      if (res.kasa !== null) {
        els.inKasa.value = formatKr(res.kasa);
        filled.push(els.inKasa);
      }

      updateLiveEntryPreview();
      flashOcrFilled(filled);

      const engineLabel = res.engine === 'gemini' ? '🤖 Gemini AI' : '🔍 Yerel OCR';
      const parts = [];
      if (res.date) parts.push(`Tarih: ${res.date}`);
      if (res.kasa !== null) parts.push(`Kasa: ${formatKr(res.kasa)} kr`);
      if (res.turer !== null) parts.push(`Turer: ${res.turer}`);
      if (res.kontant > 0 || res.kontokort > 0) {
        parts.push(`(Kontant ${formatKr(res.kontant)} · Kart ${formatKr(res.kontokort)} · Faktura ${formatKr(res.faktura)})`);
      }

      els.ocrStatusBar.classList.remove('ocr-loading', 'ocr-error');
      els.ocrStatusBar.classList.add('ocr-success');

      if (filled.length === 0) {
        els.ocrStatusText.textContent = `${engineLabel}: Fişten okunabilir değer bulunamadı.`;
        els.ocrStatusMeta.textContent = 'Daha net ve dik bir fotoğraf çekin ya da Ayarlar\'dan Gemini AI modunu etkinleştirin.';
      } else {
        els.ocrStatusText.textContent = `${engineLabel} ile ${filled.length} alan dolduruldu${parts.length ? ' · ' + parts.join(' · ') : ''}`;
        const fallbackNote = res.fallbackReason ? `Not: Gemini yanıt vermediği için yerel OCR kullanıldı (${res.fallbackReason}). ` : '';
        els.ocrStatusMeta.textContent = `${fallbackNote}${switchedLabel}Değerleri kontrol edip Kaydet'e basın (varsa App tutarını ekleyebilirsiniz).`;
      }

      if (res.rawText) {
        els.ocrRawText.textContent = res.rawText;
        els.ocrRawDetails.classList.remove('hidden');
      }

      showToast(filled.length > 0 ? 'Fiş okundu — değerleri kontrol edip Kaydet\'e basın.' : 'Fişten değer okunamadı.');
    } catch (err) {
      els.ocrStatusBar.classList.remove('ocr-loading', 'ocr-success');
      els.ocrStatusBar.classList.add('ocr-error');
      els.ocrStatusText.textContent = 'Fiş taranamadı';
      els.ocrStatusMeta.textContent = err && err.message ? err.message : String(err);
      if (els.ocrRotateBtn && lastReceiptFile) els.ocrRotateBtn.classList.remove('hidden');
      showToast('Fiş tarama hatası.');
    }
  }

  [els.receiptCameraInput, els.receiptFileInput].forEach(inp => {
    if (!inp) return;
    inp.addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) handleReceiptFile(file, 0);
    });
  });

  if (els.ocrRotateBtn) {
    els.ocrRotateBtn.addEventListener('click', () => {
      if (!lastReceiptFile) return;
      handleReceiptFile(lastReceiptFile, (lastReceiptRotation + 90) % 360);
    });
  }

  if (els.ocrCloseBtn) {
    els.ocrCloseBtn.addEventListener('click', () => {
      els.ocrStatusBar.classList.add('hidden');
    });
  }

  if (els.ocrModePill) {
    els.ocrModePill.addEventListener('click', () => {
      switchToTab('settings');
      if (els.ocrMode) els.ocrMode.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  function saveOcrInputsToCfg() {
    if (!window.ReceiptOcr) return null;
    const saved = window.ReceiptOcr.saveConfig({
      mode: els.ocrMode.value,
      model: els.ocrGeminiModel.value,
      apiKey: els.ocrGeminiKey.value
    });
    updateOcrModePill(saved);
    return saved;
  }

  if (els.toggleOcrKeyVisBtn) {
    els.toggleOcrKeyVisBtn.addEventListener('click', () => {
      const isPwd = els.ocrGeminiKey.type === 'password';
      els.ocrGeminiKey.type = isPwd ? 'text' : 'password';
      els.toggleOcrKeyVisBtn.textContent = isPwd ? 'Gizle' : 'Göster';
    });
  }

  if (els.ocrMode) {
    els.ocrMode.addEventListener('change', () => {
      saveOcrInputsToCfg();
      els.ocrSettingsMsg.textContent = 'Tarama modu güncellendi.';
    });
  }

  if (els.ocrGeminiModel) {
    els.ocrGeminiModel.addEventListener('change', () => {
      saveOcrInputsToCfg();
      els.ocrSettingsMsg.textContent = 'Gemini modeli güncellendi.';
    });
  }

  if (els.ocrSaveBtn) {
    els.ocrSaveBtn.addEventListener('click', () => {
      saveOcrInputsToCfg();
      els.ocrSettingsMsg.textContent = 'OCR ayarları bu cihaza kaydedildi.';
      showToast('Fiş tarama ayarları kaydedildi.');
    });
  }

  if (els.ocrTestBtn) {
    els.ocrTestBtn.addEventListener('click', async () => {
      const cfg = saveOcrInputsToCfg();
      els.ocrSettingsMsg.textContent = 'Gemini API bağlantısı test ediliyor...';
      try {
        const res = await window.ReceiptOcr.testGeminiKey(cfg.apiKey, cfg.model);
        els.ocrSettingsMsg.textContent = `Başarılı! ${res.model} ile bağlantı doğrulandı.`;
        showToast('Gemini API bağlantısı başarılı!');
      } catch (err) {
        els.ocrSettingsMsg.textContent = err && err.message ? err.message : String(err);
      }
    });
  }

  if (els.ocrClearBtn) {
    els.ocrClearBtn.addEventListener('click', () => {
      if (!confirm('Bu cihazdaki Gemini API anahtarı silinecek. Emin misiniz?')) return;
      els.ocrGeminiKey.value = '';
      saveOcrInputsToCfg();
      els.ocrSettingsMsg.textContent = 'Gemini API anahtarı temizlendi (Hibrit/Yerel OCR ile kullanmaya devam edebilirsiniz).';
      showToast('API anahtarı temizlendi.');
    });
  }

  async function pullOnStartup() {
    if (!window.GistSync) return;
    const cfg = window.GistSync.loadConfig();
    if (!cfg.autoSync || !window.GistSync.isConfigured(cfg)) return;
    updateSyncBadge('syncing', '☁️ Kontrol...');
    try {
      const res = await window.GistSync.pullFromGist(cfg.token, cfg.gistId);
      const remoteTs = res.updatedAt ? Date.parse(res.updatedAt) : 0;
      const localTs = state.updatedAt ? Date.parse(state.updatedAt) : 0;
      const localStats = countStateEntries(state);
      const remoteStats = countStateEntries(res.state);

      if ((localStats.entriesCount === 0 && remoteStats.entriesCount > 0) || (remoteTs > localTs && remoteStats.entriesCount > 0)) {
        state = res.state;
        saveState(state, true);
        renderAll();
        showToast(`Buluttan ${remoteStats.entriesCount} kayıt alındı.`);
      }
      updateSyncBadge('synced', '☁️ Senkronize');
    } catch {
      updateSyncBadge('error', '☁️ Çevrimdışı');
    }
  }

  // PWA Service Worker kaydı (yalnızca HTTPS / localhost üzerinde)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Initial render
  bindMoneyInputs();
  renderAll();
  pullOnStartup();
})();
