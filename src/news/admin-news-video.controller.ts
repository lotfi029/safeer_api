import { Controller, Delete, Param, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiCookieAuth } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { Permission } from '../auth/decorators/permission.decorator.js';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { decodeUploadName } from '../common/http/filenames.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import type { MediaAsset } from '../database/entities/media-asset.entity.js';
import { MAX_VIDEO_BYTES } from '../media/media.service.js';
import { NewsAttachmentsService } from './news-attachments.service.js';

/** The outer multipart guard, a little above the real 50 MB video limit MediaService enforces. */
const MULTIPART_BODY_LIMIT = MAX_VIDEO_BYTES + 5 * 1024 * 1024;
const PURGE_TAGS = ['posts', 'news', 'home'];

/**
 * 028: a news post's uploaded video (an MP4, at most 50 MB). It shows in place of the cover on the
 * article. Like the 027 attachments, the file never reaches the media library and is deleted with
 * the post or when replaced or removed. A YouTube link is set on the post itself (`videoUrl`).
 */
@Controller('admin/news/:postId/video')
@ApiCookieAuth()
export class AdminNewsVideoController {
  constructor(
    private readonly attachments: NewsAttachmentsService,
    private readonly cache: CacheService,
  ) {
    declarePurger(...PURGE_TAGS);
  }

  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary', description: 'An MP4 video, at most 50 MB' } },
    },
  })
  @Permission('news.manage')
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTIPART_BODY_LIMIT } }))
  async upload(
    @Param('postId') postId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: RequestContext,
  ): Promise<{ videoAssetId: string; videoAsset: MediaAsset }> {
    if (!file?.buffer?.length) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'A file is required — send it as the multipart field "file"');
    }
    const { post, asset } = await this.attachments.setVideo(postId, file.buffer, decodeUploadName(file.originalname), req.user!.id);
    this.purge();
    req.auditContext = {
      action: 'upload',
      entityType: 'posts',
      entityId: post.id,
      entityLabel: post.titleAr,
      after: { videoAssetId: asset.id, sizeBytes: asset.sizeBytes },
    };
    return { videoAssetId: asset.id, videoAsset: asset };
  }

  // Every DELETE route needs the module's `.delete` permission (scripts/lib/check-permissions.mjs).
  @Permission('news.delete')
  @Delete()
  async remove(@Param('postId') postId: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const post = await this.attachments.removeVideo(postId);
    this.purge();
    req.auditContext = { action: 'update', entityType: 'posts', entityId: post.id, entityLabel: post.titleAr, after: { videoAssetId: null } };
    return { deleted: true };
  }

  private purge(): void {
    for (const tag of PURGE_TAGS) this.cache.purgeTag(tag);
  }
}
