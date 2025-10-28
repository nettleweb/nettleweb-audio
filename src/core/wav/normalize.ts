export default function normalize<T extends nwa.Samples>(samples: T, options?: nwa.NormalizeOptions | nul): T {
	const amplitude = (options || {}).maxAmplitude || 0.8;
	const length = samples.length;
	let peak: number = 0;

	for (let i = 0; i < length; i++) {
		const magnitude = Math.abs(samples[i]);
		if (magnitude > peak)
			peak = magnitude;
	}

	if (peak > 0 && peak !== amplitude) { // Only continue if the audio is not is silent and not already scaled.
		const scale = amplitude / peak;
		for (let i = 0; i < length; i++)
			samples[i] *= scale;
	}

	return samples;
}
