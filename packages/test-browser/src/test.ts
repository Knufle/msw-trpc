import { test as testBase } from 'vitest'
import { setupWorker } from 'msw/browser'
import type { SetupWorker } from 'msw/browser'

const worker = setupWorker()
type StartOptions = Parameters<typeof worker.start>[0] & {
  onUnhandledRequest?: 'error'
  onUnhandledFrame?: 'error'
}

export const test = testBase.extend<{ worker: SetupWorker }>({
  worker: [
    async ({}, use) => {
      await worker.start({
        onUnhandledRequest: 'error',
        onUnhandledFrame: 'error',
      } as StartOptions)
      try {
        await use(worker)
      } finally {
        worker.resetHandlers()
        await worker.stop()
      }
    },
    {
      auto: true,
    },
  ],
})
