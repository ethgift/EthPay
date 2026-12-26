/**
 * Node's zlib for the tests here (the project has no Node typings, and the
 * app itself never uses it).
 */
type Zlib = {
  deflateSync(data: Uint8Array, options?: { level?: number; strategy?: number }): Uint8Array;
  constants: { Z_FIXED: number };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports -- test helper, see above
const zlib = require('zlib') as Zlib;

export const deflateSync = zlib.deflateSync;
export const Z_FIXED = zlib.constants.Z_FIXED;
