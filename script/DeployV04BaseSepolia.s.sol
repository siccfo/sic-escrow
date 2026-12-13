// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";
import {BlocklistableMockUSDC} from "../test/mocks/BlocklistableMockUSDC.sol";

/// @notice Testnet-only deployment script for SICEscrowV04 (Base Sepolia 84532 or local Anvil 31337).
/// @dev Unconditionally refuses Base mainnet (8453) and Circle Base mainnet USDC.
contract DeployV04BaseSepolia is Script {
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant ANVIL_LOCAL = 31337;
    address internal constant BASE_MAINNET_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;

    function run() external {
        if (block.chainid != BASE_SEPOLIA && block.chainid != ANVIL_LOCAL) {
            revert("DeployV04BaseSepolia: testnet/local only (chainId 84532 or 31337)");
        }

        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address feeRecipient = vm.envOr("FEE_RECIPIENT", deployer);
        address arbiter = vm.envOr("ARBITER", deployer);
        uint16 feeBps = uint16(vm.envOr("FEE_BPS", uint256(50)));
        uint64 reviewWindow = uint64(vm.envOr("REVIEW_WINDOW", uint256(60)));
        address usdcAddr = vm.envOr("USDC_ADDRESS", address(0));

        if (usdcAddr == BASE_MAINNET_USDC) {
            revert("DeployV04BaseSepolia: refusing Base mainnet USDC");
        }

        vm.startBroadcast(deployerKey);
        if (usdcAddr == address(0)) {
            BlocklistableMockUSDC mockUsdc = new BlocklistableMockUSDC();
            usdcAddr = address(mockUsdc);
            console2.log("DEPLOYED_MOCK_USDC", usdcAddr);
        }
        SICEscrowV04 escrow = new SICEscrowV04(usdcAddr, feeRecipient, arbiter, feeBps, reviewWindow, false);
        vm.stopBroadcast();

        console2.log("ESCROW_V04", address(escrow));
        console2.log("USDC", usdcAddr);
        console2.log("CHAIN_ID", block.chainid);
        console2.log("FEE_BPS", uint256(feeBps));
        console2.log("REVIEW_WINDOW", uint256(reviewWindow));
        console2.log("VERSION", escrow.VERSION());
    }
}
