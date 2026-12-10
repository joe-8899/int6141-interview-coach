const ONLINE_API=location.hostname==='joe-8899.github.io'?'https://evidence-interview-coach-online.bloomycat1.chatgpt.site':'';
let visitor=sessionStorage.getItem('interview-visitor-v1');if(!/^[a-f0-9]{64}$/.test(visitor||'')){visitor=[...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join('');sessionStorage.setItem('interview-visitor-v1',visitor)}
let database;
function openHistory(){return database??=new Promise((resolve,reject)=>{const r=indexedDB.open('evidence-interview-online-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('records',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(Error('此浏览器无法保存记录，可先导出本次练习。'))})}
async function historyOp(mode,fn){const db=await openHistory();return new Promise((resolve,reject)=>{const t=db.transaction('records',mode),request=fn(t.objectStore('records'));let result;request.onsuccess=()=>result=request.result;t.oncomplete=()=>resolve(result);t.onerror=()=>reject(Error('浏览器记录操作失败，请导出后重试。'));t.onabort=()=>reject(Error('浏览器记录保存被取消。'))})}
async function records(){return (await historyOp('readonly',s=>s.getAll())).sort((a,b)=>b.savedAt.localeCompare(a.savedAt))}
async function remoteApi(path,body,method='POST',signal){const r=await fetch(ONLINE_API+path,{method,headers:{'Content-Type':'application/json','Authorization':'Bearer '+visitor},body:body===undefined?undefined:JSON.stringify(body),signal});let d;try{d=await r.json()}catch{throw Error('在线服务未返回可读结果，请稍后重试。')}if(!r.ok)throw Error(d.error||'在线请求失败');return d}
async function onlineApi(path,body,method,signal){
 if(path==='/api/product/parse')return parseBrowserResume(body);
 const url=new URL(path,'https://local.invalid');const lm=url.pathname.match(/^\/api\/product\/library(?:\/([a-f0-9-]+))?$/);
 if(lm){
  if(method==='GET')return knowledge(await records(),Object.fromEntries(url.searchParams));
  if(method==='DELETE'){
   await historyOp('readwrite',s=>lm[1]?s.delete(lm[1]):s.clear());
   try{await remoteApi('/api/product/history/remove',{id:lm[1],all:!lm[1]},'POST',signal)}catch{/* Local record removal is final; later requests also check missing history. */}
   return {deleted:true};
  }
 }
 if(/\/sessions\/[a-f0-9-]+\/save$/.test(path)){
  if(!body?.confirmed||!current?.recap)throw Error('请先完成复盘并确认保存。');
  const next=[{...structuredClone(current),savedAt:new Date().toISOString(),savedModel:config.model},...(await records()).filter(x=>x.id!==current.id)];
  if(next.length>100||new Blob([JSON.stringify(next)]).size>12000000)throw Error('本浏览器记录已达上限，请导出或删除部分记录。');
  await historyOp('readwrite',s=>s.put(next[0]));return {saved:true};
 }
 if(/\/sessions\/[a-f0-9-]+\/unsave$/.test(path)){await historyOp('readwrite',s=>s.delete(path.split('/')[4]));return {deleted:true}}
 if(path==='/api/product/prepare'){
  const saved=await records();body={...body,historyRecords:(body.historyIds||[]).map(id=>{const x=saved.find(x=>x.id===id);if(!x)throw Error('历史已删除，请重新准备。');return {id:x.id,role:x.role,mode:x.mode,weaknesses:x.recap.weaknesses.map(y=>({dimension:y.dimension,reason:y.reason,reportId:y.reportId})),nextTasks:x.recap.nextTasks.map(y=>({task:y.task,reportId:y.reportId}))}})};
 }
 if(/\/sessions\/[a-f0-9-]+\/(answer|next)$/.test(path)&&current?.history?.length){const ids=new Set((await records()).map(x=>x.id));if(current.history.some(h=>!ids.has(h.recordId)))throw Error('引用的历史已删除，请结束本轮并重新准备。')}
 return remoteApi(path,body,method,signal);
}
async function parseBrowserResume({name,data}){
 if(!/\.(pdf|docx|txt)$/i.test(name))throw Error('只支持PDF、DOCX、TXT。');
 const bytes=Uint8Array.from(atob(data),x=>x.charCodeAt(0));if(bytes.length>8000000)throw Error('文件最大8MB。');let text='';
 if(/\.txt$/i.test(name)){try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes)}}
 if(/\.docx$/i.test(name)){
  if(!window.JSZip)throw Error('DOCX解析组件未载入，请刷新或粘贴文字。');
  let zip;try{zip=await JSZip.loadAsync(bytes)}catch{throw Error('DOCX文件损坏，请重新导出或粘贴文字。')}
  const file=zip.file('word/document.xml');if(!file||file._data?.uncompressedSize>2500000)throw Error('DOCX正文缺失或过大，请粘贴文字。');
  const xml=new DOMParser().parseFromString(await file.async('string'),'application/xml');if(xml.querySelector('parsererror'))throw Error('DOCX正文无法读取，请粘贴文字。');
  text=[...xml.getElementsByTagNameNS('*','p')].map(p=>[...p.getElementsByTagNameNS('*','t')].map(t=>t.textContent).join('')).join('\n');
 }
 if(/\.pdf$/i.test(name)){
  let pdf;try{const lib=await import('./vendor/pdf.mjs');lib.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.mjs',document.baseURI).href;pdf=await lib.getDocument({data:bytes,useSystemFonts:true,isEvalSupported:false}).promise}catch{throw Error('PDF无法解析（如损坏、加密或浏览器不支持），请粘贴文字。')}
  try{if(pdf.numPages>40)throw Error('PDF最多40页，请缩减文件。');const pages=[],empty=[];for(let n=1;n<=pdf.numPages;n++){const page=await pdf.getPage(n);const content=await page.getTextContent();const t=content.items.map(x=>x.str+(x.hasEOL?'\n':' ')).join('').trim();if(t.replace(/\s/g,'').length<10)empty.push(n);pages.push(t)}if(empty.length)throw Error('第'+empty.join('、')+'页缺少可提取文字，扫描PDF本版不做OCR，请粘贴文字。');text=pages.join('\n')}finally{await pdf.destroy()}
 }
 text=text.replace(/\u0000/g,'').trim();if(!text)throw Error('文件没有可用正文，请粘贴文字。');if(text.length>30000)throw Error('正文最多30000字符，请缩减。');return {text};
}
