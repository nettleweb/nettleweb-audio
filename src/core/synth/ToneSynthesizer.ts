import NettleWeb from "@nettleweb/core";

const enum VoiceState {
	attack,
	sustain,
	release
}

interface ActiveVoice {
	state: VoiceState;
	phase: number;
	attackProgress: number;
	releaseProgress: number;

	readonly attackStep: number;
	readonly releaseStep: number;
	readonly phaseIncrement: number;
	readonly velocityMultipler: number;
}

export default class ToneSynthesizer extends NettleWeb.Null implements nwa.ToneSynthesizer {
	readonly #voices: Map<number, ActiveVoice> = new Map();

	gain: number = 0.08;
	tuning: number = 440;
	attack: number = 0.001;
	release: number = 0.003;
	sampleRate: number = 48000;

	synth<T extends nwa.Samples>(samples: T, pitch: number, velocity?: number | nul, duration?: number | nul): T {
		const { attack, release, sampleRate } = this; // cache local variables
		const length = samples.length;
		const frequency = this.tuning * Math.pow(2, (pitch - 69) / 12);
		const phaseIncrement = frequency / sampleRate;
		const velocityMultipler = this.gain * Math.pow(10, ((velocity ??= 80) / 127) - 1);

		let phase: number = 0;
		let nSamples: number;

		if (duration == null) {
			nSamples = length;
			duration = length / sampleRate;
		} else {
			nSamples = duration * sampleRate
			if (nSamples > length)
				nSamples = length;
		}

		for (let i = 0; i < nSamples; i++) {
			const time = i / sampleRate;
			const end = duration - time;

			let envelope: number = 1;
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

	noteOn(pitch: number, velocity?: number | nul) {
		const frequency = this.tuning * Math.pow(2, (pitch - 69) / 12);
		const sampleRate = this.sampleRate;

		if (velocity == null)
			velocity = 80;

		this.#voices.set(pitch, {
			state: VoiceState.attack,
			phase: 0,
			attackStep: 1 / (this.attack * sampleRate),
			releaseStep: 1 / (this.release * sampleRate),
			attackProgress: 0,
			releaseProgress: 0,
			phaseIncrement: frequency / sampleRate,
			velocityMultipler: this.gain * Math.pow(10, (velocity / 127) - 1)
		});
	}

	noteOff(pitch: number) {
		const voice = this.#voices.get(pitch);
		if (voice != null) {
			voice.state = VoiceState.release;
			voice.releaseProgress = 1 - voice.attackProgress; // smooth release while attacking
		}
	}

	allNoteOff(force?: boolean | nul) {
		const voices = this.#voices;
		if (force) {
			voices.clear();
			return;
		}

		for (const voice of voices.values()) {
			voice.state = VoiceState.release;
			voice.releaseProgress = 1 - voice.attackProgress;
		}
	}

	_smoothstep(t: number): number {
		return t * t * (3 - 2 * t);
	}

	_waveform(t: number): number {
		return Math.sin(2 * Math.PI * t);
	}

	_process<T extends nwa.Samples>(samples: T): T {
		const length = samples.length;
		const activeVoices = this.#voices;

		for (const [pitch, voice] of activeVoices) {
			_loop:
			for (let i = 0; i < length; i++) {
				let envelope: number = 1;

				switch (voice.state) {
					case VoiceState.attack: {
						const progress = voice.attackProgress + voice.attackStep;
						if (progress >= 1) {
							voice.state = VoiceState.sustain;
							voice.attackProgress = 1;
						} else {
							voice.attackProgress = progress;
							envelope = this._smoothstep(progress);
						}
						break;
					}
					case VoiceState.release: {
						const progress = voice.releaseProgress + voice.releaseStep;
						if (progress >= 1) {
							activeVoices.delete(pitch);
							break _loop;
						} else {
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
