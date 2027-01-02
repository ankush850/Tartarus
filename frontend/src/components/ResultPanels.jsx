import { useEffect, useRef, useState } from 'react';
import { Binary, Download, FileArchive, FileText, FolderOpen, ShieldAlert } from 'lucide-react';
import { downloadResultArtifact } from './resultDownloads.js';

/**
 * Modular Hex viewer slot. Designed so the full hex-viewer PR can drop straight in.
 */
export function ResultHexPanel({ submission, preparedResults, onOpenTools, onOpenFiles }) {
  const hints = preparedResults
    .filter((entry) => ['binwalk', 'png_chunks', 'strings', 'file'].includes(entry.result.tool))
    .slice(0, 4);

  return (
    <div className="result-surface space-y-5 rounded-[16px] bg-paper-raised p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-blossom text-crimson">
            <Binary className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="font-sans text-lg font-[650] text-ink">Hex viewer</h2>
            <p className="max-w-xl text-sm text-ink-muted">
              This tab is a modular slot ready for the byte-level hex inspector. For now, inspect
              offsets and headers reported by the analyzers below.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onOpenTools} className="btn btn-outline btn-sm">
            Back to Tools
          </button>
          <button type="button" onClick={onOpenFiles} className="btn btn-ghost btn-sm">
            Browse Files
          </button>
        </div>
      </div>

      {hints.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {hints.map((entry) => (
            <div key={entry.result.tool} className="rounded-[10px] bg-paper-high p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-ink">{entry.label}</span>
                <code className="result-mono-data text-xs text-ink-muted">{entry.result.tool}</code>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{entry.result.summary}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-[10px] bg-paper-high p-4 text-sm text-ink-muted">
          No structural or offset summaries are available yet for{' '}
          <code className="result-mono-data text-ink">{submission?.submission_id}</code>.
        </div>
      )}
    </div>
  );
}

/**
 * Downloadable analyzer artifacts tab backed by GET /api/submissions/{id}/files/{path}.
 */
export function ResultFilesPanel({ files, demoMode, onRateLimit }) {
  const requestRef = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);

  useEffect(() => () => requestRef.current?.controller.abort(), []);

  async function download(file) {
    if (requestRef.current?.pending) return;
    const controller = new AbortController();
    const request = { controller, pending: true };
    requestRef.current = request;
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadResultArtifact(file, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.rateLimit && onRateLimit(error.rateLimit, () => {
        if (!controller.signal.aborted) return download(file);
      })) return;
      setDownloadError({ path: file.path, message: error.message });
    } finally {
      request.pending = false;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  if (demoMode) {
    return (
      <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
        <div className="flex items-center gap-2 text-ink">
          <FolderOpen className="h-5 w-5 text-ink-muted" aria-hidden="true" />
          <h2 className="font-sans text-lg font-[650]">Demo mode active</h2>
        </div>
        <p className="max-w-xl text-sm text-ink-muted">
          Downloadable files are hidden while viewing generated sample bit-plane data. Exit demo
          mode to access real submission artifacts.
        </p>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div className="result-surface space-y-3 rounded-[16px] bg-paper-raised p-6">
        <div className="flex items-center gap-2 text-ink">
          <FolderOpen className="h-5 w-5 text-ink-muted" aria-hidden="true" />
          <h2 className="font-sans text-lg font-[650]">No extracted files</h2>
        </div>
        <p className="max-w-xl text-sm text-ink-muted">
          None of the analyzers produced downloadable artifacts for this submission.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="result-surface overflow-hidden rounded-[12px] bg-paper-raised">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs font-[550] text-ink-muted">
                <th className="px-4 py-3">Artifact</th>
                <th className="hidden px-4 py-3 sm:table-cell">Source tool</th>
                <th className="hidden px-4 py-3 md:table-cell">Path</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {files.map((file) => {
                const isArchive = /\.(zip|tar|gz|7z)$/i.test(file.name);
                const Icon = isArchive ? FileArchive : FileText;
                return (
                  <tr
                    key={file.path}
                    className="border-t border-line transition-colors hover:bg-paper-high"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] bg-paper-high text-ink-muted">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{file.name}</p>
                          <p className="truncate text-xs text-ink-muted sm:hidden">
                            {file.toolLabel}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 sm:table-cell">
                      <span className="rounded-full bg-paper-high px-2.5 py-0.5 text-xs font-medium text-ink">
                        {file.toolLabel}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <code className="result-mono-data text-xs text-ink-muted">{file.path}</code>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        aria-label={`Download ${file.name}`}
                        disabled={downloading}
                        onClick={() => download(file)}
                        className="btn btn-outline btn-sm"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </button>
                      {downloadError?.path === file.path && (
                        <p role="alert" className="mt-1 text-xs text-crimson">
                          {downloadError.message}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="flex items-center gap-2 text-xs text-ink-muted">
        <ShieldAlert className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
        <span>Extracted artifacts may contain untrusted CTF payloads — open them inside a sandbox.</span>
      </p>
    </div>
  );
}
