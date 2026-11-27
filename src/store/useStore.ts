// ===== 全局状态：配置、追番数据、GitHub 同步 =====

import { create } from 'zustand'
import type { AppConfig, BacklogItem, TrackingItem, WatchData, WatchStatus } from '@/types'
import { clearSeasonCaches } from '@/lib/bangumi'
import { emptyData, GithubError, readData, writeData, type ReadResult } from '@/lib/github'

const CONFIG_KEY = 'anime-tracker-config'
const DATA_KEY = 'anime-tracker-watch-data'
const IMPORT_BACKUP_KEY = 'anime-tracker-bgm-import-backup'

interface ImportBackupSnapshot {
  savedAt: string
  tracking: TrackingItem[]
}

interface LocalData {
  data: WatchData
  base: { repo: string; sha: string | null } | null
  pending: boolean
}

function migrateNotes(data: WatchData): WatchData {
  if (!data.tracking.some((item) => item.comment?.trim())) return data

  return {
    ...data,
    tracking: data.tracking.map((item) => {
      if (!item.comment?.trim()) return item
      return {
        ...item,
        comment: '',
        notes: item.notes?.length ? item.notes : [{
          id: `note-migrated-${item.subjectId}`,
          text: item.comment,
          createdAt: item.addedAt ?? data.updatedAt,
          episode: 0,
        }],
      }
    }),
  }
}

export function parseWatchData(raw: unknown): WatchData {
  const obj = raw as Partial<WatchData> | null
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.tracking) || !Array.isArray(obj.backlog)) {
    throw new Error('无效的追番数据格式（缺少 tracking 或 backlog 数组）')
  }
  return migrateNotes({
    version: typeof obj.version === 'number' ? obj.version : 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    tracking: obj.tracking,
    backlog: obj.backlog,
  })
}

function loadLocalData(): LocalData {
  const raw = localStorage.getItem(DATA_KEY)
  if (!raw) return { data: emptyData(), base: null, pending: false }

  const saved = JSON.parse(raw) as LocalData
  if (!Array.isArray(saved.data?.tracking) || !Array.isArray(saved.data?.backlog)) {
    throw new Error('无效的本地追番数据')
  }
  return { ...saved, data: migrateNotes(saved.data) }
}

function repository(config: AppConfig): string {
  return `${config.owner}/${config.repo}`.toLowerCase()
}

function sameRecords(a: WatchData, b: WatchData): boolean {
  return JSON.stringify([a.tracking, a.backlog]) === JSON.stringify([b.tracking, b.backlog])
}

function loadConfig(): AppConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return null
    const cfg = JSON.parse(raw) as AppConfig
    if (!cfg.githubToken || !cfg.owner || !cfg.repo) return null
    return cfg
  } catch {
    return null
  }
}

interface StoreState {
  config: AppConfig | null
  data: WatchData
  syncing: boolean
  pending: boolean
  corrupted: boolean
  saveError: string | null
  syncError: string | null
  conflict: ReadResult | null

  setConfig: (cfg: AppConfig) => boolean
  clearConfig: () => boolean
  sync: () => Promise<void>
  resolveConflict: (keep: 'local' | 'remote', conflict: ReadResult) => void

  // 本地备份导入与损坏恢复
  importBackup: { savedAt: string; count: number } | null
  importData: (imported: WatchData) => boolean
  mergeTrackingItems: (
    items: TrackingItem[],
    mode: 'skip' | 'overwrite',
  ) => { added: number; updated: number; skipped: number }
  undoLastImport: () => boolean
  getRawLocalData: () => string | null
  resetCorruptedLocal: () => boolean

  // 追番操作
  track: (item: TrackingItem) => void
  untrack: (subjectId: number) => void
  updateTracking: (subjectId: number, patch: Partial<TrackingItem>) => void
  /** 保存修正后的元数据，留待下次主动修改时同步到 GitHub */
  patchTrackingLocal: (subjectId: number, patch: Partial<TrackingItem>) => void
  setStatus: (subjectId: number, status: WatchStatus) => void
  /** +1 进度；想看自动切为在看，并返回是否触达总集数及是否自动流转 */
  incProgress: (subjectId: number) => { reachedTotal: boolean; promotedToWatching: boolean }
  /** -1 进度（误点回退） */
  decProgress: (subjectId: number) => void
  /** 添加一条吐槽（自动带上当前进度与时间） */
  addNote: (subjectId: number, text: string) => void
  editNote: (subjectId: number, noteId: string, text: string) => void
  removeNote: (subjectId: number, noteId: string) => void

  // 补旧番操作
  addBacklog: (item: Omit<BacklogItem, 'id' | 'addedAt'>) => void
  updateBacklog: (id: string, patch: Partial<BacklogItem>) => void
  removeBacklog: (id: string) => void
  /** 将带 Bangumi ID 的补旧番归档为我的追番「看完」 */
  archiveBacklogToWatched: (id: string) => boolean
}

export const useStore = create<StoreState>((set, get) => {
  let local: LocalData = { data: emptyData(), base: null, pending: false }
  let startupError: string | null = null
  try {
    local = loadLocalData()
  } catch {
    startupError = '无法读取本地追番记录，请前往「设置」导出原始数据或重置本机记录。'
  }

  function writeLocalPayload(payload: string): boolean {
    try {
      localStorage.setItem(DATA_KEY, payload)
      return true
    } catch {
      // 配额不足时优先清理可重建的 Bangumi 季度缓存再重试，保住核心追番数据
      if (clearSeasonCaches()) {
        try {
          localStorage.setItem(DATA_KEY, payload)
          return true
        } catch {
          return false
        }
      }
      return false
    }
  }

  function saveLocal(next: LocalData): boolean {
    if (startupError) return false
    // 将记录和对应的 GitHub SHA 一起保存，避免重启后失去同步依据。
    if (writeLocalPayload(JSON.stringify(next))) {
      local = next
      set({ data: local.data, pending: local.pending, corrupted: false, saveError: null })
      return true
    }
    set({ saveError: '写入本机失败（可能是存储空间已满，请尝试清除自定义背景图后重试）。' })
    return false
  }

  // Web 端多标签页同步：其他标签页修改追番数据或同步配置时实时刷新本页状态，避免互相覆盖
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key === DATA_KEY) {
        try {
          local = loadLocalData()
          startupError = null
          set({ data: local.data, pending: local.pending, corrupted: false, saveError: null })
        } catch {
          startupError = '无法读取本地追番记录，请前往「设置」导出原始数据或重置本机记录。'
          set({ corrupted: true, saveError: startupError })
        }
      } else if (e.key === CONFIG_KEY) {
        set({ config: loadConfig(), syncing: false, syncError: null, conflict: null })
      }
    })
  }

  const SYNC_DEBOUNCE_MS = 2000
  let syncTimer: ReturnType<typeof setTimeout> | null = null

  function scheduleSync() {
    if (!get().config) return
    if (syncTimer !== null) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      syncTimer = null
      void synchronize()
    }, SYNC_DEBOUNCE_MS)
  }

  if (typeof window !== 'undefined') {
    const flushPending = () => {
      if (syncTimer !== null) {
        clearTimeout(syncTimer)
        syncTimer = null
        void synchronize()
      }
    }
    window.addEventListener('pagehide', flushPending)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushPending()
    })
  }

  function mutate(fn: (data: WatchData) => WatchData) {
    if (saveLocal({ ...local, data: fn(local.data), pending: true })) {
      scheduleSync()
    }
  }

  async function synchronize() {
    if (syncTimer !== null) {
      clearTimeout(syncTimer)
      syncTimer = null
    }
    const { config, syncing, conflict } = get()
    if (!config || syncing || conflict || startupError) return

    const repo = repository(config)
    const isCurrent = () => get().config === config
    set({ syncing: true, syncError: null })
    try {
      const result = await readData(config)
      if (!isCurrent()) return
      const remote = { ...result, data: migrateNotes(result.data) }
      const knownBase = local.base?.repo === repo ? local.base : null
      const remoteHasChanges = knownBase?.sha !== remote.sha
      const localHasChanges = local.pending || (!knownBase &&
        (local.data.tracking.length > 0 || local.data.backlog.length > 0))

      if (remote.sha === null && knownBase?.sha) {
        set({ conflict: remote })
        return
      }

      if (!localHasChanges || (remote.sha !== null && sameRecords(local.data, remote.data))) {
        saveLocal({ data: remote.data, base: { repo, sha: remote.sha }, pending: false })
        return
      }

      if (remote.sha !== null && remoteHasChanges) {
        set({ conflict: remote })
        return
      }

      let sha = remote.sha
      while (isCurrent()) {
        const snapshot = local.data
        try {
          const saved = await writeData(config, snapshot, sha)
          if (!isCurrent()) return
          sha = saved.sha
          const pending = snapshot !== local.data
          if (!saveLocal({ ...local, base: { repo, sha }, pending }) || !pending) return
        } catch (err) {
          if (!(err instanceof GithubError) || (err.status !== 409 && err.status !== 422)) throw err
          if (!isCurrent()) return
          const latest = await readData(config)
          if (!isCurrent()) return
          if (latest.sha === sha) throw err
          set({ conflict: { ...latest, data: migrateNotes(latest.data) } })
          return
        }
      }
    } catch (err) {
      if (isCurrent()) {
        set({ syncError: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      if (isCurrent()) set({ syncing: false })
    }
  }

  let lastImportSnapshot: ImportBackupSnapshot | null = (() => {
    try {
      const raw = localStorage.getItem(IMPORT_BACKUP_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as ImportBackupSnapshot
      if (Array.isArray(parsed?.tracking) && typeof parsed.savedAt === 'string') return parsed
    } catch {
      // 忽略损坏的撤销快照
    }
    return null
  })()

  return {
    config: loadConfig(),
    data: local.data,
    pending: local.pending,
    syncing: false,
    corrupted: Boolean(startupError),
    saveError: startupError,
    syncError: null,
    conflict: null,
    importBackup: lastImportSnapshot
      ? { savedAt: lastImportSnapshot.savedAt, count: lastImportSnapshot.tracking.length }
      : null,

    setConfig: (cfg) => {
      try {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg))
        set({ config: cfg, syncing: false, syncError: null, conflict: null })
        return true
      } catch {
        return false
      }
    },

    clearConfig: () => {
      try {
        localStorage.removeItem(CONFIG_KEY)
        set({ config: null, syncing: false, syncError: null, conflict: null })
        return true
      } catch {
        return false
      }
    },

    sync: synchronize,

    resolveConflict: (keep, remote) => {
      const { config, conflict } = get()
      if (!config || conflict !== remote) return

      const base = { repo: repository(config), sha: remote.sha }
      const pending = keep === 'local'
      const data = pending ? local.data : remote.data
      if (saveLocal({ data, base, pending })) {
        set({ conflict: null })
        if (pending) void synchronize()
      }
    },

    importData: (imported) => {
      const next: LocalData = {
        data: { ...migrateNotes(imported), updatedAt: new Date().toISOString() },
        base: local.base,
        pending: true,
      }
      if (!writeLocalPayload(JSON.stringify(next))) {
        set({ saveError: '导入失败：写入本机存储空间不足，请尝试清除自定义背景图后重试。' })
        return false
      }
      startupError = null
      local = next
      set({ data: local.data, pending: true, corrupted: false, saveError: null, conflict: null })
      void synchronize()
      return true
    },

    mergeTrackingItems: (items, mode) => {
      let added = 0
      let updated = 0
      let skipped = 0
      if (items.length === 0) return { added, updated, skipped }

      const snapshot: ImportBackupSnapshot = {
        savedAt: new Date().toISOString(),
        tracking: local.data.tracking,
      }
      lastImportSnapshot = snapshot
      try {
        localStorage.setItem(IMPORT_BACKUP_KEY, JSON.stringify(snapshot))
      } catch {
        // 空间不足时仍保留内存快照，供当前会话撤销
      }
      set({ importBackup: { savedAt: snapshot.savedAt, count: snapshot.tracking.length } })

      mutate((d) => {
        const existingMap = new Map(d.tracking.map((t) => [t.subjectId, t]))
        const nextMap = new Map(d.tracking.map((t) => [t.subjectId, t]))
        const newlyAdded: TrackingItem[] = []

        for (const incoming of items) {
          const existing = existingMap.get(incoming.subjectId)
          if (!existing) {
            newlyAdded.push(incoming)
            nextMap.set(incoming.subjectId, incoming)
            added++
            continue
          }
          if (mode === 'skip') {
            skipped++
            continue
          }
          // 覆盖模式：更新状态/进度/评分与元数据，同时完整保留本机已有的追番日记
          const existingNotes = existing.notes ?? []
          const existingTexts = new Set(existingNotes.map((n) => n.text.trim()))
          const extraNotes = (incoming.notes ?? []).filter(
            (n) => n.text.trim() && !existingTexts.has(n.text.trim()),
          )
          nextMap.set(incoming.subjectId, {
            ...existing,
            season: existing.season && existing.season !== 'backlog' ? existing.season : incoming.season,
            status: incoming.status,
            progress: incoming.progress,
            myRating: incoming.myRating > 0 ? incoming.myRating : existing.myRating,
            notes: [...existingNotes, ...extraNotes],
            cachedMeta: {
              ...incoming.cachedMeta,
              cover: incoming.cachedMeta.cover || existing.cachedMeta.cover,
              totalEpisodes: incoming.cachedMeta.totalEpisodes || existing.cachedMeta.totalEpisodes,
              airWeekday: incoming.cachedMeta.airWeekday ?? existing.cachedMeta.airWeekday,
              airDate: incoming.cachedMeta.airDate || existing.cachedMeta.airDate,
              ...(existing.cachedMeta.airFinished !== undefined
                ? { airFinished: existing.cachedMeta.airFinished }
                : {}),
            },
          })
          updated++
        }

        const updatedExisting = d.tracking.map((t) => nextMap.get(t.subjectId) ?? t)
        return {
          ...d,
          updatedAt: new Date().toISOString(),
          tracking: [...newlyAdded, ...updatedExisting],
        }
      })

      return { added, updated, skipped }
    },

    undoLastImport: () => {
      if (!lastImportSnapshot) return false
      const restored = lastImportSnapshot.tracking
      lastImportSnapshot = null
      try {
        localStorage.removeItem(IMPORT_BACKUP_KEY)
      } catch {
        // 忽略清理异常
      }
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: restored,
      }))
      set({ importBackup: null })
      return true
    },

    getRawLocalData: () => {
      try {
        return localStorage.getItem(DATA_KEY)
      } catch {
        return null
      }
    },

    resetCorruptedLocal: () => {
      const next: LocalData = { data: emptyData(), base: null, pending: false }
      if (!writeLocalPayload(JSON.stringify(next))) {
        set({ saveError: '重置失败：无法写入本机存储。' })
        return false
      }
      startupError = null
      local = next
      set({ data: local.data, pending: false, corrupted: false, saveError: null, conflict: null })
      return true
    },

    track: (item) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: [item, ...d.tracking.filter((t) => t.subjectId !== item.subjectId)],
      })),

    untrack: (subjectId) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: d.tracking.filter((t) => t.subjectId !== subjectId),
      })),

    updateTracking: (subjectId, patch) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: d.tracking.map((t) => (t.subjectId === subjectId ? { ...t, ...patch } : t)),
      })),

    setStatus: (subjectId, status) => get().updateTracking(subjectId, { status }),

    patchTrackingLocal: (subjectId, patch) => {
      saveLocal({
        ...local,
        data: {
          ...local.data,
          tracking: local.data.tracking.map((t) =>
            t.subjectId === subjectId ? { ...t, ...patch } : t,
          ),
        },
      })
    },

    incProgress: (subjectId) => {
      const item = get().data.tracking.find((t) => t.subjectId === subjectId)
      if (!item) return { reachedTotal: false, promotedToWatching: false }
      const total = item.cachedMeta.totalEpisodes
      // 已到总集数：不再增加，只返回「已到顶」让调用方提示标记看完
      if (total > 0 && item.progress >= total) {
        return { reachedTotal: true, promotedToWatching: false }
      }
      const next = item.progress + 1
      const reachedTotal = total > 0 && next >= total
      const promotedToWatching = item.status === 'want'
      get().updateTracking(subjectId, {
        progress: next,
        ...(promotedToWatching ? { status: 'watching' } : {}),
      })
      return { reachedTotal, promotedToWatching }
    },

    decProgress: (subjectId) => {
      const item = get().data.tracking.find((t) => t.subjectId === subjectId)
      if (!item || item.progress <= 0) return
      get().updateTracking(subjectId, { progress: item.progress - 1 })
    },

    addNote: (subjectId, text) => {
      const trimmed = text.trim()
      if (!trimmed) return
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: d.tracking.map((t) =>
          t.subjectId === subjectId
            ? {
                ...t,
                notes: [
                  {
                    id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    text: trimmed,
                    createdAt: new Date().toISOString(),
                    episode: t.progress,
                  },
                  ...(t.notes ?? []),
                ],
              }
            : t,
        ),
      }))
    },

    editNote: (subjectId, noteId, text) => {
      const trimmed = text.trim()
      if (!trimmed) return
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: d.tracking.map((t) =>
          t.subjectId === subjectId
            ? {
                ...t,
                notes: (t.notes ?? []).map((n) =>
                  n.id === noteId ? { ...n, text: trimmed } : n,
                ),
              }
            : t,
        ),
      }))
    },

    removeNote: (subjectId, noteId) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        tracking: d.tracking.map((t) =>
          t.subjectId === subjectId
            ? { ...t, notes: (t.notes ?? []).filter((n) => n.id !== noteId) }
            : t,
        ),
      })),

    addBacklog: (item) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        backlog: [
          {
            ...item,
            id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            addedAt: new Date().toISOString(),
          },
          ...d.backlog,
        ],
      })),

    updateBacklog: (id, patch) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        backlog: d.backlog.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      })),

    removeBacklog: (id) =>
      mutate((d) => ({
        ...d,
        updatedAt: new Date().toISOString(),
        backlog: d.backlog.filter((b) => b.id !== id),
      })),

    archiveBacklogToWatched: (id) => {
      const item = get().data.backlog.find((b) => b.id === id)
      if (!item || !item.subjectId) return false
      const now = new Date().toISOString()
      const sid = item.subjectId
      mutate((d) => {
        const existing = d.tracking.find((t) => t.subjectId === sid)
        const noteEntry = item.note.trim()
          ? [{
              id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              text: item.note.trim(),
              createdAt: now,
              episode: item.totalEpisodes > 0 ? item.totalEpisodes : item.progress,
            }]
          : []
        const nextItem: TrackingItem = existing
          ? {
              ...existing,
              status: 'watched',
              progress: Math.max(existing.progress, item.totalEpisodes || item.progress),
              notes: [...noteEntry, ...(existing.notes ?? [])],
            }
          : {
              subjectId: sid,
              season: 'backlog',
              status: 'watched',
              progress: item.totalEpisodes > 0 ? item.totalEpisodes : item.progress,
              myRating: 0,
              comment: '',
              notes: noteEntry,
              addedAt: item.addedAt || now,
              cachedMeta: {
                nameCn: item.title,
                name: item.title,
                cover: item.cover ?? '',
                airWeekday: null,
                totalEpisodes: item.totalEpisodes,
              },
            }
        return {
          ...d,
          updatedAt: now,
          tracking: [nextItem, ...d.tracking.filter((t) => t.subjectId !== sid)],
          backlog: d.backlog.filter((b) => b.id !== id),
        }
      })
      return true
    },
  }
})
