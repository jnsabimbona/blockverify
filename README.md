# BlockVerify - Blockchain-Based Document Integrity Verification

Prove that a document is authentic and unchanged, without trusting a single authority.
BlockVerify records the **SHA-256 fingerprint** of a document in an **Ethereum smart contract**.
Anyone can later re-hash a file and check it against the ledger. One changed byte gives a different hash.

> Only the hash is stored on-chain, never the document itself.

M.Sc. Digital Forensics & Information Security, School of Cyber Security & Digital Forensics,
National Forensic Sciences University, Goa. Guide: Dr. Ranjit Kolkar.
Authors: Justin Nsabimbona, Josue Arakaza, Mahamat Ali Brahim Khalil.

**Live demo:** _add your deployed URL here_ &nbsp;|&nbsp; **Contract (Sepolia):** _add address + Etherscan link_

## Features

- **Public verification (no login):** by file (hashed privately in the browser), by upload, or by pasting a hash
- **Authorised issuers only:** the contract rejects registrations from non-issuer wallets; the API also needs an admin key
- **Batch registration:** up to 20 files per request, one blockchain transaction
- **QR code + PDF certificate** for every record; scanning opens `/?verify=<hash>`
- **On-chain revocation** with a permanent reason
- **Audit log** of verifications (optional MSSQL); the app keeps working from on-chain data if the DB is down
- 24 smart contract tests; hardened API (Helmet CSP, rate limits, upload cleanup)

## Architecture

```
Browser (HTML/JS, Web Crypto)  ->  Node.js + Express (SHA-256, ethers.js, PDF/QR)  ->  Solidity contract (Hardhat / Sepolia)
                                              |
                                              +-> MSSQL (optional metadata + audit log)
```

## Quick start (local)

```bash
npm install && npm --prefix backend install
npx hardhat test                      # 24 passing
npx hardhat node                      # terminal 1: local blockchain
npm run deploy                        # terminal 2: deploys contract, writes backend/config/deployment.json
cp backend/.env.example backend/.env  # set DEPLOYER_PRIVATE_KEY to a Hardhat test account key, DB_ENABLED=false
npm run backend                       # open http://localhost:3000
```

Behind a corporate proxy or antivirus? See [SETUP_GUIDE.md](SETUP_GUIDE.md) (offline compiler config, SQL Server, demo script).

## Deploy publicly (Sepolia testnet + Render)

1. **Wallet:** create a *new* wallet used only for this project. Get free Sepolia ETH from a faucet.
2. **Deploy the contract:**
   ```bash
   cp .env.example .env     # fill PRIVATE_KEY and SEPOLIA_RPC_URL (Alchemy/Infura/etc.)
   npm run deploy:sepolia   # prints CONTRACT_ADDRESS and DEPLOY_BLOCK
   ```
   The deploying wallet becomes the contract owner and first authorised issuer. Add more issuers with `npm run issuer`.
3. **Host the app:** in Render choose *New -> Blueprint* and select this repo (`render.yaml`).
   Fill in `PUBLIC_URL`, `BLOCKCHAIN_RPC_URL`, `CONTRACT_ADDRESS`, `DEPLOY_BLOCK`, `DEPLOYER_PRIVATE_KEY`.
   `ADMIN_API_KEY` is generated for you. Any Docker host works the same way (`docker build -t blockverify .`).
4. **Use it:** the public can verify documents immediately. Issuers click the key icon in the header and enter the admin key to register or revoke.

In production the server **refuses to start without `ADMIN_API_KEY`**, so strangers can never write to your ledger.

## Configuration

All variables are documented in [`backend/.env.example`](backend/.env.example) and [`.env.example`](.env.example).

## Security notes

- Never commit `.env` files or private keys. Use a testnet-only wallet.
- The backend wallet key is a hot key: keep its balance small and rotate it if exposed.
- A hash proves a file is unchanged since registration, not that its content was true. Trust rests on the authorised issuers.
- Free hosting has no persistent disk; this is fine because documents are deleted right after hashing and the ledger is the source of truth.

## License

MIT - see [LICENSE](LICENSE).
