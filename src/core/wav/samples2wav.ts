
function clampInt(x: number, min: number, max: number): number {
	return x <= min ? min : x >= max ? max : Math.round(x);
}

function clamp16(x: number): number {
	return x <= -0x8000 ? -0x8000 : x >= 0x7fff ? 0x7fff : Math.round(x);
}

function clamp24(x: number): number {
	return x <= -0x8000_00 ? -0x8000_00 : x >= 0x7fff_ff ? 0x7fff_ff : Math.round(x);
}

function clamp32(x: number): number {
	return x <= -0x8000_0000 ? -0x8000_0000 : x >= 0x7fff_ffff ? 0x7fff_ffff : Math.round(x);
}

export default function samples2wav({ samples, sampleRate, channels }: nwa.RawAudio, options?: nwa.Samples2WavOptions | nul): NettleWeb.Buffer {
	const audioFormat = (options ||= {}).audioFormat || 3;
	const bitsPerSample = options.bitsPerSample || 32;
	const bytesPerSample = bitsPerSample / 8;
	const blockAlign = channels * bytesPerSample;
	const dataSize = samples.length * bytesPerSample;

	// Create buffer for WAV file (44-byte header + data)
	const buffer = new Uint8Array(44 + dataSize);
	const view = new DataView(buffer.buffer);

	// Write WAV header (RIFF chunk)
	view.setUint32(0, 1179011410, true); // "RIFF"
	view.setUint32(4, 36 + dataSize, true); // File size - 8
	view.setUint32(8, 1163280727, true); // "WAVE"

	// Write "fmt " chunk
	view.setUint32(12, 544501094, true); // "fmt "
	view.setUint32(16, 16, true); // fmt chunk size
	view.setUint16(20, audioFormat, true); // Audio format (PCM = 1)
	view.setUint16(22, channels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * blockAlign, true); // Byte rate
	view.setUint16(32, blockAlign, true); // Block align
	view.setUint16(34, bitsPerSample, true);

	// Write "data" chunk
	view.setUint32(36, 1635017060, true); // "data"
	view.setUint32(40, dataSize, true);

	// Write samples to data chunk
	let offset: number = 44;

	switch (audioFormat) {
		case 1: // PCM (integer) format
			switch (bitsPerSample) {
				case 8:
					for (const sample of samples)
						buffer[offset++] = clampInt(sample * 128 + 128, 0, 255); // clamp unsigned
					break;
				case 16:
					for (const sample of samples) {
						const clamped = clamp16(sample * 0x8000);
						buffer[offset++] = clamped & 0xff;
						buffer[offset++] = (clamped >> 8) & 0xff;
					}
					break;
				case 24:
					for (const sample of samples) {
						const clamped = clamp24(sample * 0x8000_00);
						buffer[offset++] = clamped & 0xff;
						buffer[offset++] = (clamped >> 8) & 0xff;
						buffer[offset++] = (clamped >> 16) & 0xff;
					}
					break;
				case 32:
					for (const sample of samples) {
						const clamped = clamp32(sample * 0x8000_0000);
						buffer[offset++] = clamped & 0xff;
						buffer[offset++] = (clamped >> 8) & 0xff;
						buffer[offset++] = (clamped >> 16) & 0xff;
						buffer[offset++] = (clamped >> 24) & 0xff;
					}
					break;
				default:
					throw new Error("Unsupported PCM bit depth: " + bitsPerSample);
			}
			break;
		case 3: // IEEE float
			switch (bitsPerSample) {
				case 16:
					for (const sample of samples) {
						(view as any).setFloat16(offset, sample, true);
						offset += 2;
					}
					break;
				case 32:
					for (const sample of samples) {
						view.setFloat32(offset, sample, true);
						offset += 4;
					}
					break;
				case 64:
					for (const sample of samples) {
						view.setFloat64(offset, sample, true);
						offset += 8;
					}
					break;
				default:
					throw new Error("Unsupported float bit depth: " + bitsPerSample);
			}
			break;
		default:
			throw new Error("Unsupported audio format: " + audioFormat);
	}

	return buffer;
}
