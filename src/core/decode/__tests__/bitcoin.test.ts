import { bitcoinAddress } from '../bitcoin';

/** Audit A4-J172: the script a call names, as the address the owner's bitcoin wallet shows. */
it.each([
  // The examples of BIP 173 (a key, a script) and of BIP 350 and 341 (Taproot).
  ['0x0014751e76e8199196d454941c45d1b3a323f1433bd6', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'],
  ['0x00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262', 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'],
  ['0x512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'],
  ['0x5120A60869F0DBCF1DC659C9CECBAF8050135EA9E8CDC487053F1DC6880949DC684C', 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'],
] as const)('%s is %s', (script, address) => {
  expect(bitcoinAddress(script)).toBe(address);
});

it.each(['0x', '0x0014', `0x0014${'ab'.repeat(19)}`, `0x0014${'ab'.repeat(21)}`, `0x5120${'ab'.repeat(20)}`, `0x5220${'ab'.repeat(32)}`, `0x76a914${'ab'.repeat(20)}88ac`, `0x${'ab'.repeat(20)}`] as const)(
  '%s is none that is read',
  (script) => {
    expect(bitcoinAddress(script)).toBeNull();
  },
);
