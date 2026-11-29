import { ScoreData } from '../types/music';

export interface CatalogEntry {
  id: string;
  titleZh: string;
  titleEn: string;
  composerZh: string;
  composerEn: string;
  levelHint: string;
  keywords: string;
  format: 'krn' | 'ly' | 'xml' | 'mid';
  repo: string;
  branch: string;
  path: string;
}

const CACHE_PREFIX = 'lumina-score-cache-v1:';

/**
 * All format parsers (MusicXML/JSZip, Humdrum, MIDI, LilyPond) are dynamically
 * code-split and loaded only on demand, keeping initial page load ultra-fast.
 */
export async function importLocalScoreFile(file: File): Promise<ScoreData> {
  const name = file.name.toLowerCase();
  const baseTitle = file.name.replace(/\.(musicxml|xml|mxl|krn|mid|midi|ly)$/i, '');

  if (name.endsWith('.musicxml') || name.endsWith('.xml') || name.endsWith('.mxl')) {
    const { parseMusicXmlFile } = await import('./musicXmlParser');
    return parseMusicXmlFile(file);
  }
  if (name.endsWith('.krn')) {
    const [{ parseHumdrumString }, text] = await Promise.all([
      import('./humdrumParser'),
      file.text(),
    ]);
    return parseHumdrumString(text, { title: baseTitle });
  }
  if (name.endsWith('.mid') || name.endsWith('.midi')) {
    const [{ parseMidiBuffer }, buf] = await Promise.all([
      import('./midiParser'),
      file.arrayBuffer(),
    ]);
    return parseMidiBuffer(buf, { title: baseTitle });
  }
  if (name.endsWith('.ly')) {
    const [{ parseLilyPondString }, text] = await Promise.all([
      import('./lilypondParser'),
      file.text(),
    ]);
    return parseLilyPondString(text, { title: baseTitle });
  }

  throw new Error('暂不支持该文件格式，请导入 .musicxml / .mxl / .krn / .mid / .ly 文件。');
}

async function fetchWithFallback(entry: CatalogEntry & { directUrl?: string }): Promise<Response> {
  const urls = entry.directUrl
    ? [entry.directUrl]
    : [
        `https://cdn.jsdelivr.net/gh/${entry.repo}@${entry.branch}/${entry.path}`,
        `https://raw.githubusercontent.com/${entry.repo}/${entry.branch}/${entry.path}`,
      ];

  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`无法拉取曲谱文件（请检查网络连接）：${lastErr instanceof Error ? lastErr.message : '网络错误'}`);
}

export async function fetchAndImportCatalogEntry(
  entry: CatalogEntry & { directUrl?: string }
): Promise<ScoreData> {
  try {
    const cached = localStorage.getItem(CACHE_PREFIX + entry.id);
    if (cached) {
      return JSON.parse(cached) as ScoreData;
    }
  } catch {
    // ignore storage errors
  }

  const res = await fetchWithFallback(entry);
  const meta = {
    title: entry.titleZh,
    composer: `${entry.composerZh} (${entry.composerEn})`,
    subtitle: `${entry.titleEn} · ${entry.levelHint}`,
    levelTag: entry.levelHint,
  };

  let parsed: ScoreData;
  if (entry.format === 'krn') {
    const [{ parseHumdrumString }, text] = await Promise.all([
      import('./humdrumParser'),
      res.text(),
    ]);
    parsed = parseHumdrumString(text, meta);
  } else if (entry.format === 'ly') {
    const [{ parseLilyPondString }, text] = await Promise.all([
      import('./lilypondParser'),
      res.text(),
    ]);
    parsed = parseLilyPondString(text, meta);
  } else if (entry.format === 'mid') {
    const [{ parseMidiBuffer }, buf] = await Promise.all([
      import('./midiParser'),
      res.arrayBuffer(),
    ]);
    parsed = parseMidiBuffer(buf, meta);
  } else {
    const lowerPath = (entry.directUrl || entry.path).toLowerCase();
    if (lowerPath.endsWith('.mxl')) {
      const [{ parseMusicXmlFile }, blob] = await Promise.all([
        import('./musicXmlParser'),
        res.blob(),
      ]);
      parsed = await parseMusicXmlFile(new File([blob], `${entry.titleZh}.mxl`));
    } else {
      const [{ parseMusicXmlString }, text] = await Promise.all([
        import('./musicXmlParser'),
        res.text(),
      ]);
      parsed = parseMusicXmlString(text, entry.titleZh);
    }
  }

  parsed.id = `catalog-${entry.id}`;

  try {
    localStorage.setItem(CACHE_PREFIX + entry.id, JSON.stringify(parsed));
  } catch {
    // ignore quota errors
  }

  return parsed;
}
