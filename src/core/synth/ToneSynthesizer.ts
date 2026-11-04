import NettleWeb from "@nettleweb/core";

export default class ToneSynthesizer extends NettleWeb.Null implements nwa.ToneSynthesizer {
	gain: number = 0.08;
	tuning: number = 440;
	attack: number = 0.001;
	release: number = 0.003;
	sampleRate: number = 48000;

	__waveform(phase: number): number {
		return Math.sin(2 * Math.PI * phase);
	}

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

			samples[i] += velocityMultipler * this.__waveform(phase) * envelope;
			phase += phaseIncrement;
			phase %= 1; // prevent precision loss with large i values
		}

		return samples;
	}
}
