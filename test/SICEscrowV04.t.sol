// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";
import {BlocklistableMockUSDC} from "./mocks/BlocklistableMockUSDC.sol";

contract MockEIP1271Wallet {
    bytes4 internal constant MAGIC = 0x1626ba7e;

    function isValidSignature(bytes32, bytes memory) external pure returns (bytes4) {
        return MAGIC;
    }
}

contract SICEscrowV04Test is Test {
    BlocklistableMockUSDC internal usdc;
    SICEscrowV04 internal escrow;

    uint256 internal constant WORKER_PK = 0xA11CE;
    uint256 internal constant ALT_PK = 0xB0B;

    address internal owner = address(this);
    address internal feeRecipient = makeAddr("feeRecipient");
    address internal defaultArbiter = makeAddr("defaultArbiter");
    address internal customArbiter = makeAddr("customArbiter");
    address internal poster = makeAddr("poster");
    address internal worker;
    address internal worker2 = makeAddr("worker2");
    address internal altReceiver = makeAddr("altReceiver");
    address internal relayer = makeAddr("relayer");
    address internal stranger = makeAddr("stranger");

    uint16 internal constant FEE_BPS = 50; // 0.50%
    uint64 internal constant REVIEW_WINDOW = 3 days;

    bytes32 internal constant SPEC_HASH = keccak256("spec-v0.4");
    bytes32 internal constant RESULT_HASH_1 = keccak256("result-1");
    bytes32 internal constant RESULT_HASH_2 = keccak256("result-2");
    bytes32 internal constant REASON_HASH = keccak256("dispute-reason");

    function setUp() public {
        worker = vm.addr(WORKER_PK);
        usdc = new BlocklistableMockUSDC();
        escrow = new SICEscrowV04(address(usdc), feeRecipient, defaultArbiter, FEE_BPS, REVIEW_WINDOW, false);

        usdc.mint(poster, 5_000e6);
        vm.prank(poster);
        usdc.approve(address(escrow), type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // Core v0.4 Flows (Design Spec Conformance)
    // -------------------------------------------------------------------------

    function test_bountyLifecycle_proposeSelectAcceptAndPullClaim() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postBounty(10e6, deadline, SPEC_HASH, address(0));

        // Direct claimTask & assignWorker revert on bounty
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.BountyMode.selector);
        escrow.claimTask(taskId);

        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.BountyMode.selector);
        escrow.assignWorker(taskId, worker);

        // Two workers submit proposals; worker2 replaces their hash
        vm.prank(worker);
        escrow.submitProposal(taskId, RESULT_HASH_1);
        vm.prank(worker2);
        escrow.submitProposal(taskId, RESULT_HASH_1);
        vm.prank(worker2);
        escrow.submitProposal(taskId, RESULT_HASH_2);
        assertEq(escrow.proposalCount(taskId), 2);
        assertEq(escrow.proposals(taskId, worker2), RESULT_HASH_2);

        // Poster selects worker2
        vm.prank(poster);
        escrow.selectSubmission(taskId, worker2);

        SICEscrowV04.Challenge memory ch = escrow.paymentChallenge(taskId);
        assertTrue(ch.bounty);
        assertEq(ch.worker, worker2);
        assertEq(uint8(ch.status), uint8(SICEscrowV04.Status.Submitted));

        // Poster accepts -> credits pull balances, moves 0 USDC
        uint256 escrowBalBefore = usdc.balanceOf(address(escrow));
        vm.prank(poster);
        escrow.acceptTask(taskId);
        assertEq(usdc.balanceOf(address(escrow)), escrowBalBefore);
        assertEq(escrow.totalEscrowed(), 0);
        assertEq(escrow.claimable(worker2), 9_950_000);
        assertEq(escrow.claimable(feeRecipient), 50_000);
        assertEq(escrow.claimable(worker), 0);

        // Pull claims
        vm.prank(worker2);
        escrow.claim(worker2, 9_950_000);
        vm.prank(feeRecipient);
        escrow.claim(altReceiver, 50_000);

        assertEq(usdc.balanceOf(worker2), 9_950_000);
        assertEq(usdc.balanceOf(altReceiver), 50_000);
        assertEq(escrow.claimableTotal(), 0);
    }

    function test_blocklistedWorkerAndFeeRecipient_recoverViaClaimAndClaimFor() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(100e6, deadline, SPEC_HASH, worker, address(0));

        vm.prank(worker);
        escrow.submitResult(taskId, RESULT_HASH_1);

        // Both worker and feeRecipient become blocklisted after review window
        vm.warp(block.timestamp + REVIEW_WINDOW + 1);
        usdc.setBlocklisted(worker, true);
        usdc.setBlocklisted(feeRecipient, true);

        // Finalize still succeeds because it only credits pull balances
        vm.prank(stranger);
        escrow.finalizeTask(taskId);
        assertEq(escrow.claimable(worker), 99_500_000);
        assertEq(escrow.claimable(feeRecipient), 500_000);

        // Claiming directly to blocklisted worker reverts
        vm.prank(worker);
        vm.expectRevert(abi.encodeWithSelector(BlocklistableMockUSDC.AddressBlocklisted.selector, worker));
        escrow.claim(worker, 99_500_000);

        // Worker signs EIP-712 Claim to altReceiver; relayer pays gas via claimFor
        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes32 digest = escrow.claimDigest(worker, altReceiver, 99_500_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WORKER_PK, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.prank(relayer);
        escrow.claimFor(worker, altReceiver, 99_500_000, expiry, sig);
        assertEq(usdc.balanceOf(altReceiver), 99_500_000);
        assertEq(escrow.claimNonce(worker), 1);

        // Replay of same signature reverts
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(worker, altReceiver, 99_500_000, expiry, sig);

        // Blocklisted feeRecipient recovers directly to an alternate address
        address feeAlt = makeAddr("feeAlt");
        vm.prank(feeRecipient);
        escrow.claim(feeAlt, 500_000);
        assertEq(usdc.balanceOf(feeAlt), 500_000);
    }

    function test_claimFor_expiredSignatureRevertsWithoutConsumingNonce() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(10e6, deadline, SPEC_HASH, worker, address(0));
        vm.prank(worker);
        escrow.submitResult(taskId, RESULT_HASH_1);
        vm.prank(poster);
        escrow.acceptTask(taskId);

        uint64 expiry = uint64(block.timestamp - 1);
        bytes32 digest = escrow.claimDigest(worker, altReceiver, 9_950_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WORKER_PK, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.ClaimExpired.selector);
        escrow.claimFor(worker, altReceiver, 9_950_000, expiry, sig);
        assertEq(escrow.claimNonce(worker), 0);
    }

    function test_perTaskArbiter_overridesDefaultAndResolvesSplit() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(20e6, deadline, SPEC_HASH, worker, customArbiter);
        assertEq(escrow.effectiveArbiter(taskId), customArbiter);

        vm.prank(worker);
        escrow.submitResult(taskId, RESULT_HASH_1);
        vm.prank(poster);
        escrow.disputeTask(taskId, REASON_HASH);

        // Default arbiter cannot resolve
        vm.prank(defaultArbiter);
        vm.expectRevert(SICEscrowV04.NotArbiter.selector);
        escrow.resolveDispute(taskId, 5_000);

        // Custom arbiter resolves 60/40 split (fee charged only on worker gross 12 USDC -> 0.06 USDC)
        vm.prank(customArbiter);
        escrow.resolveDispute(taskId, 6_000);

        assertEq(escrow.claimable(worker), 11_940_000);
        assertEq(escrow.claimable(feeRecipient), 60_000);
        assertEq(escrow.claimable(poster), 8_000_000);
    }

    function test_deadlineRefund_chargesNoFee() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postBounty(15e6, deadline, SPEC_HASH, address(0));

        vm.prank(worker);
        escrow.submitProposal(taskId, RESULT_HASH_1);

        // Cannot cancel with pending proposal
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.ProposalsPending.selector);
        escrow.cancelTask(taskId);

        // After deadline, anyone can trigger refund with 0 fee
        vm.warp(deadline + 1);
        vm.prank(stranger);
        escrow.refundTask(taskId);

        assertEq(escrow.claimable(poster), 15e6);
        assertEq(escrow.claimable(feeRecipient), 0);
    }

    function testFuzz_settlementConservesLiability(uint96 rawAmount, uint16 shareBps, uint16 feeBps_) public {
        uint256 amount = bound(rawAmount, 1, 100e6);
        shareBps = uint16(bound(shareBps, 0, 10_000));
        feeBps_ = uint16(bound(feeBps_, 0, 99));

        escrow.setFeeBps(feeBps_);
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(amount, deadline, SPEC_HASH, worker, address(0));

        vm.prank(worker);
        escrow.submitResult(taskId, RESULT_HASH_1);
        vm.prank(poster);
        escrow.disputeTask(taskId, REASON_HASH);
        vm.prank(defaultArbiter);
        escrow.resolveDispute(taskId, shareBps);

        assertEq(escrow.totalEscrowed(), 0);
        assertEq(escrow.claimableTotal(), amount);
        assertEq(escrow.totalEscrowed() + escrow.claimableTotal(), usdc.balanceOf(address(escrow)));
    }

    // -------------------------------------------------------------------------
    // Reproducing Security & Design Findings (Proofs of Concept)
    // -------------------------------------------------------------------------

    /// @notice FINDING-01 (High): TVL ceiling (ABSOLUTE_MAX_TVL = 1,000 USDC) can be bypassed arbitrarily
    ///         because _open() and setMaxTotalEscrowed() check `totalEscrowed` instead of
    ///         `totalEscrowed + claimableTotal`.
    function test_finding01_tvlCapBypassViaClaimableTotal() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        // Post & immediately cancel 12 tasks of 100 USDC each without calling claim()
        for (uint256 i = 0; i < 12; i++) {
            vm.prank(poster);
            uint256 tid = escrow.postTask(100e6, deadline, SPEC_HASH, address(0));
            vm.prank(poster);
            escrow.cancelTask(tid);
        }
        // Contract now holds 1,200 USDC (> ABSOLUTE_MAX_TVL = 1,000 USDC) and still accepts new tasks!
        assertEq(usdc.balanceOf(address(escrow)), 1_200e6);
        assertEq(escrow.claimableTotal(), 1_200e6);
        assertEq(escrow.totalEscrowed(), 0);
        assertGt(usdc.balanceOf(address(escrow)), escrow.ABSOLUTE_MAX_TVL());
    }

    /// @notice FINDING-02 (High): Front-running selectSubmission() via submitProposal() hash swap.
    ///         selectSubmission(taskId, worker) does not pin expectedResultHash.
    function test_finding02_selectSubmissionFrontRunHashSwap() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postBounty(15e6, deadline, SPEC_HASH, address(0));

        // 1. Worker submits legitimate hash reviewed by poster
        vm.prank(worker);
        escrow.submitProposal(taskId, RESULT_HASH_1);

        // 2. Worker sees poster's selectSubmission(taskId, worker) in mempool and front-runs with garbage hash
        bytes32 garbageHash = keccak256("empty-or-malicious-deliverable");
        vm.prank(worker);
        escrow.submitProposal(taskId, garbageHash);

        // 3. Poster's selectSubmission succeeds and locks garbageHash as the accepted submission
        vm.prank(poster);
        escrow.selectSubmission(taskId, worker);

        SICEscrowV04.Task memory t = escrow.getTask(taskId);
        assertEq(t.resultHash, garbageHash);
        assertEq(uint8(t.status), uint8(SICEscrowV04.Status.Submitted));
    }

    /// @notice FINDING-03 (Medium): selectSubmission() shares the same deadline as submitProposal(),
    ///         leaving zero review/selection window for late submissions.
    function test_finding03_selectSubmissionLockedOutAfterDeadline() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postBounty(15e6, deadline, SPEC_HASH, address(0));

        // Worker submits right at deadline
        vm.warp(deadline);
        vm.prank(worker);
        escrow.submitProposal(taskId, RESULT_HASH_1);

        // 1 second later, poster tries to select the valid submission -> reverts with DeadlinePassed
        vm.warp(deadline + 1);
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.DeadlinePassed.selector);
        escrow.selectSubmission(taskId, worker);
    }

    /// @notice FINDING-04 (Medium): Zero-cost spam proposal permanently blocks cancelTask() until deadline
    ///         (and there is no MAX_DEADLINE cap).
    function test_finding04_zeroCostSpamProposalGriefsCancel() public {
        uint64 farDeadline = uint64(block.timestamp + 365 days);
        vm.prank(poster);
        uint256 taskId = escrow.postBounty(50e6, farDeadline, SPEC_HASH, address(0));

        // Stranger with 0 USDC submits a garbage proposal
        assertEq(usdc.balanceOf(stranger), 0);
        vm.prank(stranger);
        escrow.submitProposal(taskId, keccak256("spam"));

        // Poster is now locked out of cancelling for 365 days
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.ProposalsPending.selector);
        escrow.cancelTask(taskId);
    }

    /// @notice FINDING-05 (Medium): claimFor() uses ECDSA.recover without EIP-1271 (SignatureChecker),
    ///         preventing Base smart-contract wallets (Safe / AA / Coinbase Smart Wallet) from gasless recovery.
    function test_finding05_claimForRejectsSmartContractWallet() public {
        MockEIP1271Wallet scw = new MockEIP1271Wallet();
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(10e6, deadline, SPEC_HASH, address(scw), address(0));

        vm.prank(address(scw));
        escrow.submitResult(taskId, RESULT_HASH_1);
        vm.prank(poster);
        escrow.acceptTask(taskId);

        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes32 digest = escrow.claimDigest(address(scw), altReceiver, 9_950_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ALT_PK, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        // Even though scw implements EIP-1271 isValidSignature -> 0x1626ba7e, claimFor reverts BadClaimSignature
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(address(scw), altReceiver, 9_950_000, expiry, sig);
    }

    /// @notice FINDING-06 (Low): paymentChallenge(taskId).amount returns 0 after settlement because task.amount is zeroed.
    function test_finding06_paymentChallengeZerosAmountAfterSettlement() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.prank(poster);
        uint256 taskId = escrow.postAndAssign(10e6, deadline, SPEC_HASH, worker, address(0));
        vm.prank(worker);
        escrow.submitResult(taskId, RESULT_HASH_1);
        vm.prank(poster);
        escrow.acceptTask(taskId);

        SICEscrowV04.Challenge memory ch = escrow.paymentChallenge(taskId);
        assertEq(uint8(ch.status), uint8(SICEscrowV04.Status.Accepted));
        assertEq(ch.amount, 0);
    }
}
