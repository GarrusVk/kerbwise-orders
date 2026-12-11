import express from "express";
import { randomUUID } from "node:crypto";
import { HttpError } from "./http/errors";
import { orders } from "./orders";
import { webhooks } from "./webhook";
import { review } from "./review";

export const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
});
// Parse JSON centrally; leave payment webhooks untouched so signature verification
// can consume the exact raw bytes in its route-level express.raw() middleware.
app.use(
    express.json({
        limit: "10kb",
        type: (req) => req.url?.split("?")[0] !== "/webhooks/payments",
    })
);
app.use(orders, webhooks, review);
app.use((req, _res, next) => {
    next(new HttpError(404, "ROUTE_NOT_FOUND", `No route for ${req.method} ${req.path}`));
});

app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const error = err instanceof Error ? err : new Error("Unknown error");
    const status = err instanceof HttpError ? err.statusCode : getStatusCode(err);
    const code = err instanceof HttpError ? err.code : getErrorCode(err, status);
    const message = status >= 500 ? "An unexpected error occurred" : err instanceof HttpError ? err.message : "Invalid request";
    const requestId = res.locals.requestId ?? "unknown";

    if (status >= 500) {
        // Avoid logging request bodies, headers, credentials, or database error details.
        console.error("request failed", { requestId, method: req.method, path: req.path, errorName: error.name });
    }

    res.status(status).json({
        success: false,
        error: { code, message, requestId },
    });
});

function getStatusCode(error: unknown): number {
    if (!error || typeof error !== "object") return 500;
    const candidate = error as { status?: unknown; statusCode?: unknown; type?: unknown };
    if (candidate.status === 413 || candidate.statusCode === 413 || candidate.type === "entity.too.large") return 413;
    if (candidate.status === 400 || candidate.statusCode === 400 || candidate.type === "entity.parse.failed") return 400;
    return 500;
}

function getErrorCode(error: unknown, status: number): string {
    if (error && typeof error === "object" && (error as { type?: unknown }).type === "entity.parse.failed") return "INVALID_JSON";
    if (status === 413) return "PAYLOAD_TOO_LARGE";
    if (status === 400) return "BAD_REQUEST";
    return "INTERNAL_ERROR";
}
