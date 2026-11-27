// ===== Bangumi API 层：UA 头、季度查询、条目详情、429 退避、24h 缓存 =====
// 缓存策略：stale-while-revalidate —— 有缓存先立即返回（秒开），
// 过期/强制刷新时在后台重新抓取，完成后通过 onRefresh 回调推送新数据。
// 同一季度的抓取全局去重（inflight），StrictMode 双调用/反复进出页面不会重复请求。

import type { BgmSubject, SeasonInfo } from '@/types'

const UA = 'anime-tracker/0.1 (https://github.com/anime-tracker/anime-tracker)'

// 首选浏览器直连（api.bgm.tv 返回 Access-Control-Allow-Origin: *，支持跨域）。
// 但部分网络环境下浏览器并不会走系统代理（直连 api.bgm.tv 会 TCP 超时卡死），
// 因此提供第二条通道：Vite 开发服务器的同源代理 /bgm-api（Node 端经本地
// HTTP 代理转发，见 vite.config.ts）。两条通道自动切换并记住可用的一条。
const DIRECT_BASE = 'https://api.bgm.tv'
const PROXY_BASE = '/bgm-api'
const REQUEST_TIMEOUT = 8_000 // 单次请求超时：8s（直连卡死时快速切换到代理通道）

/** 同源代理只在 http(s) 页面下可用（Electron loadFile 的 file:// 环境没有开发服务器） */
function canUseProxyPath(): boolean {
  return typeof location !== 'undefined' && location.protocol.startsWith('http')
}

/** 上次成功的通道优先，避免每次请求都先吃一次直连超时 */
let preferProxy = false

function baseOrder(): string[] {
  const proxy = canUseProxyPath() ? [PROXY_BASE] : []
  return preferProxy ? [...proxy, DIRECT_BASE] : [DIRECT_BASE, ...proxy]
}

const CACHE_PREFIX = 'anime-tracker-season-cache-v2-'
const CACHE_TTL = 24 * 60 * 60 * 1000 // 24 小时
const SUBJECT_CACHE_KEY = 'anime-tracker-subject-cache-v1'
const SUBJECT_CACHE_TTL = 24 * 60 * 60 * 1000 // 24 小时
const SUBJECT_CACHE_MAX = 100

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 带 UA、429 指数退避、超时控制、直连/代理双通道自动切换的 fetch */
async function bgmFetch(path: string, init?: RequestInit, retries = 3): Promise<Response> {
  let lastErr: unknown = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    const order = baseOrder()
    const base = order[attempt % order.length]
    try {
      const res = await fetch(`${base}${path}`, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
      })
      if (res.status === 429) {
        const wait = 1000 * 2 ** attempt
        await sleep(wait)
        continue
      }
      if (!res.ok) {
        throw new Error(`Bangumi API 错误（${res.status}）`)
      }
      // 记录本次成功的通道，后续请求优先使用
      preferProxy = base === PROXY_BASE
      return res
    } catch (e) {
      lastErr = e
      if (attempt < retries) await sleep(1000 * 2 ** attempt)
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Bangumi API 请求失败')
}

// ===== 季度缓存 =====

interface SeasonCache {
  at: number
  items: BgmSubject[]
}

function readCache(seasonId: string): SeasonCache | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + seasonId)
    return raw ? (JSON.parse(raw) as SeasonCache) : null
  } catch {
    return null
  }
}

/**
 * 只保留列表/详情回退真正用到的字段（去掉 summary、tags、infobox 等大字段），
 * 避免整季数据超出 localStorage 配额导致缓存永远写不进去、每次都全量重抓。
 */
function trimForCache(items: BgmSubject[]): BgmSubject[] {
  return items.map((s) => ({
    id: s.id,
    name: s.name,
    name_cn: s.name_cn,
    date: s.date,
    eps: s.eps,
    total_episodes: s.total_episodes,
    images: s.images,
    rating: s.rating,
    rank: s.rank,
  }))
}

/** 清理所有 Bangumi 季度缓存（无保留参数时一并清理详情缓存），为高优先级本地数据腾出配额 */
export function clearSeasonCaches(keepSeasonId?: string): boolean {
  let removed = false
  try {
    const keepKey = keepSeasonId ? CACHE_PREFIX + keepSeasonId : null
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(CACHE_PREFIX) && key !== keepKey) {
        localStorage.removeItem(key)
        removed = true
      }
    }
    if (!keepSeasonId) {
      if (localStorage.getItem(SUBJECT_CACHE_KEY) !== null) {
        localStorage.removeItem(SUBJECT_CACHE_KEY)
        removed = true
      }
      subjectMemCache?.clear()
    }
  } catch {
    // 忽略清理异常
  }
  return removed
}

function writeCache(seasonId: string, items: BgmSubject[]): void {
  const payload = JSON.stringify({ at: Date.now(), items: trimForCache(items) })
  try {
    localStorage.setItem(CACHE_PREFIX + seasonId, payload)
  } catch {
    // 大概率是配额不足：清掉其他季度的旧缓存后重试一次
    try {
      clearSeasonCaches(seasonId)
      localStorage.setItem(CACHE_PREFIX + seasonId, payload)
    } catch (e) {
      console.warn('[bangumi] 季度缓存写入失败（localStorage 配额不足）', e)
    }
  }
}

// ===== bangumi-data 兜底 =====

interface BangumiDataItem {
  title?: string
  titleTranslate?: { 'zh-Hans'?: string[] }
  begin?: string
  sites?: { site: string; id?: string }[]
}

function mapBangumiData(items: BangumiDataItem[]): BgmSubject[] {
  return items.map((it, i) => {
    const bgmSite = it.sites?.find((s) => s.site === 'bangumi')
    return {
      id: bgmSite?.id ? Number(bgmSite.id) : -(i + 1),
      name: it.title ?? '',
      name_cn: it.titleTranslate?.['zh-Hans']?.[0] ?? '',
      date: it.begin?.slice(0, 10),
      eps: 0,
      total_episodes: 0,
    }
  })
}

async function fetchSeasonFromBangumiData(season: SeasonInfo): Promise<BgmSubject[]> {
  // bangumi-data 按季度月份组织：data/items/{year}/{MM}.json
  const mm = String(season.month).padStart(2, '0')
  const url = `https://fastly.jsdelivr.net/gh/bangumi-data/bangumi-data@master/data/items/${season.year}/${mm}.json`
  const res = await fetch(url)
  if (!res.ok) throw new Error('兜底数据源（bangumi-data）也不可用')
  const items = (await res.json()) as BangumiDataItem[]
  return mapBangumiData(items)
}

// ===== 对外接口 =====

export interface SeasonFetchResult {
  items: BgmSubject[]
  /** 数据来源 */
  source: 'api' | 'cache' | 'stale-cache' | 'fallback'
  /** true 表示当前展示的是缓存，正在后台拉取最新数据（完成后走 onRefresh） */
  refreshing?: boolean
}

export interface SeasonFetchOptions {
  /** 强制后台重新抓取（仍会先返回缓存，不阻塞界面） */
  force?: boolean
  /** 后台刷新结束时回调：成功带新结果，失败带 error（此时界面上的缓存继续可用） */
  onRefresh?: (result: SeasonFetchResult | null, error?: string) => void
}

/** 进行中的季度抓取：同一季度全局复用，杜绝并发重复全量抓取 */
const inflight = new Map<string, Promise<SeasonFetchResult>>()

/** 实际的全量分页抓取（含缓存写入与兜底） */
async function doFetchSeason(season: SeasonInfo): Promise<SeasonFetchResult> {
  const cache = readCache(season.id)
  try {
    // 注意：该接口忽略 limit 参数，每页固定 20 条（限流时可能降为 10 条），
    // 必须按实际返回数量翻页，直到拿满 total 或返回空页
    const all: BgmSubject[] = []
    const seen = new Set<number>()
    let offset = 0
    let total = Number.POSITIVE_INFINITY
    while (offset < total && offset < 1000) {
      const res = await bgmFetch(`/v0/search/subjects?offset=${offset}`, {
        method: 'POST',
        body: JSON.stringify({
          sort: 'rank',
          filter: {
            type: [2],
            air_date: [`>=${season.start}`, `<=${season.end}`],
          },
        }),
      })
      const json = await res.json()
      if (typeof json.total === 'number') total = json.total
      const page: BgmSubject[] = json.data ?? []
      if (page.length === 0) break
      for (const item of page) {
        if (!seen.has(item.id)) {
          seen.add(item.id)
          all.push(item)
        }
      }
      offset += page.length
      // 串行 + 间隔，避免限频
      await sleep(300)
    }
    writeCache(season.id, all)
    return { items: all, source: 'api' }
  } catch (e) {
    // 兜底 1：过期缓存
    if (cache) return { items: cache.items, source: 'stale-cache' }
    // 兜底 2：bangumi-data
    try {
      const items = await fetchSeasonFromBangumiData(season)
      return { items, source: 'fallback' }
    } catch {
      throw e
    }
  }
}

/** 同一季度的抓取去重：进行中的请求直接复用 */
function crawlSeason(season: SeasonInfo): Promise<SeasonFetchResult> {
  const pending = inflight.get(season.id)
  if (pending) return pending
  const p = doFetchSeason(season).finally(() => {
    inflight.delete(season.id)
  })
  inflight.set(season.id, p)
  return p
}

/** 后台重新校验：完成后写缓存并回调，失败时回调 error（不打断当前展示） */
function revalidate(season: SeasonInfo, onRefresh?: SeasonFetchOptions['onRefresh']): void {
  crawlSeason(season)
    .then((r) => onRefresh?.(r))
    .catch((e) => onRefresh?.(null, e instanceof Error ? e.message : String(e)))
}

/**
 * 拉取某季度全部 TV 动画（POST /v0/search/subjects 按首播日期区间）。
 * stale-while-revalidate：
 * - 新鲜缓存（24h 内）且未强制刷新：直接返回缓存，不发请求；
 * - 有过期缓存或强制刷新：立即返回缓存（refreshing=true），后台抓取完成后经 onRefresh 推送；
 * - 无任何缓存：等待抓取完成（首次的必经之路）。
 */
export async function fetchSeasonAnime(
  season: SeasonInfo,
  options?: SeasonFetchOptions,
): Promise<SeasonFetchResult> {
  const cache = readCache(season.id)
  const fresh = cache !== null && Date.now() - cache.at < CACHE_TTL

  if (cache && !fresh && !options?.force) {
    revalidate(season, options?.onRefresh)
    return { items: cache.items, source: 'stale-cache', refreshing: true }
  }
  if (cache && options?.force) {
    revalidate(season, options?.onRefresh)
    return { items: cache.items, source: fresh ? 'cache' : 'stale-cache', refreshing: true }
  }
  if (cache && fresh) {
    return { items: cache.items, source: 'cache' }
  }
  // 无缓存：只能等抓取
  return crawlSeason(season)
}

// ===== 条目详情缓存（内存 Map + localStorage LRU，24h 新鲜）与悬停预取 =====

interface SubjectCacheEntry {
  at: number
  subject: BgmSubject
}

let subjectMemCache: Map<number, SubjectCacheEntry> | null = null
const inflightSubjects = new Map<number, Promise<BgmSubject>>()
const preloadedImages = new Set<string>()
const prefetchTimers = new Map<number, ReturnType<typeof setTimeout>>()

/** 只保留详情弹层展示需要的字段（去掉体积庞大的 infobox），约 1KB/条 */
function trimSubjectForCache(s: BgmSubject): BgmSubject {
  return {
    id: s.id,
    name: s.name,
    name_cn: s.name_cn,
    summary: s.summary,
    date: s.date,
    eps: s.eps,
    total_episodes: s.total_episodes,
    images: s.images,
    rating: s.rating,
    rank: s.rank,
    tags: s.tags?.slice(0, 12),
  }
}

function ensureSubjectCache(): Map<number, SubjectCacheEntry> {
  if (subjectMemCache) return subjectMemCache
  subjectMemCache = new Map()
  try {
    const raw = localStorage.getItem(SUBJECT_CACHE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as SubjectCacheEntry[]
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (entry?.subject?.id && typeof entry.at === 'number') {
            subjectMemCache.set(entry.subject.id, entry)
          }
        }
      }
    }
  } catch {
    // 缓存损坏时静默重建
  }
  return subjectMemCache
}

function persistSubjectCache(cache: Map<number, SubjectCacheEntry>): void {
  while (cache.size > SUBJECT_CACHE_MAX) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }
  const payload = JSON.stringify(Array.from(cache.values()))
  try {
    localStorage.setItem(SUBJECT_CACHE_KEY, payload)
  } catch {
    // 配额不足时裁剪一半旧条目再试一次，绝不影响主追番数据
    try {
      const half = Math.floor(cache.size / 2)
      let i = 0
      for (const k of cache.keys()) {
        if (i++ >= half) break
        cache.delete(k)
      }
      localStorage.setItem(SUBJECT_CACHE_KEY, JSON.stringify(Array.from(cache.values())))
    } catch {
      // 忽略持久化失败，内存缓存仍然有效
    }
  }
}

function writeSubjectCache(subject: BgmSubject): void {
  const cache = ensureSubjectCache()
  const entry: SubjectCacheEntry = { at: Date.now(), subject: trimSubjectForCache(subject) }
  cache.delete(subject.id)
  cache.set(subject.id, entry)
  persistSubjectCache(cache)
}

/** 同步读取已缓存的条目详情（点开详情弹层时可 0ms 立即渲染） */
export function getCachedSubject(subjectId: number): { subject: BgmSubject; fresh: boolean } | null {
  if (!subjectId || subjectId < 0) return null
  const cache = ensureSubjectCache()
  const entry = cache.get(subjectId)
  if (!entry) return null
  // 命中后刷新 LRU 顺序
  cache.delete(subjectId)
  cache.set(subjectId, entry)
  return {
    subject: entry.subject,
    fresh: Date.now() - entry.at < SUBJECT_CACHE_TTL,
  }
}

/** 静默预加载一张封面图进浏览器缓存（去重，避免重复发起） */
export function preloadImage(url?: string): void {
  if (!url || typeof Image === 'undefined' || preloadedImages.has(url)) return
  preloadedImages.add(url)
  const img = new Image()
  img.referrerPolicy = 'no-referrer'
  img.src = url
}

/** 条目详情（简介/图片/集数/评分/标签），带 24h 缓存与并发去重 */
export async function fetchSubject(
  subjectId: number,
  options?: { force?: boolean },
): Promise<BgmSubject> {
  if (!options?.force) {
    const cached = getCachedSubject(subjectId)
    if (cached?.fresh) {
      preloadImage(cached.subject.images?.large)
      return cached.subject
    }
  }

  const pending = inflightSubjects.get(subjectId)
  if (pending) return pending

  const p = bgmFetch(`/v0/subjects/${subjectId}`)
    .then((res) => res.json() as Promise<BgmSubject>)
    .then((subject) => {
      writeSubjectCache(subject)
      preloadImage(subject.images?.large)
      return subject
    })
    .finally(() => {
      inflightSubjects.delete(subjectId)
    })

  inflightSubjects.set(subjectId, p)
  return p
}

/** 静默预取条目详情与高清封面（已新鲜缓存或正在请求时自动跳过） */
export function prefetchSubject(subjectId: number, largeImageUrl?: string): void {
  preloadImage(largeImageUrl)
  if (!subjectId || subjectId < 0) return
  const cached = getCachedSubject(subjectId)
  if (cached?.fresh) {
    preloadImage(cached.subject.images?.large)
    return
  }
  if (inflightSubjects.has(subjectId)) return
  void fetchSubject(subjectId, { force: Boolean(cached && !cached.fresh) }).catch(() => {})
}

/** 悬停/聚焦防抖预取：鼠标在卡片上停留超过 delayMs 才发请求，快速划过列表不浪费请求 */
export function schedulePrefetchSubject(
  subjectId: number,
  largeImageUrl?: string,
  delayMs = 120,
): void {
  if (!subjectId || subjectId < 0) return
  if (prefetchTimers.has(subjectId)) return
  const timer = setTimeout(() => {
    prefetchTimers.delete(subjectId)
    prefetchSubject(subjectId, largeImageUrl)
  }, delayMs)
  prefetchTimers.set(subjectId, timer)
}

/** 鼠标移出卡片时取消尚未触发的悬停预取 */
export function cancelPrefetchSubject(subjectId: number): void {
  const timer = prefetchTimers.get(subjectId)
  if (timer) {
    clearTimeout(timer)
    prefetchTimers.delete(subjectId)
  }
}

/** 关键词搜索条目（用于补旧番从 Bangumi 搜索添加；该接口每页固定约 20 条） */
export async function searchSubjects(keyword: string): Promise<BgmSubject[]> {
  const res = await bgmFetch('/v0/search/subjects', {
    method: 'POST',
    body: JSON.stringify({
      keyword,
      sort: 'rank',
      filter: { type: [2] },
    }),
  })
  const json = await res.json()
  return (json.data ?? []) as BgmSubject[]
}
