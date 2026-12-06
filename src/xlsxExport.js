/**
 * Sıfır Bağımlılıklı Saf JavaScript Excel (.xlsx & .csv) Dışa Aktarıcı
 * Excel 2019 ile tam uyumlu standart OpenXML (.xlsx) paketi üretir:
 * - Gerçek RFC 1951 DEFLATE sıkıştırma (CompressionStream 'deflate-raw', method=8)
 * - xl/sharedStrings.xml + docProps/core.xml + docProps/app.xml
 * - Yerleşik Excel sayı biçimleri (numFmtId 3 ve 4)
 */
(function (global) {
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function strToBytes(str) {
    return new TextEncoder().encode(str);
  }

  function getDosDateTime() {
    const d = new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  async function deflateRaw(bytes) {
    if (typeof CompressionStream === 'undefined') {
      return { compressed: bytes, method: 0 };
    }
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      const readPromise = new Response(cs.readable).arrayBuffer();
      await writer.write(bytes);
      await writer.close();
      const buf = await readPromise;
      return { compressed: new Uint8Array(buf), method: 8 };
    } catch {
      return { compressed: bytes, method: 0 };
    }
  }

  async function buildZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const { dosTime, dosDate } = getDosDateTime();

    for (const f of files) {
      const nameBytes = strToBytes(f.name);
      const rawData = f.data;
      const crc = crc32(rawData);
      const rawLen = rawData.length;
      const { compressed, method } = await deflateRaw(rawData);
      const compLen = compressed.length;
      const verNeeded = method === 8 ? 20 : 10;

      // Local file header (30 bytes + name)
      const lh = new ArrayBuffer(30);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, verNeeded, true);
      lv.setUint16(6, 0, true);
      lv.setUint16(8, method, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, compLen, true);
      lv.setUint32(22, rawLen, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);

      localParts.push(new Uint8Array(lh), nameBytes, compressed);

      // Central directory header (46 bytes + name)
      const ch = new ArrayBuffer(46);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, verNeeded, true);
      cv.setUint16(8, 0, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, compLen, true);
      cv.setUint32(24, rawLen, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);

      centralParts.push(new Uint8Array(ch), nameBytes);
      offset += 30 + nameBytes.length + compLen;
    }

    const centralStart = offset;
    let centralSize = 0;
    for (const p of centralParts) centralSize += p.length;

    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, centralStart, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + 22;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of [...localParts, ...centralParts, new Uint8Array(eocd)]) {
      out.set(p, pos);
      pos += p.length;
    }
    return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function sanitizeXmlText(val) {
    return String(val ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  }

  function escXml(val) {
    return sanitizeXmlText(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colLetter(n) {
    let s = '';
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function createSharedStrings() {
    const list = [];
    const map = new Map();
    let totalRefs = 0;

    function add(str) {
      const clean = sanitizeXmlText(str);
      totalRefs++;
      if (map.has(clean)) return map.get(clean);
      const idx = list.length;
      list.push(clean);
      map.set(clean, idx);
      return idx;
    }

    function toXml() {
      const items = list.map(s => {
        const preserve = (/^\s|\s$/.test(s)) ? ' xml:space="preserve"' : '';
        return `<si><t${preserve}>${escXml(s)}</t></si>`;
      }).join('');
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${totalRefs}" uniqueCount="${list.length}">${items}</sst>`;
    }

    return { add, toXml };
  }

  function makeCell(sst, ref, val, styleId = 0, formula = null) {
    const sAttr = styleId ? ` s="${styleId}"` : '';
    if (formula) {
      const numVal = (typeof val === 'number' && Number.isFinite(val)) ? `<v>${val}</v>` : '';
      return `<c r="${ref}"${sAttr}><f>${escXml(formula)}</f>${numVal}</c>`;
    }
    if (val === null || val === undefined || val === '') {
      return styleId ? `<c r="${ref}"${sAttr}/>` : '';
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return `<c r="${ref}"${sAttr}><v>${val}</v></c>`;
    }
    const strIdx = sst.add(String(val));
    return `<c r="${ref}"${sAttr} t="s"><v>${strIdx}</v></c>`;
  }

  function buildSheetXml(rows, colWidths = [], isSelected = false, maxCol = 11) {
    const maxRow = rows.length ? rows[rows.length - 1].index : 1;
    const dimRef = `A1:${colLetter(maxCol)}${maxRow}`;
    const colsXml = colWidths.length
      ? `<cols>${colWidths.map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';
    const rowsXml = rows.map(r => {
      const cells = r.cells.filter(Boolean).join('');
      return `<row r="${r.index}">${cells}</row>`;
    }).join('');
    const tabSel = isSelected ? ' tabSelected="1"' : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="${dimRef}"/><sheetViews><sheetView${tabSel} workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${colsXml}<sheetData>${rowsXml}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
  }

  function buildMonthSheet(sst, calc, rawMonth) {
    const entries = (rawMonth && Array.isArray(rawMonth.entries)) ? rawMonth.entries : [];
    const sorted = [...entries].sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));
    const rows = [];

    const headers = ['Gun', 'Start tid', 'Sluttid', 'Trafik km', 'Betalda Km', 'Prosent Betalda Km', 'Kasa', 'App / Gorev', 'Aciklama'];
    rows.push({
      index: 1,
      cells: headers.map((h, i) => makeCell(sst, `${colLetter(i + 1)}1`, h, 1))
    });

    let rIdx = 2;
    for (const e of sorted) {
      const tKm = Number(e.trafikKm) || 0;
      const bKm = Number(e.betaldaKm) || 0;
      const pct = tKm > 0 ? (bKm * 100) / tKm : 0;
      rows.push({
        index: rIdx,
        cells: [
          makeCell(sst, `A${rIdx}`, Number(e.day) || '', 0),
          makeCell(sst, `B${rIdx}`, e.startTid || '', 0),
          makeCell(sst, `C${rIdx}`, e.slutTid || '', 0),
          makeCell(sst, `D${rIdx}`, tKm, 2),
          makeCell(sst, `E${rIdx}`, bKm, 2),
          makeCell(sst, `F${rIdx}`, Number(pct.toFixed(2)), 3, `IF(D${rIdx}>0,(E${rIdx}*100/D${rIdx}),0)`),
          makeCell(sst, `G${rIdx}`, Number(e.kasa) || 0, 2),
          makeCell(sst, `H${rIdx}`, Number(e.app) || 0, 2),
          makeCell(sst, `I${rIdx}`, e.note || '', 0)
        ]
      });
      rIdx++;
    }

    const lastDataRow = Math.max(2, rIdx - 1);
    const sumRow = lastDataRow + 2;

    rows.push({
      index: sumRow,
      cells: [
        makeCell(sst, `A${sumRow}`, 'AYLIK OZET', 1),
        makeCell(sst, `D${sumRow}`, calc.sumTrafikKm, 1, sorted.length ? `SUM(D2:D${lastDataRow})` : null),
        makeCell(sst, `E${sumRow}`, calc.sumBetaldaKm, 1, sorted.length ? `SUM(E2:E${lastDataRow})` : null),
        makeCell(sst, `F${sumRow}`, Number(calc.avgBetaldaPct.toFixed(2)), 3, `IF(D${sumRow}>0,E${sumRow}*100/D${sumRow},0)`),
        makeCell(sst, `G${sumRow}`, calc.sumKasa, 2, sorted.length ? `SUM(G2:G${lastDataRow})` : null),
        makeCell(sst, `H${sumRow}`, calc.sumApp, 2, sorted.length ? `SUM(H2:H${lastDataRow})` : null)
      ]
    });

    const hdr2 = sumRow + 2;
    const val2 = sumRow + 3;
    const summaryHeaders = ['Calisilan Gun', 'Planlanan Gun', 'Ortalama Kasa', 'Fark / Duzeltme', 'Esas Aylik Kasa', 'KDV Sonrasi (/1.06)', `Procent (%${calc.actualPctInfo.final})`, 'Foreskatt', 'Vergi (33:1)', 'Ele Gecen', 'Semester Katkisi'];
    rows.push({
      index: hdr2,
      cells: summaryHeaders.map((h, i) => makeCell(sst, `${colLetter(i + 1)}${hdr2}`, h, 1))
    });
    rows.push({
      index: val2,
      cells: [
        makeCell(sst, `A${val2}`, calc.workedDays, 2),
        makeCell(sst, `B${val2}`, calc.plannedDays, 2),
        makeCell(sst, `C${val2}`, Math.round(calc.avgKasa), 2, `IF(A${val2}>0,G${sumRow}/A${val2},0)`),
        makeCell(sst, `D${val2}`, Math.round(calc.kasaDiff), 2),
        makeCell(sst, `E${val2}`, Math.round(calc.actualKasa), 2, `G${sumRow}+D${val2}`),
        makeCell(sst, `F${val2}`, Math.round(calc.actualAfterVat), 2, `E${val2}/1.06`),
        makeCell(sst, `G${val2}`, Math.round(calc.actualGrossPay), 2, `F${val2}*${(calc.actualPctInfo.final / 100).toFixed(2)}`),
        makeCell(sst, `H${val2}`, Math.round(calc.foreskatt), 2),
        makeCell(sst, `I${val2}`, Math.round(calc.tax), 2),
        makeCell(sst, `J${val2}`, Math.round(calc.netPay), 2, `H${val2}-I${val2}`),
        makeCell(sst, `K${val2}`, Math.round(calc.actualSemester), 2, `G${val2}-H${val2}`)
      ]
    });

    return buildSheetXml(rows, [12, 12, 12, 12, 12, 18, 14, 14, 34, 14, 18], false, 11);
  }

  function buildReportSheet(sst, yearData) {
    const rows = [];
    const headers = ['Ay', 'Calisilan Gun', 'Gunluk Toplam', 'Fark', 'Esas Kasa', 'KDV Sonrasi', 'Procent %', 'Hakedis', 'Foreskatt', 'Vergi', 'Ele Gecen', 'Aylik Semester', 'Kumulatif Semester'];
    rows.push({
      index: 1,
      cells: headers.map((h, i) => makeCell(sst, `${colLetter(i + 1)}1`, h, 1))
    });

    rows.push({
      index: 2,
      cells: [
        makeCell(sst, 'A2', `${yearData.year - 1} Yilindan Devir`, 1),
        makeCell(sst, 'M2', Math.round(yearData.startCarry), 2)
      ]
    });

    let r = 3;
    for (const m of yearData.months) {
      const active = m.workedDays > 0 || m.hasOfficialKasa || m.kasaDiff !== 0;
      const fin = m.isFinalized;
      rows.push({
        index: r,
        cells: [
          makeCell(sst, `A${r}`, m.nameSv, 0),
          makeCell(sst, `B${r}`, active ? m.workedDays : 0, 2),
          makeCell(sst, `C${r}`, active ? Math.round(m.sumKasa) : 0, 2),
          makeCell(sst, `D${r}`, active ? Math.round(m.kasaDiff) : 0, 2),
          makeCell(sst, `E${r}`, active ? Math.round(m.actualKasa) : 0, 2, `C${r}+D${r}`),
          makeCell(sst, `F${r}`, active ? Math.round(m.actualAfterVat) : 0, 2, `E${r}/1.06`),
          makeCell(sst, `G${r}`, active ? m.actualPctInfo.final : 0, 2),
          makeCell(sst, `H${r}`, active ? Math.round(m.actualGrossPay) : 0, 2),
          makeCell(sst, `I${r}`, fin ? Math.round(m.foreskatt) : 0, 2),
          makeCell(sst, `J${r}`, fin ? Math.round(m.tax) : 0, 2),
          makeCell(sst, `K${r}`, fin ? Math.round(m.netPay) : 0, 2, `I${r}-J${r}`),
          makeCell(sst, `L${r}`, fin ? Math.round(m.actualSemester) : 0, 2, fin ? `H${r}-I${r}` : null),
          makeCell(sst, `M${r}`, Math.round(m.cumulativeSemester), 2, `M${r - 1}+L${r}`)
        ]
      });
      r++;
    }

    rows.push({
      index: r,
      cells: [
        makeCell(sst, `A${r}`, `${yearData.year} GENEL TOPLAM`, 1),
        makeCell(sst, `B${r}`, yearData.totals.workedDays, 1, 'SUM(B3:B14)'),
        makeCell(sst, `C${r}`, Math.round(yearData.months.reduce((s, m) => s + ((m.workedDays > 0 || m.kasaDiff !== 0) ? m.sumKasa : 0), 0)), 2, 'SUM(C3:C14)'),
        makeCell(sst, `D${r}`, Math.round(yearData.months.reduce((s, m) => s + ((m.workedDays > 0 || m.kasaDiff !== 0) ? m.kasaDiff : 0), 0)), 2, 'SUM(D3:D14)'),
        makeCell(sst, `E${r}`, Math.round(yearData.totals.kasa), 2, 'SUM(E3:E14)'),
        makeCell(sst, `F${r}`, Math.round(yearData.totals.afterVat), 2, 'SUM(F3:F14)'),
        makeCell(sst, `H${r}`, Math.round(yearData.totals.grossPay), 2, 'SUM(H3:H14)'),
        makeCell(sst, `I${r}`, Math.round(yearData.totals.foreskatt), 2, 'SUM(I3:I14)'),
        makeCell(sst, `J${r}`, Math.round(yearData.totals.tax), 2, 'SUM(J3:J14)'),
        makeCell(sst, `K${r}`, Math.round(yearData.totals.netPay), 2, 'SUM(K3:K14)'),
        makeCell(sst, `L${r}`, Math.round(yearData.totals.semesterDelta), 2, 'SUM(L3:L14)'),
        makeCell(sst, `M${r}`, Math.round(yearData.endCarry), 2, 'M2+L15')
      ]
    });

    return buildSheetXml(rows, [20, 14, 15, 12, 15, 15, 11, 15, 13, 12, 13, 16, 18], true, 13);
  }

  async function exportYearToXlsx(yearData, rawMonths) {
    const sst = createSharedStrings();
    const sheets = [
      { name: 'Rapor', xml: buildReportSheet(sst, yearData) }
    ];
    for (const m of yearData.months) {
      sheets.push({
        name: m.nameSv,
        xml: buildMonthSheet(sst, m, (rawMonths && rawMonths[m.key]) || null)
      });
    }

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;

    const wbXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="171027" fullCalcOnLoad="1"/></workbook>`;

    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;

    const nowIso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>Rullstolstaxi Kasa Takip</dc:creator><cp:lastModifiedBy>Rullstolstaxi Kasa Takip</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified></cp:coreProperties>`;

    const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Microsoft Excel</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><AppVersion>16.0300</AppVersion></Properties>`;

    const files = [
      { name: '[Content_Types].xml', data: strToBytes(contentTypes) },
      { name: '_rels/.rels', data: strToBytes(rootRels) },
      { name: 'docProps/core.xml', data: strToBytes(coreXml) },
      { name: 'docProps/app.xml', data: strToBytes(appXml) },
      { name: 'xl/_rels/workbook.xml.rels', data: strToBytes(wbRels) },
      { name: 'xl/workbook.xml', data: strToBytes(wbXml) },
      { name: 'xl/styles.xml', data: strToBytes(stylesXml) },
      { name: 'xl/sharedStrings.xml', data: strToBytes(sst.toXml()) },
      ...sheets.map((s, i) => ({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        data: strToBytes(s.xml)
      }))
    ];

    const blob = await buildZip(files);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Surus_Bilgileri_${yearData.year}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function exportYearToCsv(yearData, rawMonths) {
    const lines = [];
    const sep = ';';
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;

    lines.push(['Ay', 'Gun', 'Start tid', 'Sluttid', 'Trafik km', 'Betalda km', 'Betalda %', 'Kasa', 'App / Gorev', 'Aciklama'].map(q).join(sep));
    for (const m of yearData.months) {
      const entries = (rawMonths && rawMonths[m.key] && Array.isArray(rawMonths[m.key].entries)) ? rawMonths[m.key].entries : [];
      const sorted = [...entries].sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));
      for (const e of sorted) {
        const tKm = Number(e.trafikKm) || 0;
        const bKm = Number(e.betaldaKm) || 0;
        const pct = tKm > 0 ? ((bKm * 100) / tKm).toFixed(1) : '0.0';
        lines.push([m.nameSv, e.day, e.startTid || '', e.slutTid || '', tKm, bKm, pct, Number(e.kasa) || 0, Number(e.app) || 0, e.note || ''].map(q).join(sep));
      }
    }

    lines.push('');
    lines.push(['YILLIK RAPOR', `${yearData.year - 1} Devir: ${Math.round(yearData.startCarry)}`].map(q).join(sep));
    lines.push(['Ay', 'Calisilan Gun', 'Gunluk Toplam', 'Fark', 'Esas Kasa', 'KDV Sonrasi', 'Prosent %', 'Hakedis', 'Foreskatt', 'Vergi', 'Ele Gecen', 'Aylik Semester', 'Kumulatif Semester'].map(q).join(sep));
    for (const m of yearData.months) {
      const active = m.workedDays > 0 || m.hasOfficialKasa || m.kasaDiff !== 0;
      const fin = m.isFinalized;
      lines.push([
        m.nameSv,
        active ? m.workedDays : 0,
        active ? Math.round(m.sumKasa) : 0,
        active ? Math.round(m.kasaDiff) : 0,
        active ? Math.round(m.actualKasa) : 0,
        active ? Math.round(m.actualAfterVat) : 0,
        active ? m.actualPctInfo.final : 0,
        active ? Math.round(m.actualGrossPay) : 0,
        fin ? Math.round(m.foreskatt) : 0,
        fin ? Math.round(m.tax) : 0,
        fin ? Math.round(m.netPay) : 0,
        fin ? Math.round(m.actualSemester) : 0,
        Math.round(m.cumulativeSemester)
      ].map(q).join(sep));
    }

    const bom = '\uFEFF';
    const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Surus_Bilgileri_${yearData.year}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  global.XlsxExport = { exportYearToXlsx, exportYearToCsv };
})(window);
