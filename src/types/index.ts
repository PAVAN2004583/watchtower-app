export type MonitorStatus = 'Operational' | 'Degraded' | 'Down' | 'Unknown'
export type IncidentStatus = 'Ongoing' | 'Resolved'
export type MonitorInterval = 1 | 5 | 10

export interface CheckResult {
  id: string
  timestamp: string
  status: MonitorStatus
  responseTime: number
  httpCode: number
  error?: string
}

export interface Incident {
  id: string
  monitorId: string
  title: string
  description: string
  status: IncidentStatus
  startedAt: string
  resolvedAt?: string
  durationMinutes?: number
  reason: string
}

export interface MonitorSettings {
  interval: MonitorInterval
  timeout: number
  expectedCodes: number[]
  notifications: 'email' | 'slack' | 'sms' | 'none'
}

export interface Monitor {
  id: string
  name: string
  url: string
  status: MonitorStatus
  responseTime: number
  uptime: number
  uptime24h: number
  uptime7d: number
  uptime30d: number
  lastChecked: string
  lastCheckedAt?: string
  paused: boolean
  favicon: string
  interval: MonitorInterval
  timeout: number
  expectedCodes: number[]
  notifications: MonitorSettings['notifications']
  checks: CheckResult[]
  incidents: Incident[]
}

export interface ClientUser {
  id: string
  name: string
  email: string
  isAdmin: boolean
}

export interface AdminClientRecord {
  id: string
  name: string
  email: string
  createdAt: string
  monitors: Monitor[]
}

export interface SignUpInput {
  name: string
  email: string
  password: string
}

export interface SignInInput {
  email: string
  password: string
}

export interface DashboardSummary {
  totalMonitors: number
  operational: number
  incidents: number
  averageResponseTime: number
}

export interface CreateMonitorInput {
  name: string
  url: string
  interval: MonitorInterval
  timeout: number
  expectedCodes: string
  notifications: MonitorSettings['notifications']
}

export interface ValidationErrors {
  name?: string
  url?: string
  interval?: string
  timeout?: string
  expectedCodes?: string
}
