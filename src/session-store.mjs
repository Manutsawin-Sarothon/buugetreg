import {randomBytes} from 'node:crypto';
export class SessionStore {
  constructor({ttl=15*60_000, max=500, now=Date.now}={}) { Object.assign(this,{ttl,max,now}); this.items=new Map(); }
  create(client=null) {
    this.sweep();
    if(this.items.size>=this.max) return null;
    const s={id:randomBytes(32).toString('hex'),csrf:randomBytes(32).toString('hex'),client,expires:this.now()+this.ttl,active:true,tail:Promise.resolve()};
    this.items.set(s.id,s);return s;
  }
  get(id) {const s=this.items.get(id); if(!s || s.expires<=this.now()){this.delete(id);return null;}return s;}
  delete(id) {const s=this.items.get(id);if(s){s.active=false;s.client?.jar?.clear();}this.items.delete(id);}
  sweep(){for(const [id,s] of this.items)if(s.expires<=this.now())this.delete(id);}
  async run(s,fn){const task=s.tail.then(async()=>{if(!this.get(s.id)?.active)throw Object.assign(new Error('Session expired'),{code:'NOT_AUTHENTICATED',status:401});const result=await fn(s.client);if(!this.get(s.id)?.active)throw Object.assign(new Error('Session expired'),{code:'NOT_AUTHENTICATED',status:401});return result;});s.tail=task.catch(()=>{});return task;}
}
