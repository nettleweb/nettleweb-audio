/** @inline */
export function clampInt(x: number, min: number, max: number): number {
	return x <= min ? min : x >= max ? max : Math.round(x);
}

/** @inline */
export function clamp16(x: number): number {
	return x <= -0x8000 ? -0x8000 : x >= 0x7fff ? 0x7fff : Math.round(x);
}

/** @inline */
export function clamp24(x: number): number {
	return x <= -0x8000_00 ? -0x8000_00 : x >= 0x7fff_ff ? 0x7fff_ff : Math.round(x);
}

/** @inline */
export function clamp32(x: number): number {
	return x <= -0x8000_0000 ? -0x8000_0000 : x >= 0x7fff_ffff ? 0x7fff_ffff : Math.round(x);
}
