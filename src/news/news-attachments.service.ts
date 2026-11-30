import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { PostAttachment } from '../database/entities/post-attachment.entity.js';
import { Post } from '../database/entities/post.entity.js';
import type { MediaAsset } from '../database/entities/media-asset.entity.js';
import { MediaService } from '../media/media.service.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';

/** Most PDFs one post can carry — a guard, not a product limit. */
export const MAX_ATTACHMENTS_PER_POST = 20;

/**
 * 027: PDFs attached to a news post. The file goes through the normal media
 * pipeline (magic-byte sniff, 10 MB PDF cap, checksum dedup, storage) but is
 * stored `library_hidden`, so it never shows in the media library; it is
 * deleted with its last attachment row.
 */
@Injectable()
export class NewsAttachmentsService {
  constructor(
    @InjectRepository(PostAttachment) private readonly repo: Repository<PostAttachment>,
    @InjectRepository(Post) private readonly postRepo: Repository<Post>,
    private readonly media: MediaService,
  ) {}

  async listForPost(postId: string): Promise<PostAttachment[]> {
    return this.repo.find({ where: { postId }, relations: { asset: true }, order: { sortOrder: 'ASC', id: 'ASC' } });
  }

  async add(postId: string, buffer: Buffer, originalName: string, titleAr: string, titleEn: string | null, userId: string): Promise<PostAttachment> {
    const post = await this.postOrNotFound(postId);
    const count = await this.repo.count({ where: { postId: post.id } });
    if (count >= MAX_ATTACHMENTS_PER_POST) {
      throw new ProblemException(422, ErrorCode.VALIDATION_FAILED, `A post can carry at most ${MAX_ATTACHMENTS_PER_POST} files`);
    }
    const { asset, wasExisting } = await this.media.upload(buffer, originalName, userId, null, { libraryHidden: true });
    if (asset.kind !== 'pdf') {
      // A fresh image upload would otherwise be left behind, hidden and unused.
      if (!wasExisting) await this.media.removeIfOrphanedAttachment(asset.id);
      throw new ProblemException(422, ErrorCode.VALIDATION_FAILED, 'Only PDF files can be attached to a news post');
    }
    const last = await this.repo.findOne({ where: { postId: post.id }, order: { sortOrder: 'DESC' } });
    const saved = await this.repo.save(
      this.repo.create({ postId: post.id, assetId: asset.id, titleAr, titleEn, sortOrder: (last?.sortOrder ?? -1) + 1 }),
    );
    saved.asset = asset;
    return saved;
  }

  async update(postId: string, id: string, patch: { titleAr?: string; titleEn?: string | null }): Promise<PostAttachment> {
    const row = await this.rowOrNotFound(postId, id);
    if (patch.titleAr !== undefined) row.titleAr = patch.titleAr;
    if (patch.titleEn !== undefined) row.titleEn = patch.titleEn;
    await this.repo.save(row);
    return row;
  }

  async reorder(postId: string, ids: string[]): Promise<PostAttachment[]> {
    await this.postOrNotFound(postId);
    const rows = await this.repo.find({ where: { postId } });
    const current = new Set(rows.map((r) => r.id));
    if (ids.length !== rows.length || new Set(ids).size !== ids.length || ids.some((id) => !current.has(id))) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'ids must list every attachment of this post exactly once');
    }
    await this.repo.manager.transaction(async (m) => {
      for (const [i, id] of ids.entries()) await m.update(PostAttachment, { id, postId }, { sortOrder: i });
    });
    return this.listForPost(postId);
  }

  async remove(postId: string, id: string): Promise<PostAttachment> {
    const row = await this.rowOrNotFound(postId, id);
    await this.repo.remove(row);
    await this.media.removeIfOrphanedAttachment(row.assetId);
    return row;
  }

  /**
   * Hidden files of these posts — their attachments' and (028) their uploaded video — read before
   * the posts are deleted (the attachment rows cascade; the video FK goes with the post row).
   */
  async assetIdsOf(postIds: string[]): Promise<string[]> {
    if (postIds.length === 0) return [];
    const rows = await this.repo.find({ where: { postId: In(postIds) }, select: { assetId: true } });
    const posts = await this.postRepo.find({ where: { id: In(postIds) }, select: { id: true, videoAssetId: true } });
    return [...new Set([...rows.map((r) => r.assetId), ...posts.map((p) => p.videoAssetId).filter((id): id is string => !!id)])];
  }

  /**
   * 028: uploads `buffer` as the post's video (an MP4, ≤ 50 MB, library_hidden), replacing an
   * earlier uploaded one (deleted if nothing else uses it). A post with a YouTube link must drop
   * the link first — one video per post.
   */
  async setVideo(postId: string, buffer: Buffer, originalName: string, userId: string): Promise<{ post: Post; asset: MediaAsset }> {
    const post = await this.postOrNotFound(postId);
    if (post.videoUrl) {
      throw new ProblemException(409, ErrorCode.VIDEO_CONFLICT, 'This post already has a YouTube video — remove the link first', {
        field: 'videoUrl',
      });
    }
    const { asset, wasExisting } = await this.media.upload(buffer, originalName, userId, null, { libraryHidden: true, allowVideo: true });
    if (asset.kind !== 'video') {
      if (!wasExisting) await this.media.removeIfOrphanedAttachment(asset.id);
      throw new ProblemException(422, ErrorCode.VALIDATION_FAILED, 'Only an MP4 video can be uploaded as the post video');
    }
    const previous = post.videoAssetId;
    post.videoAssetId = asset.id;
    await this.postRepo.save(post);
    if (previous && previous !== asset.id) await this.media.removeIfOrphanedAttachment(previous);
    return { post, asset };
  }

  /** 028: removes the post's uploaded video; the file is deleted if nothing else uses it. */
  async removeVideo(postId: string): Promise<Post> {
    const post = await this.postOrNotFound(postId);
    const previous = post.videoAssetId;
    if (!previous) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'This post has no uploaded video');
    post.videoAssetId = null;
    await this.postRepo.save(post);
    await this.media.removeIfOrphanedAttachment(previous);
    return post;
  }

  async videoAssetOf(post: Post): Promise<MediaAsset | null> {
    return post.videoAssetId ? this.media.findById(post.videoAssetId).catch(() => null) : null;
  }

  async cleanUpAssets(assetIds: string[]): Promise<void> {
    for (const id of assetIds) await this.media.removeIfOrphanedAttachment(id);
  }

  private async postOrNotFound(postId: string): Promise<Post> {
    const post = /^\d+$/.test(postId) ? await this.postRepo.findOne({ where: { id: postId } }) : null;
    if (!post) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return post;
  }

  private async rowOrNotFound(postId: string, id: string): Promise<PostAttachment> {
    const row = /^\d+$/.test(postId) && /^\d+$/.test(id) ? await this.repo.findOne({ where: { id, postId } }) : null;
    if (!row) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return row;
  }
}
