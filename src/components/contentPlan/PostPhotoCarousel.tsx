import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { PostPhoto } from '../../utils/contentPlanPhotos';

export function PostPhotoViewer({ photos, initialId, onClose }: {
  photos: PostPhoto[]; initialId: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selectedId, setSelectedId] = useState(initialId);
  const [zoomed, setZoomed] = useState(false);
  const index = Math.max(0, photos.findIndex(photo => photo.id === selectedId));
  const photo = photos[index];
  useEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element.showModal();
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  function select(next: number) {
    if (!photos[next]) return;
    setSelectedId(photos[next].id);
    setZoomed(false);
  }
  return createPortal(<dialog ref={dialog} className="cp-photo-viewer" aria-label="Просмотр фотографий"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); select(index - 1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); select(index + 1); }
    }}>
    <header>
      <strong aria-live="polite">Фото {index + 1} из {photos.length}</strong>
      <div>
        <button type="button" disabled={!photo?.url} aria-pressed={zoomed} onClick={() => setZoomed(value => !value)}>
          {zoomed ? <ZoomOut size={20} /> : <ZoomIn size={20} />}{zoomed ? 'Уместить' : 'Увеличить'}
        </button>
        <button type="button" aria-label="Закрыть просмотр" onClick={onClose}><X size={24} /></button>
      </div>
    </header>
    <div key={`${photo?.id}:${zoomed}`} className={'cp-photo-viewer-stage' + (zoomed ? ' is-zoomed' : '')} tabIndex={0} aria-label="Изображение; при увеличении доступна прокрутка">
      {photo?.url ? <img src={photo.url} alt={`Фото ${index + 1} из ${photos.length}`} referrerPolicy="no-referrer" /> : <p>Загружаем предпросмотр…</p>}
    </div>
    <footer>
      <button type="button" disabled={index === 0} onClick={() => select(index - 1)}><ChevronLeft size={20} />Назад</button>
      <span>← → переключить · Esc закрыть</span>
      <button type="button" disabled={index === photos.length - 1} onClick={() => select(index + 1)}>Далее<ChevronRight size={20} /></button>
    </footer>
  </dialog>, document.body);
}

export function PostPhotoCarousel({ photos }: { photos: PostPhoto[] }) {
  const [selectedId, setSelectedId] = useState<string>();
  const [viewerId, setViewerId] = useState<string>();
  if (!photos.length) return null;
  const index = Math.max(0, photos.findIndex((photo) => photo.id === selectedId));
  const photo = photos[index];
  return <><div className="cp-photo-carousel" aria-label="Фото публикации">
    <button type="button" className="cp-photo-open" aria-label={`Открыть фото ${index + 1} крупно`} onClick={() => setViewerId(photo.id)}>
      {photo.url ? <img src={photo.url} alt={`Фото ${index + 1} из ${photos.length}`} referrerPolicy="no-referrer" />
        : <span className="cp-muted">Загружаем предпросмотр…</span>}
      <span className="cp-photo-open-hint"><ZoomIn size={16} /> Открыть</span>
    </button>
    {photos.length > 1 && <div className="cp-photo-carousel-controls">
      <button className="cp-icon-button" type="button" aria-label="Предыдущее фото" disabled={index === 0}
        onClick={() => setSelectedId(photos[index - 1].id)}><ChevronLeft size={18} /></button>
      <span aria-live="polite">{index + 1} / {photos.length}</span>
      <button className="cp-icon-button" type="button" aria-label="Следующее фото" disabled={index === photos.length - 1}
        onClick={() => setSelectedId(photos[index + 1].id)}><ChevronRight size={18} /></button>
    </div>}
  </div>{viewerId && <PostPhotoViewer photos={photos} initialId={viewerId} onClose={() => setViewerId(undefined)} />}</>;
}
