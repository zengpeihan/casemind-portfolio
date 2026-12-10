# CaseMind

CaseMind 是中文法律类案检索与分析项目。当前项目同时保留 GitHub Pages 静态入口和腾讯云 CloudBase 在线服务入口，两者用途不同，部署时请按目标选择。

## 当前版本入口

### CloudBase 在线服务（当前在线检索主版本）

- 容器入口：`Dockerfile` → `server.js`
- 服务端页面：`public/index.html`、`public/app.js`、`public/style.css`
- API：由 `server.js` 提供
- 示例数据：`data/example-cases.json`
- 北大法宝密钥：仅在 CloudBase 服务环境变量中配置 `PKULAW_ACCESS_TOKEN`。不要写进网页文件、仓库或聊天消息。
- 可选 DeepSeek：服务端读取 `DEEPSEEK_API_KEY`，模型可由 `DEEPSEEK_MODEL` 指定（默认 `deepseek-flash`）。密钥只保存在服务端环境变量，不会发送到浏览器。
- AI 接口：`POST /api/ai/parse-incident` 提取案情要素；`POST /api/ai/rank-cases` 从当前最多 50 条候选中挑出最多 10 条置前，其余保留原顺序。当前请求仅返回案例 ID，不生成解释或匹配分数。模型回复截断时转为本地关键词排序，并标明来源；真实模型效果仍待验证。
- 交接说明：请先阅读 `docs/handoff.md`，了解运行方法、已知问题和建议改进顺序。

### GitHub Pages 静态版

- 入口：仓库根目录的 `index.html`、`app.js`、`style.css`
- 数据保存在访问者自己的浏览器中，不会自动同步到 CloudBase，也不能安全地调用需要密钥的北大法宝接口。
- 根目录静态版和 `public/` 不是同一套前端。修改 CloudBase 页面时应修改 `public/`，否则线上 CloudBase 不会使用改动。

### 其他文件

- `main.py` 与 `requirements.txt` 是 FastAPI 原型；当前 Dockerfile 不会启动它们。CloudBase 服务以 Node.js `server.js` 为准。
- `data/cases.json` 是当前文件存储；JSON/CSV 导入使用统一字段校验、案号/ID 去重和原子写入。该文件已被 `.dockerignore` 排除，不会打进容器镜像。容器重建后不要假设这里的数据会持久保留；云端持久化数据库将在后续阶段接入。

## 本地运行 CloudBase 版本

要求 Node.js 18 或更新版本：

```powershell
npm start
```

浏览器打开 `http://localhost:4173`。如需在线检索，在启动服务前通过环境变量设置 `PKULAW_ACCESS_TOKEN`；不要把密钥放入前端代码。

## CloudBase 部署

CloudBase 使用 Dockerfile 构建 Node.js 服务。部署包需要包含 `Dockerfile`、`package.json`、`server.js`、`lib/`、`public/` 和 `data/example-cases.json`，并保持这些路径在压缩包根目录下。部署后在服务环境变量中配置所需密钥。未设置 `DEEPSEEK_API_KEY` 时，AI 按钮会明确提示未配置，不会伪造模型结果。模型服务可能产生费用；只有在账户所有者或监护人确认授权后，才由其管理者配置密钥并启用。

## 数据与法律信息

只导入有权使用的案例数据，并尽可能保留可核验的原文链接。示例或模拟数据不得标成真实裁判文书。检索排序与模型分析仅供学习和研究参考，不能代替原文核验或专业法律意见。北大法宝和模型服务可能消耗账户额度；公开访问前须配置调用限制并确认服务授权。当前模型调用限制为每个服务端来源地址每小时 8 次；公开上线前仍应增加用户身份验证和配额控制。

## 开发计划

当前已接线：案例数据校验与导入、关键词检索与筛选分页、可选 DeepSeek 案情要素提取、北大法宝当前批次候选筛选与截断兜底。DeepSeek 线上调用曾多次发生截断，尚不能宣称 AI 排序效果已验证。仍待后续阶段：语义检索、完整来源追溯分析、多案例对比、法规关联、PDF/Word 报告、用户认证与生产级配额控制。

## 开发检查

运行内置的数据层测试：

```powershell
npm test
```
