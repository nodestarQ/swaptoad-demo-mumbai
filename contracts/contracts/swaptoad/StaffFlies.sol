// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Context} from "@openzeppelin/contracts/utils/Context.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";
import {IWarptoadShield} from "./SwaptoadGacha.sol";
import {Flies} from "./Flies.sol";

interface IStaffGate {
    function isAdmin(address) external view returns (bool);
    function withdrawOpen() external view returns (bool);
}

/**
 * @title StaffFlies
 * @notice lets the event staff hand out fresh Flies as gift links. A staff member signs a ForwardRequest, the
 * relayer pays the gas, and this mints the Flies and shields them straight into a note that belongs to the gift's
 * one-time keys, the same way the gacha shields the welcome Flies. Whoever opens the link claims the note.
 *
 * Staff are the gacha's admins. A Flies minter, set by the Flies owner after deployment, so the gacha and the
 * vault stay as they are. What a stolen staff key could do is capped: MAX_GIFT per gift, and a budget only the
 * owner sets. Stops at the cutoff, like joining does.
 *
 * Public: who gave how much (Gifted). Private: who got it, the note is a gift link's.
 */
contract StaffFlies is ERC2771Context, Ownable {
    /// @notice the most one gift can hold, 100 Flies
    uint256 public constant MAX_GIFT = 100 ether;

    IStaffGate public immutable gacha;
    IWarptoadShield public immutable warptoad;
    Flies public immutable flies;
    address public immutable fliesVault;

    /// @notice what's left to give, wei. The owner tops it up
    uint256 public budget;

    event Gifted(address indexed staff, uint256 amount);
    event BudgetSet(uint256 budget);

    error NotStaff(address caller);
    error BadAmount(uint256 amount);
    error OverBudget(uint256 amount, uint256 budget);
    error EventOver();

    constructor(
        address _owner,
        address _forwarder,
        address _gacha,
        address _warptoad,
        address _flies,
        address _fliesVault,
        uint256 _budget
    ) ERC2771Context(_forwarder) Ownable(_owner) {
        gacha = IStaffGate(_gacha);
        warptoad = IWarptoadShield(_warptoad);
        flies = Flies(_flies);
        fliesVault = _fliesVault;
        budget = _budget;
        emit BudgetSet(_budget);
    }

    function setBudget(uint256 _budget) external onlyOwner {
        budget = _budget;
        emit BudgetSet(_budget);
    }

    /**
     * @notice mints `_amount` Flies into a private note
     * @param _preCommitmentHash the gift note's, see `sendGift` in the sdk
     * @param _message encrypted note blob, same shape as every other Warptoad message
     */
    function gift(uint256 _amount, uint256 _preCommitmentHash, bytes calldata _message) external {
        address staff = _msgSender();
        if (!gacha.isAdmin(staff)) revert NotStaff(staff);
        if (gacha.withdrawOpen()) revert EventOver();
        if (_amount == 0 || _amount > MAX_GIFT) revert BadAmount(_amount);
        if (_amount > budget) revert OverBudget(_amount, budget);
        budget -= _amount;
        emit Gifted(staff, _amount);
        // minted here, the vault burns them again as Warptoad shields them into the note
        flies.mint(address(this), _amount);
        warptoad.shield(fliesVault, _preCommitmentHash, _amount, abi.encode(address(flies)), _message);
    }

    // ERC2771Context and Ownable both bring Context
    function _msgSender() internal view override(Context, ERC2771Context) returns (address) {
        return ERC2771Context._msgSender();
    }

    function _msgData() internal view override(Context, ERC2771Context) returns (bytes calldata) {
        return ERC2771Context._msgData();
    }

    function _contextSuffixLength() internal view override(Context, ERC2771Context) returns (uint256) {
        return ERC2771Context._contextSuffixLength();
    }
}
