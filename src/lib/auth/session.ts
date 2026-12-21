/** Web login sessions, stored in an httpOnly cookie. */
import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { issueToken, resolveToken, revokeToken, SESSION_TTL_MS } from "./tokens";

const COOKIE = "twiggy_session";

export async function startSession(userId: string): Promise<void> {
  const token = await issueToken(getDb(), userId, "session", SESSION_TTL_MS);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await revokeToken(getDb(), token);
  jar.delete(COOKIE);
}

export async function currentUserId(): Promise<string | null> {
  return resolveToken(getDb(), (await cookies()).get(COOKIE)?.value, "session");
}

export async function requireUserId(): Promise<string> {
  const id = await currentUserId();
  if (!id) throw new AppError("UNAUTHORIZED", "Please log in.", {}, 401);
  return id;
}
