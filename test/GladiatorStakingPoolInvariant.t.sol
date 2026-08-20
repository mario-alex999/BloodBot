// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";
import {GladiatorNFT} from "../contracts/GladiatorNFT.sol";
import {ArenaCore} from "../contracts/ArenaCore.sol";
import {GladiatorStakingPool} from "../contracts/GladiatorStakingPool.sol";

contract PoolHandler is Test {
    GladiatorStakingPool internal immutable pool;
    uint256 internal immutable tokenA;

    constructor(GladiatorStakingPool pool_, uint256 tokenA_) {
        pool = pool_;
        tokenA = tokenA_;
        vm.deal(address(this), 1_000 ether);
    }

    function stake(uint256 amount) external {
        amount = bound(amount, pool.minStake(), pool.maxStake());
        if (address(this).balance >= amount) pool.stake{value: amount}(1, tokenA);
    }
}

contract GladiatorStakingPoolInvariant is StdInvariant, Test {
    GladiatorNFT internal nft;
    ArenaCore internal arena;
    GladiatorStakingPool internal pool;
    PoolHandler internal handler;

    function setUp() public {
        nft = new GladiatorNFT();
        arena = new ArenaCore(address(nft), address(this));
        pool = new GladiatorStakingPool(address(arena), payable(address(this)));
        nft.setArenaController(address(arena), true);
        arena.setAuthorizedPool(address(pool), true);
        vm.prank(address(0xA11CE));
        nft.mintGladiator("a", 25, 25, 25, 25);
        vm.prank(address(0xB0B));
        nft.mintGladiator("b", 25, 25, 25, 25);
        arena.createMatch(1, 2);
        pool.registerPool(1, 1, 2);
        arena.startMatch(1);
        handler = new PoolHandler(pool, 1);
        targetContract(address(handler));
    }

    function invariant_poolNeverUnderfundsLiability() public view {
        assertGe(address(pool).balance, pool.totalLiability());
    }
}
