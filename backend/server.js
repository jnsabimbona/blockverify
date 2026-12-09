require("dotenv").config({ path: require("path").resolve(__dirname, ".env") });
const express   = require("express");
const cors      = require("cors");
const path      = require("path");
const rateLimit = require("express-rate-limit");
const helmet    = require("helmet");
const fs        = require("fs");
const docRoutes = require("./routes/documents");
const { blockchainStatus } = require("./config/blockchain");
const { dbStatus }         = require("./config/db");
const { adminKeyRequired } = require("./middleware/auth");

const app  = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

// ─── Production safety checks ────────────────────────────────────────────────
// A public deployment must never let strangers write to the ledger.
if (IS_PROD && !adminKeyRequired && process.env.ALLOW_OPEN_ADMIN !== "true") {
  console.error("FATAL: NODE_ENV=production but ADMIN_API_KEY is not set. " +
    "Anyone could register or revoke documents. Set ADMIN_API_KEY (or ALLOW_OPEN_ADMIN=true to override).");
  process.exit(1);
}

// Behind a reverse proxy (Render, Railway, Fly, nginx) so req.ip and rate limiting see the real client.
if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : process.env.TRUST_PROXY);

// Remove any uploads left behind by a crash (documents are only needed while hashing).
try {
  const dir = path.resolve(__dirname, "uploads");
  if (fs.existsSync(dir)) fs.readdirSync(dir).forEach(f => { try { fs.unlinkSync(path.join(dir, f)); } catch (_) {} });
} catch (_) {}

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "script-src":  ["'self'"],
      "style-src":   ["'self'", "'unsafe-inline'"],
      "img-src":     ["'self'", "data:"],
      "connect-src": ["'self'"],
      "frame-ancestors": ["'none'"],
      // Only upgrade to https in production; plain http on a LAN IP (phone QR demo) must keep working.
      "upgrade-insecure-requests": IS_PROD ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false
}));
// CORS: same-origin by default. Set CORS_ORIGIN (comma-separated) if the frontend is hosted elsewhere.
const corsOrigins = (process.env.CORS_ORIGIN || "").split(",").map(s => s.trim()).filter(Boolean);
app.use(cors(corsOrigins.length ? { origin: corsOrigins } : { origin: false }));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(express.static(path.resolve(__dirname, "../frontend")));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX || "300"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." }
});
app.use("/api", limiter);
// Writes are expensive (gas) and admin-only, so keep their limit tight.
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.WRITE_RATE_LIMIT_MAX || "30"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many write requests. Please try again later." }
});
app.use(["/api/register", "/api/revoke"], writeLimiter);

// ─── Routes ──────────────────────────────────────────────────────────────────

// Health check – reports blockchain + database status separately
app.get("/api/health", async (_req, res) => {
  const [blockchain, database] = await Promise.all([blockchainStatus(), dbStatus()]);
  res.json({
    status: blockchain.ok ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    adminKeyRequired,
    blockchain,
    database
  });
});

// Multer is attached per-route inside routes/documents.js
app.use("/api", docRoutes);

app.use("/api", (_req, res) => res.status(404).json({ error: "Unknown API endpoint." }));

// Catch-all → serve frontend
app.get("*", (_req, res) =>
  res.sendFile(path.resolve(__dirname, "../frontend/index.html"))
);

// ─── Error handler ───────────────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "File too large. Maximum size is 100 MB." });
  }
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Malformed JSON body." });
  }
  if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") {
    return res.status(400).json({ error: "Too many files (maximum 20 per batch)." });
  }
  console.error("[server error]", err);
  res.status(500).json({ error: "Internal server error." });
});

// ─── Start ───────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log("\n╔══════════════════════════════════════════════════╗");
  console.log("║   Document Integrity Verification System         ║");
  console.log(`║   Backend running on http://localhost:${String(PORT).padEnd(11)}║`);
  console.log("╚══════════════════════════════════════════════════╝\n");

  const [chain, db] = await Promise.all([blockchainStatus(), dbStatus()]);
  console.log(chain.ok
    ? `[Blockchain] OK – chain ${chain.chainId}, block ${chain.blockNumber}, contract ${chain.contractAddress}`
    : `[Blockchain] NOT READY – ${chain.error}`);
  console.log(db.ok
    ? `[DB] OK – ${db.database}`
    : `[DB] NOT AVAILABLE – ${db.error} (app continues in blockchain-only mode)`);
  if (IS_PROD && !process.env.PUBLIC_URL) console.warn("[Config] PUBLIC_URL not set - QR codes will point to localhost.");
  console.log(adminKeyRequired
    ? "[Auth] Register/revoke require the admin API key."
    : "[Auth] ADMIN_API_KEY not set – register/revoke are open (demo mode).");
});
