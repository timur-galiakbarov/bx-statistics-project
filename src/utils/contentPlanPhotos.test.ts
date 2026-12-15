import assert from 'node:assert/strict';
import test from 'node:test';
import { movePostPhoto, photoDropTarget, postDisplayPhotos, postPhotos, reorderPostPhoto, withPostPhotos } from './contentPlanPhotos';

test('legacy drafts restore one image and carousel reordering keeps each preview with its ID', () => {
  const legacy = { mediaId: 'old', mediaPreviewUrl: 'old-url', text: 'Текст' };
  assert.deepEqual(postPhotos(legacy), [{ id: 'old', url: 'old-url' }]);
  const photos = [{ id: 'one', url: 'one-url' }, { id: 'two', url: 'two-url' }, { id: 'three', url: 'three-url' }];
  const reordered = movePostPhoto(photos, 2, -1);
  const draft = withPostPhotos(legacy, reordered);
  assert.equal(draft.text, 'Текст');
  assert.deepEqual(postPhotos(draft), [photos[0], photos[2], photos[1]]);
  assert.deepEqual(postPhotos(withPostPhotos(draft, [])), []);
  assert.deepEqual(movePostPhoto(photos, 0, -1), photos);
  assert.deepEqual(photos.map((photo) => photo.id), ['one', 'two', 'three']);
});


test('drag insertion keeps IDs, previews and the relative order of untouched images', () => {
  const photos = ['a', 'b', 'c', 'd'].map(id => ({ id, url: id + '-url' }));
  const last = reorderPostPhoto(photos, 'a', 'd', 'after');
  assert.deepEqual(last.map(photo => photo.id), ['b', 'c', 'd', 'a']);
  assert.deepEqual(postPhotos(withPostPhotos({}, last)), last);
  assert.deepEqual(reorderPostPhoto(photos, 'd', 'b', 'before').map(photo => photo.id), ['a', 'd', 'b', 'c']);
  assert.deepEqual(reorderPostPhoto(photos, 'd', 'a', 'before').map(photo => photo.id), ['d', 'a', 'b', 'c']);
  assert.equal(reorderPostPhoto(photos, 'a', 'b', 'before'), photos);
  assert.equal(reorderPostPhoto(photos, 'b', 'a', 'after'), photos);
  assert.equal(reorderPostPhoto(photos, 'missing', 'b', 'after'), photos);
  assert.equal(reorderPostPhoto(photos, 'b', 'missing', 'after'), photos);
  assert.equal(reorderPostPhoto(photos, 'b', 'b', 'before'), photos);
  assert.deepEqual(photos.map(photo => photo.id), ['a', 'b', 'c', 'd']);
});

test('drop targeting supports both sides of cards, multiple rows and gaps', () => {
  const rects = [
    { id: 'a', left: 0, top: 0, right: 100, bottom: 100 },
    { id: 'b', left: 120, top: 0, right: 220, bottom: 100 },
    { id: 'c', left: 0, top: 120, right: 100, bottom: 220 },
    { id: 'd', left: 120, top: 120, right: 220, bottom: 220 }
  ];
  assert.deepEqual(photoDropTarget(rects, 125, 150), { id: 'd', side: 'before' });
  assert.deepEqual(photoDropTarget(rects, 215, 150), { id: 'd', side: 'after' });
  assert.deepEqual(photoDropTarget(rects, 105, 50), { id: 'a', side: 'after' });
  assert.deepEqual(photoDropTarget(rects, 5, 125), { id: 'c', side: 'before' });
  assert.equal(photoDropTarget([], 0, 0), null);
});

test('published post shows only its stored thumbnail while unpublished posts use originals', () => {
  const published = {
    status: 'published',
    mediaIds: ['gone'],
    mediaPreviewUrls: ['gone-url'],
    thumbnailPreviewUrl: 'thumb-url',
  };
  assert.deepEqual(postDisplayPhotos(published), [{ id: 'thumbnail', url: 'thumb-url' }]);
  assert.deepEqual(postDisplayPhotos({ status: 'published', mediaIds: ['gone'] }), []);
  const publishing = { status: 'publishing', mediaIds: ['id'], mediaPreviewUrls: ['url'] };
  assert.deepEqual(postDisplayPhotos(publishing), [{ id: 'id', url: 'url' }]);
  assert.deepEqual(postDisplayPhotos(undefined), []);
});
