import NettleWeb from "@nettleweb/core";

interface SparseSpectralKernel {
	startBin: number;
	real: Float64Array;
	imag: Float64Array;
}

/**
 * Pure-JS in-place radix-2 Cooley-Tukey FFT with precomputed twiddle factors.
 */
export class Radix2FFT extends NettleWeb.Null {
	readonly size: number;
	readonly #bitRev: Int32Array;
	readonly #cos: Float64Array;
	readonly #sin: Float64Array;

	constructor(size: number) {
		super();
		let n = 1;
		while (n < size)
			n <<= 1;
		this.size = n;

		const bitRev = new Int32Array(n);
		const bits = Math.round(Math.log2(n));
		for (let i = 0; i < n; i++) {
			let r = 0;
			let x = i;
			for (let b = 0; b < bits; b++) {
				r = (r << 1) | (x & 1);
				x >>= 1;
			}
			bitRev[i] = r;
		}
		this.#bitRev = bitRev;

		const half = n >> 1;
		const cos = new Float64Array(half);
		const sin = new Float64Array(half);
		for (let i = 0; i < half; i++) {
			const ang = (-2 * Math.PI * i) / n;
			cos[i] = Math.cos(ang);
			sin[i] = Math.sin(ang);
		}
		this.#cos = cos;
		this.#sin = sin;
	}

	transform(re: Float64Array, im: Float64Array): void {
		const n = this.size;
		const br = this.#bitRev;
		const ct = this.#cos;
		const st = this.#sin;

		for (let i = 0; i < n; i++) {
			const j = br[i];
			if (i < j) {
				let t = re[i];
				re[i] = re[j];
				re[j] = t;
				t = im[i];
				im[i] = im[j];
				im[j] = t;
			}
		}

		for (let len = 2; len <= n; len <<= 1) {
			const half = len >> 1;
			const step = n / len;
			for (let i = 0; i < n; i += len) {
				let tw = 0;
				for (let j = 0; j < half; j++) {
					const wr = ct[tw];
					const wi = st[tw];
					const k = i + j + half;
					const vr = re[k] * wr - im[k] * wi;
					const vi = re[k] * wi + im[k] * wr;
					re[k] = re[i + j] - vr;
					im[k] = im[i + j] - vi;
					re[i + j] += vr;
					im[i + j] += vi;
					tw += step;
				}
			}
		}
	}
}

export default class CQT extends NettleWeb.Null {
	readonly #fft: Radix2FFT;
	readonly #re: Float64Array;
	readonly #im: Float64Array;
	readonly #kRe: Float64Array;
	readonly #kIm: Float64Array;
	readonly #kernels: SparseSpectralKernel[];
	readonly #weights: Float64Array;
	readonly freqs: number[];

	constructor(fs: number, fmin: number, numBins: number, binsPerOctave: number) {
		super();
		const Q = 1 / (Math.pow(2, 1 / binsPerOctave) - 1);

		const freqs = new Array<number>(numBins);
		const rawLengths = new Int32Array(numBins);
		let maxLen = 1024;
		for (let k = 0; k < numBins; k++) {
			const fk = fmin * Math.pow(2, k / binsPerOctave);
			freqs[k] = fk;
			const nk = Math.max(8, Math.round((Q * fs) / fk));
			rawLengths[k] = nk;
			if (nk > maxLen)
				maxLen = nk;
		}

		// Cap internal FFT size to 8192 for practical memory & realtime performance
		const fftSize = Math.min(8192, 1 << Math.ceil(Math.log2(maxLen)));
		const fft = new Radix2FFT(fftSize);
		const n = fft.size;
		const kRe = new Float64Array(n);
		const kIm = new Float64Array(n);
		const kernels = new Array<SparseSpectralKernel>(numBins);

		for (let k = 0; k < numBins; k++) {
			const fk = freqs[k];
			const nk = Math.min(n, rawLengths[k]);
			const scale = 1 / nk;
			const denom = nk > 1 ? nk - 1 : 1;

			kRe.fill(0);
			kIm.fill(0);

			// Build Blackman-Harris windowed complex exponential kernel
			for (let i = 0; i < nk; i++) {
				const t = (2 * Math.PI * i) / denom;
				const window = 0.358750287312166
					- 0.488290107472600 * Math.cos(t)
					+ 0.141279712970519 * Math.cos(2 * t)
					- 0.011679892244715 * Math.cos(3 * t);
				const phi = (2 * Math.PI * fk * i) / fs;
				kRe[i] = window * Math.cos(phi) * scale;
				kIm[i] = window * Math.sin(phi) * scale;
			}

			fft.transform(kRe, kIm);

			// Keep only significant spectral bins around the mainlobe (> 0.5% of peak)
			let peak = 0;
			const half = n >> 1;
			for (let i = 0; i < half; i++) {
				const m = Math.hypot(kRe[i], kIm[i]);
				if (m > peak)
					peak = m;
			}
			const thr = peak * 0.005;
			let startBin = 0;
			let endBin = 0;
			let found = false;
			for (let i = 0; i < half; i++) {
				if (Math.hypot(kRe[i], kIm[i]) >= thr) {
					if (!found) {
						startBin = i;
						found = true;
					}
					endBin = i;
				}
			}

			const span = Math.max(1, endBin - startBin + 1);
			const sRe = new Float64Array(span);
			const sIm = new Float64Array(span);
			const invN = 1 / n;
			for (let i = 0; i < span; i++) {
				// Store conjugated normalized spectral kernel for Parseval dot product
				sRe[i] = kRe[startBin + i] * invN;
				sIm[i] = -kIm[startBin + i] * invN;
			}
			kernels[k] = { startBin, real: sRe, imag: sIm };
		}

		// Harmonic suppression weights (bugs fixed: uses freqs[i], never overwrites accumulated weights)
		const weights = new Float64Array(numBins);
		weights.fill(1.0);
		for (let i = 0; i < numBins; i++) {
			for (let harmonic = 2; harmonic <= 5; harmonic++) {
				const targetFreq = freqs[i] * harmonic;
				let closest = -1;
				let bestDiff = Infinity;
				for (let j = i + 1; j < numBins; j++) {
					const diff = Math.abs(freqs[j] - targetFreq);
					if (diff < bestDiff) {
						bestDiff = diff;
						closest = j;
					}
				}
				if (closest > i && bestDiff < targetFreq * 0.04)
					weights[closest] = Math.max(0.25, weights[closest] - 0.15 * Math.exp(-0.5 * (harmonic - 1)));
			}
		}

		this.freqs = freqs;
		this.#fft = fft;
		this.#re = new Float64Array(n);
		this.#im = new Float64Array(n);
		this.#kRe = kRe;
		this.#kIm = kIm;
		this.#kernels = kernels;
		this.#weights = weights;
	}

	processSignal(signal: ArrayLike<number>): number[] {
		const n = this.#fft.size;
		const re = this.#re;
		const im = this.#im;
		re.fill(0);
		im.fill(0);

		// Non-mutating DC-blocking high-pass filter into FFT buffer
		const copyLen = Math.min(n, signal.length);
		let prevIn = 0;
		let prevOut = 0;
		for (let i = 0; i < copyLen; i++) {
			const x = signal[i];
			const y = i > 0 ? (x - prevIn + 0.995 * prevOut) : x;
			prevIn = x;
			prevOut = y;
			re[i] = y;
		}

		this.#fft.transform(re, im);

		const numBins = this.#kernels.length;
		const magnitudes = new Array<number>(numBins);
		const weights = this.#weights;

		for (let b = 0; b < numBins; b++) {
			const { startBin, real, imag } = this.#kernels[b];
			const span = real.length;
			let sumReal = 0;
			let sumImag = 0;
			for (let i = 0; i < span; i++) {
				const idx = startBin + i;
				const xr = re[idx];
				const xi = im[idx];
				const kr = real[i];
				const ki = imag[i];
				sumReal += xr * kr - xi * ki;
				sumImag += xr * ki + xi * kr;
			}
			magnitudes[b] = Math.hypot(sumReal, sumImag) * weights[b];
		}

		return magnitudes;
	}
}
