import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { app } from "../src/app.ts";
import { pool } from "../src/db.ts";

const secret = process.env.WEBHOOK_SECRET;
if (!secret) throw new Error("WEBHOOK_SECRET must be set to run webhook ordering tests");

let base = "";
let server: ReturnType<typeof app.listen>;

before(async () => {
    await new Promise<void>((resolve) => {
        server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not get test server address");
    base = `http://localhost:${address.port}`;
});

after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await pool.end();
});

async function deliver(event: { id: string; type: string; created: number; data: { orderRef: string; amount: number; currency: string } }) {
    const raw = Buffer.from(JSON.stringify(event));
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret!).update(`${timestamp}.`).update(raw).digest("hex");
    return fetch(`${base}/webhooks/payments`, {
        method: "POST",
        headers: { "brindlepay-signature": `t=${timestamp},v1=${signature}` },
        body: raw,
    });
}

test("flags a later-timestamped failure even when it arrives before payment success", async () => {
    const email = `${randomUUID()}@mail.example`;
    const fingerprint = createHash("sha256").update(randomUUID()).digest("hex");
    const orderResult = await pool.query(
        `INSERT INTO orders (customer_name, email, amount_minor, currency, fingerprint)
         VALUES ('Webhook ordering test', $1, 1999, 'GBP', $2) RETURNING id`,
        [email, fingerprint]
    );
    const orderId = String(orderResult.rows[0].id);
    const eventTime = Math.floor(Date.now() / 1000);
    const failureId = randomUUID();
    const successId = randomUUID();

    try {
        const failure = await deliver({
            id: failureId,
            type: "payment.failed",
            created: eventTime + 30,
            data: { orderRef: orderId, amount: 1999, currency: "GBP" },
        });
        assert.equal(failure.status, 200);

        const success = await deliver({
            id: successId,
            type: "payment.succeeded",
            created: eventTime,
            data: { orderRef: orderId, amount: 1999, currency: "GBP" },
        });
        assert.equal(success.status, 200);

        const order = await pool.query("SELECT status FROM orders WHERE id = $1", [orderId]);
        assert.equal(order.rows[0].status, "paid");

        const events = await pool.query("SELECT event_id, review_reason FROM payment_events WHERE event_id = ANY($1::text[])", [[failureId, successId]]);
        assert.equal(events.rows.length, 2);
        assert.ok(events.rows.every((row) => row.review_reason?.includes("payment failed")));
    } finally {
        await pool.query("DELETE FROM payment_events WHERE event_id = ANY($1::text[])", [[failureId, successId]]);
        await pool.query("DELETE FROM orders WHERE id = $1", [orderId]);
    }
});
