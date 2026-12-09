/**
 * middleware/auth.js
 * Protects write operations (register / revoke) with an admin API key.
 *
 * Verification stays public – anyone (employer, court, university) can check
 * a document – but only the issuing institution may write to the ledger.
 * If ADMIN_API_KEY is empty the check is disabled (handy for local demos).
 */
const crypto = require("crypto");

const ADMIN_API_KEY = process.env.ADMIN_API_KEY || "";

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function requireAdmin(req, res, next) {
  if (!ADMIN_API_KEY) return next();
  const supplied = req.get("x-api-key") || "";
  if (supplied && safeEqual(supplied, ADMIN_API_KEY)) return next();

  // multer has already written the upload to disk – don't leave it behind
  const fs = require("fs");
  const files = [].concat(req.file || [], req.files || []);
  files.forEach(f => { try { fs.unlinkSync(f.path); } catch (_) {} });

  return res.status(401).json({ error: "Admin API key required for this action." });
}

module.exports = { requireAdmin, adminKeyRequired: Boolean(ADMIN_API_KEY) };
