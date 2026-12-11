import { createHash } from "node:crypto";
import express from "express";
import { transaction, pool } from "./db";
import { HttpError } from "./http/errors";
import { sendSuccess } from "./http/responses";
import { createOrderSchema } from "./http/schemas";

export const orders = express.Router();

// With no Idempotency-Key, an identical unpaid checkout this recent counts as a second tap.
const DOUBLE_TAP_SECONDS = 10;

// No name or email: ids are sequential, so anyone could walk through them.
const publicOrder = (row: any) => ({
    id: row.id,
    status: row.status,
    amount: row.amount_minor / 100,
    currency: row.currency,
    createdAt: row.created_at,
});

orders.post("/orders", async (req, res, next) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? "Invalid order payload";
        return next(new HttpError(400, "INVALID_ORDER", message));
    }
    const input = { ...parsed.data, pence: Math.round(parsed.data.amount * 100) };
    const key = req.get("idempotency-key") || null;
    if (key && key.length > 200) return next(new HttpError(400, "IDEMPOTENCY_KEY_TOO_LONG", "Idempotency-Key is too long"));

    const fingerprint = createHash("sha256")
        .update(JSON.stringify([input.customerName, input.email.toLowerCase(), input.pence, input.currency]))
        .digest("hex");

    const order = await transaction(async (db) => {
        // Two identical requests at once wait for each other here.
        await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key ?? fingerprint]);
        const existing = key
            ? await db.query("SELECT * FROM orders WHERE idempotency_key = $1", [key])
            : await db.query(
                  `SELECT * FROM orders WHERE fingerprint = $1 AND status = 'pending' AND idempotency_key IS NULL
             AND created_at > now() - make_interval(secs => $2) ORDER BY id DESC LIMIT 1`,
                  [fingerprint, DOUBLE_TAP_SECONDS]
              );
        if (existing.rows[0]) return existing.rows[0];
        const created = await db.query(
            `INSERT INTO orders (customer_name, email, amount_minor, currency, idempotency_key, fingerprint)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [input.customerName, input.email, input.pence, input.currency, key, fingerprint]
        );
        return created.rows[0];
    });

    if (order.fingerprint !== fingerprint) {
        return next(new HttpError(422, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key was already used for a different order"));
    }
    return sendSuccess(res, publicOrder(order), 201);
});

orders.get("/orders/:id", async (req, res, next) => {
    const id = req.params.id;
    const row = /^\d{1,9}$/.test(id) ? (await pool.query("SELECT * FROM orders WHERE id = $1", [id])).rows[0] : undefined;
    if (!row) return next(new HttpError(404, "ORDER_NOT_FOUND", "Order not found"));
    return sendSuccess(res, publicOrder(row));
});
