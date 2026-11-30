import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const packageDir = new URL('../packages/msw-trpc/', import.meta.url)
const mswVersion = process.env.MSW_VERSION ?? '3.0.3'
const manifest = JSON.parse(readFileSync(new URL('package.json', packageDir), 'utf8'))
assert.equal(manifest.name, '@knufle/msw-trpc')
assert.equal(manifest.dependencies.msw, undefined)
assert.equal(manifest.peerDependencies.msw, '^2.4.9 || ^3.0.0')

const directory = mkdtempSync(join(tmpdir(), 'msw-trpc-pack-'))
try {
  const [packed] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--pack-destination', directory], {
      cwd: packageDir,
      encoding: 'utf8',
    })
  )
  const files = packed.files.map(({ path }) => path)
  for (const file of ['dist/index.js', 'dist/index.d.ts', 'dist/links.js', 'README.md', 'LICENSE']) {
    assert.ok(files.includes(file), `Missing package file: ${file}`)
  }
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  execFileSync(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      join(directory, packed.filename),
      `msw@${mswVersion}`,
      '@trpc/server@^11',
    ],
    { cwd: directory, stdio: 'inherit' }
  )
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
        import assert from 'node:assert/strict';
        import { readFileSync } from 'node:fs';
        import { createTRPCClient, httpBatchLink as clientHttpBatchLink } from '@trpc/client';
        import { createTRPCMsw } from '@knufle/msw-trpc';
        import { httpBatchLink, httpLink } from '@knufle/msw-trpc/links';
        import { getResponse, RequestHandler } from 'msw';
        import { setupServer } from 'msw/node';
        import { TRPCError } from '@trpc/server';
        const readme = readFileSync('./node_modules/@knufle/msw-trpc/README.md', 'utf8');
        const urls = [
          ...readme.matchAll(/(?:src|href)="([^"]+)"/g),
          ...readme.matchAll(/\\]\\(([^)]+)\\)/g),
        ];
        assert.ok(urls.length > 0, 'Published README must contain links');
        for (const [, url] of urls) {
          assert.match(url, /^https:\\/\\//, 'Published README URLs must be absolute: ' + url);
        }
        const handlers = createTRPCMsw({ links: [httpLink({ url: 'https://example.test/trpc' })] });
        assert.match(readme, /@trpc\\/tanstack-react-query/, 'Published README must document TanStack Query support');
        assert.match(readme, /\\{ json, meta \\}/, 'Published README must explain the SuperJSON envelope');
        assert.match(readme, /FormData/, 'Published README must document FormData mutation input');
        assert.match(readme, /application\\/octet-stream/, 'Published README must document binary mutation input');
        assert.match(readme, /httpBatchLink/, 'Published README must document httpBatchLink support');
        const query = handlers.user.query(({ input }) => ({ id: input }));
        assert.ok(query instanceof RequestHandler, 'Handler must use the consumer MSW instance');
        const response = await getResponse([query], new Request('https://example.test/trpc/user?input=%22test%22'));
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { result: { data: { id: 'test' } } });
        const mutation = handlers.createUser.mutation(({ input }) => ({ name: input }));
        const created = await getResponse([mutation], new Request('https://example.test/trpc/createUser', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify('Alice'),
        }));
        assert.deepEqual(await created.json(), { result: { data: { name: 'Alice' } } });
        const uploadForm = handlers.uploadForm.mutation(({ input }) => {
          assert.ok(input instanceof FormData);
          return { filename: input.get('filename') };
        });
        const form = new FormData();
        form.set('filename', 'report.csv');
        const uploadedForm = await getResponse([uploadForm], new Request('https://example.test/trpc/uploadForm', {
          method: 'POST',
          body: form,
        }));
        assert.deepEqual(await uploadedForm.json(), { result: { data: { filename: 'report.csv' } } });
        const uploadBytes = handlers.uploadBytes.mutation(async ({ input }) => {
          assert.ok(input instanceof Blob);
          return { contents: await input.text() };
        });
        const uploadedBytes = await getResponse([uploadBytes], new Request('https://example.test/trpc/uploadBytes', {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: new Blob(['package bytes']),
        }));
        assert.deepEqual(await uploadedBytes.json(), { result: { data: { contents: 'package bytes' } } });
        const unsupported = handlers.uploadText.mutation(() => true);
        const unsupportedResponse = await getResponse([unsupported], new Request('https://example.test/trpc/uploadText', {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: 'plain text',
        }));
        assert.equal(unsupportedResponse.status, 415);
        assert.equal((await unsupportedResponse.json()).error.data.code, 'UNSUPPORTED_MEDIA_TYPE');
        const batchHandlers = createTRPCMsw({
          links: [httpBatchLink({ url: 'https://example.test/trpc' })],
        });
        const batchClient = createTRPCClient({
          links: [clientHttpBatchLink({ url: 'https://example.test/trpc' })],
        });
        const batchServer = setupServer(
          batchHandlers.user.query(({ input }) => ({ id: input })),
          batchHandlers.userName.query(({ input }) => 'User ' + input),
        );
        batchServer.listen({ onUnhandledFrame: 'error' });
        try {
          const [batchedUser, batchedName] = await Promise.all([
            batchClient.user.query('batch-1'),
            batchClient.userName.query('batch-2'),
          ]);
          assert.deepEqual(batchedUser, { id: 'batch-1' });
          assert.equal(batchedName, 'User batch-2');
        } finally {
          batchServer.close();
        }
        const empty = handlers.deleteAllUsers.mutation(({ input }) => {
          assert.equal(input, undefined);
          return true;
        });
        const deleted = await getResponse([empty], new Request('https://example.test/trpc/deleteAllUsers', {
          method: 'POST',
        }));
        assert.deepEqual(await deleted.json(), { result: { data: true } });
        const nullInput = await getResponse([mutation], new Request('https://example.test/trpc/createUser', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: 'null',
        }));
        assert.deepEqual(await nullInput.json(), { result: { data: { name: null } } });
        const failing = handlers.user.query(() => {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Missing user' });
        });
        const error = await getResponse([failing], new Request('https://example.test/trpc/user'));
        assert.equal(error.status, 404);
        assert.equal((await error.json()).error.data.code, 'NOT_FOUND');
        const server = setupServer(query);
        server.listen({ onUnhandledFrame: 'error' });
        try {
          server.use(handlers.user.query(() => ({ id: 'override' })));
          const overridden = await fetch('https://example.test/trpc/user?input=%22test%22');
          assert.deepEqual(await overridden.json(), { result: { data: { id: 'override' } } });
          server.resetHandlers();
          const restored = await fetch('https://example.test/trpc/user?input=%22test%22');
          assert.deepEqual(await restored.json(), { result: { data: { id: 'test' } } });
        } finally {
          server.close();
        }
      `,
    ],
    { cwd: directory, stdio: 'inherit' }
  )
  console.log(
    `${packed.name}@${packed.version}: tarball contents, consumer ESM imports and MSW ${mswVersion} handlers passed`
  )
} finally {
  rmSync(directory, { recursive: true, force: true })
}
