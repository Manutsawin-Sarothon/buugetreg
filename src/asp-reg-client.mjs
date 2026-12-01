/**
 * An experimental form+cookie session client for a legacy ASP registration site.
 * This is NOT an official BUU API/SSO client. It only supports HTML form POSTs;
 * JavaScript challenges, CAPTCHA, or policy restrictions require official support.
 */
import { buildBuuX1 } from './buu-x1.mjs';
import { describeTimetableStructure } from './timetable-structure.mjs';
import { extractTimetableData, extractTimetableSummary } from './timetable-data.mjs';
import { normalizeTimetable, summarizeNormalizedTimetable } from './timetable-normalized.mjs';
import { TERM_PATH, parseTermChoice, extractTermLinks, describeTermLinks, detectDisplayedTerm } from './timetable-terms.mjs';

export const DEFAULT_REG_BASE = 'https://reg.buu.ac.th';

export class RegError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'RegError';
    this.code = code;
    this.status = status;
  }
}

function decodeEntities(str) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return String(str ?? '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const n = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return named[entity.toLowerCase()] ?? all;
  });
}

function attrs(text) {
  const out = {};
  const input = text.replace(/^<\/?[\w-]+\b/i, '').replace(/\/?\s*>$/, '');
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of input.matchAll(re)) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

/** Sanitized diagnostics: no HTML body, query strings, password, or cookies. */
function childFrameUrls(html, pageUrl) {
  const out = [];
  for (const match of html.matchAll(/<(?:frame|iframe)\b[^>]*>/gi)) {
    const attr = attrs(match[0]);
    if (!attr.src) continue;
    try {
      const dest = new URL(attr.src, pageUrl);
      if (dest.origin === new URL(pageUrl).origin &&
          dest.pathname.toLowerCase().startsWith('/registrar/') &&
          !out.some(v => v.href === dest.href)) out.push(dest);
    } catch { /* malformed link, leave untouched */ }
  }
  return out.slice(0, 5);
}

/**
 * A tolerant structural scanner. Unlike a single <form>...</form> regex, this
 * lists unclosed forms and ignores fake HTML embedded in scripts/comments.
 * It is a diagnostic aid, not a browser-equivalent HTML parser.
 */
function scanStructure(html) {
  const forms = [];
  const orphanControls = [];
  const allControls = [];
  let active = null;
  let nestedFormTags = 0;
  let orphanCloseFormTags = 0;
  const tagRx = /<\s*(\/?)\s*([a-z][a-z0-9:-]*)\b/gi;
  let cursor = 0;
  while (cursor < html.length) {
    const i = html.indexOf('<', cursor);
    if (i === -1) break;
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      cursor = end < 0 ? html.length : end + 3;
      continue;
    }
    tagRx.lastIndex = i;
    const token = tagRx.exec(html);
    if (!token || token.index !== i) { cursor = i + 1; continue; }
    let end = tagRx.lastIndex;
    let quote = null;
    while (end < html.length) {
      const ch = html[end];
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') { end++; break; }
      end++;
    }
    if (end > html.length || html[end - 1] !== '>') break;
    const tag = token[2].toLowerCase();
    const close = token[1] === '/';
    const raw = html.slice(i, end);
    cursor = end;
    if (tag === 'script' || tag === 'style') {
      if (!close) {
        const re = new RegExp('\\s*<\\/\\s*' + tag + '\\s*>', 'ig');
        re.lastIndex = end;
        const found = re.exec(html);
        cursor = found ? re.lastIndex : html.length;
      }
      continue;
    }
    if (tag === 'form') {
      if (close) {
        if (active) { active.closed = true; active = null; }
        else orphanCloseFormTags++;
      } else {
        const newForm = { attributes: attrs(raw), controls: [], closed: false, nested: Boolean(active), start: i };
        if (active) nestedFormTags++;
        forms.push(newForm);
        // Separate the new form as a diagnostic region, but flag nested tags as ambiguous.
        active = newForm;
      }
    } else if (!close && ['input', 'button', 'select', 'textarea'].includes(tag)) {
      const c = { ...attrs(raw), _tag: tag };
      allControls.push(c);
      if (active) active.controls.push(c);
      else orphanControls.push(c);
    }
  }
  return { forms, allControls, orphanControls, nestedFormTags, orphanCloseFormTags };
}

function summarizeForm(form, pageUrl, index) {
  const a = form.attributes;
  const controls = form.controls;
  const pw = controls.filter(i => (i.type || '').toLowerCase() === 'password');
  let actionType = 'none';
  let actionPath = null;
  if (a.action) {
    try {
      const target = new URL(a.action, pageUrl);
      actionType = target.origin === new URL(pageUrl).origin ? 'same-origin' : 'external';
      if (actionType === 'same-origin') actionPath = target.pathname;
    } catch { actionType = 'invalid'; }
  }
  return {
    index, method: (a.method || 'GET').toUpperCase(), actionType, actionPath,
    closed: form.closed, nested: form.nested,
    controlCount: controls.length,
    namedControlCount: controls.filter(c => Boolean(c.name)).length,
    unnamedPasswordCount: pw.filter(c => !c.name).length,
    namedPasswordCount: pw.filter(c => Boolean(c.name)).length,
    passwordWithIdCount: pw.filter(c => Boolean(c.id)).length,
    hiddenInputCount: controls.filter(c => (c.type || '').toLowerCase() === 'hidden').length,
    submitControlCount: controls.filter(c => ['submit', 'image', 'button'].includes((c.type || '').toLowerCase()) || c._tag === 'button').length,
    hasOnSubmitHandler: Boolean(a.onsubmit),
    hasInlineControlHandlers: controls.some(c => Object.keys(c).some(k => k.startsWith('on'))),
  };
}

/** Structure only: never return HTML, script contents, form field names or values. */
export function describeLoginPage(html, pageUrl) {
  const parsed = scanStructure(html);
  const inputs = parsed.allControls.filter(x => x._tag === 'input');
  const passwords = inputs.filter(x => (x.type || '').toLowerCase() === 'password');
  const orphanPasswords = parsed.orphanControls.filter(x => (x.type || '').toLowerCase() === 'password');
  return {
    path: new URL(pageUrl).pathname,
    formCount: parsed.forms.length,
    formSummaryCount: parsed.forms.length,
    unclosedFormCount: parsed.forms.filter(f => !f.closed).length,
    nestedFormTagCount: parsed.nestedFormTags,
    unmatchedFormCloseCount: parsed.orphanCloseFormTags,
    passwordFieldCount: passwords.length,
    passwordFieldsHaveNames: passwords.every(i => Boolean(i.name)),
    hasTextInput: inputs.some(i => ['text', 'email', ''].includes((i.type || 'text').toLowerCase())),
    formSummaries: parsed.forms.map((form, i) => summarizeForm(form, pageUrl, i + 1)),
    passwordOutsideParsedForm: orphanPasswords.length > 0, // compatibility with v0.3
    orphanPasswordCount: orphanPasswords.length,
    orphanPasswordWithFormAttributeCount: orphanPasswords.filter(x => Boolean(x.form)).length,
    framePaths: childFrameUrls(html, pageUrl).map(u => u.pathname),
    hasMetaRefresh: /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(html),
    hasScripts: /<script\b/i.test(html),
    hasExternalScripts: /<script\b[^>]*\bsrc\s*=/i.test(html),
    mightAlreadyBeLoggedIn: /logout\.asp/i.test(html) && /student\.asp/i.test(pageUrl),
    likelyFormInJavascript: passwords.length === 0 && /<script\b/i.test(html),
  };
}

/**
 * Recognize only the *observed* BUU scripted login form. This permits an
 * unclosed form tag (observed on the legacy REG page), but not nested tags.
 * Deliberately avoids guessing names, calling foreign URLs, or evaluating JS.
 */
function inspectKnownBuuX1Form(parsed, pageUrl) {
  if (parsed.nestedFormTags || parsed.orphanCloseFormTags) return null;
  for (const form of parsed.forms) {
    const attr = form.attributes;
    if ((attr.method || 'GET').toUpperCase() !== 'POST') continue;
    if (!/^\s*return\s+checki\s*\(\s*\)\s*;?\s*$/i.test(attr.onsubmit || '')) continue;
    let action;
    try { action = new URL(attr.action, pageUrl); }
    catch { continue; }
    if (action.origin !== new URL(pageUrl).origin ||
        action.pathname.toLowerCase() !== '/registrar/validate.asp') continue;
    const inputs = form.controls.filter(c => c._tag === 'input' && !('disabled' in c));
    const id = name => inputs.find(c => c.id?.toLowerCase() === name);
    const user = id('f_uid');
    const pass = id('f_pwd');
    if (!user || !pass || user.name || pass.name ||
        !['text', ''].includes((user.type || '').toLowerCase()) ||
        (pass.type || '').toLowerCase() !== 'password') continue;
    const hidden = name => inputs.find(c => (c.name || '').toLowerCase() === name.toLowerCase() &&
        (c.type || '').toLowerCase() === 'hidden');
    const x1 = hidden('x1');
    const sk = hidden('sk');
    const fx = hidden('fx');
    const build = hidden('BUILDKEY');
    if (!x1 || !sk?.value || fx?.value !== 'dx' || !build) continue;
    // Preserve fresh HTML values verbatim, including BUILDKEY (it may change
    // on each GET). Never invent or hard-code the login key values.
    const fields = {};
    for (const c of inputs) {
      if (!c.name || (c.type || '').toLowerCase() !== 'hidden') continue;
      fields[c.name] = c.value ?? '';
    }
    return {
      flow: 'buu_x1', actionUrl: action.href, pageUrl,
      method: 'POST', usernameField: null, passwordField: null,
      fields, key: sk.value, mode: fx.value,
      detectedFields: inputs.filter(c => c.name).map(c => ({ name: c.name, type: c.type ?? 'text' })),
    };
  }
  return null;
}

export function inspectLoginForm(html, pageUrl, options = {}) {
  const parsed = scanStructure(html);
  const knownScript = inspectKnownBuuX1Form(parsed, pageUrl);
  if (knownScript) return knownScript;
  // A password input without a name is NOT included in regular HTML form POSTs.
  // An onsubmit script may transform it into a hidden field or use fetch/XHR.
  // Never invent a field name or submit credentials until this is verified in an authorized browser session.
  const candidates = parsed.forms.filter(f => f.controls.some(x => (x.type ?? '').toLowerCase() === 'password'));
  if (candidates.some(f =>
    f.attributes.onsubmit &&
    f.controls.some(x => (x.type ?? '').toLowerCase() === 'password' && !x.name))) {
    throw new RegError('LOGIN_SCRIPT_REQUIRED', 'REG มีช่อง Password ที่ไม่มี name และใช้ onsubmit JavaScript ต้องตรวจ DOM และวิธีส่งคำขอจริงก่อน ไม่สามารถ POST ฟอร์ม HTML ปกติได้');
  }
  // If HTML is malformed, do not guess which controls belong to which form.
  if (parsed.nestedFormTags || parsed.forms.some(f => !f.closed)) {
    throw new RegError('AMBIGUOUS_LOGIN_FORM', 'REG มี Form ไม่สมบูรณ์หรือซ้อนกัน ต้องตรวจ DOM จากเบราว์เซอร์ก่อนส่งรหัสผ่าน');
  }
  for (const f of candidates) {
    const inputs = f.controls.filter(x => x._tag === 'input');
    const pw = inputs.find(x => x.type?.toLowerCase() === 'password' && x.name);
    if (!pw) continue;
    const textFields = inputs.filter(x => x.name && !('disabled' in x) && ['text','email','tel','number',''].includes((x.type ?? 'text').toLowerCase()));
    const user = options.usernameField
      ? inputs.find(x => x.name === options.usernameField)
      : (textFields.find(x => /user|login|student|std|userid|account|idcode|username/i.test(`${x.name} ${x.id ?? ''}`)) ?? (textFields.length === 1 ? textFields[0] : undefined));
    const pass = options.passwordField ? inputs.find(x => x.name === options.passwordField) : pw;
    if (!user?.name || !pass?.name) throw new RegError('LOGIN_FIELD_UNKNOWN', 'ตรวจไม่พบช่องชื่อผู้ใช้หรือรหัสผ่านที่แน่ชัด กรุณาตรวจฟอร์มจริงและกำหนดชื่อฟิลด์');
    const fa = f.attributes;
    const actionUrl = new URL(fa.action || pageUrl, pageUrl);
    const pageOrigin = new URL(pageUrl).origin;
    if (actionUrl.origin !== pageOrigin || !actionUrl.pathname.startsWith('/registrar/')) {
      throw new RegError('UNTRUSTED_FORM_ACTION', 'ฟอร์มเปลี่ยนปลายทางออกจากโดเมน REG ที่อนุญาต');
    }
    const fields = {};
    for (const item of inputs) {
      if (!item.name || 'disabled' in item || ['password', 'file', 'button', 'reset', 'image'].includes((item.type ?? '').toLowerCase())) continue;
      if (['checkbox', 'radio'].includes((item.type ?? '').toLowerCase()) && !('checked' in item)) continue;
      if ((item.type ?? '').toLowerCase() === 'submit') continue;
      fields[item.name] = item.value ?? '';
    }
    const submit = inputs.find(x => (x.type ?? '').toLowerCase() === 'submit' && x.name);
    if (submit) fields[submit.name] = submit.value ?? '';
    fields[user.name] = '';
    fields[pass.name] = '';
    return { actionUrl: actionUrl.href, method: (fa.method ?? 'get').toUpperCase(), usernameField: user.name,
      passwordField: pass.name, fields, detectedFields: inputs.map(x => ({ name: x.name || '', type: x.type ?? 'text' })).filter(x => x.name) };
  }
  throw new RegError('LOGIN_FORM_NOT_FOUND', 'REG ไม่ได้แสดงฟอร์มล็อกอิน HTML ที่ระบบรองรับ');
}

function getCookieHeader(cookieJar, url) {
  const parsed = new URL(url);
  return [...cookieJar.values()].filter(c => (!c.secure || parsed.protocol === 'https:') &&
      parsed.hostname === c.host && (parsed.pathname === c.path || parsed.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/')) &&
      (!c.expires || Date.now() < c.expires))
    .map(c => `${c.name}=${c.value}`).join('; ');
}
function saveSetCookie(cookieJar, header, url) {
  if (!header) return;
  const u = new URL(url);
  const [nameValue, ...options] = header.split(';');
  const idx = nameValue.indexOf('=');
  if (idx < 1) return;
  const name = nameValue.slice(0, idx).trim();
  const value = nameValue.slice(idx + 1).trim();
  const rec = { name, value, host: u.hostname, path: '/registrar/', secure: false, expires: null };
  for (const opt of options) {
    const [rawKey, ...rawVal] = opt.trim().split('=');
    const key = rawKey.toLowerCase(); const val = rawVal.join('=');
    if (key === 'path' && val.startsWith('/')) rec.path = val;
    if (key === 'secure') rec.secure = true;
    if (key === 'max-age' && Number.isFinite(Number(val))) rec.expires = Date.now() + 1000 * Number(val);
    if (key === 'expires' && !Number.isNaN(Date.parse(val))) rec.expires = Date.parse(val);
  }
  cookieJar.set(`${rec.host}|${rec.path}|${name}`, rec);
}

export class RegClient {
  constructor({ fetchImpl = fetch, base = DEFAULT_REG_BASE, timeoutMs = 12000, usernameField, passwordField } = {}) {
    if(new URL(base).origin !== DEFAULT_REG_BASE) throw new RegError('UNTRUSTED_TARGET','Only the BUU REG host is permitted',400);
    this.fetchImpl = fetchImpl;
    this.origin = new URL(base).origin;
    this.base = this.origin;
    this.jar = new Map();
    this.timeoutMs = timeoutMs;
    this.usernameField = usernameField;
    this.passwordField = passwordField;
  }
  async request(path, { method = 'GET', body, referer } = {}) {
    const startUrl = new URL(path, this.base);
    if (startUrl.origin !== this.origin || !startUrl.pathname.startsWith('/registrar/')) {
      throw new RegError('UNTRUSTED_TARGET', 'ไม่อนุญาตให้ส่งคำขอไปยังปลายทางภายนอก REG');
    }
    let url = startUrl;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const cookie = getCookieHeader(this.jar, url.href);
      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: {
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
            ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
            ...(referer ? { Referer: referer } : {}),
          },
          body, redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        throw new RegError('REG_NETWORK_FAILURE', 'เชื่อมต่อ REG ไม่สำเร็จหรือหมดเวลา', 502);
      }
      for (const v of (response.headers.getSetCookie?.() ?? [])) saveSetCookie(this.jar, v, url.href);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        url = new URL(location, url);
        if (url.origin !== this.origin || !url.pathname.startsWith('/registrar/')) throw new RegError('REG_REDIRECT_UNTRUSTED', 'REG ส่งต่อไปยังโดเมนที่ไม่รองรับ');
        if (response.status === 303 || (response.status !== 307 && response.status !== 308 && method === 'POST')) { method = 'GET'; body = undefined; }
        referer = undefined;
        continue;
      }
      if (response.status === 500) throw new RegError('REG_HTTP_500', 'REG ตอบ HTTP 500 ระหว่างดำเนินการ ต้องตรวจคำขอเทียบกับเบราว์เซอร์จริง', 502);
      if (response.status >= 400) throw new RegError('REG_HTTP_ERROR', `REG ตอบ HTTP ${response.status}`, 502);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 2_000_000) throw new RegError('REG_RESPONSE_TOO_LARGE', 'หน้า REG มีขนาดเกินขีดจำกัด');
      const ct = response.headers.get('content-type') ?? '';
      const charset = ct.match(/charset\s*=\s*([^;\s]+)/i)?.[1] || 'windows-874';
      let html;
      try { html = new TextDecoder(charset).decode(bytes); }
      catch { html = new TextDecoder('utf-8').decode(bytes); }
      return { html, url: url.href, status: response.status };
    }
    throw new RegError('REG_TOO_MANY_REDIRECTS', 'REG Redirect มากเกินไป');
  }
  async inspect() {
    const page = await this.request('/registrar/login.asp');
    const candidates = [page];
    // Some older ASP sites load the actual login page inside a same-origin frameset.
    // Only follow REG frames and never send credentials to guessed URLs.
    const seen = new Set([page.url]);
    for (let i = 0; i < candidates.length && i < 6; i++) {
      const item = candidates[i];
      try {
        const form = inspectLoginForm(item.html, item.url,
          { usernameField: this.usernameField, passwordField: this.passwordField });
        return { ...form, pageUrl: item.url };
      } catch (e) {
        if (!(e instanceof RegError) || e.code !== 'LOGIN_FORM_NOT_FOUND') throw e;
      }
      if (i >= 2) continue; // At most two additional frame depths
      for (const u of childFrameUrls(item.html, item.url)) {
        if (seen.has(u.href) || candidates.length >= 6) continue;
        seen.add(u.href);
        candidates.push(await this.request(u.href));
      }
    }
    throw new RegError('LOGIN_FORM_NOT_FOUND', 'ตรวจหน้า REG และ Frame ที่เกี่ยวข้องแล้ว ยังไม่พบฟอร์ม Username/Password แบบ HTML');
  }
  async diagnose() {
    const page = await this.request('/registrar/login.asp');
    const summaries = [describeLoginPage(page.html, page.url)];
    const seen = new Set([page.url]);
    const frames = childFrameUrls(page.html, page.url);
    for (const u of frames) {
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      try {
        const frame = await this.request(u.href);
        summaries.push(describeLoginPage(frame.html, frame.url));
      } catch (e) {
        summaries.push({ path: u.pathname, error: e instanceof RegError ? e.code : 'NETWORK_ERROR' });
      }
    }
    return {
      ok: true,
      pages: summaries,
      diagnosis: summaries.some(x => x.formSummaries?.some(f => f.hasOnSubmitHandler && f.unnamedPasswordCount > 0))
        ? 'พบฟอร์ม POST ที่ใช้ onsubmit JavaScript และมี Password ไม่มี name ต้องตรวจ DOM ในเบราว์เซอร์และวิธีส่งคำขอจริง ไม่ควร POST รหัสผ่านโดยเดาชื่อฟิลด์'
        : summaries.some(x => x.unclosedFormCount > 0 || x.nestedFormTagCount > 0)
        ? 'HTML มี Form ไม่ปิดหรือซ้อนกัน ตัวอ่านเวอร์ชันก่อนอาจนับฟอร์มไม่ครบ ต้องตรวจ DOM ในเบราว์เซอร์ก่อนส่งบัญชี'
        : summaries.some(x => x.passwordFieldCount > 0 && x.passwordFieldsHaveNames === false)
          ? 'พบ Password ไม่มี name ซึ่งอาจใช้ JavaScript จัดการ แต่ยังสรุปกลไกการส่งข้อมูลไม่ได้ ห้ามเดาชื่อฟิลด์'
        : summaries.some(x => x.passwordFieldCount > 0)
          ? 'พบช่อง Password ที่มี name แล้ว ตรวจ Form Action และฟิลด์ Username ผ่าน /api/buu/form-info'
          : frames.length > 0
            ? 'หน้า REG ใช้ Frame แต่ไม่พบช่องรหัสผ่าน อาจอยู่ในหน้าอื่นหรือถูกสร้างด้วย JavaScript'
            : 'หน้า REG ไม่มีช่องรหัสผ่านใน HTML ที่ Backend ได้รับ ต้องตรวจเส้นทางเข้าหน้า Login หรือการทำงานของ JavaScript',
      note: 'รายงานเฉพาะโครงสร้าง ไม่รวม HTML, ชื่อฟิลด์, ค่าของฟอร์ม, โค้ด JavaScript, รหัสผ่าน หรือ Session Cookie',
    };
  }
  async login(username, password) {
    const form = await this.inspect();
    if (form.method !== 'POST') throw new RegError('NON_POST_LOGIN_FORM', 'REG ใช้การส่งฟอร์มที่ไม่รองรับ โปรดตรวจรูปแบบจริงก่อนทำต่อ');
    const data = new URLSearchParams(form.fields);
    if (form.flow === 'buu_x1') {
      // The original page uses checki() to populate named hidden input x1.
      // f_uid/f_pwd have ids but no names, so raw credentials MUST NOT be POSTed.
      const x1Field = Object.keys(form.fields).find(n => n.toLowerCase() === 'x1');
      data.set(x1Field, buildBuuX1(username, password, form.key, form.mode));
    } else {
      data.set(form.usernameField, username);
      data.set(form.passwordField, password);
    }
    const result = await this.request(form.actionUrl, { method: 'POST', body: data.toString(), referer: form.pageUrl });
    // Do not mistake a generic HTTP 200 or a public timetable page for authentication success.
    const successful = new URL(result.url).pathname.toLowerCase().includes('student.asp') &&
      /ออกจากระบบ|logout\.asp/i.test(result.html) && /ตารางเรียน\/สอบ|time_table\.asp/i.test(result.html);
    if (!successful) {
      if (/<input\b[^>]*type\s*=\s*['"]?password/i.test(result.html))
        throw new RegError('AUTH_REJECTED_OR_CHALLENGED', 'REG ยังแสดงหน้าล็อกอิน อาจเป็นข้อมูลไม่ถูกต้องหรือมีขั้นตอนยืนยันเพิ่มเติม', 401);
      throw new RegError('AUTH_UNCONFIRMED', 'ยังยืนยันไม่ได้ว่า REG ให้เซสชันนิสิตสำเร็จ กรุณาตรวจ Redirect และกลไกล็อกอินจริง', 502);
    }
    return { ok: true, regClient: this };
  }
  /** Follow REG-provided links, but verify the term shown in the HTML. */
  async readTimetableForTerm(acadyear, semester, {summaryOnly=false,requireStructure=false}={}) {
    const wanted=parseTermChoice(acadyear,semester);
    if(!wanted) throw new RegError('INVALID_TERM','ปีการศึกษาหรือภาคเรียนไม่ถูกต้อง',400);
    const targetKey=`${wanted.acadyear}/${wanted.semester}`;
    const start=await this.request(TERM_PATH);
    const queue=[{page:start}];
    const visitedUrls=new Set();
    let ownerId=null;
    let lastObserved=null;
    let requests=1;
    while(queue.length && requests<=12) {
      const entry=queue.shift();
      if(entry.url && visitedUrls.has(entry.url)) continue;
      if(!entry.page && requests>=12) break;
      const current=entry.page || await this.request(entry.url,{referer:this.origin+TERM_PATH});
      if(!entry.page) requests++;
      if(visitedUrls.has(current.url)) continue;
      visitedUrls.add(current.url);
      if (/<input\b[^>]*type\s*=\s*['"]?password/i.test(current.html))
        throw new RegError('TIMETABLE_REQUIRES_LOGIN','REG ส่งหน้าล็อกอินแทนตารางเรียน',401);
      const nav=extractTermLinks(current.html,current.url);
      if(nav.identityAmbiguous || (ownerId && nav.identity && nav.identity!==ownerId))
        throw new RegError('TERM_IDENTITY_CONFLICT','REG แสดงลิงก์ข้ามบัญชี จึงหยุดเพื่อความปลอดภัย',502);
      if(!ownerId) ownerId=nav.identity;
      const observed=detectDisplayedTerm(current.html);
      if(observed) {
        lastObserved=observed;
        if(`${observed.acadyear}/${observed.semester}`===targetKey) {
          const source=extractTimetableData(current.html);
          if(requireStructure && source.source?.courseTableIndex===null && source.source?.weeklyGridTableIndex===null && !/ไม่พบข้อมูล|ไม่มีข้อมูล|ยังไม่ได้ลงทะเบียน|ไม่พบรายวิชา|ไม่มีรายวิชา|No (?:courses|classes|data)/i.test(current.html))
            throw new RegError('TIMETABLE_STRUCTURE_UNRECOGNIZED','ยืนยันเทอมได้ แต่ไม่รู้จักโครงสร้างตาราง จึงไม่แสดงเป็นเทอมว่าง',502);
          const result=summaryOnly?summarizeNormalizedTimetable(source):normalizeTimetable(source);
          return {...result, selectedTerm:wanted, displayedTerm:observed, termVerified:true,
            selectionCheck:'Verified against visible REG heading. firstday preserved from REG links; weekly times describe the returned week only.'};
        }
      }
      // Fetch one page at a time. Never spend the request budget on every sibling
      // before examining the target response. Only follow navigation present in HTML.
      const choices=nav.links.filter(x=>!visitedUrls.has(x.url) && !queue.some(q=>q.url===x.url));
      queue.push(...choices);
      const distance=x=>Math.abs(+x.acadyear-+wanted.acadyear)*10+(x.semester===wanted.semester?0:1);
      queue.sort((a,b)=>distance(a)-distance(b));
    }
    if(lastObserved) {
      const actual=`${lastObserved.acadyear}/${lastObserved.semester}`;
      throw new RegError('TERM_RESPONSE_MISMATCH',
        `REG ยังไม่แสดงตาราง ${targetKey} (ตรวจพบ ${actual}) จึงไม่แสดงตารางผิดเทอม กรุณาตรวจเทอมใน REG ทางการ`,409);
    }
    throw new RegError('TERM_UNVERIFIED',
      `ยังยืนยันปี/ภาคเรียนที่ REG แสดงจริงไม่ได้ จึงไม่แสดงข้อมูลเป็นเทอม ${targetKey} เพื่อป้องกันตารางผิด`,409);
  }
  async readVerifiedCurrentTimetable() {
    const r=await this.request(TERM_PATH);
    if (/<input\b[^>]*type\s*=\s*['"]?password/i.test(r.html))
      throw new RegError('TIMETABLE_REQUIRES_LOGIN','REG ส่งหน้าล็อกอินแทนตารางเรียน',401);
    const observed=detectDisplayedTerm(r.html);
    if(!observed) throw new RegError('TERM_UNVERIFIED','ยังยืนยันปีและภาคเรียนจาก HTML ไม่ได้',409);
    const nav=extractTermLinks(r.html,r.url);
    if(nav.identityAmbiguous) throw new RegError('TERM_IDENTITY_CONFLICT','REG แสดงลิงก์ข้ามบัญชี',502);
    const source=extractTimetableData(r.html);
    if(source.source?.courseTableIndex===null && source.source?.weeklyGridTableIndex===null && !/ไม่พบข้อมูล|ไม่มีข้อมูล|ยังไม่ได้ลงทะเบียน|ไม่พบรายวิชา|ไม่มีรายวิชา|No (?:courses|classes|data)/i.test(r.html))
      throw new RegError('TIMETABLE_STRUCTURE_UNRECOGNIZED','ไม่รู้จักโครงสร้างตาราง ไม่สามารถยืนยันว่าเทอมนี้ว่าง',502);
    return {...normalizeTimetable(source),selectedTerm:observed,displayedTerm:observed,termVerified:true};
  }
  async inspectTimetableTerms() {
    const r=await this.request(TERM_PATH);
    if (/<input\b[^>]*type\s*=\s*['"]?password/i.test(r.html))
      throw new RegError('TIMETABLE_REQUIRES_LOGIN','REG ส่งหน้าล็อกอินแทนตารางเรียน',401);
    return describeTermLinks(r.html,r.url);
  }
  async readTimetableData({ summaryOnly = false } = {}) {
    const r = await this.request('/registrar/time_table.asp');
    if (/<input\b[^>]*type\s*=\s*['"]?password/i.test(r.html)) {
      throw new RegError('TIMETABLE_REQUIRES_LOGIN', 'REG ส่งกลับหน้าล็อกอินแทนตารางเรียน', 401);
    }
    return summaryOnly ? extractTimetableSummary(r.html) : extractTimetableData(r.html);
  }
  async readTimetableNormalized({ summaryOnly = false } = {}) {
    const source = await this.readTimetableData();
    return summaryOnly ? summarizeNormalizedTimetable(source) : normalizeTimetable(source);
  }
  async inspectTimetableStructure() {
    const r = await this.request('/registrar/time_table.asp');
    if (/<input\b[^>]*type\s*=\s*['"]?password/i.test(r.html)) {
      throw new RegError('TIMETABLE_REQUIRES_LOGIN', 'REG ส่งกลับหน้าล็อกอินแทนตารางเรียน', 401);
    }
    return { urlPath: new URL(r.url).pathname, ...describeTimetableStructure(r.html) };
  }
  async checkTimetable() {
    const r = await this.request('/registrar/time_table.asp');
    const likelyTimetable = /Day\/Time|ตารางเรียน\/สอบ|รายวิชา|รหัสวิชา/i.test(r.html) && !/<input\b[^>]*type\s*=\s*['"]?password/i.test(r.html);
    return { reachable: likelyTimetable, urlPath: new URL(r.url).pathname };
  }
}
