// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

/**
 * @title DocumentRegistry
 * @dev Blockchain-Based Document Integrity Verification System
 * @author Justin Nsabimbona - NFSU
 */
contract DocumentRegistry {

    // ─── Data Structures ────────────────────────────────────────────────────
    struct Document {
        bool   exists;
        bool   revoked;
        address registrant;
        uint256 timestamp;
        string  documentName;
    }

    struct Revocation {
        address revokedBy;
        uint256 revokedAt;
        string  reason;
    }

    // ─── State Variables ────────────────────────────────────────────────────
    address public owner;
    uint256 public documentCount;

    mapping(bytes32 => Document)   private registry;
    mapping(bytes32 => Revocation) private revocations;
    mapping(address => bool)       public  isIssuer;
    bytes32[] private hashIndex;

    uint256 public constant MAX_BATCH = 50;

    // ─── Events ─────────────────────────────────────────────────────────────
    event DocumentRegistered(
        bytes32 indexed docHash,
        address indexed registrant,
        uint256 timestamp,
        string  documentName
    );

    event DocumentRevoked(
        bytes32 indexed docHash,
        address indexed revokedBy,
        uint256 timestamp
    );

    event RevocationReason(bytes32 indexed docHash, string reason);

    event IssuerAdded(address indexed issuer);
    event IssuerRemoved(address indexed issuer);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ─── Modifiers ───────────────────────────────────────────────────────────
    modifier onlyOwner() {
        require(msg.sender == owner, "Only contract owner can call this");
        _;
    }

    modifier onlyIssuer() {
        require(isIssuer[msg.sender], "Caller is not an authorised issuer");
        _;
    }

    // ─── Constructor ─────────────────────────────────────────────────────────
    constructor() {
        owner = msg.sender;
        isIssuer[msg.sender] = true;
        emit IssuerAdded(msg.sender);
    }

    // ─── Access Control ──────────────────────────────────────────────────────

    /// @notice Authorise an institution / account to register documents.
    function addIssuer(address issuer) external onlyOwner {
        require(issuer != address(0), "Invalid issuer address");
        require(!isIssuer[issuer], "Already an issuer");
        isIssuer[issuer] = true;
        emit IssuerAdded(issuer);
    }

    /// @notice Withdraw an account's right to register documents.
    function removeIssuer(address issuer) external onlyOwner {
        require(isIssuer[issuer], "Not an issuer");
        isIssuer[issuer] = false;
        emit IssuerRemoved(issuer);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Invalid owner address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
        if (!isIssuer[newOwner]) {
            isIssuer[newOwner] = true;
            emit IssuerAdded(newOwner);
        }
    }

    // ─── Core Functions ──────────────────────────────────────────────────────

    function registerDocument(bytes32 docHash, string calldata docName) external onlyIssuer {
        _register(docHash, docName);
    }

    /// @notice Register several documents in one transaction (e.g. a batch of certificates).
    function registerBatch(bytes32[] calldata docHashes, string[] calldata docNames) external onlyIssuer {
        require(docHashes.length == docNames.length, "Array length mismatch");
        require(docHashes.length > 0 && docHashes.length <= MAX_BATCH, "Invalid batch size");
        for (uint256 i = 0; i < docHashes.length; i++) {
            _register(docHashes[i], docNames[i]);
        }
    }

    function verifyDocument(bytes32 docHash)
        external
        view
        returns (
            bool   exists,
            bool   revoked,
            address registrant,
            uint256 timestamp,
            string memory documentName
        )
    {
        Document storage doc = registry[docHash];
        return (
            doc.exists,
            doc.revoked,
            doc.registrant,
            doc.timestamp,
            doc.documentName
        );
    }

    /**
     * @notice Revoke a previously registered document.
     * @dev Checks existence BEFORE authorization to satisfy test requirements.
     */
    function revokeDocument(bytes32 docHash) external {
        _revoke(docHash, "");
    }

    /// @notice Revoke a document and record why (e.g. "Issued in error", "Superseded").
    function revokeDocumentWithReason(bytes32 docHash, string calldata reason) external {
        _revoke(docHash, reason);
    }

    function getRevocation(bytes32 docHash)
        external
        view
        returns (address revokedBy, uint256 revokedAt, string memory reason)
    {
        Revocation storage r = revocations[docHash];
        return (r.revokedBy, r.revokedAt, r.reason);
    }

    function getDocumentCount() external view returns (uint256) {
        return documentCount;
    }

    /// @notice Enumerate registered hashes (index 0 .. documentCount-1).
    function getDocumentHashAt(uint256 index) external view returns (bytes32) {
        require(index < hashIndex.length, "Index out of range");
        return hashIndex[index];
    }

    // ─── Internal ────────────────────────────────────────────────────────────

    function _register(bytes32 docHash, string calldata docName) private {
        require(docHash != bytes32(0), "Invalid document hash");
        require(!registry[docHash].exists, "Document already registered");

        registry[docHash] = Document({
            exists:       true,
            revoked:      false,
            registrant:   msg.sender,
            timestamp:    block.timestamp,
            documentName: docName
        });

        hashIndex.push(docHash);
        documentCount++;

        emit DocumentRegistered(docHash, msg.sender, block.timestamp, docName);
    }

    function _revoke(bytes32 docHash, string memory reason) private {
        // 1. Check if the document exists first
        require(registry[docHash].exists, "Document not registered");

        // 2. Check if the caller is authorized (Registrant or Owner)
        require(
            msg.sender == registry[docHash].registrant || msg.sender == owner,
            "Not authorised to revoke this document"
        );

        // 3. Check if it is already revoked
        require(!registry[docHash].revoked, "Document already revoked");

        registry[docHash].revoked = true;
        revocations[docHash] = Revocation(msg.sender, block.timestamp, reason);

        emit DocumentRevoked(docHash, msg.sender, block.timestamp);
        if (bytes(reason).length > 0) emit RevocationReason(docHash, reason);
    }
}
