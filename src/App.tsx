import { useEffect, useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowRight,
  AlertTriangle,
  Bell,
  Gauge,
  Globe,
  LayoutGrid,
  LockKeyhole,
  LogOut,
  Menu,
  MonitorCog,
  Plus,
  RadioTower,
  Search,
  Settings,
  ShieldCheck,
  Siren,
  Sparkles,
  Shield,
  TriangleAlert,
  RotateCw,
  Users,
  X,
} from 'lucide-react'
import { adminService } from './services/adminService'
import { authService } from './services/authService'
import { monitorService } from './services/monitorService'
import type { AdminClientRecord, ClientUser, CreateMonitorInput, Monitor, MonitorStatus } from './types'

const routeTitles: Record<string, string> = {
  '/': 'Overview',
  '/monitors': 'Monitors',
  '/incidents': 'Incidents',
  '/analytics': 'Analytics',
  '/settings': 'Settings',
  '/admin': 'Administrator',
}

type Toast = { id: number; title: string; message: string }

type RangeKey = '1h' | '24h' | '7d' | '30d'

type MonitorTab = 'overview' | 'checks' | 'incidents' | 'settings'

const statusStyles: Record<MonitorStatus, string> = {
  Operational: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/35',
  Degraded: 'bg-amber-500/15 text-amber-200 ring-1 ring-inset ring-amber-500/35',
  Down: 'bg-red-500/15 text-red-300 ring-1 ring-inset ring-red-500/35',
  Unknown: 'bg-slate-500/15 text-slate-300 ring-1 ring-inset ring-slate-500/35',
}

function getSummary(monitors: Monitor[]) {
  const checkedMonitors = monitors.filter((monitor) => monitor.checks.length > 0)
  return {
    totalMonitors: monitors.length,
    operational: monitors.filter((monitor) => monitor.status === 'Operational').length,
    incidents: monitors.reduce((total, monitor) => total + monitor.incidents.filter((incident) => incident.status === 'Ongoing').length, 0),
    averageResponseTime: checkedMonitors.length
      ? Math.round(checkedMonitors.reduce((total, monitor) => total + monitor.responseTime, 0) / checkedMonitors.length)
      : 0,
  }
}

function getRecentIncidents(monitors: Monitor[]) {
  return monitors
    .flatMap((monitor) =>
      monitor.incidents.map((incident) => ({
        ...incident,
        monitorName: monitor.name,
      })),
    )
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
}

function getChartForRange(monitors: Monitor[], range: RangeKey) {
  const rangeMs: Record<RangeKey, number> = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  }
  const cutoff = Date.now() - rangeMs[range]
  return monitors
    .flatMap((monitor) =>
      monitor.checks.map((check) => ({
        label: new Date(check.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        value: check.responseTime,
        monitor: monitor.name,
        timestamp: check.timestamp,
      })),
    )
    .filter((check) => new Date(check.timestamp).getTime() >= cutoff)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-100)
}

function formatDateLabel(value: string) {
  return new Date(value).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatTimer(minutes?: number) {
  if (!minutes) return '—'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`
}

function App() {
  const [monitors, setMonitors] = useState<Monitor[]>([])
  const [loading, setLoading] = useState(true)
  const [authLoading, setAuthLoading] = useState(true)
  const [currentUser, setCurrentUser] = useState<ClientUser | null>(null)
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [isAddOpen, setIsAddOpen] = useState(false)

  useEffect(() => {
    let mounted = true
    const handleUnauthorized = () => {
      if (mounted) {
        setCurrentUser(null)
        setMonitors([])
      }
    }
    window.addEventListener('watchtower:unauthorized', handleUnauthorized)
    void authService.getCurrentUser()
      .then((user) => {
        if (mounted) setCurrentUser(user)
      })
      .catch(() => {
        if (mounted) setCurrentUser(null)
      })
      .finally(() => {
        if (mounted) setAuthLoading(false)
      })
    return () => {
      mounted = false
      window.removeEventListener('watchtower:unauthorized', handleUnauthorized)
    }
  }, [])

  const pushToast = (title: string, message: string) => {
    const id = Date.now()
    setToasts((current) => [...current, { id, title, message }])
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id))
    }, 2600)
  }

  useEffect(() => {
    if (!currentUser) {
      setMonitors([])
      setLoading(false)
      return
    }
    let mounted = true
    const refresh = async (initial = false) => {
      try {
        const data = await monitorService.getMonitors()
        if (mounted) {
          setMonitors(data)
          setError('')
        }
      } catch {
        if (mounted) setError('Unable to connect to the monitoring service. Make sure the Watchtower server is running.')
      } finally {
        if (mounted && initial) setLoading(false)
      }
    }

    void refresh(true)
    const refreshTimer = window.setInterval(() => void refresh(), 10000)
    return () => {
      mounted = false
      window.clearInterval(refreshTimer)
    }
  }, [currentUser])

  const addMonitor = async (data: CreateMonitorInput) => {
    try {
      const monitor = await monitorService.createMonitor(data)
      setMonitors((current) => [monitor, ...current])
      setIsAddOpen(false)
      const checkSummary = monitor.checks.at(-1)
      pushToast(
        'Monitor added',
        checkSummary
          ? `${monitor.name}: ${checkSummary.status}${checkSummary.httpCode ? ` (HTTP ${checkSummary.httpCode})` : ''}.`
          : `${monitor.name} was saved and the first check is pending.`,
      )
      return monitor
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The monitor could not be created.'
      pushToast('Add failed', message)
      throw error
    }
  }

  const checkMonitor = async (id: string) => {
    try {
      const checked = await monitorService.checkMonitor(id)
      setMonitors((current) => current.map((monitor) => monitor.id === id ? checked : monitor))
      const result = checked.checks.at(-1)
      pushToast(
        'Check complete',
        result ? `${checked.name}: ${result.status}${result.httpCode ? ` (HTTP ${result.httpCode})` : ''}.` : `${checked.name} was checked.`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The website could not be checked.'
      pushToast('Check failed', message)
    }
  }

  const deleteMonitor = async (id: string) => {
    const confirmed = window.confirm('Delete this monitor? This action cannot be undone.')
    if (!confirmed) return

    try {
      await monitorService.deleteMonitor(id)
      setMonitors((current) => current.filter((monitor) => monitor.id !== id))
      pushToast('Monitor deleted', 'The monitor was removed from the dashboard.')
    } catch {
      pushToast('Delete failed', 'The monitor could not be deleted at this time.')
    }
  }

  const togglePauseMonitor = async (id: string) => {
    const target = monitors.find((monitor) => monitor.id === id)
    if (!target) return
    try {
      const updated = await monitorService.updateMonitor(id, { paused: !target.paused })
      setMonitors((current) =>
        current.map((monitor) => (monitor.id === id ? { ...monitor, ...updated } : monitor)),
      )
      pushToast(
        updated.paused ? 'Monitoring paused' : 'Monitoring resumed',
        `${target.name} ${updated.paused ? 'is paused' : 'is active again'}.`,
      )
    } catch {
      pushToast('Update failed', 'The status change could not be applied.')
    }
  }

  const signOut = async () => {
    try {
      await authService.signOut()
      setCurrentUser(null)
      setMonitors([])
      setLoading(false)
    } catch (error) {
      pushToast('Sign out failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }

  return (
    <BrowserRouter>
      {authLoading ? (
        <div className="watchtower-auth min-h-screen" aria-live="polite">
          <div className="watchtower-auth-loading"><RadioTower className="h-5 w-5" /> Establishing secure watch...</div>
        </div>
      ) : !currentUser ? (
        <Routes>
          <Route path="/signup" element={<AuthPage mode="signup" onAuthenticated={setCurrentUser} />} />
          <Route path="*" element={<AuthPage mode="login" onAuthenticated={setCurrentUser} />} />
        </Routes>
      ) : (
      <div className="watchtower-shell min-h-screen bg-[#09111b] text-slate-100">
        <div className="flex min-h-screen">
          <AppLayout
            monitors={monitors}
            loading={loading}
            currentUser={currentUser}
            onSignOut={signOut}
            onAddMonitor={() => setIsAddOpen(true)}
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
          >
            <Routes>
              <Route
                path="/"
                element={
                  <OverviewPage
                    monitors={monitors}
                    loading={loading}
                    error={error}
                    onAddMonitor={() => setIsAddOpen(true)}
                    onDeleteMonitor={deleteMonitor}
                    onToggleMonitor={togglePauseMonitor}
                    onCheckMonitor={checkMonitor}
                  />
                }
              />
              <Route
                path="/monitors"
                element={
                  <MonitorsPage
                    monitors={monitors}
                    loading={loading}
                    onAddMonitor={() => setIsAddOpen(true)}
                    onDeleteMonitor={deleteMonitor}
                    onToggleMonitor={togglePauseMonitor}
                    onCheckMonitor={checkMonitor}
                  />
                }
              />
              <Route path="/monitors/:id" element={<MonitorDetailsPage monitors={monitors} onCheckMonitor={checkMonitor} />} />
              <Route path="/incidents" element={<IncidentsPage monitors={monitors} />} />
              <Route path="/analytics" element={<AnalyticsPage monitors={monitors} />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route
                path="/admin"
                element={currentUser.isAdmin ? <AdminPage /> : <Navigate to="/" replace />}
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppLayout>
        </div>

        {isAddOpen && <AddMonitorModal onClose={() => setIsAddOpen(false)} onSubmit={addMonitor} />}

        <div className="pointer-events-none fixed right-4 top-4 z-50 flex w-80 flex-col gap-3">
          {toasts.map((toast) => (
            <div key={toast.id} className="pointer-events-auto rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl shadow-slate-950/50 backdrop-blur-sm">
              <div className="text-sm font-semibold text-white">{toast.title}</div>
              <div className="mt-1 text-xs text-slate-300">{toast.message}</div>
            </div>
          ))}
        </div>
      </div>
      )}
    </BrowserRouter>
  )
}

function AuthPage({
  mode,
  onAuthenticated,
}: {
  mode: 'login' | 'signup'
  onAuthenticated: (user: ClientUser) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()
  const isSignUp = mode === 'signup'

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const user = isSignUp
        ? await authService.signUp({ name, email, password })
        : await authService.signIn({ email, password })
      onAuthenticated(user)
      navigate('/', { replace: true })
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to authenticate. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="watchtower-auth min-h-screen">
      <div className="watchtower-auth-frame">
        <section className="watchtower-auth-story">
          <Link to="/" className="watchtower-auth-brand">
            <span className="watchtower-auth-mark"><RadioTower className="h-5 w-5" /></span>
            <span>WATCHTOWER <span className="watchtower-auth-brand-caption">/ CONTROL ROOM</span></span>
          </Link>
          <div className="watchtower-auth-copy">
            <p className="watchtower-auth-eyebrow"><span className="watchtower-live-dot" /> ALWAYS ON WATCH</p>
            <h1>Know the moment<br />something changes.</h1>
            <p className="watchtower-auth-description">One clear view of every endpoint, every check, and every incident that matters.</p>
          </div>
          <div className="watchtower-auth-radar" aria-hidden="true">
            <span /><span /><span /><RadioTower className="h-8 w-8" />
          </div>
          <p className="watchtower-auth-footnote">RELIABILITY, IN CLEAR VIEW.</p>
        </section>

        <section className="watchtower-auth-panel">
          <div className="watchtower-auth-form-wrap">
            <p className="watchtower-auth-kicker">{isSignUp ? 'CREATE YOUR ACCOUNT' : 'WELCOME BACK'}</p>
            <h2>{isSignUp ? 'Join the watch.' : 'Your watch is waiting.'}</h2>
            <p className="watchtower-auth-subtitle">{isSignUp ? 'Set up your private monitoring workspace.' : 'Sign in to return to your control room.'}</p>

            <form className="watchtower-auth-form" onSubmit={(event) => void submit(event)}>
              {isSignUp && (
                <label>
                  <span>Your name</span>
                  <input
                    type="text"
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={80}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="How should we address you?"
                  />
                </label>
              )}
              <label>
                <span>Email address</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@company.com"
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  type="password"
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  required
                  minLength={isSignUp ? 12 : 1}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={isSignUp ? 'At least 12 characters' : 'Enter your password'}
                />
              </label>
              {error && <p className="watchtower-auth-error" role="alert">{error}</p>}
              <button className="watchtower-auth-submit" type="submit" disabled={submitting}>
                {submitting ? 'Securing your session...' : isSignUp ? 'Create account' : 'Sign in'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>

            <p className="watchtower-auth-switch">
              {isSignUp ? 'Already have an account?' : 'New to Watchtower?'}{' '}
              <Link to={isSignUp ? '/signin' : '/signup'}>{isSignUp ? 'Sign in' : 'Create an account'}</Link>
            </p>
            <p className="watchtower-auth-security"><LockKeyhole className="h-3.5 w-3.5" /> Your monitors are private to your account.</p>
          </div>
        </section>
      </div>
    </main>
  )
}

function AppLayout({
  monitors,
  loading,
  currentUser,
  onSignOut,
  onAddMonitor,
  sidebarOpen,
  setSidebarOpen,
  children,
}: {
  monitors: Monitor[]
  loading: boolean
  currentUser: ClientUser
  onSignOut: () => void
  onAddMonitor: () => void
  sidebarOpen: boolean
  setSidebarOpen: (value: boolean) => void
  children: React.ReactNode
}) {
  const location = useLocation()
  const title = routeTitles[location.pathname] ?? 'Overview'

  const navItems = [
    { to: '/', icon: LayoutGrid, label: 'Overview' },
    { to: '/monitors', icon: MonitorCog, label: 'Monitors' },
    { to: '/incidents', icon: Siren, label: 'Incidents' },
    { to: '/analytics', icon: Gauge, label: 'Analytics' },
    { to: '/settings', icon: Settings, label: 'Settings' },
    ...(currentUser.isAdmin ? [{ to: '/admin', icon: Shield, label: 'Administrator' }] : []),
  ]

  return (
    <>
      <aside className={`fixed inset-y-0 left-0 z-30 w-72 shrink-0 border-r border-slate-800 bg-[#0d1724] p-4 transition-transform duration-200 lg:static lg:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
        <div className="flex h-full flex-col">
          <div className="watchtower-brand mb-8 flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center gap-3">
              <div className="watchtower-brand-mark flex h-10 w-10 items-center justify-center rounded-xl bg-[#1d4ed8] text-base font-bold text-white">
                <RadioTower className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-white">Watchtower</div>
                <div className="text-[9px] font-semibold uppercase tracking-[0.2em] text-slate-500">Site reliability</div>
              </div>
            </div>
            <button type="button" className="rounded-lg border border-slate-700 p-1 text-slate-300 lg:hidden" onClick={() => setSidebarOpen(false)}>
              <X className="h-4 w-4" />
            </button>
          </div>

          <nav className="space-y-2">
            {navItems.map(({ to, icon: Icon, label }) => (
              <NavLink
                key={to}
                to={to}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
                    isActive
                      ? 'bg-slate-800 text-white ring-1 ring-inset ring-blue-500/35'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="mt-auto rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-amber-800 text-sm font-semibold text-slate-950">{currentUser.name.slice(0, 1).toUpperCase()}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-white">{currentUser.name}</div>
                <div className="truncate text-xs text-slate-400">{currentUser.email}</div>
              </div>
              <button type="button" onClick={onSignOut} aria-label="Sign out" title="Sign out" className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
      <header className="border-b border-slate-800 bg-[#0b1320]/80 px-4 py-4 backdrop-blur-sm lg:px-6">
        <div className="flex min-w-0 items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button type="button" className="rounded-xl border border-slate-700 p-2 text-slate-200 lg:hidden" onClick={() => setSidebarOpen(true)}>
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-500">Watchtower / Control room</p>
              <h1 className="text-2xl font-semibold text-white">{title}</h1>
            </div>
          </div>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
            <div className="hidden min-w-[220px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-slate-400 md:flex">
              <Search className="h-4 w-4" />
              <input aria-label="Search" placeholder="Search monitors" className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none" />
            </div>
            <button type="button" className="rounded-xl border border-slate-700 bg-slate-900/80 p-2.5 text-slate-200">
              <Bell className="h-4 w-4" />
            </button>
            <button type="button" onClick={onAddMonitor} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2.5 text-sm font-medium text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500">
              <Plus className="h-4 w-4" />
              Add Monitor
            </button>
          </div>
        </div>
      </header>

      {!loading && (
        <div className="watchtower-statusbar border-b border-slate-800 bg-slate-900/40 px-4 py-3 text-sm text-slate-300 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={`flex items-center gap-2 ${monitors.some((monitor) => monitor.status === 'Down') ? 'text-red-300' : monitors.some((monitor) => monitor.status === 'Degraded') ? 'text-amber-300' : 'text-emerald-300'}`}>
            <span className="watchtower-live-dot" />
            <span className="font-semibold uppercase tracking-[0.12em]">
              {monitors.length === 0
                ? 'No monitors yet'
                : monitors.some((monitor) => monitor.status === 'Down')
                  ? 'Attention required'
                  : monitors.some((monitor) => monitor.status === 'Degraded')
                    ? 'Performance degraded'
                    : 'All monitored sites operational'}
            </span>
          </div>
          <span className="text-xs text-slate-500">{monitors.length} {monitors.length === 1 ? 'monitor' : 'monitors'} on watch</span>
          </div>
        </div>
      )}
      {children}
      </div>
    </>
  )
}

function AdminPage() {
  const [clients, setClients] = useState<AdminClientRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    void adminService.getClients()
      .then((data) => {
        if (mounted) setClients(data)
      })
      .catch((requestError) => {
        if (mounted) {
          setError(requestError instanceof Error ? requestError.message : 'Unable to load client data.')
        }
      })
      .finally(() => {
        if (mounted) setLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [])

  const monitors = clients.flatMap((client) => client.monitors)
  const downMonitors = monitors.filter((monitor) => monitor.status === 'Down').length

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 lg:p-6">
      <section className="rounded-2xl border border-amber-500/20 bg-amber-500/[0.04] p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-2.5 text-amber-200">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">Administrator control room</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-400">
              Read-only overview of client accounts, monitors, checks, and incident history. Credentials and session data are never included.
            </p>
          </div>
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">Loading client records…</div>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-3">
            <AdminMetric icon={Users} label="Client accounts" value={clients.length} />
            <AdminMetric icon={MonitorCog} label="Monitors" value={monitors.length} />
            <AdminMetric icon={TriangleAlert} label="Currently down" value={downMonitors} />
          </section>

          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-white">Clients and monitoring data</h2>
              <p className="mt-1 text-sm text-slate-500">Expand an account or monitor to review its retained records.</p>
            </div>
            {clients.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">No client accounts have registered yet.</div>
            ) : clients.map((client) => (
              <details key={client.id} className="group rounded-2xl border border-slate-800 bg-slate-900/50">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4 marker:hidden">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/15 font-semibold text-amber-200">
                      {client.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-white">{client.name}</div>
                      <div className="truncate text-sm text-slate-400">{client.email}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-slate-400">
                    <span>{client.monitors.length} {client.monitors.length === 1 ? 'monitor' : 'monitors'}</span>
                    <span>Joined {new Date(client.createdAt).toLocaleDateString()}</span>
                    <span className="text-amber-200 group-open:rotate-180">⌄</span>
                  </div>
                </summary>
                <div className="space-y-3 border-t border-slate-800 p-4">
                  {client.monitors.length === 0 ? (
                    <p className="text-sm text-slate-500">No monitors for this account.</p>
                  ) : client.monitors.map((monitor) => (
                    <details key={monitor.id} className="rounded-xl border border-slate-800 bg-black/20">
                      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 p-3 marker:hidden">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100">{monitor.name}</div>
                          <div className="break-all text-xs text-slate-500">{monitor.url}</div>
                        </div>
                        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[monitor.status]}`}>{monitor.status}</span>
                        <div className="w-full text-xs text-slate-500 sm:w-auto">
                          {monitor.checks.length} checks · {monitor.incidents.length} incidents · checked {monitor.lastChecked}
                        </div>
                      </summary>
                      <div className="grid gap-4 border-t border-slate-800 p-3 xl:grid-cols-2">
                        <div>
                          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Check history ({monitor.checks.length})</h3>
                          <div className="max-h-80 space-y-1 overflow-auto">
                            {monitor.checks.length === 0 ? <p className="text-xs text-slate-500">No checks recorded.</p> : monitor.checks.slice().reverse().map((check) => (
                              <div key={check.id} className="flex flex-wrap justify-between gap-x-3 rounded-lg bg-slate-950/60 px-2.5 py-2 text-xs">
                                <span className="text-slate-300">{new Date(check.timestamp).toLocaleString()}</span>
                                <span className={statusStyles[check.status]}>{check.status}{check.httpCode ? ` · HTTP ${check.httpCode}` : ''} · {check.responseTime} ms</span>
                                {check.error && <span className="w-full break-words text-red-300">{check.error}</span>}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Incident history ({monitor.incidents.length})</h3>
                          <div className="max-h-80 space-y-2 overflow-auto">
                            {monitor.incidents.length === 0 ? <p className="text-xs text-slate-500">No incidents recorded.</p> : monitor.incidents.slice().reverse().map((incident) => (
                              <div key={incident.id} className="rounded-lg bg-slate-950/60 p-2.5">
                                <div className="flex flex-wrap justify-between gap-2 text-xs">
                                  <span className="font-medium text-slate-200">{incident.title}</span>
                                  <span className={incident.status === 'Ongoing' ? 'text-red-300' : 'text-emerald-300'}>{incident.status}</span>
                                </div>
                                <p className="mt-1 text-xs text-slate-400">{incident.description}</p>
                                <p className="mt-1 text-[11px] text-slate-500">
                                  Started {new Date(incident.startedAt).toLocaleString()}
                                  {incident.resolvedAt ? ` · Resolved ${new Date(incident.resolvedAt).toLocaleString()}` : ''}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            ))}
          </section>
        </>
      )}
    </main>
  )
}

function AdminMetric({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
      <div className="flex items-center justify-between text-sm text-slate-400">
        <span>{label}</span>
        <Icon className="h-4 w-4 text-amber-200" />
      </div>
      <div className="mt-3 text-3xl font-semibold text-white">{value}</div>
    </div>
  )
}

function OverviewPage({
  monitors,
  loading,
  error,
  onAddMonitor,
  onDeleteMonitor,
  onToggleMonitor,
  onCheckMonitor,
}: {
  monitors: Monitor[]
  loading: boolean
  error: string
  onAddMonitor: () => void
  onDeleteMonitor: (id: string) => void
  onToggleMonitor: (id: string) => void
  onCheckMonitor: (id: string) => void
}) {
  const summary = useMemo(() => getSummary(monitors), [monitors])
  const incidents = useMemo(() => getRecentIncidents(monitors).slice(0, 4), [monitors])
  const [range, setRange] = useState<RangeKey>('24h')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'All' | MonitorStatus>('All')
  const [sortBy, setSortBy] = useState('response')

  const filteredMonitors = useMemo(() => {
    const lower = query.toLowerCase()
    return monitors
      .filter((monitor) => {
        const matchesQuery = !lower || monitor.name.toLowerCase().includes(lower) || monitor.url.toLowerCase().includes(lower)
        const matchesStatus = statusFilter === 'All' || monitor.status === statusFilter
        return matchesQuery && matchesStatus
      })
      .sort((a, b) => {
        if (sortBy === 'response') return a.responseTime - b.responseTime
        if (sortBy === 'uptime') return b.uptime - a.uptime
        if (sortBy === 'lastChecked') return (b.lastCheckedAt ?? '').localeCompare(a.lastCheckedAt ?? '')
        return a.name.localeCompare(b.name)
      })
  }, [monitors, query, sortBy, statusFilter])

  const chartData = useMemo(() => getChartForRange(monitors, range), [monitors, range])

  if (loading) {
    return (
      <PageFrame>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-32 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/80" />
          ))}
        </div>
      </PageFrame>
    )
  }

  if (error) {
    return (
      <PageFrame>
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-red-200">{error}</div>
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="watchtower-page-kicker mb-2 inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-300">
            <RadioTower className="h-3.5 w-3.5" />
            Active watch
          </p>
          <p className="text-sm text-slate-400">Every endpoint in view. Every incident on the record.</p>
        </div>
        <button type="button" onClick={onAddMonitor} className="inline-flex items-center gap-2 self-start rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-blue-600/20 hover:bg-blue-500">
          <Plus className="h-4 w-4" />
          Add Monitor
        </button>
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Total Monitors" value={String(summary.totalMonitors)} caption="Active checks" icon={<Globe className="h-5 w-5" />} />
        <SummaryCard label="Operational" value={String(summary.operational)} caption="Healthy endpoints" icon={<ShieldCheck className="h-5 w-5" />} accent="emerald" />
        <SummaryCard label="Incidents" value={String(summary.incidents)} caption="Active issues" icon={<AlertTriangle className="h-5 w-5" />} accent="red" />
        <SummaryCard label="Average Response Time" value={`${summary.averageResponseTime} ms`} caption="Across all monitors" icon={<Gauge className="h-5 w-5" />} accent="blue" />
      </div>

      <section className="mt-6 rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4 shadow-xl shadow-slate-950/20">
        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-white">Website monitoring</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-300">
              <Search className="h-4 w-4" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" className="w-28 bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none" />
            </div>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'All' | MonitorStatus)} className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200 focus:outline-none">
              <option value="All">All status</option>
              <option value="Operational">Operational</option>
              <option value="Degraded">Degraded</option>
              <option value="Down">Down</option>
              <option value="Unknown">Unknown</option>
            </select>
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200 focus:outline-none">
              <option value="response">Sort: Response</option>
              <option value="uptime">Sort: Uptime</option>
              <option value="lastChecked">Sort: Last Checked</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full border-separate border-spacing-y-2 text-left">
            <thead>
              <tr className="text-xs uppercase tracking-[0.15em] text-slate-500">
                <th className="px-3 pb-2">Website / Monitor Name</th>
                <th className="px-3 pb-2">URL</th>
                <th className="px-3 pb-2">Current Status</th>
                <th className="px-3 pb-2">Response Time</th>
                <th className="px-3 pb-2">Uptime</th>
                <th className="px-3 pb-2">Last Checked</th>
                <th className="px-3 pb-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredMonitors.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8">
                    <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-8 text-center text-slate-300">
                      No monitors match your filters.
                    </div>
                  </td>
                </tr>
              ) : (
                filteredMonitors.map((monitor) => (
                  <tr key={monitor.id} className="rounded-2xl border border-slate-800 bg-slate-950/50 text-sm text-slate-200">
                    <td className="rounded-l-xl px-3 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-xs font-semibold text-slate-200">{monitor.favicon}</div>
                        <div>
                          <div className="font-medium text-white">{monitor.name}</div>
                          <div className="text-xs text-slate-400">{monitor.status}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-300">{monitor.url}</td>
                    <td className="px-3 py-3">
                      <span title={monitor.checks.at(-1)?.error ?? ''} className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[monitor.status]}`}>
                        {monitor.status}
                      </span>
                    </td>
                    <td className="px-3 py-3">{monitor.checks.length ? `${monitor.responseTime} ms` : '—'}</td>
                    <td className="px-3 py-3">{monitor.checks.length ? `${monitor.uptime.toFixed(2)}%` : '—'}</td>
                    <td className="px-3 py-3 text-slate-300">{monitor.lastChecked}</td>
                    <td className="rounded-r-xl px-3 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Link to={`/monitors/${monitor.id}`} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-600">View</Link>
                        <button type="button" onClick={() => onToggleMonitor(monitor.id)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-600">
                          {monitor.paused ? 'Resume' : 'Pause'}
                        </button>
                        <button type="button" onClick={() => onCheckMonitor(monitor.id)} className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-xs text-blue-200 hover:bg-blue-500/20">
                          Check now
                        </button>
                        <button type="button" onClick={() => onDeleteMonitor(monitor.id)} className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200 hover:bg-red-500/20">
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_0.9fr]">
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4 shadow-xl shadow-slate-950/20">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-white">Response time</h3>
            <div className="flex gap-2 rounded-xl border border-slate-700 bg-slate-950/70 p-1">
              {(['1h', '24h', '7d', '30d'] as RangeKey[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setRange(option)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${range === option ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          <div className="h-72">
            {chartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">Response-time history will appear after website checks are recorded.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <YAxis stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '12px' }}
                    labelStyle={{ color: '#e2e8f0' }}
                    formatter={(value, _name, item) => [`${value} ms`, item.payload.monitor]}
                  />
                  <Line type="monotone" dataKey="value" stroke="#60a5fa" strokeWidth={3} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4 shadow-xl shadow-slate-950/20">
          <h3 className="mb-4 text-lg font-semibold text-white">Recent incidents</h3>
          <div className="space-y-3">
            {incidents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-slate-400">No open incidents.</div>
            ) : (
              incidents.map((incident) => (
                <Link key={incident.id} to="/incidents" className="block rounded-xl border border-slate-800 bg-slate-950/50 p-3 transition hover:border-slate-700">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">{incident.monitorName}</div>
                      <div className="mt-1 text-sm text-slate-300">{incident.description}</div>
                    </div>
                    <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-medium ${incident.status === 'Ongoing' ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
                      {incident.status}
                    </span>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                    <span>{formatDateLabel(incident.startedAt)}</span>
                    <span>{formatTimer(incident.durationMinutes)}</span>
                  </div>
                </Link>
              ))
            )}
          </div>
        </section>
      </div>
    </PageFrame>
  )
}

function MonitorsPage({
  monitors,
  loading,
  onAddMonitor,
  onDeleteMonitor,
  onToggleMonitor,
  onCheckMonitor,
}: {
  monitors: Monitor[]
  loading: boolean
  onAddMonitor: () => void
  onDeleteMonitor: (id: string) => void
  onToggleMonitor: (id: string) => void
  onCheckMonitor: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'All' | MonitorStatus>('All')
  const [sortBy, setSortBy] = useState('name')

  const filteredMonitors = useMemo(() => {
    const lower = query.toLowerCase()
    return monitors
      .filter((monitor) => {
        const matchesSearch = !lower || monitor.name.toLowerCase().includes(lower) || monitor.url.toLowerCase().includes(lower)
        const matchesStatus = statusFilter === 'All' || monitor.status === statusFilter
        return matchesSearch && matchesStatus
      })
      .sort((a, b) => {
        if (sortBy === 'response') return a.responseTime - b.responseTime
        if (sortBy === 'uptime') return b.uptime - a.uptime
        if (sortBy === 'lastChecked') return (b.lastCheckedAt ?? '').localeCompare(a.lastCheckedAt ?? '')
        return a.name.localeCompare(b.name)
      })
  }, [monitors, query, sortBy, statusFilter])

  if (loading) {
    return <PageFrame><div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-slate-300">Loading monitors…</div></PageFrame>
  }

  if (filteredMonitors.length === 0) {
    return (
      <PageFrame>
        <div className="flex h-full items-center justify-center">
          <div className="max-w-md rounded-2xl border border-slate-800 bg-[#0f1a2a] p-8 text-center shadow-xl shadow-slate-950/20">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-300">
              <Sparkles className="h-7 w-7" />
            </div>
            <h3 className="text-xl font-semibold text-white">Add your first monitor</h3>
            <p className="mt-2 text-sm text-slate-400">Track uptime, response time, and outages for the websites you care about most.</p>
            <button type="button" onClick={onAddMonitor} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white">
              <Plus className="h-4 w-4" />
              Add Your First Monitor
            </button>
          </div>
        </div>
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-slate-400">
            <Search className="h-4 w-4" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search monitors" className="w-52 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none" />
          </div>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'All' | MonitorStatus)} className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200">
            <option value="All">All statuses</option>
            <option value="Operational">Operational</option>
            <option value="Degraded">Degraded</option>
            <option value="Down">Down</option>
            <option value="Unknown">Unknown</option>
          </select>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200">
            <option value="name">Sort: Name</option>
            <option value="response">Sort: Response</option>
            <option value="uptime">Sort: Uptime</option>
            <option value="lastChecked">Sort: Last Checked</option>
          </select>
        </div>
        <button type="button" onClick={onAddMonitor} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500">
          <Plus className="h-4 w-4" />
          Add Monitor
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-[#0f1a2a]">
        <table className="min-w-full text-left">
          <thead className="border-b border-slate-800 text-xs uppercase tracking-[0.15em] text-slate-500">
            <tr>
              <th className="px-4 py-3">Monitor</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Response</th>
              <th className="px-4 py-3">Uptime</th>
              <th className="px-4 py-3">Checks</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredMonitors.map((monitor) => (
              <tr key={monitor.id} className="border-b border-slate-800 text-sm text-slate-200">
                <td className="px-4 py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800">{monitor.favicon}</div>
                    <div>
                      <div className="font-medium text-white">{monitor.name}</div>
                      <div className="text-xs text-slate-400">{monitor.url}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-4">
                  <span title={monitor.checks.at(-1)?.error ?? ''} className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[monitor.status]}`}>{monitor.status}</span>
                </td>
                <td className="px-4 py-4">{monitor.checks.length ? `${monitor.responseTime} ms` : '—'}</td>
                <td className="px-4 py-4">{monitor.checks.length ? `${monitor.uptime.toFixed(2)}%` : '—'}</td>
                <td className="px-4 py-4">{monitor.checks.length}</td>
                <td className="px-4 py-4 text-right">
                  <div className="flex justify-end gap-2">
                    <Link to={`/monitors/${monitor.id}`} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200">Details</Link>
                    <button type="button" onClick={() => onToggleMonitor(monitor.id)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200">
                      {monitor.paused ? 'Resume' : 'Pause'}
                    </button>
                    <button type="button" onClick={() => onCheckMonitor(monitor.id)} className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-xs text-blue-200">
                      Check now
                    </button>
                    <button type="button" onClick={() => onDeleteMonitor(monitor.id)} className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200">Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PageFrame>
  )
}

function MonitorDetailsPage({
  monitors,
  onCheckMonitor,
}: {
  monitors: Monitor[]
  onCheckMonitor: (id: string) => void
}) {
  const params = useParams()
  const [tab, setTab] = useState<MonitorTab>('overview')
  const monitor = monitors.find((item) => item.id === params.id)

  if (!monitor) {
    return <PageFrame><div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-slate-300">Monitor not found.</div></PageFrame>
  }

  const chartData = monitor.checks.slice(-8).map((check) => ({
    label: new Date(check.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    value: check.responseTime,
  }))
  const lastSuccessfulCheck = monitor.checks.slice().reverse().find((check) => check.status === 'Operational')

  const tabs: MonitorTab[] = ['overview', 'checks', 'incidents', 'settings']

  return (
    <PageFrame>
      <div className="mb-6 rounded-2xl border border-slate-800 bg-[#0f1a2a] p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-lg font-semibold text-white">{monitor.favicon}</div>
            <div>
              <h2 className="text-2xl font-semibold text-white">{monitor.name}</h2>
              <p className="text-sm text-slate-400">{monitor.url}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span title={monitor.checks.at(-1)?.error ?? ''} className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[monitor.status]}`}>{monitor.status}</span>
            <span className="rounded-full border border-slate-700 bg-slate-950/40 px-2.5 py-1 text-xs text-slate-300">{monitor.paused ? 'Paused' : 'Active'}</span>
            <button type="button" onClick={() => onCheckMonitor(monitor.id)} className="inline-flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs font-medium text-blue-200 hover:bg-blue-500/20">
              <RotateCw className="h-3.5 w-3.5" />
              Check now
            </button>
          </div>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-4">
          <MetricCard label="Current status" value={monitor.status} accent="blue" />
          <MetricCard label="Response time" value={monitor.checks.length ? `${monitor.responseTime} ms` : '—'} accent="emerald" />
          <MetricCard label="24h uptime" value={monitor.checks.length ? `${monitor.uptime24h.toFixed(2)}%` : '—'} accent="amber" />
          <MetricCard label="Last successful check" value={lastSuccessfulCheck ? formatDateLabel(lastSuccessfulCheck.timestamp) : '—'} accent="slate" />
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} className={`rounded-xl px-3 py-2 text-sm font-medium capitalize ${tab === item ? 'bg-blue-600 text-white' : 'border border-slate-700 bg-slate-900/80 text-slate-300'}`}>
            {item}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-6 xl:grid-cols-[1.7fr_1fr]">
          <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
            <h3 className="mb-4 text-lg font-semibold text-white">Response time history</h3>
            <div className="h-72">
              {chartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-sm text-slate-400">Waiting for the first website check.</div>
              ) : <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <YAxis stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '12px' }} />
                  <Line type="monotone" dataKey="value" stroke="#60a5fa" strokeWidth={3} />
                </LineChart>
              </ResponsiveContainer>}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
            <h3 className="mb-4 text-lg font-semibold text-white">Monitor config</h3>
            <div className="space-y-3 text-sm text-slate-300">
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2"><span>Monitoring interval</span><span className="text-slate-100">{monitor.interval} min</span></div>
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2"><span>Timeout</span><span className="text-slate-100">{monitor.timeout} ms</span></div>
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2"><span>Expected codes</span><span className="text-slate-100">{monitor.expectedCodes.join(', ')}</span></div>
              <div className="flex justify-between gap-4"><span>Notifications</span><span className="text-slate-100">{monitor.notifications}</span></div>
            </div>
          </section>
        </div>
      )}

      {tab === 'checks' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <div className="space-y-3">
            {monitor.checks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-slate-400">No checks have run yet.</div>
            ) : monitor.checks.slice().reverse().map((check) => (
              <div key={check.id} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3 text-sm">
                <div>
                  <div className="font-medium text-white">{check.httpCode} HTTP</div>
                  <div className="text-slate-400">{formatDateLabel(check.timestamp)}</div>
                  {check.error && <div className="mt-1 text-xs text-red-300">{check.error}</div>}
                  {check.error && <div className="mt-1 text-xs text-red-300">{check.error}</div>}
                </div>
                <div className="flex items-center gap-3">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[check.status]}`}>{check.status}</span>
                  <span className="text-slate-300">{check.responseTime} ms</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'incidents' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <div className="space-y-3">
            {monitor.incidents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-slate-400">No incident history for this monitor.</div>
            ) : (
              monitor.incidents.map((incident) => (
                <div key={incident.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-white">{incident.title}</div>
                      <div className="text-sm text-slate-400">{incident.description}</div>
                    </div>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${incident.status === 'Ongoing' ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'}`}>{incident.status}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-400">
                    <span>Started: {formatDateLabel(incident.startedAt)}</span>
                    <span>Recovered: {incident.resolvedAt ? formatDateLabel(incident.resolvedAt) : '—'}</span>
                    <span>Duration: {formatTimer(incident.durationMinutes)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {tab === 'settings' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <div className="space-y-4 text-sm text-slate-300">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Monitor name</span><span className="text-white">{monitor.name}</span></div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Check interval</span><span className="text-white">{monitor.interval} minutes</span></div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Request timeout</span><span className="text-white">{monitor.timeout} ms</span></div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Expected HTTP codes</span><span className="text-white">{monitor.expectedCodes.join(', ')}</span></div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Alert preference</span><span className="text-white">{monitor.notifications}</span></div>
          </div>
        </section>
      )}
    </PageFrame>
  )
}

function IncidentsPage({ monitors }: { monitors: Monitor[] }) {
  const allIncidents = useMemo(() => getRecentIncidents(monitors), [monitors])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'All' | 'Ongoing' | 'Resolved'>('All')
  const [selectedId, setSelectedId] = useState<string | null>(allIncidents[0]?.id ?? null)

  const filteredIncidents = useMemo(() => {
    return allIncidents.filter((incident) => {
      const matchesFilter = filter === 'All' || incident.status === filter
      const matchesQuery = !query || incident.title.toLowerCase().includes(query.toLowerCase()) || (incident.monitorName ?? '').toLowerCase().includes(query.toLowerCase())
      return matchesFilter && matchesQuery
    })
  }, [allIncidents, filter, query])

  const selectedIncident = filteredIncidents.find((incident) => incident.id === selectedId) ?? filteredIncidents[0]

  return (
    <PageFrame>
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-slate-400">
            <Search className="h-4 w-4" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search incidents" className="w-52 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none" />
          </div>
          <select value={filter} onChange={(event) => setFilter(event.target.value as 'All' | 'Ongoing' | 'Resolved')} className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200">
            <option value="All">All incidents</option>
            <option value="Ongoing">Ongoing</option>
            <option value="Resolved">Resolved</option>
          </select>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.1fr_1.4fr]">
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <h3 className="mb-3 text-lg font-semibold text-white">Incident list</h3>
          <div className="space-y-3">
            {filteredIncidents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-slate-400">No incidents match your filters.</div>
            ) : (
              filteredIncidents.map((incident) => (
                <button key={incident.id} type="button" onClick={() => setSelectedId(incident.id)} className={`w-full rounded-xl border p-3 text-left transition ${selectedIncident?.id === incident.id ? 'border-blue-500/40 bg-blue-500/10' : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">{incident.monitorName}</div>
                      <div className="text-xs text-slate-400">{incident.title}</div>
                    </div>
                    <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-medium ${incident.status === 'Ongoing' ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'}`}>{incident.status}</span>
                  </div>
                  <div className="mt-3 text-xs text-slate-400">{formatDateLabel(incident.startedAt)} · {formatTimer(incident.durationMinutes)}</div>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          {selectedIncident ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-xl font-semibold text-white">{selectedIncident.title}</h3>
                  <p className="text-sm text-slate-400">{selectedIncident.monitorName}</p>
                </div>
                <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${selectedIncident.status === 'Ongoing' ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'}`}>{selectedIncident.status}</span>
              </div>

              <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm text-slate-300">
                <p>{selectedIncident.description}</p>
                <div className="mt-3 text-xs text-slate-400">Reason: {selectedIncident.reason}</div>
              </div>

              <div className="mt-5 space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span className="text-slate-400">Start</span><span className="text-white">{formatDateLabel(selectedIncident.startedAt)}</span></div>
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span className="text-slate-400">Recovery</span><span className="text-white">{selectedIncident.resolvedAt ? formatDateLabel(selectedIncident.resolvedAt) : 'Pending'}</span></div>
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span className="text-slate-400">Duration</span><span className="text-white">{formatTimer(selectedIncident.durationMinutes)}</span></div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-slate-400">No incident details available.</div>
          )}
        </section>
      </div>
    </PageFrame>
  )
}

function AnalyticsPage({ monitors }: { monitors: Monitor[] }) {
  const checkedMonitors = monitors.filter((monitor) => monitor.checks.length > 0)
  const average = Math.round(checkedMonitors.reduce((total, monitor) => total + monitor.responseTime, 0) / Math.max(checkedMonitors.length, 1))
  const uptime = monitors.length ? (monitors.reduce((total, monitor) => total + monitor.uptime, 0) / monitors.length).toFixed(2) : '0.00'
  const slowestMonitors = [...monitors].sort((a, b) => b.responseTime - a.responseTime).slice(0, 4)
  const incidentCounts = monitors
    .flatMap((monitor) => monitor.incidents)
    .reduce<Record<string, number>>((acc, incident) => {
      acc[incident.title] = (acc[incident.title] ?? 0) + 1
      return acc
    }, {})
  const topIncidents = Object.entries(incidentCounts).sort((a, b) => b[1] - a[1]).slice(0, 3)

  const uptimeData = checkedMonitors.map((monitor) => ({ name: monitor.name, uptime: Number(monitor.uptime.toFixed(2)) }))
  const trendData = checkedMonitors.map((monitor) => ({ name: monitor.name, response: monitor.responseTime }))
  const historicalUptime = monitors
    .flatMap((monitor) => monitor.checks)
    .reduce<Record<string, { month: string; total: number; available: number }>>((buckets, check) => {
      const month = new Date(check.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })
      const bucket = buckets[month] ?? { month, total: 0, available: 0 }
      bucket.total += 1
      if (check.status === 'Operational' || check.status === 'Degraded') bucket.available += 1
      buckets[month] = bucket
      return buckets
    }, {})
  const availabilityData = Object.values(historicalUptime)
    .slice(-30)
    .map(({ month, total, available }) => ({ month, value: Number(((available / total) * 100).toFixed(2)) }))

  return (
    <PageFrame>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Overall uptime" value={checkedMonitors.length ? `${uptime}%` : '—'} caption="Based on recorded checks" icon={<ShieldCheck className="h-5 w-5" />} accent="emerald" />
        <SummaryCard label="Average response time" value={checkedMonitors.length ? `${average} ms` : '—'} caption="Based on latest checks" icon={<Gauge className="h-5 w-5" />} accent="blue" />
        <SummaryCard label="Slowest monitors" value={checkedMonitors.length ? `${slowestMonitors[0]?.responseTime ?? 0} ms` : '—'} caption={`${checkedMonitors.length} checked`} icon={<TriangleAlert className="h-5 w-5" />} accent="amber" />
        <SummaryCard label="Most frequent incidents" value={String(topIncidents[0]?.[1] ?? 0)} caption={topIncidents[0]?.[0] ?? 'No incidents'} icon={<Siren className="h-5 w-5" />} accent="red" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <h3 className="mb-4 text-lg font-semibold text-white">Uptime comparison</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={uptimeData}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" stroke="#94a3b8" tickLine={false} axisLine={false} />
                <YAxis stroke="#94a3b8" tickLine={false} axisLine={false} domain={[0, 100]} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '12px' }} />
                <Bar dataKey="uptime" fill="#60a5fa" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <h3 className="mb-4 text-lg font-semibold text-white">Response-time trends</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" stroke="#94a3b8" tickLine={false} axisLine={false} />
                <YAxis stroke="#94a3b8" tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '12px' }} />
                <Area type="monotone" dataKey="response" stroke="#34d399" fill="#34d399" fillOpacity={0.18} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
        <h3 className="mb-4 text-lg font-semibold text-white">Historical availability</h3>
        <div className="h-72">
          {availabilityData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">Historical availability will appear after checks are recorded.</div>
          ) : <ResponsiveContainer width="100%" height="100%">
            <LineChart data={availabilityData}>
              <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="month" stroke="#94a3b8" tickLine={false} axisLine={false} />
              <YAxis stroke="#94a3b8" tickLine={false} axisLine={false} domain={[97, 100]} />
              <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '12px' }} />
              <Line type="monotone" dataKey="value" stroke="#a78bfa" strokeWidth={3} dot={{ r: 4 }} />
            </LineChart>
          </ResponsiveContainer>}
        </div>
      </section>
    </PageFrame>
  )
}

function SettingsPage() {
  const [general] = useState({ timezone: 'UTC', defaultInterval: '5 min', theme: 'Dark' })
  const [notificationPreferences, setNotificationPreferences] = useState({ email: true, slack: true, sms: false })

  return (
    <PageFrame>
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <h3 className="mb-4 text-lg font-semibold text-white">General preferences</h3>
          <div className="space-y-3 text-sm text-slate-300">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Timezone</span><span className="text-white">{general.timezone}</span></div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Theme</span><span className="text-white">{general.theme}</span></div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3"><span>Default monitoring interval</span><span className="text-white">{general.defaultInterval}</span></div>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
          <h3 className="mb-4 text-lg font-semibold text-white">Notification preferences</h3>
          <div className="space-y-3 text-sm text-slate-300">
            {Object.entries(notificationPreferences).map(([key, enabled]) => (
              <label key={key} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                <span className="capitalize text-white">{key}</span>
                <button type="button" onClick={() => setNotificationPreferences((current) => ({ ...current, [key]: !enabled }))} className={`relative h-6 w-11 rounded-full transition ${enabled ? 'bg-blue-600' : 'bg-slate-700'}`}>
                  <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${enabled ? 'left-6' : 'left-1'}`} />
                </button>
              </label>
            ))}
          </div>
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4">
        <h3 className="mb-4 text-lg font-semibold text-white">Account information</h3>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
            <div className="text-xs uppercase tracking-[0.2em] text-slate-500">Workspace</div>
            <div className="mt-2 text-lg font-semibold text-white">Northstar Engineering</div>
            <div className="mt-1 text-sm text-slate-400">Local Watchtower instance</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
            <div className="text-xs uppercase tracking-[0.2em] text-slate-500">API integrations</div>
            <div className="mt-2 text-sm text-slate-300">External email, Slack, and SMS delivery are not configured. Monitoring checks run through the local Watchtower server.</div>
          </div>
        </div>
      </section>
    </PageFrame>
  )
}

function AddMonitorModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void
  onSubmit: (data: CreateMonitorInput) => Promise<unknown>
}) {
  const [form, setForm] = useState<{ name: string; url: string; interval: 1 | 5 | 10; timeout: number; expectedCodes: string; notifications: CreateMonitorInput['notifications'] }>({
    name: '',
    url: '',
    interval: 5,
    timeout: 5000,
    expectedCodes: '200, 204',
    notifications: 'email',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const validate = () => {
    const nextErrors: Record<string, string> = {}
    if (!form.name.trim()) nextErrors.name = 'Monitor name is required.'
    if (!form.url.trim()) {
      nextErrors.url = 'Website URL is required.'
    } else {
      try {
        const value = form.url.trim()
        if (/^[a-z][a-z\d+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) {
          nextErrors.url = 'Use a valid HTTP or HTTPS URL.'
        }
        const urlWithProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`
        const parsed = new URL(urlWithProtocol)
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          nextErrors.url = 'Use a valid HTTP or HTTPS URL.'
        }
        if (!parsed.hostname || parsed.username || parsed.password) {
          nextErrors.url = 'Enter a valid website URL without credentials.'
        }
      } catch {
        nextErrors.url = 'Enter a valid URL.'
      }
    }
    if (!Number.isInteger(form.timeout) || form.timeout < 1000 || form.timeout > 30000) {
      nextErrors.timeout = 'Timeout must be between 1,000 and 30,000 ms.'
    }
    const expectedCodes = form.expectedCodes.split(',').map((code) => Number(code.trim()))
    if (!form.expectedCodes.trim() || expectedCodes.some((code) => !Number.isInteger(code) || code < 100 || code > 599)) {
      nextErrors.expectedCodes = 'Enter HTTP status codes between 100 and 599, separated by commas.'
    }
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async () => {
    if (!validate()) return
    setSubmitting(true)
    setSubmitError('')
    try {
      await onSubmit({
        name: form.name,
        url: /^https?:\/\//i.test(form.url.trim()) ? form.url.trim() : `https://${form.url.trim()}`,
        interval: form.interval,
        timeout: form.timeout,
        expectedCodes: form.expectedCodes,
        notifications: form.notifications,
      })
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'The monitor could not be created.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-950/70 p-4 backdrop-blur-sm sm:items-center">
      <div className="my-auto max-h-[calc(100vh-2rem)] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-800 bg-[#0f1a2a] p-5 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-slate-400">New monitor</p>
            <h3 className="text-xl font-semibold text-white">Add monitor</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 bg-slate-900 p-2 text-slate-300">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="mb-1 block text-sm text-slate-300">Monitor Name</label>
            <input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-slate-100 placeholder:text-slate-500 focus:outline-none" placeholder="Northstar Commerce" />
            {errors.name && <div className="mt-1 text-xs text-red-300">{errors.name}</div>}
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-sm text-slate-300">Website URL</label>
            <input value={form.url} onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))} className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-slate-100 placeholder:text-slate-500 focus:outline-none" placeholder="https://example.com" />
            {errors.url && <div className="mt-1 text-xs text-red-300">{errors.url}</div>}
          </div>

          <div>
            <label className="mb-1 block text-sm text-slate-300">Check Interval</label>
            <select
              value={form.interval}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  interval: Number(event.target.value) as 1 | 5 | 10,
                }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-slate-100 focus:outline-none"
            >
              <option value={1}>1 minute</option>
              <option value={5}>5 minutes</option>
              <option value={10}>10 minutes</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm text-slate-300">Request Timeout</label>
            <input type="number" value={form.timeout} onChange={(event) => setForm((current) => ({ ...current, timeout: Number(event.target.value) }))} className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-slate-100 focus:outline-none" />
            {errors.timeout && <div className="mt-1 text-xs text-red-300">{errors.timeout}</div>}
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-sm text-slate-300">Expected HTTP Status Codes</label>
            <input value={form.expectedCodes} onChange={(event) => setForm((current) => ({ ...current, expectedCodes: event.target.value }))} className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-slate-100 placeholder:text-slate-500 focus:outline-none" placeholder="200, 204" />
            {errors.expectedCodes && <div className="mt-1 text-xs text-red-300">{errors.expectedCodes}</div>}
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-sm text-slate-300">Notification Preference</label>
            <select value={form.notifications} onChange={(event) => setForm((current) => ({ ...current, notifications: event.target.value as CreateMonitorInput['notifications'] }))} className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-slate-100 focus:outline-none">
              <option value="email">Email</option>
              <option value="slack">Slack</option>
              <option value="sms">SMS</option>
              <option value="none">None</option>
            </select>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-3">
          {submitError && <div role="alert" className="mr-auto self-center text-xs text-red-300">{submitError}</div>}
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-200">Cancel</button>
          <button type="button" onClick={handleSubmit} disabled={submitting} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70">
            {submitting ? 'Adding…' : 'Add Monitor'}
          </button>
        </div>
      </div>
    </div>
  )
}

function SummaryCard({ label, value, caption, icon, accent = 'blue' }: { label: string; value: string; caption: string; icon: React.ReactNode; accent?: 'blue' | 'emerald' | 'red' | 'amber' | 'slate' }) {
  const accentMap = {
    blue: 'bg-blue-500/15 text-blue-300',
    emerald: 'bg-emerald-500/15 text-emerald-300',
    red: 'bg-red-500/15 text-red-300',
    amber: 'bg-amber-500/15 text-amber-300',
    slate: 'bg-slate-500/15 text-slate-300',
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0f1a2a] p-4 shadow-xl shadow-slate-950/20">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm text-slate-400">{label}</div>
          <div className="mt-2 text-3xl font-semibold text-white">{value}</div>
          <div className="mt-2 text-xs text-slate-500">{caption}</div>
        </div>
        <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${accentMap[accent]}`}>{icon}</div>
      </div>
    </div>
  )
}

function MetricCard({ label, value, accent = 'blue' }: { label: string; value: string; accent?: 'blue' | 'emerald' | 'amber' | 'slate' }) {
  const accentMap = {
    blue: 'bg-blue-500/15 text-blue-300',
    emerald: 'bg-emerald-500/15 text-emerald-300',
    amber: 'bg-amber-500/15 text-amber-300',
    slate: 'bg-slate-500/15 text-slate-300',
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
      <div className="text-xs uppercase tracking-[0.18em] text-slate-500">{label}</div>
      <div className="mt-3 flex items-center gap-2">
        <span className={`inline-flex h-2.5 w-2.5 rounded-full ${accentMap[accent]}`} />
        <span className="text-base font-semibold text-white">{value}</span>
      </div>
    </div>
  )
}

function PageFrame({ children }: { children: React.ReactNode }) {
  return <main className="min-h-[calc(100vh-74px)] min-w-0 overflow-x-hidden bg-[#09111b] p-4 lg:p-6">{children}</main>
}

export default App
