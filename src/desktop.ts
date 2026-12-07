// Protocol derived from OCS RemotePlaywright (MIT). See THIRD_PARTY_NOTICES.md.
import {check,Fault,poll} from './core';
import {coordinates} from './dom';
import {request} from './transport';
export class Desktop {
 private auth='';
 async connect(signal:AbortSignal){const r=await request('http://localhost:15319/get-actions-key',signal,{},5000);if(typeof r.responseText!=='string'||!r.responseText.trim()||r.responseText.length>2048)throw new Fault('DESKTOP_AUTH');this.auth=r.responseText;}
 clear(){this.auth='';}
 async click(el:HTMLElement,signal:AbortSignal,validate:()=>boolean=()=>true){
  check(signal);if(!this.auth)throw new Fault('DESKTOP_UNAVAILABLE');
  el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});await new Promise(r=>setTimeout(r,250));check(signal);
  if(!validate())throw new Fault('EXTERNAL_SELECTION');
  const [x,y]=coordinates(el,window);
  const c=new AbortController();const abort=()=>c.abort();signal.addEventListener('abort',abort,{once:true});const timeout=setTimeout(()=>c.abort(),5000);
  try {
   const r=await fetch('/ocs-script-actions',{method:'POST',credentials:'omit',signal:c.signal,headers:{'Content-Type':'application/json','auth-token':this.auth},body:JSON.stringify({page:location.href,property:'mouse.click',args:[x,y,{button:'left',clickCount:1}]})});
   check(signal);if(!r.ok)throw new Fault('DESKTOP_ACTION_FAILED');
   const body=await r.text();if(/<!doctype|<html|error|exception/i.test(body))throw new Fault('DESKTOP_ACTION_FAILED');
  }catch(e){if(e instanceof Fault)throw e;throw new Fault(signal.aborted?'CANCELLED':'DESKTOP_ACTION_FAILED');}
  finally{clearTimeout(timeout);signal.removeEventListener('abort',abort);}
 }
}
