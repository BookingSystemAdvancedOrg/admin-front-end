/**
 * Mejlet i en förhandsvisning (iframe med srcDoc). En iframe är ett eget
 * dokument, så appens pekarregel når inte in: utan den här raden blir pekaren
 * en hand över länkarna och en textmarkör över texten (ägaren 2026-11-29:
 * pekaren byter aldrig utseende).
 */
export const PREVIEW_POINTER_STYLE = '<style>*,*::before,*::after{cursor:default!important}</style>'

export function emailPreviewDoc(html: string): string {
  return PREVIEW_POINTER_STYLE + html
}
