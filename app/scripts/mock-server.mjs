// Explicit test-only provider. Never imported by the production server.
import {createApp} from '../server.mjs';
import {SCORE_DIMENSIONS} from '../modes.mjs';
import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
const mock=async(url,request)=>{
 const payload=JSON.parse(request.body);let t;try{t=JSON.parse(payload.messages.at(-1).content)}catch{t={}}
 let raw={ok:true};if(t.operation){const e=t.sources.find(x=>x.id==='E1'),a=t.sources.filter(x=>/^A/.test(x.id)).at(-1)||e,evidence=[{sourceId:a.id,quote:a.quote}];
 if(t.operation==='analyze')raw={items:[{type:'个人贡献',summary:'核对并保留本人责任边界',evidence:[{sourceId:e.id,quote:e.quote}]}],matches:[],gaps:['请澄清核对步骤'],stages:t.strategy.stages.map(title=>({title,focus:t.strategy.focus,references:['E1']}))};
 if(t.operation==='question')raw={question:`${t.strategy.name}第${t.questions.length+1}问：请说明你怎样核对并交接信息？`,goal:t.strategy.goal,references:[e.id,...(t.followup?[a.id]:[])]};
 if(t.operation==='evaluate')raw={scores:SCORE_DIMENSIONS.map(dimension=>({dimension,value:55,reason:'模拟接口：需要补充步骤',evidence})),strengths:[{text:'说明本人边界',evidence}],feedback:[{category:'表达不清',observation:'核对步骤仍需展开',nextAction:'请补充怎样对照和标记。',evidence}],structure:[{label:'本人行动',task:'说明核对步骤与限制',sourceIds:[a.id]}],exampleParts:[{sourceId:e.id,quote:e.quote},{missing:true}],nextTask:'练习信息交接'};
 }return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(raw)},finish_reason:'stop'}]}))
};
createApp({fetchFn:mock,dataDir:mkdtempSync(join(tmpdir(),'interview-ui-test-'))}).listen(8791,'127.0.0.1',()=>console.log('TEST ONLY http://127.0.0.1:8791'));
