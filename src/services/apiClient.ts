
export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const API_BASE_URL = 'https://watchtower-api-z4oh.onrender.com'

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/api${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Watchtower-Request': '1',
      ...init?.headers,
    },
  })

  const responseText = await response.text()
  let body: T | { error: string }

  if (!responseText.trim()) {
    throw new ApiError(
      response.ok
        ? 'The server returned an empty response. Check that the Watchtower API is running.'
        : `The server returned an empty error response (${response.status}). Check that the Watchtower API is running.`,
      response.status,
    )
  }

  try {
    body = JSON.parse(responseText) as T | { error: string }
  } catch {
    throw new ApiError(
      response.ok
        ? 'The server returned an unreadable response. Check the Watchtower API logs.'
        : `The server returned an unreadable error response (${response.status}). Check the Watchtower API logs.`,
      response.status,
    )
  }

  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in body
        ? body.error
        : `Request failed (${response.status})`

    if (response.status === 401 && path !== '/auth/login') {
      window.dispatchEvent(new CustomEvent('watchtower:unauthorized'))
    }

    throw new ApiError(message, response.status)
  }

  return body as T
}
