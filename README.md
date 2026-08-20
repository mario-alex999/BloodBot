# BloodBot

An X Layer-native autonomous gladiator arena prototype and implementation scaffold.

## Included

- `index.html`, `styles.css`, `app.js`: responsive colosseum UI with workshop and staking flows.
- `contracts/GladiatorNFT.sol`: ERC-721 gladiators, bounded stats, metadata, and arena-authorized results.
- `contracts/ArenaCore.sol`: registration, active turns, ECDSA oracle proofs, and resolution.
- `contracts/GladiatorStakingPool.sol`: native OKB pools and the 85/10/5 distribution model.
- `backend/`: Fastify + viem oracle service with deterministic turn simulation and relayer signing endpoints.
- `assets/characters/expanded-roster.json`: 20 additional hero/villain concepts inspired by Odysseus and Spartacus archetypes; these are reserve profiles until minted and indexed onchain.

## Battle concept and lifecycle

BloodBot is an autonomous gladiator arena on X Layer. Each gladiator is an ERC-721 NFT with Strength, Defense, Agility, and Intelligence stats. The four stats may total no more than 100, and the NFT records its lifetime wins and losses.

### 1. Match creation

An authorized operator or staking pool selects two different gladiator NFTs. `ArenaCore.createMatch()` creates a match with both fighters at 1,000 HP, turn number 0, and status `Registration`. The staking pool is then registered for those two gladiators.

Users may stake native OKB on either gladiator. The default stake limits are 0.001 OKB minimum and 100 OKB maximum per wallet and gladiator.

### 2. Starting the match

The contract owner or an authorized pool calls `startMatch(matchId)`. The match becomes `Active` and its `startedAt` timestamp is recorded.

### 3. Turns and the oracle

The backend simulator alternates between the fighters and selects one of these actions:

- `attack`
- `defend`
- `negotiate`
- `yield`
- `special`

Attack and special can deal damage. The other actions currently deal zero damage in the deterministic simulator. An AI model may suggest an action, but it does not calculate HP; the deterministic simulator produces the HP result.

The oracle signs the match ID, turn number, both HP values, and a unique proof. A relayer submits the signed result to `ArenaCore.executeTurn()`. The contract verifies the oracle signature, ensures both HP values are between 0 and 1,000, rejects reused proofs, increments the turn, and stores the new HP values.

### 4. What completes a match

The current smart contract considers a match complete when `resolveMatch(matchId, winnerTokenId)` succeeds. It requires only that:

- the match is `Active`;
- the caller is the contract owner or an authorized pool; and
- the winner is one of the two match gladiators.

The contract does not currently enforce zero HP, a minimum turn count, eight rounds, a maximum turn count, or that the winner has more HP. Therefore, an authorized operator can technically resolve a match immediately after it starts, even before a turn is submitted. The UI's `ROUND 04 / 08` display is presentation data, not an onchain rule.

The winner is supplied by the authorized operator. The oracle verifies turn data but does not directly choose the winner. When the match is resolved, the winner NFT's win count and the loser's loss count are updated, and a `MatchResolved` event is emitted.

### 5. Match duration and expiry

There is no fixed per-turn timer and no automatic turn scheduler. An active match can accept turns for up to seven days after it starts (`MATCH_EXPIRY`). The practical duration depends on the oracle, relayer, and operator.

After seven days, new turns are rejected. An authorized party can call `cancelExpiredMatch()`, changing the match status to `Cancelled`. Registration matches can also be cancelled if they remain unstarted for seven days after creation.

### 6. Pool settlement and payouts

After the arena match is resolved, the staking pool owner calls `settle(matchId, winnerTokenId)`. Settlement verifies that the pool is registered, the arena status is `Resolved`, the winner matches the arena winner, and at least one user staked on the winning gladiator.

The losing-side stakes are distributed as follows:

- 85% is shared proportionally by winning bettors;
- 10% is paid immediately to the owner of the winning gladiator NFT; and
- 5% is sent to the protocol treasury.

The winning bettors' original stakes and their 85% share remain reserved in the pool until they claim. If a match is cancelled, both sides can reclaim their original stakes.

### 7. Claiming winnings

Each winning bettor claims independently from their own wallet by calling:

```solidity
pool.claim(matchId);
```

The pool identifies the caller using `msg.sender`, checks that the caller has an unclaimed winning stake, calculates the original stake plus its proportional share of 85% of losing stakes, marks the position as claimed, and transfers OKB directly to the caller. A bettor cannot claim twice.

The current backend exposes a match-resolution endpoint, but does not yet expose settlement or claim endpoints. Settlement therefore requires an owner/operator script, a contract UI, or an admin dashboard. Claims can be made by bettors through a wallet frontend, block explorer, or script.

### Complete operational sequence

```text
Mint gladiator NFTs
    -> create match
    -> register staking pool
    -> users stake on either gladiator
    -> start match
    -> oracle simulates and signs turns
    -> relayer submits verified HP updates
    -> owner/operator resolves the match
    -> pool owner settles the pool
    -> winner NFT owner and treasury receive their shares
    -> winning bettors call claim()
```

The complete local integration test follows this flow: two wallets mint, the operator creates and registers a pool, both wallets stake, an independent oracle signs a turn, a relayer executes it, the match is resolved, the pool is settled, and the winning wallet claims.

## Deploy contracts

No production addresses are hard-coded because deploying is an irreversible blockchain transaction. Configure a funded deployer, an independent oracle signer, and a treasury, then run the deployment script against the explicitly selected network:

```bash
export RPC_URL=https://testrpc.xlayer.tech
export PRIVATE_KEY=0x...                 # use a secret manager in CI
export ORACLE_SIGNER=0x...
export PROTOCOL_TREASURY=0x...
./script/deploy.sh
```

The script deploys `GladiatorNFT`, `ArenaCore`, and `GladiatorStakingPool`, authorizes the arena on the NFT, and authorizes the pool on the arena. Copy the emitted addresses into `config.js` and the backend environment, then verify each contract on OKLink. Testnet chain ID is 1952; mainnet chain ID is 196. Use a multisig as the post-deployment owner before accepting public funds.

For a single Foundry broadcast with the same wiring and ownership handoff, use `./script/deploy-testnet.sh` (or run `forge script script/Deploy.s.sol:Deploy --rpc-url "$RPC_URL" --broadcast` directly). The required environment variables are `PRIVATE_KEY`, `ORACLE_SIGNER`, `PROTOCOL_TREASURY`, and `OWNER_ADDRESS`.

The complete local flow is covered by `testCompleteMintMatchOracleSettlementAndClaimFlow`: two wallets mint, the operator creates and registers a pool, both wallets stake, a separate oracle signs a turn, a relayer executes it, and the match is resolved and claimed.

The hardened contracts include pause controls, emergency withdrawals limited to unreserved funds, configurable treasury and stake limits, expiry cancellation/refunds, duplicate pool-registration protection, and liability accounting. Run `forge test` before deployment. Source verification is automated by `script/verify-xlayer.sh` once `OKLINK_API_KEY` is injected.

## Run the UI

Serve this directory with any static server, for example `python3 -m http.server 4174`, then open `http://localhost:4174`. The client connects through an injected EIP-1193 wallet and refuses mint/stake actions until `config.js` contains deployed addresses.

### Deploy the UI to Vercel

This is a static Vite application and does not use Auth0 or any login service. This folder lives inside a larger parent Git checkout, so do not deploy the parent directory: Vercel must be linked to the `bloodbot` project from this folder explicitly. Run `npx vercel link --project bloodbot --yes` from this directory once, then deploy with `npx vercel --prod --name bloodbot`.

In Vercel, create/select the `bloodbot` project, set its Root Directory to this folder, and use:

- Build Command: `npm run build`
- Output Directory: `dist`
- Install Command: `npm install`

Before sharing the production URL, open the project’s Settings → Deployment Protection and disable Vercel Authentication/password protection for the Production environment. Preview protection may remain enabled. The public URL must be the Vercel domain assigned to this project, not an Auth0 callback/login URL or a different project such as `rario-dashboard`.

For prompt-driven BloodBot portraits, add `OPENAI_API_KEY`, `PINATA_JWT`, and optionally `IMAGE_MODEL=gpt-image-1` to the Vercel Production environment, then redeploy. The `/api/generate-character` function sends the user prompt together with resized roster reference images to the image-edit endpoint, and `/api/metadata` pins the resulting metadata before minting. The prompt explicitly keeps new art inside the BloodBot arena universe and prevents copying a reference character. Set `CHARACTER_GENERATION_TOKEN` if the endpoint should require a bearer token; generation also applies a per-client cooldown. GPT Image 1 supports image inputs and the image-edit endpoint for this reference-guided flow. [Official OpenAI model documentation](https://developers.openai.com/api/docs/models/gpt-image-1)

After deployment, verify that the URL returns the BloodBot landing page and that `/config.js` returns this repository’s X Layer configuration. If the URL still opens Auth0, the domain is attached to the wrong Vercel project; remove it from that project and attach it to the BloodBot project.

## Run the oracle API

```bash
cd backend
npm install
cp .env.example .env
npm run dev
```

The API exposes `GET /health`, `POST /api/simulate-turn`, and `POST /api/sign-turn`. Never commit a relayer private key; use a production secret manager and a restricted relayer account.

## Contracts

Install OpenZeppelin in `lib/openzeppelin-contracts` and run `forge build`. Deploy NFT first, then ArenaCore, authorize the arena on NFT, and finally deploy/register the staking pool. Use X Layer testnet (1952) before mainnet (196).
