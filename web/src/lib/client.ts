import type { ToolSegment } from "./types";

export const password = {
  get: () => (typeof window === "undefined" ? "" : (localStorage.getItem("claudia-password") ?? "")),
  set: (v: string) => localStorage.setItem("claudia-password", v),
};

export function api(url: string, init: RequestInit = {}) {
  return fetch(url, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", "x-claudia-password": encodeURIComponent(password.get()), ...init.headers },
  });
}

export function download(name: string, content: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
  a.download = name.split("/").pop() || "file.txt";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function toolTitle(t: Pick<ToolSegment, "name" | "input">) {
  const i = t.input;
  const name = typeof i.name === "string" ? i.name : "";
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  switch (t.name) {
    case "update_plan":
      return "Updating the plan";
    case "list_files":
      return "Looking through the files";
    case "read_file":
      return `Reading ${name}`;
    case "write_file":
      return `Writing ${name || "a file"}`;
    case "edit_file":
      return `Editing ${name || "a file"}`;
    case "delete_file":
      return `Deleting ${name}`;
    case "run_javascript":
      return "Running JavaScript";
    case "scene_add":
      return `Building ${count(i.objects) || ""} object(s)`;
    case "scene_list":
      return "Checking the scene";
    case "scene_remove":
      return `Removing ${count(i.names) || ""} object(s)`;
    case "scene_clear":
      return "Clearing the build pad";
    case "remember":
      return "Saving a memory";
    default:
      return t.name;
  }
}
