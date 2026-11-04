import CQT from "../util/CQT.js";

interface FramePeak {
	bin: number;
	magnitude: number;
	frequency: number;
}

interface CQTFrame {
	time: number;
	peaks: FramePeak[];
}

interface ActiveNote {
	startTime: number;
	lastTime: number;
	peakFrames: FramePeak[];
}

function mapMagnitudeToVelocity(magnitude: number, minMagnitude: number, maxMagnitude: number): number {
	if (maxMagnitude <= minMagnitude)
		return (magnitude > minMagnitude) ? 127 : 64;

	const clampedMag = Math.max(minMagnitude, Math.min(magnitude, maxMagnitude));
	if (clampedMag <= minMagnitude)
		return 1;

	const logMin = Math.log(minMagnitude);
	const logMax = Math.log(maxMagnitude);
	const logMag = Math.log(clampedMag);

	// Scale logarithmically: (log(mag) - log(min)) / (log(max) - log(min))
	// This gives a value from 0 to 1
	const scaledLogValue = (logMag - logMin) / (logMax - logMin);

	// Map to MIDI velocity range (e.g., 1 to 127)
	// Velocity = min_vel + (max_vel - min_vel) * scaledLogValue
	return Math.round(1 + 126 * scaledLogValue);
}

export default function audio2midi({ samples, sampleRate }: nwa.RawAudio, options?: nwa.Audio2MIDIOptions | nul): nwa.MIDINote[] {
	const cb = (options ||= {}).progressCallback;
	const tuning = options.tuning || 440;
	const numBins = options.numBins || 84;
	const hopSize = options.hopSize || 1024;
	const frameSize = options.frameSize || 4096;
	const minFrequency = options.minFrequency || 27.5; // A0
	const binsPerOctave = options.binsPerOctave || 12;
	const magnitudeThreshold = options.magnitudeThreshold || 0.001; // ** CRITICAL TUNING PARAMETER **

	const cqt = new CQT(sampleRate, minFrequency, numBins, binsPerOctave);
	const buffer = new Float64Array(samples);
	const cqtFrames: CQTFrame[] = [];
	const frequencies = cqt.freqs;
	const totalSamples = samples.length;
	const hopDurationSec = hopSize / sampleRate;

	let currentTimeSec = 0;
	let globalMaxMagnitude = 0.001;

	// Perform CQT frame by frame and find peaks
	for (let i = 0; i + frameSize <= totalSamples; i += hopSize) {
		const data = cqt.processSignal(buffer.subarray(i, i + frameSize));
		const peaks: FramePeak[] = [];

		for (let bin = 0; bin < numBins; bin++) {
			const magnitude = data[bin];
			if (magnitude > magnitudeThreshold &&
				(bin === 0 || magnitude > data[bin - 1]) && // check if is frame peak
				(bin === numBins - 1 || magnitude > data[bin + 1])) {
				peaks.push({
					bin: bin,
					frequency: frequencies[bin],
					magnitude: magnitude,
				});

				if (magnitude > globalMaxMagnitude)
					globalMaxMagnitude = magnitude;
			}
		}

		cqtFrames.push({
			time: currentTimeSec,
			peaks: peaks
		});
		currentTimeSec += hopDurationSec;

		if (cb != null && i % (hopSize * 100) === 0)
			cb(currentTimeSec, globalMaxMagnitude);
	}

	// Note Tracking & Formation (with Velocity Calculation)
	const midiNotes: nwa.MIDINote[] = [];
	// Store active notes: { pitchBin: { startTime, lastTime, peakFrames: [peakData] } }
	const activeNotes: Map<number, ActiveNote> = new Map();
	// Define min magnitude for velocity scaling (can be tuned)
	const minMagnitudeForVelocity = magnitudeThreshold; // Use threshold as base, or slightly higher

	for (const { time, peaks } of cqtFrames) {
		const activePitchesThisFrame = new Set<number>();

		for (const peak of peaks) {
			const frequency = peak.frequency;
			if (frequency > 0) {
				const midiPitch = Math.round(12 * (Math.log2(frequency / tuning)) + 69);
				activePitchesThisFrame.add(midiPitch);

				const note = activeNotes.get(midiPitch);
				if (note == null) { // New potential note start
					activeNotes.set(midiPitch, {
						startTime: time,
						lastTime: time,
						peakFrames: [peak]
					});
				} else { // Continue existing note
					note.lastTime = time;
					note.peakFrames.push(peak);
				}
			}
		}

		// Check for notes that *ended* in the previous frame
		for (const [pitch, { startTime, lastTime, peakFrames }] of activeNotes) {
			if (!activePitchesThisFrame.has(pitch)) {
				// Note ended. Finalize and add to output.
				const duration = lastTime + hopDurationSec - startTime;
				const minDuration = hopDurationSec * 1.5; // Tune threshold
				const frameLength = peakFrames.length;

				if (duration >= minDuration && frameLength > 0) {
					// Calculate average magnitude for velocity
					const sumMagnitude = peakFrames.reduce((sum, p) => sum + p.magnitude, 0);
					const averageMagnitude = sumMagnitude / frameLength;

					// Map average magnitude to velocity
					const velocity = mapMagnitudeToVelocity(
						averageMagnitude,
						minMagnitudeForVelocity,
						globalMaxMagnitude
					);

					midiNotes.push({
						pitch: pitch,
						velocity: velocity,
						duration: duration,
						startTime: startTime,
					});
				}

				// Remove ended note
				activeNotes.delete(pitch);
			}
		}
	}

	// Add any notes that were still active at the very end
	for (const [pitch, { startTime, lastTime, peakFrames }] of activeNotes) {
		const duration = lastTime + hopDurationSec - startTime;
		const minDuration = hopDurationSec * 1.5;
		const frameLength = peakFrames.length;

		if (duration >= minDuration && frameLength > 0) {
			// Calculate average magnitude for velocity
			const sumMagnitude = peakFrames.reduce((sum, p) => sum + p.magnitude, 0);
			const averageMagnitude = sumMagnitude / frameLength;

			// Map average magnitude to velocity
			const velocity = mapMagnitudeToVelocity(
				averageMagnitude,
				minMagnitudeForVelocity,
				globalMaxMagnitude
			);

			midiNotes.push({
				pitch: pitch,
				velocity: velocity,
				duration: duration,
				startTime: startTime,
			});
		}
	}

	return midiNotes;
}
