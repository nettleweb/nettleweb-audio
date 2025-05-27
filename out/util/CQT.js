import NettleWeb from "@nettleweb/core";
export default class CQT extends NettleWeb.Null {
    #noiseProfile = null;
    #kernels;
    #weights;
    freqs;
    constructor(fs, fmin, numBins, binsPerOctave) {
        super();
        const Q = 1 / (Math.pow(2, 1 / binsPerOctave) - 1);
        const freqs = new Array(numBins);
        const kernels = new Array(numBins); // CQT kernels
        const weights = new Array(numBins).fill(0); // Harmonic suppression weights (fundamental + 4 harmonics)
        for (let k = 0; k < numBins; k++) {
            const fk = fmin * Math.pow(2, k / binsPerOctave);
            const Nk = Math.round(Q * fs / fk);
            const real = new Array(Nk);
            const imag = new Array(Nk);
            const scale = 1 / Nk; // Energy normalization
            // generate kernel with Blackman-Harris window for better sidelobe suppression
            for (let n = 0; n < Nk; n++) {
                const window = 0.358750287312166 - 0.488290107472600 * Math.cos((2 * Math.PI * n) / (Nk - 1))
                    + 0.141279712970519 * Math.cos((4 * Math.PI * n) / (Nk - 1))
                    - 0.011679892244715 * Math.cos((6 * Math.PI * n) / (Nk - 1));
                const phi = (-2 * Math.PI * fk * n) / fs;
                real[n] = window * Math.cos(phi) * scale;
                imag[n] = window * Math.sin(phi) * scale;
            }
            freqs[k] = fk;
            kernels[k] = [real, imag];
        }
        for (let i = 0; i < numBins; i++) {
            let weight = 1.0;
            for (let harmonic = 2; harmonic <= 5; harmonic++) {
                const targetFreq = kernels[i][2] * harmonic;
                const nearest = kernels.reduce((closest, [, , freq], i) => Math.abs(freq - targetFreq) < Math.abs(kernels[closest][2] - targetFreq) ? i : closest, 0);
                if (nearest > i)
                    weights[nearest] -= 0.2 * Math.exp(-0.5 * (harmonic - 1));
            }
            weights[i] = weight;
        }
        this.freqs = freqs;
        this.#kernels = kernels;
        this.#weights = weights;
    }
    processSignal(signal) {
        // High-pass filter (DC offset removal)
        {
            const length = signal.length;
            let prev = 0;
            for (let i = 0; i < length; i++) {
                const value = i > 0 ? (signal[i] - prev + 0.995 * signal[i - 1]) : signal[0];
                prev = signal[i];
                signal[i] = value;
            }
        }
        const magnitudes = this.#kernels.map(([real, imag], n) => {
            //const limit = (real.length, signal.length);
            const length = real.length;
            let sumReal = 0;
            let sumImag = 0;
            for (let i = 0; i < length; i++) {
                const sample = signal[i] || 0;
                sumReal += sample * real[i];
                sumImag += sample * imag[i];
            }
            // apply harmonic suppression
            const weight = this.#weights[n];
            sumReal *= weight;
            sumImag *= weight;
            return Math.sqrt(sumReal * sumReal + sumImag * sumImag);
        });
        // const freqs = this.freqs;
        // const length = magnitudes.length;
        // // Adaptive noise floor compression
        // let noiseFloor = this.#noiseProfile;
        // {
        // 	const sorted = [...magnitudes].sort((a, b) => a - b);
        // 	if (noiseFloor == null) {
        // 		// Initialize with first frame's low percentiles
        // 		this.#noiseProfile = noiseFloor = sorted[Math.floor(length * 0.1)];
        // 	}
        // 	// Adaptive update
        // 	this.#noiseProfile = noiseFloor = 0.95 * noiseFloor + 0.05 * sorted[Math.floor(length * 0.1)];
        // }
        // // Perceptual weighting (A-weighting approximation)
        // for (let i = 0; i < length; i++) {
        // 	const freq = freqs[i];
        // 	const aWeight = 1.2589 * (12200 ** 2 * freq ** 4) / ((freq ** 2 + 20.6 ** 2) * (freq ** 2 + 12200 ** 2) * Math.sqrt(freq ** 2 + 158.5 ** 2));
        // 	magnitudes[i] = Math.log1p(Math.max(0, magnitudes[i] - noiseFloor) * 10) * aWeight;
        // }
        return magnitudes;
    }
}
