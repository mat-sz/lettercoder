// Default-ignorable code points render as nothing, which lets a header hide
// text between visible letters ("pay\u200Bpal"). Bidi controls have their
// own policy and are excluded here.
const IGNORABLE = /(?!\p{Bidi_Control})\p{Default_Ignorable_Code_Point}/gu;

// Joiners and variation selectors that real text depends on: ZWNJ and ZWJ in
// Persian, Indic and emoji sequences, Mongolian free variation selectors,
// and standardized and ideographic variation selectors.
function contextual(point: number) {
  return (
    (point >= 0x180b && point <= 0x180f) ||
    point === 0x200c ||
    point === 0x200d ||
    (point >= 0xfe00 && point <= 0xfe0f) ||
    (point >= 0xe0100 && point <= 0xe01ef)
  );
}

// They are visible in effect only after emoji or a letter of a script that
// uses them. Latin, Common and Inherited bases are where spoofing happens.
// ASCII digits, # and * are emoji too, but only as keycap bases.
const EMOJI_BASE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u;
const SCRIPT_BASE =
  /(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])[\p{L}\p{M}]/u;

// A subdivision flag: black flag, tag characters, then cancel tag.
const TAG_FLAG = /\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/uy;

function previousCodePoint(text: string, index: number): string {
  if (index === 0) return '';
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
  }
  return text[index - 1];
}

/** Index of the first invisible character that is not part of real text. */
export function invisibleIndex(text: string): number {
  IGNORABLE.lastIndex = 0;
  for (let match; (match = IGNORABLE.exec(text));) {
    const index = match.index;
    const char = match[0];
    const point = char.codePointAt(0)!;
    if (contextual(point)) {
      const base = previousCodePoint(text, index);
      if (EMOJI_BASE.test(base) || SCRIPT_BASE.test(base)) continue;
      // A keycap: digit, # or *, then VS15 or VS16, then U+20E3.
      if (
        /[#*0-9]/.test(base) &&
        (char === '\uFE0E' || char === '\uFE0F') &&
        text[index + 1] === '\u20E3'
      )
        continue;
      return index;
    }
    if (point >= 0xe0020 && point <= 0xe007f && index >= 2) {
      // The first tag of a run must follow the black flag (two code units).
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
