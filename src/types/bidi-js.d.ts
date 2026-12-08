declare module 'bidi-js' {
  type Levels = { levels: Uint8Array; paragraphs: Array<{ start: number; end: number; level: number }> };
  type Bidi = { getEmbeddingLevels(text: string, baseDirection?: 'ltr' | 'rtl'): Levels; getMirroredCharacter(char: string): string | null };
  export default function bidiFactory(): Bidi;
}
