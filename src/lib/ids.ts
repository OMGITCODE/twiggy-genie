import { createHash, randomBytes } from "node:crypto";

/** Random, URL-safe id with a readable prefix, e.g. cf_3kq9..., ord_x81... */
export function newId(prefix: string, bytes = 12): string {
  return `${prefix}_${randomBytes(bytes).toString("base64url")}`;
}

/** Secrets (session and MCP tokens) are stored only as SHA-256 hashes. */
export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
