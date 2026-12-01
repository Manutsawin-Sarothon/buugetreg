import {useState,type FormEvent} from 'react';
import {ArrowRight,Eye,EyeOff,LoaderCircle,LockKeyhole,UserRound,AlertCircle,RefreshCw} from 'lucide-react';
import {Button} from './ui/button';
export type LoginCredentials={username:string;password:string};
type Props={lang:'th'|'en';enabled:boolean;checking:boolean;pending:boolean;error?:string;onSubmit:(credentials:LoginCredentials)=>void;onRetry:()=>void};
export function LoginForm({lang,enabled,checking,pending,error,onSubmit,onRetry}:Props){
 const [visible,setVisible]=useState(false);const t=(th:string,en:string)=>lang==='th'?th:en;
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!enabled||checking||pending)return;const form=e.currentTarget;const fields=new FormData(form);onSubmit({username:String(fields.get('username')||'').trim(),password:String(fields.get('password')||'')});const password=form.elements.namedItem('password') as HTMLInputElement;password.value='';setVisible(false);}
 return <form className="reg-login-form" onSubmit={submit} aria-label={t('เข้าสู่ระบบ BUU REG','BUU REG sign-in')}>
 <label htmlFor="reg-username">{t('รหัสนิสิต / ชื่อผู้ใช้','Student ID / username')}</label><div className="login-input"><UserRound size={17}/><input id="reg-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={128} placeholder={t('กรอกรหัสนิสิตของคุณ','Enter your student ID')} disabled={pending}/></div>
 <label htmlFor="reg-password">{t('รหัสผ่าน','Password')}</label><div className="login-input"><LockKeyhole size={17}/><input id="reg-password" name="password" type={visible?'text':'password'} autoComplete="current-password" required maxLength={256} placeholder={t('รหัสผ่านเดียวกับระบบ REG','Your REG password')} disabled={pending}/><button type="button" className="password-toggle" aria-label={visible?t('ซ่อนรหัสผ่าน','Hide password'):t('แสดงรหัสผ่าน','Show password')} aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
 {error&&<div className="login-error" role="alert"><AlertCircle size={17}/><span>{error}</span></div>}
 {!checking&&!enabled&&<div className="login-service-error" role="status"><span>{t('ยังเชื่อมต่อบริการเข้าสู่ระบบไม่ได้','The sign-in service is currently unavailable.')}</span><button type="button" className="text-link" onClick={onRetry}><RefreshCw size={13}/>{t('เชื่อมต่อใหม่','Reconnect')}</button></div>}
 <Button className="full login-submit" type="submit" disabled={!enabled||checking||pending}>{checking||pending?<LoaderCircle className="spin" size={17}/>:null}{pending?t('กำลังยืนยันกับ REG…','Signing in to REG…'):checking?t('กำลังเชื่อมต่อระบบ…','Connecting…'):t('เข้าสู่ระบบ','Sign in')}{!checking&&!pending&&<ArrowRight size={17}/>}</Button>
 </form>;
}
