import { UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiGet, apiPost, apiDelete } from '../api/client';
import { ContentPlanInviteDialog, type CreatedInvitation } from './ContentPlanInviteDialog';
import { formatInvitationDate } from '../utils/contentPlanInvitation';

export type Cabinet = { id: string; name: string; role: 'owner' | 'editor'; enabled: boolean };
type Member = { id: string; name: string; photo?: string };
export type PendingInvitation = { id: string; createdAt: string; expiresAt: string };
export type ContentPlanAccess = { cabinets: Cabinet[]; members: Member[]; invitations?: PendingInvitation[] };
const endpoint = '/api/account/content-plan-access';

export function ContentPlanSharing({ userId, canManage }: { userId: string; canManage: boolean }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<PendingInvitation[]>([]);
  const [id, setId] = useState('');
  const [candidate, setCandidate] = useState<Member>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    const load = async () => {
      try {
        const data = await apiGet<ContentPlanAccess>(endpoint);
        if (!active) return;
        setMembers(data.members);
        setInvitations(data.invitations ?? []);
        setReady(true);
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Не удалось загрузить совместный доступ.');
      }
    };
    void load();
    window.addEventListener('focus', load);
    const onVisibility = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [userId, canManage]);

  async function act(operation: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await operation(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось изменить доступ.'); }
    finally { setBusy(false); }
  }

  function rememberInvitation(invitation: CreatedInvitation) {
    setInvitations(current => current.some(item => item.id === invitation.id)
      ? current
      : [{ id: invitation.id, createdAt: invitation.createdAt, expiresAt: invitation.expiresAt }, ...current]);
  }

  return <section className="panel profile-sharing">
    <div className="profile-sharing-head">
      <h2>{canManage ? 'Совместный доступ' : 'Мой ID в Socstat'}</h2>
      {canManage && <button className="primary-button profile-sharing-invite-button" type="button" onClick={() => setInviteOpen(true)}>
        <UserPlus size={18} aria-hidden="true" />
        Пригласить человека
      </button>}
    </div>
    {canManage && <p>Редактор сможет работать со всеми постами вашего контент-плана: создавать, менять, удалять и публиковать. Подключениями и оплатой управляете вы. Тариф и лимиты генерации общие.</p>}
    <div className="profile-sharing-id"><span>Мой ID</span><code>{userId}</code>
      <button type="button" className="secondary-button" onClick={() => void act(async () => { await navigator.clipboard.writeText(userId); setMessage('ID скопирован'); })}>Скопировать</button>
    </div>
    {canManage && <>
      {invitations.length > 0 && <div className="profile-sharing-invites">
        <h3>Ожидают принятия</h3>
        <p className="profile-sharing-hint">Ссылка действует семь дней и подходит одному человеку. Отправить её нужно лично.</p>
        {invitations.map(invitation => <div className="profile-sharing-person profile-sharing-invitation" key={invitation.id}>
          <span className="profile-sharing-invitation-icon" aria-hidden="true"><UserPlus size={18} /></span>
          <span>
            <strong>Приглашение редактора</strong>
            <small>Создано {formatInvitationDate(invitation.createdAt)} · действует до {formatInvitationDate(invitation.expiresAt)}</small>
          </span>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => {
            if (window.confirm('Отозвать это приглашение? Ссылка перестанет работать.')) void act(async () => {
              await apiDelete(endpoint + '/invitations/' + invitation.id);
              setInvitations(current => current.filter(item => item.id !== invitation.id));
              setMessage('Приглашение отозвано');
            });
          }}>Отозвать</button>
        </div>)}
      </div>}

      <div className="profile-sharing-members">
        <h3>Редакторы</h3>
        {members.map(member => <div className="profile-sharing-person" key={member.id}>
          {member.photo && <img src={member.photo} alt="" width={36} height={36} />}
          <span><strong>{member.name || 'Пользователь Socstat'}</strong><small>Редактор</small></span>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => {
            if (window.confirm(`Отозвать доступ у ${member.name}? Запланированные посты останутся в вашем кабинете.`)) void act(async () => {
              await apiDelete(endpoint + '/members/' + member.id); setMembers(current => current.filter(person => person.id !== member.id)); setMessage('Доступ отозван');
            });
          }}>Отозвать доступ</button>
        </div>)}
        {ready && !members.length && <p className="profile-sharing-empty">Редакторов пока нет. Пригласите человека по ссылке.</p>}
      </div>

      <div className="profile-sharing-by-id">
        <h3>Добавить по ID</h3>
        <p className="profile-sharing-hint">Дополнительный способ: человек должен войти в Socstat и скопировать ID из своего профиля.</p>
        <form className="profile-sharing-form" onSubmit={event => { event.preventDefault(); void act(async () => {
          const person = await apiGet<Member>(endpoint + '/user/' + encodeURIComponent(id.trim()));
          if (person.id === userId) throw new Error('Вы уже владелец своего кабинета.');
          setCandidate(person);
        }); }}>
          <label htmlFor="content-plan-member-id">ID редактора из его профиля Socstat</label>
          <div><input id="content-plan-member-id" value={id} disabled={busy} placeholder="Вставьте ID пользователя" onChange={event => { setId(event.target.value); setCandidate(undefined); }} />
            <button className="secondary-button" disabled={busy || !id.trim()} type="submit">Найти пользователя</button></div>
        </form>
        {candidate && <div className="profile-sharing-person">
          {candidate.photo && <img src={candidate.photo} alt="" width={36} height={36} />}
          <strong>{candidate.name || 'Пользователь Socstat'}</strong>
          <button type="button" className="primary-button" disabled={busy} onClick={() => void act(async () => {
            const person = await apiPost<Member>(endpoint + '/members', { id: candidate.id });
            setMembers(current => [...current.filter(member => member.id !== person.id), person]);
            setCandidate(undefined); setId(''); setMessage('Редактор добавлен. Ему доступен ваш кабинет в контент-плане.');
          })}>Добавить редактора</button>
        </div>}
      </div>
    </>}
    {message && <p role="status">{message}</p>}
    {canManage && inviteOpen && <ContentPlanInviteDialog
      onClose={() => setInviteOpen(false)}
      onInvitationCreated={rememberInvitation}
    />}
  </section>;
}
