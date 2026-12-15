import { useEffect, useState } from 'react';
import { apiGet, apiPost, apiDelete } from '../api/client';

export type Cabinet = { id: string; name: string; role: 'owner' | 'editor'; enabled: boolean };
type Member = { id: string; name: string; photo?: string };
export type ContentPlanAccess = { cabinets: Cabinet[]; members: Member[] };
const endpoint = '/api/account/content-plan-access';

export function ContentPlanSharing({ userId, canManage }: { userId: string; canManage: boolean }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [id, setId] = useState('');
  const [candidate, setCandidate] = useState<Member>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!canManage) return;
    let active = true;
    apiGet<ContentPlanAccess>(endpoint).then(data => { if (active) { setMembers(data.members); setReady(true); } })
      .catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [userId, canManage]);

  async function act(operation: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await operation(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось изменить доступ.'); }
    finally { setBusy(false); }
  }

  return <section className="panel profile-sharing">
    <h2>{canManage ? 'Совместный доступ' : 'Мой ID в Socstat'}</h2>
    {canManage && <p>Редактор сможет работать со всеми постами вашего контент-плана: создавать, менять, удалять и публиковать. Подключениями и оплатой управляете вы. Тариф и лимиты генерации общие.</p>}
    <div className="profile-sharing-id"><span>Мой ID</span><code>{userId}</code>
      <button type="button" className="secondary-button" onClick={() => void act(async () => { await navigator.clipboard.writeText(userId); setMessage('ID скопирован'); })}>Скопировать</button>
    </div>
    {canManage && <>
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
    <div className="profile-sharing-members">
      {members.map(member => <div className="profile-sharing-person" key={member.id}>
        {member.photo && <img src={member.photo} alt="" width={36} height={36} />}
        <span><strong>{member.name || 'Пользователь Socstat'}</strong><small>Редактор</small></span>
        <button className="secondary-button" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Отозвать доступ у ${member.name}? Запланированные посты останутся в вашем кабинете.`)) void act(async () => {
            await apiDelete(endpoint + '/members/' + member.id); setMembers(current => current.filter(person => person.id !== member.id)); setMessage('Доступ отозван');
          });
        }}>Отозвать доступ</button>
      </div>)}
      {ready && !members.length && <p>Редакторов пока нет. Попросите человека войти в Socstat и прислать свой ID.</p>}
    </div>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
