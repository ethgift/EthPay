/** Multicalls in multicalls (audit A4-L52): how many calls are read, and when the whole is not read. */
import { encodeFunctionData, parseAbi, type Hex } from 'viem';

import { callCount, decodeTransaction, riskOf } from '../decode';

const TO = '0x4444444444444444444444444444444444444444';
const abi = parseAbi(['function multicall(bytes[] data)']);
const multi = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
const some = (n: number): Hex[] => Array.from({ length: n }, () => '0x12345678');
const read = (data: Hex) => decodeTransaction({ to: TO, data });

describe('A4-L52', () => {
  it('counts the calls all the way in', () => {
    expect(callCount(read(multi([...some(2), multi(some(3))])))).toBe(5);
    expect(callCount(read('0x12345678'))).toBe(1);
  });

  it('64 lines are read (a multicall inside is a line too), one more is red and not read', () => {
    expect(read(multi([multi(some(31)), multi(some(31))]))).toMatchObject({ kind: 'batch' });
    const more = read(multi([multi(some(32)), multi(some(31))]));
    expect(more).toEqual({ kind: 'contract-call', to: TO, value: 0n, selector: '0xac9650d8', redFlag: 'unreadable' });
    expect(riskOf(more)).toBe('danger');
  });

  it('a third level is not read, and makes the whole red', () => {
    const deep = read(multi([multi([multi(some(1))])]));
    expect(deep).toMatchObject({ kind: 'batch', calls: [{ kind: 'batch', calls: [{ redFlag: 'unreadable' }] }] });
    expect(riskOf(deep)).toBe('danger');
  });
});
