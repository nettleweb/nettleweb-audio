import NettleWeb from "@nettleweb/core";
import CQT from "../util/CQT.js";

interface TrackedNote {
	startTime: number;
	lastTime: number;
	frameCount: number;
	magSum: number;
	active: boolean;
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

	// Map to MIDI velocity range (1 to 127)
	return Math.round(1 + 126 * scaledLogValue);
}

export default class Audio2MIDI extends NettleWeb.Null implements nwa.Audio2MIDI {
	sampleRate: number = 48000;
	tuning: number = 440;
	numBins: number = 84;
	hopSize: number = 1024;
	frameSize: number = 4096;
	minFrequency: number = 27.5; // A0
	binsPerOctave: number = 12;
	magnitudeThreshold: number = 0.001; // ** CRITICAL TUNING PARAMETER **
	maxMagnitude: number = 0.18;
	minNoteDuration: number = 0.03;

	#cqt: CQT | null = null;
	#cqtSampleRate: number = 0;
	#cqtMinFrequency: number = 0;
	#cqtNumBins: number = 0;
	#cqtBinsPerOctave: number = 0;

	#buf: Float64Array = new Float64Array(0);
	#bufStart: number = 0;
	#bufLen: number = 0;
	#skipSamples: number = 0;
	#frameBuf: Float64Array = new Float64Array(0);

	readonly #activeNotes: Map<number, TrackedNote> = new Map();
	readonly #framePitches: Map<number, number> = new Map();
	#currentTime: number = 0;
	#lastEventTime: number = 0;
	#lastHopDuration: number = 1024 / 48000;

	#prepareCQT(): CQT {
		const sampleRate = this.sampleRate;
		const minFrequency = this.minFrequency;
		const numBins = Math.max(1, Math.floor(this.numBins));
		const binsPerOctave = Math.max(1, Math.floor(this.binsPerOctave));

		if (
			this.#cqt == null ||
			this.#cqtSampleRate !== sampleRate ||
			this.#cqtMinFrequency !== minFrequency ||
			this.#cqtNumBins !== numBins ||
			this.#cqtBinsPerOctave !== binsPerOctave
		) {
			this.#cqt = new CQT(sampleRate, minFrequency, numBins, binsPerOctave);
			this.#cqtSampleRate = sampleRate;
			this.#cqtMinFrequency = minFrequency;
			this.#cqtNumBins = numBins;
			this.#cqtBinsPerOctave = binsPerOctave;
		}

		return this.#cqt;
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

	#processFrame(cqt: CQT, hopSize: number, out: nwa.MIDIEvent[]): void {
		const sampleRate = this.sampleRate;
		const hopDurationSec = hopSize / sampleRate;
		const frameTime = this.#currentTime;
		const tuning = this.tuning;
		const magnitudeThreshold = this.magnitudeThreshold;
		const maxMagnitude = this.maxMagnitude;
		const minFrames = this.minNoteDuration > 0
			? Math.max(1, Math.ceil(this.minNoteDuration / hopDurationSec))
			: 1;

		const data = cqt.processSignal(this.#frameBuf);
		const frequencies = cqt.freqs;
		const numBins = frequencies.length;
		const framePitches = this.#framePitches;
		framePitches.clear();

		// Find peak bins and keep the strongest peak per MIDI pitch
		for (let bin = 0; bin < numBins; bin++) {
			const magnitude = data[bin];
			if (
				magnitude > magnitudeThreshold &&
				(bin === 0 || magnitude > data[bin - 1]) &&
				(bin === numBins - 1 || magnitude > data[bin + 1])
			) {
				const frequency = frequencies[bin];
				if (frequency > 0) {
					const pitch = Math.round(12 * Math.log2(frequency / tuning) + 69);
					if (pitch >= 0 && pitch <= 127) {
						const prev = framePitches.get(pitch);
						if (prev == null || magnitude > prev)
							framePitches.set(pitch, magnitude);
					}
				}
			}
		}

		const activeNotes = this.#activeNotes;

		// Update active/pending notes for pitches detected in this frame
		for (const [pitch, magnitude] of framePitches) {
			let note = activeNotes.get(pitch);
			if (note == null) {
				note = {
					startTime: frameTime,
					lastTime: frameTime,
					frameCount: 1,
					magSum: magnitude,
					active: false
				};
				activeNotes.set(pitch, note);
			} else {
				note.lastTime = frameTime;
				note.frameCount++;
				note.magSum += magnitude;
			}
		}

		// Confirm pending notes before emitting note-offs for this frame
		// so note-on start times remain ordered ahead of current-frame endings.
		for (const [pitch, note] of activeNotes) {
			if (!note.active && note.frameCount >= minFrames) {
				const avgMagnitude = note.magSum / note.frameCount;
				const velocity = mapMagnitudeToVelocity(avgMagnitude, magnitudeThreshold, maxMagnitude);
				this.#emitEvent(out, pitch, true, velocity, note.startTime);
				note.active = true;
			}
		}

		// Finalize notes that ended in this frame
		for (const [pitch, note] of activeNotes) {
			if (!framePitches.has(pitch)) {
				if (note.active)
					this.#emitEvent(out, pitch, false, 0, note.lastTime + hopDurationSec);
				activeNotes.delete(pitch);
			}
		}

		this.#currentTime = frameTime + hopDurationSec;
		this.#lastHopDuration = hopDurationSec;
	}

	convert(audio: nwa.RawAudio): nwa.MIDIEvent[] {
		const prevSampleRate = this.sampleRate;
		this.sampleRate = audio.sampleRate;
		try {
			this.reset();
			const events: nwa.MIDIEvent[] = [];
			this.process(audio.samples, events);
			this.flush(events);
			return events;
		} finally {
			this.sampleRate = prevSampleRate;
		}
	}

	process(samples: nwa.Samples, events?: nwa.MIDIEvent[] | nul): nwa.MIDIEvent[] {
		const out = events ?? [];
		const length = samples.length;
		if (length <= 0)
			return out;

		const cqt = this.#prepareCQT();
		const frameSize = Math.max(1, Math.floor(this.frameSize));
		const hopSize = Math.max(1, Math.floor(this.hopSize));

		if (this.#frameBuf.length !== frameSize)
			this.#frameBuf = new Float64Array(frameSize);

		const frameBuf = this.#frameBuf;

		// Drain any already-buffered full frames first (handles frameSize shrinking mid-stream)
		while (this.#bufLen >= frameSize) {
			const start = this.#bufStart;
			for (let i = 0; i < frameSize; i++)
				frameBuf[i] = this.#buf[start + i];

			this.#processFrame(cqt, hopSize, out);

			if (hopSize >= frameSize) {
				this.#skipSamples = hopSize - frameSize;
				this.#bufStart = 0;
				this.#bufLen = 0;
			} else {
				this.#bufStart += hopSize;
				this.#bufLen -= hopSize;
			}
		}

		let offset = 0;
		while (offset < length) {
			if (this.#skipSamples > 0) {
				const skip = Math.min(this.#skipSamples, length - offset);
				this.#skipSamples -= skip;
				offset += skip;
				continue;
			}

			const available = length - offset;

			// Fast path: process directly from input without buffering
			if (this.#bufLen === 0 && available >= frameSize) {
				for (let i = 0; i < frameSize; i++)
					frameBuf[i] = samples[offset + i];

				this.#processFrame(cqt, hopSize, out);

				if (hopSize >= available) {
					this.#skipSamples = hopSize - available;
					offset = length;
				} else {
					offset += hopSize;
				}
				continue;
			}

			// Ensure internal buffer can hold a full frame
			if (this.#buf.length < frameSize) {
				const next = new Float64Array(frameSize);
				if (this.#bufLen > 0)
					next.set(this.#buf.subarray(this.#bufStart, this.#bufStart + this.#bufLen));
				this.#buf = next;
				this.#bufStart = 0;
			}

			const need = frameSize - this.#bufLen;
			const toCopy = available < need ? available : need;

			if (this.#bufStart > 0 && this.#bufStart + this.#bufLen + toCopy > this.#buf.length) {
				this.#buf.copyWithin(0, this.#bufStart, this.#bufStart + this.#bufLen);
				this.#bufStart = 0;
			}

			const writePos = this.#bufStart + this.#bufLen;
			for (let i = 0; i < toCopy; i++)
				this.#buf[writePos + i] = samples[offset + i];

			this.#bufLen += toCopy;
			offset += toCopy;

			if (this.#bufLen === frameSize) {
				const start = this.#bufStart;
				for (let i = 0; i < frameSize; i++)
					frameBuf[i] = this.#buf[start + i];

				this.#processFrame(cqt, hopSize, out);

				if (hopSize >= frameSize) {
					this.#skipSamples = hopSize - frameSize;
					this.#bufStart = 0;
					this.#bufLen = 0;
				} else {
					this.#bufStart += hopSize;
					this.#bufLen -= hopSize;
				}
			}
		}

		return out;
	}

	flush(events?: nwa.MIDIEvent[] | nul): nwa.MIDIEvent[] {
		const out = events ?? [];
		const hopDuration = this.#lastHopDuration;

		for (const [pitch, note] of this.#activeNotes) {
			if (note.active)
				this.#emitEvent(out, pitch, false, 0, note.lastTime + hopDuration);
		}

		this.#activeNotes.clear();
		this.#framePitches.clear();
		this.#bufStart = 0;
		this.#bufLen = 0;
		this.#skipSamples = 0;

		return out;
	}

	reset(): void {
		this.#activeNotes.clear();
		this.#framePitches.clear();
		this.#bufStart = 0;
		this.#bufLen = 0;
		this.#skipSamples = 0;
		this.#currentTime = 0;
		this.#lastEventTime = 0;
		this.#lastHopDuration = Math.max(1, Math.floor(this.hopSize)) / this.sampleRate;
	}
}
