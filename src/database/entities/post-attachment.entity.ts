import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { MediaAsset } from './media-asset.entity.js';
import { Post } from './post.entity.js';

/** A PDF attached to a news post (027), uploaded from the news editor. */
@Entity('post_attachments')
@Index('ix_post_attachments_post', ['postId', 'sortOrder'])
@Index('ix_post_attachments_asset', ['assetId'])
export class PostAttachment {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'post_id', type: 'bigint', unsigned: true })
  postId: string;

  @ManyToOne(() => Post, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'post_id', foreignKeyConstraintName: 'fk_post_attachments_post' })
  post?: Post;

  @Column({ name: 'asset_id', type: 'bigint', unsigned: true })
  assetId: string;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'asset_id', foreignKeyConstraintName: 'fk_post_attachments_asset' })
  asset?: MediaAsset;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' })
  createdAt: Date;
}
