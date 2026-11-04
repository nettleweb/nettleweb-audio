import SineSynthesizer from "../synth/SineSynthesizer.js";
const dummySynth = new SineSynthesizer();
export default function midi2audio(notes, options) {
    let totalDuration = 0;
    for (const n of notes) {
        const end = n.startTime + n.duration;
        if (end > totalDuration)
            totalDuration = end;
    }
    const synth = (options ||= {}).synth || dummySynth;
    const sampleRate = synth.sampleRate;
    const outputBuffer = new Float64Array(Math.ceil(totalDuration * sampleRate));
    for (const { pitch, velocity, startTime, duration } of notes) {
        const startSample = Math.floor(startTime * sampleRate);
        synth.synth(outputBuffer.subarray(startSample), pitch, velocity, duration);
    }
    return {
        samples: outputBuffer,
        channels: 1,
        sampleRate: sampleRate
    };
}
