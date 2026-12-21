/**
 * Live order status (G3) as Server-Sent Events.
 *
 *   GET /api/orders/<order_id>/stream      (session cookie, or Authorization: Bearer <MCP token>)
 *
 * Sends `event: status` with the full order view whenever the status or the
 * minutes remaining change, then `event: done` once the order is DELIVERED or
 * CANCELLED. A connection lasts at most ~50s (serverless time limit); the
 * browser's EventSource reconnects by itself, and the page falls back to
 * polling if SSE is not available.
 */
import { getDb } from "@/db/client";
import { currentUserId } from "@/lib/auth/session";
import { bearerFrom, resolveToken } from "@/lib/auth/tokens";
import { errorResponse, json } from "@/lib/http";
import { trackOrder } from "@/lib/services/orders";

export const maxDuration = 60;

const TICK_MS = 2000;
const MAX_CONNECTION_MS = 50_000;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = getDb();
    const bearer = bearerFrom(req.headers.get("authorization"));
    const userId = bearer ? await resolveToken(db, bearer, "mcp") : await currentUserId();
    if (!userId) return json({ error: { code: "UNAUTHORIZED", message: "Please log in." } }, 401);
    const { id } = await params;
    const first = await trackOrder(db, userId, id); // 404 for unknown or someone else's order

    const encoder = new TextEncoder();
    const started = Date.now();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        controller.enqueue(encoder.encode("retry: 2000\n\n"));
        let last = "";
        let order = first;
        try {
          while (!req.signal.aborted) {
            const key = `${order.status}:${order.minutes_remaining}`;
            if (key !== last) {
              send("status", order);
              last = key;
            }
            if (order.status === "DELIVERED" || order.status === "CANCELLED") {
              send("done", { order_id: order.order_id, status: order.status });
              break;
            }
            if (Date.now() - started > MAX_CONNECTION_MS) break; // the browser reconnects
            controller.enqueue(encoder.encode(": ping\n\n"));
            await new Promise((r) => setTimeout(r, TICK_MS));
            order = await trackOrder(db, userId, id);
          }
        } catch (err) {
          send("error", { message: (err as Error).message });
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
