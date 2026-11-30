import { Body, Controller, Delete, Get, Inject, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Permission } from '../auth/decorators/permission.decorator.js';
import { Post } from '../database/entities/post.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import { RESERVED_POST_SLUGS } from '../common/validation/slug.js';
import type { RequestContext } from '../common/request-context.js';
import { NewsAttachmentsService } from './news-attachments.service.js';
import type { PostAttachment } from '../database/entities/post-attachment.entity.js';
import type { MediaAsset } from '../database/entities/media-asset.entity.js';
import { CreatePostDto, UpdatePostDto, createPostSchema, updatePostSchema } from './dto/post.dto.js';

const BaseAdminNewsController = CrudController<Post>({
  path: 'admin/news',
  module: 'news',
  entity: Post,
  createDto: createPostSchema,
  updateDto: updatePostSchema,
  publishable: true,
  sortable: false, // the feed orders by published_on, not a sort_order column
  searchable: ['titleAr', 'titleEn', 'excerptAr', 'excerptEn'],
  extraPurgeTags: ['home', 'news'],
  label: (p) => p.titleAr,
  // Matches news.controller.ts's public `GET news/:slug`.
  redirectFrom: (p) => (p.slug ? `/news/${p.slug}` : null),
  // C13: the spec keeps images as labelled placeholders until real photos
  // arrive, so a missing cover is a warning on the response, not a block.
  publishWarnings: (p) => (p.coverAssetId ? [] : ['COVER_MISSING']),
  // C13: a post published without a date goes out dated today (UTC), not last in the feed.
  onPublish: (p) => {
    if (!p.publishedOn) p.publishedOn = new Date().toISOString().slice(0, 10);
  },
});

@Controller('admin/news')
export class AdminNewsController extends BaseAdminNewsController {
  // Property injection: the generated base class owns the constructor.
  @Inject(NewsAttachmentsService) private readonly attachments!: NewsAttachmentsService;

  @Permission('news.manage')
  @HttpPost()
  override async create(@Body() dto: CreatePostDto, @Req() req: RequestContext): Promise<Post> {
    const slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `post-${Date.now()}`, RESERVED_POST_SLUGS);
    return super.create({ ...dto, slug, createdBy: req.user!.id } as unknown as CreatePostDto, req);
  }

  @Permission('news.manage')
  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdatePostDto, @Req() req: RequestContext): Promise<Post> {
    // 028: one video per post — a link can't be added while an uploaded MP4 is set.
    if (dto.videoUrl) {
      const current = await this.repo.findOne({ where: { id }, select: { id: true, videoAssetId: true } });
      if (current?.videoAssetId) {
        throw new ProblemException(409, ErrorCode.VIDEO_CONFLICT, 'This post already has an uploaded video — remove it first', {
          field: 'videoUrl',
        });
      }
    }
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) {
        throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
      }
    }
    return super.update(id, dto, req);
  }

  /**
   * Own method, declared directly on the subclass rather than overriding
   * `remove` — MetadataScanner visits a subclass's own properties (in
   * declaration order) before walking up to the base class, so this route
   * registers ahead of the inherited `DELETE admin/news/:id`
   * (crud.factory.ts's comment above `reorderBodySchema` documents the same
   * effect for a different pair of routes). Without that ordering, a
   * `DELETE /admin/news/legacy` request would match `:id` first with
   * `id: 'legacy'`, a 404, before ever reaching this handler.
   */
  @Permission('news.delete')
  @Delete('legacy')
  async deleteLegacy(@Req() req: RequestContext): Promise<{ deleted: number }> {
    const legacyRows = await this.repo.find({ where: { isLegacy: true } });
    if (legacyRows.length === 0) return { deleted: 0 };

    const assetIds = await this.attachments.assetIdsOf(legacyRows.map((r) => r.id));
    await this.repo.remove(legacyRows);
    await this.attachments.cleanUpAssets(assetIds);
    this.purge();
    req.auditContext = {
      action: 'delete',
      entityType: this.entityType,
      entityLabel: `bulk-delete legacy posts (${legacyRows.length})`,
      before: legacyRows.map((r) => ({ id: r.id, slug: r.slug, titleAr: r.titleAr })),
    };
    return { deleted: legacyRows.length };
  }

  // Declared after deleteLegacy on purpose: Nest registers a subclass's own
  // routes in declaration order, so `DELETE legacy` must come before `DELETE :id`.
  /** 027: the editor's view of a post carries its PDF attachments, in order. */
  @Permission('news.view')
  @Get(':id')
  override async get(@Param('id') id: string): Promise<Post & { attachments: PostAttachment[]; videoAsset: MediaAsset | null }> {
    const post = await super.get(id);
    return Object.assign(post, {
      attachments: await this.attachments.listForPost(post.id),
      // 028: the uploaded MP4's row (name, size), for the editor's video panel.
      videoAsset: await this.attachments.videoAssetOf(post),
    });
  }

  /** 027: deleting a post cascades its attachment rows; their hidden files go with them. */
  @Permission('news.delete')
  @Delete(':id')
  override async remove(@Param('id') id: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const assetIds = /^\d+$/.test(id) ? await this.attachments.assetIdsOf([id]) : [];
    const result = await super.remove(id, req);
    await this.attachments.cleanUpAssets(assetIds);
    return result;
  }
}
