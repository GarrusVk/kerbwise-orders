import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { verify } from "../src/webhook.ts";

const secret = process.env.WEBHOOK_SECRET;
if (!secret) throw new Error("WEBHOOK_SECRET must be set to run webhook security tests");

const now = 1_790_000_000;
const raw = Buffer.from('{ "id": "evt_1", "type": "payment.succeeded" }');

function signature(key: string, timestamp: number, body: Buffer): string {
    return createHmac("sha256", key).update(`${timestamp}.`).update(body).digest("hex");
}

test("verifies the exact raw body rather than re-serialized JSON", () => {
    const header = `t=${now},v1=${signature(secret, now, raw)}`;
    assert.equal(verify(header, raw, now), true);
    assert.equal(verify(header, Buffer.from('{"id":"evt_1","type":"payment.succeeded"}'), now), false);
});

test("accepts a matching second signature during secret rotation", () => {
    const header = `t=${now},v1=${signature("old-secret", now, raw)},v1=${signature(secret, now, raw)}`;
    assert.equal(verify(header, raw, now), true);
});

test("accepts retries within the configured 25-hour window and rejects older signatures", () => {
    const recent = now - 24 * 60 * 60;
    const recentHeader = `t=${recent},v1=${signature(secret, recent, raw)}`;
    const expired = now - 25 * 60 * 60 - 1;
    const expiredHeader = `t=${expired},v1=${signature(secret, expired, raw)}`;
    assert.equal(verify(recentHeader, raw, now), true);
    assert.equal(verify(expiredHeader, raw, now), false);
});

test("rejects malformed, tampered, and too-far-future signatures", () => {
    const header = `t=${now},v1=${signature(secret, now, raw)}`;
    const future = now + 5 * 60 + 1;
    const futureHeader = `t=${future},v1=${signature(secret, future, raw)}`;
    assert.equal(verify("v1=bad,t=", raw, now), false);
    assert.equal(verify(header, Buffer.from("tampered"), now), false);
    assert.equal(verify(futureHeader, raw, now), false);
});
