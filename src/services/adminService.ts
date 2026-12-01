import type { AdminClientRecord } from '../types'
import { request } from './apiClient'

export const adminService = {
  getClients(): Promise<AdminClientRecord[]> {
    return request<AdminClientRecord[]>('/admin/clients')
  },
}
