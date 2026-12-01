import {days,type Schedule,minute} from './timetable';
const escape=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
const stamp=(date:Date)=>date.toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
function dateOnly(s:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(s))throw new Error('Invalid date');const d=new Date(s+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw new Error('Invalid date');return d;}
export function exportCalendar(data:Schedule,start:string,end:string){
 const first=dateOnly(start),last=dateOnly(end);if(+last<+first||+last-+first>366*86400000)throw new Error('ช่วงวันที่ต้องไม่เกิน 1 ปี และวันสิ้นสุดต้องอยู่หลังวันเริ่ม');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//buugetreg//Timetable//TH','CALSCALE:GREGORIAN'];
 data.weeklyClasses.forEach((c,i)=>{const offset=(days.indexOf(c.day)-(first.getUTCDay()+6)%7+7)%7;const date=new Date(+first+offset*86400000);if(+date>+last)return;const startDate=new Date(+date+(minute(c.startTime)-420)*60000),endDate=new Date(+date+(minute(c.endTime)-420)*60000);lines.push('BEGIN:VEVENT',`UID:${data.selectedTerm?.acadyear||'import'}-${data.selectedTerm?.semester||'x'}-${c.courseCode}-${i}-${start}@buugetreg.local`,`DTSTAMP:${stamp(new Date())}`,`DTSTART:${stamp(startDate)}`,`DTEND:${stamp(endDate)}`,`RRULE:FREQ=WEEKLY;UNTIL=${stamp(new Date(+last+(24*60-1-420)*60000))}`,`SUMMARY:${escape(c.courseName||c.courseCode)}`,`LOCATION:${escape(c.room||'')}`,`DESCRIPTION:${escape(c.courseCode+' · กลุ่ม '+(c.section||'-'))}`,'END:VEVENT');});
 lines.push('END:VCALENDAR');
 return lines.map(line=>{let result='',width=0;for(const c of line){const n=new TextEncoder().encode(c).length;if(width+n>75){result+='\r\n ';width=1;}result+=c;width+=n;}return result;}).join('\r\n')+'\r\n';
}
