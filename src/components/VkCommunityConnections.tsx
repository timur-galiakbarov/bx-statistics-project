import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiDelete, apiGet, apiPost } from '../api/client';

type Group = { id: string; name: string; admin: boolean; connected: boolean; reconnect: boolean };
type List = { ready: boolean; unavailable: boolean; groups: Group[] };
const path = '/api/account/vk-communities';
const outcomes: Record<string, string> = {
  connected: 'Сообщества подключены. Обновите отчёт, чтобы запросить статистику.',
  partial: 'VK подтвердил часть подключений. Проверьте статусы в списке.',
  expired: 'Срок подтверждения истёк. Выберите сообщества ещё раз.',
  cancelled: 'Вы отменили подключение в VK.',
  failed: 'Не удалось получить ключи сообществ. Проверьте права администратора и повторите попытку.'
};

export function VkCommunityConnections() {
  const [params, setParams] = useSearchParams();
  const result = params.get('communities');
  const [open, setOpen] = useState(!!result);
  const [notice, setNotice] = useState(() => outcomes[result ?? ''] ?? '');
  const [data, setData] = useState<List>();
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!result) return;
    const clean = new URLSearchParams(params);
    clean.delete('communities');
    setParams(clean, { replace: true });
  }, [result, params, setParams]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setBusy(true);
    apiGet<List>(path).then(value => {
      if (active) { setData(value); setSelected([]); }
    }).catch(() => {
      if (active) setNotice('Не удалось загрузить сообщества. Обновите список.');
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [open, revision]);

  const visible = (data?.groups ?? []).filter(group =>
    (group.name + ' ' + group.id).toLowerCase().includes(query.trim().toLowerCase()));
  const available = (group: Group) => group.admin && (!group.connected || group.reconnect);
  const candidates = visible.filter(available).map(group => group.id);
  const all = candidates.every(id => selected.includes(id));

  async function connect() {
    setBusy(true);
    try {
      const { url } = await apiPost<{ url: string }>(path + '/start', { ids: selected });
      window.location.assign(url);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось открыть VK.');
      setBusy(false);
    }
  }

  async function disconnect(group: Group) {
    if (!window.confirm('Отключить «' + group.name + '»? Socstat удалит сохранённый ключ. Отозвать его можно в настройках VK.')) return;
    setBusy(true);
    try {
      await apiDelete(path + '/' + group.id);
      setSelected(ids => ids.filter(id => id !== group.id));
      setData(current => current && ({ ...current, groups: current.groups.map(item =>
        item.id === group.id ? { ...item, connected: false, reconnect: false } : item) }));
      setNotice('Ключ удалён из Socstat.');
    } catch { setNotice('Не удалось отключить сообщество. Попробуйте ещё раз.'); }
    finally { setBusy(false); }
  }

  return <section className="panel profile-history vk-connections">
    <div className="vk-connect-actions">
      <h2>Подключение сообществ VK</h2>
      <button className="secondary-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Свернуть' : 'Выбрать сообщества'}
      </button>
    </div>
    <p>Закрытый тест. Для расширенной статистики Socstat будет использовать отдельный ключ каждого выбранного сообщества. Подключение не добавляет сообщества на главную.</p>
    {open && <>
      {notice && <div role="status">{notice}</div>}
      {busy && <div role="status">Подождите…</div>}
      {data && !data.ready && <div role="alert">Подключение временно недоступно. Проверьте настройки сервера.</div>}
      {data?.unavailable && <div role="alert">VK не вернул список администрируемых сообществ. Сохранённые подключения можно отключить.</div>}
      <div className="vk-connect-actions">
        <input type="search" aria-label="Поиск по названию или ID" placeholder="Название или ID" value={query} onChange={event => setQuery(event.target.value)} />
        <button className="secondary-button" disabled={busy} onClick={() => { setNotice(''); setRevision(n => n + 1); }}>Обновить список</button>
      </div>
      {data && <>
        <div className="vk-connect-list">
          {visible.map(group => <div key={group.id} className="vk-connect-row">
            <label>
              <input type="checkbox" disabled={busy || !data.ready || !available(group)} checked={selected.includes(group.id)}
                onChange={() => setSelected(ids => ids.includes(group.id) ? ids.filter(id => id !== group.id) : [...ids, group.id])} />
              <span>{group.name}<small>ID {group.id} · {group.reconnect ? 'Подключите заново' : group.connected ? 'Ключ сохранён' : 'Не подключено'}</small></span>
            </label>
            {group.connected && <button className="secondary-button" disabled={busy} onClick={() => void disconnect(group)}>Отключить</button>}
          </div>)}
          {!visible.length && !data.unavailable && <p>{query ? 'Совпадений нет.' : 'Нет сообществ, где вы администратор.'}</p>}
        </div>
        <div className="vk-connect-actions">
          <button className="secondary-button" disabled={busy || !data.ready || !candidates.length}
            onClick={() => setSelected(ids => all ? ids.filter(id => !candidates.includes(id)) : [...new Set([...ids, ...candidates])])}>
            {all && candidates.length ? 'Снять выбор' : query ? 'Выбрать найденные' : 'Выбрать все'}
          </button>
          <button className="primary-button" disabled={busy || !data.ready || !selected.length} onClick={() => void connect()}>
            Подключить через VK ({selected.length})
          </button>
        </div>
      </>}
    </>}
  </section>;
}
