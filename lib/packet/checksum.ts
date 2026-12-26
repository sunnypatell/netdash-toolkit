// the internet checksum's running sum, folded to 16 bits and not yet inverted (rfc 1071)
export function onesSum(bytes: Uint8Array, start: number, end: number, initial = 0): number {
  let sum = initial
  for (let i = start; i < end; i += 2) {
    sum += (bytes[i] << 8) | (i + 1 < end ? bytes[i + 1] : 0)
  }
  return fold(sum)
}

function fold(sum: number): number {
  let value = sum
  while (value > 0xffff) value = (value & 0xffff) + Math.floor(value / 0x10000)
  return value
}

export function pseudoSum(
  source: Uint8Array,
  destination: Uint8Array,
  protocol: number,
  length: number
): number {
  const words = onesSum(source, 0, source.length) + onesSum(destination, 0, destination.length)
  return fold(words + protocol + (length >>> 16) + (length & 0xffff))
}
