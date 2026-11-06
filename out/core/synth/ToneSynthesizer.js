import NettleWeb from "@nettleweb/core";
export default class ToneSynthesizer extends NettleWeb.Null {
    #voices = new Map();
    gain = 0.08;
    tuning = 440;
    attack = 0.001;
    release = 0.003;
    sampleRate = 48000;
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
            samples[i] += velocityMultipler * this._waveform(phase) * envelope;
            phase += phaseIncrement;
            phase %= 1; // prevent precision loss with large i values
        }
        return samples;
    }
    noteOn(pitch, velocity) {
        const frequency = this.tuning * Math.pow(2, (pitch - 69) / 12);
        const sampleRate = this.sampleRate;
        if (velocity == null)
            velocity = 80;
        this.#voices.set(pitch, {
            state: 0 /* VoiceState.attack */,
            phase: 0,
            attackStep: 1 / (this.attack * sampleRate),
            releaseStep: 1 / (this.release * sampleRate),
            attackProgress: 0,
            releaseProgress: 0,
            phaseIncrement: frequency / sampleRate,
            velocityMultipler: this.gain * Math.pow(10, (velocity / 127) - 1)
        });
    }
    noteOff(pitch) {
        const voice = this.#voices.get(pitch);
        if (voice != null) {
            voice.state = 2 /* VoiceState.release */;
            voice.releaseProgress = 1 - voice.attackProgress; // smooth release while attacking
        }
    }
    allNoteOff(force) {
        const voices = this.#voices;
        if (force) {
            voices.clear();
            return;
        }
        for (const voice of voices.values()) {
            voice.state = 2 /* VoiceState.release */;
            voice.releaseProgress = 1 - voice.attackProgress;
        }
    }
    _smoothstep(t) {
        return t * t * (3 - 2 * t);
    }
    _waveform(t) {
        return Math.sin(2 * Math.PI * t);
    }
    _process(samples) {
        const length = samples.length;
        const activeVoices = this.#voices;
        for (const [pitch, voice] of activeVoices) {
            _loop: for (let i = 0; i < length; i++) {
                let envelope = 1;
                switch (voice.state) {
                    case 0 /* VoiceState.attack */: {
                        const progress = voice.attackProgress + voice.attackStep;
                        if (progress >= 1) {
                            voice.state = 1 /* VoiceState.sustain */;
                            voice.attackProgress = 1;
                        }
                        else {
                            voice.attackProgress = progress;
                            envelope = this._smoothstep(progress);
                        }
                        break;
                    }
                    case 2 /* VoiceState.release */: {
                        const progress = voice.releaseProgress + voice.releaseStep;
                        if (progress >= 1) {
                            activeVoices.delete(pitch);
                            break _loop;
                        }
                        else {
                            voice.releaseProgress = progress;
                            envelope = 1 - this._smoothstep(progress);
                        }
                        break;
                    }
                    default:
                        break;
                }
                const phase = voice.phase;
                samples[i] += voice.velocityMultipler * this._waveform(phase) * envelope;
                voice.phase = (phase + voice.phaseIncrement) % 1;
            }
        }
        return samples;
    }
}
