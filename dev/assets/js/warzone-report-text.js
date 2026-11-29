// Remove orphaned presentation attributes while retaining the report/caption text.
export function cleanReportMarkupFragments(value = '') {
    return String(value)
        .replace(/\b(?:style|class|srcset|sizes|loading|decoding)\s*=?\s*["'][^"']*["']/gi,' ')
        .replace(/(?:\b\d+\s*)?["']\s*(?:float|margin(?:-[a-z]+)?|padding(?:-[a-z]+)?|width|height)\s*:[^"']*["']/gi,' ')
        .replace(/\bsrc\s*=?\s*["'](?=\s*(?:view|photo|image|picture)\b)/gi,' ')
        .replace(/\s+/g,' ').trim();
}
