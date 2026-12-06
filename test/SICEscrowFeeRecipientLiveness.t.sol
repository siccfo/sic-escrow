// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SICEscrow} from "../src/SICEscrow.sol";

/// @notice Token that rejects transfers to one address, like a Circle USDC blacklist.
contract BlocklistToken is ERC20 {
    address public blocked;

    constructor() ERC20("Blocklist USDC", "bUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address account) external {
        blocked = account;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (to == blocked) revert("blocked recipient");
        super._update(from, to, value);
    }
}

/// @notice A reverting/blacklisted fee recipient must not be able to block settlement.
contract SICEscrowFeeRecipientLivenessTest is Test {
    event FeeDeferred(address indexed recipient, uint256 amount);
    event FeeWithdrawn(address indexed recipient, uint256 amount);

    uint64 internal constant REVIEW_WINDOW = 60;
    uint256 internal constant AMOUNT = 1_000_000;
    uint16 internal constant FEE_BPS = 50;

    BlocklistToken internal token;
    SICEscrow internal escrow;

    address internal poster;
    address internal worker;
    address internal treasury;
    address internal arbiter;

    function setUp() public {
        token = new BlocklistToken();
        poster = makeAddr("poster");
        worker = makeAddr("worker");
        treasury = makeAddr("treasury");
        arbiter = makeAddr("arbiter");

        token.setBlocked(treasury);
        escrow = new SICEscrow(address(token), treasury, arbiter, FEE_BPS, REVIEW_WINDOW, false);

        token.mint(poster, 10_000_000);
        vm.prank(poster);
        token.approve(address(escrow), type(uint256).max);
    }

    function test_finalize_succeedsWhenFeeRecipientIsBlocked() public {
        uint256 id = _throughSubmit();
        vm.warp(block.timestamp + REVIEW_WINDOW);

        uint256 fee = (AMOUNT * FEE_BPS) / 10_000;
        uint256 workerNet = AMOUNT - fee;

        vm.expectEmit(true, false, false, true, address(escrow));
        emit FeeDeferred(treasury, fee);
        escrow.finalizeTask(id);

        assertEq(token.balanceOf(worker), workerNet, "worker paid");
        assertEq(token.balanceOf(treasury), 0, "blocked recipient not paid by push");
        assertEq(escrow.pendingFees(treasury), fee, "fee credited");
        assertEq(token.balanceOf(address(escrow)), fee, "fee remains backed");
        assertEq(escrow.totalEscrowed(), 0, "liability cleared");

        token.setBlocked(address(0));
        vm.expectEmit(true, false, false, true, address(escrow));
        emit FeeWithdrawn(treasury, fee);
        vm.prank(treasury);
        escrow.withdrawFees();

        assertEq(token.balanceOf(treasury), fee, "fee withdrawn");
        assertEq(escrow.pendingFees(treasury), 0, "credit cleared");
        assertEq(token.balanceOf(address(escrow)), 0, "escrow empty");
    }

    function test_accept_succeedsWhenFeeRecipientIsBlocked() public {
        uint256 id = _throughSubmit();
        uint256 fee = (AMOUNT * FEE_BPS) / 10_000;

        vm.prank(poster);
        escrow.acceptTask(id);

        assertEq(token.balanceOf(worker), AMOUNT - fee, "worker paid");
        assertEq(escrow.pendingFees(treasury), fee, "fee credited");
        assertEq(token.balanceOf(address(escrow)), fee, "fee remains backed");
    }

    function test_resolveSplit_succeedsWhenFeeRecipientIsBlocked() public {
        uint256 id = _throughSubmit();
        uint256 workerGross = AMOUNT / 2;
        uint256 fee = (workerGross * FEE_BPS) / 10_000;

        vm.prank(poster);
        escrow.disputeTask(id, keccak256("split"));
        vm.prank(arbiter);
        escrow.resolveDispute(id, 5_000);

        assertEq(token.balanceOf(worker), workerGross - fee, "worker paid");
        assertEq(token.balanceOf(poster), 10_000_000 - AMOUNT + (AMOUNT - workerGross), "poster refunded");
        assertEq(escrow.pendingFees(treasury), fee, "fee credited");
        assertEq(token.balanceOf(address(escrow)), fee, "fee remains backed");
        assertEq(escrow.totalEscrowed(), 0, "liability cleared");
    }

    function test_withdrawFees_revertsWhenNothingIsPending() public {
        vm.prank(treasury);
        vm.expectRevert(abi.encodeWithSignature("NoPendingFees()"));
        escrow.withdrawFees();
    }

    function _throughSubmit() internal returns (uint256 id) {
        vm.prank(poster);
        id = escrow.postTask(AMOUNT, uint64(block.timestamp + 7 days), keccak256("spec"));
        vm.prank(worker);
        escrow.claimTask(id);
        vm.prank(worker);
        escrow.submitResult(id, keccak256("result"));
    }
}
