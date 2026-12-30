import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { fileVersions, files, sceneObjects, settings } from "@/db/schema";
import { SHAPES, type SceneObject, type Shape } from "./types";

export const MAX_FILE = 500_000;

export function cleanName(name: unknown): string {
  const parts = String(name ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.replace(/[^\w.\- ]+/g, "_").trim())
    .filter((p) => p && p !== "." && p !== "..");
  const out = parts.join("/").slice(0, 120);
  if (!out) throw new Error("A file name is required");
  return out;
}

export const listFiles = () => db.select().from(files).orderBy(asc(files.name));

export async function getFile(name: string) {
  const [f] = await db.select().from(files).where(eq(files.name, cleanName(name)));
  return f;
}

export async function saveFile(rawName: string, content: string) {
  const name = cleanName(rawName);
  if (content.length > MAX_FILE) throw new Error("File is too large (500 KB limit)");
  const old = await getFile(name);
  if (old && old.content === content) return old;
  if (old) await db.insert(fileVersions).values({ fileId: old.id, version: old.version, content: old.content });
  const [row] = await db
    .insert(files)
    .values({ name, content })
    .onConflictDoUpdate({
      target: files.name,
      set: { content, version: sql`${files.version} + 1`, updatedAt: new Date() },
    })
    .returning();
  return row;
}

export async function deleteFile(name: string) {
  const rows = await db.delete(files).where(eq(files.name, cleanName(name))).returning();
  return rows.length > 0;
}

export const listVersions = (fileId: number) =>
  db.select().from(fileVersions).where(eq(fileVersions.fileId, fileId)).orderBy(desc(fileVersions.version)).limit(30);

export async function listScene(): Promise<SceneObject[]> {
  const rows = await db.select().from(sceneObjects).orderBy(asc(sceneObjects.id));
  return rows.map((r) => r.data);
}

const num = (v: unknown, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function addSceneObjects(raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw) || !raw.length) throw new Error("objects must be a non-empty array");
  const existing = (await listScene()).length;
  if (existing + raw.length > 150) throw new Error("Scene is full (150 objects). Clear or remove some first.");
  const names: string[] = [];
  for (const [i, o] of (raw as Record<string, unknown>[]).entries()) {
    const shape = (SHAPES as readonly string[]).includes(String(o.shape)) ? (o.shape as Shape) : "box";
    const p = Array.isArray(o.position) ? o.position : [];
    const data: SceneObject = {
      name: String(o.name || `${shape}-${existing + i + 1}`).slice(0, 60),
      shape,
      color: /^#[0-9a-f]{3,8}$/i.test(String(o.color)) ? String(o.color) : "#d97757",
      position: [num(p[0], 0, -3, 3), num(p[1], 0, 0, 5), num(p[2], 0, -3, 3)],
      scale: num(o.scale, 1, 0.15, 3),
      spin: Boolean(o.spin),
    };
    await db
      .insert(sceneObjects)
      .values({ name: data.name, data })
      .onConflictDoUpdate({ target: sceneObjects.name, set: { data } });
    names.push(data.name);
  }
  return names;
}

export async function removeSceneObjects(names: string[]) {
  let n = 0;
  for (const name of names) n += (await db.delete(sceneObjects).where(eq(sceneObjects.name, name)).returning()).length;
  return n;
}

export const clearScene = () => db.delete(sceneObjects);

export async function getSetting(key: string) {
  const [r] = await db.select().from(settings).where(eq(settings.key, key));
  return r?.value ?? "";
}

export async function setSetting(key: string, value: string) {
  await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}
