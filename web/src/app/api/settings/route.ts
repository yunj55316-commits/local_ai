import { guard } from "@/lib/auth";
import { loadModels } from "@/lib/llm";
import { getSetting, setSetting } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const [config, memory, instructions] = await Promise.all([loadModels(), getSetting("memory"), getSetting("instructions")]);
  return Response.json({ config: { ...config, protected: Boolean(process.env.CLAUDIA_PASSWORD) }, memory, instructions });
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const b = await req.json();
  for (const key of ["memory", "instructions"] as const)
    if (typeof b[key] === "string") await setSetting(key, b[key].slice(0, 4000));
  return Response.json({ ok: true });
}
