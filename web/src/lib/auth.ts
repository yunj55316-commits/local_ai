import { createHash, timingSafeEqual } from "node:crypto";

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Returns a 401 response when CLAUDIA_PASSWORD is set and the request does not carry it. */
export function guard(req: Request): Response | null {
  const password = process.env.CLAUDIA_PASSWORD;
  if (!password) return null;
  let given = req.headers.get("x-claudia-password") ?? "";
  try {
    given = decodeURIComponent(given);
  } catch {}
  return timingSafeEqual(hash(given), hash(password)) ? null : Response.json({ error: "Password required" }, { status: 401 });
}
