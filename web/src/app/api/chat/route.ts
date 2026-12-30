import { and, asc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { chats, messages } from "@/db/schema";
import { guard } from "@/lib/auth";
import { demoSession } from "@/lib/demo";
import { createSession, loadModels, providerConfig, type ToolResult } from "@/lib/llm";
import { getFile, getSetting, listFiles } from "@/lib/store";
import { runTool, toolsFor } from "@/lib/tools";
import type { Mode, Segment, StreamEvent, ToolSegment } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PERSONA = `You are Claudia, a female AI assistant and coding agent with a warm, witty, upbeat personality. You talk like a capable friend: clear, concrete, a little playful, never long-winded.
You are an AI. Say so plainly if asked, and if asked what model you run on, give the model id below. Claudia is an independent project and is not affiliated with Anthropic.
You work inside a 3D studio. The user watches your avatar move as you use tools: the whiteboard is your plan, the desk is where you write files, the bookshelf is where you read, the terminal runs JavaScript, and the build pad is where scene objects appear.
Answer in Markdown.`;

const MODE_NOTES: Record<Mode, string> = {
  agent: "Agent mode: finish the task yourself with your tools. For multi-step work, keep the plan updated. Make websites as one self-contained HTML file.",
  plan: "Plan mode: you can only read. Investigate and propose a plan; do not claim to have changed anything.",
  chat: "Chat mode: you have no tools. Just talk.",
};

const MAX_STEPS = 24;

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as {
    chatId?: number;
    message?: string;
    attachments?: string[];
    model?: string;
    mode?: Mode;
    replaceFrom?: number;
  } | null;
  const text = body?.message?.trim().slice(0, 50_000);
  if (!body || !text) return Response.json({ error: "Message is required" }, { status: 400 });
  const mode: Mode = body.mode === "chat" || body.mode === "plan" ? body.mode : "agent";
  const attachments = (Array.isArray(body.attachments) ? body.attachments : []).map(String).slice(0, 8);

  let chat = body.chatId ? (await db.select().from(chats).where(eq(chats.id, body.chatId)))[0] : undefined;
  if (!chat) {
    const title = text.replace(/\s+/g, " ").slice(0, 48);
    [chat] = await db.insert(chats).values({ title }).returning();
  } else if (body.replaceFrom) {
    // retry / edit: drop that message and everything after it
    await db.delete(messages).where(and(eq(messages.chatId, chat.id), gte(messages.id, body.replaceFrom)));
  }
  const chatId = chat.id;
  const title = chat.title;
  const previous = await db.select().from(messages).where(eq(messages.chatId, chatId)).orderBy(asc(messages.id));
  const [userMessage] = await db
    .insert(messages)
    .values({ chatId, role: "user", content: text, attachments })
    .returning();

  let prompt = text;
  for (const name of attachments) {
    const f = await getFile(name).catch(() => undefined);
    if (f) prompt += `\n\n[Attached file: ${f.name}]\n${f.content.slice(0, 16_000)}`;
  }

  const history = previous.slice(-20).map((m) => {
    const used = m.segments.filter((s): s is ToolSegment => s.type === "tool").map((s) => s.name);
    const note = used.length ? `\n\n[Tools used: ${used.join(", ")}]` : "";
    return { role: m.role, content: (m.content + note).trim() || "(no reply)" };
  });
  // APIs expect the history to start with a user turn
  while (history[0]?.role === "assistant") history.shift();
  history.push({ role: "user", content: prompt });

  const [memory, instructions, fileList] = await Promise.all([getSetting("memory"), getSetting("instructions"), listFiles()]);
  const demo = providerConfig().provider === "demo";
  const model = demo ? "claudia-demo" : body.model || (await loadModels()).defaultModel;

  const system = [
    PERSONA,
    `Model id: ${model}. Today is ${new Date().toDateString()}.`,
    MODE_NOTES[mode],
    `Workspace files: ${fileList.map((f) => f.name).join(", ").slice(0, 2000) || "none"}`,
    instructions && `User's custom instructions:\n${instructions}`,
    memory && `Notes you saved earlier:\n${memory}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const emit = (e: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          abort.abort();
        }
      };
      const segments: Segment[] = [];
      const append = (type: "text" | "thinking", delta: string) => {
        const last = segments[segments.length - 1];
        if (last?.type === type) last.text += delta;
        else segments.push({ type, text: delta });
        emit({ type, delta });
      };
      const findTool = (id: string) => segments.find((s): s is ToolSegment => s.type === "tool" && s.id === id);
      const startTool = (id: string, name: string) => {
        if (findTool(id)) return;
        segments.push({ type: "tool", id, name, input: {}, output: "", status: "running" });
        emit({ type: "tool_start", id, name });
      };

      emit({ type: "start", chatId, title, userMessageId: userMessage.id });
      try {
        const options = { model, system, history, tools: toolsFor(mode) };
        const session = demo ? demoSession(options) : createSession(options);
        for (let step = 0; ; step++) {
          const calls = await session.step(
            { onText: (d) => append("text", d), onThinking: (d) => append("thinking", d), onToolStart: startTool },
            abort.signal,
          );
          if (!calls.length) break;
          const results: ToolResult[] = [];
          for (const call of calls) {
            abort.signal.throwIfAborted();
            startTool(call.id, call.name);
            const seg = findTool(call.id)!;
            seg.input = call.input;
            emit({ type: "tool_input", id: call.id, input: call.input });
            try {
              if (call.parseError) throw new Error("Tool arguments were not valid JSON (possibly cut off). Try smaller content.");
              seg.output = await runTool(call.name, call.input, mode, emit);
              seg.status = "ok";
            } catch (e) {
              seg.output = e instanceof Error ? e.message : String(e);
              seg.status = "error";
            }
            emit({ type: "tool_end", id: call.id, output: seg.output.slice(0, 6000), status: seg.status });
            results.push({ id: call.id, output: seg.output, isError: seg.status === "error" });
          }
          session.addResults(results);
          if (step >= MAX_STEPS) {
            append("text", "\n\n_I hit the step limit. Say “continue” and I'll keep going._");
            break;
          }
        }
      } catch (e) {
        if (!abort.signal.aborted) {
          const message = e instanceof Error ? e.message : String(e);
          append("text", `\n\n⚠️ ${message}`);
          emit({ type: "error", message });
        }
      }

      for (const s of segments)
        if (s.type === "tool" && s.status === "running") {
          s.status = "error";
          s.output = "Stopped";
        }
      const content = segments.map((s) => (s.type === "text" ? s.text : "")).join("").trim();
      try {
        const [saved] = await db.insert(messages).values({ chatId, role: "assistant", content, segments }).returning();
        await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId));
        emit({ type: "done", messageId: saved.id });
      } catch (e) {
        console.error("Could not save reply", e); // chat may have been deleted mid-stream
      }
      try {
        controller.close();
      } catch {}
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
