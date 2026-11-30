import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { youtubeVideoUrl } from '../../common/validation/safe-url.js';
import { COVER_SHAPES } from '../../database/entities/post.entity.js';
import { RESERVED_POST_SLUGS, slugSchema } from '../../common/validation/slug.js';

// `slug` and `createdBy` are never client-settable at create time — the
// controller derives them (generated slug, req.user.id), matching
// african_api's posts.controller.ts. `slug` is exposed only on update, for
// an editor explicitly renaming a draft.
export const createPostSchema = z
  .object({
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().trim().max(191).nullable().optional(),
    excerptAr: z.string().nullable().optional(),
    excerptEn: z.string().trim().nullable().optional(),
    bodyAr: z.string().nullable().optional(),
    bodyEn: z.string().trim().nullable().optional(),
    categoryId: z.string().min(1),
    coverAssetId: z.string().nullable().optional(),
    /** 027: how the article frames the cover — landscape 16:9, square 1:1, portrait 4:5. */
    coverShape: z.enum(COVER_SHAPES as [string, ...string[]]).optional(),
    /** 028: a YouTube link shown in place of the cover. An uploaded MP4 goes through POST admin/news/:id/video instead. */
    videoUrl: youtubeVideoUrl().nullable().optional(),
    publishedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    isFeatured: z.boolean().optional(),
    isLegacy: z.boolean().optional(),
    isPublished: z.boolean().optional(),
  })
  .strict();

export const updatePostSchema = createPostSchema.partial().extend({
  slug: slugSchema({ reserved: RESERVED_POST_SLUGS }).optional(), // C14
});

export class CreatePostDto extends createZodDto(createPostSchema) {}
export class UpdatePostDto extends createZodDto(updatePostSchema) {}
