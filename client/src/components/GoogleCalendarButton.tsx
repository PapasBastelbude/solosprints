import { useState } from 'react';
import { Calendar, Download, Send } from 'lucide-react';
import type { RecurrenceRule } from '@solo-sprints/shared';
import { api } from '../api/client.js';

interface Props {
  title: string;
  startIso: string;
  durationMinutes?: number;
  description?: string | null;
  recurrence?: RecurrenceRule | null;
  icsDownloadUrl?: string;
  hasGoogleConnected?: boolean;
  compact?: boolean;
}

export function GoogleCalendarButton({
  title,
  startIso,
  durationMinutes = 15,
  description,
  recurrence,
  icsDownloadUrl,
  hasGoogleConnected,
  compact,
}: Props) {
  const [pushing, setPushing] = useState(false);
  const [pushedMsg, setPushedMsg] = useState<string | null>(null);

  const openGoogleQuickAdd = async () => {
    const { url } = await api.getGoogleCalendarLink({
      title,
      startIso,
      durationMinutes,
      description,
      recurrence,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handlePushDirect = async () => {
    setPushing(true);
    setPushedMsg(null);
    try {
      await api.pushGoogleEvent({
        title,
        startIso,
        durationMinutes,
        description,
        recurrence,
      });
      setPushedMsg('OK');
    } catch {
      setPushedMsg('Err');
    } finally {
      setPushing(false);
    }
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={openGoogleQuickAdd}
        title="Google Calendar"
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
      >
        <Calendar className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
        {!compact && <span>Google Kalender</span>}
      </button>

      {icsDownloadUrl && (
        <a
          href={icsDownloadUrl}
          download
          title=".ics"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <Download className="h-3.5 w-3.5" />
          <span>.ics</span>
        </a>
      )}

      {hasGoogleConnected && (
        <button
          type="button"
          onClick={handlePushDirect}
          disabled={pushing}
          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{pushedMsg || 'Push'}</span>
        </button>
      )}
    </div>
  );
}
