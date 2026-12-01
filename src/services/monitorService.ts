import type { CreateMonitorInput, Monitor } from '../types'
import { request } from './apiClient'

export const monitorService = {
  getMonitors(): Promise<Monitor[]> {
    return request<Monitor[]>('/monitors')
  },

  getMonitorById(id: string): Promise<Monitor> {
    return request<Monitor>(`/monitors/${encodeURIComponent(id)}`)
  },

  createMonitor(data: CreateMonitorInput): Promise<Monitor> {
    return request<Monitor>('/monitors', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  updateMonitor(id: string, updates: Partial<Monitor>): Promise<Monitor> {
    return request<Monitor>(`/monitors/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    })
  },

  async deleteMonitor(id: string): Promise<void> {
    await request<{ success: boolean }>(`/monitors/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  checkMonitor(id: string): Promise<Monitor> {
    return request<Monitor>(`/monitors/${encodeURIComponent(id)}/check`, {
      method: 'POST',
    })
  },
}
