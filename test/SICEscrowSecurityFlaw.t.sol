// SPDX-License-Identifier: MIT
pragma solidity ^0.8.17;

import "forge-std/Test.sol";
import "../src/SICEscrow.sol";

contract SICEscrowTest is Test {
    SICEscrow escrow;
    MockUSDC usdc;

    function setUp() public {
        usdc = new MockUSDC();
        escrow = new SICEscrow(address(usdc));
        usdc.mint(address(escrow), 1000 ether);
        escrow.setFeeCeiling(50 ether);
    }

    function testWithdrawalBypass() public {
        // Attempt to withdraw more than the fee ceiling
        vm.expectRevert("withdrawal amount exceeds fee ceiling");
        escrow.withdraw(60 ether);
    }
}
