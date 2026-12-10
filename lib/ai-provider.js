'use strict';

const CASE_FIELDS = ['title','case_number','court','last_instance_date','category','court_facts','court_opinion','judgment_result'];

function parseModelJson(content) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型没有返回文本内容；请检查 DeepSeek 请求状态与模型配置。');
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch { throw new Error('模型响应不是有效 JSON'); }
}

function parseCompletionContent(content, finishReason) {
  if (finishReason === 'length') throw new Error('DeepSeek 回复达到长度上限并被截断，请减少本批案例内容后重试。');
  try { return parseModelJson(content); }
  catch (error) {
    const preview=typeof content==='string'?content.trim().replace(/\s+/g,' ').slice(0,180):'';
    if(!preview)throw error;
    throw new Error(`DeepSeek 返回内容无法解析为 JSON（${preview}）。请稍后重试；不要连续点击，以免重复调用。`);
  }
}

function validateIncident(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('案件解析结果格式错误');
  const text = (field, max=2000) => typeof value[field] === 'string' ? value[field].trim().slice(0,max) : '';
  const list = field => Array.isArray(value[field]) ? value[field].filter(x=>typeof x==='string').map(x=>x.trim()).filter(Boolean).slice(0,12) : [];
  return {
    parties: list('parties'),
    legalRelationship: text('legalRelationship'),
    facts: list('facts'),
    issues: list('issues'),
    possibleCauses: list('possibleCauses'),
    keywords: list('keywords'),
  };
}

function validateRanking(value, candidates) {
  if (!value || !Array.isArray(value.ranked)) throw new Error('模型没有返回案例排序');
  const byId = new Map(candidates.map(candidate => [String(candidate.id), candidate]));
  const used = new Set();
  const ranked = [];
  for (const item of value.ranked) {
    if (!item || typeof item.id !== 'string' || used.has(item.id) || !byId.has(item.id)) continue;
    used.add(item.id);
    const candidate = byId.get(item.id);
    const quotes = Array.isArray(item.evidence) ? item.evidence.slice(0,2).filter(e => e && CASE_FIELDS.includes(e.field) && typeof e.quote === 'string' && e.quote.length>=4 && String(candidate[e.field]||'').includes(e.quote)).map(e => ({field:e.field,quote:e.quote.slice(0,160)})) : [];
    ranked.push({ ...candidate, matchEvidence: quotes });
  }
  for (const candidate of candidates) if (!used.has(String(candidate.id))) ranked.push({ ...candidate, matchEvidence: [] });
  return ranked;
}

function rankCasesLocally(query,candidates) {
  const chunks=String(query||'').toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]{2,}/gu)||[];
  const terms=chunks.flatMap(chunk=>/^[\p{Script=Han}]+$/u.test(chunk)?Array.from({length:Math.max(1,chunk.length-1)},(_,i)=>chunk.length===1?chunk:chunk.slice(i,i+2)):[chunk]);
  const unique=[...new Set(terms)];
  return candidates.map((candidate,index)=>{
    const text=CASE_FIELDS.map(field=>String(candidate[field]||'').toLowerCase()).join(' ');
    const score=unique.reduce((sum,term)=>sum+(text.includes(term)?Math.min(3,(text.split(term).length-1)):0),0);
    return {candidate,index,score};
  }).sort((a,b)=>b.score-a.score||a.index-b.index).map(row=>({...row.candidate,matchEvidence:[]}));
}

function createDeepSeekClient({ apiKey, model='deepseek-flash', fetchImpl=globalThis.fetch, baseUrl='https://api.deepseek.com' }) {
  async function complete(system, user, maxTokens=3000) {
    if (!apiKey) throw new Error('尚未配置 DeepSeek API Key，请在 CloudBase 服务端环境变量中设置 DEEPSEEK_API_KEY。');
    const response = await fetchImpl(`${baseUrl.replace(/\/$/,'')}/chat/completions`, {
      method:'POST',
      headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},
      body:JSON.stringify({model,messages:[{role:'system',content:system},{role:'user',content:user}],response_format:{type:'json_object'},temperature:0.1,max_tokens:maxTokens}),
      signal:AbortSignal.timeout(45000),
    });
    const body=await response.json().catch(async()=>({raw:(await response.text().catch(()=>'' )).slice(0,180)}));
    if(!response.ok)throw new Error(`DeepSeek 返回 HTTP ${response.status}: ${String(body.error?.message||'请求失败').slice(0,240)}`);
    const choice=body.choices?.[0];
    return parseCompletionContent(choice?.message?.content,choice?.finish_reason);
  }
  return {
    async parseIncident(description) {
      if(typeof description!=='string'||description.trim().length<20)throw new Error('请提供至少 20 个字的案件事实');
      if(description.length>12000)throw new Error('案件事实最多 12000 字');
      const result=await complete('你是案件要素整理助手。只从输入中提取信息，不猜测，不输出法律结论。严格返回 JSON 对象，字段为 parties(字符串数组)、legalRelationship(字符串)、facts(字符串数组)、issues(字符串数组)、possibleCauses(字符串数组)、keywords(字符串数组)。无法确定的数组返回空数组，无法确定的字符串返回空字符串。',description.trim());
      return validateIncident(result);
    },
    async rankCases(query,candidates) {
      if(typeof query!=='string'||query.trim().length<2)throw new Error('检索内容不足');
      if(!Array.isArray(candidates)||candidates.length<1||candidates.length>50)throw new Error('每次最多对 50 个已检索案例排序');
      const normalized=candidates.map((candidate,index)=>{
        if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw new Error(`第 ${index+1} 个候选案例格式无效`);
        const id=String(candidate.id||candidate.gid||candidate.case_number||candidate.caseNumber||'');
        if(!id||id.length>512)throw new Error(`第 ${index+1} 个候选案例缺少有效 ID`);
        const copy={id};
        const limits={title:110,case_number:60,court:70,last_instance_date:24,category:60,court_facts:180,court_opinion:120,judgment_result:60};
        for(const field of CASE_FIELDS)copy[field]=String(candidate[field]||'').slice(0,limits[field]);
        return copy;
      });
      if(new Set(normalized.map(x=>x.id)).size!==normalized.length)throw new Error('候选案例 ID 重复，无法可靠排序');
      const result=await complete('你是类案相关度筛选助手。根据用户争议焦点与候选案例的标题、案由、事实摘要，挑出最相关的至多 10 个案例。不得编造法律结论。按相关性从高到低返回 JSON，只能返回案例 ID：{"ranked":[{"id":"原样 ID"}]}。不要输出引文、解释或其他字段。',JSON.stringify({query:query.trim().slice(0,500),candidates:normalized}),512);
      return validateRanking(result,normalized);
    },
  };
}

function createRateLimiter({limit=12,windowMs=60*60*1000,now=Date.now}={}) {
  const calls=new Map();
  return key=>{
    const current=now(),recent=(calls.get(key)||[]).filter(time=>current-time<windowMs);
    if(recent.length>=limit){calls.set(key,recent);return false;}
    recent.push(current);calls.set(key,recent);
    if(calls.size>5000)for(const [entry,times] of calls)if(!times.some(time=>current-time<windowMs))calls.delete(entry);
    return true;
  };
}

module.exports={createDeepSeekClient,createRateLimiter,parseModelJson,parseCompletionContent,validateIncident,validateRanking,rankCasesLocally};
