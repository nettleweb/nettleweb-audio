export default function parseMIDI(data) {
    if (data[0] !== 77 || data[1] !== 84 || data[2] !== 104 || data[3] !== 100) // "MThd"
        throw new Error("Invalid magic value");
    if (data[4] !== 0 || data[5] !== 0 || data[6] !== 0 || data[7] !== 6)
        throw new Error("Invalid header length");
    let offset = 8; // skip headers
    // Helper function to read numbers from the data array
    function readVLQ() {
        let result = 0;
        let byte;
        do {
            byte = data[offset++];
            result = (result << 7) | (byte & 0x7F);
        } while ((byte & 0x80) !== 0);
        return result;
    }
    // Parse the header chunk
    const format = ((data[offset++] & 0xff) << 8) | (data[offset++] & 0xff);
    const nTracks = ((data[offset++] & 0xff) << 8) | (data[offset++] & 0xff);
    const division = ((data[offset++] & 0xff) << 8) | (data[offset++] & 0xff);
    // Parse division (time format)
    if ((division & 0x8000) !== 0)
        throw new Error("SMPTE time division not supported");
    const ticksPerQuarter = division;
    const events = [];
    for (let trackIdx = 0; trackIdx < nTracks; trackIdx++) {
        if (data[offset++] !== 77 || data[offset++] !== 84 || data[offset++] !== 114 || data[offset++] !== 107) // "MTrk"
            throw new Error("Invalid track header");
        const trackLength = ((data[offset++] & 0xff) << 24) | ((data[offset++] & 0xff) << 16) | ((data[offset++] & 0xff) << 8) | (data[offset++] & 0xff);
        const trackEnd = offset + trackLength;
        let currentTicks = 0; // Absolute ticks within this track
        let runningStatus = 0;
        while (offset < trackEnd) {
            // Read delta time
            const deltaTicks = readVLQ();
            currentTicks += deltaTicks;
            // Read status byte
            const statusByte = data[offset];
            if ((statusByte & 0x80) !== 0) {
                runningStatus = statusByte;
                offset++;
            }
            // Handle meta events (tempo changes)
            if (runningStatus === 0xFF) {
                const metaType = data[offset++];
                const metaLength = readVLQ();
                if (metaType === 0x51 && metaLength === 3) { // Tempo event
                    events.push({
                        type: "tempo",
                        tick: currentTicks,
                        tempo: (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2]
                    });
                }
                // Skip other meta events
                offset += metaLength;
                continue;
            }
            const eventType = runningStatus >>> 4;
            const channel = runningStatus & 0x0F;
            switch (eventType) {
                // Note-off or Note-on
                case 0x08:
                case 0x09:
                    {
                        const pitch = data[offset++];
                        const velocity = data[offset++];
                        events.push({
                            type: "note",
                            tick: currentTicks,
                            pitch: pitch,
                            channel: channel,
                            velocity: velocity,
                            isNoteOff: eventType === 0x08 || velocity === 0 // Treat note-on with velocity 0 as note-off
                        });
                    }
                    break;
                // Other MIDI events (skip data bytes)
                case 0x0A: // Poly Aftertouch
                case 0x0B: // Control Change
                case 0x0E: // Pitch Bend
                    offset += 2;
                    break;
                case 0x0C: // Program Change
                case 0x0D: // Channel Aftertouch
                    offset++;
                    break;
                case 0x0F: // System Exclusive
                    while (data[offset++] !== 0xf7) {
                        if (offset >= trackLength)
                            break; // workaround for some buggy midi
                    }
                    break;
            }
        }
    }
    // Sort all events by absolute tick
    events.sort((a, b) => a.tick - b.tick);
    let currentTempo = 500000; // Default: 500,000 μs per quarter note
    let timeAtLastTempoChange = 0; // Time in seconds at last tempo change
    let ticksAtLastTempoChange = 0; // Ticks at last tempo change
    const allNotes = [];
    const activeNotes = []; // Track active note-ons
    // Process events to compute times and pair notes
    for (const event of events) {
        // Compute time since last tempo change
        const deltaTicks = event.tick - ticksAtLastTempoChange;
        const deltaSeconds = (deltaTicks * currentTempo) / (ticksPerQuarter * 1000000);
        const currentTime = timeAtLastTempoChange + deltaSeconds;
        if (event.type === "tempo") {
            // Update tempo tracking variables
            timeAtLastTempoChange = currentTime;
            ticksAtLastTempoChange = event.tick;
            currentTempo = event.tempo;
        }
        else {
            const { pitch, channel, velocity } = event;
            if (event.isNoteOff) {
                // Find the most recent matching note-on
                for (let i = activeNotes.length - 1; i >= 0; i--) {
                    const { pitch: nPitch, channel: nChannel, velocity, startTime } = activeNotes[i];
                    if (nPitch === pitch && nChannel === channel) {
                        allNotes.push({
                            pitch: nPitch,
                            velocity: velocity,
                            startTime: startTime,
                            duration: currentTime - startTime
                        });
                        activeNotes.splice(i, 1);
                        break;
                    }
                }
            }
            else {
                activeNotes.push({
                    pitch: pitch,
                    channel: channel,
                    velocity: velocity,
                    startTime: currentTime
                });
            }
        }
    }
    return allNotes;
}
