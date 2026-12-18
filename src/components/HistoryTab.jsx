import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  FolderSearch,
  History,
  Music,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function formatQualityBadge(entry) {
  const q =
    entry.mode === 'audio'
      ? `${entry.quality}k`
      : entry.quality === 'best'
        ? 'Best'
        : `${entry.quality}p`;
  return `${q} ${(entry.format || '').toUpperCase()}`;
}

function formatTimestamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function HistoryTab({ entries, onRedownload, onLocate, onClear }) {
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  const q = query.trim().toLowerCase();
  const filtered = q
    ? entries.filter((e) =>
        [e.title, e.url, e.filename].some((v) => (v || '').toLowerCase().includes(q))
      )
    : entries;

  const completed = filtered.filter((e) => e.status === 'done');
  const failed = filtered.filter((e) => e.status === 'error');
  const hasCompleted = entries.some((e) => e.status === 'done');
  const hasFailed = entries.some((e) => e.status === 'error');

  async function handleCopyUrl(entry) {
    try {
      await navigator.clipboard.writeText(entry.url);
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((id) => (id === entry.id ? null : id)), 1500);
    } catch {
      // Clipboard blocked in non-secure context; ignore
    }
  }

  function renderRow(entry) {
    const isError = entry.status === 'error';
    const domain = getDomain(entry.url);
    const canLocate = !isError && entry.file_exists && entry.filename;

    return (
      <li
        key={entry.id}
        className="flex flex-col gap-3 rounded-[14px] border border-border bg-secondary/50 p-4 transition-colors hover:border-[var(--border-strong)] sm:flex-row sm:items-center"
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-card text-primary">
          {entry.mode === 'audio' ? <Music className="h-4 w-4" /> : <Film className="h-4 w-4" />}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {isError ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
            )}
            <span className="truncate font-medium text-foreground">{entry.title}</span>
            {domain && (
              <span className="rounded-[6px] border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {domain}
              </span>
            )}
            <span className="rounded-[6px] border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
              {formatQualityBadge(entry)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {entry.completed_at && (
              <span className="tabular-nums">{formatTimestamp(entry.completed_at)}</span>
            )}
            {!isError && entry.filename && (
              <span className="truncate font-medium text-foreground/80">{entry.filename}</span>
            )}
            {!isError && !entry.file_exists && (
              <span className="rounded-[6px] border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                file missing
              </span>
            )}
            {isError && entry.error && (
              <span className="truncate text-destructive">{entry.error}</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant={isError ? 'default' : 'outline'}
            size={isError ? 'sm' : 'icon'}
            onClick={() => onRedownload(entry)}
            aria-label={isError ? 'Retry download' : 'Re-download'}
            title={isError ? 'Retry download' : 'Re-download'}
          >
            <RotateCcw className="h-4 w-4" />
            {isError && <span>Retry</span>}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => handleCopyUrl(entry)}
            aria-label="Copy source URL"
            title="Copy source URL"
          >
            {copiedId === entry.id ? (
              <Check className="h-4 w-4 text-success" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={!canLocate}
            onClick={() => onLocate(entry.filename)}
            aria-label="Locate file in Explorer"
            title={canLocate ? 'Locate file in Explorer' : 'File missing on disk'}
          >
            <FolderSearch className="h-4 w-4" />
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => window.open(entry.url, '_blank', 'noopener,noreferrer')}
            aria-label="Open source in browser"
            title="Open source in browser"
          >
            <ExternalLink className="h-4 w-4" />
          </Button>
        </div>
      </li>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search history by title, URL, or filename…"
            aria-label="Search history"
            className="pl-10"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!hasCompleted}
            onClick={() => onClear('done')}
          >
            <Trash2 className="h-4 w-4" />
            Clear completed
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!hasFailed}
            onClick={() => onClear('error')}
          >
            <Trash2 className="h-4 w-4" />
            Clear failed
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-border bg-secondary/25 px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-border bg-secondary text-muted-foreground">
            <History className="h-6 w-6" />
          </div>
          <p className="text-sm text-muted-foreground">
            {q ? 'No history entries match your search.' : 'No download history recorded yet.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {completed.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h3 className="font-display text-sm font-semibold text-foreground tabular-nums">
                Completed ({completed.length})
              </h3>
              <ul className="flex flex-col gap-2.5">{completed.map(renderRow)}</ul>
            </section>
          )}

          {failed.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h3 className="font-display text-sm font-semibold text-destructive tabular-nums">
                Failed ({failed.length})
              </h3>
              <ul className="flex flex-col gap-2.5">{failed.map(renderRow)}</ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
