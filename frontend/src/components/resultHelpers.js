/**
 * Pure normalization, flag-highlighting, sorting, formatting, and clipboard helpers
 * for the Results page and ToolCard component.
 */

export const ANALYZER_STATES = ['found', 'nothing', 'error', 'timeout', 'skipped'];

export const STATUS_PRIORITY = {
  found: 0,
  timeout: 1,
  error: 2,
  nothing: 3,
  skipped: 4,
};

export const STATUS_LABELS = {
  found: 'Found',
  nothing: 'Nothing',
  error: 'Error',
  timeout: 'Timeout',
  skipped: 'Skipped',
};

const TOOL_LABELS = {
  binwalk: 'Embedded files',
  foremost: 'File carving',
  strings: 'Readable text',
  bitplanes: 'Bit planes',
  exiftool: 'Metadata',
  png_chunks: 'Chunks and CRCs',
  zsteg: 'LSB patterns',
  steghide: 'Passphrase extract',
  outguess: 'JPEG extract',
  file: 'File type',
  file_size: 'File size',
  file_info: 'File info',
};

const TOOL_COMMANDS = {
  strings: 'strings -n 6',
  png_chunks: 'pngcheck -v',
};

// Matches backend DEFAULT_FLAG_REGEX in backend/app/analyzers/exif_strings.py
const FALLBACK_FLAG_RE = /[A-Za-z0-9_]{2,10}\{[^}\r\n]{3,100}\}/g;

const STATE_SET = new Set(ANALYZER_STATES);

/**
 * Normalize a tool result into one of the five ink-stamp analyzer states:
 * found | nothing | error | timeout | skipped.
 */
export function getAnalyzerStatus(result) {
  const raw = result?.output?.analyzer_status;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (STATE_SET.has(normalized)) {
      return normalized;
    }
  }

  const summary = typeof result?.summary === 'string' ? result.summary.toLowerCase() : '';
  if (result?.status === 'skipped') return 'skipped';
  if (result?.status === 'error') {
    if (summary.includes('timed out') || summary.includes('timeout')) {
      return 'timeout';
    }
    return 'error';
  }
  if (result?.status === 'ok') {
    const highlights = result?.output?.meta?.highlights;
    if (Array.isArray(highlights) && highlights.some((item) => item?.kind === 'flag')) {
      return 'found';
    }
    return 'nothing';
  }

  return 'nothing';
}

export function getToolLabel(tool) {
  if (!tool || typeof tool !== 'string') return 'Unknown tool';
  const key = tool.trim().toLowerCase();
  if (TOOL_LABELS[key]) return TOOL_LABELS[key];
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getToolSublabel(tool, result) {
  if (tool === 'bitplanes') {
    const count = result?.output?.meta?.plane_count;
    if (Number.isFinite(count) && count > 0) {
      return `${count} planes`;
    }
  }
  return TOOL_COMMANDS[tool] || tool || 'analyzer';
}

/**
 * Extract displayable monospace output text from a backend ToolResult payload.
 */
export function extractOutputText(result) {
  const output = result?.output;
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object') {
    if (typeof output.text === 'string') {
      return output.text;
    }
    if (typeof output.stdout === 'string') {
      return output.stdout;
    }
    const cleaned = { ...output };
    delete cleaned.analyzer_status;
    if (Object.keys(cleaned).length > 0) {
      try {
        return JSON.stringify(cleaned, null, 2);
      } catch {
        return '';
      }
    }
  }
  return '';
}

function isDeliberateFlag(flag) {
  const braceIndex = flag.indexOf('{');
  if (braceIndex === -1) return true;
  const prefix = flag.slice(0, braceIndex);
  const inside = flag.endsWith('}') ? flag.slice(braceIndex + 1, -1) : flag.slice(braceIndex + 1);
  let symbols = 0;
  for (let i = 0; i < inside.length; i += 1) {
    const ch = inside[i];
    if (!/[A-Za-z0-9_\- ]/.test(ch)) symbols += 1;
  }
  return prefix.length >= 3 && symbols * 4 <= inside.length;
}

/**
 * Extract deduplicated flag matches from structured highlights first,
 * falling back to regex scanning of output text and summary.
 */
export function extractFlags(result) {
  const seen = new Map();
  const addFlag = (value, meta = {}) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const existing = seen.get(trimmed);
    const confidence = meta.confidence || (isDeliberateFlag(trimmed) ? 'high' : 'low');
    if (existing) {
      if (existing.confidence !== 'high' && confidence === 'high') {
        existing.confidence = 'high';
      }
      if (existing.line == null && meta.line != null) {
        existing.line = meta.line;
      }
      return;
    }
    seen.set(trimmed, {
      value: trimmed,
      confidence,
      source: meta.source || result?.tool || 'output',
      line: meta.line ?? null,
    });
  };

  const highlights = result?.output?.meta?.highlights;
  if (Array.isArray(highlights)) {
    for (const item of highlights) {
      if (item?.kind === 'flag' && typeof item.value === 'string') {
        addFlag(item.value, {
          confidence: item.confidence === 'high' ? 'high' : 'low',
          source: item.source || result?.tool,
          line: Number.isInteger(item.line) ? item.line : null,
        });
      }
    }
  }

  const text = extractOutputText(result);
  if (text) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      FALLBACK_FLAG_RE.lastIndex = 0;
      let match;
      while ((match = FALLBACK_FLAG_RE.exec(lines[i])) !== null) {
        addFlag(match[0], { source: result?.tool, line: i + 1 });
      }
    }
  }

  if (typeof result?.summary === 'string' && result.summary.includes('{')) {
    FALLBACK_FLAG_RE.lastIndex = 0;
    let match;
    while ((match = FALLBACK_FLAG_RE.exec(result.summary)) !== null) {
      addFlag(match[0], { source: result?.tool, line: null });
    }
  }

  return Array.from(seen.values()).sort((a, b) => {
    if (a.confidence === b.confidence) return 0;
    return a.confidence === 'high' ? -1 : 1;
  });
}

/**
 * Split one line of text into plain and highlighted segments so React renders
 * flag highlights safely without dangerouslySetInnerHTML.
 */
export function tokenizeLineWithFlags(line, flagValues = []) {
  if (!line || typeof line !== 'string') return [{ text: '', isFlag: false }];

  const uniqueNeedles = Array.from(
    new Set(
      flagValues
        .filter((val) => typeof val === 'string' && val.length > 0)
        .sort((a, b) => b.length - a.length),
    ),
  );

  if (uniqueNeedles.length === 0) {
    return [{ text: line, isFlag: false }];
  }

  const ranges = [];
  for (const needle of uniqueNeedles) {
    let from = 0;
    while (from < line.length) {
      const idx = line.indexOf(needle, from);
      if (idx === -1) break;
      const end = idx + needle.length;
      const overlaps = ranges.some((r) => idx < r.end && end > r.start);
      if (!overlaps) {
        ranges.push({ start: idx, end });
      }
      from = idx + needle.length;
    }
  }

  if (ranges.length === 0) {
    return [{ text: line, isFlag: false }];
  }

  ranges.sort((a, b) => a.start - b.start);

  const tokens = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      tokens.push({ text: line.slice(cursor, range.start), isFlag: false });
    }
    tokens.push({ text: line.slice(range.start, range.end), isFlag: true });
    cursor = range.end;
  }
  if (cursor < line.length) {
    tokens.push({ text: line.slice(cursor), isFlag: false });
  }
  return tokens;
}

/**
 * Enrich and deterministically sort tool results: found first, then timeout,
 * error, nothing, and skipped, preserving readable order within each group.
 */
export function prepareToolResults(rawResults) {
  if (!Array.isArray(rawResults)) return [];
  return rawResults
    .filter((item) => item && typeof item === 'object' && typeof item.tool === 'string')
    .map((result, index) => {
      const state = getAnalyzerStatus(result);
      const outputText = extractOutputText(result);
      const flags = extractFlags(result);
      return {
        result,
        index,
        state,
        label: getToolLabel(result.tool),
        sublabel: getToolSublabel(result.tool, result),
        outputText,
        flags,
      };
    })
    .sort((a, b) => {
      const diff = (STATUS_PRIORITY[a.state] ?? 9) - (STATUS_PRIORITY[b.state] ?? 9);
      if (diff !== 0) return diff;
      return a.index - b.index;
    });
}

/**
 * Summarize overall verdict, state counts, primary flag, and bit-plane lead.
 */
export function summarizeVerdict(submission, preparedResults) {
  const counts = {
    found: 0,
    nothing: 0,
    error: 0,
    timeout: 0,
    skipped: 0,
  };

  let primaryFlag = null;
  let primaryFlagTools = [];
  let bitPlaneLead = null;

  for (const entry of preparedResults) {
    counts[entry.state] = (counts[entry.state] ?? 0) + 1;

    if (entry.flags.length > 0) {
      const best = entry.flags[0];
      if (!primaryFlag) {
        primaryFlag = { ...best, tool: entry.result.tool };
        primaryFlagTools = [entry.result.tool];
      } else if (primaryFlag.value === best.value) {
        if (!primaryFlagTools.includes(entry.result.tool)) {
          primaryFlagTools.push(entry.result.tool);
        }
      } else if (primaryFlag.confidence !== 'high' && best.confidence === 'high') {
        primaryFlag = { ...best, tool: entry.result.tool };
        primaryFlagTools = [entry.result.tool];
      }
    }

    if (entry.result.tool === 'bitplanes' && entry.result.status === 'ok') {
      bitPlaneLead = {
        summary: entry.result.summary,
        state: entry.state,
        planeCount: entry.result.output?.meta?.plane_count ?? null,
      };
    }
  }

  const total = preparedResults.length;
  const missingResults = total < (submission?.total_tools ?? 0);
  const canSummarizeAll = total > 0 && !missingResults;
  const hasIncompleteChecks = Boolean(
    counts.error || counts.timeout || counts.skipped || missingResults,
  );
  const status = submission?.status;
  let overallState = 'empty';
  let headline = 'No tool results yet';

  if (status === 'queued') {
    overallState = 'queued';
    headline = 'Queued for analysis';
  } else if (status === 'running') {
    overallState = primaryFlag ? 'captured' : 'running';
    headline = primaryFlag ? 'Flag found (still scanning)' : 'Analysis in progress';
  } else if (status === 'failed') {
    overallState = 'failed';
    headline = 'Analysis failed';
  } else if (canSummarizeAll && counts.skipped === total) {
    overallState = 'skipped';
    headline = 'Analysis skipped';
  } else if (canSummarizeAll && counts.error === total) {
    overallState = 'failed';
    headline = 'Analyzers reported errors';
  } else if (canSummarizeAll && counts.timeout === total) {
    overallState = 'timeout';
    headline = 'Analysis timed out';
  } else if (primaryFlag) {
    overallState = 'captured';
    headline = primaryFlag.confidence === 'high' ? 'Flag found' : 'Possible flag found';
  } else if (counts.found > 0) {
    overallState = 'findings';
    headline = `${counts.found} finding${counts.found === 1 ? '' : 's'} detected`;
  } else if (hasIncompleteChecks) {
    overallState = 'incomplete';
    headline = 'Analysis incomplete';
  } else if (canSummarizeAll && counts.nothing === total) {
    overallState = 'clean';
    headline = 'No flags detected';
  }

  return {
    counts,
    total,
    overallState,
    hasIncompleteChecks,
    headline,
    primaryFlag,
    primaryFlagTools,
    bitPlaneLead,
  };
}

/**
 * Validate and build an API URL for a submission artifact path.
 */
export function buildArtifactUrl(submissionId, rawPath) {
  if (!submissionId || typeof rawPath !== 'string') return null;
  const cleaned = rawPath.trim().replaceAll('\\', '/');
  if (!cleaned || cleaned.startsWith('/') || cleaned.includes('\0')) return null;
  const parts = cleaned.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return null;
  const encodedParts = parts.map((part) => encodeURIComponent(part)).join('/');
  return `/api/submissions/${encodeURIComponent(submissionId)}/files/${encodedParts}`;
}

export function collectDownloadableFiles(submissionId, preparedResults) {
  const seen = new Set();
  const items = [];
  for (const entry of preparedResults) {
    const files = entry.result?.files;
    if (!Array.isArray(files)) continue;
    for (const relPath of files) {
      if (typeof relPath !== 'string') continue;
      const trimmed = relPath.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      const href = buildArtifactUrl(submissionId, trimmed);
      if (!href) continue;
      seen.add(trimmed);
      const name = trimmed.split('/').pop() || trimmed;
      items.push({
        tool: entry.result.tool,
        toolLabel: entry.label,
        path: trimmed,
        name,
        href,
      });
    }
  }
  return items;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return value >= 10 || unitIndex === 0
    ? `${Math.round(value)} ${units[unitIndex]}`
    : `${value.toFixed(1)} ${units[unitIndex]}`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms === 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function truncateHash(hash) {
  if (typeof hash !== 'string') return null;
  const trimmed = hash.trim();
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-6)}`;
}

export function formatRelativeExpiry(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return null;
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return null;
  const diffMin = Math.round((target - nowMs) / 60000);
  if (diffMin <= 0) return 'Expired';
  if (diffMin < 60) return `Deleted in ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours >= 48) {
    const days = Math.floor(hours / 24);
    return `Deleted in ${days} d`;
  }
  return mins > 0 ? `Deleted in ${hours} h ${mins} min` : `Deleted in ${hours} h`;
}

export function getImageDimensions(preparedResults) {
  for (const entry of preparedResults) {
    const meta = entry.result?.output?.meta;
    if (
      meta &&
      Number.isFinite(meta.width) &&
      meta.width > 0 &&
      Number.isFinite(meta.height) &&
      meta.height > 0
    ) {
      return `${meta.width} × ${meta.height}`;
    }
  }
  return null;
}

export function formatMimeBadge(mime) {
  if (typeof mime !== 'string' || !mime.trim()) return null;
  const lower = mime.split(';')[0].trim().toLowerCase();
  if (lower.startsWith('image/')) {
    return lower.slice('image/'.length).toUpperCase();
  }
  return lower.toUpperCase();
}

/**
 * Copy text using the Clipboard API with an execCommand fallback for non-HTTPS
 * or restricted environments.
 */
export async function copyToClipboard(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to temporary textarea fallback.
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}
