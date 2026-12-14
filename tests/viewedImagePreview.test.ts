import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, writeFile, symlink } from 'node:fs/promises'
import express from 'express'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { readViewedImagePreview } from '../server/services/filesystem/viewedImagePreview'
import { viewedImagePaths } from '../src/components/monitor/viewedImagePaths'
import { registerCommandConsoleFileRoutes } from '../server/routes/commandConsoleFileRoutes'

test('finds images only in image-viewing tool results and keeps multiple distinct paths', () => {
  const item = { label: 'view_image', action: 'Using view_image', outcome: 'done' as const, target: '', input: JSON.stringify({path:'%USERPROFILE%\\Pictures\\page-1.png'}), output: JSON.stringify({details:{images:[{image:'%USERPROFILE%\\Pictures\\page-1.png'},{image:'%USERPROFILE%\\Pictures\\page-2.jpg'}]}}) }
  assert.deepEqual(viewedImagePaths(item), ['%USERPROFILE%\\Pictures\\page-1.png','%USERPROFILE%\\Pictures\\page-2.jpg'])
  assert.deepEqual(viewedImagePaths({...item,label:'read_file',action:'Reading file'}),[])
  assert.deepEqual(viewedImagePaths({...item,outcome:'failed'}),[])
  assert.deepEqual(viewedImagePaths({...item,input:'',output:JSON.stringify({image:'https://example.com/image.png'})}),[])
  assert.deepEqual(viewedImagePaths({...item,output:'{truncated'}),['%USERPROFILE%\\Pictures\\page-1.png'])
})

test('viewed image endpoint returns verified image bytes and rejects invalid paths', async () => {
  await mkdir(path.join(process.cwd(), '.tmp'), { recursive: true })
  const root = await mkdtemp(path.join(process.cwd(), '.tmp', 'viewed-image-route-'))
  const image = path.join(root, 'image.png')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=', 'base64')
  await writeFile(image,png)
  const app=express()
  app.use(express.json())
  registerCommandConsoleFileRoutes(app, { controlFiles: { files: [], isAllowedFile: () => false } as never, uploadLimitBytes: 1024, persistCommandConsoleUpload: async () => null })
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    const address=server.address()
    assert.ok(address && typeof address !== 'string')
    const url=`http://127.0.0.1:${address.port}/api/files/viewed-image`
    const request=(imagePath:string)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:imagePath})})
    const response=await request(image)
    assert.equal(response.status,200)
    assert.equal(response.headers.get('content-type'),'image/png')
    assert.equal(response.headers.get('x-content-type-options'),'nosniff')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),png)
    assert.equal((await request(path.join(root,'missing.png'))).status,404)
    assert.equal((await request('relative.png')).status,404)
  } finally { server.close() }
})

test('image preview validates paths, containment, file type and actual image signature', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'automnia-preview-'))
  const other = await mkdtemp(path.join(os.tmpdir(), 'automnia-outside-'))
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=', 'base64')
  const image = path.join(root, 'image.png')
  const outside = path.join(other, 'outside.png')
  await writeFile(image,png)
  await writeFile(outside,png)
  await writeFile(path.join(root,'fake.png'),'not an image')
  const result = await readViewedImagePreview(image,[root])
  assert.equal(result.mime,'image/png')
  assert.deepEqual(result.bytes,png)
  await assert.rejects(readViewedImagePreview(outside,[root]))
  await assert.rejects(readViewedImagePreview('relative.png',[root]))
  await assert.rejects(readViewedImagePreview(path.join(root,'fake.png'),[root]))
  await assert.rejects(readViewedImagePreview(path.join(root,'x.svg'),[root]))
  if (process.platform !== 'win32') {
    const link = path.join(root,'escape.png')
    await symlink(outside,link)
    await assert.rejects(readViewedImagePreview(link,[root]))
  }
})
