import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PostPhoto } from '../../utils/contentPlanPhotos';

export function PostPhotoCarousel({ photos }: { photos: PostPhoto[] }) {
  const [selectedId, setSelectedId] = useState<string>();
  if (!photos.length) return null;
  const index = Math.max(0, photos.findIndex((photo) => photo.id === selectedId));
  const photo = photos[index];
  return <div className="cp-photo-carousel" aria-label="Фото публикации">
    {photo.url ? <img src={photo.url} alt={`Фото ${index + 1} из ${photos.length}`} referrerPolicy="no-referrer" />
      : <p className="cp-muted">Загружаем предпросмотр…</p>}
    {photos.length > 1 && <div className="cp-photo-carousel-controls">
      <button className="cp-icon-button" type="button" aria-label="Предыдущее фото" disabled={index === 0}
        onClick={() => setSelectedId(photos[index - 1].id)}><ChevronLeft size={18} /></button>
      <span aria-live="polite">{index + 1} / {photos.length}</span>
      <button className="cp-icon-button" type="button" aria-label="Следующее фото" disabled={index === photos.length - 1}
        onClick={() => setSelectedId(photos[index + 1].id)}><ChevronRight size={18} /></button>
    </div>}
  </div>;
}
