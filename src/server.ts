import { app } from "./app";
import { pool } from "./db";

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => console.log(`listening on http://localhost:${port}`));

// On a deploy, finish the requests in hand before stopping.
process.once("SIGTERM", () => server.close(() => pool.end()));
