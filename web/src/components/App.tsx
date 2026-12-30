"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, download, password, toolTitle } from "@/lib/client";
import type { ChatInfo, Config, FileInfo, Message, Mode, PlanItem, SceneObject, Segment, StreamEvent, ToolSegment } from "@/lib/types";
import Markdown from "./Markdown";
import type { Station } from "./Scene3D";
import Workspace, { previewable, type Tab } from "./Workspace";

const STATION: Record<string, Station> = {
  update_plan: "plan",
  remember: "plan",
  write_file: "desk",
  edit_file: "desk",
  delete_file: "desk",
  read_file: "library",
  list_files: "library",
  run_javascript: "terminal",
  scene_add: "build",
  scene_list: "build",
  scene_remove: "build",
  scene_clear: "build",
};

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "agent", label: "Agent", hint: "uses tools on its own" },
  { id: "plan", label: "Plan", hint: "reads and plans only" },
  { id: "chat", label: "Chat", hint: "just talk" },
];

const SUGGESTIONS = [
  "Build a 3D garden scene",
  "Make me a website with a click counter",
  "Run some code to find prime numbers",
  "Build a space scene with a rocket",
];

const COMMANDS = ["/new", "/agent", "/plan", "/chat", "/scene", "/files", "/memory", "/export", "/help"];

function Spark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="12" fill="#d97757" />
      <path d="M12 4.5l1.8 5.700 5.700 1.8-5.700 1.8-1.800 5.700-1.800-5.700-5.700-1.800 5.700-1.800z" fill="#fff" />
    </svg>
  );
}

function ToolRow({ tool, onClick }: { tool: ToolSegment; onClick: () => void }) {
  const icon = tool.status === "running" ? "◌" : tool.status === "ok" ? "✓" : "✕";
  return (
    <button onClick={onClick} className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-left text-sm hover:bg-hover">
      <span className={tool.status === "running" ? "animate-spin" : tool.status === "error" ? "text-red-500" : "text-clay"}>{icon}</span>
      <span className="truncate">{toolTitle(tool)}</span>
      <span className="ml-auto text-muted">›</span>
    </button>
  );
}

function Segments({ segments, onTool }: { segments: Segment[]; onTool: (t: ToolSegment) => void }) {
  return (
    <div className="space-y-2.5">
      {segments.map((s, i) =>
        s.type === "text" ? (
          <Markdown key={i} text={s.text} />
        ) : s.type === "thinking" ? (
          <details key={i} className="text-sm text-muted">
            <summary className="cursor-pointer">Thinking</summary>
            <p className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-3">{s.text}</p>
          </details>
        ) : (
          <ToolRow key={s.id} tool={s} onClick={() => onTool(s)} />
        ),
      )}
    </div>
  );
}

type Dialog = "settings" | "help" | null;

export default function App() {
  const [locked, setLocked] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [chats, setChats] = useState<ChatInfo[]>([]);
  const [query, setQuery] = useState("");
  const [chatId, setChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [live, setLive] = useState<Segment[] | null>(null);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [objects, setObjects] = useState<SceneObject[]>([]);
  const [plan, setPlan] = useState<PlanItem[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("agent");
  const [model, setModel] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const [panel, setPanel] = useState(false);
  const [tab, setTab] = useState<Tab>("scene");
  const [openName, setOpenName] = useState("");
  const [dark, setDark] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [listening, setListening] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [memory, setMemory] = useState("");
  const [instructions, setInstructions] = useState("");
  const [notice, setNotice] = useState("");

  const abort = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const chatRef = useRef<number | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const busy = live !== null;

  const toast = (t: string) => {
    setNotice(t);
    setTimeout(() => setNotice(""), 3000);
  };

  const loadWorkspace = useCallback(async () => {
    const res = await api("/api/workspace");
    if (!res.ok) return;
    const d = await res.json();
    setFiles(d.files);
    setObjects(d.objects);
    setPlan(d.plan);
  }, []);

  const loadChats = useCallback(async (q = "") => {
    const res = await api(`/api/chats?q=${encodeURIComponent(q)}`);
    if (res.ok) setChats((await res.json()).chats);
  }, []);

  const loadMessages = useCallback(async (id: number) => {
    const res = await api(`/api/chats?id=${id}`);
    if (res.ok && chatRef.current === id) setMessages((await res.json()).messages);
  }, []);

  const boot = useCallback(async () => {
    const res = await api("/api/settings");
    if (res.status === 401) return setLocked(true);
    if (!res.ok) return toast("Could not reach the server");
    const d = await res.json();
    setLocked(false);
    setConfig(d.config);
    setMemory(d.memory);
    setInstructions(d.instructions);
    const saved = localStorage.getItem("claudia-model");
    setModel(saved && d.config.models.includes(saved) ? saved : d.config.defaultModel);
    loadChats();
    loadWorkspace();
  }, [loadChats, loadWorkspace]);

  useEffect(() => {
    const isDark = (localStorage.getItem("claudia-theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
    setDark(isDark);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    if (window.innerWidth >= 768) setSidebar(true);
    if (window.innerWidth >= 1100) setPanel(true);
    boot();
  }, [boot]);

  useEffect(() => {
    if (stick.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, live]);

  useEffect(() => {
    const t = textarea.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 220)}px`;
  }, [input]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    localStorage.setItem("claudia-theme", next ? "dark" : "light");
  }

  function stop() {
    abort.current?.abort();
  }

  function openChat(id: number | null) {
    stop();
    chatRef.current = id;
    setChatId(id);
    setMessages([]);
    setLive(null);
    stick.current = true;
    if (id) loadMessages(id);
    if (window.innerWidth < 768) setSidebar(false);
  }

  function openTab(t: Tab) {
    setTab(t);
    setPanel(true);
  }

  function say(text: string) {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/```[\s\S]*?```/g, " code block ").replace(/[*_#`>]/g, ""));
    const voice = speechSynthesis.getVoices().find((v) => /female|samantha|zira|aria|jenny|victoria|karen/i.test(v.name));
    if (voice) u.voice = voice;
    u.pitch = 1.1;
    speechSynthesis.speak(u);
  }

  function listen() {
    type Rec = { lang: string; start: () => void; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onend: () => void };
    const w = window as unknown as Record<string, new () => Rec>;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return toast("Voice input isn't supported in this browser");
    const rec = new Ctor();
    rec.lang = navigator.language;
    rec.onresult = (e) => setInput((v) => `${v} ${e.results[0][0].transcript}`.trim());
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  }

  async function send(text: string, opts: { replaceFrom?: number; attachments?: string[] } = {}) {
    if (busyRef.current || !text.trim()) return;
    busyRef.current = true;
    const controller = new AbortController();
    abort.current = controller;
    const used = opts.attachments ?? attachments;
    const startChat = chatRef.current;
    let id = startChat;
    const segments: Segment[] = [];
    const current = () => !controller.signal.aborted && chatRef.current === id;
    const paint = () => current() && setLive(segments.map((s) => ({ ...s })));

    setInput("");
    setAttachments([]);
    setLive([]);
    stick.current = true;
    setMessages((m) => [
      ...(opts.replaceFrom ? m.filter((x) => x.id < opts.replaceFrom!) : m),
      { id: -1, role: "user", content: text, segments: [], attachments: used, feedback: 0 },
    ]);

    try {
      const res = await api("/api/chat", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ chatId: startChat, message: text, attachments: used, model, mode, replaceFrom: opts.replaceFrom }),
      });
      if (res.status === 401) setLocked(true);
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? `Request failed (${res.status})`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const tool = (tid: string) => segments.find((s): s is ToolSegment => s.type === "tool" && s.id === tid);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const raw of events) {
          const e = JSON.parse(raw.slice(6)) as StreamEvent;
          if (e.type === "start") {
            id = e.chatId;
            if (!controller.signal.aborted && chatRef.current === startChat) {
              chatRef.current = id;
              setChatId(id);
              setMessages((m) => m.map((x) => (x.id === -1 ? { ...x, id: e.userMessageId } : x)));
              loadChats(query);
            }
          } else if (e.type === "text" || e.type === "thinking") {
            const last = segments[segments.length - 1];
            if (last?.type === e.type) last.text += e.delta;
            else segments.push({ type: e.type, text: e.delta });
          } else if (e.type === "tool_start") {
            segments.push({ type: "tool", id: e.id, name: e.name, input: {}, output: "", status: "running" });
          } else if (e.type === "tool_input") {
            const t = tool(e.id);
            if (t) t.input = e.input;
          } else if (e.type === "tool_end") {
            const t = tool(e.id);
            if (t) {
              t.output = e.output;
              t.status = e.status;
              if (e.status === "ok" && typeof t.input.name === "string" && /^(write|edit)_file$/.test(t.name)) {
                setOpenName(t.input.name);
                if (previewable(t.input.name) && window.innerWidth >= 1100) setTimeout(() => openTab("preview"), 1200);
              }
            }
          } else if (e.type === "files" || e.type === "scene") loadWorkspace();
          else if (e.type === "plan") setPlan(e.items);
          paint();
        }
      }
      if (speak && current()) say(segments.map((s) => (s.type === "text" ? s.text : "")).join(" "));
    } catch (err) {
      if (!controller.signal.aborted) toast(err instanceof Error ? err.message : "Something went wrong");
    }

    // give the server a moment to store a stopped reply
    if (controller.signal.aborted) await new Promise((r) => setTimeout(r, 600));
    busyRef.current = false;
    if (chatRef.current === id && id) await loadMessages(id);
    setLive(null);
    loadChats(query);
    loadWorkspace();
  }

  function command(cmd: string) {
    setInput("");
    if (cmd === "/new") openChat(null);
    else if (cmd === "/agent" || cmd === "/plan" || cmd === "/chat") setMode(cmd.slice(1) as Mode);
    else if (cmd === "/scene") openTab("scene");
    else if (cmd === "/files") openTab("files");
    else if (cmd === "/memory") setDialog("settings");
    else if (cmd === "/export") exportChat();
    else setDialog("help");
  }

  function exportChat() {
    if (!messages.length) return toast("Nothing to export yet");
    download("claudia-chat.md", messages.map((m) => `## ${m.role === "user" ? "You" : "Claudia"}\n\n${m.content}`).join("\n\n"));
  }

  function submit() {
    const text = input.trim();
    if (COMMANDS.includes(text)) return command(text);
    send(text);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDialog(null);
        abort.current?.abort();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSidebar(true);
        setTimeout(() => document.getElementById("chat-search")?.focus(), 50);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function patchChat(body: object) {
    await api("/api/chats", { method: "PATCH", body: JSON.stringify(body) });
    loadChats(query);
  }

  const lastTools = live ?? [];
  const running = [...lastTools].reverse().find((s): s is ToolSegment => s.type === "tool" && s.status === "running");
  const allTools = [...messages.flatMap((m) => m.segments), ...lastTools].filter((s): s is ToolSegment => s.type === "tool");
  const station: Station = running ? (STATION[running.name] ?? "think") : busy ? "think" : "idle";
  const bubble = running ? `${toolTitle(running)}…` : busy ? "Thinking…" : input ? "I'm listening ✨" : "Hi! I'm Claudia";
  const writing = [...allTools].reverse().find((t) => typeof t.input.content === "string");
  const shown = files.find((f) => f.name === (writing?.input.name ?? openName)) ?? files[0];
  const ran = [...allTools].reverse().find((t) => t.name === "run_javascript" && t.output);
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");

  if (locked)
    return (
      <form
        className="mx-auto flex h-dvh max-w-xs flex-col justify-center gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          password.set(String(new FormData(e.currentTarget).get("pw")));
          boot();
        }}
      >
        <div className="flex items-center gap-2 font-serif text-2xl">
          <Spark /> Claudia
        </div>
        <input name="pw" type="password" className="field" placeholder="Password" autoFocus />
        <button className="btn-primary">Unlock</button>
      </form>
    );

  const composer = (
    <div className="w-full">
      {input.startsWith("/") && !input.includes(" ") && (
        <div className="mb-1 flex flex-wrap gap-1">
          {COMMANDS.filter((c) => c.startsWith(input)).map((c) => (
            <button key={c} className="btn border border-line bg-card" onClick={() => command(c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="rounded-2xl border border-line bg-card p-2 shadow-sm focus-within:border-clay/60">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1 px-1 pb-1">
            {attachments.map((a) => (
              <button key={a} className="btn border border-line !text-xs" onClick={() => setAttachments((x) => x.filter((y) => y !== a))}>
                📄 {a} ✕
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={textarea}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="Ask Claudia anything, or type / for commands"
          className="w-full resize-none bg-transparent px-2 py-1.5 outline-none"
        />
        <div className="flex flex-wrap items-center gap-1">
          <button className="btn" title="Attach text files" onClick={() => fileInput.current?.click()}>
            ＋
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={async (e) => {
              for (const f of Array.from(e.target.files ?? [])) {
                const res = await api("/api/workspace", { method: "POST", body: JSON.stringify({ name: f.name, content: await f.text() }) });
                const d = await res.json();
                if (res.ok) setAttachments((a) => [...new Set([...a, d.file.name as string])]);
                else toast(d.error);
              }
              e.target.value = "";
              loadWorkspace();
            }}
          />
          <select aria-label="Mode" title={MODES.find((m) => m.id === mode)?.hint} className="btn bg-card" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            {MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Model"
            className="btn ml-auto min-w-0 max-w-40 truncate bg-card text-muted"
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              localStorage.setItem("claudia-model", e.target.value);
            }}
          >
            {config?.models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <button className={`btn ${listening ? "text-red-500" : ""}`} title="Voice input" onClick={listen}>
            🎙
          </button>
          {busy ? (
            <button className="btn-primary" onClick={stop}>
              ■ Stop
            </button>
          ) : (
            <button className="btn-primary" disabled={!input.trim()} onClick={submit} aria-label="Send">
              ↑
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden">
      {sidebar && (
        <>
          <div className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={() => setSidebar(false)} />
          <aside className="fixed inset-y-0 left-0 z-30 flex w-64 shrink-0 flex-col border-r border-line bg-side md:static">
            <div className="flex items-center justify-between px-3 py-2.5">
              <span className="font-serif text-xl font-semibold">Claudia</span>
              <button className="btn" onClick={() => setSidebar(false)} aria-label="Hide sidebar">
                ⇤
              </button>
            </div>
            <div className="space-y-1 px-2">
              <button className="btn w-full !justify-start" onClick={() => openChat(null)}>
                <Spark size={18} /> New chat
              </button>
              <button className="btn w-full !justify-start" onClick={() => openTab("scene")}>
                🧊 3D workspace
              </button>
              <button className="btn w-full !justify-start" onClick={() => openTab("files")}>
                📚 Library
              </button>
              <input
                id="chat-search"
                className="field"
                placeholder="Search chats (Ctrl+K)"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  loadChats(e.target.value);
                }}
              />
            </div>
            <div className="mt-3 px-4 text-xs font-medium text-muted">Recents</div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
              {chats.map((c) => (
                <div key={c.id} className={`group flex items-center rounded-lg ${c.id === chatId ? "bg-hover" : "hover:bg-hover"}`}>
                  <button className="min-w-0 flex-1 cursor-pointer truncate px-2 py-1.5 text-left text-sm" onClick={() => openChat(c.id)}>
                    {c.starred && "★ "}
                    {c.title}
                  </button>
                  <div className={`${c.id === chatId ? "flex" : "hidden group-hover:flex"} text-xs text-muted`}>
                    <button className="cursor-pointer px-1" title="Star" onClick={() => patchChat({ id: c.id, starred: !c.starred })}>
                      {c.starred ? "★" : "☆"}
                    </button>
                    <button
                      className="cursor-pointer px-1"
                      title="Rename"
                      onClick={() => {
                        const title = prompt("Rename chat", c.title);
                        if (title) patchChat({ id: c.id, title });
                      }}
                    >
                      ✎
                    </button>
                    <button
                      className="cursor-pointer px-1.5"
                      title="Delete"
                      onClick={async () => {
                        if (!confirm(`Delete “${c.title}”?`)) return;
                        if (c.id === chatRef.current) openChat(null);
                        await api(`/api/chats?id=${c.id}`, { method: "DELETE" });
                        loadChats(query);
                      }}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
              {!chats.length && <p className="px-2 py-1 text-sm text-muted">{query ? "No matches" : "No chats yet"}</p>}
            </div>
            <div className="border-t border-line p-2">
              <button className="btn w-full !justify-start" onClick={() => setDialog("settings")}>
                ⚙ Memory & settings
              </button>
              <div className="px-2.5 pt-1 text-xs text-muted">Claudia web v3.3.0</div>
            </div>
          </aside>
        </>
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-1 px-2 py-2">
          {!sidebar && (
            <button className="btn" onClick={() => setSidebar(true)} aria-label="Show sidebar">
              ☰
            </button>
          )}
          <span className="truncate px-1 text-sm font-medium">{chats.find((c) => c.id === chatId)?.title}</span>
          <div className="ml-auto flex items-center gap-1">
            {config?.provider === "demo" && (
              <button className="rounded-full border border-clay/50 px-2.5 py-0.5 text-xs text-clay" onClick={() => setDialog("help")}>
                Demo mode
              </button>
            )}
            <button className="btn" title="Export chat" onClick={exportChat}>
              ⤓
            </button>
            <button className="btn" title="Theme" onClick={toggleTheme}>
              {dark ? "☀" : "☾"}
            </button>
            <button className={`btn ${panel ? "bg-hover" : ""}`} onClick={() => setPanel(!panel)}>
              🧊 <span className="hidden sm:inline">Workspace</span>
            </button>
          </div>
        </header>
        {config?.error && <div className="bg-red-500/15 px-3 py-1.5 text-sm">{config.error}</div>}

        {!messages.length && !busy ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-10">
            <h1 className="mb-6 flex items-center gap-3 text-center font-serif text-3xl">
              <Spark size={32} /> Hey, what are we making?
            </h1>
            <div className="w-full max-w-2xl">
              {composer}
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="btn border border-line bg-card !rounded-full" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div
              className="min-h-0 flex-1 overflow-y-auto"
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
            >
              <div className="mx-auto max-w-2xl space-y-6 px-4 py-4">
                {messages.map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="group flex flex-col items-end">
                      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-hover px-4 py-2.5">{m.content}</div>
                      {m.attachments.length > 0 && <div className="mt-1 text-xs text-muted">📎 {m.attachments.join(", ")}</div>}
                      {!busy && m.id > 0 && (
                        <button
                          className="mt-0.5 cursor-pointer text-xs text-muted opacity-60 group-hover:opacity-100"
                          onClick={() => {
                            const text = prompt("Edit message (later replies are replaced)", m.content);
                            if (text?.trim()) send(text, { replaceFrom: m.id, attachments: m.attachments });
                          }}
                        >
                          ✎ Edit
                        </button>
                      )}
                    </div>
                  ) : (
                    <div key={m.id}>
                      <Segments segments={m.segments} onTool={() => openTab("activity")} />
                      <div className="mt-1 flex text-muted">
                        <button className="btn" title="Copy" onClick={() => (navigator.clipboard?.writeText(m.content), toast("Copied"))}>
                          ⧉
                        </button>
                        <button className="btn" title="Read aloud" onClick={() => say(m.content)}>
                          🔊
                        </button>
                        {[1, -1].map((v) => (
                          <button
                            key={v}
                            className={`btn ${m.feedback === v ? "bg-hover" : ""}`}
                            title={v > 0 ? "Good response" : "Bad response"}
                            onClick={() => {
                              const feedback = m.feedback === v ? 0 : v;
                              setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, feedback } : x)));
                              api("/api/chats", { method: "PATCH", body: JSON.stringify({ messageId: m.id, feedback }) });
                            }}
                          >
                            {v > 0 ? "👍" : "👎"}
                          </button>
                        ))}
                        {!busy && m === lastAssistant && (
                          <button
                            className="btn"
                            title="Retry"
                            onClick={() => {
                              const user = [...messages].reverse().find((x) => x.role === "user" && x.id < m.id);
                              if (user) send(user.content, { replaceFrom: user.id, attachments: user.attachments });
                            }}
                          >
                            ↻
                          </button>
                        )}
                      </div>
                    </div>
                  ),
                )}
                {live && (
                  <div>
                    <Segments segments={live} onTool={() => openTab("activity")} />
                    <div className="mt-2 flex items-center gap-2 text-sm text-muted">
                      <span className="animate-pulse text-clay">✻</span> {bubble}
                    </div>
                  </div>
                )}
                <div ref={bottom} />
              </div>
            </div>
            <div className="mx-auto w-full max-w-2xl px-3 pb-2">
              {composer}
              <p className="pt-1 text-center text-xs text-muted">Claudia is an AI and can make mistakes.</p>
            </div>
          </>
        )}
      </main>

      <section
        className={`${panel ? "flex" : "hidden"} fixed inset-0 z-10 flex-col border-l border-line bg-side lg:static lg:w-[48%] lg:max-w-[820px]`}
      >
        {panel && (
          <Workspace
            tab={tab}
            setTab={setTab}
            openName={openName}
            setOpenName={setOpenName}
            tools={allTools}
            onChanged={loadWorkspace}
            onAttach={(n) => (setAttachments((a) => [...new Set([...a, n])]), toast(`Attached ${n}`))}
            onClose={() => setPanel(false)}
            scene={{
              station,
              bubble,
              objects,
              files,
              plan,
              screen: {
                title: String(writing?.input.name ?? shown?.name ?? "Claudia"),
                text: String(writing?.input.content ?? shown?.content ?? "Ready when you are."),
              },
              terminal: ran ? ran.output : "waiting…",
              dark,
            }}
          />
        )}
      </section>

      {dialog && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4" onClick={() => setDialog(null)}>
          <div className="max-h-full w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-line bg-bg p-5" onClick={(e) => e.stopPropagation()}>
            {dialog === "settings" ? (
              <>
                <h2 className="font-serif text-xl">Memory & settings</h2>
                <label className="block text-sm">
                  How should Claudia behave?
                  <textarea className="field mt-1" rows={4} maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
                </label>
                <label className="block text-sm">
                  What Claudia remembers
                  <textarea className="field mt-1" rows={5} maxLength={4000} value={memory} onChange={(e) => setMemory(e.target.value)} />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read replies aloud
                </label>
                {config && !config.protected && (
                  <p className="text-xs text-muted">No password set: anyone with the link can use this app. Set CLAUDIA_PASSWORD before sharing it.</p>
                )}
                <div className="flex justify-end gap-2">
                  <button className="btn" onClick={() => setDialog(null)}>
                    Close
                  </button>
                  <button
                    className="btn-primary"
                    onClick={async () => {
                      const res = await api("/api/settings", { method: "POST", body: JSON.stringify({ memory, instructions }) });
                      toast(res.ok ? "Saved" : "Could not save");
                      setDialog(null);
                    }}
                  >
                    Save
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 className="font-serif text-xl">Help</h2>
                <p className="text-sm">
                  Commands: <code>{COMMANDS.join(" ")}</code>. Ctrl+K searches chats, Esc stops a reply.
                </p>
                <p className="text-sm">
                  Demo mode follows a few scripts. For real answers set <code>ANTHROPIC_API_KEY</code>, or <code>CLAUDIA_API_KEY</code> with{" "}
                  <code>CLAUDIA_BASE</code> and <code>CLAUDIA_MODEL</code>, then restart.
                </p>
                <button className="btn-primary" onClick={() => setDialog(null)}>
                  Got it
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {notice && <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-neutral-900 px-4 py-2 text-sm text-white">{notice}</div>}
    </div>
  );
}
