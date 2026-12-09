/**
 * config/initDb.js
 * Creates the database and tables if they do not already exist, and upgrades
 * an existing DocumentMetadata table with the newer columns.
 * Safe to run more than once:  npm run init-db   (from backend/)
 */
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const sql = require("mssql");

const masterConfig = {
  server:   process.env.DB_SERVER   || "localhost",
  port:     parseInt(process.env.DB_PORT || "1433"),
  user:     process.env.DB_USER     || "sa",
  password: process.env.DB_PASSWORD || "",
  database: "master",          // connect to master first to create DB
  options: {
    encrypt:              false,
    trustServerCertificate: true
  }
};

async function init() {
  const dbName = process.env.DB_NAME || "DocVerifyDB";
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error("DB_NAME may only contain letters, digits and _");

  console.log("[initDb] Connecting to master database …");
  const master = await sql.connect(masterConfig);

  // Create DB if not exists
  await master.request().query(`
    IF NOT EXISTS (SELECT name FROM sys.databases WHERE name = '${dbName}')
      CREATE DATABASE [${dbName}];
  `);
  console.log(`[initDb] Database '${dbName}' ready.`);
  await master.close();

  const pool = await sql.connect({ ...masterConfig, database: dbName });

  await pool.request().query(`
    IF OBJECT_ID('dbo.DocumentMetadata', 'U') IS NULL
    CREATE TABLE DocumentMetadata (
      id                 INT           IDENTITY(1,1) PRIMARY KEY,
      document_name      NVARCHAR(500) NOT NULL,
      sha256_hash        CHAR(64)      NOT NULL UNIQUE,
      owner_address      NVARCHAR(42)  NOT NULL,
      tx_hash            NVARCHAR(66)  NOT NULL,
      registered_at      DATETIME      NOT NULL DEFAULT GETDATE(),
      status             NVARCHAR(20)  NOT NULL DEFAULT 'Active',
      file_size_bytes    BIGINT,
      mime_type          NVARCHAR(100)
    );
  `);

  // Columns added in v2 – added to older tables if missing
  const newColumns = {
    block_number:      "BIGINT NULL",
    issuer_note:       "NVARCHAR(500) NULL",
    revoked_at:        "DATETIME NULL",
    revocation_reason: "NVARCHAR(500) NULL",
    revoke_tx_hash:    "NVARCHAR(66) NULL"
  };
  for (const [col, type] of Object.entries(newColumns)) {
    await pool.request().query(`
      IF COL_LENGTH('dbo.DocumentMetadata', '${col}') IS NULL
        ALTER TABLE DocumentMetadata ADD ${col} ${type};
    `);
  }
  console.log("[initDb] Table 'DocumentMetadata' ready.");

  // Chain-of-custody audit trail: every verification attempt is logged
  await pool.request().query(`
    IF OBJECT_ID('dbo.VerificationLog', 'U') IS NULL
    CREATE TABLE VerificationLog (
      id            INT           IDENTITY(1,1) PRIMARY KEY,
      sha256_hash   CHAR(64)      NOT NULL,
      result        NVARCHAR(20)  NOT NULL,
      method        NVARCHAR(20)  NOT NULL,
      file_name     NVARCHAR(500) NULL,
      client_ip     NVARCHAR(64)  NULL,
      user_agent    NVARCHAR(300) NULL,
      verified_at   DATETIME      NOT NULL DEFAULT GETDATE()
    );
  `);
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_VerificationLog_hash')
      CREATE INDEX IX_VerificationLog_hash ON VerificationLog (sha256_hash);
  `);
  console.log("[initDb] Table 'VerificationLog' ready.");

  await pool.close();
  console.log("[initDb] ✅  Database initialisation complete.");
}

init().catch(err => {
  console.error("[initDb] ❌ Error:", err.message);
  process.exit(1);
});
