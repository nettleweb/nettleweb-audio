export default function events2midi(events) {
    const eventCount = events.length;
    const ticksPerQuarter = 960; // fixed now for simplicity
    // Standard 120 BPM: 500,000 µs / beat = 0.5 s / beat
    // ticksPerSecond = ticksPerQuarter / 0.5
    const ticksPerSecond = ticksPerQuarter * 2;
    // Upper bound size estimation:
    // Header chunk (14) + Track chunk header (8) + Set Tempo meta event (7)
    // + Per event: Max VLQ delta (4) + status (1) + pitch (1) + vel (1) = 7 bytes
    // + End of track meta event (4)
    const maxBytes = 33 + eventCount * 7;
    const buffer = new Uint8Array(maxBytes);
    let ptr = 0;
    // 1. "MThd" Header Chunk
    buffer[ptr++] = 0x4D; // 'M'
    buffer[ptr++] = 0x54; // 'T'
    buffer[ptr++] = 0x68; // 'h'
    buffer[ptr++] = 0x64; // 'd'
    buffer[ptr++] = 0x00; // Header length = 6 (32-bit big-endian)
    buffer[ptr++] = 0x00;
    buffer[ptr++] = 0x00;
    buffer[ptr++] = 0x06;
    buffer[ptr++] = 0x00; // Format 0 (Single Track)
    buffer[ptr++] = 0x00;
    buffer[ptr++] = 0x00; // Number of tracks = 1
    buffer[ptr++] = 0x01;
    buffer[ptr++] = (ticksPerQuarter >>> 8) & 0xFF; // Division (PPQ)
    buffer[ptr++] = ticksPerQuarter & 0xFF;
    // 2. "MTrk" Track Chunk Header
    buffer[ptr++] = 0x4D; // 'M'
    buffer[ptr++] = 0x54; // 'T'
    buffer[ptr++] = 0x72; // 'r'
    buffer[ptr++] = 0x6B; // 'k'
    // Reserve 4 bytes for track length (filled after encoding)
    const trackLengthOffset = ptr;
    ptr += 4;
    const trackDataStart = ptr;
    // 3. Initial Set Tempo Meta Event (Delta 0, 120 BPM = 500,000 microseconds)
    buffer[ptr++] = 0x00; // Delta-time: 0
    buffer[ptr++] = 0xFF; // Meta event prefix
    buffer[ptr++] = 0x51; // Set Tempo type
    buffer[ptr++] = 0x03; // Data length: 3 bytes
    buffer[ptr++] = 0x07; // 500,000 µs (0x07A120) -> 120 BPM
    buffer[ptr++] = 0xA1;
    buffer[ptr++] = 0x20;
    let runningStatus = 0;
    let tickError = 0.0; // Bresenham accumulator to eliminate timing drift
    // 4. Encode Note Events
    for (let i = 0; i < eventCount; i++) {
        const ev = events[i];
        // Convert seconds to ticks with continuous fractional error correction
        const rawTicks = ev.deltaTime * ticksPerSecond + tickError;
        let ticks = Math.round(rawTicks);
        tickError = rawTicks - ticks;
        // Clamp ticks to MIDI 28-bit VLQ limit
        if (ticks > 0x0FFFFFFF)
            ticks = 0x0FFFFFFF;
        else if (ticks < 0)
            ticks = 0;
        // Unrolled fast VLQ serialization (Big-Endian, bit 7 continuation)
        if (ticks >= 0x200000) {
            buffer[ptr++] = ((ticks >>> 21) & 0x7F) | 0x80;
        }
        if (ticks >= 0x4000) {
            buffer[ptr++] = ((ticks >>> 14) & 0x7F) | 0x80;
        }
        if (ticks >= 0x80) {
            buffer[ptr++] = ((ticks >>> 7) & 0x7F) | 0x80;
        }
        buffer[ptr++] = ticks & 0x7F;
        // Running status optimization (0x90: Note On, 0x80: Note Off)
        const status = ev.noteOn ? 0x90 : 0x80;
        if (status !== runningStatus) {
            buffer[ptr++] = status;
            runningStatus = status;
        }
        buffer[ptr++] = ev.pitch & 0x7F;
        buffer[ptr++] = ev.velocity & 0x7F;
    }
    // 5. "End of Track" Meta Event (Delta 0)
    buffer[ptr++] = 0x00; // Delta-time: 0
    buffer[ptr++] = 0xFF; // Meta prefix
    buffer[ptr++] = 0x2F; // End of Track type
    buffer[ptr++] = 0x00; // Length: 0
    // 6. Write Track Chunk Length
    const trackLength = ptr - trackDataStart;
    buffer[trackLengthOffset] = (trackLength >>> 24) & 0xFF;
    buffer[trackLengthOffset + 1] = (trackLength >>> 16) & 0xFF;
    buffer[trackLengthOffset + 2] = (trackLength >>> 8) & 0xFF;
    buffer[trackLengthOffset + 3] = trackLength & 0xFF;
    // Zero-copy view of the exact written bytes
    return buffer.subarray(0, ptr);
}
