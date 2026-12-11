const { createHmac } = require("node:crypto");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseBrindlepayEvent, verifyBrindlepaySignature } = require("../dist/webhook-security.js");

const secret = "whsec_challenge_secret";
const now = 1_790_000_000;
const raw = Buffer.from('{ "id": "evt_1", "type": "payment.succeeded" }');

function signature(key, timestamp, body) {
    return createHmac("sha256", key).update(`${timestamp}.`).update(body).digest("hex");
}

describe("Brindlepay webhook security", () => {
    it("verifies the exact raw body rather than re-serialized JSON", () => {
        const header = `t=${now},v1=${signature(secret, now, raw)}`;
        assert.equal(verifyBrindlepaySignature(header, raw, secret, now), "valid");
        assert.equal(verifyBrindlepaySignature(header, Buffer.from('{"id":"evt_1","type":"payment.succeeded"}'), secret, now), "invalid");
    });

    it("accepts a matching second signature during secret rotation", () => {
        const header = `t=${now},v1=${signature("old-secret", now, raw)},v1=${signature(secret, now, raw)}`;
        assert.equal(verifyBrindlepaySignature(header, raw, secret, now), "valid");
    });

    it("rejects a signature outside the five-minute window", () => {
        const timestamp = now - 301;
        const header = `t=${timestamp},v1=${signature(secret, timestamp, raw)}`;
        assert.equal(verifyBrindlepaySignature(header, raw, secret, now), "stale");
    });

    it("rejects malformed, tampered, and invalid event bodies", () => {
        const validHeader = `t=${now},v1=${signature(secret, now, raw)}`;
        assert.equal(verifyBrindlepaySignature("v1=bad,t=", raw, secret, now), "malformed");
        assert.equal(verifyBrindlepaySignature(validHeader, Buffer.from("tampered"), secret, now), "invalid");
        assert.equal(parseBrindlepayEvent(Buffer.from("{broken")), null);
        assert.equal(parseBrindlepayEvent(Buffer.from('{"id":"x"}')), null);
    });
});
