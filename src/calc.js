/**
 * Rullstolstaxi Kasa & Semester Hesaplama Motoru
 */
(function (global) {
  const MONTH_NAMES_TR = [
    'Ocak (Januari)', 'Şubat (Februari)', 'Mart (Mars)', 'Nisan (April)',
    'Mayıs (Maj)', 'Haziran (Juni)', 'Temmuz (Juli)', 'Ağustos (Augusti)',
    'Eylül (September)', 'Ekim (Oktober)', 'Kasım (Novamber)', 'Aralık (December)'
  ];

  const MONTH_NAMES_SV = [
    'Januari', 'Februari', 'Mars', 'April', 'Maj', 'Juni',
    'Juli', 'Augusti', 'September', 'Oktober', 'November', 'December'
  ];

  function monthKey(year, monthIndex1) {
    return `${year}-${String(monthIndex1).padStart(2, '0')}`;
  }

  function parseMonthKey(key) {
    const [y, m] = String(key).split('-').map(Number);
    return { year: y, month: m };
  }

  function baseProsentForKasa(kasa) {
    if (kasa >= 120000) return 37;
    if (kasa >= 110000) return 36;
    if (kasa >= 100000) return 35;
    return 34; // 100.000 altı %34 taban
  }

  function effectiveProsent(kasa, repairBonus, lockedPct) {
    if (lockedPct !== null && lockedPct !== undefined && lockedPct !== '' && Number.isFinite(Number(lockedPct))) {
      return {
        base: baseProsentForKasa(kasa),
        bonus: 0,
        final: Number(lockedPct),
        isLocked: true
      };
    }
    const base = baseProsentForKasa(kasa);
    const bonus = repairBonus ? 1 : 0;
    return {
      base,
      bonus,
      final: base + bonus,
      isLocked: false
    };
  }

  function parseMinutes(hhmm) {
    if (!hhmm || typeof hhmm !== 'string' || !hhmm.includes(':')) return null;
    const [h, m] = hhmm.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m;
  }

  function calcDurationMinutes(startTid, slutTid) {
    const s = parseMinutes(startTid);
    const e = parseMinutes(slutTid);
    if (s === null || e === null) return null;
    let diff = e - s;
    if (diff < 0) diff += 1440;
    return diff;
  }

  function formatDuration(mins) {
    if (mins === null || mins === undefined) return '—';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}s ${String(m).padStart(2, '0')}dk`;
  }

  function computeMonth(year, monthIndex1, monthObj, settings) {
    const m = monthObj || {};
    const entries = Array.isArray(m.entries) ? m.entries : [];
    const plannedDays = Number(m.plannedDays ?? settings.defaultPlannedDays ?? 25);
    const hasOfficialKasa = m.officialKasa !== null && m.officialKasa !== undefined && m.officialKasa !== '' && Number.isFinite(Number(m.officialKasa));
    const repairBonus = Boolean(m.repairBonus);
    const lockedPct = (m.lockedPct !== null && m.lockedPct !== undefined && m.lockedPct !== '')
      ? Number(m.lockedPct)
      : null;
    const foreskatt = Number(m.foreskatt ?? settings.defaultForeskatt ?? 40000);
    const targetKasa = Number(settings.targetKasa ?? 120000);

    let sumKasa = 0;
    let sumTrafikKm = 0;
    let sumBetaldaKm = 0;
    let sumApp = 0;
    let workedDays = 0;
    let totalMinutes = 0;
    let durationCount = 0;

    for (const e of entries) {
      const kasa = Number(e.kasa) || 0;
      const tKm = Number(e.trafikKm) || 0;
      const bKm = Number(e.betaldaKm) || 0;
      const app = Number(e.app) || 0;
      sumKasa += kasa;
      sumTrafikKm += tKm;
      sumBetaldaKm += bKm;
      sumApp += app;
      if (kasa > 0) {
        workedDays += 1;
      }
      const dur = calcDurationMinutes(e.startTid, e.slutTid);
      if (dur !== null && dur <= 18 * 60) {
        totalMinutes += dur;
        durationCount += 1;
      }
    }

    const avgKasa = workedDays > 0 ? sumKasa / workedDays : 0;
    const avgBetaldaPct = sumTrafikKm > 0 ? (sumBetaldaKm * 100) / sumTrafikKm : 0;
    const avgMinutes = durationCount > 0 ? Math.round(totalMinutes / durationCount) : null;

    // Tahmini ay sonu
    const projectedKasa = avgKasa * plannedDays;
    const projectedAfterVat = projectedKasa / 1.06;
    const projectedPctInfo = effectiveProsent(projectedKasa, repairBonus, lockedPct);
    const projectedGrossPay = projectedAfterVat * (projectedPctInfo.final / 100);
    const projectedSemester = projectedGrossPay - foreskatt;

    // Gerçekleşen / resmi kasa (Samtrans kasası girilmişse fark otomatik hesaplanır)
    const actualKasa = hasOfficialKasa ? Number(m.officialKasa) : (sumKasa + Number(m.kasaDiff ?? 0));
    const kasaDiff = hasOfficialKasa ? (actualKasa - sumKasa) : Number(m.kasaDiff ?? 0);
    const actualAfterVat = actualKasa / 1.06;
    const actualPctInfo = effectiveProsent(actualKasa, repairBonus, lockedPct);
    const actualGrossPay = actualAfterVat * (actualPctInfo.final / 100);
    const actualSemester = actualGrossPay - foreskatt;

    // Vergi hesabı (Skattetabell 33:1 otomatik veya manuel override)
    const taxLookup = global.Skattetabell.lookupTax(year, foreskatt);
    const hasTaxOverride = m.taxOverride !== null && m.taxOverride !== undefined && m.taxOverride !== '' && Number.isFinite(Number(m.taxOverride));
    const tax = hasTaxOverride ? Number(m.taxOverride) : taxLookup.tax;
    const netPay = foreskatt - tax;

    // Hedef radarı (120.000 kr)
    const remainingDays = Math.max(0, plannedDays - workedDays);
    const neededForTarget = Math.max(0, targetKasa - actualKasa);
    const requiredDailyForTarget = remainingDays > 0 ? neededForTarget / remainingDays : neededForTarget;

    const monthClosed = Boolean(m.monthClosed);
    const hasRevenueActivity = workedDays > 0 || hasOfficialKasa || kasaDiff !== 0;
    const isFinalized = hasRevenueActivity && (monthClosed || hasOfficialKasa || kasaDiff !== 0 || workedDays >= plannedDays);
    const isInProgress = hasRevenueActivity && !isFinalized;

    return {
      key: monthKey(year, monthIndex1),
      year,
      month: monthIndex1,
      nameTr: MONTH_NAMES_TR[monthIndex1 - 1],
      nameSv: MONTH_NAMES_SV[monthIndex1 - 1],
      entriesCount: entries.length,
      workedDays,
      plannedDays,
      sumKasa,
      kasaDiff,
      hasOfficialKasa,
      actualKasa,
      sumTrafikKm,
      sumBetaldaKm,
      sumApp,
      avgKasa,
      avgBetaldaPct,
      totalMinutes,
      avgMinutes,
      projectedKasa,
      projectedAfterVat,
      projectedPctInfo,
      projectedGrossPay,
      projectedSemester,
      actualAfterVat,
      actualPctInfo,
      actualGrossPay,
      actualSemester,
      foreskatt,
      tax,
      taxLookup,
      hasTaxOverride,
      netPay,
      remainingDays,
      neededForTarget,
      requiredDailyForTarget,
      repairBonus,
      lockedPct,
      monthClosed,
      isFinalized,
      isInProgress,
      monthNote: m.monthNote || '',
      hasActivity: workedDays > 0 || kasaDiff !== 0 || entries.length > 0 || (m.foreskatt !== undefined && m.foreskatt !== null && m.monthNote)
    };
  }

  /**
   * Tüm yılları kronolojik sırayla hesaplar ve önceki yıllardan devreden Semester bakiyesini aktarır.
   */
  function computeAllYears(state) {
    const settings = state.settings || {
      defaultPlannedDays: 25,
      defaultForeskatt: 40000,
      targetKasa: 120000
    };
    const carry2025 = Number(state.carryOver2025 ?? 20582);

    // State içindeki yılları topla + en az 2026 ve 2027 olsun
    const yearSet = new Set([2026, 2027]);
    for (const k of Object.keys(state.months || {})) {
      const { year } = parseMonthKey(k);
      if (year >= 2026 && year <= 2100) yearSet.add(year);
    }
    if (Array.isArray(state.years)) {
      state.years.forEach(y => yearSet.add(Number(y)));
    }
    const years = Array.from(yearSet).sort((a, b) => a - b);

    let runningSemester = carry2025;
    const byYear = {};

    for (const y of years) {
      const startCarry = runningSemester;
      const months = [];
      let yearKasa = 0;
      let yearAfterVat = 0;
      let yearGrossPay = 0;
      let yearForeskatt = 0;
      let yearTax = 0;
      let yearNetPay = 0;
      let yearSemesterDelta = 0;
      let yearWorkedDays = 0;
      let yearTrafikKm = 0;
      let yearBetaldaKm = 0;
      let activeMonths = 0;
      let inProgressProjectedSemester = 0;

      for (let mIdx = 1; mIdx <= 12; mIdx++) {
        const key = monthKey(y, mIdx);
        const mObj = (state.months && state.months[key]) || null;
        const calc = computeMonth(y, mIdx, mObj, settings);

        // Gelir/gün istatistiklerine aktif ayları dahil et; Semester bakiyesine yalnızca kesinleşen ayları işle
        if (calc.workedDays > 0 || calc.hasOfficialKasa || calc.kasaDiff !== 0) {
          if (calc.isFinalized) {
            runningSemester += calc.actualSemester;
            yearSemesterDelta += calc.actualSemester;
            yearForeskatt += calc.foreskatt;
            yearTax += calc.tax;
            yearNetPay += calc.netPay;
          } else if (calc.isInProgress) {
            inProgressProjectedSemester += calc.projectedSemester;
          }
          yearKasa += calc.actualKasa;
          yearAfterVat += calc.actualAfterVat;
          yearGrossPay += calc.actualGrossPay;
          yearWorkedDays += calc.workedDays;
          yearTrafikKm += calc.sumTrafikKm;
          yearBetaldaKm += calc.sumBetaldaKm;
          activeMonths += 1;
        }
        calc.cumulativeSemester = runningSemester;
        months.push(calc);
      }

      byYear[y] = {
        year: y,
        startCarry,
        endCarry: runningSemester,
        projectedEndCarry: runningSemester + inProgressProjectedSemester,
        months,
        totals: {
          activeMonths,
          workedDays: yearWorkedDays,
          kasa: yearKasa,
          afterVat: yearAfterVat,
          grossPay: yearGrossPay,
          foreskatt: yearForeskatt,
          tax: yearTax,
          netPay: yearNetPay,
          semesterDelta: yearSemesterDelta,
          avgBetaldaPct: yearTrafikKm > 0 ? (yearBetaldaKm * 100) / yearTrafikKm : 0,
          avgDailyKasa: yearWorkedDays > 0 ? yearKasa / yearWorkedDays : 0
        }
      };
    }

    return { years, byYear, latestSemester: runningSemester, carry2025 };
  }

  global.TaxiCalc = {
    MONTH_NAMES_TR,
    MONTH_NAMES_SV,
    monthKey,
    parseMonthKey,
    baseProsentForKasa,
    effectiveProsent,
    calcDurationMinutes,
    formatDuration,
    computeMonth,
    computeAllYears
  };
})(window);
