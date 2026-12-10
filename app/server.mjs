import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createProduct, LocalStore } from './product.mjs';
import { AppError, DEFAULTS, text, validateConfig, splitSources, messagesFor, complete,
  validateQuestion, validateFeedback, RUBRIC } from './core.mjs';

const publicDir = new URL('./public/', import.meta.url);
const mime = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'] };
const send = (res, status, data) => { if (!res.destroyed) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); } };
async function json(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new AppError(415, '请求需要使用JSON格式。');
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 150000) throw new AppError(413, '输入过长，请缩减材料。'); }
  try { const value = JSON.parse(raw); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; }
  catch { throw new AppError(400, '请求内容不是有效JSON对象。'); }
}
const visible = s => { const { controller, busy, touched, ...safe } = s; return structuredClone(safe); };

export function createApp(options = {}) {
  let config = { ...DEFAULTS, apiKey: process.env.DEEPSEEK_API_KEY || '', ...options.config };
  let tested = false, configBusy = false;
  const product=createProduct({getConfig:()=>({config,tested}),complete,store:new LocalStore(options.dataDir || fileURLToPath(new URL('./.data/',import.meta.url))),fetchFn:options.fetchFn});
  const sessions = new Map();
  const ai = (s, task, signal) => complete({ ...config }, messagesFor(s, task), signal, options.fetchFn);
  function session(id) {
    const s = sessions.get(id);
    if (!s) throw new AppError(404, '练习已清除或过期，请重新开始。');
    s.touched = Date.now(); return s;
  }
  async function transact(s, res, work) {
    if (s.busy) throw new AppError(409, '正在生成，请稍候或取消。');
    if (s.stopped) throw new AppError(409, '这次练习已结束，可导出或删除记录。');
    s.busy = true; const controller = new AbortController(); s.controller = controller;
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', cancel);
    try {
      const copy = visible(s); const result = await work(copy, controller.signal);
      if (controller.signal.aborted || !sessions.has(s.id) || s.stopped) throw new AppError(499, '本次生成已取消。');
      Object.assign(s, result); return visible(s);
    } finally { s.busy = false; s.controller = null; res.off('close', cancel); }
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const port = server.address()?.port;
      if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(req.headers.host)) throw new AppError(403, '仅允许从本机访问。');
      const origin = req.headers.origin;
      if (origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(origin)) throw new AppError(403, '拒绝跨站请求。');
      const url = new URL(req.url, `http://127.0.0.1:${port}`), path = url.pathname;
      if(await product(req,res,path,url))return;
      for (const [id, s] of sessions) if (Date.now() - s.touched > 2 * 3600000 && !s.busy) sessions.delete(id);
      if (req.method === 'GET' && mime[path]) {
        const [file, type] = mime[path]; res.writeHead(200, { 'Content-Type': type }); return res.end(await readFile(new URL(file, publicDir)));
      }
      if (path === '/api/config' && req.method === 'GET') return send(res, 200, {
        baseUrl: config.baseUrl, model: config.model, jsonMode: config.jsonMode, configured: !!config.apiKey, tested, rubric: RUBRIC,
      });
      if (path === '/api/config' && req.method === 'PUT') {
        if (configBusy || product.busy() || [...sessions.values()].some(s => !s.stopped)) throw new AppError(409, '请先等待当前请求结束再更换AI设置。');
        config = validateConfig(await json(req), config); tested = false;
        return send(res, 200, { configured: true, model: config.model });
      }
      if (path === '/api/config' && req.method === 'DELETE') {
        for (const s of sessions.values()) s.controller?.abort(); sessions.clear();
        product.clear();
        config = { ...DEFAULTS, apiKey: '' }; tested = false; return send(res, 200, { cleared: true });
      }
      if (path === '/api/config/test' && req.method === 'POST') {
        await json(req);
        if (configBusy || [...sessions.values()].some(s => s.busy)) throw new AppError(409, '已有请求正在进行，请稍后再测试。');
        configBusy = true; const controller = new AbortController();
        const cancel = () => { if (!res.writableEnded) controller.abort(); }; res.on('close', cancel);
        try {
          const result = await complete(config, [{ role: 'system', content: '只输出JSON对象。' }, { role: 'user', content: '连接测试，只返回JSON {"ok":true}。' }], controller.signal, options.fetchFn);
          if (result.ok !== true) throw new AppError(502, '服务可访问，但未返回约定格式，请检查模型的JSON能力。');
          tested = true; return send(res, 200, { ok: true, model: config.model });
        } finally { configBusy = false; res.off('close', cancel); }
      }
      if (path === '/api/sessions' && req.method === 'POST') {
        if (!tested) throw new AppError(409, '请先测试AI连接。');
        const body = await json(req);
        if (body.confirmed !== true) throw new AppError(400, '请先确认匿名材料及发送给AI服务的范围。');
        if (sessions.size >= 50) throw new AppError(429, '本机练习过多，请先删除部分记录。');
        const s = { id: randomUUID(), role: text(body.role, '目标岗位', 120), goal: text(body.goal || '讲清本人行动与经历依据', '练习目标', 300), interviewType: text(body.interviewType || '综合面试', '面试模式', 30),
          jobs: splitSources(text(body.job, '岗位要求', 12000, false), 'J'),
          experiences: splitSources(text(body.experience, '匿名经历', 16000), 'E'), supplements: [], version: 1,
          events: [], reports: [], question: null, mode: 'practice', stage: 'answer', questionCount: 0, followups: 0,
          stopped: false, createdAt: new Date().toISOString(), touched: Date.now(), busy: false, controller: null };
        sessions.set(s.id, s);
        try {
          const result = await transact(s, res, async (copy, signal) => {
            const question = validateQuestion(await ai(copy, '生成首轮主问题：结合岗位任务及已有经历，只有一个问题。使用问题JSON格式。', signal), copy);
            copy.question = question; copy.questionCount = 1;
            copy.events.push({ id: 'Q1', role: 'assistant', text: question.question, goal: question.goal, references: question.references, mode: copy.mode }); return copy;
          }); return send(res, 201, result);
        } catch (err) { sessions.delete(s.id); throw err; }
      }
      const match = path.match(/^\/api\/sessions\/([a-f0-9-]+)(?:\/([a-z]+))?$/);
      if (match) {
        const s = session(match[1]), action = match[2];
        if (!action && req.method === 'DELETE') { s.controller?.abort(); sessions.delete(s.id); return send(res, 200, { deleted: true }); }
        if (!action && req.method === 'GET') return send(res, 200, visible(s));
        if (req.method !== 'POST') throw new AppError(405, '不支持此操作。');
        const body = await json(req);
        if (action === 'stop') { s.controller?.abort(); s.stopped = true; s.stage = 'stopped'; return send(res, 200, visible(s)); }
        if (action === 'cancel') { s.controller?.abort(); return send(res, 200, { cancelled: true }); }
        if (action === 'decision') {
          if (s.busy || s.stopped) throw new AppError(409, '请等待生成完成，或开始新练习。');
          const report = s.reports.find(r => r.id === body.reportId), index = body.index;
          if (!report || !Number.isInteger(index) || !report.feedback[index] || !['采纳', '拒绝', '待澄清'].includes(body.decision)) throw new AppError(400, '反馈选择无效。');
          report.feedback[index].decision = body.decision;
          report.feedback[index].userNote = text(body.note || '', '反馈说明', 1200, false);
          return send(res, 200, visible(s));
        }
        if (action === 'supplement') {
          if (s.busy || s.stopped || s.stage !== 'feedback') throw new AppError(409, '请在反馈完成后补充材料。');
          if (s.supplements.length >= 20) throw new AppError(400, '补充材料已达上限，请导出并开始新练习。');
          const quote = text(body.text, '补充或纠正', 2000);
          s.version += 1; s.supplements.push({ id: `S${s.supplements.length + 1}`, quote, version: s.version, type: '用户自述补充，旧材料保留' });
          return send(res, 200, visible(s));
        }
        if (action === 'answer') {
          if (s.stage !== 'answer') throw new AppError(409, '请先选择重答或新题。');
          if (s.events.filter(e => e.role === 'user').length >= 24) throw new AppError(400, '本次已完成较多练习，请导出并重新开始。');
          const answer = text(body.answer, '回答', 5000);
          const result = await transact(s, res, async (copy, signal) => {
            const id = `A${copy.events.filter(e => e.role === 'user').length + 1}`;
            copy.events.push({ id, role: 'user', text: answer, mode: copy.mode, materialVersion: copy.version });
            const mustFeedback = body.forceFeedback === true || copy.mode !== 'practice' || copy.followups >= 2;
            const raw = await ai(copy, mustFeedback ? '现在必须给出分类反馈及五维评价，不再追问。使用反馈JSON格式；等级有依据才评价。' :
              '阅读当前回答，选择一次针对性追问或给出分类反馈。不要重复已回答的问题。使用反馈JSON格式。', signal);
            if (raw.action === 'followup' && !mustFeedback) {
              const q = validateQuestion(raw, copy); copy.followups += 1; copy.questionCount += 1;
              copy.events.push({ id: `Q${copy.questionCount}`, role: 'assistant', text: q.question, goal: q.goal, references: q.references, mode: copy.mode });
            } else {
              const report = validateFeedback(raw, copy);
              copy.reports.push({ id: `F${copy.reports.length + 1}`, ...report, mode: copy.mode, materialVersion: copy.version, answerId: id });
              copy.stage = 'feedback';
            }
            return copy;
          }); return send(res, 200, result);
        }
        if (action === 'next') {
          if (s.stage !== 'feedback' && body.kind !== 'skip') throw new AppError(409, '请先回答当前问题，或使用跳过。');
          const kind = body.kind;
          if (!['reanswer', 'transfer', 'practice', 'skip'].includes(kind)) throw new AppError(400, '练习类型无效。');
          const result = await transact(s, res, async (copy, signal) => {
            copy.mode = kind === 'transfer' ? 'transfer' : kind === 'reanswer' ? 'reanswer' : 'practice';
            copy.followups = 0; copy.stage = 'answer';
            let q = copy.question;
            if (kind !== 'reanswer') {
              q = validateQuestion(await ai(copy, kind === 'transfer' ?
                '生成一个未出现过的同类新问题，以检查独立应答。只返回问题JSON。不要给提示、示范答案或解题思路；goal仅标为独立练习。' :
                '生成不同于已有题目的下一个主问题；结合岗位和经历。只返回问题JSON。', signal), copy);
              if (copy.events.some(e => e.role === 'assistant' && e.text === q.question)) throw new AppError(502, '新题与已有问题重复，已拦截，请重试。');
              copy.question = q;
            }
            copy.questionCount += 1;
            copy.events.push({ id: `Q${copy.questionCount}`, role: 'assistant', text: q.question, goal: q.goal, references: q.references, mode: copy.mode });
            return copy;
          }); return send(res, 200, result);
        }
      }
      throw new AppError(404, '页面或操作不存在。');
    } catch (err) { send(res, err.status || 500, { error: err instanceof AppError ? err.message : '服务暂时发生错误，请稍后重试。' }); }
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8789), server = createApp();
  server.listen(port, '127.0.0.1', () => console.log(`循证面试已启动：http://127.0.0.1:${port}\n密钥及练习仅驻留内存。按 Ctrl+C 停止服务。`));
  server.on('error', err => { console.error(err.code === 'EADDRINUSE' ? '8789端口已被使用，请先打开已有页面，或修改PORT后启动。' : '服务启动失败，请检查Node版本及本机权限。'); process.exitCode = 1; });
}
