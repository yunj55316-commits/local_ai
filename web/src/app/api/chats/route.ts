import { asc, desc, eq, ilike, or, inArray } from "drizzle-orm";
import { db } from "@/db";
import { chats, messages } from "@/db/schema";
import { guard } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** GET ?id= returns one chat's messages; otherwise the chat list (?q= searches titles and text). */
export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  if (id) {
    const rows = await db.select().from(messages).where(eq(messages.chatId, id)).orderBy(asc(messages.id));
    return Response.json({ messages: rows });
  }
  const q = url.searchParams.get("q")?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : "";
  const rows = await db
    .select()
    .from(chats)
    .where(
      like
        ? or(
            ilike(chats.title, like),
            inArray(chats.id, db.select({ id: messages.chatId }).from(messages).where(ilike(messages.content, like))),
          )
        : undefined,
    )
    .orderBy(desc(chats.starred), desc(chats.updatedAt))
    .limit(100);
  return Response.json({ chats: rows });
}

export async function PATCH(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const b = await req.json();
  if (b.messageId) {
    const feedback = Math.sign(Number(b.feedback) || 0);
    await db.update(messages).set({ feedback }).where(eq(messages.id, Number(b.messageId)));
  } else {
    const set: { title?: string; starred?: boolean } = {};
    if (typeof b.title === "string" && b.title.trim()) set.title = b.title.trim().slice(0, 80);
    if (typeof b.starred === "boolean") set.starred = b.starred;
    if (Object.keys(set).length) await db.update(chats).set(set).where(eq(chats.id, Number(b.id)));
  }
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const id = Number(new URL(req.url).searchParams.get("id"));
  await db.delete(chats).where(eq(chats.id, id));
  return Response.json({ ok: true });
}
