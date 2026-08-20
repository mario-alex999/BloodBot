import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const rpcUrl = process.env.RPC_URL ?? "https://testrpc.xlayer.tech/terigon";
const envFile = "/home/mario/Gladiator_AI/tmp/gladiator-secrets.env";
const secrets = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((line) => line.includes("=")).map((line) => {
    const [, key, raw] = line.match(/^(?:export\s+)?([^=]+)=(.*)$/);
    return [key.trim(), raw.trim().replace(/^['"]|['"]$/g, "")];
  }),
);

const oldKey = process.env.PLAYER_A_PRIVATE_KEY ?? secrets.OLD_DEPLOYER_PRIVATE_KEY;
const newKey = process.env.PLAYER_B_PRIVATE_KEY ?? secrets.New_DEPLOYER_PRIVATE_KEY;
if (!oldKey || !newKey) throw new Error("Missing deployer keys");

const addresses = {
  nft: process.env.NFT_ADDRESS ?? "0x2DFdDF1Cc05Cbf780e84590d18b604Fe97f5D66D",
  arena: process.env.ARENA_ADDRESS ?? "0x9c09666E58dF49b11107F753a3a765fADc56FAd0",
  pool: process.env.POOL_ADDRESS ?? "0x1d8cDA89B97c54852a14f350971A479Bda48806E",
};
const transport = http(rpcUrl);
const publicClient = createPublicClient({ transport });
const a = privateKeyToAccount(oldKey);
const b = privateKeyToAccount(newKey);
const walletA = createWalletClient({ account: a, transport });
const walletB = createWalletClient({ account: b, transport });

const nftAbi = [
  { type: "function", name: "mintGladiator", stateMutability: "nonpayable", inputs: [{ name: "uri", type: "string" }, { name: "str", type: "uint16" }, { name: "def", type: "uint16" }, { name: "agi", type: "uint16" }, { name: "intel", type: "uint16" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "ownerOf", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }] },
];
const arenaAbi = [
  { type: "function", name: "createMatch", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "startMatch", stateMutability: "nonpayable", inputs: [{ type: "uint256" }], outputs: [] },
  { type: "function", name: "executeTurn", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes" }], outputs: [] },
  { type: "function", name: "resolveMatch", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }], outputs: [] },
  { type: "function", name: "oracleSigner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "matchWinner", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "uint256" }] },
];
const poolAbi = [
  { type: "function", name: "registerPool", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }], outputs: [] },
  { type: "function", name: "stake", stateMutability: "payable", inputs: [{ type: "uint256" }, { type: "uint256" }], outputs: [] },
  { type: "function", name: "settle", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }], outputs: [] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [{ type: "uint256" }], outputs: [] },
  { type: "function", name: "totalLiability", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
];

async function send(wallet, address, abi, functionName, args = [], value) {
  const hash = await wallet.writeContract({ address, abi, functionName, args, ...(value ? { value } : {}) });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

const nft = addresses.nft;
const arena = addresses.arena;
const pool = addresses.pool;
await send(walletA, nft, nftAbi, "mintGladiator", ["ipfs://xlayer-testnet/gladiator-a", 25, 25, 25, 25]);
await send(walletB, nft, nftAbi, "mintGladiator", ["ipfs://xlayer-testnet/gladiator-b", 25, 25, 25, 25]);
const tokenA = 1n;
const tokenB = 2n;
if ((await publicClient.readContract({ address: nft, abi: nftAbi, functionName: "ownerOf", args: [tokenA] })).toLowerCase() !== a.address.toLowerCase()) throw new Error("Token 1 owner mismatch");
const matchId = 1n;
await send(walletB, arena, arenaAbi, "createMatch", [tokenA, tokenB]);
await send(walletB, pool, poolAbi, "registerPool", [matchId, tokenA, tokenB]);
await send(walletA, pool, poolAbi, "stake", [matchId, tokenA], parseEther("0.001"));
await send(walletB, pool, poolAbi, "stake", [matchId, tokenB], parseEther("0.002"));
await send(walletB, arena, arenaAbi, "startMatch", [matchId]);

const hpA = 650n;
const hpB = 400n;
const proof = "0x" + Buffer.from("xlayer-testnet-match-1-turn-1").toString("hex").padEnd(64, "0");
const { keccak256, encodeAbiParameters, parseAbiParameters, concatHex, numberToHex } = await import("viem");
const messageHash = keccak256(encodeAbiParameters(parseAbiParameters("address, uint256, uint256, uint256, uint256, uint256, bytes32"), [arena, 1952n, matchId, 1n, hpA, hpB, proof]));
const signature = await walletB.signMessage({ account: b, message: { raw: messageHash } });
await send(walletA, arena, arenaAbi, "executeTurn", [matchId, hpA, hpB, proof, signature]);
await send(walletB, arena, arenaAbi, "resolveMatch", [matchId, tokenA]);
await send(walletB, pool, poolAbi, "settle", [matchId, tokenA]);
await send(walletA, pool, poolAbi, "claim", [matchId]);

const winner = await publicClient.readContract({ address: arena, abi: arenaAbi, functionName: "matchWinner", args: [matchId] });
const liability = await publicClient.readContract({ address: pool, abi: poolAbi, functionName: "totalLiability" });
if (winner !== tokenA || liability !== 0n) throw new Error(`Final state mismatch: winner=${winner} liability=${liability}`);
console.log(JSON.stringify({ chainId: 1952, nft, arena, pool, playerA: a.address, playerB: b.address, matchId: matchId.toString(), winner: winner.toString(), liability: liability.toString() }, null, 2));
