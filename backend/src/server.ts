import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { promises as fs } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, encodeAbiParameters, parseAbi, parseAbiParameters, type Hex, type Address, type Hash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { simulateTurn, type Action, type Fighter } from './engine.js';

const app = Fastify({ logger: true });
const isTestnet = process.env.CHAIN === 'xlayer-testnet';
const chain = { id: isTestnet ? 1952 : 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [isTestnet ? 'https://testrpc.xlayer.tech' : 'https://rpc.xlayer.tech'] } } } as const;
const rpcUrl = process.env.RPC_URL ?? chain.rpcUrls.default.http[0];
const arenaAddress = process.env.ARENA_ADDRESS as Address | undefined;
const nftAddress = process.env.NFT_ADDRESS as Address | undefined;
const configuredOracle = process.env.ORACLE_SIGNER?.toLowerCase();
const account = process.env.RELAYER_PRIVATE_KEY?.startsWith('0x') ? privateKeyToAccount(process.env.RELAYER_PRIVATE_KEY as Hex) : undefined;
const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
const wallet = account ? createWalletClient({ account, chain, transport: http(rpcUrl) }) : undefined;
if (account && configuredOracle && account.address.toLowerCase() !== configuredOracle) throw new Error('RELAYER_PRIVATE_KEY does not match ORACLE_SIGNER');

const arenaAbi = parseAbi([
  'function executeTurn(uint256 matchId,uint256 hpA,uint256 hpB,bytes32 proof,bytes signature)',
  'function resolveMatch(uint256 matchId,uint256 winnerTokenId)',
  'function matches(uint256) view returns (uint256,uint256,uint64,uint64,uint32,uint256,uint256,uint8)',
  'function matchStatus(uint256) view returns (uint8)',
  'event MatchStarted(uint256 indexed matchId,uint256 startedAt)',
  'event TurnExecuted(uint256 indexed matchId,uint32 indexed turn,uint256 hpA,uint256 hpB,bytes32 proof)',
  'event MatchResolved(uint256 indexed matchId,uint256 winnerTokenId)'
]);
const nftAbi = parseAbi(['function gladiatorStats(uint256) view returns (uint16,uint16,uint16,uint16,uint32,uint32)']);
type PersistedMatch = { matchId: string; status: string; lastTurn?: number; lastTransaction?: string; updatedAt: string };
const stateFile = process.env.STATE_FILE ?? './data/oracle-state.json';
const state = new Map<string, PersistedMatch>();
let txQueue: Promise<unknown> = Promise.resolve();

async function loadState() {
  try {
    const raw = JSON.parse(await fs.readFile(stateFile, 'utf8')) as PersistedMatch[];
    raw.forEach((entry) => state.set(entry.matchId, entry));
  } catch { /* first boot */ }
}
async function saveState() {
  await fs.mkdir(stateFile.substring(0, stateFile.lastIndexOf('/')) || '.', { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify([...state.values()], null, 2));
}
function remember(matchId: bigint, patch: Partial<PersistedMatch>) {
  const existing = state.get(matchId.toString()) ?? { matchId: matchId.toString(), status: 'unknown', updatedAt: new Date().toISOString() };
  state.set(matchId.toString(), { ...existing, ...patch, updatedAt: new Date().toISOString() });
  return saveState();
}
async function withTxLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = txQueue;
  let release!: () => void;
  txQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try { return await operation(); } finally { release(); }
}
async function submitWithRetry(operation: () => Promise<Hash>, attempts = 3): Promise<Hash> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { return await withTxLock(operation); } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
  throw lastError;
}
async function loadFighter(tokenId: bigint, hp: number, strategy: string): Promise<Fighter> {
  if (!nftAddress) throw new Error('NFT_ADDRESS is not configured');
  const stats = await publicClient.readContract({ address: nftAddress, abi: nftAbi, functionName: 'gladiatorStats', args: [tokenId] });
  return { tokenId, hp, attack: Number(stats[0]), defense: Number(stats[1]), agility: Number(stats[2]), intelligence: Number(stats[3]), strategy };
}
async function proposeAction(context: unknown): Promise<Action | undefined> {
  if (!process.env.OPENAI_API_KEY) return undefined;
  const response = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: process.env.OPENAI_MODEL ?? 'gpt-4o-mini', temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: 'Return JSON only: {"action":"attack|defend|negotiate|yield|special"}. Choose an action, never calculate HP.' }, { role: 'user', content: JSON.stringify(context) }] }) });
  if (!response.ok) throw new Error(`LLM request failed: ${response.status}`);
  const body = await response.json() as { choices?: [{ message?: { content?: string } }] };
  const action = JSON.parse(body.choices?.[0]?.message?.content ?? '{}').action;
  return ['attack', 'defend', 'negotiate', 'yield', 'special'].includes(action) ? action as Action : undefined;
}
async function requireAuth(request: { headers: Record<string, string | string[] | undefined> }, reply: { code: (code: number) => { send: (body: unknown) => unknown } }) {
  const expected = process.env.ORACLE_API_TOKEN;
  if (!expected) return reply.code(503).send({ error: 'ORACLE_API_TOKEN is not configured' });
  if (request.headers.authorization !== `Bearer ${expected}`) return reply.code(401).send({ error: 'Unauthorized' });
}

await app.register(cors, { origin: process.env.CORS_ORIGINS?.split(',').map((value) => value.trim()) ?? false });
await app.register(rateLimit, { max: Number(process.env.RATE_LIMIT_MAX ?? 60), timeWindow: '1 minute' });
await loadState();
app.addHook('preHandler', async (request, reply) => { if (request.url.startsWith('/api/') && request.url !== '/api/generate-character') return requireAuth(request, reply); });
app.get('/', async () => ({ service: 'gladiator-ai-oracle', status: 'online', chainId: chain.id, relayerConfigured: Boolean(account) }));
app.get('/health', async () => ({ ok: true, service: 'gladiator-ai-oracle', chainId: chain.id, relayerConfigured: Boolean(account), arenaConfigured: Boolean(arenaAddress), nftConfigured: Boolean(nftAddress), trackedMatches: state.size }));
app.post<{ Body: { name: string; prompt: string; references?: string[] } }>('/api/generate-character', async (request, reply) => {
  const { name, prompt, references = [] } = request.body ?? {};
  if (!name?.trim() || !prompt?.trim() || name.length > 80 || prompt.length > 1200) return reply.code(400).send({ error: 'A valid name and prompt are required' });
  const generationToken = process.env.CHARACTER_GENERATION_TOKEN;
  if (generationToken && request.headers.authorization !== `Bearer ${generationToken}`) return reply.code(401).send({ error: 'Unauthorized' });
  if (!process.env.OPENAI_API_KEY) return reply.code(503).send({ error: 'Character generation is not configured' });
  const form = new FormData();
  form.append('model', process.env.IMAGE_MODEL ?? 'gpt-image-1');
  form.append('size', '1024x1024');
  form.append('quality', 'medium');
  form.append('n', '1');
  form.append('prompt', `Create one original BloodBot arena gladiator portrait named ${name.trim()}. User concept: ${prompt.trim()}. Use the supplied roster portraits only as visual references for the established universe: scorched bronze, ash, iron, blood-red cloth, mythic arena silhouettes, dramatic portrait framing. Preserve the universe's visual language, but do not copy any reference character, face, costume, logo, text, or exact weapon. Keep the result suitable for a game character card, full body, centered, no text, no watermark, no extra characters.`);
  references.slice(0, 6).forEach((reference, index) => {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(reference);
    if (!match) return;
    const bytes = Uint8Array.from(Buffer.from(match[2], 'base64'));
    form.append('image[]', new Blob([bytes], { type: match[1] }), `roster-reference-${index}.png`);
  });
  const response = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: form });
  if (!response.ok) return reply.code(502).send({ error: `Image generation failed (${response.status})` });
  const result = await response.json() as { data?: Array<{ b64_json?: string; url?: string }> };
  const generated = result.data?.[0];
  if (!generated?.b64_json && !generated?.url) return reply.code(502).send({ error: 'Image provider returned no image' });
  return { image: generated.b64_json ? `data:image/png;base64,${generated.b64_json}` : generated.url, name: name.trim() };
});
app.get('/api/state', async () => [...state.values()]);
app.post<{ Body: { name: string; description: string; image?: string; attributes?: Array<{ trait_type: string; value: string | number }> } }>('/api/metadata', async (request, reply) => {
  const body = request.body;
  if (!body?.name || !body.description || body.name.length > 80 || body.description.length > 1000 || !Array.isArray(body.attributes)) return reply.code(400).send({ error: 'Invalid metadata payload' });
  const metadata = { name: body.name.trim(), description: body.description.trim(), image: body.image, attributes: body.attributes.slice(0, 32) };
  if (!process.env.PINATA_JWT) return reply.code(503).send({ error: 'IPFS pinning is not configured' });
  const response = await fetch('https://api.pinata.cloud/pinning/pinJSONToIPFS', { method: 'POST', headers: { authorization: `Bearer ${process.env.PINATA_JWT}`, 'content-type': 'application/json' }, body: JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: metadata.name } }) });
  if (!response.ok) return reply.code(502).send({ error: 'IPFS pinning failed' });
  const result = await response.json() as { IpfsHash?: string };
  if (!result.IpfsHash) return reply.code(502).send({ error: 'IPFS provider returned no CID' });
  return { uri: `ipfs://${result.IpfsHash}`, cid: result.IpfsHash };
});
app.post<{ Body: { matchId: string; turn: number; a: Omit<Fighter, 'tokenId'> & { tokenId: string }; b: Omit<Fighter, 'tokenId'> & { tokenId: string }; proposedAction?: string } }>('/api/simulate-turn', async (request, reply) => {
  const body = request.body;
  if (!body?.matchId || !body.a || !body.b || !Number.isSafeInteger(body.turn) || body.turn < 1 || body.turn > 10000) return reply.code(400).send({ error: 'Valid matchId, turn, a and b are required' });
  if (![body.a.hp, body.b.hp].every((hp) => Number.isInteger(hp) && hp >= 0 && hp <= 1000)) return reply.code(400).send({ error: 'HP must be an integer between 0 and 1000' });
  const action = await proposeAction({ matchId: body.matchId, turn: body.turn, a: body.a, b: body.b }) ?? body.proposedAction;
  const result = simulateTurn(BigInt(body.matchId), body.turn, { ...body.a, tokenId: BigInt(body.a.tokenId) }, { ...body.b, tokenId: BigInt(body.b.tokenId) }, action);
  await remember(result.matchId, { status: 'simulated', lastTurn: result.turn });
  return { ...result, matchId: result.matchId.toString(), actor: result.actor.toString() };
});
app.post<{ Body: { matchId: string; turn: number; hpA: number; hpB: number; proof: Hex; signature?: Hex } }>('/api/sign-turn', async (request, reply) => {
  if (!account || !wallet) return reply.code(503).send({ error: 'RELAYER_PRIVATE_KEY is not configured' });
  if (!arenaAddress) return reply.code(503).send({ error: 'ARENA_ADDRESS is not configured' });
  const { matchId, turn, hpA, hpB, proof } = request.body;
  if (!matchId || !Number.isSafeInteger(turn) || turn < 1 || ![hpA, hpB].every((hp) => Number.isInteger(hp) && hp >= 0 && hp <= 1000) || !/^0x[0-9a-fA-F]{64}$/.test(proof)) return reply.code(400).send({ error: 'Invalid turn payload' });
  const digest = keccak256(encodeAbiParameters(parseAbiParameters('address, uint256, uint256, uint256, uint256, uint256, bytes32'), [arenaAddress, BigInt(chain.id), BigInt(matchId), BigInt(turn), BigInt(hpA), BigInt(hpB), proof]));
  const signature = await wallet.signMessage({ message: { raw: digest } });
  return { digest, signature, chainId: chain.id };
});
app.post<{ Params: { matchId: string }; Body: { turn: number; hpA: number; hpB: number; proof: Hex; signature: Hex } }>('/api/matches/:matchId/execute-turn', async (request, reply) => {
  if (!account || !wallet || !arenaAddress) return reply.code(503).send({ error: 'Relayer or arena is not configured' });
  const { turn, hpA, hpB, proof, signature } = request.body;
  if (!Number.isInteger(turn) || turn < 1 || !Number.isInteger(hpA) || !Number.isInteger(hpB) || hpA < 0 || hpA > 1000 || hpB < 0 || hpB > 1000 || !proof || !signature) return reply.code(400).send({ error: 'Invalid turn payload' });
  const hash = await submitWithRetry(() => wallet.writeContract({ address: arenaAddress, abi: arenaAbi, functionName: 'executeTurn', args: [BigInt(request.params.matchId), BigInt(hpA), BigInt(hpB), proof, signature], account }));
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  await remember(BigInt(request.params.matchId), { status: 'turn-confirmed', lastTurn: turn, lastTransaction: hash });
  return { hash, blockNumber: receipt.blockNumber.toString(), status: receipt.status };
});
app.post<{ Params: { matchId: string }; Body: { winnerTokenId: string } }>('/api/matches/:matchId/resolve', async (request, reply) => {
  if (!account || !wallet || !arenaAddress) return reply.code(503).send({ error: 'Relayer or arena is not configured' });
  const hash = await submitWithRetry(() => wallet.writeContract({ address: arenaAddress, abi: arenaAbi, functionName: 'resolveMatch', args: [BigInt(request.params.matchId), BigInt(request.body.winnerTokenId)], account }));
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  await remember(BigInt(request.params.matchId), { status: 'resolved', lastTransaction: hash });
  return { hash, blockNumber: receipt.blockNumber.toString(), status: receipt.status };
});
app.get<{ Params: { tokenId: string } }>('/api/gladiators/:tokenId/stats', async (request, reply) => {
  if (!nftAddress) return reply.code(503).send({ error: 'NFT_ADDRESS is not configured' });
  const stats = await publicClient.readContract({ address: nftAddress, abi: nftAbi, functionName: 'gladiatorStats', args: [BigInt(request.params.tokenId)] });
  return { tokenId: request.params.tokenId, strength: stats[0], defense: stats[1], agility: stats[2], intelligence: stats[3], wins: stats[4], losses: stats[5] };
});
if (arenaAddress) publicClient.watchContractEvent({ address: arenaAddress, abi: arenaAbi, onLogs: async (logs) => {
  for (const log of logs) {
    const args = log.args as { matchId?: bigint; turn?: bigint };
    if (args.matchId === undefined) continue;
    const eventName = log.eventName;
    await remember(args.matchId, { status: eventName === 'MatchStarted' ? 'active' : eventName === 'MatchResolved' ? 'resolved' : 'turn-confirmed', lastTurn: args.turn === undefined ? undefined : Number(args.turn), lastTransaction: log.transactionHash });
  }
} });
app.listen({ port: Number(process.env.PORT ?? 8787), host: '0.0.0.0' }).catch((error) => { app.log.error(error); process.exit(1); });
