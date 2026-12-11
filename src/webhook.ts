import { createHmac, timingSafeEqual } from "node:crypto";
import express from "express";
import type pg from "pg";
import { transaction } from "./db";
import { HttpError } from "./http/errors";
import { sendSuccess } from "./http/responses";
import { paymentEventSchema, type PaymentEvent } from "./http/schemas";

const SECRET = process.env.WEBHOOK_SECRET;
if (!SECRET) throw new Error("WEBHOOK_SECRET is not set");

const MAX_AHEAD_SECONDS = 5 * 60;
// Retries reuse the first signature for up to 24 hours. See DECISIONS.md.
const MAX_AGE_SECONDS = 25 * 60 * 60;
const LATE_FAILURE_REVIEW_REASON = "A payment failed after this order was paid. Check it in Brindlepay.";

export const webhooks = express.Router();

export function verify(header: string, raw: Buffer, now = Math.floor(Date.now() / 1000)): boolean {
    const parts = header.split(",").map((p) => p.trim().split("="));
    const t = parts.find(([k]) => k === "t")?.[1] ?? "";
    if (!/^\d+$/.test(t)) return false;
    const age = now - Number(t);
    if (age > MAX_AGE_SECONDS || age < -MAX_AHEAD_SECONDS) return false;

    const expected = createHmac("sha256", SECRET!).update(`${t}.`).update(raw).digest();
    // There can be two v1 values while the secret is being rotated.
    return parts.some(([k, v]) => k === "v1" && /^[0-9a-f]{64}$/.test(v ?? "") && timingSafeEqual(Buffer.from(v!, "hex"), expected));
}

// Applies the event and returns why a person should look at it, or null.
async function apply(db: pg.PoolClient, event: PaymentEvent): Promise<string | null> {
    const { orderRef, amount, currency } = event.data;
    if (event.type === "refund.created") return "Refund reported. Refunds are handled by hand.";
    if (event.type !== "payment.succeeded" && event.type !== "payment.failed") return "A type of message we do not handle yet.";

    const order = typeof orderRef === "string" && /^\d{1,9}$/.test(orderRef) ? (await db.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderRef])).rows[0] : undefined;
    if (!order) return event.type === "payment.succeeded" ? "Money received for an order we cannot find." : null;

    if (event.type === "payment.failed") {
        // A failure never un-pays an order. One that is newer than the success is odd.
        const newer =
            order.status === "paid" &&
            (await db.query(`SELECT 1 FROM payment_events WHERE order_ref = $1 AND type = 'payment.succeeded' AND event_created < to_timestamp($2)`, [orderRef, event.created])).rowCount;
        return newer ? LATE_FAILURE_REVIEW_REASON : null;
    }

    if (amount !== order.amount_minor || currency !== order.currency) {
        return `Amount does not match. Order: ${(order.amount_minor / 100).toFixed(2)} ${order.currency}.`;
    }
    const laterFailures = await db.query(
        `UPDATE payment_events SET review_reason = $3
         WHERE order_ref = $1 AND type = 'payment.failed' AND event_created > to_timestamp($2) AND review_reason IS NULL
         RETURNING event_id`,
        [orderRef, event.created, LATE_FAILURE_REVIEW_REASON]
    );
    if (order.status === "paid") return "Second payment for an order already paid. The customer may have been charged twice.";
    await db.query(`UPDATE orders SET status = 'paid', paid_at = now() WHERE id = $1`, [order.id]);
    return laterFailures.rowCount ? LATE_FAILURE_REVIEW_REASON : null;
}

function parseEvent(raw: Buffer): PaymentEvent | null {
    try {
        const parsed = paymentEventSchema.safeParse(JSON.parse(raw.toString("utf8")));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

// express.raw keeps the exact bytes Brindlepay signed.
webhooks.post("/webhooks/payments", express.raw({ type: () => true, limit: "100kb" }), async (req, res, next) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verify(req.get("brindlepay-signature") ?? "", raw)) return next(new HttpError(401, "INVALID_SIGNATURE", "Bad or expired signature"));
    const event = parseEvent(raw);
    if (!event) return next(new HttpError(400, "INVALID_EVENT", "Not a valid event"));

    // Recording the event and applying it succeed or fail together, so a failure is retried.
    await transaction(async (db) => {
        const { orderRef, amount, currency } = event.data;
        const inserted = await db.query(
            `INSERT INTO payment_events (event_id, type, order_ref, amount_minor, currency, event_created)
       VALUES ($1, $2, $3, $4, $5, to_timestamp($6)) ON CONFLICT (event_id) DO NOTHING`,
            [event.id, event.type, typeof orderRef === "string" ? orderRef : null, Number.isSafeInteger(amount) ? amount : null, typeof currency === "string" ? currency : null, event.created]
        );
        if (inserted.rowCount === 0) return;
        const reason = await apply(db, event);
        if (reason) await db.query("UPDATE payment_events SET review_reason = $2 WHERE event_id = $1", [event.id, reason]);
    });
    console.log(`webhook ${event.id} ${event.type} processed`);
    return sendSuccess(res, { received: true });
});
