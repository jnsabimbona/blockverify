/**
 * config/blockchain.js
 * Loads the deployed contract ABI + address and returns an ethers.js Contract instance.
 */
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const { ethers } = require("ethers");
const path = require("path");
const fs   = require("fs");

const RPC_URL = process.env.BLOCKCHAIN_RPC_URL || "http://127.0.0.1:8545";

let deploymentCache = null;
let providerInstance = null;
let contractInstance = null;
let readOnlyInstance = null;
let codeChecked = false;

function loadDeployment() {
  if (deploymentCache) return deploymentCache;
  const filePath = path.resolve(__dirname, "deployment.json");
  if (!fs.existsSync(filePath)) {
    throw new Error(
      "deployment.json not found. " +
      "Run `npm run deploy` in the project root, then restart the backend."
    );
  }
  const info = JSON.parse(fs.readFileSync(filePath, "utf8"));
  // Environment overrides let you point a deployed server at a public-network contract
  // (e.g. Sepolia) without editing or committing deployment.json.
  if (process.env.CONTRACT_ADDRESS) info.contractAddress = process.env.CONTRACT_ADDRESS;
  if (process.env.CHAIN_ID)         info.chainId         = process.env.CHAIN_ID;
  if (process.env.DEPLOY_BLOCK)     info.deployBlock     = Number(process.env.DEPLOY_BLOCK);
  if (process.env.NETWORK_NAME)     info.network         = process.env.NETWORK_NAME;
  deploymentCache = info;
  return deploymentCache;
}

function getProvider() {
  if (!providerInstance) {
    // A static network makes calls fail fast when the node is down,
    // instead of ethers retrying network detection forever.
    let chainId = 31337;
    try { chainId = Number(loadDeployment().chainId || chainId); } catch (_) {}
    // cacheTimeout -1: never reuse a cached nonce for back-to-back transactions
    providerInstance = new ethers.JsonRpcProvider(RPC_URL, undefined, {
      staticNetwork: ethers.Network.from(chainId),
      cacheTimeout: -1
    });
  }
  return providerInstance;
}

/**
 * A Hardhat node keeps everything in memory: when it is restarted the
 * contract disappears but deployment.json still points at the old address.
 * Detect that once and give a clear message instead of a cryptic "BAD_DATA".
 */
async function ensureContractDeployed() {
  if (codeChecked) return;
  const { contractAddress } = loadDeployment();
  let code;
  try {
    code = await getProvider().getCode(contractAddress);
  } catch (err) {
    throw new Error(`Cannot reach blockchain node at ${RPC_URL}. Is \`npm run node\` running?`);
  }
  if (code === "0x") {
    throw new Error(
      `No contract found at ${contractAddress}. The blockchain node was probably restarted – ` +
      "run `npm run deploy` again, then restart the backend."
    );
  }
  codeChecked = true;
}

async function getContract() {
  if (contractInstance) return contractInstance;
  await ensureContractDeployed();

  if (!process.env.DEPLOYER_PRIVATE_KEY) {
    throw new Error("DEPLOYER_PRIVATE_KEY is not set in backend/.env");
  }
  const deployment = loadDeployment();
  // Use the issuer wallet to send transactions (register / revoke)
  const wallet = new ethers.Wallet(process.env.DEPLOYER_PRIVATE_KEY, getProvider());

  contractInstance = new ethers.Contract(deployment.contractAddress, deployment.abi, wallet);
  console.log("[Blockchain] Connected → contract:", deployment.contractAddress);
  return contractInstance;
}

async function getReadOnlyContract() {
  if (readOnlyInstance) return readOnlyInstance;
  await ensureContractDeployed();
  const deployment = loadDeployment();
  readOnlyInstance = new ethers.Contract(deployment.contractAddress, deployment.abi, getProvider());
  return readOnlyInstance;
}

/** Status summary used by GET /api/health. Never throws. */
async function blockchainStatus() {
  try {
    const deployment = loadDeployment();
    const provider = getProvider();
    const [network, blockNumber, code] = await Promise.all([
      provider.getNetwork(),
      provider.getBlockNumber(),
      provider.getCode(deployment.contractAddress)
    ]);
    if (code === "0x") {
      codeChecked = false;
      return { ok: false, error: "Contract not deployed on this node – run `npm run deploy`." };
    }
    return {
      ok: true,
      chainId: network.chainId.toString(),
      network: deployment.network,
      blockNumber,
      contractAddress: deployment.contractAddress
    };
  } catch (err) {
    return { ok: false, error: err.shortMessage || err.message };
  }
}

/** First block worth scanning for events (keeps queries small on public networks). */
function deployBlock() {
  try { return Number(loadDeployment().deployBlock || 0); } catch (_) { return 0; }
}

module.exports = { getContract, getReadOnlyContract, blockchainStatus, getProvider, deployBlock };
