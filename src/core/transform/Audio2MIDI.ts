import NettleWeb from "@nettleweb/core";
import { Radix2FFT } from "../util/CQT.js";
import {
	ANCHOR_PITCH_COUNT,
	ANCHOR_PITCH_MIN,
	ANCHOR_PITCH_STEP,
	INHARM_B
} from "../synth/tone/pianoData.js";
import {
	DEFAULT_FRAME_THRESHOLD,
	DEFAULT_ONSET_THRESHOLD,
	FRAME_MLP,
	MLPWeights,
	ONSET_MLP,
	VELOCITY_WEIGHTS
} from "./a2mWeights.js";

const INTERNAL_SR = 16000;
const HOP = 160; // 10 ms hop
const HOP_SEC = HOP / INTERNAL_SR;
const N_PITCH = 88; // MIDI 21 (A0) .. 108 (C8)
const BASE_MIDI = 21;
const SUB_BINS = 3; // 36 bins per octave (1/3 semitone resolution)
const TOTAL_BINS = 100 * SUB_BINS; // MIDI 20..120
const N_FFT_ON = 1024; // 64 ms @ 16 kHz (sharp onset flux)
const N_FFT_HI = 2048; // 128 ms @ 16 kHz (mid/treble resolution)
const N_FFT_LO = 4096; // 512 ms @ 8 kHz (razor-sharp bass resolution down to A0)
const LOOKAHEAD = N_FFT_LO; // 256 ms @ 16 kHz: full centered window for all 3 FFTs
const RING_LEN = 16384; // 1.024 s @ 16 kHz (power of 2 for fast masking)
const RING_MASK = RING_LEN - 1;
const HIST_LEN = 8; // Circular frame history for 3-back / 2-ahead temporal context
const HIST_MASK = HIST_LEN - 1;

interface SparseEntry {
	bin: number;
	w: number;
	k: number;
}

interface ActiveNote {
	onset: number;
	onFrame: number;
	vel: number;
	dropCnt: number;
}

function getPianoB(midi: number): number {
	const pos = Math.max(0, Math.min(ANCHOR_PITCH_COUNT - 1, (midi - ANCHOR_PITCH_MIN) / ANCHOR_PITCH_STEP));
	const i = Math.min(ANCHOR_PITCH_COUNT - 2, Math.floor(pos));
	return INHARM_B[i] * Math.pow(INHARM_B[i + 1] / INHARM_B[i], pos - i);
}

function buildHann(n: number): Float64Array {
	const w = new Float64Array(n);
	const inv = (2 * Math.PI) / (n - 1);
	for (let i = 0; i < n; i++)
		w[i] = 0.5 * (1 - Math.cos(i * inv));
	return w;
}

function buildDictionary(tuning: number, inharmScale: number = 0.65): {
	dict: SparseEntry[][];
	wDen: Float64Array;
	binFreq: Float64Array;
} {
	const dict: SparseEntry[][] = new Array(N_PITCH);
	const wDen = new Float64Array(N_PITCH);
	for (let p = 0; p < N_PITCH; p++) {
		const midi = BASE_MIDI + p;
		const f0 = tuning * Math.pow(2, (midi - 69) / 12);
		const B = getPianoB(midi) * inharmScale;
		const invB0 = 1 / Math.sqrt(1 + B);
		const maxK = midi < 42 ? 12 : (midi < 65 ? 9 : (midi < 82 ? 6 : 3));
		const entries = new Map<number, { v: number; k: number }>();
		let sum = 0;

		for (let k = 1; k <= maxK; k++) {
			const fk = f0 * k * Math.sqrt(1 + B * k * k) * invB0;
			if (fk > 7500)
				break;
			const midiPos = 69 + 12 * Math.log2(fk / tuning);
			const binPos = (midiPos - 20) * SUB_BINS;
			if (binPos < 0 || binPos >= TOTAL_BINS - 1)
				continue;

			let amp = Math.pow(k, -0.82);
			if (midi < 34 && k === 1) amp *= 0.25;
			else if (midi < 42 && k === 1) amp *= 0.55;
			else if (midi < 29 && k === 2) amp *= 0.7;

			const b0 = Math.round(binPos);
			for (let db = -1; db <= 1; db++) {
				const b = b0 + db;
				if (b < 0 || b >= TOTAL_BINS)
					continue;
				const d = b - binPos;
				const g = Math.exp(-(d * d) / 0.5) * amp;
				const prev = entries.get(b);
				if (prev != null) {
					prev.v += g;
					if (k < prev.k)
						prev.k = k;
				} else {
					entries.set(b, { v: g, k });
				}
				sum += g;
			}
		}

		const invSum = sum > 1e-9 ? 1 / sum : 0;
		const list: SparseEntry[] = [];
		let den = 0;
		for (const [bin, entry] of entries) {
			const w = entry.v * invSum;
			list.push({ bin, w, k: entry.k });
			den += w;
		}
		dict[p] = list;
		wDen[p] = den;
	}

	const binFreq = new Float64Array(TOTAL_BINS);
	for (let b = 0; b < TOTAL_BINS; b++)
		binFreq[b] = tuning * Math.pow(2, ((20 + b / SUB_BINS) - 69) / 12);

	return { dict, wDen, binFreq };
}

function evalMLP(m: MLPWeights, x: Float64Array): number {
	let z2 = m.b2;
	const { inDim, hidDim, w1, b1, w2 } = m;
	for (let k = 0; k < hidDim; k++) {
		let z1 = b1[k];
		const wOff = k * inDim;
		for (let j = 0; j < inDim; j++)
			z1 += w1[wOff + j] * x[j];
		if (z1 > 0)
			z2 += w2[k] * z1;
	}
	return 1 / (1 + Math.exp(-(z2 < -20 ? -20 : z2 > 20 ? 20 : z2)));
}

// Shared immutable FFT helpers & Hann windows (allocated once at module load)
const FFT_ON = new Radix2FFT(N_FFT_ON);
const FFT_HI = new Radix2FFT(N_FFT_HI);
const FFT_LO = new Radix2FFT(N_FFT_LO);
const HANN_ON = buildHann(N_FFT_ON);
const HANN_HI = buildHann(N_FFT_HI);
const HANN_LO = buildHann(N_FFT_LO);

/**
 * Polyphonic piano Audio-to-MIDI converter using multi-resolution FFT analysis,
 * sparse inharmonic-aware KL-NMF spectral decomposition, and compact data-trained
 * onset/frame/velocity neural estimators.
 *
 * Supports both batch (`convert()`) and low-latency streaming (`process()` / `flush()`) modes.
 */
export default class Audio2MIDI extends NettleWeb.Null implements nwa.Audio2MIDI {
	sampleRate: number = 48000;
	tuning: number = 440;
	numBins: number = 88;
	hopSize: number = 1024;
	frameSize: number = 4096;
	minFrequency: number = 27.5; // A0
	binsPerOctave: number = 12;
	magnitudeThreshold: number = 0.001;
	maxMagnitude: number = 0.18;
	minNoteDuration: number = 0.03;

	// Cached tuning-dependent harmonic dictionary
	#dictTuning: number = 0;
	#dict: SparseEntry[][] = [];
	#wDen: Float64Array = new Float64Array(N_PITCH);
	#binFreq: Float64Array = new Float64Array(TOTAL_BINS);

	// 16 kHz internal resampler state
	#resampPhase: number = 0;
	#resampPrev: number = 0;
	#resampAcc: number = 0;
	#resampCnt: number = 0;
	#normScale: number = 1;
	#rmsEmaSq: number = 0;
	#useFixedScale: boolean = false;

	// Fixed-size 16 kHz ring buffer (16384 samples = 1.024 s)
	readonly #ring: Float32Array = new Float32Array(RING_LEN);
	#ringWrite: number = 0;
	#ringTotal: number = 0;
	#nextCenter: number = 0;

	// Reusable FFT & NMF scratch buffers
	readonly #reOn: Float64Array = new Float64Array(N_FFT_ON);
	readonly #imOn: Float64Array = new Float64Array(N_FFT_ON);
	readonly #reHi: Float64Array = new Float64Array(N_FFT_HI);
	readonly #imHi: Float64Array = new Float64Array(N_FFT_HI);
	readonly #reLo: Float64Array = new Float64Array(N_FFT_LO);
	readonly #imLo: Float64Array = new Float64Array(N_FFT_LO);
	readonly #magOn: Float64Array = new Float64Array(N_FFT_ON >> 1);
	readonly #magHi: Float64Array = new Float64Array(N_FFT_HI >> 1);
	readonly #magLo: Float64Array = new Float64Array(N_FFT_LO >> 1);
	readonly #V: Float64Array = new Float64Array(TOTAL_BINS);
	readonly #fluxBin: Float64Array = new Float64Array(TOTAL_BINS);
	readonly #H: Float64Array = new Float64Array(N_PITCH);
	readonly #WH: Float64Array = new Float64Array(TOTAL_BINS);
	readonly #logRing: Float64Array[] = [
		new Float64Array(TOTAL_BINS),
		new Float64Array(TOTAL_BINS),
		new Float64Array(TOTAL_BINS),
		new Float64Array(TOTAL_BINS)
	];
	readonly #onFeat: Float64Array = new Float64Array(ONSET_MLP.inDim);
	readonly #frFeat: Float64Array = new Float64Array(FRAME_MLP.inDim);

	// Circular frame history (8 frames deep) for zero-allocation lookahead/lookback decoding
	readonly #histH: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histFlux: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histFluxF: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histFluxH2: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histVF: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histVH2: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histVTot: Float32Array = new Float32Array(HIST_LEN);
	readonly #histSFTot: Float32Array = new Float32Array(HIST_LEN);
	readonly #histOnProb: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));
	readonly #histFrProb: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(N_PITCH));

	// Frame counters & active note tracker
	#frameCount: number = 0;
	#lastEventTime: number = 0;
	readonly #active: (ActiveNote | null)[] = new Array(N_PITCH).fill(null);

	#ensureDictionary(): void {
		if (this.#dictTuning === this.tuning && this.#dict.length === N_PITCH)
			return;
		const built = buildDictionary(this.tuning);
		this.#dict = built.dict;
		this.#wDen = built.wDen;
		this.#binFreq = built.binFreq;
		this.#dictTuning = this.tuning;
	}

	#emitEvent(out: nwa.MIDIEvent[], pitch: number, noteOn: boolean, velocity: number, time: number): void {
		const eventTime = time < this.#lastEventTime ? this.#lastEventTime : time;
		out.push({
			pitch: pitch,
			noteOn: noteOn,
			velocity: velocity,
			deltaTime: eventTime - this.#lastEventTime
		});
		this.#lastEventTime = eventTime;
	}

	// Push one 16 kHz normalized sample into ring buffer and analyze when a hop completes
	#pushSample16k(x: number, out: nwa.MIDIEvent[]): void {
		let s = x;
		if (this.#useFixedScale) {
			s *= this.#normScale;
		} else {
			// Streaming adaptive RMS tracker (targets ~0.08 RMS like offline calibration)
			const e = x * x;
			if (this.#ringTotal < 1600)
				this.#rmsEmaSq = this.#rmsEmaSq * 0.985 + e * 0.015;
			else
				this.#rmsEmaSq = this.#rmsEmaSq * 0.9997 + e * 0.0003;
			const rms = Math.sqrt(Math.max(this.#rmsEmaSq, 1e-8));
			const sc = rms > 1e-4 ? Math.min(20, 0.08 / rms) : 1;
			s *= sc;
		}

		this.#ring[this.#ringWrite & RING_MASK] = s;
		this.#ringWrite++;
		this.#ringTotal++;

		// Analyze centered frames once full lookahead (+256 ms) is buffered
		if (this.#ringWrite >= this.#nextCenter + LOOKAHEAD) {
			this.#analyzeFrame(this.#nextCenter, out);
			this.#nextCenter += HOP;
		}
	}

	#analyzeFrame(center: number, out: nwa.MIDIEvent[]): void {
		const fi = this.#frameCount;
		const writePos = this.#ringWrite;
		const ring = this.#ring;

		// Centered Onset FFT (1024-pt @ 16 kHz = 64 ms)
		const onStart = center - (N_FFT_ON >> 1);
		const reOn = this.#reOn;
		const imOn = this.#imOn;
		for (let i = 0; i < N_FFT_ON; i++) {
			const idx = onStart + i;
			reOn[i] = (idx >= 0 && idx < writePos ? ring[idx & RING_MASK] : 0) * HANN_ON[i];
			imOn[i] = 0;
		}
		FFT_ON.transform(reOn, imOn);
		const magOn = this.#magOn;
		const scOn = 2 / N_FFT_ON;
		for (let b = 0; b < magOn.length; b++)
			magOn[b] = Math.hypot(reOn[b], imOn[b]) * scOn;

		// Centered Mid/High FFT (2048-pt @ 16 kHz = 128 ms)
		const hiStart = center - (N_FFT_HI >> 1);
		const reHi = this.#reHi;
		const imHi = this.#imHi;
		for (let i = 0; i < N_FFT_HI; i++) {
			const idx = hiStart + i;
			reHi[i] = (idx >= 0 && idx < writePos ? ring[idx & RING_MASK] : 0) * HANN_HI[i];
			imHi[i] = 0;
		}
		FFT_HI.transform(reHi, imHi);
		const magHi = this.#magHi;
		const scHi = 2 / N_FFT_HI;
		for (let b = 0; b < magHi.length; b++)
			magHi[b] = Math.hypot(reHi[b], imHi[b]) * scHi;

		// Centered Bass FFT (4096-pt @ 8 kHz = 512 ms, updated every 2nd frame for 2x speedup)
		const magLo = this.#magLo;
		if ((fi & 1) === 0) {
			const reLo = this.#reLo;
			const imLo = this.#imLo;
			const loStart = center - N_FFT_LO; // 4096 pairs = 8192 samples at 16 kHz
			for (let i = 0; i < N_FFT_LO; i++) {
				const idx = loStart + (i << 1);
				let v = 0;
				if (idx >= 0 && idx + 1 < writePos)
					v = 0.5 * (ring[idx & RING_MASK] + ring[(idx + 1) & RING_MASK]);
				reLo[i] = v * HANN_LO[i];
				imLo[i] = 0;
			}
			FFT_LO.transform(reLo, imLo);
			const scLo = 2 / N_FFT_LO;
			// Only need bins up to ~390 Hz for bass projection
			const maxLoBin = Math.min(magLo.length, 200);
			for (let b = 0; b < maxLoBin; b++)
				magLo[b] = Math.hypot(reLo[b], imLo[b]) * scLo;
		}

		// Project multi-resolution spectra onto 36-BPO log-frequency axis
		const V = this.#V;
		const fluxBin = this.#fluxBin;
		const binFreq = this.#binFreq;
		const logCur = this.#logRing[fi & 3];
		const log1 = this.#logRing[(fi - 1) & 3];
		const log2 = this.#logRing[(fi - 2) & 3];
		const log3 = this.#logRing[(fi - 3) & 3];

		let totE = 0;
		let sfTot = 0;
		for (let b = 0; b < TOTAL_BINS; b++) {
			const f = binFreq[b];
			let mVal = 0;
			if (f < 220) {
				const fb = (f * N_FFT_LO) / 8000;
				const i0 = fb | 0;
				if (i0 >= 1 && i0 < magLo.length - 1)
					mVal = magLo[i0] + (magLo[i0 + 1] - magLo[i0]) * (fb - i0);
			} else {
				const fb = (f * N_FFT_HI) / INTERNAL_SR;
				const i0 = fb | 0;
				if (i0 >= 1 && i0 < magHi.length - 1)
					mVal = magHi[i0] + (magHi[i0 + 1] - magHi[i0]) * (fb - i0);
			}
			const vb = Math.pow(mVal, 0.65);
			V[b] = vb;
			totE += vb;

			let moVal = mVal;
			if (f >= 180) {
				const fb = (f * N_FFT_ON) / INTERNAL_SR;
				const i0 = fb | 0;
				if (i0 >= 1 && i0 < magOn.length - 1)
					moVal = magOn[i0] + (magOn[i0 + 1] - magOn[i0]) * (fb - i0);
			}
			const lmo = Math.log(1 + moVal * 80);
			logCur[b] = lmo;
			const d1 = lmo - log1[b];
			const d2 = (lmo - log2[b]) * 0.9;
			const d3 = (lmo - log3[b]) * 0.72;
			let fl = d1 > d2 ? d1 : d2;
			if (d3 > fl) fl = d3;
			if (fl < 0) fl = 0;
			fluxBin[b] = fl;
			sfTot += fl;
		}

		// Sparse KL-NMF decomposition (12 iterations with L1 sparsity = 0.045)
		const dict = this.#dict;
		const wDen = this.#wDen;
		const H = this.#H;
		const WH = this.#WH;
		const hIdx = fi & HIST_MASK;
		const outH = this.#histH[hIdx];
		const outFlux = this.#histFlux[hIdx];
		const outFluxF = this.#histFluxF[hIdx];
		const outFluxH2 = this.#histFluxH2[hIdx];
		const outVF = this.#histVF[hIdx];
		const outVH2 = this.#histVH2[hIdx];

		if (totE > 1e-4) {
			for (let p = 0; p < N_PITCH; p++) {
				const cols = dict[p];
				let s = 0;
				for (let j = 0; j < cols.length; j++)
					s += cols[j].w * V[cols[j].bin];
				H[p] = s + 1e-6;
			}
			for (let it = 0; it < 12; it++) {
				WH.fill(1e-7);
				for (let p = 0; p < N_PITCH; p++) {
					const hp = H[p];
					if (hp < 1e-6)
						continue;
					const cols = dict[p];
					for (let j = 0; j < cols.length; j++)
						WH[cols[j].bin] += cols[j].w * hp;
				}
				for (let p = 0; p < N_PITCH; p++) {
					const hp = H[p];
					if (hp < 1e-6)
						continue;
					const cols = dict[p];
					let num = 0;
					for (let j = 0; j < cols.length; j++) {
						const e = cols[j];
						num += e.w * (V[e.bin] / WH[e.bin]);
					}
					H[p] = (hp * num) / (wDen[p] + 0.045);
				}
			}
		} else {
			H.fill(0);
		}

		for (let p = 0; p < N_PITCH; p++) {
			outH[p] = H[p];
			const cols = dict[p];
			let fl = 0;
			let fl2 = 0;
			let w2 = 0;
			for (let j = 0; j < cols.length; j++) {
				const e = cols[j];
				const fval = fluxBin[e.bin];
				fl += e.w * fval;
				if (e.k === 2 || e.k === 3) {
					fl2 += e.w * fval;
					w2 += e.w;
				}
			}
			outFlux[p] = fl;
			outFluxH2[p] = w2 > 0 ? fl2 / w2 : 0;
			const fb = (BASE_MIDI + p - 20) * SUB_BINS;
			let ff = fluxBin[fb];
			if (fb > 0 && fluxBin[fb - 1] > ff) ff = fluxBin[fb - 1];
			if (fb + 1 < TOTAL_BINS && fluxBin[fb + 1] > ff) ff = fluxBin[fb + 1];
			outFluxF[p] = ff;

			let vf = V[fb];
			if (fb > 0 && V[fb - 1] > vf) vf = V[fb - 1];
			if (fb + 1 < TOTAL_BINS && V[fb + 1] > vf) vf = V[fb + 1];
			outVF[p] = vf;

			const b2 = fb + 12 * SUB_BINS;
			let vh2 = 0;
			if (b2 < TOTAL_BINS) {
				vh2 = V[b2];
				if (V[b2 - 1] > vh2) vh2 = V[b2 - 1];
				if (b2 + 1 < TOTAL_BINS && V[b2 + 1] > vh2) vh2 = V[b2 + 1];
			}
			outVH2[p] = vh2;
		}
		this.#histVTot[hIdx] = totE / TOTAL_BINS;
		this.#histSFTot[hIdx] = sfTot / TOTAL_BINS;

		this.#frameCount = fi + 1;

		// Score frame (fi - 2) once we have 2 frames of lookahead (20 ms latency)
		if (fi >= 2) {
			this.#scoreFrame(fi - 2, out);
			// Decode frame (fi - 3) once we have onProb[fi - 2] for peak picking
			if (fi >= 3)
				this.#decodeFrame(fi - 3, out);
		}
	}

	#scoreFrame(fi: number, _out: nwa.MIDIEvent[]): void {
		const idx = fi & HIST_MASK;
		const hC = this.#histH[idx];
		const hM1 = this.#histH[(fi - 1) & HIST_MASK];
		const hM2 = this.#histH[(fi - 2) & HIST_MASK];
		const hM3 = this.#histH[(fi - 3) & HIST_MASK];
		const hP1 = this.#histH[(fi + 1) & HIST_MASK];
		const hP2 = this.#histH[(fi + 2) & HIST_MASK];
		const flC = this.#histFlux[idx];
		const flM1 = this.#histFlux[(fi - 1) & HIST_MASK];
		const flP1 = this.#histFlux[(fi + 1) & HIST_MASK];
		const flFC = this.#histFluxF[idx];
		const flH2C = this.#histFluxH2[idx];
		const vFC = this.#histVF[idx];
		const vH2C = this.#histVH2[idx];
		const vTotLog = Math.log(1 + this.#histVTot[idx] * 20);
		const sfTot = this.#histSFTot[idx];

		const onOut = this.#histOnProb[idx];
		const frOut = this.#histFrProb[idx];
		const xv = this.#onFeat;
		const xf = this.#frFeat;

		for (let p = 0; p < N_PITCH; p++) {
			const hp = hC[p];
			const flp = flC[p];
			if (hp < 0.008 && flp < 0.04) {
				onOut[p] = 0;
				frOut[p] = 0;
				continue;
			}
			const hm1 = hM1[p];
			const hp1 = hP1[p];
			const hSoon = Math.max(hp, hp1, hP2[p]);
			const hPrevMin = Math.min(hm1, hM2[p], hM3[p]);
			const sub12 = p >= 12 ? hC[p - 12] : 0;
			const sub19 = p >= 19 ? hC[p - 19] : 0;
			const sub24 = p >= 24 ? hC[p - 24] : 0;
			const subFlux12 = p >= 12 ? flC[p - 12] : 0;
			const subFlux19 = p >= 19 ? flC[p - 19] : 0;
			const neighH = Math.max(p > 0 ? hC[p - 1] : 0, p < 87 ? hC[p + 1] : 0);
			const neighFl = Math.max(p > 0 ? flC[p - 1] : 0, p < 87 ? flC[p + 1] : 0);

			xv[0] = Math.log(1 + hSoon * 10);
			xv[1] = Math.log(1 + Math.max(0, hSoon - hPrevMin) * 12);
			xv[2] = Math.log(1 + Math.max(0, hp - hm1) * 12);
			xv[3] = Math.log(1 + hm1 * 10);
			xv[4] = flp;
			xv[5] = flM1[p];
			xv[6] = flP1[p];
			xv[7] = flFC[p];
			xv[8] = flH2C[p];
			xv[9] = Math.log(1 + Math.max(sub12, sub19, sub24) * 10);
			xv[10] = Math.max(subFlux12, subFlux19);
			xv[11] = Math.log(1 + vFC[p] * 10);
			xv[12] = Math.log(1 + vH2C[p] * 10);
			xv[13] = (hSoon - neighH) / (hSoon + neighH + 0.02);
			xv[14] = (flp - neighFl) / (flp + neighFl + 0.08);
			xv[15] = sfTot;
			xv[16] = vTotLog;
			xv[17] = (p - 44) / 44;

			onOut[p] = evalMLP(ONSET_MLP, xv);

			xf[0] = Math.log(1 + hp * 10);
			xf[1] = Math.log(1 + hm1 * 10);
			xf[2] = Math.log(1 + hp1 * 10);
			xf[3] = Math.log(1 + vFC[p] * 10);
			xf[4] = Math.log(1 + vH2C[p] * 10);
			xf[5] = Math.log(1 + Math.max(sub12, sub19) * 10);
			xf[6] = Math.log(1 + neighH * 10);
			xf[7] = (hp - neighH) / (hp + neighH + 0.02);
			xf[8] = vTotLog;
			xf[9] = (p - 44) / 44;
			frOut[p] = evalMLP(FRAME_MLP, xf);
		}
	}

	#decodeFrame(fi: number, out: nwa.MIDIEvent[]): void {
		const idx = fi & HIST_MASK;
		const onC = this.#histOnProb[idx];
		const onP = this.#histOnProb[(fi - 1) & HIST_MASK];
		const onN = this.#histOnProb[(fi + 1) & HIST_MASK];
		const frC = this.#histFrProb[idx];
		const hC = this.#histH[idx];
		const hN = this.#histH[(fi + 1) & HIST_MASK];
		const hN2 = this.#histH[(fi + 2) & HIST_MASK];
		const flC = this.#histFlux[idx];
		const flN = this.#histFlux[(fi + 1) & HIST_MASK];
		const vfC = this.#histVF[idx];
		const vfN = this.#histVF[(fi + 1) & HIST_MASK];
		const vTotLog = Math.log(1 + this.#histVTot[idx] * 20);

		const onThr = DEFAULT_ONSET_THRESHOLD;
		const frThr = DEFAULT_FRAME_THRESHOLD;
		const minGap = Math.max(4, Math.round(Math.max(0.04, this.minNoteDuration) / HOP_SEC));
		const t = fi * HOP_SEC;
		const active = this.#active;

		for (let p = 0; p < N_PITCH; p++) {
			const po = onC[p];
			const pf = frC[p];
			const isPeak = po >= onThr && po >= onP[p] && po > onN[p];
			const act = active[p];

			if (act == null) {
				if (isPeak) {
					const vel = this.#estimateVelocity(p, hC[p], hN[p], hN2[p], flC[p], flN[p], vfC[p], vfN[p], vTotLog);
					this.#emitEvent(out, BASE_MIDI + p, true, vel, t);
					active[p] = { onset: t, onFrame: fi, vel, dropCnt: 0 };
				}
			} else if (isPeak && fi - act.onFrame >= minGap) {
				this.#emitEvent(out, BASE_MIDI + p, false, 0, t);
				const vel = this.#estimateVelocity(p, hC[p], hN[p], hN2[p], flC[p], flN[p], vfC[p], vfN[p], vTotLog);
				this.#emitEvent(out, BASE_MIDI + p, true, vel, t);
				active[p] = { onset: t, onFrame: fi, vel, dropCnt: 0 };
			} else if (pf < frThr && fi - act.onFrame >= 3) {
				act.dropCnt++;
				if (act.dropCnt >= 3) {
					this.#emitEvent(out, BASE_MIDI + p, false, 0, t - 2 * HOP_SEC);
					active[p] = null;
				}
			} else {
				act.dropCnt = 0;
			}
		}
	}

	#estimateVelocity(
		p: number, h0: number, h1: number, h2: number,
		fl0: number, fl1: number, vf0: number, vf1: number, vTotLog: number
	): number {
		const maxH = Math.max(h0, h1, h2);
		const maxF = Math.max(fl0, fl1);
		const maxVF = Math.max(vf0, vf1);
		const w = VELOCITY_WEIGHTS;
		const v = w[0]
			+ w[1] * Math.log(1 + maxH * 10)
			+ w[2] * Math.log(1 + maxVF * 10)
			+ w[3] * maxF
			+ w[4] * vTotLog
			+ w[5] * ((p - 44) / 44);
		return v < 12 ? 12 : v > 127 ? 127 : Math.round(v);
	}

	convert(audio: nwa.RawAudio): nwa.MIDIEvent[] {
		const prevSampleRate = this.sampleRate;
		this.sampleRate = audio.sampleRate;
		try {
			this.reset();
			const ch = Math.max(1, audio.channels | 0);
			const src = audio.samples;
			const frames = Math.floor(src.length / ch);

			// Downmix to mono if stereo/multichannel and compute exact RMS for gain invariance
			let mono: nwa.Samples;
			let e2 = 0;
			if (ch === 1) {
				mono = src;
				for (let i = 0; i < frames; i++) {
					const s = src[i];
					e2 += s * s;
				}
			} else {
				const m = new Float32Array(frames);
				const invCh = 1 / ch;
				for (let i = 0; i < frames; i++) {
					let sum = 0;
					const base = i * ch;
					for (let c = 0; c < ch; c++)
						sum += src[base + c];
					const v = sum * invCh;
					m[i] = v;
					e2 += v * v;
				}
				mono = m;
			}

			const rms = Math.sqrt(e2 / Math.max(1, frames));
			this.#useFixedScale = rms > 1e-6;
			this.#normScale = rms > 1e-6 ? 0.08 / rms : 1;

			const events: nwa.MIDIEvent[] = [];
			this.process(mono, events);
			this.flush(events);
			return events;
		} finally {
			this.sampleRate = prevSampleRate;
			this.#useFixedScale = false;
		}
	}

	process(samples: nwa.Samples, events?: nwa.MIDIEvent[] | nul): nwa.MIDIEvent[] {
		const out = events ?? [];
		const length = samples.length;
		if (length <= 0)
			return out;

		this.#ensureDictionary();

		const sr = this.sampleRate;
		if (sr === INTERNAL_SR) {
			for (let i = 0; i < length; i++)
				this.#pushSample16k(samples[i], out);
		} else if (sr === 48000) {
			// Fast anti-aliased 3:1 box-averaged decimation (48 kHz -> 16 kHz)
			let acc = this.#resampAcc;
			let cnt = this.#resampCnt;
			for (let i = 0; i < length; i++) {
				acc += samples[i];
				if (++cnt === 3) {
					this.#pushSample16k(acc * 0.3333333333333333, out);
					acc = 0;
					cnt = 0;
				}
			}
			this.#resampAcc = acc;
			this.#resampCnt = cnt;
		} else if (sr === 32000) {
			let acc = this.#resampAcc;
			let cnt = this.#resampCnt;
			for (let i = 0; i < length; i++) {
				acc += samples[i];
				if (++cnt === 2) {
					this.#pushSample16k(acc * 0.5, out);
					acc = 0;
					cnt = 0;
				}
			}
			this.#resampAcc = acc;
			this.#resampCnt = cnt;
		} else {
			// General ratio anti-aliased linear resampler
			const ratio = sr / INTERNAL_SR;
			let phase = this.#resampPhase;
			let prev = this.#resampPrev;
			for (let i = 0; i < length; i++) {
				const cur = samples[i];
				while (phase < 1) {
					this.#pushSample16k(prev + (cur - prev) * phase, out);
					phase += ratio;
				}
				phase -= 1;
				prev = cur;
			}
			this.#resampPhase = phase;
			this.#resampPrev = prev;
		}

		return out;
	}

	flush(events?: nwa.MIDIEvent[] | nul): nwa.MIDIEvent[] {
		const out = events ?? [];
		// Drain trailing lookahead frames buffered inside the ring buffer
		const totalSamples = this.#ringWrite;
		while (this.#nextCenter < totalSamples) {
			this.#analyzeFrame(this.#nextCenter, out);
			this.#nextCenter += HOP;
		}

		const endT = this.#frameCount * HOP_SEC;
		const active = this.#active;

		for (let p = 0; p < N_PITCH; p++) {
			const act = active[p];
			if (act != null) {
				this.#emitEvent(out, BASE_MIDI + p, false, 0, Math.max(act.onset + HOP_SEC, endT));
				active[p] = null;
			}
		}

		return out;
	}

	reset(): void {
		this.#resampPhase = 0;
		this.#resampPrev = 0;
		this.#resampAcc = 0;
		this.#resampCnt = 0;
		this.#rmsEmaSq = 0;
		this.#ring.fill(0);
		this.#ringWrite = 0;
		this.#ringTotal = 0;
		this.#nextCenter = 0;
		this.#frameCount = 0;
		this.#lastEventTime = 0;
		this.#H.fill(0);
		this.#active.fill(null);
		for (let i = 0; i < 4; i++)
			this.#logRing[i].fill(0);
		for (let i = 0; i < HIST_LEN; i++) {
			this.#histH[i].fill(0);
			this.#histFlux[i].fill(0);
			this.#histFluxF[i].fill(0);
			this.#histFluxH2[i].fill(0);
			this.#histVF[i].fill(0);
			this.#histVH2[i].fill(0);
			this.#histOnProb[i].fill(0);
			this.#histFrProb[i].fill(0);
		}
		this.#histVTot.fill(0);
		this.#histSFTot.fill(0);
	}
}
