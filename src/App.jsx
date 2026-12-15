import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  Film,
  FolderOpen,
  Inbox,
  Link2,
  ListMusic,
  Loader2,
  Moon,
  Music,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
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

const VIDEO_FORMATS = ['mp4', 'mkv', 'webm'];
const AUDIO_FORMATS = ['mp3', 'm4a', 'wav', 'flac'];
const AUDIO_QUALITIES = ['320', '256', '192', '128'];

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
  const [queueError, setQueueError] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('clipbox-theme', theme);
  }, [theme]);

  async function refreshFiles() {
    try {
      const res = await fetch('/api/files');
      if (res.ok) setFiles((await res.json()).files || []);
    } catch {
      // Ignore transient polling failures
    }
  }

  async function refreshQueue() {
    try {
      const res = await fetch('/api/queue');
      if (!res.ok) return;
      const next = (await res.json()).jobs || [];
      setJobs((prev) => {
        const hadActive = prev.some((j) => j.status === 'downloading' || j.status === 'merging');
        const hasDoneNow = next.some((j) => j.status === 'done');
        if (hadActive && hasDoneNow) refreshFiles();
        return next;
      });
    } catch {
      // Ignore transient polling failures
    }
  }

  useEffect(() => {
    refreshFiles();
    refreshQueue();
  }, []);

  const hasActiveJobs = jobs.some((j) => ['queued', 'downloading', 'merging'].includes(j.status));

  useEffect(() => {
    if (!hasActiveJobs) return undefined;
    const id = setInterval(refreshQueue, 600);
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
          .map((entry) => ({ url: entry.url, title: entry.title, mode, quality, format }))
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
      refreshQueue();
    } catch (err) {
      setQueueError(err.message);
    }
  }

  async function handleClearFinished() {
    const res = await fetch('/api/queue/clear', { method: 'POST' });
    if (res.ok) setJobs((await res.json()).jobs || []);
  }

  async function handleOpenFolder() {
    await fetch('/api/open-folder', { method: 'POST' });
  }

  async function handleDeleteFile(name) {
    if (!window.confirm(`Delete "${name}" from downloads?`)) return;
    const res = await fetch(`/api/files?name=${encodeURIComponent(name)}`, {
      method: 'DELETE',
    });
    if (res.ok) setFiles((await res.json()).files || []);
  }

  const allSelected =
    info?.is_playlist && info.entries.length > 0 && selectedIds.length === info.entries.length;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[960px] flex-col gap-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-primary text-primary-foreground btn-glow">
            <Download className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">ClipBox</h1>
            <p className="text-sm text-muted-foreground">
              Save public videos and audio locally in one click.
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="default"
          onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </Button>
      </header>

      {/* URL Input */}
      <Card>
        <CardContent className="p-4">
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={handleFetch}>
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="url"
                className="pl-10"
                placeholder="https://youtube.com/watch?v=... or playlist link"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
            </div>
            <Button type="submit" disabled={fetching} className="sm:w-32">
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
          {error && (
            <p className="mt-3 flex items-center gap-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Hero Preview Card */}
      {info && (
        <Card className="overflow-hidden">
          <CardContent className="flex flex-col gap-6 p-6">
            {info.is_playlist ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-secondary text-primary">
                      <ListMusic className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="truncate text-xl font-semibold tracking-tight text-foreground">
                        {info.title}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        Playlist &bull; {info.entry_count} items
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

                <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-[12px] border border-border bg-secondary/60">
                  {info.entries.map((entry) => (
                    <li key={entry.id}>
                      <label className="grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-accent/50">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          checked={selectedIds.includes(entry.id)}
                          onChange={() => toggleEntry(entry.id)}
                        />
                        <span className="truncate text-foreground">{entry.title}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatDuration(entry.duration)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
                {info.thumbnail ? (
                  <img
                    src={info.thumbnail}
                    alt=""
                    className="aspect-video w-full shrink-0 rounded-[12px] border border-border bg-secondary object-cover sm:w-60"
                  />
                ) : (
                  <div className="flex aspect-video w-full shrink-0 items-center justify-center rounded-[12px] border border-border bg-secondary text-muted-foreground sm:w-60">
                    <Film className="h-8 w-8" />
                  </div>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <h2 className="text-2xl font-semibold leading-tight tracking-tight text-foreground">
                    {info.title}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {[info.uploader, formatDuration(info.duration)].filter(Boolean).join(' • ')}
                  </p>
                </div>
              </div>
            )}

            {/* Format / Quality / Queue Controls */}
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-6">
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
                <SelectTrigger aria-label="Quality" className="w-[168px]">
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
                <SelectTrigger aria-label="Format" className="w-[120px]">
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

              <Button type="button" onClick={handleAddToQueue} className="sm:ml-auto">
                <Plus className="h-4 w-4" />
                {info.is_playlist ? `Add ${selectedIds.length} to Queue` : 'Add to Queue'}
              </Button>
            </div>

            {queueError && (
              <p className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {queueError}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Merged Queue & Downloads Tabs */}
      <Card>
        <CardContent className="p-6">
          <Tabs defaultValue="queue">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <TabsList>
                <TabsTrigger value="queue">
                  Queue
                  <span className="rounded-md bg-background/40 px-1.5 py-0.5 text-xs tabular-nums">
                    {jobs.length}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="downloads">
                  Downloads
                  <span className="rounded-md bg-background/40 px-1.5 py-0.5 text-xs tabular-nums">
                    {files.length}
                  </span>
                </TabsTrigger>
              </TabsList>

              <div className="flex items-center gap-2">
                {jobs.some((j) => j.status === 'done' || j.status === 'error') && (
                  <Button variant="outline" onClick={handleClearFinished}>
                    Clear Finished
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
                <div className="flex flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed border-border py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-secondary text-muted-foreground">
                    <Inbox className="h-6 w-6" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    No downloads queued yet — paste a link above to get started.
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-3">
                  {jobs.map((job) => (
                    <li
                      key={job.id}
                      className="flex flex-col gap-3 rounded-[12px] border border-border bg-secondary/50 p-4"
                    >
                      <div className="flex items-center justify-between gap-4">
                        <span className="truncate font-medium text-foreground">{job.title}</span>
                        <span className="shrink-0 rounded-[8px] border border-border bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground">
                          {job.mode === 'audio'
                            ? `${job.quality}k`
                            : job.quality === 'best'
                              ? 'Best'
                              : `${job.quality}p`}{' '}
                          {job.format.toUpperCase()}
                        </span>
                      </div>

                      <Progress
                        value={job.status === 'error' ? 100 : job.percent || 0}
                        indicatorClassName={
                          job.status === 'done'
                            ? 'bg-success'
                            : job.status === 'error'
                              ? 'bg-destructive'
                              : 'bg-primary'
                        }
                      />

                      <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
                        <span
                          className={`font-medium capitalize ${
                            job.status === 'done'
                              ? 'text-success'
                              : job.status === 'error'
                                ? 'text-destructive'
                                : 'text-foreground'
                          }`}
                        >
                          {job.status}
                        </span>
                        <span className="truncate tabular-nums">
                          {job.status === 'downloading' &&
                            [
                              `${job.percent}%`,
                              job.speed,
                              job.eta ? `ETA ${job.eta}` : '',
                            ]
                              .filter(Boolean)
                              .join(' • ')}
                          {job.status === 'done' && job.filename}
                          {job.status === 'error' && job.error}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>

            <TabsContent value="downloads">
              {files.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed border-border py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-secondary text-muted-foreground">
                    <FolderOpen className="h-6 w-6" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Your downloads folder is empty.
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-2">
                  {files.map((file) => (
                    <li
                      key={file.name}
                      className="flex items-center justify-between gap-4 rounded-[12px] border border-border bg-secondary/50 px-4 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Film className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate text-sm font-medium text-foreground">
                          {file.name}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-4">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatSize(file.size)}
                        </span>
                        <Button
                          variant="destructive"
                          onClick={() => handleDeleteFile(file.name)}
                        >
                          <Trash2 className="h-4 w-4" />
                          Delete
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
