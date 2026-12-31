import { describe, expect, it } from 'vitest';
import { extractAvcCodecString, findAnnexBNalUnits } from './annexB';

describe('Annex-B H.264 parser', () => {
  it('parses 4-byte and 3-byte start codes and extracts RFC 6381 codec string from SPS', () => {
    // 4-byte start code + SPS (nalType 7: profile 0x64 High, constraint 0x00, level 0x2a = 4.2)
    // + 3-byte start code + PPS (nalType 8)
    const config = new Uint8Array([
      0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x2a, 0xac,
      0x00, 0x00, 0x01, 0x68, 0xee, 0x3c, 0x80,
    ]);

    const units = findAnnexBNalUnits(config);
    expect(units).toHaveLength(2);
    expect(units[0].nalType).toBe(7);
    expect(units[1].nalType).toBe(8);
    expect(extractAvcCodecString(config)).toBe('avc1.64002a');
  });
});
