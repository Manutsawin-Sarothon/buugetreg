/**
 * Navigation for terms available through links rendered by the logged-in BUU REG.
 * Never accept studentid/studentname from caller; these values travel to REG only
 * when they appear in the authenticated HTML's own same-origin navigation links.
 */
export const TERM_PATH = '/registrar/time_table.asp';

function unescapeHref(s) {
  return String(s).replace(/&amp;/gi, '&').replace(/&#38;/gi,'&').replace(/&quot;/gi,'"');
}
function anchorHref(tag) {
  const match = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
  return match ? unescapeHref(match[1] ?? match[2] ?? match[3]) : null;
}
export function parseTermChoice(year, semester) {
  if (!/^(?:25|26)\d{2}$/.test(String(year)) || !/^[123]$/.test(String(semester))) return null;
  return { acadyear: String(year), semester: String(semester) };
}
export function extractTermLinks(html, pageUrl) {
  const origin = new URL(pageUrl).origin;
  const results = new Map();
  const identities = new Set();
  for (const match of String(html).matchAll(/<a\b[^>]*>/gi)) {
    const href = anchorHref(match[0]);
    if (!href || /^javascript:/i.test(href)) continue;
    let target;
    try {target=new URL(href, pageUrl);} catch {continue;}
    if (target.origin !== origin || target.pathname.toLowerCase() !== TERM_PATH) continue;
    const year = target.searchParams.get('acadyear');
    const semester = target.searchParams.get('semester');
    if (!parseTermChoice(year, semester)) continue;
    const studentid = target.searchParams.get('studentid');
    if (studentid) identities.add(studentid);
    // Preserve the original link, including firstday/rnd and any REG-generated
    // parameters, but never return it in a public diagnostic or summary.
    const key = `${year}/${semester}`;
    if (!results.has(key)) results.set(key, {acadyear:year, semester, url:target.href});
  }
  return { links:[...results.values()], identityAmbiguous: identities.size>1,
    identity:identities.size===1?[...identities][0]:null };
}
export function describeTermLinks(html, pageUrl) {
  const info=extractTermLinks(html, pageUrl);
  const years=[...new Set(info.links.map(x=>x.acadyear))].sort((a,b)=>Number(b)-Number(a));
  return { path:TERM_PATH, availableYearHints:years,
    linkedTerms:info.links.map(({acadyear,semester})=>({acadyear,semester})),
    linkedTermCount:info.links.length,
    note:'แสดงเฉพาะเทอมที่ปรากฏเป็นลิงก์ในหน้าปัจจุบัน ไม่ใช่รายชื่อเทอมย้อนหลังทั้งหมด และไม่มี URL, รหัส/ชื่อนิสิต หรือ Cookie' };
}


/**
 * Identify the term actually displayed in REG's timetable heading, NOT the
 * acadyear/semester values in a request URL. Legacy REG can return a fallback
 * timetable while leaving the requested query string intact.
 *
 * This is intentionally conservative: ambiguous headings return null. The
 * caller must never label private timetable data as the selected term unless
 * we can observe both the year and active (unlinked) semester in the HTML.
 */
export function detectDisplayedTerm(html) {
  const safe = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const label = 'ปีการศึกษา';
  const starts = [...safe.matchAll(/ปีการศึกษา/g)];
  const candidates = [];
  const plain = fragment => fragment
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|ensp|emsp);/gi, ' ')
    .replace(/&(?:lt|gt|amp|quot);/gi, ' ')
    .replace(/&#(?:x[0-9a-f]+|\d+);/gi, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  for (const match of starts) {
    // The date range immediately after the term controls ends at 'ระหว่าง'.
    // Requiring this marker avoids scanning course titles, nav menus or links.
    const region = safe.slice(match.index, match.index + 8000);
    const dateLabel = region.indexOf('ระหว่าง');
    if (dateLabel < 0) continue;
    const nav = region.slice(0, dateLabel);
    if (plain(nav).length > 180) continue;
    // In this REG design only the active semester is non-clickable; inactive
    // semesters are anchors. Do not infer the selected term from link URLs.
    const unlinked = plain(nav.replace(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi, ' '));
    const yearMatch = unlinked.match(/ปีการศึกษา\s*(?:[^\d]{0,25})((?:25|26)\d{2})(?!\d)/);
    if (!yearMatch) continue;
    const afterYear = unlinked.slice(yearMatch.index + yearMatch[0].length);
    const semesters = [];
    const rx = /ฤดูร้อน|(?:^|[^\d])([123])(?=[^\d]|$)/g;
    for (const m of afterYear.matchAll(rx)) semesters.push(m[0].includes('ฤดูร้อน') ? '3' : m[1]);
    const unique = [...new Set(semesters)];
    if (unique.length === 1) candidates.push({acadyear:yearMatch[1], semester:unique[0]});
  }
  // Multiple contradictory headings are not reliable.
  const unique = [...new Map(candidates.map(c=>[`${c.acadyear}/${c.semester}`, c])).values()];
  return unique.length === 1 ? unique[0] : null;
}
