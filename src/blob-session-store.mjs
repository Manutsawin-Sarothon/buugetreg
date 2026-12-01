import {randomBytes,createCipheriv,createDecipheriv,createHmac} from 'node:crypto';
import * as blob from '@vercel/blob';
import {RegClient,RegError} from './asp-reg-client.mjs';

const validId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const expired=()=>new RegError('NOT_AUTHENTICATED','เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่',401);
const unavailable=(stage='configuration',cause)=>{const error=new RegError('SESSION_STORE_UNAVAILABLE','ระบบเก็บเซสชันขัดข้อง กรุณาลองใหม่',503);error.stage=stage;error.causeType=/^[A-Za-z]+Error$/.test(cause?.name||'')?cause.name:'Unknown';return error;};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

/** Private origin reads + authenticated encryption + ETag fencing across Vercel instances. */
export class BlobSessionStore {
 constructor({token=process.env.BLOB_READ_WRITE_TOKEN,key=process.env.SESSION_ENCRYPTION_KEY,ttl=15*60_000,now=Date.now,sdk=blob,clientFactory=()=>new RegClient(),retryDelay=150}={}){
  this.key=Buffer.isBuffer(key)?key:Buffer.from(key||'','base64');
  if(this.key.length!==32 || !token)throw unavailable();
  Object.assign(this,{token,ttl,now,sdk,clientFactory,retryDelay});this.durable=true;
 }
 path(id){if(!validId(id))throw expired();return `buugetreg/sessions/${id}.json`;}
 seal(value,path){const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',this.key,iv);cipher.setAAD(Buffer.from(path));const bytes=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);if(bytes.length>131072)throw unavailable();return JSON.stringify({v:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:bytes.toString('base64')});}
 open(value,path){try{const x=JSON.parse(value);if(x.v!==1)throw unavailable();const d=createDecipheriv('aes-256-gcm',this.key,Buffer.from(x.iv,'base64'));d.setAAD(Buffer.from(path));d.setAuthTag(Buffer.from(x.tag,'base64'));return JSON.parse(Buffer.concat([d.update(Buffer.from(x.data,'base64')),d.final()]).toString('utf8'));}catch{throw unavailable();}}
 async read(path){let failure;
  for(let attempt=0;attempt<3;attempt++){
   try{const x=await this.sdk.get(path,{access:'private',useCache:false,token:this.token,abortSignal:AbortSignal.timeout(12_000)});if(!x)return null;if(x.statusCode!==200||!x.blob.etag)throw unavailable('read_metadata');const bytes=await new Response(x.stream).text();return {record:this.open(bytes,path),etag:x.blob.etag};}
   catch(e){if(e instanceof RegError)throw e;failure=e;if(attempt<2)await sleep(100*(attempt+1));}
  }
  throw unavailable('read',failure);
 }
 async write(path,record,etag){const sealed=this.seal(record,path);
  try{return await this.sdk.put(path,sealed,{access:'private',token:this.token,addRandomSuffix:false,allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{}),contentType:'application/json',cacheControlMaxAge:60,abortSignal:AbortSignal.timeout(15_000)});}
  catch(e){if(e instanceof blob.BlobPreconditionFailedError||e.name==='BlobPreconditionFailedError'||/already exists/i.test(e.message||''))return null;
   // An acknowledgement can be lost after a successful write. Verify the exact
   // operation from origin storage; never re-run the REG credential request.
   const confirmed=await this.read(path).catch(()=>null);
   if(confirmed && JSON.stringify(confirmed.record)===JSON.stringify(record))return {etag:confirmed.etag};
   throw unavailable('write',e);
  }
 }
 snapshot(client){return client?{jar:[...client.jar.entries()]}:null;}
 materialize(record){let client=null;if(record.client){client=this.clientFactory();client.jar=new Map(record.client.jar);}return {...record,client,active:!record.revoked};}
 async create(client=null){const id=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');const record={id,csrf,expires:this.now()+this.ttl,client:this.snapshot(client),revoked:false,lock:null};if(!await this.write(this.path(id),record))throw unavailable();return {...record,client,active:true};}
 async get(id){if(!validId(id))return null;const x=await this.read(this.path(id));if(!x||x.record.id!==id||x.record.revoked||x.record.expires<=this.now())return null;return this.materialize(x.record);}
 async delete(id){if(!validId(id))return;const path=this.path(id);for(let i=0;i<12;i++){const x=await this.read(path);if(!x||x.record.revoked)return;const revoked={...x.record,client:null,csrf:null,revoked:true,expires:0,lock:null};if(await this.write(path,revoked,x.etag))return;}throw unavailable();}
 async lock(id){const path=this.path(id);for(let i=0;i<40;i++){const x=await this.read(path);if(!x||x.record.revoked||x.record.expires<=this.now())throw expired();if(x.record.lock?.until>this.now()){await sleep(this.retryDelay);continue;}const lock={id:randomBytes(16).toString('hex'),until:this.now()+360_000};const acquired={...x.record,lock};const result=await this.write(path,acquired,x.etag);if(result)return acquired;await sleep(this.retryDelay);}throw new RegError('SESSION_BUSY','กำลังอัปเดตตารางเรียนอยู่ กรุณาลองใหม่อีกครั้ง',409);}
 async run(session,fn){const locked=await this.lock(session.id);const path=this.path(session.id);const current=this.materialize(locked);let result,operationError;
  try{result=await fn(current.client);}catch(e){operationError=e;}
  const latest=await this.read(path);
  if(!latest||latest.record.revoked||latest.record.expires<=this.now()||latest.record.lock?.id!==locked.lock.id){current.client?.jar.clear();throw expired();}
  const updated={...latest.record,client:this.snapshot(current.client),lock:null};
  if(!await this.write(path,updated,latest.etag)){current.client?.jar.clear();throw expired();}
  if(operationError)throw operationError;return result;
 }
 async limit(bucket,identity,max,windowMs=60_000){const time=Math.floor(this.now()/windowMs);const hash=createHmac('sha256',this.key).update(`${bucket}:${identity}:${time}`).digest('hex');const path=`buugetreg/limits/${hash}.json`;
  for(let i=0;i<12;i++){const x=await this.read(path);const record=x?.record||{count:0,expires:(time+1)*windowMs};if(record.count>=max)return false;const next={...record,count:record.count+1};if(await this.write(path,next,x?.etag))return true;}throw unavailable();
 }
 async cleanup(){let cursor,removed=0;do{const page=await this.sdk.list({token:this.token,prefix:'buugetreg/',limit:1000,cursor});const old=page.blobs.filter(x=>+new Date(x.uploadedAt)<this.now()-24*60*60_000);if(old.length){await this.sdk.del(old.map(x=>x.url),{token:this.token});removed+=old.length;}cursor=page.hasMore?page.cursor:undefined;}while(cursor);return removed;}
}
