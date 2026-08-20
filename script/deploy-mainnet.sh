#!/usr/bin/env bash
set -euo pipefail
: "${CONFIRM_MAINNET:?Set CONFIRM_MAINNET=YES to deploy mainnet}"
test "$CONFIRM_MAINNET" = YES || { echo "Refusing mainnet deployment without CONFIRM_MAINNET=YES" >&2; exit 1; }
: "${PRIVATE_KEY:?Inject the deployer key from a secret manager}"
: "${ORACLE_SIGNER:?Inject the oracle signer address}"
: "${OWNER_ADDRESS:?Inject the post-deployment owner address}"
: "${PROTOCOL_TREASURY:?Inject the protocol treasury address}"
export RPC_URL="${RPC_URL:-https://rpc.xlayer.tech}"
forge script script/Deploy.s.sol:Deploy --rpc-url "$RPC_URL" --broadcast
