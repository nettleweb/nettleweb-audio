import NettleWeb from "@nettleweb/core";
export default class ToneSynthesizer extends NettleWeb.Null {
    gain = 0.08;
    tuning = 440;
    attack = 0.001;
    release = 0.003;
    sampleRate = 48000;
    __waveform(phase) {
        return Math.sin(2 * Math.PI * phase);
    }
    synth(samples, pitch, velocity, duration) {
        const { attack, release, sampleRate } = this; // cache local variables
        const length = samples.length;
        const frequency = this.tuning * Math.pow(2, (pitch - 69) / 12);
        const phaseIncrement = frequency / sampleRate;
        const velocityMultipler = this.gain * Math.pow(10, ((velocity ??= 80) / 127) - 1);
        let phase = 0;
        let nSamples;
        if (duration == null) {
            nSamples = length;
            duration = length / sampleRate;
        }
        else {
            nSamples = duration * sampleRate;
            if (nSamples > length)
                nSamples = length;
        }
        for (let i = 0; i < nSamples; i++) {
            const time = i / sampleRate;
            const end = duration - time;
            let envelope = 1;
            if (time < attack) // attack phase
                envelope = time / attack;
            if (end < release) // release phase
                envelope = Math.min(envelope, end / release);
            samples[i] += velocityMultipler * this.__waveform(phase) * envelope;
            phase += phaseIncrement;
            phase %= 1; // prevent precision loss with large i values
        }
        return samples;
    }
}
