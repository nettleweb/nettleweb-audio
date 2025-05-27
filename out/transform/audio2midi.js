import CQT from "../util/CQT.js";
/**
 * Maps a magnitude value to MIDI velocity (0-127).
 * @param {number} magnitude The magnitude to map (e.g., average magnitude of a note).
 * @param {number} minMagnitude The minimum expected magnitude (e.g., slightly above threshold).
 * @param {number} maxMagnitude The maximum observed peak magnitude.
 * @returns {number} MIDI velocity (0-127).
 */
function mapMagnitudeToVelocity(magnitude, minMagnitude, maxMagnitude) {
    if (maxMagnitude <= minMagnitude) {
        return 64; // Avoid division by zero, return mid-velocity
    }
    // Ensure magnitude is within bounds before scaling
    const clampedMag = Math.max(minMagnitude, Math.min(magnitude, maxMagnitude));
    const normalized = (clampedMag - minMagnitude) / (maxMagnitude - minMagnitude);
    const velocity = Math.round(normalized * 127);
    // Final clamp to ensure it's strictly within MIDI range
    return Math.max(1, Math.min(velocity, 127));
}
export default function audio2midi({ samples, sampleRate }, options) {
    const cb = (options ||= {}).progressCallback;
    const tuning = options.tuning || 440;
    const numBins = options.numBins || 84;
    const hopSize = options.hopSize || 1024;
    const frameSize = options.frameSize || 4096;
    const minFrequency = options.minFrequency || 27.5; // A0
    const binsPerOctave = options.binsPerOctave || 12;
    const magnitudeThreshold = options.magnitudeThreshold || 10.0; // ** CRITICAL TUNING PARAMETER **
    const cqt = new CQT(sampleRate, minFrequency, numBins, binsPerOctave);
    const buffer = new Float64Array(samples);
    const cqtFrames = [];
    const frequencies = cqt.freqs;
    const totalSamples = samples.length;
    const hopDurationSec = hopSize / sampleRate;
    let currentTimeSec = 0;
    let globalMaxMagnitude = 0; // To store the overall max peak magnitude for normalization
    // --- 2. Perform CQT frame by frame & Find Peaks ---
    for (let i = 0; i + frameSize <= totalSamples; i += hopSize) {
        const data = cqt.processSignal(buffer.subarray(i, i + frameSize));
        const peaks = [];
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
    // --- 3. Note Tracking & Formation (with Velocity Calculation) ---
    const midiNotes = [];
    // Store active notes: { pitchBin: { startTime, lastTime, peakFrames: [peakData] } }
    const activeNotes = new Map();
    // Define min magnitude for velocity scaling (can be tuned)
    const minMagnitudeForVelocity = magnitudeThreshold; // Use threshold as base, or slightly higher
    for (const { time, peaks } of cqtFrames) {
        const activePitchesThisFrame = new Set();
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
                }
                else { // Continue existing note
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
                    const velocity = mapMagnitudeToVelocity(averageMagnitude, minMagnitudeForVelocity, globalMaxMagnitude);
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
            const velocity = mapMagnitudeToVelocity(averageMagnitude, minMagnitudeForVelocity, globalMaxMagnitude);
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
