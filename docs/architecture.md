# CaseMind 当前架构与目标边界

## 当前 CloudBase 运行链路

```mermaid
flowchart LR
  U[浏览器用户] --> P[public/ 前端]
  P --> S[Node.js server.js]
  S --> L[案例查询与导入]
  S --> M[北大法宝 MCP]
  S --> J[data/cases.json 运行时文件]
  D[Dockerfile] --> S
```

CloudBase 当前以仓库根目录的 Dockerfile 构建。Dockerfile 复制 `server.js`、`public/`、`package.json` 和示例 JSON 文件，然后启动 Node 服务。`public/` 是该服务实际返回给浏览器的前端。

## 其他并存入口

| 入口 | 文件 | 用途与边界 |
| --- | --- | --- |
| GitHub Pages 静态页 | 根目录 `index.html`、`app.js`、`style.css` | 独立静态原型；本地浏览器存储；不适合作为带秘密密钥的 MCP 后端 |
| CloudBase Node 服务 | `Dockerfile`、`server.js`、`public/` | 当前在线服务主入口；密钥只能放在服务端环境变量 |
| FastAPI 原型 | `main.py`、`requirements.txt` | 当前 Dockerfile 未使用；在决定迁移前不应把它当作线上服务 |

## 已知运行限制

1. `server.js` 使用 JSON 文件保存导入数据，JSON/CSV 导入已共用字段校验、ID/案号去重和原子写入。`data/cases.json` 被 `.dockerignore` 排除，因此容器重建或横向扩容时仍不能依赖本地文件持久保存用户导入的数据。接入云端数据库前，这只是本地/单实例文件存储。
2. 项目同时有静态、Node 和 FastAPI 版本。开发时必须先确认目标页面是 CloudBase 的 `public/` 版本，避免改错入口。
3. 在线案例检索的返回条数和分页能力由北大法宝接口决定。模型重排只能处理后端实际拿到的候选案例，不能扩大上游授权或分页能力。
4. 北大法宝及模型 API 密钥应仅保存在服务端环境变量，不得进入浏览器代码、构建产物或仓库。

## 后续目标架构（分阶段确认后实施）

```mermaid
flowchart LR
  B[Vue 3 或整理后的前端] --> API[CloudBase Node API]
  API --> DB[(本地 SQLite / 部署端持久化数据库)]
  API --> PKU[北大法宝 MCP 适配器]
  API --> AI[可配置模型适配器：DeepSeek 等]
  API --> DOC[来源与文档导出]
  PKU -->|仅实际返回的候选| AI
```

实施顺序以先保证真实、可核验的检索为准。是否迁移 Vue、是否使用 PostgreSQL、以及模型和数据接口的具体配置，将在对应阶段根据部署能力和授权情况决定，不在第一阶段擅自更换运行栈。
