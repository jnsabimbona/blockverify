const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("==============================================");
  console.log("  Deploying DocumentRegistry Smart Contract  ");
  console.log("==============================================\n");

  const [deployer] = await ethers.getSigners();
  console.log(`Network                : ${network.name}`);
  console.log(`Deploying with account : ${deployer.address}`);

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Account balance        : ${ethers.formatEther(balance)} ETH\n`);

  // Deploy
  const DocumentRegistry = await ethers.getContractFactory("DocumentRegistry");
  const contract = await DocumentRegistry.deploy();
  await contract.waitForDeployment();

  const contractAddress = await contract.getAddress();
  const receipt = await contract.deploymentTransaction().wait();
  const { chainId } = await ethers.provider.getNetwork();
  console.log(`Contract deployed at   : ${contractAddress}`);
  console.log(`Deployment block       : ${receipt.blockNumber}`);

  // ── Save deployment info for the backend ─────────────────────────────────
  const artifact = require(
    path.resolve(__dirname, "../artifacts/contracts/DocumentRegistry.sol/DocumentRegistry.json")
  );

  const deploymentInfo = {
    contractAddress,
    abi: artifact.abi,
    network: network.name,
    chainId: chainId.toString(),
    deployBlock: receipt.blockNumber,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address
  };

  // Write to backend/config so Node.js can pick it up
  const outputDir = path.resolve(__dirname, "../backend/config");
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(
    path.join(outputDir, "deployment.json"),
    JSON.stringify(deploymentInfo, null, 2)
  );

  console.log("\nDeployment info saved → backend/config/deployment.json");
  console.log("The deployer account is the contract owner and the first authorised issuer.");
  console.log("\n✅  Deployment complete! (Restart the backend if it is already running.)\n");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
