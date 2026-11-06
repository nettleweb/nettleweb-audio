import SineSynthesizer from "../synth/SineSynthesizer.js";
const dummySynth = new SineSynthesizer();
export default function midi2audio(events, options) {
    const synth = (options ||= {}).synth || dummySynth;
    const sampleRate = synth.sampleRate;
    let totalTime = 0;
    for (const e of events)
        totalTime += e.deltaTime;
    const nSamples = Math.ceil((totalTime + synth.release) * sampleRate);
    const samples = new Float32Array(nSamples);
    let offset = 0;
    synth.allNoteOff(true);
    for (const { pitch, noteOn, velocity, deltaTime } of events) {
        const evSamples = Math.round(deltaTime * sampleRate);
        if (evSamples > 0) { // render existing audio up to this event
            const end = offset + evSamples;
            synth._process(samples.subarray(offset, end));
            offset = end;
        }
        // apply event
        if (noteOn)
            synth.noteOn(pitch, velocity);
        else
            synth.noteOff(pitch);
    }
    if (offset < nSamples) // process remaining
        synth._process(samples.subarray(offset, nSamples));
    return {
        samples: samples,
        channels: 1,
        sampleRate: sampleRate
    };
}
