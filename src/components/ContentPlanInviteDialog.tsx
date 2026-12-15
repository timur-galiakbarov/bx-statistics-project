import { Check, Copy, ExternalLink, LoaderCircle, MessageCircle, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { apiPost } from '../api/client';
import {
  VK_MESSAGES_URL,
  formatInvitationDate,
  telegramShareUrl
} from '../utils/contentPlanInvitation';
import './contentPlanInvite.css';

export type CreatedInvitation = {
  id: string;
  role: 'editor';
  url: string;
  createdAt: string;
  expiresAt: string;
  message: string;
};

type Props = {
  onClose: () => void;
  onInvitationCreated?: (invitation: CreatedInvitation) => void;
};

export function ContentPlanInviteDialog({ onClose, onInvitationCreated }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const started = useRef(false);
  const onInvitationCreatedRef = useRef(onInvitationCreated);
  onInvitationCreatedRef.current = onInvitationCreated;
  const [invite, setInvite] = useState<CreatedInvitation>();
  const [creating, setCreating] = useState(true);
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [vkOpen, setVkOpen] = useState(false);
  const [vkBusy, setVkBusy] = useState(false);

  const create = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    setCreating(true);
    setError('');
    try {
      const created = await apiPost<CreatedInvitation>('/api/account/content-plan-access/invitations');
      if (!alive.current) return;
      setInvite(created);
      onInvitationCreatedRef.current?.(created);
    } catch (reason) {
      started.current = false;
      if (alive.current) setError(reason instanceof Error ? reason.message : 'Не удалось создать приглашение.');
    } finally {
      if (alive.current) setCreating(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      alive.current = false;
      document.body.style.overflow = previousOverflow;
      // Не закрываем диалог здесь: close() вызывает onClose, а в StrictMode
      // пробный unmount эффекта увёл бы родителя с открытого окна.
    };
  }, []);

  useEffect(() => {
    void create();
  }, [create]);

  function requestClose() {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    else onClose();
  }

  function closeFromBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (
      event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom
    ) {
      requestClose();
    }
  }

  async function copyMessage(text: string, success: string) {
    setCopyStatus('');
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(success);
    } catch {
      setCopyStatus('Не удалось скопировать. Выделите текст приглашения и скопируйте его вручную.');
    }
  }

  async function copyAndOpenVk() {
    if (!invite || vkBusy) return;
    setCopyStatus('');
    setVkBusy(true);
    // Новую вкладку открываем сразу, пока браузер считает действие пользовательским.
    const popup = window.open('', '_blank');
    try {
      await navigator.clipboard.writeText(invite.message);
      setCopyStatus('Текст скопирован. Откройте сообщения ВК и вставьте его выбранному человеку.');
      if (popup) {
        popup.opener = null;
        popup.location.href = VK_MESSAGES_URL;
      } else {
        window.open(VK_MESSAGES_URL, '_blank', 'noopener,noreferrer');
      }
    } catch {
      popup?.close();
      setCopyStatus('Не удалось скопировать. Выделите текст приглашения и скопируйте его вручную.');
    } finally {
      setVkBusy(false);
    }
  }

  return <dialog
    className="invite-dialog"
    ref={dialogRef}
    aria-labelledby="invite-dialog-title"
    aria-describedby="invite-dialog-description"
    onClose={onClose}
    onMouseDown={closeFromBackdrop}
  >
    <div className="invite-dialog-card">
      <div className="invite-dialog-head">
        <div>
          <p className="invite-dialog-kicker">Совместный доступ</p>
          <h2 id="invite-dialog-title" ref={headingRef} tabIndex={-1}>Пригласить редактора</h2>
        </div>
        <button type="button" className="invite-dialog-close" aria-label="Закрыть окно приглашения" onClick={requestClose}>
          <X size={19} aria-hidden="true" />
        </button>
      </div>

      <p className="invite-dialog-description" id="invite-dialog-description">
        Редактор сможет работать со всеми постами вашего контент-плана: создавать, редактировать,
        планировать и публиковать. Подключениями и оплатой управляете вы. Тариф и лимиты генерации общие.
      </p>

      {creating && !invite && <p className="invite-dialog-status" role="status">
        <LoaderCircle size={17} className="spin" aria-hidden="true" />
        Создаём отдельную ссылку…
      </p>}

      {error && !invite && <div className="invite-dialog-error" role="alert">
        <p>{error}</p>
        <button type="button" className="secondary-button" onClick={() => void create()}>Повторить</button>
      </div>}

      {invite && <>
        <div className="invite-dialog-message-block">
          <div className="invite-dialog-message-head">
            <strong>Готовое сообщение</strong>
            <span>Действует до {formatInvitationDate(invite.expiresAt)}</span>
          </div>
          <p className="invite-dialog-message" aria-label="Текст приглашения">{invite.message}</p>
        </div>

        <div className="invite-dialog-send">
          <h3>Как отправить</h3>
          <div className="invite-dialog-actions">
            <button
              type="button"
              className="invite-send-button"
              aria-expanded={vkOpen}
              aria-controls="invite-vk-help"
              onClick={() => setVkOpen((open) => !open)}
            >
              <img src="/vk-network-logo.png" alt="" width={20} height={20} />
              ВКонтакте
            </button>
            <a
              className="invite-send-button"
              href={telegramShareUrl(invite.message, invite.url)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <img src="/telegram-logo.svg" alt="" width={20} height={20} />
              Telegram
            </a>
            <button
              type="button"
              className="invite-send-button"
              onClick={() => void copyMessage(invite.message, 'Текст приглашения скопирован.')}
            >
              <Copy size={19} aria-hidden="true" />
              Скопировать приглашение
            </button>
          </div>

          {vkOpen && <div className="invite-vk-help" id="invite-vk-help">
            <div>
              <strong>Личное сообщение во ВКонтакте</strong>
              <p>
                ВКонтакте не принимает личные сообщения от сайта за вас. Скопируйте текст,
                откройте сообщения ВК, выберите человека и вставьте текст — отправится только то,
                что вы подтвердите сами.
              </p>
            </div>
            <button
              type="button"
              className="secondary-button invite-vk-fallback"
              disabled={vkBusy}
              onClick={() => void copyAndOpenVk()}
            >
              {vkBusy ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <MessageCircle size={17} aria-hidden="true" />}
              Скопировать текст и открыть сообщения ВК
              <ExternalLink size={15} aria-hidden="true" />
            </button>
          </div>}

          <p className="invite-dialog-hint">
            Telegram откроет выбор чата и подтверждение отправки. Socstat не получает подтверждения
            от соцсети, поэтому не показывает результат отправки.
          </p>
        </div>
      </>}

      {copyStatus && <p className="invite-dialog-copy-status" role="status">
        {copyStatus.includes('скопирован') ? <Check size={16} aria-hidden="true" /> : null}
        {copyStatus}
      </p>}

      <p className="invite-dialog-footnote">
        Ссылка показывается только в этом окне. Если закрыть окно, приглашение останется в профиле,
        но эту ссылку уже нельзя будет открыть снова — при необходимости создайте новое приглашение.
      </p>
    </div>
  </dialog>;
}
