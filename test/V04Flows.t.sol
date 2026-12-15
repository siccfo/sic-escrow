// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";
import {ReentrantUSDC} from "./mocks/ReentrantUSDC.sol";

/// @notice Circle-shaped token: a blacklisted recipient makes transfer/transferFrom *return false*
///         (what real USDC does) instead of reverting. `revertMode` covers tokens that revert instead.
contract CircleStyleUSDC is ERC20 {
    bool public revertMode;
    mapping(address account => bool blocked) public blacklisted;

    constructor() ERC20("Circle Style USDC", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlacklisted(address account, bool next) external {
        blacklisted[account] = next;
    }

    function setRevertMode(bool next) external {
        revertMode = next;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (blacklisted[to]) {
            if (revertMode) revert("BLACKLISTED");
            return false;
        }
        return super.transfer(to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (blacklisted[to]) {
            if (revertMode) revert("BLACKLISTED");
            return false;
        }
        return super.transferFrom(from, to, amount);
    }
}

/// @notice Fee-on-transfer token: every move loses 1% to a sink, so the escrow receives less than posted.
contract TaxingUSDC is ERC20 {
    address public sink = address(0x51a7);

    constructor() ERC20("Taxing USDC", "tUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from == address(0) || to == address(0)) {
            super._update(from, to, value); // mint/burn is not a transfer
            return;
        }
        uint256 tax = (value * 10) / 1000;
        super._update(from, to, value - tax);
        if (tax != 0) {
            super._update(from, sink, tax);
        }
    }
}

/// @notice W1-3 acceptance suite: every flow named in issue #26, plus negative and adversarial cases.
contract V04FlowsTest is Test {
    uint64 internal constant WINDOW = 3 days;
    uint256 internal constant ONE = 1e6; // 1 USDC
    uint256 internal constant HUNDRED = 100e6; // 100 USDC (task ceiling)
    uint256 internal constant TVL = 1000e6; // 1000 USDC (liability ceiling)

    SICEscrowV04 internal escrow;
    MockUSDC internal usdc;

    address internal owner;
    address internal poster;
    address internal worker;
    address internal alt;
    address internal relayer;
    address internal treasury;
    address internal arb;
    address internal griever;

    uint256 internal constant WORKER_PK = 0xA11CE;

    function setUp() public virtual {
        owner = makeAddr("owner");
        poster = makeAddr("poster");
        worker = vm.addr(WORKER_PK);
        alt = makeAddr("alt");
        relayer = makeAddr("relayer");
        treasury = makeAddr("treasury");
        arb = makeAddr("arb");
        griever = makeAddr("griever");

        usdc = new MockUSDC();
        vm.prank(owner);
        escrow = new SICEscrowV04(address(usdc), treasury, arb, 50, WINDOW, false);

        usdc.mint(poster, 1_000e6);
        vm.prank(poster);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function _deadline() internal view returns (uint64) {
        return uint64(block.timestamp + 1 days);
    }

    function _status(uint256 id) internal view returns (uint8) {
        return uint8(escrow.getTask(id).status);
    }

    function _postBounty(uint256 amount, address taskArbiter) internal returns (uint256 id) {
        vm.prank(poster);
        id = escrow.postBounty(amount, _deadline(), keccak256("spec"), taskArbiter);
    }

    function _bountyToSubmitted(uint256 id) internal {
        vm.prank(worker);
        escrow.submitProposal(id, keccak256("worker-proposal"));
        vm.prank(griever);
        escrow.submitProposal(id, keccak256("griever-proposal"));
        vm.prank(poster);
        escrow.selectSubmission(id, worker);
    }

    function _hireAndSubmit(uint256 amount) internal returns (uint256 id) {
        vm.prank(poster);
        id = escrow.postAndAssign(amount, _deadline(), keccak256("spec"), worker, address(0));
        vm.prank(worker);
        escrow.submitResult(id, keccak256("result"));
    }

    function _signature(uint256 amount, uint64 expiry) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WORKER_PK, escrow.claimDigest(worker, alt, amount, expiry));
        return abi.encodePacked(r, s, v);
    }

    // =====================================================================
    // A. post a bounty with proposals, poster selects a proposal
    // =====================================================================

    function test_flow_bounty_proposals_then_select() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        assertEq(_status(id), uint8(SICEscrowV04.Status.Open));
        assertEq(escrow.proposalCount(id), 0);

        vm.prank(worker);
        escrow.submitProposal(id, keccak256("worker-proposal"));
        vm.prank(griever);
        escrow.submitProposal(id, keccak256("griever-proposal"));
        assertEq(escrow.proposalCount(id), 2);

        // A second call from the same address replaces the hash and does not grow the count.
        vm.prank(worker);
        escrow.submitProposal(id, keccak256("worker-proposal-v2"));
        assertEq(escrow.proposalCount(id), 2);
        assertEq(escrow.proposals(id, worker), keccak256("worker-proposal-v2"));

        // Proposals move no USDC and assign nobody.
        assertEq(usdc.balanceOf(address(escrow)), HUNDRED);
        assertEq(escrow.totalEscrowed(), HUNDRED);
        assertEq(escrow.getTask(id).worker, address(0));

        vm.prank(poster);
        escrow.selectSubmission(id, worker);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Submitted));
        assertEq(escrow.getTask(id).worker, worker);
        assertEq(escrow.getTask(id).resultHash, keccak256("worker-proposal-v2"));
        assertGt(escrow.getTask(id).submittedAt, 0);
    }

    function test_flow_bounty_selectedWorker_isPaid_notTheOtherProposer() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        _bountyToSubmitted(id);
        vm.prank(poster);
        escrow.acceptTask(id);

        assertEq(escrow.claimable(worker), 99_500_000);
        assertEq(escrow.claimable(griever), 0);
        assertEq(escrow.claimable(treasury), 500_000);
    }

    function test_flow_bounty_paymentChallenge_fields() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        SICEscrowV04.Challenge memory c = escrow.paymentChallenge(id);
        assertEq(c.taskId, id);
        assertEq(c.amount, HUNDRED);
        assertEq(c.poster, poster);
        assertEq(c.specHash, keccak256("spec"));
        assertTrue(c.bounty);
        assertEq(c.chainId, block.chainid);
        assertEq(c.escrow, address(escrow));
        assertEq(c.asset, address(usdc));
        assertEq(c.arbiter, arb);
        assertEq(c.worker, address(0));
        assertEq(uint8(c.status), uint8(SICEscrowV04.Status.Open));
    }

    function test_neg_bounty_claimTaskAndAssignWorkerRevert() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.BountyMode.selector);
        escrow.claimTask(id);
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.BountyMode.selector);
        escrow.assignWorker(id, worker);
    }

    function test_neg_propose_onDirectTask_emptyHash_afterDeadline() public {
        vm.prank(poster);
        uint256 direct = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.NotBounty.selector);
        escrow.submitProposal(direct, keccak256("x"));

        uint256 id = _postBounty(HUNDRED, address(0));
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.EmptyHash.selector);
        escrow.submitProposal(id, bytes32(0));

        vm.warp(block.timestamp + 2 days);
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.DeadlinePassed.selector);
        escrow.submitProposal(id, keccak256("x"));
    }

    function test_neg_propose_posterCannotWork_and_statusGate() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.PosterCannotWork.selector);
        escrow.submitProposal(id, keccak256("x"));

        _bountyToSubmitted(id);
        vm.prank(worker);
        vm.expectRevert(
            abi.encodeWithSelector(SICEscrowV04.InvalidStatus.selector, uint8(SICEscrowV04.Status.Submitted))
        );
        escrow.submitProposal(id, keccak256("late"));
    }

    function test_neg_select_byStranger_unknownWorker_afterDeadline() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        vm.prank(worker);
        escrow.submitProposal(id, keccak256("p"));

        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.NotPoster.selector);
        escrow.selectSubmission(id, worker);
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.NoProposal.selector);
        escrow.selectSubmission(id, alt);

        vm.warp(block.timestamp + 2 days);
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.DeadlinePassed.selector);
        escrow.selectSubmission(id, worker);
    }

    function test_finding_anyDustProposalBlocksCancelUntilTheDeadline() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        vm.prank(griever);
        escrow.submitProposal(id, keccak256("dust"));
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.ProposalsPending.selector);
        escrow.cancelTask(id);
        // The only exits are selection, the deadline refund, or waiting out the deadline.
        vm.warp(block.timestamp + 2 days);
        vm.prank(poster);
        escrow.refundTask(id);
        assertEq(escrow.claimable(poster), HUNDRED);
    }

    function test_flow_bounty_noProposals_refundAfterDeadline_noFee() public {
        uint256 id = _postBounty(HUNDRED, address(0));
        vm.warp(block.timestamp + 2 days);
        vm.prank(relayer);
        escrow.refundTask(id);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Refunded));
        assertEq(escrow.claimable(poster), HUNDRED);
        assertEq(escrow.claimable(treasury), 0, "refund must charge no fee");
        assertEq(escrow.totalEscrowed(), 0);
    }
    // =====================================================================
    // B. direct hire: post, claim/assign, submit, accept, finalize
    // =====================================================================

    function test_flow_direct_claimTask_submit_accept() public {
        vm.prank(poster);
        uint256 id = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.prank(worker);
        escrow.claimTask(id);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Assigned));
        assertEq(escrow.getTask(id).worker, worker);

        vm.prank(worker);
        escrow.submitResult(id, keccak256("result"));
        assertEq(_status(id), uint8(SICEscrowV04.Status.Submitted));

        vm.prank(poster);
        escrow.acceptTask(id);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Accepted));
        assertEq(escrow.claimable(worker), 995_000);
        assertEq(escrow.claimable(treasury), 5_000);
        assertEq(usdc.balanceOf(address(escrow)), ONE, "no USDC moves on accept");
    }

    function test_flow_direct_assignWorker_then_postAndAssign_snapshotsFee() public {
        vm.prank(poster);
        uint256 id = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.prank(poster);
        escrow.assignWorker(id, worker);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Assigned));
        assertEq(escrow.getTask(id).feeBpsSnapshot, 50);

        vm.prank(owner);
        escrow.setFeeBps(99);
        vm.prank(poster);
        uint256 id2 = escrow.postAndAssign(ONE, _deadline(), keccak256("spec"), worker, address(0));
        assertEq(escrow.getTask(id2).feeBpsSnapshot, 99);
    }

    function test_neg_submit_byStranger_emptyHash_afterDeadline() public {
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(ONE, _deadline(), keccak256("spec"), worker, address(0));

        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.NotWorker.selector);
        escrow.submitResult(id, keccak256("x"));
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.EmptyHash.selector);
        escrow.submitResult(id, bytes32(0));

        vm.warp(block.timestamp + 2 days);
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.DeadlinePassed.selector);
        escrow.submitResult(id, keccak256("x"));
    }

    function test_neg_accept_byStranger_and_twice() public {
        uint256 id = _hireAndSubmit(ONE);
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.NotPoster.selector);
        escrow.acceptTask(id);
        vm.prank(poster);
        escrow.acceptTask(id);
        vm.prank(poster);
        vm.expectRevert(
            abi.encodeWithSelector(SICEscrowV04.InvalidStatus.selector, uint8(SICEscrowV04.Status.Accepted))
        );
        escrow.acceptTask(id);
    }

    function test_flow_finalize_byAnyone_onceWindowElapses() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        uint64 at = escrow.getTask(id).submittedAt;
        vm.warp(uint256(at) + WINDOW - 1);
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.ReviewWindowNotElapsed.selector);
        escrow.finalizeTask(id);

        vm.warp(uint256(at) + WINDOW);
        vm.prank(relayer);
        escrow.finalizeTask(id);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Accepted));
        assertEq(escrow.claimable(worker), 99_500_000);
        assertEq(escrow.claimable(treasury), 500_000);
    }

    // =====================================================================
    // C. pull-based claim: claim, claim to another address, claimFor
    // =====================================================================

    function test_flow_claim_pullModel() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        assertEq(usdc.balanceOf(worker), 0, "worker held nothing before claim");

        vm.prank(worker);
        escrow.claim(worker, 99_500_000);
        assertEq(usdc.balanceOf(worker), 99_500_000);
        assertEq(escrow.claimable(worker), 0);
        assertEq(escrow.claimableTotal(), 500_000);

        vm.prank(treasury);
        escrow.claim(treasury, 500_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.claimableTotal(), 0);
    }

    function test_flow_claim_toAnotherAddress() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        vm.prank(worker);
        escrow.claim(alt, 99_500_000);
        assertEq(usdc.balanceOf(alt), 99_500_000);
        assertEq(usdc.balanceOf(worker), 0);
    }

    function test_flow_claim_partial_leavesRest() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        vm.prank(worker);
        escrow.claim(worker, 1);
        assertEq(escrow.claimable(worker), 99_499_999);
        assertEq(escrow.claimableTotal(), 99_999_999);
    }

    function test_neg_claim_zero_overBalance_toZero_toEscrow() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);

        vm.startPrank(worker);
        vm.expectRevert(SICEscrowV04.ClaimAmount.selector);
        escrow.claim(worker, 0);
        vm.expectRevert(SICEscrowV04.ClaimAmount.selector);
        escrow.claim(worker, 99_500_001);
        vm.expectRevert(SICEscrowV04.InvalidRecipient.selector);
        escrow.claim(address(0), 1);
        vm.expectRevert(SICEscrowV04.InvalidRecipient.selector);
        escrow.claim(address(escrow), 1);
        vm.stopPrank();
        assertEq(escrow.claimNonce(worker), 0, "failed claims must not burn the nonce");
    }

    function test_flow_claimFor_relayerPaysGas() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);

        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes memory sig = _signature(99_500_000, expiry);

        vm.prank(relayer);
        escrow.claimFor(worker, alt, 99_500_000, expiry, sig);
        assertEq(usdc.balanceOf(alt), 99_500_000);
        assertEq(escrow.claimable(worker), 0);
        assertEq(escrow.claimNonce(worker), 1);
    }

    function test_neg_claimFor_redirect_expired_replay_wrongSigner() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);

        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes memory sig = _signature(99_500_000, expiry);

        // The digest covers `to`, so the same signature cannot be pointed at another address.
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(worker, treasury, 99_500_000, expiry, sig);

        // Expired: the revert must not consume the nonce.
        vm.warp(uint256(expiry) + 1);
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.ClaimExpired.selector);
        escrow.claimFor(worker, alt, 99_500_000, expiry, sig);
        assertEq(escrow.claimNonce(worker), 0);

        vm.warp(uint256(expiry) - 1);
        vm.prank(relayer);
        escrow.claimFor(worker, alt, 99_500_000, expiry, sig);
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(worker, alt, 99_500_000, expiry, sig);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBEEF, escrow.claimDigest(worker, alt, 1, expiry));
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(worker, alt, 1, expiry, abi.encodePacked(r, s, v));
    }

    function test_neg_claimFor_malleatedSignature() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        uint64 expiry = uint64(block.timestamp + 1 hours);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WORKER_PK, escrow.claimDigest(worker, alt, 99_500_000, expiry));
        bytes memory malleated = abi.encodePacked(r, bytes32(type(uint256).max - uint256(s)), uint8(v == 27 ? 28 : 27));
        vm.prank(relayer);
        vm.expectRevert();
        escrow.claimFor(worker, alt, 99_500_000, expiry, malleated);
    }

    function test_flow_claimFor_revertedCallCannotTakeMoreThanBalance() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes memory sig = _signature(2 * HUNDRED, expiry); // asks for more than exists
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.ClaimAmount.selector);
        escrow.claimFor(worker, alt, 2 * HUNDRED, expiry, sig);
        assertEq(escrow.claimNonce(worker), 0);
    }

    function test_flow_plainClaim_invalidatesEveryPendingClaimFor() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes memory sig = _signature(99_500_000, expiry);

        vm.prank(worker);
        escrow.claim(worker, 1); // a 1-unit self-claim burns the nonce
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(worker, alt, 99_499_999, expiry, sig);
    }

    function test_finding_twoPreSignedClaimForPayouts_onlyOneSurvives() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(id);
        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes memory sigToAlt = _signature(99_500_000, expiry);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WORKER_PK, escrow.claimDigest(worker, treasury, 500_000, expiry));
        bytes memory sigToTreasury = abi.encodePacked(r, s, v);

        vm.prank(relayer);
        escrow.claimFor(worker, alt, 99_500_000, expiry, sigToAlt);
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.BadClaimSignature.selector);
        escrow.claimFor(worker, treasury, 500_000, expiry, sigToTreasury);
        assertEq(usdc.balanceOf(treasury), 0, "the second pre-signed payout can never be executed");
    }

    // =====================================================================
    // D. deadline refund and cancel
    // =====================================================================

    function test_flow_refund_open_and_assigned_chargesNoFee() public {
        vm.prank(poster);
        uint256 openId = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.prank(poster);
        uint256 assigned = escrow.postAndAssign(ONE, _deadline(), keccak256("spec"), worker, address(0));

        vm.warp(block.timestamp + 2 days);
        vm.prank(relayer);
        escrow.refundTask(openId);
        vm.prank(relayer);
        escrow.refundTask(assigned);

        assertEq(escrow.claimable(poster), 2 * ONE);
        assertEq(escrow.claimable(treasury), 0);
        assertEq(escrow.totalEscrowed(), 0);
        assertEq(escrow.claimableTotal(), 2 * ONE, "a refund converts escrow into a pull balance");
    }

    function test_neg_refund_beforeDeadline_and_afterSubmitted() public {
        vm.prank(poster);
        uint256 id = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.DeadlineNotReached.selector);
        escrow.refundTask(id);

        vm.prank(worker);
        escrow.claimTask(id);
        vm.prank(worker);
        escrow.submitResult(id, keccak256("r"));
        vm.warp(block.timestamp + 2 days);
        vm.prank(relayer);
        vm.expectRevert(
            abi.encodeWithSelector(SICEscrowV04.NotRefundable.selector, uint8(SICEscrowV04.Status.Submitted))
        );
        escrow.refundTask(id);
    }

    function test_flow_cancel_directAndUnreferreedBounty() public {
        vm.prank(poster);
        uint256 direct = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.prank(poster);
        escrow.cancelTask(direct);
        assertEq(_status(direct), uint8(SICEscrowV04.Status.Cancelled));

        uint256 bounty = _postBounty(ONE, address(0));
        vm.prank(poster);
        escrow.cancelTask(bounty);
        assertEq(_status(bounty), uint8(SICEscrowV04.Status.Cancelled));
        assertEq(escrow.claimable(poster), 2 * ONE);
        assertEq(escrow.totalEscrowed(), 0);
    }
    // =====================================================================
    // E. per-task arbiter
    // =====================================================================

    function test_flow_perTaskArbiter_isTheOnlyResolver() public {
        address taskArb = makeAddr("taskArbiter");
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(HUNDRED, _deadline(), keccak256("spec"), worker, taskArb);
        vm.prank(worker);
        escrow.submitResult(id, keccak256("r"));
        assertEq(escrow.effectiveArbiter(id), taskArb);
        assertEq(escrow.paymentChallenge(id).arbiter, taskArb);

        vm.prank(poster);
        escrow.disputeTask(id, keccak256("why"));

        vm.prank(arb);
        vm.expectRevert(SICEscrowV04.NotArbiter.selector);
        escrow.resolveDispute(id, 5000);
        vm.prank(owner);
        vm.expectRevert(SICEscrowV04.NotArbiter.selector);
        escrow.resolveDispute(id, 5000);
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.NotArbiter.selector);
        escrow.resolveDispute(id, 5000);

        vm.prank(taskArb);
        escrow.resolveDispute(id, 5000);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Resolved));
    }

    function test_flow_zeroTaskArbiter_usesDeploymentArbiter() public {
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(ONE, _deadline(), keccak256("spec"), worker, address(0));
        assertEq(escrow.effectiveArbiter(id), arb);
        vm.prank(worker);
        escrow.submitResult(id, keccak256("r"));
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("why"));
        vm.prank(arb);
        escrow.resolveDispute(id, 10_000);
    }

    function test_finding_posterMayBeOwnArbiter_andRefundHimself() public {
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(HUNDRED, _deadline(), keccak256("spec"), worker, poster);
        vm.prank(worker);
        escrow.submitResult(id, keccak256("r"));
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("self judged"));
        vm.prank(poster);
        escrow.resolveDispute(id, 0);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Refunded));
        assertEq(escrow.claimable(poster), HUNDRED);
        assertEq(escrow.claimable(worker), 0, "the worker did the work and was judged by the counterparty");
    }

    function test_finding_perTaskArbiterKeyLoss_locksFundsForever() public {
        address deadArb = makeAddr("lostArbiterKey");
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(HUNDRED, _deadline(), keccak256("spec"), worker, deadArb);
        vm.prank(worker);
        escrow.submitResult(id, keccak256("r"));
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("why"));

        vm.warp(block.timestamp + 400 days);
        vm.startPrank(owner);
        vm.expectRevert(SICEscrowV04.NotArbiter.selector);
        escrow.resolveDispute(id, 5000);
        // No force-resolve, no timeout, no sweep: the owner cannot even shrink the cap below the liability.
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.TvlCapBelowLiability.selector, uint256(1), HUNDRED));
        escrow.setMaxTotalEscrowed(1);
        (bool swept,) = address(escrow).call{value: 0}("");
        assertTrue(!swept, "the contract takes no ETH and exposes no withdraw");
        vm.stopPrank();

        assertEq(_status(id), uint8(SICEscrowV04.Status.Disputed));
        assertEq(escrow.getTask(id).amount, HUNDRED);
        assertEq(escrow.totalEscrowed(), HUNDRED);
    }

    // =====================================================================
    // F. dispute and resolve (0%, partial, 100%)
    // =====================================================================

    function test_flow_resolve_0pct_refundsPoster_noFee() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(worker);
        escrow.disputeTask(id, keccak256("worker disagrees"));
        vm.prank(arb);
        escrow.resolveDispute(id, 0);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Refunded));
        assertEq(escrow.claimable(poster), HUNDRED);
        assertEq(escrow.claimable(worker), 0);
        assertEq(escrow.claimable(treasury), 0, "a dispute awarding nothing charges no fee");
    }

    function test_flow_resolve_partial_50pct() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("partial"));
        vm.prank(arb);
        escrow.resolveDispute(id, 5000);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Resolved));
        assertEq(escrow.claimable(worker), 49_750_000);
        assertEq(escrow.claimable(poster), 50_000_000);
        assertEq(escrow.claimable(treasury), 250_000);
        assertEq(escrow.claimableTotal(), HUNDRED);
        assertEq(usdc.balanceOf(address(escrow)), HUNDRED);
    }

    function test_flow_resolve_100pct_matchesAccept() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("reconsidered"));
        vm.prank(arb);
        escrow.resolveDispute(id, 10_000);
        assertEq(_status(id), uint8(SICEscrowV04.Status.Accepted));
        assertEq(escrow.claimable(worker), 99_500_000);
        assertEq(escrow.claimable(treasury), 500_000);
        assertEq(escrow.claimable(poster), 0);
    }

    function test_neg_resolve_requiresDispute_and_shareInRange() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(arb);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.InvalidStatus.selector, SICEscrowV04.Status.Submitted));
        escrow.resolveDispute(id, 5000);

        vm.prank(poster);
        escrow.disputeTask(id, keccak256("d"));
        vm.prank(arb);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.ShareOutOfRange.selector, uint16(10_001)));
        escrow.resolveDispute(id, 10_001);
    }

    function test_neg_dispute_window_and_parties() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        uint64 at = escrow.getTask(id).submittedAt;

        vm.warp(uint256(at) + WINDOW - 1);
        vm.prank(griever);
        vm.expectRevert(SICEscrowV04.NotParty.selector);
        escrow.disputeTask(id, keccak256("nosey"));
        vm.prank(poster);
        vm.expectRevert(SICEscrowV04.EmptyHash.selector);
        escrow.disputeTask(id, bytes32(0));
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("last second")); // the last second of the window still counts

        uint256 id2 = _hireAndSubmit(ONE);
        vm.warp(uint256(escrow.getTask(id2).submittedAt) + WINDOW);
        vm.prank(worker);
        vm.expectRevert(SICEscrowV04.ReviewWindowElapsed.selector);
        escrow.disputeTask(id2, keccak256("too late"));
    }

    // =====================================================================
    // G. blocklisted-worker recovery path
    // =====================================================================

    function _blockedSetup(uint256 amount) internal returns (CircleStyleUSDC token, SICEscrowV04 boxed, uint256 id) {
        token = new CircleStyleUSDC();
        vm.prank(owner);
        boxed = new SICEscrowV04(address(token), treasury, arb, 50, WINDOW, false);
        token.mint(poster, amount);
        vm.prank(poster);
        token.approve(address(boxed), type(uint256).max);
        vm.prank(poster);
        id = boxed.postAndAssign(amount, _deadline(), keccak256("spec"), worker, address(0));
        vm.prank(worker);
        boxed.submitResult(id, keccak256("result"));
        token.setBlacklisted(worker, true);
    }

    function test_flow_blocklistedWorker_claimToAnotherAddress() public {
        (CircleStyleUSDC token, SICEscrowV04 boxed, uint256 id) = _blockedSetup(HUNDRED);
        vm.prank(poster);
        boxed.acceptTask(id); // settles even though the worker cannot receive
        assertEq(uint8(boxed.getTask(id).status), uint8(SICEscrowV04.Status.Accepted));
        assertEq(boxed.claimable(worker), 99_500_000);

        vm.prank(worker);
        vm.expectRevert(); // USDC returns false, SafeERC20 turns that into a revert, balance is kept
        boxed.claim(worker, 99_500_000);
        assertEq(boxed.claimable(worker), 99_500_000);
        assertEq(boxed.claimableTotal(), HUNDRED);

        vm.prank(worker);
        boxed.claim(alt, 99_500_000);
        assertEq(token.balanceOf(alt), 99_500_000);
    }

    function test_flow_blocklistedWorker_claimFor_thenFeeClaimedSeparately() public {
        (CircleStyleUSDC token, SICEscrowV04 boxed, uint256 id) = _blockedSetup(HUNDRED);
        vm.prank(poster);
        boxed.acceptTask(id);

        uint64 expiry = uint64(block.timestamp + 1 hours);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WORKER_PK, boxed.claimDigest(worker, alt, 99_500_000, expiry));
        vm.prank(relayer);
        boxed.claimFor(worker, alt, 99_500_000, expiry, abi.encodePacked(r, s, v));
        assertEq(token.balanceOf(alt), 99_500_000);
        assertEq(boxed.claimable(worker), 0);

        vm.prank(treasury);
        boxed.claim(treasury, 500_000);
        assertEq(token.balanceOf(treasury), 500_000);
        assertEq(token.balanceOf(address(boxed)), 0);
    }

    function test_flow_blocklistedWorker_revertingTokenVariant() public {
        (CircleStyleUSDC token, SICEscrowV04 boxed, uint256 id) = _blockedSetup(HUNDRED);
        token.setRevertMode(true);
        vm.prank(poster);
        boxed.acceptTask(id);
        vm.prank(worker);
        vm.expectRevert("BLACKLISTED");
        boxed.claim(worker, 99_500_000);
        assertEq(boxed.claimable(worker), 99_500_000);
    }

    function test_flow_blocklistLifted_laterClaimToSelfWorks() public {
        (CircleStyleUSDC token, SICEscrowV04 boxed, uint256 id) = _blockedSetup(HUNDRED);
        vm.prank(poster);
        boxed.acceptTask(id);
        vm.prank(worker);
        vm.expectRevert();
        boxed.claim(worker, 1);
        token.setBlacklisted(worker, false);
        vm.prank(worker);
        boxed.claim(worker, 99_500_000);
        assertEq(token.balanceOf(worker), 99_500_000);
    }

    function test_flow_blacklistedEscrow_cannotEvenOpenATask() public {
        CircleStyleUSDC token = new CircleStyleUSDC();
        vm.prank(owner);
        SICEscrowV04 boxed = new SICEscrowV04(address(token), treasury, arb, 50, WINDOW, false);
        token.setBlacklisted(address(boxed), true);
        token.mint(poster, ONE);
        vm.prank(poster);
        token.approve(address(boxed), type(uint256).max);
        vm.prank(poster);
        vm.expectRevert();
        boxed.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        assertEq(boxed.nextTaskId(), 1, "a failed deposit must not burn a task id");
        assertEq(boxed.totalEscrowed(), 0);
    }
    // =====================================================================
    // H. caps, pause, conservation, and the edges the design doc does not cover
    // =====================================================================

    function test_flow_caps_taskCapIsHardAndTvlIsEnforced() public {
        assertEq(escrow.ABSOLUTE_MAX_TASK_AMOUNT(), HUNDRED);
        assertEq(escrow.ABSOLUTE_MAX_TVL(), TVL);

        vm.startPrank(poster);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.AmountExceedsTaskCap.selector, HUNDRED + 1, HUNDRED));
        escrow.postTask(HUNDRED + 1, _deadline(), keccak256("spec"), address(0));
        escrow.postTask(HUNDRED, _deadline(), keccak256("spec"), address(0));
        vm.stopPrank();
        assertEq(escrow.totalEscrowed(), HUNDRED);
    }

    function test_finding_unclaimedCreditsPermanentlyConsumeLiabilityCapacity() public {
        // Two tasks settle and nobody ever calls claim().
        uint256 a = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(a);
        uint256 b = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.acceptTask(b);
        assertEq(escrow.totalEscrowed(), 0, "the USDC still sits in the contract");
        assertEq(escrow.claimableTotal(), 2 * HUNDRED);
        assertEq(usdc.balanceOf(address(escrow)), 2 * HUNDRED);

        // A lower TVL cap now blocks new work even though nothing is "locked" in a task.
        vm.prank(owner);
        escrow.setMaxTotalEscrowed(250e6);
        vm.prank(poster);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.AmountExceedsTvlCap.selector, 300e6, 250e6));
        escrow.postTask(HUNDRED, _deadline(), keccak256("spec"), address(0));

        // Claiming frees the capacity again; leaving it unclaimed shrinks the deployment forever.
        vm.startPrank(worker);
        escrow.claim(worker, 99_500_000);
        escrow.claim(worker, 99_500_000);
        vm.stopPrank();
        vm.prank(treasury);
        escrow.claim(treasury, 500_000);
        vm.prank(treasury);
        escrow.claim(treasury, 500_000);
        vm.prank(poster);
        escrow.postTask(HUNDRED, _deadline(), keccak256("spec"), address(0));
        assertEq(escrow.claimableTotal(), 0);
    }

    function test_finding_60sMinimumWindow_letsAnyoneFinalizeBeforeThePosterLooks() public {
        MockUSDC token = new MockUSDC();
        vm.prank(owner);
        SICEscrowV04 quick = new SICEscrowV04(address(token), treasury, arb, 99, 60, false);
        token.mint(poster, HUNDRED);
        vm.prank(poster);
        token.approve(address(quick), type(uint256).max);
        vm.prank(poster);
        uint256 id = quick.postAndAssign(HUNDRED, _deadline(), keccak256("spec"), worker, address(0));
        vm.prank(worker);
        quick.submitResult(id, keccak256("r"));

        vm.warp(block.timestamp + 60);
        vm.prank(relayer); // a bot, not the poster
        quick.finalizeTask(id);
        assertEq(uint8(quick.getTask(id).status), uint8(SICEscrowV04.Status.Accepted));
        assertEq(quick.claimable(worker), 99_010_000, "99 bps on 100 USDC");
        assertEq(quick.claimable(treasury), 990_000);
    }

    function test_finding_workerMayBeTheEscrowItself_soTheTaskCanOnlyDie() public {
        // The constructor rejects an escrow fee recipient or arbiter, but not an escrow worker.
        vm.prank(poster);
        uint256 id = escrow.postAndAssign(HUNDRED, _deadline(), keccak256("spec"), address(escrow), address(0));
        assertEq(escrow.getTask(id).worker, address(escrow), "documented gap: there is no EscrowIsWorker check");

        vm.prank(relayer);
        vm.expectRevert(SICEscrowV04.NotWorker.selector);
        escrow.submitResult(id, keccak256("r"));
        vm.warp(block.timestamp + 2 days);
        vm.prank(relayer);
        escrow.refundTask(id);
        assertEq(escrow.claimable(poster), HUNDRED, "the poster is made whole only because the deadline passed");
    }

    function test_finding_feeOnTransferTokenCannotBackATask() public {
        TaxingUSDC tax = new TaxingUSDC();
        vm.prank(owner);
        SICEscrowV04 boxed = new SICEscrowV04(address(tax), treasury, arb, 50, WINDOW, false);
        tax.mint(poster, HUNDRED);
        vm.prank(poster);
        tax.approve(address(boxed), type(uint256).max);
        vm.prank(poster);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.AmountNotReceived.selector, 99_000_000, HUNDRED));
        boxed.postTask(HUNDRED, _deadline(), keccak256("spec"), address(0));
        assertEq(boxed.totalEscrowed(), 0);
        assertEq(boxed.nextTaskId(), 1);
    }

    function test_flow_reentrantToken_cannotDoubleClaimDuringPayout() public {
        ReentrantUSDC tok = new ReentrantUSDC();
        vm.prank(owner);
        SICEscrowV04 boxed = new SICEscrowV04(address(tok), treasury, arb, 50, WINDOW, false);
        tok.setEscrow(address(boxed));
        tok.mint(poster, HUNDRED);
        vm.prank(poster);
        tok.approve(address(boxed), type(uint256).max);
        vm.prank(poster);
        uint256 id = boxed.postAndAssign(HUNDRED, _deadline(), keccak256("spec"), worker, address(0));
        vm.prank(worker);
        boxed.submitResult(id, keccak256("r"));
        vm.prank(poster);
        boxed.acceptTask(id);

        tok.arm(false, abi.encodeCall(SICEscrowV04.claim, (worker, 99_500_000)));
        vm.prank(worker);
        boxed.claim(worker, 99_500_000);
        assertTrue(!tok.attackSucceeded(), "nonReentrant plus a decrement-before-transfer stop the reentry");
        assertEq(tok.balanceOf(worker), 99_500_000);
        assertEq(boxed.claimable(worker), 0);
    }

    function test_flow_pause_blocksNewTasks_only() public {
        uint256 id = _hireAndSubmit(HUNDRED);
        vm.prank(owner);
        escrow.setNewTasksPaused(true);

        vm.startPrank(poster);
        vm.expectRevert(SICEscrowV04.NewTasksPaused.selector);
        escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        vm.expectRevert(SICEscrowV04.NewTasksPaused.selector);
        escrow.postBounty(ONE, _deadline(), keccak256("spec"), address(0));
        vm.expectRevert(SICEscrowV04.NewTasksPaused.selector);
        escrow.postAndAssign(ONE, _deadline(), keccak256("spec"), worker, address(0));
        escrow.acceptTask(id); // settlement is not paused
        vm.stopPrank();

        vm.prank(owner);
        escrow.setNewTasksPaused(false);
        vm.prank(poster);
        escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
    }

    function test_flow_ownerControlsPriceNotFunds() public {
        vm.startPrank(relayer);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relayer));
        escrow.setFeeBps(0);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relayer));
        escrow.setFeeRecipient(relayer);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relayer));
        escrow.setMaxTaskAmount(1);
        vm.stopPrank();

        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.FeeExceedsCap.selector, uint16(100), uint16(99)));
        escrow.setFeeBps(100);
        vm.expectRevert(SICEscrowV04.FeeRecipientIsEscrow.selector);
        escrow.setFeeRecipient(address(escrow));
        // The constructor guard only rejects the *new* contract's own address, so one escrow can
        // name another escrow as its arbiter and fee recipient.
        SICEscrowV04 twin = new SICEscrowV04(address(usdc), address(escrow), address(escrow), 50, WINDOW, false);
        assertEq(twin.arbiter(), address(escrow), "escrow-as-arbiter is accepted at construction");
        assertEq(twin.feeRecipient(), address(escrow), "escrow-as-fee-recipient is accepted at construction");
        vm.expectRevert(SICEscrowV04.ZeroAddress.selector);
        new SICEscrowV04(address(0), treasury, arb, 50, WINDOW, false);
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.ReviewWindowOutOfRange.selector, uint64(59)));
        new SICEscrowV04(address(usdc), treasury, arb, 50, 59, false);
        escrow.setFeeBps(99);
        vm.stopPrank();
    }

    function test_flow_settleThenSetFeeRecipient_oldCreditStaysWithTheOldKey() public {
        uint256 id = _hireAndSubmit(ONE);
        vm.prank(poster);
        escrow.acceptTask(id);
        address next = makeAddr("nextTreasury");
        vm.prank(owner);
        escrow.setFeeRecipient(next);
        vm.prank(treasury);
        escrow.claim(treasury, 5_000);
        assertEq(usdc.balanceOf(treasury), 5_000);
        assertEq(usdc.balanceOf(next), 0);
    }

    function test_flow_strayTokensAreNeverSwept() public {
        vm.prank(poster);
        uint256 id = escrow.postTask(ONE, _deadline(), keccak256("spec"), address(0));
        usdc.mint(address(escrow), 7); // stray dust pushed in by a third party
        vm.warp(block.timestamp + 2 days);
        vm.prank(relayer);
        escrow.refundTask(id);
        assertEq(escrow.claimable(poster), ONE, "refund is credited, not paid");
        assertEq(usdc.balanceOf(address(escrow)), ONE + 7, "stray dust is still sitting in the escrow");
        (bool swept,) =
            address(escrow).call(abi.encodeWithSignature("sweep(address,uint256)", address(usdc), uint256(7)));
        assertFalse(swept, "v0.4 has no sweep()/withdraw(): strays are stuck forever");
    }

    function test_flow_views_quoteFee_previewRelease_effectiveArbiter() public {
        (uint256 fee, uint256 net) = escrow.quoteFee(HUNDRED);
        assertEq(fee, 500_000);
        assertEq(net, 99_500_000);

        uint256 id = _hireAndSubmit(HUNDRED);
        (uint256 w, uint256 f, uint256 p) = escrow.previewRelease(id);
        assertEq(w, 99_500_000);
        assertEq(f, 500_000);
        assertEq(p, 0);
        assertEq(escrow.effectiveArbiter(id), arb);

        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.TaskNotFound.selector, uint256(99)));
        escrow.previewRelease(99);
    }

    function test_neg_unknownTask_and_badPostInputs() public {
        vm.expectRevert(abi.encodeWithSelector(SICEscrowV04.TaskNotFound.selector, uint256(99)));
        escrow.getTask(99);

        vm.startPrank(poster);
        vm.expectRevert(SICEscrowV04.ZeroAmount.selector);
        escrow.postTask(0, _deadline(), keccak256("spec"), address(0));
        vm.expectRevert(SICEscrowV04.EmptyHash.selector);
        escrow.postTask(ONE, _deadline(), bytes32(0), address(0));
        vm.expectRevert(SICEscrowV04.DeadlineNotFuture.selector);
        escrow.postTask(ONE, uint64(block.timestamp), keccak256("spec"), address(0));
        vm.expectRevert(SICEscrowV04.ArbiterIsEscrow.selector);
        escrow.postTask(ONE, _deadline(), keccak256("spec"), address(escrow));
        vm.expectRevert(SICEscrowV04.PosterCannotWork.selector);
        escrow.postAndAssign(ONE, _deadline(), keccak256("spec"), poster, address(0));
        vm.stopPrank();
    }

    function test_flow_conservation_afterMixedLifeCycles() public {
        uint256 b1 = _postBounty(HUNDRED, address(0));
        _bountyToSubmitted(b1);
        vm.prank(poster);
        escrow.acceptTask(b1);

        uint256 d1 = _hireAndSubmit(HUNDRED);
        vm.prank(poster);
        escrow.disputeTask(d1, keccak256("x"));
        vm.prank(arb);
        escrow.resolveDispute(d1, 2500);

        uint256 d2 = _hireAndSubmit(HUNDRED); // left in Submitted
        vm.prank(poster);
        uint256 d3 = escrow.postTask(HUNDRED, _deadline(), keccak256("spec"), address(0));
        vm.warp(block.timestamp + 2 days);
        vm.prank(relayer);
        escrow.refundTask(d3);

        assertEq(d2, 3);
        assertEq(_status(d2), uint8(SICEscrowV04.Status.Submitted));
        assertEq(escrow.totalEscrowed(), HUNDRED);
        assertEq(escrow.claimable(worker), 124_375_000);
        assertEq(escrow.claimable(poster), 175_000_000);
        assertEq(escrow.claimable(treasury), 625_000);
        assertEq(escrow.claimableTotal(), 300_000_000);
        assertEq(escrow.totalEscrowed() + escrow.claimableTotal(), usdc.balanceOf(address(escrow)));
        assertEq(escrow.totalEscrowed() + escrow.claimableTotal(), 4 * HUNDRED);
    }

    function testFuzz_liabilityEqualsHoldings_forAnyShareAndFee(uint96 amountRaw, uint256 share, uint256 feeRaw)
        public
    {
        uint256 amount = bound(amountRaw, 1, HUNDRED);
        uint16 bps = uint16(bound(feeRaw, 0, 99));
        uint16 workerShare = uint16(bound(share, 0, 10_000));
        vm.prank(owner);
        escrow.setFeeBps(bps);

        uint256 id = _hireAndSubmit(amount);
        vm.prank(poster);
        escrow.disputeTask(id, keccak256("d"));
        vm.prank(arb);
        escrow.resolveDispute(id, workerShare);

        assertEq(escrow.totalEscrowed() + escrow.claimableTotal(), amount);
        assertEq(usdc.balanceOf(address(escrow)), amount, "no rounding dust ever leaks out of the liability sum");
        assertEq(escrow.totalEscrowed(), 0);
        assertEq(escrow.claimable(worker) + escrow.claimable(poster) + escrow.claimable(treasury), amount);
    }
}
