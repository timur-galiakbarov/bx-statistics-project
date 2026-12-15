import { BookmarkPlus, Check, Circle, MoreHorizontal } from 'lucide-react';
import { Button } from '@alfalab/core-components-button';
import { IconButton } from '@alfalab/core-components-icon-button';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiDelete, apiPost } from '../api/client';
import type { SavedGroup } from '../api/types';
import {
  buildTrackSourceRequest,
  getSourceTracking,
  sourceIdentityKey,
  untrackSourcePath,
  type SourceTrackingState,
  type TrackableSource
} from '../utils/sourceTracking';

type AccountChange = () => Promise<void> | void;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatTrackedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU');
}

function refreshAccount(onAccountChange?: AccountChange) {
  void Promise.resolve().then(() => onAccountChange?.()).catch(() => undefined);
}

function useSourceTracking(source: TrackableSource, groups: SavedGroup[], onAccountChange?: AccountChange) {
  const sourceKey = sourceIdentityKey(source.platform, source.externalId, source.handle);
  const trackedInAccount = getSourceTracking(groups, source);
  const [change, setChange] = useState<(SourceTrackingState & { sourceKey: string }) | null>(null);
  const [pendingAction, setPendingAction] = useState<'track' | 'untrack' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const current = change?.sourceKey === sourceKey ? change : trackedInAccount;
  const isSaving = pendingAction !== null;

  useEffect(() => {
    setChange(null);
    setPendingAction(null);
    setError(null);
    setNotice('');
  }, [sourceKey]);

  useEffect(() => {
    if (!change) return;
    if (change.sourceKey !== sourceKey) return;
    if (change.isTracked === trackedInAccount.isTracked && (change.trackedSince ?? '') === (trackedInAccount.trackedSince ?? '')) {
      setChange(null);
    }
  }, [change, sourceKey, trackedInAccount.isTracked, trackedInAccount.trackedSince]);

  const track = async () => {
    if (isSaving) return false;
    setPendingAction('track');
    setError(null);
    try {
      const saved = await apiPost<SavedGroup>('/api/account/groups/track', buildTrackSourceRequest(source));
      setChange({ sourceKey, isTracked: saved.isTracked, trackedSince: saved.trackedSince });
      setNotice(`«${source.name}» добавлен в отслеживаемые.`);
      refreshAccount(onAccountChange);
      return true;
    } catch (caught) {
      setError(errorMessage(caught, 'Не удалось добавить источник.'));
      return false;
    } finally {
      setPendingAction(null);
    }
  };

  const untrack = async () => {
    if (isSaving) return false;
    setPendingAction('untrack');
    setError(null);
    try {
      await apiDelete(untrackSourcePath(source));
      setChange({ sourceKey, isTracked: false });
      setNotice(`«${source.name}» убран из отслеживаемых.`);
      refreshAccount(onAccountChange);
      return true;
    } catch (caught) {
      setError(errorMessage(caught, 'Не удалось убрать источник из отслеживаемых.'));
      return false;
    } finally {
      setPendingAction(null);
    }
  };

  return { current, pendingAction, isSaving, error, notice, track, untrack };
}

type SourceTrackingProps = {
  source: TrackableSource;
  groups: SavedGroup[];
  onAccountChange?: AccountChange;
};

export function SourceTrackingControl({ source, groups, onAccountChange }: SourceTrackingProps) {
  const { current, pendingAction, isSaving, error, notice, track, untrack } = useSourceTracking(source, groups, onAccountChange);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<'add' | 'remove' | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const trackedSince = current.trackedSince ? formatTrackedDate(current.trackedSince) : '';

  useEffect(() => {
    if (!focusRequest) return;
    const target = pendingFocus.current === 'remove'
      ? actionsRef.current?.querySelector<HTMLButtonElement>('button')
      : actionsRef.current?.querySelector<HTMLAnchorElement>('a');
    target?.focus();
    pendingFocus.current = null;
  }, [focusRequest]);

  const handleTrack = async () => {
    pendingFocus.current = 'add';
    if (await track()) setFocusRequest((value) => value + 1);
    else pendingFocus.current = null;
  };

  const handleUntrack = async () => {
    pendingFocus.current = 'remove';
    if (await untrack()) setFocusRequest((value) => value + 1);
    else pendingFocus.current = null;
  };

  const remove = () => {
    if (menuRef.current) menuRef.current.open = false;
    if (!window.confirm(`Убрать «${source.name}» из отслеживаемых? Источник пропадёт из сводки на дашборде. Добавить его снова можно в любой момент.`)) return;
    void handleUntrack();
  };

  return <div className="source-tracking">
    <div className="source-tracking-info">
      {current.isTracked
        ? <Check aria-hidden="true" className="source-tracking-icon is-tracked" size={17} />
        : <Circle aria-hidden="true" className="source-tracking-icon" size={15} />}
      <div className="source-tracking-copy">
        <span aria-live="polite" className="source-tracking-status">
          {pendingAction === 'track'
            ? 'Добавляем источник…'
            : pendingAction === 'untrack'
              ? 'Убираем из отслеживаемых…'
              : current.isTracked
                ? `Отслеживается${trackedSince ? ` с ${trackedSince}` : ''}`
                : 'Не отслеживается'}
        </span>
        <span className="source-tracking-note">
          {current.isTracked ? 'Источник есть в сводке на дашборде.' : 'Добавьте источник, чтобы видеть его в сводке на дашборде.'}
        </span>
      </div>
    </div>
    <div className="source-tracking-actions" ref={actionsRef}>
      {current.isTracked
        ? <>
          <Link className="source-tracking-link" to="/dashboard">Открыть дашборд</Link>
          <details className="source-tracking-menu" ref={menuRef}>
            <summary aria-label="Действия с источником" title="Действия с источником"><MoreHorizontal size={18} /></summary>
            <div className="source-tracking-menu-list">
              <button disabled={isSaving} type="button" onClick={remove}>{isSaving ? 'Убираем…' : 'Убрать из отслеживаемых'}</button>
            </div>
          </details>
        </>
        : <Button client="desktop" leftAddons={<BookmarkPlus size={16} />} loading={isSaving} onClick={() => void handleTrack()} size={40} type="button" view="secondary">Отслеживать</Button>}
    </div>
    {error && <div className="source-tracking-error" role="alert">{error}</div>}
    {notice && <span className="source-tracking-sr-only" role="status">{notice}</span>}
  </div>;
}

export function QuickSourceTrackingButton({ source, groups, onAccountChange, onError }: SourceTrackingProps & {
  onError?: (message: string | null) => void;
}) {
  const { current, isSaving, error, notice, track } = useSourceTracking(source, groups, onAccountChange);
  const label = current.isTracked ? `Уже отслеживается: ${source.name}` : `Отслеживать «${source.name}»`;

  useEffect(() => {
    onError?.(error);
    return () => onError?.(null);
  }, [error, onError]);

  return <span className="analytics-quick-track">
    <IconButton
      aria-label={label}
      disabled={current.isTracked}
      icon={current.isTracked ? Check : BookmarkPlus}
      loading={isSaving}
      onClick={() => void track()}
      size={40}
      title={label}
      view={current.isTracked ? 'transparent' : 'secondary'}
    />
    {notice && <span className="source-tracking-sr-only" role="status">{notice}</span>}
    {error && <span className="source-tracking-sr-only" role="alert">{error}</span>}
  </span>;
}
