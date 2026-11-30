import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { ConfigModule } from '../config/config.module.js';
import { Post } from '../database/entities/post.entity.js';
import { NewsCategory } from '../database/entities/news-category.entity.js';
import { PostAttachment } from '../database/entities/post-attachment.entity.js';
import { MediaModule } from '../media/media.module.js';
import { NewsAttachmentsService } from './news-attachments.service.js';
import { AdminNewsAttachmentsController } from './admin-news-attachments.controller.js';
import { AdminNewsVideoController } from './admin-news-video.controller.js';
import { NewsController } from './news.controller.js';
import { AdminNewsController } from './admin-news.controller.js';
import { AdminNewsCategoriesController } from './admin-news-categories.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Post, NewsCategory, PostAttachment]), CacheModule, MarkdownModule, ConfigModule, MediaModule],
  controllers: [NewsController, AdminNewsController, AdminNewsAttachmentsController, AdminNewsVideoController, AdminNewsCategoriesController],
  providers: [NewsAttachmentsService],
})
export class NewsModule {}
