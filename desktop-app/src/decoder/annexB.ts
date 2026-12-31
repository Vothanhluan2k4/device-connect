/**
 * Annex-B NAL unit helpers for Chromium WebCodecs VideoDecoder.
 */

export interface NalUnit {
  nalType: number;
  offset: number;
  length: number;
}

export function findAnnexBNalUnits(data: Uint8Array): NalUnit[] {
  const starts: Array<{ startCodeLen: number; bodyStart: number }> = [];
  let i = 0;
  while (i < data.byteLength - 3) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        starts.push({ startCodeLen: 3, bodyStart: i + 3 });
        i += 3;
        continue;
      }
      if (i + 3 < data.byteLength && data[i + 2] === 0 && data[i + 3] === 1) {
        starts.push({ startCodeLen: 4, bodyStart: i + 4 });
        i += 4;
        continue;
      }
    }
    i++;
  }

  const units: NalUnit[] = [];
  for (let idx = 0; idx < starts.length; idx++) {
    const start = starts[idx];
    const nextRawStart =
      idx + 1 < starts.length
        ? starts[idx + 1].bodyStart - starts[idx + 1].startCodeLen
        : data.byteLength;
    const length = nextRawStart - start.bodyStart;
    if (length > 0) {
      units.push({
        nalType: data[start.bodyStart] & 0x1f,
        offset: start.bodyStart,
        length,
      });
    }
  }
  return units;
}

/**
 * Extracts RFC 6381 `avc1.PPCCLL` codec string from an H.264 Annex-B SPS NAL unit.
 * Falls back to Constrained Baseline 4.1 (`avc1.42e029`) if SPS cannot be parsed.
 */
export function extractAvcCodecString(configAnnexB: Uint8Array): string {
  const units = findAnnexBNalUnits(configAnnexB);
  const sps = units.find((u) => u.nalType === 7 && u.length >= 4);
  if (!sps) {
    return 'avc1.42e029';
  }
  const profile = configAnnexB[sps.offset + 1].toString(16).padStart(2, '0');
  const constraints = configAnnexB[sps.offset + 2].toString(16).padStart(2, '0');
  const level = configAnnexB[sps.offset + 3].toString(16).padStart(2, '0');
  return `avc1.${profile}${constraints}${level}`;
}

export function extractVideoCodecString(
  configAnnexB: Uint8Array,
  isHevc: boolean,
): string {
  if (isHevc) {
    // HEVC Main profile, Tier Main, Level 4.1
    return 'hev1.1.6.L123.B0';
  }
  return extractAvcCodecString(configAnnexB);
}

export function concatBytes(a: Uint8Array | null, b: Uint8Array): Uint8Array {
  if (!a || a.byteLength === 0) return b;
  const merged = new Uint8Array(a.byteLength + b.byteLength);
  merged.set(a, 0);
  merged.set(b, a.byteLength);
  return merged;
}

/**
 * Checks whether an Annex-B frame already starts with SPS/PPS (H.264) or VPS/SPS (H.265)
 * so we do not prepend duplicate parameter sets on encoders that inline them into IDR frames.
 */
export function containsParameterSets(data: Uint8Array, isHevc: boolean): boolean {
  const units = findAnnexBNalUnits(data);
  if (isHevc) {
    return units.some((u) => {
      const hevcType = (data[u.offset] >> 1) & 0x3f;
      return hevcType === 32 || hevcType === 33;
    });
  }
  return units.some((u) => u.nalType === 7);
}
