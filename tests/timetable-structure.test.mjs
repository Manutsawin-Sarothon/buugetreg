import test from 'node:test';
import assert from 'node:assert/strict';
import { describeTimetableStructure } from '../src/timetable-structure.mjs';
import { RegClient } from '../src/asp-reg-client.mjs';

const fixture = `<html><script>const fake = '<table><tr><td>SECRET_FAKE</td></tr></table>'</script>
<table><tr><td>PRIVATE_STUDENT_NAME</td><td>PRIVATE_STUDENT_ID</td></tr>
<tr><td>วันจันทร์</td><td>08:00 - 09:00</td><td rowspan="2">88520365</td></tr>
<tr><td>วันอังคาร</td><td colspan="2">Software Engineering</td></tr>
<tr><td>PRIVATE_EMAIL@example.com</td><td>OTHER_PERSONAL_DATA</td></tr>
</table></html>`;

test('profiles table hierarchy and basic schedule signals without raw text', () => {
  const report = describeTimetableStructure(fixture);
  assert.equal(report.tableCount, 1);
  assert.equal(report.tables[0].rowCount, 4);
  assert.equal(report.tables[0].hasDayLabels, true);
  assert.equal(report.tables[0].hasTimeLabels, true);
  assert.deepEqual(report.likelyCandidateTableIndices, [1]);
  assert.equal(report.tables[0].sampleRows[2].colspan[1], 2);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_STUDENT|PRIVATE_EMAIL|88520365|Software Engineering|OTHER_PERSONAL_DATA|SECRET_FAKE/);
});

test('counts nested tables independently', () => {
  const report = describeTimetableStructure('<table><tr><td>Outer<table><tr><td>inner</td></tr></table></td></tr></table>');
  assert.equal(report.tableCount, 2);
  assert.equal(report.tables[0].rowCount, 1);
  assert.equal(report.tables[1].rowCount, 1);
  assert.deepEqual(report.tables.map(t => t.nestingDepth), [0, 1]);
});

test('read-only profile of authenticated timetable uses GET and returns no secrets', async () => {
  const requested=[];
  const client = new RegClient({fetchImpl: async (url, init) => {
    requested.push([new URL(url).pathname, init.method]);
    return new Response(fixture, { headers: {'content-type':'text/html; charset=utf-8'} });
  }});
  const result = await client.inspectTimetableStructure();
  assert.deepEqual(requested, [['/registrar/time_table.asp','GET']]);
  assert.equal(result.urlPath, '/registrar/time_table.asp');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_STUDENT|PRIVATE_EMAIL|88520365/);
});

test('rejects timetable profile if REG returns a password login form', async () => {
  const client = new RegClient({fetchImpl: async () => new Response('<form><input type="password" name="pwd"></form>')});
  await assert.rejects(client.inspectTimetableStructure(), err => err.code === 'TIMETABLE_REQUIRES_LOGIN');
});
