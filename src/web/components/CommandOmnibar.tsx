import { FormEvent, useEffect, useRef, useState } from 'react';
import { api, obj, post, rows, str, type Row } from '../client';

export default function CommandOmnibar({
  region,
  onDone,
  onSelect,
  onTrigger,
}: {
  region: string;
  onDone: () => void;
  onSelect: (type: string, id: string) => void;
  onTrigger: (playbook: string) => void;
}) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'auto' | 'mission' | 'note'>('auto');
  const [message, setMessage] = useState('');
  const [results, setResults] = useState<Row[]>([]);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (text.trim().length < 2) {
      setResults([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void api(`/search?q=${encodeURIComponent(text)}`)
        .then(data => {
          if (active) setResults(rows(data));
        })
        .catch(() => {
          if (active) setResults([]);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [text]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setMessage('');
    try {
      const result = obj(await post('/omnibar/dispatch', { text, mode }));
      setText('');
      setResults([]);
      setMessage(result.mode === 'note' ? 'Note captured.' : 'Request sent.');
      onDone();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not send request');
    }
  };

  return (
    <div className="command">
      <form onSubmit={submit}>
        <span className="command-icon" aria-hidden="true">
          /&gt;
        </span>
        <input
          ref={input}
          aria-label="Research or log a note"
          placeholder={`Dispatch a ${region} research mission, search records, or drop in a meeting note…`}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 150)}
          onChange={e => setText(e.target.value)}
        />
        <select aria-label="Command type" value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
          <option value="auto">Auto-detect</option>
          <option value="mission">Research</option>
          <option value="note">Note / lead</option>
        </select>
        <kbd>⌘K</kbd>
        <button className="command-submit" aria-label="Send command">
          ↗
        </button>
      </form>
      {focused && results.length > 0 && (
        <div className="search-results">
          <span className="meta-label">MATCHING RECORDS</span>
          {results.slice(0, 6).map((result, n) => (
            <button
              key={str(result.subject_id, String(n))}
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                onSelect(str(result.subject_type), str(result.subject_id));
                setFocused(false);
                setText('');
              }}
            >
              <span>{str(result.title)}</span>
              <small>{str(result.subject_type)}</small>
            </button>
          ))}
        </div>
      )}
      <div className="command-presets">
        <span>RUN PLAYBOOK</span>
        <button type="button" onClick={() => onTrigger('macroScan')}>
          Scan macro industries ↗
        </button>
        <button type="button" onClick={() => onTrigger('localMarketHunt')}>
          Hunt {region} buyers ↗
        </button>
        <button type="button" onClick={() => onTrigger('eventScout')}>
          Scout local events ↗
        </button>
      </div>
      {message && (
        <div role="status" className="command-message">
          {message}
        </div>
      )}
    </div>
  );
}
