/**
 * routes/documents.js
 * POST /api/register             – hash a file and record it on chain + DB      (admin)
 * POST /api/register/batch       – register up to 20 files in one transaction    (admin)
 * POST /api/verify               – hash an uploaded file and check against chain
 * GET  /api/verify/:hash         – check a SHA-256 hash (browser-side hashing / QR codes)
 * GET  /api/history              – list registrations (DB, falls back to chain events)
 * GET  /api/history/export.csv   – download the history as CSV
 * POST /api/revoke               – revoke a registered document, with reason     (admin)
 * GET  /api/verifications        – verification audit log (chain of custody)
 * GET  /api/stats                – basic statistics
 * GET  /api/qrcode/:hash         – QR code PNG linking to the verification page
 * GET  /api/certificate/:hash    – printable PDF verification certificate
 */
const express  = require("express");
const crypto   = require("crypto");
const fs       = require("fs");

const upload                                 = require("../middleware/upload");
const { requireAdmin }                       = require("../middleware/auth");
const { getContract, getReadOnlyContract, blockchainStatus, deployBlock } = require("../config/blockchain");
const { tryDb, sql }                         = require("../config/db");
const { qrPng, verificationLink, writeCertificatePdf } = require("../services/certificate");

const router = express.Router();
const MAX_BATCH_FILES = 20;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", chunk => hash.update(chunk));
    stream.on("end",  ()    => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/** Normalise a user-supplied hash to 64 lowercase hex chars, or null if invalid. */
function normaliseHash(input) {
  const clean = String(input || "").trim().replace(/^0x/i, "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(clean) ? clean : null;
}

const toBytes32 = hexHash => "0x" + hexHash;

function cleanupFile(filePath) {
  try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (_) {}
}

/** Human-readable reason from an ethers v6 contract error. */
function revertReason(err) {
  return err.reason || err.shortMessage || err.message;
}

/** Find the DocumentRegistered event for a hash → tx hash + block (works without the DB). */
async function findRegistrationEvent(contract, hexHash) {
  try {
    const events = await contract.queryFilter(contract.filters.DocumentRegistered(toBytes32(hexHash)), deployBlock());
    const ev = events[0];
    return ev ? { transactionHash: ev.transactionHash, blockNumber: ev.blockNumber } : {};
  } catch (_) {
    return {};
  }
}

/**
 * Look a hash up on-chain and enrich it with DB metadata.
 * Returns { status: VERIFIED | REVOKED | NOT_FOUND, ... }.
 */
async function lookupDocument(hexHash) {
  const contract = await getReadOnlyContract();
  const [exists, revoked, registrant, timestamp, documentName] =
    await contract.verifyDocument(toBytes32(hexHash));

  if (!exists) return { status: "NOT_FOUND", sha256: hexHash };

  const meta = await tryDb("lookup metadata", async pool => {
    const r = await pool.request()
      .input("sha256_hash", sql.Char(64), hexHash)
      .query("SELECT * FROM DocumentMetadata WHERE sha256_hash = @sha256_hash");
    return r.recordset[0];
  }) || {};

  const record = {
    status:          revoked ? "REVOKED" : "VERIFIED",
    sha256:          hexHash,
    documentName,
    registrant,
    registeredAt:    new Date(Number(timestamp) * 1000).toISOString(),
    transactionHash: meta.tx_hash || null,
    blockNumber:     meta.block_number != null ? Number(meta.block_number) : null,
    fileSize:        meta.file_size_bytes != null ? Number(meta.file_size_bytes) : null,
    mimeType:        meta.mime_type || null,
    note:            meta.issuer_note || null,
    verificationUrl: verificationLink(hexHash)
  };

  if (!record.transactionHash) Object.assign(record, await findRegistrationEvent(contract, hexHash));

  if (revoked) {
    const [revokedBy, revokedAt, reason] = await contract.getRevocation(toBytes32(hexHash));
    record.revokedBy        = revokedBy;
    record.revokedAt        = Number(revokedAt) ? new Date(Number(revokedAt) * 1000).toISOString() : null;
    record.revocationReason = reason || meta.revocation_reason || null;
  }
  return record;
}

const MESSAGES = {
  VERIFIED:  "✅  Document is AUTHENTIC and unchanged.",
  REVOKED:   "🚫 Document has been REVOKED.",
  NOT_FOUND: "⚠️  Document NOT found on blockchain. It may be tampered or never registered."
};

async function logVerification(req, hexHash, result, method, fileName) {
  await tryDb("log verification", pool => pool.request()
    .input("sha256_hash", sql.Char(64),       hexHash)
    .input("result",      sql.NVarChar(20),   result)
    .input("method",      sql.NVarChar(20),   method)
    .input("file_name",   sql.NVarChar(500),  fileName || null)
    .input("client_ip",   sql.NVarChar(64),   req.ip || null)
    .input("user_agent",  sql.NVarChar(300),  (req.get("user-agent") || "").slice(0, 300))
    .query(`INSERT INTO VerificationLog (sha256_hash, result, method, file_name, client_ip, user_agent)
            VALUES (@sha256_hash, @result, @method, @file_name, @client_ip, @user_agent)`));
}

async function saveMetadata(row) {
  return tryDb("save metadata", async pool => {
    await pool.request()
      .input("document_name",   sql.NVarChar(500), row.documentName)
      .input("sha256_hash",     sql.Char(64),      row.sha256)
      .input("owner_address",   sql.NVarChar(42),  row.owner)
      .input("tx_hash",         sql.NVarChar(66),  row.txHash)
      .input("block_number",    sql.BigInt,        row.blockNumber)
      .input("file_size_bytes", sql.BigInt,        row.size)
      .input("mime_type",       sql.NVarChar(100), row.mimeType || "unknown")
      .input("issuer_note",     sql.NVarChar(500), row.note || null)
      .query(`
        INSERT INTO DocumentMetadata
          (document_name, sha256_hash, owner_address, tx_hash, block_number, file_size_bytes, mime_type, issuer_note)
        VALUES
          (@document_name, @sha256_hash, @owner_address, @tx_hash, @block_number, @file_size_bytes, @mime_type, @issuer_note)
      `);
    return true;
  }, false);
}

const dbWarning = "Registered on the blockchain, but metadata could not be saved to the database.";

// ─── POST /api/register ───────────────────────────────────────────────────────
router.post("/register", upload.single("document"), requireAdmin, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded." });

  const filePath = req.file.path;
  try {
    // 1. Compute SHA-256
    const hexHash = await computeSha256(filePath);
    const docName = (req.body.documentName || "").trim().slice(0, 200) || req.file.originalname;
    const note    = (req.body.note || "").trim().slice(0, 500);

    // 2. Pre-check so a duplicate does not cost a failed transaction
    const contract = await getContract();
    const [exists] = await contract.verifyDocument(toBytes32(hexHash));
    if (exists) {
      return res.status(409).json({ error: "This document is already registered on the blockchain.", sha256: hexHash });
    }

    // 3. Call smart contract
    const tx      = await contract.registerDocument(toBytes32(hexHash), docName);
    const receipt = await tx.wait();
    const owner   = await contract.runner.getAddress();

    // 4. Save metadata to MSSQL (best effort – the chain is the source of truth)
    const dbSaved = await saveMetadata({
      documentName: docName, sha256: hexHash, owner, txHash: receipt.hash,
      blockNumber: receipt.blockNumber, size: req.file.size, mimeType: req.file.mimetype, note
    });

    return res.json({
      success:         true,
      message:         "Document registered successfully on the blockchain.",
      sha256:          hexHash,
      transactionHash: receipt.hash,
      blockNumber:     receipt.blockNumber,
      gasUsed:         receipt.gasUsed.toString(),
      documentName:    docName,
      registrant:      owner,
      verificationUrl: verificationLink(hexHash),
      dbSaved,
      ...(dbSaved ? {} : { warning: dbWarning })
    });

  } catch (err) {
    const reason = revertReason(err);
    if (reason.includes("already registered")) {
      return res.status(409).json({ error: "This document is already registered on the blockchain." });
    }
    if (reason.includes("not an authorised issuer")) {
      return res.status(403).json({ error: "The backend wallet is not an authorised issuer on the contract." });
    }
    console.error("[register]", err);
    return res.status(500).json({ error: "Registration failed: " + reason });
  } finally {
    cleanupFile(filePath);
  }
});

// ─── POST /api/register/batch ─────────────────────────────────────────────────
router.post("/register/batch", upload.array("documents", MAX_BATCH_FILES), requireAdmin, async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: "No files uploaded." });

  try {
    const contract = await getContract();
    const items = [];
    const seen  = new Set();

    for (const f of files) {
      const sha256 = await computeSha256(f.path);
      const [exists] = await contract.verifyDocument(toBytes32(sha256));
      let skipped = null;
      if (exists)              skipped = "already registered";
      else if (seen.has(sha256)) skipped = "duplicate in this batch";
      seen.add(sha256);
      items.push({ file: f, sha256, documentName: f.originalname, skipped });
    }

    const toRegister = items.filter(i => !i.skipped);
    let receipt = null;
    if (toRegister.length) {
      const tx = await contract.registerBatch(
        toRegister.map(i => toBytes32(i.sha256)),
        toRegister.map(i => i.documentName)
      );
      receipt = await tx.wait();
      const owner = await contract.runner.getAddress();
      for (const i of toRegister) {
        i.dbSaved = await saveMetadata({
          documentName: i.documentName, sha256: i.sha256, owner, txHash: receipt.hash,
          blockNumber: receipt.blockNumber, size: i.file.size, mimeType: i.file.mimetype
        });
      }
    }

    return res.json({
      success:         true,
      registered:      toRegister.length,
      skipped:         items.length - toRegister.length,
      transactionHash: receipt?.hash || null,
      blockNumber:     receipt?.blockNumber || null,
      gasUsed:         receipt?.gasUsed.toString() || null,
      results: items.map(i => ({
        documentName: i.documentName,
        sha256:       i.sha256,
        status:       i.skipped ? "SKIPPED" : "REGISTERED",
        reason:       i.skipped,
        dbSaved:      i.dbSaved
      }))
    });
  } catch (err) {
    console.error("[register/batch]", err);
    return res.status(500).json({ error: "Batch registration failed: " + revertReason(err) });
  } finally {
    files.forEach(f => cleanupFile(f.path));
  }
});

// ─── POST /api/verify ────────────────────────────────────────────────────────
router.post("/verify", upload.single("document"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded." });

  const filePath = req.file.path;
  try {
    const hexHash = await computeSha256(filePath);
    const record  = await lookupDocument(hexHash);
    await logVerification(req, hexHash, record.status, "upload", req.file.originalname);
    return res.json({ ...record, message: MESSAGES[record.status] });
  } catch (err) {
    console.error("[verify]", err);
    return res.status(500).json({ error: "Verification failed: " + revertReason(err) });
  } finally {
    cleanupFile(filePath);
  }
});

// ─── GET /api/verify/:hash ───────────────────────────────────────────────────
// Used by the browser's "private mode" (file hashed locally, never uploaded)
// and by QR-code links.
router.get("/verify/:hash", async (req, res) => {
  const hexHash = normaliseHash(req.params.hash);
  if (!hexHash) return res.status(400).json({ error: "Invalid SHA-256 hash (expected 64 hex characters)." });

  try {
    const record = await lookupDocument(hexHash);
    const method = ["qr", "local"].includes(req.query.source) ? req.query.source : "hash";
    await logVerification(req, hexHash, record.status, method, null);
    return res.json({ ...record, message: MESSAGES[record.status] });
  } catch (err) {
    console.error("[verify/hash]", err);
    return res.status(500).json({ error: "Verification failed: " + revertReason(err) });
  }
});

// ─── GET /api/history ────────────────────────────────────────────────────────
async function historyFromDb({ q, status, limit }) {
  return tryDb("history", async pool => {
    const request = pool.request().input("limit", sql.Int, limit);
    const where = [];
    if (q) {
      request.input("q", sql.NVarChar(200), `%${q}%`);
      where.push("(document_name LIKE @q OR sha256_hash LIKE @q OR tx_hash LIKE @q)");
    }
    if (status) {
      request.input("status", sql.NVarChar(20), status);
      where.push("status = @status");
    }
    const r = await request.query(`
      SELECT TOP (@limit)
        id, document_name, sha256_hash, owner_address, tx_hash, block_number,
        registered_at, status, file_size_bytes, mime_type, issuer_note,
        revoked_at, revocation_reason
      FROM DocumentMetadata
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY registered_at DESC
    `);
    return r.recordset;
  });
}

/** Rebuild the history from on-chain events – used when the DB is unavailable. */
async function historyFromChain({ q, status, limit }) {
  const contract = await getReadOnlyContract();
  const events = await contract.queryFilter(contract.filters.DocumentRegistered(), deployBlock());
  const records = [];
  for (const ev of events.reverse().slice(0, 500)) {
    const [docHash, registrant, timestamp, documentName] = ev.args;
    const sha256 = docHash.slice(2);
    const [, revoked] = await contract.verifyDocument(docHash);
    records.push({
      document_name: documentName,
      sha256_hash:   sha256,
      owner_address: registrant,
      tx_hash:       ev.transactionHash,
      block_number:  ev.blockNumber,
      registered_at: new Date(Number(timestamp) * 1000).toISOString(),
      status:        revoked ? "Revoked" : "Active"
    });
  }
  const needle = (q || "").toLowerCase();
  return records
    .filter(r => !status || r.status === status)
    .filter(r => !needle || [r.document_name, r.sha256_hash, r.tx_hash].some(v => v.toLowerCase().includes(needle)))
    .slice(0, limit);
}

async function getHistory(query) {
  const opts = {
    q:      (query.q || "").trim().slice(0, 200),
    status: ["Active", "Revoked"].includes(query.status) ? query.status : "",
    limit:  Math.min(Math.max(parseInt(query.limit) || 100, 1), 1000)
  };
  const dbRecords = await historyFromDb(opts);
  if (dbRecords) return { source: "database", records: dbRecords };
  return { source: "blockchain", records: await historyFromChain(opts) };
}

router.get("/history", async (req, res) => {
  try {
    const { source, records } = await getHistory(req.query);
    return res.json({ success: true, source, records });
  } catch (err) {
    console.error("[history]", err);
    return res.status(500).json({ error: "Could not fetch history: " + revertReason(err) });
  }
});

// ─── GET /api/history/export.csv ─────────────────────────────────────────────
function csvCell(value) {
  let s = value instanceof Date ? value.toISOString() : String(value ?? "");
  // Neutralise spreadsheet formula injection (=, +, -, @ at the start of a cell)
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

router.get("/history/export.csv", async (req, res) => {
  try {
    const { records } = await getHistory({ ...req.query, limit: 1000 });
    const cols = ["document_name", "sha256_hash", "owner_address", "tx_hash", "block_number",
                  "registered_at", "status", "revoked_at", "revocation_reason", "file_size_bytes", "mime_type"];
    const lines = [cols.join(",")].concat(records.map(r => cols.map(c => csvCell(r[c])).join(",")));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="document-registry-${Date.now()}.csv"`);
    return res.send("﻿" + lines.join("\r\n"));
  } catch (err) {
    return res.status(500).json({ error: "Export failed: " + revertReason(err) });
  }
});

// ─── POST /api/revoke ────────────────────────────────────────────────────────
router.post("/revoke", requireAdmin, async (req, res) => {
  const hexHash = normaliseHash(req.body.sha256Hash);
  if (!hexHash) return res.status(400).json({ error: "A valid sha256Hash is required." });
  const reason = String(req.body.reason || "").trim().slice(0, 300);

  try {
    const contract = await getContract();
    const tx = reason
      ? await contract.revokeDocumentWithReason(toBytes32(hexHash), reason)
      : await contract.revokeDocument(toBytes32(hexHash));
    const receipt = await tx.wait();

    // Update status in DB
    await tryDb("revoke metadata", pool => pool.request()
      .input("sha256_hash", sql.Char(64),        hexHash)
      .input("reason",      sql.NVarChar(500),   reason || null)
      .input("tx",          sql.NVarChar(66),    receipt.hash)
      .query(`UPDATE DocumentMetadata
              SET status = 'Revoked', revoked_at = GETDATE(), revocation_reason = @reason, revoke_tx_hash = @tx
              WHERE sha256_hash = @sha256_hash`));

    return res.json({ success: true, message: "Document revoked successfully.", transactionHash: receipt.hash });
  } catch (err) {
    const msg = revertReason(err);
    const code = /not registered|already revoked|Not authorised/.test(msg) ? 400 : 500;
    if (code === 500) console.error("[revoke]", err);
    return res.status(code).json({ error: "Revocation failed: " + msg });
  }
});

// ─── GET /api/verifications ──────────────────────────────────────────────────
router.get("/verifications", async (req, res) => {
  const hexHash = req.query.hash ? normaliseHash(req.query.hash) : null;
  if (req.query.hash && !hexHash) return res.status(400).json({ error: "Invalid hash." });

  const records = await tryDb("verification log", async pool => {
    const request = pool.request();
    if (hexHash) request.input("h", sql.Char(64), hexHash);
    const r = await request.query(`
      SELECT TOP 200 id, sha256_hash, result, method, file_name, client_ip, verified_at
      FROM VerificationLog
      ${hexHash ? "WHERE sha256_hash = @h" : ""}
      ORDER BY verified_at DESC
    `);
    return r.recordset;
  });
  if (!records) return res.status(503).json({ error: "Verification log requires the database." });
  return res.json({ success: true, records });
});

// ─── GET /api/stats ──────────────────────────────────────────────────────────
router.get("/stats", async (req, res) => {
  try {
    const db = await tryDb("stats", async pool => {
      const r = await pool.request().query(`
        SELECT
          COUNT(*)                                             AS total,
          SUM(CASE WHEN status = 'Active'  THEN 1 ELSE 0 END)  AS active,
          SUM(CASE WHEN status = 'Revoked' THEN 1 ELSE 0 END)  AS revoked,
          (SELECT COUNT(*) FROM VerificationLog)                AS verifications,
          (SELECT COUNT(*) FROM VerificationLog WHERE result = 'NOT_FOUND') AS failed_verifications
        FROM DocumentMetadata
      `);
      return r.recordset[0];
    });
    const contract   = await getReadOnlyContract();
    const chainCount = await contract.getDocumentCount();
    return res.json({ db, blockchain_count: chainCount.toString() });
  } catch (err) {
    return res.status(500).json({ error: revertReason(err) });
  }
});

// ─── GET /api/qrcode/:hash ───────────────────────────────────────────────────
router.get("/qrcode/:hash", async (req, res) => {
  const hexHash = normaliseHash(req.params.hash);
  if (!hexHash) return res.status(400).json({ error: "Invalid hash." });
  try {
    const png = await qrPng(hexHash);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(png);
  } catch (err) {
    return res.status(500).json({ error: "QR generation failed: " + err.message });
  }
});

// ─── GET /api/certificate/:hash ──────────────────────────────────────────────
router.get("/certificate/:hash", async (req, res) => {
  const hexHash = normaliseHash(req.params.hash);
  if (!hexHash) return res.status(400).json({ error: "Invalid hash." });
  try {
    const [record, chainInfo] = await Promise.all([lookupDocument(hexHash), blockchainStatus()]);
    if (record.status === "NOT_FOUND") {
      return res.status(404).json({ error: "No registration found for this hash – no certificate can be issued." });
    }
    return await writeCertificatePdf(res, record, chainInfo);
  } catch (err) {
    console.error("[certificate]", err);
    if (!res.headersSent) return res.status(500).json({ error: "Certificate failed: " + revertReason(err) });
  }
});

module.exports = router;
