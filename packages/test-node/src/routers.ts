import { initTRPC } from '@trpc/server'

const t = initTRPC.create()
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
    description: input.get('description'),
  })),
  uploadBytes: t.procedure.input(octetInputParser).mutation(async ({ input }) => new Response(input).text()),
  deleteAllUsers: t.procedure.mutation(() => {
    return true
  }),
})

const nestedRouter = t.router({ deeply: { nested: appRouter } })

export type NestedAppRouter = typeof nestedRouter
export type AppRouter = typeof appRouter
