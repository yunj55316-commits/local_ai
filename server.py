"""Claudia: chat UI server for the local model proxies.

Serves index.html at / and streams chat replies from http://127.0.0.1:3001/v1
as Server-Sent Events. Python standard library only.
"""
import base64
import datetime
import json
import os
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CLAUDE_PROXY = os.environ.get("CLAUDE_PROXY", "http://127.0.0.1:3001")
DEEPSEEK_PROXY = os.environ.get("DEEPSEEK_PROXY", "http://127.0.0.1:3000")
ARENA_PROXY = os.environ.get("ARENA_PROXY", "http://127.0.0.1:3002")
PROXY = CLAUDE_PROXY  # Claude branch uses this
PORT = int(os.environ.get("UI_PORT") or "8083")
BASE = os.path.dirname(os.path.abspath(__file__))
WORKSPACE = os.path.join(BASE, "workspace")
MODELS = [
    "claude-sonnet-5-6",
    "arena-agent",
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-thinking",
    "deepseek-v4.1-flash-web-search",
    "deepseek-v4.1-flash-thinking-search",
    "claude-opus-5-6",
    "claude-fable-5-2",
    "claude-sonnet-5-5",
    "claude-opus-5-5",
    "claude-haiku-5-5",
]
DEEPSEEK_SYSTEM = (
    "You are Claudia, a helpful AI assistant running on a DeepSeek model. Answer clearly in Markdown. "
    "Use headings, short paragraphs, lists, tables and code blocks when they help. "
    "If you are not sure about a fact, say so."
)
DEFAULT_MODEL = "claude-sonnet-5-6"
SYSTEM = (
    "You are Claudia, a helpful AI assistant running on a Claude model. Answer clearly in Markdown. "
    "Use headings, short paragraphs, lists, tables and code blocks when they help. "
    "If you are not sure about a fact, say so. "
    "You have your normal tools here: you can run Python and shell commands with your bash tool, "
    "create files, and publish websites as artifacts. When the user asks you to build a website, "
    "web app, game, tool, or interactive demo, create it as one self-contained HTML file artifact "
    "(all CSS and JavaScript inline) and publish it so the local UI shows a live preview. "
    "For other programs or scripts, create the file as an artifact and run or test it with Python when useful. "
    "Keep your final text answer short and clear."
)
LANG_BY_EXT = {
    "html": "html", "htm": "html", "svg": "svg", "css": "css", "js": "javascript",
    "mjs": "javascript", "jsx": "jsx", "ts": "typescript", "tsx": "tsx", "py": "python",
    "json": "json", "md": "markdown", "txt": "text", "csv": "csv", "sh": "bash",
    "sql": "sql", "xml": "xml", "c": "c", "cpp": "cpp", "go": "go", "rs": "rust",
    "rb": "ruby", "java": "java", "php": "php",
}
ARTIFACTS_BY_URL = {}
ARTIFACTS_BY_SLUG = {}
ARTIFACT_NAMES = ("Artifact", "mcp__claude-artifacts__publish_files", "mcp__claude-artifacts__call_tool",
                  "mcp__claude-artifacts__edit_version")


def apply_edits(art, edits, old_key, new_key):
    changed = False
    for ed in (edits or []):
        if not isinstance(ed, dict):
            continue
        old = ed.get(old_key)
        new = ed.get(new_key)
        if old is None or new is None:
            continue
        if old in art["code"]:
            art["code"] = art["code"].replace(old, new, 1)
            changed = True
    return changed


def ensure_workspace():
    os.makedirs(WORKSPACE, exist_ok=True)


def safe_name(name):
    name = os.path.basename(str(name or "file").replace("\\", "/")).strip()
    return name[:120] or "file"


def workspace_list():
    ensure_workspace()
    out = []
    for n in sorted(os.listdir(WORKSPACE)):
        p = os.path.join(WORKSPACE, n)
        if os.path.isfile(p):
            st = os.stat(p)
            out.append({"name": n, "size": st.st_size, "modified": int(st.st_mtime), "kind": "file"})
    return out


def pick_model(req):
    model = str(req.get("model") or "").strip()
    if model in MODELS or model.startswith(("claude-", "deepseek-", "arena-")):
        return model
    return DEFAULT_MODEL


def system_prompt(base, req):
    """Add today's date plus the user's name and custom instructions."""
    text = base + "\nToday's date is %s." % datetime.date.today().strftime("%B %d, %Y")
    name = str(req.get("user_name") or "").strip()[:40]
    if name:
        text += "\nThe user's name is %s." % name
    extra = str(req.get("instructions") or "").strip()[:2000]
    if extra:
        text += "\nThe user's custom instructions:\n" + extra
    return text


def port_open(url):
    u = urllib.parse.urlparse(url)
    try:
        with socket.create_connection((u.hostname, u.port or 80), timeout=0.4):
            return True
    except OSError:
        return False


LOCAL_HOSTS = ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT)
MAX_BODY = 8 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _allowed(self):
        """Only this app may call the server. Blocks other websites (CSRF),
        sandboxed artifact previews (Origin: null) and DNS rebinding."""
        if self.headers.get("Host", "") not in LOCAL_HOSTS:
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin in ["http://" + h for h in LOCAL_HOSTS]

    def _send(self, code, body, ctype="text/plain; charset=utf-8"):
        data = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8")

    def do_GET(self):
        if not self._allowed():
            self.close_connection = True
            return self._send(403, "Forbidden")
        path, _, query = self.path.partition("?")
        params = {}
        for part in query.split("&"):
            if "=" in part:
                k, v = part.split("=", 1)
                params[k] = urllib.parse.unquote(v)
        try:
            if path in ("/", "/index.html"):
                with open(os.path.join(BASE, "index.html"), "rb") as f:
                    self._send(200, f.read(), "text/html; charset=utf-8")
            elif path == "/health":
                self._json(200, {"ok": True, "proxy": PROXY})
            elif path == "/api/status":
                self._json(200, {"proxies": {"claude": port_open(CLAUDE_PROXY),
                                             "deepseek": port_open(DEEPSEEK_PROXY),
                                             "arena": port_open(ARENA_PROXY)}})
            elif path == "/api/models":
                items = [{"id": m, "name": m, "desc": m} for m in MODELS]
                self._json(200, {"configured": True, "models": items})
            elif path == "/api/workspace":
                self._json(200, {"files": workspace_list()})
            elif path == "/api/workspace/versions":
                name = safe_name(params.get("name"))
                exists = os.path.isfile(os.path.join(WORKSPACE, name))
                self._json(200, {"versions": [{"version": 1}] if exists else []})
            elif path == "/api/workspace/file":
                name = safe_name(params.get("name"))
                p = os.path.join(WORKSPACE, name)
                if not os.path.isfile(p):
                    self._send(404, "Not found")
                    return
                with open(p, "rb") as f:
                    data = f.read()
                if params.get("download") == "1":
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Disposition", 'attachment; filename="%s"' % name)
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                try:
                    self._send(200, data.decode("utf-8"), "text/plain; charset=utf-8")
                except UnicodeDecodeError:
                    self._send(200, "[binary file, %d bytes]" % len(data), "text/plain; charset=utf-8")
            else:
                self._send(404, "Not found")
        except Exception as e:
            self._json(500, {"error": str(e)})

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            size = -1
        if not self._allowed() or not 0 <= size <= MAX_BODY:
            self.close_connection = True
            return self._send(403, "Forbidden")
        path = self.path.split("?")[0]
        if path == "/api/workspace/save":
            self._handle_save()
            return
        if path == "/api/workspace/delete":
            self._handle_delete()
            return
        if path != "/api/chat":
            self._send(404, "Not found")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(length) or b"{}")
        except Exception as e:
            self._json(400, {"error": str(e)})
            return

        model = pick_model(req)
        if model.startswith("deepseek"):
            return self._deepseek_chat(req, model)
        if model.startswith("arena"):
            return self._arena_chat(req)
        message = str(req.get("message") or "").strip()
        file_ctx = str(req.get("file_context") or "").strip()
        if file_ctx:
            message += "\n\n[Attached files]\n" + file_ctx[:12000]

        msgs = [{"role": "system", "content": system_prompt(SYSTEM, req)}]
        for m in req.get("history", [])[-14:]:
            if m.get("role") in ("user", "assistant") and str(m.get("content", "")).strip():
                msgs.append({"role": m["role"], "content": str(m["content"])})
        if not message:
            message = "Hello"
        msgs.append({"role": "user", "content": message})

        payload = {"model": model, "messages": msgs, "effort": str(req.get("effort") or "").strip().lower()}

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()

        def emit(ev):
            data = ("data: " + json.dumps(ev, ensure_ascii=False) + "\n\n").encode("utf-8")
            self.wfile.write(data)
            self.wfile.flush()

        emit({"type": "status", "text": "Connecting to Claude…"})
        started = time.time()
        blocks = {}
        tools_by_id = {}
        created = {}
        last_created_path = ""
        full_text = ""
        links_sent = set()

        def with_slug(art):
            if art.get("url"):
                ARTIFACTS_BY_URL[art["url"]] = art
            if art.get("slug"):
                ARTIFACTS_BY_SLUG[art["slug"]] = art

        def emit_art_update(art):
            if not art:
                return
            emit({"type": "artifact", "title": art["title"], "lang": art["lang"],
                  "code": art["code"], "path": art.get("path", ""), "url": art.get("url", ""),
                  "update": True})

        def tool_result_text(cb):
            parts = []
            for part in (cb.get("content") or []):
                if isinstance(part, dict) and part.get("type") == "text":
                    parts.append(part.get("text") or "")
            return "\n".join(parts).strip()

        def handle_tool_result(cb):
            nonlocal last_created_path
            tr_text = tool_result_text(cb)
            tname = cb.get("name") or ""
            tu = tools_by_id.get(cb.get("tool_use_id")) or {}
            status = "ok"
            output = tr_text
            if tname == "bash_tool":
                try:
                    j = json.loads(tr_text)
                    rc = j.get("returncode", 0)
                    out_parts = [(j.get("stdout") or "").rstrip(), (j.get("stderr") or "").rstrip()]
                    output = "\n".join(x for x in out_parts if x)
                    if rc not in (0, None):
                        status = "error"
                except Exception:
                    pass
            elif tname in ARTIFACT_NAMES:
                slug = ""
                j = None
                ts = tr_text.strip()
                if ts.startswith("{"):
                    try:
                        j = json.loads(ts)
                        slug = str(j.get("slug") or "")
                    except Exception:
                        j = None
                art = None
                inp = tu.get("input") or {}
                if isinstance(inp, dict):
                    if inp.get("url") and inp["url"] in ARTIFACTS_BY_URL:
                        art = ARTIFACTS_BY_URL[inp["url"]]
                    if not art and inp.get("slug") and inp["slug"] in ARTIFACTS_BY_SLUG:
                        art = ARTIFACTS_BY_SLUG[inp["slug"]]
                if not art:
                    art = tu.get("art") or (ARTIFACTS_BY_SLUG.get(slug) if slug else None)
                if not art:
                    target = last_created_path
                    if isinstance(inp, dict):
                        fp = inp.get("file_path") or inp.get("path") or ""
                        if fp in created:
                            target = fp
                        for fitem in (inp.get("files") or []):
                            if isinstance(fitem, dict) and fitem.get("path") in created:
                                target = fitem.get("path")
                                break
                    if target in created:
                        art = created[target]
                m = re.search(r"https://claude\.ai/artifact/[A-Za-z0-9]+", tr_text)
                url = m.group(0) if m else (str(j.get("url") or "") if isinstance(j, dict) else "")
                if not url and art:
                    url = art.get("url") or ""
                if art:
                    if url:
                        art["url"] = url
                    if slug:
                        art["slug"] = slug
                    if isinstance(j, dict) and j.get("title") and not art.get("title"):
                        art["title"] = str(j["title"])
                    with_slug(art)
                    if url and not (art.get("path"), url) in links_sent:
                        links_sent.add((art.get("path"), url))
                        emit({"type": "artifact_link", "url": url, "path": art.get("path", "")})
                    if tname == "mcp__claude-artifacts__edit_version":
                        output = "Artifact updated"
                    else:
                        output = "Created artifact: " + url if url else "Artifact updated"
                else:
                    output = "Artifact updated"
            elif tname == "create_file":
                low = tr_text.lower()
                if "rate limit" in low or "error" in low:
                    status = "error"
                output = tr_text[:200] or "File created"
            elif tname == "view":
                output = ""
            else:
                output = tr_text[:400]
            emit({"type": "tool_end", "id": tu.get("id") or str(cb.get("tool_use_id") or ""),
                  "name": tname, "label": tu.get("label") or tname, "output": output[:6000],
                  "status": status, "language": tu.get("lang") or "",
                  "code": (tu.get("code") or "")[:40000]})

        try:
            r = urllib.request.Request(
                PROXY + "/v1/claude/stream",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "Authorization": "Bearer anything"},
            )
            with urllib.request.urlopen(r, timeout=600) as resp:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data: "):
                        continue
                    data = line[6:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        evt = json.loads(data)
                    except Exception:
                        continue
                    et = evt.get("type")
                    if et == "error":
                        emit({"type": "error", "message": str(evt.get("message") or "upstream error")})
                        return
                    if et == "done":
                        break
                    if et == "content_block_start":
                        idx = evt.get("index")
                        cb = evt.get("content_block") or {}
                        ctype = cb.get("type")
                        st = blocks.setdefault(idx, {})
                        st["type"] = ctype
                        if ctype == "tool_use":
                            tid = cb.get("id") or ("tool_" + str(idx))
                            st.update({"id": tid, "name": cb.get("name") or "", "label": cb.get("message") or "",
                                       "input_json": "", "display": cb.get("display_content"), "input": {},
                                       "lang": "", "code": ""})
                            tools_by_id[tid] = st
                            emit({"type": "tool_start", "id": tid, "name": st["name"],
                                  "label": st["label"] or ("Running " + st["name"])})
                        elif ctype == "tool_result":
                            st.update({"tool_use_id": cb.get("tool_use_id"), "name": cb.get("name")})
                            handle_tool_result(cb)
                    elif et == "content_block_delta":
                        idx = evt.get("index")
                        dl = evt.get("delta") or {}
                        dt = dl.get("type")
                        st = blocks.setdefault(idx, {})
                        if dt == "text_delta":
                            piece = dl.get("text") or ""
                            full_text += piece
                            emit({"type": "text", "delta": piece})
                        elif dt == "input_json_delta":
                            st["input_json"] = st.get("input_json", "") + (dl.get("partial_json") or "")
                        elif dt == "tool_use_block_update_delta":
                            tid = dl.get("tool_use_id")
                            t = tools_by_id.get(tid)
                            if t is not None:
                                if dl.get("message"):
                                    t["label"] = dl.get("message")
                                if dl.get("display_content"):
                                    t["display"] = dl.get("display_content")
                                upd = {"type": "tool_update", "id": tid, "label": t.get("label") or ""}
                                dc = t.get("display")
                                if isinstance(dc, dict) and dc.get("type") == "json_block":
                                    try:
                                        jb = json.loads(dc.get("json_block") or "{}")
                                        upd["language"] = jb.get("language") or ""
                                        upd["code"] = jb.get("code") or ""
                                    except Exception:
                                        pass
                                emit(upd)
                    elif et == "content_block_stop":
                        idx = evt.get("index")
                        st = blocks.get(idx) or {}
                        if st.get("type") == "tool_use":
                            txt = st.get("input_json") or ""
                            inp = {}
                            if txt.strip():
                                try:
                                    inp = json.loads(txt)
                                except Exception:
                                    inp = {}
                            st["input"] = inp
                            dc = st.get("display")
                            lang, code = "", ""
                            if isinstance(dc, dict) and dc.get("type") == "json_block":
                                try:
                                    jb = json.loads(dc.get("json_block") or "{}")
                                    lang = (jb.get("language") or "").lower()
                                    code = jb.get("code") or ""
                                except Exception:
                                    pass
                            st["lang"], st["code"] = lang, code
                            name = st.get("name") or ""
                            if name == "create_file" and isinstance(inp, dict):
                                path = str(inp.get("path") or "")
                                file_text = inp.get("file_text") or inp.get("content") or ""
                                if file_text:
                                    base = os.path.basename(path) or "file"
                                    ext = base.rsplit(".", 1)[-1].lower() if "." in base else ""
                                    alang = LANG_BY_EXT.get(ext, ext or "text")
                                    title = str(inp.get("description") or base)
                                    art = {"title": title, "lang": alang, "code": file_text, "path": path, "url": ""}
                                    created[path] = art
                                    last_created_path = path
                                    with_slug(art)
                                    emit({"type": "artifact", "title": title, "lang": alang,
                                          "code": file_text, "path": path})
                            if name == "mcp__claude-artifacts__edit_version" and isinstance(inp, dict):
                                art = ARTIFACTS_BY_SLUG.get(str(inp.get("slug") or ""))
                                if art and apply_edits(art, inp.get("edits"), "old_text", "new_text"):
                                    st["art"] = art
                                    emit_art_update(art)
                            if name == "Artifact" and isinstance(inp, dict):
                                art = ARTIFACTS_BY_URL.get(str(inp.get("url") or ""))
                                if art and apply_edits(art, inp.get("edits"), "old_str", "new_str"):
                                    emit_art_update(art)
                            if name == "mcp__claude-artifacts__call_tool" and isinstance(inp, dict):
                                sslug = str(inp.get("slug") or "")
                                art = ARTIFACTS_BY_SLUG.get(sslug)
                                if art:
                                    st["art"] = art
                            emit({"type": "tool_update", "id": st.get("id"),
                                  "label": st.get("label") or name, "language": lang, "code": code})
            emit({"type": "done", "model": model, "seconds": round(time.time() - started, 1)})
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:300]
            emit({"type": "error", "message": "Proxy error %s: %s" % (e.code, body)})
        except Exception as e:
            emit({"type": "error", "message": "Could not reach the Claude proxy on %s: %s" % (PROXY, e)})

    def _arena_chat(self, req):
        prompt = str(req.get("message") or "").strip()
        file_ctx = str(req.get("file_context") or "").strip()
        if file_ctx:
            prompt += "\n\n[Attached files]\n" + file_ctx[:12000]
        if not prompt:
            prompt = "Hello"
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()

        def emit(ev):
            data = ("data: " + json.dumps(ev, ensure_ascii=False) + "\n\n").encode("utf-8")
            try:
                self.wfile.write(data)
                self.wfile.flush()
            except Exception:
                pass

        emit({"type": "status", "text": "Connecting to Arena Agent…"})
        started = time.time()
        payload = {"prompt": prompt}
        cid = str(req.get("provider_chat_id") or "").strip()
        if cid:
            payload["chat_id"] = cid
        art_state = {}
        try:
            r = urllib.request.Request(
                ARENA_PROXY + "/v1/arena/stream",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(r, timeout=1800) as resp:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data: "):
                        continue
                    try:
                        ev = json.loads(line[6:])
                    except Exception:
                        continue
                    t = ev.get("type")
                    if t == "chat":
                        emit({"type": "chat", "chat_id": ev.get("chat_id")})
                    elif t == "status":
                        emit({"type": "status", "text": ev.get("text") or "Working…"})
                    elif t == "reasoning_start":
                        emit({"type": "thinking_start"})
                    elif t == "reasoning":
                        emit({"type": "thinking", "delta": ev.get("delta") or ""})
                    elif t == "reasoning_end":
                        emit({"type": "thinking_end", "seconds": ev.get("seconds") or 1})
                    elif t == "text_start":
                        emit({"type": "text_start"})
                    elif t == "text":
                        emit({"type": "text", "delta": ev.get("delta") or ""})
                    elif t == "tool_start":
                        emit({"type": "tool_start", "id": ev.get("id"), "name": ev.get("name"),
                              "label": ev.get("label") or ev.get("name")})
                    elif t == "tool_update":
                        upd = {"type": "tool_update", "id": ev.get("id")}
                        if ev.get("label"):
                            upd["label"] = ev["label"]
                        if ev.get("name"):
                            upd["name"] = ev["name"]
                        if ev.get("code") is not None:
                            upd["code"] = ev.get("code") or ""
                            upd["language"] = ev.get("lang") or ""
                        emit(upd)
                    elif t == "tool_end":
                        emit({"type": "tool_end", "id": ev.get("id"), "name": ev.get("name"),
                              "label": ev.get("label") or ev.get("name"),
                              "output": ev.get("output") or "", "status": ev.get("status") or "ok",
                              "code": ev.get("code") or "", "language": ev.get("lang") or ""})
                    elif t in ("artifact", "present"):
                        path = ev.get("path") or ""
                        state = ev.get("state") or ("present" if t == "present" else "writing")
                        code = ev.get("code") or ""
                        key = (state, len(code))
                        prev = art_state.get(path)
                        if prev == key:
                            continue
                        is_update = bool(prev) or t == "present" or state in ("done", "editing")
                        art_state[path] = key
                        emit({"type": "artifact", "title": ev.get("title") or state,
                              "lang": ev.get("lang") or "html", "code": code, "path": path,
                              "update": is_update})
                    elif t == "error":
                        emit({"type": "error", "message": str(ev.get("message") or "Arena error")})
                    elif t == "done":
                        emit({"type": "done", "model": "arena-agent", "seconds": round(time.time() - started, 1)})
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:300]
            emit({"type": "error", "message": "Arena proxy error %s: %s" % (e.code, body)})
        except Exception as e:
            emit({"type": "error", "message": "Could not reach the Arena proxy on %s: %s" % (ARENA_PROXY, e)})

    def _deepseek_chat(self, req, model):
        message = str(req.get("message") or "").strip()
        file_ctx = str(req.get("file_context") or "").strip()
        if file_ctx:
            message += "\n\n[Attached files]\n" + file_ctx[:12000]
        msgs = [{"role": "system", "content": system_prompt(DEEPSEEK_SYSTEM, req)}]
        for m in req.get("history", [])[-14:]:
            if m.get("role") in ("user", "assistant") and str(m.get("content", "")).strip():
                msgs.append({"role": m["role"], "content": str(m["content"])})
        if not message:
            message = "Hello"
        msgs.append({"role": "user", "content": message})
        payload = {"model": model, "messages": msgs, "stream": True}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()

        def emit(ev):
            data = ("data: " + json.dumps(ev, ensure_ascii=False) + "\n\n").encode("utf-8")
            try:
                self.wfile.write(data)
                self.wfile.flush()
            except Exception:
                pass

        emit({"type": "status", "text": "Connecting to DeepSeek…"})
        started = time.time()
        think_open = False
        try:
            r = urllib.request.Request(
                DEEPSEEK_PROXY + "/v1/chat/completions",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "Authorization": "Bearer anything"},
            )
            with urllib.request.urlopen(r, timeout=600) as resp:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data: "):
                        continue
                    data = line[6:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        obj = json.loads(data)
                    except Exception:
                        continue
                    if "error" in obj:
                        err = obj["error"]
                        emit({"type": "error", "message": str(err.get("message") if isinstance(err, dict) else err)})
                        return
                    choices = obj.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    rc = delta.get("reasoning_content") or ""
                    if rc:
                        if not think_open:
                            emit({"type": "thinking_start"})
                            think_open = True
                        emit({"type": "thinking", "delta": rc})
                    c = delta.get("content") or ""
                    if c:
                        emit({"type": "text", "delta": c})
            if think_open:
                emit({"type": "thinking_end", "seconds": max(1, int(round(time.time() - started)))})
            emit({"type": "done", "model": model, "seconds": round(time.time() - started, 1)})
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:300]
            emit({"type": "error", "message": "DeepSeek proxy error %s: %s" % (e.code, body)})
        except Exception as e:
            emit({"type": "error", "message": "Could not reach the DeepSeek proxy on %s: %s" % (DEEPSEEK_PROXY, e)})

    def _handle_save(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(length) or b"{}")
            name = safe_name(req.get("name"))
            ensure_workspace()
            p = os.path.join(WORKSPACE, name)
            if "text" in req:
                with open(p, "w", encoding="utf-8") as f:
                    f.write(str(req.get("text") or ""))
            elif "data_b64" in req:
                with open(p, "wb") as f:
                    f.write(base64.b64decode(req.get("data_b64") or ""))
            self._json(200, {"ok": True, "name": name})
        except Exception as e:
            self._json(500, {"error": str(e)})

    def _handle_delete(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(length) or b"{}")
            name = safe_name(req.get("name"))
            p = os.path.join(WORKSPACE, name)
            if os.path.isfile(p):
                os.remove(p)
            self._json(200, {"ok": True})
        except Exception as e:
            self._json(500, {"error": str(e)})


if __name__ == "__main__":
    print("Claudia: http://127.0.0.1:%d  (proxy: %s)" % (PORT, PROXY), flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
