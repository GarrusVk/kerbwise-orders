import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pool } from "./db";

pool.query(readFileSync(join(__dirname, "../migrations/001_init.sql"), "utf8"))
    .then(() => console.log("database is ready"))
    .finally(() => pool.end());
