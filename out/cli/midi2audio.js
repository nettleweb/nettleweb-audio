import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";
export default async function midi2audio(cmd, args) {
    let parse = 0;
    let input = "";
    let output = "";
    let gain;
    let tone;
    let tuning;
    let attack;
    let release;
    let normalize;
    let wavFormat;
    let sampleRate;
    for (const arg of args) {
        if (arg[0] === "-") {
            const op = arg[1] === "-" ? arg.slice(2) : arg.slice(1);
            switch (op) {
                case "help":
                    await version();
                    await println(`
Usage:
	midi2audio [OPTION...] <input-file> <output-file>

Options:
	--gain				The base gain for each note in the MIDI file. (Default: 0.08)
	--tone				The tone used for synthesize the audio. (Default: sine)
	--tuning			The tuning frequency, in hertz, of the A4 note. (Default: 440.0)
	--attack			The attack time, in seconds for each note (Default: 0.001)
	--release			The release time, in seconds for each note. (Default: 0.003)
	--normalize			Normalize the output audio to the given peak amplitude. (Default: 0.8)
	--wav-format		Specify the sampling format for the WAV output. (Default: float32)
	--sample-rate		The sample rate for the output audio file. (Default: 48000)

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
                    return 0;
                case "version":
                    await version();
                    return 0;
                case "gain":
                    parse = 1 /* Parse.gain */;
                    break;
                case "tone":
                    parse = 2 /* Parse.tone */;
                    break;
                case "tuning":
                    parse = 3 /* Parse.tuning */;
                    break;
                case "attack":
                    parse = 4 /* Parse.attack */;
                    break;
                case "release":
                    parse = 5 /* Parse.release */;
                    break;
                case "normalize":
                    parse = 6 /* Parse.normalize */;
                    break;
                case "wav-format":
                    parse = 7 /* Parse.wavFormat */;
                    break;
                case "sample-rate":
                    parse = 8 /* Parse.sampleRate */;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else {
            switch (parse) {
                case 1 /* Parse.gain */:
                    gain = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 2 /* Parse.tone */:
                    tone = arg;
                    parse = 0 /* Parse.None */;
                    break;
                case 3 /* Parse.tuning */:
                    tuning = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 4 /* Parse.attack */:
                    attack = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 5 /* Parse.release */:
                    release = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 6 /* Parse.normalize */:
                    normalize = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 7 /* Parse.wavFormat */:
                    wavFormat = arg;
                    parse = 0 /* Parse.None */;
                    break;
                case 8 /* Parse.sampleRate */:
                    sampleRate = parseInt(arg, 10);
                    parse = 0 /* Parse.None */;
                    break;
                default:
                    if (input === "")
                        input = arg;
                    else if (output === "")
                        output = arg;
                    else
                        return await invalidArgs(cmd);
                    break;
            }
        }
    }
    let synth;
    let audioFormat;
    let bitsPerSample;
    switch (tone ||= "sine") {
        case "sine":
            synth = new nwa.SineSynthesizer();
            break;
        case "square":
            synth = new nwa.SquareSynthesizer();
            break;
        case "sawtooth":
            synth = new nwa.SawtoothSynthesizer();
            break;
        case "triangle":
            synth = new nwa.TriangleSynthesizer();
            break;
        case "piano":
            synth = new nwa.PianoSynthesizer();
            break;
        default:
            await println("Unsupported tone: " + tone);
            return 1;
    }
    switch (wavFormat ||= "float32") {
        case "pcm8":
            bitsPerSample = 8;
            audioFormat = 1;
            break;
        case "pcm16":
            bitsPerSample = 16;
            audioFormat = 1;
            break;
        case "pcm24":
            bitsPerSample = 24;
            audioFormat = 1;
            break;
        case "pcm32":
            bitsPerSample = 32;
            audioFormat = 1;
            break;
        case "float32":
            bitsPerSample = 32;
            audioFormat = 3;
            break;
        case "float64":
            bitsPerSample = 64;
            audioFormat = 3;
            break;
        default:
            await println("Unsupport WAV format: " + wavFormat);
            return 1;
    }
    if (gain != null)
        synth.gain = gain;
    if (tuning != null)
        synth.tuning = tuning;
    if (attack != null)
        synth.attack = attack;
    if (release != null)
        synth.release = release;
    if (sampleRate != null)
        synth.sampleRate = sampleRate;
    const buffer = await checkReadInputFile(input, cmd);
    if (buffer == null)
        return 1;
    const samples = nwa.midi2audio(nwa.midi2events(buffer), {
        synth: synth,
        progressCallback: (time) => {
            console.log("Processed (sec): " + time.toFixed(2));
        }
    });
    if (normalize != null)
        nwa.normalize(samples.samples, { maxAmplitude: normalize });
    return (await checkWriteOutputFile(output || fallbackOutputFile("wav"), cmd, nwa.samples2wav(samples, {
        audioFormat: audioFormat,
        bitsPerSample: bitsPerSample
    }))) ? 0 : 1;
}
