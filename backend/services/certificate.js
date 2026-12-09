/**
 * services/certificate.js
 * QR codes and printable PDF verification certificates.
 */
// Loaded lazily so the rest of the app still runs if these packages are missing
function load(name) {
  try { return require(name); }
  catch (_) { throw new Error(`Package '${name}' is not installed – run \`npm install\` in backend/.`); }
}

function publicUrl() {
  return (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, "");
}

/** Link encoded in the QR code – opening it auto-verifies the hash. */
function verificationLink(hexHash) {
  return `${publicUrl()}/?verify=${hexHash}`;
}

function qrPng(hexHash) {
  return load("qrcode").toBuffer(verificationLink(hexHash), { type: "png", width: 300, margin: 1 });
}

const STATUS_STYLE = {
  VERIFIED:  { color: "#15803d", label: "AUTHENTIC - registered and not revoked" },
  REVOKED:   { color: "#b45309", label: "REVOKED - no longer valid" },
  NOT_FOUND: { color: "#b91c1c", label: "NOT FOUND - tampered or never registered" }
};

/**
 * Stream a one-page PDF certificate to `res`.
 * `record` is the object returned by lookupDocument() in routes/documents.js.
 */
async function writeCertificatePdf(res, record, chainInfo) {
  const qr = await qrPng(record.sha256);
  const style = STATUS_STYLE[record.status] || STATUS_STYLE.NOT_FOUND;

  const PDFDocument = load("pdfkit");
  const doc = new PDFDocument({ size: "A4", margin: 50, info: {
    Title: "Document Integrity Verification Certificate",
    Author: "BlockVerify"
  }});
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="verification-${record.sha256.slice(0, 12)}.pdf"`);
  doc.pipe(res);

  doc.fontSize(20).fillColor("#1e3a8a").text("Document Integrity Verification Certificate", { align: "center" });
  doc.moveDown(0.3).fontSize(10).fillColor("#64748b")
     .text("Blockchain-Based Document Integrity Verification System", { align: "center" });
  doc.moveDown(1.2);

  doc.fontSize(16).fillColor(style.color).text(`Status: ${record.status}`, { align: "center" });
  doc.fontSize(11).text(style.label, { align: "center" });
  doc.moveDown(1.2);

  const rows = [
    ["Document name",    record.documentName],
    ["SHA-256 hash",     record.sha256],
    ["Registered by",    record.registrant],
    ["Registered at",    record.registeredAt && new Date(record.registeredAt).toUTCString()],
    ["Transaction hash", record.transactionHash],
    ["Block number",     record.blockNumber],
    ["Revoked at",       record.revokedAt && new Date(record.revokedAt).toUTCString()],
    ["Revocation reason", record.revocationReason],
    ["Contract address", chainInfo.contractAddress],
    ["Chain ID / network", chainInfo.chainId && `${chainInfo.chainId} (${chainInfo.network || "unknown"})`],
    ["Certificate generated", new Date().toUTCString()]
  ].filter(([, v]) => v !== undefined && v !== null && v !== "");

  for (const [label, value] of rows) {
    const y = doc.y;
    doc.fontSize(9).fillColor("#64748b").text(label, 50, y, { width: 130 });
    doc.fontSize(9).fillColor("#0f172a").font("Courier").text(String(value), 185, y, { width: 360 });
    doc.font("Helvetica").moveDown(0.6);
  }

  doc.moveDown(1);
  const qrX = (doc.page.width - 150) / 2;
  doc.image(qr, qrX, doc.y, { width: 150 });
  doc.y += 160;
  doc.fontSize(9).fillColor("#334155")
     .text("Scan to re-verify this document against the blockchain:", { align: "center" })
     .fillColor("#1d4ed8").text(verificationLink(record.sha256), { align: "center", link: verificationLink(record.sha256) });

  doc.moveDown(1.5).fontSize(8).fillColor("#64748b").text(
    "How to independently verify: compute the SHA-256 hash of the original file " +
    "(e.g. `certutil -hashfile <file> SHA256` on Windows or `sha256sum <file>` on Linux) and confirm it " +
    "matches the hash above. Then call verifyDocument(0x<hash>) on the contract address above. " +
    "This certificate only attests to the state of the ledger at the time it was generated.",
    { align: "justify" }
  );

  doc.end();
}

module.exports = { qrPng, verificationLink, writeCertificatePdf };
