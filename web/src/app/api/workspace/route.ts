import { guard } from "@/lib/auth";
import { clearScene, deleteFile, getSetting, listFiles, listScene, listVersions, saveFile } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const versionsOf = Number(new URL(req.url).searchParams.get("versions"));
  if (versionsOf) return Response.json({ versions: await listVersions(versionsOf) });
  const [files, objects, plan] = await Promise.all([listFiles(), listScene(), getSetting("plan")]);
  return Response.json({ files, objects, plan: plan ? JSON.parse(plan) : [] });
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    const { name, content } = await req.json();
    if (typeof content !== "string" || content.includes("\u0000")) throw new Error("Only text files are supported");
    return Response.json({ file: await saveFile(name, content) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Save failed" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  const name = params.get("name");
  if (name) await deleteFile(name);
  else if (params.get("scene")) await clearScene();
  return Response.json({ ok: true });
}
