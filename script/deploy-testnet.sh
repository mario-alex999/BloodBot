#!/usr/bin/env bash
set -euo pipefail
: "${PRIVATE_KEY:?PRIVATE_KEY is not set}"
: "${ORACLE_SIGNER:0x48B01FC71D495eC79B433012ABf05cF745C47F1E}"
: "${OWNER_ADDRESS:0x48B01FC71D495eC79B433012ABf05cF745C47F1E}"
: "${PROTOCOL_TREASURY:0x48B01FC71D495eC79B433012ABf05cF745C47F1E}"
export RPC_URL="${RPC_URL:-https://testrpc.xlayer.tech/terigon}"
forge script script/Deploy.s.sol:Deploy --rpc-url "$RPC_URL" --broadcast
