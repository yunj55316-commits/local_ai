import type { Session, SessionOptions, ToolCall, ToolResult } from "./llm";

/** Scripted offline stand-in used when no API key is configured. It drives the real tools. */

type Step = { say?: string; call?: [string, Record<string, unknown>] };

const plan = (labels: string[], done: number): Step => ({
  call: [
    "update_plan",
    { items: labels.map((text, i) => ({ text, status: i < done ? "done" : i === done ? "active" : "pending" })) },
  ],
});

const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Claudia's starter page</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui;background:#1f1b24;color:#fff}
  main{text-align:center;padding:2rem}
  button{font:inherit;padding:.7rem 1.4rem;border:0;border-radius:999px;background:#d97757;color:#fff;cursor:pointer}
</style>
<main>
  <h1>Hello from Claudia ✨</h1>
  <p>This page was written to your workspace.</p>
  <button onclick="this.textContent='Clicked ' + (++n) + ' times'">Click me</button>
</main>
<script>let n = 0</script>
</html>`;

function sceneObjects(prompt: string) {
  if (/space|rocket|planet/i.test(prompt))
    return [
      { name: "rocket", shape: "rocket", color: "#e8e6e3", position: [0, 0, 0], scale: 1.6 },
      { name: "planet", shape: "sphere", color: "#785ee8", position: [-2, 2.4, -1.5], scale: 1.4, spin: true },
      { name: "ring", shape: "torus", color: "#f2c46d", position: [-2, 2.4, -1.5], scale: 2, spin: true },
      { name: "moon", shape: "sphere", color: "#b9b5ae", position: [2.2, 3, -1], scale: 0.6 },
      { name: "star-a", shape: "crystal", color: "#ffe08a", position: [2, 1.8, 1.5], scale: 0.35, spin: true },
      { name: "star-b", shape: "crystal", color: "#ffe08a", position: [-2.4, 1.4, 1.8], scale: 0.3, spin: true },
    ];
  return [
    { name: "cottage", shape: "house", color: "#d97757", position: [0, 0, -0.6], scale: 1.3 },
    { name: "oak", shape: "tree", color: "#5c9e6b", position: [-2, 0, -1.6], scale: 1.3 },
    { name: "pine", shape: "tree", color: "#3f7d55", position: [2.1, 0, -1], scale: 1.1 },
    { name: "bush", shape: "sphere", color: "#6fb27a", position: [-1.6, 0, 1], scale: 0.6 },
    { name: "lantern", shape: "lamp", color: "#ffd27a", position: [1.3, 0, 1.3], scale: 1 },
    { name: "gem", shape: "crystal", color: "#7ab8ff", position: [0, 2.6, 0], scale: 0.5, spin: true },
  ];
}

function script(prompt: string): Step[] {
  const remember = prompt.match(/^\s*(?:remember|#)\s*(.+)/i);
  if (remember) return [{ call: ["remember", { note: remember[1] }] }, { say: "Got it, that's saved in my memory." }];
  if (/scene|3d|garden|village|forest|space|rocket|planet|build me a world/i.test(prompt)) {
    const steps = ["Clear the build pad", "Place the objects", "Check the result"];
    return [
      { say: "Ooh, a building job. Let me plan it on the whiteboard." },
      plan(steps, 0),
      { call: ["scene_clear", {}] },
      plan(steps, 1),
      { call: ["scene_add", { objects: sceneObjects(prompt) }] },
      plan(steps, 2),
      { call: ["scene_list", {}] },
      plan(steps, 3),
      { say: "Done! Your scene is on the build pad. Drag to orbit around it." },
    ];
  }
  if (/website|web page|landing|html|page/i.test(prompt)) {
    const steps = ["Write index.html", "Verify the file"];
    return [
      plan(steps, 0),
      { call: ["write_file", { name: "index.html", content: PAGE }] },
      plan(steps, 1),
      { call: ["list_files", {}] },
      plan(steps, 2),
      { say: "I saved `index.html`. Open the **Preview** tab to try it." },
    ];
  }
  if (/run|code|calculate|fibonacci|prime|javascript/i.test(prompt))
    return [
      { say: "Let me run that in my sandbox." },
      {
        call: [
          "run_javascript",
          { code: "const primes=[];for(let n=2;primes.length<20;n++)if(primes.every(p=>n%p))primes.push(n);console.log(primes.join(', '))" },
        ],
      },
      { say: "Those are the first 20 primes, computed just now in the sandbox." },
    ];
  if (/files?|workspace|list/i.test(prompt)) return [{ call: ["list_files", {}] }, { say: "That's what's in the workspace right now." }];
  return [
    {
      say: "Hi, I'm Claudia 👋\n\nI'm in **demo mode** because no model API key is set, so I only follow a few scripts. The tools and the 3D workspace are real, though. Try:\n\n- `Build a 3D garden scene`\n- `Make me a website`\n- `Run some code`\n\nTo give me a real brain, set `ANTHROPIC_API_KEY` (Claude) or `CLAUDIA_API_KEY` + `CLAUDIA_BASE` (any OpenAI-compatible API).",
    },
  ];
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), reject(new Error("aborted"))), { once: true });
  });

export function demoSession(o: SessionOptions): Session {
  const prompt = o.history[o.history.length - 1]?.content.split("\n\n[Attached")[0] ?? "";
  const allowed = new Set(o.tools.map((t) => t.name));
  const steps = script(prompt);
  if (steps.some((s) => s.call && !allowed.has(s.call[0])))
    steps.splice(0, steps.length, { say: "I'd need **Agent** mode to do that in demo mode. Switch modes under the message box and ask again." });
  let i = 0;
  let failed = "";
  return {
    async step(cb, signal) {
      while (i < steps.length) {
        const s = steps[i++];
        if (s.say) {
          const say = failed && i === steps.length ? `Something failed: ${failed}` : s.say;
          for (const word of say.split(/(?<=\s)/)) {
            await sleep(18, signal);
            cb.onText(word);
          }
          cb.onText("\n\n");
        }
        if (s.call) {
          const call: ToolCall = { id: `demo_${Date.now()}_${i}`, name: s.call[0], input: s.call[1] };
          cb.onToolStart(call.id, call.name);
          await sleep(call.name === "update_plan" ? 700 : 1800, signal);
          return [call];
        }
      }
      return [];
    },
    addResults(results: ToolResult[]) {
      failed = results.find((r) => r.isError)?.output ?? failed;
    },
  };
}
