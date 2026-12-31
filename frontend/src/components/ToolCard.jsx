import { useId, useMemo, useState } from 'react';
import { AnimatePresence, motion as Motion } from 'motion/react';
import {
  Binary,
  Check,
  ChevronDown,
  Copy,
  Download,
  Layers,
} from 'lucide-react';
import StampBadge from './StampBadge';
import {
  formatDuration,
  tokenizeLineWithFlags,
} from './resultHelpers';

const INITIAL_VISIBLE_LINES = 120;
const EASE_OUT = [0.16, 1, 0.3, 1];

/**
 * Single analyzer result card with ink-stamp status badge, inline flag highlight,
 * expandable monospace output (line numbers + copy), and contextual viewer links.
 */
export default function ToolCard({
  entry,
  onCopy,
  onJumpToTab,
  defaultExpanded = false,
}) {
  const { result, state, label, sublabel, outputText, flags } = entry;
  const outputId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showAllLines, setShowAllLines] = useState(false);
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [copiedFlag, setCopiedFlag] = useState(false);

  const lines = useMemo(() => {
    if (!outputText) return [];
    const normalized = outputText.endsWith('\n') ? outputText.slice(0, -1) : outputText;
    return normalized.split(/\r?\n/);
  }, [outputText]);

  const flagValues = useMemo(() => flags.map((f) => f.value), [flags]);
  const primaryFlag = flags[0] || null;
  const hasOutput = lines.length > 0;
  const isTruncated = !showAllLines && lines.length > INITIAL_VISIBLE_LINES;
  const visibleLines = isTruncated ? lines.slice(0, INITIAL_VISIBLE_LINES) : lines;
  const lineNumberWidth = `${Math.max(2, String(lines.length).length)}ch`;
  const durationLabel = formatDuration(result.duration_ms);
  const fileCount = Array.isArray(result.files) ? result.files.length : 0;

  const isBitPlanes = result.tool === 'bitplanes' && result.status === 'ok';
  const hasHexJump = result.tool === 'binwalk' || result.tool === 'png_chunks';

  const cardToneClass =
    state === 'found'
      ? 'result-tool-card--found'
      : state === 'timeout'
        ? 'result-tool-card--timeout'
        : '';

  const handleCopyOutput = async () => {
    const ok = await onCopy?.(outputText, `${label} output copied`);
    if (ok) {
      setCopiedOutput(true);
      window.setTimeout(() => setCopiedOutput(false), 1800);
    }
  };

  const handleCopyFlag = async () => {
    if (!primaryFlag) return;
    const ok = await onCopy?.(primaryFlag.value, 'Flag copied to clipboard');
    if (ok) {
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 1800);
    }
  };

  return (
    <article
      className={`result-tool-card ${cardToneClass} flex min-w-0 flex-col gap-3 rounded-[10px] p-4 sm:px-5 sm:py-[18px]`}
    >
      {/* Header: tool label + mono tool id + ink-stamp verdict badge */}
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="truncate font-sans text-base font-[620] leading-snug tracking-[-0.01em] text-ink">
            {label}
          </h3>
          <code className="result-mono-data block truncate text-[12.5px] text-ink-muted">
            {sublabel}
          </code>
        </div>
        <StampBadge status={state} />
      </div>

      {/* Summary */}
      <p className="break-words text-[14.5px] leading-relaxed text-ink-muted">
        {result.summary}
      </p>

      {/* Inline detected flag highlight preview */}
      {primaryFlag && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-[6px] bg-paper-high px-3 py-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
            {primaryFlag.confidence === 'high' ? 'Flag' : 'Match'}
          </span>
          <code className="result-mono-data min-w-0 flex-1 break-all text-[12.5px]">
            <mark className="result-flag-mark">{primaryFlag.value}</mark>
          </code>
          {flags.length > 1 && (
            <span className="rounded-full bg-paper-raised px-2 py-0.5 text-[11px] font-semibold text-ink-muted result-tabular">
              +{flags.length - 1}
            </span>
          )}
        </div>
      )}

      {/* Expandable monospace output */}
      {hasOutput && (
        <div className="min-w-0">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={outputId}
            onClick={() => setExpanded((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] bg-paper-high px-3 py-2 text-left text-xs font-semibold text-ink transition-colors hover:bg-line/40 focus-visible:outline-2 focus-visible:outline-crimson"
          >
            <span className="flex items-center gap-2">
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ${
                  expanded ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
              <span>{expanded ? 'Hide output' : 'View output'}</span>
            </span>
            <span className="result-mono-data text-[11.5px] font-medium text-ink-muted">
              {lines.length} {lines.length === 1 ? 'line' : 'lines'}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {expanded && (
              <Motion.div
                id={outputId}
                key="output"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                className="overflow-hidden"
              >
                <div className="mt-2 min-w-0 overflow-hidden rounded-[6px] border border-line bg-paper-high">
                  <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[11.5px] text-ink-muted">
                    <span className="result-mono-data truncate">
                      {result.tool} stdout
                      {flags.length > 0
                        ? ` · ${flags.length} flag ${flags.length === 1 ? 'match' : 'matches'}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyOutput}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-sans text-xs font-semibold text-ink transition-colors hover:bg-paper-raised focus-visible:outline-2 focus-visible:outline-crimson"
                    >
                      {copiedOutput ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-green" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="max-h-80 overflow-auto py-2">
                    <pre className="result-mono-data m-0 min-w-max px-3 text-[12.5px] leading-[1.65] text-ink">
                      {visibleLines.map((line, idx) => {
                        const tokens = tokenizeLineWithFlags(line, flagValues);
                        const lineHasFlag = tokens.some((t) => t.isFlag);
                        return (
                          <div
                            key={idx}
                            className={`flex gap-3 rounded-[3px] px-1 ${
                              lineHasFlag ? 'bg-blossom/30' : 'hover:bg-paper-raised/60'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="shrink-0 select-none text-right text-ink-muted"
                              style={{ width: lineNumberWidth }}
                            >
                              {idx + 1}
                            </span>
                            <span className="whitespace-pre">
                              {tokens.map((tok, tokIdx) =>
                                tok.isFlag ? (
                                  <mark key={tokIdx} className="result-flag-mark">
                                    {tok.text}
                                  </mark>
                                ) : (
                                  tok.text
                                ),
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </pre>
                  </div>

                  {lines.length > INITIAL_VISIBLE_LINES && (
                    <div className="border-t border-line px-3 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllLines((prev) => !prev)}
                        className="cursor-pointer text-xs font-semibold text-crimson hover:text-maroon focus-visible:outline-2 focus-visible:outline-crimson"
                      >
                        {showAllLines
                          ? `Collapse to first ${INITIAL_VISIBLE_LINES} lines`
                          : `Show all ${lines.length} lines (${lines.length - INITIAL_VISIBLE_LINES} hidden)`}
                      </button>
                    </div>
                  )}
                </div>
              </Motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Footer quick actions + runtime */}
      {(primaryFlag || isBitPlanes || hasHexJump || fileCount > 0 || durationLabel) && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          {primaryFlag && (
            <button
              type="button"
              onClick={handleCopyFlag}
              className="btn btn-ghost btn-sm h-[30px] px-2.5 text-xs"
            >
              {copiedFlag ? (
                <Check className="h-3.5 w-3.5 text-green" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedFlag ? 'Copied' : 'Copy flag'}</span>
            </button>
          )}
          {isBitPlanes && (
            <button
              type="button"
              onClick={() => onJumpToTab?.('bit-planes')}
              className="btn btn-ghost btn-sm h-[30px] px-2.5 text-xs"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open all planes</span>
            </button>
          )}
          {hasHexJump && (
            <button
              type="button"
              onClick={() => onJumpToTab?.('hex')}
              className="btn btn-ghost btn-sm h-[30px] px-2.5 text-xs"
            >
              <Binary className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Show in hex</span>
            </button>
          )}
          {fileCount > 0 && !isBitPlanes && (
            <button
              type="button"
              onClick={() => onJumpToTab?.('files')}
              className="btn btn-ghost btn-sm h-[30px] px-2.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {fileCount === 1 ? '1 file' : `${fileCount} files`}
              </span>
            </button>
          )}
          {durationLabel && (
            <span className="result-mono-data ml-auto text-[12.5px] text-ink-muted">
              {durationLabel}
            </span>
          )}
        </div>
      )}
    </article>
  );
}
