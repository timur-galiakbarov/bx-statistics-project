import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, GripVertical, ImagePlus, Trash2, ZoomIn } from 'lucide-react';
import { movePostPhoto, photoDropTarget, reorderPostPhoto, type PostPhoto } from '../../utils/contentPlanPhotos';

import { PostPhotoViewer } from './PostPhotoCarousel';

type Drop = { id: string; side: 'before' | 'after' } | null;
type Drag = { id: string; x: number; y: number; target: Drop };
type Gesture = { id: string; pointer: number; startX: number; startY: number; active: boolean; handle: HTMLButtonElement; x: number; y: number; scrollParent: HTMLElement | null };

export function PostPhotoOrder({ photos, disabled, onChange }: {
  photos: PostPhoto[]; disabled: boolean; onChange: (photos: PostPhoto[]) => void;
}) {
  const helpId = useId();
  const list = useRef<HTMLOListElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const scrollFrame = useRef<number>();
  const [viewerId, setViewerId] = useState<string>();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const photoIds = photos.map(photo => photo.id).join('\0');

  function release() {
    const current = gesture.current;
    gesture.current = null;
    if (scrollFrame.current !== undefined) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = undefined;
    if (current?.handle.hasPointerCapture(current.pointer)) current.handle.releasePointerCapture(current.pointer);
  }
  function cancel() { release(); setDrag(null); }

  useEffect(() => {
    cancel();
  }, [disabled, photoIds]);
  useEffect(() => () => release(), []);
  useEffect(() => {
    if (!drag) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      cancel(); setAnnouncement('Перемещение отменено.');
    };
    const blur = () => cancel();
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', keydown, true); window.removeEventListener('blur', blur); };
  }, [Boolean(drag)]);

  function targetAt(x: number, y: number): Drop {
    const root = list.current;
    if (!root) return null;
    const scrollBounds = gesture.current?.scrollParent?.getBoundingClientRect();
    if (scrollBounds && (y < scrollBounds.top || y > scrollBounds.bottom || x < scrollBounds.left || x > scrollBounds.right)) return null;
    const bounds = root.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    return photoDropTarget(Array.from(root.querySelectorAll<HTMLElement>('[data-photo-id]')).map(element => {
      const rect = element.getBoundingClientRect();
      return { id: element.dataset.photoId!, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    }), x, y);
  }
  function scrollDuringDrag() {
    const current = gesture.current;
    if (!current?.active || !current.scrollParent) { scrollFrame.current = undefined; return; }
    const bounds = current.scrollParent.getBoundingClientRect();
    const delta = current.y < bounds.top + 36 ? -8 : current.y > bounds.bottom - 36 ? 8 : 0;
    if (delta && current.x >= bounds.left && current.x <= bounds.right) {
      const previous = current.scrollParent.scrollTop;
      current.scrollParent.scrollTop += delta;
      if (current.scrollParent.scrollTop !== previous) {
        setDrag({ id: current.id, x: current.x, y: current.y, target: targetAt(current.x, current.y) });
      }
    }
    scrollFrame.current = requestAnimationFrame(scrollDuringDrag);
  }
  function scrollParent() {
    let element = list.current?.parentElement;
    while (element) {
      if (/(auto|scroll)/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) return element;
      element = element.parentElement;
    }
    return null;
  }
  function start(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (disabled || photos.length < 2 || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { id, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, handle: event.currentTarget, x: event.clientX, y: event.clientY, scrollParent: scrollParent() };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (!current.active && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 6) return;
    current.active = true;
    current.x = event.clientX; current.y = event.clientY;
    if (scrollFrame.current === undefined) scrollFrame.current = requestAnimationFrame(scrollDuringDrag);
    event.preventDefault();
    setDrag({ id: current.id, x: event.clientX, y: event.clientY, target: targetAt(event.clientX, event.clientY) });
  }
  function drop(event: PointerEvent<HTMLButtonElement>) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    const target = current.active && !disabled ? targetAt(event.clientX, event.clientY) : null;
    cancel();
    if (!target) return;
    const next = reorderPostPhoto(photos, current.id, target.id, target.side);
    if (next === photos) return;
    onChange(next);
    setAnnouncement(`Фото перемещено на позицию ${next.findIndex(photo => photo.id === current.id) + 1} из ${next.length}.`);
  }
  const draggedPhoto = photos.find(photo => photo.id === drag?.id);
  return <>
    <p className="cp-photo-order-help" id={helpId}>Нажмите на фото, чтобы рассмотреть. Для смены порядка используйте ручку или стрелки.</p>
    <ol className={'cp-photo-order' + (drag ? ' is-sorting' : '')} aria-label="Порядок фото" ref={list}>
      {photos.map((photo, index) => <li key={photo.id} data-photo-id={photo.id}
        className={drag?.id === photo.id ? 'is-dragging' : ''}
        data-drop-side={drag?.target?.id === photo.id && drag.id !== photo.id ? drag.target.side : undefined}>
        <button type="button" className="cp-photo-open" aria-label={`Открыть фото ${index + 1} крупно`}
          onClick={() => setViewerId(photo.id)}>
          {photo.url ? <img src={photo.url} alt={`Кадр ${index + 1}`} draggable={false} referrerPolicy="no-referrer" /> : <ImagePlus size={32} />}
          <span className="cp-photo-open-hint"><ZoomIn size={16} /> Открыть</span>
        </button>
        <span>Фото {index + 1}</span>
        <button className="cp-photo-drag-handle" type="button" disabled={disabled || photos.length < 2}
          aria-label={`Перетащить фото ${index + 1}`} aria-describedby={helpId}
          onPointerDown={event => start(event, photo.id)} onPointerMove={move} onPointerUp={drop}
          onPointerCancel={cancel} onLostPointerCapture={cancel}
          onKeyDown={event => {
            if (disabled || gesture.current) return;
            const offset = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
            if (!offset) return;
            event.preventDefault(); event.stopPropagation();
            const next = movePostPhoto(photos, index, offset);
            if (next !== photos) onChange(next);
          }}>
          <GripVertical size={18} aria-hidden="true" />
        </button>
        <button className="cp-icon-button" type="button" disabled={disabled || index === 0} aria-label={`Переместить фото ${index + 1} раньше`}
          onClick={() => onChange(movePostPhoto(photos, index, -1))}><ChevronLeft size={16} /></button>
        <button className="cp-icon-button" type="button" disabled={disabled || index === photos.length - 1} aria-label={`Переместить фото ${index + 1} позже`}
          onClick={() => onChange(movePostPhoto(photos, index, 1))}><ChevronRight size={16} /></button>
        <button className="cp-icon-button" type="button" disabled={disabled} aria-label={`Удалить фото ${index + 1}`}
          onClick={() => onChange(photos.filter(item => item.id !== photo.id))}><Trash2 size={16} /></button>
      </li>)}
    </ol>
    <span className="cp-photo-order-announcement" role="status" aria-live="polite">{announcement}</span>
    {viewerId && <PostPhotoViewer photos={photos} initialId={viewerId} onClose={() => setViewerId(undefined)} />}
    {drag && draggedPhoto && createPortal(<div className="cp-photo-drag-preview" aria-hidden="true"
      style={{ left: Math.min(drag.x + 12, window.innerWidth - 110), top: Math.min(drag.y + 12, window.innerHeight - 110) }}>
      {draggedPhoto.url ? <img src={draggedPhoto.url} alt="" draggable={false} referrerPolicy="no-referrer" /> : <ImagePlus size={32} />}
    </div>, document.body)}
  </>;
}
