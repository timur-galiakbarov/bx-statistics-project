export const MAX_VK_PHOTOS = 10;

/** Старые посты хранят одно фото; новые — упорядоченный список. */
export function postMediaIds(post: { mediaId?: string | null; mediaIds?: readonly string[] | null }): string[] {
  return post.mediaIds?.length ? [...post.mediaIds] : post.mediaId ? [post.mediaId] : [];
}
