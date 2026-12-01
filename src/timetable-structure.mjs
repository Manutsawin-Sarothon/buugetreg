/**
 * Structural-only timetable HTML profile. Never emits text, attributes, input
 * values, URLs with query params, identifiers or individual course details.
 * The legacy REG page uses nested tables and incomplete markup; this is an
 * exploratory scanner, not a browser-equivalent HTML parser.
 */
const stripMarkup = source => String(source ?? '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  .replace(/<!doctype[^>]*>/gi, '');

function cellCategory(raw) {
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|lt|gt|quot|#[0-9]+|#x[0-9a-f]+);/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return 'empty';
  if (/(?:จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์|อาทิตย์|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(text)) return 'day';
  if (/\b(?:[01]?\d|2[0-3])[:.]\d{2}\b/.test(text)) return 'time';
  if (/(?:^|\D)\d{8}(?:\D|$)/.test(text)) return 'eight-digit-number';
  if (/^\d+(?:[.,]\d+)*$/.test(text)) return 'number';
  return 'text';
}
function numericAttr(tag, key) {
  const m = tag.match(new RegExp('\\b' + key + '\\s*=\\s*(?:"(\\d+)"|\'(\\d+)\'|(\\d+))', 'i'));
  return m ? Math.max(1, Math.min(99, Number(m[1] || m[2] || m[3]))) : 1;
}

export function describeTimetableStructure(html) {
  const clean = stripMarkup(html);
  const tables = [];
  const stack = [];
  const re = /<\/?(?:table|tr|td|th)\b[^>]*>/gi;
  let previousEnd = 0;
  let match;
  let totalRows = 0;
  while ((match = re.exec(clean)) !== null) {
    const tag = match[0];
    const closing = /^<\//.test(tag);
    const type = tag.match(/^<\/?(table|tr|td|th)/i)?.[1]?.toLowerCase();
    if (stack.length) {
      const top = stack[stack.length - 1];
      if (top.cell) top.cell.raw += clean.slice(previousEnd, match.index);
    }
    previousEnd = re.lastIndex;
    if (type === 'table') {
      if (!closing) {
        const item = { index: tables.length + 1, depth: stack.length, rows: [], row: null, cell: null };
        tables.push(item);
        stack.push(item);
      } else if (stack.length) {
        stack.pop();
      }
      continue;
    }
    if (!stack.length) continue;
    const t = stack[stack.length - 1];
    if (type === 'tr') {
      if (!closing) {
        t.cell = null;
        t.row = { cells: [], headerCells: 0 };
        t.rows.push(t.row);
        totalRows++;
      } else { t.cell = null; t.row = null; }
    } else if (type === 'td' || type === 'th') {
      if (!closing) {
        if (!t.row) {
          t.row = { cells: [], headerCells: 0 };
          t.rows.push(t.row);
          totalRows++;
        }
        t.cell = { raw: '', colspan: numericAttr(tag, 'colspan'), rowspan: numericAttr(tag, 'rowspan') };
        t.row.cells.push(t.cell);
        if (type === 'th') t.row.headerCells++;
      } else { t.cell = null; }
    }
  }
  const tableSummaries = tables.slice(0, 35).map(t => {
    const rows = t.rows.filter(r => r.cells.length > 0);
    const distinctWidths = [...new Set(rows.map(r => r.cells.reduce((n, c) => n + c.colspan, 0)))].sort((a,b) => a-b);
    const hasDay = rows.some(r => r.cells.some(c => cellCategory(c.raw) === 'day'));
    const hasTime = rows.some(r => r.cells.some(c => cellCategory(c.raw) === 'time'));
    const hasNumber = rows.some(r => r.cells.some(c => cellCategory(c.raw) === 'eight-digit-number'));
    const maxCells = rows.reduce((v, r) => Math.max(v, r.cells.length), 0);
    return {
      index: t.index,
      nestingDepth: t.depth,
      rowCount: rows.length,
      maxCellsPerRow: maxCells,
      distinctExpandedColumnCounts: distinctWidths.slice(0, 12),
      totalHeaderCells: rows.reduce((n, r) => n + r.headerCells, 0),
      hasDayLabels: hasDay,
      hasTimeLabels: hasTime,
      hasEightDigitNumbers: hasNumber,
      sampleRows: rows.slice(0, 6).map(r => ({
        cellCount: r.cells.length,
        categories: r.cells.slice(0, 14).map(c => cellCategory(c.raw)),
        colspan: r.cells.slice(0, 14).map(c => c.colspan),
        rowspan: r.cells.slice(0, 14).map(c => c.rowspan),
      })),
    };
  });
  const likelyCandidates = tableSummaries
    .filter(t => t.rowCount >= 3 && (t.hasDayLabels || t.hasTimeLabels || t.hasEightDigitNumbers))
    .map(t => t.index).slice(0, 12);
  const frameCount = (clean.match(/<(?:frame|iframe)\b/gi) ?? []).length;
  return {
    tableCount: tables.length,
    returnedTableCount: tableSummaries.length,
    totalRowTagCount: totalRows,
    frameCount,
    likelyCandidateTableIndices: likelyCandidates,
    tables: tableSummaries,
    note: 'รายงานเฉพาะโครงสร้าง ไม่มีชื่อ รหัสนิสิต รหัสวิชา ข้อความในตาราง ค่า input หรือ Cookie; การตรวจรูปแบบเป็นเพียงการประมาณ',
  };
}
