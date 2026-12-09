require("dotenv").config({ path: require("path").resolve(__dirname, ".env") });
const express   = require("express");
const cors      = require("cors");
const path      = require("path");
const rateLimit = require("express-rate-limit");
const docRoutes = require("./routes/documents");
const { blockchainStatus } = require("./config/blockchain");
const { dbStatus }         = require("./config/db");
const { adminKeyRequired } = require("./middleware/auth");

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.resolve(__dirname, "../frontend")));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX || "300"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." }
});
app.use("/api", limiter);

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
  console.log(adminKeyRequired
    ? "[Auth] Register/revoke require the admin API key."
    : "[Auth] ADMIN_API_KEY not set – register/revoke are open (demo mode).");
});
