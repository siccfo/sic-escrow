// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test token that mimics Circle USDC's blocklist: listed addresses cannot send or receive.
/// @dev MockUSDC in src/ has no blocklist, so the v0.4 blocklisted-worker paths cannot be exercised
///      with it. This token exists only so test/SICEscrowV04.t.sol can reproduce them locally.
contract MockUSDCBlacklist is ERC20 {
    mapping(address account => bool) public blocked;

    event Blocked(address indexed account);
    event Unblocked(address indexed account);

    constructor() ERC20("Mock USDC (blocklist)", "bUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address account, bool value) external {
        blocked[account] = value;
        if (value) emit Blocked(account);
        else emit Unblocked(account);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && blocked[from]) revert("USDC: sender blocked");
        if (to != address(0) && blocked[to]) revert("USDC: recipient blocked");
        super._update(from, to, value);
    }
}
