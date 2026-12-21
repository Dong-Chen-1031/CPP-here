import { ZSTDDecoder } from "zstddec/stream";

// A third smaller than gzip; DecompressionStream has no zstd.
const decoder = new ZSTDDecoder();
const INPUT_CHUNK = 1 << 16;
// On corrupt data zstddec yields nothing, forever.
const MAX_EMPTY_READS = 1 << 10;

/** `response`'s zstd-compressed body, decompressed as it is read. */
export async function unzstd(response: Response): Promise<Response> {
    const [buffer] = await Promise.all([
        response.arrayBuffer(),
        decoder.init(),
    ]);
    const bytes = new Uint8Array(buffer);
    const parts = decoder.decodeStreaming(
        (function* () {
            for (let at = 0; at < bytes.length; at += INPUT_CHUNK)
                yield bytes.subarray(at, at + INPUT_CHUNK);
        })(),
    );
    let empty = 0;
    return new Response(
        new ReadableStream<Uint8Array>({
            // Throws on a truncated or corrupt file, which fails the read.
            pull(controller) {
                for (;;) {
                    const { done, value } = parts.next();
                    if (done) return controller.close();
                    if (value.byteLength) {
                        empty = 0;
                        return controller.enqueue(value);
                    }
                    if (++empty > MAX_EMPTY_READS)
                        throw new Error("Corrupt zstd data");
                }
            },
        }),
    );
}
