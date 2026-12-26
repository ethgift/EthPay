/**
 * A small inflate (RFC 1951) for zlib streams (RFC 1950), after zlib's
 * reference decoder "puff". Only used to read small PNGs (a site's icon, a token's logo),
 * so it favours being short and strict over being fast: anything odd
 * throws, and the output can never grow past the size asked for.
 */

const MAX_BITS = 15;
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

type Huffman = { count: Uint16Array; symbol: Uint16Array };

function huffman(lengths: ArrayLike<number>, from: number, n: number): Huffman {
  const count = new Uint16Array(MAX_BITS + 1);
  for (let i = 0; i < n; i++) count[lengths[from + i]]++;
  const offsets = new Uint16Array(MAX_BITS + 1);
  for (let len = 1; len < MAX_BITS; len++) offsets[len + 1] = offsets[len] + count[len];
  const symbol = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const len = lengths[from + i];
    if (len !== 0) symbol[offsets[len]++] = i;
  }
  return { count, symbol };
}

let fixed: { len: Huffman; dist: Huffman } | null = null;
function fixedCodes() {
  if (!fixed) {
    const l = new Uint8Array(288);
    l.fill(8, 0, 144);
    l.fill(9, 144, 256);
    l.fill(7, 256, 280);
    l.fill(8, 280, 288);
    fixed = { len: huffman(l, 0, 288), dist: huffman(new Uint8Array(30).fill(5), 0, 30) };
  }
  return fixed;
}

/**
 * Inflates a zlib stream into exactly `size` bytes or fewer. Throws when
 * the data is damaged or would be longer than `size`. `check`, when given, is
 * called at the start of every block and every 64 KB written, and may throw to
 * stop (a time limit). At every block, because a block can write nothing: a file
 * of such blocks was read to its end on one look at the clock (audit A4-I44).
 */
export function inflateZlib(src: Uint8Array, size: number, check?: () => void): Uint8Array {
  if (src.length < 2 || (src[0] & 0x0f) !== 8 || ((src[0] << 8) | src[1]) % 31 !== 0 || src[1] & 0x20) {
    throw new Error('Not a zlib stream.');
  }
  const out = new Uint8Array(size);
  let n = 0;
  let pos = 2;
  let buf = 0;
  let cnt = 0;
  let nextCheck = 0;

  const bits = (need: number): number => {
    let val = buf;
    while (cnt < need) {
      if (pos >= src.length) throw new Error('Unexpected end of data.');
      val |= src[pos++] << cnt;
      cnt += 8;
    }
    buf = val >>> need;
    cnt -= need;
    return val & ((1 << need) - 1);
  };

  const decode = (h: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= MAX_BITS; len++) {
      code |= bits(1);
      const count = h.count[len];
      if (code - count < first) return h.symbol[index + (code - first)];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('Bad code.');
  };

  const block = (len: Huffman, dist: Huffman) => {
    for (;;) {
      if (check && n >= nextCheck) {
        check();
        nextCheck = n + 65_536;
      }
      let sym = decode(len);
      if (sym === 256) return;
      if (sym < 256) {
        if (n >= size) throw new Error('Too long.');
        out[n++] = sym;
        continue;
      }
      sym -= 257;
      if (sym >= 29) throw new Error('Bad length.');
      const length = LEN_BASE[sym] + bits(LEN_EXTRA[sym]);
      const d = decode(dist);
      if (d >= 30) throw new Error('Bad distance.');
      const distance = DIST_BASE[d] + bits(DIST_EXTRA[d]);
      if (distance > n) throw new Error('Distance too far back.');
      if (n + length > size) throw new Error('Too long.');
      for (let i = 0; i < length; i++, n++) out[n] = out[n - distance];
    }
  };

  let last = 0;
  do {
    check?.();
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      buf = 0;
      cnt = 0;
      if (pos + 4 > src.length) throw new Error('Unexpected end of data.');
      const len = src[pos] | (src[pos + 1] << 8);
      if ((len ^ 0xffff) !== (src[pos + 2] | (src[pos + 3] << 8))) throw new Error('Bad stored block.');
      pos += 4;
      if (pos + len > src.length) throw new Error('Unexpected end of data.');
      if (n + len > size) throw new Error('Too long.');
      out.set(src.subarray(pos, pos + len), n);
      n += len;
      pos += len;
    } else if (type === 1) {
      const f = fixedCodes();
      block(f.len, f.dist);
    } else if (type === 2) {
      const nlen = bits(5) + 257;
      const ndist = bits(5) + 1;
      const ncode = bits(4) + 4;
      if (nlen > 286 || ndist > 30) throw new Error('Bad counts.');
      const lengths = new Uint8Array(nlen + ndist);
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < ncode; i++) codeLengths[CODE_ORDER[i]] = bits(3);
      const lencode = huffman(codeLengths, 0, 19);
      let index = 0;
      while (index < nlen + ndist) {
        let sym = decode(lencode);
        if (sym < 16) {
          lengths[index++] = sym;
          continue;
        }
        let len = 0;
        if (sym === 16) {
          if (index === 0) throw new Error('No last length.');
          len = lengths[index - 1];
          sym = 3 + bits(2);
        } else if (sym === 17) sym = 3 + bits(3);
        else sym = 11 + bits(7);
        if (index + sym > nlen + ndist) throw new Error('Too many lengths.');
        while (sym--) lengths[index++] = len;
      }
      if (lengths[256] === 0) throw new Error('No end code.');
      block(huffman(lengths, 0, nlen), huffman(lengths, nlen, ndist));
    } else {
      throw new Error('Bad block type.');
    }
  } while (!last);

  return n === size ? out : out.subarray(0, n);
}
