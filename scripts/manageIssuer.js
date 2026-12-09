/**
 * Add, remove or check an authorised issuer (institution allowed to register documents).
 *
 *   PowerShell:  $env:ACTION="add"; $env:ISSUER="0x7099..."; npm run issuer
 *   bash:        ACTION=add ISSUER=0x7099... npm run issuer
 *
 * ACTION = add | remove | check   (default: check)
 * Must be run by the contract owner (Hardhat account #0 on localhost).
 */
const { ethers } = require("hardhat");
const path = require("path");

async function main() {
  const action = (process.env.ACTION || "check").toLowerCase();
  const issuer = process.env.ISSUER;
  if (!issuer || !ethers.isAddress(issuer)) {
    throw new Error("Set ISSUER to a valid Ethereum address.");
  }

  const deployment = require(path.resolve(__dirname, "../backend/config/deployment.json"));
  const contract = await ethers.getContractAt("DocumentRegistry", deployment.contractAddress);

  if (action === "add") {
    await (await contract.addIssuer(issuer)).wait();
    console.log(`✅ ${issuer} is now an authorised issuer.`);
  } else if (action === "remove") {
    await (await contract.removeIssuer(issuer)).wait();
    console.log(`✅ ${issuer} is no longer an issuer.`);
  }
  console.log(`isIssuer(${issuer}) = ${await contract.isIssuer(issuer)}`);
}

main().catch(err => {
  console.error(err.reason || err.message);
  process.exitCode = 1;
});
