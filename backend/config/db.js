/**
 * config/db.js
 * MSSQL connection pool using environment variables.
 *
 * The database is the *off-chain* metadata store. The blockchain remains the
 * source of truth, so the app keeps working (register / verify) when the DB
 * is unavailable or disabled with DB_ENABLED=false.
 */
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const sql = require("mssql");

const DB_ENABLED = process.env.DB_ENABLED !== "false";

const dbConfig = {
  server:   process.env.DB_SERVER   || "localhost",
  port:     parseInt(process.env.DB_PORT || "1433"),
  database: process.env.DB_NAME     || "DocVerifyDB",
  user:     process.env.DB_USER     || "sa",
  password: process.env.DB_PASSWORD || "",
  options: {
    encrypt:              process.env.DB_ENCRYPT    === "true",
    trustServerCertificate: process.env.DB_TRUST_CERT !== "false"
  },
  pool: {
    max:              10,
    min:              0,
    idleTimeoutMillis: 30000
  },
  connectionTimeout: 5000,
  requestTimeout:    15000
};

// Singleton pool (a failed connection is not cached, so it is retried later)
let poolPromise = null;
// After a failed connection, wait before trying again so every request in
// blockchain-only mode does not pay the full connection timeout.
const RETRY_AFTER_MS = 30000;
let lastFailure = null;

async function getPool() {
  if (!DB_ENABLED) throw new Error("Database disabled (DB_ENABLED=false)");
  if (!poolPromise && lastFailure && Date.now() - lastFailure.at < RETRY_AFTER_MS) {
    throw lastFailure.error;
  }
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(dbConfig).connect()
      .then(pool => {
        lastFailure = null;
        console.log("[DB] Connected to MSSQL →", dbConfig.database);
        pool.on("error", err => { console.error("[DB] pool error:", err.message); poolPromise = null; });
        return pool;
      })
      .catch(err => { poolPromise = null; lastFailure = { at: Date.now(), error: err }; throw err; });
  }
  return poolPromise;
}

/** Run `fn(pool)`; on any DB failure log it and return `fallback` instead of throwing. */
async function tryDb(label, fn, fallback = null) {
  try {
    return await fn(await getPool());
  } catch (err) {
    if (DB_ENABLED) console.warn(`[DB] ${label} skipped:`, err.message);
    return fallback;
  }
}

async function dbStatus() {
  if (!DB_ENABLED) return { ok: false, enabled: false, error: "Disabled (DB_ENABLED=false)" };
  try {
    const pool = await getPool();
    await pool.request().query("SELECT 1 AS ok");
    return { ok: true, enabled: true, database: dbConfig.database };
  } catch (err) {
    return { ok: false, enabled: true, error: err.message };
  }
}

module.exports = { getPool, tryDb, dbStatus, sql, DB_ENABLED };
