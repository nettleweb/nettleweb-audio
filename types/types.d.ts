/*! NettleWeb Audio API Declarations | MITNC-1.1 License !*/
/// <reference lib="es2015" />
import NettleWeb from "@nettleweb/core";

declare global {
	export namespace NettleWeb.Audio {
		/**
		 * An array-like object representing raw floating point audio samples, can be an instance of
		 * `Float32Array`, `Float64Array` or a plain `Array` of numbers.
		 */
		export interface Samples extends Iterable<number>, ArrayLike<number> {
			[i: number]: number;
			readonly length: number;
		}

		/**
		 * An object representation of raw audio data.
		 */
		export interface RawAudio {
			/**
			 * The raw sample data of the audio in floating point format.
			 */
			samples: Samples;
			/**
			 * The number of channel in the audio.
			 */
			channels: number;
			/**
			 * The number of samples each second in the audio.
			 */
			sampleRate: number;
		}

		/**
		 * An object with additional properties for audio data decoded from wav format.
		 */
		export interface WavSamples extends RawAudio {
			/**
			 * The format in which the audio data is encoded in. (1 = PCM, 3 = IEEE float)
			 */
			audioFormat: number;
			/**
			 * The bit depth of the audio data.
			 */
			bitsPerSample: number;
		}

		/**
		 * Decode a wav-encoded audio buffer a `RawAudio` object.
		 *
		 * Note: Only the formats listed below are supported:
		 * - unsigned 8-bit PCM
		 * - signed 16-bit PCM
		 * - signed 24-bit PCM
		 * - signed 32-bit PCM
		 * - 32-bit float
		 * - 64-bit float
		 *
		 * @param data the binary data of a WAV file.
		 */
		export function wav2samples(data: Buffer): WavSamples;

		/**
		 * Available options for `samples2wav`.
		 */
		export interface Samples2WavOptions {
			/**
			 * The format in which the audio data is encoded in. Only the following formats are
			 * supported:
			 * - 1 (PCM)
			 * - 3 (IEEE float)
			 * @default 3
			 */
			audioFormat?: number | nul;
			/**
			 * The number of bits (aka. bit depth) for each sample value. It must be 8, 16, 24 or 32
			 * for PCM audio format, 32 or 64 for IEEE float audio format.
			 * @default 32
			 */
			bitsPerSample?: number | nul;
		}
		/**
		 * Encode a `RawAudio` object into a buffer using wav format.
		 *
		 * Note: Only the formats listed below are supported:
		 * - unsigned 8-bit PCM
		 * - signed 16-bit PCM
		 * - signed 24-bit PCM
		 * - signed 32-bit PCM
		 * - 32-bit float
		 * - 64-bit float
		 *
		 * @param data the raw audio data to be encoded
		 */
		export function samples2wav(data: RawAudio, options?: Samples2WavOptions): Buffer;

		/**
		 * An object representation of a single MIDI note.
		 * @deprecated - Use MIDIEvent instead
		 */
		export interface MIDINote {
			/**
			 * The MIDI note number representing the pitch of the note, varies from 0 to 127.
			 * 60=C4  69=A4  108=C8
			 */
			pitch: number;
			/**
			 * The velocity of the note, varies from 0 to 127.
			 */
			velocity: number;
			/**
			 * The duration, in seconds, of the note.
			 */
			duration: number;
			/**
			 * The start time, in seconds, relative to the MIDI sequence.
			 */
			startTime: number;
		}

		/**
		 * An object representing a MIDI event.
		 */
		export interface MIDIEvent {
			/**
			 * MIDI note number, 0-127
			 */
			pitch: number;
			/**
			 * A boolean flag indicating note on/off.
			 */
			noteOn: boolean;
			/**
			 * Note velocity, 0 to 127
			 */
			velocity: number;
			/**
			 * Time difference from the previous event, in seconds.
			 */
			deltaTime: number;
		}

		/**
		 * Decode a MIDI file buffer into a sequence. Currently this function only supports decoding
		 * notes. Other metadata such as tempos, time signatures are ignored.
		 * @param data the binary data of a MIDI file
		 * @deprecated Use midi2events
		 */
		export function midi2seq(data: Buffer): MIDINote[];
		/**
		 * Encode a MIDI sequence into a binary MIDI buffer.
		 * @param seq the MIDI notes to be encoded
		 * @deprecated Use events2midi
		 */
		export function seq2midi(seq: MIDINote[]): Buffer;

		/**
		 * Decode a MIDI file buffer into an array of MIDI events. Only note on/off events are
		 * recorded, other events are discarded.
		 */
		export function midi2events(data: Buffer): MIDIEvent[];
		/**
		 * Encode an array of MIDI events into a MIDI file buffer.
		 */
		export function events2midi(data: MIDIEvent[]): Buffer;

		/**
		 * Available options for `resample`.
		 */
		export interface ResampleOptions {
			/**
			 * The number of channels in the output audio data.
			 * @default 1
			 */
			outputChannels?: number | nul;
			/**
			 * The new sample rate of the audio data.
			 * @default 48000
			 */
			outputSampleRate?: number | nul;
		}

		/**
		 * Resample a raw audio data with new parameters.
		 * @param audio the input audio data
		 * @param options the options used for resampling
		 */
		export function resample(audio: RawAudio, options?: ResampleOptions | nul): RawAudio;

		/**
		 * Available options for `normalize`.
		 */
		export interface NormalizeOptions {
			/**
			 * The peak amplitude of the output audio. It determines the scale factor for the input.
			 * @default 0.8
			 */
			maxAmplitude?: number | nul;
		}

		/**
		 * Scale the amplitudes of a raw audio data to a given peak. Note: The output audio will
		 * always be in float32 format. You may need to invoke `resample` to convert it into PCM
		 * format.
		 * @param audio the input audio data
		 * @param options the options for normalizing
		 */
		export function normalize<T extends Samples>(samples: T, options?: NormalizeOptions | nul): T;

		/**
		 * Tool for converting raw audio samples into MIDI events using constant Q transform.
		 * The input audio must be mono (channels=1) for the conversion to work properly.
		 *
		 * Supports changeable settings and streaming input/output via `process()` and `flush()`.
		 *
		 * Note: This class is for testing only, as it does not handle overtones properly and the
		 * output quality and performance is very limited.
		 */
		export class Audio2MIDI {
			/**
			 * Sample rate of the input audio samples in Hz.
			 * @default 48000
			 */
			sampleRate: number;
			/**
			 * The tuning frequency of the A4 note in Hz.
			 * @default 440
			 */
			tuning: number;
			/**
			 * The total number of frequency bins used in CQT.
			 * @default 84
			 */
			numBins: number;
			/**
			 * The number of samples to advance between frames.
			 * @default 1024
			 */
			hopSize: number;
			/**
			 * The number of samples per CQT frame.
			 * @default 4096
			 */
			frameSize: number;
			/**
			 * The minimum frequency allowed for CQT in Hz.
			 * @default 27.5 - A0 (lowest piano note)
			 */
			minFrequency: number;
			/**
			 * The number of semitones (bins) between each octave.
			 * @default 12
			 */
			binsPerOctave: number;
			/**
			 * The minimum CQT magnitude for a note to be recognized.
			 * @default 0.001
			 */
			magnitudeThreshold: number;
			/**
			 * Reference maximum CQT magnitude mapped to MIDI velocity 127.
			 * @default 0.18
			 */
			maxMagnitude: number;
			/**
			 * Minimum note duration in seconds required before emitting a note-on event.
			 * Set to `0` for immediate single-frame detection.
			 * @default 0.03
			 */
			minNoteDuration: number;

			/**
			 * Convert a complete `RawAudio` object into an array of MIDI events.
			 * Uses `audio.sampleRate` without permanently modifying `this.sampleRate`.
			 */
			convert(audio: RawAudio): MIDIEvent[];
			/**
			 * Process a chunk of raw mono audio samples in streaming mode and return any newly
			 * detected MIDI events. If `events` is provided, detected events are appended to it
			 * and that same array is returned.
			 */
			process(samples: Samples, events?: MIDIEvent[] | nul): MIDIEvent[];
			/**
			 * Finalize the current stream by emitting note-off events for all active notes and
			 * clearing buffered input samples. If `events` is provided, emitted events are
			 * appended to it and that same array is returned.
			 */
			flush(events?: MIDIEvent[] | nul): MIDIEvent[];
			/**
			 * Reset all internal buffers, active/pending notes, and timestamps to their initial state.
			 */
			reset(): void;
		}

		/**
		 * Tool for converting MIDI notes into raw audio samples
		 */
		export class ToneSynthesizer {
			/**
			 * The amplitude multipler for individual notes.
			 * @default 0.08
			 */
			gain: number;
			/**
			 * Frequency of the A4 note, other notes will be tuned based on this value.
			 * @default 440
			 */
			tuning: number;
			/**
			 * Attack time for each note in seconds.
			 * @default 0.001
			 */
			attack: number;
			/**
			 * Release time for each note in seconds.
			 * @default 0.003
			 */
			release: number;
			/**
			 * Sample rate for raw audio samples output.
			 * @default 48000
			 */
			sampleRate: number;
			/**
			 * Maximum number of simultaneous active voices.
			 * @default 48
			 */
			maxVoices: number;

			/**
			 * Synthesize a MIDI sequence into raw audio samples.
			 */
			synth(midi: MIDIEvent[]): RawAudio;
			/**
			 * Mark a note at the given pitch as active with an optional velocity.
			 */
			noteOn(pitch: number, velocity?: number | nul): void;
			/**
			 * Mark a note at the given pitch as inactive.
			 */
			noteOff(pitch: number): void;
			/**
			 * Mark all active notes as inactive.
			 * @param force When true, notes will be deleted instead of set to the 'release' state,
			 * useful when resetting the synthesizer.
			 */
			allNoteOff(force?: boolean | nul): void;
			/**
			 * Synthesize all active notes to the float32 samples array provided, and return the
			 * modified array.
			 */
			_process<T extends Samples>(samples: T): T;
			/**
			 * The waveform function for the tone. May be overriden by subclasses.
			 */
			_waveform(t: number): number;
			/**
			 * The smoothstep function for the attacking and releasing phase. May be overriden by
			 * subclasses.
			 */
			_smoothstep(t: number): number;
		}

		/**
		 * A tone synthesizer with sine waveform.
		 */
		export class SineSynthesizer extends ToneSynthesizer { }

		/**
		 * A tone synthesizer with square waveform.
		 */
		export class SquareSynthesizer extends ToneSynthesizer { }

		/**
		 * A tone synthesizer with sawtooth waveform.
		 */
		export class SawtoothSynthesizer extends ToneSynthesizer { }

		/**
		 * A tone synthesizer with triangle waveform.
		 */
		export class TriangleSynthesizer extends ToneSynthesizer { }

		/**
		 * A physics-based mathematical piano synthesizer with stiff-string inharmonicity,
		 * coupled double-decay partials, unison detuning, felt hammer excitation, damper
		 * release modeling, and soundboard body resonance.
		 */
		export class PianoSynthesizer extends ToneSynthesizer { }

		/**
		 * Tool for generating random noise samples.
		 */
		export class NoiseSynthesizer {
			/**
			 * The amplitude multipler for output samples.
			 * @default 0.8
			 */
			gain: number;
			/**
			 * The random number generator used by the synthesizer.
			 */
			random: Random;
			/**
			 * Synthesize onto the float32 sample array, and return the modified sample array.
			 */
			synth<T extends Samples>(samples: T): T;
			/**
			 * Reset the synthesizer to its initial state.
			 */
			reset(): void;
		}

		export class FuzzNoiseSynthesizer extends NoiseSynthesizer {
			/**
			 * @default 10
			 */
			drive: number;
			/**
			 * @default 0.2
			*/
			threshold: number;
		}

		export class BlueNoiseSynthesizer extends NoiseSynthesizer { }
		export class PinkNoiseSynthesizer extends NoiseSynthesizer { }
		export class BrownNoiseSynthesizer extends NoiseSynthesizer { }
		export class WhiteNoiseSynthesizer extends NoiseSynthesizer { }
		export class GaussianWhiteNoiseSynthesizer extends NoiseSynthesizer { }
	}
}

export default NettleWeb.Audio;
