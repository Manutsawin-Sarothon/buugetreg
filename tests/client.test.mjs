import test from 'node:test';
import assert from 'node:assert/strict';
import { RegClient, RegError, inspectLoginForm, describeLoginPage } from '../src/asp-reg-client.mjs';

const loginForm = `<html><form method="post" action="/registrar/validate.asp"><input type="hidden" name="view" value="abc&amp;xyz"><input type="text" name="userid"><input type="password" name="passwd"><input type="submit" name="go" value="Login"></form></html>`;
const loggedIn = '<html><a href="logout.asp">ออกจากระบบ</a><a href="time_table.asp">ตารางเรียน/สอบ</a></html>';
const base = 'https://reg.buu.ac.th';
const response = (body, init = {}) => new Response(body, { status: init.status ?? 200, headers: { 'content-type': 'text/html; charset=utf-8', ...init.headers } });

test('identifies a valid REG HTML login form including hidden values', () => {
  const form = inspectLoginForm(loginForm, `${base}/registrar/login.asp`);
  assert.equal(form.usernameField, 'userid'); assert.equal(form.passwordField, 'passwd');
  assert.equal(form.fields.view, 'abc&xyz');
  assert.equal(form.method, 'POST');
});
test('rejects untrusted form action', () => {
  assert.throws(()=>inspectLoginForm(loginForm.replace('/registrar/validate.asp','https://other.example/submit'), `${base}/registrar/login.asp`), x=>x.code==='UNTRUSTED_FORM_ACTION');
});
test('successfully follows cookies and redirects, but never accepts just HTTP 200', async () => {
  const calls=[];
  const client = new RegClient({ fetchImpl: async (url, init) => {
    calls.push({url:String(url), method:init.method, cookie:init.headers.Cookie || '', body:init.body});
    if (String(url).endsWith('/login.asp')) return response(loginForm, {headers:{'set-cookie':'ASPSESSION=first; Path=/registrar/; HttpOnly'}});
    if (String(url).endsWith('/validate.asp')) return response('', {status:302,headers:{location:'/registrar/student.asp','set-cookie':'AUTH=ok; Path=/registrar/; HttpOnly'}});
    if (String(url).endsWith('/student.asp')) return response(loggedIn);
    throw new Error('Unexpected path');
  }});
  assert.deepEqual((await client.login('68160101','goodpw')).ok,true);
  assert.match(calls[1].cookie,/ASPSESSION=first/);
  const posted = new URLSearchParams(calls[1].body);
  assert.equal(posted.get('userid'), '68160101');
  assert.equal(posted.get('passwd'), 'goodpw');
  assert.match(calls[2].cookie,/AUTH=ok/);
  assert.equal(calls[2].method,'GET');
});
test('propagates 500 as meaningful diagnostic error', async () => {
  const client = new RegClient({ fetchImpl: async (url) => String(url).endsWith('login.asp') ? response(loginForm) : response('internal error', {status:500}) });
  await assert.rejects(client.login('id','pw'), e=>e.code==='REG_HTTP_500');
});
test('does not claim authentication when a login page is returned', async () => {
  const client = new RegClient({ fetchImpl: async () => response(loginForm) });
  await assert.rejects(client.login('id','badpw'), e=>e.code==='AUTH_REJECTED_OR_CHALLENGED');
});

test('sanitized diagnostics report no credential or cookie values', async () => {
  const page = `<html><script>console.log('anything')</script><iframe src='/registrar/sub-login.asp'></iframe></html>`;
  const child = `<form method="post" action="/registrar/auth.asp"><input type="text" name="userid"><input type="password" name="pass"><input type="hidden" name="secret" value="sensitive-hidden-value"></form>`;
  const client = new RegClient({ fetchImpl: async (url) => String(url).endsWith('sub-login.asp') ? response(child) : response(page) });
  const form = await client.inspect();
  assert.equal(form.usernameField, 'userid');
  assert.equal(form.passwordField, 'pass');
  const diagnostic = await client.diagnose();
  assert.equal(diagnostic.pages[0].framePaths[0], '/registrar/sub-login.asp');
  assert.equal(diagnostic.pages[1].passwordFieldCount, 1);
  assert.doesNotMatch(JSON.stringify(diagnostic), /sensitive-hidden-value/);
});

test('does not scan untrusted iframe URL', async () => {
  const page = `<html><iframe src='https://example.net/collect'></iframe></html>`;
  const urls = [];
  const client = new RegClient({ fetchImpl: async (url) => { urls.push(String(url)); return response(page); } });
  const diagnostic = await client.diagnose();
  assert.equal(diagnostic.pages.length, 1);
  assert.equal(urls.length, 1);
});


test('diagnoses password fields without a name without inventing a form submission', () => {
  const html = `<html><form method="POST" action="/registrar/check.asp" onsubmit="return doLogin()"><input type="text" name="stdId" value="PRIVATE_USER"><input type="password" id="password" value="PRIVATE_PASS"><input type="hidden" name="challenge" value="TOP_SECRET_TOKEN"><button onclick="submitLogin()">Login</button></form><form action="/registrar/other.asp"><input type="hidden" name="x" value="hidden"></form><script src="/registrar/login.js"></script></html>`;
  const summary = describeLoginPage(html, `${base}/registrar/login.asp`);
  assert.equal(summary.formCount, 2);
  assert.equal(summary.passwordFieldCount, 1);
  assert.equal(summary.passwordFieldsHaveNames, false);
  assert.equal(summary.formSummaries[0].unnamedPasswordCount, 1);
  assert.equal(summary.formSummaries[0].hasOnSubmitHandler, true);
  assert.equal(summary.formSummaries[0].actionPath, '/registrar/check.asp');
  assert.equal(summary.hasExternalScripts, true);
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE_USER|PRIVATE_PASS|TOP_SECRET_TOKEN|submitLogin|challenge|stdId/);
  assert.throws(() => inspectLoginForm(html, `${base}/registrar/login.asp`), e => e.code === 'LOGIN_SCRIPT_REQUIRED');
});

test('diagnosis for unnamed password recommends JS flow inspection without posting', async () => {
  const html = `<form><input type="text" name="uid"><input type="password" id="pw"></form>`;
  let calls=0;
  const client = new RegClient({fetchImpl: async(_url, init) => { calls++; assert.equal(init.method, 'GET'); return response(html); }});
  const d=await client.diagnose();
  assert.match(d.diagnosis, /ไม่มี name/);
  assert.equal(calls,1);
});

test('lists unclosed forms instead of dropping the one with the password', () => {
  const html = '<form method="post"></form><form method="post"><input type="text" name="uid"><input type="password" id="pw"><script>const markup = "<form><input type=\\"password\\">";</script>';
  const summary = describeLoginPage(html, `${base}/registrar/login.asp`);
  assert.equal(summary.formCount, 2);
  assert.equal(summary.formSummaries.length, 2);
  assert.equal(summary.unclosedFormCount, 1);
  assert.equal(summary.formSummaries[1].unnamedPasswordCount, 1);
  assert.equal(summary.orphanPasswordCount, 0);
  assert.throws(() => inspectLoginForm(html, `${base}/registrar/login.asp`), x => x.code === 'AMBIGUOUS_LOGIN_FORM');
});

test('ignores fake form/input elements inside scripts and HTML comments', () => {
  const html = '<!-- <form><input type="password" name="secret"> --><script>let html = `<form><input type="password" name="fake"></form>`;</script><form><input type="password" id="visible"></form>';
  const summary = describeLoginPage(html, `${base}/registrar/login.asp`);
  assert.equal(summary.formCount, 1);
  assert.equal(summary.passwordFieldCount, 1);
  assert.equal(summary.formSummaries.length, 1);
  assert.equal(summary.formSummaries[0].unnamedPasswordCount, 1);
});

test('keeps out-of-form password diagnosis separate from unclosed-form diagnosis', () => {
  const html = '<form method="POST"></form><input type="password" id="pw">';
  const summary = describeLoginPage(html, `${base}/registrar/login.asp`);
  assert.equal(summary.unclosedFormCount, 0);
  assert.equal(summary.orphanPasswordCount, 1);
  assert.equal(summary.passwordOutsideParsedForm, true);
});

test('never leaks example hidden tokens or placeholder values in diagnostics', () => {
  const html = '<form><input type="hidden" name="field" value="SECRET_VALUE"><input type="password" value="PRIVATE_PASSWORD"></form>';
  const summary = describeLoginPage(html, `${base}/registrar/login.asp`);
  assert.doesNotMatch(JSON.stringify(summary), /SECRET_VALUE|PRIVATE_PASSWORD|field/);
});


test('onsubmit with unnamed password explicitly requires JavaScript analysis, without POSTing', async () => {
  const html = `<form action="/registrar/validate.asp" method="post" onsubmit="return validateForm()"><input name="uid"><input type="password" id="password"><input name="hidden" type="hidden">`;
  const client = new RegClient({ fetchImpl: async (_url, init) => { assert.equal(init.method, 'GET'); return response(html); } });
  const d = await client.diagnose();
  assert.match(d.diagnosis, /onsubmit JavaScript/);
  await assert.rejects(client.inspect(), error => error.code === 'LOGIN_SCRIPT_REQUIRED');
});
