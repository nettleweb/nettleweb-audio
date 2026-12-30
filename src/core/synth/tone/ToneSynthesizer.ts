import NettleWeb from "@nettleweb/core";

const DEFAULT_MAX_VOICES = 48;
const MIX_CHUNK_SIZE = 1024;

export const enum VoiceState {
	attack,
	sustain,
	release
}

/**
 * Reusable synthesis voice managed by `ToneSynthesizer`'s voice pool.
 * Subclasses may extend this class to implement custom per-voice state,
 * initialization, release behavior, and sample rendering.
 */
export class ToneVoice {
	pitch: number = 60;
	state: VoiceState = VoiceState.attack;
	age: number = 0;
	velocityGain: number = 1;
	baseAmp: number = 1;
	blockPeak: number = 1;

	attackProgress: number = 0;
	attackStep: number = 1;
	releaseProgress: number = 0;
	releaseStep: number = 1;

	phase: number = 0;
	phaseIncrement: number = 0;

	retriggerFade: number = 1;
	retriggerFadeStep: number = 0;

	/**
	 * Initialize this voice for a new note-on event.
	 */
	init(synth: ToneSynthesizer, pitch: number, velocity: number, sampleRate: number, age: number): void {
		const frequency = synth.tuning * Math.pow(2, (pitch - 69) / 12);
		const velocityGain = synth.gain * Math.pow(10, (velocity / 127) - 1);

		this.pitch = pitch;
		this.state = VoiceState.attack;
		this.age = age;
		this.velocityGain = velocityGain;
		this.baseAmp = velocityGain;
		this.blockPeak = 1;

		this.attackProgress = 0;
		this.attackStep = 1 / Math.max(1, synth.attack * sampleRate);
		this.releaseProgress = 0;
		this.releaseStep = 1 / Math.max(1, synth.release * sampleRate);

		this.phase = 0;
		this.phaseIncrement = frequency / sampleRate;

		this.retriggerFade = 1;
		this.retriggerFadeStep = 0;
	}

	/**
	 * Transition this voice into its release phase.
	 */
	release(synth: ToneSynthesizer, sampleRate: number): void {
		if (this.state === VoiceState.release)
			return;

		this.state = VoiceState.release;
		this.releaseProgress = 1 - this.attackProgress; // smooth release while attacking
		this.releaseStep = 1 / Math.max(1, synth.release * sampleRate);
	}

	/**
	 * Begin a fast crossfade out when the same pitch is retriggered.
	 */
	beginRetriggerFade(synth: ToneSynthesizer, sampleRate: number, fadeStep: number): void {
		this.release(synth, sampleRate);
		if (this.retriggerFadeStep === 0 || fadeStep > this.retriggerFadeStep)
			this.retriggerFadeStep = fadeStep;
	}

	/**
	 * Priority score used for voice stealing (lower score is stolen first).
	 */
	stealScore(): number {
		const relBonus = this.state === VoiceState.release ? 0.08 : 1.0;
		return this.blockPeak * this.baseAmp * relBonus;
	}

	/**
	 * Render `length` samples additively into `samples` starting at `offset`.
	 * Returns `true` while the voice remains active, or `false` once finished.
	 */
	render(synth: ToneSynthesizer, samples: nwa.Samples, offset: number, length: number, _sampleRate: number): boolean {
		const velocityGain = this.velocityGain;
		const attackStep = this.attackStep;
		const releaseStep = this.releaseStep;
		const phaseIncrement = this.phaseIncrement;
		const retriggerFadeStep = this.retriggerFadeStep;

		let state = this.state;
		let attackProgress = this.attackProgress;
		let releaseProgress = this.releaseProgress;
		let phase = this.phase;
		let retriggerFade = this.retriggerFade;
		let blockPeak = 0;

		const end = offset + length;
		for (let i = offset; i < end; i++) {
			let envelope = 1;

			switch (state) {
				case VoiceState.attack: {
					const progress = attackProgress + attackStep;
					if (progress >= 1) {
						state = VoiceState.sustain;
						attackProgress = 1;
					} else {
						attackProgress = progress;
						envelope = synth._smoothstep(progress);
					}
					break;
				}
				case VoiceState.release: {
					const progress = releaseProgress + releaseStep;
					if (progress >= 1) {
						this.state = state;
						this.releaseProgress = 1;
						this.phase = phase;
						this.retriggerFade = retriggerFade;
						this.blockPeak = 0;
						return false;
					}
					releaseProgress = progress;
					envelope = 1 - synth._smoothstep(progress);
					break;
				}
				default:
					break;
			}

			if (retriggerFadeStep > 0) {
				retriggerFade -= retriggerFadeStep;
				if (retriggerFade <= 0) {
					this.state = state;
					this.retriggerFade = 0;
					this.blockPeak = 0;
					return false;
				}
				envelope *= retriggerFade;
			}

			const out = velocityGain * synth._waveform(phase) * envelope;
			const absOut = out < 0 ? -out : out;
			if (absOut > blockPeak)
				blockPeak = absOut;
			samples[i] += out;

			phase += phaseIncrement;
			if (phase >= 1)
				phase -= Math.floor(phase);
		}

		this.state = state;
		this.attackProgress = attackProgress;
		this.releaseProgress = releaseProgress;
		this.phase = phase;
		this.retriggerFade = retriggerFade;
		this.blockPeak = blockPeak;
		return true;
	}
}

export default class ToneSynthesizer extends NettleWeb.Null implements nwa.ToneSynthesizer {
	gain: number = 0.08;
	tuning: number = 440;
	attack: number = 0.001;
	release: number = 0.003;
	sampleRate: number = 48000;
	maxVoices: number = DEFAULT_MAX_VOICES;

	readonly #voices: ToneVoice[] = [];
	readonly #voicePool: ToneVoice[] = [];
	#voiceCounter: number = 0;
	#mixBuf: Float32Array | null = null;

	protected readonly _usesBus: boolean = false;

	/**
	 * Factory method creating a new voice instance for the pool.
	 * Subclasses may override this to return a `ToneVoice` subclass.
	 */
	protected _createVoice(): ToneVoice {
		return new ToneVoice();
	}

	/**
	 * Crossfade duration in seconds when retriggering an already-active pitch.
	 */
	protected _retriggerFadeDuration(): number {
		return Math.min(0.005, Math.max(0.001, this.release));
	}

	/**
	 * Optional hook to initialize or update global output bus state for `sampleRate`.
	 */
	protected _prepareBus(_sampleRate: number): void {
	}

	/**
	 * Optional hook to clear global output bus state on forced reset.
	 */
	protected _resetBus(): void {
	}

	/**
	 * Optional hook indicating whether the global output bus still has a decaying tail.
	 */
	protected _hasBusTail(): boolean {
		return false;
	}

	/**
	 * Optional hook to process a mixed voice chunk through a global output bus in place.
	 */
	protected _processBus(_samples: nwa.Samples, _length: number): void {
	}

	#acquireVoice(): ToneVoice {
		const pooled = this.#voicePool.pop();
		if (pooled != null)
			return pooled;
		return this._createVoice();
	}

	#recycleVoice(voice: ToneVoice): void {
		const cap = Math.max(DEFAULT_MAX_VOICES, this.maxVoices);
		if (this.#voicePool.length < cap)
			this.#voicePool.push(voice);
	}

	#stealIfNeeded(maxVoices: number): void {
		const voices = this.#voices;
		while (voices.length >= maxVoices) {
			let victimIdx = 0;
			let bestScore = Infinity;

			for (let i = 0; i < voices.length; i++) {
				const score = voices[i].stealScore();
				if (score < bestScore) {
					bestScore = score;
					victimIdx = i;
				}
			}

			const removed = voices[victimIdx];
			voices.splice(victimIdx, 1);
			this.#recycleVoice(removed);
		}
	}

	synth(events: nwa.MIDIEvent[]): nwa.RawAudio {
		const sampleRate = this.sampleRate;

		let totalTime = 0;
		for (const e of events)
			totalTime += e.deltaTime;

		const nSamples = Math.ceil((totalTime + this.release) * sampleRate);
		const samples = new Float32Array(nSamples);
		let offset = 0;

		this.allNoteOff(true);

		for (const { pitch, noteOn, velocity, deltaTime } of events) {
			const evSamples = Math.round(deltaTime * sampleRate);
			if (evSamples > 0) { // render existing audio up to this event
				const end = offset + evSamples;
				this._process(samples.subarray(offset, end));
				offset = end;
			}

			// apply event
			if (noteOn)
				this.noteOn(pitch, velocity);
			else
				this.noteOff(pitch);
		}

		if (offset < nSamples) // process remaining
			this._process(samples.subarray(offset, nSamples));

		return {
			samples: samples,
			channels: 1,
			sampleRate: sampleRate
		};
	}

	noteOn(pitch: number, velocity?: number | nul): void {
		const sampleRate = this.sampleRate;
		this._prepareBus(sampleRate);

		const vel = velocity == null ? 80 : velocity;
		if (vel <= 0) {
			this.noteOff(pitch);
			return;
		}

		// Gracefully crossfade any already-active voice on the same pitch
		const voices = this.#voices;
		const fadeStep = 1 / Math.max(1, this._retriggerFadeDuration() * sampleRate);
		for (let i = 0; i < voices.length; i++) {
			const v = voices[i];
			if (v.pitch === pitch && v.retriggerFadeStep === 0)
				v.beginRetriggerFade(this, sampleRate, fadeStep);
		}

		this.#stealIfNeeded(Math.max(1, this.maxVoices));

		const voice = this.#acquireVoice();
		voice.init(this, pitch, vel, sampleRate, ++this.#voiceCounter);
		voices.push(voice);
	}

	noteOff(pitch: number): void {
		const voices = this.#voices;
		const sampleRate = this.sampleRate;
		for (let i = 0; i < voices.length; i++) {
			const v = voices[i];
			if (v.pitch === pitch && v.state !== VoiceState.release)
				v.release(this, sampleRate);
		}
	}

	allNoteOff(force?: boolean | nul): void {
		const voices = this.#voices;
		if (force) {
			for (let i = 0; i < voices.length; i++)
				this.#recycleVoice(voices[i]);
			voices.length = 0;
			this._resetBus();
			return;
		}

		const sampleRate = this.sampleRate;
		for (let i = 0; i < voices.length; i++)
			voices[i].release(this, sampleRate);
	}

	_smoothstep(t: number): number {
		return t * t * (3 - 2 * t);
	}

	_waveform(t: number): number {
		return Math.sin(2 * Math.PI * t);
	}

	_process<T extends nwa.Samples>(samples: T): T {
		const length = samples.length;
		if (length <= 0)
			return samples;

		const voices = this.#voices;
		const sampleRate = this.sampleRate;
		this._prepareBus(sampleRate);

		if (voices.length === 0 && !this._hasBusTail())
			return samples;

		if (!this._usesBus) {
			let offset = 0;
			while (offset < length && voices.length > 0) {
				const chunk = Math.min(MIX_CHUNK_SIZE, length - offset);
				let writeIdx = 0;
				for (let i = 0; i < voices.length; i++) {
					const voice = voices[i];
					if (voice.render(this, samples, offset, chunk, sampleRate))
						voices[writeIdx++] = voice;
					else
						this.#recycleVoice(voice);
				}
				voices.length = writeIdx;
				offset += chunk;
			}
			return samples;
		}

		// Render active voices into a reusable L1-cache-resident mix buffer
		// before running the global output bus (preserves pre-existing sample data additively).
		let mix = this.#mixBuf;
		if (mix == null) {
			mix = new Float32Array(MIX_CHUNK_SIZE);
			this.#mixBuf = mix;
		}

		let offset = 0;
		while (offset < length) {
			if (voices.length === 0 && !this._hasBusTail())
				break;

			const chunk = Math.min(MIX_CHUNK_SIZE, length - offset);
			mix.fill(0, 0, chunk);

			let writeIdx = 0;
			for (let i = 0; i < voices.length; i++) {
				const voice = voices[i];
				if (voice.render(this, mix, 0, chunk, sampleRate))
					voices[writeIdx++] = voice;
				else
					this.#recycleVoice(voice);
			}
			voices.length = writeIdx;

			this._processBus(mix, chunk);

			for (let i = 0; i < chunk; i++)
				samples[offset + i] += mix[i];

			offset += chunk;
		}

		return samples;
	}
}
