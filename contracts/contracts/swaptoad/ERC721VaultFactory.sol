// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IWrapperFactory} from "../interfaces/IWrapperFactory.sol";
import {IWarptoad} from "../interfaces/IWarptoad.sol";
import {keccak31Byte} from "../Warptoad.sol";

/// @notice whoever decides when notes may leave the pool. For the demo that is the gacha's cutoff
interface IWithdrawGate {
    function withdrawOpen() external view returns (bool);
}

/**
 * @title ERC721VaultFactory
 * @notice the "wrapper" that lets Warptoad hold ERC721s. Same chain only: shielding locks the real token in here,
 * unshielding hands the real token out again. No wrapper tokens get minted, so a withdrawal lands as the original
 * NFT on a fresh address and that address never needs gas.
 *
 * Every token is its own asset:
 *   wrapperAssetHash = keccak31(abi.encode(collection, tokenId))
 *   wrapperId        = keccak31(abi.encode(this, wrapperAssetHash))      Warptoad.shield
 *   assetId          = Poseidon2(gigaIndex, gigaIndex, wrapperId)
 * and notes always carry amount 1.
 *
 * @dev cross chain later needs a minted wrapper ERC721 on the other side, like WrapperFactory does for ERC20
 */
contract ERC721VaultFactory is IWrapperFactory {
    struct Asset {
        address collection;
        uint256 tokenId;
    }

    address public immutable warptoad;
    IWithdrawGate public immutable gate;
    uint256 private immutable gigaIndex;

    /// @notice inverse of `hashAssetArgs`, filled on first shield. Lets a wallet go from an assetId to the token
    mapping(uint256 wrapperAssetHash => Asset) public assets;

    error OnlyWarptoad(address caller);
    error AmountMustBeOne(uint256 amount);
    error WithdrawClosed();
    error NotSupported();

    constructor(address _warptoad, address _gate) {
        warptoad = _warptoad;
        gate = IWithdrawGate(_gate);
        gigaIndex = IWarptoad(_warptoad).gigaIndex();
    }

    modifier onlyWarptoad() {
        if (msg.sender != warptoad) revert OnlyWarptoad(msg.sender);
        _;
    }

    function hashAssetArgs(address _collection, uint256 _tokenId) public pure returns (uint256) {
        return keccak31Byte(abi.encode(_collection, _tokenId));
    }

    /// @notice same chain only, so the range is just this chain
    function gigaIndexRange() public view returns (uint256, uint256) {
        return (gigaIndex, gigaIndex);
    }

    /// @notice the collection behind a `wrapperAssetHash`, address(0) if it was never shielded here
    function wrapperOf(uint256 _wrapperAssetHash) external view returns (address) {
        return assets[_wrapperAssetHash].collection;
    }

    /// @notice `_from` must have approved this factory for the token
    function shield(
        address _from,
        uint256 _amount,
        bytes memory _args
    ) external onlyWarptoad returns (uint256, uint256, uint256) {
        if (_amount != 1) revert AmountMustBeOne(_amount);
        (address _collection, uint256 _tokenId) = abi.decode(_args, (address, uint256));
        IERC721(_collection).transferFrom(_from, address(this), _tokenId);

        uint256 _hash = hashAssetArgs(_collection, _tokenId);
        if (assets[_hash].collection == address(0)) {
            assets[_hash] = Asset(_collection, _tokenId);
            IWarptoad(warptoad).registerAsset(gigaIndex, gigaIndex, _hash);
        }
        return (_hash, gigaIndex, gigaIndex);
    }

    /// @notice the circuit already proved the note. Here we only hold the line on the event's cutoff
    function unShield(
        address _recipient,
        uint256 _amount,
        bytes memory _args
    ) external onlyWarptoad returns (uint256, uint256, uint256) {
        if (!gate.withdrawOpen()) revert WithdrawClosed();
        if (_amount != 1) revert AmountMustBeOne(_amount);
        (address _collection, uint256 _tokenId) = abi.decode(_args, (address, uint256));
        // plain transferFrom: a fresh EOA is the expected recipient, and a contract that can't take ERC721s
        // is the withdrawer's own choice
        IERC721(_collection).transferFrom(address(this), _recipient, _tokenId);
        return (hashAssetArgs(_collection, _tokenId), gigaIndex, gigaIndex);
    }

    function wrap(address, uint256, address) external pure returns (address) {
        revert NotSupported();
    }

    function unWrap(address, uint256, address) external pure returns (address) {
        revert NotSupported();
    }
}
