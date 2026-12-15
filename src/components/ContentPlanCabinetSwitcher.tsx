import { Check, ChevronDown, Settings2, PanelsTopLeft, UserPlus } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Cabinet } from './ContentPlanSharing';
import './content-plan-cabinet-switcher.css';

const cabinetName = (cabinet: Cabinet) => cabinet.name.replace(/^Кабинет:\s*/, '') || 'Кабинет';
const roleName = (cabinet: Cabinet) => cabinet.role === 'owner' ? 'Владелец' : 'Редактор';

export function ContentPlanCabinetSwitcher({ cabinets, ownerId, isAdmin, loading, error, onSelect, onRetry, onInvite }: {
  cabinets: Cabinet[];
  ownerId: string;
  isAdmin: boolean;
  loading: boolean;
  error: string;
  onSelect: (id: string) => void;
  onRetry: () => void;
  onInvite?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusAt = useRef<'selected' | 'first' | 'last'>('selected');
  const id = useId();
  const selected = cabinets.find(cabinet => cabinet.id === ownerId);
  const title = selected ? cabinetName(selected) : loading ? 'Загружаем кабинеты…' : 'Выбрать кабинет';

  const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]:not(:disabled), [role="menuitem"]:not(:disabled)') ?? []);
  const close = () => { setOpen(false); trigger.current?.focus(); };

  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    if (active && menu.current?.contains(active) && !(active instanceof HTMLButtonElement && active.disabled)) return;
    const options = items();
    const checked = options.find(option => option.getAttribute('aria-checked') === 'true');
    (focusAt.current === 'last' ? options[options.length - 1] : focusAt.current === 'first' ? options[0] : checked ?? options[0])?.focus();
  }, [open, cabinets, error, loading]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const options = items();
    const index = options.findIndex(option => option === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    options[next]?.focus();
  }

  return <div className="cabinet-switcher" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button className="cabinet-switcher-trigger" type="button" ref={trigger}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      aria-label={selected ? `Выбрать кабинет: ${title}, ${roleName(selected).toLowerCase()}` : title}
      disabled={loading && !selected} title={title}
      onClick={() => { focusAt.current = 'selected'; setOpen(current => !current); }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); focusAt.current = event.key === 'ArrowDown' ? 'first' : 'last'; setOpen(true);
        }
      }}>
      <PanelsTopLeft size={18} aria-hidden="true" />
      <span className="cabinet-switcher-copy"><strong>{title}</strong>
        <small>{selected ? roleName(selected) : 'Контент-план'}</small></span>
      <ChevronDown size={16} className="cabinet-switcher-chevron" aria-hidden="true" />
    </button>
    {open && <div className="cabinet-switcher-menu" ref={menu} role="menu" id={id}
      aria-label="Кабинеты контент-плана" onKeyDown={navigate}>
      <div className="cabinet-switcher-heading">Кабинеты контент-плана</div>
      <div className="cabinet-switcher-options" role="group" aria-label="Доступные кабинеты">
        {cabinets.map(cabinet => <button key={cabinet.id} type="button" role="menuitemradio" tabIndex={-1}
          aria-checked={cabinet.id === ownerId} className="cabinet-switcher-option"
          onClick={() => { onSelect(cabinet.id); close(); }}>
          <span className="cabinet-switcher-mark" aria-hidden="true">{cabinetName(cabinet).slice(0, 1)}</span>
          <span className="cabinet-switcher-copy"><strong>{cabinetName(cabinet)}</strong><small>{roleName(cabinet)}</small></span>
          {cabinet.id === ownerId && <Check size={17} aria-hidden="true" />}
        </button>)}
      </div>
      {error && <div className="cabinet-switcher-error"><p role="alert">{error}</p>
        <button type="button" role="menuitem" tabIndex={-1} disabled={loading} onClick={onRetry}>Повторить загрузку</button>
      </div>}
      {!loading && !error && !cabinets.length && <p className="cabinet-switcher-empty">Доступных кабинетов нет.</p>}
      {isAdmin && selected?.role === 'owner' && <div className="cabinet-switcher-actions">
        {onInvite && <button className="cabinet-switcher-settings" type="button" role="menuitem" tabIndex={-1}
          onClick={() => { setOpen(false); trigger.current?.focus(); onInvite(); }}>
          <UserPlus size={16} aria-hidden="true" />Пригласить человека
        </button>}
        <Link className="cabinet-switcher-settings" to="/account" role="menuitem" tabIndex={-1}
          onClick={() => setOpen(false)}><Settings2 size={16} aria-hidden="true" />Управление доступом</Link>
      </div>}
    </div>}
  </div>;
}
