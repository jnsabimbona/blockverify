/**
 * Offline Hardhat config – uses the solc-js compiler bundled in node_modules
 * instead of downloading one. Use it when `npx hardhat compile` hangs or fails
 * with certificate / network errors:
 *
 *   npx hardhat --config hardhat.offline.config.js test
 *   npx hardhat --config hardhat.offline.config.js node
 *   npx hardhat --config hardhat.offline.config.js run scripts/deploy.js --network localhost
 */
const path = require("path");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");
const base = require("./hardhat.config");

const solc = require("solc");
const LOCAL_VERSION = solc.version().split("+")[0];   // e.g. 0.8.26

subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, _hre, runSuper) => {
  if (args.solcVersion === LOCAL_VERSION) {
    return {
      compilerPath: path.join(path.dirname(require.resolve("solc/package.json")), "soljson.js"),
      isSolcJs: true,
      version: LOCAL_VERSION,
      longVersion: solc.version().replace(".Emscripten.clang", "")
    };
  }
  return runSuper();
});

module.exports = {
  ...base,
  solidity: { ...base.solidity, version: LOCAL_VERSION }
};
