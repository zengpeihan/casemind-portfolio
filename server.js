const http = require('node:http');
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { URL } = require('node:url');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data', 'cases.json');
const PORT = Number(process.env.PORT || 4173);
fs.mkdirSync(path.dirname(DATA), { recursive: true });
if (!fs.existsSync(DATA)) fs.writeFileSync(DATA, '[]\n', 'utf8');
const readCases = () => JSON.parse(fs.readFileSync(DATA, 'utf8'));
const writeCases = rows => fs.writeFileSync(DATA, JSON.stringify(rows, null, 2) + '\n', 'utf8');
const send = (res, code, body, type='application/json; charset=utf-8') => { res.writeHead(code, {'Content-Type':type,'X-Content-Type-Options':'nosniff'}); res.end(type.startsWith('application/json') ? JSON.stringify(body) : body); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fields = ['caseName','caseNumber','court','date','cause','caseType','facts','focus','reasoning','result','law','source'];
function parseCsv(text) {
  const rows=[]; let row=[], cell='', quoted=false;
  for(let i=0;i<text.length;i++){const ch=text[i];if(quoted){if(ch==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;}else if(ch==='"')quoted=true;else if(ch===','){row.push(cell);cell='';}else if(ch==='\n'){row.push(cell.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);row=[];cell='';}else cell+=ch;}
  row.push(cell.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);if(rows.length<2)throw new Error('CSV 没有数据行');
  const headers=rows.shift().map(x=>x.trim().replace(/^\ufeff/,''));return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]||''])));
}
const STOP = new Set(['案件','本案','法院','原告','被告','诉称','辩称','认为','应当','可以','相关','进行','以及','由于','因此','其中','对于','根据','法律','规定','纠纷','责任','请求','事实','裁判','判决','理由']);
const tokenize = s => {
 const text=String(s||'').toLowerCase();const out=[];
 for(const part of text.match(/[\p{Script=Han}]+|[a-z0-9]+/gu)||[]){
  if(/^[\p{Script=Han}]+$/u.test(part)){if(part.length===1)out.push(part);else for(let i=0;i<part.length-1;i++){const t=part.slice(i,i+2);if(!STOP.has(t))out.push(t);}}
  else if(part.length>1)out.push(part);
 }
 return out;
};
function zipJsonEntries(buffer){
 const out=[];let eocd=-1;for(let i=buffer.length-22;i>=Math.max(0,buffer.length-65558);i--)if(buffer.readUInt32LE(i)===0x06054b50){eocd=i;break;}if(eocd<0)throw new Error('数据包不是有效 ZIP');
 const count=buffer.readUInt16LE(eocd+10),start=buffer.readUInt32LE(eocd+16);let p=start;
 for(let i=0;i<count;i++){if(buffer.readUInt32LE(p)!==0x02014b50)break;const method=buffer.readUInt16LE(p+10),size=buffer.readUInt32LE(p+20),nl=buffer.readUInt16LE(p+28),el=buffer.readUInt16LE(p+30),cl=buffer.readUInt16LE(p+32),off=buffer.readUInt32LE(p+42),name=buffer.toString('utf8',p+46,p+46+nl);p+=46+nl+el+cl;if(!/\.(json|jsonl|txt)$/i.test(name))continue;if(buffer.readUInt32LE(off)!==0x04034b50)continue;const lnl=buffer.readUInt16LE(off+26),lel=buffer.readUInt16LE(off+28),data=buffer.subarray(off+30+lnl+lel,off+30+lnl+lel+size);let raw;if(method===0)raw=data;else if(method===8)raw=zlib.inflateRawSync(data);else continue;const txt=raw.toString('utf8');try{const val=JSON.parse(txt);if(Array.isArray(val))out.push(...val);else out.push(val);}catch{for(const line of txt.split(/\r?\n/)){try{if(line.trim())out.push(JSON.parse(line));}catch{}}}}
 return out;
}
function search(q, f={}) {
  const cases=readCases(),terms=[...new Set(tokenize(q))].slice(0,80);
  const docs=cases.map(c=>({c,fields:[c.caseName,c.cause,c.facts,c.focus,c.reasoning,c.result].map(x=>String(x||'').toLowerCase())}));
  const idf=new Map(terms.map(t=>[t,Math.log(1+docs.length/(1+docs.filter(d=>d.fields.some(x=>x.includes(t))).length))]));
  return docs.map(({c,fields})=>{
   const matched=terms.filter(t=>fields.some(x=>x.includes(t)));let raw=0,total=0;
   const weights=[5,4,2.5,3,1,0.7];
   terms.forEach(t=>{const w=idf.get(t)||0.1;total+=w*weights.reduce((a,b)=>a+b,0);const strength=fields.reduce((sum,v,i)=>sum+(v.includes(t)?weights[i]:0),0);raw+=w*strength;});
   const exact=String(q||'').trim().length>1&&fields.slice(0,4).some(v=>v.includes(String(q).trim().toLowerCase()));
   const score=terms.length?Math.round(Math.min(100,100*raw/Math.max(total,1)+(exact?18:0))):0;
   return {...c,score,matched:matched.slice(0,8)};
  }).filter(c=>(!terms.length||c.score>=8)&&(!f.cause||c.cause===f.cause)&&(!f.caseType||c.caseType===f.caseType)&&(!f.year||String(c.date||'').startsWith(f.year))&&(!f.court||c.court===f.court))
   .sort((a,b)=>b.score-a.score||String(b.date).localeCompare(String(a.date)));
}
function htmlReport(rows, query) {
 return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CaseMind 检索报告</title><style>body{font:16px/1.7 system-ui;max-width:900px;margin:40px auto;color:#202b27}h1,h2{color:#174b3b}.item{border-top:1px solid #ccd5cf;padding:16px 0}.muted{color:#63716a}</style><h1>CaseMind 案例检索报告</h1><p>检索内容：${esc(query)}</p><p class="muted">报告根据本地案例库生成，AI分析不构成法律意见；请核对原文与来源。</p><p>命中案例：${rows.length}</p>${rows.map(c=>`<section class="item"><h2>${esc(c.caseName)} <small>${esc(c.caseNumber)}</small></h2><p>${esc(c.court)} · ${esc(c.date)} · ${esc(c.cause)} · 相关度 ${c.score}%</p><p><b>事实</b>：${esc(c.facts)}</p><p><b>争议焦点</b>：${esc(c.focus)}</p><p><b>裁判理由</b>：${esc(c.reasoning)}</p><p><b>裁判结果</b>：${esc(c.result)}</p><p><b>法律依据</b>：${esc(c.law)}</p><p><b>来源</b>：${esc(c.source)}</p></section>`).join('')}</html>`;
}
const server = http.createServer((req,res)=>{
 const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
 if(req.method==='GET' && u.pathname==='/api/health') return send(res,200,{ok:true,storage:'json',modelConfigured:Boolean(process.env.LLM_API_URL && process.env.LLM_API_KEY)});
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
 if(req.method==='GET' && u.pathname==='/api/cases') return send(res,200,search(u.searchParams.get('q')||'',Object.fromEntries(['cause','caseType','year','court'].map(k=>[k,u.searchParams.get(k)]))));
 if(req.method==='POST' && u.pathname==='/api/import') {
  let raw=''; req.on('data',d=>{raw+=d;if(raw.length>5_000_000) req.destroy()}); req.on('end',()=>{try { const input=JSON.parse(raw); const rows=Array.isArray(input)?input:input.cases; if(!Array.isArray(rows)) throw new Error('JSON 须为案例数组或 {"cases":[]}'); const known=new Set(readCases().map(c=>c.id)); const clean=rows.map((c,i)=>{const r={}; for(const k of fields) r[k]=String(c[k]??''); r.id=String(c.id||c.caseNumber||`case-${Date.now()}-${i}`); r.origin=c.origin==='模拟数据'?'模拟数据':(r.source?'已提供来源，待核验':'来源缺失'); if(!r.caseName) throw new Error(`第 ${i+1} 条案例缺少 caseName`); return r;}); const added=clean.filter(c=>!known.has(c.id)); writeCases([...readCases(),...added]); send(res,200,{imported:added.length,total:readCases().length}); }catch(e){send(res,400,{error:e.message});}}); return;
 }
 if(req.method==='POST' && u.pathname==='/api/import-csv') {
  let raw=''; req.on('data',d=>{raw+=d;if(raw.length>5_000_000)req.destroy()}); req.on('end',()=>{try{const rows=parseCsv(raw);const known=new Set(readCases().map(c=>c.id));const clean=rows.map((c,i)=>{const r={};for(const k of fields)r[k]=String(c[k]||'');if(!r.caseName)throw new Error(`第 ${i+1} 条案例缺少 caseName`);r.id=String(c.id||c.caseNumber||`case-${Date.now()}-${i}`);r.origin=r.source?'已提供来源，待核验':'来源缺失';return r;});const added=clean.filter(c=>!known.has(c.id));writeCases([...readCases(),...added]);send(res,200,{imported:added.length,total:readCases().length});}catch(e){send(res,400,{error:e.message});}});return;
 }
 if(req.method==='POST' && u.pathname==='/api/analyze' || req.method==='POST' && u.pathname==='/api/compare') {
  let raw=''; req.on('data',d=>raw+=d); req.on('end',()=>{try {const body=JSON.parse(raw);const ids=body.ids||[body.id];const rows=readCases().filter(c=>ids.includes(c.id));if(!rows.length) return send(res,404,{error:'未找到案例'});send(res,200,{mode:'source-grounded-extract',notice:'当前为基于导入字段的确定性整理，未调用或伪装大语言模型。以下内容请以原文为准。',cases:rows.map(c=>({id:c.id,caseName:c.caseName,caseNumber:c.caseNumber,court:c.court,date:c.date,cause:c.cause,facts:c.facts,focus:c.focus,reasoning:c.reasoning,result:c.result,law:c.law,source:c.source,origin:c.origin}))});}catch(e){send(res,400,{error:'无效 JSON'});}});return;
 }
 if(req.method==='GET' && u.pathname==='/api/report') { const q=u.searchParams.get('q')||'';return send(res,200,htmlReport(search(q),q),'text/html; charset=utf-8'); }
 const name=u.pathname==='/'?'index.html':u.pathname.slice(1); const file=path.resolve(ROOT,'public',name); if(!file.startsWith(path.join(ROOT,'public')+path.sep)) return send(res,403,{error:'forbidden'}); fs.readFile(file,(e,b)=>{if(e)return send(res,404,{error:'not found'});send(res,200,b,name.endsWith('.css')?'text/css; charset=utf-8':name.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');});
});
server.listen(PORT, '0.0.0.0', () => console.log(`CaseMind ready on port ${PORT}`));(PORT, '0.0.0.0', () => console.log(`CaseMind ready on port ${PORT}`));(PORT, '0.0.0.0', () => console.log(`CaseMind ready on port ${PORT}`));(PORT, '0.0.0.0', () => console.log(`CaseMind ready on port ${PORT}`));(PORT, '0.0.0.0', () => console.log(`CaseMind ready on port ${PORT}`));
