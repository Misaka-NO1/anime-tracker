// ===== 从 Bangumi 公开收藏一键导入追番记录 =====

import { seasonIdOfDate, weekdayOf } from '@/lib/season'
import type { NoteEntry, TrackingItem, WatchStatus } from '@/types'

const DIRECT_BASE = 'https://api.bgm.tv'
const PROXY_BASE = '/bgm-api'
const REQUEST_TIMEOUT = 10_000
const PAGE_LIMIT = 50
const MAX_PER_TYPE = 1000

/** Bangumi v0 收藏类型：1=想看, 2=看过, 3=在看, 5=抛弃 */
export type BgmCollectionType = 1 | 2 | 3 | 5

export const BGM_TYPE_TO_STATUS: Record<BgmCollectionType, WatchStatus> = {
  3: 'watching',
  1: 'want',
  2: 'watched',
  5: 'dropped',
}

export const BGM_IMPORT_OPTIONS: { type: BgmCollectionType; status: WatchStatus; label: string }[] = [
  { type: 3, status: 'watching', label: '在看' },
  { type: 1, status: 'want', label: '想看' },
  { type: 2, status: 'watched', label: '看过' },
  { type: 5, status: 'dropped', label: '抛弃' },
]

interface BgmCollectionSubject {
  id: number
  name?: string
  name_cn?: string
  date?: string
  eps?: number
  images?: {
    large?: string
    common?: string
    medium?: string
    small?: string
    grid?: string
  }
}

interface BgmCollectionEntry {
  subject_id: number
  type: number
  rate?: number
  ep_status?: number
  updated_at?: string
  comment?: string | null
  subject?: BgmCollectionSubject
}

interface BgmCollectionResponse {
  total?: number
  limit?: number
  offset?: number
  data?: BgmCollectionEntry[]
}

export interface ImportProgress {
  loaded: number
  total: number
  currentStatus: WatchStatus
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function canUseProxyPath(): boolean {
  return typeof location !== 'undefined' && location.protocol.startsWith('http')
}

/** 支持输入用户名、数字 UID 或个人主页链接（bgm.tv/user/xxx、bangumi.tv/user/xxx、chii.in/user/xxx） */
export function normalizeBangumiUsername(raw: string): string {
  const trimmed = raw.trim().replace(/^@+/, '')
  if (!trimmed) return ''
  const urlMatch = /(?:bgm\.tv|bangumi\.tv|chii\.in)\/user\/([^/?#]+)/i.exec(trimmed)
  if (urlMatch?.[1]) {
    try {
      return decodeURIComponent(urlMatch[1]).trim()
    } catch {
      return urlMatch[1].trim()
    }
  }
  return trimmed
}

class BgmUserApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'BgmUserApiError'
    this.status = status
  }
}

let preferProxy = false

async function fetchCollectionPage(
  username: string,
  collectionType: BgmCollectionType,
  offset: number,
  signal?: AbortSignal,
): Promise<BgmCollectionResponse> {
  const path = `/v0/users/${encodeURIComponent(username)}/collections?subject_type=2&type=${collectionType}&limit=${PAGE_LIMIT}&offset=${offset}`
  const proxy = canUseProxyPath() ? [PROXY_BASE] : []
  const order = preferProxy ? [...proxy, DIRECT_BASE] : [DIRECT_BASE, ...proxy]

  let lastErr: unknown = null
  for (let attempt = 0; attempt < Math.max(2, order.length); attempt++) {
    if (signal?.aborted) throw new DOMException('已取消导入', 'AbortError')
    const base = order[attempt % order.length]
    const timeoutSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(REQUEST_TIMEOUT)
        : undefined
    const combinedSignal =
      signal && timeoutSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSignal])
        : signal ?? timeoutSignal

    try {
      const res = await fetch(`${base}${path}`, {
        signal: combinedSignal,
        headers: {
          'User-Agent': 'fansee-anime-tracker/1.2.5',
          Accept: 'application/json',
        },
      })
      if (res.status === 404) {
        throw new BgmUserApiError(404, `找不到 Bangumi 用户「${username}」，请检查用户名或 UID 是否正确`)
      }
      if (res.status === 429) {
        await sleep(1200 * (attempt + 1))
        continue
      }
      if (!res.ok) {
        throw new BgmUserApiError(res.status, `Bangumi 接口返回错误（HTTP ${res.status}）`)
      }
      preferProxy = base === PROXY_BASE
      return (await res.json()) as BgmCollectionResponse
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
        throw err
      }
      if (err instanceof BgmUserApiError && err.status === 404) {
        throw err
      }
      lastErr = err
      if (attempt < Math.max(2, order.length) - 1) {
        await sleep(600)
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('无法连接 Bangumi 接口，请检查网络后重试')
}

function toTrackingItem(entry: BgmCollectionEntry, status: WatchStatus): TrackingItem {
  const subj = entry.subject
  const now = new Date().toISOString()
  const updatedAt = entry.updated_at || now
  const name = subj?.name?.trim() || ''
  const nameCn = subj?.name_cn?.trim() || name || `#${entry.subject_id}`
  const cover =
    subj?.images?.common ||
    subj?.images?.medium ||
    subj?.images?.large ||
    subj?.images?.small ||
    ''
  const airDate = subj?.date?.trim() || undefined
  const totalEpisodes = typeof subj?.eps === 'number' && subj.eps > 0 ? subj.eps : 0
  const rawProgress = typeof entry.ep_status === 'number' && entry.ep_status > 0 ? entry.ep_status : 0
  // Bangumi 直接点「看过」但未逐集勾选时 ep_status 会为 0，此时自动补齐为总集数
  const progress = status === 'watched' && rawProgress === 0 && totalEpisodes > 0 ? totalEpisodes : rawProgress
  const myRating =
    typeof entry.rate === 'number' && entry.rate >= 1 && entry.rate <= 10
      ? Math.round(entry.rate)
      : 0

  const commentText = entry.comment?.trim() || ''
  const notes: NoteEntry[] = commentText
    ? [
        {
          id: `note-bgm-${entry.subject_id}`,
          text: commentText,
          createdAt: updatedAt,
          episode: progress,
        },
      ]
    : []

  return {
    subjectId: entry.subject_id,
    season: seasonIdOfDate(airDate),
    status,
    progress,
    myRating,
    comment: '',
    notes,
    addedAt: updatedAt,
    cachedMeta: {
      nameCn,
      name: name || nameCn,
      cover,
      airWeekday: weekdayOf(airDate),
      totalEpisodes,
      ...(airDate ? { airDate } : {}),
    },
  }
}

/** 分页拉取指定 Bangumi 用户的动画公开收藏并转换为番见 TrackingItem 列表 */
export async function fetchUserAnimeCollections(
  rawUsername: string,
  types: BgmCollectionType[],
  options?: {
    signal?: AbortSignal
    onProgress?: (progress: ImportProgress) => void
  },
): Promise<{ username: string; items: TrackingItem[] }> {
  const username = normalizeBangumiUsername(rawUsername)
  if (!username) {
    throw new Error('请输入 Bangumi 用户名、UID 或个人主页链接')
  }
  if (types.length === 0) {
    throw new Error('请至少选择一种要导入的收藏状态')
  }

  const result: TrackingItem[] = []
  const seen = new Set<number>()
  let loadedTotal = 0
  let knownTotal = 0

  for (const collectionType of types) {
    const status = BGM_TYPE_TO_STATUS[collectionType]
    let offset = 0
    let typeTotal = Number.POSITIVE_INFINITY
    let countedTypeTotal = false

    while (offset < typeTotal && offset < MAX_PER_TYPE) {
      if (options?.signal?.aborted) {
        throw new DOMException('已取消导入', 'AbortError')
      }
      const res = await fetchCollectionPage(username, collectionType, offset, options?.signal)
      if (!countedTypeTotal && typeof res.total === 'number') {
        typeTotal = Math.min(res.total, MAX_PER_TYPE)
        knownTotal += typeTotal
        countedTypeTotal = true
      }

      const page = res.data ?? []
      if (page.length === 0) break

      for (const entry of page) {
        if (!entry.subject_id || seen.has(entry.subject_id)) continue
        seen.add(entry.subject_id)
        result.push(toTrackingItem(entry, status))
      }

      offset += page.length
      loadedTotal += page.length
      options?.onProgress?.({
        loaded: loadedTotal,
        total: Math.max(knownTotal, loadedTotal),
        currentStatus: status,
      })

      if (offset < typeTotal && page.length >= PAGE_LIMIT) {
        await sleep(250)
      }
    }
  }

  return { username, items: result }
}
