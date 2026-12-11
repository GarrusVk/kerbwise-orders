import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { pool } from "./db";
import { HttpError } from "./http/errors";

export const review = express.Router();

const hash = (s: string) => createHash("sha256").update(s).digest();
const escape = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

review.get("/review", async (req, res, next) => {
    const password = process.env.REVIEW_PASSWORD;
    if (!password) return next(new HttpError(503, "REVIEW_UNAVAILABLE", "Review access is not configured"));
    const [, encoded = ""] = (req.get("authorization") ?? "").split(" ");
    const given = Buffer.from(encoded, "base64").toString().split(":").slice(1).join(":");
    if (!timingSafeEqual(hash(given), hash(password))) {
        res.set("WWW-Authenticate", 'Basic realm="Kerbwise review"');
        return next(new HttpError(401, "AUTHENTICATION_REQUIRED", "Password needed"));
    }

    const { rows } = await pool.query(
        `SELECT e.*, o.customer_name, o.status FROM payment_events e
       LEFT JOIN orders o ON o.id::text = e.order_ref
      WHERE e.review_reason IS NOT NULL ORDER BY e.received_at DESC LIMIT 200`
    );
    const when = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Europe/London" });
    const body = rows
        .map(
            (r) => `<tr><td>${escape(when(r.received_at))}</td><td>${escape(r.review_reason)}</td>
    <td>${escape(r.order_ref)}</td><td>${escape(r.customer_name)}</td><td>${escape(r.status)}</td>
    <td>${r.amount_minor === null ? "" : (Number(r.amount_minor) / 100).toFixed(2)} ${escape(r.currency)}</td>
    <td>${escape(r.event_id)}</td></tr>`
        )
        .join("");

    res.set("Cache-Control", "no-store").send(`<!doctype html><meta charset="utf-8"><title>Payments to check</title>
<style>body{font-family:sans-serif;margin:2rem}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.4rem;text-align:left}</style>
<h1>Payments to check</h1><p>${rows.length ? "Newest first. Times are London time." : "Nothing to check."}</p>
<table><tr><th>Received</th><th>What is odd</th><th>Order</th><th>Customer</th><th>Order status</th><th>Amount sent</th><th>Brindlepay event</th></tr>${body}</table>`);
});
