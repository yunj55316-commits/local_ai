import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import {
  addSceneObjects,
  clearScene,
  deleteFile,
  getFile,
  getSetting,
  listFiles,
  listScene,
  removeSceneObjects,
  saveFile,
  setSetting,
} from "./store";
import { SHAPES, type Mode, type PlanItem, type StreamEvent } from "./types";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });

export const TOOLS: ToolDef[] = [
  {
    name: "update_plan",
    description: "Show your task list on the whiteboard. Send the whole list each time.",
    parameters: obj(
      {
        items: {
          type: "array",
          items: obj({ text: str("step"), status: { type: "string", enum: ["pending", "active", "done"] } }, ["text", "status"]),
        },
      },
      ["items"],
    ),
  },
  { name: "list_files", description: "List workspace files.", parameters: obj({}) },
  { name: "read_file", description: "Read a workspace file.", parameters: obj({ name: str("file name") }, ["name"]) },
  {
    name: "write_file",
    description: "Create or overwrite a workspace file. HTML, SVG and Markdown files get a live preview.",
    parameters: obj({ name: str("file name, e.g. index.html"), content: str("full file content") }, ["name", "content"]),
  },
  {
    name: "edit_file",
    description: "Replace one exact, unique piece of text in a workspace file.",
    parameters: obj({ name: str("file name"), old_text: str("exact text"), new_text: str("replacement") }, ["name", "old_text", "new_text"]),
  },
  { name: "delete_file", description: "Delete a workspace file.", parameters: obj({ name: str("file name") }, ["name"]) },
  {
    name: "run_javascript",
    description:
      "Run JavaScript in an isolated sandbox (no network, no files, no DOM, 3 second limit). Returns console.log output and the last expression.",
    parameters: obj({ code: str("JavaScript source") }, ["code"]),
  },
  {
    name: "scene_add",
    description:
      "Build objects on the 3D build pad next to you. x and z range from -3 to 3, y is height above the floor (0 = on the floor). Reusing a name replaces that object.",
    parameters: obj(
      {
        objects: {
          type: "array",
          items: obj(
            {
              name: str("unique name"),
              shape: { type: "string", enum: [...SHAPES] },
              color: str("hex colour"),
              position: { type: "array", items: { type: "number" }, description: "[x, y, z]" },
              scale: { type: "number" },
              spin: { type: "boolean" },
            },
            ["name", "shape"],
          ),
        },
      },
      ["objects"],
    ),
  },
  { name: "scene_list", description: "List objects on the build pad.", parameters: obj({}) },
  { name: "scene_remove", description: "Remove objects from the build pad.", parameters: obj({ names: { type: "array", items: { type: "string" } } }, ["names"]) },
  { name: "scene_clear", description: "Remove everything from the build pad.", parameters: obj({}) },
  { name: "remember", description: "Save a short long-term note about the user or project.", parameters: obj({ note: str("note") }, ["note"]) },
];

const READ_ONLY = new Set(["update_plan", "list_files", "read_file", "scene_list"]);

export function toolsFor(mode: Mode) {
  if (mode === "chat") return [];
  return mode === "plan" ? TOOLS.filter((t) => READ_ONLY.has(t.name)) : TOOLS;
}

async function runJs(code: string) {
  const quickjs = await getQuickJS();
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(32 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 3000));
  const vm = runtime.newContext();
  const logs: string[] = [];
  let size = 0;
  try {
    const log = vm.newFunction("log", (...args) => {
      if (size > 8000) return;
      const line = args.map((a) => {
        const v = vm.dump(a);
        return typeof v === "string" ? v : JSON.stringify(v);
      });
      logs.push(line.join(" ").slice(0, 2000));
      size += logs[logs.length - 1].length;
    });
    const consoleObj = vm.newObject();
    for (const m of ["log", "info", "warn", "error"]) vm.setProp(consoleObj, m, log);
    vm.setProp(vm.global, "console", consoleObj);
    consoleObj.dispose();
    log.dispose();
    const result = vm.evalCode(code);
    if (result.error) {
      const err = vm.dump(result.error);
      result.error.dispose();
      throw new Error([...logs, `${err?.name ?? "Error"}: ${err?.message ?? String(err)}`].join("\n"));
    }
    const value = vm.dump(result.value);
    result.value.dispose();
    if (value !== undefined) logs.push("→ " + JSON.stringify(value));
    return logs.join("\n").slice(0, 8000) || "(no output)";
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

export async function runTool(
  name: string,
  input: Record<string, unknown>,
  mode: Mode,
  emit: (e: StreamEvent) => void,
): Promise<string> {
  if (!toolsFor(mode).some((t) => t.name === name)) throw new Error(`Tool ${name} is not available in ${mode} mode`);
  const s = (k: string) => {
    if (typeof input[k] !== "string") throw new Error(`Missing argument: ${k}`);
    return input[k] as string;
  };
  switch (name) {
    case "update_plan": {
      const items = (Array.isArray(input.items) ? input.items : []).slice(0, 20) as PlanItem[];
      await setSetting("plan", JSON.stringify(items));
      emit({ type: "plan", items });
      return "Plan updated";
    }
    case "list_files": {
      const all = await listFiles();
      return all.map((f) => `${f.name} (${f.content.length} chars, v${f.version})`).join("\n") || "The workspace is empty";
    }
    case "read_file": {
      const f = await getFile(s("name"));
      if (!f) throw new Error("File not found");
      return f.content.slice(0, 40_000);
    }
    case "write_file": {
      const f = await saveFile(s("name"), s("content"));
      emit({ type: "files" });
      return `Saved ${f.name} (v${f.version}, ${f.content.split("\n").length} lines)`;
    }
    case "edit_file": {
      const f = await getFile(s("name"));
      if (!f) throw new Error("File not found");
      const parts = f.content.split(s("old_text"));
      if (!s("old_text") || parts.length !== 2) throw new Error(`old_text must match exactly once (matched ${Math.max(0, parts.length - 1)})`);
      const saved = await saveFile(f.name, parts.join(s("new_text")));
      emit({ type: "files" });
      return `Updated ${saved.name} to v${saved.version}`;
    }
    case "delete_file": {
      if (!(await deleteFile(s("name")))) throw new Error("File not found");
      emit({ type: "files" });
      return "Deleted";
    }
    case "run_javascript":
      return runJs(s("code"));
    case "scene_add": {
      const names = await addSceneObjects(input.objects);
      emit({ type: "scene" });
      return `Placed: ${names.join(", ")}`;
    }
    case "scene_list":
      return JSON.stringify(await listScene());
    case "scene_remove": {
      const n = await removeSceneObjects((Array.isArray(input.names) ? input.names : []).map(String));
      emit({ type: "scene" });
      return `Removed ${n} object(s)`;
    }
    case "scene_clear":
      await clearScene();
      emit({ type: "scene" });
      return "Build pad cleared";
    case "remember": {
      const memory = await getSetting("memory");
      await setSetting("memory", `${memory}\n- ${s("note").slice(0, 300)}`.trim().slice(-4000));
      return "Saved to memory";
    }
    default:
      throw new Error("Unknown tool");
  }
}
