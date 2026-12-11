import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import { app } from "../src/app.ts";
import { pool } from "../src/db.ts";

let base = "";
let server: ReturnType<typeof app.listen>;

before(async () => {
    await new Promise<void>((resolve) => {
        server = app.listen(0, () => resolve());
    });
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await pool.end();
});

test("order create and lookup use the standard success envelope", async () => {
    const response = await fetch(`${base}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerName: "Response test", email: `${randomUUID()}@mail.example`, amount: 12.34, currency: "GBP" }),
    });
    const body = await response.json();
    const orderId = body.data?.id;

    try {
        assert.equal(response.status, 201);
        assert.equal(body.success, true);
        assert.equal(body.data.status, "pending");
        assert.ok(response.headers.get("x-request-id"));

        const lookup = await fetch(`${base}/orders/${orderId}`);
        const lookupBody = await lookup.json();
        assert.equal(lookup.status, 200);
        assert.equal(lookupBody.success, true);
        assert.equal(lookupBody.data.id, orderId);
    } finally {
        if (orderId !== undefined) await pool.query("DELETE FROM orders WHERE id = $1", [orderId]);
    }
});

test("order validation uses the standard error envelope and request ID", async () => {
    const response = await fetch(`${base}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount: -1 }),
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "INVALID_ORDER");
    assert.equal(body.error.message, "customerName is required");
    assert.equal(body.error.requestId, response.headers.get("x-request-id"));
});

test("malformed JSON uses the standard error envelope", async () => {
    const response = await fetch(`${base}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{broken",
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "INVALID_JSON");
    assert.equal(body.error.message, "Invalid request");
});

test("order not-found errors use the standard error envelope", async () => {
    const response = await fetch(`${base}/orders/not-a-numeric-id`);
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "ORDER_NOT_FOUND");
    assert.equal(body.error.message, "Order not found");
});

test("bad webhook signatures use the standard error envelope", async () => {
    const response = await fetch(`${base}/webhooks/payments`, {
        method: "POST",
        headers: { "content-type": "application/json", "brindlepay-signature": "invalid" },
        body: "{}",
    });
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "INVALID_SIGNATURE");
    assert.equal(body.error.requestId, response.headers.get("x-request-id"));
});

test("unknown routes use the standard error envelope", async () => {
    const response = await fetch(`${base}/not-a-route`);
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "ROUTE_NOT_FOUND");
});
