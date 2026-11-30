import { initTRPC } from '@trpc/server'
import SuperJSON from 'superjson'

const t = initTRPC.create({ transformer: SuperJSON })
const formDataParser = {
  _input: undefined as unknown as FormData,
  _output: undefined as unknown as FormData,
  parse(input: unknown) {
    if (!(input instanceof FormData)) {
      throw new Error('Expected FormData')
    }

    return input
  },
}
const octetInputParser = {
  _input: undefined as unknown as Blob | Uint8Array,
  _output: undefined as unknown as ReadableStream,
  parse(input: unknown) {
    if (!(input instanceof ReadableStream)) {
      throw new Error('Expected ReadableStream')
    }

    return input
  },
}

export interface User {
  id: string
  name: string
}

const userList: User[] = [
  {
    id: '1',
    name: 'KATT',
  },
]

const appRouter = t.router({
  userById: t.procedure
    .input((val: unknown) => {
      if (typeof val === 'string') return val

      throw new Error(`Invalid input: ${typeof val}`)
    })
    .query((req) => {
      const { input } = req

      const user = userList.find((u) => u.id === input)

      return user
    }),
  userNameById: t.procedure
    .input((val: unknown) => {
      if (typeof val === 'string') return val

      throw new Error(`Invalid input: ${typeof val}`)
    })
    .query(({ input }) => userList.find((user) => user.id === input)?.name),
  createUser: t.procedure
    .input((val: unknown) => {
      if (typeof val === 'string') return val

      throw new Error(`Invalid input: ${typeof val}`)
    })
    .mutation((req) => {
      const { input } = req

      return {
        id: '2',
        name: input,
      } as User
    }),
  uploadForm: t.procedure.input(formDataParser).mutation(({ input }) => ({
    name: input.get('name'),
  })),
  uploadBytes: t.procedure.input(octetInputParser).mutation(async ({ input }) => new Response(input).text()),
})

export type AppRouter = typeof appRouter
