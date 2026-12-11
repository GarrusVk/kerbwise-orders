# Kerbwise orders API

Orders and Brindlepay payment confirmation. Node.js 20.6+, TypeScript, PostgreSQL.

## Run it

```sh
cp .env.example .env      # set REVIEW_PASSWORD
docker compose up -d      # PostgreSQL 16; wait a few seconds the first time
npm install
npm run migrate
npm start                 # http://localhost:3000
```

In another terminal:

```sh
node check.js http://localhost:3000
node check.js http://localhost:3000 --real
npm test                  # uses the database in .env and leaves test rows in it
npm run typecheck
```

## Routes

| Route                     | What it does                                                               |
| ------------------------- | -------------------------------------------------------------------------- |
| `POST /orders`            | Makes a pending order. Send an `Idempotency-Key` header, one per checkout. |
| `GET /orders/:id`         | Id, status, amount, currency, time. No name or email.                      |
| `POST /webhooks/payments` | Brindlepay events.                                                         |
| `GET /review`             | Dele's list of odd payments. Any user name, password `REVIEW_PASSWORD`.    |

My choices, and what is missing, are in [DECISIONS.md](DECISIONS.md).
