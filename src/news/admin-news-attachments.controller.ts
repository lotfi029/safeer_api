import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiCookieAuth } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { ZodValidationException } from 'nestjs-zod';
import { Permission } from '../auth/decorators/permission.decorator.js';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { decodeUploadName } from '../common/http/filenames.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import type { PostAttachment } from '../database/entities/post-attachment.entity.js';
import { createPostAttachmentSchema, ReorderPostAttachmentsDto, UpdatePostAttachmentDto } from './dto/post-attachment.dto.js';
import { NewsAttachmentsService } from './news-attachments.service.js';

/** The outer multipart guard; MediaService enforces the real 10 MB PDF limit. */
const MULTIPART_BODY_LIMIT = 20 * 1024 * 1024;
/** Attachments show on the article (news) and, through the files gate, on every page that can link one. */
const PURGE_TAGS = ['posts', 'news', 'home'];

/**
 * 027: PDFs attached to a news post, managed from the news editor. Gated by
 * the news module's permissions — an editor without `media.manage` can still
 * attach a file to a post, as these files never reach the media library.
 */
@Controller('admin/news/:postId/attachments')
@ApiCookieAuth()
export class AdminNewsAttachmentsController {
  constructor(
    private readonly attachments: NewsAttachmentsService,
    private readonly cache: CacheService,
  ) {
    declarePurger('post_attachments', ...PURGE_TAGS);
  }

  @Permission('news.view')
  @Get()
  async list(@Param('postId') postId: string): Promise<PostAttachment[]> {
    return this.attachments.listForPost(postId);
  }

  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'titleAr'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'A PDF, at most 10 MB' },
        titleAr: { type: 'string', maxLength: 191 },
        titleEn: { type: 'string', maxLength: 191 },
      },
    },
  })
  @Permission('news.manage')
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTIPART_BODY_LIMIT } }))
  async create(
    @Param('postId') postId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: Record<string, unknown>,
    @Req() req: RequestContext,
  ): Promise<PostAttachment> {
    const parsed = createPostAttachmentSchema.safeParse(body ?? {});
    if (!parsed.success) throw new ZodValidationException(parsed.error);
    if (!file?.buffer?.length) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'A file is required — send it as the multipart field "file"');
    }
    const saved = await this.attachments.add(
      postId,
      file.buffer,
      decodeUploadName(file.originalname),
      parsed.data.titleAr,
      parsed.data.titleEn,
      req.user!.id,
    );
    this.purge();
    req.auditContext = {
      action: 'create',
      entityType: 'post_attachments',
      entityId: saved.id,
      entityLabel: saved.titleAr,
      after: { postId: saved.postId, assetId: saved.assetId, titleAr: saved.titleAr, titleEn: saved.titleEn },
    };
    return saved;
  }

  // POST, not PATCH, so it can never be read as `PATCH /:id` (see crud.factory.ts, C4).
  @Permission('news.manage')
  @Post('reorder')
  async reorder(@Param('postId') postId: string, @Body() dto: ReorderPostAttachmentsDto, @Req() req: RequestContext): Promise<PostAttachment[]> {
    const rows = await this.attachments.reorder(postId, dto.ids);
    this.purge();
    req.auditContext = { action: 'update', entityType: 'post_attachments', entityId: null, entityLabel: `reorder post ${postId}`, after: dto.ids };
    return rows;
  }

  @Permission('news.manage')
  @Patch(':id')
  async update(
    @Param('postId') postId: string,
    @Param('id') id: string,
    @Body() dto: UpdatePostAttachmentDto,
    @Req() req: RequestContext,
  ): Promise<PostAttachment> {
    const row = await this.attachments.update(postId, id, dto);
    this.purge();
    req.auditContext = { action: 'update', entityType: 'post_attachments', entityId: id, entityLabel: row.titleAr, after: dto };
    return row;
  }

  // Every DELETE route needs the module's `.delete` permission (scripts/lib/check-permissions.mjs).
  @Permission('news.delete')
  @Delete(':id')
  async remove(@Param('postId') postId: string, @Param('id') id: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const row = await this.attachments.remove(postId, id);
    this.purge();
    req.auditContext = {
      action: 'delete',
      entityType: 'post_attachments',
      entityId: id,
      entityLabel: row.titleAr,
      before: { postId: row.postId, assetId: row.assetId, titleAr: row.titleAr, titleEn: row.titleEn },
    };
    return { deleted: true };
  }

  private purge(): void {
    for (const tag of PURGE_TAGS) this.cache.purgeTag(tag);
  }
}
