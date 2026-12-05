declare module 'opentype.js' {
  export interface FontNames {
    fullName?: Record<string, string>;
    fontFamily?: Record<string, string>;
    familyName?: Record<string, string>;
  }
  export interface FontPathCommand {
    type: string;
    x?: number;
    y?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
  }
  export interface FontPath {
    commands: FontPathCommand[];
  }
  export interface Font {
    names?: FontNames;
    charToGlyph(character: string): { index: number };
    getPath(
      text: string,
      x: number,
      y: number,
      fontSize: number,
      options?: { kerning?: boolean; features?: Record<string, boolean> }
    ): FontPath;
  }
  const opentype: {
    parse(buffer: ArrayBuffer): Font;
  };
  export default opentype;
}
