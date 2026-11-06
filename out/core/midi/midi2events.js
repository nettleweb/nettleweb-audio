export default function midi2events(data) {
    const len = data.length;
    if (len < 14)
        throw new Error("Invalid MIDI: Buffer too small");
    if (data[0] !== 0x4D || data[1] !== 0x54 || data[2] !== 0x68 || data[3] !== 0x64)
        throw new Error("Invalid MIDI: Missing MThd header");
    const headerLength = (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7];
    const format = (data[8] << 8) | data[9];
    const numTracks = (data[10] << 8) | data[11];
    const timeDivision = (data[12] << 8) | data[13];
    let isSMPTE = (timeDivision & 0x8000) !== 0;
    let ticksPerQuarter = timeDivision & 0x7FFF;
    let secondsPerTick = 0;
    if (isSMPTE) {
        const fps = -(timeDivision >> 8);
        const subframes = timeDivision & 0xFF;
        secondsPerTick = 1 / (fps * subframes);
    }
    else
        secondsPerTick = 0.5 / ticksPerQuarter; // default midi tempo: 120bpm
    // Locate all Track Chunks ("MTrk")
    // Flat typed arrays avoid intermediate object allocations per track
    const trackOffsets = new Int32Array(numTracks);
    const trackEnds = new Int32Array(numTracks);
    const trackTicks = new Float64Array(numTracks);
    const trackRunningStatus = new Uint8Array(numTracks);
    let off = 8 + headerLength;
    let validTracks = 0;
    while (off < len && validTracks < numTracks) {
        if (data[off] === 0x4D && data[off + 1] === 0x54 && data[off + 2] === 0x72 && data[off + 3] === 0x6B) {
            const trackLen = (data[off + 4] << 24) | (data[off + 5] << 16) | (data[off + 6] << 8) | data[off + 7];
            const start = off + 8;
            trackOffsets[validTracks] = start;
            trackEnds[validTracks] = start + trackLen;
            // Prime the first delta time for this track
            let ptr = start;
            let delta = 0;
            let b = 0;
            do {
                b = data[ptr++];
                delta = (delta << 7) | (b & 0x7F);
            } while (b & 0x80);
            trackOffsets[validTracks] = ptr;
            trackTicks[validTracks] = delta;
            validTracks++;
            off = start + trackLen;
        }
        else
            off++;
    }
    // preallocate to avoid dynamic resizing for better performance
    const events = new Array((len / 3) >>> 0);
    let eventCount = 0;
    let currentTick = 0;
    let currentTimeInSeconds = 0;
    let lastNoteTimeInSeconds = 0;
    let activeTracks = validTracks;
    // Interleaved single-pass track playback merge
    while (activeTracks > 0) {
        // Find track with the earliest next tick
        let minTick = Infinity;
        let trackIndex = -1;
        for (let i = 0; i < validTracks; i++) {
            const t = trackTicks[i];
            if (t < minTick) {
                minTick = t;
                trackIndex = i;
            }
        }
        if (trackIndex === -1 || minTick === Infinity)
            break;
        // Advance global time
        const tickDelta = minTick - currentTick;
        if (tickDelta > 0) {
            currentTimeInSeconds += tickDelta * secondsPerTick;
            currentTick = minTick;
        }
        let ptr = trackOffsets[trackIndex];
        const end = trackEnds[trackIndex];
        // Read event
        let status = data[ptr];
        if ((status & 0x80) !== 0)
            ptr++;
        else
            status = trackRunningStatus[trackIndex];
        if (status === 0xFF) { // Meta Event
            const metaType = data[ptr++];
            // Read variable length data length
            let metaLen = 0;
            let b = 0;
            do {
                b = data[ptr++];
                metaLen = (metaLen << 7) | (b & 0x7F);
            } while ((b & 0x80) !== 0);
            // Set Tempo (0x51) -> Microseconds per quarter note (3 bytes)
            if (metaType === 0x51 && metaLen === 3 && !isSMPTE) {
                const usPerQuarter = (data[ptr] << 16) | (data[ptr + 1] << 8) | data[ptr + 2];
                secondsPerTick = (usPerQuarter / 1000000) / ticksPerQuarter;
            }
            ptr += metaLen;
        }
        else if (status === 0xF0 || status === 0xF7) { // SysEx Event -> skip
            let sysexLen = 0;
            let b = 0;
            do {
                b = data[ptr++];
                sysexLen = (sysexLen << 7) | (b & 0x7F);
            } while ((b & 0x80) !== 0);
            ptr += sysexLen;
        }
        else { // Channel Voice Message
            trackRunningStatus[trackIndex] = status;
            const eventType = status & 0xF0;
            if (eventType === 0x90) { // Note On
                const pitch = data[ptr++];
                const velocity = data[ptr++];
                events[eventCount++] = {
                    pitch: pitch,
                    noteOn: velocity > 0, // note on with velocity zero if off
                    velocity: velocity,
                    deltaTime: currentTimeInSeconds - lastNoteTimeInSeconds
                };
                lastNoteTimeInSeconds = currentTimeInSeconds;
            }
            else if (eventType === 0x80) { // Note Off
                const pitch = data[ptr++];
                const velocity = data[ptr++];
                events[eventCount++] = {
                    pitch: pitch,
                    noteOn: false,
                    velocity: velocity,
                    deltaTime: currentTimeInSeconds - lastNoteTimeInSeconds
                };
                lastNoteTimeInSeconds = currentTimeInSeconds;
            }
            else if (eventType === 0xC0 || eventType === 0xD0) {
                // Program Change / Channel Aftertouch (1 data byte)
                ptr++;
            }
            else {
                // CC / Pitch Bend / Poly Pressure (2 data bytes)
                ptr += 2;
            }
        }
        // Advance this track to its next delta time, or mark complete
        if (ptr >= end) {
            trackTicks[trackIndex] = Infinity;
            activeTracks--;
        }
        else {
            let delta = 0;
            let b = 0;
            do {
                b = data[ptr++];
                delta = (delta << 7) | (b & 0x7F);
            } while ((b & 0x80) !== 0);
            trackOffsets[trackIndex] = ptr;
            trackTicks[trackIndex] += delta;
        }
    }
    // Trim pre-allocated array without reallocating
    events.length = eventCount;
    return events;
}
