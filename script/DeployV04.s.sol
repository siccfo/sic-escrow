// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

/// @notice Deploys SICEscrowV04 for the v0.4 testnet exercise.
/// @dev Chains: Anvil (31337/1337) and Base Sepolia (84532). Base mainnet is refused outright.
///      On Anvil a MockUSDC is deployed and minted to POSTER; on Base Sepolia the token is
///      USDC_ADDRESS (Circle's testnet USDC) unless DEPLOY_MOCK_USDC=true.
///      `script/DeployBaseSepolia.s.sol` deploys the live v0.3 `SICEscrow`, not this prototype,
///      so this script exists to make the W1-3 acceptance criteria reproducible.
contract DeployV04 is Script {
    uint256 internal constant ANVIL = 31337;
    uint256 internal constant ANVIL_LEGACY = 1337;
    uint256 internal constant BASE_SEPOLIA = 84532;

    function run() external {
        uint256 chainId = block.chainid;
        bool local = chainId == ANVIL || chainId == ANVIL_LEGACY;
        require(local || chainId == BASE_SEPOLIA, "DeployV04: anvil or Base Sepolia only");

        address treasury = vm.envAddress("FEE_RECIPIENT");
        address arbiter = vm.envAddress("ARBITER");
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address poster = vm.envOr("POSTER", vm.addr(deployerKey));
        bool deployMock = local || vm.envOr("DEPLOY_MOCK_USDC", false);

        uint256 feeBps = vm.envOr("FEE_BPS", uint256(50));
        uint256 reviewWindow = vm.envOr("REVIEW_WINDOW", uint256(3 days));
        uint256 taskCap = vm.envOr("MAX_TASK_AMOUNT", uint256(100e6));
        uint256 tvlCap = vm.envOr("MAX_TOTAL_ESCROWED", uint256(1_000e6));
        require(feeBps <= 99, "DeployV04: FEE_BPS above the 99 bps cap");
        require(taskCap > 0 && taskCap <= 100e6, "DeployV04: MAX_TASK_AMOUNT above the ceiling");
        require(tvlCap > 0 && tvlCap <= 1_000e6, "DeployV04: MAX_TOTAL_ESCROWED above the ceiling");
        require(taskCap <= tvlCap, "DeployV04: MAX_TASK_AMOUNT above MAX_TOTAL_ESCROWED");

        vm.startBroadcast(deployerKey);

        address token;
        if (deployMock) {
            token = address(new MockUSDC());
        } else {
            token = vm.envAddress("USDC_ADDRESS");
        }

        SICEscrowV04 escrow = new SICEscrowV04(
            token, treasury, arbiter, uint16(feeBps), uint64(reviewWindow), false
        );
        escrow.setMaxTaskAmount(taskCap);
        escrow.setMaxTotalEscrowed(tvlCap);

        if (deployMock) {
            MockUSDC(token).mint(poster, 10_000e6);
            console2.log("MOCK_USDC", token);
        } else {
            console2.log("USDC", token);
        }

        vm.stopBroadcast();

        console2.log("ESCROW_V04", address(escrow));
        console2.log("CHAIN_ID", chainId);
        console2.log("FEE_BPS", feeBps);
        console2.log("REVIEW_WINDOW", reviewWindow);
        console2.log("MAX_TASK_AMOUNT", taskCap);
        console2.log("MAX_TOTAL_ESCROWED", tvlCap);
        console2.log("VERSION", escrow.VERSION());
    }
}
