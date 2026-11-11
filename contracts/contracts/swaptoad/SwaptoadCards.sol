// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";

/**
 * @title SwaptoadCards
 * @notice the collectible. Token ids are sequential from 1, all minted up front into the gacha pool.
 * @dev PLACEHOLDER METADATA. `tokenURI` returns an inline JSON with a generic name until `baseURI` is set.
 * The real art and traits come later, the web app renders its own placeholder per token id meanwhile
 */
contract SwaptoadCards is ERC721, Ownable {
    using Strings for uint256;

    uint256 public totalSupply;
    string public baseURI;

    constructor(address _owner) ERC721("Swaptoad Cards", "TOAD") Ownable(_owner) {}

    /// @notice mints `_count` new tokens to `_to`, continuing the id sequence
    function mintBatch(address _to, uint256 _count) external onlyOwner {
        uint256 next = totalSupply;
        for (uint256 i = 1; i <= _count; i++) {
            _mint(_to, next + i);
        }
        totalSupply = next + _count;
    }

    function setBaseURI(string calldata _baseURI) external onlyOwner {
        baseURI = _baseURI;
    }

    function tokenURI(uint256 _tokenId) public view override returns (string memory) {
        _requireOwned(_tokenId);
        if (bytes(baseURI).length != 0) return string.concat(baseURI, _tokenId.toString(), ".json");
        string memory json = string.concat(
            '{"name":"Swaptoad #',
            _tokenId.toString(),
            '","description":"Placeholder metadata, real cards coming soon.","attributes":[]}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }
}
