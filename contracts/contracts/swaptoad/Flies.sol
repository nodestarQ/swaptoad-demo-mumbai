// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title Flies
 * @notice the event's currency. Members get them from the gacha and spend them on packs and cards, all as private
 * Warptoad notes. Plain ERC20 outside the pool, so after the event a withdrawal lands as a normal token.
 *
 * Minters (the gacha and FliesVault) mint and burn without an allowance: the gacha mints what it shields, the
 * vault burns what goes into the pool and mints what comes out. Outside the pool the supply only exists after
 * withdrawals.
 */
contract Flies is ERC20, Ownable {
    mapping(address => bool) public isMinter;

    event MinterSet(address indexed minter, bool enabled);

    error NotMinter(address caller);

    constructor(address _owner) ERC20("Flies", "FLY") Ownable(_owner) {}

    modifier onlyMinter() {
        if (!isMinter[msg.sender]) revert NotMinter(msg.sender);
        _;
    }

    function setMinter(address _minter, bool _enabled) external onlyOwner {
        isMinter[_minter] = _enabled;
        emit MinterSet(_minter, _enabled);
    }

    function mint(address _to, uint256 _amount) external onlyMinter {
        _mint(_to, _amount);
    }

    function burn(address _from, uint256 _amount) external onlyMinter {
        _burn(_from, _amount);
    }
}
