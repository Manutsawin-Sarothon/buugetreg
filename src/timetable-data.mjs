/**
 * Read-only HTML table extractor for the legacy BUU REG timetable page.
 * The REG site uses deeply nested, sometimes malformed HTML tables; this is
 * a best-effort parser. Do not assume that positional hour-grid coordinates
 * imply exact class times without confirming the source cell's text.
 *
 * The detailed output includes student-specific class information. Only
 * return it to an authenticated local browser; don't log, publish or paste it.
 */
const textEntities = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '–', mdash: '—', hellip: '…',
};
function decodeEntities(x) {
  return String(x).replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (full, id) => {
    if (id[0] === '#') {
      const hex = id[1]?.toLowerCase() === 'x';
      const n = parseInt(id.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (n >= 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)) return String.fromCodePoint(n);
      return ' ';
    }
    return textEntities[id.toLowerCase()] ?? ' ';
  });
}
function readSpan(tag, name) {
  const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"(\\d+)"|\'(\\d+)\'|(\\d+))', 'i'));
  return m ? Math.min(100, Math.max(1, Number(m[1] || m[2] || m[3]))) : 1;
}
function clean(x) {
  return decodeEntities(x).replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}
export function scanTimetableTables(html) {
  // The original REG page declares Windows-874; decoding must occur upstream.
  const source = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const tables = [];
  const stack = [];
  const rx = /<[^>]*>|[^<]+/g;
  let item;
  while ((item = rx.exec(source)) !== null) {
    const value = item[0];
    if (!value.startsWith('<')) {
      const cell = stack.at(-1)?.cell;
      if (cell) cell.parts.push(value);
      continue;
    }
    const tag = value.match(/^<\s*(\/?)\s*(table|tr|td|th)\b/i);
    if (!tag) {
      if (/^<\s*(?:br|hr)\b/i.test(value)) {
        const cell = stack.at(-1)?.cell;
        if (cell) cell.parts.push(' ');
      }
      continue;
    }
    const type = tag[2].toLowerCase();
    const closing = Boolean(tag[1]);
    if (type === 'table') {
      if (!closing) {
        const table = { index: tables.length + 1, depth: stack.length, rows: [], row: null, cell: null };
        tables.push(table);
        stack.push(table);
      } else if (stack.length) stack.pop();
      continue;
    }
    const t = stack.at(-1);
    if (!t) continue;
    if (type === 'tr') {
      if (!closing) {
        t.row = { cells: [] };
        t.rows.push(t.row);
        t.cell = null;
      } else {
        t.cell = null;
        t.row = null;
      }
    } else if (!closing) {
      if (!t.row) { t.row = { cells: [] }; t.rows.push(t.row); }
      t.cell = { parts: [], colspan: readSpan(value, 'colspan'), rowspan: readSpan(value, 'rowspan') };
      t.row.cells.push(t.cell);
    } else t.cell = null;
  }
  return tables.map(t => ({
    index: t.index, depth: t.depth,
    rows: t.rows.filter(row => row.cells.length).map(row => ({
      cells: row.cells.map(c => ({text: clean(c.parts.join(' ')), colspan: c.colspan, rowspan: c.rowspan}))
    })),
  }));
}
const DAY_MATCH = [
  ['monday', /(?:วัน\s*)?จันทร์|\b(?:mon(?:day)?)\b/i],
  ['tuesday', /(?:วัน\s*)?อังคาร|\b(?:tue(?:sday)?)\b/i],
  ['wednesday', /(?:วัน\s*)?พุธ|\b(?:wed(?:nesday)?)\b/i],
  ['thursday', /(?:วัน\s*)?พฤหัส(?:บดี)?|\b(?:thu(?:rsday)?)\b/i],
  ['friday', /(?:วัน\s*)?ศุกร์|\b(?:fri(?:day)?)\b/i],
  ['saturday', /(?:วัน\s*)?เสาร์|\b(?:sat(?:urday)?)\b/i],
  ['sunday', /(?:วัน\s*)?อาทิตย์|\b(?:sun(?:day)?)\b/i],
];
function dayName(s) { return DAY_MATCH.find(([,r]) => r.test(s))?.[0] ?? null; }
function timeMatches(s) {
  return [...s.matchAll(/(?:^|\D)((?:[01]?\d|2[0-3]))\s*[:.]\s*([0-5]\d)(?!\d)/g)]
    .map(m => `${m[1].padStart(2, '0')}:${m[2]}`);
}
function courseCode(s) {
  return s.match(/(?:^|\D)(\d{8})(?!\d)/)?.[1] ?? null;
}
function describeColumns(headers) {
  return headers.map(raw => {
    const header = String(raw).replace(/\s+/g, ' ').trim();
    if (/(?:รหัสวิชา|course\s*(?:id|code)|subject\s*code)/i.test(header)) return 'courseCode';
    if (/(?:ชื่อ(?:ราย)?วิชา|course\s*name|subject\s*name)/i.test(header)) return 'courseName';
    if (/(?:สอบกลางภาค|mid\s*term)/i.test(header)) return 'midtermExam';
    if (/(?:สอบปลายภาค|final\s*exam)/i.test(header)) return 'finalExam';
    if (/^ssec$/i.test(header)) return 'subSection';
    if (/^codesec$/i.test(header)) return 'sectionCode';
    if (/^namesec$/i.test(header)) return 'sectionName';
    if (/(?:หน่วยกิต|credit)/i.test(header)) return 'credits';
    if (/(?:กลุ่ม|section|^sec$)/i.test(header)) return 'section';
    if (/(?:ห้อง|room)/i.test(header)) return 'room';
    if (/(?:เวลา|time)/i.test(header)) return 'time';
    if (/(?:วัน|day)/i.test(header)) return 'day';
    if (/(?:อาจารย์|ผู้สอน|lecturer|teacher|instructor)/i.test(header)) return 'instructor';
    return 'unknown';
  });
}
export function extractTimetableData(html) {
  const tables = scanTimetableTables(html);
  // Prefer a real 8-column list whose body contains eight-digit course codes.
  const courseCandidates = tables.map(t => {
    const rows = t.rows.filter(r => r.cells.length >= 4);
    const courseRows = rows.slice(1).filter(r => r.cells.some(c => courseCode(c.text)));
    const widthCount = rows.filter(r => r.cells.length === 8).length;
    return { t, rows, courseRows, score: courseRows.length * 8 + widthCount * 2 + (rows.length >= 3 ? 1 : 0) };
  }).filter(x => x.courseRows.length > 0 && x.rows.length >= 3).sort((a,b) => b.score - a.score);
  const bestCourse = courseCandidates[0];
  const headers = bestCourse?.rows[0].cells.map(c => c.text) ?? [];
  const labels = describeColumns(headers);
  const courses = (bestCourse?.courseRows ?? []).map(row => {
    const values = row.cells.map(c => c.text);
    const codeIx = labels.indexOf('courseCode');
    const ix = codeIx >= 0 ? codeIx : values.findIndex(v => courseCode(v));
    const nameIx = labels.indexOf('courseName');
    const creditIx = labels.indexOf('credits');
    return {
      courseCode: ix >= 0 ? courseCode(values[ix]) : null,
      // A second column might be the title, but do not assert unverified semantics.
      courseName: nameIx >= 0 ? values[nameIx] : null,
      courseNameCandidate: nameIx < 0 && ix === 0 ? values[1] || null : null,
      credits: creditIx >= 0 ? values[creditIx] : null,
      cells: values,
    };
  });
  const gridCandidates = tables.map(t => {
    const days = t.rows.filter(r => r.cells.length && dayName(r.cells[0].text));
    const times = t.rows.reduce((m, r) => Math.max(m, r.cells.filter(c => timeMatches(c.text).length).length), 0);
    const width = t.rows.reduce((m,r) => Math.max(m,r.cells.reduce((v,c)=>v+c.colspan,0)),0);
    return {t, days, width, score: days.length * 12 + Math.min(width, 73)/6 + times};
  }).filter(x => x.days.length >= 2 && x.width >= 24).sort((a,b)=>b.score-a.score);
  const bestGrid = gridCandidates[0];
  const weekly = [];
  if (bestGrid) {
    for (const row of bestGrid.days) {
      const day = dayName(row.cells[0].text);
      let offset = 0;
      for (let index = 0; index < row.cells.length; index++) {
        const cell = row.cells[index];
        const startColumn = offset;
        offset += cell.colspan;
        if (index === 0 || !cell.text) continue;
        const times = timeMatches(cell.text);
        weekly.push({
          day, text: cell.text, columnStart: startColumn,
          columnSpan: cell.colspan,
          startTime: times.length >= 2 ? times[0] : null,
          endTime: times.length >= 2 ? times[1] : null,
          hasExplicitTimeRange: times.length >= 2,
        });
      }
    }
  }
  return {
    source: { path: '/registrar/time_table.asp', tableCount: tables.length,
      courseTableIndex: bestCourse?.t.index ?? null, weeklyGridTableIndex: bestGrid?.t.index ?? null },
    headers,
    columnSemantics: labels,
    courses,
    weeklyBlocks: weekly,
    warnings: [
      'ข้อมูลแยกจาก HTML เก่าของ REG โดยประมาณ ควรเทียบกับหน้า REG ก่อนใช้งานจริง',
      'weeklyBlocks อาจรวมข้อความประกอบ/ช่องเวลา ไม่ใช่ทุกบล็อกเป็นวิชาเรียน',
      'ไม่คำนวณวันเวลาเรียนจาก colspan เพราะยังไม่มีหลักฐานยืนยันหน่วยเวลา',
      ...(labels.includes('courseName') ? [] : ['ยังยืนยันคอลัมน์ชื่อวิชาไม่ได้; courseNameCandidate เป็นเพียงข้อสันนิษฐาน']),
    ],
  };
}
export function extractTimetableSummary(html) {
  const full = extractTimetableData(html);
  return {
    ...full.source,
    detectedCourseRows: full.courses.length,
    detectedWeeklyBlocks: full.weeklyBlocks.length,
    detectedWeekdays: [...new Set(full.weeklyBlocks.map(b => b.day))],
    columnCount: full.headers.length,
    columnSemantics: full.columnSemantics,
    explicitTimeRangeBlocks: full.weeklyBlocks.filter(b => b.hasExplicitTimeRange).length,
    note: 'แสดงเฉพาะตัวเลขและชนิดคอลัมน์ ไม่ส่งข้อความจริง ชื่อวิชา รหัสวิชา รหัสนิสิต Cookie หรือค่าฟอร์ม; การแยกข้อมูลยังเป็นการประมาณ',
  };
}
