import {Runner,Fault,check,Question,Answer} from './core';
import {scan,same,session,selected,documents,Snapshot,QUESTION_ROOT,VIDEO_QUESTION_ROOT,pageClick} from './dom';
import {Desktop} from './desktop';
import {DEFAULTS,GOOGLE_AI_STUDIO,Config,ask,hydrateImages,apiBase,endpoint} from './transport';
declare const GM_getValue:<T>(key:string,def:T)=>T;
declare const GM_setValue:(key:string,value:any)=>void;
declare const GM_registerMenuCommand:(label:string,fn:()=>void)=>void;
declare const __VERSION__:string;
type DiagnosticSaveOptions={id:string;startIn:'desktop';suggestedName:string;types:{description:string;accept:Record<string,string[]>}[]};
if(window===window.top&&location.pathname.startsWith('/mooc/learn/'))void boot();
async function boot(){
 const storedConfig:Config={...DEFAULTS,...GM_getValue('config',DEFAULTS)};
 let base:string;
 try{base=apiBase(storedConfig.base);}catch{base=storedConfig.base;}
 const cfg:Config={...storedConfig,base};
 const desktop=new Desktop();
 const host=document.createElement('div');host.style.cssText='position:fixed;right:12px;bottom:12px;z-index:2147483647';document.documentElement.append(host);
 const root=host.attachShadow({mode:'closed'});
 root.innerHTML=`<style>:host{all:initial}section{font:13px system-ui;background:#fff;border:1px solid #aab8ca;border-radius:10px;padding:12px;color:#18324e;width:280px;max-height:calc(100vh - 50px);overflow-y:auto;box-shadow:0 4px 20px #0002}h3{margin:0 0 8px}button{margin:3px;padding:5px 8px;cursor:pointer}input,textarea{box-sizing:border-box;width:100%;margin:5px 0;padding:6px}textarea{height:140px;resize:vertical}pre{white-space:pre-wrap;font-size:12px;max-height:180px;overflow:auto}small{display:block;color:#865b00}details{margin-top:8px}</style>
 <section><h3>MOOC 弹题 AI · ${__VERSION__}</h3><p id="status" role="status">已暂停</p>
 <button id="start">启动自动答题</button><button id="pause">暂停</button><button id="preview">提取预览</button><button id="answer">AI 答案预览</button><button id="trial" disabled>单题联调</button><button id="test">连接测试</button><button id="diag">导出诊断</button>
 <pre id="output" aria-live="polite"></pre><small id="diagnostic-status" role="status"></small><textarea id="diagnostics" aria-label="诊断日志" readonly hidden></textarea><details${cfg.base?'':' open'}><summary>设置</summary><button id="google">使用 Google AI Studio</button><label>API 地址<input id="base" type="url" placeholder="https://api.example.com/v1" spellcheck="false"></label><label>模型<input id="model" placeholder="服务商提供的模型 ID" spellcheck="false"></label><label>API Key<input id="key" type="password" autocomplete="off"></label><button id="save">保存</button><button id="clear">清除 Key</button><button id="test-text">纯文本测试</button><small>先填 API 地址，再填密钥。题干、选项及图片会发送给所选模型服务。密钥保存在脚本管理器的本地存储。</small></details></section>`;
 const $=<T extends HTMLElement>(id:string)=>root.getElementById(id) as T;
 const baseInput=$<HTMLInputElement>('base');
 const modelInput=$<HTMLInputElement>('model');
 const keyInput=$<HTMLInputElement>('key');
 const diagnostics=$<HTMLTextAreaElement>('diagnostics');
 const diagnosticStatus=$('diagnostic-status');
 const exportButton=$<HTMLButtonElement>('diag');
 const showPreview=()=>{diagnostics.hidden=true;diagnosticStatus.textContent='';$('output').hidden=false;$('output').textContent='';};
 baseInput.value=cfg.base;
 modelInput.value=cfg.model;
 const configuredEndpoint=(base:string)=>{try{return endpoint(base);}catch{return undefined;}};
 let keyEndpoint:string|undefined;
 const updateKeyInput=()=>{
  const destination=configuredEndpoint(baseInput.value);
  if(keyEndpoint!==destination){keyInput.value='';keyEndpoint=undefined;}
  keyInput.placeholder=destination&&cfg.key&&destination===configuredEndpoint(cfg.base)?'已保存，留空沿用':'';
 };
 baseInput.oninput=updateKeyInput;
 keyInput.oninput=()=>{keyEndpoint=configuredEndpoint(baseInput.value);};
 updateKeyInput();
 type Prepared={snapshot:Snapshot;question:Question;answer:Answer};
 const logs:{time:string;stage:string}[]=[];let external:AbortController|undefined;let action=false;let lastURL=location.href;let activeSnapshot:Snapshot|null=null;let phase='paused';let busy=false;let prepared:Prepared|null=null;let trialTicket:Prepared|null=null;
 const statusLabels:Record<string,string>={waiting:'等待视频弹题',extract:'正在提取题目',request:'正在请求 AI 答案',fill:'正在选择答案',submit:'正在提交',confirm:'等待提交反馈',resume:'正在确认视频恢复播放',done:'已答题并恢复播放',NAVIGATED:'题目已切换，继续等待',MISSING_CONFIG:'请填写 API 地址、模型和密钥并保存',INVALID_API_BASE:'请输入有效的 HTTPS API 地址，去掉查询参数和片段',KEY_REQUIRED_FOR_ENDPOINT:'切换 API 地址后，请重新填写密钥'};
 const stage=(name:string)=>{
  if(phase===name)return;
  phase=name;
  logs.push({time:new Date().toISOString(),stage:name});
  if(logs.length>100)logs.shift();
  $('status').textContent=statusLabels[name]??name;
 };
 const click=async(e:HTMLElement,s:AbortSignal,validate?:()=>boolean)=>{host.style.visibility='hidden';action=true;try{await desktop.click(e,s,validate);}finally{action=false;host.style.visibility='visible';}};
 const autoClick=async(e:HTMLElement,s:AbortSignal,validate?:()=>boolean)=>{host.style.visibility='hidden';action=true;try{await pageClick(e,s,validate);}finally{action=false;host.style.visibility='visible';}};
 const ledger=new Map<string,'submitted'|'done'>();
 const runner=new Runner({
  stage:name=>{if(name!=='waiting'||phase!=='done')stage(name);updateButtons();},
  acquire:async signal=>{
   const s=await scan(document,VIDEO_QUESTION_ROOT);activeSnapshot=s;check(signal);
   if(!s)return null;
   stage('extract');
   const fresh=session(s,autoClick);
   const question=await hydrateImages(s.question,signal);
   check(signal);
   if(!fresh.current())throw new Fault('STALE_QUESTION');
   return {...fresh,question};
  },
  answer:(q,s)=>ask(q,cfg,s)
 },ledger);
 // Separate runner is invoked only by the explicit current-question button, never by the polling loop.
 // Reuse it across attempts so ambiguous submission intent remains recorded for the page lifetime.
 const trialRunner=new Runner({stage:name=>{if(busy&&!external?.signal.aborted)stage(name);},acquire:async signal=>{
  check(signal);if(!trialTicket||!same(trialTicket.snapshot))throw new Fault('STALE_QUESTION');
  return {...session(trialTicket.snapshot,click),question:trialTicket.question};
 },answer:async()=>{if(!trialTicket)throw new Fault('STALE_QUESTION');return trialTicket.answer;}},ledger);
 const updateButtons=()=>{
  for(const id of ['preview','answer','test','test-text','google','save','clear','start'])$<HTMLButtonElement>(id).disabled=busy||runner.running;
  $<HTMLButtonElement>('trial').disabled=busy||runner.running||!prepared;
 };
 const discard=()=>{prepared=null;updateButtons();};
 const idle=()=>{busy=false;external=undefined;updateButtons();};
 const fail=(e:unknown)=>stage(e instanceof Fault?e.code:'INTERNAL_ERROR');
 const pause=()=>{runner.pause();trialRunner.pause();external?.abort();desktop.clear();activeSnapshot=null;discard();stage('已暂停');};
 $('start').onclick=async()=>{
  if(busy||runner.running)return;
  if(!cfg.base.trim()||!cfg.key.trim()||!cfg.model.trim()){stage('MISSING_CONFIG');return;}
  try{apiBase(cfg.base);}catch(e){fail(e);return;}
  root.querySelector('details')!.open=false;
  showPreview();
  runner.start();
  discard();
  stage('waiting');
  await runner.tick();
 };
 $('pause').onclick=pause;
 updateButtons();
 $('answer').onclick=async()=>{
  if(busy)return;pause();busy=true;updateButtons();root.querySelector('details')!.open=false;showPreview();
  const c=external=new AbortController();stage('正在请求当前题 AI 答案（不会点击）');
  try{
   const s=await scan(document);check(c.signal);if(!s)throw new Fault('QUESTION_NOT_FOUND');activeSnapshot=s;
   if(selected(s).length)throw new Fault('EXTERNAL_SELECTION');
   const question=await hydrateImages(s.question,c.signal);check(c.signal);if(!same(s))throw new Fault('STALE_QUESTION');
   const answer=await ask(question,cfg,c.signal);check(c.signal);
   if(!same(s))throw new Fault('STALE_QUESTION');if(selected(s).length)throw new Fault('EXTERNAL_SELECTION');
   prepared={snapshot:s,question,answer};
   $('output').textContent=JSON.stringify({kind:question.kind,title:question.title,selectedOptionIds:answer.selectedOptionIds,selectedOptions:answer.selectedOptionIds.map(id=>question.options.find(o=>o.id===id)!.text)},null,2);
   stage('AI 答案已返回（未填写、未提交）；核对后可单题联调');
  }catch(e){if(!c.signal.aborted)fail(e);}finally{idle();}
 };
 $('trial').onclick=async()=>{
  if(busy||!prepared)return;const ticket=prepared;discard();busy=true;updateButtons();
  const c=external=new AbortController();trialTicket=ticket;activeSnapshot=ticket.snapshot;stage('正在连接 OCS，准备单题联调');
  try{
   if(!same(ticket.snapshot))throw new Fault('STALE_QUESTION');if(selected(ticket.snapshot).length)throw new Fault('EXTERNAL_SELECTION');
   await desktop.connect(c.signal);check(c.signal);
   if(!same(ticket.snapshot))throw new Fault('STALE_QUESTION');if(selected(ticket.snapshot).length)throw new Fault('EXTERNAL_SELECTION');
   trialRunner.start();await trialRunner.tick();check(c.signal);
   if(phase==='done')stage('单题联调通过（已提交，播放已恢复；学习进度需另查）');
  }catch(e){if(!c.signal.aborted)fail(e);}finally{trialRunner.pause();trialTicket=null;desktop.clear();idle();}
 };
 $('google').onclick=()=>{
  baseInput.value=GOOGLE_AI_STUDIO.base;
  modelInput.value=configuredEndpoint(cfg.base)===endpoint(GOOGLE_AI_STUDIO.base)&&cfg.model?cfg.model:GOOGLE_AI_STUDIO.model;
  updateKeyInput();
  stage('已填入 Google AI Studio 配置，请保存后测试');
  keyInput.focus();
 };
 $('save').onclick=()=>{
  pause();
  try{
   if(!baseInput.value.trim()||!modelInput.value.trim())throw new Fault('MISSING_CONFIG');
   const base=apiBase(baseInput.value);
   const destination=endpoint(base);
   const key=keyInput.value.trim();
   const sameEndpoint=destination===configuredEndpoint(cfg.base);
   if(key?keyEndpoint!==destination:!sameEndpoint&&cfg.key)throw new Fault('KEY_REQUIRED_FOR_ENDPOINT');
   const next={base,model:modelInput.value.trim(),key:key||(sameEndpoint?cfg.key:'')};
   GM_setValue('config',next);
   Object.assign(cfg,next);
   baseInput.value=base;
   keyInput.value='';
   keyEndpoint=undefined;
   updateKeyInput();
   stage('设置已保存');
  }catch(e){fail(e);}
 };
 $('clear').onclick=()=>{pause();GM_setValue('config',{...cfg,key:''});cfg.key='';keyInput.value='';keyEndpoint=undefined;updateKeyInput();stage('Key 已清除');};
 $('preview').onclick=async()=>{pause();root.querySelector('details')!.open=false;showPreview();stage('正在提取（只读）');try{const s=await scan(document);if(!s){stage('未识别到弹题');$('output').textContent='未识别到受支持的视频弹题。跨域 frame 数：'+documents(document).crossOrigin;return;}$('output').textContent=JSON.stringify({kind:s.question.kind,title:s.question.title,options:s.question.options.map(o=>({id:o.id,text:o.text,imageCount:o.images.length})),titleImageCount:s.question.images.length,alreadySelected:selected(s)},null,2);stage('提取完成（未请求 AI、未点击选项）');}catch(e){fail(e);}};
 const testConnection=async(withImage:boolean)=>{if(busy)return;pause();busy=true;updateButtons();const c=external=new AbortController();try{
  const q:Question={key:'synthetic',kind:'single',title:'纯文本连接测试：下列哪个数字是偶数？',images:[],options:[{id:'option-1',text:'2',images:[]},{id:'option-2',text:'3',images:[]}]};
  if(withImage){
   const canvas=document.createElement('canvas');canvas.width=160;canvas.height=80;const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,160,80);ctx.fillStyle='red';ctx.fillRect(10,15,50,50);ctx.fillStyle='blue';ctx.beginPath();ctx.arc(120,40,25,0,Math.PI*2);ctx.fill();
   q.title='合成视觉连接测试：图片左侧方块是什么颜色？';q.images=[canvas.toDataURL('image/png')];q.options[0].text='红色';q.options[1].text='蓝色';
  }
  const label=withImage?'合成图文':'纯文本';
  stage(label+'请求中（最多等待 45 秒）');const result=await ask(q,cfg,c.signal,45000);check(c.signal);if(result.selectedOptionIds.join()!=='option-1')throw new Fault('SYNTHETIC_TEST_FAILED');stage(label+'请求通过');
 }catch(e){if(!c.signal.aborted)fail(e);}finally{idle();}};
 $('test').onclick=()=>testConnection(true);
 $('test-text').onclick=()=>testConnection(false);
 exportButton.onclick=async()=>{
  const frames=documents(document);
  const report=JSON.stringify({version:__VERSION__,automaticRunning:runner.running,frameCount:frames.docs.length,crossOriginFrames:frames.crossOrigin,logs},null,2);
  diagnostics.value=report;
  $('output').hidden=true;
  diagnostics.hidden=false;
  const picker=(window as Window & {showSaveFilePicker?:(options:DiagnosticSaveOptions)=>Promise<FileSystemFileHandle>}).showSaveFilePicker;
  if(!picker){diagnosticStatus.textContent='当前浏览器无法打开保存窗口。';return;}
  exportButton.disabled=true;
  diagnosticStatus.textContent='请选择桌面上的「MOOC 诊断日志」文件夹。';
  try{
   const timestamp=new Date().toISOString().replace(/[:.]/g,'-');
   const file=await picker.call(window,{
    id:'mooc-helper-diagnostics',startIn:'desktop',suggestedName:`mooc-helper-diagnostic-${timestamp}.json`,
    types:[{description:'JSON 诊断日志',accept:{'application/json':['.json']}}]
   });
   const writer=await file.createWritable();
   try{await writer.write(report+'\n');await writer.close();}
   catch(error){await writer.abort().catch(()=>undefined);throw error;}
   diagnosticStatus.textContent='已保存 '+file.name;
  }catch(error){
   diagnosticStatus.textContent=error instanceof DOMException&&error.name==='AbortError'
    ?'未保存诊断文件。'
    :'保存失败，诊断日志已显示在面板。';
  }finally{exportButton.disabled=false;}
 };
 GM_registerMenuCommand('MOOC 弹题 AI：设置',()=>{const detail=root.querySelector('details')!;detail.open=true;});
 const attached=new WeakSet<Document>();let scheduled=false;
 const tick=()=>{if(scheduled)return;scheduled=true;setTimeout(async()=>{scheduled=false;if(location.href!==lastURL){lastURL=location.href;runner.invalidate();if(busy||prepared)pause();}if(activeSnapshot&&(['extract','request','fill'].includes(phase)||phase==='正在请求当前题 AI 答案（不会点击）')&&!same(activeSnapshot)){runner.invalidate();if(busy||prepared){pause();stage('STALE_QUESTION');}}if(prepared&&(!same(prepared.snapshot)||selected(prepared.snapshot).length)){discard();stage('题目或选中状态已变化，请重新预览 AI 答案');}for(const d of documents(document).docs){if(attached.has(d))continue;attached.add(d);new MutationObserver(()=>tick()).observe(d.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','style','checked','src']});d.addEventListener('pointerdown',e=>{if(!action&&(e.target as Element)?.closest?.(QUESTION_ROOT))pause();},true);d.addEventListener('keydown',e=>{if(!action&&(e.target as Element)?.closest?.(QUESTION_ROOT))pause();},true);}if(runner.running)await runner.tick();},300);};
 // Poll catches SPA transitions and frames created without a top-document mutation.
 setInterval(tick,800);tick();window.addEventListener('pagehide',pause);
}
