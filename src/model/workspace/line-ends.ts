/**
 * A text with the line ends that Atelier saves. Git can give files the ones of Windows, and so can
 * a program there. Without this, the same text would count as another one.
 */
export const withUnixLineEnds = (text: string): string =>
  text.replaceAll("\r\n", "\n");
