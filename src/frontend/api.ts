/** Calls the backend. Errors have a message for the user. */
export async function post<T>(route: string, body: object, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('The app does not answer. Is it still running in the terminal?')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? `The app answered with HTTP ${response.status}`)
  return data
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
