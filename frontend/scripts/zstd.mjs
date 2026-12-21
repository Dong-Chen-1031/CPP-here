// zstd for the files the browser decompresses with src/compiler/zstd.ts.
import zlib from "node:zlib";
import { promisify } from "node:util";

const { constants } = zlib;

export const COMPRESSED_SUFFIX = ".zst.bin";

/** No `+` in the name: Cloudflare redirects such URLs to their %2B form. */
export const pchFile = (std) =>
    std.replaceAll("+", "x") + ".pch" + COMPRESSED_SUFFIX;

// The decoder keeps a window's worth of memory (16 MB) for the worker's life.
export function zstd(bytes) {
    if (!zlib.zstdCompress)
        throw Error("Compressing the toolchain needs Node 22.15 or newer.");
    return promisify(zlib.zstdCompress)(bytes, {
        params: {
            [constants.ZSTD_c_compressionLevel]: 22,
            [constants.ZSTD_c_windowLog]: 24,
            [constants.ZSTD_c_checksumFlag]: 1,
        },
        pledgedSrcSize: bytes.length,
    });
}
