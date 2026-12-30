import type { ToolDef } from "./tools";
import type { Config } from "./types";

export type ToolCall = { id: string; name: string; input: Record<string, unknown>; parseError?: boolean };
export type ToolResult = { id: string; output: string; isError: boolean };
export type Callbacks = {
  onText: (d: string) => void;
  onThinking: (d: string) => void;
  onToolStart: (id: string, name: string) => void;
};
export type Session = {
  step: (cb: Callbacks, signal: AbortSignal) => Promise<ToolCall[]>;
  addResults: (results: ToolResult[]) => void;
};
export type SessionOptions = {
  model: string;
  system: string;
  history: { role: "user" | "assistant"; content: string }[];
  tools: ToolDef[];
};

export function providerConfig() {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.CLAUDIA_API_KEY || process.env.NVAPI_KEY || process.env.OPENAI_API_KEY;
  const base = process.env.CLAUDIA_BASE?.replace(/\/+$/, "");
  const model = process.env.CLAUDIA_MODEL ?? "";
  if (anthropicKey)
    return {
      provider: "anthropic" as const,
      key: anthropicKey,
      base: (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, ""),
      model,
    };
  if (openaiKey || base)
    return {
      provider: "openai" as const,
      key: openaiKey || "local",
      base: base || (process.env.OPENAI_API_KEY ? "https://api.openai.com/v1" : "https://integrate.api.nvidia.com/v1"),
      model,
    };
  return { provider: "demo" as const, key: "", base: "", model: "claudia-demo" };
}

const authHeaders = (c: ReturnType<typeof providerConfig>): Record<string, string> =>
  c.provider === "anthropic"
    ? { "x-api-key": c.key, "anthropic-version": "2023-06-01" }
    : { Authorization: `Bearer ${c.key}` };

export async function loadModels(): Promise<Omit<Config, "protected">> {
  const c = providerConfig();
  if (c.provider === "demo") return { provider: "demo", models: ["claudia-demo"], defaultModel: "claudia-demo" };
  let models: string[] = [];
  let error: string | undefined;
  try {
    const url = c.provider === "anthropic" ? `${c.base}/v1/models?limit=100` : `${c.base}/models`;
    const res = await fetch(url, { headers: authHeaders(c), signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { data?: { id: string }[] };
    models = (data.data ?? []).map((m) => m.id).filter(Boolean);
  } catch (e) {
    error = `Could not list models: ${e instanceof Error ? e.message : e}`;
  }
  if (c.model && !models.includes(c.model)) models.unshift(c.model);
  return { provider: c.provider, models, defaultModel: c.model || models[0] || "", error };
}

async function* sse(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  if (!res.ok || !res.body) throw new Error(`Model API error ${res.status}: ${(await res.text()).slice(0, 400)}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      if (data) yield JSON.parse(data);
    }
    if (done) return;
  }
}

function parseArgs(id: string, name: string, json: string): ToolCall {
  try {
    return { id, name, input: json.trim() ? JSON.parse(json) : {} };
  } catch {
    return { id, name, input: {}, parseError: true };
  }
}

function anthropicSession(o: SessionOptions): Session {
  const c = providerConfig();
  const messages: { role: string; content: unknown }[] = [...o.history];
  return {
    async step(cb, signal) {
      const blocks: Record<string, unknown>[] = [];
      const json: string[] = [];
      const body = {
        model: o.model,
        max_tokens: 16000,
        system: o.system,
        messages,
        stream: true,
        ...(o.tools.length && {
          tools: o.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        }),
      };
      for await (const ev of sse(`${c.base}/v1/messages`, authHeaders(c), body, signal)) {
        if (ev.type === "error") throw new Error(ev.error?.message ?? "Model stream error");
        if (ev.type === "content_block_start") {
          blocks[ev.index] = { ...ev.content_block };
          json[ev.index] = "";
          if (ev.content_block.type === "tool_use") cb.onToolStart(ev.content_block.id, ev.content_block.name);
        }
        if (ev.type === "content_block_delta") {
          const b = blocks[ev.index];
          const d = ev.delta;
          if (d.type === "text_delta") {
            b.text = String(b.text ?? "") + d.text;
            cb.onText(d.text);
          } else if (d.type === "thinking_delta") {
            b.thinking = String(b.thinking ?? "") + d.thinking;
            cb.onThinking(d.thinking);
          } else if (d.type === "signature_delta") b.signature = d.signature;
          else if (d.type === "input_json_delta") json[ev.index] += d.partial_json;
        }
      }
      const calls: ToolCall[] = [];
      blocks.forEach((b, i) => {
        if (b.type !== "tool_use") return;
        const call = parseArgs(String(b.id), String(b.name), json[i]);
        b.input = call.input;
        calls.push(call);
      });
      const content = blocks.filter((b) => b && !(b.type === "text" && !b.text));
      if (content.length) messages.push({ role: "assistant", content });
      return calls;
    },
    addResults(results) {
      messages.push({
        role: "user",
        content: results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.output, is_error: r.isError })),
      });
    },
  };
}

function openaiSession(o: SessionOptions): Session {
  const c = providerConfig();
  const messages: Record<string, unknown>[] = [{ role: "system", content: o.system }, ...o.history];
  return {
    async step(cb, signal) {
      let text = "";
      const calls: { id: string; name: string; args: string }[] = [];
      const body = {
        model: o.model,
        messages,
        stream: true,
        max_tokens: 8192,
        ...(o.tools.length && { tools: o.tools.map((t) => ({ type: "function", function: t })) }),
      };
      for await (const ev of sse(`${c.base}/chat/completions`, authHeaders(c), body, signal)) {
        if (ev.error) throw new Error(ev.error.message ?? "Model stream error");
        const d = ev.choices?.[0]?.delta;
        if (!d) continue;
        if (d.reasoning_content) cb.onThinking(d.reasoning_content);
        if (d.content) {
          text += d.content;
          cb.onText(d.content);
        }
        for (const t of d.tool_calls ?? []) {
          const i = t.index ?? 0;
          calls[i] ??= { id: t.id || `call_${Date.now()}_${i}`, name: "", args: "" };
          if (t.function?.name && !calls[i].name) {
            calls[i].name = t.function.name;
            cb.onToolStart(calls[i].id, calls[i].name);
          }
          calls[i].args += t.function?.arguments ?? "";
        }
      }
      const list = calls.filter(Boolean);
      const parsed = list.map((t) => parseArgs(t.id, t.name, t.args));
      messages.push({
        role: "assistant",
        content: text || null,
        ...(list.length && {
          tool_calls: list.map((t, i) => ({
            id: t.id,
            type: "function",
            function: { name: t.name, arguments: JSON.stringify(parsed[i].input) },
          })),
        }),
      });
      return parsed;
    },
    addResults(results) {
      for (const r of results) messages.push({ role: "tool", tool_call_id: r.id, content: r.output });
    },
  };
}

export function createSession(o: SessionOptions): Session {
  return providerConfig().provider === "anthropic" ? anthropicSession(o) : openaiSession(o);
}
