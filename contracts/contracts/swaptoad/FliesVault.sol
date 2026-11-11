// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IWrapperFactory} from "../interfaces/IWrapperFactory.sol";
import {IWarptoad} from "../interfaces/IWarptoad.sol";
import {keccak31Byte} from "../Warptoad.sol";
import {IWithdrawGate} from "./ERC721VaultFactory.sol";
import {Flies} from "./Flies.sol";

/**
 * @title FliesVault
 * @notice the "wrapper" that lets Warptoad hold Flies, built like ERC721VaultFactory. Shielding burns Flies from
 * the sender, unshielding mints them to the recipient. No wrapper token: notes and withdrawals are plain Flies.
 *
 * One asset for all Flies:
 *   wrapperAssetHash = keccak31(abi.encode(flies))
 *   wrapperId        = keccak31(abi.encode(this, wrapperAssetHash))      Warptoad.shield
 *   assetId          = Poseidon2(gigaIndex, gigaIndex, wrapperId)
 *
 * Unshielding waits for the cutoff like the cards do: during the event Flies only move as private notes, packs and
 * cards are paid for with swaps inside the pool.
 */
contract FliesVault is IWrapperFactory {
    address public immutable warptoad;
    Flies public immutable flies;
    IWithdrawGate public immutable gate;
    uint256 private immutable gigaIndex;
    uint256 public immutable assetHash;

    bool private registered;

    error OnlyWarptoad(address caller);
    error WrongAsset();
    error WithdrawClosed();
    error NotSupported();

    constructor(address _warptoad, address _flies, address _gate) {
        warptoad = _warptoad;
        flies = Flies(_flies);
        gate = IWithdrawGate(_gate);
        gigaIndex = IWarptoad(_warptoad).gigaIndex();
        assetHash = keccak31Byte(abi.encode(_flies));
    }

    modifier onlyWarptoad() {
        if (msg.sender != warptoad) revert OnlyWarptoad(msg.sender);
        _;
    }

    /// @notice same chain only, so the range is just this chain
    function gigaIndexRange() public view returns (uint256, uint256) {
        return (gigaIndex, gigaIndex);
    }

    function wrapperOf(uint256 _wrapperAssetHash) external view returns (address) {
        return _wrapperAssetHash == assetHash ? address(flies) : address(0);
    }

    /// @notice `_args` is `abi.encode(flies)`, the vault knows only the one token
    function shield(
        address _from,
        uint256 _amount,
        bytes memory _args
    ) external onlyWarptoad returns (uint256, uint256, uint256) {
        _check(_args);
        flies.burn(_from, _amount);
        if (!registered) {
            registered = true;
            IWarptoad(warptoad).registerAsset(gigaIndex, gigaIndex, assetHash);
        }
        return (assetHash, gigaIndex, gigaIndex);
    }

    function unShield(
        address _recipient,
        uint256 _amount,
        bytes memory _args
    ) external onlyWarptoad returns (uint256, uint256, uint256) {
        if (!gate.withdrawOpen()) revert WithdrawClosed();
        _check(_args);
        flies.mint(_recipient, _amount);
        return (assetHash, gigaIndex, gigaIndex);
    }

    function _check(bytes memory _args) private view {
        if (abi.decode(_args, (address)) != address(flies)) revert WrongAsset();
    }

    function wrap(address, uint256, address) external pure returns (address) {
        revert NotSupported();
    }

    function unWrap(address, uint256, address) external pure returns (address) {
        revert NotSupported();
    }
}
