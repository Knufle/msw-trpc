import { http, HttpResponse } from 'msw'
import { Link } from './links.js'
import { TRPCCombinedDataTransformer, TRPCError } from '@trpc/server'
import {
  TRPC_ERROR_CODES_BY_KEY,
  TRPC_ERROR_CODE_KEY,
  defaultTransformer,
  getHTTPStatusCode,
  getHTTPStatusCodeFromError,
} from '@trpc/server/unstable-core-do-not-import'

import { TRPCMswConfig } from './types.js'

const getQueryInput = (req: Request, transformer: TRPCCombinedDataTransformer) => {
  const inputString = new URL(req.url).searchParams.get('input')

  if (inputString == null) return inputString

  return transformer.input.deserialize(JSON.parse(inputString))
}

const getMutationInput = async (req: Request, transformer: TRPCCombinedDataTransformer) => {
  const contentType = req.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()

  if (contentType === 'multipart/form-data') {
    return req.formData()
  }

  if (contentType === 'application/octet-stream') {
    return req.blob()
  }

  if (contentType && contentType !== 'application/json') {
    throw new TRPCError({
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: `Unsupported content-type "${contentType}"`,
    })
  }

  const bodyText = await req.text()
  if (bodyText.length === 0) return undefined
  const body = JSON.parse(bodyText)

  return transformer.input.deserialize(body)
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const createProcedureUrl = (url: string, path: string) => `${url.replace(/\/$/, '')}/${path}`

const getBatchPaths = (req: Request, baseUrl: string) => {
  const requestUrl = new URL(req.url)
  const basePath = new URL(baseUrl, requestUrl).pathname.replace(/\/$/, '')
  return decodeURIComponent(requestUrl.pathname.slice(basePath.length + 1)).split(',')
}

const getBatchInputs = async (req: Request) => {
  const value =
    req.method === 'GET'
      ? JSON.parse(new URL(req.url).searchParams.get('input') ?? '{}')
      : ((await req.json()) ?? undefined)

  if (value === undefined) {
    return {}
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: '"input" needs to be an object when doing a batch call',
    })
  }

  return value as Record<string, unknown>
}

const dispatchBatchRequest = async (req: Request, baseUrl: string) => {
  const paths = getBatchPaths(req, baseUrl)
  const inputs = await getBatchInputs(req)

  const results = await Promise.all(
    paths.map(async (path, index) => {
      const childUrl = new URL(req.url)
      const requestBase = new URL(baseUrl, req.url)
      childUrl.pathname = `${requestBase.pathname.replace(/\/$/, '')}/${path}`
      childUrl.searchParams.delete('batch')
      childUrl.searchParams.delete('input')

      const input = inputs[index]
      let body: BodyInit | undefined

      if (req.method === 'GET') {
        if (input !== undefined) {
          childUrl.searchParams.set('input', JSON.stringify(input))
        }
      } else {
        body = input === undefined ? undefined : JSON.stringify(input)
      }

      const headers = new Headers(req.headers)
      headers.delete('content-length')

      const response = await fetch(childUrl, {
        method: req.method,
        headers,
        body,
        signal: req.signal,
      })

      return response.json()
    })
  )

  return HttpResponse.json(results, { status: getHTTPStatusCode(results) })
}

const createTrpcHandler = (
  procedureType: 'query' | 'mutation',
  path: string,
  handler: Function | undefined,
  {
    links,
    transformer = defaultTransformer,
  }: {
    // Only support a single link for now
    links: Link[]
    transformer?: TRPCCombinedDataTransformer
  }
) => {
  const [link] = links

  if (!link) {
    throw new Error('No link provided')
  } else if (links.length > 1) {
    throw new Error('Only a single link is supported')
  }

  const { type: handlerType, url, methodOverride } = link({ type: procedureType, path })

  if (!handler && (procedureType === 'query' || procedureType === 'mutation')) {
    throw new Error('Handler is required for query and mutation procedures')
  }

  if (handlerType === 'http' || handlerType === 'httpBatch') {
    if (procedureType === 'query' || procedureType === 'mutation') {
      const getInput = procedureType === 'mutation' || methodOverride === 'POST' ? getMutationInput : getQueryInput
      const httpHandler = procedureType === 'mutation' || methodOverride === 'POST' ? http.post : http.get

      const procedureUrl = createProcedureUrl(url, path)
      const matcher =
        handlerType === 'httpBatch'
          ? new RegExp(`${escapeRegExp(url.replace(/\/$/, ''))}/(?:[^/,]+,)*${escapeRegExp(path)}(?:,[^/,]+)*$`)
          : new RegExp(`${escapeRegExp(procedureUrl)}$`)

      return httpHandler(matcher, async (params) => {
        try {
          if (handlerType === 'httpBatch' && new URL(params.request.url).searchParams.get('batch') === '1') {
            return await dispatchBatchRequest(params.request, url)
          }

          const input = await getInput(params.request, transformer)
          const body = await handler!({ input }) // TS doesn't seem to understand that handler is defined here, despite the check above
          return HttpResponse.json({ result: { data: transformer.output.serialize(body) } })
        } catch (e) {
          if (!(e instanceof Error)) {
            throw e
          }
          if (!('code' in e)) {
            throw e
          }

          const status = getHTTPStatusCodeFromError(e as TRPCError)
          const { name: _, ...otherErrorData } = e
          const jsonError = {
            message: e.message,
            code: TRPC_ERROR_CODES_BY_KEY[e.code as TRPC_ERROR_CODE_KEY],
            data: { ...otherErrorData, code: e.code, httpStatus: status, path },
          }
          return HttpResponse.json({ error: transformer.output.serialize(jsonError) }, { status })
        }
      })
    }
  }

  throw new Error('Unknown handler type')
}

export const trpc = {
  query: (path: string, handler: Function, opts: TRPCMswConfig) => createTrpcHandler('query', path, handler, opts),
  mutation: (path: string, handler: Function, opts: TRPCMswConfig) =>
    createTrpcHandler('mutation', path, handler, opts),
}
