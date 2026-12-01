import test from 'node:test';
import assert from 'node:assert/strict';
import { scanTimetableTables, extractTimetableData, extractTimetableSummary } from '../src/timetable-data.mjs';
import { RegClient } from '../src/asp-reg-client.mjs';

const table = content => `<table border=0>${content}</table>`;
const fillers = Array.from({length:22}, (_,i) => table(`<tr><td>filler ${i+1}</td></tr>`));
const times = Array.from({length:11},(_,i)=>`<td colspan='6'>${String(i+7).padStart(2,'0')}:00</td>`).join('');
fillers[7] = table(`<tr>${'<td></td>'.repeat(73)}</tr>
<tr><td colspan=6>Day/Time</td>${times}<td></td></tr>
<tr><td colspan=6>วันจันทร์</td><td colspan=6>&nbsp;</td><td colspan=12>09:00 - 11:00 Java Basics</td><td colspan=48></td><td></td></tr>
<tr><td colspan=6>วันอังคาร</td><td colspan=12>11.00 - 12.00 Probability</td><td colspan=54></td><td></td></tr>`);
const courseHeader = ['รหัสวิชา','ชื่อวิชา','หน่วยกิต','กลุ่ม','ประเภท','เวลา','ที่นั่ง','หมายเหตุ'];
const courseRows = Array.from({length:9}, (_,i)=> `<tr><td>${String(88520000+i)}</td><td>PRIVATE_COURSE_${i+1}</td><td>3</td><td>A</td><td>LAB</td><td>Monday 09:00</td><td>1</td><td></td></tr>`).join('');
fillers[12] = table(`<tr>${courseHeader.map(x=>`<td>${x}</td>`).join('')}</tr>${courseRows}`);
const fixture = `<html><script>const fake='${table('<tr><td>LEAKED_SCRIPT</td></tr>')}'</script>${fillers.join('')}</html>`;

test('legacy parser returns 22 tables and preserves 8x10 course grid without scripts',()=> {
  const tables=scanTimetableTables(fixture);
  assert.equal(tables.length,22);
  assert.equal(tables[7].rows[0].cells.length, 73);
  assert.equal(tables[12].rows.length, 10);
  assert.equal(tables[12].rows[1].cells[1].text, 'PRIVATE_COURSE_1');
});

test('identifies timetable #8 and subject table #13, parses 9 courses',()=> {
  const parsed=extractTimetableData(fixture);
  assert.equal(parsed.source.courseTableIndex,13);
  assert.equal(parsed.source.weeklyGridTableIndex,8);
  assert.equal(parsed.courses.length,9);
  assert.equal(parsed.courses[0].courseCode,'88520000');
  assert.equal(parsed.courses[0].courseName,'PRIVATE_COURSE_1');
  assert.equal(parsed.courses[0].credits,'3');
  assert.equal(parsed.weeklyBlocks.length,2);
  assert.equal(parsed.weeklyBlocks[0].day, 'monday');
  assert.equal(parsed.weeklyBlocks[0].startTime,'09:00');
  assert.equal(parsed.weeklyBlocks[0].endTime,'11:00');
  assert.equal(parsed.weeklyBlocks[1].day,'tuesday');
});

test('shareable summary contains no course text, IDs or page HTML',()=> {
  const summary=extractTimetableSummary(fixture);
  assert.equal(summary.detectedCourseRows,9);
  assert.equal(summary.detectedWeekdays.length,2);
  assert.equal(summary.columnCount,8);
  assert.deepEqual(summary.columnSemantics.slice(0,3),['courseCode','courseName','credits']);
  assert.doesNotMatch(JSON.stringify(summary),/PRIVATE_COURSE|8852000|LEAKED_SCRIPT|Java Basics|Probability/);
});

test('does not invent class times from grid colspans or unknown headings',()=> {
  const x=extractTimetableData(`<table><tr><td>วันจันทร์</td><td colspan=11>Java Course</td></tr><tr><td>วันอังคาร</td><td colspan=17>Java Course</td></tr></table>`);
  assert.equal(x.weeklyBlocks.length,0); // no time-axis grid candidate (width<24)
  const withGrid=extractTimetableData(`<table><tr><td>Monday</td><td colspan=36>Course A</td></tr><tr><td>Tuesday</td><td colspan=36>Course B</td></tr></table>`);
  assert.equal(withGrid.weeklyBlocks[0].startTime,null);
  assert.equal(withGrid.weeklyBlocks[0].endTime,null);
});

test('read-only endpoints from client use one timetable GET and exclude secrets from summary',async()=> {
  const requested=[];
  const client=new RegClient({fetchImpl:async(url, init)=>{
    requested.push([new URL(url).pathname, init.method]);
    return new Response(fixture, {headers:{'content-type':'text/html; charset=utf-8'}});
  }});
  const summary=await client.readTimetableData({summaryOnly:true});
  assert.equal(summary.detectedCourseRows,9);
  assert.doesNotMatch(JSON.stringify(summary),/PRIVATE_COURSE|8852000/);
  const detailed=await client.readTimetableData();
  assert.equal(detailed.courses.length,9);
  assert.deepEqual(requested,[['/registrar/time_table.asp','GET'],['/registrar/time_table.asp','GET']]);
});

test('rejects timetable data when REG redirects to login HTML',async()=> {
  const client=new RegClient({fetchImpl:async()=>new Response('<form><input type=password name=password></form>')});
  await assert.rejects(client.readTimetableData(), e=>e.code==='TIMETABLE_REQUIRES_LOGIN');
});
