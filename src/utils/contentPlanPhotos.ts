export type PostPhoto = { id: string; url?: string };
type PhotoFields = { mediaId?: string; mediaIds?: string[]; mediaPreviewUrl?: string; mediaPreviewUrls?: string[] };
type DisplayPhotoFields = PhotoFields & { status?: string; thumbnailPreviewUrl?: string };

export function postPhotos(post?: PhotoFields | null): PostPhoto[] {
  if (!post) return [];
  const ids = post.mediaIds?.length ? post.mediaIds : post.mediaId ? [post.mediaId] : [];
  return ids.map((id, index) => ({ id, url: post.mediaPreviewUrls?.[index] ?? (id === post.mediaId ? post.mediaPreviewUrl : undefined) }));
}

/** У опубликованного поста оригиналы удалены, поэтому для карточек и просмотра остаётся только миниатюра. */
export function postDisplayPhotos(post?: DisplayPhotoFields | null): PostPhoto[] {
  if (!post) return [];
  if (post.status === 'published') {
    return post.thumbnailPreviewUrl ? [{ id: 'thumbnail', url: post.thumbnailPreviewUrl }] : [];
  }
  return postPhotos(post);
}

export function withPostPhotos<T extends PhotoFields>(post: T, photos: PostPhoto[]): T {
  return { ...post, mediaId: photos[0]?.id, mediaPreviewUrl: photos[0]?.url,
    mediaIds: photos.map((photo) => photo.id), mediaPreviewUrls: photos.map((photo) => photo.url ?? '') };
}

export function movePostPhoto(photos: PostPhoto[], index: number, offset: number): PostPhoto[] {
  const next = index + offset;
  if (index < 0 || index >= photos.length || next < 0 || next >= photos.length) return photos;
  const moved = [...photos];
  [moved[index], moved[next]] = [moved[next], moved[index]];
  return moved;
}

/** Переносит кадр до или после другого кадра, сохраняя порядок остальных. */
export function reorderPostPhoto(photos: PostPhoto[], draggedId: string, targetId: string, side: 'before' | 'after'): PostPhoto[] {
  const from = photos.findIndex(photo => photo.id === draggedId);
  const target = photos.findIndex(photo => photo.id === targetId);
  if (from < 0 || target < 0 || from === target) return photos;
  let insert = target + (side === 'after' ? 1 : 0);
  if (from < insert) insert--;
  if (from === insert) return photos;
  const next = [...photos];
  const [photo] = next.splice(from, 1);
  next.splice(insert, 0, photo);
  return next;
}

export type PhotoDropRect = { id: string; left: number; top: number; right: number; bottom: number };
export function photoDropTarget(rects: PhotoDropRect[], x: number, y: number): { id: string; side: 'before' | 'after' } | null {
  let nearest: PhotoDropRect | undefined;
  let distance = Infinity;
  for (const rect of rects) {
    const centerX = (rect.left + rect.right) / 2;
    const centerY = (rect.top + rect.bottom) / 2;
    const nextDistance = (x - centerX) ** 2 + (y - centerY) ** 2;
    if (nextDistance < distance) { nearest = rect; distance = nextDistance; }
  }
  return nearest ? { id: nearest.id, side: x < (nearest.left + nearest.right) / 2 ? 'before' : 'after' } : null;
}
