/**
 * Since the owner's decision D27 of 2026-12-25 an allowance by a signature goes by the choice in Settings as one by a
 * transaction does, so an amount that the sheet says can go with the swipe alone. The app says one only where that is what
 * would be signed: the standards' own fields, of the signer's own money. Anything else with such a name is a signature whose
 * content it cannot tell, red and always confirmed. (What the listed tokens hash was looked at on chain: one of the first
 * two, but for KP3R.)
 */
import { getAddress, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { alwaysAsked } from '@/core/provider/authPolicy';
import { ME, PERMIT2, SOON, typesOf, type Own } from '@/test/signatures';

import { decodeTypedData, riskOf, type Decoded } from '../decode';

// Public addresses, public contracts and made-up ones, no real funds.
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const KP3R = getAddress('0x1cEB5cB57C4D4E2b2433641b95Dd330A33185A44');

type Field = { name: string; type: string };
type Types = Record<string, Field[]>;
const until = SOON.toString();
const row = { token: USDC, amount: '5' };
const lasting = { ...row, expiration: until, nonce: '0' };
const FORMS: Record<Own, Record<string, unknown>> = {
  Permit: { owner: ME, spender: THIEF, value: '5', nonce: '0', deadline: until },
  DaiPermit: { holder: ME, spender: THIEF, nonce: '0', expiry: until, allowed: true },
  PermitSingle: { details: lasting, spender: THIEF, sigDeadline: until },
  PermitBatch: { details: [lasting], spender: THIEF, sigDeadline: until },
  PermitTransferFrom: { permitted: row, spender: THIEF, nonce: '0', deadline: until },
  PermitBatchTransferFrom: { permitted: [row], spender: THIEF, nonce: '0', deadline: until },
  PermitWitnessTransferFrom: { permitted: row, spender: THIEF, nonce: '0', deadline: until, witness: { info: `0x${'07'.repeat(32)}` } },
  PermitBatchWitnessTransferFrom: { permitted: [row], spender: THIEF, nonce: '0', deadline: until, witness: { info: `0x${'07'.repeat(32)}` } },
};
const forms = Object.keys(FORMS) as Own[];
const primaryOf = (form: Own) => (form === 'DaiPermit' ? 'Permit' : form);
const typed = (form: Own, types: Types = typesOf(form), message: Record<string, unknown> = FORMS[form], at?: Hex) => ({
  types,
  primaryType: primaryOf(form),
  domain: { name: 'X', version: '1', chainId: 1, verifyingContract: at ?? (form.endsWith('Permit') ? USDC : PERMIT2) },
  message,
});
const read = (...asked: Parameters<typeof typed>): Decoded => decodeTypedData(typed(...asked), { self: ME });
/** Whether of its types or of its rows the app cannot make anything: red, and always confirmed. */
const unknown = (d: Decoded, form: string) => expect([form, d.kind === 'typed-data' || d.kind === 'raw-message', riskOf(d), alwaysAsked(d)]).toEqual([form, true, 'danger', 'unknown']);

describe('an allowance by a signature is read in the standards’ own fields', () => {
  it.each(forms)('%s', (form) => {
    const d = read(form);
    expect(d).toMatchObject({ kind: 'permit', spender: THIEF, token: USDC, amount: form === 'DaiPermit' ? 2n ** 256n - 1n : 5n });
    expect(alwaysAsked(d)).toBe(form === 'DaiPermit' ? 'unlimited' : form.includes('Witness') ? 'unknown' : null);
  });

  it('KP3R’s, which has its numbers written uint, is none of them: the app’s own library does not sign it either', async () => {
    const uint: Types = { Permit: typesOf('Permit').Permit.map((f) => (f.type === 'uint256' ? { ...f, type: 'uint' } : f)) };
    unknown(read('Permit', uint, FORMS.Permit, KP3R), 'uint');
    await expect(privateKeyToAccount(`0x${'11'.repeat(32)}`).signTypedData(typed('Permit', uint, FORMS.Permit, KP3R) as never)).rejects.toThrow('Type "uint" is not a valid EIP-712 type.');
  });

  it.each(forms)('%s, of any other fields: none that the app can tell', (form) => {
    const own = typesOf(form);
    const primary = primaryOf(form);
    // (The type of what an order adds may be anything.)
    for (const name of Object.keys(own).filter((n) => n !== 'Order')) {
      const fields = own[name];
      const last = fields.length - 1;
      const extra = { name: 'more', type: 'uint256' };
      const changed: [string, Field[]][] = [
        ['one more', [...fields, extra]],
        ['one more in front', [extra, ...fields]],
        ['the last left out', fields.slice(0, last).filter((f) => f.type !== 'Order')],
        ['the first left out', fields.slice(1)],
        ['two in the other order', [fields[1], fields[0], ...fields.slice(2)]],
        ['one twice', [...fields, fields[0]]],
        ['another name', fields.map((f, i) => (i === 1 ? { ...f, name: `${f.name}s` } : f))],
        ['another type', fields.map((f, i) => (i === 1 ? { ...f, type: f.type === 'address' ? 'uint160' : 'uint128' } : f))],
        ['none', []],
      ];
      for (const [how, list] of changed) unknown(read(form, { ...own, [name]: list }), `${form}.${name}: ${how}`);
      const { [name]: _, ...without } = own;
      unknown(read(form, without), `${form} without ${name}`);
    }
    // Under a name of the site's own it is any typed data.
    unknown(decodeTypedData({ ...typed(form), primaryType: 'Login', types: { ...own, Login: own[primary] } }, { self: ME }), form);
  });

  it('what an order adds may have any name and any type: the app does not read it, and says so', () => {
    const own = typesOf('PermitWitnessTransferFrom');
    const { witness, ...rest } = FORMS.PermitWitnessTransferFrom;
    const types = { ...own, PermitWitnessTransferFrom: [...own.PermitWitnessTransferFrom.slice(0, 4), { name: 'slippageAndActions', type: 'Order' }] };
    expect(read('PermitWitnessTransferFrom', types, { ...rest, slippageAndActions: witness })).toMatchObject({ kind: 'permit', witness: true, amount: 5n });
  });

  it('Permit2’s transfers name who may take it: with nobody there it is none of theirs', () => {
    for (const form of forms.filter((x) => x.includes('Transfer'))) {
      const { spender: _, ...rest } = FORMS[form];
      const types = { ...typesOf(form), [form]: typesOf(form)[form].filter((f) => f.name !== 'spender') };
      unknown(read(form, types, rest), form);
      unknown(read(form, typesOf(form), rest), form);
    }
  });
});

describe('of the signer’s own money', () => {
  it.each(['Permit', 'DaiPermit'] as const)('%s for what somebody else has: not an ordinary request, and none that the app can tell', (form) => {
    const whose = form === 'Permit' ? 'owner' : 'holder';
    unknown(read(form, undefined, { ...FORMS[form], [whose]: THIEF }), form);
    unknown(read(form, undefined, { ...FORMS[form], [whose]: undefined }), form);
    // Written in small letters it is the same owner; and where the app does not say who signs, it is read as it is.
    expect(read(form, undefined, { ...FORMS[form], [whose]: ME.toLowerCase() }).kind).toBe('permit');
    expect(decodeTypedData(typed(form, undefined, { ...FORMS[form], [whose]: THIEF })).kind).toBe('permit');
  });
});
