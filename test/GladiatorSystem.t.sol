// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {GladiatorNFT} from "../contracts/GladiatorNFT.sol";
import {ArenaCore} from "../contracts/ArenaCore.sol";
import {GladiatorStakingPool} from "../contracts/GladiatorStakingPool.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract GladiatorSystemTest is Test {
    using MessageHashUtils for bytes32;

    GladiatorNFT internal nft;
    ArenaCore internal arena;
    GladiatorStakingPool internal pool;
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal treasury = makeAddr("treasury");
    uint256 internal constant ORACLE_KEY = 0xA11CE;
    address internal oracle;

    function setUp() public {
        nft = new GladiatorNFT();
        oracle = vm.addr(ORACLE_KEY);
        arena = new ArenaCore(address(nft), oracle);
        pool = new GladiatorStakingPool(address(arena), payable(treasury));
        nft.setArenaController(address(arena), true);
        arena.setAuthorizedPool(address(pool), true);
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
    }

    function _mint(address account) internal returns (uint256 tokenId) {
        vm.prank(account);
        tokenId = nft.mintGladiator("ipfs://metadata", 25, 25, 25, 25);
    }

    function _activePool() internal returns (uint256 tokenA, uint256 tokenB) {
        tokenA = _mint(alice);
        tokenB = _mint(bob);
        arena.createMatch(tokenA, tokenB);
        pool.registerPool(1, tokenA, tokenB);
        arena.startMatch(1);
    }

    function _oracleSignature(uint256 matchId, uint256 hpA, uint256 hpB, bytes32 proof)
        internal
        view
        returns (bytes memory)
    {
        bytes32 messageHash = keccak256(abi.encode(address(arena), block.chainid, matchId, 1, hpA, hpB, proof));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ORACLE_KEY, messageHash.toEthSignedMessageHash());
        return abi.encodePacked(r, s, v);
    }

    function testMintingAndStats() public {
        uint256 tokenId = _mint(alice);
        assertEq(nft.ownerOf(tokenId), alice);
        (uint16 strength, uint16 defense, uint16 agility, uint16 intelligence,,) = nft.gladiatorStats(tokenId);
        assertEq(strength + defense + agility + intelligence, 100);
    }

    function testInvalidStatsRevert() public {
        vm.expectRevert("NFT: stats exceed limit");
        nft.mintGladiator("ipfs://invalid", 26, 26, 26, 26);
    }

    function testPermissionsAndArenaResultRecording() public {
        uint256 tokenA = _mint(alice);
        uint256 tokenB = _mint(bob);
        vm.prank(alice);
        vm.expectRevert("NFT: not arena");
        nft.recordMatchResult(tokenA, true);
        arena.createMatch(tokenA, tokenB);
        arena.startMatch(1);
        arena.resolveMatch(1, tokenA);
        (,,,, uint32 winsA, uint32 lossesA) = nft.gladiatorStats(tokenA);
        (,,,, uint32 winsB, uint32 lossesB) = nft.gladiatorStats(tokenB);
        assertEq(winsA, 1);
        assertEq(lossesA, 0);
        assertEq(winsB, 0);
        assertEq(lossesB, 1);
    }

    function testStakingLimitsAndSettlementClaims() public {
        (uint256 tokenA, uint256 tokenB) = _activePool();
        vm.prank(alice);
        pool.stake{value: 1 ether}(1, tokenA);
        vm.prank(bob);
        pool.stake{value: 2 ether}(1, tokenB);
        pool.setStakeLimits(0.001 ether, 1 ether);
        vm.prank(alice);
        vm.expectRevert("Pool: max stake exceeded");
        pool.stake{value: 1 ether}(1, tokenA);
        arena.resolveMatch(1, tokenA);
        uint256 before = alice.balance;
        pool.settle(1, tokenA);
        vm.prank(alice);
        pool.claim(1);
        assertEq(alice.balance - before, 2.9 ether);
        assertEq(pool.totalLiability(), 0);
        assertGe(address(pool).balance, pool.totalLiability());
    }

    function testCompleteMintMatchStakeOracleSettlementAndClaimFlow() public {
        // Wallet 1 and wallet 2 mint the gladiators used by the match.
        uint256 tokenA = _mint(alice);
        uint256 tokenB = _mint(bob);

        // The operator creates the match and registers its staking pool.
        uint256 matchId = arena.createMatch(tokenA, tokenB);
        assertEq(matchId, 1);
        pool.registerPool(matchId, tokenA, tokenB);

        // Two independent wallets stake on opposite gladiators.
        vm.prank(alice);
        pool.stake{value: 1 ether}(matchId, tokenA);
        vm.prank(bob);
        pool.stake{value: 2 ether}(matchId, tokenB);
        assertEq(pool.totalLiability(), 3 ether);

        arena.startMatch(matchId);

        // The oracle signs the exact domain-separated turn payload expected onchain.
        uint256 hpA = 650;
        uint256 hpB = 400;
        bytes32 proof = keccak256("match-1-turn-1");
        bytes memory signature = _oracleSignature(matchId, hpA, hpB, proof);

        // A relayer submits the signed result, then the operator resolves the match.
        address relayer = makeAddr("relayer");
        vm.deal(relayer, 1 ether);
        vm.prank(relayer);
        arena.executeTurn(matchId, hpA, hpB, proof, signature);
        (,,,, uint32 turn,,,,) = arena.matches(matchId);
        assertEq(turn, 1);

        arena.resolveMatch(matchId, tokenA);
        assertEq(arena.matchWinner(matchId), tokenA);

        uint256 treasuryBefore = treasury.balance;
        uint256 aliceBeforeClaim = alice.balance;
        pool.settle(matchId, tokenA);
        assertEq(treasury.balance - treasuryBefore, 0.1 ether);
        // The winner's NFT owner receives the 10% owner share during settlement.
        assertEq(alice.balance - aliceBeforeClaim, 0.2 ether);

        vm.prank(alice);
        pool.claim(matchId);
        // Winner receives principal plus 85% of the losing side: 1 + (2 * .85).
        assertEq(alice.balance - aliceBeforeClaim, 2.9 ether);
        assertEq(pool.totalLiability(), 0);
        (,,,, uint256 remainingLiability,,,,) = pool.pools(matchId);
        assertEq(remainingLiability, 0);
    }

    function testPayoutFuzz(uint96 winnerStake, uint96 loserStake) public {
        winnerStake = uint96(bound(winnerStake, 0.001 ether, 10 ether));
        loserStake = uint96(bound(loserStake, 0.001 ether, 10 ether));
        uint256 payout = uint256(winnerStake) + uint256(loserStake) * pool.STAKER_SHARE() / pool.BPS();
        uint256 fee = uint256(loserStake) * pool.FEE_SHARE() / pool.BPS();
        uint256 ownerReward = uint256(loserStake) * pool.OWNER_SHARE() / pool.BPS();
        assertLe(payout + fee + ownerReward, uint256(winnerStake) + uint256(loserStake));
    }

    function testPauseAndEmergencyWithdrawalPreservesLiability() public {
        (uint256 tokenA,) = _activePool();
        vm.prank(alice);
        pool.stake{value: 1 ether}(1, tokenA);
        pool.pause();
        vm.expectRevert();
        pool.stake{value: 1 ether}(1, tokenA);
        vm.expectRevert("Pool: reserved funds");
        pool.emergencyWithdraw(payable(address(this)), 1);
        assertEq(pool.totalLiability(), 1 ether);
    }

    function testCancelExpiredMatchAndRefund() public {
        (uint256 tokenA, uint256 tokenB) = _activePool();
        vm.prank(alice);
        pool.stake{value: 1 ether}(1, tokenA);
        vm.prank(bob);
        pool.stake{value: 1 ether}(1, tokenB);
        vm.warp(block.timestamp + arena.MATCH_EXPIRY() + 1);
        arena.cancelExpiredMatch(1);
        pool.cancelPool(1);
        uint256 before = alice.balance;
        vm.prank(alice);
        pool.claim(1);
        assertEq(alice.balance - before, 1 ether);
    }
}
