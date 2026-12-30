"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { api, download, toolTitle } from "@/lib/client";
import type { FileInfo, ToolSegment } from "@/lib/types";
import type { SceneProps } from "./Scene3D";
import Markdown from "./Markdown";

const Scene3D = dynamic(() => import("./Scene3D"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-muted">Loading the studio…</div>,
});

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="grid h-full place-items-center p-6 text-center text-sm text-muted">
        The 3D view needs WebGL, which this browser couldn&apos;t start. Everything else still works.
      </div>
    ) : (
      this.props.children
    );
  }
}

export type Tab = "scene" | "files" | "preview" | "code" | "activity";

export const previewable = (name: string) => /\.(html?|svg|md)$/i.test(name);

/** Inline sibling CSS/JS files so multi-file pages work inside the sandboxed preview. */
function buildPreview(file: FileInfo, all: FileInfo[]) {
  const dir = file.name.includes("/") ? file.name.slice(0, file.name.lastIndexOf("/") + 1) : "";
  const find = (ref: string) => all.find((f) => f.name === dir + ref.replace(/^\.?\//, ""))?.content;
  return file.content
    .replace(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi, (m, ref) => {
      const css = find(ref);
      return css === undefined ? m : `<style>${css}</style>`;
    })
    .replace(/<script\b[^>]*src=["']([^"']+\.js)["'][^>]*>\s*<\/script>/gi, (m, ref) => {
      const js = find(ref);
      return js === undefined ? m : `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`;
    });
}

type Props = {
  tab: Tab;
  setTab: (t: Tab) => void;
  openName: string;
  setOpenName: (n: string) => void;
  scene: Omit<SceneProps, "onOpenFile" | "onTab">;
  tools: ToolSegment[];
  onChanged: () => void;
  onAttach: (name: string) => void;
  onClose: () => void;
};

export default function Workspace(props: Props) {
  const { tab, setTab, openName, setOpenName, scene, tools, onChanged } = props;
  const files = scene.files;
  const file = files.find((f) => f.name === openName) ?? files[0];
  const [draft, setDraft] = useState<{ name: string; text: string } | null>(null);
  const [versions, setVersions] = useState<{ version: number; content: string }[]>([]);
  const [error, setError] = useState("");
  const [run, setRun] = useState(0);
  const upload = useRef<HTMLInputElement>(null);
  const editing = draft && draft.name === file?.name ? draft : null;

  useEffect(() => {
    setVersions([]);
    if (!file || tab !== "code") return;
    let alive = true;
    api(`/api/workspace?versions=${file.id}`)
      .then((r) => (r.ok ? r.json() : { versions: [] }))
      .then((d) => alive && setVersions(d.versions));
    return () => {
      alive = false;
    };
  }, [file?.id, file?.version, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(name: string, content: string) {
    setError("");
    const res = await api("/api/workspace", { method: "POST", body: JSON.stringify({ name, content }) });
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Save failed");
    setDraft(null);
    onChanged();
  }

  async function remove(name: string) {
    if (!confirm(`Delete ${name}?`)) return;
    await api(`/api/workspace?name=${encodeURIComponent(name)}`, { method: "DELETE" });
    onChanged();
  }

  const open = (name: string) => {
    setOpenName(name);
    setTab(previewable(name) ? "preview" : "code");
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-side">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
        {(["scene", "files", "preview", "code", "activity"] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`btn capitalize ${tab === t ? "bg-hover font-medium" : "text-muted"}`}>
            {t === "scene" ? "3D scene" : t}
          </button>
        ))}
        <button className="btn ml-auto" onClick={props.onClose} aria-label="Close workspace">
          ✕
        </button>
      </div>
      {error && <div className="bg-red-500/15 px-3 py-1.5 text-sm">{error}</div>}

      <div className="relative min-h-0 flex-1">
        {/* the scene stays mounted so Claudia keeps her position */}
        <div className={tab === "scene" ? "h-full" : "invisible absolute inset-0"}>
          <SceneBoundary>
            <Scene3D {...scene} onOpenFile={open} onTab={setTab} />
          </SceneBoundary>
        </div>
        {tab === "scene" && (
          <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span>Drag to orbit · scroll to zoom · click a book to open it</span>
            {scene.objects.length > 0 && (
              <button
                className="btn border border-line bg-card !py-1 !text-xs"
                onClick={async () => {
                  await api("/api/workspace?scene=1", { method: "DELETE" });
                  onChanged();
                }}
              >
                Clear build pad
              </button>
            )}
          </div>
        )}

        {tab === "files" && (
          <div
            className="h-full overflow-y-auto p-3"
            onDragOver={(e) => e.preventDefault()}
            onDrop={async (e) => {
              e.preventDefault();
              for (const f of Array.from(e.dataTransfer.files)) await save(f.name, await f.text());
            }}
          >
            <div className="mb-3 flex gap-2">
              <button className="btn-primary" onClick={() => upload.current?.click()}>
                Upload
              </button>
              <button
                className="btn border border-line"
                onClick={() => {
                  const name = prompt("New file name", "notes.md")?.trim();
                  if (!name) return;
                  if (!files.some((f) => f.name === name)) save(name, "");
                  setOpenName(name);
                  setTab("code");
                }}
              >
                New file
              </button>
              <input
                ref={upload}
                type="file"
                multiple
                hidden
                onChange={async (e) => {
                  for (const f of Array.from(e.target.files ?? [])) await save(f.name, await f.text());
                  e.target.value = "";
                }}
              />
            </div>
            {!files.length && <p className="text-sm text-muted">No files yet. Ask Claudia to make one, or drop text files here.</p>}
            {files.map((f) => (
              <div key={f.id} className="mb-1.5 flex items-center gap-1 rounded-lg border border-line bg-card px-2 py-1">
                <button className="min-w-0 flex-1 cursor-pointer py-1 text-left" onClick={() => open(f.name)}>
                  <div className="truncate text-sm">{f.name}</div>
                  <div className="text-xs text-muted">
                    {(f.content.length / 1000).toFixed(1)} KB · v{f.version}
                  </div>
                </button>
                <button className="btn" title="Attach to message" onClick={() => props.onAttach(f.name)}>
                  📎
                </button>
                <button className="btn" title="Download" onClick={() => download(f.name, f.content)}>
                  ⬇
                </button>
                <button className="btn" title="Delete" onClick={() => remove(f.name)}>
                  🗑
                </button>
              </div>
            ))}
          </div>
        )}

        {(tab === "preview" || tab === "code") && (
          <div className="flex h-full flex-col">
            {!file ? (
              <p className="p-4 text-sm text-muted">Nothing to show yet.</p>
            ) : (
              <>
                <div className="flex items-center gap-1 border-b border-line px-2 py-1">
                  <select className="field min-w-0 flex-1 !py-1" value={file.name} onChange={(e) => setOpenName(e.target.value)}>
                    {files.map((f) => (
                      <option key={f.id}>{f.name}</option>
                    ))}
                  </select>
                  {tab === "preview" ? (
                    <button className="btn" onClick={() => setRun(run + 1)}>
                      Reload
                    </button>
                  ) : (
                    <>
                      {versions.length > 0 && (
                        <select
                          className="field !w-auto !py-1"
                          value=""
                          onChange={(e) => {
                            const v = versions.find((x) => x.version === Number(e.target.value));
                            if (v) setDraft({ name: file.name, text: v.content });
                          }}
                        >
                          <option value="">v{file.version}</option>
                          {versions.map((v) => (
                            <option key={v.version} value={v.version}>
                              load v{v.version}
                            </option>
                          ))}
                        </select>
                      )}
                      <button className="btn" onClick={() => navigator.clipboard?.writeText(editing?.text ?? file.content)}>
                        Copy
                      </button>
                      <button className="btn-primary" disabled={!editing} onClick={() => editing && save(file.name, editing.text)}>
                        Save
                      </button>
                    </>
                  )}
                  <button className="btn" title="Download" onClick={() => download(file.name, file.content)}>
                    ⬇
                  </button>
                </div>
                {tab === "code" ? (
                  <textarea
                    className="min-h-0 flex-1 resize-none bg-card p-3 font-mono text-[13px] leading-5 outline-none"
                    spellCheck={false}
                    value={editing?.text ?? file.content}
                    onChange={(e) => setDraft({ name: file.name, text: e.target.value })}
                  />
                ) : !previewable(file.name) ? (
                  <p className="p-4 text-sm text-muted">Preview works for HTML, SVG and Markdown files.</p>
                ) : /\.md$/i.test(file.name) ? (
                  <div className="min-h-0 flex-1 overflow-y-auto p-4">
                    <Markdown text={file.content} />
                  </div>
                ) : (
                  <iframe
                    key={`${file.id}-${file.version}-${run}`}
                    title="Preview"
                    sandbox="allow-scripts allow-modals"
                    className="min-h-0 flex-1 bg-white"
                    srcDoc={buildPreview(file, files)}
                  />
                )}
              </>
            )}
          </div>
        )}

        {tab === "activity" && (
          <div className="h-full overflow-y-auto p-3">
            {!tools.length && <p className="text-sm text-muted">Tool calls from this chat show up here.</p>}
            {tools.map((t) => (
              <div key={t.id} className="mb-2 rounded-lg border border-line bg-card p-2.5">
                <div className="flex justify-between gap-2 text-sm font-medium">
                  <span>{toolTitle(t)}</span>
                  <span className={t.status === "error" ? "text-red-500" : "text-muted"}>{t.status}</span>
                </div>
                {typeof t.input.code === "string" && <pre className="mt-1 max-h-40 overflow-auto text-xs">{t.input.code}</pre>}
                {t.output && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-xs text-muted">{t.output}</pre>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
