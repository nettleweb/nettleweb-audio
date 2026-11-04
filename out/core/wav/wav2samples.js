export default function wav2samples(data) {
    // Check magic value to ensure correct input data
    // File size attribute of data[4-8] is ignored
    if (data[0] !== 82 || data[1] !== 73 || data[2] !== 70 || data[3] !== 70) // RIFF
        throw new Error("Invalid magic value");
    if (data[8] !== 87 || data[9] !== 65 || data[10] !== 86 || data[11] !== 69) // WAVE
        throw new Error("Invalid wave header");
    let len = data.byteLength;
    let view = new DataView(data.buffer, data.byteOffset, len);
    let offset = 12;
    let dataChunk = null;
    let sampleRate = 0;
    let numChannels = 0;
    let audioFormat = 0;
    let bitsPerSample = 0;
    while (offset < len) {
        const chunkId = view.getUint32(offset, true);
        const chunkSize = view.getUint32(offset + 4, true);
        offset += 8;
        switch (chunkId) {
            case 544501094: // "fmt "
                audioFormat = view.getUint16(offset, true);
                numChannels = view.getUint16(offset + 2, true);
                sampleRate = view.getUint32(offset + 4, true);
                bitsPerSample = view.getUint16(offset + 14, true);
                offset += chunkSize;
                break;
            case 1635017060: // "data"
                dataChunk = data.subarray(offset, offset += chunkSize);
                break;
            default: // ignore other chunks
                offset += chunkSize;
                break;
        }
    }
    if (sampleRate === 0 || numChannels === 0)
        throw new Error("Missing or invalid FMT chunk");
    if (dataChunk == null)
        throw new Error("Missing data chunk");
    len = dataChunk.byteLength;
    data = dataChunk;
    // Convert data to samples
    const numSamples = Math.floor(len / (bitsPerSample / 8));
    const samples = new Float64Array(numSamples);
    switch (audioFormat) {
        case 1: // PCM (integer) format
            switch (bitsPerSample) {
                case 8: // 8-bit unsigned
                    for (let i = 0; i < numSamples; i++)
                        samples[i] = (data[i] - 128) / 0x80;
                    break;
                case 16: // 16-bit signed
                    for (let i = 0, p = 0; i < numSamples; i++)
                        samples[i] = (((data[p++] & 0xff) | ((data[p++] & 0xff) << 8)) << 16 >> 16) / 0x8000;
                    break;
                case 24: // 24-bit signed
                    for (let i = 0, p = 0; i < numSamples; i++)
                        samples[i] = (((data[p++] & 0xff) | ((data[p++] & 0xff) << 8) | ((data[p++] & 0xff) << 16)) << 8 >> 8) / 0x8000_00;
                    break;
                case 32:
                    for (let i = 0, p = 0; i < numSamples; i++)
                        samples[i] = ((data[p++] & 0xff) | ((data[p++] & 0xff) << 8) | ((data[p++] & 0xff) << 16) | ((data[p++] & 0xff) << 24)) / 0x8000_0000;
                    break;
                default:
                    throw new Error("Unsupported PCM bit depth: " + bitsPerSample);
            }
            break;
        case 3: // IEEE float
            view = new DataView(data.buffer, data.byteOffset, len);
            switch (bitsPerSample) {
                case 16:
                    for (let i = 0, p = 0; i < numSamples; i++, p += 2)
                        samples[i] = view.getFloat16(p, true);
                    break;
                case 32:
                    for (let i = 0, p = 0; i < numSamples; i++, p += 4)
                        samples[i] = view.getFloat32(p, true);
                    break;
                case 64:
                    for (let i = 0, p = 0; i < numSamples; i++, p += 8)
                        samples[i] = view.getFloat64(p, true);
                    break;
                default:
                    throw new Error("Unsupported float bit depth: " + bitsPerSample);
            }
            break;
        default:
            throw new Error("Unsupported audio format: " + audioFormat);
    }
    return {
        samples: samples,
        channels: numChannels,
        sampleRate: sampleRate,
        audioFormat: audioFormat,
        bitsPerSample: bitsPerSample
    };
}
