import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTimetable, summarizeNormalizedTimetable } from '../src/timetable-normalized.mjs';
import { extractTimetableData } from '../src/timetable-data.mjs';
import { RegClient } from '../src/asp-reg-client.mjs';

const headers = ['รหัสวิชา','ชื่อรายวิชา','กลุ่ม','SSec','สอบกลางภาค','สอบปลายภาค','codeSec','nameSec'];
const rows = Array.from({length:9},(_,i)=>{
  const code=String(88000001+i);const section=i===0?'2':'1';
  return `<tr><td>${code}-65</td><td>Example Course ${i+1} หลักสูตรตัวอย่าง</td><td>${section}</td><td>.0000${section}</td><td>${i===0?'12 ก.พ. 2570 (C) เวลา 13:00-15:00 ออนไลน์':'-'}</td><td>-</td><td>${code}65.0000${section}</td><td>EX.0000${section}</td></tr>`;
});
const blocks=[
 ['Monday',0,'08:00','09:50','IF-5T05'], ['Monday',1,'10:00','11:50','IF-5T05'],
 ['Monday',2,'13:00','14:50','IF-3M210'], ['Monday',3,'15:00','16:50','IF-5T05'],
 ['Tuesday',4,'09:00','11:50','IF-4C01'], ['Tuesday',5,'17:00','18:50','IF-5T05'],
 ['Wednesday',6,'10:00','11:50','IF-5T01'], ['Wednesday',7,'16:00','18:50','IF-5T05'],
 ['Friday',8,'08:00','09:50','ARR-เรียนออนไลน์'], ['Friday',0,'10:00','11:50','IF-3C03'],
 ['Friday',1,'13:00','14:50','IF-4C02'], ['Friday',2,'15:00','16:50','IF-3C01'],
 ['Saturday',3,'17:00','18:50','ARR-เรียนออนไลน์']
];
const perDay=new Map();for(const [day,i,start,end,room] of blocks){
 const code=String(88000001+i);const section=i===0?'2':'1';
 const b=`${code}-65 , ${section} ${room} (${start}-${end})`;
 perDay.set(day,(perDay.get(day)||[]).concat(b));
}
const table0='<table><tr><td>empty</td></tr></table>';
const table13=`<table><tr>${headers.map(h=>`<td>${h}</td>`).join('')}</tr>${rows.join('')}</table>`;
const table8=`<table><tr>${'<td></td>'.repeat(73)}</tr><tr><td>Day/Time</td><td colspan=72>08:00</td></tr>${[...perDay].map(([day,events])=>`<tr><td colspan=6>${day}</td>${events.map(v=>`<td colspan=11>${v}</td>`).join('')}</tr>`).join('')}</table>`;
const tables=Array(22).fill(table0);tables[7]=table8;tables[12]=table13;
const fixture=`<html>${tables.join('')}</html>`;

test('recognizes real-style BUU REG course headers without calling section codes generic sections',()=>{
 const raw=extractTimetableData(fixture);
 assert.deepEqual(raw.columnSemantics, ['courseCode','courseName','section','subSection','midtermExam','finalExam','sectionCode','sectionName']);
 assert.equal(raw.courses[0].courseName,'Example Course 1 หลักสูตรตัวอย่าง');
 assert.equal(raw.source.courseTableIndex,13);
 assert.equal(raw.source.weeklyGridTableIndex,8);
 assert.equal(raw.weeklyBlocks.length,13);
});

test('normalizes all 9 courses and 13 weekly lessons, preserving explicit times and rooms',()=>{
 const result=normalizeTimetable(extractTimetableData(fixture));
 assert.equal(result.schemaVersion,'1.0');
 assert.equal(result.summary.courseCount,9);
 assert.equal(result.summary.weeklyClassCount,13);
 assert.equal(result.summary.unparsedBlockCount,0);
 assert.equal(result.summary.matchedClassCount,13);
 assert.deepEqual(result.summary.weekdays,['monday','tuesday','wednesday','friday','saturday']);
 assert.equal(result.courses[0].courseCodeFull,'88000001-65');
 assert.equal(result.courses[0].section,'2');
 assert.equal(result.courses[0].subSection,'.00002');
 assert.match(result.courses[0].exams.midterm,/12 ก.พ./);
 assert.equal(result.courses[0].exams.final,null);
 assert.equal(result.weeklyClasses[0].courseName,'Example Course 1 หลักสูตรตัวอย่าง');
 assert.equal(result.weeklyClasses[0].day,'monday');
 assert.equal(result.weeklyClasses[0].startTime,'08:00');
 assert.equal(result.weeklyClasses[0].endTime,'09:50');
 assert.equal(result.weeklyClasses[0].durationMinutes,110);
 assert.equal(result.weeklyClasses.at(-1).locationType,'online');
 assert.equal(result.weeklyClasses.at(-1).room,'ARR-เรียนออนไลน์');
});

test('privacy-safe summary excludes all subject, room, eight-digit identifiers, and any record text',()=>{
 const x=summarizeNormalizedTimetable(extractTimetableData(fixture));
 assert.equal(x.courseCount,9);
 assert.equal(x.weeklyClassCount,13);
 assert.equal(x.allBlocksParsed,true);
 const serialized=JSON.stringify(x);
 assert.doesNotMatch(serialized,/Example Course|8800000|IF-5T05|ARR-|\.00002|12 ก.พ/);
});

test('unknown or malformed class blocks stay unparsed; do not guess hours or course associations',()=>{
 const raw=extractTimetableData(fixture);
 raw.weeklyBlocks.push({day:'monday',text:'Unclear timetable line',startTime:null,endTime:null});
 raw.weeklyBlocks.push({day:'monday',text:'88009999-65 , 1 IF-5T05 (11:00-10:00)'});
 raw.weeklyBlocks.push({day:'thursday',text:'88009999-65 , 1 IF-4C01 (10:00-11:00)'});
 const normalized=normalizeTimetable(raw);
 assert.equal(normalized.summary.unparsedBlockCount,2);
 assert.equal(normalized.summary.unmatchedClassCount,1);
 assert.equal(normalized.summary.weeklyClassCount,14);
 assert.equal(normalized.weeklyClasses.find(b=>b.courseCode==='88009999').courseMatched,false);
 assert.equal(normalized.unparsedBlocks[0].reason,'UNRECOGNIZED_BLOCK');
 assert.equal(JSON.stringify(normalized.unparsedBlocks).includes('Unclear timetable line'),false);
});

test('local authenticated client normalized read uses one timetable GET, no account posting', async()=>{
 const calls=[];
 const client=new RegClient({fetchImpl: async (url,init)=>{calls.push([new URL(url).pathname,init.method]);return new Response(fixture,{headers:{'content-type':'text/html; charset=utf-8'}})}});
 const detail=await client.readTimetableNormalized();
 const safe=await client.readTimetableNormalized({summaryOnly:true});
 assert.equal(detail.weeklyClasses.length,13);
 assert.equal(safe.weeklyClassCount,13);
 assert.deepEqual(calls,[['/registrar/time_table.asp','GET'],['/registrar/time_table.asp','GET']]);
});
