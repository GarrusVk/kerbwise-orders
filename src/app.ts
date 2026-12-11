import express from "express";
import { orders } from "./orders";
import { webhooks } from "./webhook";
import { review } from "./review";

export const app = express();
app.disable("x-powered-by");
app.use(orders, webhooks, review);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    // Message only: error objects can carry the request body, which has emails in it.
    if (status === 500) console.error("request failed:", err.message);
    res.status(status).json({ error: status === 500 ? "something went wrong" : "bad request" });
});
