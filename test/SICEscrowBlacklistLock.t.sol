// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SICEscrow} from "../src/SICEscrow.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

contract SICEscrowBlacklistLockTest is Test {
    SICEscrow escrow;
    MockUSDC usdc;
    address poster = address(0x10);
    address worker = address(0x20);
    address arbiter = address(0x30);
    address treasury = address(0x40);

    function setUp() public {
        usdc = new MockUSDC();
        escrow = new SICEscrow(address(usdc), treasury, arbiter, 50, 7 days, false);
        
        usdc.mint(poster, 1000e6);
        vm.prank(poster);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function testBlacklistedWorkerLocksFundsAfterReviewWindow() public {
        // 1. Poster posts and assigns a task
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(100e6, uint64(block.timestamp + 1 days), bytes32(uint256(1)), worker);

        // 2. Worker submits the result
        vm.prank(worker);
        escrow.submitResult(taskId, bytes32(uint256(2)));

        // 3. The review window elapses (e.g. poster forgets to accept/dispute, relying on auto-finalize)
        vm.warp(block.timestamp + 7 days + 1);

        // 4. The worker gets blacklisted by USDC (simulated by mocking the transfer call to revert)
        vm.mockCallRevert(
            address(usdc),
            abi.encodeWithSelector(usdc.transfer.selector, worker, 99500000), // 100e6 - 0.5% fee
            "Blacklisted"
        );

        // 5. ANY attempt to finalize or accept reverts because of the blacklist
        vm.expectRevert("Blacklisted");
        escrow.finalizeTask(taskId);

        vm.prank(poster);
        vm.expectRevert("Blacklisted");
        escrow.acceptTask(taskId);

        // 6. The poster tries to dispute so the arbiter can refund them (as suggested in F-07), 
        // BUT the review window has elapsed, so disputeTask REVERTS!
        vm.prank(poster);
        vm.expectRevert(SICEscrow.ReviewWindowElapsed.selector);
        escrow.disputeTask(taskId, bytes32(uint256(3)));

        // 7. The arbiter cannot step in because the task is not in Disputed status.
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(SICEscrow.InvalidStatus.selector, SICEscrow.Status.Submitted));
        escrow.resolveDispute(taskId, 0);

        // [IMPACT] The funds are PERMANENTLY LOCKED in the escrow contract.
    }
}
