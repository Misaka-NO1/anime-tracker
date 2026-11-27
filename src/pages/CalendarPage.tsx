// ===== 放送表页：周一~周日七列，今天高亮 + 卡片快捷 +1 + 时间待定兜底 =====

import { useState } from 'react'
import { CalendarDays, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { CoverImage } from '@/components/CoverImage'
import { DetailDialog } from '@/components/DetailDialog'
import { useConfirm } from '@/components/ConfirmProvider'
import { cancelPrefetchSubject, getCachedSubject, schedulePrefetchSubject } from '@/lib/bangumi'
import { WEEKDAY_LABELS, isAnimeAirFinished } from '@/lib/season'
import { useStore } from '@/store/useStore'
import { STATUS_LABEL, type TrackingItem } from '@/types'
import { cn } from '@/lib/utils'

export default function CalendarPage() {
  const { data, incProgress, updateTracking } = useStore()
  const confirm = useConfirm()
  const [detailId, setDetailId] = useState<number | null>(null)

  // 今天：1=周一 … 7=周日
  const jsDay = new Date().getDay()
  const today = jsDay === 0 ? 7 : jsDay

  const active = data.tracking.filter(
    (t) => t.status === 'watching' || t.status === 'want',
  )
  const finished = active.filter((t) =>
    isAnimeAirFinished(t, getCachedSubject(t.subjectId)?.subject.date),
  )
  const airing = active.filter(
    (t) => !isAnimeAirFinished(t, getCachedSubject(t.subjectId)?.subject.date),
  )
  const unscheduled = airing.filter(
    (t) => !t.cachedMeta.airWeekday || t.cachedMeta.airWeekday < 1 || t.cachedMeta.airWeekday > 7,
  )

  const handleQuickInc = async (t: TrackingItem) => {
    const { reachedTotal, promotedToWatching } = incProgress(t.subjectId)
    if (promotedToWatching) {
      toast.success(`已自动将《${t.cachedMeta.nameCn}》移入「在看」`, {
        action: {
          label: '撤销',
          onClick: () => updateTracking(t.subjectId, { status: 'want' }),
        },
      })
    }
    if (
      reachedTotal &&
      (await confirm({
        title: `《${t.cachedMeta.nameCn}》已到达总集数`,
        description: '是否标记为「看完」？',
        confirmText: '标记为看完',
      }))
    ) {
      updateTracking(t.subjectId, { status: 'watched' })
      toast.success('已标记为看完 🎉')
    }
  }

  const renderAnimeCard = (t: TrackingItem) => {
    const total = t.cachedMeta.totalEpisodes
    return (
      <Card
        key={t.subjectId}
        role="button"
        tabIndex={0}
        aria-label={`查看《${t.cachedMeta.nameCn}》详情`}
        className="flex h-full cursor-pointer flex-col p-2 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onMouseEnter={() => schedulePrefetchSubject(t.subjectId)}
        onMouseLeave={() => cancelPrefetchSubject(t.subjectId)}
        onFocus={() => schedulePrefetchSubject(t.subjectId)}
        onBlur={() => cancelPrefetchSubject(t.subjectId)}
        onClick={() => setDetailId(t.subjectId)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setDetailId(t.subjectId)
          }
        }}
      >
        <CoverImage
          src={t.cachedMeta.cover}
          alt={t.cachedMeta.nameCn}
          className="mb-1.5 aspect-[3/4] w-full shrink-0 rounded"
        />
        <p className="line-clamp-2 min-h-8 text-xs leading-4 font-medium" title={t.cachedMeta.nameCn}>
          {t.cachedMeta.nameCn}
        </p>
        <div className="mt-auto flex items-center justify-between gap-1 pt-1.5">
          <p className="truncate text-xs text-muted-foreground">
            {t.progress}/{total > 0 ? total : '?'} · {STATUS_LABEL[t.status]}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="h-6 shrink-0 px-1.5 text-xs"
            aria-label={`《${t.cachedMeta.nameCn}》进度加一`}
            onClick={(e) => {
              e.stopPropagation()
              void handleQuickInc(t)
            }}
          >
            <Plus className="size-3" />1
          </Button>
        </div>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">放送表</h1>
      <p className="text-sm text-muted-foreground">
        只显示「在看 / 想看」的番；已放送完的番会自动归入下方区域，补旧番区不进入放送表。
      </p>

      {/* 移动端横向滚动完整一周：保证星期顺序与"今天"列位置稳定可预期 */}
      <div className="-mx-4 overflow-x-auto px-4 pb-1">
        <div className="grid min-w-[900px] grid-cols-7 gap-3">
          {WEEKDAY_LABELS.map((label, i) => {
            const weekday = i + 1
            const items = airing.filter((t) => t.cachedMeta.airWeekday === weekday)
            const isToday = weekday === today
            return (
              <div
                key={weekday}
                className={cn(
                  'min-h-40 rounded-lg border p-2',
                  isToday
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border bg-card',
                )}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className={cn('text-sm font-semibold', isToday && 'text-primary')}>
                    {label}
                  </span>
                  {isToday && <Badge className="text-xs">今天</Badge>}
                </div>

                <div className="space-y-2">
                  {items.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground/60">无更新</p>
                  ) : (
                    items.map(renderAnimeCard)
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {finished.length > 0 && (
        <div className="space-y-2 pt-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-sm font-semibold">已放送完</h2>
            <span className="text-xs text-muted-foreground">
              共 {finished.length} 部（已完结但你还没看完，可在详情弹窗中手动切换放送状态）
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7">
            {finished.map(renderAnimeCard)}
          </div>
        </div>
      )}

      {unscheduled.length > 0 && (
        <div className="space-y-2 pt-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-sm font-semibold">放送时间待定</h2>
            <span className="text-xs text-muted-foreground">
              共 {unscheduled.length} 部（可在详情弹窗中手动指定更新星期）
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7">
            {unscheduled.map(renderAnimeCard)}
          </div>
        </div>
      )}

      {active.length === 0 && (
        <Empty className="py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarDays />
            </EmptyMedia>
            <EmptyTitle>还没有在看 / 想看的番</EmptyTitle>
            <EmptyDescription>去「本季新番」添加几部吧。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      <DetailDialog
        subjectId={detailId}
        open={detailId !== null}
        onOpenChange={(o) => !o && setDetailId(null)}
      />
    </div>
  )
}
