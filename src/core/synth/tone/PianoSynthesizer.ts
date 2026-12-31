import ToneSynthesizer, { ToneVoice, VoiceState } from "./ToneSynthesizer.js";
import {
	ANCHOR_PITCH_COUNT,
	ANCHOR_PITCH_MIN,
	ANCHOR_PITCH_STEP,
	DB_TO_LIN,
	DECAY_FAST,
	DECAY_SLOW,
	HF_DECAY_SLOPE,
	INHARM_B,
	MAX_MODEL_PARTIALS,
	NOISE_CENTROID,
	NOISE_LEVEL,
	PARTIAL_DB,
	PITCH_RMS_REF,
	SLOW_SHARE,
	STRETCH_CENTS,
	VEL_ANCHORS,
	VEL_GAIN,
	VEL_LAYER_COUNT
} from "./pianoData.js";

const TWO_PI = 2 * Math.PI;
const MAX_PARTIALS = MAX_MODEL_PARTIALS;
const DEFAULT_RELEASE = 0.22;
const DEFAULT_ATTACK = 0.0025;
const RETRIGGER_FADE_SEC = 0.012;

// Hadamard FDN base delay lengths (seconds) — mutually prime at 44.1 / 48 kHz
const FDN_BASE_DELAYS = [0.029729, 0.037104, 0.041896, 0.053271];

// Reusable scratch buffers to keep PianoVoice.init() allocation-free
const tmpAmps = new Float64Array(MAX_PARTIALS);
const tmpFreqs = new Float64Array(MAX_PARTIALS);
const tmpDualIdx = new Int32Array(MAX_PARTIALS);
const tmpSingleIdx = new Int32Array(MAX_PARTIALS);

function clamp(x: number, min: number, max: number): number {
	return x < min ? min : x > max ? max : x;
}

// Deterministic pseudo-random offset in [-1, 1] for subtle per-key/per-partial organic variation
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

// Linear interpolation in a 30-element pitch anchor table
function lerpPitchTable(table: readonly number[], pIdx: number, pFrac: number): number {
	const a = table[pIdx];
	if (pFrac === 0 || pIdx + 1 >= ANCHOR_PITCH_COUNT)
		return a;
	return a + (table[pIdx + 1] - a) * pFrac;
}

// Log-domain interpolation for positive exponential parameters (B, decay rates)
function logLerpPitchTable(table: readonly number[], pIdx: number, pFrac: number): number {
	const a = table[pIdx];
	if (pFrac === 0 || pIdx + 1 >= ANCHOR_PITCH_COUNT)
		return a;
	const b = table[pIdx + 1];
	return a * Math.pow(b / a, pFrac);
}

// Interpolate measured velocity RMS curve (vNorm in [0, 1])
function lookupVelocityGain(vNorm: number): number {
	if (vNorm <= VEL_ANCHORS[0]) {
		// Smoothly taper below lowest sampled velocity layer (never jumps abruptly)
		const t = Math.max(0.05, vNorm / VEL_ANCHORS[0]);
		return VEL_GAIN[0] * Math.pow(t, 1.35);
	}
	for (let i = 0; i < VEL_LAYER_COUNT - 1; i++) {
		const a = VEL_ANCHORS[i];
		const b = VEL_ANCHORS[i + 1];
		if (vNorm <= b) {
			const t = (vNorm - a) / (b - a);
			return VEL_GAIN[i] + (VEL_GAIN[i + 1] - VEL_GAIN[i]) * t;
		}
	}
	// Gentle extrapolation above highest sampled velocity anchor (layer 16 ~ MIDI 123)
	const tail = (vNorm - VEL_ANCHORS[VEL_LAYER_COUNT - 1]) / (1 - VEL_ANCHORS[VEL_LAYER_COUNT - 1]);
	return VEL_GAIN[VEL_LAYER_COUNT - 1] * (1 + 0.08 * tail);
}

// Locate bounding velocity anchors and interpolation fraction
function findVelBracket(vNorm: number): { vLo: number; vHi: number; vFrac: number } {
	if (vNorm <= VEL_ANCHORS[0])
		return { vLo: 0, vHi: 0, vFrac: 0 };
	const last = VEL_LAYER_COUNT - 1;
	if (vNorm >= VEL_ANCHORS[last])
		return { vLo: last, vHi: last, vFrac: 0 };
	for (let i = 0; i < last; i++) {
		if (vNorm <= VEL_ANCHORS[i + 1]) {
			const t = (vNorm - VEL_ANCHORS[i]) / (VEL_ANCHORS[i + 1] - VEL_ANCHORS[i]);
			return { vLo: i, vHi: i + 1, vFrac: t };
		}
	}
	return { vLo: last, vHi: last, vFrac: 0 };
}

// Pitch-dependent maximum partial count for realtime performance balance
function maxPartialsForPitch(pitch: number): number {
	if (pitch <= 36)
		return 36;
	if (pitch <= 48)
		return 30;
	if (pitch <= 60)
		return 24;
	if (pitch <= 72)
		return 16;
	if (pitch <= 84)
		return 10;
	if (pitch <= 96)
		return 6;
	return 4;
}

// Pitch-dependent maximum dual-mode (coupled double-decay/beating) partials
function maxDualPartialsForPitch(pitch: number): number {
	if (pitch <= 48)
		return 12;
	if (pitch <= 66)
		return 9;
	if (pitch <= 80)
		return 6;
	return 3;
}

/**
 * Data-tuned physics-based concert grand piano voice modeling measured
 * partial spectra, strike-point comb notches, velocity-dependent hammer
 * hardness, stiff-string inharmonicity, Railsback stretch tuning, coupled
 * fast/slow double-decay partials with unison beating, dual-band hammer
 * strike transient, and felt damper release.
 */
export class PianoVoice extends ToneVoice {
	// Release metadata
	isDampered: boolean = true;
	releaseTime: number = 0;
	maxReleaseTime: number = 2.0;

	// Partial bank layout:
	//   [0, dualCount)          -> fast + slow coupled beating modes
	//   [dualCount, totalCount) -> single damped mode
	totalCount: number = 0;
	dualCount: number = 0;

	// Flat typed arrays for cache-friendly, branchless inner loop
	readonly rF: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly iF: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly crF: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly ciF: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly rS: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly iS: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly crS: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly ciS: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly omega: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly omegaS: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly alphaF: Float64Array = new Float64Array(MAX_PARTIALS);
	readonly alphaS: Float64Array = new Float64Array(MAX_PARTIALS);

	// Dual-component hammer strike transient (woody soundboard knock + brief high felt click)
	noiseAmp: number = 0;
	noiseDecay: number = 0.99;
	noiseLp1: number = 0;
	noiseLp2: number = 0;
	noiseDcPrev: number = 0;
	noiseDcOut: number = 0;
	noiseCut: number = 0.1;
	thumpAmp: number = 0;
	thumpDecay: number = 0.99;
	thumpLp1: number = 0;
	thumpLp2: number = 0;
	thumpCut: number = 0.02;
	clickAmp: number = 0;
	clickDecay: number = 0.95;
	clickCut: number = 0.3;
	clickLp: number = 0;
	clickHpPrev: number = 0;
	noiseRng: number = 1;

	override init(synth: ToneSynthesizer, pitch: number, velocity: number, sampleRate: number, age: number): void {
		const vNorm = clamp(velocity / 127, 0.02, 1);
		const pitchClamped = clamp(pitch, 0, 127);

		// Map MIDI pitch onto measured anchor grid [21..108], step 3 semitones
		const pPos = clamp((pitchClamped - ANCHOR_PITCH_MIN) / ANCHOR_PITCH_STEP, 0, ANCHOR_PITCH_COUNT - 1);
		const pIdx = Math.min(ANCHOR_PITCH_COUNT - 1, Math.floor(pPos));
		const pFrac = pPos - pIdx;
		const pHi = pIdx + 1 < ANCHOR_PITCH_COUNT ? pIdx + 1 : pIdx;

		const { vLo, vHi, vFrac } = findVelBracket(vNorm);

		// Equal-temperament pitch shifted by measured Railsback stretch tuning
		const fEq = synth.tuning * Math.pow(2, (pitchClamped - 69) / 12);
		const stretch = lerpPitchTable(STRETCH_CENTS, pIdx, pFrac);
		const f0 = fEq * Math.pow(2, stretch / 1200);
		const B = logLerpPitchTable(INHARM_B, pIdx, pFrac);
		const invBaseNorm = 1 / Math.sqrt(1 + B);

		// Measured velocity loudness curve + blended concert-grand register contour
		const velCurve = lookupVelocityGain(vNorm);
		const rmsContour = lerpPitchTable(PITCH_RMS_REF, pIdx, pFrac);
		const regGain = clamp(0.45 + 0.55 * (rmsContour / 0.145), 0.55, 1.25);
		const velocityGain = synth.gain * 2.35 * velCurve * regGain;

		// Pitch- & velocity-dependent attack rise (scaled relative to default synth.attack)
		const atkRatio = Math.max(0.15, synth.attack / DEFAULT_ATTACK);
		const baseAtkSec = clamp(0.0115 * Math.pow(2, (48 - pitchClamped) / 30), 0.0018, 0.016);
		const velAtkScale = 1.28 - 0.52 * vNorm;
		const attackSec = clamp(baseAtkSec * atkRatio * velAtkScale, 0.0008, 0.032);

		// Measured two-stage decay rates (1/s) and slow-mode amplitude share
		const baseAF = logLerpPitchTable(DECAY_FAST, pIdx, pFrac);
		const baseAS = logLerpPitchTable(DECAY_SLOW, pIdx, pFrac);
		const slowShareBase = clamp(lerpPitchTable(SLOW_SHARE, pIdx, pFrac), 0.04, 0.52);
		const hfSlope = lerpPitchTable(HF_DECAY_SLOPE, pIdx, pFrac);

		// Slightly faster initial decay on harder strikes (nonlinear hammer-bridge energy transfer)
		const velFastMult = 0.88 + 0.24 * vNorm;
		const aFBase = baseAF * velFastMult;
		const aSBase = Math.min(aFBase * 0.65, baseAS);

		// Unison detuning spread (cents) — bass single wound, tenor bichord, mid/treble trichord
		const unisonCents = pitchClamped <= 28
			? 0.45
			: pitchClamped <= 43
				? 1.05
				: clamp(1.35 - (pitchClamped - 55) * 0.012, 0.65, 1.45);

		const maxPartials = maxPartialsForPitch(pitchClamped);
		const maxDual = maxDualPartialsForPitch(pitchClamped);
		const nyquistLimit = sampleRate * 0.44;
		const invSr = 1 / sampleRate;

		const base00 = (pIdx * VEL_LAYER_COUNT + vLo) * MAX_MODEL_PARTIALS;
		const base01 = (pIdx * VEL_LAYER_COUNT + vHi) * MAX_MODEL_PARTIALS;
		const base10 = (pHi * VEL_LAYER_COUNT + vLo) * MAX_MODEL_PARTIALS;
		const base11 = (pHi * VEL_LAYER_COUNT + vHi) * MAX_MODEL_PARTIALS;

		// Soft gentle brightness trim for very soft velocities below anchor v1
		const subV1Tilt = vNorm < VEL_ANCHORS[0]
			? (VEL_ANCHORS[0] - vNorm) / VEL_ANCHORS[0] * 1.8
			: 0;

		// Pass 1: bilinearly interpolate measured partial amplitudes (in dB domain)
		let count = 0;
		let sumEnergy = 0;
		let maxRaw = 0;

		for (let k = 1; k <= maxPartials; k++) {
			const fk = f0 * k * Math.sqrt(1 + B * k * k) * invBaseNorm;
			if (fk > nyquistLimit)
				break;

			const ki = k - 1;
			const db00 = PARTIAL_DB[base00 + ki];
			const db01 = PARTIAL_DB[base01 + ki];
			const db10 = PARTIAL_DB[base10 + ki];
			const db11 = PARTIAL_DB[base11 + ki];

			const db0 = db00 + (db01 - db00) * vFrac;
			const db1 = db10 + (db11 - db10) * vFrac;
			let attDb = db0 + (db1 - db0) * pFrac;
			if (subV1Tilt > 0)
				attDb += subV1Tilt * ki;

			if (attDb >= 70) {
				tmpAmps[count] = 0;
				tmpFreqs[count] = fk;
				count++;
				continue;
			}

			// Exact 0.1 dB LUT conversion
			const linIdx = attDb <= 0 ? 0 : attDb >= 72 ? 720 : Math.round(attDb * 10);
			let amp = DB_TO_LIN[linIdx];

			// Subtle deterministic organic variation (±4%) between adjacent interpolated keys
			if (pFrac > 0.01)
				amp *= 1 + 0.04 * hash2(pitchClamped, k);

			tmpAmps[count] = amp;
			tmpFreqs[count] = fk;
			sumEnergy += amp * amp;
			if (amp > maxRaw)
				maxRaw = amp;
			count++;
		}

		// Normalize partial bank RMS so pitch & velocity dynamics match measured curves cleanly
		const rmsNorm = sumEnergy > 1e-12 ? 1 / Math.sqrt(sumEnergy) : 1;
		const cutoffAmp = maxRaw * 0.0032; // prune partials below -50 dB

		// Pass 2: partition surviving partials into dual-mode and single-mode sections
		let dualCount = 0;
		let singleCount = 0;
		for (let n = 0; n < count; n++) {
			if (tmpAmps[n] < cutoffAmp)
				continue;
			const k = n + 1;
			if (k <= maxDual && tmpAmps[n] >= maxRaw * 0.08)
				tmpDualIdx[dualCount++] = n;
			else
				tmpSingleIdx[singleCount++] = n;
		}

		const totalCount = dualCount + singleCount;
		const { rF, iF, crF, ciF, rS, iS, crS, ciS, omega, omegaS, alphaF, alphaS } = this;

		for (let outIdx = 0; outIdx < totalCount; outIdx++) {
			const isDual = outIdx < dualCount;
			const n = isDual ? tmpDualIdx[outIdx] : tmpSingleIdx[outIdx - dualCount];
			const k = n + 1;
			const fk = tmpFreqs[n];
			const amp = tmpAmps[n] * rmsNorm;
			const w = TWO_PI * fk * invSr;

			// Measured harmonic- & frequency-dependent damping (sublinear growth keeps bass/mid shimmer alive)
			const lossFast = 1 + hfSlope * 0.55 * Math.sqrt(k - 1) + 0.08 * Math.pow(fk / 3200, 1.15);
			const lossSlow = 1 + hfSlope * 0.25 * Math.sqrt(k - 1) + 0.05 * Math.pow(fk / 3600, 1.1);
			const aF = Math.min(28, aFBase * lossFast);
			const aS = Math.min(aF * 0.85, aSBase * lossSlow);

			omega[outIdx] = w;
			alphaF[outIdx] = aF;
			alphaS[outIdx] = aS;

			// Slight deterministic phase dispersion avoids unnatural laser-like crest spike
			const phiF = hash2(pitchClamped + 19, k) * 0.35;

			if (isDual) {
				// True measured double-decay split: strong initial drop + long singing tail
				const slowShare = clamp(slowShareBase * (1 + 0.25 * Math.exp(-(k - 1) * 0.5)), 0.04, 0.52);
				const fastShare = 1 - slowShare;

				// Alternating slight detuning polarity for organic bichord/trichord shimmer
				const detuneSign = (k & 1) === 0 ? 1 : -1;
				const detuneCents = unisonCents * (0.68 + 0.32 * Math.abs(hash2(pitchClamped + 53, k))) * detuneSign;
				const maxBeatHz = clamp(1.75 - (pitchClamped - 58) * 0.014, 0.75, 1.9);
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

				const phiS = phiF + hash2(pitchClamped + 97, k) * 0.65;
				const gS = Math.exp(-aS * invSr);
				crS[outIdx] = gS * Math.cos(wS);
				ciS[outIdx] = gS * Math.sin(wS);
				rS[outIdx] = amp * slowShare * Math.sin(phiS);
				iS[outIdx] = amp * slowShare * Math.cos(phiS);
			} else {
				// Smooth upper-partial decay preserving authentic harmonic sustain tail
				const aMid = Math.min(18, aS * 1.45 + aF * 0.28);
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
		}

		// Multi-component hammer strike transient calibrated from measured spectra
		const nLvl = lerpPitchTable(NOISE_LEVEL, pIdx, pFrac);
		const nCent = lerpPitchTable(NOISE_CENTROID, pIdx, pFrac);
		const noiseFreq = clamp(nCent * (0.65 + 0.55 * vNorm), 220, Math.min(3600, sampleRate * 0.36));
		const noiseTau = clamp(0.015 - (pitchClamped - 30) * 0.00010, 0.006, 0.018);
		this.noiseAmp = nLvl * (0.50 + 1.05 * Math.pow(vNorm, 0.85));
		this.noiseDecay = Math.exp(-invSr / noiseTau);
		this.noiseCut = 1 - Math.exp(-TWO_PI * noiseFreq * invSr);
		this.noiseLp1 = 0;
		this.noiseLp2 = 0;
		this.noiseDcPrev = 0;
		this.noiseDcOut = 0;

		// Low-mid woody keybed / soundboard thump (~110-280 Hz, present across entire keyboard)
		// Especially vital in upper treble (C6-C8) where acoustic keybed knock is clearly audible.
		const thumpFreq = clamp(120 + (pitchClamped - 40) * 2.3, 95, 310);
		const thumpWeight = pitchClamped >= 90 ? 0.42 : (pitchClamped >= 72 ? 0.24 : 0.14);
		this.thumpAmp = thumpWeight * (0.45 + 0.95 * Math.pow(vNorm, 0.75));
		this.thumpDecay = Math.exp(-invSr / 0.025);
		this.thumpCut = 1 - Math.exp(-TWO_PI * thumpFreq * invSr);
		this.thumpLp1 = 0;
		this.thumpLp2 = 0;

		// Brief crisp hammer-felt/air click (~2.5-6 kHz)
		const clickWeight = pitchClamped >= 84 ? 0.12 : (pitchClamped <= 36 ? 0.08 : 0.05);
		this.clickAmp = clickWeight * Math.pow(vNorm, 1.2) * (0.6 + 0.7 * nLvl);
		this.clickDecay = Math.exp(-invSr / 0.0034);
		this.clickCut = 1 - Math.exp(-TWO_PI * Math.min(5800, sampleRate * 0.38) * invSr);
		this.clickLp = 0;
		this.clickHpPrev = 0;

		this.noiseRng = ((pitchClamped + 1) * 2654435761 ^ (velocity + 7) * 40503 ^ age * 2246822519) | 0;
		if (this.noiseRng === 0)
			this.noiseRng = 123456789;

		this.pitch = pitch;
		this.state = VoiceState.attack;
		this.age = age;
		this.velocityGain = velocityGain;
		this.baseAmp = velocityGain;
		this.retriggerFade = 1;
		this.retriggerFadeStep = 0;
		this.attackProgress = 0;
		this.attackStep = 1 / (attackSec * sampleRate);
		this.releaseProgress = 0;
		this.releaseStep = 0;
		this.phase = 0;
		this.phaseIncrement = 0;
		this.isDampered = pitchClamped <= 90; // Top ~1.5 octaves have no dampers on a grand piano
		this.releaseTime = 0;
		this.maxReleaseTime = 2.0;
		this.totalCount = totalCount;
		this.dualCount = dualCount;
		this.blockPeak = 1;
	}

	override release(synth: ToneSynthesizer, sampleRate: number): void {
		if (this.state === VoiceState.release)
			return;

		this.state = VoiceState.release;
		this.releaseTime = 0;

		const invSr = 1 / sampleRate;
		const relScale = Math.max(0.05, synth.release / DEFAULT_RELEASE);

		// Notes above F#6 (MIDI 90) have no dampers on a real piano — they ring freely
		if (!this.isDampered && synth.release >= 0.08) {
			this.maxReleaseTime = 2.5;
			return;
		}

		// Pitch-dependent felt damper time constant (bass settles slightly slower than treble)
		const pitchClamped = clamp(this.pitch, 0, 127);
		const tauBase = relScale * clamp(0.072 * Math.pow(2, (56 - pitchClamped) / 42), 0.024, 0.16);
		const invTauBase = 1 / tauBase;
		this.maxReleaseTime = Math.max(0.18, tauBase * 8.5);

		// Subtle felt damper thump on key release (soft, muted low-mid bump)
		if (this.retriggerFadeStep === 0 && this.blockPeak > 0.002) {
			this.noiseAmp = Math.max(this.noiseAmp, 0.022);
			this.noiseDecay = Math.exp(-invSr / 0.0095);
			this.noiseCut = 1 - Math.exp(-TWO_PI * clamp(280 + pitchClamped * 6, 300, 900) * invSr);
		}

		const { dualCount, totalCount, crF, ciF, crS, ciS, omega, omegaS, alphaF, alphaS } = this;

		for (let i = 0; i < totalCount; i++) {
			// Felt damper mutes upper partials noticeably faster than the fundamental
			const dampRate = invTauBase * (1 + 0.2 * i);
			const newAF = alphaF[i] > dampRate ? alphaF[i] : dampRate;
			alphaF[i] = newAF;
			const gF = Math.exp(-newAF * invSr);
			const wF = omega[i];
			crF[i] = gF * Math.cos(wF);
			ciF[i] = gF * Math.sin(wF);

			if (i < dualCount) {
				const newAS = alphaS[i] > dampRate * 0.9 ? alphaS[i] : dampRate * 0.9;
				alphaS[i] = newAS;
				const gS = Math.exp(-newAS * invSr);
				const wS = omegaS[i];
				crS[i] = gS * Math.cos(wS);
				ciS[i] = gS * Math.sin(wS);
			}
		}
	}

	override render(synth: ToneSynthesizer, samples: nwa.Samples, offset: number, length: number, sampleRate: number): boolean {
		const {
			dualCount, totalCount,
			rF, iF, crF, ciF,
			rS, iS, crS, ciS
		} = this;

		const vGain = this.velocityGain;
		let state = this.state;
		let attackProgress = this.attackProgress;
		const attackStep = this.attackStep;
		let retriggerFade = this.retriggerFade;
		const retriggerFadeStep = this.retriggerFadeStep;
		let releaseTime = this.releaseTime;
		const maxReleaseTime = this.maxReleaseTime;
		const invSr = 1 / sampleRate;

		let noiseAmp = this.noiseAmp;
		const noiseDecay = this.noiseDecay;
		const noiseCut = this.noiseCut;
		let noiseLp1 = this.noiseLp1;
		let noiseLp2 = this.noiseLp2;
		let noiseDcPrev = this.noiseDcPrev;
		let noiseDcOut = this.noiseDcOut;

		let clickAmp = this.clickAmp;
		const clickDecay = this.clickDecay;
		const clickCut = this.clickCut;
		let clickLp = this.clickLp;
		let clickHpPrev = this.clickHpPrev;

		let thumpAmp = this.thumpAmp;
		const thumpDecay = this.thumpDecay;
		const thumpCut = this.thumpCut;
		let thumpLp1 = this.thumpLp1;
		let thumpLp2 = this.thumpLp2;

		let rng = this.noiseRng;

		let blockPeak = 0;
		const end = offset + length;

		for (let s = offset; s < end; s++) {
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

			let env = 1;
			if (state === VoiceState.attack) {
				attackProgress += attackStep;
				if (attackProgress >= 1) {
					state = VoiceState.sustain;
					attackProgress = 1;
				} else {
					env = synth._smoothstep(attackProgress);
				}
			} else if (state === VoiceState.release) {
				releaseTime += invSr;
				const remain = maxReleaseTime - releaseTime;
				if (remain <= 0) {
					this.state = state;
					this.releaseTime = releaseTime;
					this.blockPeak = 0;
					return false;
				}
				if (remain < 0.025)
					env = remain * 40;
			}

			if (retriggerFadeStep > 0) {
				retriggerFade -= retriggerFadeStep;
				if (retriggerFade <= 0) {
					this.state = state;
					this.retriggerFade = 0;
					this.blockPeak = 0;
					return false;
				}
				env *= retriggerFade;
			}

			// Hammer transient fires immediately (not delayed by fundamental attack bloom)
			let trans = 0;
			if (noiseAmp > 0.0004 || thumpAmp > 0.0004 || clickAmp > 0.0004) {
				rng ^= rng << 13;
				rng ^= rng >>> 17;
				rng ^= rng << 5;
				const white = rng * 4.656612873077393e-10;

				if (noiseAmp > 0.0004) {
					noiseLp1 += noiseCut * (white - noiseLp1);
					noiseLp2 += noiseCut * (noiseLp1 - noiseLp2);
					const hp = noiseLp2 - noiseDcPrev + 0.96 * noiseDcOut;
					noiseDcPrev = noiseLp2;
					noiseDcOut = hp;
					trans += hp * noiseAmp;
					noiseAmp *= noiseDecay;
				} else {
					noiseAmp = 0;
				}

				if (thumpAmp > 0.0004) {
					thumpLp1 += thumpCut * (white - thumpLp1);
					thumpLp2 += thumpCut * (thumpLp1 - thumpLp2);
					trans += thumpLp2 * thumpAmp * 2.2;
					thumpAmp *= thumpDecay;
				} else {
					thumpAmp = 0;
				}

				if (clickAmp > 0.0004) {
					clickLp += clickCut * (white - clickLp);
					const chp = clickLp - clickHpPrev;
					clickHpPrev = clickLp;
					trans += chp * clickAmp;
					clickAmp *= clickDecay;
				} else {
					clickAmp = 0;
				}

				if (retriggerFadeStep > 0)
					trans *= retriggerFade;
			}

			const out = (sum * env + trans) * vGain;
			const absOut = out < 0 ? -out : out;
			if (absOut > blockPeak)
				blockPeak = absOut;
			samples[s] += out;
		}

		this.state = state;
		this.attackProgress = attackProgress;
		this.retriggerFade = retriggerFade;
		this.releaseTime = releaseTime;
		this.noiseAmp = noiseAmp;
		this.noiseLp1 = noiseLp1;
		this.noiseLp2 = noiseLp2;
		this.noiseDcPrev = noiseDcPrev;
		this.noiseDcOut = noiseDcOut;
		this.thumpAmp = thumpAmp;
		this.thumpLp1 = thumpLp1;
		this.thumpLp2 = thumpLp2;
		this.clickAmp = clickAmp;
		this.clickLp = clickLp;
		this.clickHpPrev = clickHpPrev;
		this.noiseRng = rng;
		this.blockPeak = blockPeak;

		// Reap voice once silent (< -86 dB relative)
		if (state !== VoiceState.attack && blockPeak < 1.2e-5) {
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
}

export default class PianoSynthesizer extends ToneSynthesizer implements nwa.PianoSynthesizer {
	attack: number = DEFAULT_ATTACK;
	release: number = DEFAULT_RELEASE;

	protected override readonly _usesBus: boolean = true;

	// Global output bus state (runs once per sample regardless of polyphony)
	#busSampleRate: number = 0;
	#bodyLpCoeff: number = 0;
	#bodyLp1: number = 0;
	#bodyLp2: number = 0;
	#hpCoeff: number = 0.996;
	#hpPrevX: number = 0;
	#hpPrevY: number = 0;

	// 4-line Hadamard Feedback Delay Network (FDN) for subtle soundboard/room ambience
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
	#fdnWet: number = 0.13;
	#fdnEnergy: number = 0;

	constructor() {
		super();
		this._prepareBus(this.sampleRate);
	}

	protected override _createVoice(): ToneVoice {
		return new PianoVoice();
	}

	protected override _retriggerFadeDuration(): number {
		return RETRIGGER_FADE_SEC;
	}

	protected override _prepareBus(sampleRate: number): void {
		if (this.#busSampleRate === sampleRate && this.#fdnBuf0.length > 0)
			return;

		this.#busSampleRate = sampleRate;

		// Gentle 2-pole low-pass polish around 11.5 kHz preserves air while taming hiss
		const fc = Math.min(11500, sampleRate * 0.44);
		this.#bodyLpCoeff = 1 - Math.exp(-TWO_PI * fc / sampleRate);
		// Gentle sub-bass/DC high-pass around 24 Hz (keeps A0=27.5Hz full)
		this.#hpCoeff = Math.exp(-TWO_PI * 24 / sampleRate);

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
		this.#hpPrevX = 0;
		this.#hpPrevY = 0;

		// Warm ~1.1s concert-hall/soundboard ambience tail
		const avgDelay = 0.0405;
		this.#fdnFeedback = Math.pow(0.001, avgDelay / 1.1);
		this.#fdnDamp = Math.exp(-TWO_PI * 3000 / sampleRate);
	}

	protected override _resetBus(): void {
		this.#bodyLp1 = 0;
		this.#bodyLp2 = 0;
		this.#hpPrevX = 0;
		this.#hpPrevY = 0;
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

	protected override _hasBusTail(): boolean {
		return this.#fdnEnergy >= 1e-6;
	}

	protected override _processBus(samples: nwa.Samples, length: number): void {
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
		const hpC = this.#hpCoeff;
		let blp1 = this.#bodyLp1;
		let blp2 = this.#bodyLp2;
		let hpX = this.#hpPrevX;
		let hpY = this.#hpPrevY;

		let energy = this.#fdnEnergy;

		for (let s = 0; s < length; s++) {
			const raw = samples[s];
			// Gentle DC/sub-rumble block
			const h = raw - hpX + hpC * hpY;
			hpX = raw;
			hpY = h;
			// Gentle 2-pole anti-harshness polish
			blp1 += bodyLpC * (h - blp1);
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
		this.#hpPrevX = hpX;
		this.#hpPrevY = hpY;
		this.#fdnEnergy = energy;
	}
}
