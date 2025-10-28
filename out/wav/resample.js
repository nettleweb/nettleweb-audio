function adjustChannels(samples, original, target) {
    if (original === target)
        return samples;
    const inputFrames = samples.length / original;
    if (original === 1 && target > 1) {
        // Mono to N-channel: Duplicate mono sample across all new channels
        const output = new Float32Array(inputFrames * target);
        for (let i = 0; i < inputFrames; i++) {
            const inputStart = i * target;
            const monoSample = samples[i];
            for (let c = 0; c < target; c++)
                output[inputStart + c] = monoSample;
        }
        return output;
    }
    else if (original > 1 && target === 1) {
        // N-channel to Mono: Average all channel samples
        const output = new Float32Array(inputFrames);
        for (let i = 0; i < inputFrames; i++) {
            const start = i * original;
            let sum = 0;
            for (let c = 0; c < original; c++)
                sum += samples[start + c];
            output[i] = sum / original;
        }
        return output;
    }
    else {
        // N-channel to M-channel (M > 1, N > 1, N != M): Complex and less common.
        // For simplicity and quality, we first convert to mono and then to the target channels.
        const output = new Float32Array(inputFrames * target);
        for (let i = 0; i < inputFrames; i++) {
            const inputStart = i * original;
            const outputStart = i * target;
            let monoSum = 0;
            for (let c = 0; c < original; c++)
                monoSum += samples[inputStart + c];
            const monoSample = monoSum / original;
            for (let c = 0; c < target; c++)
                output[outputStart + c] = monoSample;
        }
        return output;
    }
}
export default function resample({ samples: inputSamples, channels: inputChannels, sampleRate: inputSampleRate }, options) {
    const outputSampleRate = (options ||= {}).outputSampleRate || 48000;
    const outputChannels = options.outputChannels || 1;
    // --- 1. Channel Conversion (First Pass) ---
    inputSamples = adjustChannels(inputSamples, inputChannels, outputChannels);
    // --- 2. Sample Rate Conversion (Resampling) ---
    // The sample rate is applied only to the intermediate buffer (which now has targetChannels or originalChannels).
    // const sourceChannels = intermediateBuffer === inputBuffer ? originalChannels : targetChannels;
    const ratio = inputSampleRate / outputSampleRate;
    if (ratio === 1) {
        // No sample rate change needed
        return {
            samples: inputSamples,
            channels: outputChannels,
            sampleRate: outputSampleRate
        };
    }
    const sourceLength = inputSamples.length;
    const targetLength = Math.ceil((sourceLength / outputChannels) / ratio) * outputChannels; // Calculate total length in samples
    const outputBuffer = new Float32Array(targetLength);
    for (let c = 0; c < inputChannels; c++) { // Process one channel at a time
        const length = targetLength / inputChannels;
        for (let i = 0; i < length; i++) { // Output frames
            // Current sample index in the source buffer
            const sourceIndexFloat = i * ratio;
            const sourceIndexInt = Math.floor(sourceIndexFloat);
            const fraction = sourceIndexFloat - sourceIndexInt;
            // Get the samples for interpolation
            const sample1Index = sourceIndexInt * inputChannels + c;
            const sample2Index = (sourceIndexInt + 1) * inputChannels + c;
            const s1 = inputSamples[sample1Index] || 0; // Current sample
            // Next sample (handle end of buffer case)
            const s2 = (sample2Index < sourceLength) ? inputSamples[sample2Index] : s1;
            // Linear Interpolation: result = s1 + (s2 - s1) * fraction
            outputBuffer[i * inputChannels + c] = s1 + (s2 - s1) * fraction;
        }
    }
    return {
        samples: outputBuffer,
        channels: outputChannels,
        sampleRate: outputSampleRate
    };
}
