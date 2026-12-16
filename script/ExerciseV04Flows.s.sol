// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

/// @notice W1-3 stage runner. Env: ESCROW_V04, USDC_ADDR, DEPLOYER_KEY, STAGE.
/// @dev TESTNET ONLY (chain 84532). Each STAGE is a separate run so every flow is its own on-chain tx.
contract ExerciseV04Flows is Script {
    SICEscrowV04 escrow;
    MockUSDC usdc;
    address deployer;

    function run() external {
        escrow = SICEscrowV04(payable(vm.envAddress("ESCROW_V04")));
        usdc = MockUSDC(vm.envAddress("USDC_ADDR"));
        deployer = vm.addr(vm.envUint("DEPLOYER_KEY"));
        string memory stage = vm.envString("STAGE");

        console2.log("STAGE", stage);
        console2.log("ESCROW", address(escrow));
        console2.log("USDC", address(usdc));
        console2.log("DEPLOYER", deployer);

        vm.startBroadcast(vm.envUint("DEPLOYER_KEY"));

        if (keccak256(bytes(stage)) == keccak256("mint")) {
            usdc.mint(deployer, 1_000e6);
            console2.log("minted 1000 mock USDC to deployer");
        } else if (keccak256(bytes(stage)) == keccak256("post_direct")) {
            // Task 1: direct task posted by poster(deployer), worker = WORKER_ADDR (separate key)
            usdc.approve(address(escrow), 10e6);
            bytes32 spec = keccak256("W1-3 task 1: direct hire flows");
            uint256 id = escrow.postTask(10e6, uint64(block.timestamp + 1 days), spec, address(0));
            escrow.assignWorker(id, vm.envAddress("WORKER_ADDR"));
            console2.log("TASK_ID_DIRECT", id);
        } else if (keccak256(bytes(stage)) == keccak256("submit_direct")) {
            escrow.submitResult(1, keccak256("result: direct flows complete"));
            console2.log("submitted task 1");
        } else if (keccak256(bytes(stage)) == keccak256("accept_task1")) {
            escrow.acceptTask(1);
            console2.log("accepted task 1 (pull-based fee credited)");
        } else if (keccak256(bytes(stage)) == keccak256("claim_task1")) {
            uint256 bal = escrow.claimable(deployer);
            console2.log("claimable worker", bal);
            escrow.claim(deployer, bal);
            console2.log("claimed worker payout task 1");
        } else if (keccak256(bytes(stage)) == keccak256("post_bounty")) {
            // Task 2: bounty mode with proposal-first
            usdc.approve(address(escrow), 15e6);
            bytes32 spec = keccak256("W1-3 task 2: bounty proposal flows");
            uint256 id = escrow.postBounty(15e6, uint64(block.timestamp + 1 days), spec, address(0));
            console2.log("TASK_ID_BOUNTY", id);
        } else if (keccak256(bytes(stage)) == keccak256("propose_bounty")) {
            escrow.submitProposal(2, keccak256("proposal by deployer-as-worker"));
            console2.log("proposal submitted on task 2");
        } else if (keccak256(bytes(stage)) == keccak256("select_bounty")) {
            bytes32 ph = keccak256("proposal by deployer-as-worker");
            escrow.selectSubmission(2, vm.envAddress("WORKER_ADDR"), ph);
            console2.log("selected proposal task 2");
        } else if (keccak256(bytes(stage)) == keccak256("accept_task2")) {
            escrow.acceptTask(2);
            console2.log("accepted task 2");
        } else if (keccak256(bytes(stage)) == keccak256("claimFor_task2")) {
            // claim with signature would need EIP-712 sign via vm.sign - do claim() instead then claimFor demo on task3
            uint256 bal = escrow.claimable(deployer);
            console2.log("claimable worker", bal);
            escrow.claim(deployer, bal);
            console2.log("claimed task 2 payout");
        } else if (keccak256(bytes(stage)) == keccak256("post_dispute_task")) {
            // Task 3: direct task to dispute/resolve + refund + claimFor path (worker = WORKER_ADDR)
            usdc.approve(address(escrow), 20e6);
            bytes32 spec = keccak256("W1-3 task 3: dispute/resolve/claimFor flows");
            uint256 id = escrow.postTask(20e6, uint64(block.timestamp + 2 days), spec, address(0));
            escrow.assignWorker(id, vm.envAddress("WORKER_ADDR"));
            console2.log("TASK_ID_DISPUTE", id);
        } else if (keccak256(bytes(stage)) == keccak256("submit_task3")) {
            escrow.submitResult(3, keccak256("result: task 3 delivered for dispute test"));
            console2.log("submitted task 3");
        } else if (keccak256(bytes(stage)) == keccak256("dispute_task3")) {
            escrow.disputeTask(3, keccak256("poster disputes to test resolve"));
            console2.log("disputed task 3");
        } else if (keccak256(bytes(stage)) == keccak256("resolve_task3")) {
            escrow.resolveDispute(3, 5000); // 50/50 split
            console2.log("resolved task 3 at 50/50");
        } else if (keccak256(bytes(stage)) == keccak256("claim_task3_worker")) {
            uint256 bal = escrow.claimable(vm.envAddress("WORKER_ADDR"));
            console2.log("claimable worker t3", bal);
            escrow.claim(deployer, bal); // worker key claims to worker addr? creditor is worker; msg.sender=worker
            console2.log("claimed task 3 worker share");
        } else if (keccak256(bytes(stage)) == keccak256("claim_task3_poster")) {
            uint256 bal = escrow.claimable(deployer);
            console2.log("claimable poster t3", bal);
            escrow.claim(deployer, bal);
            console2.log("claimed task 3 poster share");
        } else {
            console2.log("unknown stage");
        }

        vm.stopBroadcast();
    }
}
