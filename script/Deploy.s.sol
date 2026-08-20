// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {GladiatorNFT} from "../contracts/GladiatorNFT.sol";
import {ArenaCore} from "../contracts/ArenaCore.sol";
import {GladiatorStakingPool} from "../contracts/GladiatorStakingPool.sol";

/// @notice Deploys and wires the three contracts in one broadcast.
///
/// Required environment variables:
/// PRIVATE_KEY, ORACLE_SIGNER, PROTOCOL_TREASURY, OWNER_ADDRESS
contract Deploy is Script {
    function run() external returns (GladiatorNFT nft, ArenaCore arena, GladiatorStakingPool pool) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address oracleSigner = vm.envAddress("ORACLE_SIGNER");
        address treasury = vm.envAddress("PROTOCOL_TREASURY");
        address owner = vm.envAddress("OWNER_ADDRESS");

        vm.startBroadcast(deployerKey);
        nft = new GladiatorNFT();
        arena = new ArenaCore(address(nft), oracleSigner);
        pool = new GladiatorStakingPool(address(arena), payable(treasury));

        nft.setArenaController(address(arena), true);
        arena.setAuthorizedPool(address(pool), true);

        nft.transferOwnership(owner);
        arena.transferOwnership(owner);
        pool.transferOwnership(owner);
        vm.stopBroadcast();

        console2.log("GLADIATOR_NFT", address(nft));
        console2.log("ARENA_CORE", address(arena));
        console2.log("GLADIATOR_STAKING_POOL", address(pool));
        console2.log("OWNER", owner);
    }
}
