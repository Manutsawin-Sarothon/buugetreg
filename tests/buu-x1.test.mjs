import test from 'node:test';
import assert from 'node:assert/strict';
import { xEpxCompatible, buildBuuX1 } from '../src/buu-x1.mjs';
import { inspectLoginForm, RegClient } from '../src/asp-reg-client.mjs';

// Independent reference translating the observed browser primitives directly.
const referenceXEpx = (plain, key) => {
  let xor = '';
  for (let i = 0; i < plain.length; i++) xor += String.fromCharCode(plain.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  let s = xor.split('').reverse().join('');
  let out = '';
  for (let i = 0; i < s.length; i++) out += String.fromCharCode(s.charCodeAt(i) ^ 42);
  return btoa(Array.from(new TextEncoder().encode(out), v => String.fromCharCode(v)).join(''));
};
const referenceX1 = (u, p, k) => JSON.stringify(btoa([referenceXEpx(p, k), referenceXEpx(u, k)]));
const key = 'test-base64-looking-key==';

for (const [u, p] of [['example-id', 'example-password'], ['student-123', 'P@ssw0rd!'], ['นักศึกษา', 'ทดสอบ'], ['abc', '💻'], ['', '']]) {
  test('xEpx and x1 equal browser reference using dummy strings', () => {
    assert.equal(xEpxCompatible(u, key, 'dx'), referenceXEpx(u, key));
    assert.equal(buildBuuX1(u, p, key, 'dx'), referenceX1(u, p, key));
  });
}
test('rejects unsupported cipher mode', () => assert.throws(() => xEpxCompatible('x', key, 'zz')));

const loginHtml = `<!DOCTYPE html><html><form method=POST></form><form autocomplete=OFF method=POST action=validate.asp onsubmit="return checki()">
<input type=TEXT id=f_uid size=15 value=""><input type=PASSWORD id=f_pwd size=15>
<input type=hidden NAME=BUILDKEY value=61578><input type=hidden NAME=x1 ID=x1>
<input type=hidden NAME=sk value="${key}"><input type=hidden NAME=fx value=dx><input type=submit value=Login>
<script src=masll1td.js></script></html>`; // Intentionally unclosed form, matching the real page's HTML pattern.

const base = 'https://reg.buu.ac.th';
test('recognizes x1 scripted form despite an unclosed form tag', () => {
  const form = inspectLoginForm(loginHtml, base + '/registrar/login.asp');
  assert.equal(form.flow, 'buu_x1');
  assert.equal(form.actionUrl, base + '/registrar/validate.asp');
  assert.deepEqual(Object.keys(form.fields).sort(), ['BUILDKEY', 'fx', 'sk', 'x1'].sort());
  assert.equal(form.fields.BUILDKEY, '61578');
});
test('submits ONLY named hidden fields with generated x1 and keeps cookies', async () => {
  const calls = [];
  const client = new RegClient({ fetchImpl: async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: init.method, cookie: init.headers.Cookie, body: init.body });
    if (path === '/registrar/login.asp') return new Response(loginHtml, { headers: {'set-cookie':'ASPSESSIONID=mock; Path=/registrar/; HttpOnly'} });
    if (path === '/registrar/validate.asp') return new Response('', {status:302, headers:{location:'/registrar/student.asp'}});
    if (path === '/registrar/student.asp') return new Response('<a href="logout.asp">ออกจากระบบ</a><a href="time_table.asp">ตารางเรียน/สอบ</a>');
    throw new Error('unexpected URL');
  }});
  const result = await client.login('sample-student', 'sample-password');
  assert.equal(result.ok, true);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].cookie, /ASPSESSIONID=mock/);
  const payload = new URLSearchParams(calls[1].body);
  assert.deepEqual([...payload.keys()].sort(), ['BUILDKEY', 'x1', 'sk', 'fx'].sort());
  assert.equal(payload.get('x1'), referenceX1('sample-student', 'sample-password', key));
  assert.equal(payload.get('BUILDKEY'), '61578');
  assert.doesNotMatch(calls[1].body, /sample-student|sample-password/);
});
test('does not follow an unrecognized scripted login flow', () => {
  const fake = loginHtml.replace('return checki()', 'return checkLogin()');
  assert.throws(() => inspectLoginForm(fake, base + '/registrar/login.asp'), e => e.code === 'LOGIN_SCRIPT_REQUIRED');
});
