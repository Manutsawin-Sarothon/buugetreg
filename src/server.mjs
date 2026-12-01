import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {RegClient,RegError} from './asp-reg-client.mjs';
import {isLocalLoginEnabled} from './login-settings.mjs';
import {SessionStore} from './session-store.mjs';

const LOOPBACK=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const credentials=z.object({username:z.string().min(1).max(128),password:z.string().min(1).max(256)}).strict();
const term=z.object({year:z.string().regex(/^(25|26)\d{2}$/),semester:z.enum(['1','2','3'])}).strict();
export function createRequestHandler({mode='local',host=process.env.HOST||'127.0.0.1',origin=process.env.PUBLIC_ORIGIN||'http://localhost:8787',enable=process.env.ENABLE_REG_LOGIN,clientFactory=()=>new RegClient(),store=new SessionStore(),dist=resolve(fileURLToPath(new URL('../dist',import.meta.url)))}={}) {
 const configured=new URL(origin);
 const local=isLocalLoginEnabled({host,envValue:enable})&&['localhost','127.0.0.1','[::1]'].includes(configured.hostname)&&process.env.NODE_ENV!=='production';
 const remote=mode==='public'&&enable==='1'&&configured.protocol==='https:'&&store.durable===true;
 const attempts=new Map();const traffic=new Map();
 const security={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
 const cookie=(id,age=Math.floor(store.ttl/1000))=>`buu_schedule_session=${id}; Max-Age=${age}; Path=/; HttpOnly; SameSite=Strict${configured.protocol==='https:'?'; Secure':''}`;
 const send=(res,status,data,headers={})=>{res.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8',...headers});res.end(JSON.stringify(data));};
 const limit=(map,key,max)=>{const now=Date.now();let r=map.get(key);if(!r||r.until<now){r={n:0,until:now+60_000};map.set(key,r);}return ++r.n<=max;};
 const handler=async(req,res)=>{
  let session;
  let url;try{url=new URL(req.url,origin);}catch{return send(res,400,{ok:false,error:'INVALID_URL'});}
  // Vercel's dynamic /[action] route injects its matched segment into the URL
  // query. Strip only that exact, single matching routing value; retain all
  // other fields for strict API validation (including student identity inputs).
  if(mode==='public' && /^\/api\/buu\/[a-z-]+$/.test(url.pathname)){
   const action=url.searchParams.getAll('action');
   if(action.length===1 && action[0]===url.pathname.split('/').at(-1))url.searchParams.delete('action');
  }
  try {
   if(!url.pathname.startsWith('/api/')){
    if(req.method!=='GET'&&req.method!=='HEAD')return send(res,405,{ok:false,error:'METHOD_NOT_ALLOWED'});
    const path=url.pathname==='/'||url.pathname==='/schedule'?resolve(dist,'index.html'):resolve(dist,'.'+decodeURIComponent(url.pathname));
    if(!path.startsWith(dist+'/'))return send(res,404,{ok:false,error:'NOT_FOUND'});
    const bytes=await readFile(path).catch(()=>null);if(!bytes)return send(res,404,{ok:false,error:'NOT_FOUND'});
    res.writeHead(200,{...security,'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.json':'application/json','.svg':'image/svg+xml'})[extname(path)]||'application/octet-stream'});return res.end(req.method==='HEAD'?undefined:bytes);
   }
   const ip=mode==='public'?String(req.headers['x-vercel-forwarded-for']||req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim():req.socket.remoteAddress||'';
   if(!await (store.limit?store.limit('traffic',ip,120):limit(traffic,ip,120)))return send(res,429,{ok:false,error:'RATE_LIMIT',message:'กรุณารอสักครู่'},{'Retry-After':'60'});
   // Public mode is used only by the Vercel entrypoint; Host and Origin remain exact.
   const localRequest=(remote||(local&&LOOPBACK.has(ip)))&&req.headers.host===configured.host;
   const id=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('buu_schedule_session='))?.slice(21);
   session=await store.get(id);
   if(req.method==='GET'&&url.pathname==='/api/buu/status'){
    if(!localRequest)return send(res,200,{ok:true,authenticated:false,loginEnabled:false});
    const headers={};if(!session){session=await store.create();if(!session)return send(res,503,{ok:false,error:'CAPACITY'});headers['Set-Cookie']=cookie(session.id);}
    return send(res,200,{ok:true,authenticated:!!session.client,loginEnabled:true,sessionMode:remote?'cloud':'local',csrfToken:session.csrf,expiresAt:session.expires},headers);
   }
   if(!localRequest)return send(res,403,{ok:false,error:'LOGIN_DISABLED',message:'REG integration is not enabled for this deployment.'});
   if(req.method==='POST'){
    if(req.headers.origin!==origin)return send(res,403,{ok:false,error:'ORIGIN_MISMATCH'});
    if(!session||req.headers['x-csrf-token']!==session.csrf)return send(res,403,{ok:false,error:'CSRF_INVALID'});
   }
   if(req.method==='POST'&&url.pathname==='/api/buu/login'){
    if(!await (store.limit?store.limit('login',ip,5,15*60_000):limit(attempts,ip,5)))return send(res,429,{ok:false,error:'RATE_LIMIT'},{'Retry-After':'60'});
    if(!String(req.headers['content-type']).startsWith('application/json'))return send(res,415,{ok:false,error:'JSON_REQUIRED'});
    let body='';if(req.body!==undefined){body=typeof req.body==='string'?req.body:Buffer.isBuffer(req.body)?req.body.toString('utf8'):JSON.stringify(req.body);}else{for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>2048)throw new RegError('REQUEST_TOO_LARGE','Request too large',413);}}if(Buffer.byteLength(body)>2048)throw new RegError('REQUEST_TOO_LARGE','Request too large',413);
    let parsed;try{parsed=JSON.parse(body);}catch{throw new RegError('INVALID_JSON','Invalid JSON',400);}
    const data=credentials.safeParse(parsed);if(!data.success)return send(res,400,{ok:false,error:'INVALID_INPUT'});
    const client=clientFactory();await store.run(session,()=>client.login(data.data.username,data.data.password));
    // A request already in flight cannot revive a logged-out session.
    if(!await store.get(session.id)){client.jar?.clear();return send(res,401,{ok:false,error:'NOT_AUTHENTICATED'});}
    await store.delete(session.id);const fresh=await store.create(client);if(!fresh){client.jar?.clear();return send(res,503,{ok:false,error:'CAPACITY'});}
    return send(res,200,{ok:true,authenticated:true,csrfToken:fresh.csrf,expiresAt:fresh.expires},{'Set-Cookie':cookie(fresh.id)});
   }
   if(req.method==='POST'&&url.pathname==='/api/buu/logout'){
    await store.delete(session.id);return send(res,200,{ok:true,authenticated:false},{'Set-Cookie':cookie('',0)});
   }
   // Validate the transport boundary before any authenticated REG operation.
   // This also permits a non-authenticated production probe without reading data.
   const params=Object.fromEntries(url.searchParams);
   if([...url.searchParams.keys()].some(k=>!['year','semester'].includes(k))||[...url.searchParams.keys()].length!==Object.keys(params).length)return send(res,400,{ok:false,error:'INVALID_INPUT'});
   if(!session?.client)return send(res,401,{ok:false,error:'NOT_AUTHENTICATED'});
   if(req.method!=='GET')return send(res,405,{ok:false,error:'METHOD_NOT_ALLOWED'});
   let data;
   if(url.pathname==='/api/buu/timetable-terms')data=await store.run(session,c=>c.inspectTimetableTerms());
   else if(['/api/buu/timetable-term','/api/buu/timetable-term-check','/api/buu/timetable-term-export'].includes(url.pathname)){
    const selected=term.safeParse(params);if(!selected.success)return send(res,400,{ok:false,error:'INVALID_TERM'});
    data=await store.run(session,c=>c.readTimetableForTerm(selected.data.year,selected.data.semester,{summaryOnly:url.pathname.endsWith('-check'),requireStructure:true}));
   }else if(['/api/buu/timetable-normalized','/api/buu/timetable-normalized-export'].includes(url.pathname))data=await store.run(session,c=>c.readVerifiedCurrentTimetable());
   else return send(res,404,{ok:false,error:'NOT_FOUND'});
   return send(res,200,{ok:true,...data},url.pathname.endsWith('-export')?{'Content-Disposition':'attachment; filename="buu-timetable.json"'}:{});
  }catch(e){
   if(e.status===401&&session){try{await store.delete(session.id);}catch{}}
   const known=e instanceof RegError||e.code==='NOT_AUTHENTICATED';
   console.error('[buu-api]',known?e.code:'SERVER_ERROR',e.stage||'',e.causeType||'');
   return send(res,known?e.status:500,{ok:false,error:known?e.code:'SERVER_ERROR',message:known&&e instanceof RegError?e.message:'ไม่สามารถดำเนินการได้ กรุณาลองใหม่'});
  }
 };
 handler.dispose=()=>{for(const map of [attempts,traffic])map.clear();};
 handler.sweep=()=>{const now=Date.now();for(const map of [attempts,traffic])for(const [id,v]of map)if(v.until<=now)map.delete(id);};
 return handler;
}
export function createAppServer(options={}){
 const store=options.store||new SessionStore();const handler=createRequestHandler({...options,store});
 const server=http.createServer(handler);
 const timer=setInterval(()=>{store.sweep?.();handler.sweep();},60_000);timer.unref();
 server.on('close',()=>{clearInterval(timer);handler.dispose();if(store.items)for(const id of store.items.keys())store.delete(id);});return server;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT||8787);const host=process.env.HOST||'127.0.0.1';createAppServer().listen(port,host,()=>console.log(`buugetreg: http://localhost:${port}`));
}
