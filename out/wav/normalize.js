export default function normalize({ samples, channels, sampleRate, audioFormat, bitsPerSample }, options) {
    const target = (options || {}).maxAmplitude || 0.8;
    const length = samples.length;
    const output = new Array(length);
    let peak = 0;
    switch (audioFormat) {
        case 1: // PCM
            {
                const maxInput = Math.pow(2, bitsPerSample - 1);
                for (let i = 0; i < length; i++) {
                    const amplitude = samples[i] / maxInput;
                    const magnitude = Math.abs(amplitude);
                    if (magnitude > peak)
                        peak = magnitude;
                    output[i] = amplitude;
                }
            }
            break;
        case 3: // float32
            {
                for (let i = 0; i < length; i++) {
                    const amplitude = samples[i];
                    const magnitude = Math.abs(amplitude);
                    if (magnitude > peak)
                        peak = magnitude;
                    output[i] = amplitude;
                }
            }
            break;
        default:
            throw new Error("Unsupported audio format: " + audioFormat);
    }
    if (peak > 0 && peak !== target) { // Only continue if the audio is not is silent and not already scaled.
        const scaleFactor = target / peak;
        for (let i = 0; i < length; i++)
            output[i] *= scaleFactor;
    }
    return {
        samples: output,
        channels: channels,
        sampleRate: sampleRate,
        audioFormat: 3,
        bitsPerSample: 32
    };
}
