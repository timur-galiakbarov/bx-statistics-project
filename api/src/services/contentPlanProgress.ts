import mongoose from 'mongoose';
import { DomainError } from '../errors/domainError.js';
import { ContentPlanPostModel, type ContentPlanStatus } from '../models/ContentPlanPost.js';

export type PublishProgress = {
  phase: 'preparing' | 'uploading' | 'retrying' | 'publishing' | 'done' | 'failed';
  total: number;
  completed: number;
  current: number;
  attempt: number;
  maxAttempts: number;
  updatedAt: Date;
};

export async function getPostPublishProgress(userId: string, postId: string) {
  if (!mongoose.isValidObjectId(postId)) throw new DomainError('Пост не найден.', { status: 404, code: 'CONTENT_PLAN_POST_NOT_FOUND' });
  const post = await ContentPlanPostModel.findOne({ _id: postId, userId }).select('status error publishProgress').lean();
  if (!post) throw new DomainError('Пост не найден.', { status: 404, code: 'CONTENT_PLAN_POST_NOT_FOUND' });
  return { status: post.status as ContentPlanStatus, error: post.error ?? '', progress: post.publishProgress ?? null };
}
