export default function cqt(signal, fs, fmin, numBins, binsPerOctave) {
    const Q = 1 / (Math.pow(2, 1 / binsPerOctave) - 1);
    const results = [];
    for (let k = 0; k < numBins; k++) {
        const fk = fmin * Math.pow(2, k / binsPerOctave);
        const Nk = Math.round(Q * fs / fk);
        const kernelReal = new Float64Array(Nk);
        const kernelImag = new Float64Array(Nk);
        let windowSumSquared = 0;
        // Generate kernel with Hann window
        for (let n = 0; n < Nk; n++) {
            const window = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (Nk - 1)));
            const phi = (-2 * Math.PI * fk * n) / fs;
            windowSumSquared +=
                (kernelReal[n] = window * Math.cos(phi)) ** 2 +
                    (kernelImag[n] = window * Math.sin(phi)) ** 2;
        }
        // Normalize the kernel to unit energy and process signal
        const norm = Math.sqrt(windowSumSquared);
        let sumReal = 0;
        let sumImag = 0;
        for (let i = 0; i < Nk; i++) {
            const sample = signal[i] || 0;
            sumReal += sample * (kernelReal[i] / norm);
            sumImag += sample * (kernelImag[i] / norm);
        }
        results.push([fk, Math.sqrt(sumReal * sumReal + sumImag * sumImag)]);
    }
    return results;
}
