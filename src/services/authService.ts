import type { ClientUser, SignInInput, SignUpInput } from '../types'
import { request } from './apiClient'

export const authService = {
  getCurrentUser(): Promise<ClientUser> {
    return request<ClientUser>('/auth/me')
  },

  signIn(data: SignInInput): Promise<ClientUser> {
    return request<ClientUser>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  signUp(data: SignUpInput): Promise<ClientUser> {
    return request<ClientUser>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  async signOut(): Promise<void> {
    await request<{ success: boolean }>('/auth/logout', { method: 'POST' })
  },
}
