function resampleChannel(samples, inRate, outRate) {
    const ratio = outRate / inRate;
    const sLength = samples.length;
    const newLength = Math.round(sLength * ratio);
    const resampled = new Array(newLength);
    for (let i = 0; i < newLength; i++) {
        const index = i / ratio;
        const prev = Math.floor(index);
        const next = Math.ceil(index);
        const frac = index - prev;
        if (next >= sLength)
            resampled[i] = samples[sLength - 1];
        else if (prev === next)
            resampled[i] = samples[prev];
        else
            resampled[i] = samples[prev] + (samples[next] - samples[prev]) * frac;
    }
    return resampled;
}
function adjustChannels(channels, targetCount) {
    const chLength = channels.length;
    if (chLength === targetCount) // no change
        return channels;
    if (chLength === 1 && targetCount === 2) // mono to stereo
        return [channels[0], channels[0]];
    if (chLength === 2 && targetCount === 1) { // stereo to mono
        const mono = channels[0];
        const length = mono.length;
        for (let i = 0; i < length; i++)
            mono[i] += channels[1][i] / 2;
        return [mono];
    }
    // Truncate or pad with zeros
    const result = new Array(targetCount);
    for (let i = 0; i < targetCount; i++)
        result[i] = i < chLength ? channels[i] : new Array(channels[0].length).fill(0);
    return result;
}
export default function resample({ samples: inputSamples, channels: inputChannels, sampleRate: inputSampleRate, audioFormat: inputAudioFormat, bitsPerSample: inputBitsPerSample }, options) {
    const outputFloat = (options ||= {}).float ?? false;
    const outputChannels = options.outputChannels || 1;
    const outputSampleRate = options.outputSampleRate || 48000;
    const outputBitsPerSample = options.outputBitsPerSample || 16;
    const channels = new Array(inputChannels);
    const sLength = inputSamples.length;
    const length = sLength - (sLength % inputChannels);
    // deinterleave channels
    if (inputAudioFormat === 1) { // PCM input - normalize to [-1, 1]
        const maxInput = Math.pow(2, inputBitsPerSample - 1);
        for (let i = 0; i < length; i++)
            (channels[i % inputChannels] ||= []).push(inputSamples[i] / maxInput);
    }
    else { // float32 input - use directly (assuming [-1, 1] range)
        for (let i = 0; i < length; i++)
            (channels[i % inputChannels] ||= []).push(inputSamples[i]);
    }
    // resample individual channels
    for (let i = 0; i < inputChannels; i++)
        channels[i] = resampleChannel(channels[i], inputSampleRate, outputSampleRate);
    // adjust channel count
    const adjusted = adjustChannels(channels, outputChannels);
    const sampleLength = adjusted[0].length;
    // interleave channels and change bit depth
    const result = [];
    if (outputFloat) { // Float32 output - clamp to [-1, 1]
        for (let i = 0; i < sampleLength; i++) {
            for (const channel of adjusted)
                result.push(Math.max(-1, Math.min(1, channel[i])));
        }
    }
    else { // Integer output - scale and round
        const maxOutput = Math.pow(2, outputBitsPerSample - 1);
        for (let i = 0; i < sampleLength; i++) {
            for (const channel of adjusted) {
                const clamped = Math.max(-1, Math.min(1, channel[i]));
                const scaled = Math.round(clamped * maxOutput);
                result.push(Math.max(-maxOutput, Math.min(scaled, maxOutput - 1)));
            }
        }
    }
    return {
        samples: result,
        channels: outputChannels,
        sampleRate: outputSampleRate,
        audioFormat: outputFloat ? 3 : 1,
        bitsPerSample: outputBitsPerSample
    };
}
