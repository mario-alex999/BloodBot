import { keccak256, encodeAbiParameters, parseAbiParameters, type Hex } from 'viem';

export type Action = 'attack' | 'defend' | 'negotiate' | 'yield' | 'special';
export type Fighter = { tokenId: bigint; hp: number; attack: number; defense: number; agility: number; intelligence: number; strategy: string };
export type TurnResult = { matchId: bigint; turn: number; actor: bigint; action: Action; hpA: number; hpB: number; proof: Hex; narrative: string };

const actions: Action[] = ['attack', 'defend', 'negotiate', 'yield', 'special'];

/** Deterministic fallback simulator. An LLM may propose an action, but never controls settlement values. */
export function simulateTurn(matchId: bigint, turn: number, a: Fighter, b: Fighter, proposedAction?: string): TurnResult {
  const actor = turn % 2 === 0 ? a : b;
  const target = actor === a ? b : a;
  const action = actions.includes(proposedAction as Action) ? proposedAction as Action : actions[(Number(actor.tokenId) + turn + actor.agility) % actions.length];
  const damage = action === 'attack' ? Math.max(1, actor.attack - Math.floor(target.defense / 3)) : action === 'special' ? Math.max(1, actor.intelligence + actor.attack - target.defense) : 0;
  const hpA = actor === a ? a.hp : Math.max(0, a.hp - damage);
  const hpB = actor === b ? b.hp : Math.max(0, b.hp - damage);
  const proof = keccak256(encodeAbiParameters(parseAbiParameters('uint256, uint256, uint256, string, uint256, uint256'), [matchId, BigInt(turn), actor.tokenId, action, BigInt(hpA), BigInt(hpB)]));
  return { matchId, turn, actor: actor.tokenId, action, hpA, hpB, proof, narrative: `${action} resolved for token #${actor.tokenId}; ${damage} damage applied.` };
}
