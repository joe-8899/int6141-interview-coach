const SCORE_DIMENSIONS=['相关性','完整度','逻辑结构','具体程度','个人贡献','岗位匹配','说服力','表达质量','追问风险'];
function knowledge(records,filters={}){
  const filtered=records.filter(r=>(!filters.role||r.role.includes(filters.role))&&(!filters.mode||r.mode===filters.mode)&&
    (!filters.from||r.savedAt.slice(0,10)>=filters.from)&&(!filters.to||r.savedAt.slice(0,10)<=filters.to)&&
    (!filters.type||r.questions.some(q=>r.plan[q.stage]?.title.includes(filters.type)))&&
    (!filters.q||JSON.stringify([r.questions,r.recap]).toLowerCase().includes(filters.q.toLowerCase())));
  const weak=[];for(const r of filtered)for(const f of r.reports)for(const x of f.scores){if(x.value!==null&&(x.dimension==='追问风险'?x.value>=60:x.value<60))weak.push({recordId:r.id,role:r.role,mode:r.mode,reportId:f.id,questionId:f.questionId,dimension:x.dimension,value:x.value,reason:x.reason})}
  const groups=SCORE_DIMENSIONS.map(dimension=>({dimension,items:weak.filter(x=>x.dimension===dimension)})).filter(x=>x.items.length);
  return {records:filtered,weakDimensions:groups,notice:'按现有记录即时归纳；删除后重新计算，不是就业能力排名。'};
}

