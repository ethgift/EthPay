import { hashTypedData } from 'viem';

import { declaredMessage } from '../../decode/decode';
import { ERR, route } from '../router';

// Public development address (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
type Fields = { name: string; type: string }[];
const typed = (fields: Fields, message: unknown, more: Record<string, Fields> = {}) => ({ domain: { name: 'Vote', chainId: 1 }, types: { Vote: fields, ...more }, primaryType: 'Vote', message });
const ask = (data: unknown) => route('eth_signTypedData_v4', [ME, data], { chainId: 1, connected: ME });
const refused = (data: unknown) => {
  expect(ask(data)).toEqual({ type: 'error', error: ERR.invalid });
  expect(ask(JSON.stringify(data))).toEqual({ type: 'error', error: ERR.invalid });
};
const b32 = `0x${'11'.repeat(32)}`;

/**
 * A4-J104 (the security review of 2026-12-23): 「署名する中身」 shows what is signed, and an object given for a text was
 * shown with its words while an empty text was signed.
 */
describe('typed data with a text or bytes that is no string (A4-J104)', () => {
  it('what the page of the attack asked for: the words shown are not what the hash holds', () => {
    const fields = [{ name: 'contents', type: 'string' }];
    const other = typed(fields, { contents: { 'I vote for': 'proposal 12', length: 0 } });
    expect(hashTypedData(other as never)).toBe(hashTypedData(typed(fields, { contents: '' }) as never));
    refused(other);
  });

  it.each([
    ['string', { length: 0 }],
    ['string', ['a']],
    ['string', 5],
    ['string', true],
    ['string', null],
    ['bytes', [1, 2]],
    ['bytes32', { length: 32 }],
    ['bytes4', 1],
  ])('%s given as %j: refused, wherever it stands', (type, value) => {
    const good = type === 'string' ? 'a' : '0x';
    refused(typed([{ name: 'a', type }], { a: value }));
    refused(typed([{ name: 'a', type: `${type}[]` }], { a: [good, value] }));
    refused(typed([{ name: 'a', type: `${type}[2][]` }], { a: [[good, good], [good, value]] }));
    refused(typed([{ name: 'in', type: 'In[]' }], { in: [{ a: good }, { a: value }] }, { In: [{ name: 'a', type }] }));
  });

  it.each<[string, Fields, unknown]>([
    ['nothing of it', [], 'I vote for proposal 12, nothing else'],
    ['its length', [{ name: 'length', type: 'uint256' }], 'I vote for proposal 12, nothing else'],
    ['its first letter', [{ name: '0', type: 'string' }], 'I vote for proposal 12, nothing else'],
    ['a number', [{ name: 'a', type: 'uint256' }], 5],
    ['a yes', [], true],
    ['a list', [{ name: 'length', type: 'uint256' }], ['a']],
    ['an empty text', [], ''],
  ])('words where a struct is declared, of which %s is signed: refused, wherever they stand (A4-J137)', (_name, fields, value) => {
    refused(typed([{ name: 'contents', type: 'Choice' }], { contents: value }, { Choice: fields }));
    refused(typed([{ name: 'contents', type: 'Choice[]' }], { contents: [value] }, { Choice: fields }));
    refused({ ...typed(fields, value) });
  });
  it('the reader of what is signed takes of such words only what the struct names (A4-J137)', () => {
    const types = (choice: Fields) => ({ Vote: [{ name: 'contents', type: 'Choice' }], Choice: choice });
    expect(declaredMessage(types([]), 'Vote', { contents: 'I vote' })).toEqual({ contents: {} });
    expect(declaredMessage(types([{ name: '0', type: 'string' }]), 'Vote', { contents: 'I vote' })).toEqual({ contents: { 0: 'I' } });
    expect(declaredMessage(types([]), 'Vote', { contents: null })).toEqual({ contents: null });
  });

  it('what is signed goes on to the sheet: texts, numbers in either form, lists, and keys that no type declares', () => {
    const fields = [
      { name: 'text', type: 'string' },
      { name: 'id', type: 'bytes32' },
      { name: 'data', type: 'bytes' },
      { name: 'n', type: 'uint256' },
      { name: 'yes', type: 'bool' },
      { name: 'who', type: 'address' },
      { name: 'more', type: 'string[]' },
      { name: 'in', type: 'In' },
    ];
    const message = { text: '', id: b32, data: '0x', n: 5, yes: true, who: ME, more: ['a', 'b'], in: { a: 'x' }, beside: { any: 1 } };
    const data = typed(fields, message, { In: [{ name: 'a', type: 'string' }] });
    expect(ask(data)).toMatchObject({ type: 'sign' });
    // A member that is not there is left to the signer, as before; and so is a type that the data does not have.
    expect(ask(typed(fields, {}))).toMatchObject({ type: 'sign' });
    expect(ask(typed([{ name: 'a', type: 'Nowhere' }], { a: 5 }))).toMatchObject({ type: 'sign' });
  });

  it('a structure that is named as a type of text is read as one', () => {
    const data = { ...typed([{ name: 'a', type: 'string' }], { a: { b: '5' } }), types: { Vote: [{ name: 'a', type: 'string' }], string: [{ name: 'b', type: 'uint256' }] } };
    expect(ask(data)).toMatchObject({ type: 'sign' });
  });

  it('one that holds itself, or has very many members, takes no long time', () => {
    const start = performance.now();
    const node: Fields = [{ name: 'l', type: 'Node' }, { name: 'r', type: 'Node' }];
    let deep: unknown = {};
    for (let i = 0; i < 400; i++) deep = { l: deep, r: {} };
    expect(ask(typed([{ name: 'n', type: 'Node' }], { n: deep }, { Node: node }))).toMatchObject({ type: 'sign' });
    const wide: Fields = Array.from({ length: 2000 }, (_, i) => ({ name: `f${i}`, type: 'uint8' }));
    ask(typed([{ name: 'n', type: 'Wide[]' }], { n: Array.from({ length: 2000 }, () => ({ f1: 1 })) }, { Wide: wide }));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
