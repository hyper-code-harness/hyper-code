/**
 * Reads how a JPEG says it must be turned to be seen upright (the EXIF orientation of a phone photo)
 *
 * Returns 1 when the stored pixels are already upright, when the file is not a JPEG, or when it carries no such note.
 * Use before handing original image bytes to a model: Bun.Image reports the upright size and writes upright pixels,
 * but the untouched file is still sideways for a reader that ignores the note.
 * @param opts.bytes Content of the image file.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Content of the image file. */
    bytes: Uint8Array;
}): number {
    const b = Buffer.from(opts.bytes.buffer, opts.bytes.byteOffset, opts.bytes.byteLength);
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1;
    // Segments before the picture data: marker, length, body. The note is in the APP1 segment that starts with "Exif".
    for (let at = 2; at + 4 <= b.length && b[at] === 0xff;) {
        const marker = b[at + 1]!, size = b.readUInt16BE(at + 2);
        if (marker === 0xda || size < 2) return 1;
        if (marker === 0xe1 && size >= 16 && b.toString("latin1", at + 4, at + 10) === "Exif\0\0") {
            const tiff = b.subarray(at + 10, Math.min(b.length, at + 2 + size));
            const little = tiff.toString("latin1", 0, 2) === "II";
            if (!little && tiff.toString("latin1", 0, 2) !== "MM") return 1;
            const u16 = (i: number) => i + 2 <= tiff.length ? (little ? tiff.readUInt16LE(i) : tiff.readUInt16BE(i)) : 0;
            const u32 = (i: number) => i + 4 <= tiff.length ? (little ? tiff.readUInt32LE(i) : tiff.readUInt32BE(i)) : 0;
            const dir = u32(4), count = Math.min(u16(dir), 200);
            for (let i = 0; i < count; i++) {
                const entry = dir + 2 + i * 12;
                if (u16(entry) === 0x0112) { const value = u16(entry + 8); return value >= 1 && value <= 8 ? value : 1; }
            }
            return 1;
        }
        at += 2 + size;
    }
    return 1;
}
