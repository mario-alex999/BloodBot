// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {GladiatorNFT} from "./GladiatorNFT.sol";

/// @notice Match lifecycle and signed AI turn settlement.
contract ArenaCore is Ownable, ReentrancyGuard, Pausable {
    using ECDSA for bytes32;
    using MessageHashUtils for bytes32;

    enum Status {
        Registration,
        Active,
        Resolved,
        Cancelled
    }

    struct Match {
        uint256 gladiatorA;
        uint256 gladiatorB;
        uint64 createdAt;
        uint64 startedAt;
        uint32 turn;
        uint256 hpA;
        uint256 hpB;
        uint256 winnerTokenId;
        Status status;
    }

    GladiatorNFT public immutable nft;
    address public oracleSigner;
    uint64 public constant MATCH_EXPIRY = 7 days;
    uint256 public nextMatchId;
    mapping(uint256 => Match) public matches;
    mapping(bytes32 => bool) public consumedProofs;
    mapping(address => bool) public authorizedPools;

    event MatchCreated(uint256 indexed matchId, uint256 indexed gladiatorA, uint256 indexed gladiatorB);
    event MatchStarted(uint256 indexed matchId, uint256 startedAt);
    event TurnExecuted(uint256 indexed matchId, uint32 indexed turn, uint256 hpA, uint256 hpB, bytes32 proof);
    event MatchResolved(uint256 indexed matchId, uint256 winnerTokenId);
    event MatchCancelled(uint256 indexed matchId);
    event OracleSignerUpdated(address indexed signer);
    event AuthorizedPoolUpdated(address indexed pool, bool enabled);

    modifier onlyPoolOrOwner() {
        require(msg.sender == owner() || authorizedPools[msg.sender], "Arena: unauthorized");
        _;
    }

    constructor(address nft_, address signer_) Ownable(msg.sender) {
        require(nft_ != address(0) && signer_ != address(0), "Arena: zero address");
        nft = GladiatorNFT(nft_);
        oracleSigner = signer_;
    }

    function setOracleSigner(address signer) external onlyOwner {
        require(signer != address(0), "Arena: zero signer");
        oracleSigner = signer;
        emit OracleSignerUpdated(signer);
    }

    function setAuthorizedPool(address pool, bool enabled) external onlyOwner {
        require(pool != address(0), "Arena: zero pool");
        authorizedPools[pool] = enabled;
        emit AuthorizedPoolUpdated(pool, enabled);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function createMatch(uint256 tokenA, uint256 tokenB)
        external
        onlyPoolOrOwner
        whenNotPaused
        returns (uint256 matchId)
    {
        require(tokenA != tokenB, "Arena: same gladiator");
        require(nft.ownerOf(tokenA) != address(0) && nft.ownerOf(tokenB) != address(0), "Arena: invalid gladiators");
        matchId = ++nextMatchId;
        matches[matchId] = Match({
            gladiatorA: tokenA,
            gladiatorB: tokenB,
            createdAt: uint64(block.timestamp),
            startedAt: 0,
            turn: 0,
            hpA: 1000,
            hpB: 1000,
            winnerTokenId: 0,
            status: Status.Registration
        });
        emit MatchCreated(matchId, tokenA, tokenB);
    }

    function startMatch(uint256 matchId) external onlyPoolOrOwner whenNotPaused {
        Match storage match_ = matches[matchId];
        require(match_.status == Status.Registration, "Arena: not registration");
        match_.status = Status.Active;
        match_.startedAt = uint64(block.timestamp);
        emit MatchStarted(matchId, block.timestamp);
    }

    function executeTurn(uint256 matchId, uint256 hpA, uint256 hpB, bytes32 proof, bytes calldata signature)
        external
        nonReentrant
        whenNotPaused
    {
        Match storage match_ = matches[matchId];
        require(match_.status == Status.Active, "Arena: not active");
        require(block.timestamp <= match_.startedAt + MATCH_EXPIRY, "Arena: expired");
        require(hpA <= 1000 && hpB <= 1000 && !consumedProofs[proof], "Arena: invalid turn");
        bytes32 digest = keccak256(abi.encode(address(this), block.chainid, matchId, match_.turn + 1, hpA, hpB, proof))
            .toEthSignedMessageHash();
        require(digest.recover(signature) == oracleSigner, "Arena: bad oracle proof");
        consumedProofs[proof] = true;
        match_.turn++;
        match_.hpA = hpA;
        match_.hpB = hpB;
        emit TurnExecuted(matchId, match_.turn, hpA, hpB, proof);
    }

    function resolveMatch(uint256 matchId, uint256 winnerTokenId) external onlyPoolOrOwner whenNotPaused {
        Match storage match_ = matches[matchId];
        require(
            match_.status == Status.Active
                && (winnerTokenId == match_.gladiatorA || winnerTokenId == match_.gladiatorB),
            "Arena: invalid resolution"
        );
        match_.status = Status.Resolved;
        match_.winnerTokenId = winnerTokenId;
        nft.recordMatchResult(match_.gladiatorA, winnerTokenId == match_.gladiatorA);
        nft.recordMatchResult(match_.gladiatorB, winnerTokenId == match_.gladiatorB);
        emit MatchResolved(matchId, winnerTokenId);
    }

    function cancelExpiredMatch(uint256 matchId) external onlyPoolOrOwner {
        Match storage match_ = matches[matchId];
        require(match_.status == Status.Registration || match_.status == Status.Active, "Arena: not cancellable");
        uint256 expiryAt = match_.status == Status.Active ? match_.startedAt : match_.createdAt;
        require(block.timestamp > expiryAt + MATCH_EXPIRY, "Arena: not expired");
        match_.status = Status.Cancelled;
        emit MatchCancelled(matchId);
    }

    function matchTokens(uint256 matchId) external view returns (uint256 tokenA, uint256 tokenB) {
        Match memory match_ = matches[matchId];
        return (match_.gladiatorA, match_.gladiatorB);
    }

    function matchStatus(uint256 matchId) external view returns (Status) {
        return matches[matchId].status;
    }

    function matchWinner(uint256 matchId) external view returns (uint256) {
        require(matches[matchId].status == Status.Resolved, "Arena: not resolved");
        return matches[matchId].winnerTokenId;
    }
}
