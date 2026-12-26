import { AbiDecodingZeroDataError, BaseError, HttpRequestError, RpcRequestError, TimeoutError, UnknownRpcError } from 'viem';

/** What an endpoint says when the contract itself broke off the call; any other error of a call is the endpoint's own. */
const BROKE_OFF = /revert|opcode|out of gas|stack (under|over)flow|jump/i;

/**
 * How a read of a contract failed (viem's readContract):
 * - 'not reached': nothing reached, too late, over a limit, or the endpoint's own trouble (-32603). It says nothing of
 *   the contract. viem calls every -32603 a revert, so what the endpoint wrote is looked at.
 * - 'no word': the answer was 0x. A contract without the function says so, and so does an endpoint that has not seen the
 *   contract yet. An error that is not viem's own as well.
 * - 'answered': the contract turned the call back or broke off (code 3, or the text says so), or its answer has another
 *   shape. This endpoint did answer, and what it says is no token's symbol or decimals (audit A4-L69).
 */
export function failedRead(e: unknown): 'not reached' | 'no word' | 'answered' {
  if (!(e instanceof BaseError)) return 'no word';
  if (e.walk((x) => x instanceof AbiDecodingZeroDataError)) return 'no word';
  const by = e.walk((x) => x instanceof HttpRequestError || x instanceof TimeoutError || x instanceof RpcRequestError || x instanceof UnknownRpcError);
  if (!by || (by as RpcRequestError).code === 3) return 'answered';
  return BROKE_OFF.test((by as BaseError).details ?? '') ? 'answered' : 'not reached';
}
