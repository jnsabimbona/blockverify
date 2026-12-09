/**
 * app.js  –  BlockVerify front-end logic
 */
const API = "";  // same origin; change to "http://localhost:3000" if serving separately

const $ = id => document.getElementById(id);

// ─── Tab navigation ──────────────────────────────────────────────────────────
function showTab(name) {
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.id === "tab-" + name));
  if (name === "history") loadHistory();
  if (name === "audit")   loadAudit();
}
document.querySelectorAll(".nav-btn").forEach(btn =>
  btn.addEventListener("click", () => showTab(btn.dataset.tab)));

// ─── System status (header pills) ────────────────────────────────────────────
let adminKeyRequired = false;

async function loadHealth() {
  try {
    const h = await apiFetch("/api/health");
    setPill("pill-chain", h.blockchain.ok,
      h.blockchain.ok ? `Blockchain OK – chain ${h.blockchain.chainId}, block ${h.blockchain.blockNumber}` : h.blockchain.error);
    setPill("pill-db", h.database.ok,
      h.database.ok ? `Database OK – ${h.database.database}` : `Database unavailable – ${h.database.error}. Running in blockchain-only mode.`);
    adminKeyRequired = h.adminKeyRequired;
    $("btn-admin-key").classList.toggle("hidden", !adminKeyRequired);
    updateKeyLabel();
  } catch (_) {
    setPill("pill-chain", false, "Backend unreachable");
    setPill("pill-db", false, "Backend unreachable");
  }
}
function setPill(id, ok, title) {
  const el = $(id);
  el.classList.toggle("ok", ok);
  el.classList.toggle("bad", !ok);
  el.title = title;
}
loadHealth();
setInterval(loadHealth, 30000);

// ─── Admin API key (only when the server requires one) ──────────────────────
function getAdminKey() {
  try { return sessionStorage.getItem("adminKey") || ""; } catch (_) { return ""; }
}
function updateKeyLabel() {
  $("admin-key-label").textContent = getAdminKey() ? "Admin ✓" : "Admin key";
}
$("btn-admin-key").addEventListener("click", () => {
  const key = prompt("Enter the admin API key (needed to register or revoke).\nLeave empty to clear.", "");
  if (key === null) return;
  try { key ? sessionStorage.setItem("adminKey", key.trim()) : sessionStorage.removeItem("adminKey"); } catch (_) {}
  updateKeyLabel();
});
function adminHeaders(extra = {}) {
  const key = getAdminKey();
  return key ? { ...extra, "x-api-key": key } : extra;
}

// ─── Generic drop-zone wiring ────────────────────────────────────────────────
function wireDropZone(zoneId, inputId, onFiles) {
  const zone  = $(zoneId);
  const input = $(inputId);

  zone.addEventListener("click", () => input.click());
  zone.addEventListener("dragover",  e => { e.preventDefault(); zone.classList.add("dragover"); });
  zone.addEventListener("dragleave", ()  => zone.classList.remove("dragover"));
  zone.addEventListener("drop", e => {
    e.preventDefault();
    zone.classList.remove("dragover");
    if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]);
  });
  input.addEventListener("change", () => {
    if (input.files.length) onFiles([...input.files]);
    input.value = "";
  });
}

function renderFileList(listId, files) {
  const list = $(listId);
  list.innerHTML = files.map(f =>
    `<li><span class="fi-name">${esc(f.name)}</span><span class="fi-size">${formatBytes(f.size)}</span></li>`).join("");
  list.classList.toggle("hidden", !files.length);
}

// ─── Register ────────────────────────────────────────────────────────────────
let regFiles = [];

wireDropZone("reg-drop-zone", "reg-file", files => {
  const multiple = $("reg-drop-zone").querySelector("input").multiple;
  regFiles = files.slice(0, multiple ? 20 : 1);
  if (files.length > 20) toast("Only the first 20 files will be registered.", true);
  renderFileList("reg-file-list", regFiles);
  $("reg-options").classList.toggle("hidden", regFiles.length !== 1);
  $("btn-register").disabled = !regFiles.length;
  $("btn-register").innerHTML = regFiles.length > 1
    ? `<span class="btn-icon">⛓️</span> Register ${regFiles.length} documents (one transaction)`
    : `<span class="btn-icon">⛓️</span> Register on Blockchain`;
});

$("btn-register").addEventListener("click", async () => {
  const btn = $("btn-register");
  const res = $("reg-result");
  if (!regFiles.length) return;
  const label = btn.innerHTML;

  showLoading(btn, "Registering…");
  res.className = "result-box hidden";

  try {
    if (regFiles.length === 1) {
      const fd = new FormData();
      fd.append("document", regFiles[0]);
      fd.append("documentName", $("reg-doc-name").value);
      fd.append("note", $("reg-note").value);
      const data = await apiFetch("/api/register", { method: "POST", body: fd, headers: adminHeaders() });
      res.className = "result-box status-success";
      res.innerHTML = `
        <div class="result-title">✅ Document Registered Successfully</div>
        <div class="result-with-qr">
          <div>
            ${row("Document Name", data.documentName, false)}
            ${row("SHA-256 Hash", data.sha256)}
            ${row("Tx Hash", data.transactionHash)}
            ${row("Block", data.blockNumber, false)}
            ${row("Issuer", data.registrant)}
            ${row("Gas Used", data.gasUsed, false)}
            ${data.warning ? `<p class="warn-note">⚠️ ${esc(data.warning)}</p>` : ""}
          </div>
          ${qrBlock(data.sha256)}
        </div>
        ${actionButtons(data.sha256, data.verificationUrl)}
      `;
      toast("Document registered on blockchain!");
    } else {
      const fd = new FormData();
      regFiles.forEach(f => fd.append("documents", f));
      const data = await apiFetch("/api/register/batch", { method: "POST", body: fd, headers: adminHeaders() });
      res.className = "result-box status-success";
      res.innerHTML = `
        <div class="result-title">✅ Batch processed: ${data.registered} registered, ${data.skipped} skipped</div>
        ${data.transactionHash ? row("Tx Hash", data.transactionHash) + row("Block", data.blockNumber, false) + row("Gas Used", data.gasUsed, false) : ""}
        <table class="mini-table">
          <thead><tr><th>File</th><th>Status</th><th>SHA-256</th><th></th></tr></thead>
          <tbody>${data.results.map(r => `
            <tr>
              <td>${esc(r.documentName)}</td>
              <td><span class="badge badge-${r.status === "REGISTERED" ? "active" : "revoked"}">${r.status}</span>
                  ${r.reason ? `<small>${esc(r.reason)}</small>` : ""}</td>
              <td><div class="td-hash" title="${esc(r.sha256)}">${esc(r.sha256)}</div></td>
              <td>${r.status === "REGISTERED" ? `<a class="btn-link" href="/api/certificate/${r.sha256}">PDF</a>` : ""}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      `;
      toast(`${data.registered} document(s) registered.`);
    }
  } catch (err) {
    res.className = "result-box status-error";
    res.innerHTML = `<div class="result-title">❌ Registration Failed</div><p>${esc(err.message)}</p>`;
  }

  res.classList.remove("hidden");
  resetBtn(btn, label);
});

// ─── Verify ──────────────────────────────────────────────────────────────────
let verFile = null;

function verMode() {
  return document.querySelector('input[name="ver-mode"]:checked').value;
}
function updateVerifyButton() {
  const mode = verMode();
  $("ver-file-area").classList.toggle("hidden", mode === "hash");
  $("ver-hash-area").classList.toggle("hidden", mode !== "hash");
  $("btn-verify").disabled = mode === "hash"
    ? !/^(0x)?[0-9a-fA-F]{64}$/.test($("ver-hash-input").value.trim())
    : !verFile;
}
document.querySelectorAll('input[name="ver-mode"]').forEach(r => r.addEventListener("change", updateVerifyButton));
$("ver-hash-input").addEventListener("input", updateVerifyButton);
$("ver-hash-input").addEventListener("keydown", e => { if (e.key === "Enter" && !$("btn-verify").disabled) $("btn-verify").click(); });

wireDropZone("ver-drop-zone", "ver-file", files => {
  verFile = files[0];
  renderFileList("ver-file-list", [verFile]);
  updateVerifyButton();
});

/** SHA-256 in the browser via Web Crypto – the file never leaves this computer. */
async function sha256OfFile(file) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

$("btn-verify").addEventListener("click", async () => {
  const btn  = $("btn-verify");
  const mode = verMode();
  showLoading(btn, "Verifying…");
  $("ver-result").className = "result-box hidden";

  try {
    let data;
    if (mode === "hash") {
      data = await apiFetch(`/api/verify/${encodeURIComponent($("ver-hash-input").value.trim())}`);
    } else if (mode === "local") {
      if (!window.crypto?.subtle) {
        throw new Error("Private mode needs a secure context (https or localhost). Use Upload mode instead.");
      }
      showLoading(btn, "Hashing locally…");
      const hash = await sha256OfFile(verFile);
      showLoading(btn, "Checking blockchain…");
      data = await apiFetch(`/api/verify/${hash}?source=local`);
    } else {
      const fd = new FormData();
      fd.append("document", verFile);
      data = await apiFetch("/api/verify", { method: "POST", body: fd });
    }
    renderVerifyResult(data);
  } catch (err) {
    const res = $("ver-result");
    res.className = "result-box status-error";
    res.innerHTML = `<div class="result-title">❌ Verification Failed</div><p>${esc(err.message)}</p>`;
    res.classList.remove("hidden");
  }

  resetBtn(btn, `<span class="btn-icon">🔍</span> Verify Integrity`);
  updateVerifyButton();
});

function renderVerifyResult(data) {
  const res = $("ver-result");
  const statusMap = {
    VERIFIED:  { cls: "status-verified",  icon: "✅", label: "Document is AUTHENTIC" },
    NOT_FOUND: { cls: "status-not_found", icon: "⚠️",  label: "Document NOT FOUND / Tampered" },
    REVOKED:   { cls: "status-revoked",   icon: "🚫", label: "Document REVOKED" }
  };
  const s = statusMap[data.status] || { cls: "status-error", icon: "❓", label: data.status };

  let rows = `
    <div class="result-title">${s.icon} ${s.label}</div>
    ${row("Status", data.status, false)}
    ${row("SHA-256 Hash", data.sha256)}
  `;
  if (data.documentName)     rows += row("Document Name",  data.documentName, false);
  if (data.registrant)       rows += row("Registered By",  data.registrant);
  if (data.registeredAt)     rows += row("Registered At",  new Date(data.registeredAt).toLocaleString(), false);
  if (data.transactionHash)  rows += row("Tx Hash",        data.transactionHash);
  if (data.blockNumber)      rows += row("Block",          data.blockNumber, false);
  if (data.note)             rows += row("Issuer Note",    data.note, false);
  if (data.revokedAt)        rows += row("Revoked At",     new Date(data.revokedAt).toLocaleString(), false);
  if (data.revocationReason) rows += row("Revocation Reason", data.revocationReason, false);
  if (data.status === "NOT_FOUND") {
    rows += `<p class="warn-note">No registration matches this fingerprint. Either the document was modified
             (even one byte changes the hash) or it was never registered.</p>`;
  }
  if (data.status !== "NOT_FOUND") rows += actionButtons(data.sha256, data.verificationUrl);

  res.className = `result-box ${s.cls}`;
  res.innerHTML = rows;
  res.classList.remove("hidden");
  toast(s.label, data.status !== "VERIFIED");
}

// ─── Deep link from a QR code:  /?verify=<sha256> ────────────────────────────
(function handleDeepLink() {
  const hash = new URLSearchParams(location.search).get("verify");
  if (!hash) return;
  showTab("verify");
  document.querySelector('input[name="ver-mode"][value="hash"]').checked = true;
  $("ver-hash-input").value = hash;
  updateVerifyButton();
  apiFetch(`/api/verify/${encodeURIComponent(hash)}?source=qr`)
    .then(renderVerifyResult)
    .catch(err => toast(err.message, true));
})();

// ─── History ─────────────────────────────────────────────────────────────────
$("btn-refresh").addEventListener("click", loadHistory);
$("hist-status").addEventListener("change", loadHistory);
let searchTimer;
$("hist-search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadHistory, 300);
});
$("btn-export").addEventListener("click", () => {
  location.href = "/api/history/export.csv?" + historyQuery();
});

function historyQuery() {
  return new URLSearchParams({ q: $("hist-search").value.trim(), status: $("hist-status").value }).toString();
}

async function loadHistory() {
  const tbody  = $("history-tbody");
  const table  = $("history-table");
  const empty  = $("history-empty");
  const stats  = $("stats-bar");
  const source = $("history-source");

  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text2)">Loading…</td></tr>';
  table.classList.remove("hidden");
  empty.classList.add("hidden");

  try {
    const [histData, statsData] = await Promise.all([
      apiFetch("/api/history?" + historyQuery()),
      apiFetch("/api/stats").catch(() => null)
    ]);

    // Stats pills
    if (statsData) {
      const db = statsData.db;
      stats.innerHTML = (db ? `
        <div class="stat-pill">Total: <strong>${db.total}</strong></div>
        <div class="stat-pill">Active: <strong>${db.active ?? 0}</strong></div>
        <div class="stat-pill">Revoked: <strong>${db.revoked ?? 0}</strong></div>
        <div class="stat-pill">Verifications: <strong>${db.verifications ?? 0}</strong></div>
        <div class="stat-pill">Failed checks: <strong>${db.failed_verifications ?? 0}</strong></div>` : "") + `
        <div class="stat-pill">On-chain: <strong>${statsData.blockchain_count}</strong></div>`;
    }

    source.classList.toggle("hidden", histData.source !== "blockchain");
    source.textContent = "⚠️ Database unavailable – history rebuilt from on-chain events.";

    const records = histData.records || [];
    if (!records.length) {
      table.classList.add("hidden");
      empty.classList.remove("hidden");
      return;
    }

    tbody.innerHTML = records.map((r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td class="td-name" title="${esc(r.document_name)}">${esc(r.document_name)}</td>
        <td><div class="td-hash" title="${esc(r.sha256_hash)}">${esc(r.sha256_hash)}</div></td>
        <td>${new Date(r.registered_at).toLocaleString()}</td>
        <td><span class="badge badge-${esc(r.status.toLowerCase())}" title="${esc(r.revocation_reason || "")}">${esc(r.status)}</span></td>
        <td class="td-actions">
          <a class="btn-link" href="/api/certificate/${esc(r.sha256_hash)}" title="Download PDF certificate">📄</a>
          <a class="btn-link" href="/api/qrcode/${esc(r.sha256_hash)}" target="_blank" title="QR code">🔳</a>
          ${r.status === "Active"
            ? `<button class="btn-revoke" data-hash="${esc(r.sha256_hash)}">Revoke</button>` : ""}
        </td>
      </tr>
    `).join("");
    tbody.querySelectorAll(".btn-revoke").forEach(b =>
      b.addEventListener("click", () => revokeDoc(b.dataset.hash, b)));
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--danger)">${esc(err.message)}</td></tr>`;
  }
}

async function revokeDoc(hash, btn) {
  const reason = prompt("Revoke this document on the blockchain? This cannot be undone.\n\nReason (optional):", "");
  if (reason === null) return;
  btn.disabled = true;
  btn.textContent = "…";
  try {
    await apiFetch("/api/revoke", {
      method:  "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body:    JSON.stringify({ sha256Hash: hash, reason })
    });
    toast("Document revoked.");
    loadHistory();
  } catch (err) {
    toast("Revocation failed: " + err.message, true);
    btn.disabled = false;
    btn.textContent = "Revoke";
  }
}

// ─── Audit log ───────────────────────────────────────────────────────────────
$("btn-audit-refresh").addEventListener("click", loadAudit);
$("audit-hash").addEventListener("change", loadAudit);

async function loadAudit() {
  const table = $("audit-table");
  const tbody = $("audit-tbody");
  const empty = $("audit-empty");
  const hash  = $("audit-hash").value.trim();
  try {
    const data = await apiFetch("/api/verifications" + (hash ? "?hash=" + encodeURIComponent(hash) : ""));
    const rows = data.records || [];
    table.classList.toggle("hidden", !rows.length);
    empty.classList.toggle("hidden", !!rows.length);
    $("audit-empty-msg").textContent = "No verifications recorded yet.";
    const cls = { VERIFIED: "active", REVOKED: "revoked", NOT_FOUND: "notfound" };
    tbody.innerHTML = rows.map(r => `
      <tr>
        <td>${new Date(r.verified_at).toLocaleString()}</td>
        <td><span class="badge badge-${cls[r.result] || "revoked"}">${esc(r.result)}</span></td>
        <td>${esc(r.method)}</td>
        <td><div class="td-hash" title="${esc(r.sha256_hash)}">${esc(r.sha256_hash)}</div></td>
        <td class="td-name">${esc(r.file_name || "—")}</td>
        <td>${esc(r.client_ip || "—")}</td>
      </tr>`).join("");
  } catch (err) {
    table.classList.add("hidden");
    empty.classList.remove("hidden");
    $("audit-empty-msg").textContent = err.message;
  }
}

// ─── Shared result fragments ─────────────────────────────────────────────────
function qrBlock(hash) {
  return `<div class="qr-box"><img src="/api/qrcode/${esc(hash)}" alt="Verification QR code" width="140" height="140" />
          <small>Scan to verify</small></div>`;
}
function actionButtons(hash, url) {
  return `<div class="result-actions">
    <a class="btn-secondary" href="/api/certificate/${esc(hash)}">📄 Download certificate (PDF)</a>
    <button class="btn-secondary" data-copy="${esc(url || "")}">🔗 Copy verification link</button>
    <button class="btn-secondary" data-copy="${esc(hash)}">#️⃣ Copy hash</button>
  </div>`;
}
document.addEventListener("click", e => {
  const btn = e.target.closest("[data-copy]");
  if (btn) copyText(btn.dataset.copy);
});
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied to clipboard."); }
  catch (_) { prompt("Copy this:", text); }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
async function apiFetch(url, opts = {}) {
  let resp;
  try {
    resp = await fetch(API + url, opts);
  } catch (_) {
    throw new Error("Cannot reach the server. Is the backend running?");
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || resp.statusText);
  return data;
}

function showLoading(btn, label) {
  btn.disabled = true;
  btn.innerHTML = `<div class="loading-bar"></div>${label}`;
}
function resetBtn(btn, label) {
  btn.disabled = false;
  btn.innerHTML = label;
}

function row(label, value, mono = true) {
  return `<div class="result-row"><span class="result-label">${esc(label)}</span><span class="result-value${mono ? " result-hash" : ""}">${esc(String(value))}</span></div>`;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(bytes) {
  if (bytes < 1024)        return bytes + " B";
  if (bytes < 1048576)     return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1073741824)  return (bytes / 1048576).toFixed(1) + " MB";
  return (bytes / 1073741824).toFixed(2) + " GB";
}

let toastTimer;
function toast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = "toast" + (isError ? " toast-error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3500);
}
