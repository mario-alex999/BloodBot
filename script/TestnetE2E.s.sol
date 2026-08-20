// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {GladiatorNFT} from "../contracts/GladiatorNFT.sol";
import {ArenaCore} from "../contracts/ArenaCore.sol";
import {GladiatorStakingPool} from "../contracts/GladiatorStakingPool.sol";

/// @notice Runs the complete testnet flow against already deployed contracts.
///
/// Required environment variables:
/// NFT_ADDRESS, ARENA_ADDRESS, POOL_ADDRESS, PLAYER_A_PRIVATE_KEY,
/// PLAYER_B_PRIVATE_KEY, ORACLE_PRIVATE_KEY, RELAYER_PRIVATE_KEY
contract TestnetE2E is Script {
    using MessageHashUtils for bytes32;

    function run() external {
        GladiatorNFT nft = GladiatorNFT(vm.envAddress("NFT_ADDRESS"));
        ArenaCore arena = ArenaCore(vm.envAddress("ARENA_ADDRESS"));
        GladiatorStakingPool pool = GladiatorStakingPool(payable(vm.envAddress("POOL_ADDRESS")));
        uint256 playerAKey = vm.envUint("PLAYER_A_PRIVATE_KEY");
        uint256 playerBKey = vm.envUint("PLAYER_B_PRIVATE_KEY");
        uint256 oracleKey = vm.envUint("ORACLE_PRIVATE_KEY");
        uint256 relayerKey = vm.envUint("RELAYER_PRIVATE_KEY");

        address playerA = vm.addr(playerAKey);
        address playerB = vm.addr(playerBKey);
        require(playerA != playerB, "E2E: players must differ");
        require(vm.addr(oracleKey) == arena.oracleSigner(), "E2E: wrong oracle key");

        uint256 matchId = _mintAndCreate(nft, arena, pool, playerAKey, playerBKey, playerA, playerB);
        _stakeAndStart(arena, pool, matchId, playerAKey, playerBKey);
        _executeTurn(arena, matchId, oracleKey, relayerKey);
        _resolveSettleClaim(arena, pool, matchId, playerAKey, playerBKey);

        require(arena.matchWinner(matchId) == 1, "E2E: winner");
        require(pool.totalLiability() == 0, "E2E: liability remains");
    }

    function _mintAndCreate(
        GladiatorNFT nft,
        ArenaCore arena,
        GladiatorStakingPool pool,
        uint256 playerAKey,
        uint256 playerBKey,
        address playerA,
        address playerB
    ) internal returns (uint256) {
        // This deployment is fresh, so the first two minted token IDs are 1 and 2.
        vm.startBroadcast(playerAKey);
        nft.mintGladiator("ipfs://xlayer-testnet/gladiator-a", 25, 25, 25, 25);
        vm.stopBroadcast();
        vm.startBroadcast(playerBKey);
        nft.mintGladiator("ipfs://xlayer-testnet/gladiator-b", 25, 25, 25, 25);
        vm.stopBroadcast();

        uint256 tokenA = 1;
        uint256 tokenB = 2;
        require(nft.ownerOf(tokenA) == playerA && nft.ownerOf(tokenB) == playerB, "E2E: mint owners");

        vm.startBroadcast(playerBKey);
        uint256 matchId = arena.createMatch(tokenA, tokenB);
        pool.registerPool(matchId, tokenA, tokenB);
        vm.stopBroadcast();
        return matchId;
    }

    function _stakeAndStart(
        ArenaCore arena,
        GladiatorStakingPool pool,
        uint256 matchId,
        uint256 playerAKey,
        uint256 playerBKey
    ) internal {
        vm.startBroadcast(playerAKey);
        pool.stake{value: 0.001 ether}(matchId, 1);
        vm.stopBroadcast();
        vm.startBroadcast(playerBKey);
        pool.stake{value: 0.002 ether}(matchId, 2);
        arena.startMatch(matchId);
        vm.stopBroadcast();
    }

    function _executeTurn(ArenaCore arena, uint256 matchId, uint256 oracleKey, uint256 relayerKey) internal {
        uint256 hpA = 650;
        uint256 hpB = 400;
        bytes32 proof = keccak256(abi.encodePacked("xlayer-testnet", matchId, uint256(1)));
        bytes32 digest =
            keccak256(abi.encode(address(arena), block.chainid, matchId, 1, hpA, hpB, proof)).toEthSignedMessageHash();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(oracleKey, digest);

        vm.startBroadcast(relayerKey);
        arena.executeTurn(matchId, hpA, hpB, proof, abi.encodePacked(r, s, v));
        vm.stopBroadcast();
    }

    function _resolveSettleClaim(
        ArenaCore arena,
        GladiatorStakingPool pool,
        uint256 matchId,
        uint256 playerAKey,
        uint256 playerBKey
    ) internal {
        vm.startBroadcast(playerBKey);
        arena.resolveMatch(matchId, 1);
        pool.settle(matchId, 1);
        vm.stopBroadcast();

        vm.startBroadcast(playerAKey);
        pool.claim(matchId);
        vm.stopBroadcast();
    }
}
