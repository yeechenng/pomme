import { CatalogEntry } from './scoreImporter';

/**
 * Live online sheet-music search engine (100% browser-side, zero backend, CORS-friendly):
 * 1. Live Mutopia Project online archive (324 composers, 2,100+ scores via GitHub API)
 * 2. Live GitHub open-web repository & file tree search (.musicxml, .mxl, .mid, .krn, .ly)
 * 3. Smart Chinese -> English musical term & composer mapping
 */

export interface OnlineSearchResult extends CatalogEntry {
  sourceLabel: string; // e.g. 'Mutopia' | 'GitHub'
  directUrl?: string;
}

const ZH_TO_EN_MAP: [string, string][] = [
  ['德彪西', 'Debussy'],
  ['月光', 'Clair de Lune Moonlight'],
  ['阿拉伯风格曲', 'Arabesque'],
  ['肖邦', 'Chopin'],
  ['夜曲', 'Nocturne'],
  ['圆舞曲', 'Waltz Valse'],
  ['前奏曲', 'Prelude'],
  ['练习曲', 'Etude'],
  ['叙事曲', 'Ballade'],
  ['波兰舞曲', 'Polonaise'],
  ['玛祖卡', 'Mazurka'],
  ['贝多芬', 'Beethoven'],
  ['致爱丽丝', 'Elise'],
  ['悲怆', 'Pathetique'],
  ['莫扎特', 'Mozart'],
  ['土耳其进行曲', 'Turca'],
  ['巴赫', 'Bach'],
  ['平均律', 'WTC Well Tempered'],
  ['创意曲', 'Invention'],
  ['小步舞曲', 'Minuet'],
  ['斯卡拉蒂', 'Scarlatti'],
  ['舒曼', 'Schumann'],
  ['梦幻曲', 'Traumerei Kinderszenen'],
  ['李斯特', 'Liszt'],
  ['爱之梦', 'Liebestraum'],
  ['钟', 'Campanella'],
  ['舒伯特', 'Schubert'],
  ['即兴曲', 'Impromptu'],
  ['萨蒂', 'Satie'],
  ['裸体歌舞', 'Gymnopedie'],
  ['吉诺佩蒂', 'Gymnopedie'],
  ['门德尔松', 'Mendelssohn'],
  ['无词歌', 'Lieder Songs Without Words'],
  ['勃拉姆斯', 'Brahms'],
  ['柴可夫斯基', 'Tchaikovsky'],
  ['四季', 'Seasons'],
  ['拉赫玛尼诺夫', 'Rachmaninoff Rachmaninov'],
  ['帕赫贝尔', 'Pachelbel'],
  ['卡农', 'Canon'],
  ['车尔尼', 'Czerny'],
  ['布格缪勒', 'Burgmuller'],
  ['海顿', 'Haydn'],
  ['亨德尔', 'Handel'],
  ['乔普林', 'Joplin'],
  ['演艺人', 'Entertainer'],
  ['梦中的婚礼', 'Mariage Amour Clayderman'],
  ['克莱德曼', 'Clayderman'],
  ['久石让', 'Hisaishi'],
  ['天空之城', 'Laputa'],
  ['千与千寻', 'Spirited Away'],
  ['菊次郎', 'Summer Hisaishi'],
  ['卡农', 'Canon'],
  ['周杰伦', 'Jay Chou'],
  ['晴天', 'Qingtian Jay Chou'],
  ['奏鸣曲', 'Sonata'],
  ['小奏鸣曲', 'Sonatina'],
];

const COMPOSER_FOLDER_HINTS: Record<string, string[]> = {
  debussy: ['DebussyC'],
  chopin: ['ChopinFF'],
  beethoven: ['BeethovenLv'],
  mozart: ['MozartWA'],
  bach: ['BachJS'],
  scarlatti: ['ScarlattiD'],
  schumann: ['SchumannR'],
  liszt: ['LisztF'],
  schubert: ['SchubertF'],
  satie: ['SatieE'],
  mendelssohn: ['Mendelssohn-BartholdyF'],
  brahms: ['BrahmsJ'],
  tchaikovsky: ['TchaikovskyPI'],
  rachmaninoff: ['RachmaninoffS'],
  rachmaninov: ['RachmaninoffS'],
  pachelbel: ['PachelbelJ'],
  czerny: ['CzernyC'],
  burgmuller: ['BurgmullerJFF'],
  haydn: ['HaydnFJ'],
  handel: ['HandelGF'],
  joplin: ['JoplinS'],
  elise: ['BeethovenLv'],
  clair: ['DebussyC'],
  arabesque: ['DebussyC'],
  nocturne: ['ChopinFF'],
  waltz: ['ChopinFF'],
  traumerei: ['SchumannR'],
  gymnopedie: ['SatieE'],
  liebestraum: ['LisztF'],
  canon: ['PachelbelJ'],
};

let mutopiaComposersCache: string[] | null = null;

function expandQueryTerms(rawQuery: string): string[] {
  let expanded = rawQuery.trim();
  for (const [zh, en] of ZH_TO_EN_MAP) {
    if (expanded.includes(zh)) {
      expanded += ' ' + en;
    }
  }
  return expanded
    .toLowerCase()
    .split(/[\s,，.。/\\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function detectFormat(path: string, allowGenericXml = false): CatalogEntry['format'] | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.musicxml') || lower.endsWith('.mxl') || (allowGenericXml && lower.endsWith('.xml'))) {
    return 'xml';
  }
  if (lower.endsWith('.krn')) return 'krn';
  if (lower.endsWith('.mid') || lower.endsWith('.midi')) return 'mid';
  if (lower.endsWith('.ly')) return 'ly';
  return null;
}

function prettyFilename(path: string): string {
  const base = path.split('/').pop() || path;
  return base
    .replace(/\.(musicxml|xml|mxl|krn|mid|midi|ly)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

async function getMutopiaComposers(): Promise<string[]> {
  if (mutopiaComposersCache) return mutopiaComposersCache;
  const res = await fetch('https://api.github.com/repos/MutopiaProject/MutopiaProject/contents/ftp');
  if (!res.ok) return [];
  const list = (await res.json()) as { name: string; type: string }[];
  mutopiaComposersCache = list.filter((i) => i.type === 'dir').map((i) => i.name);
  return mutopiaComposersCache;
}

async function searchMutopiaLive(terms: string[]): Promise<OnlineSearchResult[]> {
  const composers = await getMutopiaComposers();
  if (composers.length === 0) return [];

  const matchedFolders = new Set<string>();
  for (const t of terms) {
    const hinted = COMPOSER_FOLDER_HINTS[t];
    if (hinted) {
      hinted.forEach((f) => {
        if (composers.includes(f)) matchedFolders.add(f);
      });
    }
    for (const folder of composers) {
      if (folder.toLowerCase().includes(t) && t.length >= 3) {
        matchedFolders.add(folder);
      }
    }
  }

  const foldersToScan = Array.from(matchedFolders).slice(0, 2);
  if (foldersToScan.length === 0) return [];

  const results: OnlineSearchResult[] = [];
  await Promise.all(
    foldersToScan.map(async (folder) => {
      try {
        const res = await fetch(
          `https://api.github.com/repos/MutopiaProject/MutopiaProject/git/trees/master:ftp/${encodeURIComponent(folder)}?recursive=1`
        );
        if (!res.ok) return;
        const data = (await res.json()) as { tree?: { path: string; type: string }[] };
        const files = (data.tree || []).filter((item) => {
          if (item.type !== 'blob') return false;
          const p = item.path.toLowerCase();
          if (!(p.endsWith('.ly') || p.endsWith('.mid'))) return false;
          // Exclude helper/fragment .ly files
          if (/(defs|header|midi|paper|layout|global|common|include|staff|voice|part|violin|cello|flute|oboe|guitar)\.ly$/i.test(p)) {
            return false;
          }
          return true;
        });

        // Score relevance by how many query terms appear in the full path
        const scored = files
          .map((f) => {
            const hay = `${folder} ${f.path}`.toLowerCase();
            let score = 0;
            for (const t of terms) {
              if (hay.includes(t)) score += 1;
            }
            // Prefer standalone top-level piece files over deeply nested sub-parts
            const depth = f.path.split('/').length;
            if (depth <= 3) score += 0.5;
            if (f.path.toLowerCase().endsWith('.mid')) score += 0.3;
            return { f, score };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, 12);

        for (const { f } of scored) {
          const fmt = detectFormat(f.path);
          if (!fmt) continue;
          const fullPath = `ftp/${folder}/${f.path}`;
          results.push({
            id: `mutopia-${folder}-${f.path}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
            titleZh: prettyFilename(f.path),
            titleEn: f.path.split('/').slice(0, -1).join(' / ') || folder,
            composerZh: folder,
            composerEn: folder,
            levelHint: 'Mutopia 开源原谱',
            keywords: `${folder} ${f.path}`,
            format: fmt,
            repo: 'MutopiaProject/MutopiaProject',
            branch: 'master',
            path: fullPath,
            sourceLabel: 'Mutopia',
          });
        }
      } catch {
        // Ignore single composer fetch errors
      }
    })
  );

  return results;
}

async function searchGitHubReposLive(rawQuery: string, terms: string[]): Promise<OnlineSearchResult[]> {
  const asciiTerms = terms.filter((t) => /^[a-z0-9]+$/i.test(t)).slice(0, 3);
  const queryBase = asciiTerms.length > 0 ? asciiTerms.join(' ') : rawQuery.trim();
  if (!queryBase) return [];

  const q = encodeURIComponent(`${queryBase} (midi OR musicxml OR lilypond OR sheet-music)`);
  const res = await fetch(`https://api.github.com/search/repositories?q=${q}&per_page=6&sort=stars`);
  if (!res.ok) return [];
  const data = (await res.json()) as {
    items?: { full_name: string; default_branch: string; description?: string }[];
  };
  const repos = (data.items || []).slice(0, 4);
  if (repos.length === 0) return [];

  const results: OnlineSearchResult[] = [];
  await Promise.all(
    repos.map(async (repo) => {
      try {
        const treeRes = await fetch(
          `https://api.github.com/repos/${repo.full_name}/git/trees/${repo.default_branch}?recursive=1`
        );
        if (!treeRes.ok) return;
        const treeData = (await treeRes.json()) as { tree?: { path: string; type: string }[] };
        const candidates = (treeData.tree || [])
          .filter((t) => {
            if (t.type !== 'blob') return false;
            // Strictly require true music extensions (reject random software .xml configs!)
            const fmt = detectFormat(t.path, false);
            if (!fmt) return false;
            if (/(defs|global|header|template|test|sample|mcp|config|manifest)/i.test(t.path)) {
              return false;
            }
            // Require the file path itself (or repo name + music folder) to actually match at least one query term
            const lowerPath = t.path.toLowerCase();
            const lowerRepo = repo.full_name.toLowerCase();
            return terms.some((term) => lowerPath.includes(term) || (lowerRepo.includes(term) && /\.(mid|midi|musicxml|mxl|krn)$/i.test(lowerPath)));
          })
          .map((t) => {
            const hay = `${repo.full_name} ${t.path}`.toLowerCase();
            let score = 0;
            for (const term of terms) {
              if (t.path.toLowerCase().includes(term)) score += 3;
              else if (hay.includes(term)) score += 1;
            }
            if (t.path.endsWith('.musicxml') || t.path.endsWith('.mxl') || t.path.endsWith('.krn')) score += 1.5;
            if (t.path.endsWith('.mid') || t.path.endsWith('.midi')) score += 1;
            return { t, score };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, 6);

        for (const { t } of candidates) {
          const fmt = detectFormat(t.path, false);
          if (!fmt) continue;
          results.push({
            id: `gh-${repo.full_name}-${t.path}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
            titleZh: prettyFilename(t.path),
            titleEn: repo.full_name,
            composerZh: repo.full_name.split('/')[0],
            composerEn: repo.full_name,
            levelHint: 'GitHub 开源曲谱',
            keywords: `${repo.full_name} ${t.path}`,
            format: fmt,
            repo: repo.full_name,
            branch: repo.default_branch,
            path: t.path,
            sourceLabel: 'GitHub',
          });
        }
      } catch {
        // Ignore single repo tree error
      }
    })
  );

  return results;
}

/**
 * Parses a pasted direct URL (GitHub blob URL or raw file URL) into an importable entry.
 */
export function parseDirectScoreUrl(input: string): OnlineSearchResult | null {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;

  // Convert GitHub blob URL -> repo/branch/path
  const ghBlob = trimmed.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([^/]+)\/(.+)$/i);
  if (ghBlob) {
    const [, repo, branch, path] = ghBlob;
    const fmt = detectFormat(path, true);
    if (!fmt) return null;
    return {
      id: `url-${repo}-${path}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      titleZh: prettyFilename(path),
      titleEn: repo,
      composerZh: '直链导入',
      composerEn: repo,
      levelHint: 'GitHub 直链',
      keywords: path,
      format: fmt,
      repo,
      branch,
      path,
      sourceLabel: '直链',
    };
  }

  const fmt = detectFormat(trimmed.split('?')[0], true);
  if (!fmt) return null;
  return {
    id: `url-${Date.now()}`,
    titleZh: prettyFilename(trimmed.split('?')[0]),
    titleEn: trimmed,
    composerZh: '直链导入',
    composerEn: 'Direct URL',
    levelHint: '网络直链',
    keywords: trimmed,
    format: fmt,
    repo: '',
    branch: '',
    path: '',
    directUrl: trimmed,
    sourceLabel: '直链',
  };
}

/**
 * Live online search across Mutopia Project + GitHub open-source score repositories.
 */
export async function searchScoresOnline(query: string): Promise<OnlineSearchResult[]> {
  const direct = parseDirectScoreUrl(query);
  if (direct) return [direct];

  const terms = expandQueryTerms(query);
  if (terms.length === 0) return [];

  const [mutopiaRes, ghRes] = await Promise.all([
    searchMutopiaLive(terms).catch(() => []),
    searchGitHubReposLive(query, terms).catch(() => []),
  ]);

  const seen = new Set<string>();
  const merged: OnlineSearchResult[] = [];
  for (const item of [...mutopiaRes, ...ghRes]) {
    const key = `${item.repo}:${item.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged.slice(0, 20);
}
