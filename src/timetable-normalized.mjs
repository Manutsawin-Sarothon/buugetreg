/**
 * Normalize the course list and weekly grid returned by the legacy REG parser.
 * Runs entirely on the local backend. A normalized export contains timetable
 * details and must be treated as personal data.
 */
const DAYS = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
const asText = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const nonempty = value => { const text = asText(value); return text && text !== '-' ? text : null; };

function fieldFor(row, semantics, label, fallbackIndex = -1) {
  const i = semantics.indexOf(label);
  return (i >= 0 ? row.cells?.[i] : fallbackIndex >= 0 ? row.cells?.[fallbackIndex] : null) ?? null;
}
function timeToMinutes(hhmm) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  if (!match) return null;
  const h = +match[1], m = +match[2];
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? h*60+m : null;
}
function parseClassBlock(block) {
  const day = asText(block.day).toLowerCase();
  if (!DAYS.includes(day)) return null;
  // Only trust explicit times printed in the actual source cell.
  const s = asText(block.text);
  const match = /^(\d{8}(?:-\d{2})?)\s*,\s*([\p{L}\d._-]+)\s+(.+?)\s*\(\s*(\d{1,2}[:.]\d{2})\s*[-–—]\s*(\d{1,2}[:.]\d{2})\s*\)$/u.exec(s);
  if (!match) return null;
  const [, courseCodeFull, section, room, rawStart, rawEnd] = match;
  const startTime = rawStart.replace('.', ':').padStart(5, '0');
  const endTime = rawEnd.replace('.', ':').padStart(5, '0');
  const a = timeToMinutes(startTime), b = timeToMinutes(endTime);
  if (a === null || b === null || b <= a) return null;
  return {
    day, courseCode: courseCodeFull.slice(0,8), courseCodeFull,
    section, room: nonempty(room),
    locationType: /(?:ออนไลน์|online)/i.test(room) ? 'online' : 'unspecified',
    startTime, endTime, durationMinutes: b-a,
  };
}

export function normalizeTimetable(raw) {
  const semantics = Array.isArray(raw?.columnSemantics) ? raw.columnSemantics : [];
  const courseRows = Array.isArray(raw?.courses) ? raw.courses : [];
  const courses = courseRows.map(row => {
    const fullCode = nonempty(fieldFor(row,semantics,'courseCode',0));
    const baseCode = nonempty(row.courseCode) ?? fullCode?.match(/\d{8}/)?.[0] ?? null;
    return {
      courseCode: baseCode,
      courseCodeFull: fullCode,
      courseName: nonempty(row.courseName) ?? nonempty(row.courseNameCandidate),
      section: nonempty(fieldFor(row,semantics,'section',2)),
      subSection: nonempty(fieldFor(row,semantics,'subSection',3)),
      sectionCode: nonempty(fieldFor(row,semantics,'sectionCode',6)),
      sectionName: nonempty(fieldFor(row,semantics,'sectionName',7)),
      credits: nonempty(row.credits),
      exams: {
        midterm: nonempty(fieldFor(row,semantics,'midtermExam',4)),
        final: nonempty(fieldFor(row,semantics,'finalExam',5)),
      },
    };
  });
  const blocks = Array.isArray(raw?.weeklyBlocks) ? raw.weeklyBlocks : [];
  const weeklyClasses = [];
  const unparsedBlocks = [];
  for (const b of blocks) {
    const parsed = parseClassBlock(b);
    if (!parsed) {
      // Only include a reason + day, not raw student-specific text.
      unparsedBlocks.push({ day: DAYS.includes(b?.day) ? b.day : null, reason: 'UNRECOGNIZED_BLOCK' });
      continue;
    }
    let c = courses.find(c => c.courseCodeFull === parsed.courseCodeFull && c.section === parsed.section);
    if (!c) {
      const candidates = courses.filter(c => c.courseCode === parsed.courseCode);
      if (candidates.length === 1) c = candidates[0];
    }
    weeklyClasses.push({ ...parsed, courseName: c?.courseName ?? null,
      courseMatched: Boolean(c), courseKey: `${parsed.courseCodeFull}:${parsed.section}` });
  }
  weeklyClasses.sort((a,b) => DAYS.indexOf(a.day)-DAYS.indexOf(b.day) ||
    a.startTime.localeCompare(b.startTime) || a.courseCodeFull.localeCompare(b.courseCodeFull));
  const summary = {
    courseCount: courses.length,
    sourceBlockCount: blocks.length,
    weeklyClassCount: weeklyClasses.length,
    matchedClassCount: weeklyClasses.filter(b=>b.courseMatched).length,
    unmatchedClassCount: weeklyClasses.filter(b=>!b.courseMatched).length,
    unparsedBlockCount: unparsedBlocks.length,
    weekdays: [...new Set(weeklyClasses.map(b=>b.day))],
    allBlocksParsed: unparsedBlocks.length === 0,
    allClassesMatched: weeklyClasses.every(b=>b.courseMatched),
  };
  return {
    schemaVersion: '1.0',
    source: {system:'BUU REG', path:'/registrar/time_table.asp',
      courseTableIndex:raw?.source?.courseTableIndex ?? null,
      weeklyGridTableIndex:raw?.source?.weeklyGridTableIndex ?? null },
    summary, courses, weeklyClasses, unparsedBlocks,
    warnings: [
      'ข้อมูลนี้ได้จาก HTML ของ BUU REG ผ่านตัวอ่านแบบประมาณ โปรดเทียบกับหน้า REG ก่อนใช้จริง',
      'ชื่อรายวิชาอาจมีประกาศหรือลิงก์เรียนออนไลน์ต่อท้าย เพราะปรากฏในเซลล์เดียวกัน',
      ...(summary.unparsedBlockCount ? ['ยังมีบล็อกเวลาเรียนที่แยกข้อมูลไม่ได้'] : []),
      ...(summary.unmatchedClassCount ? ['บางคาบไม่พบวิชาที่ตรงกันในรายการวิชา'] : []),
    ],
  };
}

export function summarizeNormalizedTimetable(raw) {
  const normalized = normalizeTimetable(raw);
  return {
    schemaVersion: normalized.schemaVersion,
    source: normalized.source,
    ...normalized.summary,
    note: 'ไม่มีชื่อวิชา รหัสวิชา ห้องเรียน รหัสนิสิต ข้อมูลบัญชี คุกกี้ หรือเนื้อหา HTML เหมาะสำหรับส่งเพื่อตรวจผล',
  };
}
