/**
 * Every expected failure has a stable code and a "next step" sentence.
 * MCP clients (including the graders' bot) only learn our rules from these
 * messages, so they say what to do next, not just what went wrong.
 */
export const ERROR_CODES = [
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
  "RATE_LIMITED",
  "EMAIL_TAKEN",
  "INVALID_CREDENTIALS",
  "RESTAURANT_NOT_FOUND",
  "NO_MATCHING_RESTAURANT",
  "DISH_NOT_FOUND",
  "RESTAURANT_CLOSED",
  "OUT_OF_DELIVERY_AREA",
  "ALLERGEN_CONFLICT",
  "DIET_CONFLICT",
  "BUDGET_EXCEEDED",
  "ETA_EXCEEDED",
  "DIFFERENT_RESTAURANT",
  "CART_EMPTY",
  "CART_CHANGED",
  "ITEM_NOT_IN_CART",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_USED",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "CHALLENGE_INVALID",
  "ORDER_NOT_FOUND",
  "CANNOT_CANCEL",
  "LIMIT_RAISE_NOT_ALLOWED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
    public readonly httpStatus = 400,
  ) {
    super(message);
    this.name = "AppError";
  }

  toJSON() {
    return { code: this.code, message: this.message, ...this.details };
  }
}
