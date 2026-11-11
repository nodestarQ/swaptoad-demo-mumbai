// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Context} from "@openzeppelin/contracts/utils/Context.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IWithdrawGate} from "./ERC721VaultFactory.sol";
import {Flies} from "./Flies.sol";

interface IWarptoadShield {
    function shield(
        address _wrapperFactory,
        uint256 _preCommitmentHash,
        uint256 _amount,
        bytes calldata _wrapperArgs,
        bytes calldata _message
    ) external;
}

/**
 * @title SwaptoadGacha
 * @notice invite codes, tiers and Flies. A pack is a swap: at deploy every card gets shielded straight into a
 * swaptoad lock that belongs to the shop and asks PACK_PRICE Flies (`stock`). Members buy a random one with a normal
 * swaptoad fill, so nobody onchain sees who bought which card. The shop service hands out the listings at random and
 * sends PACK_REFUND Flies back after each sale. This contract only hands out Flies, as private notes.
 *
 * Invite codes are EIP-712 signatures, made offline: `Invite(bytes32 code,uint8 tier)`. An admin picks the tier, 1 or
 * 2. A member with invites left can only sign tier 2. The tier is signed, so nobody can change it on the way. Nothing
 * onchain until someone redeems one.
 *
 * Rules (idea.md):
 *   tier1: 2 invites, +2 after the survey
 *   tier2: 0 invites, +2 after the survey
 *   both:  JOIN_FLIES on joining (one pack), +INVITE_FLIES per person that joined with your codes
 * A pack costs PACK_PRICE and the shop sends PACK_REFUND back, so two signups pay for one more pack.
 *
 * Members call through an ERC2771 forwarder so the relayer pays gas, `_msgSender()` is the member's own address.
 *
 * @dev KNOWN LEAKS, accepted for v1: joins link inviter and invitee addresses, and Shielded events show how many
 * Flies an address got (the same for everyone who joins). `stock` shows which card sits in which lock, the fills
 * that empty the locks don't. The shop picks listings off-chain: members trust it to pick at random
 */
contract SwaptoadGacha is ERC2771Context, Ownable, EIP712, IWithdrawGate {
    enum Tier {
        None,
        Tier1,
        Tier2
    }

    struct Member {
        Tier tier;
        bool surveyDone;
        uint16 invitesUsed; // == people that joined with this member's codes
        uint64 joinedAt;
        address invitedBy;
        uint128 fliesOwed; // invite rewards, waiting for `claimFlies`
    }

    uint16 public constant TIER1_BASE_INVITES = 2;
    uint16 public constant SURVEY_INVITES = 2;
    /// @notice the most a survey's answers may take, free text included
    uint256 public constant MAX_SURVEY_BYTES = 1024;
    /// @notice what joining gives: one pack
    uint256 public constant JOIN_FLIES = 30 ether;
    /// @notice what the inviter gets per person that joined with their code, claimed with `claimFlies`
    uint256 public constant INVITE_FLIES = 7.5 ether;
    /// @notice what the shop's listings ask, and what it sends back after a sale. Read by the shop service
    uint256 public constant PACK_PRICE = 30 ether;
    uint256 public constant PACK_REFUND = 15 ether;
    bytes32 private constant INVITE_TYPEHASH = keccak256("Invite(bytes32 code,uint8 tier)");

    IWarptoadShield public immutable warptoad;
    IERC721 public immutable cards;
    Flies public immutable flies;
    /// @notice the ERC721 vault the cards go through
    address public factory;
    address public fliesVault;

    /// @notice codes stop working and withdrawals open at this timestamp. 0 means not set: codes work, no withdrawals
    uint64 public cutoff;

    mapping(address => bool) public isAdmin;
    mapping(address => Member) public members;
    mapping(bytes32 code => bool) public codeUsed;

    uint256 public memberCount;
    /// @notice cards shielded into the shop's listings so far
    uint256 public stocked;

    event Joined(address indexed member, address indexed invitedBy, Tier tier);
    event FliesOwed(address indexed member, uint256 amount);
    event FliesClaimed(address indexed member, uint256 amount);
    event Stocked(uint256 count);
    /// @notice `answers` is the survey, encoded by sdk/src/survey.ts. Public on purpose: the staff page reads it from here
    event SurveyCompleted(address indexed member, bytes answers);
    event CutoffSet(uint64 cutoff);
    event AdminSet(address indexed admin, bool enabled);

    error NotAdmin(address caller);
    error FactoryAlreadySet();
    error AffiliateClosed();
    error AlreadyMember(address member);
    error NotMember(address member);
    error CodeAlreadyUsed(bytes32 code);
    error InvalidTier(uint8 tier);
    error InviterUnknown(address signer);
    error NoInvitesLeft(address inviter);
    error NothingToClaim();
    error SurveyAlreadyDone();
    error InvalidSurvey();
    error LengthMismatch();

    constructor(
        address _owner,
        address _forwarder,
        address _warptoad,
        address _cards,
        address _flies,
        uint64 _cutoff
    ) ERC2771Context(_forwarder) Ownable(_owner) EIP712("SwaptoadGacha", "1") {
        warptoad = IWarptoadShield(_warptoad);
        cards = IERC721(_cards);
        flies = Flies(_flies);
        cutoff = _cutoff;
        isAdmin[_owner] = true;
        emit AdminSet(_owner, true);
    }

    modifier onlyAdmin() {
        if (!isAdmin[_msgSender()]) revert NotAdmin(_msgSender());
        _;
    }

    modifier beforeCutoff() {
        if (cutoff != 0 && block.timestamp >= cutoff) revert AffiliateClosed();
        _;
    }

    // ------ setup ------

    /// @notice once, after the factory is deployed with this contract as its gate
    function setFactory(address _factory) external onlyOwner {
        if (factory != address(0)) revert FactoryAlreadySet();
        factory = _factory;
        IERC721(cards).setApprovalForAll(_factory, true);
    }

    /// @notice once, after the Flies vault is deployed with this contract as its gate
    function setFliesVault(address _vault) external onlyOwner {
        if (fliesVault != address(0)) revert FactoryAlreadySet();
        fliesVault = _vault;
    }

    /**
     * @notice shields cards this contract owns straight into the shop's swaptoad locks. The shop service computes
     * the lock pre-commitments, see `shop` in the relayer. In batches, a shield inserts into the tree
     * @param _messages encrypted note blobs, or empty: the shop knows its own locks
     */
    function stock(
        uint256[] calldata _tokenIds,
        uint256[] calldata _preCommitmentHashes,
        bytes[] calldata _messages
    ) external onlyOwner {
        if (_tokenIds.length != _preCommitmentHashes.length || _tokenIds.length != _messages.length) {
            revert LengthMismatch();
        }
        for (uint256 i = 0; i < _tokenIds.length; i++) {
            warptoad.shield(factory, _preCommitmentHashes[i], 1, abi.encode(address(cards), _tokenIds[i]), _messages[i]);
        }
        stocked += _tokenIds.length;
        emit Stocked(_tokenIds.length);
    }

    function setAdmin(address _admin, bool _enabled) external onlyOwner {
        isAdmin[_admin] = _enabled;
        emit AdminSet(_admin, _enabled);
    }


    function setCutoff(uint64 _cutoff) external onlyAdmin {
        cutoff = _cutoff;
        emit CutoffSet(_cutoff);
    }

    // ------ members ------

    /**
     * @notice redeem an invite code and get JOIN_FLIES, enough for the first pack
     * @param _code random 32 bytes the inviter picked
     * @param _tier 1 or 2, whatever the inviter signed. Members can only sign 2
     * @param _signature the inviter's EIP-712 signature over `Invite(_code, _tier)`
     * @param _preCommitmentHash the note the Flies go into, see `preCommitmentHashOf` in the sdk
     * @param _message encrypted note blob, same shape as every other Warptoad message
     */
    function join(
        bytes32 _code,
        uint8 _tier,
        bytes calldata _signature,
        uint256 _preCommitmentHash,
        bytes calldata _message
    ) external beforeCutoff {
        address user = _msgSender();
        if (members[user].tier != Tier.None) revert AlreadyMember(user);
        if (codeUsed[_code]) revert CodeAlreadyUsed(_code);
        codeUsed[_code] = true;

        if (_tier != uint8(Tier.Tier1) && _tier != uint8(Tier.Tier2)) revert InvalidTier(_tier);
        address inviter = inviterOf(_code, _tier, _signature);
        Tier tier = Tier(_tier);
        if (!isAdmin[inviter]) {
            if (tier != Tier.Tier2) revert InvalidTier(_tier);
            Member storage inv = members[inviter];
            if (inv.tier == Tier.None) revert InviterUnknown(inviter);
            if (inv.invitesUsed >= invitesAllowed(inviter)) revert NoInvitesLeft(inviter);
            inv.invitesUsed++;
            inv.fliesOwed += uint128(INVITE_FLIES);
            emit FliesOwed(inviter, INVITE_FLIES);
        }

        Member storage m = members[user];
        m.tier = tier;
        m.joinedAt = uint64(block.timestamp);
        m.invitedBy = inviter;
        memberCount++;
        emit Joined(user, inviter, tier);

        _shieldFlies(JOIN_FLIES, _preCommitmentHash, _message);
    }

    /// @notice the invite rewards collected so far, as one private note
    function claimFlies(uint256 _preCommitmentHash, bytes calldata _message) external {
        address user = _msgSender();
        Member storage m = members[user];
        if (m.tier == Tier.None) revert NotMember(user);
        uint256 amount = m.fliesOwed;
        if (amount == 0) revert NothingToClaim();
        m.fliesOwed = 0;
        emit FliesClaimed(user, amount);
        _shieldFlies(amount, _preCommitmentHash, _message);
    }

    /**
     * @notice one time, unlocks SURVEY_INVITES more codes. The answers go onchain as they are, in the event: the
     * staff page counts and exports them, and anyone can see who answered what
     * @param _answers encoded by sdk/src/survey.ts, first byte the survey version
     */
    function completeSurvey(bytes calldata _answers) external beforeCutoff {
        address user = _msgSender();
        Member storage m = members[user];
        if (m.tier == Tier.None) revert NotMember(user);
        if (m.surveyDone) revert SurveyAlreadyDone();
        if (_answers.length < 2 || _answers.length > MAX_SURVEY_BYTES) revert InvalidSurvey();
        m.surveyDone = true;
        emit SurveyCompleted(user, _answers);
    }

    /// @dev minted to this contract, then the vault burns them again as Warptoad shields them into the note
    function _shieldFlies(uint256 _amount, uint256 _preCommitmentHash, bytes calldata _message) private {
        flies.mint(address(this), _amount);
        warptoad.shield(fliesVault, _preCommitmentHash, _amount, abi.encode(address(flies)), _message);
    }

    // ------ views ------

    function inviterOf(bytes32 _code, uint8 _tier, bytes calldata _signature) public view returns (address) {
        return ECDSA.recover(_hashTypedDataV4(keccak256(abi.encode(INVITE_TYPEHASH, _code, _tier))), _signature);
    }

    function invitesAllowed(address _member) public view returns (uint16) {
        Member storage m = members[_member];
        if (m.tier == Tier.None) return 0;
        return (m.tier == Tier.Tier1 ? TIER1_BASE_INVITES : 0) + (m.surveyDone ? SURVEY_INVITES : 0);
    }

    function withdrawOpen() external view returns (bool) {
        return cutoff != 0 && block.timestamp >= cutoff;
    }

    // ------ ERC2771 plumbing ------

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
