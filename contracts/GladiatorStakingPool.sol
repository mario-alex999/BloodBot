// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ArenaCore} from "./ArenaCore.sol";

interface IGladiatorOwnership {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @notice Native OKB pari-mutuel pool. Principal returns to winners; 85% of losing stakes go to winners, 10% to the winner owner, and 5% to the protocol.
contract GladiatorStakingPool is Ownable, ReentrancyGuard, Pausable {
    uint256 public constant BPS = 10_000;
    uint256 public constant STAKER_SHARE = 8_500;
    uint256 public constant OWNER_SHARE = 1_000;
    uint256 public constant FEE_SHARE = 500;
    uint256 public constant DEFAULT_MIN_STAKE = 0.001 ether;
    uint256 public constant DEFAULT_MAX_STAKE = 100 ether;

    ArenaCore public immutable arena;
    address payable public protocolTreasury;
    uint256 public minStake;
    uint256 public maxStake;
    uint256 public totalLiability;

    struct Pool {
        uint256 tokenA;
        uint256 tokenB;
        uint256 totalA;
        uint256 totalB;
        uint256 remainingLiability;
        bool registered;
        bool settled;
        bool cancelled;
        uint256 winner;
    }

    struct Stake {
        uint256 amount;
        bool claimed;
    }

    mapping(uint256 => Pool) public pools;
    mapping(uint256 => mapping(address => mapping(uint256 => Stake))) public stakes;

    event Staked(uint256 indexed matchId, address indexed account, uint256 indexed tokenId, uint256 amount);
    event PoolSettled(uint256 indexed matchId, uint256 winner, uint256 payout);
    event PoolCancelled(uint256 indexed matchId);
    event Claimed(uint256 indexed matchId, address indexed account, uint256 amount);
    event ProtocolTreasuryUpdated(address indexed treasury);
    event StakeLimitsUpdated(uint256 minimum, uint256 maximum);
    event EmergencyWithdrawal(address indexed to, uint256 amount);

    constructor(address arena_, address payable treasury_) Ownable(msg.sender) {
        require(arena_ != address(0) && treasury_ != address(0), "Pool: zero address");
        arena = ArenaCore(arena_);
        protocolTreasury = treasury_;
        minStake = DEFAULT_MIN_STAKE;
        maxStake = DEFAULT_MAX_STAKE;
    }

    receive() external payable {
        revert("Pool: use stake");
    }

    function registerPool(uint256 matchId, uint256 tokenA, uint256 tokenB) external onlyOwner {
        require(matchId != 0 && tokenA != 0 && tokenB != 0 && tokenA != tokenB, "Pool: invalid pool");
        require(!pools[matchId].registered, "Pool: exists");
        (uint256 arenaA, uint256 arenaB) = arena.matchTokens(matchId);
        require(
            (tokenA == arenaA && tokenB == arenaB) || (tokenA == arenaB && tokenB == arenaA), "Pool: match mismatch"
        );
        pools[matchId] = Pool({
            tokenA: tokenA,
            tokenB: tokenB,
            totalA: 0,
            totalB: 0,
            remainingLiability: 0,
            registered: true,
            settled: false,
            cancelled: false,
            winner: 0
        });
    }

    function stake(uint256 matchId, uint256 tokenId) external payable nonReentrant whenNotPaused {
        Pool storage pool = pools[matchId];
        require(pool.registered && !pool.settled && !pool.cancelled, "Pool: invalid pool");
        require(msg.value >= minStake && (tokenId == pool.tokenA || tokenId == pool.tokenB), "Pool: invalid stake");
        Stake storage position = stakes[matchId][msg.sender][tokenId];
        require(position.amount + msg.value <= maxStake, "Pool: max stake exceeded");
        position.amount += msg.value;
        if (tokenId == pool.tokenA) pool.totalA += msg.value;
        else pool.totalB += msg.value;
        totalLiability += msg.value;
        emit Staked(matchId, msg.sender, tokenId, msg.value);
    }

    function settle(uint256 matchId, uint256 winnerTokenId) external onlyOwner nonReentrant whenNotPaused {
        Pool storage pool = pools[matchId];
        require(pool.registered && !pool.settled && !pool.cancelled, "Pool: invalid settlement");
        require(winnerTokenId == pool.tokenA || winnerTokenId == pool.tokenB, "Pool: invalid winner");
        require(arena.matchStatus(matchId) == ArenaCore.Status.Resolved, "Pool: match not resolved");
        require(arena.matchWinner(matchId) == winnerTokenId, "Pool: winner mismatch");
        pool.settled = true;
        pool.winner = winnerTokenId;
        uint256 total = pool.totalA + pool.totalB;
        uint256 winningTotal = winnerTokenId == pool.tokenA ? pool.totalA : pool.totalB;
        uint256 losingTotal = winnerTokenId == pool.tokenA ? pool.totalB : pool.totalA;
        require(winningTotal > 0, "Pool: no winning stakes");
        uint256 fee = losingTotal * FEE_SHARE / BPS;
        uint256 ownerReward = losingTotal * OWNER_SHARE / BPS;
        pool.remainingLiability = winningTotal + (losingTotal * STAKER_SHARE / BPS);
        totalLiability = totalLiability - total + pool.remainingLiability;
        address payable winnerOwner = payable(IGladiatorOwnership(address(arena.nft())).ownerOf(winnerTokenId));
        (bool feeSent,) = protocolTreasury.call{value: fee}("");
        require(feeSent, "Pool: fee transfer failed");
        (bool ownerSent,) = winnerOwner.call{value: ownerReward}("");
        require(ownerSent, "Pool: owner transfer failed");
        emit PoolSettled(matchId, winnerTokenId, pool.remainingLiability);
    }

    function cancelPool(uint256 matchId) external onlyOwner {
        Pool storage pool = pools[matchId];
        require(pool.registered && !pool.settled && !pool.cancelled, "Pool: not cancellable");
        require(arena.matchStatus(matchId) == ArenaCore.Status.Cancelled, "Pool: match not cancelled");
        pool.cancelled = true;
        pool.remainingLiability = pool.totalA + pool.totalB;
        emit PoolCancelled(matchId);
    }

    function claim(uint256 matchId) external nonReentrant {
        Pool storage pool = pools[matchId];
        require(pool.settled || pool.cancelled, "Pool: not finalized");
        uint256 tokenId = pool.cancelled ? pool.tokenA : pool.winner;
        Stake storage position = stakes[matchId][msg.sender][tokenId];
        Stake storage secondPosition = stakes[matchId][msg.sender][pool.tokenB];
        require(
            pool.cancelled
                ? ((!position.claimed && position.amount > 0) || (!secondPosition.claimed && secondPosition.amount > 0))
                : (!position.claimed && position.amount > 0),
            "Pool: nothing to claim"
        );
        uint256 winningTotal = pool.winner == pool.tokenA ? pool.totalA : pool.totalB;
        uint256 losingTotal = pool.winner == pool.tokenA ? pool.totalB : pool.totalA;
        uint256 payout =
            pool.cancelled ? 0 : position.amount + (losingTotal * position.amount * STAKER_SHARE) / winningTotal / BPS;
        if (!position.claimed && position.amount > 0) {
            position.claimed = true;
            if (pool.cancelled) payout += position.amount;
        }
        if (pool.cancelled && !secondPosition.claimed && secondPosition.amount > 0) {
            secondPosition.claimed = true;
            payout += secondPosition.amount;
        }
        pool.remainingLiability -= payout;
        totalLiability -= payout;
        (bool sent,) = payable(msg.sender).call{value: payout}("");
        require(sent, "Pool: payout failed");
        emit Claimed(matchId, msg.sender, payout);
    }

    function setProtocolTreasury(address payable treasury) external onlyOwner {
        require(treasury != address(0), "Pool: zero treasury");
        protocolTreasury = treasury;
        emit ProtocolTreasuryUpdated(treasury);
    }

    function setStakeLimits(uint256 minimum, uint256 maximum) external onlyOwner {
        require(minimum > 0 && maximum >= minimum, "Pool: invalid limits");
        minStake = minimum;
        maxStake = maximum;
        emit StakeLimitsUpdated(minimum, maximum);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function emergencyWithdraw(address payable to, uint256 amount) external onlyOwner whenPaused nonReentrant {
        require(to != address(0) && amount <= address(this).balance - totalLiability, "Pool: reserved funds");
        (bool sent,) = to.call{value: amount}("");
        require(sent, "Pool: withdrawal failed");
        emit EmergencyWithdrawal(to, amount);
    }
}
