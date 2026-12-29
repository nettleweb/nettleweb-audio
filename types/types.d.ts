/*! NettleWeb Audio (nwaudio) API Declarations | MIT License (See LICENSE.md for more information) !*/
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
		 * Available options for `audio2midi`.
		 */
		export interface Audio2MIDIOptions {
			/**
			 * The tuning frequency of the A4 note.
			 * @default 440
			 */
			tuning?: number | nul;
			/**
			 * The total number of frequency steps used in CQT.
			 * @default 84
			 */
			numBins?: number | nul;
			/**
			 * The number of samples to advance between frames.
			 * @default 1024
			 */
			hopSize?: number | nul;
			/**
			 * The number of samples per CQT frame.
			 * @default 4096
			 */
			frameSize?: number | nul;
			/**
			 * The minimum frequency allowed for CQT.
			 * @default 27.5 - A0 (lowest piano note)
			 */
			minFrequency?: number | nul;
			/**
			 * The number of semitones between each octave.
			 * @default 12
			 */
			binsPerOctave?: number | nul;
			/**
			 * The minimum CQT magnitude for a note to be recognized.
			 */
			magnitudeThreshold?: number | nul;
			/**
			 * An optional callback function for tracking the conversion progress. Called after
			 * processing 2 seconds of audio data each time.
			 * @param timeSec The current time of the input audio processed in seconds
			 * @param maxMagnitude The current maximum CQT magnitude value
			 */
			progressCallback?: ((
				timeSec: number,
				maxMagnitude: number
			) => void) | nul;
		}

		/**
		 * Convert a raw audio data into a MIDI sequence using constant Q transform. The input audio
		 * must be mono (channels=1) for the conversion to work properly.
		 *
		 * Note: This function is for testing only, as it does not handle overtones properly and the
		 * output quality and performance is very limited.
		 * @param audio the input audio data
		 * @param options the options used for the transformation
		 */
		export function audio2midi(audio: RawAudio, options?: Audio2MIDIOptions | nul): MIDINote[];

		/**
		 * Available options for `midi2audio`.
		 */
		export interface MIDI2AudioOptions {
			/**
			 * The synthesizer to use for producing samples from MIDI notes. A `SineSynthesizer`
			 * with default settings is used when not specified.
			 */
			synth?: ToneSynthesizer | nul;
			/**
			 * An optional callback for tracking the progress.
			 */
			progressCallback?: ((timeSec: number) => void) | nul;
		}

		/**
		 * Synthesize a MIDI sequence into raw audio data. The output samples will always be in
		 * float32 format. You may need to invoke `resample` to convert it into PCM format.
		 *
		 * Note: This function is for testing only. It does not supported advanced synthesizing
		 * techniques such as soundfonts or predefined models.
		 */
		export function midi2audio(midi: MIDIEvent[], options?: MIDI2AudioOptions | nul): RawAudio;

		/**
		 * Tool for converting MIDI notes into raw audio samples
		 */
		export interface ToneSynthesizer {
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
		export const ToneSynthesizer: {
			new(): ToneSynthesizer;
			readonly prototype: ToneSynthesizer;
		};

		/**
		 * A tone synthesizer with sine waveform.
		 */
		export interface SineSynthesizer extends ToneSynthesizer {
		}
		export const SineSynthesizer: {
			new(): SineSynthesizer;
			readonly prototype: SineSynthesizer;
		};

		/**
		 * A tone synthesizer with square waveform.
		 */
		export interface SquareSynthesizer extends ToneSynthesizer {
		}
		export const SquareSynthesizer: {
			new(): SquareSynthesizer;
			readonly prototype: SquareSynthesizer;
		};

		/**
		 * A tone synthesizer with sawtooth waveform.
		 */
		export interface SawtoothSynthesizer extends ToneSynthesizer {
		}
		export const SawtoothSynthesizer: {
			new(): SawtoothSynthesizer;
			readonly prototype: SawtoothSynthesizer;
		};

		/**
		 * A tone synthesizer with triangle waveform.
		 */
		export interface TriangleSynthesizer extends ToneSynthesizer {
		}
		export const TriangleSynthesizer: {
			new(): TriangleSynthesizer;
			readonly prototype: TriangleSynthesizer;
		};

		/**
		 * A physics-based mathematical piano synthesizer with stiff-string inharmonicity,
		 * coupled double-decay partials, unison detuning, felt hammer excitation, damper
		 * release modeling, and soundboard body resonance.
		 */
		export interface PianoSynthesizer extends ToneSynthesizer {
			/**
			 * Maximum number of simultaneous active voices.
			 * @default 48
			 */
			maxVoices: number;
		}
		export const PianoSynthesizer: {
			new(): PianoSynthesizer;
			readonly prototype: PianoSynthesizer;
		};

		/**
		 * Tool for generating random noise samples.
		 */
		export interface NoiseSynthesizer {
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
		export const NoiseSynthesizer: {
			new(): NoiseSynthesizer;
			readonly prototype: NoiseSynthesizer;
		};

		export interface BlueNoiseSynthesizer extends NoiseSynthesizer {
		}
		export const BlueNoiseSynthesizer: {
			new(): BlueNoiseSynthesizer;
			readonly prototype: BlueNoiseSynthesizer;
		};

		export interface PinkNoiseSynthesizer extends NoiseSynthesizer {
		}
		export const PinkNoiseSynthesizer: {
			new(): PinkNoiseSynthesizer;
			readonly prototype: PinkNoiseSynthesizer;
		};

		export interface BrownNoiseSynthesizer extends NoiseSynthesizer {
		}
		export const BrownNoiseSynthesizer: {
			new(): BrownNoiseSynthesizer;
			readonly prototype: BrownNoiseSynthesizer;
		};

		export interface WhiteNoiseSynthesizer extends NoiseSynthesizer {
		}
		export const WhiteNoiseSynthesizer: {
			new(): WhiteNoiseSynthesizer;
			readonly prototype: WhiteNoiseSynthesizer;
		};
	}
}

export default NettleWeb.Audio;
