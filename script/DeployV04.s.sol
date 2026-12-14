// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";

/// @notice Testnet-only deployment script for SICEscrowV04 on Base Sepolia (84532).
/// @dev Refuses Base mainnet (8453). v0.4 is a prototype and must not be deployed to mainnet.
contract DeployV04 is Script {
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant BASE_MAINNET = 8453;
    address internal constant BASE_MAINNET_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;

    function run() external {
        if (block.chainid == BASE_MAINNET) {
            revert("DeployV04: testnet only. SICEscrowV04 is a draft prototype and cannot be deployed to Base mainnet.");
        }
        if (block.chainid != BASE_SEPOLIA) {
            console2.log("Warning: Deploying on non-Base-Sepolia testnet chain id:", block.chainid);
        }

        address usdc = vm.envAddress("USDC_ADDRESS");
        if (usdc == BASE_MAINNET_USDC) {
            revert("DeployV04: refusing Base mainnet USDC on testnet path");
        }

        address treasury = vm.envAddress("FEE_RECIPIENT");
        uint256 feeRaw = vm.envOr("FEE_BPS", uint256(50));
        uint16 feeBps = uint16(feeRaw);

        uint256 reviewRaw = vm.envOr("REVIEW_WINDOW", uint256(3 days));
        uint64 reviewWindow = uint64(reviewRaw);

        uint256 deployerKey = vm.envUint("PRIVATE_KEY");

        vm.startBroadcast(deployerKey);
        SICEscrowV04 escrow = new SICEscrowV04(usdc, treasury, feeBps, reviewWindow);
        vm.stopBroadcast();

        console2.log("SICEscrowV04_ESCROW", address(escrow));
        console2.log("USDC", usdc);
        console2.log("CHAIN_ID", block.chainid);
        console2.log("FEE_BPS", uint256(feeBps));
        console2.log("REVIEW_WINDOW", uint256(reviewWindow));
    }
}
