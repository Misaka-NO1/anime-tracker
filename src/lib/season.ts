// ===== 季度工具 =====

import type { SeasonInfo } from '@/types'

const SEASON_MONTHS = [1, 4, 7, 10] as const

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

export function makeSeason(year: number, month: number): SeasonInfo {
  const endMonth = month + 2
  return {
    id: `${year}-${pad(month)}`,
    year,
    month: month as SeasonInfo['month'],
    label: `${year}年${month}月`,
    start: `${year}-${pad(month)}-01`,
    end: `${year}-${pad(endMonth)}-${pad(lastDayOfMonth(year, endMonth))}`,
  }
}

/** 当前日期所属季度 */
export function currentSeason(): SeasonInfo {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  const seasonMonth = month <= 3 ? 1 : month <= 6 ? 4 : month <= 9 ? 7 : 10
  return makeSeason(year, seasonMonth)
}

/** 将首播日期 YYYY-MM-DD 转为季度 ID（如 "2026-10"），无法解析时归为 "backlog" */
export function seasonIdOfDate(dateStr?: string): string {
  if (!dateStr) return 'backlog'
  const m = /^(\d{4})-(\d{2})/.exec(dateStr.trim())
  if (!m) return 'backlog'
  const year = Number(m[1])
  const month = Number(m[2])
  if (!year || month < 1 || month > 12) return 'backlog'
  const seasonMonth = month <= 3 ? 1 : month <= 6 ? 4 : month <= 9 ? 7 : 10
  return `${year}-${pad(seasonMonth)}`
}

/**
 * 季度列表：以当前季度为中心，给出「过去 past 个季度 + 当前 + 未来 future 个季度」，
 * 按时间倒序排列（最新在前）。
 */
export function seasonList(past = 5, future = 1): SeasonInfo[] {
  const cur = currentSeason()
  const idx = SEASON_MONTHS.indexOf(cur.month as (typeof SEASON_MONTHS)[number])
  const curIndex = cur.year * 4 + idx
  const result: SeasonInfo[] = []
  for (let i = curIndex + future; i >= curIndex - past; i--) {
    const year = Math.floor(i / 4)
    const month = SEASON_MONTHS[i % 4]
    result.push(makeSeason(year, month))
  }
  return result
}

/** Date → 放送星期（1=周一 … 7=周日） */
export function weekdayOf(dateStr?: string): number | null {
  if (!dateStr) return null
  // YYYY-MM-DD 纯日期在 JS 中会按 UTC 零点解析，直接取 getUTCDay 避免西半球时区偏移一天
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    if (Number.isNaN(d.getTime())) return null
    const day = d.getUTCDay()
    return day === 0 ? 7 : day
  }
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return null
  const day = d.getDay() // 0=周日 … 6=周六
  return day === 0 ? 7 : day
}

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function weekdayLabel(w: number | null): string {
  if (!w || w < 1 || w > 7) return '周?'
  return WEEKDAY_LABELS[w - 1]
}

/**
 * 判断一部追番是否已经放送完结：
 * 1. 优先尊重用户手动设置的 cachedMeta.airFinished；
 * 2. 补旧番归档（season === 'backlog'）视为已完结；
 * 3. 若有首播日期与总集数，按「首播 + 总集数周（含 7 天缓冲）」判断是否已播完；
 * 4. 否则按所属季度 + 估算季番长度（每 13 话约 1 季）判断是否已过完结季。
 */
export function isAnimeAirFinished(
  item: { season: string; cachedMeta: { totalEpisodes: number; airDate?: string; airFinished?: boolean } },
  fallbackAirDate?: string,
  now: Date = new Date(),
): boolean {
  const { airFinished, totalEpisodes, airDate } = item.cachedMeta
  if (typeof airFinished === 'boolean') return airFinished
  if (item.season === 'backlog') return true

  const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const dateStr = airDate || fallbackAirDate
  if (dateStr && totalEpisodes > 0) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
    if (m) {
      const startMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
      // 预留 7 天缓冲（应对停播一周/总集篇）
      const endMs = startMs + totalEpisodes * 7 * 24 * 60 * 60 * 1000
      return todayMs > endMs
    }
  }

  const sm = /^(\d{4})-(\d{2})$/.exec(item.season.trim())
  if (!sm) return false
  const startYear = Number(sm[1])
  const startMonth = Number(sm[2])
  const cours = totalEpisodes > 0 ? Math.max(1, Math.ceil(totalEpisodes / 13)) : 1
  const totalMonths = startYear * 12 + (startMonth - 1) + cours * 3 - 1
  const endYear = Math.floor(totalMonths / 12)
  const endMonth = (totalMonths % 12) + 1
  const seasonEndMs = Date.UTC(endYear, endMonth - 1, lastDayOfMonth(endYear, endMonth))
  return todayMs > seasonEndMs
}
