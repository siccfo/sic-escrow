// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Testnet/local 6-decimal USDC mock with Circle-style address blocklist for v0.4 recovery tests.
contract BlocklistableMockUSDC is ERC20 {
    address public owner;
    mapping(address => bool) public blocklisted;

    error NotOwner();
    error AddressBlocklisted(address account);

    event BlocklistUpdated(address indexed account, bool status);

    constructor() ERC20("Mock USDC (Testnet)", "mUSDC") {
        owner = msg.sender;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocklisted(address account, bool status) external {
        if (msg.sender != owner) revert NotOwner();
        blocklisted[account] = status;
        emit BlocklistUpdated(account, status);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && blocklisted[from]) revert AddressBlocklisted(from);
        if (to != address(0) && blocklisted[to]) revert AddressBlocklisted(to);
        super._update(from, to, value);
    }
}
