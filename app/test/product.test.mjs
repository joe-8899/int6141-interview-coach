import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createApp} from '../server.mjs';
import {MODES,SCORE_DIMENSIONS} from '../modes.mjs';
import {checkedReport,checkedQuestion,knowledge,parseResume,LocalStore} from '../product.mjs';
import {complete} from '../core.mjs';

const example='虚构课程小组中我核对名单并标记重复项，交给组长确认。我没有决定删除记录，不记得数量。';
let failure=null,delayed=false;
const observed=[];
export async function fakeAI(url,request){
 const body=JSON.parse(request.body);let task;try{task=JSON.parse(body.messages.at(-1).content)}catch{task={}}observed.push(task);
 if(delayed)await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,10000);request.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('aborted'))},{once:true})});
 if(failure)return new Response('{}',{status:failure});
 if(!task.operation)return new Response(JSON.stringify({choices:[{message:{content:'{"ok":true}'}}]}));
 const e=task.sources.find(s=>s.id==='E1'),a=task.sources.filter(s=>s.id.startsWith('A')).at(-1)||e;
 const evidence=[{sourceId:a.id,quote:a.quote}];let raw;
 if(task.operation==='analyze')raw={items:[{type:'个人贡献',summary:'核对与标记，保留责任边界',evidence:[{sourceId:e.id,quote:e.quote}]}],matches:[],gaps:['结果依据需确认'],stages:task.strategy.stages.map(title=>({title,focus:task.strategy.focus,references:['E1']}))};
 if(task.operation==='question')raw={question:`${task.strategy.name} 第${task.currentStage+1}阶段 第${task.questions.length+1}问：你怎样核对信息？`,goal:task.strategy.goal,references:[e.id,...(task.followup?[a.id]:[])]};
 if(task.operation==='evaluate')raw={scores:SCORE_DIMENSIONS.map(dimension=>({dimension,value:dimension==='追问风险'?70:55,reason:'行动需进一步澄清',evidence})),strengths:[{text:'说明责任边界',evidence}],feedback:[{category:'表达不清',observation:'核对步骤未说明',nextAction:'请说明核对步骤。',evidence}],structure:[{label:'行动',task:'说明本人核对步骤',sourceIds:[a.id]}],exampleParts:[{sourceId:e.id,quote:e.quote},{missing:true}],nextTask:'换一个信息交接情境独立练习'};
 return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(raw)},finish_reason:'stop'}]}));
}
const sampleSession={jobs:[],experiences:[{id:'E1',quote:example}],supplements:[],answers:[{id:'A1',text:example}],questions:[{id:'Q1',text:'介绍一次核对经历',stage:0,round:0}],reports:[],version:1,round:0,stageIndex:0,kind:'practice'};

test('不存在的引用、改写示范和虚构等级被拦截',()=>{
 const r=checkedReport({scores:[{dimension:'完整度',value:90,reason:'x',evidence:[{sourceId:'E99',quote:'fake'}]}],feedback:[],exampleParts:[{sourceId:'E1',quote:'我主导项目并提升50%'},{sourceId:'E1',quote:example}],structure:[]},sampleSession);
 assert.equal(r.exampleParts.length,1);assert.equal(r.exampleParts[0].text,example);assert.equal(r.scores.find(x=>x.dimension==='完整度').value,null);assert.equal(r.scores.find(x=>x.dimension==='岗位匹配').value,null);
 assert.throws(()=>checkedQuestion({question:'追问',references:['E1']},sampleSession,true));
});

test('PDF/DOCX/TXT真实解析，损坏/空/扫描页和类型错误',async()=>{
 const py='/Users/joe/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3';
 const fixture=JSON.parse(execFileSync(py,['-c',`import io,base64,json\nfrom docx import Document\nfrom reportlab.pdfgen import canvas\nfrom pypdf import PdfWriter\na=io.BytesIO();d=Document();d.add_paragraph('虚构经历：核对名单');d.save(a)\nb=io.BytesIO();c=canvas.Canvas(b);c.drawString(50,700,'Fictional resume with text content and teamwork experience');c.save()\nz=io.BytesIO();w=PdfWriter();w.add_blank_page(width=100,height=100);w.write(z)\nprint(json.dumps({'docx':base64.b64encode(a.getvalue()).decode(),'pdf':base64.b64encode(b.getvalue()).decode(),'scan':base64.b64encode(z.getvalue()).decode()}))`],{encoding:'utf8'}));
 assert.match((await parseResume({name:'resume.docx',data:fixture.docx})).text,/核对名单/);
 assert.match((await parseResume({name:'resume.pdf',data:fixture.pdf})).text,/Fictional resume/);
 assert.match((await parseResume({name:'resume.txt',data:Buffer.from(example).toString('base64')})).text,/虚构/);
 await assert.rejects(parseResume({name:'scan.pdf',data:fixture.scan}),/未实现OCR/);
 await assert.rejects(parseResume({name:'broken.pdf',data:Buffer.from('broken').toString('base64')}),/解析失败/);
 await assert.rejects(parseResume({name:'empty.txt',data:Buffer.from(' ').toString('base64')}),/未提取到文字/);
 await assert.rejects(parseResume({name:'x.exe',data:'YQ=='}),/只支持/);
});

test('11种模式完整链路、追问引用、重答、复盘及知识库',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'interview-test-'));
 const server=createApp({dataDir:dir,fetchFn:fakeAI});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})});
 const base='http://127.0.0.1:'+server.address().port;
 const req=async(path,body,method='POST',signal)=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal});const v=await r.json();return {status:r.status,data:v}};
 await req('/api/config',{baseUrl:'https://api.deepseek.com',model:'deepseek-flash',apiKey:'test-only-key',jsonMode:true},'PUT');
 assert.equal((await req('/api/config/test',{})).status,200);
 let saved;
 for(const m of MODES)await t.test(m.name,async()=>{
  let r=await req('/api/product/prepare',{role:'运营助理',job:'核对数据并与团队沟通',experience:example,mode:m.name,feedbackTiming:m.name==='HR面'?'end':'each',confirmed:true});assert.equal(r.status,200,JSON.stringify(r.data));let s=r.data;
  assert.equal(s.plan.length,m.stages.length);const id=s.id;
  s=(await req(`/api/product/sessions/${id}/start`,{plan:s.plan,confirmed:true})).data;assert.equal(s.status,'answer');
  s=(await req(`/api/product/sessions/${id}/pause`,{})).data;assert.equal(s.paused,true);
  assert.equal((await req(`/api/product/sessions/${id}/answer`,{answer:example})).status,409);
  await req(`/api/product/sessions/${id}/pause`,{});
  s=(await req(`/api/product/sessions/${id}/answer`,{answer:example,followup:true})).data;assert.equal(s.questions.at(-1).references.includes('A1'),true);
  s=(await req(`/api/product/sessions/${id}/answer`,{answer:'我对照名单检查，但没有独立决定删除。'})).data;
  assert.equal(s.reports[0].scores.length,9);assert.equal(s.status,m.name==='HR面'?'continue':'feedback');assert.ok(s.reports[0].structure.length);assert.ok(s.reports[0].exampleParts.length);
  s=(await req(`/api/product/sessions/${id}/next`,{kind:'reanswer'})).data;
  s=(await req(`/api/product/sessions/${id}/answer`,{answer:'我先比对名单，标记重复项，再交给组长。'})).data;
  while(s.status!=='complete'){s=(await req(`/api/product/sessions/${id}/next`,{kind:'next'})).data;if(s.status==='answer')s=(await req(`/api/product/sessions/${id}/answer`,{answer:example})).data;}assert.equal(s.status,'complete');assert.equal(s.recap.comparison.length,1);
  assert.equal((await req(`/api/product/sessions/${id}/save`,{confirmed:true})).status,200);saved=s;
  await req(`/api/product/sessions/${id}`,undefined,'DELETE');
 });
 assert.equal(new Set(observed.filter(x=>x.operation==='analyze').map(x=>x.strategy.name)).size,11);
 let lib=(await req('/api/product/library',undefined,'GET')).data;assert.equal(lib.records.length,11);assert.ok(lib.weakDimensions.length);
 assert.equal((await req('/api/product/library?mode='+encodeURIComponent('HR面'),undefined,'GET')).data.records.length,1);
 assert.equal((await req('/api/product/library?role=不存在',undefined,'GET')).data.records.length,0);
 assert.equal((await req('/api/product/library?to=1900-01-01',undefined,'GET')).data.records.length,0);
 assert.equal((await req('/api/product/library?type='+encodeURIComponent('不存在类型'),undefined,'GET')).data.records.length,0);
 const onDisk=await readFile(join(dir,'records.json'),'utf8');assert.ok(!onDisk.includes('test-only-key'));assert.equal(new LocalStore(dir).list().length,11);
 // History cannot be reused without confirmation, and deleting invalidates active borrowed history.
 let x={role:'运营',experience:example,mode:'项目深挖',confirmed:true,historyIds:[saved.id]};assert.equal((await req('/api/product/prepare',x)).status,400);
 let borrowed=(await req('/api/product/prepare',{...x,historyConfirmed:true})).data;await req('/api/product/library/'+saved.id,undefined,'DELETE');
 borrowed=(await req('/api/product/sessions/'+borrowed.id,undefined,'GET')).data;assert.equal(borrowed.history.length,0);assert.equal(borrowed.historyInvalid,true);
 await req('/api/product/library',undefined,'DELETE');lib=(await req('/api/product/library',undefined,'GET')).data;assert.equal(lib.records.length,0);assert.equal(lib.weakDimensions.length,0);
 // API failure is not committed; retry can proceed with the same material.
 failure=429;assert.equal((await req('/api/product/prepare',{role:'运营',experience:example,mode:'综合模拟',confirmed:true})).status,502);failure=null;
 let retrySession=(await req('/api/product/prepare',{role:'运营',experience:example,mode:'综合模拟',confirmed:true})).data;
 retrySession=(await req(`/api/product/sessions/${retrySession.id}/start`,{plan:retrySession.plan,confirmed:true})).data;
 failure=429;assert.equal((await req(`/api/product/sessions/${retrySession.id}/answer`,{answer:'应保留的回答'})).status,502);failure=null;
 assert.equal((await req('/api/product/sessions/'+retrySession.id,undefined,'GET')).data.answers.length,0);
 assert.equal((await req(`/api/product/sessions/${retrySession.id}/answer`,{answer:'应保留的回答'})).status,200);
 // Cancelled generation is not committed.
 delayed=true;const c=new AbortController();const pending=req('/api/product/prepare',{role:'运营',experience:example,mode:'综合模拟',confirmed:true},'POST',c.signal);setTimeout(()=>c.abort(),50);await assert.rejects(pending);delayed=false;
 assert.equal((await req('/api/config',undefined,'GET')).data.apiKey,undefined);
 assert.equal((await fetch(base+'/api/product/meta',{headers:{Origin:'https://evil.invalid'}})).status,403);
});

test('超时/取消、截断和非JSON没有假成功',async()=>{
 const config={baseUrl:'https://api.deepseek.com',model:'test',apiKey:'mock'};
 await assert.rejects(complete(config,[],undefined,async()=>{throw Error('timeout')}),/超时/);
 await assert.rejects(complete(config,[],undefined,async()=>new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'{}'}}]}))),/截断/);
 await assert.rejects(complete(config,[],undefined,async()=>new Response(JSON.stringify({choices:[{message:{content:'not json'}}]}))),/格式/);
});

test('语音不支持、权限拒绝及识别结果保留文字',async()=>{
 const {readFileSync}=await import('node:fs');const {runInNewContext}=await import('node:vm');
 const js=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const code=js.slice(js.indexOf('function stopVoice()'),js.indexOf("window.addEventListener('hashchange'"));
 const messages=[],target={disabled:false,value:'原回答'},b={textContent:''};
 const context={window:{},document:{querySelector:()=>b},$:()=>target,notice:m=>messages.push(m),recognition:null,recording:false,answerDraft:'原回答'};
 runInNewContext(code,context);context.voice();assert.match(messages.at(-1),/不支持/);assert.equal(target.value,'原回答');
 class SR{start(){}stop(){}}
 context.window.SpeechRecognition=SR;context.voice();context.recognition.onerror({error:'not-allowed'});assert.match(messages.at(-1),/权限/);assert.equal(target.value,'原回答');
 context.voice();context.recognition.onresult({resultIndex:0,results:[Object.assign([{transcript:'识别补充'}],{isFinal:true})]});assert.match(target.value,/原回答\n识别补充/);context.stopVoice();assert.equal(context.recording,false);
});
