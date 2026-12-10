import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { activeCues, formatTime, timestamp, type Cue, type SubtitleTrack } from './subtitles';
import { correctTiming, exportSrt } from './subtitleEditing';

const pageSize = 500;

function openingCueIndex(cues: Cue[], mediaTime: number, delay: number): number {
  const active = activeCues(cues, mediaTime, delay).at(-1);
  if (active) return cues.indexOf(active);

  const subtitleTime = mediaTime - delay / 1000;
  const upcoming = cues.findIndex(cue => cue.start > subtitleTime);
  return upcoming >= 0 ? upcoming : cues.length - 1;
}

export default function SubtitleBrowser({ track, openingTime, mediaTime, duration, delay, onSeek, onChange, onDelay, onExport }: {
  track?: SubtitleTrack;
  openingTime: number;
  mediaTime: number;
  duration: number;
  delay: number;
  onSeek: (time: number) => void;
  onChange: (cues: Cue[]) => void;
  onDelay: (ms: number) => void;
  onExport: (content: string) => void;
}) {
  const [selected, setSelected] = useState(() => openingCueIndex(track?.cues ?? [], openingTime, delay));
  const [requestedPage, setPage] = useState(() => Math.max(0, Math.floor(selected / pageSize)));
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(-1);
  const [text, setText] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [error, setError] = useState('');
  const [anchor, setAnchor] = useState<{ subtitle: number; media: number } | null>(null);
  const cueTable = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLTableRowElement>(null);
  const cues = track?.cues;
  const matches = useMemo(() => {
    const search = query.toLowerCase();
    return (cues ?? []).map((cue, index) => ({ cue, index }))
      .filter(({ cue }) => cue.text.toLowerCase().includes(search));
  }, [cues, query]);

  useLayoutEffect(() => {
    const table = cueTable.current;
    const row = selectedRow.current;
    if (!table || !row) return;

    const bounds = row.getBoundingClientRect();
    table.scrollTop += bounds.top - table.getBoundingClientRect().top - (table.clientHeight - bounds.height) / 2;
  }, []);

  if (!track) return <div className="modal-body">Open a subtitle file to browse and edit its cues.</div>;

  const cue = track.cues[selected];
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const page = Math.min(requestedPage, lastPage);
  const pageStart = page * pageSize;
  const pageEnd = Math.min(pageStart + pageSize, matches.length);
  const timeInput = (value: string) => value.includes(':') ? timestamp(value) : Number(value);
  const changePage = (nextPage: number) => {
    setPage(nextPage);
    if (cueTable.current) cueTable.current.scrollTop = 0;
  };

  return <div className="subtitle-browser">
    <div className="browser-toolbar">
      <input aria-label="Search subtitle text" placeholder="Search subtitle text" value={query} onChange={event => {
        setQuery(event.target.value);
        changePage(0);
      }}/>
      <span>{track.cues.length} cues</span>
      <button onClick={() => onExport(exportSrt(track.cues, delay))}>Save SRT…</button>
    </div>
    <div className="cue-table" ref={cueTable}>
      <table>
        <thead><tr><th>#</th><th>Start</th><th>End</th><th>Subtitle</th></tr></thead>
        <tbody>
          {matches.slice(pageStart, pageEnd).map(({ cue, index }) => <tr
            key={index}
            ref={index === selected ? selectedRow : undefined}
            tabIndex={0}
            aria-selected={index === selected}
            className={index === selected ? 'selected' : ''}
            onClick={() => setSelected(index)}
            onDoubleClick={() => onSeek(cue.start + delay / 1000)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                setSelected(index);
                onSeek(cue.start + delay / 1000);
              }
            }}
          >
            <td>{index + 1}</td><td>{cue.start.toFixed(3)}</td><td>{cue.end.toFixed(3)}</td><td dir="auto">{cue.text}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {matches.length > pageSize && <div className="browser-actions">
      <button disabled={page === 0} onClick={() => changePage(page - 1)}>Previous lines</button>
      <span>{pageStart + 1}–{pageEnd} of {matches.length}</span>
      <button disabled={pageEnd === matches.length} onClick={() => changePage(page + 1)}>Next lines</button>
    </div>}
    <div className="browser-actions">
      <button disabled={!cue} onClick={() => onSeek(cue.start + delay / 1000)}>Seek to line</button>
      <button disabled={!cue} onClick={() => onDelay(Math.round((mediaTime - cue.start) * 1000))}>Sync this line to now</button>
      <button disabled={!cue} onClick={() => {
        setEditing(selected);
        setText(cue.text);
        setStart(cue.start.toFixed(3));
        setEnd(cue.end.toFixed(3));
      }}>Edit line…</button>
    </div>
    <div className="subtitle-media-position">
      <label>Media position: {mediaTime.toFixed(3)} s<input aria-label="Subtitle browser media position" type="range" min="0" max={Number.isFinite(duration) ? duration : 0} step="0.001" value={mediaTime} onChange={event => onSeek(+event.target.value)}/></label>
      <div className="row">
        <button onClick={() => onSeek(mediaTime - 1)}>−1 s</button>
        <button aria-label="Back 0.1 seconds" onClick={() => onSeek(mediaTime - .1)}>−0.1 s</button>
        <button aria-label="Forward 0.1 seconds" onClick={() => onSeek(mediaTime + .1)}>+0.1 s</button>
        <button onClick={() => onSeek(mediaTime + 1)}>+1 s</button>
      </div>
    </div>
    <div className="drift-controls">
      <strong>Two-point synchronization</strong>
      <p className="hint">Select the line currently spoken and capture the first point. Seek ahead, select another spoken line, then apply the second point to correct timing drift.</p>
      <div className="row">
        <button disabled={!cue} onClick={() => {
          setAnchor({ subtitle: cue.start, media: mediaTime });
          setError('');
        }}>Capture first point</button>
        <button disabled={!cue || !anchor} onClick={() => {
          try {
            onChange(correctTiming(track.cues, anchor!, { subtitle: cue.start, media: mediaTime }));
            onDelay(0);
            setAnchor(null);
            setError('');
          } catch (error) {
            setError(String(error));
          }
        }}>Apply second point</button>
        {anchor && <small>{formatTime(anchor.subtitle)} → {formatTime(anchor.media)}</small>}
      </div>
    </div>
    {editing >= 0 && <div className="cue-editor">
      <div className="row">
        <label>Start (seconds)<input aria-label="Cue start" value={start} onChange={event => setStart(event.target.value)}/></label>
        <label>End (seconds)<input aria-label="Cue end" value={end} onChange={event => setEnd(event.target.value)}/></label>
      </div>
      <textarea aria-label="Cue text" dir="auto" value={text} onChange={event => setText(event.target.value)}/>
      <div className="row">
        <button onClick={() => {
          const cueStart = timeInput(start);
          const cueEnd = timeInput(end);
          if (!Number.isFinite(cueStart) || !Number.isFinite(cueEnd) || cueEnd <= cueStart) {
            setError('End must be after start.');
            return;
          }
          onChange(track.cues.map((cue, index) => index === editing ? { start: cueStart, end: cueEnd, text } : cue)
            .sort((a, b) => a.start - b.start));
          setEditing(-1);
          setError('');
        }}>Apply edit</button>
        <button onClick={() => setEditing(-1)}>Cancel</button>
      </div>
      <p className="hint">Edits use text rendering. Save SRT to keep the edited subtitle file.</p>
    </div>}
    {error && <p role="alert" className="hint warning">{error}</p>}
    <p className="hint browser-footer">Double-click a row to seek.</p>
  </div>;
}
