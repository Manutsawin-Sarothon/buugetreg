import {createRequestHandler} from '../../src/server.mjs';
import {BlobSessionStore} from '../../src/blob-session-store.mjs';
let handler;
export const config={maxDuration:300};
export default async function buuApi(req,res){
 try{
  if(!handler){const store=new BlobSessionStore();handler=createRequestHandler({mode:'public',origin:process.env.PUBLIC_ORIGIN,enable:process.env.ENABLE_REG_LOGIN,store});}
  return await handler(req,res);
 }catch{
  res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify({ok:false,error:'SESSION_STORE_UNAVAILABLE',message:'ระบบเก็บเซสชันไม่พร้อมใช้งาน กรุณาลองใหม่'}));
 }
}
