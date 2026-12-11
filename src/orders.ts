import { createHash } from "node:crypto";
import express from "express";
import { transaction, pool } from "./db";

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

function parseOrder(body: any) {
    const { customerName, email, amount, currency } = body ?? {};
    if (typeof customerName !== "string" || !customerName.trim() || customerName.length > 200) return "customerName is required";
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "a valid email is required";
    if (currency !== "GBP") return "currency must be GBP";
    if (typeof amount !== "number" || !(amount > 0) || amount > 100_000) return "amount must be above 0 and at most 100000";
    const pence = Math.round(amount * 100);
    if (Math.abs(amount * 100 - pence) > 1e-6) return "amount can have at most 2 decimals";
    return { customerName: customerName.trim(), email: email.trim(), pence, currency };
}

orders.post("/orders", express.json({ limit: "10kb" }), async (req, res) => {
    const input = parseOrder(req.body);
    if (typeof input === "string") return res.status(400).json({ error: input });
    const key = req.get("idempotency-key") || null;
    if (key && key.length > 200) return res.status(400).json({ error: "Idempotency-Key is too long" });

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

    if (order.fingerprint !== fingerprint) return res.status(422).json({ error: "Idempotency-Key was already used for a different order" });
    res.status(201).json(publicOrder(order));
});

orders.get("/orders/:id", async (req, res) => {
    const id = req.params.id;
    const row = /^\d{1,9}$/.test(id) ? (await pool.query("SELECT * FROM orders WHERE id = $1", [id])).rows[0] : undefined;
    if (!row) return res.status(404).json({ error: "order not found" });
    res.json(publicOrder(row));
});
