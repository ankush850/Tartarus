import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion as Motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Download,
  FileImage,
  FlaskConical,
  Layers,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import BitPlaneViewer from '../components/BitPlaneViewer';
import { ResultFilesPanel, ResultHexPanel } from '../components/ResultPanels';
import ResultTabs from '../components/ResultTabs';
import StampBadge from '../components/StampBadge';
import ToolCard from '../components/ToolCard';
import {
  ANALYZER_STATES,
  STATUS_LABELS,
  collectDownloadableFiles,
  copyToClipboard,
  formatBytes,
  formatMimeBadge,
  formatRelativeExpiry,
  getImageDimensions,
  prepareToolResults,
  summarizeVerdict,
  truncateHash,
} from '../components/resultHelpers';
import { usePageTitle } from '../hooks/usePageTitle';
import { ROUTES } from '../lib/routes';
import '../styles/results.css';

const TERMINAL_STATUSES = new Set(['done', 'completed', 'failed', 'expired']);
const TRANSIENT_HTTP_STATUSES = new Set([408, 429]);
const POLL_INTERVAL_MS = 2000;
const MAX_BACKOFF_MS = 16000;
const MAX_TRANSIENT_RETRIES = 5;
const VALID_TAB_IDS = new Set(['tools', 'bit-planes', 'hex', 'files']);
const EASE_OUT = [0.16, 1, 0.3, 1];

function isTransientHttpStatus(status) {
  return status >= 500 || TRANSIENT_HTTP_STATUSES.has(status);
}

function resolveActiveTab(tabParam, demoMode) {
  if (tabParam === 'overview' || tabParam === 'findings') return 'tools';
  if (tabParam && VALID_TAB_IDS.has(tabParam)) return tabParam;
  return demoMode ? 'bit-planes' : 'tools';
}

export default function ResultPage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const demoMode = searchParams.get('demo') === '1';
  const activeTab = resolveActiveTab(searchParams.get('tab'), demoMode);

  const [submission, setSubmission] = useState(null);
  const [fetchState, setFetchState] = useState('loading');
  const [errorDetail, setErrorDetail] = useState('');
  const [transientNotice, setTransientNotice] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all');
  const [copiedKey, setCopiedKey] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const toastTimerRef = useRef(null);
  const copyTimerRef = useRef(null);

  usePageTitle(submission?.filename ? submission.filename : `Result ${id}`);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const announce = useCallback((message) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(''), 2600);
  }, []);

  const handleCopy = useCallback(
    async (text, successMessage = 'Copied to clipboard', key = '') => {
      const ok = await copyToClipboard(text);
      if (ok) {
        if (key) {
          setCopiedKey(key);
          if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
          copyTimerRef.current = window.setTimeout(() => setCopiedKey(''), 1800);
        }
        announce(successMessage);
      } else {
        announce('Could not copy automatically — please copy manually.');
      }
      return ok;
    },
    [announce],
  );

  useEffect(() => {
    if (!id || demoMode) return undefined;

    let cancelled = false;
    let pollTimer = null;
    let activeController = null;
    let transientFailures = 0;

    const schedulePoll = (delayMs = POLL_INTERVAL_MS) => {
      if (cancelled) return;
      pollTimer = window.setTimeout(() => {
        if (!cancelled) {
          fetchSubmission(true);
        }
      }, delayMs);
    };

    const handleTransientFailure = (reason) => {
      transientFailures += 1;
      if (transientFailures <= MAX_TRANSIENT_RETRIES) {
        const backoffMs = Math.min(
          POLL_INTERVAL_MS * 2 ** (transientFailures - 1),
          MAX_BACKOFF_MS,
        );
        const seconds = Math.round(backoffMs / 1000);
        setTransientNotice(
          `${reason} Retrying automatically in ${seconds}s (attempt ${transientFailures}/${MAX_TRANSIENT_RETRIES})…`,
        );
        schedulePoll(backoffMs);
        return;
      }
      setTransientNotice('');
      setErrorDetail(`${reason} Automatic retries exhausted.`);
      setFetchState('error');
    };

    async function fetchSubmission(isPoll = false) {
      if (!isPoll) {
        setFetchState('loading');
        setErrorDetail('');
        setTransientNotice('');
      }

      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      try {
        const res = await fetch(`/api/submissions/${encodeURIComponent(id)}`, {
          signal: controller.signal,
        });
        if (cancelled) return;

        if (!res.ok) {
          let detail = `Server returned HTTP ${res.status}.`;
          try {
            const payload = await res.json();
            if (payload?.detail && typeof payload.detail === 'string') {
              detail = payload.detail;
            }
          } catch {
            // Keep default HTTP error message when response is not JSON.
          }

          if (isTransientHttpStatus(res.status)) {
            handleTransientFailure(detail);
            return;
          }

          setSubmission(null);
          setTransientNotice('');
          setErrorDetail(detail);
          setFetchState(res.status === 404 ? 'not_found' : 'error');
          return;
        }

        const data = await res.json();
        if (cancelled) return;

        transientFailures = 0;
        setSubmission(data);
        setErrorDetail('');
        setTransientNotice('');
        setFetchState('loaded');

        if (!TERMINAL_STATUSES.has(data?.status)) {
          schedulePoll(POLL_INTERVAL_MS);
        }
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        handleTransientFailure(err?.message || 'Temporary network error.');
      }
    }

    fetchSubmission(false);

    return () => {
      cancelled = true;
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
      }
      activeController?.abort();
    };
  }, [id, demoMode, reloadNonce]);

  const preparedResults = useMemo(
    () => (demoMode ? [] : prepareToolResults(submission?.results)),
    [demoMode, submission],
  );

  const verdict = useMemo(
    () => summarizeVerdict(submission, preparedResults),
    [submission, preparedResults],
  );

  const downloadableFiles = useMemo(
    () => (demoMode ? [] : collectDownloadableFiles(id, preparedResults)),
    [demoMode, id, preparedResults],
  );

  const bitPlanesResult = useMemo(() => {
    const results = submission?.results;
    if (!Array.isArray(results)) return null;
    return results.find((r) => r.tool === 'bitplanes') || null;
  }, [submission]);

  const filteredResults = useMemo(() => {
    if (statusFilter === 'all') return preparedResults;
    return preparedResults.filter((entry) => entry.state === statusFilter);
  }, [preparedResults, statusFilter]);

  const imageDimensions = useMemo(() => getImageDimensions(preparedResults), [preparedResults]);
  const mimeLabel = formatMimeBadge(submission?.mime);
  const sizeLabel = formatBytes(submission?.size);
  const shaFull = typeof submission?.sha256 === 'string' ? submission.sha256 : null;
  const shaShort = truncateHash(shaFull);
  const expiryLabel = formatRelativeExpiry(submission?.expires_at);
  const planeCount = bitPlanesResult?.output?.meta?.plane_count ?? (demoMode ? 32 : null);

  const isPending =
    !demoMode &&
    fetchState === 'loaded' &&
    (submission?.status === 'queued' || submission?.status === 'running');

  const handleSelectTab = useCallback(
    (tabId) => {
      const next = new URLSearchParams(searchParams);
      next.set('tab', tabId);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSetDemoMode = useCallback(
    (enabled) => {
      if (enabled) {
        setSubmission(null);
        setErrorDetail('');
        setTransientNotice('');
        setStatusFilter('all');
      }
      const next = new URLSearchParams(searchParams);
      if (enabled) {
        next.set('demo', '1');
        next.set('tab', 'bit-planes');
      } else {
        next.delete('demo');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleRetryFetch = () => {
    setReloadNonce((n) => n + 1);
  };

  const handleCopyShareLink = () => {
    const shareUrl = `${window.location.origin}/result/${encodeURIComponent(id)}`;
    handleCopy(shareUrl, 'Share link copied (expires after 24 hours)', 'share');
  };

  const handleDownloadReport = () => {
    if (!submission) return;
    const blob = new Blob([JSON.stringify(submission, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const baseName = submission.filename
      ? submission.filename.replace(/[^a-zA-Z0-9._-]+/g, '_')
      : id;
    link.download = `${baseName}-report.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    announce('JSON report downloaded');
  };

  const tabs = useMemo(
    () => [
      { id: 'tools', label: 'Tools', count: demoMode ? null : preparedResults.length },
      { id: 'bit-planes', label: 'Bit planes', count: planeCount },
      { id: 'hex', label: 'Hex' },
      { id: 'files', label: 'Files', count: demoMode ? null : downloadableFiles.length },
    ],
    [demoMode, downloadableFiles.length, planeCount, preparedResults.length],
  );

  const renderVerdictBanner = () => {
    if (demoMode || fetchState !== 'loaded' || !submission) return null;

    if (submission.status === 'expired') {
      return (
        <div className="result-surface flex flex-col gap-3 rounded-[16px] bg-paper-raised p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-gold" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-sans text-lg font-[650] text-ink">Submission expired</h2>
              <p className="text-sm text-ink-muted">
                Results and extracted files for <code className="result-mono-data text-ink">{id}</code>{' '}
                were removed after the retention window. Upload the file again to re-run analysis.
              </p>
            </div>
          </div>
          <Link to={ROUTES.UPLOAD} className="btn btn-primary btn-sm shrink-0">
            Upload new image
          </Link>
        </div>
      );
    }

    if (verdict.overallState === 'captured' && verdict.primaryFlag) {
      const foundCount = verdict.counts.found;
      return (
        <div className="result-surface grid grid-cols-1 gap-5 rounded-[16px] bg-paper-raised p-5 md:grid-cols-[auto_minmax(0,1fr)] md:items-center md:gap-6 md:p-6 xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,0.72fr)]">
          {/* Circular Shippori Mincho seal on desktop */}
          <div className="result-seal hidden shrink-0 md:grid" aria-hidden="true">
            <span>
              Captured
              <span className="result-seal-sub">
                {foundCount} of {verdict.total} tools
              </span>
            </span>
          </div>

          <div className="min-w-0 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-sans text-[22px] font-[650] tracking-[-0.02em] text-ink">
                {verdict.headline}
              </h2>
              <StampBadge status="found" label="Captured" className="md:hidden" />
              {verdict.primaryFlag.confidence !== 'high' && (
                <span className="rounded-full bg-paper-high px-2.5 py-0.5 text-xs font-medium text-gold">
                  Low confidence
                </span>
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-2 rounded-[10px] bg-paper-high p-3 sm:flex-row sm:items-center sm:gap-3 sm:pl-4">
              <code className="result-mono-data min-w-0 flex-1 break-all text-[15px] font-semibold text-crimson sm:text-[18px]">
                {verdict.primaryFlag.value}
              </code>
              <button
                type="button"
                onClick={() =>
                  handleCopy(verdict.primaryFlag.value, 'Flag copied to clipboard', 'primary-flag')
                }
                className="btn btn-primary btn-sm shrink-0"
              >
                {copiedKey === 'primary-flag' ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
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

            <p className="text-[13.5px] text-ink-muted">
              Detected by{' '}
              {verdict.primaryFlagTools.map((tool, idx) => (
                <span key={tool}>
                  {idx > 0 && (idx === verdict.primaryFlagTools.length - 1 ? ' and ' : ', ')}
                  <code className="result-mono-data text-ink">{tool}</code>
                </span>
              ))}
              {verdict.primaryFlag.line != null ? ` on line ${verdict.primaryFlag.line}` : ''}.
            </p>
          </div>

          {verdict.bitPlaneLead && (
            <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-[10px] bg-paper-high p-3.5 md:col-span-2 xl:col-span-1">
              <div className="flex items-center gap-2 text-ink">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] bg-blossom text-crimson">
                  <Layers className="h-4 w-4" aria-hidden="true" />
                </span>
                <b className="text-[14.5px] font-semibold">Bit-plane view ready</b>
              </div>
              <p className="text-[13.5px] leading-snug text-ink-muted">
                {verdict.bitPlaneLead.summary}
              </p>
              <button
                type="button"
                onClick={() => handleSelectTab('bit-planes')}
                className="inline-flex w-fit cursor-pointer items-center gap-1 text-[13.5px] font-semibold text-crimson transition-colors hover:text-maroon focus-visible:outline-2 focus-visible:outline-crimson"
              >
                <span>Open bit planes</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      );
    }

    if (verdict.overallState === 'findings') {
      return (
        <div className="result-surface flex flex-col gap-4 rounded-[16px] bg-paper-raised p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex min-w-0 items-start gap-3">
            <StampBadge status="found" label="Findings" className="mt-1" />
            <div className="min-w-0 space-y-1">
              <h2 className="font-sans text-lg font-[650] text-ink">{verdict.headline}</h2>
              <p className="text-sm text-ink-muted">
                No automatic flag string matched yet, but {verdict.counts.found} tool
                {verdict.counts.found === 1 ? '' : 's'} surfaced leads worth inspecting below.
              </p>
            </div>
          </div>
          {verdict.bitPlaneLead && (
            <button
              type="button"
              onClick={() => handleSelectTab('bit-planes')}
              className="btn btn-outline btn-sm shrink-0"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open bit planes</span>
            </button>
          )}
        </div>
      );
    }

    if (verdict.overallState === 'clean') {
      return (
        <div className="result-surface flex flex-col gap-3 rounded-[16px] bg-paper-raised p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-green" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-sans text-lg font-[650] text-ink">No flags detected</h2>
              <p className="text-sm text-ink-muted">
                Completed {verdict.total} analyzer{verdict.total === 1 ? '' : 's'} with no automatic
                flag matches. Check the Bit planes tab or try a passphrase on a new upload.
              </p>
            </div>
          </div>
          <StampBadge status="nothing" />
        </div>
      );
    }

    if (verdict.overallState === 'failed' || verdict.overallState === 'timeout') {
      return (
        <div
          role="alert"
          className="result-surface flex flex-col gap-3 rounded-[16px] bg-paper-raised p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`mt-0.5 h-5 w-5 shrink-0 ${
                verdict.overallState === 'timeout' ? 'text-gold' : 'text-crimson'
              }`}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h2 className="font-sans text-lg font-[650] text-ink">{verdict.headline}</h2>
              <p className="text-sm text-ink-muted">
                Expand individual tool cards below for error details, or upload the image again.
              </p>
            </div>
          </div>
          <StampBadge status={verdict.overallState === 'timeout' ? 'timeout' : 'error'} />
        </div>
      );
    }

    return null;
  };

  const renderToolsPanel = () => {
    if (demoMode) {
      return (
        <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
          <h2 className="font-sans text-lg font-[650] text-ink">Demo mode active</h2>
          <p className="max-w-2xl text-sm text-ink-muted">
            You are viewing generated sample bit-plane data. Real submission tool cards are hidden
            while demo mode is enabled.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleSelectTab('bit-planes')}
              className="btn btn-primary btn-sm"
            >
              Open Bit planes
            </button>
            <button
              type="button"
              onClick={() => handleSetDemoMode(false)}
              className="btn btn-ghost btn-sm"
            >
              Exit Demo mode
            </button>
          </div>
        </div>
      );
    }

    if (fetchState === 'loading') {
      return (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="result-surface space-y-3 rounded-[10px] bg-paper-raised p-5"
            >
              <div className="flex items-center justify-between gap-4">
                <div className="h-4 w-36 animate-pulse rounded bg-paper-high" />
                <div className="h-6 w-20 animate-pulse rounded bg-paper-high" />
              </div>
              <div className="h-3.5 w-full animate-pulse rounded bg-paper-high" />
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-paper-high" />
            </div>
          ))}
        </div>
      );
    }

    if (fetchState === 'not_found' || fetchState === 'error') {
      return (
        <div
          role="alert"
          className="result-surface space-y-4 rounded-[16px] border border-crimson/40 bg-paper-raised p-6"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-crimson" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-sans text-base font-semibold text-ink">
                {fetchState === 'not_found'
                  ? 'Submission not found'
                  : 'Could not load submission results'}
              </h2>
              <p className="text-sm text-ink-muted">
                {errorDetail || 'The backend API could not return results for this submission.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleRetryFetch} className="btn btn-primary btn-sm">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetDemoMode(true)}
              className="btn btn-outline btn-sm"
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Demo mode</span>
            </button>
          </div>
        </div>
      );
    }

    if (submission?.status === 'expired') {
      return (
        <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
          <p className="text-sm text-ink-muted">
            Tool outputs are no longer available because this submission has expired.
          </p>
        </div>
      );
    }

    if (preparedResults.length === 0) {
      return (
        <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
          <div className="flex items-center gap-2 text-ink">
            {isPending ? (
              <Loader2 className="h-5 w-5 animate-spin text-crimson" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-5 w-5 text-ink-muted" aria-hidden="true" />
            )}
            <h2 className="font-sans text-lg font-[650]">
              {isPending ? 'Waiting for first tool result…' : 'No tool results yet'}
            </h2>
          </div>
          <p className="max-w-2xl text-sm text-ink-muted">
            {isPending
              ? `Analysis for ${id} is currently ${submission?.status}. Cards will appear automatically as each analyzer finishes.`
              : `No analyzer outputs were recorded for ${id}.`}
          </p>
        </div>
      );
    }

    const activeStateCounts = ANALYZER_STATES.filter((st) => verdict.counts[st] > 0);

    return (
      <div className="space-y-4">
        {/* Compact state filter bar for scanning 1-20 tools quickly */}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter tools by status">
          <button
            type="button"
            aria-pressed={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-crimson ${
              statusFilter === 'all'
                ? 'bg-ink text-paper'
                : 'bg-paper-raised text-ink-muted hover:bg-paper-high hover:text-ink'
            }`}
          >
            <span>All</span>
            <span className="result-mono-data">{preparedResults.length}</span>
          </button>

          {activeStateCounts.map((st) => (
            <button
              key={st}
              type="button"
              aria-pressed={statusFilter === st}
              onClick={() => setStatusFilter(st)}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-crimson ${
                statusFilter === st
                  ? 'bg-crimson text-paper'
                  : 'bg-paper-raised text-ink-muted hover:bg-paper-high hover:text-ink'
              }`}
            >
              <span>{STATUS_LABELS[st]}</span>
              <span className="result-mono-data">{verdict.counts[st]}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
          {filteredResults.map((entry) => (
            <ToolCard
              key={entry.result.tool}
              entry={entry}
              onCopy={handleCopy}
              onJumpToTab={handleSelectTab}
            />
          ))}
        </div>
      </div>
    );
  };

  const renderBitPlanesContent = () => {
    if (demoMode) {
      return (
        <BitPlaneViewer
          submissionId={id}
          demoMode
          onExitDemo={() => handleSetDemoMode(false)}
        />
      );
    }

    if (fetchState === 'loading') {
      return (
        <div className="result-surface flex flex-col items-center justify-center gap-3 rounded-[16px] bg-paper-raised p-10 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-crimson" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">Loading submission results…</p>
            <p className="text-xs text-ink-muted">
              Fetching bit-plane analyzer outputs for <span className="result-mono-data">{id}</span>.
            </p>
          </div>
        </div>
      );
    }

    if (fetchState === 'not_found' || fetchState === 'error') {
      return (
        <div
          role="alert"
          className="result-surface space-y-4 rounded-[16px] border border-crimson/40 bg-paper-raised p-6"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-crimson" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-sans text-base font-semibold text-ink">
                {fetchState === 'not_found'
                  ? 'Submission not found'
                  : 'Could not load submission results'}
              </h2>
              <p className="text-sm text-ink-muted">
                {errorDetail || 'The backend API could not return results for this submission.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleRetryFetch} className="btn btn-primary btn-sm">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetDemoMode(true)}
              className="btn btn-outline btn-sm"
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Demo mode</span>
            </button>
          </div>
        </div>
      );
    }

    if (submission?.status === 'expired') {
      return (
        <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
          <div className="flex items-center gap-2 text-ink">
            <Clock className="h-5 w-5 text-gold" aria-hidden="true" />
            <h2 className="font-sans text-base font-semibold">Submission expired</h2>
          </div>
          <p className="text-sm text-ink-muted">
            Artifacts for <span className="result-mono-data text-ink">{id}</span> are no longer
            available because this submission has expired. Upload the image again to re-run
            bit-plane decomposition.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link to={ROUTES.UPLOAD} className="btn btn-primary btn-sm">
              Upload new image
            </Link>
            <button
              type="button"
              onClick={() => handleSetDemoMode(true)}
              className="btn btn-outline btn-sm"
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Demo mode</span>
            </button>
          </div>
        </div>
      );
    }

    if (submission?.status === 'failed' && !bitPlanesResult) {
      return (
        <div
          role="alert"
          className="result-surface space-y-3 rounded-[16px] border border-crimson/40 bg-paper-raised p-6"
        >
          <div className="flex items-center gap-2 text-ink">
            <AlertTriangle className="h-5 w-5 text-crimson" aria-hidden="true" />
            <h2 className="font-sans text-base font-semibold">Analysis failed</h2>
          </div>
          <p className="text-sm text-ink-muted">
            This submission failed before bit-plane outputs were generated. Try uploading the file
            again.
          </p>
          <Link to={ROUTES.UPLOAD} className="btn btn-primary btn-sm">
            Upload again
          </Link>
        </div>
      );
    }

    if (isPending && !bitPlanesResult) {
      return (
        <div className="result-surface flex flex-col items-center justify-center gap-3 rounded-[16px] bg-paper-raised p-10 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-crimson" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">
              {submission?.status === 'queued'
                ? 'Submission queued for analysis…'
                : 'Generating bit planes and colour remaps…'}
            </p>
            <p className="result-tabular text-xs text-ink-muted">
              Polling automatically every {POLL_INTERVAL_MS / 1000}s (
              {submission?.completed_tools ?? 0}/{submission?.total_tools ?? 0} tools finished ·{' '}
              {submission?.progress ?? 0}%).
            </p>
          </div>
        </div>
      );
    }

    if (!bitPlanesResult) {
      return (
        <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
          <h2 className="font-sans text-base font-semibold text-ink">No bit-plane output</h2>
          <p className="text-sm text-ink-muted">
            Analysis completed without a <code className="result-mono-data text-ink">bitplanes</code>{' '}
            result for this submission.
          </p>
        </div>
      );
    }

    if (bitPlanesResult.status !== 'ok') {
      return (
        <div
          role="alert"
          className="result-surface space-y-2 rounded-[16px] border border-crimson/40 bg-paper-raised p-6"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-crimson" aria-hidden="true" />
            <h2 className="font-sans text-base font-semibold text-ink">
              Bit-plane analyzer {bitPlanesResult.status}
            </h2>
          </div>
          <p className="text-sm text-ink-muted">{bitPlanesResult.summary}</p>
        </div>
      );
    }

    return <BitPlaneViewer toolResult={bitPlanesResult} submissionId={id} />;
  };

  const titleText = submission?.filename || (demoMode ? 'Demo sample' : `Result ${id}`);

  return (
    <MotionConfig reducedMotion="user">
      <section className="min-w-0 space-y-6">
        {/* Summary Header */}
        <header className="grid grid-cols-1 gap-4 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:items-center lg:gap-4">
          <div
            aria-hidden="true"
            className="result-surface grid h-16 w-16 place-items-center rounded-[12px] border border-line bg-paper-raised text-crimson lg:h-[88px] lg:w-[88px]"
          >
            <FileImage className="h-7 w-7 lg:h-9 lg:w-9" strokeWidth={1.6} />
          </div>

          <div className="min-w-0 space-y-2.5">
            <h1 className="break-words font-sans text-[30px] font-[650] leading-[1.1] tracking-[-0.03em] text-ink sm:text-[38px]">
              {titleText}
            </h1>

            <div className="flex flex-wrap items-center gap-1.5">
              {mimeLabel && (
                <span className="result-surface inline-flex h-[28px] items-center rounded-full bg-paper-raised px-2.5 text-[12.5px] font-medium text-ink">
                  {mimeLabel}
                </span>
              )}
              {imageDimensions && (
                <span className="result-surface result-tabular inline-flex h-[28px] items-center rounded-full bg-paper-raised px-2.5 text-[12.5px] text-ink">
                  {imageDimensions}
                </span>
              )}
              {sizeLabel && (
                <span className="result-surface result-tabular inline-flex h-[28px] items-center rounded-full bg-paper-raised px-2.5 text-[12.5px] text-ink">
                  {sizeLabel}
                </span>
              )}
              {shaFull && shaShort && (
                <span className="result-surface inline-flex h-[28px] max-w-full items-center gap-1.5 rounded-full bg-paper-raised px-2.5 text-[12.5px] text-ink">
                  <span className="text-ink-muted">SHA-256</span>
                  <code className="result-mono-data truncate text-[12px]">{shaShort}</code>
                  <button
                    type="button"
                    aria-label="Copy full SHA-256 hash"
                    title="Copy full SHA-256 hash"
                    onClick={() => handleCopy(shaFull, 'SHA-256 hash copied', 'sha256')}
                    className="grid shrink-0 cursor-pointer text-ink-muted transition-colors hover:text-crimson focus-visible:outline-2 focus-visible:outline-crimson"
                  >
                    {copiedKey === 'sha256' ? (
                      <Check className="h-3.5 w-3.5 text-green" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </span>
              )}
              {expiryLabel && (
                <span className="result-surface inline-flex h-[28px] items-center gap-1.5 rounded-full bg-paper-raised px-2.5 text-[12.5px] text-ink-muted">
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="result-tabular whitespace-nowrap">{expiryLabel}</span>
                </span>
              )}
              {!shaFull && (
                <span className="result-surface inline-flex h-[28px] max-w-full items-center gap-1.5 rounded-full bg-paper-raised px-2.5 text-[12.5px] text-ink-muted">
                  <span>ID</span>
                  <code className="result-mono-data truncate text-[12px] text-ink">{id}</code>
                </span>
              )}
              {isPending && (
                <span className="result-surface inline-flex h-[28px] items-center gap-1.5 rounded-full bg-paper-raised px-2.5 text-[12.5px] font-medium text-crimson">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span className="capitalize">{submission?.status}</span>
                </span>
              )}
              {demoMode && (
                <span className="result-surface inline-flex h-[28px] items-center rounded-full bg-blossom px-2.5 text-[12.5px] font-semibold text-crimson">
                  Demo mode
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap lg:self-start">
            <button
              type="button"
              aria-label="Copy share link"
              onClick={handleCopyShareLink}
              title="Copy link to this result (links expire after 24 hours)"
              className="btn btn-outline btn-sm flex-1 whitespace-nowrap px-2.5 sm:flex-none"
            >
              {copiedKey === 'share' ? (
                <Check className="h-3.5 w-3.5 text-green" aria-hidden="true" />
              ) : (
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedKey === 'share' ? 'Copied' : 'Share link'}</span>
            </button>

            <Link
              to={ROUTES.UPLOAD}
              className="btn btn-outline btn-sm flex-1 whitespace-nowrap px-2.5 sm:flex-none"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New image</span>
            </Link>

            {submission && !demoMode && (
              <button
                type="button"
                onClick={handleDownloadReport}
                className="btn btn-secondary btn-sm flex-1 whitespace-nowrap px-2.5 sm:flex-none"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Report</span>
              </button>
            )}

            {!demoMode && fetchState !== 'loaded' && (
              <button
                type="button"
                onClick={() => handleSetDemoMode(true)}
                className="btn btn-ghost btn-sm whitespace-nowrap"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Demo</span>
              </button>
            )}
          </div>
        </header>

        {/* Transient Network Retry Banner */}
        {!demoMode && transientNotice && (
          <div
            role="status"
            aria-live="polite"
            className="result-surface flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-gold/50 bg-paper-raised px-4 py-3 text-xs text-ink"
          >
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-gold" aria-hidden="true" />
              <span>{transientNotice}</span>
            </div>
            <button
              type="button"
              onClick={handleRetryFetch}
              className="btn btn-outline btn-sm h-7 px-2.5"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Retry now</span>
            </button>
          </div>
        )}

        {/* Live Progress Banner while Queued or Running */}
        {isPending && (
          <div
            role="status"
            aria-live="polite"
            className="result-surface space-y-2 rounded-[12px] bg-paper-raised p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-ink">
                {submission?.status === 'queued'
                  ? 'Queued — waiting for worker…'
                  : 'Analysis in progress — updating automatically'}
              </span>
              <span className="result-mono-data text-ink-muted">
                {submission?.completed_tools ?? 0}/{submission?.total_tools ?? 0} tools ·{' '}
                {submission?.progress ?? 0}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-paper-high">
              <div
                className="h-full rounded-full bg-crimson transition-all duration-300"
                style={{ width: `${Math.max(4, submission?.progress ?? 0)}%` }}
              />
            </div>
          </div>
        )}

        {/* Verdict / Capture Banner */}
        {renderVerdictBanner()}

        {/* Modular Sliding Tabs */}
        <ResultTabs
          tabs={tabs}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          panels={{
            tools: renderToolsPanel(),
            'bit-planes': renderBitPlanesContent(),
            hex: (
              <ResultHexPanel
                submission={submission}
                preparedResults={preparedResults}
                onOpenTools={() => handleSelectTab('tools')}
                onOpenFiles={() => handleSelectTab('files')}
              />
            ),
            files: <ResultFilesPanel files={downloadableFiles} demoMode={demoMode} />,
          }}
        />

        {/* Accessible Copy / Action Toast */}
        <div className="pointer-events-none fixed right-4 bottom-4 z-50 left-4 flex justify-end sm:left-auto">
          <AnimatePresence>
            {toastMessage && (
              <Motion.div
                role="status"
                aria-live="polite"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="result-floating pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-[12px] bg-paper-high px-3.5 py-2.5 text-sm font-medium text-ink"
              >
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] bg-blossom text-crimson">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>{toastMessage}</span>
              </Motion.div>
            )}
          </AnimatePresence>
        </div>
      </section>
    </MotionConfig>
  );
}
