import {Fault,Question,Session,check,digest,poll} from './core';
export const VIDEO_QUESTION_ROOT='.mooc-video-player__anchor-overlay[role="dialog"][aria-modal="true"]';
export const QUESTION_ROOT='.u-questionItem,[data-mooc-ai-question],'+VIDEO_QUESTION_ROOT;
function parts(root:HTMLElement){
 const anchor=root.matches('.mooc-video-player__anchor-overlay');
 const titles=anchor?[...root.querySelectorAll('.rich-text-unit-renderer')].filter(e=>!e.closest('label.anchor-option')):[...root.querySelectorAll('[data-question-title],.j-title .j-richTxt')];
 if(titles.length!==1)return null;
 const elements=[...root.querySelectorAll<HTMLElement>(anchor?'label.anchor-option':'[data-option],.choices li')];
 return {title:titles[0],elements};
}
export type Snapshot={root:HTMLElement;scope:HTMLElement;doc:Document;video:HTMLVideoElement;question:Question;signature:string;elements:HTMLElement[];submit:HTMLElement};
const text=(e:Element)=>e.textContent?.replace(/\s+/g,' ').trim()||'';
export function visible(e:Element){const r=e.getBoundingClientRect(),s=e.ownerDocument.defaultView!.getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';}
function pictures(e:Element){
 if(e.querySelector('svg,canvas,math,mjx-container')||[e,...e.querySelectorAll('*')].some(n=>n.ownerDocument.defaultView!.getComputedStyle(n).backgroundImage!=='none'))throw new Fault('UNSUPPORTED_VISUAL');
 return [...e.querySelectorAll('img')].map(img=>{if(!img.complete||!img.naturalWidth)throw new Fault('IMAGE_NOT_READY');const lazy=img.dataset.src||img.dataset.original;const src=img.currentSrc||img.src;if(!src||lazy&&new URL(lazy,img.baseURI).href!==src)throw new Fault('IMAGE_NOT_READY');return src;});
}
export function documents(top:Document):{docs:Document[];crossOrigin:number}{
 const docs=[top];let crossOrigin=0;
 for(let i=0;i<docs.length&&i<20;i++)for(const frame of docs[i].querySelectorAll('iframe')){try{const d=frame.contentDocument;if(d&&d.defaultView&&!docs.includes(d)){void d.defaultView.location.href;docs.push(d);}else crossOrigin++;}catch{crossOrigin++;}}
 return {docs,crossOrigin};
}
export async function scan(top:Document,rootSelector=QUESTION_ROOT):Promise<Snapshot|null>{
 const found:Snapshot[]=[];
 for(const doc of documents(top).docs){
  const videos=[...doc.querySelectorAll('video'),...top.querySelectorAll('video')].filter(visible);if(!videos.length)continue;
  for(const root of doc.querySelectorAll<HTMLElement>(rootSelector)){
   if(!visible(root))continue;
   const content=parts(root);if(!content)continue;
   const {title,elements}=content;if(elements.length<2)continue;
   let scope:HTMLElement|null=root,submit:HTMLElement|undefined;
   const maxDepth=root.matches('.mooc-video-player__anchor-overlay')?1:5;
   for(let depth=0;scope&&depth<maxDepth;depth++,scope=scope.parentElement){
    submit=[...scope.querySelectorAll<HTMLElement>('[data-submit],.j-submit,button')].find(e=>visible(e)&&text(e)==='提交');if(submit)break;
   }
   if(!scope||!submit||scope===doc.body)continue;
   const video=root.closest('.mooc-video-player')?.querySelector('video')||videos[0];if(!visible(video))continue;
   const vr=video.getBoundingClientRect(),rr=scope.getBoundingClientRect();
   if(doc===top&&Math.min(vr.right,rr.right)<=Math.max(vr.left,rr.left)||doc===top&&Math.min(vr.bottom,rr.bottom)<=Math.max(vr.top,rr.top))continue;
   if(elements.some(e=>e.querySelectorAll('input[type=radio],input[type=checkbox]').length!==1))throw new Fault('UNSUPPORTED_OPTIONS');
   const inputs=elements.map(e=>e.querySelector<HTMLInputElement>('input[type=radio],input[type=checkbox]'));
   if(inputs.some(e=>!e)||new Set(inputs.map(e=>e!.type)).size!==1)throw new Fault('UNSUPPORTED_OPTIONS');
   const multi=inputs[0]!.type==='checkbox';const labels=elements.map(text);
   const judgement=!multi&&labels.every(t=>/^(?:[A-Z][.、．]?\s*)?(?:正确|错误|对|错|True|False)$/i.test(t));
   const kind=multi?'multiple':judgement?'judgement':'single';
   const question:Question={key:'',kind,title:text(title),images:pictures(title),options:elements.map((e,i)=>({id:'option-'+(i+1),text:labels[i],images:pictures(e)}))};
   if(!question.title&&!question.images.length)throw new Fault('EMPTY_QUESTION');
   if(question.options.some(o=>!o.text&&!o.images.length))throw new Fault('EMPTY_OPTION');
   const signature=JSON.stringify({unit:top.location.href,kind,title:question.title,images:question.images,options:question.options});question.key=await digest(signature);
   found.push({root,scope,doc,video,question,signature,elements,submit});
  }
 }
 if(found.length>1)throw new Fault('AMBIGUOUS_QUESTION');return found[0]||null;
}
export function selected(s:Snapshot){return s.elements.flatMap((e,i)=>e.querySelector<HTMLInputElement>('input[type=radio],input[type=checkbox]')?.checked?['option-'+(i+1)]:[]);}
export function same(s:Snapshot){
 if(!s.root.isConnected||!visible(s.root)||s.doc.defaultView?.closed)return false;
 const content=parts(s.root);if(!content)return false;
 const {title,elements:now}=content;
 if(now.length!==s.elements.length||now.some((e,i)=>e!==s.elements[i]))return false;
 if(now.some(e=>e.querySelectorAll('input[type=radio],input[type=checkbox]').length!==1||e.querySelector<HTMLInputElement>('input[type=radio],input[type=checkbox]')?.type!==(s.question.kind==='multiple'?'checkbox':'radio')))return false;
 try{return JSON.stringify({unit:document.location.href,kind:s.question.kind,title:text(title),images:pictures(title),options:s.elements.map((e,i)=>({id:'option-'+(i+1),text:text(e),images:pictures(e)}))})===s.signature;}catch{return false;}
}
export function coordinates(el:HTMLElement,top:Window):[number,number]{
 if(!el.isConnected||!visible(el))throw new Fault('TARGET_GONE');
 // GM sandboxes may expose a different Window proxy for the same DOM document.
 // Walk document ancestry, never compare sandbox and page Window identities.
 const topDocument=top.document;
 const r=el.getBoundingClientRect();let x=r.left+r.width/2,y=r.top+r.height/2,doc=el.ownerDocument;
 const hit=el.ownerDocument.elementFromPoint(x,y);if(!hit||!(el===hit||el.contains(hit)))throw new Fault('TARGET_OCCLUDED');
 while(doc!==topDocument){
  const frame=doc.defaultView?.frameElement as HTMLIFrameElement|null;if(!frame)throw new Fault('CROSS_ORIGIN_FRAME');
  const rect=frame.getBoundingClientRect();const scaleX=rect.width/frame.offsetWidth,scaleY=rect.height/frame.offsetHeight;
  x=rect.left+(frame.clientLeft+x)*scaleX;y=rect.top+(frame.clientTop+y)*scaleY;
  const parentHit=frame.ownerDocument.elementFromPoint(x,y);if(parentHit!==frame)throw new Fault('TARGET_OCCLUDED');doc=frame.ownerDocument;
 }
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>top.innerWidth||y>top.innerHeight)throw new Fault('INVALID_COORDINATES');
 return [x,y];
}
export async function pageClick(el:HTMLElement,signal:AbortSignal,validate=()=>true){
 check(signal);
 if(!validate())throw new Fault('EXTERNAL_SELECTION');
 el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
 coordinates(el,window);
 check(signal);
 if(!validate())throw new Fault('EXTERNAL_SELECTION');
 el.click();
}
function continueButton(scope:Element|null){
 if(!scope)return undefined;
 return [...scope.querySelectorAll<HTMLElement>('[data-continue],.j-continue,button')].find(e=>
  visible(e)&&!e.matches(':disabled,[aria-disabled=true]')&&/^(继续学习|继续播放)$/.test(text(e)));
}
export function session(s:Snapshot,click:(e:HTMLElement,sig:AbortSignal,validate?:()=>boolean)=>Promise<void>):Session{
 const stableClick=async(e:HTMLElement,sig:AbortSignal)=>{const before=selected(s).slice().sort().join();await click(e,sig,()=>same(s)&&selected(s).slice().sort().join()===before);};
 return {question:s.question,current:()=>same(s),selected:()=>selected(s),
  choose:async(id,sig)=>{const i=s.question.options.findIndex(o=>o.id===id);if(i<0)throw new Fault('INVALID_OPTIONS');await stableClick(s.elements[i].querySelector<HTMLElement>('label')||s.elements[i],sig);},
  submit:async sig=>{if(!same(s)||s.submit.matches(':disabled,[aria-disabled=true]'))throw new Fault('SUBMIT_UNAVAILABLE');await stableClick(s.submit,sig);},
  confirm:async sig=>{
   await poll(()=>{
    if(!s.root.isConnected||!visible(s.root))return true;
    if([...s.scope.querySelectorAll('[data-result],.j-continue')].some(visible))return true;
    const submitStillVisible=s.submit.isConnected&&visible(s.submit)&&text(s.submit)==='提交';
    return !submitStillVisible&&!!continueButton(s.scope);
   },sig,10000);
  },
  resume:async sig=>{
   check(sig);
   const feedback=s.root.isConnected&&visible(s.root)?s.scope:s.video.closest('.mooc-video-player');
   const button=continueButton(feedback);
   if(button)await click(button,sig);
   if(s.video.paused&&(!s.root.isConnected||!visible(s.root)))void s.video.play().catch(()=>undefined);
   const start=s.video.currentTime;
   await poll(()=>s.video.isConnected&&!s.video.paused&&s.video.currentTime>start+0.15,sig,12000);
  }};
}
