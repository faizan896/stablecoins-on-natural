// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.30;

// Isolated Anvil test fixture. Storage slots are initialized through Anvil RPC.
// Never deployed to any public network.
contract FixtureUSDC {
    mapping(address => uint256) public balanceOf;   // slot 0
    uint8 public decimals;                         // slot 1
    uint256 public behavior;                       // slot 2
    event Transfer(address indexed from, address indexed to, uint256 value);

    function transfer(address to, uint256 amount) external returns (bool) {
        require(behavior != 1 && balanceOf[msg.sender] >= amount, "restricted");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (behavior != 2) emit Transfer(msg.sender, to, behavior == 3 ? amount - 1 : amount);
        return true;
    }
}
