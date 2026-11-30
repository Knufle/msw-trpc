import { createTRPCClient, httpBatchLink as clientHttpBatchLink } from '@trpc/client'
import { TRPCError } from '@trpc/server'
import { TRPC_ERROR_CODE_KEY } from '@trpc/server/rpc'

import { setupServer } from 'msw/node'
import { describe, test, beforeAll, afterAll, expect, afterEach } from 'vitest'

import { links } from './links.js'
import { AppRouter, NestedAppRouter } from '../routers.js'
import { createTRPCMsw } from '../../../msw-trpc/src/index.js'
import { httpBatchLink, httpLink } from '../../../msw-trpc/src/links.js'

const mswLinks = [
  httpLink({
    url: 'http://localhost:3000/trpc',
    headers() {
      return {
        'content-type': 'application/json',
      }
    },
  }),
]

describe('with http link', () => {
  describe('queries and mutations', () => {
    const mswTrpc = createTRPCMsw<AppRouter>({ links: mswLinks })
    const trpc = createTRPCClient<AppRouter>({ links })
    const server = setupServer()

    beforeAll(() => server.listen())
    afterEach(() => server.resetHandlers())
    afterAll(() => server.close())

    test('handle queries properly', async () => {
      server.use(mswTrpc.userById.query(() => ({ id: '1', name: 'Malo' })))

      const user = await trpc.userById.query('1')

      expect(user).toEqual({ id: '1', name: 'Malo' })
    })

    test('handle mutations properly', async () => {
      server.use(mswTrpc.createUser.mutation(({ input }) => ({ id: '2', name: input })))

      const user = await trpc.createUser.mutate('Robert')

      expect(user).toEqual({ id: '2', name: 'Robert' })
    })

    test('handle mutations without input properly', async () => {
      server.use(
        mswTrpc.deleteAllUsers.mutation(({ input }) => {
          expect(input).toBeUndefined()
          return true
        })
      )

      const result = await trpc.deleteAllUsers.mutate()

      expect(result).toEqual(true)
    })

    test('handle FormData mutation inputs properly', async () => {
      server.use(
        mswTrpc.uploadForm.mutation(({ input }) => {
          expect(input).toBeInstanceOf(FormData)
          return {
            name: input.get('name'),
            description: input.get('description'),
          }
        })
      )

      const input = new FormData()
      input.set('name', 'report.csv')
      input.set('description', 'Monthly report')

      await expect(trpc.uploadForm.mutate(input)).resolves.toEqual({
        name: 'report.csv',
        description: 'Monthly report',
      })
    })

    test('handle octet-stream mutation inputs properly', async () => {
      server.use(
        mswTrpc.uploadBytes.mutation(async ({ input }) => {
          expect(input).toBeInstanceOf(Blob)
          if (!(input instanceof Blob)) {
            throw new Error('Expected Blob')
          }

          return input.text()
        })
      )

      const input = new Uint8Array([72, 101, 108, 108, 111])

      await expect(trpc.uploadBytes.mutate(input)).resolves.toBe('Hello')
    })

    test('handles concurrent queries with httpBatchLink', async () => {
      const batchMswTrpc = createTRPCMsw<AppRouter>({
        links: [httpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })
      const batchClient = createTRPCClient<AppRouter>({
        links: [clientHttpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })

      server.use(
        batchMswTrpc.userById.query(({ input }) => ({ id: input, name: 'Malo' })),
        batchMswTrpc.userNameById.query(({ input }) => `User ${input}`)
      )

      const [user, name] = await Promise.all([batchClient.userById.query('1'), batchClient.userNameById.query('2')])

      expect(user).toEqual({ id: '1', name: 'Malo' })
      expect(name).toBe('User 2')
    })

    test('handles concurrent mutations with httpBatchLink', async () => {
      const batchMswTrpc = createTRPCMsw<AppRouter>({
        links: [httpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })
      const batchClient = createTRPCClient<AppRouter>({
        links: [clientHttpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })

      server.use(
        batchMswTrpc.createUser.mutation(({ input }) => ({
          id: input === 'Alice' ? '2' : '3',
          name: input,
        })),
        batchMswTrpc.deleteAllUsers.mutation(() => true)
      )

      await expect(
        Promise.all([
          batchClient.createUser.mutate('Alice'),
          batchClient.createUser.mutate('Robert'),
          batchClient.deleteAllUsers.mutate(),
        ])
      ).resolves.toEqual([{ id: '2', name: 'Alice' }, { id: '3', name: 'Robert' }, true])
    })

    test('returns ordered success and error results from an httpBatchLink request', async () => {
      const batchMswTrpc = createTRPCMsw<AppRouter>({
        links: [httpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })
      const batchClient = createTRPCClient<AppRouter>({
        links: [clientHttpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })

      server.use(
        batchMswTrpc.userById.query(({ input }) => {
          if (input === 'missing') {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'Missing user' })
          }

          return { id: input, name: 'Malo' }
        })
      )

      const [success, failure] = await Promise.allSettled([
        batchClient.userById.query('1'),
        batchClient.userById.query('missing'),
      ])

      expect(success).toEqual({
        status: 'fulfilled',
        value: { id: '1', name: 'Malo' },
      })
      expect(failure).toMatchObject({
        status: 'rejected',
        reason: {
          message: 'Missing user',
          data: { code: 'NOT_FOUND', httpStatus: 404 },
          meta: { response: expect.objectContaining({ status: 207 }) },
        },
      })
    })

    test('supports methodOverride POST for batched queries', async () => {
      const batchMswTrpc = createTRPCMsw<AppRouter>({
        links: [httpBatchLink({ url: 'http://localhost:3000/trpc', methodOverride: 'POST' })],
      })
      const batchClient = createTRPCClient<AppRouter>({
        links: [clientHttpBatchLink({ url: 'http://localhost:3000/trpc', methodOverride: 'POST' })],
      })

      server.use(batchMswTrpc.userById.query(({ input }) => ({ id: input, name: 'Malo' })))

      await expect(Promise.all([batchClient.userById.query('1'), batchClient.userById.query('2')])).resolves.toEqual([
        { id: '1', name: 'Malo' },
        { id: '2', name: 'Malo' },
      ])
    })

    test('should intercept GET method for queries', async () => {
      server.use(mswTrpc.userById.query(() => ({ id: '1', name: 'Malo' })))

      const interceptedPromise = new Promise<Request>((resolve) => {
        server.events.on('request:start', ({ request }) => {
          resolve(request)
        })
      })

      await trpc.userById.query('1')

      const intercepted = await interceptedPromise

      expect(intercepted.method).toBe('GET')
    })

    test('should intercept POST method for mutations', async () => {
      server.use(mswTrpc.createUser.mutation(({ input }) => ({ id: '2', name: input })))

      const interceptedPromise = new Promise<Request>((resolve) => {
        server.events.on('request:start', ({ request }) => {
          resolve(request)
        })
      })

      await trpc.createUser.mutate('Robert')

      const intercepted = await interceptedPromise

      expect(intercepted.method).toBe('POST')
    })

    test('throwing error works', async () => {
      server.use(
        mswTrpc.userById.query(() => {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Resource not found' })
        })
      )

      await expect(trpc.userById.query('1')).rejects.toMatchObject({
        message: 'Resource not found',
        data: { code: 'NOT_FOUND', httpStatus: 404, path: 'userById' },
        shape: {
          message: 'Resource not found',
          code: -32004,
          data: { code: 'NOT_FOUND', httpStatus: 404, path: 'userById' },
        },
        meta: {
          response: expect.any(Response),
          responseJSON: {
            error: {
              message: 'Resource not found',
              code: -32004,
              data: { code: 'NOT_FOUND', httpStatus: 404, path: 'userById' },
            },
          },
        },
      })
    })

    test('throwing custom error works with custom properties', async () => {
      class CustomError extends TRPCError {
        constructor(
          opts: {
            message?: string
            code: TRPC_ERROR_CODE_KEY
            cause?: unknown
          },
          public validationError: unknown
        ) {
          super(opts)
        }
      }

      server.use(
        mswTrpc.userById.query(() => {
          throw new CustomError(
            { code: 'UNPROCESSABLE_CONTENT', message: 'Validation failed' },
            { code: 'invalid-uuid' }
          )
        })
      )

      await expect(trpc.userById.query('1')).rejects.toMatchObject({
        message: 'Validation failed',
        data: {
          code: 'UNPROCESSABLE_CONTENT',
          httpStatus: 422,
          path: 'userById',
          validationError: {
            code: 'invalid-uuid',
          },
        },
        meta: {
          response: expect.any(Response),
          responseJSON: {
            error: {
              message: 'Validation failed',
              code: -32022,
              data: {
                code: 'UNPROCESSABLE_CONTENT',
                httpStatus: 422,
                path: 'userById',
                validationError: {
                  code: 'invalid-uuid',
                },
              },
            },
          },
        },
        shape: {
          message: 'Validation failed',
          code: -32022,
          data: {
            code: 'UNPROCESSABLE_CONTENT',
            httpStatus: 422,
            path: 'userById',
            validationError: {
              code: 'invalid-uuid',
            },
          },
        },
      })
    })
  })

  describe('nested router', () => {
    const mswTrpc = createTRPCMsw<NestedAppRouter>({ links: mswLinks })
    const trpc = createTRPCClient<NestedAppRouter>({ links })
    const server = setupServer()

    beforeAll(() => server.listen())
    afterEach(() => server.resetHandlers())
    afterAll(() => server.close())

    test('handle queries properly', async () => {
      server.use(mswTrpc.deeply.nested.userById.query(() => ({ id: '1', name: 'Malo' })))
      const user = await trpc.deeply.nested.userById.query('1')

      expect(user).toEqual({ id: '1', name: 'Malo' })
    })

    test('mutations properly', async () => {
      server.use(mswTrpc.deeply.nested.createUser.mutation(({ input }) => ({ id: '2', name: input })))
      const user = await trpc.deeply.nested.createUser.mutate('Robert')

      expect(user).toEqual({ id: '2', name: 'Robert' })
    })

    test('batches nested procedures', async () => {
      const batchMswTrpc = createTRPCMsw<NestedAppRouter>({
        links: [httpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })
      const batchClient = createTRPCClient<NestedAppRouter>({
        links: [clientHttpBatchLink({ url: 'http://localhost:3000/trpc' })],
      })

      server.use(
        batchMswTrpc.deeply.nested.userById.query(({ input }) => ({ id: input, name: 'Malo' })),
        batchMswTrpc.deeply.nested.userNameById.query(({ input }) => `User ${input}`)
      )

      await expect(
        Promise.all([batchClient.deeply.nested.userById.query('1'), batchClient.deeply.nested.userNameById.query('2')])
      ).resolves.toEqual([{ id: '1', name: 'Malo' }, 'User 2'])
    })

    test('throwing error works', async () => {
      server.use(
        mswTrpc.deeply.nested.userById.query(() => {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Resource not found' })
        })
      )

      await expect(trpc.deeply.nested.userById.query('1')).rejects.toMatchObject({
        message: 'Resource not found',
        data: { code: 'NOT_FOUND', httpStatus: 404, path: 'deeply.nested.userById' },
        shape: {
          message: 'Resource not found',
          code: -32004,
          data: { code: 'NOT_FOUND', httpStatus: 404, path: 'deeply.nested.userById' },
        },
        meta: {
          response: expect.any(Response),
          responseJSON: {
            error: {
              message: 'Resource not found',
              code: -32004,
              data: { code: 'NOT_FOUND', httpStatus: 404, path: 'deeply.nested.userById' },
            },
          },
        },
      })
    })
  })
})
