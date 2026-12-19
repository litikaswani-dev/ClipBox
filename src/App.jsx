import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  Film,
  Folder,
  FolderOpen,
  HardDrive,
  Inbox,
  Lightbulb,
  Link2,
  ListMusic,
  Loader2,
  Moon,
  Music,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  User,
  X,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import HistoryTab from '@/components/HistoryTab';

const VIDEO_FORMATS = ['mp4', 'mkv', 'webm'];
const AUDIO_FORMATS = ['mp3', 'm4a', 'wav', 'flac'];
const AUDIO_QUALITIES = ['320', '256', '192', '128'];
const SUPPORTED_PLATFORMS = ['YouTube', 'Instagram', 'TikTok', 'Dailymotion', 'Vimeo', 'X / Twitter'];
const QUICK_PRESETS = [
  { id: 'v-mp4', label: 'Video MP4', mode: 'video', format: 'mp4', quality: 'best' },
  { id: 'v-mkv', label: 'Video MKV', mode: 'video', format: 'mkv', quality: 'best' },
  { id: 'a-mp3', label: 'Audio MP3', mode: 'audio', format: 'mp3', quality: '192' },
  { id: 'a-flac', label: 'Audio FLAC', mode: 'audio', format: 'flac', quality: '320' },
];

function formatDuration(sec) {
  if (!sec) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function formatSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

function fileExtension(name) {
  const parts = name.split('.');
  return parts.length > 1 ? parts.pop().toLowerCase() : '';
}

function isAudioFile(name) {
  return AUDIO_FORMATS.includes(fileExtension(name));
}

function splitDownloadPath(relName) {
  const parts = (relName || '').split('/').filter(Boolean);
  if (parts.length <= 1) {
    return { folder: '', base: relName, category: 'other' };
  }
  const base = parts[parts.length - 1];
  const top = parts[0];
  const folder = parts.slice(0, -1).join(' / ');
  const category = ['videos', 'audio', 'playlists'].includes(top) ? top : 'other';
  return { folder, base, category };
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('clipbox-theme') || 'dark');
  const [url, setUrl] = useState('');
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [mode, setMode] = useState('video');
  const [quality, setQuality] = useState('best');
  const [format, setFormat] = useState('mp4');
  const [jobs, setJobs] = useState([]);
  const [files, setFiles] = useState([]);
  const [downloadsFilter, setDownloadsFilter] = useState('all');
  const [history, setHistory] = useState([]);
  const [activeTab, setActiveTab] = useState('queue');
  const [queueError, setQueueError] = useState('');
  const [thumbnails, setThumbnails] = useState({});
  const [backendConnected, setBackendConnected] = useState(true);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('clipbox-theme', theme);
  }, [theme]);

  async function refreshFiles() {
    try {
      const res = await fetch('/api/files');
      if (res.ok) {
        setFiles((await res.json()).files || []);
        setBackendConnected(true);
      } else {
        setBackendConnected(false);
      }
    } catch {
      setBackendConnected(false);
    }
  }

  async function refreshHistory() {
    try {
      const res = await fetch('/api/history');
      if (res.ok) setHistory((await res.json()).entries || []);
    } catch {
      // Ignore transient polling failures
    }
  }

  async function refreshQueue() {
    try {
      const res = await fetch('/api/queue');
      if (!res.ok) {
        setBackendConnected(false);
        return;
      }
      setBackendConnected(true);
      const next = (await res.json()).jobs || [];
      setJobs((prev) => {
        if (next.length < prev.length) {
          refreshFiles();
          refreshHistory();
        }
        return next;
      });
    } catch {
      setBackendConnected(false);
    }
  }

  useEffect(() => {
    refreshFiles();
    refreshQueue();
    refreshHistory();
  }, []);

  const hasActiveJobs = jobs.some((j) =>
    ['queued', 'downloading', 'merging', 'cancelling', 'pausing', 'cancelled'].includes(j.status)
  );

  useEffect(() => {
    if (!hasActiveJobs) return undefined;
    const id = setInterval(refreshQueue, 250);
    return () => clearInterval(id);
  }, [hasActiveJobs]);

  function handleModeChange(nextMode) {
    setMode(nextMode);
    if (nextMode === 'video') {
      setFormat('mp4');
      setQuality('best');
    } else {
      setFormat('mp3');
      setQuality('192');
    }
  }

  function applyQuickPreset(preset) {
    setMode(preset.mode);
    setFormat(preset.format);
    setQuality(preset.quality);
  }

  async function handlePasteClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text.trim());
        setError('');
      }
    } catch {
      setError('Clipboard access blocked — press Ctrl+V to paste.');
    }
  }

  async function handleFetch(e) {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    setFetching(true);
    setError('');
    setQueueError('');
    try {
      const res = await fetch('/api/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not fetch link.');
      setInfo(data);
      if (data.is_playlist) {
        setSelectedIds(data.entries.map((entry) => entry.id));
      } else {
        setSelectedIds([]);
        if (data.thumbnail && data.url) {
          setThumbnails((prev) => ({ ...prev, [data.url]: data.thumbnail }));
        }
      }
      setMode('video');
      setFormat('mp4');
      setQuality('best');
    } catch (err) {
      setInfo(null);
      setError(err.message);
    } finally {
      setFetching(false);
    }
  }

  function toggleEntry(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleAddToQueue() {
    if (!info) return;
    setQueueError('');
    const items = info.is_playlist
      ? info.entries
          .filter((entry) => selectedIds.includes(entry.id))
          .map((entry) => ({
            url: entry.url,
            title: entry.title,
            playlist_title: info.title,
            mode,
            quality,
            format,
          }))
      : [{ url: info.url, title: info.title, mode, quality, format }];

    if (!items.length) {
      setQueueError('Select at least one playlist item.');
      return;
    }

    try {
      const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to queue download.');
      if (!info.is_playlist && info.thumbnail) {
        setThumbnails((prev) => ({ ...prev, [info.url]: info.thumbnail }));
      }
      refreshQueue();
    } catch (err) {
      setQueueError(err.message);
    }
  }

  async function handleRedownload(entry) {
    if (entry.status === 'done' && entry.file_exists) {
      if (!window.confirm('This will create a second copy. Continue?')) return;
    }
    setQueueError('');
    try {
      const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              url: entry.url,
              title: entry.title,
              playlist_title: entry.playlist_title || '',
              mode: entry.mode,
              quality: entry.quality,
              format: entry.format,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to queue download.');
      refreshQueue();
    } catch (err) {
      setQueueError(err.message);
    }
  }

  async function handleCancelJob(id) {
    const res = await fetch('/api/queue/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handlePauseJob(id) {
    const res = await fetch('/api/queue/pause', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handleResumeJob(id) {
    const res = await fetch('/api/queue/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handleCancelAll() {
    const res = await fetch('/api/queue/cancel-all', { method: 'POST' });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handlePauseAll() {
    const res = await fetch('/api/queue/pause-all', { method: 'POST' });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handleResumeAll() {
    const res = await fetch('/api/queue/resume-all', { method: 'POST' });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handlePrioritizeJob(id) {
    const res = await fetch('/api/queue/prioritize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handleLocateFile(name) {
    await fetch('/api/locate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  }

  async function handleClearHistory(section = 'all') {
    const msg =
      section === 'all'
        ? 'Clear all download history?'
        : `Clear all ${section === 'done' ? 'completed' : 'failed'} history entries?`;
    if (!window.confirm(msg)) return;
    const res = await fetch('/api/history/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section }),
    });
    if (res.ok) setHistory((await res.json()).entries || []);
  }

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    if (nextTab === 'history') refreshHistory();
  }

  async function handleOpenFolder() {
    await fetch('/api/open-folder', { method: 'POST' });
  }

  async function handleDeleteFile(name) {
    if (!window.confirm(`Delete "${name}" from downloads?`)) return;
    const res = await fetch(`/api/files?name=${encodeURIComponent(name)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setFiles((await res.json()).files || []);
      refreshHistory();
    }
  }

  const allSelected =
    info?.is_playlist && info.entries.length > 0 && selectedIds.length === info.entries.length;
  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);

  return (
    <div className="flex min-h-screen flex-col">
      <div className="mx-auto flex w-full max-w-[960px] flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        {/* Header */}
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="logo-squircle flex h-11 w-11 items-center justify-center rounded-[14px] text-white">
              <Download className="h-5 w-5 stroke-[2.2]" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-[-0.03em] text-foreground">
                ClipBox
              </h1>
              <p className="text-sm text-muted-foreground">
                Local video and audio downloader powered by yt-dlp
              </p>
            </div>
          </div>

          <Button
            variant="outline"
            size="default"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label="Toggle theme"
            className="rounded-full px-4"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </Button>
        </header>

        {/* Upgraded URL Input + Quick-Select Format/Quality Bar */}
        <Card>
          <CardContent className="flex flex-col gap-3 p-4">
            <form className="flex flex-col gap-2 sm:flex-row sm:items-center" onSubmit={handleFetch}>
              <div className="relative flex flex-1 items-center">
                <Link2 className="pointer-events-none absolute left-3.5 h-4 w-4 text-muted-foreground" />
                <Input
                  type="url"
                  className="h-10 rounded-[12px] bg-secondary pl-10 pr-28 text-sm focus-visible:ring-1"
                  placeholder="Paste a video or playlist link…"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  required
                />
                <div className="absolute right-1.5 flex items-center gap-1">
                  {url && (
                    <button
                      type="button"
                      onClick={() => {
                        setUrl('');
                        setError('');
                      }}
                      aria-label="Clear link"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handlePasteClipboard}
                    aria-label="Paste link from clipboard"
                    className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-border bg-card px-2 text-xs font-medium text-muted-foreground transition-colors hover:border-[var(--border-strong)] hover:text-foreground cursor-pointer"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    <span>Paste</span>
                  </button>
                </div>
              </div>

              <Button type="submit" disabled={fetching} className="h-10 px-6 sm:w-28">
                {fetching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Fetching
                  </>
                ) : (
                  'Fetch'
                )}
              </Button>
            </form>

            {/* Quick-select format / quality bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_PRESETS.map((preset) => {
                  const active = mode === preset.mode && format === preset.format;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyQuickPreset(preset)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-3 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'border-primary/60 bg-primary/15 text-primary'
                          : 'border-border bg-secondary/70 text-muted-foreground hover:bg-accent hover:text-foreground'
                      }`}
                    >
                      {preset.mode === 'audio' ? (
                        <Music className="h-3.5 w-3.5" />
                      ) : (
                        <Film className="h-3.5 w-3.5" />
                      )}
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <Select value={quality} onValueChange={setQuality}>
                <SelectTrigger aria-label="Quick quality" className="h-8 min-w-[144px] rounded-[8px] px-3 text-xs">
                  <SelectValue placeholder="Quality" />
                </SelectTrigger>
                <SelectContent>
                  {mode === 'video' ? (
                    <>
                      <SelectItem value="best">Best available</SelectItem>
                      {(info?.resolutions?.length ? info.resolutions : [2160, 1440, 1080, 720, 480]).map(
                        (h) => (
                          <SelectItem key={h} value={String(h)}>
                            {h}p
                          </SelectItem>
                        )
                      )}
                    </>
                  ) : (
                    AUDIO_QUALITIES.map((q) => (
                      <SelectItem key={q} value={q}>
                        {q} kbps
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>

            {error && (
              <p className="flex items-center gap-2 rounded-[10px] border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </p>
            )}
          </CardContent>
        </Card>

        {/* Hero Preview Card */}
        {info && (
          <Card className="animate-gentle-in overflow-hidden">
            <CardContent className="flex flex-col gap-6 p-6">
              {info.is_playlist ? (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-border bg-secondary text-primary">
                        <ListMusic className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate font-display text-xl font-bold tracking-[-0.02em] text-foreground">
                          {info.title}
                        </h2>
                        <p className="text-sm text-muted-foreground tabular-nums">
                          Playlist &bull; {info.entry_count} items &bull; {selectedIds.length} selected
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setSelectedIds(allSelected ? [] : info.entries.map((entry) => entry.id))
                      }
                    >
                      {allSelected ? 'Deselect All' : 'Select All'}
                    </Button>
                  </div>

                  <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-[12px] border border-border bg-secondary/50">
                    {info.entries.map((entry) => {
                      const checked = selectedIds.includes(entry.id);
                      return (
                        <li key={entry.id}>
                          <label
                            className={`grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                              checked
                                ? 'bg-primary/10 hover:bg-primary/15'
                                : 'hover:bg-accent/50'
                            }`}
                          >
                            <span className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center">
                              <input
                                type="checkbox"
                                className="peer sr-only"
                                checked={checked}
                                onChange={() => toggleEntry(entry.id)}
                              />
                              <span
                                aria-hidden="true"
                                className={`flex h-[18px] w-[18px] items-center justify-center rounded-[6px] border transition-all peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background ${
                                  checked
                                    ? 'border-primary bg-primary text-primary-foreground shadow-[0_0_12px_-3px_rgba(249,115,22,0.7)]'
                                    : 'border-[var(--border-strong)] bg-card text-transparent hover:border-primary/60'
                                }`}
                              >
                                <Check className="h-3 w-3 stroke-[3]" />
                              </span>
                            </span>
                            <span
                              className={`truncate transition-colors ${
                                checked ? 'font-medium text-foreground' : 'text-foreground/85'
                              }`}
                            >
                              {entry.title}
                            </span>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatDuration(entry.duration)}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
                  <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-[12px] border border-border bg-secondary shadow-lg sm:w-[248px]">
                    {info.thumbnail ? (
                      <img src={info.thumbnail} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                        <Film className="h-9 w-9" />
                      </div>
                    )}
                    {info.duration && (
                      <span className="absolute bottom-2 right-2 rounded-[6px] bg-black/75 px-2 py-0.5 text-xs font-medium text-white backdrop-blur-md tabular-nums">
                        {formatDuration(info.duration)}
                      </span>
                    )}
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col gap-3">
                    <h2 className="font-display text-2xl font-bold leading-snug tracking-[-0.025em] text-foreground text-balance">
                      {info.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {info.uploader && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1 font-medium text-foreground/90">
                          <User className="h-3.5 w-3.5 text-muted-foreground" />
                          {info.uploader}
                        </span>
                      )}
                      {info.resolutions?.length > 0 && (
                        <span className="rounded-full border border-border bg-secondary px-3 py-1 font-medium tabular-nums">
                          Up to {info.resolutions[0]}p
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Format / Quality / Queue Controls */}
              <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
                <Tabs value={mode} onValueChange={handleModeChange}>
                  <TabsList aria-label="Download mode">
                    <TabsTrigger value="video">
                      <Film className="h-4 w-4" />
                      Video
                    </TabsTrigger>
                    <TabsTrigger value="audio">
                      <Music className="h-4 w-4" />
                      Audio
                    </TabsTrigger>
                  </TabsList>
                </Tabs>

                <Select value={quality} onValueChange={setQuality}>
                  <SelectTrigger aria-label="Quality" className="w-[164px]">
                    <SelectValue placeholder="Quality" />
                  </SelectTrigger>
                  <SelectContent>
                    {mode === 'video' ? (
                      <>
                        <SelectItem value="best">Best available</SelectItem>
                        {(info.resolutions || []).map((h) => (
                          <SelectItem key={h} value={String(h)}>
                            {h}p
                          </SelectItem>
                        ))}
                      </>
                    ) : (
                      AUDIO_QUALITIES.map((q) => (
                        <SelectItem key={q} value={q}>
                          {q} kbps
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>

                <Select value={format} onValueChange={setFormat}>
                  <SelectTrigger aria-label="Format" className="w-[116px]">
                    <SelectValue placeholder="Format" />
                  </SelectTrigger>
                  <SelectContent>
                    {(mode === 'video' ? VIDEO_FORMATS : AUDIO_FORMATS).map((f) => (
                      <SelectItem key={f} value={f}>
                        {f.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Button type="button" onClick={handleAddToQueue} className="px-5 sm:ml-auto">
                  <Download className="h-4 w-4" />
                  {info.is_playlist ? `Download ${selectedIds.length}` : 'Download'}
                </Button>
              </div>

              {queueError && (
                <p className="flex items-center gap-2 rounded-[10px] border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {queueError}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Merged Queue, Downloads & History Tabs */}
        <Card>
          <CardContent className="p-6">
            <Tabs value={activeTab} onValueChange={handleTabChange}>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <TabsList>
                  <TabsTrigger value="queue">
                    {hasActiveJobs && (
                      <span className="h-2 w-2 animate-pulse rounded-full bg-current" />
                    )}
                    Queue
                    <span className="rounded-md bg-black/20 px-1.5 py-0.5 text-xs tabular-nums">
                      {jobs.length}
                    </span>
                  </TabsTrigger>
                  <TabsTrigger value="downloads">
                    Downloads
                    <span className="rounded-md bg-black/20 px-1.5 py-0.5 text-xs tabular-nums">
                      {files.length}
                    </span>
                  </TabsTrigger>
                  <TabsTrigger value="history">
                    History
                    <span className="rounded-md bg-black/20 px-1.5 py-0.5 text-xs tabular-nums">
                      {history.length}
                    </span>
                  </TabsTrigger>
                </TabsList>

                <div className="flex flex-wrap items-center gap-2">
                  {activeTab === 'queue' &&
                    jobs.some((j) => j.status === 'queued' || j.status === 'downloading') && (
                      <Button variant="outline" onClick={handlePauseAll}>
                        <Pause className="h-4 w-4" />
                        Pause All
                      </Button>
                    )}
                  {activeTab === 'queue' && jobs.some((j) => j.status === 'paused') && (
                    <Button variant="outline" onClick={handleResumeAll}>
                      <Play className="h-4 w-4" />
                      Resume All
                    </Button>
                  )}
                  {activeTab === 'queue' &&
                    jobs.filter((j) => ['queued', 'downloading', 'paused'].includes(j.status)).length >= 2 && (
                      <Button variant="destructive" onClick={handleCancelAll}>
                        <X className="h-4 w-4" />
                        Cancel All
                      </Button>
                    )}
                  <Button variant="outline" onClick={refreshFiles}>
                    <RefreshCw className="h-4 w-4" />
                    Refresh
                  </Button>
                  <Button variant="outline" onClick={handleOpenFolder}>
                    <FolderOpen className="h-4 w-4" />
                    Open Folder
                  </Button>
                </div>
              </div>

              <TabsContent value="queue">
                {jobs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-5 rounded-[14px] border border-dashed border-border bg-secondary/25 px-6 py-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-border bg-secondary text-primary">
                      <Inbox className="h-6 w-6" />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <h3 className="font-display text-base font-semibold text-foreground">
                        No active downloads
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        Paste a public link above to inspect available qualities and add it to the queue.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {SUPPORTED_PLATFORMS.map((site) => (
                        <span
                          key={site}
                          className="rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground"
                        >
                          {site}
                        </span>
                      ))}
                    </div>
                    <p className="inline-flex items-center gap-1.5 rounded-[10px] border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
                      <Lightbulb className="h-3.5 w-3.5 text-warning" />
                      Tip: Playlist URLs let you pick individual videos before queueing.
                    </p>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {jobs.map((job) => {
                      const thumb = thumbnails[job.url];
                      const qualityLabel =
                        job.mode === 'audio'
                          ? `${job.quality}k`
                          : job.quality === 'best'
                            ? 'Best'
                            : `${job.quality}p`;

                      return (
                        <li
                          key={job.id}
                          className="flex flex-col gap-3 rounded-[14px] border border-border bg-secondary/50 p-4 transition-colors hover:border-[var(--border-strong)] sm:flex-row sm:items-center"
                        >
                          {/* Thumbnail preview */}
                          <div className="relative flex aspect-video w-28 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-border bg-card text-muted-foreground">
                            {thumb ? (
                              <img src={thumb} alt="" className="h-full w-full object-cover" />
                            ) : job.mode === 'audio' ? (
                              <Music className="h-5 w-5 text-primary" />
                            ) : (
                              <Film className="h-5 w-5 text-primary" />
                            )}
                          </div>

                          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-2">
                                {job.status === 'done' && (
                                  <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                                )}
                                {job.status === 'error' && (
                                  <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
                                )}
                                <span className="truncate font-medium text-foreground">
                                  {job.title}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span className="rounded-[7px] border border-border bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                                  {qualityLabel} {job.format.toUpperCase()}
                                </span>
                                {job.status === 'done' ? (
                                  <button
                                    type="button"
                                    onClick={handleOpenFolder}
                                    aria-label="Open file location"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-border bg-card text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary cursor-pointer"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </button>
                                ) : job.status !== 'cancelled' && (
                                  <div className="flex items-center gap-1.5">
                                    {(job.status === 'queued' || job.status === 'paused') && (
                                      <button
                                        type="button"
                                        onClick={() => handlePrioritizeJob(job.id)}
                                        aria-label="Download now"
                                        title="Download now"
                                        className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-primary/40 bg-primary/10 px-2 text-[11px] font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground cursor-pointer"
                                      >
                                        <Zap className="h-3 w-3" />
                                        <span className="hidden sm:inline">Now</span>
                                      </button>
                                    )}
                                    {job.status === 'paused' ? (
                                      <button
                                        type="button"
                                        onClick={() => handleResumeJob(job.id)}
                                        aria-label="Resume download"
                                        title="Resume download"
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-primary/50 bg-primary/15 text-primary transition-colors hover:bg-primary hover:text-primary-foreground cursor-pointer"
                                      >
                                        <Play className="h-3.5 w-3.5" />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={
                                          job.status === 'merging' ||
                                          job.status === 'cancelling' ||
                                          job.status === 'pausing'
                                        }
                                        onClick={() => handlePauseJob(job.id)}
                                        aria-label="Pause download"
                                        title={
                                          job.status === 'merging'
                                            ? 'Cannot pause while merging'
                                            : 'Pause download'
                                        }
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-border bg-card text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                                      >
                                        <Pause className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={
                                        job.status === 'merging' ||
                                        job.status === 'cancelling' ||
                                        job.status === 'pausing'
                                      }
                                      onClick={() => handleCancelJob(job.id)}
                                      aria-label={
                                        job.status === 'merging'
                                          ? 'Cannot cancel while merging'
                                          : 'Cancel download'
                                      }
                                      title={
                                        job.status === 'merging'
                                          ? 'Cannot cancel while merging'
                                          : 'Cancel download'
                                      }
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-border bg-card text-muted-foreground transition-colors hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            <Progress
                              value={
                                job.status === 'error' || job.status === 'cancelled'
                                  ? 100
                                  : job.percent || 0
                              }
                              indicatorClassName={
                                job.status === 'done'
                                  ? 'bg-success'
                                  : job.status === 'merging' ||
                                      job.status === 'pausing' ||
                                      job.status === 'paused' ||
                                      job.status === 'cancelling'
                                    ? 'bg-warning'
                                    : job.status === 'error' || job.status === 'cancelled'
                                      ? 'bg-destructive'
                                      : 'bg-primary'
                              }
                            />

                            <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
                              <span
                                className={`font-medium capitalize ${
                                  job.status === 'done'
                                    ? 'text-success'
                                    : job.status === 'merging' ||
                                        job.status === 'pausing' ||
                                        job.status === 'paused' ||
                                        job.status === 'cancelling'
                                      ? 'text-warning'
                                      : job.status === 'error' || job.status === 'cancelled'
                                        ? 'text-destructive'
                                        : 'text-foreground'
                                }`}
                              >
                                {job.status === 'cancelling'
                                  ? 'Cancelling…'
                                  : job.status === 'pausing'
                                    ? 'Pausing…'
                                    : job.status}
                              </span>
                              <span className="truncate tabular-nums">
                                {job.status === 'downloading' &&
                                  [`${job.percent}%`, job.speed, job.eta ? `ETA ${job.eta}` : '']
                                    .filter(Boolean)
                                    .join(' • ')}
                                {job.status === 'paused' &&
                                  [`${job.percent}%`, 'Paused — partial file saved']
                                    .filter(Boolean)
                                    .join(' • ')}
                                {job.status === 'pausing' && 'Pausing download…'}
                                {job.status === 'merging' && 'Combining streams with ffmpeg…'}
                                {job.status === 'cancelling' && 'Stopping and cleaning up partial files…'}
                                {job.status === 'cancelled' && 'Cancelled'}
                                {job.status === 'done' && job.filename}
                                {job.status === 'error' && job.error}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </TabsContent>

              <TabsContent value="downloads">
                {files.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-4 rounded-[14px] border border-dashed border-border bg-secondary/25 px-6 py-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-border bg-secondary text-muted-foreground">
                      <FolderOpen className="h-6 w-6" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <h3 className="font-display text-base font-semibold text-foreground">
                        No saved files yet
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        Finished videos and audio tracks will appear here automatically.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[
                          { id: 'all', label: 'All' },
                          { id: 'videos', label: 'Videos' },
                          { id: 'audio', label: 'Audio' },
                          { id: 'playlists', label: 'Playlists' },
                        ].map((f) => {
                          const count =
                            f.id === 'all'
                              ? files.length
                              : files.filter((file) => splitDownloadPath(file.name).category === f.id)
                                  .length;
                          const active = downloadsFilter === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setDownloadsFilter(f.id)}
                              className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-3 text-xs font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'border-primary/60 bg-primary/15 text-primary'
                                  : 'border-border bg-secondary/70 text-muted-foreground hover:bg-accent hover:text-foreground'
                              }`}
                            >
                              <span>{f.label}</span>
                              <span className="tabular-nums opacity-75">{count}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <HardDrive className="h-3.5 w-3.5" />
                        <span className="tabular-nums">
                          {files.length} {files.length === 1 ? 'file' : 'files'} &bull;{' '}
                          {formatSize(totalBytes)} total
                        </span>
                      </div>
                    </div>

                    {(() => {
                      const visibleFiles =
                        downloadsFilter === 'all'
                          ? files
                          : files.filter(
                              (file) => splitDownloadPath(file.name).category === downloadsFilter
                            );
                      if (visibleFiles.length === 0) {
                        return (
                          <div className="flex flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border bg-secondary/25 px-6 py-10 text-center">
                            <FolderOpen className="h-6 w-6 text-muted-foreground" />
                            <p className="text-sm text-muted-foreground">
                              No files in this folder yet.
                            </p>
                          </div>
                        );
                      }
                      return (
                        <ul className="flex flex-col gap-2">
                          {visibleFiles.map((file) => {
                            const { folder, base, category } = splitDownloadPath(file.name);
                            const ext = fileExtension(base);
                            const audio = isAudioFile(base);
                            return (
                              <li
                                key={file.name}
                                className="flex items-center justify-between gap-4 rounded-[12px] border border-border bg-secondary/50 px-4 py-2.5 transition-colors hover:border-[var(--border-strong)] hover:bg-accent/40"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-card text-primary">
                                    {category === 'playlists' ? (
                                      <ListMusic className="h-4 w-4" />
                                    ) : audio ? (
                                      <Music className="h-4 w-4" />
                                    ) : (
                                      <Film className="h-4 w-4" />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="truncate text-sm font-medium text-foreground">
                                      {base}
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                                      {folder && (
                                        <span className="inline-flex items-center gap-1 rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-foreground/80">
                                          <Folder className="h-3 w-3 text-primary" />
                                          {folder}
                                        </span>
                                      )}
                                      {ext && (
                                        <span className="rounded bg-card px-1.5 py-0.5 text-[11px] font-medium uppercase">
                                          {ext}
                                        </span>
                                      )}
                                      <span>{formatSize(file.size)}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-2">
                                  <Button
                                    variant="outline"
                                    onClick={() => handleLocateFile(file.name)}
                                    aria-label="Locate file in folder"
                                  >
                                    <ExternalLink className="h-4 w-4" />
                                    <span className="hidden sm:inline">Locate</span>
                                  </Button>
                                  <Button
                                    variant="destructive"
                                    onClick={() => handleDeleteFile(file.name)}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                    <span className="hidden sm:inline">Delete</span>
                                  </Button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      );
                    })()}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="history">
                <HistoryTab
                  entries={history}
                  onRedownload={handleRedownload}
                  onLocate={handleLocateFile}
                  onClear={handleClearHistory}
                />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      {/* Compact bottom status bar */}
      <footer className="border-t border-border bg-card/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[960px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-muted-foreground sm:px-6">
          <button
            type="button"
            onClick={handleOpenFolder}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground cursor-pointer"
          >
            <Folder className="h-3.5 w-3.5 text-primary" />
            <span>Save directory:</span>
            <span className="font-medium text-foreground">clipbox/downloads</span>
          </button>

          <div className="inline-flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                backendConnected ? 'bg-success' : 'bg-destructive'
              }`}
            />
            <span>
              Python backend:{' '}
              <span className={backendConnected ? 'font-medium text-success' : 'font-medium text-destructive'}>
                {backendConnected ? 'Connected (127.0.0.1)' : 'Disconnected'}
              </span>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
