const ALLOWED_ORIGINS=new Set(['https://joe-8899.github.io','https://evidence-interview-coach-online.bloomycat1.chatgpt.site']);
const encoder=new TextEncoder();
async function hash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('')}
function dayKey(now=Date.now()){return new Date(now+8*3600000).toISOString().slice(0,10)}
async function quota(db,limit){const row=await db.prepare('INSERT INTO interview_usage(bucket,used) VALUES(?,1) ON CONFLICT(bucket) DO UPDATE SET used=used+1 WHERE used < ? RETURNING used').bind('day:'+dayKey(),limit).first();if(!row)throw new AppError(429,'今天的100次AI调用已用完，明天可继续练习；已保存的复盘仍可查看。');return row.used}
function jsonResponse(value,status=200,extra={}){return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}})}
function cors(origin){return {'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Max-Age':'3600'}}
async function handleApi(request,env,ctx,url){
  const origin=request.headers.get('origin');const sameOrigin=new URL(request.url).origin;
  if(origin&&!ALLOWED_ORIGINS.has(origin)&&origin!==sameOrigin)throw new AppError(403,'此网页来源未获允许。');
  const headers=origin?cors(origin):{};const path=url.pathname;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(!env.DB)throw new AppError(503,'在线数据服务尚未就绪，请稍后重试。');
  const limit=Math.min(100,Math.max(1,Number(env.DAILY_AI_LIMIT)||100));
  if(path==='/api/config'&&request.method==='GET'){
    const usage=await env.DB.prepare('SELECT used FROM interview_usage WHERE bucket=?').bind('day:'+dayKey()).first();
    return jsonResponse({managed:true,configured:!!env.DEEPSEEK_API_KEY,tested:!!env.DEEPSEEK_API_KEY,baseUrl:'https://api.deepseek.com',model:'deepseek-flash',jsonMode:true,limit,remaining:Math.max(0,limit-(usage?.used||0))},200,headers);
  }
  if(path==='/api/config')throw new AppError(403,'公开站点的AI连接由维护者管理。');
  if(path==='/api/product/meta'&&request.method==='GET')return jsonResponse({modes:MODES,dimensions:SCORE_DIMENSIONS,anchors:ANCHORS},200,headers);
  const bearer=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!bearer)throw new AppError(401,'访客标识已失效，请刷新页面后重试。');const visitor=await hash(bearer);
  let body={};if(!['GET','DELETE'].includes(request.method)){
    if(!request.headers.get('content-type')?.startsWith('application/json'))throw new AppError(415,'需要JSON请求。');
    const raw=await request.text();if(encoder.encode(raw).length>220000)throw new AppError(413,'材料过长，请删减后再试。');
    try{body=JSON.parse(raw);if(!body||typeof body!=='object'||Array.isArray(body))throw Error()}catch{throw new AppError(400,'请求格式无效。')}
  }
  // Persistent history stays in this visitor's browser. Only selected summaries travel to AI.
  if(path==='/api/product/history/remove'&&request.method==='POST'){
    const rows=await env.DB.prepare('SELECT id,state FROM interview_sessions WHERE visitor=? AND expires>?').bind(visitor,Date.now()).all();
    for(const row of rows.results){const s=JSON.parse(row.state);if((s.history||[]).some(h=>body.all||h.recordId===body.id)){s.history=[];s.historyInvalid=true;await env.DB.prepare('UPDATE interview_sessions SET state=?,lock_id=NULL,lock_until=0 WHERE id=? AND visitor=?').bind(JSON.stringify(s),row.id,visitor).run()}}
    return jsonResponse({deleted:true},200,headers);
  }
  if(path.includes('/library'))throw new AppError(404,'历史记录在当前浏览器管理。');
  const match=path.match(/^\/api\/product\/sessions\/([a-f0-9-]+)(?:\/([a-z]+))?$/);
  if(path!=='/api/product/prepare'&&!match)throw new AppError(404,'操作不存在。');
  let row=null,initialState=null,lease=null;
  if(match){row=await env.DB.prepare('SELECT * FROM interview_sessions WHERE id=? AND visitor=? AND expires>?').bind(match[1],visitor,Date.now()).first();if(!row)throw new AppError(404,'练习已过期或不属于当前访客，请重新开始。');initialState=JSON.parse(row.state);
    if(request.method==='GET')return jsonResponse(initialState,200,headers);
    if(request.method==='DELETE'){await env.DB.prepare('DELETE FROM interview_sessions WHERE id=? AND visitor=?').bind(row.id,visitor).run();return jsonResponse({deleted:true},200,headers)}
    if(match[2]==='cancel'){await env.DB.prepare('UPDATE interview_sessions SET lock_id=NULL,lock_until=0 WHERE id=? AND visitor=?').bind(row.id,visitor).run();return jsonResponse({cancelled:true},200,headers)}
    if(['save','unsave'].includes(match[2]))throw new AppError(400,'保存操作在当前浏览器完成。');
    lease=crypto.randomUUID();const lock=await env.DB.prepare('UPDATE interview_sessions SET lock_id=?,lock_until=? WHERE id=? AND visitor=? AND lock_until<?').bind(lease,Date.now()+120000,row.id,visitor,Date.now()).run();
    if(!lock.meta.changes)throw new AppError(409,'正在生成，请等待或取消后重试。');
  }
  let aborted=false;
  const abortController=new AbortController();const onAbort=()=>{aborted=true;abortController.abort()};request.signal.addEventListener('abort',onAbort,{once:true});
  try{
    const history=Array.isArray(body.historyRecords)?body.historyRecords.slice(0,6).map(h=>({id:text(h.id,'历史编号',100),role:text(h.role,'历史岗位',120),mode:h.mode,recap:{weaknesses:Array.isArray(h.weaknesses)?h.weaknesses.slice(0,12):[],nextTasks:Array.isArray(h.nextTasks)?h.nextTasks.slice(0,6):[]}})):[];
    const store={list:()=>history};let responseValue=null,responseStatus=200;
    const config={baseUrl:'https://api.deepseek.com',model:'deepseek-flash',apiKey:env.DEEPSEEK_API_KEY,jsonMode:true};
    const callAI=async(c,messages,signal)=>{
      if(!c.apiKey)throw new AppError(503,'在线AI服务尚未配置，请联系维护者。');
      const recent=await env.DB.prepare('INSERT INTO interview_usage(bucket,used) VALUES(?,1) ON CONFLICT(bucket) DO UPDATE SET used=used+1 WHERE used<10 RETURNING used').bind('minute:'+visitor+':'+Math.floor(Date.now()/60000)).first();
      if(!recent)throw new AppError(429,'操作较频繁，请一分钟后再试。');
      await quota(env.DB,limit);
      return complete(c,messages,AbortSignal.any([signal,abortController.signal]));
    };
    const product=createProduct({getConfig:()=>({config,tested:!!config.apiKey}),complete:callAI,store,initialState});
    const req={method:request.method,headers:{'content-type':'application/json'},bodyData:body};
    const res={destroyed:false,writableEnded:false,on(){},off(){},writeHead(status){responseStatus=status},end(data){responseValue=JSON.parse(data);this.writableEnded=true}};
    await product(req,res,path,url);if(aborted)throw new AppError(499,'已取消生成，未采用结果。');
    const state=product.states()[0];if(state){const serialized=JSON.stringify(state);if(encoder.encode(serialized).length>950000)throw new AppError(409,'本轮记录较长，请结束复盘后开始新练习。');
      if(row){const saved=await env.DB.prepare('UPDATE interview_sessions SET state=?,expires=?,lock_id=NULL,lock_until=0 WHERE id=? AND visitor=? AND lock_id=?').bind(serialized,Date.now()+7200000,row.id,visitor,lease).run();if(!saved.meta.changes)throw new AppError(499,'本次生成已取消，回答仍保留，可重新提交。')}
      else await env.DB.prepare('INSERT INTO interview_sessions(id,visitor,state,expires) VALUES(?,?,?,?)').bind(state.id,visitor,serialized,Date.now()+7200000).run();
    }
    // Bounded maintenance of expired temporary material and quota metadata.
    ctx.waitUntil(env.DB.prepare('DELETE FROM interview_sessions WHERE expires<?').bind(Date.now()).run().catch(()=>{}));
    ctx.waitUntil(env.DB.prepare('DELETE FROM interview_usage WHERE bucket LIKE ? AND bucket NOT LIKE ?').bind('minute:%','minute:%:'+Math.floor(Date.now()/60000)).run().catch(()=>{}));
    return jsonResponse(responseValue,responseStatus,headers);
  }finally{request.signal.removeEventListener('abort',onAbort);if(row&&lease)await env.DB.prepare('UPDATE interview_sessions SET lock_id=NULL,lock_until=0 WHERE id=? AND visitor=? AND lock_id=?').bind(row.id,visitor,lease).run()}
}
export default {async fetch(request,env,ctx){const url=new URL(request.url);try{
  if(['/', '/index.html'].includes(url.pathname)&&['GET','HEAD'].includes(request.method))return new Response(null,{status:302,headers:{Location:'https://joe-8899.github.io/int6141-interview-coach/practice/','Cache-Control':'no-store'}});
  if(url.pathname.startsWith('/api/'))return await handleApi(request,env,ctx,url);
  const asset=ASSETS[url.pathname==='/'?'/index.html':url.pathname];if(!asset)return new Response('Not found',{status:404});
  if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
  const headers={'Content-Type':asset.type,'Cache-Control':asset.type.startsWith('text/html')?'no-store':'public, max-age=3600','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://evidence-interview-coach-online.bloomycat1.chatgpt.site; worker-src 'self' blob:; img-src 'self' data:; frame-ancestors 'self' https://joe-8899.github.io; base-uri 'self'; form-action 'self'"};
  return new Response(request.method==='HEAD'?null:asset.text,{headers});
}catch(e){const origin=request.headers.get('origin');const safe=ALLOWED_ORIGINS.has(origin)?cors(origin):{};return jsonResponse({error:e instanceof AppError?e.message:'在线服务暂时不可用，请稍后重试。'},e instanceof AppError?e.status:500,safe)}}};
