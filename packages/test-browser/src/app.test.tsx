import { describe, expect } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createTRPCClient, httpBatchLink as clientHttpBatchLink } from '@trpc/client'
import { createTRPCMsw, httpBatchLink, httpLink } from '../../msw-trpc/src/index.ts'
import type { PropsWithChildren } from 'react'
import superjson from 'superjson'
import { test } from './test.ts'
import { trpcClient } from './trpc.ts'

import type { AppRouter } from './router.ts'
import { App } from './app.tsx'

const mswTrpc = createTRPCMsw<AppRouter>({
  transformer: { input: superjson, output: superjson },
  links: [
    httpLink({
      url: 'http://localhost:3000/trpc',
      headers() {
        return {
          'content-type': 'application/json',
        }
      },
    }),
  ],
})

const MockedProviders = (props: PropsWithChildren) => {
  const queryClient = new QueryClient()

  return <QueryClientProvider client={queryClient}>{props.children}</QueryClientProvider>
}

describe('basics', () => {
  test('should render', async () => {
    render(<App />, { wrapper: MockedProviders })

    const div = page.getByText('Hello')

    await expect.element(div).toBeInTheDocument()
  })

  test('with msw', async ({ worker }) => {
    worker.use(
      mswTrpc.userById.query(({ input }) => {
        return { id: input, name: 'Tutu' }
      })
    )

    render(<App />, { wrapper: MockedProviders })

    const div = page.getByText('Tutu')

    await expect.element(div).toBeInTheDocument()
  })

  test('with FormData mutations', async ({ worker }) => {
    worker.use(
      mswTrpc.uploadForm.mutation(({ input }) => {
        expect(input).toBeInstanceOf(FormData)
        return { name: input.get('name') }
      })
    )

    const input = new FormData()
    input.set('name', 'report.csv')

    await expect(trpcClient.uploadForm.mutate(input)).resolves.toEqual({ name: 'report.csv' })
  })

  test('with octet-stream mutations', async ({ worker }) => {
    worker.use(
      mswTrpc.uploadBytes.mutation(async ({ input }) => {
        expect(input).toBeInstanceOf(Blob)
        if (!(input instanceof Blob)) {
          throw new Error('Expected Blob')
        }

        return input.text()
      })
    )

    await expect(trpcClient.uploadBytes.mutate(new Blob(['browser bytes']))).resolves.toBe('browser bytes')
  })

  test('with httpBatchLink queries', async ({ worker }) => {
    const batchMswTrpc = createTRPCMsw<AppRouter>({
      transformer: { input: superjson, output: superjson },
      links: [httpBatchLink({ url: 'http://localhost:3000/trpc' })],
    })
    const batchClient = createTRPCClient<AppRouter>({
      links: [
        clientHttpBatchLink({
          transformer: superjson,
          url: 'http://localhost:3000/trpc',
        }),
      ],
    })

    worker.use(
      batchMswTrpc.userById.query(({ input }) => ({ id: input, name: 'Malo' })),
      batchMswTrpc.userNameById.query(({ input }) => `User ${input}`)
    )

    await expect(Promise.all([batchClient.userById.query('1'), batchClient.userNameById.query('2')])).resolves.toEqual([
      { id: '1', name: 'Malo' },
      'User 2',
    ])
  })
})
