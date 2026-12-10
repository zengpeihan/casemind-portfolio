const http = require('node:http');
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { URL } = require('node:url');
const { createJsonCaseStore } = require('./lib/case-store');
const { searchCases } = require('./lib/case-search');
const { createDeepSeekClient, createRateLimiter, rankCasesLocally } = require('./lib/ai-provider');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data', 'cases.json');
const PORT = Number(process.env.PORT || 4173);
fs.mkdirSync(path.dirname(DATA), { recursive: true });
if (!fs.existsSync(DATA)) fs.writeFileSync(DATA, '[]\n', 'utf8');
const caseStore = createJsonCaseStore(DATA);
const readCases = () => caseStore.list();
const writeCases = rows => caseStore.replace(rows);
const send = (res, code, body, type='application/json; charset=utf-8') => { res.writeHead(code, {'Content-Type':type,'X-Content-Type-Options':'nosniff'}); res.end(type.startsWith('application/json') ? JSON.stringify(body) : body); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PKULAW_MCP_URL='https://apim-gateway.pkulaw.com/mcp-case';
const pkulawPageSessions=new Map();
const allowModelRequest=createRateLimiter({limit:8,windowMs:60*60*1000});
const deepseek=()=>createDeepSeekClient({apiKey:process.env.DEEPSEEK_API_KEY,model:process.env.DEEPSEEK_MODEL||'deepseek-flash'});
async function pkulawRpc(body, token, sessionId, protocolVersion) {
 const headers={'Authorization':`Bearer ${token}`,'Content-Type':'application/json','Accept':'application/json, text/event-stream'};
 if(sessionId)headers['Mcp-Session-Id']=sessionId;
 if(protocolVersion)headers['MCP-Protocol-Version']=protocolVersion;
 const r=await fetch(PKULAW_MCP_URL,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 const sid=r.headers.get('mcp-session-id')||sessionId;
 const raw=await r.text(); if(!r.ok){const detail=raw.trim().split(token).join('[redacted]').replace(/\s+/g,' ').slice(0,300);throw new Error(`北大法宝返回 HTTP ${r.status}${detail?`: ${detail}`:''}`);}
 if(!raw.trim())return {result:null,sessionId:sid};
 if(r.headers.get('content-type')?.includes('text/event-stream')){
  const data=raw.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trim()).filter(Boolean).at(-1);
  return {result:data?JSON.parse(data):null,sessionId:sid};
 }
 return {result:JSON.parse(raw),sessionId:sid};
}
function parseCsv(text) {
  const rows=[]; let row=[], cell='', quoted=false;
  for(let i=0;i<text.length;i++){const ch=text[i];if(quoted){if(ch==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;}else if(ch==='"')quoted=true;else if(ch===','){row.push(cell);cell='';}else if(ch==='\n'){row.push(cell.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);row=[];cell='';}else cell+=ch;}
  row.push(cell.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);if(rows.length<2)throw new Error('CSV 没有数据行');
  const headers=rows.shift().map(x=>x.trim().replace(/^\ufeff/,''));return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]||''])));
}
function zipJsonEntries(buffer){
 const out=[];let eocd=-1;for(let i=buffer.length-22;i>=Math.max(0,buffer.length-65558);i--)if(buffer.readUInt32LE(i)===0x06054b50){eocd=i;break;}if(eocd<0)throw new Error('数据包不是有效 ZIP');
 const count=buffer.readUInt16LE(eocd+10),start=buffer.readUInt32LE(eocd+16);let p=start;
 for(let i=0;i<count;i++){if(buffer.readUInt32LE(p)!==0x02014b50)break;const method=buffer.readUInt16LE(p+10),size=buffer.readUInt32LE(p+20),nl=buffer.readUInt16LE(p+28),el=buffer.readUInt16LE(p+30),cl=buffer.readUInt16LE(p+32),off=buffer.readUInt32LE(p+42),name=buffer.toString('utf8',p+46,p+46+nl);p+=46+nl+el+cl;if(!/\.(json|jsonl|txt)$/i.test(name))continue;if(buffer.readUInt32LE(off)!==0x04034b50)continue;const lnl=buffer.readUInt16LE(off+26),lel=buffer.readUInt16LE(off+28),data=buffer.subarray(off+30+lnl+lel,off+30+lnl+lel+size);let raw;if(method===0)raw=data;else if(method===8)raw=zlib.inflateRawSync(data);else continue;const txt=raw.toString('utf8');try{const val=JSON.parse(txt);if(Array.isArray(val))out.push(...val);else out.push(val);}catch{for(const line of txt.split(/\r?\n/)){try{if(line.trim())out.push(JSON.parse(line));}catch{}}}}
 return out;
}
function htmlReport(rows, query) {
 return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CaseMind 检索报告</title><style>body{font:16px/1.7 system-ui;max-width:900px;margin:40px auto;color:#202b27}h1,h2{color:#174b3b}.item{border-top:1px solid #ccd5cf;padding:16px 0}.muted{color:#63716a}</style><h1>CaseMind 案例检索报告</h1><p>检索内容：${esc(query)}</p><p class="muted">报告根据本地案例库生成，AI分析不构成法律意见；请核对原文与来源。</p><p>命中案例：${rows.length}</p>${rows.map(c=>`<section class="item"><h2>${esc(c.caseName)} <small>${esc(c.caseNumber)}</small></h2><p>${esc(c.court)} · ${esc(c.date)} · ${esc(c.cause)} · 相关度 ${c.score}%</p><p><b>事实</b>：${esc(c.facts)}</p><p><b>争议焦点</b>：${esc(c.focus)}</p><p><b>裁判理由</b>：${esc(c.reasoning)}</p><p><b>裁判结果</b>：${esc(c.result)}</p><p><b>法律依据</b>：${esc(c.law)}</p><p><b>来源</b>：${esc(c.source)}</p></section>`).join('')}</html>`;
}
const server = http.createServer((req,res)=>{
 const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
 const allowedOrigins=(process.env.CASEMIND_ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);
 const origin=req.headers.origin;
 if(origin&&allowedOrigins.includes(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');}
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
 if(req.method==='GET' && u.pathname==='/api/health') return send(res,200,{ok:true,storage:'json',modelConfigured:Boolean(process.env.DEEPSEEK_API_KEY)});
 if(req.method==='POST' && (u.pathname==='/api/ai/parse-incident'||u.pathname==='/api/ai/rank-cases')) {
  if(!process.env.DEEPSEEK_API_KEY)return send(res,503,{error:'AI 功能尚未配置。请由有权限的账号管理者在服务端设置 DEEPSEEK_API_KEY。'});
  const caller=req.socket.remoteAddress||'unknown';
  if(!allowModelRequest(caller))return send(res,429,{error:'模型调用次数已达当前限制，请稍后再试。'});
  let raw='';req.on('data',chunk=>{raw+=chunk;if(raw.length>450000)req.destroy()});
  req.on('end',async()=>{try{
   const body=JSON.parse(raw||'{}'),client=deepseek();
   if(u.pathname==='/api/ai/parse-incident')return send(res,200,{ok:true,provider:'DeepSeek',analysis:await client.parseIncident(body.description)});
   try{return send(res,200,{ok:true,provider:'DeepSeek',cases:await client.rankCases(body.query,body.candidates)});}
   catch(error){if(!String(error.message).includes('达到长度上限并被截断'))throw error;return send(res,200,{ok:true,provider:'本地关键词排序（DeepSeek 回复被截断）',fallback:true,cases:rankCasesLocally(body.query,body.candidates||[])});}
  }catch(error){send(res,502,{error:`AI 请求失败：${error.message}`});}});return;
 }
 if(req.method==='POST' && u.pathname==='/api/pkulaw/cases') {
  let raw='';req.on('data',d=>{raw+=d;if(raw.length>12000)req.destroy()});req.on('end',async()=>{try{
   const token=process.env.PKULAW_ACCESS_TOKEN;if(!token)return send(res,503,{error:'在线案例检索尚未配置。请在后端环境变量中设置 PKULAW_ACCESS_TOKEN。'});
   const body=JSON.parse(raw||'{}'),query=String(body.query||'').trim();if(query.length<2)return send(res,400,{error:'请输入至少 2 个字的案例关键词或案情。'});
   if(query.length>40)return send(res,400,{error:`北大法宝关键词检索最多支持 40 个字符，当前 ${query.length} 个。请提炼成案由或争议焦点关键词后重试。`});
   const year=Number(body.year);if(!Number.isInteger(year)||year<1900||year>2100)return send(res,400,{error:'请提供有效的审结年份。'});
   let pageSession=typeof body.pageSession==='string'?pkulawPageSessions.get(body.pageSession):null;
   if(pageSession&&(pageSession.expires<Date.now()||pageSession.query!==query)){pkulawPageSessions.delete(body.pageSession);pageSession=null;}
   if(body.pageSession&&!pageSession)return send(res,410,{error:'检索分页已过期，请重新搜索。'});
   if(!pageSession){const init=await pkulawRpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'CaseMind',version:'1.0.0'}}},token);
    if(init.result?.error)throw new Error(init.result.error.message||'MCP 初始化失败');
    const sid=init.sessionId,protocolVersion=init.result?.result?.protocolVersion||'2025-03-26';
    await pkulawRpc({jsonrpc:'2.0',method:'notifications/initialized',params:{}},token,sid,protocolVersion);
    const key=require('node:crypto').randomUUID();pageSession={query,sessionId:sid,protocolVersion,nextId:2,expires:Date.now()+15*60*1000};pkulawPageSessions.set(key,pageSession);body.pageSession=key;
   }
   const args={fulltext:query,page_size:50,start_last_instance_date:`${year}-01-01`,end_last_instance_date:`${year}-12-31`};
   const call=await pkulawRpc({jsonrpc:'2.0',id:pageSession.nextId++,method:'tools/call',params:{name:'search_cases_by_keyword',arguments:args}},token,pageSession.sessionId,pageSession.protocolVersion);
   if(call.result?.error)throw new Error(call.result.error.message||'案例检索失败');
   const result=call.result?.result??call.result;
   if(result?.isError)throw new Error((result.content||[]).map(x=>x.text||'').join('\n')||'法宝检索失败');
   pageSession.expires=Date.now()+15*60*1000;send(res,200,{ok:true,source:'北大法宝 MCP',result,pageSession:body.pageSession,year});
  }catch(e){send(res,502,{error:`在线检索失败：${e.message}`});}});return;
 }
 if(req.method==='POST' && u.pathname==='/api/import-guiding-cases') {
  (async()=>{try{
   const current=readCases(),known=new Set(current.map(c=>c.id));let imported=[];
   for(let start=1;start<=278;start+=12){const nums=Array.from({length:Math.min(12,279-start)},(_,i)=>start+i);const batch=await Promise.all(nums.map(async n=>{const url=`https://cdn.jsdelivr.net/gh/lttxzmj/chinese-law-dataset@master/guiding-cases/guiding-${n}.json`;try{const r=await fetch(url);if(!r.ok)return null;return {data:await r.json(),url};}catch{return null;}}));
    for(const item of batch){if(!item)continue;const d=item.data;const id=`spc-guiding-${d.number||d.id}`;if(known.has(id))continue;const arr=v=>Array.isArray(v)?v.join('\n'):String(v||'');imported.push({id,caseName:`指导案例${d.number}号：${d.title||''}`,caseNumber:`指导案例${d.number}号`,court:'最高人民法院指导性案例',date:d.publishedAt||'',cause:(d.keywords||[]).slice(1).join('、'),caseType:(d.keywords||[])[0]||'',facts:arr(d.facts),focus:arr(d.gist),reasoning:arr(d.reasoning),result:arr(d.result),law:arr(d.relatedLaws),source:d.sourceUrl||item.url,origin:'公开数据集导入，官方来源待核验'});known.add(id);}
   }
   writeCases([...current,...imported]);send(res,200,{imported:imported.length,total:readCases().length,source:'最高人民法院指导性案例结构化公开库'});
  }catch(e){send(res,502,{error:`公开案例源读取失败：${e.message}`});}})();return;
 }
 if(req.method==='POST' && u.pathname==='/api/import-gazette-cases') {
  (async()=>{try{
   const treeResp=await fetch('https://api.github.com/repos/lttxzmj/chinese-law-dataset/git/trees/master?recursive=1',{headers:{'User-Agent':'CaseMind-local-import'}});
   if(!treeResp.ok)throw new Error(`GitHub 文件索引返回 ${treeResp.status}`);
   const tree=await treeResp.json();const paths=(tree.tree||[]).map(x=>x.path).filter(p=>p.startsWith('gazette-cases/')&&p.endsWith('.json'));
   const current=readCases(),known=new Set(current.map(c=>c.id)),added=[];let cursor=0;
   async function worker(){while(cursor<paths.length){const p=paths[cursor++];const url=`https://cdn.jsdelivr.net/gh/lttxzmj/chinese-law-dataset@master/${p}`;try{const res=await fetch(url);if(!res.ok)continue;const d=await res.json();if(known.has(d.id))continue;const id=`spc-${d.id}`;if(known.has(id))continue;added.push({id,caseName:d.title||'',caseNumber:d.caseNumber||'',court:d.court||'',date:String(d.issueYear||''),cause:d.docType||d.category||'',caseType:'最高人民法院公报案例',facts:d.summary||String(d.body||'').slice(0,900),focus:d.summary||'',reasoning:String(d.body||''),result:'请查看官方原文判决结果',law:'请查阅原文中的法律依据',source:d.sourceUrl||url,origin:'公报案例公开数据集导入，官方来源待核验'});known.add(d.id);known.add(id);}catch{}}
   }
   await Promise.all(Array.from({length:8},worker));writeCases([...current,...added]);send(res,200,{imported:added.length,total:readCases().length,source:'最高人民法院公报案例结构化公开库'});
  }catch(e){send(res,502,{error:`公报案例源读取失败：${e.message}`});}})();return;
 }
 if(req.method==='POST' && u.pathname==='/api/import-lecard-10700') {
  (async()=>{try{
   const base='https://github.com/myx666/LeCaRD/raw/refs/heads/main/data/candidates/';
   const archives=await Promise.all(['candidates1.zip','candidates2.zip'].map(async name=>{const r=await fetch(base+name);if(!r.ok)throw new Error(`${name} 下载失败 (${r.status})`);return Buffer.from(await r.arrayBuffer());}));
   const docs=archives.flatMap(zipJsonEntries);const current=readCases(),known=new Set(current.map(c=>c.id)),added=[];
   for(const [i,d] of docs.entries()){const key=String(d.ajId||d.writId||`candidate-${i+1}`),id=`lecard-${key}`;if(known.has(id))continue;const full=String(d.qw||'');const caseNo=(full.match(/[（(]\d{4}[）)][^，。\n]{0,45}(?:号|字第\d+号)/)||[])[0]||'';const court=(full.match(/[^\s，。]{2,35}人民法院/)||[])[0]||'';const charges=Array.isArray(d.charge)?d.charge.join('、'):String(d.charge||'');added.push({id,caseName:d.ajName||d.writName||`LeCaRD 候选案例 ${key}`,caseNumber:caseNo,court,date:'',cause:charges,caseType:'刑事',facts:String(d.ajjbqk||d.fact||''),focus:'',reasoning:'',result:String(d.pjjg||d.result||''),law:Array.isArray(d.article)?d.article.map(n=>`刑法第${n}条`).join('、'):'',source:'https://github.com/myx666/LeCaRD',origin:'LeCaRD 公开检索基准数据；记录级原文链接未提供'});added[added.length-1].reasoning=String(d.qw||d.reason||'');known.add(id);}
   writeCases([...current,...added]);send(res,200,{imported:added.length,total:readCases().length,source:'LeCaRD Chinese legal case retrieval dataset'});
  }catch(e){send(res,502,{error:`LeCaRD 数据导入失败：${e.message}`});}})();return;
 }
 if(req.method==='POST' && u.pathname==='/api/import-cail2019') {
  (async()=>{try{const r=await fetch('https://cail.oss-cn-qingdao.aliyuncs.com/cail2019/CAIL2019-SCM.zip');if(!r.ok)throw new Error(`数据包下载失败 (${r.status})`);const docs=zipJsonEntries(Buffer.from(await r.arrayBuffer()));const current=readCases(),known=new Set(current.map(c=>c.id)),added=[];
   for(const [i,d] of docs.entries()){for(const key of ['A','B','C']){const raw=d[key];if(!raw)continue;const body=typeof raw==='string'?raw:JSON.stringify(raw);const id=`cail2019-${d.id||d.case_id||i}-${key}`;if(known.has(id))continue;const no=(body.match(/[（(]\d{4}[）)][^，。\n]{0,45}(?:号|字第\d+号)/)||[])[0]||'';const court=(body.match(/[^\s，。]{2,35}人民法院/)||[])[0]||'';added.push({id,caseName:`CAIL2019 相似案例 ${i+1}-${key}`,caseNumber:no,court,date:'',cause:'民间借贷纠纷',caseType:'民事',facts:body.slice(0,8000),focus:'',reasoning:'',result:'',law:'',source:'https://github.com/china-ai-law-challenge/CAIL2019/tree/master/scm',origin:'CAIL2019-SCM 公开相似案例数据；记录级官方链接未提供'});known.add(id);}}
   writeCases([...current,...added]);send(res,200,{imported:added.length,total:readCases().length,source:'CAIL2019-SCM'});
  }catch(e){send(res,502,{error:`CAIL2019 导入失败：${e.message}`});}})();return;
 }
 if(req.method==='GET' && u.pathname==='/api/cases') {
  const filters=Object.fromEntries(['cause','caseType','courtLevel','year','court','sort'].map(k=>[k,u.searchParams.get(k)||'']));
  const rows=searchCases(readCases(),u.searchParams.get('q')||'',filters);
  const pageSize=Math.max(1,Math.min(100,Number.parseInt(u.searchParams.get('pageSize')||'12',10)||12));
  const pageCount=Math.ceil(rows.length/pageSize),requestedPage=Math.max(1,Number.parseInt(u.searchParams.get('page')||'1',10)||1);
  const page=pageCount?Math.min(requestedPage,pageCount):1;
  const start=(page-1)*pageSize;
  return send(res,200,{items:rows.slice(start,start+pageSize),total:rows.length,page,pageSize,pageCount});
 }
 if(req.method==='POST' && u.pathname==='/api/import') {
  let raw=''; req.on('data',d=>{raw+=d;if(raw.length>5_000_000) req.destroy()}); req.on('end',()=>{try { const input=JSON.parse(raw); const rows=Array.isArray(input)?input:input.cases; if(!Array.isArray(rows)) throw new Error('JSON 须为案例数组或 {"cases":[]}'); send(res,200,caseStore.import(rows)); }catch(e){send(res,400,{error:e.message});}}); return;
 }
 if(req.method==='POST' && u.pathname==='/api/import-csv') {
  let raw=''; req.on('data',d=>{raw+=d;if(raw.length>5_000_000)req.destroy()}); req.on('end',()=>{try{const rows=parseCsv(raw);send(res,200,caseStore.import(rows));}catch(e){send(res,400,{error:e.message});}});return;
 }
 if(req.method==='POST' && u.pathname==='/api/analyze' || req.method==='POST' && u.pathname==='/api/compare') {
  let raw=''; req.on('data',d=>raw+=d); req.on('end',()=>{try {const body=JSON.parse(raw);const ids=body.ids||[body.id];const rows=readCases().filter(c=>ids.includes(c.id));if(!rows.length) return send(res,404,{error:'未找到案例'});send(res,200,{mode:'source-grounded-extract',notice:'当前为基于导入字段的确定性整理，未调用或伪装大语言模型。以下内容请以原文为准。',cases:rows.map(c=>({id:c.id,caseName:c.caseName,caseNumber:c.caseNumber,court:c.court,date:c.date,cause:c.cause,facts:c.facts,focus:c.focus,reasoning:c.reasoning,result:c.result,law:c.law,source:c.source,origin:c.origin}))});}catch(e){send(res,400,{error:'无效 JSON'});}});return;
 }
 if(req.method==='GET' && u.pathname==='/api/report') { const q=u.searchParams.get('q')||'';return send(res,200,htmlReport(searchCases(readCases(),q),q),'text/html; charset=utf-8'); }
 const name=u.pathname==='/'?'index.html':u.pathname.slice(1); const file=path.resolve(ROOT,'public',name); if(!file.startsWith(path.join(ROOT,'public')+path.sep)) return send(res,403,{error:'forbidden'}); fs.readFile(file,(e,b)=>{if(e)return send(res,404,{error:'not found'});send(res,200,b,name.endsWith('.css')?'text/css; charset=utf-8':name.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');});
});
server.listen(PORT, '0.0.0.0', () => console.log(`CaseMind ready on port ${PORT}`));
