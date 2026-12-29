import ToneSynthesizer from "./ToneSynthesizer.js";

const TWO_PI = 2 * Math.PI;
const LN_1000 = 6.907755278982137; // ln(1000) for T60 -> decay rate conversion
const MAX_PARTIALS = 28;
const DEFAULT_MAX_VOICES = 48;
const DEFAULT_RELEASE = 0.22;
const DEFAULT_ATTACK = 0.0025;
const MIX_CHUNK_SIZE = 1024;

// Hadamard FDN base delay lengths (seconds) — mutually prime at 44.1 / 48 kHz
const FDN_BASE_DELAYS = [0.029729, 0.037104, 0.041896, 0.053271];

const enum VoiceState {
	attack,
	sustain,
	release
}

interface PianoVoice {
	pitch: number;
	state: VoiceState;
	age: number;
	velocityGain: number;
	baseAmp: number;
	retriggerFade: number; // 1 = normal, <1 = fading out after same-pitch retrigger
	retriggerFadeStep: number;

	// Attack envelope (smooth raised-cosine / smoothstep)
	attackProgress: number;
	attackStep: number;

	// Release metadata
	releaseScale: number;
	isDampered: boolean;
	releaseTime: number;
	maxReleaseTime: number;

	// Partial bank layout:
	//   [0, dualCount)         -> fast + slow coupled beating modes
	//   [dualCount, totalCount)-> single damped mode
	totalCount: number;
	dualCount: number;

	// Flat typed arrays for cache-friendly, branchless inner loop
	rF: Float64Array;
	iF: Float64Array;
	crF: Float64Array;
	ciF: Float64Array;
	rS: Float64Array;
	iS: Float64Array;
	crS: Float64Array;
	ciS: Float64Array;
	omega: Float64Array; // angular freq rad/sample (fast mode) for damper recompute
	omegaS: Float64Array; // angular freq rad/sample (slow mode) for damper recompute
	alphaF: Float64Array; // decay rate (1/sec) fast mode
	alphaS: Float64Array; // decay rate (1/sec) slow mode

	// Hammer felt thump / subtle action noise burst
	noiseAmp: number;
	noiseDecay: number;
	noiseLp1: number;
	noiseLp2: number;
	noiseDcPrev: number;
	noiseDcOut: number;
	noiseCut: number;
	noiseRng: number;

	// Approximate RMS/peak tracker for cheap silent-voice reaping
	blockPeak: number;
	releasePeak: number;
}

function clamp(x: number, min: number, max: number): number {
	return x < min ? min : x > max ? max : x;
}

// Deterministic pseudo-random offset in [-1, 1] for subtle per-key/per-partial character
function hash2(a: number, b: number): number {
	let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h = h ^ (h >>> 16);
	return (h & 0x7fffffff) / 0x3fffffff - 1;
}

function softLimit(x: number): number {
	const a = Math.abs(x);
	if (a <= 0.72)
		return x;
	const over = a - 0.72;
	const shaped = 0.72 + 0.27 * (over / (over + 0.27));
	return x < 0 ? -shaped : shaped;
}

// Subtle Railsback-style piano stretch tuning offset (cents)
function stretchCents(pitch: number): number {
	if (pitch < 60) {
		const d = (60 - pitch) / 39;
		return -16 * d * d;
	}
	if (pitch > 69) {
		const d = (pitch - 69) / 39;
		return 11 * d * d;
	}
	return 0;
}

// Grand piano stiff-string inharmonicity coefficient B(pitch)
function inharmonicityB(pitch: number): number {
	const bass = 0.000045 * Math.pow(2, (36 - pitch) / 12);
	const treble = 0.000095 * Math.pow(2, (pitch - 44) / 8.6);
	return clamp(bass + treble, 0.00005, 0.035);
}

// Soundboard low-frequency radiation efficiency & gentle spruce body resonances
function soundboardResponse(freq: number): number {
	// High-pass roll-off below ~74 Hz keeps deep bass tight while preserving full G1-C3 warmth
	const fSb = 74;
	const hp = freq / Math.sqrt(freq * freq + fSb * fSb);

	// Subtle spruce body formants (warmth ~195 Hz, woody mid ~520 Hz, bridge presence ~1150 Hz)
	const d1 = (freq - 195) / 145;
	const d2 = (freq - 520) / 280;
	const d3 = (freq - 1150) / 520;
	const body = 1.0 + 0.07 * Math.exp(-d1 * d1) + 0.08 * Math.exp(-d2 * d2) + 0.06 * Math.exp(-d3 * d3);

	return hp * body;
}

// Pitch-dependent maximum partial count for realtime performance balance
function maxPartialsForPitch(pitch: number): number {
	if (pitch <= 35)
		return 28;
	if (pitch <= 48)
		return 24;
	if (pitch <= 60)
		return 18;
	if (pitch <= 72)
		return 14;
	if (pitch <= 84)
		return 10;
	if (pitch <= 96)
		return 6;
	return 4;
}

// Pitch-dependent maximum dual-mode (beating/double-decay) partials
function maxDualPartialsForPitch(pitch: number): number {
	if (pitch <= 48)
		return 10;
	if (pitch <= 66)
		return 8;
	if (pitch <= 80)
		return 5;
	return 3;
}

export default class PianoSynthesizer extends ToneSynthesizer implements nwa.PianoSynthesizer {
	attack: number = DEFAULT_ATTACK;
	release: number = DEFAULT_RELEASE;
	maxVoices: number = DEFAULT_MAX_VOICES;

	readonly #voices: PianoVoice[] = [];
	readonly #voicePool: PianoVoice[] = [];
	#voiceCounter: number = 0;

	// Global output bus state (runs once per sample regardless of polyphony)
	#busSampleRate: number = 0;
	#bodyLpCoeff: number = 0;
	#bodyLp1: number = 0;
	#bodyLp2: number = 0;

	// 4-line Hadamard Feedback Delay Network (FDN) for subtle soundboard/room warmth
	#fdnBuf0: Float32Array = new Float32Array(0);
	#fdnBuf1: Float32Array = new Float32Array(0);
	#fdnBuf2: Float32Array = new Float32Array(0);
	#fdnBuf3: Float32Array = new Float32Array(0);
	#fdnIdx0: number = 0;
	#fdnIdx1: number = 0;
	#fdnIdx2: number = 0;
	#fdnIdx3: number = 0;
	#fdnLp0: number = 0;
	#fdnLp1: number = 0;
	#fdnLp2: number = 0;
	#fdnLp3: number = 0;
	#fdnFeedback: number = 0.72;
	#fdnDamp: number = 0.52;
	#fdnWet: number = 0.14;
	#fdnEnergy: number = 0;
	readonly #mixBuf: Float32Array = new Float32Array(MIX_CHUNK_SIZE);

	constructor() {
		super();
		this.#ensureBus(this.sampleRate);
	}

	#ensureBus(sampleRate: number): void {
		if (this.#busSampleRate === sampleRate && this.#fdnBuf0.length > 0)
			return;

		this.#busSampleRate = sampleRate;

		// Gentle 2-pole low-pass polish around 7.5 kHz to keep tone warm while preserving air/sparkle
		const fc = Math.min(7500, sampleRate * 0.42);
		this.#bodyLpCoeff = 1 - Math.exp(-TWO_PI * fc / sampleRate);

		// Allocate mutually-prime FDN delay lines
		const l0 = Math.max(64, Math.round(FDN_BASE_DELAYS[0] * sampleRate) | 1);
		const l1 = Math.max(64, Math.round(FDN_BASE_DELAYS[1] * sampleRate) | 1);
		const l2 = Math.max(64, Math.round(FDN_BASE_DELAYS[2] * sampleRate) | 1);
		const l3 = Math.max(64, Math.round(FDN_BASE_DELAYS[3] * sampleRate) | 1);

		this.#fdnBuf0 = new Float32Array(l0);
		this.#fdnBuf1 = new Float32Array(l1);
		this.#fdnBuf2 = new Float32Array(l2);
		this.#fdnBuf3 = new Float32Array(l3);
		this.#fdnIdx0 = 0;
		this.#fdnIdx1 = 0;
		this.#fdnIdx2 = 0;
		this.#fdnIdx3 = 0;
		this.#fdnLp0 = 0;
		this.#fdnLp1 = 0;
		this.#fdnLp2 = 0;
		this.#fdnLp3 = 0;
		this.#fdnEnergy = 0;
		this.#bodyLp1 = 0;
		this.#bodyLp2 = 0;

		// Feedback & damping tuned for subtle ~0.85s hall/soundboard warmth
		const avgDelay = 0.0405;
		this.#fdnFeedback = Math.pow(0.001, avgDelay / 0.85);
		this.#fdnDamp = Math.exp(-TWO_PI * 2600 / sampleRate);
	}

	#resetBus(): void {
		this.#bodyLp1 = 0;
		this.#bodyLp2 = 0;
		this.#fdnBuf0.fill(0);
		this.#fdnBuf1.fill(0);
		this.#fdnBuf2.fill(0);
		this.#fdnBuf3.fill(0);
		this.#fdnIdx0 = 0;
		this.#fdnIdx1 = 0;
		this.#fdnIdx2 = 0;
		this.#fdnIdx3 = 0;
		this.#fdnLp0 = 0;
		this.#fdnLp1 = 0;
		this.#fdnLp2 = 0;
		this.#fdnLp3 = 0;
		this.#fdnEnergy = 0;
	}

	#acquireVoice(): PianoVoice {
		const pooled = this.#voicePool.pop();
		if (pooled != null)
			return pooled;

		return {
			pitch: 60,
			state: VoiceState.attack,
			age: 0,
			velocityGain: 1,
			baseAmp: 1,
			retriggerFade: 1,
			retriggerFadeStep: 0,
			attackProgress: 0,
			attackStep: 1,
			releaseScale: 1,
			isDampered: true,
			releaseTime: 0,
			maxReleaseTime: 1,
			totalCount: 0,
			dualCount: 0,
			rF: new Float64Array(MAX_PARTIALS),
			iF: new Float64Array(MAX_PARTIALS),
			crF: new Float64Array(MAX_PARTIALS),
			ciF: new Float64Array(MAX_PARTIALS),
			rS: new Float64Array(MAX_PARTIALS),
			iS: new Float64Array(MAX_PARTIALS),
			crS: new Float64Array(MAX_PARTIALS),
			ciS: new Float64Array(MAX_PARTIALS),
			omega: new Float64Array(MAX_PARTIALS),
			omegaS: new Float64Array(MAX_PARTIALS),
			alphaF: new Float64Array(MAX_PARTIALS),
			alphaS: new Float64Array(MAX_PARTIALS),
			noiseAmp: 0,
			noiseDecay: 0.99,
			noiseLp1: 0,
			noiseLp2: 0,
			noiseDcPrev: 0,
			noiseDcOut: 0,
			noiseCut: 0.1,
			noiseRng: 1,
			blockPeak: 0,
			releasePeak: 1
		};
	}

	#recycleVoice(voice: PianoVoice): void {
		if (this.#voicePool.length < DEFAULT_MAX_VOICES)
			this.#voicePool.push(voice);
	}

	#initVoice(voice: PianoVoice, pitch: number, velocity: number, sampleRate: number, useGain: number): void {
		const vNorm = clamp(velocity / 127, 0.02, 1);
		const pitchClamped = clamp(pitch, 0, 127);

		// Base equal-temperament frequency with subtle Railsback stretch tuning
		const fEq = this.tuning * Math.pow(2, (pitchClamped - 69) / 12);
		const f0 = fEq * Math.pow(2, stretchCents(pitchClamped) / 1200);
		const B = inharmonicityB(pitchClamped);
		const invBaseNorm = 1 / Math.sqrt(1 + B);

		// Velocity amplitude curve: expressive dynamic range (~36 dB across pp..ff)
		// Calibrated so gain=0.08 matches reference soundfont loudness without heavy limiting
		const velCurve = Math.pow(vNorm, 1.85);
		const regGain = 1.0 + 0.16 * clamp((60 - pitchClamped) / 40, -0.35, 1.0);
		const velocityGain = useGain * 2.85 * velCurve * regGain;

		// Pitch- & velocity-dependent attack time (finite hammer-string contact time)
		const baseAttack = Math.max(0.0008, this.attack);
		const pitchAtkScale = clamp(1.35 - (pitchClamped - 40) * 0.012, 0.65, 1.6);
		const velAtkScale = 1.25 - 0.55 * vNorm;
		const attackSec = clamp(baseAttack * pitchAtkScale * velAtkScale, 0.0008, 0.018);

		// Hammer strike position along string (shifts slightly closer to bridge in upper treble)
		const xHammer = clamp(0.136 - (pitchClamped - 30) * 0.00048, 0.106, 0.138);

		// Velocity- & pitch-dependent hammer brightness cutoff (nonlinear felt compression)
		const fcHammer = clamp(
			(620 + f0 * 1.35) * (0.45 + 1.65 * Math.pow(vNorm, 1.3)),
			460,
			Math.min(12000, sampleRate * 0.38)
		);
		const rolloffExp = clamp(1.48 + (pitchClamped - 50) * 0.030 - vNorm * 0.62, 0.68, 3.0);

		// Base fundamental slow decay T60 (seconds), matched to concert grand measurements
		const t60Fund = clamp(6.0 * Math.pow(2, (56 - pitchClamped) / 28), 0.9, 14.0);
		const baseAlpha = LN_1000 / t60Fund;

		// Fast/slow double-decay ratio (vertical vs horizontal string polarization)
		const fastRatio = clamp(2.65 - (pitchClamped - 60) * 0.015, 1.85, 3.15);
		const slowShareBase = clamp(0.56 - (pitchClamped - 50) * 0.0020, 0.42, 0.62);

		// Unison detuning spread (cents) — higher in bass/mid for lush beating shimmer
		const unisonCents = pitchClamped <= 28
			? 0.55 // single wound string: vertical/horizontal polarization split
			: pitchClamped <= 43
				? 1.15 // bichord
				: clamp(1.45 - (pitchClamped - 55) * 0.012, 0.75, 1.55); // trichord

		const maxPartials = maxPartialsForPitch(pitchClamped);
		const maxDual = maxDualPartialsForPitch(pitchClamped);
		const nyquistLimit = sampleRate * 0.42;
		const hardFreqLimit = Math.min(nyquistLimit, 2000 + f0 * 6.5 + vNorm * 7200);

		const invSr = 1 / sampleRate;
		const { rF, iF, crF, ciF, rS, iS, crS, ciS, omega, omegaS, alphaF, alphaS } = voice;

		// Pass 1: compute raw partial amplitudes
		const amps = new Float64Array(maxPartials);
		const freqs = new Float64Array(maxPartials);
		let count = 0;
		let sumEnergy = 0;
		let maxRaw = 0;

		for (let k = 1; k <= maxPartials; k++) {
			const fk = f0 * k * Math.sqrt(1 + B * k * k) * invBaseNorm;
			if (fk > hardFreqLimit)
				break;

			// Hammer strike point comb filter softened by finite felt width
			const comb = 0.28 + 0.72 * Math.abs(Math.sin(k * Math.PI * xHammer));

			// Velocity-sensitive harmonic slope + 2-pole hammer-contact low-pass
			const slope = Math.pow(k, -rolloffExp);
			const fr = fk / fcHammer;
			const hammerLp = 1 / (1 + fr * fr);

			// Soundboard radiation & subtle spruce formants
			const sb = soundboardResponse(fk);

			// Tiny deterministic per-key/per-partial organic variation (~±10%)
			const jitter = 1 + 0.1 * hash2(pitchClamped, k);

			const amp = comb * slope * hammerLp * sb * jitter;
			amps[count] = amp;
			freqs[count] = fk;
			sumEnergy += amp * amp;
			if (amp > maxRaw)
				maxRaw = amp;
			count++;
		}

		// Normalize partial bank RMS so pitch/velocity loudness stays balanced
		const rmsNorm = sumEnergy > 1e-12 ? 1 / Math.sqrt(sumEnergy) : 1;
		const cutoffAmp = maxRaw * 0.0022; // skip partials below -53 dB

		// Pass 2: pack surviving partials into dual-mode and single-mode sections
		const dualIdx: number[] = [];
		const singleIdx: number[] = [];
		for (let n = 0; n < count; n++) {
			if (amps[n] < cutoffAmp)
				continue;
			const k = n + 1;
			if (k <= maxDual && amps[n] >= maxRaw * 0.07)
				dualIdx.push(n);
			else
				singleIdx.push(n);
		}

		const dualCount = dualIdx.length;
		const totalCount = dualCount + singleIdx.length;

		let outIdx = 0;
		for (let d = 0; d < dualCount + singleIdx.length; d++) {
			const n = d < dualCount ? dualIdx[d] : singleIdx[d - dualCount];
			const k = n + 1;
			const fk = freqs[n];
			const amp = amps[n] * rmsNorm;
			const w = TWO_PI * fk * invSr;

			// Frequency- & harmonic-dependent damping (higher partials decay faster)
			const lossFactor = 1 + 0.075 * Math.pow(k - 1, 1.15) + 0.22 * Math.pow(fk / 2200, 1.35);
			const aS = baseAlpha * lossFactor;
			const aF = aS * fastRatio;

			omega[outIdx] = w;
			alphaF[outIdx] = aF;
			alphaS[outIdx] = aS;

			// Slight phase offset keeps attack natural without artificial laser spike
			const phiF = hash2(pitchClamped + 19, k) * 0.28;

			if (d < dualCount) {
				// Split into fast vertical polarization mode + slow beating horizontal/unison mode
				const slowShare = clamp(slowShareBase + 0.08 * Math.exp(-(k - 1) * 0.35), 0.28, 0.56);
				const fastShare = 1 - slowShare;

				// Alternating slight detune polarity across partials for rich acoustic shimmer
				const detuneSign = (k & 1) === 0 ? 1 : -1;
				const detuneCents = unisonCents * (0.72 + 0.28 * Math.abs(hash2(pitchClamped + 53, k))) * detuneSign;
				// Cap beat rate nicely so treble never sounds chorussy/out-of-tune
				const maxBeatHz = clamp(1.9 - (pitchClamped - 60) * 0.015, 0.85, 2.1);
				let df = fk * (Math.pow(2, detuneCents / 1200) - 1);
				if (Math.abs(df) > maxBeatHz)
					df = df < 0 ? -maxBeatHz : maxBeatHz;
				const wS = TWO_PI * (fk + df) * invSr;
				omegaS[outIdx] = wS;

				const gF = Math.exp(-aF * invSr);
				crF[outIdx] = gF * Math.cos(w);
				ciF[outIdx] = gF * Math.sin(w);
				rF[outIdx] = amp * fastShare * Math.sin(phiF);
				iF[outIdx] = amp * fastShare * Math.cos(phiF);

				const phiS = phiF + hash2(pitchClamped + 97, k) * 0.55;
				const gS = Math.exp(-aS * invSr);
				crS[outIdx] = gS * Math.cos(wS);
				ciS[outIdx] = gS * Math.sin(wS);
				rS[outIdx] = amp * slowShare * Math.sin(phiS);
				iS[outIdx] = amp * slowShare * Math.cos(phiS);
			} else {
				// Single mode uses blended mid-rate decay for smooth natural upper-partial tail
				const aMid = aS * 1.45;
				alphaF[outIdx] = aMid;
				omegaS[outIdx] = w;

				const g = Math.exp(-aMid * invSr);
				crF[outIdx] = g * Math.cos(w);
				ciF[outIdx] = g * Math.sin(w);
				rF[outIdx] = amp * Math.sin(phiF);
				iF[outIdx] = amp * Math.cos(phiF);
				rS[outIdx] = 0;
				iS[outIdx] = 0;
				crS[outIdx] = 0;
				ciS[outIdx] = 0;
			}

			outIdx++;
		}

		// Hammer felt thump / subtle mechanical strike transient
		const noiseFreq = clamp(320 + f0 * 0.48 + vNorm * 950, 250, 2400);
		const noiseTau = clamp(0.011 - (pitchClamped - 36) * 0.00009, 0.004, 0.013);
		voice.noiseAmp = 0.20 * Math.pow(vNorm, 0.65); // velocityGain already applies vNorm^1.85
		voice.noiseDecay = Math.exp(-invSr / noiseTau);
		voice.noiseCut = 1 - Math.exp(-TWO_PI * noiseFreq * invSr);
		voice.noiseLp1 = 0;
		voice.noiseLp2 = 0;
		voice.noiseDcPrev = 0;
		voice.noiseDcOut = 0;
		voice.noiseRng = ((pitchClamped + 1) * 2654435761 ^ (velocity + 7) * 40503 ^ (this.#voiceCounter + 1) * 2246822519) | 0;
		if (voice.noiseRng === 0)
			voice.noiseRng = 123456789;

		voice.pitch = pitchClamped;
		voice.state = VoiceState.attack;
		voice.age = ++this.#voiceCounter;
		voice.velocityGain = velocityGain;
		voice.baseAmp = velocityGain;
		voice.retriggerFade = 1;
		voice.retriggerFadeStep = 0;
		voice.attackProgress = 0;
		voice.attackStep = 1 / (attackSec * sampleRate);
		voice.releaseScale = Math.max(0.05, this.release / DEFAULT_RELEASE);
		voice.isDampered = pitchClamped <= 90; // Top ~1.5 octaves of a real piano have no dampers
		voice.releaseTime = 0;
		voice.maxReleaseTime = 1.5;
		voice.totalCount = totalCount;
		voice.dualCount = dualCount;
		voice.blockPeak = 1;
		voice.releasePeak = 1;
	}

	#applyDamper(voice: PianoVoice, sampleRate: number): void {
		if (voice.state === VoiceState.release)
			return;

		voice.state = VoiceState.release;
		voice.releaseTime = 0;

		const invSr = 1 / sampleRate;
		const relScale = Math.max(0.05, this.release / DEFAULT_RELEASE);
		voice.releaseScale = relScale;

		// Notes above F#6 (MIDI 90) have no dampers on a real piano — they ring naturally
		if (!voice.isDampered && this.release >= 0.08) {
			voice.maxReleaseTime = 2.5;
			return;
		}

		// Pitch-dependent felt damper time constant (bass rings slightly longer than treble)
		const tauBase = relScale * clamp(0.068 * Math.pow(2, (56 - voice.pitch) / 42), 0.022, 0.145);
		const invTauBase = 1 / tauBase;
		voice.maxReleaseTime = Math.max(0.18, tauBase * 8.5);

		const { dualCount, totalCount, crF, ciF, crS, ciS, omega, omegaS, alphaF, alphaS } = voice;

		for (let i = 0; i < totalCount; i++) {
			// Higher partials are muted much faster by soft felt damper
			const dampRate = invTauBase * (1 + 0.18 * i);
			const newAF = alphaF[i] > dampRate ? alphaF[i] : dampRate;
			alphaF[i] = newAF;
			const gF = Math.exp(-newAF * invSr);
			const wF = omega[i];
			crF[i] = gF * Math.cos(wF);
			ciF[i] = gF * Math.sin(wF);

			if (i < dualCount) {
				const newAS = alphaS[i] > dampRate * 0.92 ? alphaS[i] : dampRate * 0.92;
				alphaS[i] = newAS;
				const gS = Math.exp(-newAS * invSr);
				const wS = omegaS[i];
				crS[i] = gS * Math.cos(wS);
				ciS[i] = gS * Math.sin(wS);
			}
		}
	}

	#stealIfNeeded(maxVoices: number): void {
		const voices = this.#voices;
		while (voices.length >= maxVoices) {
			// Prefer stealing the quietest releasing voice; otherwise the quietest oldest voice
			let victimIdx = 0;
			let bestScore = Infinity;

			for (let i = 0; i < voices.length; i++) {
				const v = voices[i];
				const relBonus = v.state === VoiceState.release ? 0.08 : 1.0;
				const score = v.blockPeak * v.baseAmp * relBonus;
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

	override noteOn(pitch: number, velocity?: number | nul): void {
		const sampleRate = this.sampleRate;
		this.#ensureBus(sampleRate);

		const vel = velocity == null ? 80 : velocity;
		if (vel <= 0) {
			this.noteOff(pitch);
			return;
		}

		// Gracefully damp/crossfade any already-ringing voice on the exact same pitch
		const voices = this.#voices;
		const fadeStep = 1 / Math.max(1, 0.012 * sampleRate);
		for (let i = 0; i < voices.length; i++) {
			const v = voices[i];
			if (v.pitch === pitch && v.retriggerFadeStep === 0) {
				this.#applyDamper(v, sampleRate);
				v.retriggerFadeStep = fadeStep;
			}
		}

		this.#stealIfNeeded(Math.max(1, this.maxVoices));

		const voice = this.#acquireVoice();
		this.#initVoice(voice, pitch, vel, sampleRate, this.gain);
		voices.push(voice);
	}

	override noteOff(pitch: number): void {
		const voices = this.#voices;
		const sampleRate = this.sampleRate;
		for (let i = 0; i < voices.length; i++) {
			const v = voices[i];
			if (v.pitch === pitch && v.state !== VoiceState.release)
				this.#applyDamper(v, sampleRate);
		}
	}

	override allNoteOff(force?: boolean | nul): void {
		const voices = this.#voices;
		if (force) {
			for (let i = 0; i < voices.length; i++)
				this.#recycleVoice(voices[i]);
			voices.length = 0;
			this.#resetBus();
			return;
		}

		const sampleRate = this.sampleRate;
		for (let i = 0; i < voices.length; i++)
			this.#applyDamper(voices[i], sampleRate);
	}

	#renderVoice(voice: PianoVoice, samples: nwa.Samples, length: number, sampleRate: number): boolean {
		const {
			dualCount, totalCount,
			rF, iF, crF, ciF,
			rS, iS, crS, ciS
		} = voice;

		const vGain = voice.velocityGain;
		let state = voice.state;
		let attackProgress = voice.attackProgress;
		const attackStep = voice.attackStep;
		let retriggerFade = voice.retriggerFade;
		const retriggerFadeStep = voice.retriggerFadeStep;
		let releaseTime = voice.releaseTime;
		const invSr = 1 / sampleRate;

		let noiseAmp = voice.noiseAmp;
		const noiseDecay = voice.noiseDecay;
		const noiseCut = voice.noiseCut;
		let noiseLp1 = voice.noiseLp1;
		let noiseLp2 = voice.noiseLp2;
		let noiseDcPrev = voice.noiseDcPrev;
		let noiseDcOut = voice.noiseDcOut;
		let rng = voice.noiseRng;

		let blockPeak = 0;

		for (let s = 0; s < length; s++) {
			// Sum dual-mode coupled partials (fast vertical + slow beating horizontal/unison)
			let sum = 0;
			for (let k = 0; k < dualCount; k++) {
				const rf = rF[k];
				const imf = iF[k];
				const cRF = crF[k];
				const cIF = ciF[k];
				const nrf = rf * cRF - imf * cIF;
				iF[k] = rf * cIF + imf * cRF;
				rF[k] = nrf;

				const rs = rS[k];
				const ims = iS[k];
				const cRS = crS[k];
				const cIS = ciS[k];
				const nrs = rs * cRS - ims * cIS;
				iS[k] = rs * cIS + ims * cRS;
				rS[k] = nrs;

				sum += nrf + nrs;
			}

			// Sum remaining single-mode upper partials
			for (let k = dualCount; k < totalCount; k++) {
				const rf = rF[k];
				const imf = iF[k];
				const cRF = crF[k];
				const cIF = ciF[k];
				const nrf = rf * cRF - imf * cIF;
				iF[k] = rf * cIF + imf * cRF;
				rF[k] = nrf;
				sum += nrf;
			}

			// Subtle felt hammer thump / action strike noise burst
			if (noiseAmp > 0.0004) {
				rng ^= rng << 13;
				rng ^= rng >>> 17;
				rng ^= rng << 5;
				const white = (rng * 4.656612873077393e-10);
				noiseLp1 += noiseCut * (white - noiseLp1);
				noiseLp2 += noiseCut * (noiseLp1 - noiseLp2);
				// Gentle DC/sub-rumble block
				const hp = noiseLp2 - noiseDcPrev + 0.96 * noiseDcOut;
				noiseDcPrev = noiseLp2;
				noiseDcOut = hp;
				sum += hp * noiseAmp;
				noiseAmp *= noiseDecay;
			} else {
				noiseAmp = 0;
			}

			let env = 1;
			if (state === VoiceState.attack) {
				attackProgress += attackStep;
				if (attackProgress >= 1) {
					state = VoiceState.sustain;
					attackProgress = 1;
				} else {
					env = attackProgress * attackProgress * (3 - 2 * attackProgress);
				}
			} else if (state === VoiceState.release) {
				releaseTime += invSr;
				// Smooth tail fade near the end of maxReleaseTime to guarantee zero click
				const remain = voice.maxReleaseTime - releaseTime;
				if (remain <= 0) {
					voice.state = state;
					return false;
				}
				if (remain < 0.025)
					env = remain * 40;
			}

			if (retriggerFadeStep > 0) {
				retriggerFade -= retriggerFadeStep;
				if (retriggerFade <= 0)
					return false;
				env *= retriggerFade;
			}

			const out = sum * vGain * env;
			const absOut = out < 0 ? -out : out;
			if (absOut > blockPeak)
				blockPeak = absOut;
			samples[s] += out;
		}

		voice.state = state;
		voice.attackProgress = attackProgress;
		voice.retriggerFade = retriggerFade;
		voice.releaseTime = releaseTime;
		voice.noiseAmp = noiseAmp;
		voice.noiseLp1 = noiseLp1;
		voice.noiseLp2 = noiseLp2;
		voice.noiseDcPrev = noiseDcPrev;
		voice.noiseDcOut = noiseDcOut;
		voice.noiseRng = rng;
		voice.blockPeak = blockPeak;

		// Reap voice once silent (< ~ -86 dB relative to unit or below 1.2e-5 absolute after attack)
		if (state !== VoiceState.attack && blockPeak < 1.2e-5) {
			// Verify no slow beating partial is momentarily crossing zero by checking exact vector magnitude
			let maxMagSq = 0;
			for (let k = 0; k < totalCount; k++) {
				const mf = rF[k] * rF[k] + iF[k] * iF[k];
				if (mf > maxMagSq)
					maxMagSq = mf;
				if (k < dualCount) {
					const ms = rS[k] * rS[k] + iS[k] * iS[k];
					if (ms > maxMagSq)
						maxMagSq = ms;
				}
			}
			const absMax = Math.sqrt(maxMagSq) * vGain;
			if (absMax < 2e-5)
				return false;
		}

		return true;
	}

	#processBus(samples: nwa.Samples, length: number): void {
		const b0 = this.#fdnBuf0;
		const b1 = this.#fdnBuf1;
		const b2 = this.#fdnBuf2;
		const b3 = this.#fdnBuf3;
		const l0 = b0.length;
		const l1 = b1.length;
		const l2 = b2.length;
		const l3 = b3.length;

		let i0 = this.#fdnIdx0;
		let i1 = this.#fdnIdx1;
		let i2 = this.#fdnIdx2;
		let i3 = this.#fdnIdx3;
		let lp0 = this.#fdnLp0;
		let lp1 = this.#fdnLp1;
		let lp2 = this.#fdnLp2;
		let lp3 = this.#fdnLp3;

		const fb = this.#fdnFeedback;
		const damp = this.#fdnDamp;
		const oneMinusDamp = 1 - damp;
		const wet = this.#fdnWet;
		const dry = 0.94;
		const bodyLpC = this.#bodyLpCoeff;
		let blp1 = this.#bodyLp1;
		let blp2 = this.#bodyLp2;

		let energy = this.#fdnEnergy;

		for (let s = 0; s < length; s++) {
			// Gentle 2-pole low-pass soundboard warmth polish
			const raw = samples[s];
			blp1 += bodyLpC * (raw - blp1);
			blp2 += bodyLpC * (blp1 - blp2);
			const x = blp2;

			// Read 4 delay lines
			const d0 = b0[i0];
			const d1 = b1[i1];
			const d2 = b2[i2];
			const d3 = b3[i3];

			// 1-pole low-pass damping inside reverb loop for warm wooden tail
			lp0 = oneMinusDamp * d0 + damp * lp0;
			lp1 = oneMinusDamp * d1 + damp * lp1;
			lp2 = oneMinusDamp * d2 + damp * lp2;
			lp3 = oneMinusDamp * d3 + damp * lp3;

			// 4x4 orthogonal Hadamard mixing matrix (factor 0.5)
			const t0 = lp0 + lp1;
			const t1 = lp0 - lp1;
			const t2 = lp2 + lp3;
			const t3 = lp2 - lp3;
			const m0 = (t0 + t2) * 0.5;
			const m1 = (t1 + t3) * 0.5;
			const m2 = (t0 - t2) * 0.5;
			const m3 = (t1 - t3) * 0.5;

			// Inject dry signal with alternating polarity for diffuse soundboard image
			const xIn = x * 0.5;
			b0[i0] = m0 * fb + xIn;
			b1[i1] = m1 * fb - xIn;
			b2[i2] = m2 * fb + xIn;
			b3[i3] = m3 * fb - xIn;

			if (++i0 >= l0) i0 = 0;
			if (++i1 >= l1) i1 = 0;
			if (++i2 >= l2) i2 = 0;
			if (++i3 >= l3) i3 = 0;

			const rev = (d0 - d1 + d2 - d3) * 0.5;
			const y = x * dry + rev * wet;
			samples[s] = softLimit(y);

			const mag = Math.abs(rev) + Math.abs(x);
			energy = energy * 0.999 + mag * 0.001;
		}

		this.#fdnIdx0 = i0;
		this.#fdnIdx1 = i1;
		this.#fdnIdx2 = i2;
		this.#fdnIdx3 = i3;
		this.#fdnLp0 = lp0;
		this.#fdnLp1 = lp1;
		this.#fdnLp2 = lp2;
		this.#fdnLp3 = lp3;
		this.#bodyLp1 = blp1;
		this.#bodyLp2 = blp2;
		this.#fdnEnergy = energy;
	}

	override _process<T extends nwa.Samples>(samples: T): T {
		const length = samples.length;
		if (length <= 0)
			return samples;

		const voices = this.#voices;
		const sampleRate = this.sampleRate;
		this.#ensureBus(sampleRate);

		if (voices.length === 0 && this.#fdnEnergy < 1e-6)
			return samples;

		// Render in fixed L1-cache-friendly chunks so memory stays constant (4 KB)
		// and finished voices are reaped promptly even on large render buffers.
		const mix = this.#mixBuf;
		let offset = 0;

		while (offset < length) {
			if (voices.length === 0 && this.#fdnEnergy < 1e-6)
				break;

			const chunk = Math.min(MIX_CHUNK_SIZE, length - offset);
			const mixView = chunk === MIX_CHUNK_SIZE ? mix : mix.subarray(0, chunk);
			mixView.fill(0);

			let writeIdx = 0;
			for (let i = 0; i < voices.length; i++) {
				const voice = voices[i];
				if (this.#renderVoice(voice, mixView, chunk, sampleRate)) {
					voices[writeIdx++] = voice;
				} else {
					this.#recycleVoice(voice);
				}
			}
			voices.length = writeIdx;

			this.#processBus(mixView, chunk);

			for (let i = 0; i < chunk; i++)
				samples[offset + i] += mixView[i];

			offset += chunk;
		}

		return samples;
	}
}
