import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTermChoice,extractTermLinks,describeTermLinks,detectDisplayedTerm} from '../src/timetable-terms.mjs';
import {RegClient} from '../src/asp-reg-client.mjs';
const BASE='https://reg.buu.ac.th/registrar/time_table.asp';
const target=(y,s)=>`${BASE}?studentid=PRIVATE_INTERNAL_ID&studentname=PRIVATE_NAME&acadyear=${y}&semester=${s}&maxsemester=2&firstday=1%2F11%2F2569`;
const link=(y,s)=>`<a href="${target(y,s).replace(/&/g,'&amp;')}">${y}/${s}</a>`;
const response=(body)=>new Response(body,{headers:{'Content-Type':'text/html; charset=utf-8'}});
const heading=(year,sem)=>`<div>ปีการศึกษา
  <a href="${target(String(+year-1),'1').replace(/&/g,'&amp;')}">◀</a>
  <font color="red">${year}</font> <a href="${target(String(+year+1),'1')}">▶</a>
  / ${[1,2,3].map(s=> s===sem?`<font color="red">${s===3?'ฤดูร้อน':s}</font>`:
  `<a href="${target(year,String(s)).replace(/&/g,'&amp;')}">${s===3?'ฤดูร้อน':s}</a>`).join(' ')}
  ระหว่าง 1/11/2569 - 7/11/2569</div>`;
test('parse and report safe year/semester links without exposing private query parameters',()=>{
  const html=`${link('2569','1')}${link('2568','2')}<a href="https://attacker.example/registrar/time_table.asp?acadyear=2567&semester=1">bad</a>`;
  const terms=extractTermLinks(html,BASE);
  assert.equal(terms.links.length,2);
  assert.equal(terms.identityAmbiguous,false);
  const publicReport=describeTermLinks(html,BASE);
  assert.deepEqual(publicReport.availableYearHints,['2569','2568']);
  assert.doesNotMatch(JSON.stringify(publicReport),/PRIVATE_INTERNAL_ID|PRIVATE_NAME|studentid|studentname|firstday/);
});
test('rejects malformed year or semester',()=>{
  assert.equal(parseTermChoice('2569xxx','1'),null);
  assert.equal(parseTermChoice('2569','4'),null);
  assert.equal(parseTermChoice('1900','1'),null);
  assert.deepEqual(parseTermChoice('2569','2'),{acadyear:'2569',semester:'2'});
});
test('detects active year/semester from visible heading, not href or URL',()=>{
  for (const year of ['2568','2569']) for (const sem of [1,2,3]) {
    assert.deepEqual(detectDisplayedTerm(heading(year,sem)),{acadyear:year,semester:String(sem)});
  }
});
test('does not guess a term if heading is missing or ambiguous',()=>{
  assert.equal(detectDisplayedTerm('<a href="?acadyear=2569&semester=2">2569/2</a>'),null);
  assert.equal(detectDisplayedTerm(heading('2569',2)+heading('2568',1)),null);
});
test('follows a displayed term link and checks the HTML heading',async()=>{
  const calls=[];
  const fakeFetch=async (url,init)=>{
    calls.push({url:String(url),method:init.method});
    return response(String(url)===BASE?heading('2568',1)+link('2569','1'):
      heading('2569',1)+'<html><table><tr><td>hello</td></tr></table></html>');
  };
  const c=new RegClient({fetchImpl:fakeFetch});
  const result=await c.readTimetableForTerm('2569','1',{summaryOnly:true});
  assert.deepEqual(result.selectedTerm,{acadyear:'2569',semester:'1'});
  assert.deepEqual(result.displayedTerm,{acadyear:'2569',semester:'1'});
  assert.equal(result.termVerified,true);
  assert.equal(calls.length,2);
  assert.equal(calls[1].url,target('2569','1'));
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_INTERNAL_ID|PRIVATE_NAME|studentid|studentname/);
});
test('can navigate through intermediate year term and only return verified target',async()=>{
  const calls=[];
  const c=new RegClient({fetchImpl:async url=>{
    calls.push(String(url));
    if(String(url)===BASE) return response(heading('2568',2));
    if(String(url)===target('2568','1')) return response(heading('2568',1)+link('2569','1'));
    return response(heading('2569',1)+'<table><tr><td>good</td></tr></table>');
  }});
  const result=await c.readTimetableForTerm('2569','1',{summaryOnly:true});
  assert.equal(result.termVerified,true);
  assert.equal(result.displayedTerm.acadyear,'2569');
  assert.ok(calls.length >= 2);
});
test('rejects URL 2569/2 that actually renders year 2568/1; never mislabels schedule',async()=>{
  const c=new RegClient({fetchImpl:async url=>{
    // Simulate the exact reported regression: REG does not change the visible term.
    const body=heading('2568',1)+'<table><tr><td>OLD CONTENT 2568/1</td></tr></table>';
    return response(String(url)===BASE?body+link('2569','2'):body);
  }});
  await assert.rejects(c.readTimetableForTerm('2569','2'), e =>
    e.code==='TERM_RESPONSE_MISMATCH' && e.status===409 && /2568\/1/.test(e.message));
});
test('rejects links whose student identifiers conflict',async()=>{
  const u='https://reg.buu.ac.th/registrar/time_table.asp?acadyear=2569&semester=1&studentid=OTHER_USER';
  const c=new RegClient({fetchImpl:async()=>response(heading('2568',2)+link('2569','1')+`<a href="${u}">Other</a>`) });
  await assert.rejects(c.readTimetableForTerm('2569','1'),e=>e.code==='TERM_IDENTITY_CONFLICT');
});
test('fails safely if HTML cannot be verified even if URL matches',async()=>{
  const c=new RegClient({fetchImpl:async url=>response(String(url)===BASE?link('2567','1'):'<html><p>no term header</p></html>')});
  await assert.rejects(c.readTimetableForTerm('2567','1'),e=>e.code==='TERM_UNVERIFIED');
});
