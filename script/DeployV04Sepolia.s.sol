// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";

/// @title DeployV04Sepolia
/// @notice W1-3: deploy the SICEscrowV04 prototype to Base Sepolia, optionally with a fresh MockUSDC.
/// @dev Testnet only. Refuses every chain that is not Base Sepolia (84532) or a local Anvil chain,
///      so it cannot deploy to Base mainnet by accident. It never sends ETH and never touches mainnet.
///
/// Environment variables (all read through Foundry cheatcodes, so nothing is logged):
///   PRIVATE_KEY            (required) deployer key. Broadcast sender.
///   V04_DEPLOY_TOKEN       (default true) deploy a MockUSDC instead of using an existing token.
///   USDC_ADDRESS           (required when V04_DEPLOY_TOKEN=false) token to settle with.
///   FEE_RECIPIENT          (default the deployer) receives protocol fees.
///   ARBITER                (default the deployer) immutable dispute arbiter for tasks without one.
///   FEE_BPS                (default 50) 0..99.
///   REVIEW_WINDOW          (default 259200) 60..2592000 seconds.
///   MAX_TASK_AMOUNT        (default 100e6) hard ceiling 100e6.
///   MAX_TOTAL_ESCROWED     (default 1_000e6) hard ceiling 1_000e6.
///   V04_MINT_TO            (optional) mint test tokens to this address after deploying.
///   V04_MINT_AMOUNT        (default MAX_TOTAL_ESCROWED * 3, only with V04_DEPLOY_TOKEN).
contract DeployV04Sepolia is Script {
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant ANVIL = 31337;
    uint256 internal constant ANVIL_LEGACY = 1337;
    address internal constant BASE_MAINNET_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    /// Circle's Base Sepolia USDC. Minting it needs a funded Circle faucet account, so the
    /// default path ships MockUSDC instead. https://developers.circle.com/stablecoins/usdc-contract-addresses
    address internal constant BASE_SEPOLIA_CIRCLE_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    function run() external {
        uint256 chain = block.chainid;
        if (chain != BASE_SEPOLIA && chain != ANVIL && chain != ANVIL_LEGACY) {
            revert("DeployV04Sepolia: testnet only (84532 or a local Anvil chain). Base mainnet is out of scope.");
        }

        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);

        bool deployToken = vm.envOr("V04_DEPLOY_TOKEN", true);
        address token;
        if (!deployToken) {
            token = vm.envAddress("USDC_ADDRESS");
            if (token == address(0)) revert("DeployV04Sepolia: USDC_ADDRESS is required when V04_DEPLOY_TOKEN=false");
            if (token == BASE_MAINNET_USDC) revert("DeployV04Sepolia: refusing Base mainnet USDC on a testnet deploy");
        }

        address feeRecipient = vm.envOr("FEE_RECIPIENT", deployer);
        address arbiter = vm.envOr("ARBITER", deployer);
        if (feeRecipient == address(0) || arbiter == address(0)) {
            revert("DeployV04Sepolia: zero FEE_RECIPIENT or ARBITER");
        }

        uint256 feeRaw = vm.envOr("FEE_BPS", uint256(50));
        if (feeRaw > 99) revert("DeployV04Sepolia: FEE_BPS must be 0..99");
        uint16 feeBps = uint16(feeRaw);

        uint256 windowRaw = vm.envOr("REVIEW_WINDOW", uint256(3 days));
        if (windowRaw < 60 || windowRaw > 30 days) revert("DeployV04Sepolia: REVIEW_WINDOW must be 60..2592000");
        uint64 reviewWindow = uint64(windowRaw);

        uint256 taskCap = vm.envOr("MAX_TASK_AMOUNT", uint256(100e6));
        uint256 tvlCap = vm.envOr("MAX_TOTAL_ESCROWED", uint256(1_000e6));
        if (taskCap == 0 || taskCap > 100e6) revert("DeployV04Sepolia: MAX_TASK_AMOUNT exceeds the hard ceiling");
        if (tvlCap == 0 || tvlCap > 1_000e6) revert("DeployV04Sepolia: MAX_TOTAL_ESCROWED exceeds the hard ceiling");
        if (taskCap > tvlCap) revert("DeployV04Sepolia: MAX_TASK_AMOUNT exceeds MAX_TOTAL_ESCROWED");

        address mintTo = vm.envOr("V04_MINT_TO", address(0));
        uint256 mintAmount = vm.envOr("V04_MINT_AMOUNT", tvlCap * 3);

        vm.startBroadcast(pk);
        MockUSDC mock;
        if (deployToken) {
            mock = new MockUSDC();
            token = address(mock);
        }
        // mainnetEnabled stays false: this script is testnet-only by construction.
        SICEscrowV04 escrow = new SICEscrowV04(token, feeRecipient, arbiter, feeBps, reviewWindow, false);
        escrow.setMaxTaskAmount(taskCap);
        escrow.setMaxTotalEscrowed(tvlCap);
        if (deployToken && mintTo != address(0)) {
            mock.mint(mintTo, mintAmount);
        }
        vm.stopBroadcast();

        console2.log("ESCROW", address(escrow));
        console2.log("TOKEN", token);
        console2.log("TOKEN_IS_MOCK", deployToken ? uint256(1) : uint256(0));
        console2.log("CIRCLE_BASE_SEPOLIA_USDC", BASE_SEPOLIA_CIRCLE_USDC);
        console2.log("DEPLOYER", deployer);
        console2.log("FEE_RECIPIENT", feeRecipient);
        console2.log("ARBITER", arbiter);
        console2.log("CHAIN_ID", chain);
        console2.log("FEE_BPS", uint256(feeBps));
        console2.log("REVIEW_WINDOW", uint256(reviewWindow));
        console2.log("MAX_TASK_AMOUNT", taskCap);
        console2.log("MAX_TOTAL_ESCROWED", tvlCap);
        console2.log("VERSION", escrow.VERSION());
        console2.log("STATUS", "DRAFT NOT AUDITED - do not use with real funds");
    }
}
