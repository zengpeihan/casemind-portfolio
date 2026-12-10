# CaseMind 开发交接说明

整理日期：2026-12-10。此包是本地最新源码快照，尚未自动提交到 GitHub；也不证明云端已运行相同版本。

## 首先运行哪一套代码

当前 CloudBase 版本：Node.js `server.js` + `lib/` + `public/`。
不要直接打开根目录 index.html 来验证云端页面；它属于较早的 GitHub Pages 静态原型。
`main.py` 是另一个 FastAPI 原型，当前 Dockerfile 不启动它。

## 本地运行

建议先用 Node.js 20，与 Dockerfile 保持一致。当前 Node 服务只使用内置模块，没有 npm 外部依赖。

```powershell
node server.js
```

打开 http://localhost:4173 。新环境案例库为空，这是正常情况。
在页面导入 `data/example-cases.json` 可试用本地检索；其中唯一记录明确标注为模拟案例。

```powershell
node --test
```

测试使用模拟模型回复，不调用真实付费 API。此前 16 项测试通过，但没有真实 Docker 构建结果，也没有浏览器端完整回归记录。

## 配置项

- `PORT`：本地默认 4173，容器默认 80。
- `PKULAW_ACCESS_TOKEN`：北大法宝密钥，只放服务端环境变量，不带 Bearer 前缀。
- `DEEPSEEK_API_KEY`：可选 DeepSeek 密钥，只放服务端环境变量。
- `DEEPSEEK_MODEL`：当前代码默认 deepseek-flash；应结合实际账号可用模型和官方文档核对。
- `CASEMIND_ALLOWED_ORIGINS`：允许的浏览器跨域来源，英文逗号分隔。

当前 server.js 不自动读取 .env 文件。需由启动进程或 CloudBase 注入环境变量。
没有真实密钥时，本地检索仍可使用，在线服务明确提示未配置。
此包未包含任何 .env、运行时案例库、真实账户 Token 或导入的大批量案例。

## 当前主要问题与建议顺序

1. DeepSeek 调用真实环境曾反复返回 finish_reason=length。最近的修改精简了输入，模型只选最多 10 个 ID 置前，其他案例保持原序；仍需分析真实响应的 finish_reason、usage、当前模型参数兼容性及是否存在推理 token 占用，勿把此前的猜测当作已确认根因。未加自动付费重试。不要在日志或截图中输出密钥或完整用户案情。
2. 截断时服务端会返回 fallback=true，并使用中文双字片段匹配进行本地排序。前端应明确展示本地排序提示。此兜底不等于 AI 排序成功，也不是全库语义检索。
3. 北大法宝关键字 fulltext 目前按已观察的接口限制在服务端检查 40 字；长案情到关键词的流程还需整合。按年最多取回 50 条，翻页实为切换年份，不保证某年全部结果；不要把总命中数说成全部已取回。
4. `public/app.js` 同时残留旧游标分页与新年份分页、多次 onclick 赋值。应整理为单一状态与渲染流程，并检查异步重排期间切换年份时旧响应覆盖新页面的问题。
5. 校验模型返回 ID 的完整性；目前缺失 ID 会按原序补齐，这不代表每条案例都经过模型排序。
6. 公网导入接口和付费调用接口尚需用户认证、权限与配额控制。当前内存限流按 socket.remoteAddress，代理环境可能使多个用户共享额度，重启后也会清空。案例输入作为不可信模型上下文处理。
7. JSON 文件保存案例，容器重建、重启、扩容时可能丢失或不同步；需要持久化数据库。导入来源、全文使用权限、并发写入行为都需进一步评估。
8. 前端本地“相关度 %”是启发式分数，不是经过标注数据校准的概率。完整智能分析、真正的多案例对比、PDF/Word 导出、向量检索还未交付；报告目前是 HTML。

## 部署与协作

Dockerfile 需要 package.json、server.js、lib/、public/、data/example-cases.json。
`data/cases.json` 不应加入代码仓库或镜像；密钥继续保留在服务端。
建议改进后先返回修改记录或 GitHub 分支，再进行回归测试、更新云端。当前提供的源码快照本身没有 .git 历史，更新已有 GitHub 仓库时应保留远端历史。
