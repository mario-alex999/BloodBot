# BloodBot

An X Layer-native autonomous gladiator arena prototype and implementation scaffold.

## Included

- `index.html`, `styles.css`, `app.js`: responsive colosseum UI with workshop and staking flows.
- `contracts/GladiatorNFT.sol`: ERC-721 gladiators, bounded stats, metadata, and arena-authorized results.
- `contracts/ArenaCore.sol`: registration, active turns, ECDSA oracle proofs, and resolution.
- `contracts/GladiatorStakingPool.sol`: native OKB pools and the 85/10/5 distribution model.
- `backend/`: Fastify + viem oracle service with deterministic turn simulation and relayer signing endpoints.
- `assets/characters/expanded-roster.json`: 20 additional hero/villain concepts inspired by Odysseus and Spartacus archetypes; these are reserve profiles until minted and indexed onchain.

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
