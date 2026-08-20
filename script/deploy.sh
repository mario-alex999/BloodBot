#!/usr/bin/env bash
set -euo pipefail

: "${PRIVATE_KEY:?Set PRIVATE_KEY in the deployment environment}"
: "${ORACLE_SIGNER:?Set ORACLE_SIGNER in the deployment environment}"
: "${PROTOCOL_TREASURY:?Set PROTOCOL_TREASURY in the deployment environment}"
: "${OWNER_ADDRESS:?Set OWNER_ADDRESS for post-deployment ownership}"
: "${RPC_URL:?Set RPC_URL (for example X Layer testnet or mainnet)}"

forge build

deployer=$(cast wallet address --private-key "$PRIVATE_KEY")
nft=$(forge create contracts/GladiatorNFT.sol:GladiatorNFT -r "$RPC_URL" --private-key "$PRIVATE_KEY" --broadcast | sed -n 's/^Deployed to: //p' | tail -1)
arena=$(forge create contracts/ArenaCore.sol:ArenaCore -r "$RPC_URL" --private-key "$PRIVATE_KEY" --broadcast --constructor-args "$nft" "$ORACLE_SIGNER" | sed -n 's/^Deployed to: //p' | tail -1)
pool=$(forge create contracts/GladiatorStakingPool.sol:GladiatorStakingPool -r "$RPC_URL" --private-key "$PRIVATE_KEY" --broadcast --constructor-args "$arena" "$PROTOCOL_TREASURY" | sed -n 's/^Deployed to: //p' | tail -1)

cast send "$nft" "setArenaController(address,bool)" "$arena" true --rpc-url "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null
cast send "$arena" "setAuthorizedPool(address,bool)" "$pool" true --rpc-url "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null
cast send "$nft" "transferOwnership(address)" "$OWNER_ADDRESS" -r "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null
cast send "$arena" "transferOwnership(address)" "$OWNER_ADDRESS" -r "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null
cast send "$pool" "transferOwnership(address)" "$OWNER_ADDRESS" -r "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null

printf 'DEPLOYER=%s\nGLADIATOR_NFT=%s\nARENA_CORE=%s\nGLADIATOR_STAKING_POOL=%s\n' "$deployer" "$nft" "$arena" "$pool"
