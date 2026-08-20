#!/usr/bin/env bash
set -euo pipefail
: "${OKLINK_API_KEY:?Inject OKLINK_API_KEY from a secret manager}"
: "${RPC_URL:?Set RPC_URL for the target X Layer network}"
: "${CHAIN_ID:?Set CHAIN_ID to 1952 or 196}"
: "${NFT_ADDRESS:?Set NFT_ADDRESS}"
: "${ARENA_ADDRESS:?Set ARENA_ADDRESS}"
: "${POOL_ADDRESS:?Set POOL_ADDRESS}"
: "${ORACLE_SIGNER:?Set ORACLE_SIGNER}"
: "${PROTOCOL_TREASURY:?Set PROTOCOL_TREASURY}"

forge verify-contract "$NFT_ADDRESS" contracts/GladiatorNFT.sol:GladiatorNFT --chain-id "$CHAIN_ID" --verifier etherscan --etherscan-api-key "$OKLINK_API_KEY" --watch
forge verify-contract "$ARENA_ADDRESS" contracts/ArenaCore.sol:ArenaCore --chain-id "$CHAIN_ID" --verifier etherscan --etherscan-api-key "$OKLINK_API_KEY" --constructor-args "$(cast abi-encode 'constructor(address,address)' "$NFT_ADDRESS" "$ORACLE_SIGNER")" --watch
forge verify-contract "$POOL_ADDRESS" contracts/GladiatorStakingPool.sol:GladiatorStakingPool --chain-id "$CHAIN_ID" --verifier etherscan --etherscan-api-key "$OKLINK_API_KEY" --constructor-args "$(cast abi-encode 'constructor(address,address)' "$ARENA_ADDRESS" "$PROTOCOL_TREASURY")" --watch
