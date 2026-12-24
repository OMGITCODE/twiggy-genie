/** The server may return HTML during a deployment, or the connection may drop. */
export class AccountError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

export async function accountRequest<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(path, {
      method,
      signal: controller.signal,
      cache: "no-store",
      ...(data === undefined ? {} : {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const message = body?.error?.message;
      throw new AccountError(
        typeof message === "string" && message ? message : "The server could not complete the request. Please try again.",
        response.status,
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccountError("The server sent an unexpected reply. Please try again.");
    }
    return body as T;
  } catch (error) {
    if (error instanceof AccountError) throw error;
    throw new AccountError(controller.signal.aborted
      ? "The request timed out. Please try again."
      : "Could not reach Twiggy. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
  }
}

export function accountMessage(error: unknown) {
  return error instanceof AccountError ? error.message : "Something went wrong. Please try again.";
}
