function encodeVLQ(value) {
    let current = value & 0x7F;
    let bytes = [current];
    while ((value >>>= 7) > 0) {
        current = (value & 0x7F) | 0x80;
        bytes.unshift(current);
    }
    return bytes;
}
function secondsToTicks(seconds, ppqn, tempo) {
    return Math.round(seconds * (ppqn * 1000000) / tempo);
}
export default function seq2midi(notes) {
    const PPQ = 480; // Pulses per quarter note
    const DEFAULT_TEMPO = 500000; // 120 BPM (microseconds per beat)
    // Create track events list
    const events = [];
    // Add tempo meta event (first event at 0 ticks)
    events.push({
        ticks: 0,
        data: [
            0xFF, 0x51, 0x03, // Tempo meta event
            (DEFAULT_TEMPO >>> 16) & 0xFF,
            (DEFAULT_TEMPO >>> 8) & 0xFF,
            DEFAULT_TEMPO & 0xFF
        ]
    });
    // Convert notes to MIDI events
    for (const { pitch, velocity, duration, startTime } of notes) {
        const startTicks = secondsToTicks(startTime, PPQ, DEFAULT_TEMPO);
        const endTicks = secondsToTicks(startTime + duration, PPQ, DEFAULT_TEMPO);
        // Note On event
        events.push({
            ticks: startTicks,
            data: [
                0x90, // Note On (channel 0)
                pitch,
                Math.min(127, velocity)
            ]
        });
        // Note Off event
        events.push({
            ticks: endTicks,
            data: [
                0x80, // Note Off (channel 0)
                pitch,
                0x00 // Velocity
            ]
        });
    }
    // Add end of track meta event
    events.push({
        ticks: events.length > 1 ? events[events.length - 1].ticks : 0,
        data: [
            0xFF, 0x2F, 0x00 // End of track
        ]
    });
    // Calculate proper delta times
    const trackData = [];
    let lastTicks = 0;
    for (const { ticks, data } of events.sort((a, b) => a.ticks - b.ticks)) {
        const delta = ticks - lastTicks;
        trackData.push(...encodeVLQ(delta), ...data);
        lastTicks = ticks;
    }
    const trackLen = trackData.length;
    const buffer = new Uint8Array(trackLen + 22);
    buffer.set([
        // Header chunk
        0x4D, 0x54, 0x68, 0x64, // "MThd"
        0x00, 0x00, 0x00, 0x06, // Chunk length (6 bytes)
        0x00, 0x00, // Format (0)
        0x00, 0x01, // Number of tracks (1)
        (PPQ >> 8) & 0xFF, PPQ & 0xFF, // Time division
        // Track chunk
        0x4D, 0x54, 0x72, 0x6B, // "MTrk"
        (trackLen >> 24) & 0xFF,
        (trackLen >> 16) & 0xFF,
        (trackLen >> 8) & 0xFF,
        trackLen & 0xFF, // Chunk length
    ], 0);
    buffer.set(trackData, 22);
    return buffer;
}
