// Developer-only live API smoke check. Uses fictional material; never reads or writes a key.
import assert from 'node:assert/strict';import {writeFile} from 'node:fs/promises';
const base='http://127.0.0.1:8789';
async function req(path,data){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const v=await r.json();if(!r.ok)throw Error(v.error);return v}
let s;try{
 s=await req('/api/product/prepare',{role:'活动运营助理（虚构验证）',job:'协助核对活动报名信息，记录待确认项并与团队沟通。',experience:'虚构课程活动经历：我对照小组名单标出重复报名信息，将不确定的记录交给组长确认；我没有决定最终删除哪些记录，也不记得处理数量。',mode:'简历深挖',feedbackTiming:'each',confirmed:true});console.log('真实材料分析与规划通过');
 s=await req(`/api/product/sessions/${s.id}/start`,{confirmed:true,plan:s.plan});console.log('真实首问通过');
 s=await req(`/api/product/sessions/${s.id}/answer`,{answer:'这是虚构验证。我主要核对报名名单，把相同姓名标记出来，不能确认的交给组长。',followup:true});assert.ok(s.questions.at(-1).references.includes('A1'));console.log('真实追问引用当前回答通过');
 s=await req(`/api/product/sessions/${s.id}/answer`,{answer:'我只标记姓名相同的项，没有直接删除。无法确认是不是同一人时，我把两条记录一起发给组长。我不记得最终处理结果。'});assert.equal(s.reports.length,1);assert.equal(s.reports[0].scores.length,9);console.log('真实九维反馈通过，结构环节：'+s.reports[0].structure.length+'；事实受限示范片段：'+s.reports[0].exampleParts.length);
 s=await req(`/api/product/sessions/${s.id}/next`,{kind:'transfer'});console.log('真实未见新题通过');
 s=await req(`/api/product/sessions/${s.id}/answer`,{answer:'面对新的信息交接任务，我会先说明已核对和未确认的部分，请负责人确认权限；这是假设处理方案，不是我做过的额外经历。'});
 s=await req(`/api/product/sessions/${s.id}/finish`,{});console.log('真实新题评价与复盘通过');
 await writeFile('验证记录/真实API虚构材料检查.json',JSON.stringify({kind:'真实DeepSeek接口功能验证，不是参与者研究',model:'deepseek-flash',checkedAt:new Date().toISOString(),session:s},null,2));
}catch(e){console.error('真实接口检查未完成：'+e.message);process.exitCode=1}
