export type PostPhoto = { id: string; url?: string };
type PhotoFields = { mediaId?: string; mediaIds?: string[]; mediaPreviewUrl?: string; mediaPreviewUrls?: string[] };

export function postPhotos(post?: PhotoFields | null): PostPhoto[] {
  if (!post) return [];
  const ids = post.mediaIds?.length ? post.mediaIds : post.mediaId ? [post.mediaId] : [];
  return ids.map((id, index) => ({ id, url: post.mediaPreviewUrls?.[index] ?? (id === post.mediaId ? post.mediaPreviewUrl : undefined) }));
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
