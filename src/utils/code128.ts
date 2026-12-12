/**
 * Pure, zero-dependency Code128B barcode encoder for printable retail/wholesale barcode stickers.
 * Encodes ASCII printable characters (32..126) into standard Code128B bar/space patterns.
 */

const CODE128_PATTERNS: string[] = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112',
];

const START_CODE_B = 104;
const STOP_CODE = 106;

export interface Code128Encoded {
  text: string;
  modules: string; // '1' = black bar, '0' = white space
  totalWidth: number;
}

export function encodeCode128B(rawText: string): Code128Encoded {
  const sanitized = (rawText || '000000')
    .replace(/[^\x20-\x7E]/g, '')
    .slice(0, 32) || '000000';

  const codes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < sanitized.length; i++) {
    const val = sanitized.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  let modules = '';
  for (const code of codes) {
    const pat = CODE128_PATTERNS[code];
    for (let j = 0; j < pat.length; j++) {
      const width = Number(pat[j]);
      const bit = j % 2 === 0 ? '1' : '0';
      modules += bit.repeat(width);
    }
  }

  return {
    text: sanitized,
    modules,
    totalWidth: modules.length,
  };
}

/**
 * Generates an inline SVG string for crisp Code128B printing at any DPI.
 */
export function buildCode128Rects(rawText: string): {
  text: string;
  viewBoxWidth: number;
  rects: Array<{ x: number; width: number }>;
} {
  const encoded = encodeCode128B(rawText);
  const quietZone = 8;
  const rects: Array<{ x: number; width: number }> = [];

  let i = 0;
  while (i < encoded.modules.length) {
    if (encoded.modules[i] === '1') {
      const start = i;
      while (i < encoded.modules.length && encoded.modules[i] === '1') {
        i++;
      }
      rects.push({ x: quietZone + start, width: i - start });
    } else {
      i++;
    }
  }

  return {
    text: encoded.text,
    viewBoxWidth: encoded.totalWidth + quietZone * 2,
    rects,
  };
}
