import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const titleAr = z.string().trim().min(1).max(191);
const titleEn = z
  .string()
  .trim()
  .max(191)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

/** 027: the text fields of the multipart `POST /admin/news/:id/attachments` (the PDF is the `file` part). */
export const createPostAttachmentSchema = z.object({ titleAr, titleEn }).strict();

export const updatePostAttachmentSchema = z
  .object({ titleAr: titleAr.optional(), titleEn })
  .strict()
  .refine((v) => v.titleAr !== undefined || v.titleEn !== undefined, { message: 'Nothing to update' });

/** Every attachment id of the post, in the new order. */
export const reorderPostAttachmentsSchema = z.object({ ids: z.array(z.string().regex(/^\d+$/)).min(1).max(100) }).strict();

export class UpdatePostAttachmentDto extends createZodDto(updatePostAttachmentSchema) {}
export class ReorderPostAttachmentsDto extends createZodDto(reorderPostAttachmentsSchema) {}
