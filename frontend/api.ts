export type Status={authenticated:boolean;loginEnabled:boolean;csrfToken?:string;expiresAt?:number;sessionMode?:'cloud'|'local'};
const errors:Record<string,string>={INVALID_INPUT:'รูปแบบคำขอข้อมูลไม่ถูกต้อง กรุณาลองโหลดอีกครั้ง',CSRF_INVALID:'เซสชันสำหรับเข้าสู่ระบบหมดอายุ กรุณาลองอีกครั้ง',ORIGIN_MISMATCH:'คำขอเข้าสู่ระบบมาจากเว็บไซต์ที่ไม่ถูกต้อง',RATE_LIMIT:'ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่',NOT_AUTHENTICATED:'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่',SESSION_STORE_UNAVAILABLE:'ระบบเซสชันขัดข้องชั่วคราว กรุณาลองใหม่',LOGIN_DISABLED:'บริการเข้าสู่ระบบยังไม่พร้อมใช้งาน'};
export class ApiError extends Error{constructor(public code:string,public status:number,message?:string){super(message||code);}}
export async function api<T>(path:string,init?:RequestInit):Promise<T>{const res=await fetch('/api/buu/'+path,{credentials:'same-origin',cache:'no-store',...init});const data=await res.json().catch(()=>({}));if(!res.ok)throw new ApiError(data.error||'REQUEST_FAILED',res.status,data.message||errors[data.error]);return data;}
export const isLocal=()=>['localhost','127.0.0.1','[::1]'].includes(window.location.hostname);
export const getStatus=():Promise<Status>=>api<Status>('status');
export const post=(path:string,csrf:string,body?:unknown)=>api<Status>(path,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body||{})});
