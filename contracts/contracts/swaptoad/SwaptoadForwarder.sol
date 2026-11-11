// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC2771Forwarder} from "@openzeppelin/contracts/metatx/ERC2771Forwarder.sol";

/// @notice members sign ForwardRequests, the relayer submits them and pays the gas
contract SwaptoadForwarder is ERC2771Forwarder {
    constructor() ERC2771Forwarder("SwaptoadForwarder") {}
}
