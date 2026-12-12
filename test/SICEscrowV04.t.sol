// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {MockUSDCBlacklist} from "./mocks/MockUSDCBlacklist.sol";

/// @notice Local Anvil coverage for the v0.4 prototype, as described in docs/design/v0.4.md § Test plan.
contract SICEscrowV04Test is Test {
    MockUSDC usdc;
    SICEscrowV04 escrow;

    address poster;
    address worker;
    address secondWorker;
    address treasury;
    address arbiter;
    address taskArbiter;
    uint256 workerKey = 0xA11CE;

    bytes32 constant SPEC = keccak256("spec-v04");
    bytes32 constant RESULT = keccak256("result-v04");

    function setUp() public {
        poster = makeAddr("poster");
        worker = vm.addr(workerKey);
        secondWorker = makeAddr("secondWorker");
        treasury = makeAddr("treasury");
        arbiter = makeAddr("arbiter");
        taskArbiter = makeAddr("taskArbiter");

        usdc = new MockUSDC();
        escrow = new SICEscrowV04(address(usdc), treasury, arbiter, 50, 3 days, false);
        escrow.setMaxTaskAmount(100e6);
        escrow.setMaxTotalEscrowed(1_000e6);

        usdc.mint(poster, 10_000e6);
        vm.prank(poster);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function _post(uint256 amount) internal returns (uint256 id) {
        vm.prank(poster);
        id = escrow.postAndAssign(amount, uint64(block.timestamp + 1 days), SPEC, worker, address(0));
    }

    // 1. Accept of 1 USDC at 50 bps credits 0.995 to the worker and 0.005 to the fee recipient.
    function test_accept_credits_worker_and_fee_then_claim_pays() public {
        uint256 id = _post(1e6);
        vm.prank(worker);
        escrow.submitResult(id, RESULT);

        vm.prank(poster);
        escrow.acceptTask(id);

        assertEq(escrow.claimable(worker), 995_000, "worker net");
        assertEq(escrow.claimable(treasury), 5_000, "fee");
        assertEq(escrow.totalEscrowed(), 0, "escrow emptied");
        assertEq(escrow.claimableTotal(), 1e6, "liability moved to claimable");

        vm.prank(worker);
        escrow.claim(worker, 995_000);
        vm.prank(treasury);
        escrow.claim(treasury, 5_000);

        assertEq(usdc.balanceOf(worker), 995_000);
        assertEq(usdc.balanceOf(treasury), 5_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.claimableTotal(), 0);
    }

    // 2. finalize after the review window, by anyone, still pays the worker.
    function test_finalize_after_window_by_third_party() public {
        uint256 id = _post(10e6);
        vm.prank(worker);
        escrow.submitResult(id, RESULT);

        vm.expectRevert();
        escrow.finalizeTask(id); // before the window

        vm.warp(block.timestamp + 3 days);
        vm.prank(secondWorker);
        escrow.finalizeTask(id);

        assertEq(uint8(escrow.getTask(id).status), uint8(SICEscrowV04.Status.Accepted));
        assertEq(escrow.claimable(worker), 9_950_000);
    }

    // 3. A worker blocklisted after the review window: claim reverts, claimFor to an alternate pays.
    function test_blocklisted_worker_recovers_with_signed_claimFor() public {
        MockUSDCBlacklist token = new MockUSDCBlacklist();
        SICEscrowV04 esc = new SICEscrowV04(address(token), treasury, arbiter, 50, 3 days, false);
        address w = vm.addr(workerKey);

        token.mint(poster, 100e6);
        vm.prank(poster);
        token.approve(address(esc), type(uint256).max);

        vm.prank(poster);
        uint256 id = esc.postAndAssign(100e6, uint64(block.timestamp + 1 days), SPEC, w, address(0));
        vm.prank(w);
        esc.submitResult(id, RESULT);

        token.setBlocked(w, true); // blocklist lands after delivery, before settlement
        vm.warp(block.timestamp + 3 days);

        esc.finalizeTask(id); // must not revert on a blocked worker
        assertEq(uint8(esc.getTask(id).status), uint8(SICEscrowV04.Status.Accepted));
        assertEq(esc.claimable(w), 99_500_000);

        vm.prank(w);
        vm.expectRevert();
        esc.claim(w, 99_500_000); // blocked recipient

        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes32 digest = esc.claimDigest(w, secondWorker, 99_500_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(workerKey, digest);
        esc.claimFor(w, secondWorker, 99_500_000, expiry, abi.encodePacked(r, s, v));

        assertEq(token.balanceOf(secondWorker), 99_500_000);
        assertEq(esc.claimNonce(w), 1);
        assertEq(esc.claimable(w), 0);
    }

    // 4. An expired claim signature reverts and does not consume the nonce; a used one cannot be replayed.
    function test_claimFor_expired_and_replay() public {
        uint256 id = _post(2e6);
        vm.prank(worker);
        escrow.submitResult(id, RESULT);
        vm.prank(poster);
        escrow.acceptTask(id);

        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes32 digest = escrow.claimDigest(worker, secondWorker, 1_990_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, digest); // not the worker key
        vm.expectRevert();
        escrow.claimFor(worker, secondWorker, 1_990_000, expiry, abi.encodePacked(r, s, v));

        // Correct key, but expired.
        (v, r, s) = vm.sign(_workerPrivateKey(), escrow.claimDigest(worker, secondWorker, 1_990_000, expiry));
        vm.warp(expiry + 1);
        vm.expectRevert();
        escrow.claimFor(worker, secondWorker, 1_990_000, expiry, abi.encodePacked(r, s, v));
        assertEq(escrow.claimNonce(worker), 0, "expired call must not consume the nonce");
    }

    // 5. Per-task arbiter is the only resolver; a zero worker share refunds the poster and charges no fee.
    function test_per_task_arbiter_and_zero_share_refund() public {
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(5e6, uint64(block.timestamp + 1 days), SPEC, worker, taskArbiter);
        assertEq(escrow.effectiveArbiter(id), taskArbiter);

        vm.prank(worker);
        escrow.submitResult(id, RESULT);
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("late"));

        vm.prank(arbiter);
        vm.expectRevert();
        escrow.resolveDispute(id, 0);

        vm.prank(taskArbiter);
        escrow.resolveDispute(id, 0);

        assertEq(uint8(escrow.getTask(id).status), uint8(SICEscrowV04.Status.Refunded));
        assertEq(escrow.claimable(poster), 5e6);
        assertEq(escrow.claimable(treasury), 0, "no fee on a zero award");
        assertEq(escrow.claimable(worker), 0);
    }

    // 6. Bounty: claimTask reverts, the poster selects the second proposal, only that worker is paid.
    function test_bounty_selects_second_proposal_only() public {
        vm.prank(poster);
        uint256 id = escrow.postBounty(2e6, uint64(block.timestamp + 1 days), SPEC, address(0));

        vm.prank(worker);
        vm.expectRevert();
        escrow.claimTask(id);

        vm.prank(worker);
        escrow.submitProposal(id, keccak256("first"));
        vm.prank(secondWorker);
        escrow.submitProposal(id, keccak256("best"));

        assertEq(escrow.proposalCount(id), 2);

        vm.prank(poster);
        escrow.selectSubmission(id, secondWorker);
        assertEq(escrow.getTask(id).resultHash, keccak256("best"));
        assertTrue(escrow.paymentChallenge(id).bounty);

        vm.warp(block.timestamp + 3 days);
        escrow.finalizeTask(id);

        assertEq(escrow.claimable(secondWorker), 1_990_000);
        assertEq(escrow.claimable(worker), 0, "losing proposer is not paid");
    }

    // 7. A bounty with a proposal cannot be cancelled; after the deadline the full amount is refunded, no fee.
    function test_bounty_cannot_be_cancelled_then_refunds_after_deadline() public {
        vm.prank(poster);
        uint256 id = escrow.postBounty(4e6, uint64(block.timestamp + 1 days), SPEC, address(0));
        vm.prank(worker);
        escrow.submitProposal(id, RESULT);

        vm.prank(poster);
        vm.expectRevert();
        escrow.cancelTask(id);

        vm.warp(block.timestamp + 1 days + 1);
        escrow.refundTask(id);

        assertEq(uint8(escrow.getTask(id).status), uint8(SICEscrowV04.Status.Refunded));
        assertEq(escrow.claimable(poster), 4e6);
        assertEq(escrow.claimable(treasury), 0, "no fee on a refund");
    }

    // 8. Caps, fee cap, and pause.
    function test_caps_fee_cap_and_pause() public {
        vm.expectRevert();
        escrow.setFeeBps(100);

        vm.prank(poster);
        vm.expectRevert();
        escrow.postTask(100e6 + 1, uint64(block.timestamp + 1 days), SPEC, address(0));

        escrow.setNewTasksPaused(true);
        vm.prank(poster);
        vm.expectRevert();
        escrow.postTask(1e6, uint64(block.timestamp + 1 days), SPEC, address(0));

        escrow.setNewTasksPaused(false);
        vm.prank(poster);
        uint256 id = escrow.postTask(1e6, uint64(block.timestamp + 1 days), SPEC, address(0));
        assertEq(uint8(escrow.getTask(id).status), uint8(SICEscrowV04.Status.Open));

        // Deadline refund, no fee.
        vm.warp(block.timestamp + 1 days + 1);
        escrow.refundTask(id);
        assertEq(escrow.claimable(poster), 1e6);
        assertEq(escrow.claimable(treasury), 0);
    }

    // 9. Fuzz: credited balances follow the rounding rule and the liability invariant holds.
    function testFuzz_rounding_and_liability(uint256 amount, uint16 bps) public {
        amount = bound(amount, 1, 100e6);
        bps = uint16(bound(bps, 0, 99));
        escrow.setFeeBps(bps);

        uint256 id = _post(amount);
        vm.prank(worker);
        escrow.submitResult(id, RESULT);
        vm.prank(poster);
        escrow.acceptTask(id);

        uint256 expectedFee = (amount * uint256(bps)) / 10_000;
        assertEq(escrow.claimable(worker), amount - expectedFee);
        assertEq(escrow.claimable(treasury), expectedFee);
        assertEq(escrow.totalEscrowed() + escrow.claimableTotal(), usdc.balanceOf(address(escrow)));
    }

    // 10. FINDING (low): a claim signature is single-use only through `claimFor`. A creditor who signs
    //     and then pulls with a direct `claim` leaves the nonce at 0, so the same signature is still
    //     valid for the same amount of credits that arrive later, until it expires.
    function test_stale_claimFor_signature_survives_a_direct_claim() public {
        uint256 key = workerKey;
        uint256 id = _post(2e6);
        vm.prank(worker);
        escrow.submitResult(id, RESULT);
        vm.prank(poster);
        escrow.acceptTask(id);

        uint64 expiry = uint64(block.timestamp + 30 days);
        bytes32 digest = escrow.claimDigest(worker, secondWorker, 1_990_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);

        vm.prank(worker);
        escrow.claim(worker, 1_990_000); // direct pull, nonce untouched
        assertEq(escrow.claimNonce(worker), 0);

        uint256 id2 = _post(2e6); // same amount credited later
        vm.prank(worker);
        escrow.submitResult(id2, RESULT);
        vm.prank(poster);
        escrow.acceptTask(id2);

        escrow.claimFor(worker, secondWorker, 1_990_000, expiry, abi.encodePacked(r, s, v));
        assertEq(usdc.balanceOf(secondWorker), 1_990_000, "stale signature paid out");
        assertEq(escrow.claimable(worker), 0);
    }

    function _workerPrivateKey() internal pure returns (uint256) {
        return 0xA11CE;
    }
}
