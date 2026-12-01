import {timingSafeEqual} from 'node:crypto';
import {RegClient} from '../../src/asp-reg-client.mjs';
import {BlobSessionStore} from '../../src/blob-session-store.mjs';
export default async function cleanupSessions(req,res){
 const expected=`Bearer ${process.env.CRON_SECRET||''}`;const actual=String(req.headers.authorization||'');
 if(!process.env.CRON_SECRET||Buffer.byteLength(actual)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(actual),Buffer.from(expected))){res.statusCode=401;return res.end();}
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');
 try{if(new URL(req.url,'https://buugetreg.vercel.app').searchParams.get('check')==='reg'){const form=await new RegClient({timeoutMs:8000}).inspect();return res.end(JSON.stringify({ok:true,reachable:true,flow:form.flow||'html_form'}));}const removed=await new BlobSessionStore().cleanup();res.end(JSON.stringify({ok:true,removed}));}catch{res.statusCode=503;res.end(JSON.stringify({ok:false,error:'MAINTENANCE_UNAVAILABLE'}));}
}
