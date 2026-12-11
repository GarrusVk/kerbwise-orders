# Decisions

## What I found

The rule in Brindlepay's notes to reject signatures older than 5 minutes conflicts with their delivery rules: a retry resends the original signature, for up to 24 hours. Following the first rule means any payment we miss for more than 5 minutes is refused for ever. Monday's log shows exactly that (order 1057).

**Decision:** accept a correctly signed event up to 25 hours old (more than 5 minutes in the future is still refused). This departs from their notes on purpose. A copied request cannot be applied twice, because each event id is stored. The remaining risk is that a payment refunded by hand before we ever received its success would still be marked paid.

## The `--real` lines

|                         | Answer                       | Why                                                                           |
| ----------------------- | ---------------------------- | ----------------------------------------------------------------------------- |
| A duplicate event       | 200, applied once            | Anything but 2xx makes Brindlepay retry.                                      |
| B spacing and key order | paid                         | The signature is checked on the raw bytes.                                    |
| C 19.99                 | paid                         | Money is stored as whole pence.                                               |
| D, E old retries        | paid                         | See above.                                                                    |
| F late failure          | stays paid                   | A failure never un-pays an order. A failure newer than the success is listed. |
| G wrong amount          | 200, stays pending, listed   | Never mark paid when unsure. Retrying would not change the amount.            |
| H unknown order         | 200, listed                  | Money may have arrived, so a person must see it.                              |
| I two signatures        | paid                         | Needed during secret rotation.                                                |
| J refund, unknown type  | 200, listed, order unchanged | Refunds are by hand, so someone has to know.                                  |
| K double checkout       | one order                    | See below.                                                                    |
| L bad requests          | 401, 400, 401                | The server stays up.                                                          |

A second successful payment for a paid order is also listed: the customer may have been charged twice.

## Double taps

With an `Idempotency-Key`, one key means one order. I do not know that the checkout sends one, and Monday's log has two £240 orders a second apart (1057, 1058). So without a key, an identical unpaid order (name, email, amount) made in the last 10 seconds is returned again.

The cost: a customer who really wants two identical orders within 10 seconds gets one. The request has no shop or basket, so I cannot tell them apart better. Once the checkout sends keys, remove this fallback.

## Privacy

Order responses carry no name or email (ids are easy to guess). Request bodies are not logged. The review page needs a password and shows names, not emails.

## Left out

- **Catching up with Brindlepay** (`GET /v1/payments`). The most important next step, for outages longer than a day. There is no service to test against.
- Marking items on the review page as done, and listing orders stuck on pending.
- Login on the order routes, and rate limits. Anyone can still read an order's amount and status by guessing its id.
- Refund handling, euros, backups, monitoring, deploys without downtime.
- HTTPS is assumed to be handled in front of the app. The review page must not be used without it.

## Questions for Kerbwise

1. Can the checkout send an `Idempotency-Key`?
2. (Brindlepay) Do you expect us to accept retries with old signatures? Is 24 hours a hard limit?
3. Dele: is a list enough, or do you need to tick things off or contact the customer from it?
4. Which shop is an order for? The API does not record it, and Dele will need it.
5. Can deploys avoid trading hours in December?
