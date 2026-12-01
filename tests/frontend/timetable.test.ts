import {describe,it,expect} from 'vitest';
import {parseSchedule,validateRegSchedule,layoutDay,cleanCourse,timeLabel} from '../../shared/timetable';
import {exportCalendar} from '../../shared/calendar';
import fixture from '../../fixtures/timetable-9-13.json';
describe('import and timetable model',()=>{
 it('preserves parser incompleteness instead of treating unreadable blocks as an empty term',()=>{expect(parseSchedule({...fixture,summary:{unparsedBlockCount:3,unmatchedClassCount:1}}).summary).toEqual({unparsedBlockCount:3,unmatchedClassCount:1});});
 it('imports the labelled 9 course / 13 class fixture without claiming REG success',()=>{const s=parseSchedule(fixture,true);expect(s.courses).toHaveLength(9);expect(s.weeklyClasses).toHaveLength(13);expect(s.testData).toBe(true);expect(s.termVerified).not.toBe(true);});
 it('rejects an impossible time, inverted class, unknown day, or oversized content',()=>{for(const patch of [{startTime:'25:30'},{endTime:'07:00'},{day:'holiday'},{room:'a'.repeat(5000)}])expect(()=>parseSchedule({...fixture,weeklyClasses:[{...fixture.weeklyClasses[0],...patch}]})).toThrow();});
 it('rejects term mismatch instead of putting old timetable under a new label',()=>{expect(()=>parseSchedule({...fixture,displayedTerm:{acadyear:'2568',semester:'2'}})).toThrow('TERM_RESPONSE_MISMATCH');});
 it('REG response must be HTML verified and match the exact requested term',()=>{expect(()=>validateRegSchedule(fixture)).toThrow('TERM_UNVERIFIED');expect(()=>validateRegSchedule({...fixture,termVerified:true,displayedTerm:fixture.selectedTerm},{acadyear:'2569',semester:'2'})).toThrow('TERM_RESPONSE_MISMATCH');});
 it('drops injected root and nested secrets on export',()=>{const s=parseSchedule({...fixture,password:'SECRET',studentid:'PRIVATE',cookies:'PRIVATE',courses:[{...fixture.courses[0],x1:'PRIVATE'}]});expect(JSON.stringify(s)).not.toMatch(/SECRET|PRIVATE|cookies|password|x1/);});
 it('separates notes and URLs from a course name, and blocks unsafe links',()=>{const c=cleanCourse({courseCode:'12345678',courseName:'ชื่อวิชา หมายเหตุ: เรียนที่ https://meet.example/class',onlineLinks:['javascript:alert(1)','data:text/html,a']});expect(c.courseName).toBe('ชื่อวิชา');expect(c.notes?.join(' ')).toContain('หมายเหตุ');expect(c.onlineLinks).toEqual(['https://meet.example/class']);});
 it('keeps concurrent classes visible in separate columns and reuses lanes later',()=>{const s=parseSchedule(fixture);const a=s.weeklyClasses[0];const result=layoutDay([a,{...a,startTime:'09:00',endTime:'11:00'},{...a,startTime:'12:00',endTime:'13:00'}]);expect(result.map(x=>x.lane)).toEqual([0,1,0]);expect(result.map(x=>x.lanes)).toEqual([2,2,1]);});
 it('formats midnight, noon, and 24-hour times',()=>{expect(timeLabel('00:30',true)).toBe('12:30 AM');expect(timeLabel('12:00',true)).toBe('12:00 PM');expect(timeLabel('18:00')).toBe('18:00');});
});
describe('calendar export',()=>{
 it('requires explicit valid date ranges and rejects invented dates',()=>{const s=parseSchedule(fixture);for(const range of [['',''],['2026-02-30','2026-03-10'],['2026-11-08','2026-10-08'],['2026-01-01','2028-01-01']])expect(()=>exportCalendar(s,...range as [string,string])).toThrow();});
 it('converts Bangkok 08:00 to 01:00 UTC, aligns weekday and includes weekly recurrence',()=>{const s=parseSchedule(fixture);const ics=exportCalendar(s,'2026-11-09','2026-12-31');expect(ics).toContain('DTSTART:20261109T010000Z');expect(ics).toContain('RRULE:FREQ=WEEKLY;UNTIL=20261231T165900Z');expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(13);});
 it('escapes content, folds UTF-8 lines, and does not emit lessons beyond end date',()=>{const s=parseSchedule(fixture);s.weeklyClasses[0].courseName='ไทย'.repeat(80)+',a;b\nline';const ics=exportCalendar(s,'2026-11-09','2026-11-09');expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(4);expect(ics).toContain('\\,a\\;b\\nline');for(const line of ics.split('\r\n'))expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);});
});
