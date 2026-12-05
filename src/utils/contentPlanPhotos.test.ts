import assert from 'node:assert/strict';
import test from 'node:test';
import { movePostPhoto, postPhotos, withPostPhotos } from './contentPlanPhotos';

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
