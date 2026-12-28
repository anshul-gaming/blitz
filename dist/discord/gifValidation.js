export const MIN_HORIZONTAL_GIF_WIDTH = 320;
export const RECOMMENDED_GIF_WIDTH = 400;
export const MIN_RECOMMENDED_ASPECT = 1.3;
const MAX_PROBE_BYTES = 65_536;
export function parseImageDimensions(buf) {
    if (buf.length >= 10) {
        const hdr = buf.subarray(0, 6).toString('ascii');
        if (hdr === 'GIF87a' || hdr === 'GIF89a') {
            const width = buf.readUInt16LE(6);
            const height = buf.readUInt16LE(8);
            return width > 0 && height > 0 ? { width, height } : null;
        }
    }
    if (buf.length >= 24 &&
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        return width > 0 && height > 0 ? { width, height } : null;
    }
    if (buf.length >= 30 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP') {
        const chunk = buf.subarray(12, 16).toString('ascii');
        if (chunk === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
            const width = buf.readUInt16LE(26) & 0x3fff;
            const height = buf.readUInt16LE(28) & 0x3fff;
            return width > 0 && height > 0 ? { width, height } : null;
        }
        if (chunk === 'VP8L' && buf[20] === 0x2f) {
            const bits = buf.readUInt32LE(21);
            const width = (bits & 0x3fff) + 1;
            const height = ((bits >> 14) & 0x3fff) + 1;
            return width > 0 && height > 0 ? { width, height } : null;
        }
        if (chunk === 'VP8X') {
            const width = 1 + buf.readUIntLE(24, 3);
            const height = 1 + buf.readUIntLE(27, 3);
            return width > 0 && height > 0 ? { width, height } : null;
        }
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
        return parseJpegDimensions(buf);
    }
    return null;
}
function parseJpegDimensions(buf) {
    let offset = 2;
    while (offset < buf.length) {
        if (buf[offset] !== 0xff)
            break;
        while (offset < buf.length && buf[offset] === 0xff)
            offset++;
        if (offset >= buf.length)
            break;
        const marker = buf[offset++];
        if (marker === 0xd9 || marker === 0xda)
            break;
        if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8))
            continue;
        if (offset + 2 > buf.length)
            break;
        const segLen = buf.readUInt16BE(offset);
        if (segLen < 2)
            break;
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof && offset + 7 <= buf.length) {
            const height = buf.readUInt16BE(offset + 3);
            const width = buf.readUInt16BE(offset + 5);
            return width > 0 && height > 0 ? { width, height } : null;
        }
        offset += segLen;
    }
    return null;
}
export async function probeRemoteImageDimensions(url, fetchImpl = fetch, knownDims) {
    if (knownDims?.width && knownDims?.height && knownDims.width > 0 && knownDims.height > 0) {
        return { width: knownDims.width, height: knownDims.height };
    }
    try {
        const res = await fetchImpl(url, {
            headers: { Range: `bytes=0-${MAX_PROBE_BYTES - 1}`, 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok)
            return null;
        if (!res.body) {
            const buf = Buffer.from(await res.arrayBuffer());
            return parseImageDimensions(buf);
        }
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            while (total < MAX_PROBE_BYTES) {
                const { done, value } = await reader.read();
                if (done || !value)
                    break;
                chunks.push(value);
                total += value.byteLength;
                const dims = parseImageDimensions(Buffer.concat(chunks));
                if (dims)
                    return dims;
            }
        }
        finally {
            await reader.cancel().catch(() => { });
        }
        return parseImageDimensions(Buffer.concat(chunks));
    }
    catch {
        return null;
    }
}
export function evaluateHorizontalGif(dims) {
    if (!dims) {
        return {
            ok: true,
            dims: null,
            warning: '⚠️ Could not verify GIF dimensions automatically — double-check it is horizontal without empty side space.',
        };
    }
    const { width, height } = dims;
    if (width < height) {
        return {
            ok: false,
            dims,
            reason: `❌ **Rejected (${width}×${height}):** Vertical/portrait GIFs leave empty side space in embeds. Upload or paste a **horizontal (landscape, width > height, min ${MIN_HORIZONTAL_GIF_WIDTH}px wide)** GIF.`,
        };
    }
    if (width === height) {
        return {
            ok: false,
            dims,
            reason: `❌ **Rejected (${width}×${height}):** Square (1:1) GIFs leave empty space on horizontal embeds. Upload or paste a **landscape (width > height, min ${MIN_HORIZONTAL_GIF_WIDTH}px wide)** GIF.`,
        };
    }
    if (width < MIN_HORIZONTAL_GIF_WIDTH) {
        return {
            ok: false,
            dims,
            reason: `❌ **Rejected (${width}×${height}):** GIF is too small (< ${MIN_HORIZONTAL_GIF_WIDTH}px wide) and renders as a tiny box with empty space. Use a wider horizontal GIF (**${RECOMMENDED_GIF_WIDTH}px+ wide**, 16:9 recommended).`,
        };
    }
    const ratio = width / height;
    if (width < RECOMMENDED_GIF_WIDTH || ratio < MIN_RECOMMENDED_ASPECT) {
        return {
            ok: true,
            dims,
            warning: `⚠️ **Note (${width}×${height}):** Saved, though wider **16:9 (${RECOMMENDED_GIF_WIDTH}px+ wide)** GIFs fill embeds best without side/vertical gaps.`,
        };
    }
    return { ok: true, dims };
}
export async function validateHorizontalGifUrl(url, fetchImpl = fetch, knownDims) {
    const dims = await probeRemoteImageDimensions(url, fetchImpl, knownDims);
    return evaluateHorizontalGif(dims);
}
