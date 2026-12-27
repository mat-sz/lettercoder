// Default-ignorable code points render as nothing, which lets a header hide
// text between visible letters ("pay\u200Bpal"). Bidi controls have their
// own policy and are excluded here.
const IGNORABLE = /(?!\p{Bidi_Control})\p{Default_Ignorable_Code_Point}/gu;

const EMOJI = /\p{Extended_Pictographic}/u;
const EMOJI_MODIFIER = /\p{Emoji_Modifier}/u;
const MONGOLIAN_LETTER = /^(?=\p{Script=Mongolian})\p{L}$/u;
const HAN = /\p{Script=Han}/u;

// Scripts that legitimately use ZWNJ/ZWJ for contextual shaping or conjuncts
// (cursive joining and Indic/Brahmic virama scripts). Excludes Latin,
// Cyrillic, Greek and other scripts where joiners can hide text in homoglyphs.
const JOINER_BASE =
  /^(?!\p{Default_Ignorable_Code_Point})(?=[\p{L}\p{M}])[\p{scx=Arabic}\p{scx=Syriac}\p{scx=Nko}\p{scx=Mandaic}\p{scx=Mongolian}\p{scx=Manichaean}\p{scx=Adlam}\p{scx=Devanagari}\p{scx=Bengali}\p{scx=Gurmukhi}\p{scx=Gujarati}\p{scx=Oriya}\p{scx=Tamil}\p{scx=Telugu}\p{scx=Kannada}\p{scx=Malayalam}\p{scx=Sinhala}\p{scx=Myanmar}\p{scx=Khmer}\p{scx=Balinese}\p{scx=Javanese}\p{scx=Sundanese}\p{scx=Tibetan}\p{scx=Lepcha}\p{scx=Limbu}\p{scx=Meetei_Mayek}\p{scx=Newa}\p{scx=Saurashtra}\p{scx=Sharada}\p{scx=Siddham}\p{scx=Syloti_Nagri}\p{scx=Tai_Tham}\p{scx=Chakma}\p{scx=Grantha}\p{scx=Kaithi}\p{scx=Modi}\p{scx=Takri}\p{scx=Tirhuta}\p{scx=Cham}\p{scx=Buginese}\p{scx=Phags_Pa}\p{scx=Batak}\p{scx=Rejang}\p{scx=Brahmi}\p{scx=Kharoshthi}\p{scx=Khojki}]$/u;

// Scripts with Standardized Variation Sequences (VS1–VS14, U+FE00–U+FE0D).
const SVS_BASE =
  /^(?!\p{Default_Ignorable_Code_Point})(?=[\p{L}\p{M}])[\p{Script=Han}\p{Script=Mongolian}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Phags_Pa}\p{Script=Manichaean}]$/u;

// A subdivision flag (UTS #51): black flag, 2-letter region + 1–4 char
// subdivision tag in lowercase ASCII, then cancel tag.
const TAG_FLAG =
  /\u{1F3F4}[\u{E0061}-\u{E007A}]{2}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,4}\u{E007F}/uy;

function previousCodePoint(text: string, index: number): string {
  if (index === 0) return '';
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
  }
  return text[index - 1];
}

function nextCodePoint(text: string, index: number): string {
  if (index >= text.length) return '';
  const high = text.charCodeAt(index);
  if (high >= 0xd800 && high <= 0xdbff && index + 1 < text.length) {
    const low = text.charCodeAt(index + 1);
    if (low >= 0xdc00 && low <= 0xdfff) return text.slice(index, index + 2);
  }
  return text[index];
}

function allowedContextual(
  point: number,
  text: string,
  index: number
): boolean {
  const base = previousCodePoint(text, index);
  if (point >= 0x180b && point <= 0x180f) return MONGOLIAN_LETTER.test(base);
  if (point >= 0xe0100 && point <= 0xe01ef) return HAN.test(base);
  if (point >= 0xfe00 && point <= 0xfe0d) return SVS_BASE.test(base);
  if (point === 0xfe0e || point === 0xfe0f) {
    if (EMOJI.test(base)) return true;
    // A keycap: digit, # or *, then VS15 or VS16, then U+20E3.
    return /^[#*0-9]$/.test(base) && text[index + 1] === '\u20E3';
  }
  if (point === 0x200c) return JOINER_BASE.test(base);
  if (point === 0x200d) {
    if (JOINER_BASE.test(base)) return true;
    // An emoji ZWJ sequence joins two emoji components.
    if (!EMOJI.test(nextCodePoint(text, index + 1))) return false;
    return (
      EMOJI.test(base) ||
      EMOJI_MODIFIER.test(base) ||
      (base === '\uFE0F' && EMOJI.test(previousCodePoint(text, index - 1)))
    );
  }
  return false;
}

/** Index of the first invisible character that is not part of real text. */
export function invisibleIndex(text: string): number {
  IGNORABLE.lastIndex = 0;
  for (let match; (match = IGNORABLE.exec(text));) {
    const index = match.index;
    const point = match[0].codePointAt(0)!;
    if (allowedContextual(point, text, index)) continue;
    if (point >= 0xe0061 && point <= 0xe007a && index >= 2) {
      // The first tag of a subdivision flag must follow the black flag.
      TAG_FLAG.lastIndex = index - 2;
      if (TAG_FLAG.test(text)) {
        IGNORABLE.lastIndex = TAG_FLAG.lastIndex;
        continue;
      }
    }
    return index;
  }
  return -1;
}
