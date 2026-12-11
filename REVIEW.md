# Review: add the payment webhook

Kwesi, thanks. Checking a signature and remembering event ids are both the right ideas. I would not merge yet: **all five below block the merge**, in this order.

## 1. Anyone could forge a payment, and then run SQL

`process.env.WEBHOOK_SECRET || 'whsec_challenge_secret'`: if the variable is missing, we accept signatures made with a string that is in our code. `event.id` is also pasted into SQL, so a forger could run their own statements.
**Fix:** refuse to start without the secret, and use `$1` for every value.
**Why it matters:** a fallback turns a setup mistake into a silent security hole.

## 2. A payment can be lost for good

The event is saved as seen _before_ the order is updated, outside a transaction. If anything after that fails (say `order` is undefined), Brindlepay retries, we answer "duplicate", and the order is never paid. Two copies arriving together can also both pass the `SELECT`.
**Fix:** in one transaction, `INSERT ... ON CONFLICT DO NOTHING`, then update the order. Answer 200 to a duplicate: 409 makes Brindlepay keep retrying.
**Why it matters:** "seen" and "done" must become true together.

## 3. The signature is checked on the wrong bytes

`JSON.stringify(req.body)` rebuilds the text. Brindlepay signed the bytes it sent; different spacing gives a different signature and a real payment is refused. Your sample passes only because its format survives the round trip.
**Fix:** `express.raw()`, verify, then parse. Also accept either of two `v1` values, and compare with `timingSafeEqual`.

## 4. Money is compared as decimals, and mismatches vanish

`19.99 * 100` is `1998.9999999999998`, so that order is never paid. A real mismatch gets a 200 and no record, and currency is not checked.
**Fix:** store whole pence, compare amount and currency, and record mismatches for a person.

## 5. A bad request can break the handler

With no signature header, `.split` throws. On Express 4 an error in an async handler is unhandled and stops Node, so one anonymous request takes the server down. An unknown order does the same after the signature check.
**Fix:** check the header and the order exist; answer 401 for the first.

## Also, before it ships

- `> 300000` is in seconds, so it allows 3 days, not 5 minutes. **Do not just change it to 300:** retries carry the original timestamp for up to 24 hours, so we would refuse real payments. See DECISIONS.md.
- Add the migration (with a unique `event_id`) and tests that use a differently formatted body, a retry and 19.99.
- Log the event id and type, not the whole body.
