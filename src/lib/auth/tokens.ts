/**
 * Opaque random tokens for web sessions and MCP access.
 * The raw token is shown to the user once; the database stores only its hash,
 * so a database leak does not leak usable tokens.
 */
import { and, eq, gt, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { DB } from "@/db/client";
import { authTokens } from "@/db/schema";
import { sha256 } from "@/lib/ids";

export type TokenKind = "session" | "mcp";

const PREFIX: Record<TokenKind, string> = { session: "tws_", mcp: "twm_" };
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const MCP_TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000; // 60 days (covers the hosting period)

export async function issueToken(db: DB, userId: string, kind: TokenKind, ttlMs: number, label?: string): Promise<string> {
  const raw = PREFIX[kind] + randomBytes(32).toString("base64url");
  await db.insert(authTokens).values({
    userId,
    kind,
    tokenHash: sha256(raw),
    label,
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return raw;
}

/** Returns the owner's user id, or null if the token is unknown, expired, revoked or of the wrong kind. */
export async function resolveToken(db: DB, raw: string | null | undefined, kind: TokenKind): Promise<string | null> {
  if (!raw || !raw.startsWith(PREFIX[kind])) return null;
  const [row] = await db
    .select({ userId: authTokens.userId })
    .from(authTokens)
    .where(
      and(
        eq(authTokens.tokenHash, sha256(raw)),
        eq(authTokens.kind, kind),
        isNull(authTokens.revokedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row?.userId ?? null;
}

export async function revokeToken(db: DB, raw: string): Promise<void> {
  await db.update(authTokens).set({ revokedAt: new Date() }).where(eq(authTokens.tokenHash, sha256(raw)));
}

/** Reads "Authorization: Bearer <token>". */
export function bearerFrom(header: string | null): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m ? m[1] : null;
}
