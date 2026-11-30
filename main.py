from __future__ import annotations

import html
import csv
import io
import json
import os
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

BASE = Path(__file__).resolve().parent
DATA = BASE / "data" / "cases.json"
PUBLIC = BASE / "public"
DATA.parent.mkdir(parents=True, exist_ok=True)
if not DATA.exists():
    DATA.write_text("[]\n", encoding="utf-8")

app = FastAPI(title="CaseMind API", version="0.1.0")
app.mount("/assets", StaticFiles(directory=PUBLIC), name="assets")


def read_cases() -> list[dict[str, Any]]:
    try:
        value = json.loads(DATA.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(500, f"案例库读取失败：{exc}") from exc
    if not isinstance(value, list):
        raise HTTPException(500, "案例库格式错误：顶层必须是数组")
    return value


def tokens(text: str) -> list[str]:
    return re.findall(r"[\u3400-\u9fff]{2,}|[a-z0-9]+", text.lower())


def find_cases(q: str = "", cause: str = "", case_type: str = "", year: str = "", court: str = ""):
    terms = list(dict.fromkeys(tokens(q)))
    found = []
    for case in read_cases():
        corpus = " ".join(str(case.get(k, "")) for k in (
            "caseName", "caseNumber", "court", "cause", "caseType", "facts", "focus", "reasoning", "result", "law"
        )).lower()
        matched = [term for term in terms if term in corpus]
        score = round(100 * len(matched) / len(terms)) if terms else 0
        if terms and not score:
            continue
        if cause and case.get("cause") != cause:
            continue
        if case_type and case.get("caseType") != case_type:
            continue
        if year and not str(case.get("date", "")).startswith(year):
            continue
        if court and case.get("court") != court:
            continue
        found.append({**case, "score": score, "matched": matched})
    return sorted(found, key=lambda c: (c["score"], str(c.get("date", ""))), reverse=True)


@app.get("/")
def home():
    return FileResponse(PUBLIC / "index.html")


@app.get("/style.css")
def style():
    return FileResponse(PUBLIC / "style.css", media_type="text/css")


@app.get("/app.js")
def script():
    return FileResponse(PUBLIC / "app.js", media_type="text/javascript")


@app.get("/cases-template.csv")
def csv_template():
    return FileResponse(PUBLIC / "cases-template.csv", media_type="text/csv; charset=utf-8", filename="casemind-cases-template.csv")


@app.get("/api/health")
def health():
    return {"ok": True, "storage": "json", "modelConfigured": bool(os.getenv("LLM_API_URL") and os.getenv("LLM_API_KEY"))}


@app.get("/api/cases")
def cases(q: str = "", cause: str = "", caseType: str = "", year: str = "", court: str = ""):
    return find_cases(q, cause, caseType, year, court)


@app.post("/api/import")
def import_cases(payload: Any):
    rows = payload if isinstance(payload, list) else payload.get("cases") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise HTTPException(400, 'JSON 须为案例数组或 {"cases": []}')
    existing = read_cases()
    known = {str(c.get("id") or c.get("caseNumber")) for c in existing}
    fields = ("caseName", "caseNumber", "court", "date", "cause", "caseType", "facts", "focus", "reasoning", "result", "law", "source")
    added = []
    for index, item in enumerate(rows, start=1):
        if not isinstance(item, dict) or not item.get("caseName"):
            raise HTTPException(400, f"第 {index} 条案例缺少 caseName")
        row = {key: str(item.get(key, "")) for key in fields}
        row["id"] = str(item.get("id") or item.get("caseNumber") or f"case-{len(existing)+index}")
        row["origin"] = "模拟数据" if item.get("origin") == "模拟数据" else ("已提供来源，待核验" if row["source"] else "来源缺失")
        if row["id"] not in known:
            known.add(row["id"])
            added.append(row)
    DATA.write_text(json.dumps(existing + added, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {"imported": len(added), "total": len(existing) + len(added)}


@app.post("/api/import-csv")
async def import_csv(request: Request):
    raw = (await request.body()).decode("utf-8-sig")
    try:
        rows = list(csv.DictReader(io.StringIO(raw)))
    except csv.Error as exc:
        raise HTTPException(400, f"CSV 格式错误：{exc}") from exc
    if not rows:
        raise HTTPException(400, "CSV 没有数据行，请检查文件")
    # Reuse the same validation, deduplication, and provenance handling as JSON imports.
    payload = {"cases": rows}
    return import_cases(payload)


@app.post("/api/analyze")
@app.post("/api/compare")
def analyze(payload: dict[str, Any]):
    ids = payload.get("ids") or [payload.get("id")]
    rows = [c for c in read_cases() if c.get("id") in ids]
    if not rows:
        raise HTTPException(404, "未找到案例")
    keep = ("id", "caseName", "caseNumber", "court", "date", "cause", "facts", "focus", "reasoning", "result", "law", "source", "origin")
    return {"mode": "source-grounded-extract", "notice": "当前为基于导入字段的确定性整理，未调用或伪装大语言模型。以下内容请以原文为准。", "cases": [{k: c.get(k, "") for k in keep} for c in rows]}


@app.get("/api/report", response_class=HTMLResponse)
def report(q: str = Query(default="")):
    rows = find_cases(q)
    esc = lambda x: html.escape(str(x or ""))
    blocks = []
    for c in rows:
        blocks.append(f"<section><h2>{esc(c.get('caseName'))} <small>{esc(c.get('caseNumber'))}</small></h2><p>{esc(c.get('court'))} · {esc(c.get('date'))} · {esc(c.get('cause'))} · 相关度 {c['score']}%</p><p><b>事实：</b>{esc(c.get('facts'))}</p><p><b>争议焦点：</b>{esc(c.get('focus'))}</p><p><b>裁判理由：</b>{esc(c.get('reasoning'))}</p><p><b>裁判结果：</b>{esc(c.get('result'))}</p><p><b>法律依据：</b>{esc(c.get('law'))}</p><p><b>来源：</b>{esc(c.get('source'))}</p></section>")
    return HTMLResponse(f"<!doctype html><html lang='zh-CN'><meta charset='utf-8'><title>CaseMind 检索报告</title><style>body{{font:16px/1.7 system-ui;max-width:900px;margin:40px auto;color:#202b27}}h1,h2{{color:#174b3b}}section{{border-top:1px solid #ccd5cf;padding:16px 0}}</style><h1>CaseMind 案例检索报告</h1><p>检索内容：{esc(q)}</p><p>报告根据本地案例库生成；AI分析不构成法律意见，请核对原文与来源。命中案例：{len(rows)}</p>{''.join(blocks)}</html>")

