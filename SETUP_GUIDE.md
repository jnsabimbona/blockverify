# 🛡️ Blockchain-Based Document Integrity Verification System — v2

**Project by:** Justin Nsabimbona | NFSU Goa | 2026

---

## 🆕 What's new in v2

| Area | Improvement |
|------|-------------|
| Smart contract | **Authorised issuers** (`addIssuer` / `removeIssuer`): only approved institutions can register, matching Report §3.6 |
| Smart contract | **Batch registration** (`registerBatch`): up to 50 documents in one atomic transaction |
| Smart contract | **Revocation reason** stored on-chain (`revokeDocumentWithReason`, `getRevocation`) |
| Smart contract | `getDocumentHashAt(i)`, `transferOwnership`, zero-hash rejection. **24 tests** (was 13) |
| Verification | **🔒 Private mode**: the file is hashed *in the browser* (Web Crypto API) and never uploaded |
| Verification | **Verify by hash**: paste a SHA-256 value |
| Verification | **QR codes**: each registered document gets a QR code that opens the verification page directly |
| Verification | **PDF verification certificate** with all on-chain evidence + QR code |
| Forensics | **Verification audit log** (chain of custody): every check is logged with result, method, time and IP |
| Resilience | **Blockchain-only mode**: if SQL Server is down, register/verify still work and history is rebuilt from on-chain events |
| Resilience | Clear errors when the Hardhat node was restarted (contract gone) or unreachable |
| Security | Optional **admin API key** for register/revoke (verification stays public) |
| Security | Duplicate pre-check (no wasted transaction), CSV-injection-safe export, malformed input → 400 |
| UI | Multi-file upload, search/filter, CSV export, live status pills (Chain / DB), audit-log tab |
| Deployment | Ready-made **Sepolia** and **Polygon Amoy** testnet networks; Docker file for SQL Server |

---

## ✅ Prerequisites

| Tool | Needed for | Notes |
|------|-----------|-------|
| **Node.js** v20 / v22 LTS (v23+ also works) | everything | `node --version` |
| **SQL Server** 2019/2022 (Developer or Express) **or** Docker Desktop | metadata + audit log | *Optional*: the app runs without it |
| SSMS | optional, to view tables | |

---

## 🚀 Running the project (Windows, PowerShell)

You need **3 terminals**, all opened in the project folder `blockchain-doc-verify`.

### Step 1 — Install dependencies (once)

```powershell
npm install
cd backend; npm install; cd ..
```

> **Error `SELF_SIGNED_CERT_IN_CHAIN`?** Your antivirus or network proxy is intercepting HTTPS.
> Tell Node to trust the Windows certificate store, then run the install again:
> ```powershell
> $env:NODE_OPTIONS="--use-system-ca"
> ```

### Step 2 — Run the contract tests

```powershell
npx hardhat test
```
Expected: `24 passing`.

> **Hangs at "Downloading compiler" or certificate errors?** Use the offline config, which uses
> the compiler bundled in `node_modules`. Add `--config hardhat.offline.config.js` to **every**
> hardhat command (test, node, run):
> ```powershell
> npx hardhat --config hardhat.offline.config.js test
> ```

### Step 3 — Terminal 1: start the local blockchain (leave running)

```powershell
npx hardhat node
```

### Step 4 — Terminal 2: deploy the contract

```powershell
npm run deploy
```
This writes `backend/config/deployment.json`. The deployer (Hardhat Account #0) is the owner
and the first authorised issuer.

> ⚠️ **Every time you restart `npx hardhat node`, the chain is wiped.** Run `npm run deploy` again
> and restart the backend. The status pill in the UI turns red and explains this if you forget.
> Old DB rows then refer to a chain that no longer exists. For a clean demo, truncate the tables
> or run with `DB_ENABLED=false`.

### Step 5 — (Optional) Set up SQL Server

**Option A: Docker** (easiest)
```powershell
docker compose up -d
```
**Option B: Installed SQL Server.** Enable *SQL Server and Windows Authentication*, enable
TCP/IP in SQL Server Configuration Manager, and set the `sa` password (see your report's setup).

Then put the credentials in `backend/.env` and create/upgrade the tables:
```powershell
npm run init-db
```
This is safe to re-run: it adds the new v2 columns and the `VerificationLog` table to your existing database.

**No SQL Server?** Set `DB_ENABLED=false` in `backend/.env`. Everything works except the audit log and DB statistics.

### Step 6 — Terminal 3: start the backend

```powershell
npm run backend        # or: npm run dev   (auto-reload)
```
The startup log shows the status of the blockchain, the DB and auth.

### Step 7 — Open the app

<http://localhost:3000>

---

## ⚙️ Configuration (`backend/.env`)

| Variable | Default | Meaning |
|----------|---------|---------|
| `BLOCKCHAIN_RPC_URL` | `http://127.0.0.1:8545` | Ethereum node |
| `DEPLOYER_PRIVATE_KEY` | Hardhat account #0 | Wallet that signs register/revoke (must be an issuer) |
| `DB_ENABLED` | `true` | `false` = blockchain-only mode |
| `DB_SERVER`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | | SQL Server connection |
| `ADMIN_API_KEY` | *(empty)* | If set, register/revoke require it. Click 🔑 in the UI header to enter it |
| `PUBLIC_URL` | `http://localhost:3000` | Base URL inside QR codes. Use your LAN IP (`ipconfig`) to scan with a phone |
| `RATE_LIMIT_MAX` | `300` | Requests per IP per 15 min |
| `MAX_FILE_SIZE` | `104857600` | Max upload in bytes |

---

## 🧪 Demo scenario (for your viva)

1. **Register**: upload `certificate.pdf`. You get the hash, tx hash, block, a QR code and a **Download certificate** button.
2. **Verify (Private mode)**: upload the same file → ✅ AUTHENTIC. Point out that the file never left the browser.
3. **Tamper**: change one byte or character → ⚠️ NOT FOUND (avalanche effect).
4. **QR**: open the QR image with a phone (set `PUBLIC_URL` to your LAN IP first) → auto-verification.
5. **Batch**: drop 3 files at once → one transaction; duplicates are skipped.
6. **Revoke** from History with a reason → verification now shows 🚫 REVOKED + reason + date (read from the chain).
7. **Audit Log** tab: every verification attempt is listed (chain of custody).
8. **Resilience**: stop SQL Server → DB pill turns red, registration and verification keep working, history is rebuilt from blockchain events.
9. **Access control**: `$env:ACTION="check"; $env:ISSUER="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; npm run issuer` → `false`.

### Managing issuers

```powershell
$env:ACTION="add";    $env:ISSUER="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; npm run issuer
$env:ACTION="remove"; $env:ISSUER="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; npm run issuer
```

---

## 🔌 API Reference

| Method | Endpoint | Body / Params | Description |
|--------|----------|---------------|-------------|
| POST | `/api/register` | multipart `document`, optional `documentName`, `note` | Register one file 🔑 |
| POST | `/api/register/batch` | multipart `documents` (≤ 20) | Register many files in one tx 🔑 |
| POST | `/api/verify` | multipart `document` | Verify an uploaded file |
| GET | `/api/verify/:sha256` | `?source=local\|qr` | Verify by hash (private mode / QR) |
| POST | `/api/revoke` | `{ sha256Hash, reason }` | Revoke 🔑 |
| GET | `/api/history` | `?q=&status=Active\|Revoked&limit=` | Registrations (DB, or chain fallback) |
| GET | `/api/history/export.csv` | same filters | CSV export |
| GET | `/api/verifications` | `?hash=` | Verification audit log |
| GET | `/api/qrcode/:sha256` | | QR code PNG |
| GET | `/api/certificate/:sha256` | | PDF verification certificate |
| GET | `/api/stats` | | Counts (DB + on-chain) |
| GET | `/api/health` | | Blockchain + DB status |

🔑 = requires the `x-api-key` header when `ADMIN_API_KEY` is set.

---

## 🌍 Deploying to a public testnet (Report §6.3 Future Scope)

1. Copy `.env.example` → `.env` (project root) and fill in `PRIVATE_KEY` from a **testnet-only** wallet.
2. Get free test ETH/POL from a faucet (Sepolia or Polygon Amoy).
3. Run `npm run deploy:sepolia` (or `npm run deploy:amoy`).
4. In `backend/.env`, set `BLOCKCHAIN_RPC_URL` to the same RPC URL and `DEPLOYER_PRIVATE_KEY` to that wallet.

---

## 🔧 Troubleshooting

| Symptom | Fix |
|---------|-----|
| `SELF_SIGNED_CERT_IN_CHAIN` during `npm install` | `$env:NODE_OPTIONS="--use-system-ca"` then retry |
| Hardhat stuck "Downloading compiler" | add `--config hardhat.offline.config.js` |
| Chain pill red: "No contract found at …" | Hardhat node was restarted → `npm run deploy`, restart backend |
| Chain pill red: "Cannot reach blockchain node" | start `npx hardhat node` |
| DB pill red | SQL Server not running / wrong credentials. App still works; or set `DB_ENABLED=false` |
| "backend wallet is not an authorised issuer" | `DEPLOYER_PRIVATE_KEY` isn't an issuer → add it with `npm run issuer` |
| "Admin API key required" | click 🔑 in the header and enter `ADMIN_API_KEY` |
| QR code doesn't open on phone | set `PUBLIC_URL` to your PC's LAN IP; allow port 3000 in Windows Firewall |
| Private mode error on a phone over `http://192.168…` | browsers only allow Web Crypto on https/localhost. Use Upload mode there |
| Port 3000 in use | change `PORT` (and `PUBLIC_URL`) in `backend/.env` |
