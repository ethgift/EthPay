/**
 * Whether tokens can still be sent (audit A4-I7), for scripts/token-list.mjs: each is tried with eth_call, which changes
 * nothing, as a transfer from an address that holds it. Asking the contract paused() would not do: STG says it is paused
 * and is sent. Nor would a transfer of 0: BAT, FLOKI and others refuse that and are sent. So the amount is a thousandth of what
 * the holder has, more than 0.
 *
 * Holders are found on the chain: on Ethereum the token's pair with WETH on Uniswap V2, and on every chain who was sent
 * the token of late (its Transfer events). A token is called unsendable only when each holder tried refuses; one with
 * no holder found, or when the RPC does not answer, is not (`untried`), and is named in the output: quiet tokens of the
 * chains with fast blocks, whose public RPCs look only a little way back.
 */
import { encodeFunctionData, encodePacked, erc20Abi, getCreate2Address, keccak256, parseAbiItem } from 'viem';

const V2_FACTORY = '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f';
const V2_PAIR_CODE = '0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f';
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
/** Where it would go: an address with nothing at it, made for this (the last 20 bytes of a hash), and no holder. */
const TO = `0x${keccak256('0x657468706179').slice(-40)}`;
/** Holders tried for each token, and how far back its transfers are looked for: the few newest blocks first. */
const HOLDERS = 3;
const SPANS = [100n, 9_000n];

const v2Pair = (token) => {
  const [a, b] = token.toLowerCase() < WETH.toLowerCase() ? [token, WETH] : [WETH, token];
  return getCreate2Address({ from: V2_FACTORY, salt: keccak256(encodePacked(['address', 'address'], [a, b])), bytecodeHash: V2_PAIR_CODE });
};

/** The contract refused, as against an RPC that did not answer. */
function refusal(e) {
  const names = [];
  e?.walk?.((x) => (names.push(x.name), false));
  const text = String(e?.shortMessage ?? e?.message ?? e).replace(/\s+/g, ' ');
  const refused = names.includes('ExecutionRevertedError') || /revert|invalid opcode|out of gas/i.test(`${text} ${e?.details ?? ''}`);
  return refused ? text.slice(0, 120) : null;
}

/** Who was sent the token of late, newest first. */
async function receivers(client, token, newest) {
  for (const span of SPANS) {
    const logs = await client.getLogs({ address: token, event: TRANSFER, fromBlock: newest > span ? newest - span : 0n, toBlock: newest }).catch(() => []);
    const to = [...new Set(logs.reverse().map((l) => l.args.to).filter((a) => a && !/^0x0{36}/.test(a)))].slice(0, 12);
    if (to.length) return to;
  }
  return [];
}

/**
 * Tries each token (`{ address, symbol }`). Returns `refused`, the reason by address for each that no holder tried can
 * send, and `untried`, the addresses for which there is no answer. `pool(items, width, work)` runs the work.
 */
export async function cannotBeSent(client, tokens, pool) {
  const newest = await client.getBlockNumber();
  const refused = new Map();
  const untried = [];
  await pool(tokens, 6, async ({ address }) => {
    const said = [];
    const tried = new Set();
    const tryFrom = async (holder) => {
      if (tried.size >= HOLDERS || tried.has(holder) || holder === TO) return null;
      const held = await client.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [holder] }).catch(() => 0n);
      if (!held) return null;
      tried.add(holder);
      const amount = held / 1000n || 1n;
      try {
        const { data } = await client.call({ account: holder, to: address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [TO, amount] }) });
        // Old tokens answer nothing (USDT); one that answers false has not sent.
        if (data && /^0x0{64}$/.test(data)) said.push('transfer answers false');
        else return true;
      } catch (e) {
        const why = refusal(e);
        if (why) said.push(why);
      }
      return false;
    };
    if (client.chain.id === 1 && address !== WETH && (await tryFrom(v2Pair(address)))) return;
    for (const holder of await receivers(client, address, newest)) if (await tryFrom(holder)) return;
    // Every holder tried refused: it cannot be sent. An RPC that failed for one of them leaves it open.
    if (said.length && said.length === tried.size) refused.set(address, `${said[0]} (${said.length} holder${said.length > 1 ? 's' : ''} tried)`);
    else untried.push(address);
  });
  return { refused, untried };
}
