const { expect } = require("chai");
const { ethers } = require("hardhat");
const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");
const crypto = require("crypto");

// Helper – compute SHA-256 and return as bytes32 hex string
function sha256ToBytes32(data) {
  const hash = crypto.createHash("sha256").update(data).digest("hex");
  return "0x" + hash;
}

describe("DocumentRegistry", function () {
  let contract, owner, addr1, addr2, outsider;

  // Sample hashes
  const hash1 = sha256ToBytes32("document-content-one");
  const hash2 = sha256ToBytes32("document-content-two");
  const hash3 = sha256ToBytes32("document-content-three");
  const docName1 = "Academic Certificate – Alice";
  const docName2 = "Legal Contract – Bob";
  const docName3 = "Forensic Report – Case 42";

  beforeEach(async () => {
    [owner, addr1, addr2, outsider] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("DocumentRegistry");
    contract = await Factory.deploy();
    // addr1 and addr2 act as authorised institutions; `outsider` does not
    await contract.addIssuer(addr1.address);
    await contract.addIssuer(addr2.address);
  });

  // ── 1. Deployment ────────────────────────────────────────────────────────
  describe("Deployment", () => {
    it("sets deployer as owner", async () => {
      expect(await contract.owner()).to.equal(owner.address);
    });
    it("starts with zero documents", async () => {
      expect(await contract.getDocumentCount()).to.equal(0);
    });
    it("makes the deployer an issuer", async () => {
      expect(await contract.isIssuer(owner.address)).to.be.true;
    });
  });

  // ── 2. Access control (issuers) ──────────────────────────────────────────
  describe("Issuer management", () => {
    it("rejects registration from a non-issuer", async () => {
      await expect(
        contract.connect(outsider).registerDocument(hash1, docName1)
      ).to.be.revertedWith("Caller is not an authorised issuer");
    });

    it("only owner can add issuers", async () => {
      await expect(
        contract.connect(addr1).addIssuer(outsider.address)
      ).to.be.revertedWith("Only contract owner can call this");
    });

    it("emits IssuerAdded / IssuerRemoved and updates permissions", async () => {
      await expect(contract.addIssuer(outsider.address))
        .to.emit(contract, "IssuerAdded").withArgs(outsider.address);
      await contract.connect(outsider).registerDocument(hash1, docName1);

      await expect(contract.removeIssuer(outsider.address))
        .to.emit(contract, "IssuerRemoved").withArgs(outsider.address);
      await expect(
        contract.connect(outsider).registerDocument(hash2, docName2)
      ).to.be.revertedWith("Caller is not an authorised issuer");
    });

    it("transfers ownership", async () => {
      await contract.transferOwnership(addr1.address);
      expect(await contract.owner()).to.equal(addr1.address);
      await expect(
        contract.connect(owner).addIssuer(outsider.address)
      ).to.be.revertedWith("Only contract owner can call this");
    });
  });

  // ── 3. Registration ──────────────────────────────────────────────────────
  describe("registerDocument()", () => {
    it("registers a new document and emits DocumentRegistered", async () => {
      await expect(contract.connect(addr1).registerDocument(hash1, docName1))
        .to.emit(contract, "DocumentRegistered")
        .withArgs(hash1, addr1.address, anyValue, docName1);
    });

    it("increments documentCount after registration", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      expect(await contract.getDocumentCount()).to.equal(1);
    });

    it("reverts when registering the same hash twice", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await expect(
        contract.connect(addr2).registerDocument(hash1, docName1)
      ).to.be.revertedWith("Document already registered");
    });

    it("rejects the zero hash", async () => {
      await expect(
        contract.connect(addr1).registerDocument(ethers.ZeroHash, "empty")
      ).to.be.revertedWith("Invalid document hash");
    });
  });

  // ── 4. Batch registration ────────────────────────────────────────────────
  describe("registerBatch()", () => {
    it("registers several documents in one transaction", async () => {
      await contract.connect(addr1).registerBatch(
        [hash1, hash2, hash3], [docName1, docName2, docName3]
      );
      expect(await contract.getDocumentCount()).to.equal(3);
      expect(await contract.getDocumentHashAt(2)).to.equal(hash3);
    });

    it("is atomic – a duplicate rolls back the whole batch", async () => {
      await contract.connect(addr1).registerDocument(hash2, docName2);
      await expect(
        contract.connect(addr1).registerBatch([hash1, hash2], [docName1, docName2])
      ).to.be.revertedWith("Document already registered");
      const [exists] = await contract.verifyDocument(hash1);
      expect(exists).to.be.false;
    });

    it("rejects mismatched arrays", async () => {
      await expect(
        contract.connect(addr1).registerBatch([hash1, hash2], [docName1])
      ).to.be.revertedWith("Array length mismatch");
    });
  });

  // ── 5. Verification ──────────────────────────────────────────────────────
  describe("verifyDocument()", () => {
    it("returns correct data for a registered document", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      const [exists, revoked, registrant, , name] =
        await contract.verifyDocument(hash1);

      expect(exists).to.be.true;
      expect(revoked).to.be.false;
      expect(registrant).to.equal(addr1.address);
      expect(name).to.equal(docName1);
    });

    it("returns exists=false for an unregistered hash", async () => {
      const unknownHash = sha256ToBytes32("tampered-document");
      const [exists] = await contract.verifyDocument(unknownHash);
      expect(exists).to.be.false;
    });
  });

  // ── 6. Revocation ────────────────────────────────────────────────────────
  describe("revokeDocument()", () => {
    it("allows registrant to revoke their own document", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await expect(contract.connect(addr1).revokeDocument(hash1))
        .to.emit(contract, "DocumentRevoked")
        .withArgs(hash1, addr1.address, anyValue);

      const [, revoked] = await contract.verifyDocument(hash1);
      expect(revoked).to.be.true;
    });

    it("allows owner to revoke any document", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await contract.connect(owner).revokeDocument(hash1);
      const [, revoked] = await contract.verifyDocument(hash1);
      expect(revoked).to.be.true;
    });

    it("reverts if a non-registrant/non-owner tries to revoke", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await expect(
        contract.connect(addr2).revokeDocument(hash1)
      ).to.be.revertedWith("Not authorised to revoke this document");
    });

    it("reverts when revoking an already-revoked document", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await contract.connect(addr1).revokeDocument(hash1);
      await expect(
        contract.connect(addr1).revokeDocument(hash1)
      ).to.be.revertedWith("Document already revoked");
    });

    it("reverts when revoking a non-existent document", async () => {
      await expect(
        contract.connect(addr1).revokeDocument(hash2)
      ).to.be.revertedWith("Document not registered");
    });

    it("records the revocation reason on-chain", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await expect(contract.connect(addr1).revokeDocumentWithReason(hash1, "Issued in error"))
        .to.emit(contract, "RevocationReason").withArgs(hash1, "Issued in error");

      const [revokedBy, revokedAt, reason] = await contract.getRevocation(hash1);
      expect(revokedBy).to.equal(addr1.address);
      expect(revokedAt).to.be.greaterThan(0);
      expect(reason).to.equal("Issued in error");
    });
  });

  // ── 7. Multiple documents ────────────────────────────────────────────────
  describe("Multiple documents", () => {
    it("handles multiple independent registrations", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await contract.connect(addr2).registerDocument(hash2, docName2);
      expect(await contract.getDocumentCount()).to.equal(2);

      const [e1] = await contract.verifyDocument(hash1);
      const [e2] = await contract.verifyDocument(hash2);
      expect(e1).to.be.true;
      expect(e2).to.be.true;
    });

    it("enumerates hashes in registration order", async () => {
      await contract.connect(addr1).registerDocument(hash1, docName1);
      await contract.connect(addr2).registerDocument(hash2, docName2);
      expect(await contract.getDocumentHashAt(0)).to.equal(hash1);
      expect(await contract.getDocumentHashAt(1)).to.equal(hash2);
      await expect(contract.getDocumentHashAt(2)).to.be.revertedWith("Index out of range");
    });
  });
});
