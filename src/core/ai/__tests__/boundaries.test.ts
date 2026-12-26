// (The project has no type definitions for Node's own modules: these two are named here as far as they are used.)
const { readdirSync, readFileSync, statSync } = jest.requireActual('fs') as {
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
};
const join = (...parts: string[]) => {
  const out: string[] = [];
  for (const part of parts.join('/').split('/')) {
    if (part === '..') out.pop();
    else if (part !== '.') out.push(part);
  }
  return out.join('/');
};
const here = expect.getState().testPath!.replace(/\/[^/]+$/, '');

/**
 * What the AI layer and the recipe code may reach, checked on the source
 * itself: they import nothing that holds keys, signs or sends. (The tests
 * of what the tools do are elsewhere; this one is about what they could
 * do.)
 */
const SRC = join(here, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === '__fixtures__' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}
const imports = (file: string) => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+'([^']+)'/g)].map((m) => m[1]);

/** Modules that hold the wallet's keys, sign, send, or keep secrets. */
const FORBIDDEN = [/^@\/core\/vault/, /^@\/core\/wallet/, /^@\/core\/accounts/, /^@\/core\/tokens\/transfer/, /^@\/wallet\//, /^viem\/accounts/, /^expo-secure-store/, /^expo-local-authentication/, /^@scure\/bip32/];
/** Words of signing and sending that have no business in these files. */
const WORDS = /\b(signTransaction|signMessage|signTypedData|sendRawTransaction|sendTransaction|privateKeyToAccount|withSigningKey|signAndSend|mnemonicToSeed)\b/;

describe('the AI layer', () => {
  const files = sources(join(SRC, 'core/ai'));

  it('imports nothing from outside itself', () => {
    expect(files.length).toBeGreaterThan(4);
    for (const f of files) for (const from of imports(f)) expect([f.replace(SRC, ''), from.startsWith('./')]).toEqual([f.replace(SRC, ''), true]);
  });

  it('has no word of signing or sending in it', () => {
    for (const f of files) expect([f.replace(SRC, ''), WORDS.test(readFileSync(f, 'utf8'))]).toEqual([f.replace(SRC, ''), false]);
  });
});

describe('the recipe code and the AI\'s tools', () => {
  const files = sources(join(SRC, 'core/extensions'));

  it('import nothing that holds keys, signs or sends', () => {
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) for (const from of imports(f)) expect([f.replace(SRC, ''), from, FORBIDDEN.some((re) => re.test(from))]).toEqual([f.replace(SRC, ''), from, false]);
  });

  it('have no word of signing or sending in them', () => {
    for (const f of files) expect([f.replace(SRC, ''), WORDS.test(readFileSync(f, 'utf8'))]).toEqual([f.replace(SRC, ''), false]);
  });

  it('the tools are given two ways to the chain and no more: a read, and a trial', () => {
    const tools = readFileSync(join(SRC, 'core/extensions/aiTools.ts'), 'utf8');
    const used = new Set([...tools.matchAll(/deps\.(\w+)/g)].map((m) => m[1]));
    // (onDraft and onTrial only hand results to the owner's screen; others names the addresses to keep from the AI, A4-L33.)
    expect([...used].sort()).toEqual(['book', 'current', 'mayTry', 'now', 'onDraft', 'onTrial', 'others', 'read', 'self', 'simulate']);
  });
});

describe('the conversation', () => {
  it('reaches the wallet for the AI\'s key and for reading the chain, and for nothing that signs', () => {
    const chat = readFileSync(join(SRC, 'wallet/chatSession.ts'), 'utf8');
    expect(WORDS.test(chat)).toBe(false);
    expect(imports(join(SRC, 'wallet/chatSession.ts')).filter((from) => from.startsWith('./'))).toEqual(['./aiClient', './aiKeys', './chainState', './WalletProvider']);
    // Of the wallet only the list of addresses, to keep the other accounts from the AI (audit A4-L33): never what signs.
    expect(/import \{([^}]*)\} from '\.\/WalletProvider'/.exec(chat)?.[1].trim()).toBe('getAccountsStore');
  });
});
