# CaseMind

CaseMind 是一个本地运行的中文法律案例检索学习原型。当前支持本地案例库、关键词检索、案由/年份/法院筛选、案例要素展示、CSV/JSON 批量导入和 HTML 检索报告。

## 启动

需要 Node.js 18 或更高版本。项目无 npm 依赖：

```powershell
node server.js
```

浏览器打开 <http://127.0.0.1:4173>。可用 `PORT` 环境变量更换端口。Python/FastAPI 原型保留在 `main.py`，Node 服务 `server.js` 是当前功能完整的本地运行入口。

## 部署到 Render（公开访问）

可将此仓库连接到 Render 创建 Node.js Web Service：

- Build Command：留空（项目没有 npm 依赖）
- Start Command：`npm start`
- Health Check Path：`/api/health`
- Node 版本：18 或更高

部署完成后，Render 会提供一个 `https://...onrender.com` 公网地址。服务器监听 `0.0.0.0` 和平台提供的 `PORT` 环境变量。

**数据保存提醒：**案例库写入 `data/cases.json`。Render 免费实例的本地文件不适合作为持久存储，实例重启或重新部署后导入的数据可能丢失。当前版本没有配置持久磁盘或外部数据库；重要数据请保留本地备份。首次部署可先验证网站能打开，再决定是否配置持久化存储。

## 导入数据

页面“导入案例”区支持多选 CSV/JSON。也可使用内置导入器从公开基准数据源导入指导案例、公报案例、LeCaRD 和 CAIL2019-SCM。导入器需要本机可访问对应数据源。

CSV 字段模板：`caseName`, `caseNumber`, `court`, `date`, `cause`, `caseType`, `facts`, `focus`, `reasoning`, `result`, `law`, `source`。

## 本地数据与 GitHub

案例库保存在 `data/cases.json`。它可能包含数万条记录和数百 MB 数据，已由 `.gitignore` 排除，**不要强行添加到 GitHub**。上传代码后，其他用户可从页面导入公开数据集，或导入自己有权使用的 CSV/JSON。上传前请检查 `git status`，确认 `data/cases.json` 没有出现在待提交文件中。

公开数据集的汇总记录可能没有逐案官方原文链接，项目会注明数据集来源；正式研究引用或法律使用前，请自行核对原文及数据许可。请遵守各数据源的条款。

## 架构

```mermaid
flowchart LR
  B[浏览器 HTML/CSS/JS] -->|HTTP| N[Node.js 本地服务]
  N --> S[关键词检索与筛选]
  N --> I[CSV/JSON 与公开数据导入]
  N --> R[HTML 检索报告]
  S --> D[(本地 JSON 案例库)]
  I --> D
```

## 当前限制

- 检索以中文文本匹配排序为主，相关度分数不是法律上的类案判断。
- 尚未接入向量语义检索或大语言模型。
- 公开检索基准数据以刑事案例和民间借贷案例为主，覆盖范围并不等于全国全部裁判文书。
- AI 分析不能替代律师意见；每条案例、裁判理由和法律依据都需要回到原始来源核验。
