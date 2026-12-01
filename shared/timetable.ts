import {z} from 'zod';
export const days=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'] as const;
const text=z.string().max(4000).nullable().optional();
export const termSchema=z.object({acadyear:z.string().regex(/^(25|26)\d{2}$/),semester:z.enum(['1','2','3'])});
export type Term=z.infer<typeof termSchema>;
const time=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const course=z.object({courseCode:z.string().min(1).max(64),courseCodeFull:text,courseName:text,section:text,credits:text,exams:z.object({midterm:text,final:text}).optional(),notes:z.array(z.string().max(4000)).max(30).optional(),onlineLinks:z.array(z.string().max(2048)).max(20).optional()});
const lesson=z.object({day:z.enum(days),courseCode:z.string().min(1).max(64),courseCodeFull:text,courseName:text,section:text,room:text,startTime:time,endTime:time,locationType:z.string().max(32).optional(),courseKey:z.string().max(200).optional(),courseMatched:z.boolean().optional()}).refine(x=>x.endTime>x.startTime,'เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม');
const baseSchema=z.object({summary:z.object({unparsedBlockCount:z.number().int().nonnegative().optional(),unmatchedClassCount:z.number().int().nonnegative().optional()}).optional(),schemaVersion:z.literal('1.0'),courses:z.array(course).max(100),weeklyClasses:z.array(lesson).max(300),selectedTerm:termSchema.optional(),displayedTerm:termSchema.optional(),termVerified:z.boolean().optional(),testData:z.boolean().optional(),warnings:z.array(z.string().max(1000)).max(40).optional()});
export type Schedule=z.infer<typeof baseSchema> & {imported?:boolean};
export type Lesson=Schedule['weeklyClasses'][number];
export type Course=Schedule['courses'][number];
export const termKey=(t:Term)=>`${t.acadyear}/${t.semester}`;
export const courseKey=(c:{courseCode:string,section?:string|null})=>`${c.courseCode}:${c.section||''}`;
export const minute=(t:string)=>+t.slice(0,2)*60 + +t.slice(3);
export function safeUrl(s:string){try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}}
export function cleanCourse(c:Course):Course{
 const urls=(c.courseName||'').match(/https?:\/\/[^\s<>"']+/g)||[];
 const without=(c.courseName||'').replace(/https?:\/\/[^\s<>"']+/g,'').trim();
 const pieces=without.split(/\n|(?=หมายเหตุ\s*[:：]?|ประกาศ\s*[:：]?)/u).map(s=>s.trim()).filter(Boolean);
 return {...c,courseName:pieces[0]||c.courseCode,notes:[...(c.notes||[]),...pieces.slice(1)],onlineLinks:[...new Set([...(c.onlineLinks||[]),...urls].map(safeUrl).filter((x):x is string=>!!x))]};
}
export function parseSchedule(input:unknown,imported=false):Schedule{
 const data=baseSchema.parse(input);
 if(data.selectedTerm&&data.displayedTerm&&termKey(data.selectedTerm)!==termKey(data.displayedTerm))throw new Error('TERM_RESPONSE_MISMATCH: เทอมในไฟล์ไม่ตรงกัน');
 const courses=data.courses.map(cleanCourse);
 return {...data,courses,weeklyClasses:data.weeklyClasses.map(l=>({...l,courseName:courses.find(c=>c.courseCode===l.courseCode&&c.section===l.section)?.courseName||cleanCourse({courseCode:l.courseCode,courseName:l.courseName}).courseName})),imported};
}
export function validateRegSchedule(input:unknown,wanted?:Term){const data=parseSchedule(input);if(!data.termVerified||!data.displayedTerm)throw new Error('TERM_UNVERIFIED');if(wanted&&termKey(wanted)!==termKey(data.displayedTerm))throw new Error('TERM_RESPONSE_MISMATCH');return data;}
export function timeLabel(t:string,hour12=false){if(!hour12)return t;const h=+t.slice(0,2);return `${h%12||12}:${t.slice(3)} ${h<12?'AM':'PM'}`;}
export function layoutDay(lessons:Lesson[]){
 const sorted=lessons.map((lesson,index)=>({lesson,index,lane:0,lanes:1})).sort((a,b)=>minute(a.lesson.startTime)-minute(b.lesson.startTime));
 let cluster:typeof sorted=[];let end=-1;
 const finish=()=>{const lanes=Math.max(1,...cluster.map(x=>x.lane+1));cluster.forEach(x=>x.lanes=lanes);cluster=[];};
 for(const item of sorted){const start=minute(item.lesson.startTime);if(start>=end){finish();end=-1;}const occupied=new Set(cluster.filter(x=>minute(x.lesson.endTime)>start).map(x=>x.lane));while(occupied.has(item.lane))item.lane++;cluster.push(item);end=Math.max(end,minute(item.lesson.endTime));}finish();return sorted;
}
