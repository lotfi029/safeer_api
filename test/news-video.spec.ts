// test/news-video.spec.ts — 028: one video per news post, shown in place of the cover:
//   a YouTube link (videoUrl) or an uploaded MP4 (POST/DELETE admin/news/:id/video), never both;
//   the MP4 stays out of the media library, is public only with its published post, answers byte
//   ranges on /files (video seeking), and goes with its post. The feed carries hasVideo.

import { randomBytes } from 'node:crypto';
import { ADMIN_EMAIL, ADMIN_PASSWORD, BASE, adminApi, api, loginAs, tinyPdf, withDb } from './helpers';

const ORIGIN = BASE.replace(/\/api\/v1$/, '');
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

/** A minimal MP4 (ftyp isom + an mdat), unique per call so checksum dedup never merges two. */
function tinyMp4(): Buffer {
  const ftyp = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
  const payload = randomBytes(64);
  const mdatHeader = Buffer.alloc(8);
  mdatHeader.writeUInt32BE(8 + payload.length, 0);
  mdatHeader.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, mdatHeader, payload]);
}

async function uploadVideo(postId: string, file: Buffer, name = 'clip.mp4', type = 'video/mp4') {
  const admin = await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file)], { type }), name);
  const res = await fetch(`${BASE}/admin/news/${postId}/video`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
    body: form,
  });
  return { status: res.status, body: await res.json() };
}

async function assetExists(id: string): Promise<boolean> {
  return withDb(async (db) => {
    const [rows] = await db.query('SELECT id FROM media_assets WHERE id = ?', [id]);
    return (rows as unknown[]).length > 0;
  });
}

describe('news video (028)', () => {
  const posts: string[] = [];
  afterAll(async () => {
    for (const id of posts) await adminApi('DELETE', `/admin/news/${id}`);
  });

  async function createPost(body: Record<string, unknown> = {}) {
    const cats = await api('GET', '/news-categories');
    const res = await adminApi('POST', '/admin/news', {
      body: { titleAr: 'خبر بفيديو', titleEn: `Jest video ${Date.now()}`, bodyAr: 'نص', categoryId: cats.body[0].id, ...body },
    });
    expect(res.status).toBe(201);
    posts.push(res.body.id);
    return res.body;
  }

  it('a YouTube link: validated, served on the article, hasVideo on the feed', async () => {
    expect((await adminApi('POST', '/admin/news', { body: { titleAr: 'س', categoryId: '1', videoUrl: 'https://vimeo.com/1' } })).status).toBe(400);
    const post = await createPost({ videoUrl: YT, isPublished: true });
    expect(post.videoUrl).toBe(YT);

    const detail = await api('GET', `/news/${post.slug}`);
    expect(detail.body).toMatchObject({ videoUrl: YT, videoAsset: null, hasVideo: true });
    const feed = await api('GET', '/news?limit=48');
    expect(feed.body.data.find((p: any) => p.id === post.id).hasVideo).toBe(true);

    // One video per post: no upload while the link is set.
    const blocked = await uploadVideo(post.id, tinyMp4());
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('VIDEO_CONFLICT');

    expect((await adminApi('PATCH', `/admin/news/${post.id}`, { body: { videoUrl: null } })).status).toBe(200);
    expect((await api('GET', `/news/${post.slug}`)).body.hasVideo).toBe(false);
  });

  it('an uploaded MP4: hidden from the library, public with the post, byte ranges, replaced and removed', async () => {
    const post = await createPost();
    const first = await uploadVideo(post.id, tinyMp4());
    expect(first.status).toBe(201);
    expect(first.body.videoAsset).toMatchObject({ kind: 'video', mimeType: 'video/mp4', libraryHidden: true });
    const asset = first.body.videoAsset;

    // A link can't be added on top of it.
    const conflict = await adminApi('PATCH', `/admin/news/${post.id}`, { body: { videoUrl: YT } });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('VIDEO_CONFLICT');

    expect((await adminApi('GET', `/admin/news/${post.id}`)).body.videoAsset.id).toBe(asset.id);
    const library = await adminApi('GET', '/admin/media?limit=100');
    expect(library.body.data.map((m: any) => m.id)).not.toContain(asset.id);

    // Draft: private. Published: public, with byte ranges.
    expect((await fetch(`${ORIGIN}/files/${asset.publicId}`)).status).toBe(404);
    await adminApi('PATCH', `/admin/news/${post.id}/publish`, { body: { isPublished: true } });
    const full = await fetch(`${ORIGIN}/files/${asset.publicId}`);
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(Number(full.headers.get('content-length'))).toBe(asset.sizeBytes);
    const part = await fetch(`${ORIGIN}/files/${asset.publicId}`, { headers: { Range: 'bytes=4-11' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 4-11/${asset.sizeBytes}`);
    expect(Buffer.from(await part.arrayBuffer()).toString('ascii')).toBe('ftypisom');
    const outside = await fetch(`${ORIGIN}/files/${asset.publicId}`, { headers: { Range: `bytes=${asset.sizeBytes}-` } });
    expect(outside.status).toBe(416);
    expect(outside.headers.get('content-range')).toBe(`bytes */${asset.sizeBytes}`);

    const detail = await api('GET', `/news/${post.slug}`);
    expect(detail.body).toMatchObject({ videoUrl: null, hasVideo: true, videoAsset: { publicId: asset.publicId, kind: 'video' } });

    // Replacing deletes the old file; removing deletes the new one.
    const second = await uploadVideo(post.id, tinyMp4());
    expect(second.status).toBe(201);
    expect(await assetExists(asset.id)).toBe(false);
    expect((await adminApi('DELETE', `/admin/news/${post.id}/video`)).status).toBe(200);
    expect(await assetExists(second.body.videoAsset.id)).toBe(false);
    expect((await adminApi('DELETE', `/admin/news/${post.id}/video`)).status).toBe(404);
  });

  it('deleting the post deletes its video; only MP4 is accepted; the library refuses videos', async () => {
    const post = await createPost();
    const up = await uploadVideo(post.id, tinyMp4());
    expect(up.status).toBe(201);
    expect((await adminApi('DELETE', `/admin/news/${post.id}`)).status).toBe(200);
    posts.splice(posts.indexOf(post.id), 1);
    expect(await assetExists(up.body.videoAsset.id)).toBe(false);

    const other = await createPost();
    expect((await uploadVideo(other.id, tinyPdf(`v-${Date.now()}`), 'x.pdf', 'application/pdf')).status).toBe(422);
    const mov = Buffer.concat([Buffer.from('0000001466747970717420200000000071742020', 'hex'), randomBytes(32)]);
    expect((await uploadVideo(other.id, mov, 'x.mov', 'video/quicktime')).status).toBe(400);
    expect((await uploadVideo('999999999', tinyMp4())).status).toBe(404);

    const admin = await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(tinyMp4())], { type: 'video/mp4' }), 'lib.mp4');
    const lib = await fetch(`${BASE}/admin/media`, { method: 'POST', headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken }, body: form });
    expect(lib.status).toBe(400);
  });

  it('anonymous callers cannot upload', async () => {
    const post = await createPost();
    expect((await api('DELETE', `/admin/news/${post.id}/video`)).status).toBe(401);
  });
});
