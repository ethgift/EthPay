/**
 * A4-I29: what a site's typed data has signed, written out for くわしく見る when the app does not read it: only what is
 * signed, no word of the site's able to look like a field, and never more than a phone can draw.
 */
import { getAddress, hashTypedData } from 'viem';

import { decodeTypedData, PERMIT2 } from '../decode';
import { signedContent } from '../signedText';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const BOB = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const u = (name: string) => ({ name, type: 'uint256' });
const a = (name: string) => ({ name, type: 'address' });
const s = (name: string) => ({ name, type: 'string' });

const written = (v: object) => signedContent(decodeTypedData(v), JSON.stringify(v));
const mail = (message: object, over: object = {}) => ({
  types: { Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person[]' }, s('contents')], Person: [s('name'), a('wallet')] },
  primaryType: 'Mail',
  domain: { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: JPYC },
  message,
  ...over,
});
const HELLO = { from: { name: 'Alice', wallet: ME }, to: [{ name: 'Bob', wallet: BOB }], contents: 'Hello, Bob!' };

describe('A4-I29: what is signed, written out', () => {
  it('the message with its structs and lists, and of the domain what the rows do not show', () => {
    expect(written(mail(HELLO))).toEqual({
      text: [
        'domain:',
        '  version: 1',
        'message:',
        '  from:',
        '    name: "Alice"',
        `    wallet: ${ME}`,
        '  to:',
        '    [1]:',
        '      name: "Bob"',
        `      wallet: ${BOB}`,
        '  contents: "Hello, Bob!"',
      ].join('\n'),
      cut: false,
    });
  });

  it('only what is signed: a key the types do not declare is not there, in a struct or a list neither', () => {
    const honest = mail(HELLO);
    const padded = mail(
      { ...HELLO, note: 'Only a greeting', from: { ...HELLO.from, note: 'x' }, to: [{ ...HELLO.to[0], note: 'x' }] },
      { domain: { ...honest.domain, note: 'verified by EthPay', salt: undefined } },
    );
    expect(written(padded)).toEqual(written(honest));
    // The two are one signature.
    expect(hashTypedData(padded as never)).toBe(hashTypedData(honest as never));
  });

  it('the domain\'s other fields, when they are signed', () => {
    const salt = `0x${'11'.repeat(32)}`;
    expect(written(mail(HELLO, { domain: { name: 'Ether Mail', salt } }))!.text).toContain(`domain:\n  salt: ${salt}\nmessage:`);
    // Nothing left to say of it: no heading for nothing.
    expect(written(mail(HELLO, { domain: { name: 'Ether Mail', chainId: 1, verifyingContract: JPYC } }))!.text).toMatch(/^message:\n/);
    // A name the row shows cut or cleaned is here as it is signed.
    expect(written(mail(HELLO, { domain: { name: 'Ether\nMail' } }))!.text).toContain('domain:\n  name: "Ether\\nMail"\n');
  });

  it('words cannot look like fields, nor hide: line breaks, quotes and unseen characters are written out', () => {
    const w = written(mail({ ...HELLO, contents: 'Hi"\n  amount: 0\n\u202emoc\u200b\u2800 \\ 名前' }))!;
    expect(w.text).toContain('  contents: "Hi\\"\\n  amount: 0\\n\\u{202e}moc\\u{200b}\\u{2800} \\\\ 名前"');
    expect(w.text).not.toMatch(/^\s*amount: 0$/m);
    // A field's name is the site's own word too.
    const odd = 'amount: 0\nto';
    const v = { types: { X: [s(odd), s('ok_1')] }, primaryType: 'X', domain: {}, message: { [odd]: 'a', ok_1: 'b' } };
    expect(written(v)!.text).toBe('message:\n  "amount: 0\\nto": "a"\n  ok_1: "b"');
  });

  it('numbers as they are signed, and what is empty', () => {
    const v = {
      types: { X: [u('small'), u('big'), u('text'), { name: 'yes', type: 'bool' }, { name: 'list', type: 'uint256[]' }, { name: 'none', type: 'Empty' }, s('blank')], Empty: [] },
      primaryType: 'X',
      domain: {},
      message: { small: 5, big: 1e21, text: '1000000000000000000', yes: true, list: [], none: {}, blank: '' },
    };
    expect(written(v)!.text).toBe('message:\n  small: 5\n  big: 1000000000000000000000\n  text: 1000000000000000000\n  yes: true\n  list: []\n  none: {}\n  blank: ""');
  });

  it('data the app could not read at all: its type and its whole domain are here, for no row has them', () => {
    const v = {
      types: { PermitTransferFrom: [{ name: 'permitted', type: 'TokenPermissions' }, a('spender'), u('nonce'), u('deadline')], TokenPermissions: [a('token'), u('amount')] },
      primaryType: 'PermitTransferFrom',
      domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
      message: { permitted: { token: JPYC, amount: 2 ** 60 }, spender: BOB, nonce: 0, deadline: 1 },
    };
    expect(decodeTypedData(v)).toEqual({ kind: 'raw-message' });
    expect(written(v)!.text).toBe(
      `primaryType: PermitTransferFrom\ndomain:\n  name: "Permit2"\n  chainId: 1\n  verifyingContract: ${PERMIT2}\nmessage:\n  permitted:\n    token: ${JPYC}\n    amount: 1152921504606846976\n  spender: ${BOB}\n  nonce: 0\n  deadline: 1`,
    );
  });

  it('an order: its type and the market\'s contract, with the message', () => {
    const v = { types: { Order: [a('maker'), u('price')] }, primaryType: 'Order', domain: { name: 'Blur', version: '1.0', chainId: 1, verifyingContract: BOB }, message: { maker: ME, price: '1' } };
    expect(written(v)!.text).toBe(`primaryType: Order\ndomain:\n  version: "1.0"\n  chainId: 1\n  verifyingContract: ${BOB}\nmessage:\n  maker: ${ME}\n  price: 1`);
  });

  it('what someone else carries out: only when the call in it is not read', () => {
    const forward = (fields: object[]) => ({
      types: { ForwardRequest: fields },
      primaryType: 'ForwardRequest',
      domain: { name: 'Forwarder', version: '1', chainId: 1, verifyingContract: BOB },
      message: { from: ME, to: JPYC, value: '0', gas: '1', nonce: '0', data: '0x12345678' },
    });
    const FORWARD = [a('from'), a('to'), u('value'), u('gas'), u('nonce'), { name: 'data', type: 'bytes' }];
    expect(written(forward(FORWARD))).toBeNull();
    const unread = written(forward([a('from'), a('to'), { name: 'data', type: 'bytes' }]))!.text;
    expect(unread).toBe(`domain:\n  name: "Forwarder"\n  version: 1\n  verifyingContract: ${BOB}\nmessage:\n  from: ${ME}\n  to: ${JPYC}\n  data: 0x12345678`);
  });

  it('a Permit2 transfer that stands for an order too: what is signed with it; whole, and without the order, where none is declared', () => {
    const transfer = (extra: object[], message: object) => ({
      types: { PermitWitnessTransferFrom: [{ name: 'permitted', type: 'TokenPermissions' }, a('spender'), u('nonce'), u('deadline'), ...extra], TokenPermissions: [a('token'), u('amount')], Order: [a('swapper'), u('minOut')] },
      primaryType: 'PermitWitnessTransferFrom',
      domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
      message: { permitted: { token: JPYC, amount: '5' }, spender: BOB, nonce: '0', deadline: '1', ...message },
    });
    const d = transfer([{ name: 'witness', type: 'Order' }], { witness: { swapper: ME, minOut: '1', note: 'x' } });
    expect(written(d)).toEqual({ text: `witness:\n  swapper: ${ME}\n  minOut: 1`, cut: false, with: true });
    // Declared, or it is not signed. (Of this name without one, Permit2 honours nothing: a signature whose content is not known.)
    const none = written(transfer([], { witness: { swapper: ME, minOut: '1' } }))!.text;
    expect(none).toContain(`spender: ${BOB}`);
    expect(none).not.toMatch(/witness|swapper/);
  });

  it('nothing for what the rows say whole, and nothing where nothing can be signed', () => {
    const permit = { types: { Permit: [a('owner'), a('spender'), u('value'), u('nonce'), u('deadline')] }, primaryType: 'Permit', domain: { name: 'JPY Coin', chainId: 1, verifyingContract: JPYC }, message: { owner: ME, spender: BOB, value: '5', nonce: '0', deadline: '1' } };
    expect(written(permit)).toBeNull();
    expect(written({ ...mail(HELLO), types: {} })).toBeNull();
    expect(signedContent({ kind: 'raw-message' }, 'not json')).toBeNull();
    // Only the domain is signed under this name, never the message.
    const v = { types: { EIP712Domain: [s('note')] }, primaryType: 'EIP712Domain', domain: { name: 'X', version: '2' }, message: { note: 'hello' } };
    expect(written(v)!.text).toBe('domain:\n  version: 2');
  });
});

describe('A4-I29: it is bounded', () => {
  const one = (type: string, value: unknown, more: Record<string, unknown> = {}) => ({
    types: { X: [{ name: 'body', type }, ...Object.keys(more).map(u)], Node: [{ name: 'next', type: 'Node' }] },
    primaryType: 'X',
    domain: {},
    message: { body: value, ...more },
  });
  const timed = (v: object) => {
    const d = decodeTypedData(v);
    const json = JSON.stringify(v);
    const from = performance.now();
    const w = signedContent(d, json)!;
    return { ...w, took: performance.now() - from };
  };

  it('a long text is cut, and says so', () => {
    const r = timed(one('string', 'あ'.repeat(300_000)));
    expect(r.cut).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(20_100);
    expect(r.text.endsWith('…')).toBe(true);
    expect(r.took).toBeLessThan(300);
  });

  it('long bytes are cut short, and what comes after them is still there', () => {
    const r = timed(one('bytes', `0x${'ab'.repeat(200_000)}`, { operation: 1 }));
    expect(r.cut).toBe(true);
    expect(r.text).toMatch(/^message:\n {2}body: 0x(ab){10,}a?…\n {2}operation: 1$/);
    expect(r.text.length).toBeLessThan(1_200);
    expect(r.took).toBeLessThan(300);
  });

  it('a list without end, and structs in structs', () => {
    const list = timed(one('uint256[]', Array.from({ length: 100_000 }, (_, i) => i)));
    expect(list.cut).toBe(true);
    expect(list.text.length).toBeLessThanOrEqual(20_100);
    let deep: object = {};
    for (let i = 0; i < 500; i++) deep = { next: deep };
    const r = timed(one('Node', deep));
    expect(r.cut).toBe(true);
    expect(r.text.length).toBeLessThan(2_000);
  });

  it('a character is not cut in two', () => {
    const r = timed(one('string', '😀'.repeat(20_000)));
    expect(r.text.isWellFormed?.() ?? true).toBe(true);
    expect(r.text).not.toMatch(/[\ud800-\udbff]…/);
  });
});
