import { FormEvent, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, post, rows, str } from '../client';
import Drawer from './Drawer';

export interface CopilotContextTarget {
  subject_type?: 'company' | 'industry';
  subject_id?: string;
  label?: string;
  initialPrompt?: string;
}

export default function CopilotDrawer({
  focus,
  onClose,
}: {
  focus?: CopilotContextTarget | null;
  onClose: () => void;
}) {
  const threadKey = focus?.subject_id ? `${focus.subject_type}:${focus.subject_id}` : 'default';
  const [question, setQuestion] = useState(focus?.initialPrompt ?? '');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (focus?.initialPrompt) setQuestion(focus.initialPrompt);
  }, [focus?.initialPrompt, focus?.subject_id]);

  const messages = useQuery({
    queryKey: ['copilot-messages', threadKey],
    queryFn: () => api(`/copilot/messages?thread_key=${encodeURIComponent(threadKey)}`),
    refetchInterval: 2500,
  });

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await post('/copilot/ask', {
        text: question,
        thread_key: threadKey,
        ...(focus?.subject_type && focus?.subject_id
          ? { subject_type: focus.subject_type, subject_id: focus.subject_id }
          : {}),
      });
      setQuestion('');
      setFeedback('Question dispatched to Claude. Response will stream into this thread.');
      void messages.refetch();
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'Could not send question');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer title="Ask Scope" onClose={onClose}>
      <p className="drawer-intro">
        {focus?.label
          ? `Adversarial challenge & Q&A scoped to ${focus.label}.`
          : 'Explore a market thesis, challenge an assumption, or ask who to approach next.'}
      </p>
      {rows(messages.data).map((message, n) => {
        const isUser = str(message.role) === 'user';
        return (
          <div className={`answer ${isUser ? 'is-user' : ''}`} key={str(message.id, String(n))}>
            <span className="meta-label">{isUser ? 'YOU' : 'SCOPE · CLAUDE'}</span>
            <p>{str(message.content_md)}</p>
          </div>
        );
      })}
      <form onSubmit={ask}>
        <label>
          Your question
          <textarea
            rows={4}
            value={question}
            onChange={e => setQuestion(e.target.value)}
            required
            placeholder="Why might this buyer refuse to pay, or what is the fastest local path to a conversation?"
          />
        </label>
        <button className="primary" disabled={busy}>
          {busy ? 'Sending…' : 'Ask Scope'}
        </button>
      </form>
      {feedback && <p role="status">{feedback}</p>}
    </Drawer>
  );
}
