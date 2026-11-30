// test/news-attachments.spec.ts — 027: a news post's cover shape and its PDF attachments.
//   coverShape: landscape (default) / square / portrait, served on the feed and the article;
//   attachments: uploaded from the news editor (multipart), PDFs only, titled, ordered,
//   kept out of the media library, public on /files only while the post is published,
//   and deleted with their last attachment row or with their post.

import sharp from 'sharp';
import { ADMIN_EMAIL, ADMIN_PASSWORD, BASE, adminApi, api, loginAs, tinyPdf, withDb } from './helpers';

const ORIGIN = BASE.replace(/\/api\/v1$/, '');

async function categoryId(): Promise<string> {
  const res = await api('GET', '/news-categories');
  return res.body[0].id;
}

async function attach(postId: string, file: Buffer, name: string, fields: Record<string, string>, type = 'application/pdf') {
  const admin = await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(file)], { type }), name);
  const res = await fetch(`${BASE}/admin/news/${postId}/attachments`, {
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

describe('news cover shape and attachments (027)', () => {
  const posts: string[] = [];

  afterAll(async () => {
    for (const id of posts) await adminApi('DELETE', `/admin/news/${id}`);
  });

  async function createPost(body: Record<string, unknown> = {}) {
    const res = await adminApi('POST', '/admin/news', {
      body: { titleAr: 'خبر بملفات', titleEn: `Jest attachments ${Date.now()}`, bodyAr: 'نص', categoryId: await categoryId(), ...body },
    });
    expect(res.status).toBe(201);
    posts.push(res.body.id);
    return res.body;
  }

  it('stores the cover shape (landscape by default) and serves it on the feed and the article', async () => {
    const post = await createPost({ isPublished: true });
    expect(post.coverShape).toBe('landscape');

    expect((await adminApi('PATCH', `/admin/news/${post.id}`, { body: { coverShape: 'wide' } })).status).toBe(400);
    const patched = await adminApi('PATCH', `/admin/news/${post.id}`, { body: { coverShape: 'portrait' } });
    expect(patched.status).toBe(200);
    expect(patched.body.coverShape).toBe('portrait');

    const detail = await api('GET', `/news/${post.slug}`);
    expect(detail.body.coverShape).toBe('portrait');
    expect(detail.body.attachments).toEqual([]);
    const feed = await api('GET', '/news?limit=48');
    expect(feed.body.data.find((p: any) => p.id === post.id).coverShape).toBe('portrait');

    const square = await createPost({ coverShape: 'square' });
    expect(square.coverShape).toBe('square');
  });

  it('attaches titled PDFs, keeps them out of the library, and serves them with the published post', async () => {
    const post = await createPost();
    const a = await attach(post.id, tinyPdf(`att-a-${Date.now()}`), 'report.pdf', { titleAr: 'التقرير', titleEn: 'Report' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ postId: post.id, titleAr: 'التقرير', titleEn: 'Report', sortOrder: 0 });
    expect(a.body.asset).toMatchObject({ kind: 'pdf', libraryHidden: true });
    const b = await attach(post.id, tinyPdf(`att-b-${Date.now()}`), 'plan.pdf', { titleAr: 'الخطة' });
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ titleEn: null, sortOrder: 1 });

    // Not in the media library list.
    const library = await adminApi('GET', '/admin/media?limit=100');
    const libraryIds = library.body.data.map((x: any) => x.id);
    expect(libraryIds).not.toContain(a.body.asset.id);
    expect(libraryIds).not.toContain(b.body.asset.id);

    // The editor's view lists them in order.
    const admin = await adminApi('GET', `/admin/news/${post.id}`);
    expect(admin.body.attachments.map((x: any) => x.id)).toEqual([a.body.id, b.body.id]);

    // Draft: the file is private; published: public, and on the article (titles collapsed per locale).
    expect((await fetch(`${ORIGIN}/files/${a.body.asset.publicId}`)).status).toBe(404);
    await adminApi('PATCH', `/admin/news/${post.id}/publish`, { body: { isPublished: true } });
    expect((await fetch(`${ORIGIN}/files/${a.body.asset.publicId}`)).status).toBe(200);

    let detail = await api('GET', `/news/${post.slug}?lang=en`);
    expect(detail.body.attachments).toEqual([
      expect.objectContaining({ id: a.body.id, title: 'Report', asset: expect.objectContaining({ publicId: a.body.asset.publicId, kind: 'pdf' }) }),
      expect.objectContaining({ id: b.body.id, title: 'الخطة' }),
    ]);

    // Rename and reorder.
    const renamed = await adminApi('PATCH', `/admin/news/${post.id}/attachments/${b.body.id}`, { body: { titleAr: 'الخطة السنوية', titleEn: 'Annual plan' } });
    expect(renamed.status).toBe(200);
    expect((await adminApi('PATCH', `/admin/news/${post.id}/attachments/${b.body.id}`, { body: { titleAr: '' } })).status).toBe(400);
    expect((await adminApi('POST', `/admin/news/${post.id}/attachments/reorder`, { body: { ids: [b.body.id] } })).status).toBe(400);
    const reordered = await adminApi('POST', `/admin/news/${post.id}/attachments/reorder`, { body: { ids: [b.body.id, a.body.id] } });
    expect(reordered.status).toBe(201);
    detail = await api('GET', `/news/${post.slug}?lang=en`);
    expect(detail.body.attachments.map((x: any) => x.title)).toEqual(['Annual plan', 'Report']);

    // Deleting an attachment deletes its hidden file.
    expect((await adminApi('DELETE', `/admin/news/${post.id}/attachments/${a.body.id}`)).status).toBe(200);
    expect(await assetExists(a.body.asset.id)).toBe(false);
    expect((await api('GET', `/news/${post.slug}`)).body.attachments).toHaveLength(1);

    // Deleting the post deletes the rest.
    expect((await adminApi('DELETE', `/admin/news/${post.id}`)).status).toBe(200);
    posts.splice(posts.indexOf(post.id), 1);
    expect(await assetExists(b.body.asset.id)).toBe(false);
  });

  it('a library upload of the same file un-hides it, and it then outlives the attachment', async () => {
    const post = await createPost();
    const pdf = tinyPdf(`att-shared-${Date.now()}`);
    const att = await attach(post.id, pdf, 'shared.pdf', { titleAr: 'ملف مشترك' });
    expect(att.status).toBe(201);

    const admin = await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), 'shared.pdf');
    const lib = await fetch(`${BASE}/admin/media`, { method: 'POST', headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken }, body: form });
    expect(lib.status).toBe(200); // dedup: the same asset
    expect((await lib.json()).libraryHidden).toBe(false);

    expect((await adminApi('DELETE', `/admin/news/${post.id}/attachments/${att.body.id}`)).status).toBe(200);
    expect(await assetExists(att.body.asset.id)).toBe(true);
    expect((await adminApi('DELETE', `/admin/media/${att.body.asset.id}`)).status).toBe(200);
  });

  it('rejects images, missing files and titles, and unknown posts', async () => {
    const post = await createPost();
    const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: { r: 10, g: 80, b: 80 } } }).png().toBuffer();
    const image = await attach(post.id, png, 'photo.png', { titleAr: 'صورة' }, 'image/png');
    expect(image.status).toBe(422);

    expect((await attach(post.id, tinyPdf(`att-nt-${Date.now()}`), 'x.pdf', {})).status).toBe(400);
    expect((await attach(post.id, tinyPdf(`att-ex-${Date.now()}`), 'x.pdf', { titleAr: 'س', extra: '1' })).status).toBe(400);
    expect((await attach('999999999', tinyPdf(`att-nf-${Date.now()}`), 'x.pdf', { titleAr: 'س' })).status).toBe(404);
    expect((await adminApi('PATCH', `/admin/news/${post.id}/attachments/999999999`, { body: { titleAr: 'س' } })).status).toBe(404);
    expect((await adminApi('GET', `/admin/news/${post.id}`)).body.attachments).toEqual([]);
  });

  it('anonymous callers cannot reach the attachment routes', async () => {
    const post = await createPost();
    expect((await api('GET', `/admin/news/${post.id}/attachments`)).status).toBe(401);
  });
});
